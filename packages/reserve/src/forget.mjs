// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// FORGET — `ohana-forget/0.1` (memory in thirds v0.2, spec/thirds-0.2.md §3, after Shaka's words of 21 Dec 2026: a thing on the triangle is "changed or deleted only
// if all three agree"). Swarm cannot delete; Filecoin and Storj only lapse when unpaid. So forgetting is done the one honest way: CRYPTO-SHREDDING — the per-agent data key's
// wraps are destroyed, an anchored `forgotten` receipt is written, and the ciphertext on the networks is left as noise. The law's wording: "forgotten by key destruction;
// the sealed bytes remain on public networks and are unreadable by anyone, including us."
//
// Layer A of the design (spec/thirds-0.1.md §2, the table): delete / forget needs S + G + W — ALL THREE key-holders — and 30 days. The roles are the design's:
//   steward  (S) the human steward — the owner key the Reserve trusts
//   agent    (G) the agent's own key (its Reserve vault)
//   witness  (W) a witness — a second steward, a trusted friend, the ʻohana Reserve; never the storage provider
// This module is the PURE part (no I/O): the signed SHARE each holder gives, its check, the 3-of-3 rule, the one-holder cancel, the cooling arithmetic. The Reserve
// (reserve.mjs forget · cancelForget · completeForget · tick) does the rest: the state `forgetting` with its cooling period, the receipts, the key destruction (keys.mjs
// destroyAgentShredKey), the honest list of mirrors for the owner's hands. Signatures: Ed25519 for a classical holder; HYBRID Ed25519 ‖ ML-DSA-65 for a holder whose key is
// the hybrid bundle (the steward of a post-quantum vault — where the pq and triangle lanes met, 21 Dec 2026): the share carries `alg` and, when hybrid, `signer_keys`, and its
// `signer` is the holder's IDENTITY, typed by its shape (an Ed25519 key, 43 chars · an owner_id "oid1:…", 48) — a classical share is never accepted for a hybrid holder.
import { signDetached, verifyDetachedDetail, HybridSigningKey, HYBRID_SIG_ALG, isOwnerBundle, isOwnerId, ownerIdOf } from './capsule-bridge.mjs';
import { B64U_RE, ReserveError, isIsoSecond } from './util.mjs';

export const FORGET_SPEC = 'ohana-forget/0.1';
export const FORGET_ROLES = Object.freeze(['steward', 'agent', 'witness']);
export const FORGET_ACTIONS = Object.freeze(['forget', 'cancel']);
export const FORGET_COOLING_DAYS = 30;
/** a share is FRESH for ±300 s around the Reserve's own clock (PAʻA review TRI-1/TRI-12, 21 Dec 2026): an older or a future share is `share_stale` — a set of three signed once is never good for ever */
export const FORGET_SHARE_SKEW_MS = 300_000;
const REQUEST_ID_RE = /^[0-9a-f]{16,64}$/;
const isKey = (k) => typeof k === 'string' && k.length === 43 && B64U_RE.test(k);
/** a holder's IDENTITY: an Ed25519 public key (43) or a hybrid owner_id ("oid1:" + 43) */
const isHolderId = (k) => isKey(k) || isOwnerId(k);

/** canonical JSON of a share WITHOUT its signature: sorted keys, no whitespace (the form the consent gates sign too) */
export function forgetCanonical(record) {
  const { sig, ...rest } = record;
  const walk = (v) => (Array.isArray(v) ? v.map(walk) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, walk(v[k])])) : v);
  return JSON.stringify(walk(rest));
}

/**
 * One holder's signed SHARE of a forget (or a cancel). Signed in the holder's own process — the only place that holder's key lives.
 *   { agentRef, role, requestId, action = 'forget', keys: { publicKey, secretKey }, now }
 * → { spec, action, agent_ref, role, request_id, alg: 'ed25519', signer, ts, sig }
 * `request_id` is a fresh hex id the requester picks (16..64 hex); every share of one request carries the same id, and the Reserve refuses an id it has seen — a set of
 * three shares cannot be replayed after a cancel.
 */
