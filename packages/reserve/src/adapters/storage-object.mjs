// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// Object storage adapter: ONE set of rules for every cloud the owner may choose for the HOME/cloud third of the Memory-in-Thirds design (lane `cloud-storage`, 20 Dec 2026,
// after Shaka's order "user choice for the 3rd — google, notion, fileverse, or aws or all of them — and we can keep adding"). A provider is a thin DRIVER under
// src/adapters/drivers/ (s3 · gdrive · notion · fileverse, registered in src/adapters/providers.json); this file is the adapter the Reserve sees. Adding a provider =
// one driver file + one fake + one registry row (test/providers.test.mjs holds that promise).
//
// Driver contract (what this adapter calls, nothing else):
//   kind            's3' | 'gdrive' | 'notion' | 'fileverse' | …  (a registry row)
//   exposure        'private-cloud' (the owner's account; readable only with the owner's credentials) | 'public-network' (a public pin: anyone with the id can read)
//   describe()      plain JSON for humans — never a token, key or secret (tested: a driver's describe() is scanned for its own credentials)
//   place()         a string naming the account the bytes land in (bucket · folder id · page id · portal) — the adapter's place() is `<kind>:<that>`
//   putObject(key, bytes) → { ref }      ref = what the provider calls the object (an object key, a file id, a page id, a file id on a portal)
//   getObject(ref) → Uint8Array | null  null = the provider says "not found" (a missing copy; the Reserve tries the next copy)
//   headObject?(ref) → { bytes, sha256? } | null      listObjects?(prefix) → [{ key, ref }]     (optional; the owner's live check uses them)
//   isRef?(ref) → boolean   the provider's own id shape (a Drive file id, a Notion page id); the index check and every put answer are held to it when present
//   limits          { maxBytes }  — the largest object one put may send on this provider (from the provider's documentation, cited in the driver header)
//
// Rules, each with a test (test/object-storage.test.mjs):
//   * ciphertext only — `capsules/<agent_ref>/<seq>-<id>/…` (chunks, the encrypted manifest, the signed header); anything else is `ciphertext_only`. A cloud account
//     is the owner's, but the owner's credentials can leak, a provider can be subpoenaed or breached, a page can be shared by mistake — plaintext never goes;
//   * the upload is the gate — a byte leaves only when the owner's live choice for this agent is exactly `ciphertext-copy` AND an Ed25519 consent record
//     `ohana-cloud-consent/0.1` (scope `cloud-ciphertext-copy`), signed by the OWNER key the Reserve trusts, names this agent, this provider kind, this account and
//     this exposure; for a `public-network` provider the agent's `artist_choice` must also be exactly `public` (the swarm rule: a public pin cannot be taken down).
//     The gate is read LIVE at every put, so a choice flipped to `private` stops the NEXT write; every refusal names ONE reason a human can act on;
//   * an object whose path names another agent is refused whatever the record says;
//   * `env.OHANA_CLOUD_PAUSED === '1'` in the environment the owner hands in stops every put (`paused`) — the library never reads the process environment itself (law-lint);
//   * size: a put larger than the driver's `limits.maxBytes` is `bad_bytes` before anything is sent;
//   * the index { [path]: { ref, sha256, cid, bytes } } is plain JSON the OWNER persists; checked at start (`bad_index`), read by own keys only; `cid` is the CIDv1
//     raw/sha2-256 of the bytes (src/cid.mjs), so anyone can check a downloaded copy with sha256sum; has()/list() answer from the index only — honestly: without
//     it a copy is still at the provider but this adapter cannot name it (listObjects() is the owner's tool for that, not the Reserve's);
//   * get() re-hashes what came back and refuses `integrity` on a mismatch (the Reserve treats that as a tampered copy, spec §8);
//   * uri(path) = `<kind>:<ref>#<cid>` — opaque, never the endpoint, the account or a token; place() = `<kind>:<account>`;
//   * NO delete — by the storage contract (law L5); a provider's own trash/lifecycle is the owner's hands, outside the Reserve;
//   * never log, return or quote a token: describe() is `{ adapter, ...driver.describe(), agent_ref, consent, objects }` and a refusal quotes a body, never a header.
import { ReserveError } from '../util.mjs';
import { asBytes, validateStoragePath, validateStoragePrefix } from './path.mjs';
import { cidOfBytes, cidFromSha256Hex } from '../cid.mjs';
import { consentSignerFields, signConsentBytes, consentAnchorOf, judgeConsentOwnerAndSignature } from '../consent-sig.mjs';

