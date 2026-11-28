// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
//
// @ohana/capsule-core — public API of the reference implementation of ohana-capsule/0.1. See API.md.
export { canonicalize, parseStrict, parseCanonical, canonicalizeJsonText } from './canonical.mjs';
export { b64u, ctEqual } from './bytes.mjs';
export {
  generateOwnerKeys, loadOwnerSecretKey, ownerKeyFromSeed, generateX25519, loadX25519SecretKey, x25519KeyFromSecret,
  publicKeyOf, ed25519PublicKeyObject, x25519PublicKeyObject, signDetached, verifyDetached, refKeyFor,
} from './keys.mjs';
export { scanForSecrets, RULE_IDS, EXTRA_RULE_IDS } from './scan.mjs';
export { createCapsule } from './create.mjs';
export { verifyCapsule, inspectCapsuleHeader } from './verify.mjs';
export { restoreCapsule } from './restore.mjs';
export { fsSource, listCapsuleFiles, chunkObjectName } from './source.mjs';
export { BUILTIN_DENY, DEFAULT_ALLOW, DEFAULT_MAX_FILE_BYTES, isBuiltinDenied } from './plan.mjs';
export { matchGlob } from './glob.mjs';
export { DEFAULT_CHUNK_SIZE, HYDRATION } from './header.mjs';
export { SPEC, SUITE, SCRYPT } from './crypto.mjs';
export { CapsuleError } from './errors.mjs';
