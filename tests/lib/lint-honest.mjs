// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// LAW L6 — HONEST STATUS: the pure checker. "permanent", "guaranteed (deletion)", "zero knowledge", "unhackable", "forever", "first ever", "the first" are claims we cannot prove,
// so no string we emit says them. A law test hands this function the real text AND a deliberately broken fixture (the mutation twin).
//   claimHits(text)        the lead's regex, with ONE documented refinement: "the first" followed by a position-in-a-sequence noun ("the first tap", "the first line of …") is an ORDINAL
//                          and not a priority claim; "the first sanctuary / agent / kit …" stays a claim. `time` is NOT an ordinal noun: "the first time X has done Y" is a priority
//                          claim in disguise (PAʻA 🛡️ L2-4 / LOW-7, 23 Dec 2026); the few honest uses are allow-listed by exact line.
//   denies(text, index)    is this hit part of a sentence that DENIES the claim ("not claimed: permanence", "never write 'permanent'", "we cannot guarantee …")?  Used for DOCS only
//                          (md and the rendered spec pages); in code strings, CLI output and generated doors only an explicit allowlist entry excuses a hit.
import { makeAllow, violation } from './lint-core.mjs';

/** The regex of the law, as written by the integration lead (case-insensitive). */
export const HONEST_RE = /permanen(?:t|ce|tly)|guarantee[ds]?|zero[-\s]?knowledge|unhackable|forever|first ever|the first/gi;

