// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
//
// Post-quantum primitives of `ohana-capsule/0.2` — NIST FIPS 203 (ML-KEM-768) and FIPS 204 (ML-DSA-65) — through node:crypto ALONE
// (zero dependencies): `generateKeyPairSync('ml-kem-768' | 'ml-dsa-65')`, `encapsulate` / `decapsulate`, `sign` / `verify`, and the
// `raw-public` / `raw-seed` key formats (import needs `asymmetricKeyType`; `jwk` has no ML-KEM form). Verified in this container on
// Node 24.15.0 / OpenSSL 3.5.5, 21 Dec 2026; API per https://nodejs.org/api/crypto.html ("Asymmetric key types": ml-dsa-* and ml-kem-*
// list the formats pem · der · jwk · raw-public · raw-seed; "crypto.encapsulate(key[, callback])", "crypto.decapsulate(key, ciphertext…)";
// read 21 Dec 2026) and https://pqc.directory/nodejs (ML-DSA since Node 24.6, ML-KEM since 24.7, both on OpenSSL ≥ 3.5).
//
// The HYBRID forms the kit uses — both halves always, so a break of either algorithm alone breaks nothing:
//   wrap      `hybrid-x25519-mlkem768`   one ephemeral X25519 agreement AND one ML-KEM-768 encapsulation feed ONE HKDF (wrap.mjs)
//   signature `hybrid-ed25519-mldsa65`   Ed25519 AND ML-DSA-65 over the SAME bytes; a verifier accepts only when BOTH verify (law L26)
// Honest words (law L6): "post-quantum ready — hybrid classical + NIST FIPS 203/204". Nothing here is "quantum-proof" or "completely safe":
// ML-KEM and ML-DSA are young standards, and the hybrid exists so that the classical half still holds if they fall (docs/PQ.md).
//
// What is random and from where: ML-KEM encapsulation and ML-DSA signing (hedged, FIPS 204 §3.4) draw from OpenSSL's DRBG through node:crypto;
// there is no injection point, so spec/vectors/capsule-0.2 holds KNOWN-ANSWER vectors produced once (verify / unwrap), the way FIPS KATs do.
import {
  generateKeyPairSync, createPublicKey, createPrivateKey, encapsulate as nodeEncapsulate, decapsulate as nodeDecapsulate,
  sign as nodeSign, verify as nodeVerify, KeyObject,
} from 'node:crypto';
import { CapsuleError } from './errors.mjs';
import { b64u, asBuffer } from './bytes.mjs';

export const MLKEM = Object.freeze({ alg: 'ml-kem-768', publicBytes: 1184, ciphertextBytes: 1088, seedBytes: 64, sharedBytes: 32, fips: 'FIPS 203' });
export const MLDSA = Object.freeze({ alg: 'ml-dsa-65', publicBytes: 1952, signatureBytes: 3309, seedBytes: 32, fips: 'FIPS 204' });
export const HYBRID_WRAP_TYPE = 'hybrid-x25519-mlkem768';
export const HYBRID_SIG_ALG = 'hybrid-ed25519-mldsa65';
export const ED25519_SIG_BYTES = 64;
/** a hybrid signature is the Ed25519 signature followed by the ML-DSA-65 signature: 64 ‖ 3309 bytes, 4498 base64url characters */
export const HYBRID_SIG_BYTES = ED25519_SIG_BYTES + MLDSA.signatureBytes;
export const HYBRID_SIG_CHARS = Math.ceil((HYBRID_SIG_BYTES * 4) / 3);

let available = null;
/** Does this Node/OpenSSL have ML-KEM-768 and ML-DSA-65? Probed once (a key pair of each), remembered. Node ≥ 24.7 on OpenSSL ≥ 3.5 says yes. */
export function pqAvailable() {
  if (available !== null) return available;
  try {
    generateKeyPairSync(MLKEM.alg);
    generateKeyPairSync(MLDSA.alg);
    available = typeof nodeEncapsulate === 'function' && typeof nodeDecapsulate === 'function';
  } catch {
    available = false;
  }
  return available;
}

const unavailable = () => new CapsuleError('pq-unsupported', 'this Node/OpenSSL has no ML-KEM-768 / ML-DSA-65 (Node ≥ 24.7 on OpenSSL ≥ 3.5): a post-quantum capsule cannot be opened or verified here, and is not judged by its classical half alone');

function fixed(x, n, what) {
  let buf;
  try {
    buf = typeof x === 'string' ? b64u.decodeFixed(x, n, what) : asBuffer(x, what);
  } catch (e) {
    if (e instanceof CapsuleError) throw new CapsuleError('bad-key', `${what} must be ${n} bytes (or their base64url)`);
    throw new CapsuleError('bad-key', `${what} must be bytes`);
  }
  if (buf.length !== n) throw new CapsuleError('bad-key', `${what} must be ${n} bytes`);
  return buf;
}

// ── key objects ──

