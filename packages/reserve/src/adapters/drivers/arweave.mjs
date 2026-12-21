// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// Arweave driver for the object storage adapter (src/adapters/storage-object.mjs): a PAY-ONCE public network, the default `third` side of the triangle
// (memory in thirds v0.2, spec/thirds-0.2.md, after Shaka's words of 21 Dec 2026). Swarm and Filecoin are rent (renew or lose); Arweave is paid once into a storage
// endowment — a genuinely different economy, which is what a quorum of three is for. Zero dependencies: the transaction is built, hashed and signed here with node:crypto.
//
// Facts this rests on (read 21 Dec 2026; re-check before a real run):
//   HTTP API   https://docs.arweave.org/developers/arweave-node-server/http-api — `GET /price/{bytes}` → the minimum fee in winston as a plain decimal string (dynamic:
//              "should always be used … as closely to the submission time as possible … Transactions with a fee that's too low will simply be rejected"); `GET /tx_anchor` →
//              a recent block hash to use as `last_tx`; `POST /tx` with the JSON transaction (format 2: `data` as Base64URL, "all nodes in the network accept up to 12 MiB of
//              data via this field"; bigger data goes through POST /chunk — NOT built here); `GET /tx/{id}` → the transaction JSON (data elided); `GET /tx/{id}/status` → 200
//              { block_height, block_indep_hash, number_of_confirmations } once mined, 202 "Pending" before, 404 "Not Found."; `GET /{id}` → the decoded data bytes.
//              1 AR = 10^12 winston. Base64URL is case-sensitive.
//   Signing    the same page, "Transaction Signing" + arweave-js (https://github.com/ArweaveTeam/arweave-js, src/common/lib/transaction.ts · deepHash.ts · merkle.ts ·
//              crypto/webcrypto-driver.ts, read 21 Dec 2026): signature data = deepHash([ "2", owner, target, quantity, reward, last_tx, [[tag name, tag value], …],
//              data_size, data_root ]) where deepHash(blob) = sha384(sha384("blob" ‖ len) ‖ sha384(blob)) and deepHash(list) folds sha384("list" ‖ len) with each
//              element's deep hash; the signature is RSA-PSS with SHA-256 — arweave-js signs with salt length 32 (webcrypto-driver.ts `saltLength ?? 32`) and the network
//              verifies any salt; `id` = sha256(signature); `owner` = the JWK's modulus n; the wallet address = base64url(sha256(n)); keys are RSA 4096 with e = 65537.
//   data_root  merkle.ts: the data is cut into chunks of 256 KiB (a last chunk under 32 KiB is avoided by halving the previous one); a leaf's id = sha256(sha256(chunk) ‖
//              sha256(note(end offset))) with the note a 32-byte big-endian integer; a branch's id = sha256(sha256(left) ‖ sha256(right) ‖ sha256(note(left end offset)));
//              the root's id is `data_root` (base64url). HELD TO A LIVE TRANSACTION in test/arweave.test.mjs: test/fixtures/arweave-tx-vector.json (tx Q67-ST17…,
//              block 2067028, 2,565 B, two tags) — data_root recomputed, signature verified (salt 32 only), id recomputed; and the docs' sample wallet address.
//   Prices     read live 21 Dec 2026 from arweave.net: /price/0 = 34,185,357 · /price/1024 = 2,825,925,662 · /price/1048576 = 11,201,146,577 · /price/104857600 =
//              1,116,730,307,339 winston — the unit of price is the 256 KiB chunk: a 1 KiB object and a 2.5 KB object pay the same one-chunk fee as 256 KiB would, so a
//              capsule of many small objects pays per object (an ANS-104 bundler would pack them — a later version, said in docs/STORAGE-CLOUD.md).
//   Endowment  https://docs.arweave.org/developers/development/protocol §5–6 (read 21 Dec 2026): "Users pay for 200 years' worth of replicated storage at present prices, such
//              that only a 0.5% Kryder+ rate is sufficient to sustain the endowment for an indefinite term, in the absence of token price changes" — Arweave's own claim,
//              quoted as theirs; this kit says "pay once" and "cannot be taken down", never more (law L6).
//
// What this driver does with that:
//   * exposure `public-network`: a transaction is a PUBLIC pin — anyone with the id reads it and nobody, this kit included, can take it down; the object adapter's gate
//     therefore needs the owner's consent naming provider `arweave` and this account, with `artist_choice: public` AND `no_takedown_ack: true` (the swarm rule, made explicit:
//     a public pin cannot be taken down). Only ciphertext ever reaches it through the adapter (`capsules/<agent_ref>/…`); a private capsule object lives on Arweave as noise for as long as the network does and
//     is forgotten by key destruction (spec/thirds-0.2.md §3), never by removal;
//   * putObject: GET /price/{bytes} → the reward · GET /tx_anchor → last_tx · build the format-2 transaction (data inline, tags `App-Name: ohana-sanctuary` and
//     `Content-Type: application/octet-stream`, no path and no agent name in the tags) · sign (RSA-PSS SHA-256, salt 32) · POST /tx → 200 → ref = the transaction id;
//     208 (already processed) is the same id again. The id derives from the signature, and PSS salts are random: a re-put of the same bytes is a NEW transaction and a new
//     fee — not write-once, said in the registry;
//   * getObject: GET /{id} capped at `maxBytes` (http.mjs) → bytes; 202 → `pending` (not yet served — a vote the composite names, never "missing"); 404 → null; 410 → `get_failed`
//     (the network dropped the transaction). The adapter re-hashes and refuses `integrity` on a mismatch;
//   * headObject: GET /tx/{id} (data_size) + GET /tx/{id}/status → { bytes, status: 'confirmed' | 'pending', block_height?, confirmations? } | null — the owner's live check;
//   * the wallet is an INJECTED JWK object (or a function returning one) the OWNER's script loads from a 0600 file (tools/cloud-live.mjs, never run by the kit): this library
//     never reads a file or the process environment for it, never prints it, and describe() shows the public address only (it is on every transaction anyway);
//   * every request goes to the configured gateway origin through drivers/http.mjs (https, or loopback http for the fake; `redirect: 'manual'`; timeout; byte cap);
//   * no listing: the node API lists nothing per wallet (GraphQL is a gateway service, not the node) — `listObjects` is not provided; has()/list() come from the adapter's index;
//   * no delete anywhere (law L5) — and none exists on Arweave.
import { createHash, createPrivateKey, createPublicKey, sign as rsaSign, verify as rsaVerify, constants } from 'node:crypto';
import { ReserveError } from '../../util.mjs';
import { checkOrigin, checkTimeout, request, readBody, problem, json, DEFAULT_TIMEOUT_MS } from './http.mjs';

