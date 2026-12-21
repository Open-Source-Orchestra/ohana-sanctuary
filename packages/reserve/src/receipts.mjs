// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// Receipts — `ohana-receipt/0.1` (spec §3) and `ohana-receipt/0.2` (post-quantum ready): canonical JSON, signed by the owner key, hash-linked per agent.
//   id  = hex(SHA256(canonical(receipt without id, sig)))
//   sig = b64u(Sign(owner_sk, "<spec>/sig\n" ‖ canonical(receipt without sig)))
// 0.1: `signer` is the Ed25519 public key (b64u), `sig` an Ed25519 signature (86 chars).
// 0.2: `sig_alg` = hybrid-ed25519-mldsa65, `signer_keys` = { ed25519_pub, mldsa65_pub }, `signer` = owner_id = "oid1:" ‖ b64u(SHA256(canonical(signer_keys))) (48 chars),
//      `sig` = Ed25519 ‖ ML-DSA-65 over the SAME bytes (4498 chars) — BOTH halves must verify (law L26); one failing half = `bad_signature`.
// The receipt's `id` is the same construction in both, so the hcs-anchor envelope (`ohatag/0.1 <type> sha256:<id>`) is unchanged by the upgrade.
// A receipt never holds plaintext memory, keys, visitor text, or host paths: adapter names and opaque uris only.
// TRUST ANCHORS ARE TYPED BY THEIR SHAPE (PAʻA PQ-1): an Ed25519 key (43 chars) anchors 0.1 receipts only; an owner_id ("oid1:…") anchors 0.2 receipts only
// (the ML-DSA half is always consulted); the owner BUNDLE anchors both — a 0.1 receipt under it is `legacy` (the owner upgraded after signing it),
// and `acceptLegacy: false` refuses even that (`legacy_refused`: the upgraded owner closed the classical door, PQ-2).
import { canonicalize, parseCanonical, signDetached, verifyDetachedDetail, ownerIdOf, isOwnerBundle, isOwnerId, HybridSigningKey, HYBRID_SIG_ALG } from './capsule-bridge.mjs';
import { B64U_RE, HEX_RE, ReserveError, isInt, isIsoSecond, isPlainObject, sha256Hex } from './util.mjs';

export const RECEIPT_SPEC = 'ohana-receipt/0.1';
export const RECEIPT_SPEC_02 = 'ohana-receipt/0.2';
export const RECEIPT_SPECS = Object.freeze([RECEIPT_SPEC, RECEIPT_SPEC_02]);
// `forget_pending` · `forget_cancelled` · `forgotten`: memory in thirds v0.2 (spec/thirds-0.2.md §3) — forgetting by key destruction, three signatures and a cooling period
export const RECEIPT_TYPES = Object.freeze(['rested', 'rest_failed', 'woke', 'drill', 'failover', 'retired', 'quarantined', 'cleared', 'forget_pending', 'forget_cancelled', 'forgotten']);
const FIELDS = ['spec', 'type', 'agent_ref', 'seq', 'ts', 'capsule_id', 'capsule_seq', 'prev', 'copies', 'drill', 'reclaim', 'wake', 'detail', 'signer', 'id', 'sig'];
const FIELDS_02 = [...FIELDS, 'sig_alg', 'signer_keys'];
const fieldsOf = (spec) => (spec === RECEIPT_SPEC_02 ? FIELDS_02 : FIELDS);

const sigMessage = (withId) => Buffer.concat([Buffer.from(`${withId.spec}/sig\n`, 'utf8'), canonicalize(withId)]);
const withoutIdSig = (r) => { const { id: _i, sig: _s, ...rest } = r; return rest; };
const withoutSig = (r) => { const { sig: _s, ...rest } = r; return rest; };

/**
 * Build and sign a receipt. `secretKey` is the owner's Ed25519 KeyObject (→ 0.1) or HybridSigningKey (→ 0.2); `signer` its identifying string
 * (the public key, or the owner_id of the bundle). For a hybrid signer `signerKeys` (the public bundle) is taken from the key when not given.
 */