function rawPublic(keyObject, alg, what) {
  if (!(keyObject instanceof KeyObject) || keyObject.asymmetricKeyType !== alg) throw new CapsuleError('bad-key', `${what} must be an ${alg} KeyObject`);
  return createPublicKey(keyObject).export({ format: 'raw-public' });
}
function publicFromRaw(raw, alg, n, what) {
  try {
    return createPublicKey({ key: fixed(raw, n, what), format: 'raw-public', asymmetricKeyType: alg });
  } catch (e) {
    if (e instanceof CapsuleError) throw e;
    if (!pqAvailable()) throw unavailable();
    throw new CapsuleError('bad-key', `${what} is not a valid ${alg} public key`);
  }
}
function privateFromSeed(seed, alg, n, what) {
  try {
    return createPrivateKey({ key: fixed(seed, n, what), format: 'raw-seed', asymmetricKeyType: alg });
  } catch (e) {
    if (e instanceof CapsuleError) throw e;
    if (!pqAvailable()) throw unavailable();
    throw new CapsuleError('bad-key', `${what} is not a valid ${alg} seed`);
  }
}
/** PKCS#8 (DER or PEM) → private KeyObject of the given PQ algorithm. OpenSSL 3.5 writes seed ‖ expanded key; both import. */
export function loadPqSecretKey(pkcs8, alg, what = `${alg} secret key`) {
  let b;
  try {
    b = asBuffer(pkcs8, what);
  } catch {
    throw new CapsuleError('bad-key', `${what} must be bytes (PKCS#8 DER or PEM)`);
  }
  try {
    const isPem = b.subarray(0, 11).toString('latin1') === '-----BEGIN ';
    const key = isPem ? createPrivateKey({ key: b, format: 'pem' }) : createPrivateKey({ key: b, format: 'der', type: 'pkcs8' });
    if (key.asymmetricKeyType !== alg) throw new Error('wrong key type');
    return key;
  } catch {
    if (!pqAvailable()) throw unavailable();
    throw new CapsuleError('bad-key', `${what} is not a valid ${alg} PKCS#8 private key`);
  }
}

// ── ML-KEM-768 (FIPS 203) ──

export function mlkemGenerate() {
  if (!pqAvailable()) throw unavailable();
  return generateKeyPairSync(MLKEM.alg).privateKey;
}
/** Deterministic ML-KEM-768 key from its 64-byte seed (d ‖ z, FIPS 203 §7.1) — derivation and test vectors. */
export const mlkemFromSeed = (seed64) => privateFromSeed(seed64, MLKEM.alg, MLKEM.seedBytes, 'ml-kem-768 seed');
export const mlkemPublicRaw = (keyObject) => rawPublic(keyObject, MLKEM.alg, 'ml-kem-768 key');
export const mlkemPublicKeyObject = (raw) => publicFromRaw(raw, MLKEM.alg, MLKEM.publicBytes, 'ml-kem-768 public key');
/** → { sharedSecret (32), ciphertext (1088) }. Randomness: node:crypto (OpenSSL DRBG), never the capsule rng. */
export function mlkemEncapsulate(publicKeyObject) {
  if (!pqAvailable()) throw unavailable();
  try {
    const { sharedKey, ciphertext } = nodeEncapsulate(publicKeyObject);
    return { sharedSecret: Buffer.from(sharedKey), ciphertext: Buffer.from(ciphertext) };
  } catch {
    throw new CapsuleError('bad-recipient', 'ml-kem-768 encapsulation failed (invalid public key)');
  }
}
/** → the 32-byte shared secret. A ciphertext made for another key yields a DIFFERENT secret (implicit rejection, FIPS 203 §7.3) — never an error: the AEAD that follows is the check. */
export function mlkemDecapsulate(secretKeyObject, ciphertext) {
  if (!pqAvailable()) throw unavailable();
  const ct = fixed(ciphertext, MLKEM.ciphertextBytes, 'ml-kem-768 ciphertext');
  try {
    return Buffer.from(nodeDecapsulate(secretKeyObject, ct));
  } catch {
    throw new CapsuleError('wrong-key', 'ml-kem-768 decapsulation failed');
  }
}

// ── ML-DSA-65 (FIPS 204) ──

export function mldsaGenerate() {
  if (!pqAvailable()) throw unavailable();
  return generateKeyPairSync(MLDSA.alg).privateKey;
}
/** Deterministic ML-DSA-65 key from its 32-byte seed ξ (FIPS 204 §5.1). */
export const mldsaFromSeed = (seed32) => privateFromSeed(seed32, MLDSA.alg, MLDSA.seedBytes, 'ml-dsa-65 seed');
export const mldsaPublicRaw = (keyObject) => rawPublic(keyObject, MLDSA.alg, 'ml-dsa-65 key');
export const mldsaPublicKeyObject = (raw) => publicFromRaw(raw, MLDSA.alg, MLDSA.publicBytes, 'ml-dsa-65 public key');
/** Pure ML-DSA-65, empty context (FIPS 204 Algorithm 2 with ctx = ""), hedged. → 3309 bytes. */
export function mldsaSign(secretKeyObject, message) {
  if (!pqAvailable()) throw unavailable();
  return nodeSign(null, message, secretKeyObject);
}
/** → boolean. Anything malformed is `false`, never an exception. */
export function mldsaVerify(publicKeyObjectOrRaw, message, signature) {
  if (!pqAvailable()) throw unavailable();
  try {
    const pub = publicKeyObjectOrRaw instanceof KeyObject ? publicKeyObjectOrRaw : mldsaPublicKeyObject(publicKeyObjectOrRaw);
    const sig = asBuffer(signature, 'signature');
    if (sig.length !== MLDSA.signatureBytes) return false;
    return nodeVerify(null, message, pub, sig) === true;
  } catch {
    return false;
  }
}

// ── the hybrid signature (both halves, always) ──

/** Split a hybrid signature (bytes or b64u) into its halves; null when the length is wrong. */
export function splitHybridSig(sig) {
  let buf;
  try {
    buf = typeof sig === 'string' ? b64u.decodeFixed(sig, HYBRID_SIG_BYTES, 'hybrid signature') : asBuffer(sig, 'hybrid signature');
  } catch {
    return null;
  }
  if (buf.length !== HYBRID_SIG_BYTES) return null;
  return { ed25519: buf.subarray(0, ED25519_SIG_BYTES), mldsa65: buf.subarray(ED25519_SIG_BYTES) };
}
