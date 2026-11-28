// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// Test helpers: temp dirs under /workspace/tmp (not /tmp), synthetic agent sources, keys, forging of hostile capsules.
import { mkdtemp, mkdir, writeFile, rm, readdir, readFile, stat, lstat } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { randomBytes, createHash } from 'node:crypto';
import * as core from '../../src/index.mjs';
import { sealCapsule } from '../../src/seal.mjs';
import { orderIntoGroups } from '../../src/plan.mjs';
import { groupOf } from '../../src/paths.mjs';
import { sha256hex } from '../../src/crypto.mjs';

const BASE = process.env.OHANA_TMP || (existsSync('/workspace/tmp') ? '/workspace/tmp' : tmpdir());
const made = [];

export async function tmp(prefix = 'capsule-core-') {
  const d = await mkdtemp(join(BASE, prefix));
  made.push(d);
  return d;
}
export async function cleanup() {
  while (made.length) await rm(made.pop(), { recursive: true, force: true });
}

export const AGENT = Object.freeze({ slug: 'aria', name: 'Aria', born: '2026-11-28', lineage: ['shaka', 'sysadmin', 'aria'] });
export const ALLOW = Object.freeze(['core/**', 'memory/**', 'skills/**', 'tasks/**', 'project-packs/**']);

/** A small synthetic agent home. Obviously fake data only. */
export const SAMPLE = Object.freeze({
  'core/SOUL.md': 'I am Aria, a machine. Lineage: shaka > sysadmin > aria. 🌺\n',
  'core/fork.json': JSON.stringify({ lineage: ['shaka', 'sysadmin', 'aria'], depth: 3 }),
  'memory/notes.md': 'remember: the garden gate opens at dawn\n'.repeat(40),
  'memory/empty.txt': '',
  'skills/haiku/SKILL.md': '# haiku\nfive seven five\n',
  'tasks/t1.json': JSON.stringify({ id: 't1', waiting_on: 'owner' }),
  'project-packs/example.org/facts.md': 'example.org opens at nine.\n',
  'project-packs/example.org/tasks/t2.json': JSON.stringify({ id: 't2', state: 'open' }),
  'project-packs/other.net/facts.md': 'other.net is private to this project.\n',
});

export async function writeTree(root, files) {
  for (const [rel, content] of Object.entries(files)) {
    const abs = join(root, rel);
    await mkdir(dirname(abs), { recursive: true });
    await writeFile(abs, content);
  }
}

export function newKeys() {
  return { owner: cc.generateOwnerKeys(), x25519: cc.generateX25519(), refKey: randomBytes(32), raw: randomBytes(32), passphrase: 'correct horse battery staple ✓' };
}

export function recipientsFor(k, kinds = ['raw']) {
  const out = [];
  if (kinds.includes('raw')) out.push({ type: 'raw', kid: 'raw-1', key: k.raw });
  if (kinds.includes('x25519')) out.push({ type: 'x25519', kid: 'recovery-1', publicKey: k.x25519.publicKey });
  if (kinds.includes('passphrase')) out.push({ type: 'passphrase', kid: 'owner-pass-1', passphrase: k.passphrase });
  return out;
}
export function openerFor(k, type = 'raw') {
  if (type === 'raw') return { type: 'raw', key: k.raw };
  if (type === 'x25519') return { type: 'x25519', secretKey: k.x25519.secretKey };
  return { type: 'passphrase', passphrase: k.passphrase };
}

/** Build a sample capsule; returns everything a test needs. */
export async function makeCapsule({ files = SAMPLE, kinds = ['raw'], chunkSize = 64, extra = {} } = {}) {
  const root = await tmp();
  const src = join(root, 'src');
  await writeTree(src, files);
  const k = newKeys();
  const res = await core.createCapsule({
    srcDir: src, outDir: join(root, 'out'), agent: AGENT, policy: { allow: [...ALLOW], deny: [] },
    recipients: recipientsFor(k, kinds), ownerSecretKey: k.owner.secretKey, refKey: k.refKey, chunkSize, ...extra,
  });
  return { root, src, k, ...res };
}

/** Recursively snapshot a directory (relative path → sha256 hex). */
export async function snapshot(dir) {
  const out = {};
  async function walk(d) {
    for (const e of await readdir(d, { withFileTypes: true })) {
      const p = join(d, e.name);
      if (e.isDirectory()) await walk(p);
      else out[relative(dir, p)] = createHash('sha256').update(await readFile(p)).digest('hex');
    }
  }
  await walk(dir);
  return out;
}

export async function exists(p) {
  try {
    await lstat(p);
    return true;
  } catch {
    return false;
  }
}

/** Copy a capsule directory (files only, flat + chunks). */
export async function copyCapsule(dir, to) {
  await mkdir(join(to, 'chunks'), { recursive: true });
  for (const f of ['capsule.json', 'capsule.sig', 'manifest.enc']) await writeFile(join(to, f), await readFile(join(dir, f)));
  for (const c of await readdir(join(dir, 'chunks'))) await writeFile(join(to, 'chunks', c), await readFile(join(dir, 'chunks', c)));
  return to;
}

/** Names of leftover restore staging dirs next to a destination. */
export async function stagingLeft(parent) {
  return (await readdir(parent)).filter((n) => n.includes('.ohcap-restore-'));
}

/**
 * Forge a correctly encrypted + signed capsule from an arbitrary file list WITHOUT the planner's safety checks
 * (and without manifest validation) so restore-side defences can be tested against hostile manifests.
 */
export async function forgeCapsule({ files, kinds = ['raw'], chunkSize = 64, seq = 1, previous = null, k = newKeys(), validate = false, rng, policy = { allow: ['**'], deny: [] }, growth = [], probes = [], blocked = [] }) {
  const root = await tmp('forge-');
  const list = files.map((f) => {
    const data = Buffer.from(f.data ?? '');
    return { path: f.path, data, bytes: data.length, sha256: sha256hex(data), mode: f.mode ?? 0o644, group: f.group ?? groupOf(f.path) };
  });
  const groups = orderIntoGroups(list);
  const res = await sealCapsule({
    outDir: join(root, 'out'), ownerSecretKey: k.owner.secretKey, refKey: k.refKey, agent: AGENT, seq, previous,
    created: '2026-11-28T04:00:00Z', chunkSize, groups, growth, probes, blocked, policy,
    recipients: recipientsFor(k, kinds), rng, validate,
  });
  return { root, k, ...res };
}

/**
 * `cc` = the package API with ONE test-only default: verify/restore/inspect get `allowUntrusted: true` unless the test passes
 * `expectedOwnerPub` or `allowUntrusted` itself. Most tests are about something other than the trust anchor and say so this way;
 * the anchor's own tests (trust.test.mjs, the CLI trust tests) use the RAW exports (`core`), whose default is to refuse.
 */
const optOut = (fn) => (o, ...rest) => (o && typeof o === 'object' && o.expectedOwnerPub === undefined && o.allowUntrusted === undefined ? fn({ ...o, allowUntrusted: true }, ...rest) : fn(o, ...rest));
export const cc = { ...core, verifyCapsule: optOut(core.verifyCapsule), restoreCapsule: optOut(core.restoreCapsule), inspectCapsuleHeader: optOut(core.inspectCapsuleHeader) };

export { core, stat, sha256hex };
