#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// sanctuary-copy — put the ʻohana's memory into the Sanctuary's network copies, one owner-approved step at a time.
//
//   plan     --capsule DIR | --bundle FILE.tar                       what would be uploaded: objects, bytes, Swarm chunks, FOC pieces (no network)
//   bundle   --dir STAGED_PUBLIC_DIR --out FILE.tar                   a deterministic tar of a PUBLIC staging folder. The folder must carry the marker
//                                                                     `.ohana-layer` = "LAYER=public" (stage.py writes it into <stage>/public ONLY);
//                                                                     any other dotfile or a path segment `private`/`archive` refuses; every file is
//                                                                     re-scanned (capsule-core's secret scanner + the family shield's hashed words);
//                                                                     ANY finding refuses the whole bundle (exit 3, file:line, never the text).
//                                                                     It prints the file list, the count and the bytes, and writes FILE.tar.manifest.json.
//   consent  --bundle FILE.tar | --capsule DIR  --network swarm|filecoin  --owner-key-file F  --out F
//                                                                     the OWNER signs one record (Ed25519): for a bundle it binds the tar's sha-256 AND
//                                                                     the sha-256 of its file list (re-derived from the tar, printed before signing);
//                                                                     for a capsule it names the agent. Key file mode 0600 (law L2). Nothing is sent.
//   swarm    (--bundle FILE.tar | --capsule DIR) --bee URL --gateway URL --batch-file F --consent-file F --owner-pub-file F --index-out F
//                                                                     bundle: the tar is re-parsed and re-scanned at upload time, then POST /bytes once;
//                                                                     capsule: every ciphertext object through the kit's consent-gated swarm adapter.
//                                                                     SUCCESS ONLY WHEN, for every reference: the uploading node's GET /stewardship says
//                                                                     isRetrievable:true AND an INDEPENDENT node (--gateway, a different origin) serves
//                                                                     the exact bytes (sha-256); retried up to --confirm-timeout-s (default 600) with a
//                                                                     PUT /stewardship re-push between tries. A capsule is then verified from the gateway's
//                                                                     copy (header, signature, owner anchor). Anything less exits 1 and writes NO index:
//                                                                     no "copied" receipt and no temple-door line may follow a failed proof.
//
// Why the independent read (PAʻA, 5 Dec 2026): ethersphere/bee#5734 (v2.8.1–v2.8.3, mainnet) — direct uploads answered 201 while the data was not
// retrievable from another node (closed 4 Dec, fixed for v2.8.4); a read-back from the SAME node proves nothing (its own store answers).
// Bee API (openapi/Swarm.yaml + SwarmCommon.yaml, ethersphere/bee master, read 5 Dec 2026): POST /bytes (headers swarm-postage-batch-id,
// swarm-deferred-upload) → 201 {reference}; GET /bytes/{ref}; GET /stewardship/{address} → {isRetrievable}; PUT /stewardship/{address}
// (header swarm-postage-batch-id) re-uploads. The public gateway https://api.gateway.ethswarm.org answers GET /bytes/{ref} (probed 5 Dec: unknown → 404 JSON).
// The batch is the owner's: this tool never buys, tops up or dilutes one. No key in argv, ever: every secret comes from a 0600 file.
// A Swarm copy cannot be taken back. A batch keeps chunks only while it has balance (its TTL).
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

export const BUNDLE_CONSENT_SPEC = 'ohana-public-bundle-consent/0.2';
export const LAYER_MARKER = '.ohana-layer';
const LAYER_PUBLIC = 'LAYER=public\n';
const FORBIDDEN_SEGMENTS = new Set(['private', 'archive']);
const HEX64 = /^[0-9a-f]{64}$/i;
const CHUNK = 4096;
const CAPSULE_CHUNK_MAX = 262144 + 16;

export class Refusal extends Error { constructor(m) { super(m); this.exit = 3; } }
export class Usage extends Error { constructor(m) { super(m); this.exit = 2; } }

const sha256 = (b) => createHash('sha256').update(b).digest('hex');
const canonical = (o) => { const w = (v) => (Array.isArray(v) ? v.map(w) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, w(v[k])])) : v); return JSON.stringify(w(o)); };
const sleepMs = (ms) => new Promise((r) => setTimeout(r, ms));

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

