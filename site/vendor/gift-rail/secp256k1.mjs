// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// secp256k1 public-key RECOVERY (ecrecover) in plain BigInt — zero dependencies, Node + browsers.
// This module only ever handles PUBLIC data (message hash + signature → signer). It has no signing function:
// "the kit never holds a key" (L1/L2). The synthetic demo signer lives in demo-wallet.mjs and is labelled as such.
// Variable-time arithmetic is fine here because nothing secret passes through it.
import { bytesToBigInt, bytesToHex, hexToBytes, bigIntToBytes, concat } from './bytes.mjs';
import { keccak256 } from './keccak.mjs';

export const P = (1n << 256n) - (1n << 32n) - 977n;
export const N = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;
export const GX = 0x79be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798n;
export const GY = 0x483ada7726a3c4655da4fbfc0e1108a8fd17b448a68554199c47d08ffb10d4b8n;
export const HALF_N = N >> 1n;

const mod = (a, m = P) => { const r = a % m; return r >= 0n ? r : r + m; };

function inv(a, m = P) {
  // extended Euclid
  let [lo, hi] = [mod(a, m), m];
  let [x0, x1] = [1n, 0n];
  while (lo > 1n) {
    const q = hi / lo;
    [hi, lo] = [lo, hi - q * lo];
    [x1, x0] = [x0, x1 - q * x0];
  }
  if (lo !== 1n) throw new Error('inv: not invertible');
  return mod(x0, m);
}

function powmod(base, exp, m) {
  let r = 1n, b = mod(base, m), e = exp;
  while (e > 0n) { if (e & 1n) r = (r * b) % m; b = (b * b) % m; e >>= 1n; }
  return r;
}

// Jacobian points {X,Y,Z}; infinity ⇔ Z === 0n
const INF = { X: 0n, Y: 1n, Z: 0n };

function dbl(p) {
  if (p.Z === 0n || p.Y === 0n) return INF;
  const YY = (p.Y * p.Y) % P;
  const S = (4n * p.X * YY) % P;
  const M = (3n * p.X * p.X) % P;
  const X3 = mod(M * M - 2n * S);
  const Y3 = mod(M * (S - X3) - 8n * YY * YY);
  const Z3 = (2n * p.Y * p.Z) % P;
  return { X: X3, Y: Y3, Z: Z3 };
}

function add(p, q) {
  if (p.Z === 0n) return q;
  if (q.Z === 0n) return p;
  const Z1Z1 = (p.Z * p.Z) % P, Z2Z2 = (q.Z * q.Z) % P;
  const U1 = (p.X * Z2Z2) % P, U2 = (q.X * Z1Z1) % P;
  const S1 = (p.Y * q.Z * Z2Z2) % P, S2 = (q.Y * p.Z * Z1Z1) % P;
  if (U1 === U2) return S1 === S2 ? dbl(p) : INF;
  const H = mod(U2 - U1), R = mod(S2 - S1);
  const HH = (H * H) % P, HHH = (H * HH) % P, V = (U1 * HH) % P;
  const X3 = mod(R * R - HHH - 2n * V);
  const Y3 = mod(R * (V - X3) - S1 * HHH);
  const Z3 = (p.Z * q.Z * H) % P;
  return { X: X3, Y: Y3, Z: Z3 };
}

function mul(p, k) {
  let r = INF, a = p, e = mod(k, N);
  while (e > 0n) { if (e & 1n) r = add(r, a); a = dbl(a); e >>= 1n; }
  return r;
}

function toAffine(p) {
  if (p.Z === 0n) return null;
  const zi = inv(p.Z);
  const zi2 = (zi * zi) % P;
  return { x: (p.X * zi2) % P, y: (p.Y * zi2 * zi) % P };
}

const fromAffine = (a) => ({ X: a.x, Y: a.y, Z: 1n });
const G = fromAffine({ x: GX, y: GY });

