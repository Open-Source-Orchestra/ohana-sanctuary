// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// Keccak-256 (the ORIGINAL Keccak padding 0x01, as used by Ethereum — NOT NIST SHA3-256, which pads with 0x06).
// Pure BigInt, zero dependencies, runs in Node and browsers. The round constants and rotation offsets are DERIVED
// from the Keccak specification (LFSR + the triangular-number walk) instead of being typed in, and the whole
// thing is anchored by published vectors in test/crypto.test.mjs (keccak256("") = c5d246…a470, "abc" = 4e0365…6c45).

const MASK = (1n << 64n) - 1n;
const rotl = (x, n) => (n === 0 ? x : ((x << BigInt(n)) | (x >> BigInt(64 - n))) & MASK);

// ρ offsets: r[x + 5y], walk (x,y) ← (y, 2x+3y mod 5), offset = (t+1)(t+2)/2 mod 64.
const RHO = new Array(25).fill(0);
{
  let x = 1, y = 0;
  for (let t = 0; t < 24; t++) {
    RHO[x + 5 * y] = (((t + 1) * (t + 2)) / 2) % 64;
    [x, y] = [y, (2 * x + 3 * y) % 5];
  }
}

// ι round constants via the rc(t) LFSR (x^8 + x^6 + x^5 + x^4 + 1).
function rc(t) {
  if (t % 255 === 0) return 1;
  let R = 1;
  for (let i = 1; i <= t % 255; i++) {
    R <<= 1;
    if (R & 0x100) R ^= 0x171;
  }
  return R & 1;
}
const RC = [];
for (let ir = 0; ir < 24; ir++) {
  let c = 0n;
  for (let j = 0; j <= 6; j++) if (rc(j + 7 * ir)) c |= 1n << BigInt((1 << j) - 1);
  RC.push(c);
}

function keccakF(A) {
  const C = new Array(5);
  const B = new Array(25);
  for (let round = 0; round < 24; round++) {
    // θ
    for (let x = 0; x < 5; x++) C[x] = A[x] ^ A[x + 5] ^ A[x + 10] ^ A[x + 15] ^ A[x + 20];
    for (let x = 0; x < 5; x++) {
      const D = C[(x + 4) % 5] ^ rotl(C[(x + 1) % 5], 1);
      for (let y = 0; y < 25; y += 5) A[x + y] ^= D;
    }
    // ρ + π
    for (let x = 0; x < 5; x++) for (let y = 0; y < 5; y++) B[y + 5 * ((2 * x + 3 * y) % 5)] = rotl(A[x + 5 * y], RHO[x + 5 * y]);
    // χ
    for (let y = 0; y < 25; y += 5) for (let x = 0; x < 5; x++) A[x + y] = B[x + y] ^ ((~B[((x + 1) % 5) + y] & MASK) & B[((x + 2) % 5) + y]);
    // ι
    A[0] ^= RC[round];
  }
}

const RATE = 136; // bytes (1088 bits) for a 256-bit output

/** keccak256(bytes | string) → Uint8Array(32). Strings are UTF-8 encoded. */
export function keccak256(input) {
  const msg = typeof input === 'string' ? new TextEncoder().encode(input) : input;
  if (!(msg instanceof Uint8Array)) throw new TypeError('keccak256: expected Uint8Array or string');
  const A = new Array(25).fill(0n);
  const padded = new Uint8Array(Math.ceil((msg.length + 1) / RATE) * RATE);
  padded.set(msg);
  padded[msg.length] ^= 0x01; // original Keccak domain byte
  padded[padded.length - 1] ^= 0x80;
  for (let off = 0; off < padded.length; off += RATE) {
    for (let i = 0; i < RATE / 8; i++) {
      let lane = 0n;
      for (let b = 7; b >= 0; b--) lane = (lane << 8n) | BigInt(padded[off + i * 8 + b]);
      A[i] ^= lane;
    }
    keccakF(A);
  }
  const out = new Uint8Array(32);
  for (let i = 0; i < 4; i++) for (let b = 0; b < 8; b++) out[i * 8 + b] = Number((A[i] >> BigInt(8 * b)) & 0xffn);
  return out;
}

export function keccak256Hex(input) {
  const h = keccak256(input);
  let s = '0x';
  for (let i = 0; i < h.length; i++) s += h[i].toString(16).padStart(2, '0');
  return s;
}