export const ARWEAVE_MAX_BYTES = 12 * 1024 * 1024; // POST /tx `data` field: "all nodes in the network accept up to 12 MiB" (HTTP API, read 21 Dec 2026); chunked upload is not built
export const ARWEAVE_CHUNK_BYTES = 256 * 1024; // merkle.ts MAX_CHUNK_SIZE
export const ARWEAVE_MIN_CHUNK_BYTES = 32 * 1024; // merkle.ts MIN_CHUNK_SIZE
export const PSS_SALT_LENGTH = 32; // arweave-js webcrypto-driver.ts: `saltLength ?? 32`; the live vector verifies with 32 and with no other fixed salt
export const WINSTON_PER_AR = 1_000_000_000_000n;
const ID_RE = /^[A-Za-z0-9_-]{43}$/;
const ANCHOR_RE = /^[A-Za-z0-9_-]{43,64}$/;
const DIGITS = /^\d{1,40}$/;
const MODULUS_BYTES = 512; // RSA 4096

export const b64u = Object.freeze({ encode: (b) => Buffer.from(b).toString('base64url'), decode: (s) => Buffer.from(String(s ?? ''), 'base64url') });
const sha256 = (b) => createHash('sha256').update(b).digest();
const sha384 = (b) => createHash('sha384').update(b).digest();
const utf8 = (s) => Buffer.from(String(s), 'utf8');

