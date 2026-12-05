#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// sanctuary-copy — put the ʻohana's memory into the Sanctuary's network copies, one owner-approved step at a time.
//
//   plan     --capsule DIR | --bundle FILE.tar                       what would be uploaded: objects, bytes, Swarm chunks, FOC pieces (no network)
//   bundle   --dir STAGED_PUBLIC_DIR --out FILE.tar                   a deterministic tar of a PUBLIC staging folder; every file re-scanned
//                                                                     (capsule-core's secret scanner + the family shield's hashed words);
//                                                                     ANY finding refuses the whole bundle (exit 3, file:line, never the text)
//   consent  --bundle FILE.tar | --capsule DIR  --network swarm|filecoin  --owner-key-file F  --out F
//                                                                     the OWNER signs one record (Ed25519) for exactly these bytes / this agent;
//                                                                     the key file must be mode 0600 (law L2); nothing is sent anywhere
//   swarm    (--bundle FILE.tar | --capsule DIR) --bee URL --batch-file F --consent-file F --owner-pub-file F --index-out F
//                                                                     bundle: POST /bytes once (the tar), then GET it back and compare sha-256;
//                                                                     capsule: every ciphertext object through the kit's consent-gated swarm
//                                                                     adapter (packages/reserve/src/adapters/storage-swarm.mjs), then the copy is
//                                                                     downloaded again and verified (header, signature, owner anchor)
//
// Bee API shapes: https://docs.ethswarm.org/api/ (Bee API 8.2.1, tag Bytes) — POST /bytes with `swarm-postage-batch-id` → 201 {reference}; GET /bytes/{ref}.
// Uploads to /bytes are DEFERRED by default on a real node (https://docs.ethswarm.org/ developer hub, read 5 Dec 2026 by HACK HOST): keep the node online until
// the tag is synced, or send `swarm-deferred-upload: false` (this tool sends it, so the 201 means the chunks were pushed).
// The batch is the owner's: this tool never buys, tops up or dilutes one. No key in argv, ever: every secret comes from a 0600 file.
// A Swarm copy cannot be taken back. A batch keeps chunks only while it has balance (its TTL); nothing here is "permanent".
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative, sep } from 'node:path';
import { parseArgs } from 'node:util';
import * as core from '../packages/capsule-core/src/index.mjs';
import { loadOwnerSecretKey, publicKeyOf, signDetached, verifyDetached } from '../packages/capsule-core/src/keys.mjs';
import { scanForSecrets } from '../packages/capsule-core/src/scan.mjs';
import { shieldHits } from '../tests/lib/lint-synthetic.mjs';
import { createSwarmStorage, signConsent } from '../packages/reserve/src/adapters/storage-swarm.mjs';
import { objectBase, replicate, verifyCopyShallow } from '../packages/reserve/src/copies.mjs';
import { cidOfBytes } from '../packages/reserve/src/cid.mjs';

export const BUNDLE_CONSENT_SPEC = 'ohana-public-bundle-consent/0.1';
const HEX64 = /^[0-9a-f]{64}$/i;
const CHUNK = 4096;
const CAPSULE_CHUNK_MAX = 262144 + 16;

class Refusal extends Error { constructor(m) { super(m); this.exit = 3; } }
class Usage extends Error { constructor(m) { super(m); this.exit = 2; } }

const sha256 = (b) => createHash('sha256').update(b).digest('hex');
const canonical = (o) => { const w = (v) => (Array.isArray(v) ? v.map(w) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, w(v[k])])) : v); return JSON.stringify(w(o)); };

async function readSecretFile(path, what) {
  if (!path) throw new Usage(`${what} is required`);
  let st;
  try { st = await stat(path); } catch { throw new Usage(`cannot read the file given for ${what} (its name is not echoed)`); }
  if (!st.isFile()) throw new Usage(`${what} must be a regular file`);
  if ((st.mode & 0o077) !== 0) throw new Refusal(`refused: the file given for ${what} is readable by group/others (mode ${(st.mode & 0o777).toString(8)}); run: chmod 600 <file> (law L2)`);
  return readFile(path);
}

async function walkFiles(dir) {
  const out = [];
  async function go(d) {
    for (const e of (await readdir(d, { withFileTypes: true })).sort((a, b) => (a.name < b.name ? -1 : 1))) {
      const p = join(d, e.name);
      if (e.isSymbolicLink()) throw new Refusal(`refused: a symbolic link in the folder (${relative(dir, p)})`);
      if (e.isDirectory()) await go(p);
      else if (e.isFile()) out.push(p);
      else throw new Refusal(`refused: not a regular file (${relative(dir, p)})`);
    }
  }
  await go(dir);
  return out;
}

