// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// ENS names as bytes: a strict label check, namehash (ENSIP-1), labelhash and DNS encoding (ENSIP-10 wire format).
// Keccak-256 comes from packages/gift-rail (the same ʻohana code, GPL-3.0-or-later) — nothing here is typed from memory:
//   namehash / labelhash  https://docs.ens.domains/resolution/names  (cache/ens/llms-full.txt l.4280 "Namehash", l.4388 "Labelhash")
//   DNS encoding          https://docs.ens.domains/resolution/names#dns-encoding  (l.4423: `name.eth` → 0x046e616d650365746800)
//   the algorithm         https://docs.ens.domains/ensip/1  (namehash('') = 0x00…00; node = keccak256(node ‖ keccak256(label)))
// HONESTY: the ENS docs say a name MUST be normalised (ENSIP-15, UTS-46) before hashing. This module implements NO Unicode normalisation —
// it accepts only the ASCII subset (a–z, 0–9, "-") and REFUSES everything else with a clear message, rather than hashing a guess.
import { keccak256 } from '../../gift-rail/src/keccak.mjs';
import { bytesToHex, concat, utf8 } from '../../gift-rail/src/bytes.mjs';

export const ZERO_NODE = '0x' + '00'.repeat(32);
const LABEL_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;    // 1–63 ASCII characters, no leading or trailing hyphen (DNS label length rule: ≤ 63 bytes)
export const MAX_NAME_BYTES = 255;

/**
 * Lower-cases an ASCII name and checks every label. → { ok: true, name, labels } | { ok: false, reason }
 * Refuses: empty labels (`a..eth`), non-ASCII (needs ENSIP-15, not implemented here), labels over 63 bytes, names over 255 bytes, control characters.
 */
export function checkName(input) {
  if (typeof input !== 'string') return { ok: false, reason: 'a name is a string' };
  const trimmed = input.trim();
  if (!trimmed) return { ok: false, reason: 'an empty name' };
  if (/[^\x21-\x7e]/.test(trimmed)) return { ok: false, reason: 'the name holds a character outside printable ASCII — ENSIP-15 normalisation is not implemented here, so it is refused rather than hashed as a guess' };
  const name = trimmed.toLowerCase();
  const labels = name.split('.');
  for (const l of labels) {
    if (l === '') return { ok: false, reason: 'an empty label (two dots in a row, or a leading/trailing dot)' };
    if (!LABEL_RE.test(l)) return { ok: false, reason: 'label "' + l.slice(0, 20) + '" is not 1–63 characters of a–z, 0–9 and "-" (no leading or trailing "-")' };
  }
  if (utf8(name).length + 2 > MAX_NAME_BYTES + 1) return { ok: false, reason: 'the DNS-encoded name would exceed ' + MAX_NAME_BYTES + ' bytes' };
  return { ok: true, name, labels };
}

/** The checked, lower-cased name — or a thrown RangeError with the reason. */
export function normalizeAscii(input) {
  const c = checkName(input);
  if (!c.ok) throw new RangeError('ens-names: refused "' + String(input).slice(0, 40) + '": ' + c.reason);
  return c.name;
}

/** keccak256 of one label, as 0x-hex (ENSIP-1 labelhash). */
export function labelhash(label) {
  const c = checkName(label);
  if (!c.ok || c.labels.length !== 1) throw new RangeError('ens-names: labelhash takes one label: ' + (c.ok ? 'got a dotted name' : c.reason));
  return bytesToHex(keccak256(utf8(c.name)));
}

/** ENSIP-1 namehash: node('') = 0x00…00; node(label.rest) = keccak256(node(rest) ‖ keccak256(label)). Returns 0x-hex of 32 bytes. */
export function namehash(input) {
  if (input === '' || input === undefined || input === null) return ZERO_NODE;
  const { labels } = (() => { const c = checkName(input); if (!c.ok) throw new RangeError('ens-names: namehash refused: ' + c.reason); return c; })();
  let node = new Uint8Array(32);
  for (let i = labels.length - 1; i >= 0; i--) node = keccak256(concat(node, keccak256(utf8(labels[i]))));
  return bytesToHex(node);
}

/** DNS wire encoding of a name: for each label one length byte then the bytes, closed by 0x00. `name.eth` → 0x046e616d650365746800 (the docs' own example). */
export function dnsEncode(input) {
  const c = checkName(input);
  if (!c.ok) throw new RangeError('ens-names: dnsEncode refused: ' + c.reason);
  const parts = [];
  for (const l of c.labels) { const b = utf8(l); parts.push(new Uint8Array([b.length]), b); }
  parts.push(new Uint8Array([0]));
  return bytesToHex(concat(...parts));
}

/** The inverse of dnsEncode, for showing a wallet what a calldata names. Throws on malformed bytes. */
export function dnsDecode(hex) {
  const b = typeof hex === 'string' ? hexBytes(hex) : hex;
  const labels = []; let i = 0;
  for (;;) {
    if (i >= b.length) throw new RangeError('ens-names: dnsDecode: no terminating zero byte');
    const len = b[i++];
    if (len === 0) break;
    if (len > 63 || i + len > b.length) throw new RangeError('ens-names: dnsDecode: bad label length');
    labels.push(new TextDecoder('utf-8', { fatal: true }).decode(b.subarray(i, i + len)));
    i += len;
  }
  if (i !== b.length) throw new RangeError('ens-names: dnsDecode: trailing bytes after the name');
  return labels.join('.');
}

function hexBytes(hex) {
  if (!/^0x(?:[0-9a-fA-F]{2})*$/.test(hex)) throw new TypeError('ens-names: expected 0x-hex');
  const out = new Uint8Array((hex.length - 2) / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(2 + 2 * i, 4 + 2 * i), 16);
  return out;
}

/** Split `<agent>.<owner…>` into the steward label and the owner's name. `shaka.example.eth` → { agent: 'shaka', owner: 'example.eth' }. Needs ≥ 3 labels. */
export function splitStewardName(input) {
  const c = checkName(input);
  if (!c.ok) throw new RangeError('ens-names: refused: ' + c.reason);
  if (c.labels.length < 3) throw new RangeError('ens-names: a steward name is <agent>.<owner>.<tld> (at least three labels); got "' + c.name + '"');
  return { agent: c.labels[0], owner: c.labels.slice(1).join('.'), name: c.name };
}
