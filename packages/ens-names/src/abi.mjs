// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// A small ABI encoder/decoder for the handful of types the ENS calls need: address · bytes32 · uintN · bytes · string · bytes[].
// Selectors are DERIVED from canonical signatures with keccak (gift-rail's `selector`, the same ʻohana code), never typed in; the tests
// compare them with the interface ids and selectors the ENS documentation prints (cache/ens/llms-full.txt l.3640–3652 and the
// "Resolver Interface Standards" page, https://docs.ens.domains/resolvers/interfaces).
// Reused with attribution from packages/gift-rail (GPL-3.0-or-later): keccak.mjs, bytes.mjs, evm.mjs (selector, decodeString), address.mjs.
import { selector, decodeString } from '../../gift-rail/src/evm.mjs';
import { bytesToHex, hexToBytes, concat, u256, leftPad32, bytesToBigInt, utf8 } from '../../gift-rail/src/bytes.mjs';
import { addressToBytes, toChecksumAddress } from '../../gift-rail/src/address.mjs';

export { selector };

const isDynamic = (t) => t === 'bytes' || t === 'string' || t.endsWith('[]');
const pad32 = (b) => { const out = new Uint8Array(Math.ceil(b.length / 32) * 32); out.set(b); return out; };

/** Encode one value of a given type into its head (static) or tail (dynamic) bytes. */
function encodeOne(type, value) {
  if (type === 'address') return leftPad32(addressToBytes(value));
  if (type === 'bytes32') { const b = hexToBytes(value); if (b.length !== 32) throw new RangeError('abi: bytes32 needs 32 bytes'); return b; }
  if (type === 'bytes4') { const b = hexToBytes(value); if (b.length !== 4) throw new RangeError('abi: bytes4 needs 4 bytes'); const out = new Uint8Array(32); out.set(b); return out; }
  if (/^uint(?:8|16|32|64|128|256)$/.test(type)) {
    const bits = Number(type.slice(4));
    const n = typeof value === 'bigint' ? value : BigInt(value);
    if (n < 0n || n >= (1n << BigInt(bits))) throw new RangeError('abi: ' + type + ' out of range');
    return u256(n);
  }
  if (type === 'bool') return u256(value ? 1n : 0n);
  if (type === 'bytes') { const b = typeof value === 'string' ? hexToBytes(value) : value; return concat(u256(BigInt(b.length)), pad32(b)); }
  if (type === 'string') { const b = utf8(value); return concat(u256(BigInt(b.length)), pad32(b)); }
  if (type.endsWith('[]')) return encodeTuple(new Array(value.length).fill(type.slice(0, -2)), value, { withLength: true });
  throw new TypeError('abi: unsupported type ' + type);
}

/** ABI-encode a tuple (the arguments of a call): heads, then tails with offsets relative to the tuple start. */
export function encodeTuple(types, values, { withLength = false } = {}) {
  if (types.length !== values.length) throw new RangeError('abi: ' + types.length + ' types for ' + values.length + ' values');
  const heads = []; const tails = [];
  let headLen = 0;
  for (const t of types) headLen += 32;
  let tailOffset = headLen;
  for (let i = 0; i < types.length; i++) {
    if (isDynamic(types[i])) { const tail = encodeOne(types[i], values[i]); heads.push(u256(BigInt(tailOffset))); tails.push(tail); tailOffset += tail.length; } else heads.push(encodeOne(types[i], values[i]));
  }
  const body = concat(...heads, ...tails);
  return withLength ? concat(u256(BigInt(values.length)), body) : body;
}

/** Calldata for `name(type,…)` with the given values, as 0x-hex. */
export function encodeCall(signature, values) {
  const types = typesOf(signature);
  return bytesToHex(concat(hexToBytes(selector(signature)), encodeTuple(types, values)));
}

/** The parameter types of a canonical signature `f(a,b,c[])`. */
export function typesOf(signature) {
  const m = /^[A-Za-z_][A-Za-z0-9_]*\((.*)\)$/.exec(signature);
  if (!m) throw new TypeError('abi: not a canonical signature: ' + signature);
  return m[1] === '' ? [] : m[1].split(',');
}

// ── decoding ──
const word = (b, i) => { if (i + 32 > b.length) throw new RangeError('abi: short data'); return b.subarray(i, i + 32); };
const num = (b, i) => Number(bytesToBigInt(word(b, i)));

/** Decode a tuple of the given types from (return) data. Supports address · bytes32 · uintN · bool · bytes · string · bytes[]. */
export function decodeTuple(types, data, base = 0) {
  const b = typeof data === 'string' ? hexToBytes(data) : data;
  const out = [];
  for (let i = 0; i < types.length; i++) {
    const t = types[i]; const at = base + 32 * i;
    if (t === 'address') { const w = word(b, at); if (w.subarray(0, 12).some((x) => x !== 0)) throw new RangeError('abi: address word not zero-padded'); out.push(toChecksumAddress(bytesToHex(w.subarray(12)))); }
    else if (t === 'bytes32') out.push(bytesToHex(word(b, at)));
    else if (/^uint/.test(t)) out.push(bytesToBigInt(word(b, at)));
    else if (t === 'bool') { const v = bytesToBigInt(word(b, at)); if (v > 1n) throw new RangeError('abi: not a bool'); out.push(v === 1n); }
    else if (t === 'bytes' || t === 'string') { const off = base + num(b, at); const len = num(b, off); if (off + 32 + len > b.length) throw new RangeError('abi: bad ' + t + ' length'); const body = b.subarray(off + 32, off + 32 + len); out.push(t === 'bytes' ? bytesToHex(body) : new TextDecoder('utf-8', { fatal: true }).decode(body)); }
    else if (t === 'bytes[]') { const off = base + num(b, at); const n = num(b, off); const items = []; for (let k = 0; k < n; k++) { const io = off + 32 + num(b, off + 32 + 32 * k); const len = num(b, io); if (io + 32 + len > b.length) throw new RangeError('abi: bad bytes[] item'); items.push(bytesToHex(b.subarray(io + 32, io + 32 + len))); } out.push(items); }
    else throw new TypeError('abi: unsupported type ' + t);
  }
  return out;
}

/** Decode calldata `0x<selector><args>` against a canonical signature; throws when the selector differs. */
export function decodeCall(signature, data) {
  const b = hexToBytes(data);
  if (bytesToHex(b.subarray(0, 4)) !== selector(signature)) throw new RangeError('abi: selector is not ' + signature);
  return decodeTuple(typesOf(signature), b.subarray(4));
}

export { decodeString, bytesToHex, hexToBytes };
