// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
//
// thirds-roles.mjs — the ROLES of memory in thirds v0.2 (spec/thirds-0.2.md, after Shaka's words of 21 Dec 2026: "Swarm and Filecoin have to reach consensus to
// update; one cannot verify a change solo … should we add a separate third node … so the user's node can change while the three-layer sanctuary lives on") as
// one PURE module beside thirds-verdict.mjs: no node: import, no I/O, no adapter — only the rules a composite applies to its two kinds of places:
//   * the TRIANGLE — three public networks with three economies (swarm · filecoin · a pluggable `third`: Storj — Shaka's call of 21 Dec 2026; Arweave considered, not wired) —
//     the sides that VOTE (one vote each, THE VERDICT of thirds-verdict.mjs over their hashes alone);
//   * the MIRRORS — the owner's own places (a disk, Drive, Notion, S3-compatibles, one or many) — written on every put, read first, repaired FROM the triangle,
//     never the other way, and worth ZERO votes: a mirror lives in the owner's failure domain (same card, same laptop, same account takeover), so a mirror that could
//     vote would let a compromised home outvote a network. Drop a mirror any day; no verdict changes.
// Replayed by spec/vectors/thirds-v2.json (packages/reserve/test/thirds-vectors.test.mjs).
import { ReserveError } from '../util.mjs';
import { HEX64 } from './thirds-verdict.mjs';

export const ROLES = Object.freeze(['triangle', 'legacy']);
/** the design's three sides, in read order: the cheap public shelf first, the cold proof-of-storage copy, then the pay-once third; any other side name follows in the order given */
export const TRIANGLE_ORDER = Object.freeze(['swarm', 'filecoin', 'third']);
/**
 * what a put ended as: every side of the design's three accepted · every DECLARED side accepted but fewer than three are declared (honest: nothing is owed, and nothing
 * claims the whole triangle — PAʻA TRI-6) · a quorum accepted and the rest is owed (the Reserve tick retries) · fewer than the quorum (refused, nothing hidden)
 */
export const WRITE_STATES = Object.freeze(['COMPLETE', 'COMPLETE_OF_DECLARED', 'PENDING_COMPLETE', 'put_failed']);
/** the design's three networks: a triangle (or a content class's triangle) that declares fewer never claims the whole-triangle verdict */
export const DESIGN_SIDES = 3;

/**
 * CONTENT CLASSES (spec/thirds-0.2.md §1.6, Shaka's words of 21 Dec 15:50 BKK: "include all three for video content and all content, public and private"): the triangle is
 * declared PER CONTENT CLASS (`memory` — text, receipts, kb; `media` — images, audio, video), and a class MAY declare fewer than the design's three networks (Swarm's
 * recurring price dominates for media). The verdict rule is identical per class, with ONE honest adjustment: a class with fewer than three sides declared never claims
 * CANONICAL_3 — every declared side agreeing is CANONICAL_2_REPAIRING with reason `fewer_than_three_declared` (the design's third network is what is missing). Pure.
 */
export function declaredVerdict(v, declared) {
  if (!v || typeof v !== 'object') throw new ReserveError('bad_verdict_input', 'declaredVerdict needs a verdict');
  if (!Number.isInteger(declared) || declared < 1) throw new ReserveError('bad_verdict_input', 'declaredVerdict: declared must be a positive integer');
  if (v.verdict === 'CANONICAL_3' && declared < DESIGN_SIDES) return { ...v, verdict: 'CANONICAL_2_REPAIRING', reason: 'fewer_than_three_declared', declared };
  return { ...v, declared };
}

/**
 * The write state of one put (spec/thirds-0.2.md §2): `accepted` sides out of `of`, against the `quorum`; `design` (the triangle's three, when given) says how many the design wants.
 *   every side accepted → COMPLETE — or COMPLETE_OF_DECLARED when `of < design` (every declared side took it, but the triangle declares fewer than the design's three: the put
 *   is whole for what was declared and never says COMPLETE for the whole triangle — PAʻA TRI-6) · quorum ≤ accepted < of → PENDING_COMPLETE (the sides that refused are owed
 *   and named by the caller) · accepted < quorum → put_failed
 * A version only one network holds is never canonical, so with the default quorum of 2 one accepting side is `put_failed` — no single gateway "updates" the memory.
 */
export function writeState({ accepted, of, quorum = 2, design } = {}) {
  for (const [k, v] of [['accepted', accepted], ['of', of], ['quorum', quorum]]) if (!Number.isInteger(v) || v < 0) throw new ReserveError('bad_verdict_input', `writeState: ${k} must be a non-negative integer`);
  if (quorum < 1) throw new ReserveError('bad_verdict_input', 'writeState: quorum must be at least 1');
  if (accepted > of) throw new ReserveError('bad_verdict_input', 'writeState: more sides accepted than exist');
  if (design !== undefined && (!Number.isInteger(design) || design < 1)) throw new ReserveError('bad_verdict_input', 'writeState: design must be a positive integer when given');
  if (accepted < quorum) return 'put_failed';
  if (accepted < of) return 'PENDING_COMPLETE';
  return design !== undefined && of < design ? 'COMPLETE_OF_DECLARED' : 'COMPLETE';
}

/**
 * What a repair does to the MIRRORS once the triangle has spoken: `canonical` is the verdict's canonical hash (or null), `mirrors` = { <mirror name>: sha256hex | null }.
 * → { repair: [names whose copy is missing or differs — rewritten FROM the triangle], agree: [names holding the canonical bytes], canonical }
 * With no canonical hash (DISPUTED · LOST) nothing is written anywhere: `repair` is empty — a mirror is never a source of truth, so it can never be used to "fix" the triangle,
 * and a triangle that has not decided cannot overwrite a mirror either.
 */
export function mirrorPlan({ canonical = null, mirrors } = {}) {
  if (!mirrors || typeof mirrors !== 'object' || Array.isArray(mirrors)) throw new ReserveError('bad_verdict_input', 'mirrorPlan needs { mirrors: { name: sha256 | null } }');
  if (canonical !== null && !HEX64.test(canonical)) throw new ReserveError('bad_verdict_input', 'mirrorPlan: canonical is not 64 lowercase hex');
  const names = Object.keys(mirrors);
  for (const n of names) { const h = mirrors[n]; if (h !== null && h !== undefined && !HEX64.test(h)) throw new ReserveError('bad_verdict_input', `mirrorPlan: the hash of mirror "${n}" is not 64 lowercase hex`); }
  if (canonical === null) return { repair: [], agree: [], canonical: null };
  return { repair: names.filter((n) => mirrors[n] !== canonical), agree: names.filter((n) => mirrors[n] === canonical), canonical };
}
