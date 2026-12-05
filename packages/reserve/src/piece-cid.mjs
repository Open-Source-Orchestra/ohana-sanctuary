// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// PieceCID v2 ("v2 Piece CID", the identifier Filecoin Onchain Cloud returns for an upload) — a PARSER, written from the specification, no library:
//   FRC-0069 https://github.com/filecoin-project/FIPs/blob/master/FRCs/frc-0069.md (read 5 Dec 2026; CC0): CIDv1 · codec `raw` (0x55) · multihash
//   `fr32-sha256-trunc254-padbintree` (code 0x1011) whose digest is `uvarint padding | uint8 height | 32-byte root`. Validity (§ "Validity"): the padding
//   is a minimal uvarint of at most 9 bytes; the digest is exactly that varint, the height byte and the root; height ≥ 2; the height is the smallest that
//   holds the data (padding ≤ 127 when height = 2, otherwise padding < 2^(height-3) · 127). Data size = 2^(height-2) · 127 − padding.
//   https://docs.filecoin.cloud/developer-guides/synapse/ (read 5 Dec 2026): "PieceCID: Starts with `bafkzcib`, 64-65 characters - this is what Synapse SDK uses".
// What this gives the Reserve: a PieceCID the service returns is RECOMPUTED from the bytes we sent (pieceCidOf: zero-pad to the tree's data size, fr32-pad, sha256-trunc254
// binary Merkle tree — CommP), so the service is not trusted for it. Held to every payload case of FRC-0069 (0, 1, 64, 65, 127, 128, 508, 512, 513, 1016 bytes) and its two
// empty-piece roots (32 GiB, 64 GiB) in test/filecoin.test.mjs. fr32 (each 127 bytes → 128): the 1016 input bits, read least-significant bit first, are cut into four
// 254-bit runs and each run is written into its own 32-byte field whose two top bits stay zero; a tree node is sha-256(left ‖ right) with the two top bits of its last byte
// cleared ("trunc254"). The bytes themselves are also checked with our own sha-256 (src/cid.mjs).
import { createHash } from 'node:crypto';
import { ReserveError } from './util.mjs';
import { base32Decode, base32Encode } from './cid.mjs';

export const PIECE_MULTIHASH = 0x1011; // fr32-sha256-trunc254-padbintree (FRC-0069 §"fr32-sha256-trunc254-padbintree multihash")
const CID_V1 = 0x01;
const CODEC_RAW = 0x55;

/** Minimal unsigned varint (https://github.com/multiformats/unsigned-varint): ≤ 9 bytes, no trailing 0x80 continuation, no redundant zero byte. → [value: bigint, bytesRead] */
export function readUvarint(bytes, at) {
  let value = 0n; let shift = 0n;
  for (let i = 0; i < 9; i++) {
    if (at + i >= bytes.length) throw new ReserveError('bad_piece_cid', 'varint runs past the end');
    const b = bytes[at + i];
    value |= BigInt(b & 0x7f) << shift;
    if ((b & 0x80) === 0) {
      if (i > 0 && b === 0) throw new ReserveError('bad_piece_cid', 'varint is not minimally encoded');
      return [value, i + 1];
    }
    shift += 7n;
  }
  throw new ReserveError('bad_piece_cid', 'varint longer than 9 bytes');
}

/**
 * Parse a PieceCID v2 string. → { padding, height, root (64 hex), dataSize (Number), string }. Throws ReserveError('bad_piece_cid') on anything
 * the specification says to reject (other base, other version, other codec, other multihash, a digest of the wrong length, height < 2, a height that is not minimal).
 */
export function parsePieceCidV2(input) {
  const str = typeof input === 'string' ? input : (input && typeof input.toString === 'function' && input.toString !== Object.prototype.toString ? String(input.toString()) : null);
  if (typeof str !== 'string' || str.length < 8 || str.length > 80 || str[0] !== 'b') throw new ReserveError('bad_piece_cid', 'a PieceCID v2 is a base32 (multibase "b") string');
  const b = base32Decode(str.slice(1));
  let at = 0;
  const [version, n1] = readUvarint(b, at); at += n1;
  if (version !== BigInt(CID_V1)) throw new ReserveError('bad_piece_cid', 'not a CIDv1');
  const [codec, n2] = readUvarint(b, at); at += n2;
  if (codec !== BigInt(CODEC_RAW)) throw new ReserveError('bad_piece_cid', 'content type is not raw (0x55)');
  const [mh, n3] = readUvarint(b, at); at += n3;
  if (mh !== BigInt(PIECE_MULTIHASH)) throw new ReserveError('bad_piece_cid', 'multihash is not fr32-sha256-trunc254-padbintree (0x1011)');
  const [dlen, n4] = readUvarint(b, at); at += n4;
  if (BigInt(b.length - at) !== dlen) throw new ReserveError('bad_piece_cid', 'the digest length must consume the rest exactly');
  const [padding, n5] = readUvarint(b, at); at += n5;
  if (b.length - at !== 33) throw new ReserveError('bad_piece_cid', 'the digest must be the padding varint, one height byte and a 32-byte root');
  const height = b[at]; at += 1;
  if (height < 2) throw new ReserveError('bad_piece_cid', 'height must be at least 2');
  const minimal = height === 2 ? padding <= 127n : padding < (1n << BigInt(height - 3)) * 127n;
  if (!minimal) throw new ReserveError('bad_piece_cid', 'the height is not the smallest that holds the data');
  const size = (1n << BigInt(height - 2)) * 127n - padding;
  if (size < 0n || size > BigInt(Number.MAX_SAFE_INTEGER)) throw new ReserveError('bad_piece_cid', 'data size out of range');
  const root = Buffer.from(b.subarray(at, at + 32)).toString('hex');
  return { padding: Number(padding), height, root, dataSize: Number(size), string: str };
}

