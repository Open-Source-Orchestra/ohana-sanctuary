// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
//
// capsule-web · scrypt (RFC 7914) in pure JavaScript — WebCrypto has no scrypt, and the `passphrase` wrap of
// ohana-capsule/0.1 needs it (suite oc1 fixes N=32768, r=8, p=1, dkLen=32).
//
//   · self-contained: its own SHA-256 / HMAC / PBKDF2 (c = 1, the only form scrypt needs), so it also works for the
//     empty password of RFC vector #1 (WebCrypto refuses zero-length HMAC/PBKDF2 keys) and has no async crypto dependency
//   · one Uint32Array of 32·r·N words for V (N=32768, r=8: 32 MiB), Salsa20/8 unrolled on locals, no allocation in the loops
//   · COOPERATIVE: every ~8 ms of work it `await`s a macrotask (see yield.mjs) so the page can paint and take input;
//     `onProgress(fraction)` is called after each yield and once at the end
//   · endianness-independent: bytes ↔ words go through DataView with an explicit little-endian flag
//
// Verified against RFC 7914 §8 (Salsa20/8), §9 (BlockMix), §10 (ROMix), §11 (PBKDF2), §12 (scrypt) and against the
// capsule vector's passphrase-wrap KEK (tests/site/capsule-web.test.mjs). Passwords/keys are the CALLER'S bytes: they
// are never logged, and this module never touches the network, storage or any global state.
import { CapsuleError } from './errors.mjs';
import { createYielder } from './yield.mjs';

