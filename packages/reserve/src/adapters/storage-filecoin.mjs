// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// Filecoin storage adapter: a copy of the capsule's CIPHERTEXT objects on Filecoin Onchain Cloud (FOC), written only behind an owner-signed consent gate.
//
// The Reserve stays zero-dependency: this file never imports the Synapse SDK. The owner's own script builds the real client (tools/filecoin-live.mjs shows how)
// and hands it in; tests hand in test/helpers/fake-synapse.mjs. What this adapter calls on it — the shapes verified on 5 Dec 2026 against the live docs:
//   client.chain.id                       number — 314159 calibration · 314 mainnet (https://docs.filecoin.cloud/resources/devnet/ "Network Support";
//                                         `Synapse.chain` is a viem chain: https://docs.filecoin.cloud/reference/filoz/synapse-sdk/synapse/interfaces/filecoinchain/)
//   client.storage.upload(bytes, opts?)   → { pieceCid, size, complete, requestedCopies, copies: [{ providerId, dataSetId, pieceId, role, retrievalUrl, isNewDataSet }],
//                                         failedAttempts } — throws StoreError / CommitError only when NO copy committed; `complete` must be checked
//                                         (https://docs.filecoin.cloud/developer-guides/storage/upload-pipeline/ ; .../synapse/interfaces/uploadresult/ ; .../copyresult/:
//                                         providerId, dataSetId and pieceId are bigint)
//   client.storage.download({ pieceCid }) → Uint8Array, from any provider that holds the piece (https://docs.filecoin.cloud/developer-guides/storage/storage-operations/)
//   client.payments.accountSummary()      optional, read-only → { runwayInEpochs, … } for proof() (https://docs.filecoin.cloud/developer-guides/payments/payment-operations/)
//   Package: @filoz/synapse-sdk 3.2.0 (npm "latest", published 3 Dec 2026, licence "Apache-2.0 OR MIT", peer dependency viem) — used by the owner's script only.
//
// Rules, each with a test (test/filecoin.test.mjs):
//   * ciphertext only — `capsules/<agent_ref>/<seq>-<id>/…` (chunks, the encrypted manifest, the signed header); anything else is `ciphertext_only`;
//   * the upload is the gate — a byte leaves only when the owner's live choice for this agent is exactly `ciphertext-copy` AND an Ed25519 consent record,
//     signed by the OWNER key the Reserve trusts, names this agent, the network `filecoin` and this chain (`calibration` | `mainnet`); a choice flipped to
//     `private` stops the NEXT write. Unlike the swarm gate (`artist_choice: public`), this consent does NOT say the memory is public: it says "a ciphertext
//     copy of this agent's capsule may live on a public network" — the private layer may go, encrypted, with the owner's yes (docs/STORAGE-FILECOIN.md);
//   * calibration by default; mainnet only with `allowMainnet: true` AND `OHANA_MAINNET=1` in the environment the owner hands in (`env`; this library never
//     reads the process environment itself — law-lint), re-checked at every write; the client's chain id must be the one the network names;
//   * size limits from the docs (https://docs.filecoin.cloud/developer-guides/synapse/ "Size Constraints"): minimum 127 bytes, maximum 68,182,605,824 bytes
//     (SIZE_CONSTANTS.MIN_UPLOAD_SIZE / MAX_UPLOAD_SIZE). A smaller object (a capsule.sig is) is padded with zero bytes to 127; the index keeps its true length
//     and sha-256, and get() returns exactly the original bytes after checking that the padding is zeros;
//   * no metadata is sent: data-set and piece metadata are public, on chain;
//   * the PieceCID the service returns must parse as a v2 PieceCID (FRC-0069, src/piece-cid.mjs), claim exactly the number of bytes we sent AND be the one those bytes
//     make — we recompute it (CommP: fr32 + the sha256-trunc254 tree, held to FRC-0069's own cases; `verifyPieceRoot: false` skips only the recomputation); beside it the
//     index keeps OUR sha-256 and CIDv1 raw (src/cid.mjs), so anyone can check a downloaded copy with sha256sum; get() re-hashes and refuses `integrity`;
//   * the index { [path]: { pieceCid, cid, sha256, bytes, padded_to?, complete, requested, copies: [{ providerId, dataSetId, pieceId, role }] } } is plain JSON
//     (ids as decimal strings) that the OWNER persists; has()/list() answer from it only — honestly: without it a copy is still on Filecoin but cannot be named here;
//   * NO delete — by the storage contract (law L5), and because nothing here can make bytes vanish from every place: FOC can schedule a piece's removal or
//     terminate a data set's service (the owner's own hands, outside the Reserve), and a data set lives while it is paid (30-day lockup; docs/STORAGE-FILECOIN.md).
import { ReserveError } from '../util.mjs';
import { asBytes, validateStoragePath, validateStoragePrefix } from './path.mjs';
import { cidOfBytes, cidFromSha256Hex } from '../cid.mjs';
import { parsePieceCidV2, pieceCidOf } from '../piece-cid.mjs';
import { consentSignerFields, signConsentBytes, consentAnchorOf, judgeConsentOwnerAndSignature } from '../consent-sig.mjs';