/** swarm chunk count of one blob: leaves + intermediate chunks (128 refs of 32 B per intermediate chunk, unencrypted) */
export function swarmChunks(bytes) {
  let n = Math.max(1, Math.ceil(bytes / CHUNK)); let total = n;
  while (n > 1) { n = Math.ceil(n / 128); total += n; }
  return total;
}

// ───────────── deterministic ustar ─────────────
function tarHeader(name, size) {
  const h = Buffer.alloc(512, 0);
  const nb = Buffer.from(name, 'utf8');
  if (nb.length > 100) {
    const cut = name.lastIndexOf('/', name.length - 1 - 0);
    const pre = Buffer.from(name.slice(0, cut), 'utf8'); const suf = Buffer.from(name.slice(cut + 1), 'utf8');
    if (cut < 0 || pre.length > 155 || suf.length > 100) throw new Refusal(`refused: a path too long for ustar (${name.length} bytes)`);
    suf.copy(h, 0); pre.copy(h, 345);
  } else nb.copy(h, 0);
  const oct = (v, len) => Buffer.from(v.toString(8).padStart(len - 1, '0') + '\0', 'ascii');
  oct(0o644, 8).copy(h, 100); oct(0, 8).copy(h, 108); oct(0, 8).copy(h, 116); oct(size, 12).copy(h, 124); oct(0, 12).copy(h, 136);
  Buffer.from('        ', 'ascii').copy(h, 148); h[156] = 0x30; Buffer.from('ustar\0', 'ascii').copy(h, 257); Buffer.from('00', 'ascii').copy(h, 263);
  let sum = 0; for (const b of h) sum += b;
  Buffer.from(sum.toString(8).padStart(6, '0') + '\0 ', 'ascii').copy(h, 148);
  return h;
}
export function makeTar(entries) { // entries: [{ name, bytes }] in the given order
  const parts = [];
  for (const { name, bytes } of entries) {
    parts.push(tarHeader(name, bytes.length), bytes);
    const pad = (512 - (bytes.length % 512)) % 512; if (pad) parts.push(Buffer.alloc(pad, 0));
  }
  parts.push(Buffer.alloc(1024, 0));
  return Buffer.concat(parts);
}

/** Re-scan one public file: secrets (capsule-core scanner) and family-shield words (hashed list). → [{ line, why }] (never the text). */
export function publicFindings(bytes, path, shieldHashes = undefined) {
  const out = scanForSecrets(bytes, { path }).map((f) => ({ line: f.line, why: `secret:${f.rule}` }));
  const memo = new Map();
  bytes.toString('utf8').split('\n').forEach((l, i) => { if (shieldHits(l, shieldHashes, memo)) out.push({ line: i + 1, why: 'family-shield' }); });
  return out;
}

export async function buildBundle(dir, { shieldHashes } = {}) {
  const files = await walkFiles(dir);
  if (files.length === 0) throw new Refusal('refused: the folder is empty');
  const findings = []; const entries = []; const manifest = [];
  for (const p of files) {
    const rel = relative(dir, p).split(sep).join('/');
    const bytes = await readFile(p);
    for (const f of publicFindings(bytes, rel, shieldHashes)) findings.push(`${rel}:${f.line} ${f.why}`);
    entries.push({ name: rel, bytes }); manifest.push({ path: rel, bytes: bytes.length, sha256: sha256(bytes) });
  }
  if (findings.length) { const e = new Refusal(`refused: ${findings.length} finding(s) in the public folder — nothing was bundled`); e.findings = findings; throw e; }
  const tar = makeTar(entries);
  const { cid } = cidOfBytes(tar);
  return { tar, manifest: { spec: 'ohana-public-bundle/0.1', files: manifest, tar_bytes: tar.length, tar_sha256: sha256(tar), cid } };
}

export function signBundleConsent({ tarSha256, tarBytes, network, ownerKeys, now = () => new Date().toISOString() }) {
  const rec = { consent: BUNDLE_CONSENT_SPEC, scope: 'public-bundle', network, sha256: tarSha256, bytes: tarBytes, owner_pub: ownerKeys.publicKey, ts: now() };
  return { ...rec, sig: signDetached(ownerKeys.secretKey, Buffer.from(canonical(rec), 'utf8')) };
}
export function checkBundleConsent({ record, ownerPub, tar, network }) {
  if (!record || typeof record !== 'object') return { ok: false, reason: 'consent_record_missing' };
  if (record.consent !== BUNDLE_CONSENT_SPEC || record.scope !== 'public-bundle') return { ok: false, reason: 'consent_record_malformed' };
  if (record.network !== network) return { ok: false, reason: 'consent_for_another_network' };
  if (record.owner_pub !== ownerPub) return { ok: false, reason: 'consent_not_by_owner' };
  if (record.sha256 !== sha256(tar) || record.bytes !== tar.length) return { ok: false, reason: 'consent_for_other_bytes' };
  const { sig, ...rest } = record;
  if (typeof sig !== 'string' || !verifyDetached(ownerPub, Buffer.from(canonical(rest), 'utf8'), sig)) return { ok: false, reason: 'consent_signature_invalid' };
  return { ok: true };
}