/** affine point on the curve? (y² = x³ + 7) */
export function isOnCurve(pt) {
  if (!pt) return false;
  return mod(pt.y * pt.y) === mod(pt.x * pt.x * pt.x + 7n);
}

/** modular helpers on the group order (math only — used by the synthetic demo signer, which lives in demo-wallet.mjs). */
export const modN = (a) => mod(a, N);
export const invN = (a) => inv(a, N);

/** k·G as an affine point (k in [1, N-1]). Used by tests and the demo wallet only. */
export function mulBase(k) {
  return toAffine(mul(G, k));
}

/** affine multiplication used by tests to prove N·G = ∞ and similar group-law facts */
export function mulPoint(pt, k) {
  return toAffine(mul(fromAffine(pt), k));
}

export function addPoints(a, b) {
  return toAffine(add(fromAffine(a), fromAffine(b)));
}

/** @returns {{r: bigint, s: bigint, recid: 0|1}} parsed from 65 bytes (v ∈ {0,1,27,28}); throws on anything else (fail closed). */
export function parseSignature(sig) {
  const bytes = typeof sig === 'string' ? hexToBytes(sig) : sig;
  if (!(bytes instanceof Uint8Array) || bytes.length !== 65) throw new Error('signature: need exactly 65 bytes (r‖s‖v)');
  const v = bytes[64];
  let recid;
  if (v === 27 || v === 28) recid = v - 27;
  else if (v === 0 || v === 1) recid = v;
  else throw new Error('signature: v must be 0, 1, 27 or 28');
  return { r: bytesToBigInt(bytes.subarray(0, 32)), s: bytesToBigInt(bytes.subarray(32, 64)), recid };
}

/**
 * ecrecover: public key (affine) that signed `hash32` with (r, s, recid). Throws on any invalid input.
 * Only recid 0/1 (r < N), which is all Ethereum uses.
 */
export function recoverPublicKey(hash32, r, s, recid) {
  if (!(hash32 instanceof Uint8Array) || hash32.length !== 32) throw new Error('recover: hash must be 32 bytes');
  if (r < 1n || r >= N || s < 1n || s >= N) throw new Error('recover: r or s out of range');
  if (recid !== 0 && recid !== 1) throw new Error('recover: bad recovery id');
  if (r >= P) throw new Error('recover: r is not a field element');
  const y2 = mod(r * r * r + 7n);
  let y = powmod(y2, (P + 1n) / 4n, P);
  if (mod(y * y) !== y2) throw new Error('recover: r is not an x-coordinate on the curve');
  if (Number(y & 1n) !== recid) y = P - y;
  const R = { X: r, Y: y, Z: 1n };
  const z = bytesToBigInt(hash32);
  const rinv = inv(r, N);
  const u1 = mod(-z * rinv, N);
  const u2 = mod(s * rinv, N);
  const Q = toAffine(add(mul(G, u1), mul(R, u2)));
  if (!Q || !isOnCurve(Q)) throw new Error('recover: invalid recovered key');
  return Q;
}

/** 20 address bytes of an affine public key: last 20 bytes of keccak256(x‖y). */
export function publicKeyToAddressBytes(pt) {
  return keccak256(concat(bigIntToBytes(pt.x, 32), bigIntToBytes(pt.y, 32))).subarray(12);
}

/**
 * Recover the signer address (lowercase 0x-hex) of a 32-byte hash and a 65-byte signature.
 * `strictLowS: true` mimics token contracts that reject malleable (high-s) signatures (Circle FiatToken v2.2's ECRecover).
 */
export function recoverAddress(hash32, signature, { strictLowS = false } = {}) {
  const { r, s, recid } = parseSignature(signature);
  if (strictLowS && s > HALF_N) throw new Error('signature: s is in the upper half (malleable)');
  return bytesToHex(publicKeyToAddressBytes(recoverPublicKey(hash32, r, s, recid)));
}
