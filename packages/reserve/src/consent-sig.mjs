// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// The signature of a CONSENT record (swarm · filecoin · cloud gates), in one place so the three gates judge alike.
//   classical (0.1 records):  owner_pub = the Ed25519 key (b64u) · sig = Ed25519 (86 chars) — accepted as `legacy: true`, so the caller SEES it
//   hybrid (post-quantum):    sig_alg = hybrid-ed25519-mldsa65 · owner_keys = { ed25519_pub, mldsa65_pub } · owner_pub = owner_id (sha-256 of owner_keys)
//                             · sig = Ed25519 ‖ ML-DSA-65 over the same canonical bytes (4498 chars) — BOTH must verify (law L26)
// The canonical form is each gate's own (`<gate>ConsentCanonical`: sorted keys, no whitespace, without `sig`); every field — including sig_alg and
// owner_keys — is under the signature. The gate still compares `owner_pub` with the Reserve's trusted key BEFORE this verifies anything.
import { signDetached, verifyDetachedDetail, ownerIdOf, isOwnerBundle, HybridSigningKey, HYBRID_SIG_ALG } from './capsule-bridge.mjs';
import { ReserveError } from './util.mjs';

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
 * Judge the signature of a record whose `owner_pub` ALREADY equals the trusted key. → { ok, sig_alg, legacy } or { ok: false, reason }.
 *   no sig_alg               → classical: Ed25519 under owner_pub; ok ⇒ `legacy: true`
 *   sig_alg = hybrid         → owner_keys must be a bundle whose sha-256 is owner_pub; both halves must verify
 *   anything else            → consent_record_malformed
 * Never throws; a runtime without ML-DSA is `pq_unsupported` (never a classical-only pass).
 */
export function checkConsentSignature(record, canonicalText) {
  if (!record || typeof record.sig !== 'string') return { ok: false, reason: 'consent_signature_invalid' };
  const msg = Buffer.from(canonicalText, 'utf8');
  if (record.sig_alg === undefined) {
    if (record.owner_keys !== undefined) return { ok: false, reason: 'consent_record_malformed' };
    let d;
    try { d = verifyDetachedDetail(record.owner_pub, msg, record.sig); } catch { return { ok: false, reason: 'consent_signature_invalid' }; }
    return d.ok ? { ok: true, sig_alg: 'ed25519', legacy: true } : { ok: false, reason: 'consent_signature_invalid' };
  }
  if (record.sig_alg !== HYBRID_SIG_ALG || !isOwnerBundle(record.owner_keys)) return { ok: false, reason: 'consent_record_malformed' };
  if (ownerIdOf(record.owner_keys) !== record.owner_pub) return { ok: false, reason: 'consent_not_by_owner' };
  let d;
  try { d = verifyDetachedDetail(record.owner_keys, msg, record.sig); } catch { return { ok: false, reason: 'consent_signature_invalid' }; }
  if (d.pq_unsupported) return { ok: false, reason: 'pq_unsupported' };
  return d.ok ? { ok: true, sig_alg: HYBRID_SIG_ALG, legacy: false } : { ok: false, reason: 'consent_signature_invalid' };
}
