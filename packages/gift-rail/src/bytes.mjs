// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// Tiny byte/hex/BigInt helpers shared by the gift rail (Node ≥ 22 and every modern browser). No dependencies.

const HEX = /^[0-9a-fA-F]*$/;
const HEX_CHARS = '0123456789abcdef';

/** true when `s` is a `0x`-prefixed, even-length hex string (any length, including empty `0x`). */
export function isHex(s) {
  return typeof s === 'string' && s.length >= 2 && s[0] === '0' && (s[1] === 'x' || s[1] === 'X') && s.length % 2 === 0 && HEX.test(s.slice(2));
}

/** strict hex → bytes. Throws on a missing `0x`, odd length or any non-hex character. */
export function hexToBytes(hex) {
  if (!isHex(hex)) throw new TypeError('hexToBytes: expected an even-length 0x-prefixed hex string');
  const n = (hex.length - 2) / 2;
  const out = new Uint8Array(n);
  for (let i = 0; i < n; i++) out[i] = parseInt(hex.slice(2 + i * 2, 4 + i * 2), 16);
  return out;
}

/** bytes → lowercase `0x…` hex. */
export function bytesToHex(bytes) {
  let s = '0x';
  for (let i = 0; i < bytes.length; i++) s += HEX_CHARS[bytes[i] >> 4] + HEX_CHARS[bytes[i] & 15];
  return s;
}

export function utf8(str) {
  return new TextEncoder().encode(String(str));
}

export function concat(...parts) {
  let n = 0;
  for (const p of parts) n += p.length;
  const out = new Uint8Array(n);
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

/** big-endian bytes → BigInt (empty ⇒ 0n). */
export function bytesToBigInt(bytes) {
  let n = 0n;
  for (let i = 0; i < bytes.length; i++) n = (n << 8n) | BigInt(bytes[i]);
  return n;
}

/** BigInt → fixed-width big-endian bytes. Throws if the value does not fit or is negative. */
export function bigIntToBytes(n, len) {
  if (typeof n !== 'bigint' || n < 0n) throw new RangeError('bigIntToBytes: need a non-negative BigInt');
  const out = new Uint8Array(len);
  let x = n;
  for (let i = len - 1; i >= 0; i--) { out[i] = Number(x & 0xffn); x >>= 8n; }
  if (x !== 0n) throw new RangeError('bigIntToBytes: value does not fit in ' + len + ' bytes');
  return out;
}

/** uint256 as 32 big-endian bytes (ABI word). */
export function u256(n) {
  return bigIntToBytes(BigInt(n), 32);
}

/** left-pad bytes to 32 (ABI word) — used for addresses. */
export function leftPad32(bytes) {
  if (bytes.length > 32) throw new RangeError('leftPad32: longer than 32 bytes');
  const out = new Uint8Array(32);
  out.set(bytes, 32 - bytes.length);
  return out;
}

export function bytesEqual(a, b) {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a[i] ^ b[i];
  return d === 0;
}

/** Safe base64 (works in Node and browsers) for the x402 PAYMENT-* headers. */
export function toBase64(str) {
  const bytes = utf8(str);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

export function fromBase64(b64) {
  if (typeof b64 !== 'string' || !/^[A-Za-z0-9+/_-]*={0,2}$/.test(b64)) throw new TypeError('fromBase64: not base64');
  const norm = b64.replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(norm);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
}
