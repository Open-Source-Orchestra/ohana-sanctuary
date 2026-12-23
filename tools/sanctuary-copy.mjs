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
//   consent  --bundle FILE.tar | --capsule DIR  --network swarm|filecoin [--chain calibration|mainnet] [--i-know-no-takedown]  --owner-key-file F  --out F
//                                                                     (--capsule on swarm is a PUBLIC pin that can never be unsaid: --i-know-no-takedown is required and the record carries no_takedown_ack)
//                                                                     the OWNER signs one record (Ed25519): for a bundle it binds the tar's sha-256 AND
//                                                                     the sha-256 of its file list (re-derived from the tar, printed before signing);
//                                                                     for a capsule it names the agent. For filecoin --chain is required and bound
//                                                                     (a calibration yes never opens mainnet); a capsule's filecoin consent is the
//                                                                     adapter's own `ohana-filecoin-consent/0.1` (choice ciphertext-copy).
//                                                                     Key file mode 0600 (law L2). Nothing is sent.
//   swarm    (--bundle FILE.tar | --capsule DIR) --bee URL --gateway URL --batch-file F --consent-file F --owner-pub-file F --index-out F
//                                                                     bundle: the tar is re-parsed and re-scanned at upload time, then POST /bytes once;
//                                                                     capsule: every ciphertext object through the kit's consent-gated swarm adapter.
//                                                                     BEFORE ANY BYTE: GET /health on --bee must say Bee ≥ 2.8.4 (bee#5734; requireBeeVersion,
//                                                                     23 Dec 2026) — an older node, or one that does not answer, exits 3 with nothing sent.
//                                                                     SUCCESS ONLY WHEN, for every reference: the uploading node's GET /stewardship says
//                                                                     isRetrievable:true AND an INDEPENDENT node (--gateway, a different origin) serves
//                                                                     the exact bytes (sha-256); retried up to --confirm-timeout-s (default 600) with a
//                                                                     PUT /stewardship re-push between tries. A capsule is then verified from the gateway's
//                                                                     copy (header, signature, owner anchor). Anything less exits 1 and writes NO index:
//                                                                     no "copied" receipt and no temple-door line may follow a failed proof.
//   filecoin (--bundle FILE.tar | --capsule DIR) --network calibration|mainnet [--i-mean-mainnet] --consent-file F --owner-pub-file F --index-out F
//            [--copies N] [--min-copies K] [--confirm-timeout-s S] [--check-only]
//                                                                     --check-only: read-only — prints what these exact pieces would need (the SDK's
//                                                                     getUploadCosts) and stops; nothing is signed or sent.
//                                                                     Filecoin Onchain Cloud, through the owner's OWN install of the Synapse SDK, loaded
//                                                                     like tools/filecoin-live.mjs does it: OHANA_LIVE=1, OHANA_SYNAPSE_DIR (absolute folder
//                                                                     with node_modules/@filoz/synapse-sdk + viem), the wallet key from the 0600 FILE named by
//                                                                     OHANA_FILECOIN_KEY_FILE — never argv. Mainnet needs --network mainnet --i-mean-mainnet
//                                                                     AND OHANA_MAINNET=1 (L16/L19), checked before the key is read or the SDK loaded; on
//                                                                     mainnet the SDK must be 3.2.0 exactly and name the pinned contracts (filecoin-live
//                                                                     MAINNET_PINS) — else exit 3 before any upload is signed.
//                                                                     bundle: re-parsed + re-scanned at upload time, consent checked (bytes + file list +
//                                                                     chain), then ONE storage.upload of the tar; capsule: every object through the
//                                                                     consent-gated filecoin adapter (ciphertext only, 127-B floor padding, PieceCID
//                                                                     recomputed from our bytes). SUCCESS ONLY WHEN, for every piece: the SDK's download BY
//                                                                     PieceCID (a fresh read from a provider, not the upload's return) gives the exact bytes
//                                                                     (sha-256) AND at least --min-copies (default 1) provider copies serve the exact bytes
//                                                                     on a PLAIN https GET of their retrievalUrl (no SDK in that path) AND the PieceCID we
//                                                                     recompute from those bytes is the one the service named. A capsule is then verified
//                                                                     from the downloaded copy (header, signature, owner anchor). Anything less exits 1: NO
//                                                                     index, and `<index-out>.partial.json` (UNPROVEN) keeps every piece that was pushed
//                                                                     (and is being paid for) — a refusing provider mid-way loses nothing silently.
//   fetch    --index F --out DIR --owner-pub-file F                   KEYLESS, NO SDK — what a judge can run with node alone: read a capsule's Filecoin copy
//                                                                     back from the providers the index names (a plain https GET of each piece's
//                                                                     retrievalUrl), check each piece's sha-256 against the index, cut the zero padding
//                                                                     of the small objects, then verify the capsule (header, signature, owner anchor).
//
// Why the independent read (PAʻA, 5 Dec 2026): ethersphere/bee#5734 (v2.8.1–v2.8.3, mainnet) — direct uploads answered 201 while the data was not
// retrievable from another node (closed 4 Dec, fixed for v2.8.4); a read-back from the SAME node proves nothing (its own store answers).
// Bee API (openapi/Swarm.yaml + SwarmCommon.yaml, ethersphere/bee master, read 5 Dec 2026): POST /bytes (headers swarm-postage-batch-id,
// swarm-deferred-upload) → 201 {reference}; GET /bytes/{ref}; GET /stewardship/{address} → {isRetrievable}; PUT /stewardship/{address}
// (header swarm-postage-batch-id) re-uploads. The public gateway https://api.gateway.ethswarm.org answers GET /bytes/{ref} (probed 5 Dec: unknown → 404 JSON).
// The batch is the owner's: this tool never buys, tops up or dilutes one. No key in argv, ever: every secret comes from a 0600 file.
// A Swarm copy cannot be taken back. A batch keeps chunks only while it has balance (its TTL).
// Filecoin facts (read 5 Dec 2026, https://docs.filecoin.cloud/): `storage.upload` returns copies[{ providerId, dataSetId, pieceId, role, retrievalUrl }]
// ("URL where this copy can be retrieved" — reference CopyResult); `storage.download({ pieceCid })` fetches from any provider holding the piece and checks
// the PieceCID (developer-guides/storage/storage-operations). The tool never deposits, approves or terminates: `tools/filecoin-live.mjs --prepare` is the
// owner's one signed deposit+approval. A Filecoin copy lives while it is paid (docs/STORAGE-FILECOIN.md §5); it cannot be taken back either.
import { createHash } from 'node:crypto';
import { existsSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, relative, sep } from 'node:path';
import { parseArgs } from 'node:util';
import * as core from '../packages/capsule-core/src/index.mjs';
import { loadOwnerSecretKey, publicKeyOf, signDetached, verifyDetached } from '../packages/capsule-core/src/keys.mjs';
import { scanForSecrets } from '../packages/capsule-core/src/scan.mjs';
import { shieldHits } from '../tests/lib/lint-synthetic.mjs';
import { createSwarmStorage, signConsent, requireBeeVersion, BEE_MIN_VERSION } from '../packages/reserve/src/adapters/storage-swarm.mjs';
import { objectBase, replicate, verifyCopyShallow } from '../packages/reserve/src/copies.mjs';
import { cidOfBytes } from '../packages/reserve/src/cid.mjs';
import { createFilecoinStorage, signFilecoinConsent, checkFilecoinConsent, assertFilecoinNetwork, FILECOIN_NETWORKS, MIN_UPLOAD_SIZE, COPY_CHOICE } from '../packages/reserve/src/adapters/storage-filecoin.mjs';
import { parsePieceCidV2, pieceCidOf } from '../packages/reserve/src/piece-cid.mjs';
import { loadSdk, readKeyFile, checkPins } from './filecoin-live.mjs';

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

