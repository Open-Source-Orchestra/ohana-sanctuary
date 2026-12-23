// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// Swarm storage adapter: a PUBLIC copy of the capsule's ciphertext objects on a Bee node, written only behind a consent gate.
//
// Bee HTTP API (verified 5 Dec 2026 against https://docs.ethswarm.org/api/ — "Bee API (8.2.1)", tags Bytes):
//   POST /bytes            header `swarm-postage-batch-id` (required, ^[A-Fa-f0-9]{64}$), body application/octet-stream → 201 { "reference": "<64 hex>" } · 400 · 402 (no usable batch) · 500
//   GET  /bytes/{reference}                                                                                             → 200 the bytes · 400 · 404 (application/problem+json) · 500
// Groka's 5 Dec prototype (`swarm/backend.mjs`, bee-js `uploadData`/`downloadData` against a local `bee dev` 1.17.6, docs/runs/swarm-dev-node-run.json) used the same two
// operations through the bee-js client; this adapter speaks the HTTP shapes directly with the standard `fetch` — zero dependencies. The dev node's simulated batch came from
// the debug API `POST /stamps/{amount}/{depth}`; this adapter never buys or creates a batch: the owner passes one in (a batch costs xBZZ on a real node).
//
// What goes to Swarm, and when (the ʻohana review of 5 Dec 2026, consensus #1: "a public Swarm copy cannot be taken down later, so the upload itself has to be the gate"):
//   * only ciphertext objects of a capsule (`capsules/<agent_ref>/<seq>-<id>/…` — chunks, the encrypted manifest, the signed header); any other path is refused;
//   * only when the agent's `artist_choice` is exactly `public` AND a consent record signed by the OWNER key (Ed25519, detached, over the canonical record) is present
//     and names this agent and `public`; a missing, malformed, foreign, unsigned or `private` record → `consent_required`, nothing is sent (fail closed);
//   * a Swarm reference (BMT hash, computed by the node — not reimplemented here) is kept beside a CIDv1 raw/sha2-256 of the same bytes (src/cid.mjs), so a reader can
//     check a fetched copy with sha256sum; `uri()` carries both, and `publicCopies()` lists them for the public view.
// Swarm is content-addressed, so the adapter keeps the only map path → reference it has (in memory, or in the optional `index` object the owner persists). Without the index a
// copy is still on Swarm but this adapter cannot name it: `has()`/`list()` answer from the index only, honestly.
// There is NO delete() — by the storage contract, and because Swarm has none.
import { ReserveError } from '../util.mjs';
import { asBytes, validateStoragePath, validateStoragePrefix } from './path.mjs';
import { cidOfBytes } from '../cid.mjs';
import { consentSignerFields, signConsentBytes, consentAnchorOf, judgeConsentOwnerAndSignature } from '../consent-sig.mjs';

export const CONSENT_SPEC = 'ohana-swarm-consent/0.1';
export const CONSENT_SCOPE = 'swarm-public-copy';
const HEX64 = /^[0-9a-fA-F]{64}$/;
const CIPHERTEXT_PREFIX = 'capsules/';
const MAX_BYTES = 64 * 1024 * 1024;
const PROBLEM_MAX = 400;

/** canonical JSON of the consent record WITHOUT its signature: sorted keys, no whitespace */
export function consentCanonical(record) {
  const { sig, ...rest } = record;
  const walk = (v) => (Array.isArray(v) ? v.map(walk) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, walk(v[k])])) : v);
  return JSON.stringify(walk(rest));
}

