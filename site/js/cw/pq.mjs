// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
//
// capsule-web · post-quantum primitives of `ohana-capsule/0.2` over WebCrypto ALONE — no vendored library. NIST FIPS 203 (ML-KEM-768) and
// FIPS 204 (ML-DSA-65) arrive in WebCrypto as the algorithms "ML-KEM-768" / "ML-DSA-65" with the key formats `raw-public` and `raw-seed` and
// the methods `encapsulateBits` / `decapsulateBits` (W3C WebCrypto "Modern Algorithms" draft; shipped behind the experimental flag in Node 24 —
// verified here on Node 24.15.0 / OpenSSL 3.5.5, 21 Dec 2026). Browsers are adopting it; where a browser lacks it, `pqSupport()` says so and the
// twin REFUSES a 0.2 capsule with `pq-unsupported` — it never judges a hybrid signature by its Ed25519 half alone (law L26).
// Scope: this module VERIFIES (ML-DSA-65) and DECAPSULATES (ML-KEM-768); it does not sign or encapsulate — a 0.2 capsule is sealed by the Node reference.
// Honest words (law L6): "post-quantum ready — hybrid classical + NIST FIPS 203/204". Nothing here is "quantum-proof".
import { CapsuleError } from './errors.mjs';
import { asU8 } from './bytes.mjs';
import { subtle } from './crypto.mjs';

export const MLKEM = Object.freeze({ name: 'ML-KEM-768', publicBytes: 1184, ciphertextBytes: 1088, seedBytes: 64, sharedBytes: 32 });
export const MLDSA = Object.freeze({ name: 'ML-DSA-65', publicBytes: 1952, signatureBytes: 3309, seedBytes: 32 });
export const HYBRID_WRAP_TYPE = 'hybrid-x25519-mlkem768';
export const HYBRID_SIG_ALG = 'hybrid-ed25519-mldsa65';
export const ED25519_SIG_BYTES = 64;
export const HYBRID_SIG_BYTES = ED25519_SIG_BYTES + MLDSA.signatureBytes;
export const HYBRID_SIG_CHARS = Math.ceil((HYBRID_SIG_BYTES * 4) / 3);

let support = null;
/**
 * What this WebCrypto can do: `{ mldsa65: boolean, mlkem768: boolean, ok: boolean }` (probed once with a throwaway key each, remembered).
 * Never throws: a platform without the algorithms is a fact to report, not an error.
 */
export async function pqSupport() {
  if (support) return support;
  const out = { mldsa65: false, mlkem768: false, ok: false };
  try {
    const s = subtle();
    try {
      const k = await s.generateKey({ name: MLDSA.name }, true, ['sign', 'verify']);
      const sig = await s.sign({ name: MLDSA.name }, k.privateKey, new Uint8Array([1]));
      out.mldsa65 = sig.byteLength === MLDSA.signatureBytes && (await s.verify({ name: MLDSA.name }, k.publicKey, sig, new Uint8Array([1]))) === true;
    } catch { out.mldsa65 = false; }
    try {
      const k = await s.generateKey({ name: MLKEM.name }, true, ['encapsulateBits', 'decapsulateBits']);
      const r = await s.encapsulateBits({ name: MLKEM.name }, k.publicKey);
      const ss = await s.decapsulateBits({ name: MLKEM.name }, k.privateKey, r.ciphertext);
      out.mlkem768 = r.ciphertext.byteLength === MLKEM.ciphertextBytes && new Uint8Array(ss).length === MLKEM.sharedBytes;
    } catch { out.mlkem768 = false; }
  } catch { /* no subtle at all: both stay false */ }
  out.ok = out.mldsa65 && out.mlkem768;
  support = out;
  return out;
}

const unsupported = (what) => new CapsuleError('pq-unsupported', `this WebCrypto has no ${what}: a post-quantum (0.2) capsule cannot be ${what === MLDSA.name ? 'verified' : 'opened'} here, and is not judged by its classical half alone`);

function fixed(x, n, what) {
  let b;
  try { b = asU8(x, what); } catch { throw new CapsuleError('bad-key', `${what} must be ${n} bytes`); }
  if (b.length !== n) throw new CapsuleError('bad-key', `${what} must be ${n} bytes`);
  return b;
}

// ── ML-DSA-65 ──

/** → boolean. Malformed input is `false`; a platform without ML-DSA-65 throws `pq-unsupported` (the caller says so, never "false = forged"). */
export async function mldsaVerify(publicRaw, message, signature) {
  const sup = await pqSupport();
  if (!sup.mldsa65) throw unsupported(MLDSA.name);
  let pub;
  let sig;
  try {
    pub = fixed(publicRaw, MLDSA.publicBytes, 'ml-dsa-65 public key');
    sig = fixed(signature, MLDSA.signatureBytes, 'ml-dsa-65 signature');
  } catch { return false; }
  try {
    const s = subtle();
    const key = await s.importKey('raw-public', pub, { name: MLDSA.name }, false, ['verify']);
    return (await s.verify({ name: MLDSA.name }, key, sig, asU8(message, 'message'))) === true;
  } catch { return false; }
}



// ── ML-KEM-768 ──


/** → the 32-byte shared secret from the 64-byte seed and a ciphertext. A foreign ciphertext yields a DIFFERENT secret (implicit rejection), never an error. */
export async function mlkemDecapsulate(seed64, ciphertext) {
  const sup = await pqSupport();
  if (!sup.mlkem768) throw unsupported(MLKEM.name);
  const seed = fixed(seed64, MLKEM.seedBytes, 'ml-kem-768 seed');
  const ct = fixed(ciphertext, MLKEM.ciphertextBytes, 'ml-kem-768 ciphertext');
  try {
    const s = subtle();
    const key = await s.importKey('raw-seed', seed, { name: MLKEM.name }, false, ['decapsulateBits']);
    return new Uint8Array(await s.decapsulateBits({ name: MLKEM.name }, key, ct));
  } catch (e) {
    if (e instanceof CapsuleError) throw e;
    throw new CapsuleError('wrong-key', 'ml-kem-768 decapsulation failed');
  }
}


/** Split a hybrid signature into its halves; null when the length is wrong. */
export function splitHybridSig(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.length !== HYBRID_SIG_BYTES) return null;
  return { ed25519: bytes.subarray(0, ED25519_SIG_BYTES), mldsa65: bytes.subarray(ED25519_SIG_BYTES) };
}