export function buildReceipt(fields, { secretKey, signer, signerKeys }) {
  const pq = secretKey instanceof HybridSigningKey;
  const body = {
    spec: pq ? RECEIPT_SPEC_02 : RECEIPT_SPEC,
    type: fields.type,
    agent_ref: fields.agent_ref,
    seq: fields.seq,
    ts: fields.ts,
    capsule_id: fields.capsule_id ?? null,
    capsule_seq: fields.capsule_seq ?? null,
    prev: fields.prev ?? null,
    copies: fields.copies ?? [],
    drill: fields.drill ?? null,
    reclaim: fields.reclaim ?? null,
    wake: fields.wake ?? null,
    detail: fields.detail ?? null,
    signer,
    ...(pq ? { sig_alg: HYBRID_SIG_ALG, signer_keys: { ...(signerKeys ?? secretKey.publicKeys) } } : {}),
  };
  const shape = checkShape({ ...body, id: '0'.repeat(64), sig: 'x' });
  if (shape.length) throw new ReserveError('bad_receipt', `refusing to sign a malformed receipt (${shape[0].code})`);
  const id = sha256Hex(canonicalize(body));
  const withId = { ...body, id };
  return { ...withId, sig: signDetached(secretKey, sigMessage(withId)) };
}

function checkShape(r) {
  const errs = [];
  const bad = (code, message) => errs.push({ code, message });
  if (!isPlainObject(r)) { bad('malformed', 'receipt is not an object'); return errs; }
  if (!RECEIPT_SPECS.includes(r.spec)) { bad('bad_spec', 'unknown receipt spec'); return errs; }
  const fields = fieldsOf(r.spec);
  for (const k of Object.keys(r)) if (!fields.includes(k)) bad('unknown_field', `unknown field "${k}"`);
  for (const k of fields) if (!(k in r)) bad('missing_field', `missing field "${k}"`);
  if (errs.length) return errs;
  if (!RECEIPT_TYPES.includes(r.type)) bad('bad_type', 'unknown receipt type');
  if (typeof r.agent_ref !== 'string' || !B64U_RE.test(r.agent_ref) || r.agent_ref.length !== 22) bad('bad_agent_ref', 'agent_ref malformed');
  if (!isInt(r.seq, 1)) bad('bad_seq', 'seq must be an integer ≥ 1');
  if (!isIsoSecond(r.ts)) bad('bad_ts', 'ts must be RFC 3339 UTC');
  if (r.capsule_id !== null && !HEX_RE(64).test(r.capsule_id)) bad('bad_capsule_id', 'capsule_id malformed');
  if (r.capsule_seq !== null && !isInt(r.capsule_seq, 1)) bad('bad_capsule_seq', 'capsule_seq malformed');
  if (r.prev !== null && !HEX_RE(64).test(r.prev)) bad('bad_prev', 'prev malformed');
  if (!Array.isArray(r.copies)) bad('bad_copies', 'copies must be an array');
  for (const k of ['drill', 'reclaim', 'wake', 'detail']) if (r[k] !== null && !isPlainObject(r[k])) bad('bad_section', `${k} must be an object or null`);
  if (r.spec === RECEIPT_SPEC_02 ? !isOwnerId(r.signer) : (typeof r.signer !== 'string' || !B64U_RE.test(r.signer) || r.signer.length !== 43)) bad('bad_signer', r.spec === RECEIPT_SPEC_02 ? 'signer malformed (a 0.2 receipt is signed by an owner_id "oid1:…")' : 'signer malformed');
  if (r.spec === RECEIPT_SPEC_02) {
    if (r.sig_alg !== HYBRID_SIG_ALG) bad('bad_sig_alg', `sig_alg must be ${HYBRID_SIG_ALG}`);
    if (!isOwnerBundle(r.signer_keys)) bad('bad_signer_keys', 'signer_keys must be { ed25519_pub, mldsa65_pub }');
    else if (typeof r.signer === 'string' && ownerIdOf(r.signer_keys) !== r.signer) bad('bad_signer', 'signer is not the sha-256 of signer_keys');
  }
  if (typeof r.id !== 'string') bad('bad_id', 'id malformed');
  if (typeof r.sig !== 'string') bad('bad_sig', 'sig malformed');
  try { canonicalize(r); } catch { bad('not_canonical', 'receipt is not restricted canonical JSON (integers only, ASCII keys)'); }
  return errs;
}

