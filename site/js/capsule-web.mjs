// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
//
// capsule-web — the BROWSER implementation of `ohana-capsule/0.1` (spec/capsule-0.1.md, incl. §13): an agent's durable
// state as an encrypted, signed, versioned set of immutable objects. Client-side encrypted; we cannot read it. Lose every
// key and the capsule is gone — nothing here can recover it.
//
// A third, INDEPENDENT implementation (after capsule-core for Node and the Python restorer): vanilla ES2022 ESM, zero
// dependencies, no `node:` imports, no Buffer, no process, no network, no eval / Function / dynamic import, no
// Math.random. Crypto is WebCrypto only (AES-GCM, HKDF-SHA256, HMAC-SHA256, SHA-256, Ed25519, X25519) plus a pure-JS
// scrypt (cw/scrypt.mjs; N=32768 r=8 p=1 — the only parameters suite `oc1` allows). The SAME files run in Node (unit
// tests: tests/site/capsule-web.test.mjs) and in a browser (capsule-web-conformance.mjs runs every vector there).
// crypto.subtle exists only in a SECURE CONTEXT (https or localhost); `platformCheck()` says what a browser lacks.
//
// What is different from a file-system implementation (the §13 semantics are kept on the in-memory map):
//   · files in / files out are Maps — createCapsule takes Map<path, bytes | {bytes, mode?}> (or an array of
//     {path, bytes?, mode?, symlink?}) and returns the capsule objects as Map<'capsule.json' | 'capsule.sig' |
//     'manifest.enc' | 'chunks/<hex>.chunk', Uint8Array>; restoreCapsule returns the restored tree as a Map
//     (without restore-report.json — that text is `reportText`) and null on any integrity failure
//   · a dropped folder has no modes ⇒ 0o644 unless the caller says otherwise; symlinks do not exist in a browser
//     (`symlink` entries are accepted only so the conformance tree reproduces; they are always excluded)
//   · the order in which not-allowed paths are LISTED beyond the 2000 cap is the byte order of the path
//     (capsule-core: readdir order); the exact count is in the summary entry either way
//   · scanning bytes: UTF-16 by BOM; otherwise UTF-8 when valid and, if the bytes are not plain ASCII, also Latin-1;
//     findings of both readings are merged (never weaker than capsule-core, which reads buffers as Latin-1)
//   · randomness is crypto.getRandomValues; `rng` exists for test vectors ONLY
//
// Secrets: passphrases, seeds, keys are the CALLER'S bytes; this package never stores, logs, sends or puts them in an
// error message, a report or a finding (tests assert it with sentinel strings). The Uint8Array copies it owns are wiped
// after use — best effort: a JS engine makes no promise about other copies.
import {
  sha256 as sha256Parts, sha256hex, systemRng, aeadSeal, aeadOpen, hkdf, hmacSha256,
} from './cw/crypto.mjs';
import { b64u, hex, utf8, fromUtf8 } from './cw/bytes.mjs';
import { CapsuleError } from './cw/errors.mjs';
import { ownerKeyFromSeed, verifyDetached, x25519Derive, x25519PublicOf } from './cw/keys.mjs';

export { SPEC, SPEC_02, SPECS, SUITE, SCRYPT } from './cw/crypto.mjs';
export { DEFAULT_CHUNK_SIZE, HYDRATION, isPqHeader } from './cw/header.mjs';
export { BUILTIN_DENY, DEFAULT_ALLOW, DEFAULT_MAX_FILE_BYTES, isBuiltinDenied } from './cw/plan.mjs';
export { RULE_IDS, EXTRA_RULE_IDS, scanForSecrets } from './cw/scan.mjs';
export { CapsuleError } from './cw/errors.mjs';
export { b64u, hex, utf8, fromUtf8, concat, ctEqual } from './cw/bytes.mjs';
export { canonicalize, parseStrict, parseCanonical, canonicalizeJsonText } from './cw/canonical.mjs';
export { matchGlob } from './cw/glob.mjs';
export { scrypt } from './cw/scrypt.mjs';
export {
  ownerKeyFromSeed, generateOwnerKeys, verifyDetached, verifyDetachedDetail, ownerBundleOf, ownerIdOf, isOwnerBundle, isOwnerId, ownerIdBytes, OWNER_ID_PREFIX, x25519KeyFromSecret, generateX25519, agentRefFor,
} from './cw/keys.mjs';
export { pqSupport, mldsaVerify, mlkemDecapsulate, mlkemPkcs8Parts, mlkemPublicOfExpanded, HYBRID_WRAP_TYPE, HYBRID_SIG_ALG, HYBRID_SIG_CHARS, MLKEM, MLDSA } from './cw/pq.mjs';
export { unwrapCdk } from './cw/wrap.mjs';
export { createCapsule } from './cw/create.mjs';
export { verifyCapsule, inspectCapsuleHeader } from './cw/verify.mjs';
export { restoreCapsule } from './cw/restore.mjs';
export { mapSource, countingSource, listObjects } from './cw/source.mjs';
export { readFileList } from './cw/files.mjs';
export { newRecoveryKey, formatRecoveryKey, parseRecoveryKey, RECOVERY_KID, RECOVERY_PREFIX } from './cw/recovery.mjs';