// ───────────────────────── SHA-256 / HMAC / PBKDF2(c=1) ─────────────────────────
// FIPS 180-4 §4.2.2 / §5.3.3 constants, written out literally: deriving them with Math.cbrt/Math.sqrt would make a hash
// depend on the last bit of a transcendental function, which engines are free to round differently.
const K256 = Uint32Array.from([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);
const H256 = Uint32Array.from([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);

const rotr = (x, n) => (x >>> n) | (x << (32 - n));

function compress(H, W, block, off) {
  for (let t = 0; t < 16; t++) {
    const j = off + 4 * t;
    W[t] = (block[j] << 24) | (block[j + 1] << 16) | (block[j + 2] << 8) | block[j + 3];
  }
  for (let t = 16; t < 64; t++) {
    const a = W[t - 15];
    const b = W[t - 2];
    W[t] = (W[t - 16] + (rotr(a, 7) ^ rotr(a, 18) ^ (a >>> 3)) + W[t - 7] + (rotr(b, 17) ^ rotr(b, 19) ^ (b >>> 10))) | 0;
  }
  let a = H[0]; let b = H[1]; let c = H[2]; let d = H[3]; let e = H[4]; let f = H[5]; let g = H[6]; let h = H[7];
  for (let t = 0; t < 64; t++) {
    const t1 = (h + (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) + ((e & f) ^ (~e & g)) + K256[t] + W[t]) | 0;
    const t2 = ((rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) | 0;
    h = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0;
  }
  H[0] = (H[0] + a) | 0; H[1] = (H[1] + b) | 0; H[2] = (H[2] + c) | 0; H[3] = (H[3] + d) | 0;
  H[4] = (H[4] + e) | 0; H[5] = (H[5] + f) | 0; H[6] = (H[6] + g) | 0; H[7] = (H[7] + h) | 0;
}

/** SHA-256 of the concatenation of `parts` (Uint8Arrays), synchronously. */
export function sha256Sync(...parts) {
  const H = Uint32Array.from(H256);
  const W = new Uint32Array(64);
  let total = 0;
  for (const p of parts) total += p.length;
  const padded = new Uint8Array(Math.ceil((total + 9) / 64) * 64);
  let o = 0;
  for (const p of parts) { padded.set(p, o); o += p.length; }
  padded[total] = 0x80;
  const dv = new DataView(padded.buffer);
  dv.setUint32(padded.length - 8, Math.floor((total * 8) / 4294967296));
  dv.setUint32(padded.length - 4, (total * 8) >>> 0);
  for (let off = 0; off < padded.length; off += 64) compress(H, W, padded, off);
  const out = new Uint8Array(32);
  const odv = new DataView(out.buffer);
  for (let i = 0; i < 8; i++) odv.setUint32(4 * i, H[i]);
  return out;
}

export function hmacSha256Sync(key, ...msg) {
  let k = key;
  if (k.length > 64) k = sha256Sync(k);
  const ipad = new Uint8Array(64).fill(0x36);
  const opad = new Uint8Array(64).fill(0x5c);
  for (let i = 0; i < k.length; i++) { ipad[i] ^= k[i]; opad[i] ^= k[i]; }
  const inner = sha256Sync(ipad, ...msg);
  const out = sha256Sync(opad, inner);
  ipad.fill(0); opad.fill(0); inner.fill(0);
  return out;
}

/** PBKDF2-HMAC-SHA256 with an iteration count of 1 (all scrypt needs). */
export function pbkdf2Sha256C1(password, salt, dkLen) {
  const out = new Uint8Array(dkLen);
  const msg = new Uint8Array(salt.length + 4);
  msg.set(salt, 0);
  const dv = new DataView(msg.buffer);
  for (let block = 1, o = 0; o < dkLen; block++, o += 32) {
    dv.setUint32(salt.length, block);
    const u = hmacSha256Sync(password, msg);
    out.set(u.subarray(0, Math.min(32, dkLen - o)), o);
    u.fill(0);
  }
  return out;
}

// ───────────────────────── Salsa20/8 · BlockMix · ROMix ─────────────────────────

/**
 * scryptBlockMix (RFC 7914 §4) for `r`: reads 2r 64-byte blocks (32·r words) from X, writes the shuffled result to Y.
 * Salsa20/8 is unrolled on 16 locals; X and Y must be distinct arrays.
 */
export function blockMix(X, Y, r) {
  const last = (2 * r - 1) * 16;
  let x0 = X[last]; let x1 = X[last + 1]; let x2 = X[last + 2]; let x3 = X[last + 3];
  let x4 = X[last + 4]; let x5 = X[last + 5]; let x6 = X[last + 6]; let x7 = X[last + 7];
  let x8 = X[last + 8]; let x9 = X[last + 9]; let x10 = X[last + 10]; let x11 = X[last + 11];
  let x12 = X[last + 12]; let x13 = X[last + 13]; let x14 = X[last + 14]; let x15 = X[last + 15];
  let t = 0;
  for (let i = 0; i < 2 * r; i++) {
    const bi = i * 16;
    x0 ^= X[bi]; x1 ^= X[bi + 1]; x2 ^= X[bi + 2]; x3 ^= X[bi + 3];
    x4 ^= X[bi + 4]; x5 ^= X[bi + 5]; x6 ^= X[bi + 6]; x7 ^= X[bi + 7];
    x8 ^= X[bi + 8]; x9 ^= X[bi + 9]; x10 ^= X[bi + 10]; x11 ^= X[bi + 11];
    x12 ^= X[bi + 12]; x13 ^= X[bi + 13]; x14 ^= X[bi + 14]; x15 ^= X[bi + 15];
    const j0 = x0; const j1 = x1; const j2 = x2; const j3 = x3; const j4 = x4; const j5 = x5; const j6 = x6; const j7 = x7;
    const j8 = x8; const j9 = x9; const j10 = x10; const j11 = x11; const j12 = x12; const j13 = x13; const j14 = x14; const j15 = x15;
    for (let k = 0; k < 4; k++) { // 4 double rounds = Salsa20/8
      // column round
      t = (x0 + x12) | 0; x4 ^= (t << 7) | (t >>> 25);  t = (x4 + x0) | 0; x8 ^= (t << 9) | (t >>> 23);
      t = (x8 + x4) | 0; x12 ^= (t << 13) | (t >>> 19);  t = (x12 + x8) | 0; x0 ^= (t << 18) | (t >>> 14);
      t = (x5 + x1) | 0; x9 ^= (t << 7) | (t >>> 25);    t = (x9 + x5) | 0; x13 ^= (t << 9) | (t >>> 23);
      t = (x13 + x9) | 0; x1 ^= (t << 13) | (t >>> 19);  t = (x1 + x13) | 0; x5 ^= (t << 18) | (t >>> 14);
      t = (x10 + x6) | 0; x14 ^= (t << 7) | (t >>> 25);  t = (x14 + x10) | 0; x2 ^= (t << 9) | (t >>> 23);
      t = (x2 + x14) | 0; x6 ^= (t << 13) | (t >>> 19);  t = (x6 + x2) | 0; x10 ^= (t << 18) | (t >>> 14);
      t = (x15 + x11) | 0; x3 ^= (t << 7) | (t >>> 25);  t = (x3 + x15) | 0; x7 ^= (t << 9) | (t >>> 23);
      t = (x7 + x3) | 0; x11 ^= (t << 13) | (t >>> 19);  t = (x11 + x7) | 0; x15 ^= (t << 18) | (t >>> 14);
      // row round
      t = (x0 + x3) | 0; x1 ^= (t << 7) | (t >>> 25);    t = (x1 + x0) | 0; x2 ^= (t << 9) | (t >>> 23);
      t = (x2 + x1) | 0; x3 ^= (t << 13) | (t >>> 19);   t = (x3 + x2) | 0; x0 ^= (t << 18) | (t >>> 14);
      t = (x5 + x4) | 0; x6 ^= (t << 7) | (t >>> 25);    t = (x6 + x5) | 0; x7 ^= (t << 9) | (t >>> 23);
      t = (x7 + x6) | 0; x4 ^= (t << 13) | (t >>> 19);   t = (x4 + x7) | 0; x5 ^= (t << 18) | (t >>> 14);
      t = (x10 + x9) | 0; x11 ^= (t << 7) | (t >>> 25);  t = (x11 + x10) | 0; x8 ^= (t << 9) | (t >>> 23);
      t = (x8 + x11) | 0; x9 ^= (t << 13) | (t >>> 19);  t = (x9 + x8) | 0; x10 ^= (t << 18) | (t >>> 14);
      t = (x15 + x14) | 0; x12 ^= (t << 7) | (t >>> 25); t = (x12 + x15) | 0; x13 ^= (t << 9) | (t >>> 23);
      t = (x13 + x12) | 0; x14 ^= (t << 13) | (t >>> 19); t = (x14 + x13) | 0; x15 ^= (t << 18) | (t >>> 14);
    }
    x0 = (x0 + j0) | 0; x1 = (x1 + j1) | 0; x2 = (x2 + j2) | 0; x3 = (x3 + j3) | 0;
    x4 = (x4 + j4) | 0; x5 = (x5 + j5) | 0; x6 = (x6 + j6) | 0; x7 = (x7 + j7) | 0;
    x8 = (x8 + j8) | 0; x9 = (x9 + j9) | 0; x10 = (x10 + j10) | 0; x11 = (x11 + j11) | 0;
    x12 = (x12 + j12) | 0; x13 = (x13 + j13) | 0; x14 = (x14 + j14) | 0; x15 = (x15 + j15) | 0;
    // Y = (Y[0], Y[2], …, Y[2r-2], Y[1], Y[3], …, Y[2r-1])
    const o = (i & 1 ? r + (i >> 1) : i >> 1) * 16;
    Y[o] = x0; Y[o + 1] = x1; Y[o + 2] = x2; Y[o + 3] = x3; Y[o + 4] = x4; Y[o + 5] = x5; Y[o + 6] = x6; Y[o + 7] = x7;
    Y[o + 8] = x8; Y[o + 9] = x9; Y[o + 10] = x10; Y[o + 11] = x11; Y[o + 12] = x12; Y[o + 13] = x13; Y[o + 14] = x14; Y[o + 15] = x15;
  }
}

/** bytes (LE) → words, words → bytes (LE) */
function loadWords(bytes, off, words) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset + off, words.length * 4);
  for (let i = 0; i < words.length; i++) words[i] = dv.getUint32(4 * i, true);
}
function storeWords(words, bytes, off) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset + off, words.length * 4);
  for (let i = 0; i < words.length; i++) dv.setUint32(4 * i, words[i], true);
}

