// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// LAW L20 — WRITE "Open Source Orchestra" IN FULL (the names law, 31 Oct): the pure checker. Prose never says "OSO"; the name is never mis-spelled; the credit line travels unbroken.
//   nameProblems(text)   [{ index, kind: 'abbreviation' | 'spelling' | 'joined', match }] for one line of visible text
//   creditProblems(text) the exact credit line of the kit must appear, on one line, in a NOTICE
//   quotedLines(kind, text)  the lines inside a QUOTATION of Shaka's own words (LEFTY F-19: a quotation stays verbatim, capital letters included): a Markdown blockquote (or an HTML <blockquote>) that opens with a quotation
//                       mark, closes with one and is signed `— Shaka …`; the signature itself is still judged. maskInlineQuotes(text): the same for a “curly-quoted” span on a line that names Shaka or "his words".
//                       Everything else — prose, a blockquote that is not a signed quotation, a quotation signed by nobody — is still judged: the exemption is for his words only.
// Allowed without a comment (they never match, by construction): identifiers — OSOFrames, osoframes/0.1, oso-… slugs, OSO_… environment names, window.OSOFrames — because `\bOSO\b` is
// case-sensitive and needs a word boundary on both sides; URLs and repository paths (github.com/Open-Source-Orchestra/…, oso-dao-meet); the lint regex in test code (tests are not scanned).
import { violation, decodeEntities } from './lint-core.mjs';

/** The credit line, exactly as the integration lead wrote it (the kit's own constant must equal this: the test holds both). */
export const CREDIT_LINE = 'Built on ʻOhana Sanctuary by Open Source Orchestra: Shaka Lei Kaumaka & the AI ʻohana (https://opensourceorchestra.org)';

const URLS = /(?:https?:\/\/|www\.)\S+/gi;
const blank = (s, re) => s.replace(re, (m) => ' '.repeat(m.length));
const SPELLING = /open[\s-]+source[\s-]+orchestra/gi;
const JOINED = /(?<![\w./@:-])OpenSourceOrchestra(?![\w./@:(-])/g;

/** Problems in one line of visible text: the bare abbreviation "OSO", a mis-spelled "Open source orchestra" / "Open-Source Orchestra", a joined "OpenSourceOrchestra". */
export function nameProblems(text) {
  const t = blank(text, URLS);
  const out = [];
  for (let m, re = /\bOSO\b/g; (m = re.exec(t));) out.push({ index: m.index, kind: 'abbreviation', match: m[0] });
  for (let m, re = new RegExp(SPELLING.source, 'gi'); (m = re.exec(t));) {
    const s = m[0];
    if (s === 'Open Source Orchestra') continue;
    const before = t[m.index - 1] || ''; const after = t[m.index + s.length] || '';
    if (!/\s/.test(s) && (/^[a-z-]+$/.test(s) || /^[A-Z][a-z]+(?:-[A-Z][a-z]+)+$/.test(s))) continue;           // a slug or the GitHub organisation "Open-Source-Orchestra/…": an identifier, not prose
    if (/[/@.]/.test(before) || /[/]/.test(after)) continue;                                                      // …/open-source-orchestra, @open-source-orchestra/x
    out.push({ index: m.index, kind: 'spelling', match: s });
  }
  for (let m, re = new RegExp(JOINED.source, 'g'); (m = re.exec(t));) out.push({ index: m.index, kind: 'joined', match: m[0] });
  return out.sort((a, b) => a.index - b.index);
}

/** The NOTICE must carry the credit line, unbroken, on one line. → [] or a list of problems. */
export function creditProblems(text) {
  if (typeof text !== 'string') return ['the file is missing'];
  if (text.split(/\r?\n/).some((l) => l.trim() === CREDIT_LINE)) return [];
  if (text.replace(/\s+/g, ' ').includes(CREDIT_LINE)) return ['the credit line is wrapped across lines'];
  return ['the credit line is missing: ' + CREDIT_LINE];
}

// ── quotations of Shaka's own words ────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
/** "…" or “…” then `— Shaka …` (the signature): the joined text of ONE block. The signature must not carry a name problem of its own. */
const SIGNED_QUOTATION = /^["“]([\s\S]*)["”]\s*[—–-]+\s*(Shaka\b[^"“”]{0,120})$/;
export function quotationOf(joined) {
  const m = SIGNED_QUOTATION.exec(String(joined).replace(/\s+/g, ' ').trim());
  return !!m && m[1].trim().length > 0 && nameProblems(m[2]).length === 0;
}
/** 1-based line numbers inside a signed quotation of Shaka's words, for a Markdown (`md`) or HTML (`html`) text. */
export function quotedLines(kind, text) {
  const out = new Set();
  if (kind === 'md') {
    const lines = text.split('\n');
    for (let i = 0; i < lines.length;) {
      if (!/^\s{0,3}>/.test(lines[i])) { i++; continue; }
      let j = i; while (j < lines.length && /^\s{0,3}>/.test(lines[j])) j++;
      if (quotationOf(lines.slice(i, j).map((l) => l.replace(/^\s{0,3}>\s?/, '')).join(' '))) for (let k = i; k < j; k++) out.add(k + 1);
      i = j;
    }
  } else if (kind === 'html') {
    for (const m of text.matchAll(/<blockquote\b[^>]*>([\s\S]*?)<\/blockquote\s*>/gi)) {
      if (!quotationOf(decodeEntities(m[1].replace(/<[^>]*>/g, ' ')))) continue;
      const a = text.slice(0, m.index).split('\n').length;
      for (let k = a; k < a + m[0].split('\n').length; k++) out.add(k);
    }
  }
  return out;
}
const INLINE_QUOTE = /“[^“”]{3,}”/g;
/** A line that names Shaka (or "his words") and holds “a curly-quoted span”: the span is his, verbatim, and is blanked before the line is judged. Any other line is returned unchanged. */
export function maskInlineQuotes(text) {
  if (!text.includes('“')) return text;
  const outside = text.replace(INLINE_QUOTE, ' ');
  if (!/\bShaka\b|\bhis (?:own )?words\b/i.test(outside)) return text;
  return text.replace(INLINE_QUOTE, (m) => ' '.repeat(m.length));
}

/** Lint visible lines. `quoted` = the Set of line numbers inside a signed quotation (quotedLines). → { violations: [{law:'L20',…}], excused } */
export function lintNames(rel, segments, { allow, rels = [rel], copies = [], quoted = null } = {}) {
  const violations = []; const excused = [];
  for (const { text: raw, line } of segments) {
    if (quoted && quoted.has(line)) continue;
    const text = maskInlineQuotes(raw);
    for (const p of nameProblems(text)) {
      const e = allow && allow.match(rels, text, 'L20');
      if (e) { excused.push({ rel, line, how: e.why, text }); continue; }
      const why = p.kind === 'abbreviation' ? 'the abbreviation "OSO" (write "Open Source Orchestra")' : p.kind === 'spelling' ? `"${p.match}" is not "Open Source Orchestra"` : `"${p.match}" is not "Open Source Orchestra"`;
      violations.push(violation('L20', rel, line, `${why} — ${text.length > 200 ? '…' + text.slice(Math.max(0, p.index - 70), p.index + 90) + '…' : text}`, { copies }));
    }
  }
  return { violations, excused };
}
