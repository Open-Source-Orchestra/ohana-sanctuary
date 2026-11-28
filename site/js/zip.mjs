// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
//
// A tiny, dependency-free ZIP writer ("store" method: no compression). Enough for a few dozen small text files, and nothing more:
//   · every entry is stored (method 0) with its CRC-32; names are UTF-8 (general-purpose flag bit 11)
//   · the timestamp is a FIXED DOS date, so the same files always give the same bytes (diffable, testable)
//   · no ZIP64: refuses > 65 535 entries or any size ≥ 4 GiB rather than writing a broken archive
//   · names are checked: relative, forward slashes, no `..`, no drive letters, no control characters — a hostile name cannot escape on unzip — and, since PAʻA's
//     review (SITE-9), nothing that LOOKS other than it is or lands on another file on someone else's computer: no invisible or bidi characters (a folder named
//     "pub" + U+202E + "lic"), no ":" (an NTFS stream), no trailing dot or space, no Windows device names (CON, NUL, COM1…), and no two names that differ only by case or by
//     Unicode form (they would silently overwrite each other on macOS and Windows)
// Verified by tests/site/zip.test.mjs with `unzip -t`, Python's zipfile and a byte-for-byte reader.

import { pathProblem, foldKey } from './cw/paths.mjs';

const enc = new TextEncoder();
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
  return t;
})();

