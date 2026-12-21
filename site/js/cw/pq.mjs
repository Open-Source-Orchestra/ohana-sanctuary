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


// ── ML-KEM-768 PKCS#8 (PAʻA PQ-4 / PQ-5) ──
// The kit writes OpenSSL 3.5's default `seed ‖ expanded` (ml-kem.output_formats=seed-priv); readers accept the three encodings of draft-ietf-lamps-kyber-certificates:
// CHOICE { seed [0] IMPLICIT OCTET STRING(64), expandedKey OCTET STRING(2400), both SEQUENCE { seed OCTET STRING, expandedKey OCTET STRING } }.
// WebCrypto imports a SEED (`raw-seed`): `seed` and `both` open here; `expandedKey` alone cannot be imported without its seed, said out loud (bad-key) — never a guess.
// The recipient's PUBLIC key (bound into the KEK) is derived from the expanded key when present (FIPS 203 / PQClean layout: dk_pke(1152) ‖ ek(1184) ‖ H(ek)(32) ‖ z(32)), so a holder
// of the kit's own key file needs no separate .pub; a seed-only file still needs the caller's `mlkemPub` (WebCrypto cannot derive the public half of an imported seed).
export const MLKEM_EXPANDED_BYTES = 2400;
const MLKEM_ALG_ID = [0x30, 0x0b, 0x06, 0x09, 0x60, 0x86, 0x48, 0x01, 0x65, 0x03, 0x04, 0x04, 0x02];
function derTlv(buf, off) {
  if (off + 2 > buf.length) throw new Error('short');
  const tag = buf[off]; const lenByte = buf[off + 1]; off += 2;
  let length = lenByte;
  if (lenByte >= 0x80) {
    const n = lenByte & 0x7f;
    if (n === 0 || n > 2 || off + n > buf.length) throw new Error('length');
    length = 0; for (let i = 0; i < n; i++) length = (length << 8) | buf[off + i];
    off += n;
  }
  if (off + length > buf.length) throw new Error('short');
  return { tag, value: buf.subarray(off, off + length), end: off + length };
}
/** An ML-KEM-768 PKCS#8 DER (or PEM text as bytes) → { seed: Uint8Array|null, expanded: Uint8Array|null }. Throws bad-key for anything else. */
export function mlkemPkcs8Parts(input) {
  let der;
  try { der = asU8(input, 'ml-kem-768 pkcs8'); } catch { throw new CapsuleError('bad-key', 'an ML-KEM-768 PKCS#8 must be bytes'); }
  if (der.length > 11 && der[0] === 0x2d && String.fromCharCode(...der.subarray(0, 11)) === '-----BEGIN ') {
    const body = String.fromCharCode(...der).split(/\r?\n/).filter((l) => l && !l.startsWith('-----')).join('').replace(/\s+/g, '');
    try { der = Uint8Array.from(atob(body), (c) => c.charCodeAt(0)); } catch { throw new CapsuleError('bad-key', 'not a valid ML-KEM-768 PKCS#8 PEM'); }
  }
  try {
    const seq = derTlv(der, 0);
    if (seq.tag !== 0x30 || seq.end !== der.length) throw new Error('sequence');
    const b = seq.value;
    const ver = derTlv(b, 0); if (ver.tag !== 0x02 || ver.value.length !== 1 || ver.value[0] !== 0) throw new Error('version');
    const alg = derTlv(b, ver.end); if (alg.tag !== 0x30 || !MLKEM_ALG_ID.every((x, i) => b[ver.end + i] === x)) throw new Error('algorithm');
    const pk = derTlv(b, alg.end); if (pk.tag !== 0x04 || pk.end !== b.length) throw new Error('privateKey');
    const inner = derTlv(pk.value, 0); if (inner.end !== pk.value.length) throw new Error('trailing');
    if (inner.tag === 0x80 && inner.value.length === MLKEM.seedBytes) return { seed: new Uint8Array(inner.value), expanded: null };
    if (inner.tag === 0x04 && inner.value.length === MLKEM_EXPANDED_BYTES) return { seed: null, expanded: new Uint8Array(inner.value) };
    if (inner.tag === 0x30) {
      const s = derTlv(inner.value, 0); const e = derTlv(inner.value, s.end);
      if (s.tag === 0x04 && s.value.length === MLKEM.seedBytes && e.tag === 0x04 && e.value.length === MLKEM_EXPANDED_BYTES && e.end === inner.value.length) return { seed: new Uint8Array(s.value), expanded: new Uint8Array(e.value) };
    }
    throw new Error('shape');
  } catch (e) {
    if (e instanceof CapsuleError) throw e;
    throw new CapsuleError('bad-key', 'not an ML-KEM-768 PKCS#8 private key (seed ‖ expanded, expandedKey, or seed)');
  }
}
/** The 1184-byte public key embedded in a FIPS 203 / PQClean expanded ML-KEM-768 secret key: dk_pke(1152) ‖ ek(1184) ‖ H(ek)(32) ‖ z(32). */
export const mlkemPublicOfExpanded = (expanded) => new Uint8Array(expanded.subarray(1152, 1152 + MLKEM.publicBytes));

/** Split a hybrid signature into its halves; null when the length is wrong. */
export function splitHybridSig(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.length !== HYBRID_SIG_BYTES) return null;
  return { ed25519: bytes.subarray(0, ED25519_SIG_BYTES), mldsa65: bytes.subarray(ED25519_SIG_BYTES) };
}
