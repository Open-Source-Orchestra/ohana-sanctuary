// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// fork-wallet/0.1 — the OWNER-SIGNED recipient manifest. A recipient is payable only if the owner's own key signed
// the canonical statement (EIP-191 personal_sign) for THIS origin. Pages, agents and operators may propose; only the
// signature makes an address payable (gift-0.1 law 2, L21 "forks pay themselves"). This module has no default wallet,
// holds no key and signs nothing — it only builds the statement the owner signs offline, and verifies the result.
import { keccak256 } from './keccak.mjs';
import { concat, utf8, bytesToHex } from './bytes.mjs';
import { recoverAddress } from './secp256k1.mjs';
import { isChecksumAddress, isPlausibleAccount, toChecksumAddress, sameAddress } from './address.mjs';

export const PROTOCOL = 'fork-wallet/0.1';
export const SCHEME = 'eip191';
export const FIRST_LINE = 'Fork Wallet Protocol v0.1';

const TS = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/;

/** EIP-191 "personal_sign" digest: keccak256("\x19Ethereum Signed Message:\n" + byteLength + message). */
export function personalMessageHash(message) {
  const body = utf8(message);
  return keccak256(concat(utf8('\x19Ethereum Signed Message:\n' + body.length), body));
}

/**
 * signer of a personal_sign signature, EIP-55 checksummed. Throws on any malformed signature (fail closed).
 * LOW-S ONLY (PAʻA GIFT-8): every wallet and library emits low-s signatures, so a high-s twin — the same signer, a different byte string — is
 * malleability and nothing else; refusing it means one statement has exactly one valid signature string (EIP-2 style, as the token contracts do).
 */
export function recoverPersonalSign(message, signature) {
  return toChecksumAddress(recoverAddress(personalMessageHash(message), signature, { strictLowS: true }));
}

/** normalise "https://host[:port]" → exact origin string, or throw. Paths, queries, credentials are refused. */
export function normalizeOrigin(origin) {
  if (typeof origin !== 'string') throw new TypeError('origin must be a string');
  let u;
  try { u = new URL(origin); } catch { throw new TypeError('origin is not a URL'); }
  if (u.origin === 'null' || u.origin !== origin) throw new TypeError('origin must be exactly scheme://host[:port] (no path, no trailing slash)');
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && (u.hostname === '127.0.0.1' || u.hostname === 'localhost'))) {
    throw new TypeError('origin must be https (or http on 127.0.0.1/localhost for local development)');
  }
  return u.origin;
}

function noLineBreaks(s, what) {
  if (typeof s !== 'string' || s.length === 0 || /[\r\n]/.test(s)) throw new TypeError(`${what} must be a non-empty single line`);
  return s;
}

/**
 * The five-line canonical statement the owner signs OFFLINE (fork-wallet/0.1 §2):
 *   Fork Wallet Protocol v0.1 / I am <artist>. / Tips sent to me via <origin> go to my wallet: / <EIP-55 address> / Signed: <ISO-8601 with zone>
 */
export function canonicalStatement({ artist, origin, evm, signedAt }) {
  noLineBreaks(artist, 'artist');
  const o = normalizeOrigin(origin);
  if (!isChecksumAddress(evm)) throw new TypeError('evm must be an EIP-55 checksummed address');
  if (typeof signedAt !== 'string' || !TS.test(signedAt) || !Number.isFinite(Date.parse(signedAt))) throw new TypeError('signedAt must be ISO-8601 with a timezone');
  return [FIRST_LINE, `I am ${artist}.`, `Tips sent to me via ${o} go to my wallet:`, evm, `Signed: ${signedAt}`].join('\n');
}

/** inverse of canonicalStatement; throws if the text is not exactly the canonical shape. */
export function parseStatement(statement) {
  if (typeof statement !== 'string') throw new TypeError('statement must be a string');
  const lines = statement.split('\n');
  if (lines.length !== 5) throw new Error('statement must have exactly five lines');
  if (lines[0] !== FIRST_LINE) throw new Error('statement line 1 is not the protocol line');
  const a = /^I am (.+)\.$/.exec(lines[1]);
  const o = /^Tips sent to me via (\S+) go to my wallet:$/.exec(lines[2]);
  const s = /^Signed: (\S+)$/.exec(lines[4]);
  if (!a || !o || !s) throw new Error('statement lines 2, 3 or 5 are malformed');
  const out = { artist: a[1], origin: o[1], evm: lines[3], signedAt: s[1] };
  // round-trip: the only accepted text is the one we would have generated ourselves
  if (canonicalStatement(out) !== statement) throw new Error('statement is not canonical');
  return out;
}