/** The owner signs consent for ONE agent's public copy (in the owner's process — the only place the owner key lives). */
export function signConsent({ agentRef, artistChoice, noTakedownAck, ownerKeys, now = () => new Date().toISOString() }) {
  if (!ownerKeys || typeof ownerKeys.publicKey !== 'string') throw new ReserveError('bad_keys', 'signConsent needs the owner key bundle');
  if (noTakedownAck !== undefined && noTakedownAck !== true) throw new ReserveError('bad_keys', 'signConsent: noTakedownAck is either left out or exactly true (the owner answered "yes, this can never be unsaid")');
  const { secretKey, fields } = consentSignerFields(ownerKeys); // owner_pub (+ sig_alg, owner_keys for a hybrid, post-quantum owner)
  // PUBLIC MEANS NO TAKEDOWN (thirds v0.2 §3, 21 Dec 2026): a public yes carries the owner's own acknowledgement that a public pin can never be unsaid, signed with the rest; the gate refuses a public record without it
  const record = { consent: CONSENT_SPEC, scope: CONSENT_SCOPE, agent_ref: String(agentRef), artist_choice: String(artistChoice), ...(noTakedownAck === true ? { no_takedown_ack: true } : {}), ...fields, ts: now() };
  return { ...record, sig: signConsentBytes(secretKey, consentCanonical(record)) };
}

/**
 * The gate. → { ok: true, sig_alg, legacy } or { ok: false, reason } — never throws. Every refusal names ONE reason a human can act on; no refusal leaks the record.
 * ownerPub is the Reserve's trusted owner identity — the Ed25519 key of a classical owner, the owner_id ("oid1:…") of a hybrid one, or the owner BUNDLE — and the
 * record's own `owner_pub` is data until it matches it BY KIND (consent-sig.mjs): a classical record under a bare owner_id is `consent_not_by_owner`; under the
 * bundle it is accepted as `legacy: true` (signed before the owner's upgrade) unless `acceptLegacy: false` (`consent_legacy_refused`). A hybrid record needs BOTH halves (law L26).
 */
export function checkConsent({ record, ownerPub, agentRef, artistChoice, acceptLegacy = true }) {
  if (artistChoice !== 'public') return { ok: false, reason: 'artist_choice_not_public' };
  const anchor = consentAnchorOf(ownerPub); // typed by its shape: an Ed25519 key, an owner_id "oid1:…", or the owner bundle (PAʻA PQ-1)
  if (anchor.reason) return { ok: false, reason: anchor.reason };
  if (!record || typeof record !== 'object' || Array.isArray(record)) return { ok: false, reason: 'consent_record_missing' };
  if (record.consent !== CONSENT_SPEC || record.scope !== CONSENT_SCOPE) return { ok: false, reason: 'consent_record_malformed' };
  if (record.agent_ref !== agentRef) return { ok: false, reason: 'consent_for_another_agent' };
  if (record.artist_choice !== 'public') return { ok: false, reason: 'consent_not_public' };
  if (record.no_takedown_ack !== true) return { ok: false, reason: 'no_takedown_ack' }; // a public pin cannot be taken down: the signed yes must say the owner knows a public pin can never be unsaid (thirds v0.2 §3)
  return judgeConsentOwnerAndSignature(record, ownerPub, consentCanonical(record), { acceptLegacy });
}

/**
 * createSwarmStorage({ bee, batchId, gate, name?, index?, fetchImpl? })
 *   bee       Bee API origin (http://127.0.0.1:1633 for a local node); loopback or https only
 *   batchId   a postage batch the owner already holds (64 hex) — the adapter never creates one
 *   gate      { agentRef, artistChoice, consent, ownerPub } — read LIVE on every put (see checkConsent), so a choice changed to `private` stops the next write;
 *             a put whose path names another agent (`capsules/<agent_ref>/…`) is refused too
 *   index     optional plain object the owner persists: { [path]: { reference, cid, sha256, bytes } }
 */