export const CLOUD_CONSENT_SPEC = 'ohana-cloud-consent/0.1';
export const CLOUD_CONSENT_SCOPE = 'cloud-ciphertext-copy';
export const CLOUD_COPY_CHOICE = 'ciphertext-copy';
export const EXPOSURES = Object.freeze(['private-cloud', 'public-network']);
export const PAUSE_VAR = 'OHANA_CLOUD_PAUSED';
const CIPHERTEXT_PREFIX = 'capsules/';
const HEX64 = /^[0-9a-f]{64}$/;
const REF_MAX = 2048;
const KIND_RE = /^[a-z][a-z0-9-]{0,30}$/;

/** canonical JSON of a consent record WITHOUT its signature: sorted keys, no whitespace (the form the swarm and filecoin gates sign; the spec/scope fields keep them apart) */
export function cloudConsentCanonical(record) {
  const { sig, ...rest } = record;
  const walk = (v) => (Array.isArray(v) ? v.map(walk) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, walk(v[k])])) : v);
  return JSON.stringify(walk(rest));
}

/**
 * The owner signs consent for ONE agent's ciphertext copy on ONE provider account (in the owner's process — the only place the owner key lives).
 *   provider  the driver kind (`s3`, `gdrive`, …)   account  the driver's place() string   exposure  'private-cloud' | 'public-network'
 */
export function signCloudConsent({ agentRef, provider, account, exposure = 'private-cloud', choice = CLOUD_COPY_CHOICE, noTakedownAck, ownerKeys, now = () => new Date().toISOString() }) {
  if (!ownerKeys || typeof ownerKeys.publicKey !== 'string') throw new ReserveError('bad_keys', 'signCloudConsent needs the owner key bundle');
  if (!EXPOSURES.includes(exposure)) throw new ReserveError('bad_keys', 'signCloudConsent: exposure must be private-cloud or public-network');
  if (noTakedownAck !== undefined && noTakedownAck !== true) throw new ReserveError('bad_keys', 'signCloudConsent: noTakedownAck is either left out or exactly true (the owner answered "yes, this can never be unsaid")');
  const { secretKey, fields } = consentSignerFields(ownerKeys); // owner_pub (+ sig_alg, owner_keys for a hybrid, post-quantum owner)
  // PUBLIC MEANS NO TAKEDOWN (thirds v0.2 §3, 21 Dec 2026): a yes to a public-network provider carries the owner's own acknowledgement, signed with the rest — the gate refuses a record without it
  const record = { consent: CLOUD_CONSENT_SPEC, scope: CLOUD_CONSENT_SCOPE, provider: String(provider), account: String(account), exposure, agent_ref: String(agentRef), choice: String(choice), ...(noTakedownAck === true ? { no_takedown_ack: true } : {}), ...fields, ts: now() };
  return { ...record, sig: signConsentBytes(secretKey, cloudConsentCanonical(record)) };
}

/**
 * The gate. → { ok: true } or { ok: false, reason } — never throws; every refusal names ONE reason and none leaks the record.
 * ownerPub is the Reserve's trusted owner key (b64u): the record's own `owner_pub` is data until it equals it.
 * `ts` is signed and, BY DESIGN, not an expiry: a consent stands until the owner's live `choice` says otherwise (revocation is the live choice, read at every put — the
 * swarm and filecoin gates work the same way). An owner who wants a yes to age out passes `maxAgeDays` (gate option): a record older than that, or without a readable
 * `ts`, is `consent_expired` and the owner signs again. PAʻA CLOUD-10 named the choice; this is it, written down.
 */
