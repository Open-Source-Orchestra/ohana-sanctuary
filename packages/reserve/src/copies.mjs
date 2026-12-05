// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// Copies: writing a capsule to every storage adapter, re-reading and deep-verifying each copy, and restoring from the
// first copy that works (a missing or corrupt copy is logged and the next one is tried). Capsule objects live at
//   capsules/<agent_ref>/<seq>-<capsule_id>/{capsule.json, capsule.sig, manifest.enc, chunks/<hex>.chunk}
// The header goes in LAST, so a copy without capsule.json is visibly incomplete (an interrupted rest never looks finished).
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { sha256Hex } from './util.mjs';

export const objectBase = (agentRef, seq, capsuleId) => `capsules/${agentRef}/${seq}-${capsuleId}`;

const KEY = new Set(['wrong-key', 'kdf-failed', 'bad-recipient']);
const MISSING = new Set(['header-missing', 'signature-missing', 'manifest-missing', 'chunk-missing', 'capsule-missing']);
const UNSUPPORTED = new Set(['unsupported-spec', 'unsupported-suite', 'unsupported-kdf']);
const INTEGRITY = new Set([
  'capsule-id-mismatch', 'signature-invalid', 'signature-malformed', 'header-malformed', 'manifest-hash-mismatch', 'manifest-decrypt-failed',
  'manifest-malformed', 'chunk-hash-mismatch', 'chunk-decrypt-failed', 'chunk-length-mismatch', 'stream-length-mismatch', 'file-hash-mismatch',
  'chunk-count-mismatch', 'chunk-unexpected', 'unexpected-entry', 'unsafe-path', 'path-collision', 'owner-untrusted', 'stale-copy', 'previous-mismatch', 'previous-invalid',
  'copy-integrity', // the Reserve's own class: a storage adapter (swarm, filecoin) refused bytes that do not hash to what it stored — see makeSource()
]);

/** capsule-core error class → what the Reserve does about it. */
export function classify(cls) {
  if (KEY.has(cls)) return 'wrong_key';
  if (MISSING.has(cls)) return 'missing';
  if (INTEGRITY.has(cls)) return 'integrity';
  if (cls === 'project-not-found') return 'unknown_project';
  if (UNSUPPORTED.has(cls)) return 'unsupported';
  return 'other';
}

const orderForWrite = (rels) => [
  ...rels.filter((r) => r.startsWith('chunks/')).sort(),
  ...['manifest.enc', 'capsule.sig', 'capsule.json'].filter((r) => rels.includes(r)),
];

/** Copy a local capsule directory into one adapter. Returns { ok, class?, message? } — never throws for an adapter failure. */
export async function replicate({ adapter, base, dir, rels, failpoint }) {
  try {
    for (const rel of orderForWrite(rels)) {
      await adapter.put(`${base}/${rel}`, await readFile(join(dir, rel)));
      if (failpoint) await failpoint(rel);
    }
    return { ok: true };
  } catch (e) {
    return { ok: false, class: 'put_failed', message: e?.code ?? 'storage write failed' };
  }
}

/** Download a copy's objects into destDir. Returns { ok, missing:[rel], tampered:[rel] } — `tampered`: the adapter itself refused the bytes as not matching their hash. */
export async function downloadCopy({ adapter, base, rels, destDir }) {
  const missing = [];
  const tampered = [];
  for (const rel of rels) {
    let bytes = null;
    try { bytes = await adapter.get(`${base}/${rel}`); } catch (e) { bytes = null; if (e?.code === 'integrity') tampered.push(rel); }
    if (bytes === null) { missing.push(rel); continue; }
    const p = join(destDir, rel);
    await mkdir(dirname(p), { recursive: true, mode: 0o700 });
    await writeFile(p, bytes, { mode: 0o600 });
  }
  return { ok: missing.length === 0, missing, tampered };
}
const notDownloaded = (dl) => (dl.tampered.length ? { ok: false, class: 'integrity', detail: 'copy-integrity' } : { ok: false, class: 'missing', detail: 'object-missing' });

/** Re-read one copy from its adapter and verify header + signature + trust + (deep) every chunk. */
export async function verifyCopy({ capsule, adapter, base, rels, tmpDir, expectedOwnerPub, openers, previousDir }) {
  const dl = await downloadCopy({ adapter, base, rels, destDir: tmpDir });
  if (!dl.ok) return notDownloaded(dl);
  let last = null;
  for (const recipient of openers) {
    const v = await capsule.verifyCapsule({ dir: tmpDir, expectedOwnerPub, deep: { recipient }, ...(previousDir ? { previousDir } : {}) });
    if (v.ok) {
      const sha = sha256Hex(await readFile(join(tmpDir, 'capsule.json')));
      return { ok: true, verified_sha256: sha };
    }
    last = v;
    const onlyKey = v.errors.length > 0 && v.errors.every((e) => classify(e.class) === 'wrong_key');
    if (!onlyKey) break;
  }
  const first = last?.errors?.[0]?.class ?? 'unknown';
  return { ok: false, class: classify(first), detail: first };
}

