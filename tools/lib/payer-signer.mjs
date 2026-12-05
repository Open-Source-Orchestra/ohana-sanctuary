// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// The OWNER-RUN payer's signer — used by tools/swarm-x402.mjs only; never product code, never a service. Written by machines of the ʻohana.
// Deterministic ECDSA over secp256k1 on the kit's own curve code (packages/gift-rail/src/secp256k1.mjs):
//   · nonce k by RFC 6979 §3.2 with HMAC-SHA-256 (https://www.rfc-editor.org/rfc/rfc6979#section-3.2; qlen = hlen = 256, so bits2octets(h) = h mod n);
//   · low-s (EIP-2; Circle's FiatToken refuses an upper-half s), v = 27 + recovery id;
//   · every signature is RECOVERED with the kit's ecrecover before it is returned — a mismatch throws (fail closed).
// Limits, said plainly: JavaScript BigInt is not constant-time, so this signs a handful of payments on the owner's own machine and must never be exposed
// to anyone who can time it. The key lives in this closure only: it is never returned, printed or put in an error message.
import { createHmac } from 'node:crypto';
import { N, HALF_N, mulBase, invN, modN, publicKeyToAddressBytes, recoverAddress } from '../../packages/gift-rail/src/secp256k1.mjs';
import { bytesToBigInt, bigIntToBytes, bytesToHex, concat } from '../../packages/gift-rail/src/bytes.mjs';
import { toChecksumAddress } from '../../packages/gift-rail/src/address.mjs';
import { hashTypedData } from '../../packages/gift-rail/src/eip712.mjs';

const hmac = (key, ...parts) => { const h = createHmac('sha256', key); for (const p of parts) h.update(p); return new Uint8Array(h.digest()); };
const ZERO = Uint8Array.of(0);
const ONE = Uint8Array.of(1);

/** RFC 6979 §3.2 candidates for k (a generator: the caller takes the next one only if r or s came out unusable). d: bigint in [1, n). */
export function* rfc6979(d, hash32) {
  const x = bigIntToBytes(d, 32);
  let z = bytesToBigInt(hash32);
  if (z >= N) z -= N;
  const h = bigIntToBytes(z, 32);
  let V = new Uint8Array(32).fill(1);
  let K = new Uint8Array(32);
  K = hmac(K, V, ZERO, x, h); V = hmac(K, V);
  K = hmac(K, V, ONE, x, h); V = hmac(K, V);
  for (;;) {
    V = hmac(K, V);
    const k = bytesToBigInt(V);
    if (k >= 1n && k < N) yield k;
    K = hmac(K, V, ZERO); V = hmac(K, V);
  }
}

/** 65-byte r‖s‖v signature (0x hex) of a 32-byte digest. Low-s; v ∈ {27, 28}. */
export function signDigestWith(d, hash32) {
  if (!(hash32 instanceof Uint8Array) || hash32.length !== 32) throw new Error('sign: the digest must be 32 bytes');
  if (typeof d !== 'bigint' || d < 1n || d >= N) throw new Error('sign: the key is out of range');
  const z = bytesToBigInt(hash32);
  let tries = 0;
  for (const k of rfc6979(d, hash32)) {
    if (++tries > 64) break;
    const R = mulBase(k);
    if (R.x >= N) continue; // recovery id 2/3 cannot be written in v; probability ~2^-128 — take the next RFC 6979 candidate
    const r = modN(R.x);
    if (r === 0n) continue;
    let s = modN(invN(k) * (z + r * d));
    if (s === 0n) continue;
    let recid = Number(R.y & 1n);
    if (s > HALF_N) { s = N - s; recid ^= 1; }
    return bytesToHex(concat(bigIntToBytes(r, 32), bigIntToBytes(s, 32), Uint8Array.of(27 + recid)));
  }
  throw new Error('sign: no usable nonce');
}

/**
 * The payer from a 0x + 64-hex key TEXT (the caller read it from a 0600 file). → { address, signDigest(hash32), signTypedData(typed) }.
 * Each signature is recovered with the kit's ecrecover (strict low-s, as USDC checks it) and must give back this address, or it throws.
 */
export function createPayer(keyText) {
  if (typeof keyText !== 'string' || !/^0x[0-9a-fA-F]{64}$/.test(keyText)) throw new Error('payer: the key file does not hold one 0x-prefixed 64-hex key (its content is not shown)');
  const d = BigInt(keyText);
  if (d < 1n || d >= N) throw new Error('payer: the key is out of range (its content is not shown)');
  const address = toChecksumAddress(bytesToHex(publicKeyToAddressBytes(mulBase(d))));
  const signDigest = (hash32) => {
    const sig = signDigestWith(d, hash32);
    const back = recoverAddress(hash32, sig, { strictLowS: true });
    if (back.toLowerCase() !== address.toLowerCase()) throw new Error('payer: a signature did not recover to the payer (refused; nothing was sent)');
    return sig;
  };
  return Object.freeze({ address, signDigest, signTypedData: (typed) => signDigest(hashTypedData(typed)) });
}
