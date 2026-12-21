// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// The ONE place the Reserve imports the capsule engine. Everything else asks for it through `createReserve({ capsule })`
// (default: this real engine) so tests can wrap it with fault injection — and so a second implementation could be swapped in.
import * as core from '../../capsule-core/src/index.mjs';

export const realCapsule = core;
export const {
  canonicalize, parseCanonical, b64u, signDetached, verifyDetached, verifyDetachedDetail, scanForSecrets, refKeyFor, CapsuleError, matchGlob,
  createCapsule, verifyCapsule, restoreCapsule, listCapsuleFiles, DEFAULT_ALLOW, BUILTIN_DENY, isBuiltinDenied,
  generateOwnerKeys, loadOwnerSecretKey, generateX25519, loadX25519SecretKey, publicKeyOf,
  // 0.2 — post-quantum ready (hybrid bundles)
  generateHybridRecipient, loadHybridOwnerKey, loadHybridRecipientKey, HybridSigningKey, HybridRecipientKey, ownerBundleOf, ownerIdOf, isOwnerBundle, isOwnerId, OWNER_ID_PREFIX,
  HYBRID_WRAP_TYPE, HYBRID_SIG_ALG, HYBRID_SIG_CHARS, pqAvailable,
} = core;

/** The functions the Reserve calls on an engine. A custom `capsule` option must provide all of them. */
export const ENGINE_FUNCTIONS = ['createCapsule', 'verifyCapsule', 'restoreCapsule', 'listCapsuleFiles', 'scanForSecrets', 'refKeyFor', 'canonicalize', 'signDetached', 'verifyDetached', 'matchGlob', 'generateOwnerKeys', 'generateX25519'];

export function assertEngine(e) {
  for (const f of [...ENGINE_FUNCTIONS, 'CapsuleError']) if (typeof e?.[f] !== 'function') throw new TypeError(`capsule engine lacks ${f}`);
  return e;
}