export function checkCloudConsent({ record, ownerPub, agentRef, choice, provider, account, exposure, artistChoice, maxAgeDays, acceptLegacy = true, now = () => Date.now() }) {
  if (choice !== CLOUD_COPY_CHOICE) return { ok: false, reason: 'choice_not_ciphertext_copy' };
  if (exposure === 'public-network' && artistChoice !== 'public') return { ok: false, reason: 'artist_choice_not_public' }; // a public pin is a public copy: the swarm rule applies
  const anchor = consentAnchorOf(ownerPub); // typed by its shape: an Ed25519 key, an owner_id "oid1:…", or the owner bundle (PAʻA PQ-1)
  if (anchor.reason) return { ok: false, reason: anchor.reason };
  if (!record || typeof record !== 'object' || Array.isArray(record)) return { ok: false, reason: 'consent_record_missing' };
  if (record.consent !== CLOUD_CONSENT_SPEC || record.scope !== CLOUD_CONSENT_SCOPE) return { ok: false, reason: 'consent_record_malformed' };
  if (record.provider !== provider) return { ok: false, reason: 'consent_for_another_provider' };
  if (record.account !== account) return { ok: false, reason: 'consent_for_another_account' };
  if (record.exposure !== exposure) return { ok: false, reason: 'consent_for_another_exposure' };
  if (exposure === 'public-network' && record.no_takedown_ack !== true) return { ok: false, reason: 'no_takedown_ack' }; // a public pin cannot be taken down: the signed yes must say the owner knows it can never be unsaid (thirds v0.2 §3)
  if (record.agent_ref !== agentRef) return { ok: false, reason: 'consent_for_another_agent' };
  if (record.choice !== CLOUD_COPY_CHOICE) return { ok: false, reason: 'consent_not_ciphertext_copy' };
  // owner BY KIND, then the signature: a classical record under the owner bundle is `legacy: true` (refused with acceptLegacy: false); a hybrid record needs BOTH halves (law L26)
  const s = judgeConsentOwnerAndSignature(record, ownerPub, cloudConsentCanonical(record), { acceptLegacy });
  if (!s.ok) return { ok: false, reason: s.reason };
  if (maxAgeDays !== undefined) {
    if (!(Number.isFinite(maxAgeDays) && maxAgeDays > 0)) return { ok: false, reason: 'consent_max_age_malformed' };
    const signedAt = Date.parse(String(record.ts)); // the signature already covers ts, so an edited stamp fails above
    if (!Number.isFinite(signedAt) || now() - signedAt > maxAgeDays * 86_400_000) return { ok: false, reason: 'consent_expired' };
  }
  return { ok: true, sig_alg: s.sig_alg, legacy: s.legacy };
}

/** Validate a driver object against the contract above. Throws bad_adapter. */
export function assertObjectDriver(d) {
  const bad = (why) => new ReserveError('bad_adapter', `object storage driver: ${why}`);
  if (!d || typeof d !== 'object') throw bad('needs a driver object');
  if (typeof d.kind !== 'string' || !KIND_RE.test(d.kind)) throw bad('kind must be a short lower-case name');
  if (!EXPOSURES.includes(d.exposure)) throw bad('exposure must be private-cloud or public-network');
  for (const m of ['describe', 'place', 'putObject', 'getObject']) if (typeof d[m] !== 'function') throw bad(`lacks ${m}()`);
  for (const m of ['headObject', 'listObjects', 'isRef']) if (d[m] !== undefined && typeof d[m] !== 'function') throw bad(`${m} must be a function when present`);
  if (!d.limits || !Number.isSafeInteger(d.limits.maxBytes) || d.limits.maxBytes < 1) throw bad('limits.maxBytes must be a positive integer');
  const acc = d.place();
  if (typeof acc !== 'string' || acc.length === 0 || acc.length > 512) throw bad('place() must name the account as a non-empty string');
  for (const verb of ['delete', 'remove', 'deleteObject', 'removeObject', 'purge']) if (typeof d[verb] === 'function') throw bad(`exposes ${verb}() — a storage driver may not hold a deleting method, law L5`);
  return d;
}

/** a usable object reference: a short string without control characters — and, when the driver knows its provider's id shape, one it accepts */
const validRef = (ref, driver) => typeof ref === 'string' && ref.length > 0 && ref.length <= REF_MAX && !/[\u0000-\u001f\u007f]/.test(ref) && (typeof driver.isRef !== 'function' || driver.isRef(ref) === true);