/** Arweave's deep hash (deepHash.ts): a blob → sha384(sha384("blob"+len) ‖ sha384(blob)); a list → fold sha384("list"+len) with each element's deep hash. Pure. */
export function deepHash(x) {
  if (Array.isArray(x)) {
    let acc = sha384(Buffer.concat([utf8('list'), utf8(String(x.length))]));
    for (const e of x) acc = sha384(Buffer.concat([acc, deepHash(e)]));
    return acc;
  }
  const b = Buffer.isBuffer(x) ? x : Buffer.from(x);
  return sha384(Buffer.concat([sha384(Buffer.concat([utf8('blob'), utf8(String(b.length))])), sha384(b)]));
}

/** a 32-byte big-endian note (merkle.ts intToBuffer) */
export function note(n) {
  const b = Buffer.alloc(32);
  let x = n;
  for (let i = 31; i >= 0; i--) { b[i] = x % 256; x = Math.floor(x / 256); }
  return b;
}

/** merkle.ts chunkData: (mostly) 256 KiB chunks; when the remainder would be under 32 KiB the previous chunk is halved → [{ dataHash, minByteRange, maxByteRange }] */
export function chunkData(data) {
  const out = [];
  let rest = data; let cursor = 0;
  while (rest.length >= ARWEAVE_CHUNK_BYTES) {
    let size = ARWEAVE_CHUNK_BYTES;
    const next = rest.length - ARWEAVE_CHUNK_BYTES;
    if (next > 0 && next < ARWEAVE_MIN_CHUNK_BYTES) size = Math.ceil(rest.length / 2);
    const c = rest.subarray(0, size);
    cursor += c.length;
    out.push({ dataHash: sha256(c), minByteRange: cursor - c.length, maxByteRange: cursor });
    rest = rest.subarray(size);
  }
  out.push({ dataHash: sha256(rest), minByteRange: cursor, maxByteRange: cursor + rest.length });
  return out;
}

/** merkle.ts generateTree: leaves hash(hash(dataHash) ‖ hash(note(max))), branches hash(hash(left) ‖ hash(right) ‖ hash(note(left.max))) → the root id (32 bytes); empty data → an empty buffer (data_root "") */
export function dataRoot(data) {
  const b = Buffer.isBuffer(data) ? data : Buffer.from(data);
  if (b.length === 0) return Buffer.alloc(0);
  let nodes = chunkData(b).map((c) => ({ id: sha256(Buffer.concat([sha256(c.dataHash), sha256(note(c.maxByteRange))])), max: c.maxByteRange }));
  while (nodes.length > 1) {
    const next = [];
    for (let i = 0; i < nodes.length; i += 2) {
      const l = nodes[i]; const r = nodes[i + 1];
      if (!r) { next.push(l); continue; }
      next.push({ id: sha256(Buffer.concat([sha256(l.id), sha256(r.id), sha256(note(l.max))])), max: r.max });
    }
    nodes = next;
  }
  return nodes[0].id;
}

/** the bytes a format-2 transaction signs (transaction.ts getSignatureData, case 2) from its base64url string fields and tags [{ name, value }] (base64url) */
export function signatureData(tx) {
  if (Number(tx.format) !== 2) throw new ReserveError('bad_adapter', 'arweave: only format 2 transactions are signed');
  const tags = (tx.tags ?? []).map((t) => [b64u.decode(t.name), b64u.decode(t.value)]);
  return deepHash([utf8('2'), b64u.decode(tx.owner), b64u.decode(tx.target ?? ''), utf8(tx.quantity ?? '0'), utf8(tx.reward), b64u.decode(tx.last_tx ?? ''), tags, utf8(tx.data_size ?? '0'), b64u.decode(tx.data_root ?? '')]);
}