export const FILECOIN_CONSENT_SPEC = 'ohana-filecoin-consent/0.1';
export const FILECOIN_CONSENT_SCOPE = 'filecoin-network-copy';
export const COPY_CHOICE = 'ciphertext-copy';
export const FILECOIN_NETWORKS = Object.freeze({ calibration: 314159, mainnet: 314 }); // chain ids: https://docs.filecoin.cloud/resources/devnet/
export const MIN_UPLOAD_SIZE = 127; // https://docs.filecoin.cloud/developer-guides/synapse/ — "Minimum: 127 bytes (128 bytes padded, required for PieceCID calculation)"
export const MAX_UPLOAD_SIZE = 68_182_605_824; // same page — "Maximum: ~63.5 GiB (68,182,605,824 bytes, 64 GiB padded)"
export const EPOCHS_PER_DAY = 2880n; // one epoch is 30 seconds; a "month" is 30 days = 86,400 epochs (https://docs.filecoin.cloud/cookbooks/payments-and-storage/)
export const MAINNET_REFUSED = 'filecoin mainnet is refused: a mainnet write needs allowMainnet: true AND OHANA_MAINNET=1 in the environment the owner hands in (laws L16/L19: no mainnet spend without a specific bless); calibration is the default';
const CIPHERTEXT_PREFIX = 'capsules/';
const HEX64 = /^[0-9a-f]{64}$/;
const ID_RE = /^(0|[1-9][0-9]{0,30})$/;

/** canonical JSON of a consent record WITHOUT its signature: sorted keys, no whitespace (the same form the swarm gate signs; its own spec/scope fields keep the two apart) */
export function filecoinConsentCanonical(record) {
  const { sig, ...rest } = record;
  const walk = (v) => (Array.isArray(v) ? v.map(walk) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, walk(v[k])])) : v);
  return JSON.stringify(walk(rest));
}

/** The owner signs consent for ONE agent's ciphertext copy on ONE Filecoin chain (in the owner's process — the only place the owner key lives). */
export function signFilecoinConsent({ agentRef, chain = 'calibration', choice = COPY_CHOICE, ownerKeys, now = () => new Date().toISOString() }) {
  if (!ownerKeys || typeof ownerKeys.publicKey !== 'string') throw new ReserveError('bad_keys', 'signFilecoinConsent needs the owner key bundle');
  const { secretKey, fields } = consentSignerFields(ownerKeys); // owner_pub (+ sig_alg, owner_keys for a hybrid, post-quantum owner)
  const record = { consent: FILECOIN_CONSENT_SPEC, scope: FILECOIN_CONSENT_SCOPE, network: 'filecoin', chain: String(chain), agent_ref: String(agentRef), choice: String(choice), ...fields, ts: now() };
  return { ...record, sig: signConsentBytes(secretKey, filecoinConsentCanonical(record)) };
}

/**
 * The gate. → { ok: true } or { ok: false, reason } — never throws; every refusal names ONE reason a human can act on and none leaks the record.
 * ownerPub is the Reserve's trusted owner key (b64u): the record's own `owner_pub` is data until it equals it. `chain` is the adapter's network.
 */
