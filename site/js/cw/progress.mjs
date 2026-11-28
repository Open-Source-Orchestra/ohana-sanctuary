// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
//
// capsule-web · progress reporting shared by createCapsule and restoreCapsule.

/**
 * A progress reporter: phases run in order, each with a weight; `cb(fraction 0..1 of the whole, phaseName)`.
 * Fractions never decrease. A phase with weight 0 is skipped.
 */
export function makeProgress(cb, weights) {
  const total = weights.reduce((a, [, w]) => a + w, 0);
  let base = 0;
  let last = 0;
  const bounds = new Map();
  for (const [name, w] of weights) { bounds.set(name, [base, w]); base += w; }
  return (name) => (frac) => {
    if (typeof cb !== 'function') return;
    const [b, w] = bounds.get(name);
    const v = Math.max(last, Math.min(1, (b + Math.max(0, Math.min(1, frac)) * w) / total));
    last = v;
    cb(v, name);
  };
}