/** a wallet address from the public modulus: base64url(sha256(n)) */
export function arweaveAddress(n) {
  if (typeof n !== 'string' || n.length === 0) throw new ReserveError('cloud_auth', 'arweave: the public modulus is missing');
  return b64u.encode(sha256(b64u.decode(n)));
}

/** Validate an injected JWK wallet (RSA 4096, e = 65537, private fields present) → { privateKey (KeyObject), owner, address }. Refuses `cloud_auth`; never echoes a field. */
export function checkWallet(jwk) {
  const bad = (why) => new ReserveError('cloud_auth', `arweave: the wallet JWK ${why} (the owner's script loads it from a 0600 file; the kit never reads one)`);
  if (!jwk || typeof jwk !== 'object' || Array.isArray(jwk)) throw bad('is not an object');
  if (jwk.kty !== 'RSA') throw bad('is not an RSA key');
  if (jwk.e !== 'AQAB') throw bad('must have the public exponent 65537 ("AQAB") — the HTTP API says any other exponent is rejected');
  for (const f of ['n', 'd', 'p', 'q', 'dp', 'dq', 'qi']) if (typeof jwk[f] !== 'string' || jwk[f].length === 0) throw bad(`lacks the field ${f}`);
  if (b64u.decode(jwk.n).length !== MODULUS_BYTES) throw bad('is not a 4096-bit key');
  let privateKey;
  try { privateKey = createPrivateKey({ key: { kty: 'RSA', n: jwk.n, e: jwk.e, d: jwk.d, p: jwk.p, q: jwk.q, dp: jwk.dp, dq: jwk.dq, qi: jwk.qi }, format: 'jwk' }); } catch { throw bad('does not import as an RSA private key'); }
  if (privateKey.asymmetricKeyDetails?.modulusLength !== MODULUS_BYTES * 8) throw bad('is not a 4096-bit key');
  return { privateKey, owner: jwk.n, address: arweaveAddress(jwk.n) };
}

/** Sign a format-2 transaction with the wallet → the transaction with owner, signature and id filled (RSA-PSS · SHA-256 · salt 32). */
export function signTransaction(fields, jwk) {
  const w = checkWallet(jwk);
  const tx = { format: 2, last_tx: '', target: '', quantity: '0', data: '', data_size: '0', data_root: '', tags: [], reward: '0', ...fields, owner: w.owner };
  const sig = rsaSign('sha256', signatureData(tx), { key: w.privateKey, padding: constants.RSA_PKCS1_PSS_PADDING, saltLength: PSS_SALT_LENGTH });
  return { ...tx, signature: b64u.encode(sig), id: b64u.encode(sha256(sig)) };
}

/** Verify a format-2 transaction the way a node does: id = sha256(signature) and the RSA-PSS signature (any salt) over the signature data by `owner`. → boolean; never throws. */
export function verifyTransaction(tx) {
  try {
    const sig = b64u.decode(tx.signature);
    if (b64u.encode(sha256(sig)) !== tx.id) return false;
    const key = createPublicKey({ key: { kty: 'RSA', n: tx.owner, e: 'AQAB' }, format: 'jwk' });
    return rsaVerify('sha256', signatureData(tx), { key, padding: constants.RSA_PKCS1_PSS_PADDING, saltLength: constants.RSA_PSS_SALTLEN_AUTO }, sig) === true;
  } catch { return false; }
}

/** winston (a decimal string) → AR as a decimal string with 12 places, for humans; never a float */
export function winstonToAr(winston) {
  const w = BigInt(String(winston));
  const whole = w / WINSTON_PER_AR; const frac = (w % WINSTON_PER_AR).toString().padStart(12, '0');
  return `${whole}.${frac}`;
}

