// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// UNSIGNED calldata for the Uniswap Universal Router that turns a gift of native ETH on Base into USDC and pays it out, inside ONE transaction the
// GIVER's wallet signs, to the three payees the door owner configured — the ʻohana split without any contract of ours:
//   WRAP_ETH(ADDRESS_THIS, amountIn)                                   the giver's ETH (msg.value) becomes WETH held by the router for this transaction
//   V3_SWAP_EXACT_IN(ADDRESS_THIS, amountIn, amountOutMin, path, false)  WETH → USDC through one v3 pool; output stays in the router for the payout steps
//   PAY_PORTION(USDC, artist,  9630)                                     96.3 % of the output
//   PAY_PORTION(USDC, steward, 9973)                                     3.69 % of the whole = 9973 bips of what remains (split.mjs explains the number)
//   SWEEP(USDC, even, 0)                                                 everything left — the 0.01 % and every rounding unit — to the even-gift address
// Between the swap and the payouts the USDC sits in Uniswap's router for the duration of the transaction (an atomic call); it never touches an address
// of ours and the kit holds no key: this module returns { to, data, value } and nothing else — no `from`, no provider, no sending (law L1; L16 as amended).
// Command bytes and input encodings: https://github.com/Uniswap/universal-router/blob/2.0.0/contracts/base/Dispatcher.sol  (the `abi.decode` comments per command)
//                                    https://github.com/Uniswap/universal-router/blob/2.0.0/contracts/libraries/Commands.sol
//                                    https://developers.uniswap.org/docs/protocols/universal-router/concepts/commands
// ERC-20 input (any other token) needs the Permit2 two-step path — DESIGNED, NOT BUILT here; README.md in this folder says exactly what the giver's wallet
// would do and why the kit does not build that calldata (its own law lints forbid an allowance call in product code).
import { BASE, ROUTER_FLAG } from './addresses.mjs';
import { COMMAND, SWAP_SIG, encodeTuple, encodeCall, v3Path, selectorOf } from './abi.mjs';
import { SPLIT, routerSplit } from './split.mjs';
import { isAddress, sameAddress, toChecksumAddress } from '../address.mjs';
import { bytesToHex } from '../bytes.mjs';
import { formatAtomic } from '../amounts.mjs';

export const DEFAULT_SLIPPAGE_BIPS = 50n;   // 0.5 %: the wallet shows the minimum the payees receive; the chain pays more if the price is better
export const DEFAULT_DEADLINE_S = 20 * 60;

/** the three payees come from the door owner's gift configuration (law L21) — distinct, checksummed, and none of them a router flag, the router or zero */
export function payeesProblems(payees) {
  const out = [];
  if (!payees || typeof payees !== 'object') return ['payees missing: the door\'s gift configuration must name artist, steward and even'];
  for (const k of ['artist', 'steward', 'even']) {
    const a = payees[k];
    if (!isAddress(a, { requireChecksum: true })) { out.push(`payees.${k} is not a checksummed address`); continue; }
    if (/^0x0{40}$/.test(a) || sameAddress(a, ROUTER_FLAG.MSG_SENDER) || sameAddress(a, ROUTER_FLAG.ADDRESS_THIS) || sameAddress(a, BASE.universalRouter)) out.push(`payees.${k} may not be zero, a router flag or the router`);
  }
  if (out.length) return out;
  if (sameAddress(payees.artist, payees.steward) || sameAddress(payees.artist, payees.even) || sameAddress(payees.steward, payees.even)) out.push('the three payees must be three different addresses');
  return out;
}

/**
 * Build the native-ETH gift transaction. `quote` = the agreed quote (quote.mjs). → { to, data, value, valueHex, chainId, deadline, amountOutMin, commands, inputs, split, payees, preview }
 * Never signs, never sends: the caller's wallet does, with `from` it adds itself.
 */