const MAX_V_BYTES = 2 ** 30; // refuse parameters that would need more than 1 GiB for V (the capsule layer only ever asks for 32 MiB)
const STEP = 32; // BlockMix calls between clock checks

/**
 * scrypt(password, salt, {N, r, p, dkLen}) → Promise<Uint8Array(dkLen)>, RFC 7914.
 * @param {Uint8Array} password  the caller's bytes (any length, may be empty)
 * @param {Uint8Array} salt
 * @param {{N:number,r:number,p:number,dkLen:number}} params  N a power of two ≥ 2; V needs 128·r·N bytes (≤ 1 GiB)
 * @param {{onProgress?:(fraction:number)=>void, yieldEveryMs?:number, yieldFn?:()=>Promise<void>}} [opts]
 */
export async function scrypt(password, salt, params, opts = {}) {
  const { N, r, p, dkLen } = params ?? {};
  if (!(password instanceof Uint8Array) || !(salt instanceof Uint8Array)) throw new CapsuleError('bad-options', 'scrypt needs byte arrays');
  if (!Number.isInteger(N) || N < 2 || N > 2 ** 30 || (N & (N - 1)) !== 0) throw new CapsuleError('bad-options', 'scrypt N must be a power of two >= 2');
  if (!Number.isInteger(r) || r < 1 || r > 64 || !Number.isInteger(p) || p < 1 || p > 64) throw new CapsuleError('bad-options', 'scrypt r and p must be small positive integers');
  if (!Number.isInteger(dkLen) || dkLen < 1 || dkLen > 1024) throw new CapsuleError('bad-options', 'scrypt dkLen must be 1..1024');
  if (128 * r * N > MAX_V_BYTES) throw new CapsuleError('bad-options', 'scrypt parameters need more memory than allowed');
  const { onProgress, yieldEveryMs = 8, yieldFn } = opts;
  const y = createYielder(yieldEveryMs, yieldFn);

  const words = 32 * r;
  const B = pbkdf2Sha256C1(password, salt, p * 128 * r);
  let X = new Uint32Array(words);
  let Y = new Uint32Array(words);
  const V = new Uint32Array(words * N);
  const mask = N - 1;
  const total = 2 * N * p;
  let done = 0;
  const report = () => { if (typeof onProgress === 'function') onProgress(Math.min(1, done / total)); };
  try {
    for (let blk = 0; blk < p; blk++) {
      loadWords(B, blk * 128 * r, X);
      for (let n = 0; n < N;) {
        const end = Math.min(N, n + STEP);
        for (; n < end; n++) {
          V.set(X, n * words);
          blockMix(X, Y, r);
          const tmp = X; X = Y; Y = tmp;
        }
        done += STEP;
        if (await y.maybe()) report();
      }
      for (let n = 0; n < N;) {
        const end = Math.min(N, n + STEP);
        for (; n < end; n++) {
          const j = (X[(2 * r - 1) * 16] & mask) * words; // Integerify: the low word of B[2r-1] is enough for N <= 2^32
          for (let k = 0; k < words; k++) X[k] ^= V[j + k];
          blockMix(X, Y, r);
          const tmp = X; X = Y; Y = tmp;
        }
        done += STEP;
        if (await y.maybe()) report();
      }
      storeWords(X, B, blk * 128 * r);
    }
    done = total;
    report();
    return pbkdf2Sha256C1(password, B, dkLen);
  } finally {
    V.fill(0); X.fill(0); Y.fill(0); B.fill(0);
  }
}