/** True when `str` parses as a PieceCID v2 that claims exactly `bytes` bytes of data. Never throws. */
export function pieceCidClaimsSize(str, bytes) {
  try { return parsePieceCidV2(str).dataSize === bytes; } catch { return false; }
}

function uvarintBytes(n) { const out = []; let v = BigInt(n); do { let b = Number(v & 0x7fn); v >>= 7n; if (v > 0n) b |= 0x80; out.push(b); } while (v > 0n); return out; }

/** fr32: a whole number of 127-byte blocks → the same number of 128-byte blocks (four 254-bit runs, each in a 32-byte field with its two top bits zero). */
export function fr32Pad(input) {
  if (!(input instanceof Uint8Array) || input.length % 127 !== 0) throw new ReserveError('bad_bytes', 'fr32 takes whole 127-byte blocks');
  const n = input.length / 127;
  const out = Buffer.alloc(n * 128);
  for (let q = 0; q < n; q++) {
    const i0 = q * 127; const o0 = q * 128;
    const at = (k) => (k < 127 ? input[i0 + k] : 0);
    for (let m = 0; m < 32; m++) out[o0 + m] = at(m);
    out[o0 + 31] &= 0x3f;                                                                               // bits 0..253
    for (let m = 0; m < 32; m++) out[o0 + 32 + m] = ((at(31 + m) >> 6) | (at(32 + m) << 2)) & 0xff;     // bits 254..507 (254 = 31·8 + 6)
    out[o0 + 63] &= 0x3f;
    for (let m = 0; m < 32; m++) out[o0 + 64 + m] = ((at(63 + m) >> 4) | (at(64 + m) << 4)) & 0xff;     // bits 508..761 (508 = 63·8 + 4)
    out[o0 + 95] &= 0x3f;
    for (let m = 0; m < 32; m++) out[o0 + 96 + m] = ((at(95 + m) >> 2) | (at(96 + m) << 6)) & 0xff;     // bits 762..1015 (762 = 95·8 + 2)
    out[o0 + 127] &= 0x3f;
  }
  return out;
}

const node = (a, b) => { const d = createHash('sha256').update(a).update(b).digest(); d[31] &= 0x3f; return d; };

/** The root of a tree of `height` levels over zeros (an empty piece): the zero leaf hashed with itself `height` times. */
export function zeroPieceRoot(height) {
  let z = Buffer.alloc(32);
  for (let h = 0; h < height; h++) z = node(z, z);
  return z.toString('hex');
}

/** The PieceCID v2 of `bytes` (CommP + FRC-0069 encoding). Work is proportional to the data, not to the padded tree: all-zero subtrees use precomputed roots. */
export function pieceCidOf(bytes) {
  if (!(bytes instanceof Uint8Array)) throw new ReserveError('bad_bytes', 'pieceCidOf needs a Buffer or Uint8Array');
  const size = bytes.length;
  let height = 2;
  while ((2 ** (height - 2)) * 127 < size) height++;
  if (height > 50) throw new ReserveError('bad_bytes', 'too large for one piece');
  const padding = (2 ** (height - 2)) * 127 - size;
  const data = Buffer.alloc(Math.max(1, Math.ceil(size / 127)) * 127);
  data.set(bytes);
  const leaves = fr32Pad(data);
  let level = [];
  for (let i = 0; i < leaves.length; i += 32) level.push(leaves.subarray(i, i + 32));
  let zero = Buffer.alloc(32);
  for (let h = 0; h < height; h++) {
    const next = [];
    for (let i = 0; i < level.length; i += 2) next.push(node(level[i], i + 1 < level.length ? level[i + 1] : zero));
    level = next; zero = node(zero, zero);
  }
  const digest = [...uvarintBytes(padding), height, ...level[0]];
  return 'b' + base32Encode(Buffer.from([0x01, CODEC_RAW, ...uvarintBytes(PIECE_MULTIHASH), ...uvarintBytes(digest.length), ...digest]));
}
