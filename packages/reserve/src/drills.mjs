// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// The drills that need NO customer key (spec §9, "Drill trust model"):
//  · ciphertextDrill — signed header, every chunk hash, retrieval from each copy, and the provider's proof/runway if the adapter reports one.
//    It takes no key of any kind: a hosted service can run it on any real capsule and "we cannot read your memory" stays true.
//  · canaryDrill — the FULL pipeline (create → replicate → deep verify → restore at three hydration levels → probes → compare) on a synthetic
//    canary capsule built with a throwaway key made for this run, on every storage adapter. It proves OUR pipeline works; it never touches a
//    registered agent's key, and its receipt is signed with the throwaway key.
// Only a passing `restore` drill (the owner's side) may set last_restore_verified_at; these two never do.
import { mkdir, realpath, writeFile } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { objectBase, replicate, restoreFromCopies, verifyCopy, verifyCopyShallow } from './copies.mjs';
import { compareTrees } from './stage.mjs';
import { independentVerified } from './places.mjs';
import { mkTemp } from './fsutil.mjs';
import { runProbes } from './probes.mjs';
import { listTree, removeTree } from './sandbox.mjs';
import { buildReceipt } from './receipts.mjs';
import { isoSecond, sha256Hex } from './util.mjs';

export const DRILL_KINDS = Object.freeze(['restore', 'ciphertext', 'canary']);
/** The pseudo agent_ref of the canary stream: a public constant derived from a fixed string — no secret is involved. */
export const CANARY_REF = Buffer.from(sha256Hex('ohana-canary/0.1'), 'hex').subarray(0, 16).toString('base64url');

async function listObjects(adapter, base) {
  try { return (await adapter.list(base)).map((p) => p.slice(base.length + 1)); } catch { return []; }
}

/**
 * Key-free drill of one capsule across every copy.
 * Adapters MAY implement `proof(base) → { ok:boolean, runway_days?:integer }` (a storage deal's remaining life, a pin's renewal date…).
 * @returns {{ ok:boolean, copies:object[], drill:object, reasons:string[] }}
 */
export async function ciphertextDrill({ capsule, adapters, agentRef, head, expectedOwnerPub, tmpRoot, previousDir = null, minCopies = 1 }) {
  const t0 = Date.now();
  await mkdir(tmpRoot, { recursive: true, mode: 0o700 });
  const tmp = await realpath(await mkTemp(tmpRoot, 'ohana-cdrill-'));
  const base = objectBase(agentRef, head.seq, head.capsule_id);
  const reasons = [];
  const copies = [];
  let objects = 0;
  const runways = [];
  try {
    for (let i = 0; i < adapters.length; i++) {
      const a = adapters[i];
      const uri = a.uri(`${base}/capsule.json`);
      const rels = await listObjects(a, base);
      let entry;
      if (rels.length === 0) entry = { adapter: a.name, ok: false, uri, class: 'missing' };
      else {
        const v = await verifyCopyShallow({ capsule, adapter: a, base, rels, tmpDir: join(tmp, `copy-${i}`), expectedOwnerPub, previousDir });
        entry = v.ok ? { adapter: a.name, ok: true, uri, verified_sha256: v.verified_sha256 } : { adapter: a.name, ok: false, uri, class: v.class };
        if (v.ok) objects = Math.max(objects, v.objects);
      }
      if (typeof a.proof === 'function') {
        try {
          const p = await a.proof(base);
          if (p && p.ok === false) { entry = { ...entry, ok: false, class: entry.class ?? 'proof_failed' }; reasons.push('provider_proof_failed'); }
          if (p && Number.isInteger(p.runway_days) && p.runway_days >= 0) { entry.runway_days = p.runway_days; runways.push(p.runway_days); }
        } catch { entry = { ...entry, ok: false, class: entry.class ?? 'proof_failed' }; reasons.push('provider_proof_failed'); }
      }
      copies.push(entry);
    }
  } finally { await removeTree(tmp).catch(() => {}); }
  const okCount = await independentVerified(adapters, copies); // INDEPENDENT places, not adapters (RES-4)
  if (okCount < minCopies) reasons.push('copies_insufficient');
  const ok = reasons.length === 0;
  return {
    ok, copies, reasons: [...new Set(reasons)],
    drill: { kind: 'ciphertext', ok, clean_host: null, files_total: objects, files_restored: 0, probes: [], ms: Math.max(0, Date.now() - t0), runway_days: runways.length ? Math.min(...runways) : null },
  };
}

const CANARY_FILES = (slug, rng) => ({
  'core/SOUL.md': `# Canary\n\nI am a synthetic canary agent, a machine made by the Reserve to test itself. Nothing here is real. (${slug})\n`,
  'core/fork.json': JSON.stringify({ slug, parent: 'reserve', tree_root: 'reserve', born: '2026-01-01', forked_from: null, forks: [], lineage: ['reserve', slug] }, null, 2) + '\n',
  'project-packs/canary.example/memory/fact.md': `- The canary fact for this run is ${rng(6).toString('hex')}.\n`,
  'memory/rest.md': `- A canary note in the rest group, ${rng(6).toString('hex')}.\n`,
});

/**
 * The canary: the whole pipeline on a synthetic capsule, with keys made for this run and thrown away after.
 * @returns {{ ok:boolean, receipt:object, reasons:string[] }}
 */
