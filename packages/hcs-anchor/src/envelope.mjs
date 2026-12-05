// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// The ohatag/0.1 envelope — the exact bytes an anchor puts on a Hedera Consensus Service topic:
//
//     ohatag/0.1 <kind> sha256:<64 lowercase hex>
//
// One line of ASCII, at most 128 bytes (HCS allows 1024 per message; see https://docs.hedera.com/hedera/sdks-and-apis/sdks/consensus-service/submit-a-message),
// so a judge reads it on HashScan without any software of ours. `kind` is a short label — for a Reserve receipt it is the receipt `type`
// (rested · woke · drill · …); the digest of a receipt is its `id` (= sha256 of the canonical receipt without id and sig, packages/reserve/src/receipts.mjs),
// so the anchored string and the signed chain show the SAME 64 hex characters and anyone compares them by eye.
// Byte-exact with the Python verifier (../verify/hcs_anchor.py): both run ../spec/vectors/ohatag-v1.json. Stdlib only.
import { createHash } from 'node:crypto';

export const VERSION = 'ohatag/0.1';
export const MAX_ANCHOR_BYTES = 128;
export const KIND_RE = /^[a-z0-9][a-z0-9-]{0,23}$/;
export const SHA_RE = /^[0-9a-f]{64}$/;

export class AnchorError extends Error {
  constructor(code, message) { super(message); this.name = 'AnchorError'; this.code = code; }
}

/** sha256 of some bytes, lowercase hex. */
export const sha256Hex = (bytes) => createHash('sha256').update(bytes).digest('hex');

/** The exact bytes to submit. Throws AnchorError (bad_sha256 · bad_kind · too_long) on anything malformed — never a best effort. */
export function buildAnchor(sha256, kind) {
  if (typeof sha256 !== 'string') throw new AnchorError('bad_sha256', 'sha256 must be 64 lowercase hex characters');
  const digest = sha256.toLowerCase();
  if (!SHA_RE.test(digest)) throw new AnchorError('bad_sha256', 'sha256 must be 64 lowercase hex characters');
  if (typeof kind !== 'string' || !KIND_RE.test(kind)) throw new AnchorError('bad_kind', 'kind must match [a-z0-9][a-z0-9-]{0,23}');
  const line = Buffer.from(`${VERSION} ${kind} sha256:${digest}`, 'ascii');
  if (line.length > MAX_ANCHOR_BYTES) throw new AnchorError('too_long', `anchor is ${line.length} bytes, max ${MAX_ANCHOR_BYTES}`);
  return line;
}

/** The envelope of a signed Reserve receipt: kind = its type, digest = its id. The receipt is DATA here — nothing is verified; verify the chain with packages/reserve first. */
export function receiptAnchor(receipt) {
  if (!receipt || typeof receipt !== 'object') throw new AnchorError('bad_receipt', 'a receipt is an object with type and id');
  return buildAnchor(receipt.id, receipt.type);
}

// Python's str.strip() removes exactly these ASCII whitespace characters (plus a few Unicode ones that cannot occur in ASCII input).
const STRIP = /^[ \t\n\r\x0b\x0c]+|[ \t\n\r\x0b\x0c]+$/g;

/** Parse one HCS message body. `{ kind, sha256 }` or null when it is not an ohatag line — never a guess. Mirrors parse_anchor() in the Python verifier exactly. */
export function parseAnchor(raw) {
  const buf = typeof raw === 'string' ? Buffer.from(raw, 'utf8') : Buffer.from(raw);
  for (const b of buf) if (b > 0x7f) return null; // Python: raw.decode("ascii") raises → None
  const text = buf.toString('ascii').replace(STRIP, '');
  const parts = text.split(' ');
  if (parts.length !== 3 || parts[0] !== VERSION) return null;
  const [, kind, tagged] = parts;
  if (!KIND_RE.test(kind) || !tagged.startsWith('sha256:')) return null;
  const digest = tagged.slice('sha256:'.length).toLowerCase();
  if (!SHA_RE.test(digest)) return null;
  return { kind, sha256: digest };
}
