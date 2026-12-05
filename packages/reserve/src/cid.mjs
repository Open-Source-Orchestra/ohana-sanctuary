// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// Content IDs for stored ciphertext blobs: CIDv1 · codec `raw` · multihash sha2-256 · multibase base32 (lower, no padding).
// Implemented from the specifications, not from a library (zero dependencies; node:crypto for the digest only):
//   CID        https://specs.ipfs.tech/cid/  (§2 layout `<cidv1> ::= <0x01><content-type><multihash>`; §3 string form `<multibase-prefix><encoding>`;
//              §6 decoding: minimal varints, the digest length must consume the rest exactly, trailing bytes are rejected; worked example "hello" → bafkrei…)
//   multicodec https://github.com/multiformats/multicodec/blob/master/table.csv  (`raw` = 0x55, `sha2-256` = 0x12, `cidv1` = 0x01)
//   multihash  https://github.com/multiformats/multihash  (`<hash-code><digest-length><digest>` → 0x12 0x20 <32 bytes>)
//   multibase  https://github.com/multiformats/multibase/blob/master/multibase.csv  (`b` = base32, RFC 4648 lower-case alphabet, no padding)
// Why `raw`: a Reserve copy is an opaque encrypted blob (a chunk, the encrypted manifest, the signed header), never an IPLD node; `raw` says exactly that.
// Why it is printed beside a Swarm reference: a Swarm reference is a BMT hash the Bee node computes (we do not reimplement it); the CID is a hash anyone
// can recompute with `sha256sum`, so a reader can check a copy they fetched from any store without our software.
import { createHash } from 'node:crypto';
import { ReserveError } from './util.mjs';

export const CID_VERSION = 0x01;
export const CODEC_RAW = 0x55;
export const MH_SHA2_256 = 0x12;
export const MH_SHA2_256_LEN = 0x20;
export const MULTIBASE_BASE32 = 'b';
const ALPHABET = 'abcdefghijklmnopqrstuvwxyz234567'; // RFC 4648 §6 base32 alphabet, lower-case as multibase `b` requires
const HEX64 = /^[0-9a-f]{64}$/;

/** RFC 4648 base32, lower-case, no padding. */
export function base32Encode(bytes) {
  let bits = 0, value = 0, out = '';
  for (const b of bytes) {
    value = (value << 8) | b; bits += 8;
    while (bits >= 5) { out += ALPHABET[(value >>> (bits - 5)) & 31]; bits -= 5; }
  }
  if (bits > 0) out += ALPHABET[(value << (5 - bits)) & 31];
  return out;
}

/** Inverse of base32Encode; rejects any character outside the alphabet, upper case included (multibase `b` is lower-case). */
export function base32Decode(str) {
  if (typeof str !== 'string') throw new ReserveError('bad_cid', 'base32: not a string');
  let bits = 0, value = 0; const out = [];
  for (const ch of str) {
    const v = ALPHABET.indexOf(ch);
    if (v < 0) throw new ReserveError('bad_cid', 'base32: character outside the alphabet');
    value = (value << 5) | v; bits += 5;
    if (bits >= 8) { out.push((value >>> (bits - 8)) & 255); bits -= 8; }
  }
  if (bits >= 5 || ((value << (8 - bits)) & 255) !== 0) throw new ReserveError('bad_cid', 'base32: trailing bits are not zero'); // RFC 4648 canonical form
  return Uint8Array.from(out);
}

/** CIDv1 raw/sha2-256 as a base32 string, from a 64-hex sha-256 digest (lower case). */
export function cidFromSha256Hex(hex) {
  const h = String(hex || '').toLowerCase();
  if (!HEX64.test(h)) throw new ReserveError('bad_cid', 'a sha-256 digest is 64 hex characters');
  const bytes = Buffer.concat([Buffer.from([CID_VERSION, CODEC_RAW, MH_SHA2_256, MH_SHA2_256_LEN]), Buffer.from(h, 'hex')]); // all four prefix values are < 0x80, so each varint is one byte
  return MULTIBASE_BASE32 + base32Encode(bytes);
}

/** CIDv1 raw/sha2-256 of the bytes themselves. → { cid, sha256 } */
export function cidOfBytes(bytes) {
  if (!(bytes instanceof Uint8Array)) throw new ReserveError('bad_bytes', 'cidOfBytes needs a Buffer or Uint8Array');
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  return { cid: cidFromSha256Hex(sha256), sha256 };
}

/** Decode a CIDv1 raw/sha2-256 base32 string back to its digest. Rejects (spec §6) anything else: other bases, CIDv0, other codecs/hashes, a short or long digest, trailing bytes. */
export function parseCidV1Raw(str) {
  if (typeof str !== 'string' || str[0] !== MULTIBASE_BASE32) throw new ReserveError('bad_cid', 'expected a base32 (multibase "b") CID string');
  const b = base32Decode(str.slice(1));
  if (b.length === 34 && b[0] === MH_SHA2_256 && b[1] === MH_SHA2_256_LEN) throw new ReserveError('bad_cid', 'a CIDv0 may not be multibase-encoded (spec §6)');
  if (b.length !== 36) throw new ReserveError('bad_cid', 'a CIDv1 raw/sha2-256 is 36 bytes; the digest length must consume the rest exactly');
  if (b[0] !== CID_VERSION) throw new ReserveError('bad_cid', 'not a CIDv1 (reserved or unknown version)');
  if (b[1] !== CODEC_RAW) throw new ReserveError('bad_cid', 'content type is not raw (0x55)');
  if (b[2] !== MH_SHA2_256 || b[3] !== MH_SHA2_256_LEN) throw new ReserveError('bad_cid', 'multihash is not sha2-256 with a 32-byte digest');
  return { version: 1, codec: 'raw', hash: 'sha2-256', sha256: Buffer.from(b.subarray(4)).toString('hex') };
}

/** Human-readable form (spec appendix 7.3; for eyes only, never parsed). */
export const humanCid = (cid) => `base32 - cidv1 - raw - sha2-256-256-${parseCidV1Raw(cid).sha256}`;
