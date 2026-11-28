// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// LAW L17 — NEVER A NUMBER WE CANNOT PROVE: the pure checker. Counts and statuses come from live registries and tests; static text never embeds a count of doors, agents, repos or chains.
//   countClaims(text)      "451 public doors", "we keep 12 agents", "twelve agents" — a number in front of a counted noun (the lead's regex, plus the spelled-out numbers)
//   a SPECIFICATION is not a count and is let through without a comment:  "≤ 32 agents", "at most 24 agents", "exactly one default agent", "one door per agent" (a singular noun after "one" is a
//   cardinality), "15 visitor lines" (the counted thing is the line), a year, an identifier ("DOOR-1", "CAIP-2 networks").  Everything else needs an allowlist entry with a reason.
//   chainNumberProblems()  the registry is special: any number a document puts next to chains / networks / mainnet / test must EQUAL a number computed from registry/chains.json
import { violation } from './lint-core.mjs';

export const NOUN = String.raw`(?:public\s+|live\s+|mainnet\s+|test\s+)?(?:doors?|agents?|repos?|repositories|chains?|networks?|artists?|songs?|recordings?|stewards?|members?|visitors?|users?|languages?)`;
const NUMWORDS = 'one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|hundred|thousand';
const DIGITS = String.raw`(?<![\w.,/#–—-])(?:\d{1,3}(?:[ ,.  ]\d{3})+|\d+(?:[.,]\d+)?)\+?`;
const DIGIT_RE = new RegExp(String.raw`(${DIGITS})\s+(${NOUN})(?![\w-])`, 'gi');
const SPELLED_RE = new RegExp(String.raw`(?<![\w-])((?:${NUMWORDS}))\s+(${NOUN})(?![\w-])`, 'gi');
/** The word after the noun shows what is really being counted ("15 visitor lines", "32 agent names"): not a count of the noun. */
const HEAD_AFTER = /^\s+(?:lines?|names?|slugs?|ids?|keys?|files?|pages?|entries|rows?|fields?|messages?|sessions?|addresses|dirs?|folders?|packs?|copies|capsules?|directories|cards?|tags?|labels?|rails?|configs?|calls?|requests?|views?|manifests?|beacons?|faces?|ports?|lists?|counts?|limits?|slots?|bytes?|characters?|paths?|hubs?|tokens?|types?|kinds?|roles?|ones?)\b/i;
/** A specification cue right before the number: limits and exactness, never "over 450 doors". */
const SPEC_BEFORE = /(?:≤|≥|<=|>=|[<>]|&le;|&ge;|&lt;|&gt;|\bat most|\bup to|\bno more than|\bno fewer than|\bexactly|\bonly|\bmax(?:imum)?(?:\s+of)?|\bmin(?:imum)?(?:\s+of)?|\blimit(?:ed)?(?:\s+(?:of|to))?|\bcap(?:ped)?(?:\s+(?:at|of))?|\ba maximum of|\bnot more than|\bfewer than|\bper|\beach|\bevery)\s*$/i;
const YEAR = /^(?:19|20)\d{2}$/;

/**
 * Every "<number> <counted noun>" in a line of visible text that is NOT a specification: [{ index, match, number, noun, spelled }].
 * `skipChains`: numbers next to chains/networks are judged against the registry instead (chainNumberProblems), not refused outright.
 * `one`/`1` + a singular noun ("one agent", "1 door") is a cardinality of the design and is not returned.
 */
export function countClaims(text, { skipChains = false } = {}) {
  const out = [];
  for (const [re, spelled] of [[DIGIT_RE, false], [SPELLED_RE, true]]) {
    re.lastIndex = 0;
    for (let m; (m = re.exec(text));) {
      const number = m[1]; const noun = m[2];
      const lastWord = noun.trim().split(/\s+/).pop();
      if (lastWord.length >= 3 && lastWord === lastWord.toUpperCase()) continue;                 // an identifier: DOOR-1, AGENT
      if (YEAR.test(number)) continue;
      if (skipChains && /^(?:chains?|networks?)$/i.test(lastWord)) continue;                     // held to the registry instead (chainNumberProblems)
      const after = text.slice(m.index + m[0].length);
      if (HEAD_AFTER.test(after)) continue;
      if (SPEC_BEFORE.test(text.slice(Math.max(0, m.index - 40), m.index))) continue;
      const one = /^(?:1|one)$/i.test(number);
      if (one && !/(?:s|ies)$/i.test(lastWord)) continue;                                        // "one agent": a cardinality, not a count of anything
      out.push({ index: m.index, match: m[0], number, noun, spelled });
    }
  }
  return out.sort((a, b) => a.index - b.index);
}