/** Words that, right after "the first", name a place in a sequence — "the first tap", "the first copy that works", "the first line of SOUL.md". */
export const ORDINAL_NOUNS = [
  'tap', 'taps', 'tick', 'step', 'run', 'wake', 'rest', 'drill', 'poll', 'call', 'copy', 'copies', 'chunk', 'chunk-level', 'line', 'lines', 'row', 'rows', 'cell', 'column', 'character', 'characters', 'byte', 'bytes', 'word', 'field', 'key',
  'token', 'entry', 'item', 'element', 'match', 'group', 'section', 'paragraph', 'sentence', 'heading', 'page', 'screen', 'file', 'failure', 'fail', 'problem', 'error', 'mismatch', 'receipt', 'capsule', 'generation', 'version',
  'save', 'one', 'message', 'session', 'question', 'argument', 'arg', 'visit', 'visits', 'free', 'request', 'requests', 'link', 'links', 'use', 'uses', 'clear', 'band', 'channel', 'hall', 'track', 'whitespace', 'port', 'route', 'card', 'registry', 'runtime', 'storage',
  'adapter', 'end', 'test', 'case', 'bell', 'frame', 'chat', 'hub', 'thing', 'place', 'half', 'day', 'hour', 'second', 'minute', 'week', 'commit', 'build', 'check', 'probe', 'state', 'event',
];
const ORDINAL_SET = new Set(ORDINAL_NOUNS);
/** Words that make a "the first …" a PRIORITY claim whenever they come before the noun ("the first sanctuary test"): never skipped over. */
const CLAIM_NOUNS = new Set(['sanctuary', 'kit', 'agent', 'agents', 'platform', 'system', 'project', 'framework', 'tool', 'product', 'solution', 'artist', 'door', 'doors', 'reserve', 'rail', 'orchestra', 'open', 'source', 'true', 'ever', 'to', 'of']);
/** "the first tap", "the first signed receipt", "the first-visit tour", "the first `ohana init`": a place in a sequence — a noun from the list within the next three words, none of them a claim word. */
export function ordinalAfter(after) {
  if (/^\s+\x60/.test(after)) return true;
  if (/^\s+(?:\d+|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|hundred)\b/i.test(after)) return true;       // "the first sixteen are normative"
  const m = /^((?:[\s-]+[\p{L}][\p{L}-]*){1,3})/u.exec(after);
  if (!m) return false;
  const words = m[1].split(/[\s]+|(?<=\w)-(?=\w)/).filter(Boolean).map((w) => w.toLowerCase().replace(/^-|-$/g, ''));
  for (let k = 0; k < Math.min(words.length, 3); k++) {
    if (ORDINAL_SET.has(words[k])) return true;
    if (CLAIM_NOUNS.has(words[k])) return false;
  }
  return false;
}
/** "… joins the first;" / "only the first)": an anaphoric ordinal — unless it is the predicate ("it is the first.", "as the first"), which is a priority claim. */
const PREDICATE_BEFORE = /\b(?:is|are|was|were|be|been|being|become|becomes|as)\s+$|world['’]s\s+$/i;
const NO_NOUN_AFTER = /^\s*(?:[.,;:()[\]<>"'”’!?—–-]|$)/;
/** "Fork the first artist" is the NAME of one of the ʻohana's projects (fork-the-first-artist), a title and not a priority claim. */
const PROJECT_NAME_AFTER = /^\s+artist\b/i;

/** Every claim in one line of visible text: [{ index, word, len, kind: 'word' | 'first' }] (ordinal "the first …" uses are not returned). */
export function claimHits(text) {
  const out = [];
  HONEST_RE.lastIndex = 0;
  for (let m; (m = HONEST_RE.exec(text));) {
    const word = m[0];
    if (/^the first$/i.test(word)) {
      const after = text.slice(m.index + word.length);
      if (ordinalAfter(after)) continue;
      if (PROJECT_NAME_AFTER.test(after) && /\bfork\s+$/i.test(text.slice(0, m.index))) continue;
      if (NO_NOUN_AFTER.test(after) && !PREDICATE_BEFORE.test(text.slice(Math.max(0, m.index - 40), m.index))) continue;
      out.push({ index: m.index, word, len: word.length, kind: 'first' });
    } else out.push({ index: m.index, word, len: word.length, kind: 'word' });
  }
  return out;
}

const NEG = String.raw`(?:not|no|never|cannot|can['’]t|can not|don['’]t|do not|doesn['’]t|does not|isn['’]t|is not|aren['’]t|are not|won['’]t|will not|nor|without|neither|nothing|nobody)`;
const FILL = String.raw`(?:a|an|the|any|be|is|are|been|ever|really|truly|always|yet|too|so|offer|make|made|give|given|claim|claims|claimed|promise|promises|promised|say|says|said|use|used|write|written|state|stated|call|called|as|ship|emit|print|show|put|name|mean|means|imply|implies|word|words|phrase|phrases|term|terms|that|here|there|everything)`;
const PAD = String.raw`[\s"'“‘\x60*_(:\[]*`;
const SAYS = String.raw`(?:claims?|claimed|says?|said|promises?|promised|uses?|used|writes?|written|states?|stated|calls?|offers?|makes?|gives?|shows?|prints?|emits?|ships?|contains?|carr(?:y|ies)|mentions?|implies|imply|asserts?|advertis(?:e|es))`;
const ADJACENT = new RegExp(String.raw`\b${NEG}\b${PAD}(?:${FILL}\b${PAD}){0,3}$|\b${NEG}\s+(?:[A-Za-z-]+\s+){0,2}${SAYS}\b${PAD}(?:${FILL}\b${PAD}){0,2}$`, 'i');   // "cannot guarantee" · "no guarantee" · "no string claims permanence" 
const CONJ = /\b(?:or|and|nor)\b/gi;

/**
 * Does the sentence DENY this hit? Two shapes only, both anchored to a negation that governs the hit directly:
 *   · ADJACENT — a negator, then at most three filler words/quotes, then the hit ("cannot guarantee", "no guarantee", "not claimed: permanence", 'never write "permanent"')
 *   · LIST     — the previous hit of the same line was denied and only list punctuation, "or/and/nor", a parenthetical and ONE plain word sit between the two
 *                ('no "permanent", "guaranteed deletion", "zero knowledge"')
 * A negation in an EARLIER sentence or clause ("No fees. Your memory is permanent." · "Never lose a file: it is guaranteed.") does not excuse anything.
 * `prevEnd` is the end index of the previous denied hit in this line (or -1). → 'adjacent' | 'list' | null
 */
export function denies(text, index, prevEnd = -1) {
  const before = text.slice(Math.max(0, index - 240), index);
  if (ADJACENT.test(before)) return 'adjacent';
  if (prevEnd >= 0 && index > prevEnd) {
    const gap = text.slice(prevEnd, index);
    if (gap.length <= 160) {
      let rest = gap.replace(/\([^)]{0,120}\)/g, ' ').replace(CONJ, ',');
      const hasSep = /[,;"“”‘’\x60/|]/.test(rest);
      rest = rest.replace(/[\s"'“”‘’\x60*_,;/|]+/g, ' ').trim();
      const plain = rest ? rest.split(' ').filter(Boolean) : [];
      if (hasSep && plain.length <= 1 && plain.every((w) => /^[A-Za-z-]{1,24}$/.test(w))) return 'list';
    }
  }
  return null;
}

const MENTION = /"([^"\n]{1,80})"|“([^”\n]{1,80})”|\x60([^\x60\n]{1,80})\x60/g;
const CUE = /\b(?:not|no|never|cannot|don['’]t|without|forbid\w*|ban(?:ned|s)?|prohibit\w*|refus\w*|reject\w*|avoid\w*|lint\w*|words?|claims?|claimed)\b/i;
/**
 * A LIST of claim words that is only being named: two or more of them inside one quoted/code span ("`permanent|guaranteed|…`"), or a run of adjacent quoted spans that each hold one
 * ('"permanent", "guaranteed"'), in a line that also says what it is doing (not/never/no/forbidden/lint/words/claims …). Nobody CLAIMS by listing the forbidden words in quotes.
 * → Set of hit indexes.
 */
export function mentionedLists(text, hits) {
  const out = new Set();
  if (hits.length < 1 || !CUE.test(text)) return out;
  const segs = [];
  MENTION.lastIndex = 0;
  for (let m; (m = MENTION.exec(text));) { const a = m.index + 1; const b = m.index + m[0].length - 1; segs.push({ a, b, hits: hits.filter((h) => h.index >= a && h.index + h.len <= b) }); }
  segs.forEach((sg, k) => {
    if (!sg.hits.length) return;
    const gapOk = (x, y) => /^\s*(?:,|;|\/|\||or|and|nor)?\s*$/i.test(text.slice(x.b + 1, y.a - 1));
    const run = (segs[k - 1] && segs[k - 1].hits.length && gapOk(segs[k - 1], sg)) || (segs[k + 1] && segs[k + 1].hits.length && gapOk(sg, segs[k + 1]));
    if (sg.hits.length >= 2 || run) for (const h of sg.hits) out.add(h.index);
  });
  return out;
}

/**
 * Lint the visible lines of ONE file (or one CLI run). `segments` = [{ text, line }].
 * isDoc turns the denial rule on (md / rendered spec pages only); `allow` is a makeAllow() list; `rels` = [this file, …identical copies] for the allowlist.
 * → { violations: [{law:'L6',…}], excused: [{ rel, line, kind: 'denial'|'allowlist', how, text }] }
 */
export function lintHonest(rel, segments, { isDoc = false, allow = makeAllow([]), rels = [rel], copies = [] } = {}) {
  const violations = []; const excused = [];
  for (const { text, line } of segments) {
    const hits = claimHits(text);
    if (!hits.length) continue;
    let prevEnd = -1;
    const listed = isDoc ? mentionedLists(text, hits) : new Set();
    for (const h of hits) {
      const e = allow.match(rels, text, 'L6');
      if (e) { excused.push({ rel, line, kind: 'allowlist', how: e.why, text }); prevEnd = h.index + h.len; continue; }
      if (isDoc) {
        if (listed.has(h.index)) { excused.push({ rel, line, kind: 'denial', how: 'quoted-list', text }); prevEnd = h.index + h.len; continue; }
        const d = denies(text, h.index, prevEnd);
        if (d) { excused.push({ rel, line, kind: 'denial', how: d, text }); prevEnd = h.index + h.len; continue; }
      }
      const ctx = text.length > 200 ? '…' + text.slice(Math.max(0, h.index - 70), h.index + 90) + '…' : text;
      violations.push(violation('L6', rel, line, `"${h.word}"${h.kind === 'first' ? ' (a priority claim?)' : ''} — ${ctx}`, { copies }));
    }
  }
  return { violations, excused };
}

/**
 * "`last_restore_verified_at` only after a passing drill" — a PURE judge. `agent` is an entry of the Reserve's public view (or registry), `receipts` the signed receipts of that agent.
 * A date is earned only when a receipt that carries a PASSING clean-host restore drill ({ drill: { kind: 'restore', ok: true } }) is stamped with exactly that time; null is always honest.
 * → [] when honest, else a list of problems.
 */
export function verifiedClaimProblems(agent, receipts) {
  const at = agent && agent.last_restore_verified_at;
  if (at === null || at === undefined) return [];
  const earned = receipts.some((r) => r && r.drill && r.drill.kind === 'restore' && r.drill.ok === true && r.ts === at);
  return earned ? [] : [`last_restore_verified_at is ${at} but no receipt with a passing restore drill is stamped with that time`];
}