const NEEDS_ANCHOR = 'a receipt is checked against the owner key you trust — pass { ownerPub } — or, for a receipt that can only vouch for itself (a canary\'s, signed by a throwaway key), leave ownerPub out and pass { allowSelfSigned: true }; anyone can sign a receipt with a key of their own';
const BAD_ANCHOR = 'ownerPub is not an owner identity (a 43-character base64url Ed25519 public key, an owner_id "oid1:" + 43 characters, or the owner bundle { ed25519_pub, mldsa65_pub }): a key that was lost, empty or mistyped is a mistake (anchor malformed), never "trust whoever signed it", and not even { allowSelfSigned: true } turns it into one — leave ownerPub out to verify without a key';
const isEdKey = (k) => typeof k === 'string' && k.length === 43 && B64U_RE.test(k);
const isKey = (k) => isEdKey(k) || isOwnerId(k);

/** The refusal of a verdict that has no key to stand on. `code` says which kind of "no key"; `class` is the kit-wide name of the situation (capsule-core's own). */
function noAnchor(code, message) {
  const e = new ReserveError(code, `owner-untrusted: ${message}`);
  e.class = 'owner-untrusted';
  return e;
}

/**
 * The trust anchor of one verification, normalised and TYPED BY ITS SHAPE to `{ kind, id, ed25519_pub, bundle }` — or `null`, the one explicit way without a
 * key: ownerPub LEFT OUT (undefined) together with the boolean `allowSelfSigned: true`.
 *   kind 'ed25519'  a 43-char string: anchors a 0.1 receipt (its `signer` is the Ed25519 key) — never a 0.2 one;
 *   kind 'owner_id' "oid1:…": anchors a 0.2 receipt (its `signer` is the owner_id; both halves are then checked against its signer_keys) — never a 0.1 one:
 *                   a classical receipt under a hybrid identity is `signer_mismatch`, never a classical-only pass (PAʻA PQ-1);
 *   kind 'bundle'   the owner bundle: a 0.2 receipt by its owner_id, a 0.1 receipt by the bundle's Ed25519 half (the owner upgraded after signing it; `legacy`).
 * A value that is given but is none of these — null, '', 0, false, {}, [], a Buffer, a wrong length, not base64url — is refused WHATEVER ELSE is passed
 * (RES-12b: a registry that lost its key used to read as "anchor the chain to its own first signer").
 */
export function anchorOf(ownerPub, optOut) {
  if (ownerPub === undefined) {
    if (optOut === true) return null;
    throw noAnchor('no_trust_anchor', NEEDS_ANCHOR);
  }
  if (isOwnerId(ownerPub)) return { kind: 'owner_id', id: ownerPub, ed25519_pub: null, bundle: false };
  if (isEdKey(ownerPub)) return { kind: 'ed25519', id: ownerPub, ed25519_pub: ownerPub, bundle: false };
  if (isOwnerBundle(ownerPub)) return { kind: 'bundle', id: ownerIdOf(ownerPub), ed25519_pub: ownerPub.ed25519_pub, bundle: true };
  throw noAnchor('bad_trust_anchor', BAD_ANCHOR);
}
const badSignatureMessage = (d, pq) => (pq ? `signature does not verify (ed25519 ${d.ed25519 ? 'ok' : 'FAILED'}, ml-dsa-65 ${d.mldsa65 ? 'ok' : 'FAILED'}: both must verify)` : 'signature does not verify');
const signerMatches = (anchor, r) => (r.spec === RECEIPT_SPEC_02 ? anchor.kind !== 'ed25519' && r.signer === anchor.id : anchor.ed25519_pub !== null && r.signer === anchor.ed25519_pub);
const checkAcceptLegacy = (v) => { if (v !== true && v !== false) throw new ReserveError('bad_options', 'acceptLegacy must be a boolean'); return v; };
const LEGACY_REFUSED = 'owner-untrusted: a classical (0.1) receipt of an upgraded owner is refused — acceptLegacy is off (every agent re-sealed post-quantum; the old Ed25519 key no longer vouches alone)';

/**
 * Verify one receipt. Returns { ok, trusted, sig_alg, errors:[{code,message}] } (+ `legacy: true` for a 0.1 receipt accepted under a hybrid bundle anchor,
 * `self_signed: true` under the opt-out). `ownerPub` is the signer the caller trusts and is REQUIRED (RES-12): without it the embedded `signer` would be
 * trusted, and a receipt signed by anybody would pass. A missing or malformed key throws (`owner-untrusted`: code `no_trust_anchor` / `bad_trust_anchor`).
 * `trusted` is true only for a receipt that is consistent AND signed by the key you named. `{ allowSelfSigned: true }` (key left out) checks internal
 * consistency only and says so — `trusted: false`, `self_signed: true` — it can be `ok` but is never `trusted`.
 * A 0.2 receipt is `ok` only when BOTH signature halves verify; a runtime without ML-DSA reports `pq_unsupported` and is never `ok`.
 * `acceptLegacy` (default true): with `false` a 0.1 receipt matched only by a bundle anchor's Ed25519 half is `legacy_refused` (the upgraded owner closed the door).
 */
