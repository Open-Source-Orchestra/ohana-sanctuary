// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// LAW L26 — the pure lint of the words: the claims the law forbids about OUR work, and the denial rule. Lives here (not only in tests/laws/pq-ready.test.mjs, which
// re-exports it) so the site's own tests can hold the preview page's words to the same regex without running the law's suite.
import { linesOf } from './lint-core.mjs';

/** The claims the law forbids about OUR work (case-insensitive). "post-quantum safe"/"quantum-resistant" are allowed only as part of a sentence that DENIES them (see denies). */
export const PQ_CLAIM_RE = /quantum[-\s]?proof|quantum[-\s]?safe|quantum[-\s]?resistant|quantum[-\s]?secure|quantum[-\s]?immune|completely[-\s]safe|unhackable|unbreakable|future[-\s]?proof|immune\s+to|safe\s+(?:against|from)\s+(?:a\s+)?quantum|post-quantum[-\s]secure|100\s?%[-\s]?(?:safe|secure)/gi; // widened on PAʻA's PQ-7 (21 Dec 2026)
const DENY_RE = /\b(?:not|never|no|nothing|nobody|neither|nor|without|cannot|can['’]t|do not|don['’]t|does not|doesn['’]t|is not|isn['’]t|are not|aren['’]t|forbid\w*|refuse\w*|avoid\w*|instead of|rather than)\b/i;
/** Problems in one text: [{ line, text }]. A hit on a line (or the line before) that denies the claim — the law and its lint naming the forbidden words — is not a claim. */
export function pqClaimProblems(text) {
  const out = [];
  const lines = linesOf(text);
  lines.forEach(({ text: t, line }, i) => {
    PQ_CLAIM_RE.lastIndex = 0;
    for (let m; (m = PQ_CLAIM_RE.exec(t));) {
      const before = t.slice(Math.max(0, m.index - 160), m.index);
      const after = t.slice(m.index + m[0].length, m.index + m[0].length + 60);
      const prev = i > 0 ? lines[i - 1].text.slice(-120) : '';
      const quoted = /["“'`][^"”'`]{0,3}$/.test(before) && /^[^"”'`]{0,3}["”'`]/.test(after); // the word in quotes: "quantum-proof" (we never say …)
      if (DENY_RE.test(before) || DENY_RE.test(after) || (quoted && DENY_RE.test(prev + ' ' + t))) continue;
      out.push({ line, text: t.trim().slice(0, 160), word: m[0] });
    }
  });
  return out;
}
