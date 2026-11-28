// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// EVM addresses: EIP-55 checksum (encode / verify) and strict parsing. Plus light FORMAT checks for non-EVM account
// styles (format only — an unsigned non-EVM string is never "verified"; see wallets.mjs).
import { keccak256Hex } from './keccak.mjs';
import { hexToBytes } from './bytes.mjs';

const ADDR = /^0x[0-9a-fA-F]{40}$/;

/** EIP-55 mixed-case checksum of a 20-byte address (input any case, with 0x). Throws on a malformed address. */
export function toChecksumAddress(address) {
  if (typeof address !== 'string' || !ADDR.test(address)) throw new TypeError('toChecksumAddress: not a 20-byte hex address');
  const lower = address.slice(2).toLowerCase();
  const hash = keccak256Hex(lower).slice(2); // keccak of the ASCII hex string
  let out = '0x';
  for (let i = 0; i < 40; i++) out += parseInt(hash[i], 16) >= 8 ? lower[i].toUpperCase() : lower[i];
  return out;
}

/** true iff `address` is well-formed AND already in canonical EIP-55 form (mixed case matches; all-lower/upper do NOT count). */
export function isChecksumAddress(address) {
  return typeof address === 'string' && ADDR.test(address) && toChecksumAddress(address) === address;
}

/**
 * Accept an address the way wallets do: well-formed, and — if it carries mixed case — the case must be a valid checksum.
 * All-lowercase / all-uppercase pass (no checksum info) unless `requireChecksum`.
 */
export function isAddress(address, { requireChecksum = false } = {}) {
  if (typeof address !== 'string' || !ADDR.test(address)) return false;
  if (requireChecksum) return toChecksumAddress(address) === address;
  const body = address.slice(2);
  if (body === body.toLowerCase() || body === body.toUpperCase()) return true;
  return toChecksumAddress(address) === address;
}

export function addressToBytes(address) {
  if (!ADDR.test(address)) throw new TypeError('addressToBytes: not a 20-byte hex address');
  return hexToBytes(address);
}

/** same address (case-insensitive)? both must be well-formed. */
export function sameAddress(a, b) {
  return typeof a === 'string' && typeof b === 'string' && ADDR.test(a) && ADDR.test(b) && a.toLowerCase() === b.toLowerCase();
}

/** Light format checks for non-EVM recipients. FORMAT ONLY: these say "this could be an address", never "this is the owner's". */
export const NON_EVM_FORMATS = {
  hedera: /^\d{1,10}\.\d{1,10}\.\d{1,10}$/,                     // shard.realm.num
  solana: /^[1-9A-HJ-NP-Za-km-z]{32,44}$/,                       // base58, 32–44 chars
  sui: /^0x[0-9a-fA-F]{64}$/,
  stellar: /^G[A-Z2-7]{55}$/,
  xrpl: /^r[1-9A-HJ-NP-Za-km-z]{24,34}$/,
  near: /^([a-z0-9]+([-_.][a-z0-9]+)*\.(near|testnet)|[0-9a-f]{64})$/,
  bitcoin: /^(bc1[02-9ac-hj-np-z]{11,87}|[13][1-9A-HJ-NP-Za-km-z]{25,34})$/,
};

export function isPlausibleAccount(family, value) {
  if (family === 'evm' || family === 'tempo') return isAddress(value, { requireChecksum: true });
  const re = NON_EVM_FORMATS[family];
  return !!re && typeof value === 'string' && re.test(value);
}