// law L2: a key never travels in argv. A secret-looking flag, a 64-hex value (an EVM key's shape) or a PKCS#8/PEM key text refuses the whole run (exit 3),
// and the argument is never echoed — only its position. A 64-hex word that names an EXISTING path passes (a capsule folder is named by its 64-hex id).
const SECRET_FLAG = /^--?(?:key|private-key|privatekey|secret|seed|mnemonic|passphrase|password|token|wallet-key|owner-key)(?:=|$)/i;
const KEY_SHAPE = /^(?:0x)?[0-9a-fA-F]{64}$/;
const KEY_TEXT = /-----BEGIN|^MC4CAQAwBQYDK2V[uw]/;
export function argvGuard(argv) {
  argv.forEach((a, i) => {
    const s = String(a); const val = s.includes('=') ? s.slice(s.indexOf('=') + 1) : s;
    if (SECRET_FLAG.test(s) || (KEY_SHAPE.test(val) && !existsSync(val)) || KEY_TEXT.test(val)) throw new Refusal(`refused: argument #${i + 1} looks like a key or a secret flag — keys come from 0600 files, never from argv (law L2); it is not echoed`);
  });
}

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
// 23 Dec 2026 (ALL-204 audit, the two new gate leaks; re-shaped the same day after PAʻA's re-review L1-1/L1-2/L1-3): a SOUL or a kb file may NAME a secret's
// path without holding the secret — a desk's dot-key file under the shared volume was named by every desk SOUL and the old desk gate let it through. No private
// root, folder or desk is written here: the rule works by SHAPE on a PATH VIEW of the line (escapes decoded, `\` a separator, `file://` stripped, `//` collapsed,
// `~`/`$HOME` a home root): (1) a dot-segment ending in key/token/secret/pass(word)/cred — absolute, relative or after a home spelling; (2) ANY dotfile under an
// absolute root that is not a system root (a home, a workspace, a shared volume, a mount); (3) the well-known key homes anywhere (.ssh .aws .netrc .config/gh …;
// .env with a folder before it); (4) a `vault` folder; (5) the few private folders that must be recognised exactly, as sha-256 of their normalised path — every
// window of segments is tried, so the folder is found under any mount and with any suffix. A path is a map to a secret; the public layer HOLDS, it never masks.
// The live desk gate (ohana-agents tools/publish-scan.py v0.3 secret_path_hit) keeps the same rule.
export function pathView(line) {
  const cp = (n) => (n <= 0x10ffff ? String.fromCodePoint(n) : ' ');
  const s = line
    .replace(/\\u\{([0-9a-fA-F]{1,6})\}|\\u([0-9a-fA-F]{4})|\\x([0-9a-fA-F]{2})/g, (_, a, b, c) => cp(parseInt(a || b || c, 16)))
    .replace(/%([0-9a-fA-F]{2})/g, (_, h) => (parseInt(h, 16) < 0x80 ? String.fromCharCode(parseInt(h, 16)) : ' '))
    .replace(/&#x([0-9a-fA-F]{1,6});|&#([0-9]{1,7});/g, (_, h, d) => cp(h ? parseInt(h, 16) : Number(d)))
    .replace(/[\u200b-\u200f\u2060\ufeff\u00ad\u034f\u180e]/g, '')
    .replace(/file:\/{2}/gi, '')
    .replace(/\$\{HOME\}|\$HOME|%USERPROFILE%|(?<![\w])~(?=[/\\])/g, '/home/~')
    .replace(/\\/g, '/')
    .normalize('NFKD').replace(/\p{M}/gu, '');
  return s.replace(/(?<!:)\/{2,}/g, '/');             // a run of slashes that is not a URL's `://` is one slash (`x//srv/…` is a path)
}
const SEG = String.raw`[\w.@~$-]+`;
const ABS = String.raw`(?:^|(?<=[^\w:/]))/`;          // an absolute path starts at a boundary that is not a URL's `://` nor a word
const SYSTEM_ROOTS = 'usr|etc|bin|sbin|lib|lib32|lib64|libx32|dev|proc|sys|run|boot|tmp|var|snap|nix|System|Library|Applications|Windows|Program Files';
const KEY_HOMES = String.raw`ssh|netrc|npmrc|pypirc|aws|azure|gnupg|gpg|kube|docker|boto|s3cfg|pgpass|git-credentials|shell-init[\w.-]*|passwords?|secrets?|credentials?|config/(?:gh|gcloud|op|hub|1password|rclone)|ohana-[\w-]*`;
const ENV_HOME = String.raw`env(?:rc|\.[\w-]+)?`;
const PATH_RULES = [
  new RegExp(String.raw`(?:^|(?<=[^\w]))(?:/(?:${SEG}/)*|(?:${SEG}/)+)\.[\w.-]*(?:key|token|secret|pass(?:word|wd)?|cred(?:ential)?)s?\b`),
  new RegExp(String.raw`${ABS}(?!(?:${SYSTEM_ROOTS})/)(?:${SEG}/)+\.[\w][\w.-]*`),
  new RegExp(String.raw`(?:^|(?<=[^\w]))(?:/|(?:${SEG}/)*)\.(?:${KEY_HOMES})(?=/|\b)`),
  new RegExp(String.raw`(?:^|(?<=[^\w]))(?:/|(?:${SEG}/)+)\.(?:${ENV_HOME})(?=/|\b)`),
  new RegExp(String.raw`${ABS}(?:${SEG}/)*vault(?=/|\b)`),
];
/** private folders kept as sha-256 of their normalised path (lower-case, single slashes, no trailing slash); the paths are written in no file of ours */
export const PRIVATE_PATH_HASHES = new Set(['056176e9c011be155134abe9afb5a8ff059f26be15c7190b53c0a802aa00b79c', '800d7346a0762ddf461969297f05a0ce2e73d77e17eb274f6726443ba8142331']);
const PATH_RUN = new RegExp(String.raw`${ABS}(?:${SEG}/)*${SEG}`, 'g');
function hashedRootHit(view, hashes) {
  for (const m of view.matchAll(PATH_RUN)) {
    const segs = m[0].split('/').filter(Boolean);
    if (!segs.length) continue;
    segs[segs.length - 1] = segs[segs.length - 1].replace(/[.,;:]+$/, '') || segs[segs.length - 1];     // `see /x/y.` — the full stop is the sentence's
    for (let i = 0; i < segs.length; i++) for (let j = i; j < segs.length; j++) if (hashes.has(sha256('/' + segs.slice(i, j + 1).join('/').toLowerCase()))) return true;
  }
  return false;
}
export function secretPathHit(line, { rootHashes = PRIVATE_PATH_HASHES } = {}) {
  const v = pathView(line);
  return PATH_RULES.some((re) => re.test(v)) || hashedRootHit(v, rootHashes);
}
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
    if (secretPathHit(raw)) out.push({ line: i + 1, why: 'secret-path' });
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

/** for filecoin the record also names the chain (`calibration` | `mainnet`): a calibration yes never opens mainnet; a swarm record carries no chain */
export function signBundleConsent({ tarSha256, tarBytes, manifestSha256, files, network, chain, ownerKeys, now = () => new Date().toISOString() }) {
  if (!HEX64.test(String(manifestSha256 || '')) || !Number.isInteger(files)) throw new Usage('a bundle consent needs the file-list hash and the file count');
  if (network === 'filecoin' && !Object.hasOwn(FILECOIN_NETWORKS, String(chain))) throw new Usage('a filecoin bundle consent names its chain: calibration or mainnet');
  const rec = { consent: BUNDLE_CONSENT_SPEC, scope: 'public-bundle', network, ...(network === 'filecoin' ? { chain } : {}), sha256: tarSha256, bytes: tarBytes, manifest_sha256: manifestSha256, files, owner_pub: ownerKeys.publicKey, ts: now() };
  return { ...rec, sig: signDetached(ownerKeys.secretKey, Buffer.from(canonical(rec), 'utf8')) };
}
export function checkBundleConsent({ record, ownerPub, tar, network, chain, manifestSha256, files }) {
  if (!record || typeof record !== 'object') return { ok: false, reason: 'consent_record_missing' };
  if (record.consent !== BUNDLE_CONSENT_SPEC || record.scope !== 'public-bundle') return { ok: false, reason: 'consent_record_malformed' };
  if (record.network !== network) return { ok: false, reason: 'consent_for_another_network' };
  if (network === 'filecoin' && (record.chain !== chain || !Object.hasOwn(FILECOIN_NETWORKS, String(chain)))) return { ok: false, reason: 'consent_for_another_chain' };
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
  const node = await requireBeeVersion({ bee: b, fetchImpl });                             // PAʻA BLOCKER 4 (a): Bee ≥ 2.8.4 read from /health, before any byte goes up
  const res = await fetchImpl(`${b}/bytes`, { method: 'POST', headers: { 'content-type': 'application/octet-stream', 'swarm-postage-batch-id': batch, 'swarm-deferred-upload': 'false' }, body: tar });
  if (res.status !== 201) throw new Error(`bee POST /bytes answered ${res.status}`);
  const { reference } = await res.json();
  if (!HEX64.test(String(reference))) throw new Error('bee POST /bytes: no 64-hex reference');
  const proof = await confirmRetrievable({ bee, gateway, reference: reference.toLowerCase(), batch, sha256Expected: sha256(tar), fetchImpl, ...confirm });
  return { reference: reference.toLowerCase(), sha256: sha256(tar), cid: cidOfBytes(tar).cid, bytes: tar.length, files: manifest.files.length, manifest_sha256, bee_version: node.version, proof };
}

export async function capsuleToSwarm({ dir, bee, gateway, batch, consent, ownerPub, index = {}, fetchImpl = globalThis.fetch, confirm = {} }) {
  const c = await readCapsule(dir);
  if (originOf(bee, '--bee') === originOf(gateway, '--gateway')) throw new Usage('--gateway must be a different node than --bee');
  const gate = { agentRef: c.header.agent_ref, artistChoice: 'public', consent, ownerPub };
  const adapter = createSwarmStorage({ bee, batchId: batch, index, fetchImpl, gate });
  const g = adapter.consentState();
  if (!g.ok) throw new Refusal(`refused: no network copy without the owner's consent for this agent (${g.reason})`);
  const node = await requireBeeVersion({ bee: originOf(bee, '--bee'), fetchImpl });     // PAʻA BLOCKER 4 (a): Bee ≥ 2.8.4 read from /health, before any object goes up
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
  return { capsule_id: c.header.capsule_id, objects: c.rels.length, bytes: c.bytes, copies: adapter.publicCopies(), proofs: proofs.length, verified_from: new URL(gateway).origin, bee_version: node.version };
}

// ───────────── Filecoin Onchain Cloud (the owner's Synapse client, injected) ─────────────
const FC_CONFIRM = Object.freeze({ timeoutMs: 300_000, intervalMs: 15_000 });
const errName = (e) => String((e && (e.name || e.code)) || 'Error').replace(/[^A-Za-z0-9_]/g, '').slice(0, 60) || 'Error'; // never an SDK message: it can echo request data
const idText = (v) => (typeof v === 'bigint' && v >= 0n ? v.toString() : Number.isSafeInteger(v) && v >= 0 ? String(v) : typeof v === 'string' && /^(0|[1-9][0-9]{0,30})$/.test(v) ? v : null);
const padToFloor = (b) => (b.length < MIN_UPLOAD_SIZE ? Buffer.concat([b, Buffer.alloc(MIN_UPLOAD_SIZE - b.length)]) : b);

/**
 * The owner's Synapse client, same calls (`this` stays the SDK's own object), plus a record of every piece the service ACCEPTED — PieceCID → its copies with
 * their retrievalUrl — so a failed run can say what was pushed (and is being paid for), and the proof can fetch every provider copy plainly.
 */
export function tapFilecoinClient(client, pushed = new Map(), onPush = null) {
  const tapped = {
    chain: client?.chain,
    payments: client?.payments,
    storage: {
      async upload(bytes, opts) {
        const r = await client.storage.upload(bytes, opts);
        try {
          const copies = (Array.isArray(r?.copies) ? r.copies : []).map((c) => ({ providerId: idText(c?.providerId), dataSetId: idText(c?.dataSetId), pieceId: idText(c?.pieceId), role: c?.role === 'primary' || c?.role === 'secondary' ? c.role : 'unknown', retrievalUrl: typeof c?.retrievalUrl === 'string' ? c.retrievalUrl : null }));
          pushed.set(String(r?.pieceCid), { pieceCid: String(r?.pieceCid), bytes: bytes?.length ?? null, complete: r?.complete === true, requested: Number.isInteger(r?.requestedCopies) ? r.requestedCopies : null, copies });
        } catch { /* the caller judges the answer */ }
        if (onPush) onPush();                                                    // e.g. the CLI's crash-safe partial index, written after EVERY accepted piece
        return r;
      },
      download: (o) => client.storage.download(o),
    },
  };
  return { client: tapped, pushed };
}

/** before any byte leaves: the mainnet double lock, the client's chain, the copy counts. Throws Refusal / Usage. */
function checkFilecoinRun({ client, network, allowMainnet, env, copies, minCopies }) {
  try { assertFilecoinNetwork({ network, allowMainnet, env }); } catch (e) { throw new Refusal(`refused: ${e.message}`); }
  if (!client || !client.storage || !client.chain || client.chain.id !== FILECOIN_NETWORKS[network]) throw new Refusal(`refused: the Synapse client is not on ${network} (chain ${FILECOIN_NETWORKS[network]})`);
  if (copies !== undefined && !(Number.isInteger(copies) && copies >= 1 && copies <= 8)) throw new Usage('--copies must be an integer 1..8');
  if (!(Number.isInteger(minCopies) && minCopies >= 1 && minCopies <= 8) || (copies !== undefined && minCopies > copies)) throw new Usage('--min-copies must be an integer 1..8 and not above --copies');
}

/**
 * The proof a piece exists BEYOND the upload call's own answer (the Filecoin twin of confirmRetrievable): (1) the PieceCID the service named is the one
 * `payload` makes (recomputed here: CommP, src/piece-cid.mjs); (2) the SDK's download BY PieceCID — a fresh read from a provider — gives exactly `payload`
 * (sha-256); (3) at least `minCopies` provider copies serve exactly `payload` on a PLAIN https GET of their retrievalUrl (no SDK in that path). Retries until
 * timeoutMs. Never returns success on less; throws Error('NOT PROVEN …'). The providers' own words are never echoed — only statuses.
 */
export async function proveFilecoinPiece({ client, pieceCid, payload, copies = [], minCopies = 1, complete = null, requested = null, fetchImpl = globalThis.fetch, timeoutMs = FC_CONFIRM.timeoutMs, intervalMs = FC_CONFIRM.intervalMs, sleep = sleepMs, now = Date.now }) {
  const name = String(pieceCid);
  const notProven = (why) => new Error(`NOT PROVEN: piece ${name} — ${why} — no "copied" receipt and no temple-door line may follow`);
  if (pieceCidOf(payload) !== name) throw notProven('it is not the PieceCID these bytes make');
  const want = sha256(payload);
  const served = (Array.isArray(copies) ? copies : []).map((c) => ({ providerId: c.providerId ?? null, role: c.role ?? 'unknown', retrievalUrl: c.retrievalUrl ?? null, served: false, last: 'not asked' }));
  if (served.length < minCopies) throw notProven(`the service committed ${served.length} provider cop${served.length === 1 ? 'y' : 'ies'}, ${minCopies} required`);
  // the DEAL STATE (23 Dec 2026, PAʻA BLOCKER 4's Filecoin shape): the service's own `complete:false` means "not every requested copy is in its data set yet" —
  // then the proof needs EVERY requested copy (or, unnumbered, every committed one) to serve the exact bytes, not just --min-copies; `complete:true` or unknown → min-copies.
  const needCopies = complete === false ? Math.max(minCopies, Number.isInteger(requested) && requested > 0 ? requested : served.length) : minCopies;
  if (complete === false && served.length < needCopies) throw notProven(`the service says the upload is not complete: ${served.length} provider cop${served.length === 1 ? 'y' : 'ies'} committed, ${needCopies} requested`);
  const deadline = now() + timeoutMs;
  let sdk = false; let sdkLast = 'not asked'; let tries = 0;
  for (;;) {
    tries++;
    if (!sdk) {
      try {
        const got = await client.storage.download({ pieceCid: name });
        if (!(got instanceof Uint8Array)) sdkLast = 'no bytes';
        else if (sha256(Buffer.from(got)) === want) { sdk = true; sdkLast = 'exact bytes'; } else sdkLast = 'other bytes';
      } catch (e) { sdkLast = `failed (${errName(e)}${Number.isInteger(e?.status) ? ` ${e.status}` : ''})`; }
    }
    for (const c of served) {
      if (c.served) continue;
      let u = null; try { u = new URL(String(c.retrievalUrl)); } catch { u = null; }
      if (!u || u.protocol !== 'https:') { c.last = 'no https retrieval URL'; continue; }
      try {
        const r = await fetchImpl(u.href, { method: 'GET', signal: AbortSignal.timeout(120_000) });
        if (r.status !== 200) c.last = `answered ${r.status}`;
        else if (sha256(Buffer.from(await r.arrayBuffer())) === want) { c.served = true; c.last = 'exact bytes'; } else c.last = 'served other bytes';
      } catch { c.last = 'unreachable'; }
    }
    const proven = served.filter((c) => c.served).length;
    if (sdk && proven >= needCopies) {
      return { pieceCid: name, sha256: want, bytes: payload.length, piece_cid_recomputed: true, sdk_download: 'exact', proven_copies: proven, min_copies: minCopies, required_copies: needCopies,
        deal_state: complete === false ? 'incomplete-but-every-copy-served' : complete === true ? 'complete' : 'unreported', tries,
        copies: served.map(({ last, ...c }) => (c.served ? c : { ...c, last })) };
    }
    if (now() >= deadline) throw notProven(`after ${tries} tries: SDK download ${sdkLast}; plain GET ${proven} of ${served.length} provider copies served the exact bytes, ${needCopies} required${complete === false ? ' (the service says the upload is not complete)' : ''} (${served.map((c) => `provider ${c.providerId}: ${c.last}`).join('; ')})`);
    await sleep(intervalMs);
  }
}

/** a PUBLIC bundle (plaintext tar) to Filecoin: re-parsed + re-scanned now, the owner's consent for these bytes + this file list + this chain, ONE upload, then the proof */
export async function bundleToFilecoin({ tar, client, network, allowMainnet = false, env = {}, consent, ownerPub, copies, minCopies = 1, fetchImpl = globalThis.fetch, shieldHashes, confirm = {}, pushed = new Map(), onPush = null }) {
  checkFilecoinRun({ client, network, allowMainnet, env, copies, minCopies });
  const { manifest, manifest_sha256 } = verifyBundleTar(tar, { shieldHashes });          // re-parse + re-scan at upload time (PAʻA BLOCKER 2)
  const g = checkBundleConsent({ record: consent, ownerPub, tar, network: 'filecoin', chain: network, manifestSha256: manifest_sha256, files: manifest.files.length });
  if (!g.ok) throw new Refusal(`refused: no public upload without the owner's consent for exactly these bytes, this file list and this chain (${g.reason})`);
  const tap = tapFilecoinClient(client, pushed, onPush);
  let res;
  try { res = await tap.client.storage.upload(tar, copies === undefined ? {} : { copies }); } catch (e) { throw new Error(`filecoin upload refused (${errName(e)}) — nothing is proven`); }
  let pc;
  try { pc = parsePieceCidV2(String(res?.pieceCid)); } catch { throw new Error('filecoin upload: the answer carries no valid PieceCID — nothing is proven'); }
  if (pc.dataSize !== tar.length) throw new Error('filecoin upload: the PieceCID claims another size than the bytes sent — nothing is proven');
  const up = tap.pushed.get(pc.string) ?? tap.pushed.get(String(res.pieceCid));
  const proof = await proveFilecoinPiece({ client: tap.client, pieceCid: pc.string, payload: tar, copies: up ? up.copies : [], minCopies, complete: up ? up.complete : null, requested: up ? up.requested : null, fetchImpl, ...confirm });
  return { what: 'bundle', pieceCid: pc.string, sha256: sha256(tar), cid: cidOfBytes(tar).cid, bytes: tar.length, files: manifest.files.length, manifest_sha256, complete: res.complete === true, requested: Number.isInteger(res.requestedCopies) ? res.requestedCopies : null, proof };
}

/** a capsule (ciphertext) to Filecoin through the consent-gated adapter; every piece proven; the capsule verified from the downloaded copy */
export async function capsuleToFilecoin({ dir, client, network, allowMainnet = false, env = {}, consent, ownerPub, copies, minCopies = 1, index = {}, fetchImpl = globalThis.fetch, confirm = {}, pushed = new Map(), onPush = null }) {
  checkFilecoinRun({ client, network, allowMainnet, env, copies, minCopies });
  const c = await readCapsule(dir);
  const tap = tapFilecoinClient(client, pushed, onPush);
  const gate = { agentRef: c.header.agent_ref, choice: COPY_CHOICE, consent, ownerPub };
  const adapter = createFilecoinStorage({ client: tap.client, gate, network, index, allowMainnet, env, ...(copies === undefined ? {} : { copies }), minProviderCopies: minCopies });
  const g = adapter.consentState();
  if (!g.ok) throw new Refusal(`refused: no Filecoin copy without the owner's consent for this agent on ${network} (${g.reason})`);
  const r = await replicate({ adapter, base: c.base, dir, rels: c.rels });
  if (!r.ok) throw new Error(`the copy failed (${r.class}: ${r.message}) — nothing is proven`);
  const proofs = [];
  for (const rel of c.rels) {
    const e = index[`${c.base}/${rel}`];
    const up = tap.pushed.get(e.pieceCid);
    proofs.push({ path: rel, ...(await proveFilecoinPiece({ client: tap.client, pieceCid: e.pieceCid, payload: padToFloor(await readFile(join(dir, rel))), copies: up ? up.copies : [], minCopies, complete: up ? up.complete : null, requested: up ? up.requested : null, fetchImpl, ...confirm })) });
  }
  // verify the capsule from what Filecoin gives back: a read adapter over the same client and index (it re-hashes every object it serves)
  const reader = createFilecoinStorage({ client: tap.client, gate, network, index, allowMainnet, env });
  const tmp = await mkdtemp(join(tmpdir(), 'sanct-verify-'));
  try {
    const v = await verifyCopyShallow({ capsule: core, adapter: reader, base: c.base, rels: c.rels, tmpDir: tmp, expectedOwnerPub: ownerPub });
    if (!v.ok) throw new Error(`the copy read back from Filecoin did not verify (${v.class}: ${v.detail}) — no "copied" receipt may follow`);
  } finally { await rm(tmp, { recursive: true, force: true }); }
  return { what: 'capsule', capsule_id: c.header.capsule_id, agent_ref: c.header.agent_ref, objects: c.rels.length, bytes: c.bytes, pieces_proven: proofs.length, min_copies: minCopies,
    verified_from: 'the Filecoin download by PieceCID (header, signature, owner anchor)', copies: adapter.publicCopies(), proofs, index };
}

const CAPSULE_REL = /^(?:capsule\.json|capsule\.sig|manifest\.enc|chunks\/[0-9a-f]{64}\.chunk)$/;
/**
 * Keyless read-back of a capsule's Filecoin copy from an index `sanctuary-copy filecoin --capsule` wrote: for each piece, the first provider copy whose plain
 * https GET serves bytes with the index's sha-256; the zero padding cut back to the object's own length and its own sha-256 checked; then verifyCapsule against
 * the owner key the caller NAMES (law L22). `out` must be new or empty. Throws on anything less; the providers' words are never echoed.
 */
export async function fetchFilecoinCapsule({ idx, out, ownerPub, fetchImpl = globalThis.fetch }) {
  if (!idx || idx.network !== 'filecoin' || idx.what !== 'capsule' || !Array.isArray(idx.proofs) || !idx.index || typeof idx.index !== 'object') throw new Usage('--index must be a capsule index written by `sanctuary-copy filecoin --capsule` (not a .partial.json: an unproven run has nothing to fetch back)');
  let there = []; try { there = await readdir(out); } catch { there = []; }
  if (there.length) throw new Refusal('refused: --out must be a new or empty folder');
  const got = [];
  for (const p of idx.proofs) {
    const rel = String(p?.path ?? '');
    if (!CAPSULE_REL.test(rel)) throw new Refusal('refused: the index names something that is not a capsule object');
    const key = Object.keys(idx.index).find((k) => k.endsWith(`/${rel}`) && idx.index[k]?.pieceCid === p.pieceCid);
    const e = key ? idx.index[key] : null;
    if (!e || !Number.isSafeInteger(e.bytes) || !HEX64.test(String(e.sha256)) || !HEX64.test(String(p.sha256))) throw new Refusal(`refused: the index has no usable entry for ${rel}`);
    let bytes = null; let from = null; const tried = [];
    for (const c of Array.isArray(p.copies) ? p.copies : []) {
      let u = null; try { u = new URL(String(c.retrievalUrl)); } catch { u = null; }
      if (!u || u.protocol !== 'https:') { tried.push(`provider ${c.providerId}: no https URL`); continue; }
      try {
        const r = await fetchImpl(u.href, { method: 'GET', signal: AbortSignal.timeout(120_000) });
        if (r.status !== 200) { tried.push(`provider ${c.providerId}: answered ${r.status}`); continue; }
        const b = Buffer.from(await r.arrayBuffer());
        if (sha256(b) !== String(p.sha256).toLowerCase()) { tried.push(`provider ${c.providerId}: other bytes`); continue; }
        bytes = b; from = c.providerId; break;
      } catch { tried.push(`provider ${c.providerId}: unreachable`); }
    }
    if (!bytes) throw new Error(`NOT FETCHED: ${rel} (${p.pieceCid}) — no provider served the indexed bytes (${tried.join('; ') || 'no copy named'})`);
    if (bytes.length < e.bytes || bytes.subarray(e.bytes).some((x) => x !== 0)) throw new Error(`NOT FETCHED: ${rel} — the padding is not zeros`);
    const own = bytes.subarray(0, e.bytes);
    if (sha256(own) !== String(e.sha256).toLowerCase()) throw new Error(`NOT FETCHED: ${rel} — the object does not hash to the index`);
    await mkdir(dirname(join(out, rel)), { recursive: true });
    await writeFile(join(out, rel), own);
    got.push({ path: rel, bytes: own.length, from_provider: from });
  }
  const v = await core.verifyCapsule({ dir: out, expectedOwnerPub: ownerPub });
  if (!v.ok) throw new Error(`the capsule fetched back did not verify (${v.errors?.[0]?.class ?? 'unknown'})`);
  return { fetched: got.length, bytes: got.reduce((n, g) => n + g.bytes, 0), capsule_id: idx.capsule_id, verified: 'header, signature, owner anchor', objects: got };
}

/**
 * main(argv, { env, load, fetchImpl, out, err }) — the CLI. Throws Refusal (exit 3) / Usage (exit 2) / Error (exit 1); the wrapper below prints the message.
 * `load(env)` returns the owner's SDK pieces (tests hand in the fake Synapse client; the default is filecoin-live's loader of OHANA_SYNAPSE_DIR).
 */
export async function main(argv, { env = process.env, load = loadSdk, fetchImpl = globalThis.fetch, out = (s) => process.stdout.write(s), err = (s) => process.stderr.write(s) } = {}) {
  argvGuard(argv);
  const [cmd, ...rest] = argv;
  const { values: v } = parseArgs({ args: rest, options: {
    capsule: { type: 'string' }, bundle: { type: 'string' }, dir: { type: 'string' }, out: { type: 'string' }, network: { type: 'string' }, chain: { type: 'string' },
    'owner-key-file': { type: 'string' }, 'owner-pub-file': { type: 'string' }, 'consent-file': { type: 'string' }, bee: { type: 'string' }, gateway: { type: 'string' },
    'batch-file': { type: 'string' }, 'index-out': { type: 'string' }, 'confirm-timeout-s': { type: 'string' }, json: { type: 'boolean' },
    'i-mean-mainnet': { type: 'boolean' }, 'i-know-no-takedown': { type: 'boolean' }, copies: { type: 'string' }, 'min-copies': { type: 'string' }, 'check-only': { type: 'boolean' }, index: { type: 'string' } }, strict: true });
  const say = (o) => out((v.json ? JSON.stringify(o) : Object.entries(o).map(([k, x]) => `${k}: ${typeof x === 'object' ? JSON.stringify(x) : x}`).join('\n')) + '\n');
  const listFiles = (files) => { if (!v.json) for (const f of files) out(`  ${String(f.bytes).padStart(9)} B  ${f.path}\n`); };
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
    } catch (e) { if (e.findings) for (const f of e.findings) err(f + '\n'); throw e; }
  }
  if (cmd === 'consent') {
    if (!['swarm', 'filecoin'].includes(v.network)) throw new Usage('--network swarm|filecoin');
    if (!v.out) throw new Usage('--out is required');
    if (v.network === 'filecoin' && !Object.hasOwn(FILECOIN_NETWORKS, String(v.chain))) throw new Usage('a filecoin consent names its chain: --chain calibration|mainnet (a calibration yes never opens mainnet)');
    if (v.network === 'swarm' && v.chain !== undefined) throw new Usage('--chain is for filecoin only');
    const sk = loadOwnerSecretKey(await readSecretFile(v['owner-key-file'], '--owner-key-file'));
    const ownerKeys = { secretKey: sk, publicKey: publicKeyOf(sk) };
    const where = v.network === 'filecoin' ? `filecoin ${v.chain}` : v.network;
    let rec;
    if (v.bundle) {
      const t = await readFile(v.bundle);
      const { manifest, manifest_sha256 } = verifyBundleTar(t);
      out(`you are signing a PUBLIC upload of ${manifest.files.length} files (${t.length} B) to ${where} — it can never be taken back:\n`); listFiles(manifest.files);
      rec = signBundleConsent({ tarSha256: sha256(t), tarBytes: t.length, manifestSha256: manifest_sha256, files: manifest.files.length, network: v.network, chain: v.chain, ownerKeys });
    } else if (v.capsule) {
      const c = await readCapsule(v.capsule);
      if (v.network === 'filecoin') {
        out(`you are signing: a CIPHERTEXT copy of capsule ${c.header.capsule_id} (agent ${c.header.agent_ref}, ${c.rels.length} objects, ${c.bytes} B) may live on ${where} — anyone may copy the ciphertext; it opens only with the recipients' keys; it cannot be taken back\n`);
        rec = signFilecoinConsent({ agentRef: c.header.agent_ref, chain: v.chain, ownerKeys });
      } else {
        // PUBLIC MEANS NO TAKEDOWN (thirds v0.2 §3): a Swarm copy can never be unsaid — the human says so in the command, and the record carries it signed
        if (v['i-know-no-takedown'] !== true) throw new Usage('a PUBLIC Swarm copy can never be unsaid: add --i-know-no-takedown to say you know, or do not sign');
        out(`you are signing: a PUBLIC copy of capsule ${c.header.capsule_id} (agent ${c.header.agent_ref}, ${c.rels.length} objects, ${c.bytes} B) on ${where} — anyone may read the ciphertext; it can never be taken back\n`);
        rec = signConsent({ agentRef: c.header.agent_ref, artistChoice: 'public', noTakedownAck: true, ownerKeys });
      }
    } else throw new Usage('consent needs --bundle or --capsule');
    await writeFile(v.out, JSON.stringify(rec, null, 1) + '\n', { mode: 0o644 });
    return say({ consent: v.out, owner_pub: ownerKeys.publicKey, scope: rec.scope, ...(rec.chain ? { chain: rec.chain } : {}) });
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
    let res;
    try {
      if (v.bundle) res = await bundleToSwarm({ tar: await readFile(v.bundle), bee: v.bee, gateway: v.gateway, batch, consent, ownerPub, confirm, fetchImpl: fetchTap });
      else if (v.capsule) res = await capsuleToSwarm({ dir: v.capsule, bee: v.bee, gateway: v.gateway, batch, consent, ownerPub, confirm, index, fetchImpl: fetchTap });
      else throw new Usage('swarm needs --bundle or --capsule');
    } catch (e) {
      if (pushed.length || Object.keys(index).length) {
        await writeFile(`${v['index-out']}.partial.json`, JSON.stringify({ written_at: new Date().toISOString(), network: 'swarm', status: 'UNPROVEN — the run failed; these were pushed but not proven retrievable', error: e.message, pushed_references: pushed, index }, null, 1) + '\n', { mode: 0o644 });
      }
      throw e;
    }
    await writeFile(v['index-out'], JSON.stringify({ written_at: new Date().toISOString(), network: 'swarm', ...res }, null, 1) + '\n', { mode: 0o644 });
    return say(res);
  }
  if (cmd === 'filecoin') {
    for (const need of ['network', 'consent-file', 'owner-pub-file', 'index-out']) if (!v[need]) throw new Usage(`--${need} is required`);
    if (!Object.hasOwn(FILECOIN_NETWORKS, v.network)) throw new Usage('--network calibration|mainnet');
    if (Boolean(v.bundle) === Boolean(v.capsule)) throw new Usage('filecoin needs exactly one of --bundle FILE.tar or --capsule DIR');
    // the gates, before a key is read or the SDK loaded (the filecoin-live discipline): OHANA_LIVE=1, then the mainnet double lock (laws L16/L19)
    if (env.OHANA_LIVE !== '1') throw new Refusal('refused: this talks to a real Filecoin network and needs OHANA_LIVE=1 in the environment (law L19); nothing was read or sent');
    if (v.network === 'mainnet' && !(v['i-mean-mainnet'] === true && env.OHANA_MAINNET === '1')) throw new Refusal('refused: mainnet needs --network mainnet --i-mean-mainnet AND OHANA_MAINNET=1 (laws L16/L19); calibration is the default; nothing was read or sent');
    const int = (x, what) => { if (!/^[1-8]$/.test(String(x))) throw new Usage(`${what} must be an integer 1..8`); return Number(x); };
    const copies = v.copies === undefined ? undefined : int(v.copies, '--copies');
    const minCopies = v['min-copies'] === undefined ? 1 : int(v['min-copies'], '--min-copies');
    if (copies !== undefined && minCopies > copies) throw new Usage('--min-copies cannot be above --copies');
    if (existsSync(v['index-out'])) throw new Refusal('refused: --index-out already exists — an index is evidence (it may already be anchored); choose a new file name');
    const consent = await readJson(v['consent-file'], '--consent-file'); const ownerPub = await readOwnerPub(v['owner-pub-file']);
    // the bytes and the owner's yes, checked before any key or SDK: a bundle is re-parsed + re-scanned; a capsule's consent must name its agent and this chain
    let tar = null; let sizes;
    if (v.bundle) {
      tar = await readFile(v.bundle); sizes = [tar.length];
      const { manifest, manifest_sha256 } = verifyBundleTar(tar);
      const g = checkBundleConsent({ record: consent, ownerPub, tar, network: 'filecoin', chain: v.network, manifestSha256: manifest_sha256, files: manifest.files.length });
      if (!g.ok) throw new Refusal(`refused: no public upload without the owner's consent for exactly these bytes, this file list and this chain (${g.reason}); nothing was read or sent`);
    } else {
      const c = await readCapsule(v.capsule);
      sizes = []; for (const rel of c.rels) sizes.push(Math.max(MIN_UPLOAD_SIZE, (await stat(join(v.capsule, rel))).size));
      const g = checkFilecoinConsent({ record: consent, ownerPub, agentRef: c.header.agent_ref, choice: COPY_CHOICE, chain: v.network });
      if (!g.ok) throw new Refusal(`refused: no Filecoin copy without the owner's consent for this agent on ${v.network} (${g.reason}); nothing was read or sent`);
    }
    const keyHex = readKeyFile(env);                                  // a 0600 FILE named by OHANA_FILECOIN_KEY_FILE; never printed, never in an error
    const sdk = await load(env);
    const chain = sdk?.chains?.[v.network];
    if (!chain || chain.id !== FILECOIN_NETWORKS[v.network]) throw new Error(`the SDK's ${v.network} chain is not chain ${FILECOIN_NETWORKS[v.network]}`);
    checkPins(v.network, chain, sdk.version);                         // mainnet: @filoz/synapse-sdk 3.2.0 exactly + the pinned contracts (tools/filecoin-live.mjs MAINNET_PINS), exit 3
    const client = sdk.Synapse.create({ account: sdk.toAccount(keyHex), chain, source: 'ohana-sanctuary' });
    checkPins(v.network, client.chain ?? chain, sdk.version);         // … and on the chain the client itself carries, before any upload is signed
    out(`filecoin · ${v.network} (chain ${chain.id}) · @filoz/synapse-sdk ${sdk.version ?? '?'} · a tool written by machines of the ʻohana, run by its owner\n`);
    // read-only: what these exact pieces need, in the SDK's own words (getUploadCosts reads the on-chain price list; nothing is signed)
    if (typeof client.storage?.getUploadCosts === 'function') {
      let costs = null;
      try { costs = await client.storage.getUploadCosts({ pieceSizes: sizes.map((n) => BigInt(n)) }); } catch (e) { out(`upload costs: not readable (${errName(e)})\n`); }
      if (costs) {
        out(`upload costs for ${sizes.length} piece(s) of ${sizes.join(', ')} B — the SDK's reading for ONE copy (each copy is its own data set: its per-data-set terms count once per copy): ${JSON.stringify(costs, (k, x) => (typeof x === 'bigint' ? x.toString() : x))}\n`);
        if (costs.ready !== true) out('the SDK says this account is NOT ready (deposit and/or the storage service approval): `tools/filecoin-live.mjs --prepare` signs the one deposit+approval; until then the service refuses uploads\n');
      }
    }
    if (v['check-only']) { out('check only: nothing was signed or sent\n'); return say({ checked: 'read-only', pieces: sizes.length, bytes: sizes.reduce((a, b) => a + b, 0) }); }
    const confirm = v['confirm-timeout-s'] !== undefined ? { timeoutMs: Number(v['confirm-timeout-s']) * 1000 } : {};
    if (confirm.timeoutMs !== undefined && !(Number.isFinite(confirm.timeoutMs) && confirm.timeoutMs >= 0)) throw new Usage('--confirm-timeout-s must be a number of seconds');
    // a failed run keeps what it pushed: every piece the service accepted is in `pushed` (PieceCID, provider/data-set/piece ids, retrieval URLs). The partial index
    // is written after EVERY accepted piece (an interrupted run — Ctrl-C, a hung provider, a lost laptop lid — still leaves the list of what is being paid for),
    // marked UNPROVEN at the end of a failed run, and removed only after the full index is written.
    const pushed = new Map(); const index = {};
    const partialPath = `${v['index-out']}.partial.json`;
    const writePartial = (status, error) => writeFileSync(partialPath, JSON.stringify({ written_at: new Date().toISOString(), network: 'filecoin', chain: v.network, status, ...(error ? { error } : {}), pushed_pieces: [...pushed.values()], index }, null, 1) + '\n', { mode: 0o644 });
    if (existsSync(partialPath)) { const aside = `${v['index-out']}.partial.${new Date().toISOString().replace(/[:.]/g, '-')}.json`; renameSync(partialPath, aside); out(`an earlier partial index was kept aside: ${aside}\n`); }
    const onPush = () => writePartial('IN PROGRESS — UNPROVEN: written while the run was going; if no run is going now, it was interrupted. These pieces were accepted by the service and are paid for while their data sets live.');
    const allowMainnet = v['i-mean-mainnet'] === true;
    let res;
    try {
      if (tar) res = await bundleToFilecoin({ tar, client, network: v.network, allowMainnet, env, consent, ownerPub, copies, minCopies, fetchImpl, confirm, pushed, onPush });
      else res = await capsuleToFilecoin({ dir: v.capsule, client, network: v.network, allowMainnet, env, consent, ownerPub, copies, minCopies, index, fetchImpl, confirm, pushed, onPush });
    } catch (e) {
      if (pushed.size || Object.keys(index).length) {
        writePartial('UNPROVEN — the run failed; these pieces were accepted by the service (and are paid for while their data sets live) but not proven retrievable', e.message);
      }
      throw e;
    }
    await writeFile(v['index-out'], JSON.stringify({ written_at: new Date().toISOString(), network: 'filecoin', chain: v.network, chain_id: chain.id, sdk: sdk.version ?? null, ...res }, null, 1) + '\n', { mode: 0o644, flag: 'wx' });
    rmSync(partialPath, { force: true });
    if (!v.json) for (const p of res.what === 'bundle' ? [{ path: v.bundle, ...res.proof }] : res.proofs) out(`  filecoin:${p.pieceCid}  sha256:${p.sha256}  ${p.bytes} B  copies served ${p.proven_copies}/${p.copies.length}  ${p.path}\n`);
    return say(res.what === 'bundle'
      ? { proven: 'every byte read back from Filecoin', pieceCid: res.pieceCid, sha256: res.sha256, bytes: res.bytes, files: res.files, index: v['index-out'] }
      : { proven: 'every object read back from Filecoin and the capsule verified', capsule_id: res.capsule_id, objects: res.objects, bytes: res.bytes, pieces_proven: res.pieces_proven, index: v['index-out'] });
  }
  if (cmd === 'fetch') {
    for (const need of ['index', 'out', 'owner-pub-file']) if (!v[need]) throw new Usage(`--${need} is required`);
    const r = await fetchFilecoinCapsule({ idx: await readJson(v.index, '--index'), out: v.out, ownerPub: await readOwnerPub(v['owner-pub-file']), fetchImpl });
    if (!v.json) for (const o of r.objects) out(`  ${String(o.bytes).padStart(9)} B  ${o.path}  (provider ${o.from_provider})\n`);
    return say({ fetched: r.fetched, bytes: r.bytes, capsule_id: r.capsule_id, verified: r.verified, out: v.out });
  }
  throw new Usage('usage: sanctuary-copy <plan|bundle|consent|swarm|filecoin|fetch> … (see the header of tools/sanctuary-copy.mjs)');
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main(process.argv.slice(2)).catch((e) => { process.stderr.write(`${e.message}\n`); process.exit(e.exit ?? 1); });
}