async function readCapsule(dir) {
  const header = JSON.parse(await readFile(join(dir, 'capsule.json'), 'utf8'));
  const rels = (await walkFiles(dir)).map((p) => relative(dir, p).split(sep).join('/')).sort();
  for (const r of rels) if (!(r === 'capsule.json' || r === 'capsule.sig' || r === 'manifest.enc' || /^chunks\/[0-9a-f]{64}\.chunk$/.test(r))) throw new Refusal(`refused: not a capsule object (${r})`);
  let bytes = 0; let chunks = 0;
  for (const r of rels) { const s = (await stat(join(dir, r))).size; bytes += s; chunks += swarmChunks(s); if (r.startsWith('chunks/') && s > CAPSULE_CHUNK_MAX) throw new Refusal(`refused: an oversized chunk object (${r})`); }
  return { header, rels, bytes, swarmChunks: chunks, base: objectBase(header.agent_ref, header.seq, header.capsule_id) };
}

async function readJson(path, what) { try { return JSON.parse(await readFile(path, 'utf8')); } catch { throw new Usage(`${what}: not readable JSON`); } }
async function readBatch(path) { const b = (await readSecretFile(path, '--batch-file')).toString('utf8').trim(); if (!HEX64.test(b)) throw new Usage('--batch-file must hold one 64-hex postage batch id'); return b.toLowerCase(); }
async function readOwnerPub(path) { const p = (await readFile(path, 'utf8')).trim(); if (!/^[A-Za-z0-9_-]{43}$/.test(p)) throw new Usage('--owner-pub-file must hold the owner public key (b64u, 43 characters)'); return p; }

export async function bundleToSwarm({ tar, bee, batch, consent, ownerPub, fetchImpl = globalThis.fetch }) {
  const g = checkBundleConsent({ record: consent, ownerPub, tar, network: 'swarm' });
  if (!g.ok) throw new Refusal(`refused: no public upload without the owner's consent for exactly these bytes (${g.reason})`);
  const origin = new URL(bee);
  const loop = ['127.0.0.1', '[::1]', 'localhost'].includes(origin.hostname);
  if (!(origin.protocol === 'https:' || (origin.protocol === 'http:' && loop))) throw new Usage('--bee must be https:// or a loopback http://');
  const res = await fetchImpl(`${origin.origin}/bytes`, { method: 'POST', headers: { 'content-type': 'application/octet-stream', 'swarm-postage-batch-id': batch, 'swarm-deferred-upload': 'false' }, body: tar });
  if (res.status !== 201) throw new Error(`bee POST /bytes answered ${res.status}`);
  const { reference } = await res.json();
  if (!HEX64.test(String(reference))) throw new Error('bee POST /bytes: no 64-hex reference');
  const back = await fetchImpl(`${origin.origin}/bytes/${reference}`, { method: 'GET' });
  if (back.status !== 200) throw new Error(`read-back GET /bytes answered ${back.status}`);
  const got = Buffer.from(await back.arrayBuffer());
  if (sha256(got) !== sha256(tar)) throw new Error('read-back does not match the bundle (sha-256)');
  return { reference: reference.toLowerCase(), sha256: sha256(tar), cid: cidOfBytes(tar).cid, bytes: tar.length };
}

export async function capsuleToSwarm({ dir, bee, batch, consent, ownerPub, index = {}, fetchImpl = globalThis.fetch }) {
  const c = await readCapsule(dir);
  const adapter = createSwarmStorage({ bee, batchId: batch, index, fetchImpl, gate: { agentRef: c.header.agent_ref, artistChoice: 'public', consent, ownerPub } });
  const g = adapter.consentState();
  if (!g.ok) throw new Refusal(`refused: no network copy without the owner's consent for this agent (${g.reason})`);
  const r = await replicate({ adapter, base: c.base, dir, rels: c.rels });
  if (!r.ok) throw new Error(`the copy failed (${r.class}: ${r.message})`);
  const tmp = await mkdtemp(join(tmpdir(), 'sanct-verify-'));
  try {
    const v = await verifyCopyShallow({ capsule: core, adapter, base: c.base, rels: c.rels, tmpDir: tmp, expectedOwnerPub: ownerPub });
    if (!v.ok) throw new Error(`the Swarm copy did not verify (${v.class}: ${v.detail})`);
  } finally { await rm(tmp, { recursive: true, force: true }); }
  return { capsule_id: c.header.capsule_id, objects: c.rels.length, bytes: c.bytes, copies: adapter.publicCopies() };
}