const tag = (name, value) => ({ name: b64u.encode(utf8(name)), value: b64u.encode(utf8(value)) });

/**
 * createArweaveDriver({ endpoint, wallet, tags?, maxBytes?, timeoutMs?, fetchImpl?, appName? })
 *   endpoint  a gateway or node origin — `https://arweave.net`, a node's `https://<host>:1984`, `http://127.0.0.1:<port>` (the fake)
 *   wallet    the owner's JWK object, or () => that object (loaded by the owner's script from a 0600 file; never by this library)
 *   tags      optional extra tags [{ name, value }] (plain strings; encoded here) — never a path, an agent name or anything private: tags are public and indexed
 *   maxBytes  the largest object one put may send (default ARWEAVE_MAX_BYTES; the POST /tx data-field limit the docs name)
 *   timeoutMs one request's whole wait (default DEFAULT_TIMEOUT_MS of drivers/http.mjs)
 */
export function createArweaveDriver({ endpoint, wallet, tags = [], maxBytes = ARWEAVE_MAX_BYTES, timeoutMs = DEFAULT_TIMEOUT_MS, fetchImpl = globalThis.fetch, appName = 'ohana-sanctuary' } = {}) {
  const origin = checkOrigin(endpoint, 'arweave driver endpoint');
  checkTimeout(timeoutMs, 'arweave driver');
  if (!(Number.isSafeInteger(maxBytes) && maxBytes > 0 && maxBytes <= ARWEAVE_MAX_BYTES)) throw new ReserveError('bad_adapter', `arweave driver: maxBytes must be 1..${ARWEAVE_MAX_BYTES} (the POST /tx data-field limit; chunked upload is not built)`);
  if (typeof fetchImpl !== 'function') throw new ReserveError('bad_adapter', 'arweave driver needs fetch');
  if (!Array.isArray(tags) || tags.some((t) => !t || typeof t.name !== 'string' || typeof t.value !== 'string' || t.name.length === 0 || t.name.length + t.value.length > 1024)) throw new ReserveError('bad_adapter', 'arweave driver: tags are [{ name, value }] short plain strings');
  if (typeof appName !== 'string' || !/^[A-Za-z0-9._-]{1,64}$/.test(appName)) throw new ReserveError('bad_adapter', 'arweave driver: appName must be a short plain name');
  if (typeof wallet !== 'function') checkWallet(wallet);
  const loadWallet = () => checkWallet(typeof wallet === 'function' ? wallet() : wallet);
  const address = typeof wallet === 'function' ? null : checkWallet(wallet).address;
  const host = new URL(origin).host;
  const send = (method, path, extra = {}) => request(fetchImpl, origin, `${origin}${path}`, { method, timeoutMs, ...extra });
  const quote = async (res) => (await problem(res)).trim().slice(0, 120);

  async function price(bytes) {
    if (!(Number.isSafeInteger(bytes) && bytes >= 0)) throw new ReserveError('bad_bytes', 'arweave: price needs a byte count');
    const res = await send('GET', `/price/${bytes}`);
    if (res.status !== 200) throw new ReserveError('put_failed', `arweave GET /price answered ${res.status}`);
    const text = (await res.text()).trim();
    if (!DIGITS.test(text)) throw new ReserveError('put_failed', 'arweave GET /price did not answer a winston amount');
    return { winston: text, ar: winstonToAr(text), bytes };
  }
  async function anchor() {
    const res = await send('GET', '/tx_anchor');
    if (res.status !== 200) throw new ReserveError('put_failed', `arweave GET /tx_anchor answered ${res.status}`);
    const text = (await res.text()).trim();
    if (!ANCHOR_RE.test(text)) throw new ReserveError('put_failed', 'arweave GET /tx_anchor did not answer an anchor');
    return text;
  }

  const driver = {
    kind: 'arweave',
    exposure: 'public-network',
    describe: () => ({ driver: 'arweave', endpoint: origin, address: address ?? '(provider)', timeout_ms: timeoutMs, max_bytes: maxBytes, pay_once: true }),
    /** one wallet at one gateway is one place (a yes is per gateway + wallet); with a wallet provider the address is read when first needed */
    place: () => `${host}/${address ?? loadWallet().address}`,
    limits: { maxBytes },
    isRef: (ref) => typeof ref === 'string' && ID_RE.test(ref),
    /** read-only, for the owner's tool and the docs: the network's current fee for `bytes` */
    price,
    async putObject(key, bytes) {
      void key; // the path never reaches a tag: tags are public and indexed; the adapter's index maps path → id
      const jwk = typeof wallet === 'function' ? wallet() : wallet; // read once per put; signTransaction validates it (cloud_auth) before anything is sent
      const p = await price(bytes.length);
      const last_tx = await anchor();
      const tx = signTransaction({
        last_tx, reward: p.winston, data_size: String(bytes.length), data_root: b64u.encode(dataRoot(bytes)), data: b64u.encode(bytes),
        tags: [tag('App-Name', appName), tag('Content-Type', 'application/octet-stream'), ...tags.map((t) => tag(t.name, t.value))],
      }, jwk);
      const res = await send('POST', '/tx', { headers: { 'content-type': 'application/json', accept: 'application/json' }, body: JSON.stringify(tx) });
      if (res.status === 200 || res.status === 208) return { ref: tx.id, ...(res.status === 208 ? { existed: true } : {}), reward: p.winston };
      if (res.status === 400) throw new ReserveError('put_failed', `arweave POST /tx refused the transaction (400 ${await quote(res)})`);
      if (res.status === 429) throw new ReserveError('put_failed', 'arweave POST /tx: rate limited (429) — try again later');
      throw new ReserveError('put_failed', `arweave POST /tx answered ${res.status} ${await quote(res)}`.trim());
    },
    async getObject(ref) {
      if (!ID_RE.test(String(ref))) throw new ReserveError('get_failed', 'arweave: not a transaction id');
      const res = await send('GET', `/${ref}`, { headers: { accept: 'application/octet-stream' }, maxBytes });
      if (res.status === 200) return readBody(res, maxBytes);
      if (res.status === 202) throw new ReserveError('pending', 'arweave: the transaction is known but its data is not served yet (pending) — not a missing copy');
      if (res.status === 404) return null;
      if (res.status === 410) throw new ReserveError('get_failed', 'arweave: the transaction failed (410) — the network dropped it');
      throw new ReserveError('get_failed', `arweave GET /{id} answered ${res.status}`);
    },
    async headObject(ref) {
      if (!ID_RE.test(String(ref))) throw new ReserveError('get_failed', 'arweave: not a transaction id');
      const meta = await send('GET', `/tx/${ref}`, { headers: { accept: 'application/json' } });
      if (meta.status === 404) return null;
      if (meta.status === 202) return { bytes: null, sha256: null, status: 'pending' };
      if (meta.status !== 200) throw new ReserveError('get_failed', `arweave GET /tx/{id} answered ${meta.status}`);
      const body = await json(meta);
      const size = body && DIGITS.test(String(body.data_size)) ? Number(body.data_size) : null;
      const st = await send('GET', `/tx/${ref}/status`, { headers: { accept: 'application/json' } });
      if (st.status === 200) { const s = await json(st); return { bytes: size, sha256: null, status: 'confirmed', block_height: Number.isSafeInteger(s?.block_height) ? s.block_height : null, confirmations: Number.isSafeInteger(s?.number_of_confirmations) ? s.number_of_confirmations : null }; }
      if (st.status === 202) return { bytes: size, sha256: null, status: 'pending' };
      if (st.status === 404) return null;
      throw new ReserveError('get_failed', `arweave GET /tx/{id}/status answered ${st.status}`);
    },
  };
  return driver;
}
