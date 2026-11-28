// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// Minimal ABI helpers: function selectors (DERIVED from signatures with keccak, never typed), calldata for the three
// calls the rail makes, and decoders for the read-only calls it checks. Pure functions; browser + Node.
import { keccak256 } from './keccak.mjs';
import { bytesToHex, concat, hexToBytes, leftPad32, u256, bytesToBigInt, utf8 } from './bytes.mjs';
import { addressToBytes } from './address.mjs';

const selectorCache = new Map();
/** 4-byte selector of a canonical signature, as `0x…` hex (8 hex chars). */
export function selector(signature) {
  let s = selectorCache.get(signature);
  if (!s) { s = bytesToHex(keccak256(utf8(signature)).subarray(0, 4)); selectorCache.set(signature, s); }
  return s;
}

export const SIG = {
  name: 'name()',
  symbol: 'symbol()',
  decimals: 'decimals()',
  totalSupply: 'totalSupply()',
  version: 'version()',
  domainSeparator: 'DOMAIN_SEPARATOR()',
  balanceOf: 'balanceOf(address)',
  authorizationState: 'authorizationState(address,bytes32)',
  transfer: 'transfer(address,uint256)',
};

/** calldata for a zero-argument view call */
export const call0 = (sig) => selector(sig);

/** `transfer(address to, uint256 amount)` calldata */
export function transferCalldata(to, amount) {
  return bytesToHex(concat(hexToBytes(selector(SIG.transfer)), leftPad32(addressToBytes(to)), u256(amount)));
}

/** `balanceOf(address)` calldata */
export function balanceOfCalldata(owner) {
  return bytesToHex(concat(hexToBytes(selector(SIG.balanceOf)), leftPad32(addressToBytes(owner))));
}

/** `authorizationState(address authorizer, bytes32 nonce)` calldata (EIP-3009 view) */
export function authorizationStateCalldata(authorizer, nonce32hex) {
  const n = hexToBytes(nonce32hex);
  if (n.length !== 32) throw new RangeError('nonce must be 32 bytes');
  return bytesToHex(concat(hexToBytes(selector(SIG.authorizationState)), leftPad32(addressToBytes(authorizer)), n));
}

/** decode a `uint` return value (one 32-byte word; throws on anything else) */
export function decodeUint(hex) {
  const b = hexToBytes(hex);
  if (b.length !== 32) throw new Error('decodeUint: expected one 32-byte word, got ' + b.length);
  return bytesToBigInt(b);
}

/** decode a `bool` return value */
export function decodeBool(hex) {
  const v = decodeUint(hex);
  if (v > 1n) throw new Error('decodeBool: not a bool');
  return v === 1n;
}

/** decode an ABI `string` return (dynamic) — or a legacy bytes32 "string" some old tokens return (exactly 32 bytes). */
export function decodeString(hex) {
  const b = hexToBytes(hex);
  if (b.length === 32) {
    let end = 32;
    while (end > 0 && b[end - 1] === 0) end--;
    return new TextDecoder('utf-8', { fatal: true }).decode(b.subarray(0, end));
  }
  if (b.length < 64) throw new Error('decodeString: too short');
  const off = Number(bytesToBigInt(b.subarray(0, 32)));
  if (off + 32 > b.length) throw new Error('decodeString: bad offset');
  const len = Number(bytesToBigInt(b.subarray(off, off + 32)));
  if (off + 32 + len > b.length) throw new Error('decodeString: bad length');
  return new TextDecoder('utf-8', { fatal: true }).decode(b.subarray(off + 32, off + 32 + len));
}

/** encode an ABI `string` return (what a token contract returns) */
export function encodeString(s) {
  const body = utf8(s);
  const padded = new Uint8Array(Math.ceil(body.length / 32) * 32 || 32);
  padded.set(body);
  return bytesToHex(concat(u256(32), u256(body.length), padded));
}

export const encodeUint = (n) => bytesToHex(u256(n));
export const encodeBool = (b) => bytesToHex(u256(b ? 1 : 0));

/** decode `transfer(address,uint256)` calldata → {to (lowercase), amount} or null if it is not exactly that call */
export function decodeTransferCalldata(data) {
  try {
    const b = hexToBytes(data);
    if (b.length !== 4 + 64) return null;
    if (bytesToHex(b.subarray(0, 4)) !== selector(SIG.transfer)) return null;
    if (b.subarray(4, 16).some((x) => x !== 0)) return null; // address word must be zero-padded
    return { to: bytesToHex(b.subarray(16, 36)), amount: bytesToBigInt(b.subarray(36, 68)) };
  } catch {
    return null;
  }
}