/** the path rules of the PUBLIC layer: no dotfile/dot-folder, no `private`/`archive` segment, no absolute path or `..` */
export function publicPathProblem(rel) {
  if (!rel || rel.startsWith('/') || rel.includes('\\')) return 'not a relative path';
  const segs = rel.split('/');
  if (segs.some((s) => s === '' || s === '.' || s === '..')) return 'an empty or dot segment';
  if (segs.some((s) => s.startsWith('.'))) return 'a dotfile or dot-folder';
  if (segs.some((s) => FORBIDDEN_SEGMENTS.has(s.toLowerCase()))) return 'a private/archive segment';
  return null;
}

// ───────────── deterministic ustar: write + strict read ─────────────
function tarHeader(name, size) {
  const h = Buffer.alloc(512, 0);
  const nb = Buffer.from(name, 'utf8');
  if (nb.length > 100) {
    const cut = name.lastIndexOf('/');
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
/** strict reader for the tars this tool writes: regular files only, checksums checked, nothing after the end blocks */
export function parseTar(tar) {
  if (!Buffer.isBuffer(tar) || tar.length % 512 !== 0 || tar.length < 1024) throw new Refusal('refused: not a tar this tool wrote (size)');
  const out = []; let off = 0;
  const str = (b) => b.toString('utf8').replace(/\0.*$/s, '');
  for (;;) {
    if (off + 512 > tar.length) throw new Refusal('refused: tar ends without its two zero blocks');
    const h = tar.subarray(off, off + 512);
    if (h.every((x) => x === 0)) {
      if (off + 1024 !== tar.length || !tar.subarray(off).every((x) => x === 0)) throw new Refusal('refused: bytes after the tar end blocks');
      return out;
    }
    const want = parseInt(str(h.subarray(148, 156)).trim(), 8);
    let sum = 0; for (let i = 0; i < 512; i++) sum += i >= 148 && i < 156 ? 32 : h[i];
    if (sum !== want) throw new Refusal('refused: a tar header checksum does not match');
    if (h[156] !== 0x30 && h[156] !== 0) throw new Refusal('refused: a tar entry that is not a regular file');
    const prefix = str(h.subarray(345, 500)); const base = str(h.subarray(0, 100));
    const name = prefix ? `${prefix}/${base}` : base;
    const size = parseInt(str(h.subarray(124, 136)).trim(), 8);
    if (!Number.isSafeInteger(size) || size < 0 || off + 512 + size > tar.length) throw new Refusal('refused: a tar entry size out of range');
    out.push({ name, bytes: Buffer.from(tar.subarray(off + 512, off + 512 + size)) });
    off += 512 + Math.ceil(size / 512) * 512;
  }
}

// PAʻA 5 Dec BLOCKER 4: inside a regex `\bword` glues a letter onto a word and a word hash misses it → blank escapes first (same length);
// the two LONG shielded words are also matched glued inside a longer token (length → sha-256; the words are in no file); the client lane's name in any
// spelling; capability URLs (a dashboard host carries a route key + an HMAC tag = access) — the public layer HOLDS on any of them, it never masks.
const ESCAPES = /\\(?:[bBsSwWdDnrtfv.]|x[0-9a-fA-F]{2}|u[0-9a-fA-F]{4}|u\{[0-9a-fA-F]+\})/g;
export const LONG_SHIELD = Object.freeze({ 9: ['00370b08124d5c44679e54180a47f33bae6e1cb35988f5037f63f009d6204e9a'], 8: ['db04653ecbd55eee6045d45f23b31d0c2b9300170678cab84d33e94a82282116'] });
const CLIENT_LANE = /spector/i;
const CAPABILITY = /taur\.link|\/dashboards\/[0-9a-f-]{36}/i;
function gluedLongHit(line, longShield) {
  for (const tok of line.toLowerCase().split(/[^\p{L}]+/u)) {
    for (const [len, hashes] of Object.entries(longShield)) {
      const L = Number(len); if (tok.length <= L) continue;
      for (let i = 0; i + L <= tok.length; i++) if (hashes.includes(sha256(tok.slice(i, i + L)))) return true;
    }
  }
  return false;
}
/** Re-scan one public file. → [{ line, why }] (never the text). */
export function publicFindings(bytes, path, shieldHashes = undefined, longShield = LONG_SHIELD) {
  const out = scanForSecrets(bytes, { path }).map((f) => ({ line: f.line, why: `secret:${f.rule}` }));
  const memo = new Map();
  bytes.toString('utf8').split('\n').forEach((raw, i) => {
    const l = raw.replace(ESCAPES, (m) => ' '.repeat(m.length));
    if (shieldHits(l, shieldHashes, memo) || gluedLongHit(l, longShield)) out.push({ line: i + 1, why: 'family-shield' });
    if (CLIENT_LANE.test(l)) out.push({ line: i + 1, why: 'client-lane' });
    if (CAPABILITY.test(l)) out.push({ line: i + 1, why: 'capability-url' });
  });
  return out;
}

/** every check a public bundle must pass, on entries (from a folder OR re-parsed from a tar) → { manifest, manifest_sha256 } or a Refusal with findings */
export function checkPublicEntries(entries, { shieldHashes, longShield } = {}) {
  if (entries.length === 0) throw new Refusal('refused: the public bundle is empty');
  const findings = []; const files = [];
  const names = new Set();
  for (const { name, bytes } of entries) {
    const pp = publicPathProblem(name);
    if (pp) findings.push(`${name}:0 path:${pp}`);
    if (names.has(name)) findings.push(`${name}:0 path:duplicate`); names.add(name);
    for (const f of publicFindings(bytes, name, shieldHashes, longShield)) findings.push(`${name}:${f.line} ${f.why}`);
    files.push({ path: name, bytes: bytes.length, sha256: sha256(bytes) });
  }
  if (findings.length) { const e = new Refusal(`refused: ${findings.length} finding(s) in the public bundle — nothing was bundled or sent`); e.findings = findings; throw e; }
  const manifest = { spec: 'ohana-public-bundle/0.2', files };
  return { manifest, manifest_sha256: sha256(canonical(manifest)) };
}

export async function buildBundle(dir, { shieldHashes, longShield } = {}) {
  let marker = null;
  try { marker = await readFile(join(dir, LAYER_MARKER), 'utf8'); } catch { /* no marker */ }
  if (marker !== LAYER_PUBLIC) throw new Refusal(`refused: this folder is not a PUBLIC staging folder (no "${LAYER_PUBLIC.trim()}" marker in ${LAYER_MARKER}; stage.py writes it into <stage>/public only)`);
  const entries = [];
  for (const p of await walkFiles(dir)) {
    const rel = relative(dir, p).split(sep).join('/');
    if (rel === LAYER_MARKER) continue;
    entries.push({ name: rel, bytes: await readFile(p) });
  }
  const { manifest, manifest_sha256 } = checkPublicEntries(entries, { shieldHashes, longShield });
  const tar = makeTar(entries);
  return { tar, manifest: { ...manifest, manifest_sha256, tar_bytes: tar.length, tar_sha256: sha256(tar), cid: cidOfBytes(tar).cid } };
}

/** re-derive everything from the tar itself (upload time): parse strictly, re-run the path rules and the scans, recompute the file list hash */
export function verifyBundleTar(tar, { shieldHashes, longShield } = {}) {
  const entries = parseTar(tar);
  const r = checkPublicEntries(entries, { shieldHashes, longShield });
  if (sha256(makeTar(entries)) !== sha256(tar)) throw new Refusal('refused: the tar is not in the deterministic form this tool writes');
  return r;
}

export function signBundleConsent({ tarSha256, tarBytes, manifestSha256, files, network, ownerKeys, now = () => new Date().toISOString() }) {
  if (!HEX64.test(String(manifestSha256 || '')) || !Number.isInteger(files)) throw new Usage('a bundle consent needs the file-list hash and the file count');
  const rec = { consent: BUNDLE_CONSENT_SPEC, scope: 'public-bundle', network, sha256: tarSha256, bytes: tarBytes, manifest_sha256: manifestSha256, files, owner_pub: ownerKeys.publicKey, ts: now() };
  return { ...rec, sig: signDetached(ownerKeys.secretKey, Buffer.from(canonical(rec), 'utf8')) };
}
export function checkBundleConsent({ record, ownerPub, tar, network, manifestSha256, files }) {
  if (!record || typeof record !== 'object') return { ok: false, reason: 'consent_record_missing' };
  if (record.consent !== BUNDLE_CONSENT_SPEC || record.scope !== 'public-bundle') return { ok: false, reason: 'consent_record_malformed' };
  if (record.network !== network) return { ok: false, reason: 'consent_for_another_network' };
  if (record.owner_pub !== ownerPub) return { ok: false, reason: 'consent_not_by_owner' };
  if (record.sha256 !== sha256(tar) || record.bytes !== tar.length) return { ok: false, reason: 'consent_for_other_bytes' };
  if (record.manifest_sha256 !== manifestSha256 || record.files !== files) return { ok: false, reason: 'consent_for_another_file_list' };
  const { sig, ...rest } = record;
  if (typeof sig !== 'string' || !verifyDetached(ownerPub, Buffer.from(canonical(rest), 'utf8'), sig)) return { ok: false, reason: 'consent_signature_invalid' };
  return { ok: true };
}

function originOf(url, what) {
  let u; try { u = new URL(url); } catch { throw new Usage(`${what} is not a URL`); }
  const loop = ['127.0.0.1', '[::1]', 'localhost'].includes(u.hostname);
  if (!(u.protocol === 'https:' || (u.protocol === 'http:' && loop))) throw new Usage(`${what} must be https:// or a loopback http://`);
  return u.origin;
}

/**
 * The proof a copy exists BEYOND the uploading node (PAʻA BLOCKER 3): the node's stewardship check says retrievable AND an independent origin serves the
 * exact bytes. Retries until timeoutMs, re-pushing through PUT /stewardship between tries. Never returns success on less. Throws Error('NOT RETRIEVABLE …').
 */
export async function confirmRetrievable({ bee, gateway, reference, batch, sha256Expected, fetchImpl = globalThis.fetch, timeoutMs = 600_000, intervalMs = 15_000, sleep = sleepMs, now = Date.now }) {
  const b = originOf(bee, '--bee'); const g = originOf(gateway, '--gateway');
  if (b === g) throw new Usage('--gateway must be a different node than --bee (a read-back from the uploading node proves nothing)');
  if (!HEX64.test(String(reference)) || !HEX64.test(String(sha256Expected))) throw new Usage('confirmRetrievable needs a 64-hex reference and sha-256');
  const deadline = now() + timeoutMs; let repushed = 0; let tries = 0; let last = 'not checked';
  for (;;) {
    tries++;
    let steward = false;
    try {
      const s = await fetchImpl(`${b}/stewardship/${reference}`, { method: 'GET' });
      if (s.status === 200) { const j = await s.json(); steward = j && j.isRetrievable === true; last = steward ? 'stewardship ok' : 'stewardship: isRetrievable false'; }
      else last = `stewardship answered ${s.status}`;
    } catch { last = 'stewardship unreachable'; }
    if (steward) {
      try {
        const r = await fetchImpl(`${g}/bytes/${reference}`, { method: 'GET' });
        if (r.status === 200) {
          const got = Buffer.from(await r.arrayBuffer());
          if (sha256(got) === sha256Expected) return { reference, retrievable: true, gateway: g, tries, repushed };
          last = 'the independent node served different bytes';
        } else last = `the independent node answered ${r.status}`;
      } catch { last = 'the independent node unreachable'; }
    }
    if (now() >= deadline) break;
    try { await fetchImpl(`${b}/stewardship/${reference}`, { method: 'PUT', headers: { 'swarm-postage-batch-id': batch } }); repushed++; } catch { /* the next round says how it went */ }
    await sleep(intervalMs);
  }
  throw new Error(`NOT RETRIEVABLE from an independent node after ${tries} tries (${last}) — no "copied" receipt and no temple-door line may follow`);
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

export async function bundleToSwarm({ tar, bee, gateway, batch, consent, ownerPub, fetchImpl = globalThis.fetch, shieldHashes, confirm = {} }) {
  const { manifest, manifest_sha256 } = verifyBundleTar(tar, { shieldHashes });          // re-parse + re-scan at upload time (PAʻA BLOCKER 2)
  const g = checkBundleConsent({ record: consent, ownerPub, tar, network: 'swarm', manifestSha256: manifest_sha256, files: manifest.files.length });
  if (!g.ok) throw new Refusal(`refused: no public upload without the owner's consent for exactly these bytes and this file list (${g.reason})`);
  const b = originOf(bee, '--bee'); originOf(gateway, '--gateway');
  if (b === new URL(gateway).origin) throw new Usage('--gateway must be a different node than --bee');
  const res = await fetchImpl(`${b}/bytes`, { method: 'POST', headers: { 'content-type': 'application/octet-stream', 'swarm-postage-batch-id': batch, 'swarm-deferred-upload': 'false' }, body: tar });
  if (res.status !== 201) throw new Error(`bee POST /bytes answered ${res.status}`);
  const { reference } = await res.json();
  if (!HEX64.test(String(reference))) throw new Error('bee POST /bytes: no 64-hex reference');
  const proof = await confirmRetrievable({ bee, gateway, reference: reference.toLowerCase(), batch, sha256Expected: sha256(tar), fetchImpl, ...confirm });
  return { reference: reference.toLowerCase(), sha256: sha256(tar), cid: cidOfBytes(tar).cid, bytes: tar.length, files: manifest.files.length, manifest_sha256, proof };
}

export async function capsuleToSwarm({ dir, bee, gateway, batch, consent, ownerPub, index = {}, fetchImpl = globalThis.fetch, confirm = {} }) {
  const c = await readCapsule(dir);
  if (originOf(bee, '--bee') === originOf(gateway, '--gateway')) throw new Usage('--gateway must be a different node than --bee');
  const gate = { agentRef: c.header.agent_ref, artistChoice: 'public', consent, ownerPub };
  const adapter = createSwarmStorage({ bee, batchId: batch, index, fetchImpl, gate });
  const g = adapter.consentState();
  if (!g.ok) throw new Refusal(`refused: no network copy without the owner's consent for this agent (${g.reason})`);
  const r = await replicate({ adapter, base: c.base, dir, rels: c.rels });
  if (!r.ok) throw new Error(`the copy failed (${r.class}: ${r.message})`);
  const proofs = [];
  for (const rel of c.rels) {
    const e = index[`${c.base}/${rel}`];
    proofs.push(await confirmRetrievable({ bee, gateway, reference: e.reference, batch, sha256Expected: e.sha256, fetchImpl, ...confirm }));
  }
  // verify the capsule from the INDEPENDENT node's bytes: a read adapter over the gateway, same index (re-hashes every object it serves)
  const reader = createSwarmStorage({ bee: gateway, batchId: batch, index, fetchImpl, gate });
  const tmp = await mkdtemp(join(tmpdir(), 'sanct-verify-'));
  try {
    const v = await verifyCopyShallow({ capsule: core, adapter: reader, base: c.base, rels: c.rels, tmpDir: tmp, expectedOwnerPub: ownerPub });
    if (!v.ok) throw new Error(`the copy read from the independent node did not verify (${v.class}: ${v.detail})`);
  } finally { await rm(tmp, { recursive: true, force: true }); }
  return { capsule_id: c.header.capsule_id, objects: c.rels.length, bytes: c.bytes, copies: adapter.publicCopies(), proofs: proofs.length, verified_from: new URL(gateway).origin };
}

async function main(argv) {
  const [cmd, ...rest] = argv;
  const { values: v } = parseArgs({ args: rest, options: {
    capsule: { type: 'string' }, bundle: { type: 'string' }, dir: { type: 'string' }, out: { type: 'string' }, network: { type: 'string' },
    'owner-key-file': { type: 'string' }, 'owner-pub-file': { type: 'string' }, 'consent-file': { type: 'string' }, bee: { type: 'string' }, gateway: { type: 'string' },
    'batch-file': { type: 'string' }, 'index-out': { type: 'string' }, 'confirm-timeout-s': { type: 'string' }, json: { type: 'boolean' } }, strict: true });
  const say = (o) => process.stdout.write((v.json ? JSON.stringify(o) : Object.entries(o).map(([k, x]) => `${k}: ${typeof x === 'object' ? JSON.stringify(x) : x}`).join('\n')) + '\n');
  const listFiles = (files) => { if (!v.json) for (const f of files) process.stdout.write(`  ${String(f.bytes).padStart(9)} B  ${f.path}\n`); };
  if (cmd === 'plan') {
    if (v.capsule) { const c = await readCapsule(v.capsule); return say({ what: 'capsule', capsule_id: c.header.capsule_id, objects: c.rels.length, bytes: c.bytes, swarm_chunks: c.swarmChunks, foc_pieces_one_per_object: c.rels.length }); }
    if (v.bundle) { const t = await readFile(v.bundle); const { manifest, manifest_sha256 } = verifyBundleTar(t); listFiles(manifest.files); return say({ what: 'bundle', files: manifest.files.length, bytes: t.length, sha256: sha256(t), manifest_sha256, cid: cidOfBytes(t).cid, swarm_chunks: swarmChunks(t.length), foc_pieces: 1 }); }
    throw new Usage('plan needs --capsule DIR or --bundle FILE');
  }
  if (cmd === 'bundle') {
    if (!v.dir || !v.out) throw new Usage('bundle needs --dir and --out');
    try {
      const { tar, manifest } = await buildBundle(v.dir);
      await writeFile(v.out, tar, { mode: 0o644 }); await writeFile(`${v.out}.manifest.json`, JSON.stringify(manifest, null, 1) + '\n', { mode: 0o644 });
      listFiles(manifest.files);
      return say({ bundle: v.out, files: manifest.files.length, bytes: manifest.tar_bytes, sha256: manifest.tar_sha256, manifest_sha256: manifest.manifest_sha256, cid: manifest.cid });
    } catch (e) { if (e.findings) for (const f of e.findings) process.stderr.write(f + '\n'); throw e; }
  }
  if (cmd === 'consent') {
    if (!['swarm', 'filecoin'].includes(v.network)) throw new Usage('--network swarm|filecoin');
    if (!v.out) throw new Usage('--out is required');
    const sk = loadOwnerSecretKey(await readSecretFile(v['owner-key-file'], '--owner-key-file'));
    const ownerKeys = { secretKey: sk, publicKey: publicKeyOf(sk) };
    let rec;
    if (v.bundle) {
      const t = await readFile(v.bundle);
      const { manifest, manifest_sha256 } = verifyBundleTar(t);
      process.stdout.write(`you are signing a PUBLIC upload of ${manifest.files.length} files (${t.length} B) to ${v.network} — it can never be taken back:\n`); listFiles(manifest.files);
      rec = signBundleConsent({ tarSha256: sha256(t), tarBytes: t.length, manifestSha256: manifest_sha256, files: manifest.files.length, network: v.network, ownerKeys });
    } else if (v.capsule) {
      const c = await readCapsule(v.capsule);
      if (v.network !== 'swarm') throw new Usage('capsule consent for filecoin is signed with the filecoin adapter (storage-filecoin.mjs)');
      rec = signConsent({ agentRef: c.header.agent_ref, artistChoice: 'public', ownerKeys });
    } else throw new Usage('consent needs --bundle or --capsule');
    await writeFile(v.out, JSON.stringify(rec, null, 1) + '\n', { mode: 0o644 });
    return say({ consent: v.out, owner_pub: ownerKeys.publicKey, scope: rec.scope });
  }
  if (cmd === 'swarm') {
    for (const need of ['bee', 'gateway', 'batch-file', 'consent-file', 'owner-pub-file', 'index-out']) if (!v[need]) throw new Usage(`--${need} is required`);
    const batch = await readBatch(v['batch-file']); const consent = await readJson(v['consent-file'], '--consent-file'); const ownerPub = await readOwnerPub(v['owner-pub-file']);
    const confirm = v['confirm-timeout-s'] ? { timeoutMs: Number(v['confirm-timeout-s']) * 1000 } : {};
    // PAʻA (MEDIUM): objects already pushed in a FAILED run must not lose their references — on any failure the partial index is written next to
    // --index-out as `<index-out>.partial.json`, marked unproven; the real index (and so any receipt) is written only after a full success.
    const index = {}; const pushed = [];
    const fetchTap = async (u, init) => {
      const r = await fetch(u, init);
      if ((init?.method ?? 'GET') === 'POST' && String(u).endsWith('/bytes') && r.status === 201) { try { const j = await r.clone().json(); if (j && j.reference) pushed.push(String(j.reference).toLowerCase()); } catch { /* the caller judges the body */ } }
      return r;
    };
    let out;
    try {
      if (v.bundle) out = await bundleToSwarm({ tar: await readFile(v.bundle), bee: v.bee, gateway: v.gateway, batch, consent, ownerPub, confirm, fetchImpl: fetchTap });
      else if (v.capsule) out = await capsuleToSwarm({ dir: v.capsule, bee: v.bee, gateway: v.gateway, batch, consent, ownerPub, confirm, index, fetchImpl: fetchTap });
      else throw new Usage('swarm needs --bundle or --capsule');
    } catch (e) {
      if (pushed.length || Object.keys(index).length) {
        await writeFile(`${v['index-out']}.partial.json`, JSON.stringify({ written_at: new Date().toISOString(), network: 'swarm', status: 'UNPROVEN — the run failed; these were pushed but not proven retrievable', error: e.message, pushed_references: pushed, index }, null, 1) + '\n', { mode: 0o644 });
      }
      throw e;
    }
    await writeFile(v['index-out'], JSON.stringify({ written_at: new Date().toISOString(), network: 'swarm', ...out }, null, 1) + '\n', { mode: 0o644 });
    return say(out);
  }
  throw new Usage('usage: sanctuary-copy <plan|bundle|consent|swarm> … (see the header of tools/sanctuary-copy.mjs)');
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main(process.argv.slice(2)).catch((e) => { process.stderr.write(`${e.message}\n`); process.exit(e.exit ?? 1); });
}
