// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// The signature of a CONSENT record (swarm · filecoin · cloud gates), in one place so the three gates judge alike.
//   classical (0.1 records):  owner_pub = the Ed25519 key (b64u) · sig = Ed25519 (86 chars)
//   hybrid (post-quantum):    sig_alg = hybrid-ed25519-mldsa65 · owner_keys = { ed25519_pub, mldsa65_pub } · owner_pub = owner_id ("oid1:" + sha-256 of owner_keys)
//                             · sig = Ed25519 ‖ ML-DSA-65 over the same canonical bytes (4498 chars) — BOTH must verify (law L26)
// The canonical form is each gate's own (`<gate>ConsentCanonical`: sorted keys, no whitespace, without `sig`); every field — including sig_alg and
// owner_keys — is under the signature.
// THE GATE'S TRUST ANCHOR IS TYPED BY ITS SHAPE (PAʻA PQ-1): `consentAnchorOf(ownerPub)` reads the Reserve's trusted owner identity — an Ed25519 key
// (43 chars: a classical Reserve), an owner_id ("oid1:…": a hybrid Reserve) or the owner BUNDLE — and `consentOwnerMatches` compares the record BY KIND:
// a hybrid record's owner_pub must be the owner_id; a classical record's owner_pub must be the Ed25519 key — of an Ed25519 anchor, or of the bundle's
// classical half, in which case the record is `legacy` (signed before the owner's upgrade). A classical record under a bare owner_id is
// `consent_not_by_owner` (its ML-DSA half cannot be consulted); `acceptLegacy: false` refuses a legacy record too (`consent_legacy_refused`, PQ-2).
import { signDetached, verifyDetachedDetail, ownerIdOf, isOwnerBundle, isOwnerId, HybridSigningKey, HYBRID_SIG_ALG } from './capsule-bridge.mjs';
import { B64U_RE, ReserveError } from './util.mjs';

const isEdKey = (k) => typeof k === 'string' && k.length === 43 && B64U_RE.test(k);

/** Add the signer fields to an unsigned record: `owner_pub` (+ `sig_alg`, `owner_keys` for a hybrid owner). `ownerKeys` = { secretKey, publicKey } or an OwnerKeys. */
export function consentSignerFields(ownerKeys) {
  if (!ownerKeys || typeof ownerKeys.publicKey !== 'string') throw new ReserveError('bad_keys', 'signing a consent needs the owner key bundle');
  const sk = typeof ownerKeys.signer === 'function' ? ownerKeys.signer().secretKey : ownerKeys.secretKey;
  if (!sk) throw new ReserveError('bad_keys', 'signing a consent needs the owner key bundle');
  if (sk instanceof HybridSigningKey) {
    if (ownerIdOf(sk.publicKeys) !== ownerKeys.publicKey) throw new ReserveError('bad_keys', 'the owner bundle does not match ownerKeys.publicKey');
    return { secretKey: sk, fields: { owner_pub: ownerKeys.publicKey, sig_alg: HYBRID_SIG_ALG, owner_keys: { ...sk.publicKeys } } };
  }
  return { secretKey: sk, fields: { owner_pub: ownerKeys.publicKey } };
}

/** Sign the canonical bytes with the owner's key (Ed25519 or hybrid). */
export const signConsentBytes = (secretKey, canonicalText) => signDetached(secretKey, Buffer.from(canonicalText, 'utf8'));

/**
 * The gate's trust anchor, typed by its shape → { kind: 'ed25519' | 'owner_id' | 'bundle', id, ed25519_pub } — or a refusal reason:
 * `owner_pub_missing` (nothing given) / `owner_pub_malformed` (given, but no identity shape). Never throws.
 */
export function consentAnchorOf(ownerPub) {
  if (ownerPub === undefined || ownerPub === null || ownerPub === '') return { reason: 'owner_pub_missing' };
  if (isOwnerBundle(ownerPub)) return { kind: 'bundle', id: ownerIdOf(ownerPub), ed25519_pub: ownerPub.ed25519_pub };
  if (isOwnerId(ownerPub)) return { kind: 'owner_id', id: ownerPub, ed25519_pub: null };
  if (isEdKey(ownerPub)) return { kind: 'ed25519', id: ownerPub, ed25519_pub: ownerPub };
  return { reason: 'owner_pub_malformed' };
}

