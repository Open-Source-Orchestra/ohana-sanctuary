// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// WCAG contrast helpers (pure). The frame recolours the gold of every piece with the door's accent; docs/DOORS.md asks for
// ≥ 4.5:1 on the plum glass. The wizard and the config validator share this check.
import { PLUM_BACKGROUNDS, MIN_ACCENT_CONTRAST } from './constants.mjs';

export function hexToRgb(hex) {
  const m = /^#([0-9a-fA-F]{6})$/.exec(hex || '');
  if (!m) return null;
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function luminance(hex) {
  const rgb = hexToRgb(hex);
  if (!rgb) return null;
  const [r, g, b] = rgb.map((v) => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrastRatio(a, b) {
  const la = luminance(a), lb = luminance(b);
  if (la === null || lb === null) return null;
  const hi = Math.max(la, lb), lo = Math.min(la, lb);
  return (hi + 0.05) / (lo + 0.05);
}

/** Worst-case contrast of an accent over the plum backgrounds → { ok, ratio, min }. */
export function accentContrast(accent) {
  let worst = Infinity;
  for (const bg of PLUM_BACKGROUNDS) {
    const r = contrastRatio(accent, bg);
    if (r === null) return { ok: false, ratio: null, min: MIN_ACCENT_CONTRAST };
    worst = Math.min(worst, r);
  }
  return { ok: worst >= MIN_ACCENT_CONTRAST, ratio: Math.round(worst * 100) / 100, min: MIN_ACCENT_CONTRAST };
}
