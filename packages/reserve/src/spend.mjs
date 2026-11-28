// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// Agent-wide spend windows (RES-5): what an agent has spent, whoever asked, over a rolling hour and a rolling day.
// Kept in the registry entry (`spend.b`) so a restart does not reset it, in 5-minute buckets so it stays small (≤ 289 short strings).
// A bucket counts until its END has left the window: a spend is held against the cap for the stated window and up to 5 minutes more — the cap is
// never looser than it says. Each bucket is one string "<bucket>:<turns>:<ms>:<cost_cents>" (one line in the pretty-printed registry).
export const BUCKET_MS = 300_000;
const HOUR_BUCKETS = 12;
const DAY_BUCKETS = 288;
const LINE = /^(\d{1,9}):(\d{1,12}):(\d{1,13}):(\d{1,13}(?:\.\d{1,6})?)$/;

/** Parse the stored buckets. A line that does not parse is dropped (the registry is the owner's file; nothing a visitor sends ends up here). */
export function readBuckets(spend) {
  const out = [];
  for (const s of Array.isArray(spend?.b) ? spend.b : []) {
    const m = typeof s === 'string' ? LINE.exec(s) : null;
    if (m) out.push({ t: Number(m[1]), turns: Number(m[2]), ms: Number(m[3]), cost: Number(m[4]) });
  }
  return out;
}

const zero = () => ({ turns: 0, ms: 0, cost: 0 });

export const bucketOf = (ms) => Math.floor(ms / BUCKET_MS);

/** { hour, day } totals of a list of buckets ({ t, turns, ms, cost }) as of `nowMs`. */
export function windowTotals(buckets, nowMs) {
  const idx = bucketOf(nowMs);
  const hour = zero();
  const day = zero();
  for (const b of buckets) {
    if (b.t < idx - DAY_BUCKETS) continue;
    day.turns += b.turns; day.ms += b.ms; day.cost += b.cost;
    if (b.t >= idx - HOUR_BUCKETS) { hour.turns += b.turns; hour.ms += b.ms; hour.cost += b.cost; }
  }
  return { hour, day };
}

/** The new `spend` value after adding `d = { turns, ms, cost }` at `nowMs`; buckets older than a day are dropped. Negative or non-finite parts count as 0. */
export function addSpend(spend, nowMs, d) {
  const idx = bucketOf(nowMs);
  const keep = readBuckets(spend).filter((b) => b.t >= idx - DAY_BUCKETS);
  let cur = keep.find((b) => b.t === idx);
  if (!cur) { cur = { t: idx, turns: 0, ms: 0, cost: 0 }; keep.push(cur); }
  const n = (x) => (Number.isFinite(x) && x > 0 ? x : 0);
  cur.turns += Math.round(n(d.turns));
  cur.ms += Math.round(n(d.ms));
  cur.cost += n(d.cost);
  keep.sort((a, b) => a.t - b.t);
  return { b: keep.map((b) => `${b.t}:${b.turns}:${b.ms}:${b.cost.toFixed(6)}`) };
}

export const addTotals = (a, b) => ({ turns: a.turns + b.turns, ms: a.ms + b.ms, cost: a.cost + b.cost });
