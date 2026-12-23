// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// The ohatag/0.1 envelope — the exact bytes an anchor puts on a Hedera Consensus Service topic:
//
//     ohatag/0.1 <kind> sha256:<64 lowercase hex>
//
// One line of ASCII, at most 128 bytes (HCS allows 1024 per message; see https://docs.hedera.com/hedera/sdks-and-apis/sdks/consensus-service/submit-a-message),
// so a judge reads it on HashScan without any software of ours. `kind` is a short label — for a Reserve receipt it is the receipt `type`
// (rested · woke · drill · …) with every `_` written `-` (`anchorKindOf`: the grammar admits no underscore — the vectors pin that since 5 Dec 2026 — and the
// Reserve's `rest_failed · forget_pending · forget_cancelled` are anchored as `rest-failed · forget-pending · forget-cancelled`; PAʻA L4-1, 23 Dec 2026);
// the digest of a receipt is its `id` (= sha256 of the canonical receipt without id and sig, packages/reserve/src/receipts.mjs),
// so the anchored string and the signed chain show the SAME 64 hex characters and anyone compares them by eye.
// Byte-exact with the Python verifier (../verify/hcs_anchor.py): both run ../spec/vectors/ohatag-v1.json. Stdlib only.
import { createHash } from 'node:crypto';

export const VERSION = 'ohatag/0.1';
export const MAX_ANCHOR_BYTES = 128;
export const KIND_RE = /^[a-z0-9][a-z0-9-]{0,23}$/;
export const SHA_RE = /^[0-9a-f]{64}$/;

/** The envelope's own refusals: a receipt that fails them today fails them tomorrow (the bytes never change), so a caller may stop retrying — `terminal: true` on the error. */
export const TERMINAL_CODES = Object.freeze(['bad_sha256', 'bad_kind', 'too_long', 'bad_receipt']);

export class AnchorError extends Error {
  constructor(code, message, { terminal = false } = {}) { super(message); this.name = 'AnchorError'; this.code = code; this.terminal = terminal === true; }
}
const refuse = (code, message) => new AnchorError(code, message, { terminal: TERMINAL_CODES.includes(code) });

/** The anchor `kind` of a receipt type: the type itself with `_` → `-` (the kind grammar has no underscore). Anything that is not a string is returned as is, for buildAnchor to refuse. */
export const anchorKindOf = (type) => (typeof type === 'string' ? type.replace(/_/g, '-') : type);

/** sha256 of some bytes, lowercase hex. */
export const sha256Hex = (bytes) => createHash('sha256').update(bytes).digest('hex');

/** The exact bytes to submit. Throws AnchorError (bad_sha256 · bad_kind · too_long) on anything malformed — never a best effort. */
export function buildAnchor(sha256, kind) {
  if (typeof sha256 !== 'string') throw refuse('bad_sha256', 'sha256 must be 64 lowercase hex characters');
  const digest = sha256.toLowerCase();
  if (!SHA_RE.test(digest)) throw refuse('bad_sha256', 'sha256 must be 64 lowercase hex characters');
  if (typeof kind !== 'string' || !KIND_RE.test(kind)) throw refuse('bad_kind', 'kind must match [a-z0-9][a-z0-9-]{0,23}');
  const line = Buffer.from(`${VERSION} ${kind} sha256:${digest}`, 'ascii');
  if (line.length > MAX_ANCHOR_BYTES) throw refuse('too_long', `anchor is ${line.length} bytes, max ${MAX_ANCHOR_BYTES}`);
  return line;
}

/** The envelope of a signed Reserve receipt: kind = anchorKindOf(its type), digest = its id. The receipt is DATA here — nothing is verified; verify the chain with packages/reserve first. */
export function receiptAnchor(receipt) {
  if (!receipt || typeof receipt !== 'object') throw refuse('bad_receipt', 'a receipt is an object with type and id');
  return buildAnchor(receipt.id, anchorKindOf(receipt.type));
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