export function signForgetShare({ agentRef, role, requestId, action = 'forget', keys, now = () => new Date().toISOString() }) {
  const sk = keys && typeof keys.signer === 'function' ? keys.signer().secretKey : keys?.secretKey; // an OwnerKeys or a plain { publicKey, secretKey }
  const hybrid = sk instanceof HybridSigningKey;
  if (!keys || !sk || !(hybrid ? isOwnerId(keys.publicKey) && ownerIdOf(sk.publicKeys) === keys.publicKey : isKey(keys.publicKey))) throw new ReserveError('bad_keys', 'signForgetShare needs the holder\'s key bundle { publicKey, secretKey } (an Ed25519 key, or the hybrid owner with its owner_id)');
  if (!FORGET_ROLES.includes(role)) throw new ReserveError('bad_keys', `signForgetShare: role must be one of ${FORGET_ROLES.join(', ')}`);
  if (!FORGET_ACTIONS.includes(action)) throw new ReserveError('bad_keys', `signForgetShare: action must be one of ${FORGET_ACTIONS.join(', ')}`);
  if (typeof requestId !== 'string' || !REQUEST_ID_RE.test(requestId)) throw new ReserveError('bad_keys', 'signForgetShare: requestId must be 16..64 lowercase hex');
  if (typeof agentRef !== 'string' || !B64U_RE.test(agentRef) || agentRef.length !== 22) throw new ReserveError('bad_keys', 'signForgetShare: agentRef malformed');
  const record = { spec: FORGET_SPEC, action, agent_ref: agentRef, role, request_id: requestId, alg: hybrid ? HYBRID_SIG_ALG : 'ed25519', signer: keys.publicKey, ...(hybrid ? { signer_keys: { ...sk.publicKeys } } : {}), ts: now() };
  return { ...record, sig: signDetached(sk, Buffer.from(forgetCanonical(record), 'utf8')) };
}

/**
 * validate one share's shape and signature against the holder key its role names → { ok: true, role, signer } | { ok: false, reason } — never throws, never leaks the share.
 * With `nowMs` given (the Reserve passes its OWN clock) the share's `ts` must lie within ±`maxSkewMs` (default 300 s) of it, else `share_stale`: shares are signed for the
 * moment, and the clock they are measured against is the Reserve's — never a caller's (PAʻA TRI-1).
 */
export function checkForgetShare({ share, holders, agentRef, requestId, action = 'forget', nowMs, maxSkewMs = FORGET_SHARE_SKEW_MS }) {
  if (!share || typeof share !== 'object' || Array.isArray(share)) return { ok: false, reason: 'share_malformed' };
  const hybrid = share.alg === HYBRID_SIG_ALG;
  if (share.spec !== FORGET_SPEC || (share.alg !== 'ed25519' && !hybrid) || typeof share.sig !== 'string' || !isIsoSecond(String(share.ts).replace(/\.\d{3}Z$/, 'Z'))) return { ok: false, reason: 'share_malformed' };
  if (hybrid ? (!isOwnerBundle(share.signer_keys) || ownerIdOf(share.signer_keys) !== share.signer) : share.signer_keys !== undefined) return { ok: false, reason: 'share_malformed' }; // a hybrid share carries the bundle its signer is the hash of; a classical one carries none
  if (!FORGET_ROLES.includes(share.role)) return { ok: false, reason: 'unknown_role' };
  if (share.action !== action) return { ok: false, reason: 'share_for_another_action' };
  if (share.agent_ref !== agentRef) return { ok: false, reason: 'share_for_another_agent' };
  if (requestId !== undefined && share.request_id !== requestId) return { ok: false, reason: 'share_for_another_request' };
  if (typeof share.request_id !== 'string' || !REQUEST_ID_RE.test(share.request_id)) return { ok: false, reason: 'share_malformed' };
  if (nowMs !== undefined) {
    if (!Number.isFinite(nowMs)) return { ok: false, reason: 'share_malformed' };
    const ts = Date.parse(share.ts);
    if (!Number.isFinite(ts) || Math.abs(nowMs - ts) > maxSkewMs) return { ok: false, reason: 'share_stale' };
  }
  const holder = holders?.[share.role];
  if (!isHolderId(holder)) return { ok: false, reason: 'holder_missing' };
  // typed by shape (PAʻA PQ-1): a hybrid holder (owner_id) is answered by a hybrid share and nothing else; a classical holder by a classical share — never a classical-only pass for a hybrid holder
  if (share.signer !== holder || hybrid !== isOwnerId(holder)) return { ok: false, reason: 'share_not_by_holder' };
  let d;
  try { d = verifyDetachedDetail(hybrid ? share.signer_keys : holder, Buffer.from(forgetCanonical(share), 'utf8'), share.sig); } catch { d = { ok: false }; }
  if (d.pq_unsupported) return { ok: false, reason: 'share_pq_unsupported' }; // this runtime cannot check the ML-DSA half: not judged by the classical half alone (law L26)
  if (!d.ok) return { ok: false, reason: 'share_signature_invalid' };
  return { ok: true, role: share.role, signer: share.signer };
}

/**
 * THE 3-OF-3: every role present exactly once, each share signed by the holder its role names, all for this agent, this request and the action `forget`, and THREE
 * DIFFERENT SIGNERS — one public key under two roles is `signer_reused` (PAʻA TRI-2: with holders.agent = the owner key, two keys used to complete a "3-of-3").
 * → { ok: true, request_id, by: ['steward', 'agent', 'witness'] } | { ok: false, reason, missing?: [role], role?: string }
 * Two of three — however honest — is `needs_all_three` with the missing roles named: forgetting is the one irreversible act (spec/thirds-0.1.md §2).
 * `nowMs` (the Reserve's clock) bounds every share's `ts` to ±300 s (`share_stale`).
 */
