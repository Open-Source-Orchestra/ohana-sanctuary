// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
//
// capsule-web · bytes. Uint8Array helpers only — no Buffer, no node: imports. base64url (strict, spec §13.1), hex,
// UTF-8 (fatal decoding), big-endian integers, byte comparison.
import { CapsuleError } from './errors.mjs';

const ENCODER = new TextEncoder();
const DECODER = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

/** Accept a Uint8Array (Node Buffers are Uint8Arrays), an ArrayBuffer or any other view; everything else is a caller bug. */
export function asU8(x, what = 'value') {
  if (x instanceof Uint8Array) return x;
  if (x instanceof ArrayBuffer) return new Uint8Array(x);
  if (ArrayBuffer.isView(x)) return new Uint8Array(x.buffer, x.byteOffset, x.byteLength);
  throw new TypeError(`${what} must be a Uint8Array`);
}

export function utf8(str) {
  if (typeof str !== 'string') throw new TypeError('utf8() expects a string');
  return ENCODER.encode(str);
}

/** Strict UTF-8 decoding (never replaces bytes); a BOM is kept as U+FEFF. */
export function fromUtf8(u8) {
  try {
    return DECODER.decode(asU8(u8, 'bytes'));
  } catch (e) {
    if (e instanceof TypeError && /must be a Uint8Array/.test(e.message)) throw e;
    throw new CapsuleError('bad-encoding', 'bytes are not valid UTF-8');
  }
}

/** `str.isWellFormed()` with a fallback for engines that predate it (no lone surrogates). */
export function isWellFormed(str) {
  if (typeof str.isWellFormed === 'function') return str.isWellFormed();
  return !/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(str);
}

// ── base64url (RFC 4648 §5, no padding); decoding is strict: canonical form only ──
const B64U = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const B64U_VAL = new Int16Array(128).fill(-1);
for (let i = 0; i < 64; i++) B64U_VAL[B64U.charCodeAt(i)] = i;
const B64U_RE = /^[A-Za-z0-9_-]*$/;

export const b64u = {
  encode(u8) {
    if (typeof u8 === 'string') throw new TypeError('b64u.encode expects bytes');
    const b = asU8(u8, 'b64u input');
    let out = '';
    let i = 0;
    for (; i + 2 < b.length; i += 3) {
      const n = (b[i] << 16) | (b[i + 1] << 8) | b[i + 2];
      out += B64U[n >> 18] + B64U[(n >> 12) & 63] + B64U[(n >> 6) & 63] + B64U[n & 63];
    }
    if (b.length - i === 1) {
      const n = b[i] << 16;
      out += B64U[n >> 18] + B64U[(n >> 12) & 63];
    } else if (b.length - i === 2) {
      const n = (b[i] << 16) | (b[i + 1] << 8);
      out += B64U[n >> 18] + B64U[(n >> 12) & 63] + B64U[(n >> 6) & 63];
    }
    return out;
  },
  decode(str) {
    if (typeof str !== 'string' || !B64U_RE.test(str) || str.length % 4 === 1) {
      throw new CapsuleError('bad-encoding', 'not canonical base64url (no padding)');
    }
    const full = str.length >> 2;
    const rem = str.length & 3;
    const out = new Uint8Array(full * 3 + (rem === 0 ? 0 : rem - 1));
    let o = 0;
    let i = 0;
    for (let q = 0; q < full; q++, i += 4) {
      const n = (B64U_VAL[str.charCodeAt(i)] << 18) | (B64U_VAL[str.charCodeAt(i + 1)] << 12)
        | (B64U_VAL[str.charCodeAt(i + 2)] << 6) | B64U_VAL[str.charCodeAt(i + 3)];
      out[o++] = n >> 16; out[o++] = (n >> 8) & 255; out[o++] = n & 255;
    }
    if (rem === 2) {
      const a = B64U_VAL[str.charCodeAt(i)];
      const b = B64U_VAL[str.charCodeAt(i + 1)];
      if (b & 0x0f) throw new CapsuleError('bad-encoding', 'not canonical base64url (trailing bits)');
      out[o++] = (a << 2) | (b >> 4);
    } else if (rem === 3) {
      const a = B64U_VAL[str.charCodeAt(i)];
      const b = B64U_VAL[str.charCodeAt(i + 1)];
      const c = B64U_VAL[str.charCodeAt(i + 2)];
      if (c & 0x03) throw new CapsuleError('bad-encoding', 'not canonical base64url (trailing bits)');
      out[o++] = (a << 2) | (b >> 4);
      out[o++] = ((b & 15) << 4) | (c >> 2);
    }
    return out;
  },
  /** decode and require an exact length */
  decodeFixed(str, n, what = 'value') {
    const out = b64u.decode(str);
    if (out.length !== n) throw new CapsuleError('bad-encoding', `${what} must be ${n} bytes`);
    return out;
  },
};

// ── hex (lowercase on output) ──
const HEXCH = '0123456789abcdef';
export const hex = {
  encode(u8) {
    const b = asU8(u8, 'hex input');
    let out = '';
    for (let i = 0; i < b.length; i++) out += HEXCH[b[i] >> 4] + HEXCH[b[i] & 15];
    return out;
  },
  decode(str) {
    if (typeof str !== 'string' || str.length % 2 !== 0 || !/^[0-9a-fA-F]*$/.test(str)) throw new CapsuleError('bad-encoding', 'not a hexadecimal string');
    const out = new Uint8Array(str.length / 2);
    for (let i = 0; i < out.length; i++) out[i] = parseInt(str.slice(2 * i, 2 * i + 2), 16);
    return out;
  },
};

export const HEX64_RE = /^[0-9a-f]{64}$/;

/** 8-byte big-endian unsigned integer. */
export function be64(n) {
  const b = new Uint8Array(8);
  new DataView(b.buffer).setBigUint64(0, BigInt(n));
  return b;
}

export function concat(...parts) {
  let len = 0;
  for (const p of parts) len += p.length;
  const out = new Uint8Array(len);
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

/** Plain byte equality for public data (names, canonical JSON). Secrets and digests go through ctEqual. */
export function bytesEqual(a, b) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/**
 * Equality for hashes, ids, signatures, keys: strings (compared as UTF-8) or bytes; false on length mismatch, never
 * throws. JavaScript cannot promise constant time, but the comparison never exits early at the earliest differing byte.
 */
export function ctEqual(a, b) {
  const x = typeof a === 'string' ? utf8(a) : asU8(a);
  const y = typeof b === 'string' ? utf8(b) : asU8(b);
  if (x.length !== y.length) return false;
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
  return diff === 0;
}

/** Byte-order (UTF-8) comparison of two byte arrays: -1 / 0 / 1. */
export function cmpU8(a, b) {
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1;
  return a.length === b.length ? 0 : a.length < b.length ? -1 : 1;
}