export function checkFilecoinConsent({ record, ownerPub, agentRef, choice, chain, acceptLegacy = true }) {
  if (choice !== COPY_CHOICE) return { ok: false, reason: 'choice_not_ciphertext_copy' };
  const anchor = consentAnchorOf(ownerPub); // typed by its shape: an Ed25519 key, an owner_id "oid1:…", or the owner bundle (PAʻA PQ-1)
  if (anchor.reason) return { ok: false, reason: anchor.reason };
  if (!record || typeof record !== 'object' || Array.isArray(record)) return { ok: false, reason: 'consent_record_missing' };
  if (record.consent !== FILECOIN_CONSENT_SPEC || record.scope !== FILECOIN_CONSENT_SCOPE) return { ok: false, reason: 'consent_record_malformed' };
  if (record.network !== 'filecoin') return { ok: false, reason: 'consent_for_another_network' };
  if (record.chain !== chain) return { ok: false, reason: 'consent_for_another_chain' };
  if (record.agent_ref !== agentRef) return { ok: false, reason: 'consent_for_another_agent' };
  if (record.choice !== COPY_CHOICE) return { ok: false, reason: 'consent_not_ciphertext_copy' };
  // owner BY KIND, then the signature: a classical record under the owner bundle is `legacy: true` (refused with acceptLegacy: false); a hybrid record needs BOTH halves (law L26)
  return judgeConsentOwnerAndSignature(record, ownerPub, filecoinConsentCanonical(record), { acceptLegacy });
}

/** The double lock (the hcs-anchor idea): calibration always; mainnet only with allowMainnet === true AND env.OHANA_MAINNET === '1'. Throws, never returns false. */
export function assertFilecoinNetwork({ network, allowMainnet, env }) {
  if (network === 'calibration') return;
  if (network === 'mainnet') {
    if (allowMainnet === true && env && typeof env === 'object' && env.OHANA_MAINNET === '1') return;
    throw new ReserveError('mainnet_refused', MAINNET_REFUSED);
  }
  throw new ReserveError('bad_adapter', 'filecoin network must be "calibration" or "mainnet"');
}

const errName = (e) => String((e && (e.name || e.code)) || 'Error').replace(/[^A-Za-z0-9_]/g, '').slice(0, 60) || 'Error';
const idString = (v) => { if (typeof v === 'bigint' && v >= 0n) return v.toString(); if (Number.isSafeInteger(v) && v >= 0) return String(v); if (typeof v === 'string' && ID_RE.test(v)) return v; return null; };

/** Validate one index entry the owner hands back (a JSON file can be edited by anyone who can write it). → the entry, or throws bad_index. */
function checkIndexEntry(path, e) {
  const bad = (why) => new ReserveError('bad_index', `filecoin index entry is malformed (${why})`);
  if (!e || typeof e !== 'object' || Array.isArray(e)) throw bad('not an object');
  if (!Number.isSafeInteger(e.bytes) || e.bytes < 0 || e.bytes > MAX_UPLOAD_SIZE) throw bad('bytes');
  if (typeof e.sha256 !== 'string' || !HEX64.test(e.sha256) || e.cid !== cidFromSha256Hex(e.sha256)) throw bad('cid/sha256');
  if (e.padded_to !== undefined && !(e.padded_to === MIN_UPLOAD_SIZE && e.bytes < MIN_UPLOAD_SIZE)) throw bad('padded_to');
  if (e.padded_to === undefined && e.bytes < MIN_UPLOAD_SIZE) throw bad('a small object must say how it was padded');
  let pc;
  try { pc = parsePieceCidV2(e.pieceCid); } catch { throw bad('pieceCid'); }
  if (pc.dataSize !== (e.padded_to ?? e.bytes)) throw bad('the PieceCID claims another size');
  void path;
  return e;
}

/**
 * createFilecoinStorage({ client, gate, network?, name?, index?, allowMainnet?, env?, copies?, minProviderCopies? })
 *   client     a Synapse-shaped object (see the header); built by the OWNER's script from the real SDK, never by this package
 *   gate       { agentRef, choice, consent, ownerPub } — read LIVE at every put (checkFilecoinConsent), so a choice changed to `private` stops the next write
 *   network    'calibration' (default) | 'mainnet' (double lock: allowMainnet + env.OHANA_MAINNET === '1')
 *   index      optional plain object the owner persists (JSON-safe)
 *   copies     provider copies to ask the service for (omitted: the SDK's default, 2 today); minProviderCopies: below this a put is `put_failed` (default 1)
 *   verifyPieceRoot  recompute the PieceCID from the bytes and refuse another one (default true)
 */