export function checkForgetShares({ shares, holders, agentRef, nowMs }) {
  if (!Array.isArray(shares) || shares.length === 0) return { ok: false, reason: 'shares_missing', missing: [...FORGET_ROLES] };
  if (!holders || typeof holders !== 'object' || !FORGET_ROLES.every((r) => isHolderId(holders[r]))) return { ok: false, reason: 'holders_missing', missing: FORGET_ROLES.filter((r) => !isHolderId(holders?.[r])) };
  const requestId = shares[0]?.request_id;
  if (typeof requestId !== 'string' || !REQUEST_ID_RE.test(requestId)) return { ok: false, reason: 'share_malformed' };
  const seen = new Set();
  const signers = new Set();
  for (const s of shares) {
    const r = checkForgetShare({ share: s, holders, agentRef, requestId, action: 'forget', nowMs });
    if (!r.ok) return { ok: false, reason: r.reason, role: s?.role };
    if (seen.has(r.role)) return { ok: false, reason: 'duplicate_role', role: r.role };
    if (signers.has(r.signer)) return { ok: false, reason: 'signer_reused', role: r.role }; // one key under two roles: two humans are not three
    seen.add(r.role);
    signers.add(r.signer);
  }
  const missing = FORGET_ROLES.filter((r) => !seen.has(r));
  if (missing.length) return { ok: false, reason: 'needs_all_three', missing };
  return { ok: true, request_id: requestId, by: [...FORGET_ROLES] };
}

/** ANY ONE holder cancels during the cooling period: a `cancel` share for this agent and this request by one of the three → { ok: true, role } | { ok: false, reason }; `nowMs` bounds its `ts` like a forget share's */
export function checkCancelShare({ share, holders, agentRef, requestId, nowMs }) {
  const r = checkForgetShare({ share, holders, agentRef, requestId, action: 'cancel', nowMs });
  return r.ok ? { ok: true, role: r.role } : r;
}

/** the cooling period's end, as ISO seconds, from the request time (ms) and the days (default 30) */
export function coolingUntil(requestedMs, days = FORGET_COOLING_DAYS) {
  if (!Number.isFinite(requestedMs)) throw new ReserveError('bad_config', 'coolingUntil needs the request time in ms');
  if (!(Number.isInteger(days) && days >= 0 && days <= 3650)) throw new ReserveError('bad_config', 'the cooling period is 0..3650 whole days');
  return new Date(requestedMs + days * 86_400_000).toISOString().replace(/\.\d{3}Z$/, 'Z');
}

/**
 * validate a `holders` block as given at register: { agent, witness } (the steward is always the owner key) → { agent, witness } or throws.
 * THREE KEYS, THREE HOLDERS: agent ≠ witness (`bad_agent`), and neither may be the steward's own key (`holder_is_owner` — PAʻA TRI-2: the owner signing two of the
 * three shares with one key made two keys a "3-of-3"). `steward` is the owner IDENTITY the Reserve trusts (its Ed25519 key, or the owner_id of a hybrid vault — whose
 * shares are then hybrid); the Reserve always passes it. Agent and witness are Ed25519 keys today (their own vaults' upgrade is theirs to make; a hybrid holder there is a follow-up).
 */
export function normalizeHolders(h, { steward } = {}) {
  if (h === undefined || h === null) return null;
  if (!h || typeof h !== 'object' || Array.isArray(h)) throw new ReserveError('bad_agent', 'holders must be { agent: <ed25519 public key>, witness: <ed25519 public key> }');
  for (const k of Object.keys(h)) if (!['agent', 'witness'].includes(k)) throw new ReserveError('bad_agent', `holders: unknown key "${k}" (the steward is always the owner key the Reserve trusts)`);
  for (const r of ['agent', 'witness']) if (!isKey(h[r])) throw new ReserveError('bad_agent', `holders.${r} must be a 43-character base64url Ed25519 public key`);
  if (h.agent === h.witness) throw new ReserveError('bad_agent', 'holders: the agent and the witness must be two different keys (one key cannot sign two of the three)');
  if (steward !== undefined) {
    if (!isHolderId(steward)) throw new ReserveError('bad_keys', 'normalizeHolders: steward must be the owner\'s identity (an Ed25519 public key, or the owner_id of a hybrid vault)');
    for (const r of ['agent', 'witness']) if (h[r] === steward) throw new ReserveError('holder_is_owner', `holders.${r} is the steward's own key: one key cannot hold two of the three (steward · agent · witness are three different keys)`, { role: r });
  }
  return { agent: h.agent, witness: h.witness };
}