export async function canaryDrill({ capsule, adapters, tmpRoot, nowMs = Date.now(), minCopies = 1 }) {
  const t0 = Date.now();
  await mkdir(tmpRoot, { recursive: true, mode: 0o700 });
  const tmp = await realpath(await mkTemp(tmpRoot, 'ohana-canary-'));
  const reasons = [];
  const levels = {};
  let copies = [];
  let created = null;
  let probeResults = [];
  let filesTotal = 0;
  let filesRestored = 0;
  const owner = capsule.generateOwnerKeys();
  const recovery = capsule.generateX25519();
  const refKey = randomBytes(32);
  const slug = `canary-${randomBytes(4).toString('hex')}`;
  const agentRef = capsule.refKeyFor(slug, refKey);
  try {
    const src = join(tmp, 'src');
    const files = CANARY_FILES(slug, randomBytes);
    for (const [p, c] of Object.entries(files)) { await mkdir(join(src, p, '..'), { recursive: true }); await writeFile(join(src, p), c); }
    const probes = [
      { id: 'identity', kind: 'file-contains', path: 'core/SOUL.md', needle: 'canary agent' },
      { id: 'lineage-root', kind: 'json-path', path: 'core/fork.json', pointer: '/lineage/0', equals: 'reserve' },
      { id: 'fact-hash', kind: 'file-sha256', path: 'project-packs/canary.example/memory/fact.md', sha256: sha256Hex(files['project-packs/canary.example/memory/fact.md']) },
    ];
    created = await capsule.createCapsule({
      srcDir: src, outDir: join(tmp, 'out'), agent: { slug, name: 'Canary', born: isoSecond(nowMs).slice(0, 10), lineage: ['reserve', slug] },
      policy: { allow: ['core/**', 'memory/**', 'project-packs/**'], deny: [] }, onSecret: 'fail',
      recipients: [{ type: 'x25519', kid: 'canary-x25519', publicKey: recovery.publicKey }], ownerSecretKey: owner.secretKey, refKey, seq: 1, previous: null, probes, now: new Date(nowMs),
    });
    const base = objectBase(agentRef, 1, created.capsuleId);
    const rels = await capsule.listCapsuleFiles(created.dir);
    const opener = { type: 'x25519', secretKey: recovery.secretKey };
    for (let i = 0; i < adapters.length; i++) {
      const a = adapters[i];
      const uri = a.uri(`${base}/capsule.json`);
      const put = await replicate({ adapter: a, base, dir: created.dir, rels });
      if (!put.ok) { copies.push({ adapter: a.name, ok: false, uri, class: put.class }); continue; }
      const v = await verifyCopy({ capsule, adapter: a, base, rels, tmpDir: join(tmp, `verify-${i}`), expectedOwnerPub: owner.publicKey, openers: [opener] });
      copies.push(v.ok ? { adapter: a.name, ok: true, uri, verified_sha256: v.verified_sha256 } : { adapter: a.name, ok: false, uri, class: v.class });
    }
    const good = adapters.filter((_, i) => copies[i].ok);
    if (good.length < minCopies) reasons.push('copies_insufficient');
    const head = { capsule_id: created.capsuleId, seq: 1 };
    const expect = {
      core: ['core/SOUL.md', 'core/fork.json'],
      project: ['core/SOUL.md', 'core/fork.json', 'project-packs/canary.example/memory/fact.md'],
      full: Object.keys(files),
    };
    for (const level of ['core', 'project', 'full']) {
      let ok = false;
      if (good.length) {
        const dest = join(tmp, `restore-${level}`);
        const r = await restoreFromCopies({
          capsule, adapters: good, agentRef, head, destDir: dest, hydrate: level, ...(level === 'project' ? { project: 'project:canary.example' } : {}),
          expectedOwnerPub: owner.publicKey, openers: [opener],
        });
        if (r.ok && r.report.ok) {
          const got = (await listTree(dest, { hash: false })).map((f) => f.path).filter((p) => p !== 'restore-report.json').sort();
          ok = JSON.stringify(got) === JSON.stringify([...expect[level]].sort());
          if (level === 'full') {
            filesTotal = r.report.files_total;
            filesRestored = r.report.files_restored;
            probeResults = await runProbes(dest, probes);
            const cmp = await compareTrees({ restoredDir: dest, srcDir: src, includedPaths: created.report.included.map((f) => f.path) });
            ok = ok && cmp.ok && probeResults.every((p) => p.ok) && r.report.probes.every((p) => p.ok);
          } else ok = ok && r.report.probes.every((p) => p.ok);
        }
      }
      levels[level] = ok;
      if (!ok) reasons.push(`canary_${level}_failed`);
    }
  } catch (e) {
    reasons.push(`canary_error:${e?.class ?? e?.code ?? 'error'}`);
  } finally { await removeTree(tmp).catch(() => {}); }
  const ok = reasons.length === 0;
  const receipt = buildReceipt({
    type: 'drill', agent_ref: agentRef, seq: 1, ts: isoSecond(nowMs), prev: null, capsule_id: created?.capsuleId ?? null, capsule_seq: created ? 1 : null, copies,
    drill: { kind: 'canary', ok, clean_host: 'tmpdir', files_total: filesTotal, files_restored: filesRestored, probes: probeResults, ms: Math.max(0, Date.now() - t0) },
    detail: { canary: { levels, adapters: adapters.length, synthetic: true, signed_by: 'a key made for this run and discarded' }, ...(ok ? {} : { reasons }) },
  }, { secretKey: owner.secretKey, signer: owner.publicKey });
  return { ok, receipt, reasons };
}