async function main(argv) {
  const [cmd, ...rest] = argv;
  const { values: v } = parseArgs({ args: rest, options: {
    capsule: { type: 'string' }, bundle: { type: 'string' }, dir: { type: 'string' }, out: { type: 'string' }, network: { type: 'string' },
    'owner-key-file': { type: 'string' }, 'owner-pub-file': { type: 'string' }, 'consent-file': { type: 'string' }, bee: { type: 'string' },
    'batch-file': { type: 'string' }, 'index-out': { type: 'string' }, json: { type: 'boolean' } }, strict: true });
  const say = (o) => process.stdout.write((v.json ? JSON.stringify(o) : Object.entries(o).map(([k, x]) => `${k}: ${typeof x === 'object' ? JSON.stringify(x) : x}`).join('\n')) + '\n');
  if (cmd === 'plan') {
    if (v.capsule) { const c = await readCapsule(v.capsule); return say({ what: 'capsule', capsule_id: c.header.capsule_id, objects: c.rels.length, bytes: c.bytes, swarm_chunks: c.swarmChunks, foc_pieces_one_per_object: c.rels.length }); }
    if (v.bundle) { const t = await readFile(v.bundle); return say({ what: 'bundle', bytes: t.length, sha256: sha256(t), cid: cidOfBytes(t).cid, swarm_chunks: swarmChunks(t.length), foc_pieces: 1 }); }
    throw new Usage('plan needs --capsule DIR or --bundle FILE');
  }
  if (cmd === 'bundle') {
    if (!v.dir || !v.out) throw new Usage('bundle needs --dir and --out');
    try {
      const { tar, manifest } = await buildBundle(v.dir);
      await writeFile(v.out, tar, { mode: 0o644 }); await writeFile(`${v.out}.manifest.json`, JSON.stringify(manifest, null, 1) + '\n', { mode: 0o644 });
      return say({ bundle: v.out, files: manifest.files.length, bytes: manifest.tar_bytes, sha256: manifest.tar_sha256, cid: manifest.cid });
    } catch (e) { if (e.findings) for (const f of e.findings) process.stderr.write(f + '\n'); throw e; }
  }
  if (cmd === 'consent') {
    if (!['swarm', 'filecoin'].includes(v.network)) throw new Usage('--network swarm|filecoin');
    if (!v.out) throw new Usage('--out is required');
    const sk = loadOwnerSecretKey(await readSecretFile(v['owner-key-file'], '--owner-key-file'));
    const ownerKeys = { secretKey: sk, publicKey: publicKeyOf(sk) };
    let rec;
    if (v.bundle) { const t = await readFile(v.bundle); rec = signBundleConsent({ tarSha256: sha256(t), tarBytes: t.length, network: v.network, ownerKeys }); }
    else if (v.capsule) {
      const c = await readCapsule(v.capsule);
      if (v.network !== 'swarm') throw new Usage('capsule consent for filecoin is signed by the filecoin adapter lane (storage-filecoin.mjs)');
      rec = signConsent({ agentRef: c.header.agent_ref, artistChoice: 'public', ownerKeys });
    } else throw new Usage('consent needs --bundle or --capsule');
    await writeFile(v.out, JSON.stringify(rec, null, 1) + '\n', { mode: 0o644 });
    return say({ consent: v.out, owner_pub: ownerKeys.publicKey, scope: rec.scope });
  }
  if (cmd === 'swarm') {
    for (const need of ['bee', 'batch-file', 'consent-file', 'owner-pub-file', 'index-out']) if (!v[need]) throw new Usage(`--${need} is required`);
    const batch = await readBatch(v['batch-file']); const consent = await readJson(v['consent-file'], '--consent-file'); const ownerPub = await readOwnerPub(v['owner-pub-file']);
    let out;
    if (v.bundle) out = await bundleToSwarm({ tar: await readFile(v.bundle), bee: v.bee, batch, consent, ownerPub });
    else if (v.capsule) out = await capsuleToSwarm({ dir: v.capsule, bee: v.bee, batch, consent, ownerPub });
    else throw new Usage('swarm needs --bundle or --capsule');
    await writeFile(v['index-out'], JSON.stringify({ written_at: new Date().toISOString(), network: 'swarm', ...out }, null, 1) + '\n', { mode: 0o644 });
    return say(out);
  }
  throw new Usage('usage: sanctuary-copy <plan|bundle|consent|swarm> … (see the header of tools/sanctuary-copy.mjs)');
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main(process.argv.slice(2)).catch((e) => { process.stderr.write(`${e.message}\n`); process.exit(e.exit ?? 1); });
}
