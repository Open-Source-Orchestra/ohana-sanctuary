// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
//
// thirds-verdict.mjs — THE VERDICT of memory in thirds (spec/thirds-0.1.md §3, Layer B — TRUTH), as one PURE module: no node: import, no I/O, no
// adapter — only the rule that turns { third: sha256 | null } votes (+ the anchor's word, when looked up) into CANONICAL_3 · CANONICAL_2_REPAIRING ·
// CANONICAL_ANCHORED_REPAIRING · DISPUTED · LOST. storage-thirds.mjs imports and re-exports it (the adapter's verify/repair/get are built on it), and
// tools/build-site.mjs copies THIS file byte for byte into the preview site (site/vendor/reserve/adapters/) so the page's "see a copy heal" demo runs the
// very same function the tests run — never a fork of the logic (law L17: what the page shows is computed, not typed). Replayed by spec/vectors/thirds-v1.json.
import { ReserveError } from '../util.mjs';

export const VERDICTS = Object.freeze(['CANONICAL_3', 'CANONICAL_2_REPAIRING', 'CANONICAL_ANCHORED_REPAIRING', 'DISPUTED', 'LOST']);
export const HEX64 = /^[0-9a-f]{64}$/;

/** sorted [hash, count] pairs, most frequent first (ties in hash order, so the result is deterministic) */
export function tally(values) {
  const counts = new Map();
  for (const v of values) if (typeof v === 'string') counts.set(v, (counts.get(v) ?? 0) + 1);
  return [...counts.entries()].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
}

/**
 * THE VERDICT — a pure function, replayed by spec/vectors/thirds-v1.json.
 *   hashes        { <third>: sha256hex | null }   null = the third has no vote (missing, abstaining, unreachable)
 *   quorum        how many thirds must hold one hash (default 2)
 *   anchoredHash  the hash the anchor names for this object, when the caller looked (undefined/null = did not look / nothing anchored)
 * → { verdict, canonical, by: 'quorum' | 'anchor' | null, agreeing: [third], minority: [third], missing: [third], of, quorum, reason? }
 * Rules (spec/thirds-0.1.md §3): a UNIQUE hash held by ≥ quorum thirds is canonical — by every third → CANONICAL_3, else CANONICAL_2_REPAIRING — unless the
 * anchor (when looked up) names ANOTHER hash: then DISPUTED (two kinds of evidence disagree — a human looks). The anchor is a witness and a tiebreaker, not a
 * vote: when no unique quorum exists it picks the anchored hash among the copies PRESENT (CANONICAL_ANCHORED_REPAIRING) and can never make an absent hash
 * canonical; otherwise ≥ quorum votes that agree on nothing is DISPUTED and fewer votes than the quorum is LOST.
 */
export function verdictOf({ hashes, quorum = 2, anchoredHash } = {}) {
  if (!hashes || typeof hashes !== 'object' || Array.isArray(hashes)) throw new ReserveError('bad_verdict_input', 'verdictOf needs { hashes: { third: sha256 | null } }');
  if (!Number.isInteger(quorum) || quorum < 1) throw new ReserveError('bad_verdict_input', 'quorum must be a positive integer');
  const thirds = Object.keys(hashes);
  for (const t of thirds) { const h = hashes[t]; if (h !== null && h !== undefined && !HEX64.test(h)) throw new ReserveError('bad_verdict_input', `the hash of third "${t}" is not 64 lowercase hex`); }
  if (anchoredHash !== undefined && anchoredHash !== null && !HEX64.test(anchoredHash)) throw new ReserveError('bad_verdict_input', 'anchoredHash is not 64 lowercase hex');
  const anchor = anchoredHash ?? null;
  const missing = thirds.filter((t) => hashes[t] === null || hashes[t] === undefined);
  const votes = thirds.length - missing.length;
  const ranked = tally(thirds.map((t) => hashes[t]));
  const base = { of: thirds.length, quorum, missing, anchor };
  const split = (canonical) => ({ agreeing: thirds.filter((t) => hashes[t] === canonical), minority: thirds.filter((t) => hashes[t] && hashes[t] !== canonical) });
  if (votes === 0) return { verdict: 'LOST', canonical: null, by: null, agreeing: [], minority: [], ...base, reason: 'no_copies' };
  const [top, count] = ranked[0];
  const tie = ranked.length > 1 && ranked[1][1] === count;
  if (!tie && count >= quorum) {
    if (anchor !== null && anchor !== top) return { verdict: 'DISPUTED', canonical: null, by: null, ...split(top), ...base, reason: 'quorum_contradicts_anchor' };
    return { verdict: count === thirds.length ? 'CANONICAL_3' : 'CANONICAL_2_REPAIRING', canonical: top, by: 'quorum', ...split(top), ...base };
  }
  if (anchor !== null && ranked.some(([h]) => h === anchor)) return { verdict: 'CANONICAL_ANCHORED_REPAIRING', canonical: anchor, by: 'anchor', ...split(anchor), ...base };
  if (votes >= quorum) return { verdict: 'DISPUTED', canonical: null, by: null, agreeing: [], minority: thirds.filter((t) => hashes[t]), ...base, reason: tie && count >= quorum ? 'tie' : 'no_quorum' };
  return { verdict: 'LOST', canonical: null, by: null, agreeing: [], minority: thirds.filter((t) => hashes[t]), ...base, reason: 'below_quorum' };
}
