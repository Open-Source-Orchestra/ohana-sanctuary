// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
import { timingSafeEqual } from 'node:crypto';
import { CapsuleError } from './errors.mjs';

const B64U_RE = /^[A-Za-z0-9_-]*$/;

/** base64url, RFC 4648 §5, no padding; decoding is strict (canonical form only). */
export const b64u = {
  encode(buf) {
    if (typeof buf === 'string') throw new TypeError('b64u.encode expects bytes');
    return Buffer.from(buf).toString('base64url');
  },
  decode(str) {
    if (typeof str !== 'string' || !B64U_RE.test(str) || str.length % 4 === 1) {
      throw new CapsuleError('bad-encoding', 'not canonical base64url (no padding)');
    }
    const out = Buffer.from(str, 'base64url');
    // reject non-canonical encodings (non-zero trailing bits) by re-encoding
    if (out.toString('base64url') !== str) throw new CapsuleError('bad-encoding', 'not canonical base64url (trailing bits)');
    return out;
  },
  /** decode and require an exact length */
  decodeFixed(str, n, what = 'value') {
    const out = b64u.decode(str);
    if (out.length !== n) throw new CapsuleError('bad-encoding', `${what} must be ${n} bytes`);
    return out;
  },
};

export const HEX64_RE = /^[0-9a-f]{64}$/;

export function be64(n) {
  const b = Buffer.alloc(8);
  b.writeBigUInt64BE(BigInt(n));
  return b;
}

export function asBuffer(x, what = 'value') {
  if (Buffer.isBuffer(x)) return x;
  if (x instanceof Uint8Array) return Buffer.from(x.buffer, x.byteOffset, x.byteLength);
  if (x instanceof ArrayBuffer) return Buffer.from(x);
  throw new TypeError(`${what} must be a Buffer`);
}

/** Timing-safe equality for hashes, MACs and ids (false on length mismatch, never throws). */
export function ctEqual(a, b) {
  const x = typeof a === 'string' ? Buffer.from(a, 'utf8') : asBuffer(a);
  const y = typeof b === 'string' ? Buffer.from(b, 'utf8') : asBuffer(b);
  if (x.length !== y.length) return false;
  return timingSafeEqual(x, y);
}