/** Does the record's `owner_pub` name the anchored owner, BY KIND? → { ok, legacy } (legacy: a classical record under the bundle's Ed25519 half). */
export function consentOwnerMatches(anchor, record) {
  if (!anchor || anchor.reason || !record || typeof record.owner_pub !== 'string') return { ok: false, legacy: false };
  const hybridRecord = record.sig_alg !== undefined; // (owner_keys without sig_alg is a classical-shaped record the signature step calls malformed)
  if (hybridRecord) return { ok: anchor.kind !== 'ed25519' && record.owner_pub === anchor.id, legacy: false };
  const ok = anchor.ed25519_pub !== null && record.owner_pub === anchor.ed25519_pub;
  return { ok, legacy: ok && anchor.kind === 'bundle' };
}

/**
 * Judge the signature of a record whose `owner_pub` ALREADY matched the trusted anchor (consentOwnerMatches). → { ok, sig_alg, legacy } or { ok: false, reason }.
 *   no sig_alg               → classical: Ed25519 under owner_pub; `legacy` = true only when the anchor was a hybrid bundle (the record predates the upgrade);
 *                              with `acceptLegacy: false` such a record is `consent_legacy_refused`
 *   sig_alg = hybrid         → owner_keys must be a bundle whose owner_id is owner_pub; both halves must verify
 *   anything else            → consent_record_malformed
 * Never throws; a runtime without ML-DSA is `pq_unsupported` (never a classical-only pass).
 */
export function checkConsentSignature(record, canonicalText, { acceptLegacy = true, legacy = false } = {}) {
  if (!record || typeof record.sig !== 'string') return { ok: false, reason: 'consent_signature_invalid' };
  if (acceptLegacy !== true && acceptLegacy !== false) return { ok: false, reason: 'consent_options_malformed' };
  const msg = Buffer.from(canonicalText, 'utf8');
  if (record.sig_alg === undefined) {
    if (record.owner_keys !== undefined) return { ok: false, reason: 'consent_record_malformed' };
    if (legacy === true && !acceptLegacy) return { ok: false, reason: 'consent_legacy_refused' };
    let d;
    try { d = verifyDetachedDetail(record.owner_pub, msg, record.sig); } catch { return { ok: false, reason: 'consent_signature_invalid' }; }
    return d.ok ? { ok: true, sig_alg: 'ed25519', legacy: legacy === true } : { ok: false, reason: 'consent_signature_invalid' };
  }
  if (record.sig_alg !== HYBRID_SIG_ALG || !isOwnerBundle(record.owner_keys)) return { ok: false, reason: 'consent_record_malformed' };
  if (ownerIdOf(record.owner_keys) !== record.owner_pub) return { ok: false, reason: 'consent_not_by_owner' };
  let d;
  try { d = verifyDetachedDetail(record.owner_keys, msg, record.sig); } catch { return { ok: false, reason: 'consent_signature_invalid' }; }
  if (d.pq_unsupported) return { ok: false, reason: 'pq_unsupported' };
  return d.ok ? { ok: true, sig_alg: HYBRID_SIG_ALG, legacy: false } : { ok: false, reason: 'consent_signature_invalid' };
}

/** The three gates' shared middle: anchor → owner match → signature. → { ok: true, sig_alg, legacy } or { ok: false, reason }. */
export function judgeConsentOwnerAndSignature(record, ownerPub, canonicalText, { acceptLegacy = true } = {}) {
  const anchor = consentAnchorOf(ownerPub);
  if (anchor.reason) return { ok: false, reason: anchor.reason };
  const m = consentOwnerMatches(anchor, record);
  if (!m.ok) return { ok: false, reason: 'consent_not_by_owner' };
  const s = checkConsentSignature(record, canonicalText, { acceptLegacy, legacy: m.legacy });
  return s.ok ? { ok: true, sig_alg: s.sig_alg, legacy: s.legacy } : { ok: false, reason: s.reason };
}