/** Validate one index entry the owner hands back (a JSON file can be edited by anyone who can write it). → the entry, or throws bad_index. */
function checkIndexEntry(e, maxBytes, driver) {
  const bad = (why) => new ReserveError('bad_index', `cloud index entry is malformed (${why})`);
  if (!e || typeof e !== 'object' || Array.isArray(e)) throw bad('not an object');
  if (!validRef(e.ref, driver)) throw bad('ref');
  if (!Number.isSafeInteger(e.bytes) || e.bytes < 0 || e.bytes > maxBytes) throw bad('bytes');
  if (typeof e.sha256 !== 'string' || !HEX64.test(e.sha256) || e.cid !== cidFromSha256Hex(e.sha256)) throw bad('cid/sha256');
  return e;
}

const errName = (e) => String((e && (e.name || e.code)) || 'Error').replace(/[^A-Za-z0-9_]/g, '').slice(0, 60) || 'Error';
/** a driver's own ReserveError passes through; anything else becomes `code` with the error's NAME only (a provider SDK's message may echo a request, headers included) */
const asReserveError = (e, code, what) => (e instanceof ReserveError ? e : new ReserveError(code, `${what} (${errName(e)})`));

/**
 * createObjectStorage({ driver, gate, name?, index?, env? })
 *   driver  see the contract in the header (src/adapters/drivers/*.mjs, or a test's own)
 *   gate    { agentRef, choice, consent, ownerPub, artistChoice?, maxAgeDays? } — read LIVE at every put (checkCloudConsent); no maxAgeDays = the record never ages out (by design: revocation is the live choice)
 *   index   optional plain object the owner persists (JSON-safe), checked at start
 *   env     the environment the owner hands in (`{ OHANA_CLOUD_PAUSED: '1' }` pauses every put); this library reads no process environment
 */