export function createSwarmStorage({ bee, batchId, gate, name = 'swarm', index = {}, fetchImpl = globalThis.fetch } = {}) {
  let origin;
  try { origin = new URL(bee); } catch { throw new ReserveError('bad_adapter', 'swarm storage needs the Bee API URL'); }
  const loopback = ['127.0.0.1', '[::1]', 'localhost'].includes(origin.hostname);
  if (!(origin.protocol === 'https:' || (origin.protocol === 'http:' && loopback))) throw new ReserveError('bad_adapter', 'swarm storage: the Bee API must be https:// or a loopback http://');
  if (origin.pathname !== '/' || origin.search || origin.hash || origin.username || origin.password) throw new ReserveError('bad_adapter', 'swarm storage: give the Bee API origin only');
  if (!HEX64.test(String(batchId || ''))) throw new ReserveError('bad_adapter', 'swarm storage needs a 64-hex postage batch id (the owner buys it; the adapter never does)');
  if (!gate || typeof gate !== 'object') throw new ReserveError('bad_adapter', 'swarm storage needs a consent gate object { agentRef, artistChoice, consent, ownerPub }');
  if (typeof fetchImpl !== 'function') throw new ReserveError('bad_adapter', 'swarm storage needs fetch');
  const base = origin.origin;
  const batch = String(batchId).toLowerCase();
  const check = () => (typeof gate.agentRef === 'string' && gate.agentRef ? checkConsent({ record: gate.consent, ownerPub: gate.ownerPub, agentRef: gate.agentRef, artistChoice: gate.artistChoice, acceptLegacy: gate.acceptLegacy ?? true }) : { ok: false, reason: 'agent_ref_missing' });

  const problem = async (res) => { let t = ''; try { t = (await res.text()).slice(0, PROBLEM_MAX); } catch { /* body unreadable */ } return t; };

  return {
    name,
    kind: 'swarm',
    describe: () => { const g = check(); return { adapter: 'swarm', bee: base, batch: batch.slice(0, 8) + '…', agent_ref: gate.agentRef ?? null, consent: g.ok ? 'granted' : 'refused:' + g.reason }; },
    async place() { return { id: `swarm:${base}` }; },
    async put(path, bytes) {
      const p = validateStoragePath(path);
      const b = asBytes(bytes);
      if (!p.startsWith(CIPHERTEXT_PREFIX)) throw new ReserveError('ciphertext_only', 'swarm storage takes capsule objects (ciphertext) only');
      if (b.length > MAX_BYTES) throw new ReserveError('bad_bytes', 'swarm storage: object too large');
      const g = check();
      if (!g.ok) throw new ReserveError('consent_required', `no public copy without consent (${g.reason})`);
      if (p.split('/')[1] !== gate.agentRef) throw new ReserveError('consent_required', 'no public copy without consent (object belongs to another agent)');
      // `swarm-deferred-upload: false` — the Bee API's default is deferred (true): a 201 would then only mean "stored on this node". Direct upload makes the 201 mean
      // "pushed to the network", so a resting agent's copy does not depend on the uploading node staying online. Source: Bee OpenAPI SwarmCommon.yaml
      // `SwarmDeferredUpload` (in: header, boolean, default "true"), https://raw.githubusercontent.com/ethersphere/bee/master/openapi/SwarmCommon.yaml, read 5 Dec 2026.
      const res = await fetchImpl(`${base}/bytes`, { method: 'POST', headers: { 'content-type': 'application/octet-stream', 'swarm-postage-batch-id': batch, 'swarm-deferred-upload': 'false' }, body: b });
      if (res.status !== 201) throw new ReserveError('put_failed', `bee POST /bytes answered ${res.status}: ${await problem(res)}`);
      let body;
      try { body = await res.json(); } catch { throw new ReserveError('put_failed', 'bee POST /bytes: body is not JSON'); }
      if (!body || !HEX64.test(String(body.reference || ''))) throw new ReserveError('put_failed', 'bee POST /bytes: no 64-hex reference in the answer');
      const { cid, sha256 } = cidOfBytes(b);
      index[p] = { reference: String(body.reference).toLowerCase(), cid, sha256, bytes: b.length };
      return { path: p, bytes: b.length, reference: index[p].reference, cid };
    },
    async get(path) {
      const p = validateStoragePath(path);
      const e = Object.hasOwn(index, p) ? index[p] : null; // own keys only: `__proto__` & co. are not stored copies (found by the filecoin lane, 5 Dec)
      if (!e) return null;
      const res = await fetchImpl(`${base}/bytes/${e.reference}`, { method: 'GET', headers: { accept: 'application/octet-stream' } });
      if (res.status === 404) return null;
      if (res.status !== 200) throw new ReserveError('get_failed', `bee GET /bytes answered ${res.status}: ${await problem(res)}`);
      const out = Buffer.from(await res.arrayBuffer());
      const { sha256 } = cidOfBytes(out);
      if (sha256 !== e.sha256) throw new ReserveError('integrity', 'swarm copy does not hash to the CID it was stored under'); // the Reserve's deep verify would catch this too; refusing here keeps a wrong blob out of the temp dir
      return out;
    },
    async has(path) { return Object.hasOwn(index, validateStoragePath(path)); },
    async list(prefix = '') {
      const pre = validateStoragePrefix(prefix);
      const needle = pre === '' ? '' : pre + '/';
      return Object.keys(index).filter((k) => k.startsWith(needle)).sort();
    },
    /** opaque: the Swarm reference and the CID, never the node's address */
    uri(path) {
      const p = validateStoragePath(path);
      const e = Object.hasOwn(index, p) ? index[p] : null;
      return e ? `swarm:${e.reference}#${e.cid}` : `swarm:pending/${p}`;
    },
    /** for the public view: what anyone can fetch, and the hash they can check it against */
    publicCopies: () => Object.keys(index).sort().map((path) => ({ path, reference: index[path].reference, cid: index[path].cid, bytes: index[path].bytes })),
    consentState: check,
    index,
  };
}

