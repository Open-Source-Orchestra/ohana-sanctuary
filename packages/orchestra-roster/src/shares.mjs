// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// The even gift, in integers — the arithmetic of "The 0.01 % Even Gift — design, arithmetic, and honest math" (GIFT-0.01-SPEC, 3 Dec 2026, §3.1–3.4;
// the same rules the kit's packages/even-gift implements in Python: splitmath.py). Every amount is a whole number of USDC micro-units (6 decimals);
// there is not one float here. Two primitives (§3.2): split_equal (largest remainder, the odd micro-units WALK with `rotate`) and split_weighted (basis points,
// largest remainder). The cascade (§3.3): flow → [9630, 369, 1] → bucket → one equal slice per seat → [7000, 3000] artist wallet · agent compute → two agent slots.
// Zero seats ⇒ the bucket is HELD, not burned (§3.3 `no_members_holds_the_bucket`). Worked vector (§3.4): 10 000 USDC over 41 seats → slices 24 390 / 24 391 µ.
export const MICRO = 1_000_000n;
export const BPS = 10_000n;
export const LANES = Object.freeze({ artist: 9630n, compute: 369n, gift: 1n }); // 96.30 · 3.69 · 0.01 — closes at 100 % (§2 of the spec; docs/WHY.md "the same split for everyone")
export const SLICE = Object.freeze({ wallet: 7000n, agents: 3000n });           // §3.3 · reading R1 (§6): most to the artist's wallet, the rest to the compute of the first two agent slots
export const AGENT_SLOTS = 2n;
const refuse = (m) => new RangeError('orchestra-roster shares: ' + m);

/** "10000" · "10000.00" · "0.024390" → micro-units (BigInt). Refuses more than 6 decimals rather than rounding (§3.1: a ledger that rounds its inputs cannot be audited). */
export function parseAmountToMicro(text) {
  const s = String(text).trim().replace(/[_,]/g, '');
  if (!/^\d+(?:\.\d*)?$|^\.\d+$/.test(s)) throw refuse('not an amount: "' + String(text).slice(0, 40) + '" (digits, one optional point; no sign)');
  const [whole = '0', frac = ''] = s.split('.');
  if (frac.length > 6) throw refuse('"' + s + '" has more than 6 decimals — USDC has 6; nothing here rounds an input');
  return BigInt(whole || '0') * MICRO + BigInt((frac + '000000').slice(0, 6));
}
/** micro-units → "0.024391" (always 6 decimals). */
export function formatMicro(m) { const v = BigInt(m); return (v / MICRO).toString() + '.' + (v % MICRO).toString().padStart(6, '0'); }

/** Equal shares that differ by at most one micro-unit and sum to `total`; the `rem` extra units go to indexes rotate, rotate+1, … (mod n). */
export function splitEqual(total, n, rotate = 0) {
  total = BigInt(total); const N = Number(n);
  if (!Number.isInteger(N) || N <= 0) throw refuse('split_equal needs n ≥ 1');
  const base = total / BigInt(N); const rem = Number(total % BigInt(N));
  const out = Array.from({ length: N }, () => base);
  for (let i = 0; i < rem; i++) out[(Number(rotate) + i) % N] += 1n;
  return out;
}
/** Basis-point split by largest remainder: parts = total·w ÷ W (floor), the disputed units to the largest remainders (ties: earlier weight first). */
export function splitWeighted(total, weights) {
  total = BigInt(total); const W = weights.reduce((a, b) => a + BigInt(b), 0n);
  if (W <= 0n) throw refuse('weights must sum above zero');
  const parts = weights.map((w) => (total * BigInt(w)) / W);
  const rems = weights.map((w, i) => ({ i, r: (total * BigInt(w)) % W }));
  let left = total - parts.reduce((a, b) => a + b, 0n);
  rems.sort((a, b) => (a.r === b.r ? a.i - b.i : a.r > b.r ? -1 : 1));
  for (let k = 0; left > 0n; k++, left -= 1n) parts[rems[k].i] += 1n;
  return parts;
}

