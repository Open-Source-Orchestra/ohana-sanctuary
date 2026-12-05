// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// PieceCID v2 ("v2 Piece CID", the identifier Filecoin Onchain Cloud returns for an upload) — a PARSER, written from the specification, no library:
//   FRC-0069 https://github.com/filecoin-project/FIPs/blob/master/FRCs/frc-0069.md (read 5 Dec 2026; CC0): CIDv1 · codec `raw` (0x55) · multihash
//   `fr32-sha256-trunc254-padbintree` (code 0x1011) whose digest is `uvarint padding | uint8 height | 32-byte root`. Validity (§ "Validity"): the padding
//   is a minimal uvarint of at most 9 bytes; the digest is exactly that varint, the height byte and the root; height ≥ 2; the height is the smallest that
//   holds the data (padding ≤ 127 when height = 2, otherwise padding < 2^(height-3) · 127). Data size = 2^(height-2) · 127 − padding.
//   https://docs.filecoin.cloud/developer-guides/synapse/ (read 5 Dec 2026): "PieceCID: Starts with `bafkzcib`, 64-65 characters - this is what Synapse SDK uses".
// What this gives the Reserve: the size a PieceCID CLAIMS can be checked against the bytes we sent, without trusting the service. It does NOT recompute
// the root (that needs the fr32 padding and the sha256-trunc254 Merkle tree — CommP); the bytes themselves are checked with our own sha-256 (src/cid.mjs).
import { ReserveError } from './util.mjs';
import { base32Decode } from './cid.mjs';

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