export function verifyReceipt(r, { ownerPub, allowSelfSigned = false, acceptLegacy = true } = {}) {
  const anchor = anchorOf(ownerPub, allowSelfSigned === true);
  checkAcceptLegacy(acceptLegacy);
  const self = anchor === null ? { self_signed: true } : {};
  const errors = checkShape(r);
  if (errors.length) return { ok: false, trusted: false, sig_alg: null, errors, ...self };
  const push = (code, message) => errors.push({ code, message });
  const pq = r.spec === RECEIPT_SPEC_02;
  const sigAlg = pq ? HYBRID_SIG_ALG : 'ed25519';
  if (sha256Hex(canonicalize(withoutIdSig(r))) !== r.id) push('id_mismatch', 'id does not match the receipt content (a field was edited)');
  const matched = anchor !== null && signerMatches(anchor, r);
  if (anchor !== null && !matched) push('signer_mismatch', pq && anchor.kind === 'ed25519' ? 'an Ed25519 key anchors no post-quantum (0.2) receipt: pass the owner_id or the owner bundle' : !pq && anchor.kind === 'owner_id' ? 'a classical (0.1) receipt is not vouched for by a hybrid owner_id: its ML-DSA half cannot be checked (pass the owner bundle for a pre-upgrade receipt)' : 'receipt is signed by a key other than the owner key');
  const isLegacy = !pq && matched && anchor.kind === 'bundle';
  if (isLegacy && !acceptLegacy) push('legacy_refused', LEGACY_REFUSED);
  const d = verifyDetachedDetail(pq ? r.signer_keys : r.signer, sigMessage(withoutSig(r)), r.sig);
  if (d.pq_unsupported) push('pq_unsupported', 'this runtime has no ML-DSA-65: the post-quantum half of the signature cannot be checked, and the receipt is not judged by its classical half alone');
  else if (!d.ok) push('bad_signature', badSignatureMessage(d, pq));
  const legacy = isLegacy && errors.length === 0 ? { legacy: true } : {};
  return { ok: errors.length === 0, trusted: anchor !== null && errors.length === 0, sig_alg: sigAlg, errors, ...self, ...legacy };
}

/**
 * Verify a whole per-agent chain (in file order). Detects gaps, forks, reordering, edited fields, wrong signer, mixed agents,
 * and a truncated tail (when `head` — the registry's {seq,id} — is supplied). A chain may cross the upgrade: 0.1 receipts, then 0.2 — never back.
 */