export function buildNativeGiftSwap({ amountIn, quote, payees, slippageBips = DEFAULT_SLIPPAGE_BIPS, nowSec = Math.floor(Date.now() / 1000), deadlineSec = DEFAULT_DEADLINE_S, fee = 500 } = {}) {
  const problems = payeesProblems(payees);
  if (problems.length) throw new RangeError('buildNativeGiftSwap: ' + problems.join('; '));
  const value = BigInt(amountIn);
  if (value <= 0n) throw new RangeError('buildNativeGiftSwap: amountIn must be above zero');
  if (!quote || typeof quote.amountOut !== 'bigint' || quote.amountOut <= 0n) throw new RangeError('buildNativeGiftSwap: an agreed quote is required');
  if (BigInt(quote.amountIn) !== value) throw new RangeError('buildNativeGiftSwap: the quote was for another amount');
  if (!sameAddress(quote.tokenIn, BASE.weth) || !sameAddress(quote.tokenOut, BASE.usdc)) throw new RangeError('buildNativeGiftSwap: the quote is not WETH → USDC');
  const slip = BigInt(slippageBips);
  if (slip < 0n || slip > 1000n) throw new RangeError('buildNativeGiftSwap: slippage must be 0…1000 bips');
  const amountOutMin = (quote.amountOut * (10_000n - slip)) / 10_000n;
  if (amountOutMin <= 0n) throw new RangeError('buildNativeGiftSwap: the minimum output is zero');
  const deadline = BigInt(nowSec) + BigInt(deadlineSec);
  const path = v3Path(BASE.weth, Number(fee), BASE.usdc);

  const commands = new Uint8Array([COMMAND.WRAP_ETH, COMMAND.V3_SWAP_EXACT_IN, COMMAND.PAY_PORTION, COMMAND.PAY_PORTION, COMMAND.SWEEP]);
  const inputs = [
    encodeTuple(['address', 'uint256'], [ROUTER_FLAG.ADDRESS_THIS, value]),
    encodeTuple(['address', 'uint256', 'uint256', 'bytes', 'bool'], [ROUTER_FLAG.ADDRESS_THIS, value, amountOutMin, path, false]),
    encodeTuple(['address', 'address', 'uint256'], [BASE.usdc, payees.artist, SPLIT.artistBips]),
    encodeTuple(['address', 'address', 'uint256'], [BASE.usdc, payees.steward, SPLIT.stewardBipsOfRest]),
    encodeTuple(['address', 'address', 'uint256'], [BASE.usdc, payees.even, 0n]),
  ];
  const data = encodeCall(SWAP_SIG.execute, ['bytes', 'bytes[]', 'uint256'], [commands, inputs, deadline]);
  const atQuote = routerSplit(quote.amountOut);
  const atMin = routerSplit(amountOutMin);
  const tx = {
    to: BASE.universalRouter, data, value, valueHex: '0x' + value.toString(16), chainId: BASE.chainId,
    deadline, amountOutMin, fee: Number(fee), commands: bytesToHex(commands), inputs: inputs.map(bytesToHex),
    payees: { artist: toChecksumAddress(payees.artist), steward: toChecksumAddress(payees.steward), even: toChecksumAddress(payees.even) },
    split: { atQuote, atMin },
  };
  tx.preview = previewLines(tx, quote);
  return tx;
}

/** What the wallet will show, in plain words, BEFORE eth_sendTransaction — one line per fact, no network data in it. */
export function previewLines(tx, quote) {
  const usdc = (n) => formatAtomic(n, BASE.usdcDecimals) + ' USDC';
  const eth = formatAtomic(tx.value, 18);
  const l = [
    `Your wallet will send ${eth} ETH on Base (chain ${tx.chainId}) to Uniswap's Universal Router ${tx.to}.`,
    `The call is execute(bytes,bytes[],uint256) — selector ${selectorOf(SWAP_SIG.execute)} — five steps: wrap, swap WETH→USDC (pool fee ${tx.fee / 10_000} %), pay 96.3 %, pay 3.69 %, sweep the rest.`,
    `Quoted at block ${quote.block}: ${usdc(quote.amountOut)}; the transaction refuses to settle below ${usdc(tx.amountOutMin)} and expires at unix time ${tx.deadline}.`,
    `Artist ${tx.payees.artist} receives ≥ ${usdc(tx.split.atMin.artist)} (${usdc(tx.split.atQuote.artist)} at the quote).`,
    `Steward ${tx.payees.steward} receives ≥ ${usdc(tx.split.atMin.steward)} (${usdc(tx.split.atQuote.steward)} at the quote).`,
    `Even gift ${tx.payees.even} receives the remainder, ≥ ${usdc(tx.split.atMin.even)} (${usdc(tx.split.atQuote.even)} at the quote).`,
    'Nothing of ours is in the path: the kit built this call and holds no key; your wallet signs it; Uniswap\'s router pays the three addresses within the same transaction.',
  ];
  return l;
}