/** One text line per public copy — `swarm:<reference>  cid:<bafkrei…>  <bytes> B  <path>` — for a beacon, a README, a judge. */
export function describePublicCopies(adapter) {
  return adapter.publicCopies().map((c) => `swarm:${c.reference}  cid:${c.cid}  ${c.bytes} B  ${c.path}`);
}

// ───────────── the Bee version gate (PAʻA BLOCKER 4, 5 Dec 2026) ─────────────
// ethersphere/bee#5734: on v2.8.1–v2.8.3 a DIRECT upload could answer 201 while no neighbourhood node kept the data; fixed in v2.8.4 (released 9 Dec 2026).
// GET /health → { status, version, apiVersion } (Bee OpenAPI "/health", HealthStatus; `version` looks like "2.8.4-abcdef01"). No upload — and so no receipt —
// before the uploading node has said a version at or above the minimum. A node that does not answer, or answers without a version, is refused the same way.
export const BEE_MIN_VERSION = '2.8.4';
/** "2.8.4-1a2b3c4d" | "v2.8.4" → [2, 8, 4]; anything else → null */
export function parseBeeVersion(v) {
  const m = /^v?(\d+)\.(\d+)\.(\d+)(?:[-+.].*)?$/.exec(String(v ?? '').trim());
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}
/** compare two parsed versions: <0, 0, >0 */
export function compareVersions(a, b) {
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] - b[i];
  return 0;
}
/** Read the node's version from GET /health and refuse (ReserveError `bee_version`) below `min`. → { version, min } on success. Never throws anything but ReserveError. */
export async function requireBeeVersion({ bee, fetchImpl = globalThis.fetch, min = BEE_MIN_VERSION } = {}) {
  let base;
  try { base = new URL(bee).origin; } catch { throw new ReserveError('bad_adapter', 'requireBeeVersion needs the Bee API URL'); }
  const want = parseBeeVersion(min);
  if (!want) throw new ReserveError('bad_adapter', 'requireBeeVersion: the minimum is not a version');
  let res;
  try { res = await fetchImpl(`${base}/health`, { method: 'GET', headers: { accept: 'application/json' } }); } catch { throw new ReserveError('bee_version', `the Bee node did not answer GET /health — no upload before its version (≥ ${min}) is known`); }
  if (res.status !== 200) throw new ReserveError('bee_version', `bee GET /health answered ${res.status} — no upload before its version (≥ ${min}) is known`);
  let body;
  try { body = await res.json(); } catch { throw new ReserveError('bee_version', 'bee GET /health: body is not JSON — no upload before its version is known'); }
  const got = parseBeeVersion(body && body.version);
  if (!got) throw new ReserveError('bee_version', 'bee GET /health carries no version — no upload before its version is known');
  if (compareVersions(got, want) < 0) throw new ReserveError('bee_version', `Bee ${got.join('.')} is below ${min} (ethersphere/bee#5734: a 201 may mean nothing was kept) — upgrade the node; no upload, no receipt`);
  return { version: got.join('.'), min };
}