export function crc32(bytes, start = 0) {
  let c = (start ^ 0xffffffff) >>> 0;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

// 2026-01-01 00:00:00 in MS-DOS format: ((year−1980)<<9 | month<<5 | day), time 0
const DOS_DATE = ((2026 - 1980) << 9) | (1 << 5) | 1;
const DOS_TIME = 0;

// invisible or formatting characters that change what a name looks like (soft hyphen, Arabic letter mark, Mongolian vowel separator, zero-width and bidi marks,
// line/paragraph separators, the invisible operators U+2060–U+206F, the BOM and the interlinear annotation marks)
const INVISIBLE = /[\u00ad\u061c\u180e\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff\ufff9-\ufffb]/u;
const WINDOWS_BAD = /[<>:"|?*]/; // ':' also opens an NTFS alternate data stream
const WINDOWS_DEVICE = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\..*)?$/i;

export function checkZipName(name) {
  if (typeof name !== 'string' || name.length === 0 || name.length > 512) return 'empty or too long';
  if (!name.isWellFormed()) return 'ill-formed unicode';
  if (/[\u0000-\u001f\u007f\\]/.test(name)) return 'control character or backslash';
  if (name.startsWith('/') || /^[A-Za-z]:/.test(name)) return 'absolute path';
  if (name.endsWith('/')) return 'directory entries are not written';
  if (name.split('/').some((s) => s === '' || s === '.' || s === '..')) return 'empty, "." or ".." segment';
  const p = pathProblem(name, { requireNfc: false }); // C1 controls, bidi overrides and isolates, over-long segments — the capsule's own rule
  if (p) return p;
  if (INVISIBLE.test(name)) return 'invisible or formatting character';
  for (const seg of name.split('/')) {
    if (WINDOWS_BAD.test(seg)) return 'a character Windows cannot use in a name (":" also opens an NTFS stream)';
    if (/[. ]$/.test(seg)) return 'a name ending in a dot or a space';
    if (WINDOWS_DEVICE.test(seg)) return 'a Windows device name';
  }
  return null;
}

/** @param {{name:string, data:Uint8Array|string}[]} entries  @returns {Uint8Array} */
export function makeZip(entries) {
  if (entries.length > 0xffff) throw new RangeError('too many entries for a plain zip');
  // first pass: every name, every size — nothing is written until the whole archive is known to fit a plain (non-ZIP64) zip
  const seen = new Set();
  let total = 22; // the end-of-central-directory record
  for (const e of entries) {
    const problem = checkZipName(e.name);
    if (problem) throw new RangeError(`bad file name in zip (${problem})`);
    const key = foldKey(e.name);
    if (seen.has(key)) throw new RangeError('duplicate file name in zip (names that differ only by case or Unicode form overwrite each other on macOS and Windows)');
    seen.add(key);
    const len = typeof e.data === 'string' ? enc.encode(e.data).length : e.data instanceof Uint8Array ? e.data.length : -1;
    if (len < 0) throw new TypeError('zip entry data must be a string or Uint8Array');
    const n = enc.encode(e.name).length;
    total += 30 + n + len + 46 + n;
    if (len >= 0xffffffff || total >= 0xffffffff) throw new RangeError('zip would need ZIP64');
  }
  const parts = [];
  const central = [];
  let offset = 0;
  const u16 = (v) => [v & 0xff, (v >>> 8) & 0xff];
  const u32 = (v) => [v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff, (v >>> 24) & 0xff];
  for (const e of entries) {
    const name = enc.encode(e.name);
    const data = typeof e.data === 'string' ? enc.encode(e.data) : e.data;
    if (!(data instanceof Uint8Array)) throw new TypeError('zip entry data must be a string or Uint8Array');
    const crc = crc32(data);
    const common = [...u16(20), ...u16(0x0800), ...u16(0), ...u16(DOS_TIME), ...u16(DOS_DATE), ...u32(crc), ...u32(data.length), ...u32(data.length), ...u16(name.length), ...u16(0)];
    const local = new Uint8Array([0x50, 0x4b, 0x03, 0x04, ...common, ...name]);
    parts.push(local, data);
    const cd = new Uint8Array([0x50, 0x4b, 0x01, 0x02, ...u16(0x031e), ...common.slice(0, 26), ...u16(0), ...u16(0), ...u16(0), ...u32(0o100644 << 16), ...u32(offset), ...name]);
    // central header layout: sig, made-by(2), needed(2), flags(2), method(2), time(2), date(2), crc(4), csize(4), usize(4), nlen(2), xlen(2), clen(2), disk(2), iattr(2), eattr(4), off(4)
    central.push(cd);
    offset += local.length + data.length;
  }
  const cdSize = central.reduce((a, c) => a + c.length, 0);
  const end = new Uint8Array([0x50, 0x4b, 0x05, 0x06, 0, 0, 0, 0, ...u16(entries.length), ...u16(entries.length), ...u32(cdSize), ...u32(offset), 0, 0]);
  const out = new Uint8Array(offset + cdSize + end.length);
  let p = 0;
  for (const part of [...parts, ...central, end]) { out.set(part, p); p += part.length; }
  return out;
}

/** Read back a store-only zip made by makeZip (and any zip that stores its files). Used by the tests and for the wizard's self-check. */
export function readZip(bytes) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let eocd = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 22 - 65535); i--) if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error('not a zip: no end-of-central-directory record');
  const count = dv.getUint16(eocd + 10, true);
  let p = dv.getUint32(eocd + 16, true);
  const dec = new TextDecoder('utf-8', { fatal: true });
  const out = new Map();
  for (let i = 0; i < count; i++) {
    if (dv.getUint32(p, true) !== 0x02014b50) throw new Error('bad central directory');
    const method = dv.getUint16(p + 10, true);
    const crc = dv.getUint32(p + 16, true);
    const csize = dv.getUint32(p + 20, true);
    const nlen = dv.getUint16(p + 28, true), xlen = dv.getUint16(p + 30, true), clen = dv.getUint16(p + 32, true);
    const off = dv.getUint32(p + 42, true);
    const name = dec.decode(bytes.subarray(p + 46, p + 46 + nlen));
    if (method !== 0) throw new Error('only stored entries are supported');
    if (dv.getUint32(off, true) !== 0x04034b50) throw new Error('bad local header');
    const lnlen = dv.getUint16(off + 26, true), lxlen = dv.getUint16(off + 28, true);
    const data = bytes.subarray(off + 30 + lnlen + lxlen, off + 30 + lnlen + lxlen + csize);
    if (crc32(data) !== crc) throw new Error(`CRC mismatch for ${name}`);
    out.set(name, data);
    p += 46 + nlen + xlen + clen;
  }
  return out;
}
