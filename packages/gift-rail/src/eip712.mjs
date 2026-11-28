// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// EIP-712 typed-data hashing (atomic types, bytes, string, nested structs, arrays) and the EIP-3009
// `TransferWithAuthorization` helpers the x402 `exact` EVM scheme uses. Pure functions, no network, no keys.
import { keccak256, keccak256Hex } from './keccak.mjs';
import { bytesToHex, concat, hexToBytes, leftPad32, u256, utf8 } from './bytes.mjs';
import { addressToBytes } from './address.mjs';

export const EIP712_DOMAIN_FIELDS = [
  { name: 'name', type: 'string' },
  { name: 'version', type: 'string' },
  { name: 'chainId', type: 'uint256' },
  { name: 'verifyingContract', type: 'address' },
];

export const TRANSFER_WITH_AUTHORIZATION_FIELDS = [
  { name: 'from', type: 'address' },
  { name: 'to', type: 'address' },
  { name: 'value', type: 'uint256' },
  { name: 'validAfter', type: 'uint256' },
  { name: 'validBefore', type: 'uint256' },
  { name: 'nonce', type: 'bytes32' },
];

// ---- generic EIP-712 -------------------------------------------------------------------------------------------

function baseType(t) { return t.replace(/\[\d*\]$/, ''); }

function dependencies(primary, types, found = new Set()) {
  const base = baseType(primary);
  if (found.has(base) || !types[base]) return found;
  found.add(base);
  for (const f of types[base]) dependencies(f.type, types, found);
  return found;
}

export function encodeType(primary, types) {
  const deps = dependencies(primary, types);
  deps.delete(primary);
  const ordered = [primary, ...[...deps].sort()];
  return ordered.map((n) => `${n}(${types[n].map((f) => `${f.type} ${f.name}`).join(',')})`).join('');
}

export function typeHash(primary, types) {
  return keccak256(utf8(encodeType(primary, types)));
}

function encodeValue(type, value, types) {
  if (type.endsWith(']')) {
    const inner = type.slice(0, type.lastIndexOf('['));
    if (!Array.isArray(value)) throw new TypeError(`eip712: ${type} needs an array`);
    return keccak256(concat(...value.map((v) => encodeValue(inner, v, types))));
  }
  if (types[type]) return hashStruct(type, value, types);
  if (type === 'string') return keccak256(utf8(String(value)));
  if (type === 'bytes') return keccak256(hexToBytes(value));
  if (type === 'address') return leftPad32(addressToBytes(String(value)));
  if (type === 'bool') return u256(value ? 1 : 0);
  let m;
  if ((m = /^uint(\d*)$/.exec(type))) {
    const v = BigInt(value);
    const bits = m[1] ? Number(m[1]) : 256;
    if (v < 0n || v >= 1n << BigInt(bits)) throw new RangeError(`eip712: ${type} out of range`);
    return u256(v);
  }
  if ((m = /^bytes(\d+)$/.exec(type))) {
    const n = Number(m[1]);
    const b = hexToBytes(value);
    if (n < 1 || n > 32 || b.length !== n) throw new RangeError(`eip712: ${type} needs exactly ${n} bytes`);
    const out = new Uint8Array(32);
    out.set(b);
    return out;
  }
  throw new TypeError(`eip712: unsupported type ${type}`);
}

export function hashStruct(primary, data, types) {
  const parts = [typeHash(primary, types)];
  for (const f of types[primary]) parts.push(encodeValue(f.type, data[f.name], types));
  return keccak256(concat(...parts));
}

/** EIP-712 digest of an `eth_signTypedData_v4`-style object {types, primaryType, domain, message}. */
export function hashTypedData({ types, primaryType, domain, message }) {
  const t = { ...types };
  if (!t.EIP712Domain) {
    // derive the domain type from the fields actually present, in canonical order
    t.EIP712Domain = EIP712_DOMAIN_FIELDS.filter((f) => domain && domain[f.name] !== undefined);
  }
  return keccak256(concat(Uint8Array.of(0x19, 0x01), hashStruct('EIP712Domain', domain, t), hashStruct(primaryType, message, t)));
}

// ---- EIP-3009 / x402 `exact` helpers ----------------------------------------------------------------------------

/** domain separator of a token's EIP-712 domain, as the token contract computes it. */
export function domainSeparator({ name, version, chainId, verifyingContract }) {
  return hashStruct('EIP712Domain', { name, version, chainId, verifyingContract }, { EIP712Domain: EIP712_DOMAIN_FIELDS });
}

/** the string the TransferWithAuthorization type hash is built from (keccak256 of it = TRANSFER_WITH_AUTHORIZATION_TYPEHASH). */
export const TRANSFER_WITH_AUTHORIZATION_TYPE = encodeType('TransferWithAuthorization', { TransferWithAuthorization: TRANSFER_WITH_AUTHORIZATION_FIELDS });

/** Typed-data object for `eth_signTypedData_v4` to authorize `transferWithAuthorization` on a token. Values are decimal strings / 0x hex. */
export function buildTransferWithAuthorizationTypedData({ domain, message }) {
  const m = {
    from: String(message.from),
    to: String(message.to),
    value: String(message.value),
    validAfter: String(message.validAfter),
    validBefore: String(message.validBefore),
    nonce: String(message.nonce),
  };
  return {
    types: {
      EIP712Domain: EIP712_DOMAIN_FIELDS.map((f) => ({ ...f })),
      TransferWithAuthorization: TRANSFER_WITH_AUTHORIZATION_FIELDS.map((f) => ({ ...f })),
    },
    primaryType: 'TransferWithAuthorization',
    domain: {
      name: String(domain.name),
      version: String(domain.version),
      chainId: Number(domain.chainId),
      verifyingContract: String(domain.verifyingContract),
    },
    message: m,
  };
}

/** digest a wallet must sign (and a verifier must recover from) for an EIP-3009 authorization. */
export function eip3009Digest({ domain, message }) {
  return hashTypedData(buildTransferWithAuthorizationTypedData({ domain, message }));
}

export function eip3009DigestHex(args) { return bytesToHex(eip3009Digest(args)); }

export { keccak256Hex };