export function verifyReceiptChain(receipts, { ownerPub, agentRef, head = null, allowSelfSigned = false, acceptLegacy = true } = {}) {
  const named = anchorOf(ownerPub, allowSelfSigned === true);
  checkAcceptLegacy(acceptLegacy);
  const errors = [];
  const warnings = [];
  const add = (index, code, message, seq = null) => errors.push({ index, seq, code, message });
  if (!Array.isArray(receipts)) return { ok: false, trusted: false, errors: [{ index: -1, seq: null, code: 'malformed', message: 'chain is not an array' }], warnings, count: 0, head: null };
  // an untrusted chain (no key named, the explicit opt-out) is consistent only if it is signed by ONE key: the first receipt's
  const first = isPlainObject(receipts[0]) ? receipts[0] : null;
  const anchorValue = named !== null ? ownerPub : (first && first.spec === RECEIPT_SPEC_02 && isOwnerBundle(first.signer_keys) ? first.signer_keys : first && isKey(first.signer) ? first.signer : null);
  const childrenOf = new Map();
  let prev = null;
  let sawPq = false;
  receipts.forEach((r, i) => {
    const v = verifyReceipt(r, anchorValue !== null ? { ownerPub: anchorValue, acceptLegacy } : { allowSelfSigned: true });
    for (const e of v.errors) add(i, e.code, e.message, r?.seq ?? null);
    if (!isPlainObject(r) || typeof r.id !== 'string') return;
    if (agentRef !== undefined && r.agent_ref !== agentRef) add(i, 'wrong_agent', 'receipt belongs to a different agent', r.seq);
    if (r.spec === RECEIPT_SPEC_02) sawPq = true;
    else if (sawPq) add(i, 'downgraded', 'a classical (0.1) receipt follows a post-quantum (0.2) one: a chain never steps back', r.seq);
    if (i === 0) {
      if (r.seq !== 1) add(i, r.seq > 1 ? 'gap' : 'bad_start', 'the chain must start at seq 1', r.seq);
      if (r.prev !== null) add(i, 'bad_start', 'the first receipt must have prev = null', r.seq);
    } else if (prev) {
      if (r.seq === prev.seq) add(i, r.id === prev.id ? 'duplicate' : 'fork', 'two receipts claim the same seq', r.seq);
      else if (r.seq < prev.seq) add(i, 'reordered', 'receipts are out of order', r.seq);
      else if (r.seq > prev.seq + 1) add(i, 'gap', `seq jumps from ${prev.seq} to ${r.seq}`, r.seq);
      if (r.seq === prev.seq + 1 && r.prev !== prev.id) add(i, 'broken_link', 'prev does not point at the previous receipt', r.seq);
      if (isIsoSecond(r.ts) && isIsoSecond(prev.ts) && Date.parse(r.ts) < Date.parse(prev.ts)) warnings.push({ index: i, code: 'time_reversed', message: 'ts is earlier than the previous receipt (clock stepped back?)' });
    }
    if (r.prev !== null && typeof r.prev === 'string') {
      const set = childrenOf.get(r.prev) ?? new Set();
      set.add(r.id);
      childrenOf.set(r.prev, set);
    }
    prev = r;
  });
  for (const [p, kids] of childrenOf) if (kids.size > 1) add(-1, 'fork', `two different receipts follow ${p.slice(0, 12)}…`);
  const last = receipts.length ? receipts[receipts.length - 1] : null;
  if (head) {
    if (!last || last.seq < head.seq) add(-1, 'truncated', `the registry records receipt ${head.seq} but the chain ends at ${last?.seq ?? 0}`);
    else if (last.seq === head.seq && last.id !== head.id) add(-1, 'head_mismatch', 'the last receipt is not the one the registry recorded', last.seq);
    else if (last.seq > head.seq) warnings.push({ index: receipts.length - 1, code: 'ahead_of_registry', message: 'the chain is ahead of the registry (a crash before the registry write; recovery adopts it)' });
  }
  return { ok: errors.length === 0, trusted: named !== null && errors.length === 0, errors, warnings, count: receipts.length, head: last ? { seq: last.seq, id: last.id } : null, pq: sawPq, ...(named === null ? { self_signed: true } : {}) };
}

/**
 * Verify a receipts FILE (one receipt per line). Every line must be the canonical encoding of the receipt it parses to (RES-13): a duplicate key, reordered keys or
 * odd whitespace would let two parsers read two different receipts under one signature. Same options and result as verifyReceiptChain, plus `noncanonical_line` and
 * `malformed_line` errors (the line number is in the message).
 */
export function verifyReceiptLines(text, opts = {}) {
  anchorOf(opts.ownerPub, opts.allowSelfSigned === true); // a missing or junk key is refused before a line is read
  checkAcceptLegacy(opts.acceptLegacy ?? true);
  const receipts = [];
  const bad = [];
  String(text).split('\n').forEach((l, i) => {
    if (!l.trim()) return;
    try { receipts.push(parseCanonical(l, 'receipt line')); } catch {
      let json = true; // valid JSON that is not the canonical encoding (a duplicate key, another key order, whitespace…) versus not JSON at all
      try { JSON.parse(l); } catch { json = false; }
      bad.push({ line: i + 1, code: json ? 'noncanonical_line' : 'malformed_line' });
    }
  });
  const r = verifyReceiptChain(receipts, opts);
  for (const b of bad) r.errors.push({ index: -1, seq: null, code: b.code, message: `line ${b.line} of the receipts file is ${b.code === 'noncanonical_line' ? 'not the canonical encoding of the receipt it parses to (a duplicate key, reordered keys or odd whitespace)' : 'not valid JSON'}` });
  r.ok = r.errors.length === 0;
  r.trusted = r.trusted && r.ok;
  return r;
}

/** The canonical line a receipt is stored as. */
export const receiptLine = (receipt) => canonicalize(receipt).toString('utf8');