/** Key-free verification of one copy: signed header, capsule_id, signature, trusted owner, manifest hash, EVERY chunk file's hash, chunk count. */
export async function verifyCopyShallow({ capsule, adapter, base, rels, tmpDir, expectedOwnerPub, previousDir }) {
  const dl = await downloadCopy({ adapter, base, rels, destDir: tmpDir });
  if (!dl.ok) return notDownloaded(dl);
  const v = await capsule.verifyCapsule({ dir: tmpDir, expectedOwnerPub, ...(previousDir ? { previousDir } : {}) });
  if (v.ok) return { ok: true, verified_sha256: sha256Hex(await readFile(join(tmpDir, 'capsule.json'))), objects: rels.length };
  const first = v.errors[0]?.class ?? 'unknown';
  return { ok: false, class: classify(first), detail: first };
}

/** A capsule `source` over one adapter, bound to the head capsule: a copy holding another capsule is refused as stale. */
export function makeSource({ adapter, base, capsuleId, capsule }) {
  return async (rel) => {
    let bytes;
    try {
      bytes = await adapter.get(`${base}/${rel}`);
    } catch (e) {
      // An adapter that re-hashes what it fetched (swarm, filecoin) refuses altered bytes with `integrity` BEFORE the engine sees them. That is a tampered
      // copy, not an internal error: say so in the engine's own terms, so a restore where no copy is good quarantines (spec §8) instead of "restore_failed".
      if (e?.code === 'integrity') throw new capsule.CapsuleError('copy-integrity', 'a storage adapter refused a copy whose bytes do not match the hash they were stored under');
      throw e;
    }
    if (bytes === null) return null;
    if (rel === 'capsule.json') {
      let h = null;
      try { h = JSON.parse(bytes.toString('utf8')); } catch { /* the engine will reject it as malformed */ }
      if (h && typeof h === 'object' && h.capsule_id !== capsuleId) throw new capsule.CapsuleError('stale-copy', 'this copy holds a different capsule than the one the registry expects');
    }
    return bytes;
  };
}

/**
 * Restore the head capsule into destDir from the first copy that works. Tries every configured owner credential per copy
 * (a different credential is only tried after `wrong-key`). Stops at once on a wrong key or an unknown project: those are not
 * the copy's fault. Returns { ok, report, adapterIndex, attempts } or { ok:false, kind, attempts, report? }.
 */
export async function restoreFromCopies({ capsule, adapters, agentRef, head, destDir, hydrate, project, expectedOwnerPub, openers, now }) {
  const base = objectBase(agentRef, head.seq, head.capsule_id);
  const attempts = [];
  for (let i = 0; i < adapters.length; i++) {
    const adapter = adapters[i];
    const source = makeSource({ adapter, base, capsuleId: head.capsule_id, capsule });
    let result = null;
    for (const recipient of openers) {
      result = await capsule.restoreCapsule({
        source, destDir, recipient, hydrate, ...(hydrate === 'project' ? { project } : {}), expectedOwnerPub, now,
      });
      const cls = result.report.failures[0]?.class;
      if (result.ok || classify(cls) !== 'wrong_key') break;
    }
    if (result.ok) {
      attempts.push({ adapter: adapter.name, ok: true, uri: adapter.uri(`${base}/capsule.json`) });
      return { ok: true, report: result.report, adapterIndex: i, attempts };
    }
    const failures = result.report.failures;
    const probeOnly = result.kept && failures.length > 0 && failures.every((f) => f.class === 'probe-failed');
    if (probeOnly) {
      attempts.push({ adapter: adapter.name, ok: false, class: 'probes', detail: 'probe-failed' });
      return { ok: false, kind: 'probes', report: result.report, attempts, adapterIndex: i };
    }
    const cls = failures[0]?.class ?? 'unknown';
    const kind = classify(cls);
    attempts.push({ adapter: adapter.name, ok: false, class: kind, detail: cls });
    if (kind === 'wrong_key' || kind === 'unknown_project' || kind === 'unsupported') return { ok: false, kind, attempts, report: result.report };
  }
  const kinds = attempts.map((a) => a.class);
  const kind = kinds.includes('integrity') ? 'tamper' : kinds.every((k) => k === 'missing') ? 'unavailable' : 'other';
  return { ok: false, kind, attempts };
}
