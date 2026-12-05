// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// The ʻohana split — 96.3 % to the artist · 3.69 % to the steward · 0.01 % to the even gift — as the Universal Router will actually pay it.
//
// The router's PAY_PORTION pays `balance * bips / 10_000` of WHATEVER IT STILL HOLDS at that step (Payments.payPortion → BipsLibrary.calculatePortion,
//   https://github.com/Uniswap/universal-router/blob/2.0.0/contracts/modules/Payments.sol
//   https://github.com/Uniswap/v4-periphery/blob/main/src/libraries/BipsLibrary.sol ),
// so the second portion is a share of the REMAINDER, not of the whole: after the artist's 9630 bips, 370 bips of the whole remain, and the steward's
// 3.69 % of the whole is 369/370 of that remainder = 9972.97… bips → 9973. SWEEP then hands every remaining unit (the 0.01 % and all rounding dust) to
// the even gift. Two consequences, stated plainly (law L6): the three lines ALWAYS sum to the swap's exact output (nothing is left in the router);
// the steward's line equals 3.69 % of the whole to within 1 part in 10 million of the whole (+1 unit), the even gift's 0.01 % to the same tolerance (−).
// No floats touch money. Everything is BigInt and this one function is the prediction the ledger row and the wallet preview show.
export const BIPS = 10_000n;
export const SPLIT = Object.freeze({
  artistBips: 9630n,          // PAY_PORTION #1 · of the whole swap output
  stewardBipsOfRest: 9973n,   // PAY_PORTION #2 · of what remains after the artist (= 3.69 % of the whole, see above)
  // SWEEP · the remainder → the even gift
});
/** the nominal shares, for prose and checks: 96.3 / 3.69 / 0.01 */
export const NOMINAL = Object.freeze({ artist: 9630n, steward: 369n, even: 1n });

/** the router's own arithmetic on a given output T → { artist, steward, even } (BigInt; sums to T exactly) */
export function routerSplit(amountOut, bips = SPLIT) {
  const T = BigInt(amountOut);
  if (T < 0n) throw new RangeError('routerSplit: negative amount');
  const artist = (T * bips.artistBips) / BIPS;
  const rest = T - artist;
  const steward = (rest * bips.stewardBipsOfRest) / BIPS;
  const even = rest - steward;
  return { artist, steward, even };
}

/** an INDEPENDENT check of a split against the nominal shares: → [] or problems (used by tests and by the ledger before it writes a row) */
export function splitProblems(amountOut, split) {
  const T = BigInt(amountOut); const out = [];
  const sum = split.artist + split.steward + split.even;
  if (sum !== T) out.push(`the three lines sum to ${sum}, not to the output ${T}`);
  if (split.artist < 0n || split.steward < 0n || split.even < 0n) out.push('a negative line');
  const tol = T / 10_000_000n + 2n;   // one part in ten million of the whole, plus two rounding units (two floors happen before the steward's line)
  const nominal = (b) => (T * b) / BIPS;
  const abs = (x) => (x < 0n ? -x : x);
  if (split.artist !== nominal(NOMINAL.artist)) out.push(`artist ${split.artist} is not floor(T·9630/10000) = ${nominal(NOMINAL.artist)}`);
  if (abs(split.steward - nominal(NOMINAL.steward)) > tol) out.push(`steward ${split.steward} is off 3.69 % (${nominal(NOMINAL.steward)}) by more than ${tol}`);
  if (abs(split.even - nominal(NOMINAL.even)) > tol) out.push(`even gift ${split.even} is off 0.01 % (${nominal(NOMINAL.even)}) by more than ${tol}`);
  return out;
}
