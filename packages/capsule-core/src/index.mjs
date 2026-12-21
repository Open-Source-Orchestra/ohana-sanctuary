// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
//
// @ohana/capsule-core — public API of the reference implementation of ohana-capsule/0.1 and /0.2 (post-quantum ready: hybrid
// X25519 + ML-KEM-768 wraps, hybrid Ed25519 + ML-DSA-65 signatures, both halves always). See API.md.
export { canonicalize, parseStrict, parseCanonical, canonicalizeJsonText } from './canonical.mjs';
export { b64u, ctEqual } from './bytes.mjs';
export {
  generateOwnerKeys, loadOwnerSecretKey, ownerKeyFromSeed, generateX25519, loadX25519SecretKey, x25519KeyFromSecret,
  publicKeyOf, ed25519PublicKeyObject, x25519PublicKeyObject, signDetached, verifyDetached, verifyDetachedDetail, refKeyFor,
  // 0.2 — the hybrid bundles
  HybridSigningKey, HybridRecipientKey, generateHybridRecipient, loadHybridOwnerKey, loadHybridRecipientKey, hybridOwnerFromSeeds, hybridRecipientFromSeeds,
  ownerBundleOf, ownerIdOf, isOwnerBundle, isOwnerId, ownerIdBytes, OWNER_ID_PREFIX, recipientBundleOf, recipientKidOf, isHybridSigningKey, isHybridRecipientKey,
} from './keys.mjs';
export { pqAvailable, MLKEM, MLDSA, HYBRID_WRAP_TYPE, HYBRID_SIG_ALG, HYBRID_SIG_BYTES, HYBRID_SIG_CHARS } from './pq.mjs';
export { scanForSecrets, RULE_IDS, EXTRA_RULE_IDS } from './scan.mjs';
export { createCapsule } from './create.mjs';
export { verifyCapsule, inspectCapsuleHeader } from './verify.mjs';
export { restoreCapsule } from './restore.mjs';
export { fsSource, listCapsuleFiles, chunkObjectName } from './source.mjs';
export { BUILTIN_DENY, DEFAULT_ALLOW, DEFAULT_MAX_FILE_BYTES, isBuiltinDenied } from './plan.mjs';
export { matchGlob } from './glob.mjs';
export { DEFAULT_CHUNK_SIZE, HYDRATION, isPqHeader } from './header.mjs';
export { SPEC, SPEC_02, SPECS, SUITE, SCRYPT } from './crypto.mjs';
export { CapsuleError } from './errors.mjs';