export function createObjectStorage({ driver, gate, name, index = {}, env = {}, readBack = true } = {}) {
  if (typeof readBack !== 'boolean') throw new ReserveError('bad_adapter', 'object storage: readBack must be true or false (default true — a put counts only after the second read-back)');
  assertObjectDriver(driver);
  if (!gate || typeof gate !== 'object') throw new ReserveError('bad_adapter', 'object storage needs a consent gate object { agentRef, choice, consent, ownerPub }');
  if (!index || typeof index !== 'object' || Array.isArray(index)) throw new ReserveError('bad_adapter', 'object storage: index must be a plain object');
  if (!env || typeof env !== 'object') throw new ReserveError('bad_adapter', 'object storage: env must be an object');
  const kind = driver.kind;
  const account = driver.place();
  const maxBytes = driver.limits.maxBytes;
  for (const [p, e] of Object.entries(index)) { validateStoragePath(p); checkIndexEntry(e, maxBytes, driver); }
  const check = () => (typeof gate.agentRef === 'string' && gate.agentRef
    ? checkCloudConsent({ record: gate.consent, ownerPub: gate.ownerPub, agentRef: gate.agentRef, choice: gate.choice, provider: kind, account, exposure: driver.exposure, artistChoice: gate.artistChoice, acceptLegacy: gate.acceptLegacy ?? true, ...(gate.maxAgeDays !== undefined ? { maxAgeDays: gate.maxAgeDays } : {}) })
    : { ok: false, reason: 'agent_ref_missing' });
  const entry = (p) => (Object.hasOwn(index, p) ? index[p] : null);

  return {
    name: name ?? kind,
    kind,
    exposure: driver.exposure,
    describe: () => {
      const g = check();
      const d = driver.describe();
      return { adapter: kind, ...(d && typeof d === 'object' ? d : {}), exposure: driver.exposure, agent_ref: gate.agentRef ?? null, consent: g.ok ? 'granted' : 'refused:' + g.reason, objects: Object.keys(index).length };
    },
    /** one provider account is ONE place: two adapters on the same bucket/folder/page count as one copy (spec §6) */
    async place() { return { id: `${kind}:${account}` }; },
    async put(path, bytes) {
      const p = validateStoragePath(path);
      const b = asBytes(bytes);
      if (!p.startsWith(CIPHERTEXT_PREFIX)) throw new ReserveError('ciphertext_only', `${kind} storage takes capsule objects (ciphertext) only`);
      if (b.length > maxBytes) throw new ReserveError('bad_bytes', `${kind} storage: object larger than one put may send on this provider (${maxBytes} bytes)`);
      if (env[PAUSE_VAR] === '1') throw new ReserveError('paused', `${kind} storage is paused (${PAUSE_VAR}=1 in the environment the owner handed in)`);
      const g = check();
      if (!g.ok) throw new ReserveError('consent_required', `no cloud copy without the owner's consent (${g.reason})`);
      if (p.split('/')[1] !== gate.agentRef) throw new ReserveError('consent_required', 'no cloud copy without the owner\'s consent (object belongs to another agent)');
      let res;
      try { res = await driver.putObject(p, b); } catch (e) { throw asReserveError(e, 'put_failed', `${kind} put refused`); }
      if (!res || typeof res !== 'object' || !validRef(res.ref, driver)) throw new ReserveError('put_failed', `${kind} put: the driver returned no usable object reference`);
      const { cid, sha256 } = cidOfBytes(b);
      // the SECOND read-back (PAʻA BLOCKER 4, the cloud twin of Swarm's independent read): the put's own answer proves nothing; the object is fetched again under the
      // reference the driver returned and must hash to what was sent — only then is it in the index (and so countable as a copy). headObject (when the driver has one)
      // must agree on the size first; a gateway that overwrote, truncated or lost the bytes fails here, not at restore time.
      if (readBack) {
        if (typeof driver.headObject === 'function') {
          let h = null;
          try { h = await driver.headObject(res.ref); } catch (e) { throw asReserveError(e, 'put_failed', `${kind} put: the read-back HEAD failed`); }
          if (!h || typeof h !== 'object' || h.bytes !== b.length) throw new ReserveError('put_failed', `${kind} put: the read-back HEAD does not report the size sent — the copy is not counted`);
          if (h.sha256 !== undefined && h.sha256 !== null && String(h.sha256).toLowerCase() !== sha256) throw new ReserveError('put_failed', `${kind} put: the read-back HEAD reports another sha-256 — the copy is not counted`);
        }
        let back;
        try { back = await driver.getObject(res.ref); } catch (e) { throw asReserveError(e, 'put_failed', `${kind} put: the read-back GET failed`); }
        if (!(back instanceof Uint8Array) || back.length !== b.length || cidOfBytes(Buffer.from(back)).sha256 !== sha256) throw new ReserveError('put_failed', `${kind} put: the read-back GET did not return the bytes sent — the copy is not counted`);
      }
      index[p] = { ref: res.ref, sha256, cid, bytes: b.length };
      return { path: p, bytes: b.length, ref: res.ref, cid, read_back: readBack };
    },
    async get(path) {
      const p = validateStoragePath(path);
      const e = entry(p);
      if (!e) return null;
      let raw;
      try { raw = await driver.getObject(e.ref); } catch (err) { throw asReserveError(err, 'get_failed', `${kind} download failed`); }
      if (raw === null || raw === undefined) return null;
      if (!(raw instanceof Uint8Array)) throw new ReserveError('get_failed', `${kind} download: not bytes`);
      const out = Buffer.from(raw);
      if (out.length !== e.bytes) throw new ReserveError('integrity', `${kind} copy has another length than the one stored`);
      if (cidOfBytes(out).sha256 !== e.sha256) throw new ReserveError('integrity', `${kind} copy does not hash to the CID it was stored under`);
      return out;
    },
    async has(path) { return entry(validateStoragePath(path)) !== null; },
    async list(prefix = '') {
      const pre = validateStoragePrefix(prefix);
      const needle = pre === '' ? '' : pre + '/';
      return Object.keys(index).filter((k) => k.startsWith(needle)).sort();
    },
    /** opaque: the provider's reference and our CID, never the endpoint, the account or a token */
    uri(path) {
      const p = validateStoragePath(path);
      const e = entry(p);
      return e ? `${kind}:${e.ref}#${e.cid}` : `${kind}:pending/${p}`;
    },
    /** what this adapter holds, with the hash anyone can check a downloaded copy against */
    copies: () => Object.keys(index).sort().map((path) => ({ path, ref: index[path].ref, cid: index[path].cid, bytes: index[path].bytes })),
    consentState: check,
    index,
    driver,
  };
}

/** One text line per copy — `<kind>:<ref>  cid:<bafkrei…>  <bytes> B  <path>` — for a README, a judge, a beacon. */
export function describeCloudCopies(adapter) {
  return adapter.copies().map((c) => `${adapter.kind}:${c.ref}  cid:${c.cid}  ${c.bytes} B  ${c.path}`);
}
