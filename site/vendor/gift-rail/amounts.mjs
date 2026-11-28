// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// Exact decimal ↔ atomic-unit arithmetic on BigInt. No floats ever touch money. No invented prices: a USD figure for a
// non-stable asset exists only when the integrator configured a price source (the card says so and shows its name/date).

const DEC = /^(\d+)(?:\.(\d+))?$/;

/** "0.01" → 10000n (decimals 6). Strict: digits and one dot only; more fractional digits than `decimals` is an error. */
export function parseDecimal(text, decimals) {
  if (typeof text === 'number') {
    if (!Number.isFinite(text) || text < 0) throw new RangeError('amount must be a finite non-negative number');
    text = /e/i.test(String(text)) ? text.toFixed(Math.min(decimals, 20)) : String(text);
  }
  if (typeof text !== 'string') throw new TypeError('amount must be a string or number');
  const m = DEC.exec(text.trim());
  if (!m) throw new RangeError('amount must be plain digits with an optional decimal part');
  const frac = m[2] || '';
  if (frac.length > decimals) {
    if (/[1-9]/.test(frac.slice(decimals))) throw new RangeError(`at most ${decimals} decimal places`);
  }
  return BigInt(m[1] + (frac + '0'.repeat(decimals)).slice(0, decimals));
}

/** 10000n (6) → "0.01" (trailing zeros trimmed; at least one digit). */
export function formatAtomic(atomic, decimals, { maxFrac = decimals } = {}) {
  const n = BigInt(atomic);
  const neg = n < 0n;
  const s = (neg ? -n : n).toString().padStart(decimals + 1, '0');
  const whole = s.slice(0, s.length - decimals) || '0';
  let frac = decimals ? s.slice(s.length - decimals) : '';
  frac = frac.slice(0, maxFrac).replace(/0+$/, '');
  return (neg ? '-' : '') + whole + (frac ? '.' + frac : '');
}

/** a USD-pegged token amount: "$0.10" in a 6-decimal token is 100000 atomic units (1 token = 1 USD by the issuer's peg). */
export function usdToAtomic(usd, decimals) {
  return parseDecimal(usd, decimals);
}

/**
 * USD → native atomic units at an explicit, labelled price. Rounds DOWN (never charges more than shown).
 * priceUsd is the USD price of ONE whole native token ("3000.50"). Returns BigInt atomic units (18-decimals natives etc.).
 */
export function nativeFromUsd(usd, priceUsd, decimals) {
  const SCALE = 10n ** 12n;
  const u = parseDecimal(usd, 12);               // usd · 1e12
  const p = parseDecimal(priceUsd, 12);          // price · 1e12
  if (p === 0n) throw new RangeError('price must be above zero');
  return (u * 10n ** BigInt(decimals)) / p;      // (usd/price) · 10^decimals, both scaled by 1e12 → ratio is exact
}

/** native atomic → approximate USD string with 2 decimals, rounded to the NEAREST cent (a hint only; needs a configured price). */
export function atomicToUsdApprox(atomic, decimals, priceUsd) {
  const p = parseDecimal(priceUsd, 12);
  const denom = 10n ** BigInt(decimals) * 10n ** 12n;
  const cents = (BigInt(atomic) * p * 100n + denom / 2n) / denom;
  return formatAtomic(cents, 2, { maxFrac: 2 }).replace(/^(\d+)$/, '$1.00').replace(/^(\d+\.\d)$/, '$10');
}

/** is `text` a positive amount with at most `decimals` places? (UI validation, never throws) */
export function isPositiveAmount(text, decimals) {
  try { return parseDecimal(text, decimals) > 0n; } catch { return false; }
}