/** The numbers a registry computes — one table, so a document can be held to it. `counts` = statusCounts(registry) from packages/gift-rail/src/registry.mjs. */
export function registryNumbers(counts) {
  const statuses = Object.keys(counts.all);
  const set = (...xs) => new Set(xs.flat().filter((n) => Number.isFinite(n)));
  return {
    total: counts.total,
    mainnet: set(counts.mainnetTotal, statuses.map((s) => counts.mainnet[s])),
    test: set(counts.testnetTotal, statuses.map((s) => counts.testnet[s])),
    byStatus: set(statuses.map((s) => counts.all[s])),
    statuses,
    families: set(Object.values(counts.byFamily)),
    live: set(counts.all.live, counts.mainnet.live, counts.testnet.live),
  };
}

const CHAIN_A = /(?<![\w.,/#–—-])(\d+)\s+(?:(mainnet|test(?:net)?s?|live|public)\s+)?(?:chains?|networks?|testnets?)(?![\w-])/gi;
const CHAIN_B = /(?<![\w.,/#–—-])(\d+)\s+(mainnet|test)(?![\w-])(?!\s+(?:chains?|networks?|testnets?))/gi;
const STATUS_WORD = /\b(?:live|verified-direct|listed|hand)\b/;
/**
 * Every number a line puts next to chains / networks / "mainnet" / "test" must be one the registry computes:
 *   "N chains" → the total (or a per-status count when the line names a status) · "N mainnet" → a mainnet count · "N test networks" / "N test" → a test-network count.
 * → [{ index, match, number, expected }] for the numbers that are NOT in the registry.
 */
export function chainNumberProblems(text, nums) {
  const out = [];
  CHAIN_A.lastIndex = 0; CHAIN_B.lastIndex = 0;
  for (let m; (m = CHAIN_A.exec(text));) {
    const n = Number(m[1]); const q = (m[2] || '').toLowerCase();
    let ok; let expected;
    if (q === 'mainnet') { ok = nums.mainnet.has(n); expected = [...nums.mainnet]; }
    else if (/^test/.test(q)) { ok = nums.test.has(n); expected = [...nums.test]; }
    else if (q === 'live') { ok = nums.live.has(n); expected = [...nums.live]; }
    else { ok = n === nums.total || (STATUS_WORD.test(text) && nums.byStatus.has(n)); expected = [nums.total, ...(STATUS_WORD.test(text) ? [...nums.byStatus] : [])]; }
    if (!ok) out.push({ index: m.index, match: m[0], number: n, expected });
  }
  CHAIN_A.lastIndex = 0;
  for (let m; (m = CHAIN_B.exec(text));) {
    const n = Number(m[1]); const q = m[2].toLowerCase();
    const set = q === 'mainnet' ? nums.mainnet : nums.test;
    if (!set.has(n)) out.push({ index: m.index, match: m[0], number: n, expected: [...set] });
  }
  CHAIN_B.lastIndex = 0;
  return out;
}

/**
 * Lint visible lines. `nums` (registryNumbers) switches the registry check on; `allow` is a makeAllow list ({ rule: 'count' | 'chains' } entries are matched by rule).
 * → { violations, excused: [{ rel, line, kind: 'specification'|'allowlist', text }] }
 */
export function lintCounts(rel, segments, { allow, nums = null, rels = [rel], copies = [] } = {}) {
  const violations = []; const excused = [];
  for (const { text, line } of segments) {
    for (const c of countClaims(text, { skipChains: Boolean(nums) })) {
      const e = allow && allow.match(rels, text, 'count');
      if (e) { excused.push({ rel, line, kind: 'allowlist', how: e.why, text }); continue; }
      violations.push(violation('L17', rel, line, `a count in static text: "${c.match.trim()}" — ${text.length > 200 ? '…' + text.slice(Math.max(0, c.index - 70), c.index + 90) + '…' : text}`, { copies }));
    }
    if (nums) {
      for (const p of chainNumberProblems(text, nums)) {
        const e = allow && allow.match(rels, text, 'chains');
        if (e) { excused.push({ rel, line, kind: 'allowlist', how: e.why, text }); continue; }
        violations.push(violation('L17', rel, line, `a chain number the registry does not compute: "${p.match}" (the registry says ${[...new Set(p.expected)].sort((a, b) => a - b).join(' | ')}) — ${text.length > 200 ? '…' + text.slice(Math.max(0, p.index - 60), p.index + 80) + '…' : text}`, { copies }));
      }
    }
  }
  return { violations, excused };
}
