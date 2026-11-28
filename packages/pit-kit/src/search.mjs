// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
//
// search — the static search index of a pit (PIT layer L4: "catalog + search index").
// Titles and notes of every public item are searchable; the WORDS SPOKEN in a recording (its transcript cues) are
// indexed only for an item that canPublish() — so searching can never reveal what a not-yet-consented recording says.
import { canPublish } from './consent.mjs';
import { joinItems } from './model.mjs';
import { parseVtt } from '../../../templates/theater/js/karaoke.js';

const MAX_CUES = 20000;
const MAX_TERMS = 60000;
// words are letters and digits; accents and the ʻokina/apostrophes do not split a word ("ʻŌlelo" and "olelo" are one word)
const IGNORABLE = new RegExp("[\\u02BB\\u2018\\u2019']", 'g');
export const tokenize = (s) => [...new Set(String(s ?? '').normalize('NFKD').replace(/\p{M}/gu, '').replace(IGNORABLE, '').toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length >= 2 && w.length <= 40))];

/** buildSearchIndex(state, readText) — readText(relPath) → string | null (the plan-aware reader of the build) */
export async function buildSearchIndex(state, readText) {
  const items = joinItems(state).filter((i) => i.state !== 'revoked').sort((a, b) => a.number - b.number);
  const docs = []; const cues = []; const terms = new Map();
  const add = (word, kind, idx) => { let t = terms.get(word); if (!t) { if (terms.size >= MAX_TERMS) return; t = { d: new Set(), c: new Set() }; terms.set(word, t); } t[kind].add(idx); };
  for (const it of items) {
    const di = docs.length;
    const surface = it.kind === 'track' ? state.scaffold.dirs.radio : state.scaffold.dirs.theater;
    docs.push({ id: it.id, title: it.title, state: it.state, kind: it.kind, href: `${surface}/${it.kind === 'track' ? '' : `?channel=${it.id}`}` });
    for (const w of tokenize([it.title, it.subtitle, it.lede, it.artist, ...(it.speakers || [])].filter(Boolean).join(' '))) add(w, 'd', di);
    if (!canPublish(it) || !it.media?.captions || /^https?:/.test(it.media.captions)) continue;
    const txt = await readText(it.media.captions);
    if (!txt) continue;
    for (const cue of parseVtt(txt)) {
      if (cues.length >= MAX_CUES) break;
      const ci = cues.length;
      cues.push([di, Math.round(cue.start * 10) / 10, cue.text]);
      for (const w of tokenize(`${cue.speaker} ${cue.text}`)) add(w, 'c', ci);
    }
  }
  const sorted = [...terms.keys()].sort();
  const out = { spec: 'pit-search-index/0.2', docs, cues, terms: Object.fromEntries(sorted.map((w) => { const t = terms.get(w); const o = {}; if (t.d.size) o.d = [...t.d].sort((a, b) => a - b); if (t.c.size) o.c = [...t.c].sort((a, b) => a - b); return [w, o]; })) };
  return out;
}

const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
/** searchIndex(index, "words to find") → [{ type:'doc'|'cue', id, title, t?, text?, href }] — every word must match (AND) */
export function searchIndex(index, query, { limit = 20 } = {}) {
  const words = tokenize(query);
  if (!words.length || !index || !Array.isArray(index.docs) || typeof index.terms !== 'object') return [];
  const sets = (kind) => words.map((w) => (has(index.terms, w) && Array.isArray(index.terms[w][kind]) ? new Set(index.terms[w][kind]) : new Set()));
  const meet = (ss) => [...ss[0]].filter((x) => ss.every((s) => s.has(x)));
  const res = [];
  for (const di of meet(sets('d'))) { const d = index.docs[di]; if (d) res.push({ type: 'doc', id: d.id, title: d.title, state: d.state, href: d.href }); }
  for (const ci of meet(sets('c'))) { const c = index.cues[ci]; const d = c && index.docs[c[0]]; if (d) res.push({ type: 'cue', id: d.id, title: d.title, t: c[1], text: c[2], href: `${d.href}${d.href.includes('?') ? '&' : '?'}t=${Math.floor(c[1])}` }); }
  return res.slice(0, limit);
}