/**
 * Verify an artist.json (fork-wallet/0.1). FAIL CLOSED: `ok` is true only if every check passes.
 * @param manifest  the parsed artist.json
 * @param opts.origin  the origin that SERVES the manifest (the statement must be bound to it — kills cross-site replay)
 * @param opts.now     ms epoch (tests); opts.maxFutureMs how far in the future a signature timestamp may be (default 24 h)
 * @returns {{ok:boolean, reasons:string[], evm?:string, signer?:string, origin?:string, artist?:string, signedAt?:string, unsigned:Object}}
 *          `unsigned` holds non-EVM wallets the manifest merely PROPOSES — the 0.1 signature does not cover them.
 */
export function verifyOwnerManifest(manifest, { origin, now = Date.now(), maxFutureMs = 24 * 3600 * 1000 } = {}) {
  const fail = (...reasons) => ({ ok: false, reasons, unsigned: {} });
  try {
    if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) return fail('malformed');
    if (manifest.protocol !== PROTOCOL) return fail('bad_protocol');
    if (manifest.scheme !== SCHEME) return fail('bad_scheme');
    const wallets = manifest.wallets;
    if (!wallets || typeof wallets !== 'object' || typeof wallets.evm !== 'string') return fail('bad_evm_address');
    if (!isChecksumAddress(wallets.evm)) return fail('bad_evm_address');
    let expectedOrigin;
    try { expectedOrigin = normalizeOrigin(origin); } catch { return fail('bad_expected_origin'); }
    let stated;
    try { stated = parseStatement(manifest.statement); } catch { return fail('statement_mismatch'); }
    if (stated.evm !== wallets.evm) return fail('statement_mismatch');
    if (stated.origin !== expectedOrigin) return fail('origin_mismatch');
    if (manifest.origin !== undefined && manifest.origin !== expectedOrigin) return fail('origin_mismatch');
    if (manifest.artist !== undefined && manifest.artist !== stated.artist) return fail('statement_mismatch');
    if (Date.parse(stated.signedAt) > now + maxFutureMs) return fail('future_timestamp');
    let signer;
    try { signer = recoverPersonalSign(manifest.statement, manifest.signature); } catch { return fail('bad_signature'); }
    if (!sameAddress(signer, wallets.evm)) return fail('signer_mismatch');
    const unsigned = {};
    for (const [k, v] of Object.entries(wallets)) {
      if (k === 'evm') continue;
      if (typeof v === 'string' && isPlausibleAccount(k, v)) unsigned[k] = v; // proposed, NOT proven
    }
    return { ok: true, reasons: [], evm: wallets.evm, signer, origin: expectedOrigin, artist: stated.artist, signedAt: stated.signedAt, unsigned };
  } catch {
    return fail('malformed');
  }
}

/** family → the key in owner.wallets that pays it. `tempo` is EVM-compatible: the same (signed) EVM address. */
export function recipientKeyFor(family) {
  return family === 'tempo' ? 'evm' : family;
}

/**
 * Turn a verification result into recipients. Only the EVM address carries proof ('eip191'); everything else is
 * `proposed` (shown as "operator-proposed, not owner-signed", hand-copy only). No verification ⇒ no recipients at all.
 */
export function resolveRecipients(verified) {
  if (!verified || verified.ok !== true) return { evm: null, proposed: {}, verified: false };
  return {
    verified: true,
    evm: { address: verified.evm, proof: SCHEME, origin: verified.origin, signedAt: verified.signedAt },
    proposed: { ...verified.unsigned },
  };
}

/** the payable (owner-signed) address for a chain family, or null. */
export function payableAddress(recipients, family) {
  if (!recipients || recipients.verified !== true) return null;
  const key = recipientKeyFor(family);
  return key === 'evm' && recipients.evm ? recipients.evm.address : null;
}

/** the proposed-but-unsigned address (hand rail only), or null. */
export function proposedAddress(recipients, family) {
  if (!recipients || recipients.verified !== true) return null;
  const key = recipientKeyFor(family);
  return key === 'evm' ? null : (recipients.proposed && recipients.proposed[key]) || null;
}

export { bytesToHex };