export function createFilecoinStorage({ client, gate, network = 'calibration', name = 'filecoin', index = {}, allowMainnet = false, env = {}, copies, minProviderCopies = 1, verifyPieceRoot = true } = {}) {
  assertFilecoinNetwork({ network, allowMainnet, env });
  if (!client || typeof client !== 'object' || !client.storage || typeof client.storage.upload !== 'function' || typeof client.storage.download !== 'function') {
    throw new ReserveError('bad_adapter', 'filecoin storage needs a Synapse-shaped client: storage.upload(bytes, options) and storage.download({ pieceCid })');
  }
  if (!client.chain || !Number.isInteger(client.chain.id)) throw new ReserveError('bad_adapter', 'filecoin storage: the client must say which chain it is on (client.chain.id)');
  if (client.chain.id !== FILECOIN_NETWORKS[network]) throw new ReserveError('network_mismatch', `filecoin storage: the client is on chain ${client.chain.id}, not on ${network}`);
  if (!gate || typeof gate !== 'object') throw new ReserveError('bad_adapter', 'filecoin storage needs a consent gate object { agentRef, choice, consent, ownerPub }');
  if (!index || typeof index !== 'object' || Array.isArray(index)) throw new ReserveError('bad_adapter', 'filecoin storage: index must be a plain object');
  if (copies !== undefined && !(Number.isInteger(copies) && copies >= 1 && copies <= 8)) throw new ReserveError('bad_adapter', 'filecoin storage: copies must be an integer 1..8');
  if (!(Number.isInteger(minProviderCopies) && minProviderCopies >= 1)) throw new ReserveError('bad_adapter', 'filecoin storage: minProviderCopies must be an integer ≥ 1');
  for (const [p, e] of Object.entries(index)) checkIndexEntry(validateStoragePath(p), e);
  const check = () => (typeof gate.agentRef === 'string' && gate.agentRef
    ? checkFilecoinConsent({ record: gate.consent, ownerPub: gate.ownerPub, agentRef: gate.agentRef, choice: gate.choice, chain: network, acceptLegacy: gate.acceptLegacy ?? true })
    : { ok: false, reason: 'agent_ref_missing' });
  const entry = (p) => (Object.hasOwn(index, p) ? index[p] : null);

  return {
    name,
    kind: 'filecoin',
    network,
    describe: () => { const g = check(); return { adapter: 'filecoin', network, chain_id: client.chain.id, agent_ref: gate.agentRef ?? null, consent: g.ok ? 'granted' : 'refused:' + g.reason, objects: Object.keys(index).length }; },
    /** one Filecoin network is ONE place, whoever pays: two filecoin adapters on the same chain count as one copy (spec §6, RES-4) */
    async place() { return { id: `filecoin:${network}` }; },
    async put(path, bytes) {
      const p = validateStoragePath(path);
      const b = asBytes(bytes);
      if (!p.startsWith(CIPHERTEXT_PREFIX)) throw new ReserveError('ciphertext_only', 'filecoin storage takes capsule objects (ciphertext) only');
      if (b.length > MAX_UPLOAD_SIZE) throw new ReserveError('bad_bytes', 'filecoin storage: object larger than one upload may be');
      assertFilecoinNetwork({ network, allowMainnet, env });
      if (client.chain.id !== FILECOIN_NETWORKS[network]) throw new ReserveError('network_mismatch', 'filecoin storage: the client changed chains');
      const g = check();
      if (!g.ok) throw new ReserveError('consent_required', `no Filecoin copy without the owner's consent (${g.reason})`);
      if (p.split('/')[1] !== gate.agentRef) throw new ReserveError('consent_required', 'no Filecoin copy without the owner\'s consent (object belongs to another agent)');
      const padded = b.length < MIN_UPLOAD_SIZE;
      const payload = padded ? Buffer.concat([b, Buffer.alloc(MIN_UPLOAD_SIZE - b.length)]) : b;
      let res;
      try {
        res = await client.storage.upload(payload, copies === undefined ? {} : { copies });
      } catch (e) {
        throw new ReserveError('put_failed', `filecoin upload refused (${errName(e)})`);
      }
      if (!res || typeof res !== 'object') throw new ReserveError('put_failed', 'filecoin upload: no result');
      let pc;
      try { pc = parsePieceCidV2(res.pieceCid); } catch { throw new ReserveError('put_failed', 'filecoin upload: the answer carries no valid PieceCID'); }
      if (pc.dataSize !== payload.length) throw new ReserveError('put_failed', 'filecoin upload: the PieceCID claims another size than the bytes sent');
      if (verifyPieceRoot !== false && pieceCidOf(payload) !== pc.string) throw new ReserveError('put_failed', 'filecoin upload: the PieceCID is not the one these bytes make');
      if (res.size !== undefined && res.size !== payload.length) throw new ReserveError('put_failed', 'filecoin upload: the reported size is not the size sent');
      const list = Array.isArray(res.copies) ? res.copies : [];
      const held = [];
      for (const c of list) {
        const providerId = idString(c?.providerId); const dataSetId = idString(c?.dataSetId); const pieceId = idString(c?.pieceId);
        if (providerId === null || dataSetId === null || pieceId === null) throw new ReserveError('put_failed', 'filecoin upload: a copy without provider, data set and piece ids');
        held.push({ providerId, dataSetId, pieceId, role: c.role === 'primary' || c.role === 'secondary' ? c.role : 'unknown' });
      }
      if (held.length < minProviderCopies) throw new ReserveError('put_failed', `filecoin upload: ${held.length} provider cop${held.length === 1 ? 'y' : 'ies'} committed, ${minProviderCopies} required`);
      const { cid, sha256 } = cidOfBytes(b);
      index[p] = {
        pieceCid: pc.string, cid, sha256, bytes: b.length, ...(padded ? { padded_to: MIN_UPLOAD_SIZE } : {}),
        complete: res.complete === true, requested: Number.isInteger(res.requestedCopies) ? res.requestedCopies : null, copies: held,
      };
      return { path: p, bytes: b.length, pieceCid: pc.string, cid, complete: res.complete === true, providerCopies: held.length };
    },
    async get(path) {
      const p = validateStoragePath(path);
      const e = entry(p);
      if (!e) return null;
      let raw;
      try {
        raw = await client.storage.download({ pieceCid: e.pieceCid });
      } catch (err) {
        if (err && err.status === 404) return null; // a provider answered "not found" (ProviderError.status, synapse-core errors): a missing copy, the Reserve tries the next one
        throw new ReserveError('get_failed', `filecoin download failed (${errName(err)})`);
      }
      if (!(raw instanceof Uint8Array)) throw new ReserveError('get_failed', 'filecoin download: not bytes');
      const buf = Buffer.from(raw);
      const want = e.padded_to ?? e.bytes;
      if (buf.length !== want) throw new ReserveError('integrity', 'filecoin copy has another length than the one stored');
      const out = Buffer.from(buf.subarray(0, e.bytes));
      if (e.padded_to !== undefined && buf.subarray(e.bytes).some((x) => x !== 0)) throw new ReserveError('integrity', 'filecoin copy: the padding is not zeros');
      if (cidOfBytes(out).sha256 !== e.sha256) throw new ReserveError('integrity', 'filecoin copy does not hash to the CID it was stored under');
      return out;
    },
    async has(path) { return entry(validateStoragePath(path)) !== null; },
    async list(prefix = '') {
      const pre = validateStoragePrefix(prefix);
      const needle = pre === '' ? '' : pre + '/';
      return Object.keys(index).filter((k) => k.startsWith(needle)).sort();
    },
    /** opaque: the PieceCID and our CID, never a provider URL, a wallet or a data-set id */
    uri(path) {
      const p = validateStoragePath(path);
      const e = entry(p);
      return e ? `filecoin:${e.pieceCid}#${e.cid}` : `filecoin:pending/${p}`;
    },
    /** a ciphertext drill's provider check: every object of this capsule is indexed AND the payer's account is not in deficit; runway in whole days */
    async proof(base) {
      const pre = validateStoragePrefix(base) + '/';
      const objects = Object.keys(index).filter((k) => k.startsWith(pre));
      if (objects.length === 0) return { ok: false };
      if (!client.payments || typeof client.payments.accountSummary !== 'function') return { ok: true };
      const s = await client.payments.accountSummary();
      const r = s && typeof s.runwayInEpochs === 'bigint' ? s.runwayInEpochs : null;
      if (r === null) return { ok: false };
      if (r === 0n) return { ok: false, runway_days: 0 }; // in deficit: standard settlement has halted (payment-operations, "Account Health Monitoring")
      const days = r / EPOCHS_PER_DAY;
      return days <= BigInt(Number.MAX_SAFE_INTEGER) ? { ok: true, runway_days: Number(days) } : { ok: true }; // maxUint256 = no spend rate: no finite runway to report
    },
    /** for a public view: what anyone can fetch from Filecoin, and the hash they can check it against */
    publicCopies: () => Object.keys(index).sort().map((path) => ({ path, pieceCid: index[path].pieceCid, cid: index[path].cid, bytes: index[path].bytes })),
    consentState: check,
    index,
  };
}

/** One text line per copy — `filecoin:<pieceCid>  cid:<bafkrei…>  <bytes> B  <path>` — for a README, a judge, a beacon. */
export function describeFilecoinCopies(adapter) {
  return adapter.publicCopies().map((c) => `filecoin:${c.pieceCid}  cid:${c.cid}  ${c.bytes} B  ${c.path}`);
}