export const IMPLEMENTATION = Object.freeze({ name: 'capsule-web', crypto: 'WebCrypto + pure-JS scrypt', version: '0.1.0-alpha.0' });

/** SHA-256 of bytes → Uint8Array(32) */
export async function sha256(u8) {
  return sha256Parts(u8);
}
/** SHA-256 of bytes → lowercase hex */
export async function sha256Hex(u8) {
  return sha256hex(u8);
}

/** n random bytes from crypto.getRandomValues — never Math.random. */
export function randomBytes(n) {
  if (!Number.isInteger(n) || n < 0 || n > 2 ** 30) throw new CapsuleError('bad-options', 'randomBytes needs an integer 0..2^30');
  return systemRng(n);
}

/**
 * Does THIS browser/runtime have what the capsule needs? Runs tiny known-answer checks (RFC 8032 Ed25519, RFC 7748 X25519,
 * FIPS 180 SHA-256, AES-GCM round trip, HKDF, HMAC). Never throws.
 * @returns {Promise<{ok:boolean, secureContext:boolean, missing:string[]}>}
 */
export async function platformCheck() {
  const missing = [];
  const probe = async (name, fn) => {
    try {
      if (!(await fn())) missing.push(name);
    } catch {
      missing.push(name);
    }
  };
  const secureContext = typeof globalThis.isSecureContext === 'boolean' ? globalThis.isSecureContext : !!globalThis.crypto?.subtle;
  if (!globalThis.crypto || typeof globalThis.crypto.getRandomValues !== 'function') missing.push('getRandomValues');
  if (!globalThis.crypto?.subtle) {
    missing.push('crypto.subtle');
    return { ok: false, secureContext, missing };
  }
  await probe('sha-256', async () => hex.encode(await sha256Parts(utf8('abc'))) === 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  await probe('hkdf-sha256', async () => {
    return (await hkdf(new Uint8Array(32), 'platform-check', 32)).length === 32;
  });
  await probe('hmac-sha256', async () => {
    return hex.encode(await hmacSha256(utf8('key'), utf8('The quick brown fox jumps over the lazy dog'))) === 'f7bc83f430538424b13298e6aa6fb143ef4d59a14946175997479dbc2d1a3cd8';
  });
  await probe('aes-256-gcm', async () => {
    const key = new Uint8Array(32).fill(7);
    const nonce = new Uint8Array(12).fill(9);
    const sealed = await aeadSeal(key, nonce, utf8('aad'), utf8('hello'));
    return fromUtf8(await aeadOpen(key, nonce, utf8('aad'), sealed)) === 'hello' && sealed.length === 5 + 16;
  });
  await probe('ed25519', async () => {
    // RFC 8032 §7.1 test 1
    const k = await ownerKeyFromSeed(hex.decode('9d61b19deffd5a60ba844af492ec2cc44449c5697b326919703bac031cae7f60'));
    const sig = await k.sign(new Uint8Array(0));
    return hex.encode(b64u.decode(k.publicKey)) === 'd75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a'
      && hex.encode(sig) === 'e5564300c360ac729086e2cc806e828a84877f1eb8e5d974d873e065224901555fb8821590a33bacc61e39701cf9b46bd25bf5f0595bbe24655141438e7a100b'
      && (await verifyDetached(k.publicKey, new Uint8Array(0), b64u.encode(sig)));
  });
  await probe('x25519', async () => {
    // RFC 7748 §6.1
    const alice = hex.decode('77076d0a7318a57d3c16c17251b26645df4c2f87ebc0992ab177fba51db92c2a');
    const bobPub = hex.decode('de9edb7d7b7dc1b4d35b61c2ece435373f8343c85b78674dadfc7e146f882b4f');
    return hex.encode(await x25519PublicOf(alice)) === '8520f0098930a754748b7ddcb43ef75a0dbf3a0d26381af4eba4a98eaa9b4e6a'
      && hex.encode(await x25519Derive(alice, bobPub)) === '4a5d9d5ba4ce2de1728e3bf480350f25e07e21c947d19e3376f09b3c1e161742';
  });
  return { ok: missing.length === 0, secureContext, missing };
}