/**
 * The even gift for one flow over a roster: { flow, lanes: {artist, compute, gift}, bucket, held, rotate, seats: [{ slug, name, slice, wallet, agents: [slot1, slot2] }], checks }.
 * `rotate` is the round's rotation (§3.2: the odd micro-units walk; the caller advances it each round). Every level sums exactly; `checks` says so and the result is
 * refused if one fails (the spec's invariants: lanes_sum_equals_flow · slices_sum_equals_bucket · artist_plus_compute_equals_slices · shares_equal_within_one_micro · no_members_holds_the_bucket).
 */
export function evenGift(roster, amount, { rotate = 0 } = {}) {
  const flow = typeof amount === 'bigint' ? amount : parseAmountToMicro(amount);
  const seats = Array.isArray(roster?.seats) ? roster.seats : [];
  const [artist, compute, gift] = splitWeighted(flow, [LANES.artist, LANES.compute, LANES.gift]);
  const out = { flow, lanes: { artist, compute, gift }, bucket: gift, held: 0n, rotate: Number(rotate) % Math.max(1, seats.length), seats: [], checks: {} };
  if (seats.length === 0) out.held = gift;
  else {
    const slices = splitEqual(gift, seats.length, out.rotate);
    out.seats = seats.map((s, i) => { const [wallet, agents] = splitWeighted(slices[i], [SLICE.wallet, SLICE.agents]); return { slug: s.slug, name: s.name, addr: s.addr, slice: slices[i], wallet, agents: splitEqual(agents, AGENT_SLOTS, 0) }; });
  }
  const sum = (xs) => xs.reduce((a, b) => a + b, 0n);
  const slices = out.seats.map((s) => s.slice);
  out.checks = {
    lanes_sum_equals_flow: artist + compute + gift === flow,
    slices_sum_equals_bucket: sum(slices) + out.held === gift,
    artist_plus_compute_equals_slices: out.seats.every((s) => s.wallet + sum(s.agents) === s.slice),
    shares_equal_within_one_micro: slices.length === 0 || (slices.reduce((a, b) => (a > b ? a : b)) - slices.reduce((a, b) => (a < b ? a : b))) <= 1n,
    no_members_holds_the_bucket: seats.length > 0 || out.held === gift,
  };
  const failed = Object.entries(out.checks).filter(([, v]) => !v).map(([k]) => k);
  if (failed.length) throw refuse('invariant failed: ' + failed.join(', ') + ' — refusing to print a ledger that does not reconcile');
  return out;
}

/** The table a human reads. Nothing here is a payment: it is what the rule says a round of this size would give. */
export function sharesText(g) {
  const $ = formatMicro;
  const L = ['EVEN GIFT — flow ' + $(g.flow) + ' USDC → artist lane 96.30 % ' + $(g.lanes.artist) + ' · compute lane 3.69 % ' + $(g.lanes.compute) + ' · GIFT BUCKET 0.01 % ' + $(g.lanes.gift) + '  (GIFT-0.01-SPEC §3.3; integers, nothing rounded)'];
  if (!g.seats.length) { L.push('No seat on the roster: the bucket ' + $(g.held) + ' is HELD, not burned (§3.3 no_members_holds_the_bucket). Nothing is paid by this tool.'); return L.join('\n'); }
  L.push('One equal slice per seat (' + g.seats.length + '), the odd micro-units walking from seat ' + (g.rotate + 1) + ' (rotate ' + g.rotate + '): 70 % to the wallet, 30 % to the compute of at most ' + AGENT_SLOTS + ' agents.');
  for (const s of g.seats) L.push('  ' + s.name.padEnd(40) + ' slice ' + $(s.slice) + '  wallet ' + $(s.wallet) + '  agents ' + s.agents.map($).join(' + ') + '  → ' + s.addr);
  L.push('Checks: ' + Object.entries(g.checks).map(([k, v]) => k + '=' + (v ? 'ok' : 'FAIL')).join(' · '));
  L.push('This is arithmetic, not a transfer: the 0.01 % lane is paid by the giver\'s wallet in the gift transaction (gift-rail), and this tool sends nothing.');
  return L.join('\n');
}
