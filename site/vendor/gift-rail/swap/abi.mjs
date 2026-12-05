// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// A small ABI encoder for the handful of shapes the swap lane needs (static words, `bytes`, `bytes[]`), the Universal Router's command
// bytes and the v3 path packing. Pure functions; browser + Node; BigInt only. Everything is DERIVED from the publisher's sources named below.
import { keccak256 } from '../keccak.mjs';
import { bytesToHex, concat, hexToBytes, u256, utf8, bytesToBigInt } from '../bytes.mjs';
import { addressToBytes } from '../address.mjs';

/** 4-byte selector of a canonical signature (keccak, never typed) */
export const selectorOf = (signature) => bytesToHex(keccak256(utf8(signature)).subarray(0, 4));

/** Universal Router command bytes (tag 2.0.0 = the Base "UniversalRouterV2" deployment)
 *  source: https://github.com/Uniswap/universal-router/blob/2.0.0/contracts/libraries/Commands.sol
 *          https://developers.uniswap.org/docs/protocols/universal-router/concepts/commands  (table "Supported Commands (v2)") */
export const COMMAND = Object.freeze({
  V3_SWAP_EXACT_IN: 0x00,
  PERMIT2_TRANSFER_FROM: 0x02,
  SWEEP: 0x04,
  TRANSFER: 0x05,
  PAY_PORTION: 0x06,
  PERMIT2_PERMIT: 0x0a,
  WRAP_ETH: 0x0b,
  UNWRAP_WETH: 0x0c,
});
export const COMMAND_NAME = Object.freeze(Object.fromEntries(Object.entries(COMMAND).map(([k, v]) => [v, k])));
/** the high bit of a command byte = "allow this command to revert" (never set by the gift path: every step must succeed or nothing moves) */
export const FLAG_ALLOW_REVERT = 0x80;

/** The ABI signatures the lane encodes (selectors derived at runtime)
 *  execute: https://github.com/Uniswap/universal-router/blob/2.0.0/contracts/interfaces/IUniversalRouter.sol
 *  quoteExactInputSingle: https://github.com/Uniswap/v3-periphery/blob/main/contracts/interfaces/IQuoterV2.sol  (struct QuoteExactInputSingleParams) */
export const SWAP_SIG = Object.freeze({
  execute: 'execute(bytes,bytes[],uint256)',
  quoteExactInputSingle: 'quoteExactInputSingle((address,address,uint256,uint24,uint160))',
  // the same file, struct QuoteExactOutputSingleParams { tokenIn, tokenOut, amount, fee, sqrtPriceLimitX96 } → (amountIn, sqrtPriceX96After, initializedTicksCrossed, gasEstimate)
  // (read again from https://raw.githubusercontent.com/Uniswap/v3-periphery/main/contracts/interfaces/IQuoterV2.sol on 5 Dec 2026 18:2xZ) — sizes a "$10" gift in ETH
  quoteExactOutputSingle: 'quoteExactOutputSingle((address,address,uint256,uint24,uint160))',
});

const pad32 = (bytes) => { const out = new Uint8Array(Math.ceil(bytes.length / 32) * 32); out.set(bytes); return out; };
const word = (n) => u256(BigInt(n));
const addrWord = (a) => { const out = new Uint8Array(32); out.set(addressToBytes(a), 12); return out; };

/**
 * ABI-encode a tuple. Supported types: address · uint8..uint256 · bool · bytes · bytes[] (enough for the router's inputs and `execute`).
 * Static types are one head word; dynamic ones get an offset in the head and their bytes in the tail — exactly as the Solidity ABI spec lays it out.
 */
export function encodeTuple(types, values) {
  if (types.length !== values.length) throw new RangeError('encodeTuple: types/values length mismatch');
  const heads = []; const tails = [];
  let tailOffset = types.length * 32;
  types.forEach((t, i) => {
    const v = values[i];
    if (t === 'address') heads.push(addrWord(v));
    else if (/^uint(\d+)?$/.test(t)) {
      const bits = Number(/^uint(\d+)?$/.exec(t)[1] || 256);
      const n = BigInt(v);
      if (n < 0n || n >= (1n << BigInt(bits))) throw new RangeError(`encodeTuple: ${t} out of range`);
      heads.push(word(n));
    } else if (t === 'bool') heads.push(word(v ? 1 : 0));
    else if (t === 'bytes') {
      const b = v instanceof Uint8Array ? v : hexToBytes(v);
      const enc = concat(word(b.length), pad32(b));
      heads.push(word(tailOffset)); tails.push(enc); tailOffset += enc.length;
    } else if (t === 'bytes[]') {
      const items = v.map((x) => (x instanceof Uint8Array ? x : hexToBytes(x)));
      const encItems = items.map((b) => concat(word(b.length), pad32(b)));
      const offs = []; let o = items.length * 32;
      for (const e of encItems) { offs.push(word(o)); o += e.length; }
      const enc = concat(word(items.length), ...offs, ...encItems);
      heads.push(word(tailOffset)); tails.push(enc); tailOffset += enc.length;
    } else throw new TypeError('encodeTuple: unsupported type ' + t);
  });
  return concat(...heads, ...tails);
}

/** calldata = selector ++ encodeTuple(...) as 0x-hex */
export function encodeCall(signature, types, values) {
  return bytesToHex(concat(hexToBytes(selectorOf(signature)), encodeTuple(types, values)));
}

/** v3 path for one pool: tokenIn (20 bytes) ‖ fee (3 bytes, big-endian) ‖ tokenOut (20 bytes)
 *  source: https://github.com/Uniswap/universal-router/blob/2.0.0/contracts/libraries/Constants.sol  (ADDR_SIZE 20 · V3_FEE_SIZE 3) */
export function v3Path(tokenIn, fee, tokenOut) {
  const f = Number(fee);
  if (!Number.isInteger(f) || f <= 0 || f >= 1 << 24) throw new RangeError('v3Path: fee must be a positive uint24');
  return concat(addressToBytes(tokenIn), new Uint8Array([(f >> 16) & 0xff, (f >> 8) & 0xff, f & 0xff]), addressToBytes(tokenOut));
}

/** decode the 4 return words of quoteExactInputSingle → { amountOut, sqrtPriceX96After, initializedTicksCrossed, gasEstimate } (throws on any other length) */
export function decodeQuoteReturn(hex) {
  const b = hexToBytes(hex);
  if (b.length !== 128) throw new Error('decodeQuoteReturn: expected 4 words, got ' + b.length + ' bytes');
  const w = (i) => bytesToBigInt(b.subarray(i * 32, i * 32 + 32));
  return { amountOut: w(0), sqrtPriceX96After: w(1), initializedTicksCrossed: Number(w(2)), gasEstimate: w(3) };
}
