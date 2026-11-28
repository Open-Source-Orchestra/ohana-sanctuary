// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
//
// karaoke.js — the transcript brain of the theater. Pure functions, no DOM, no network: the page imports it,
// and pit-kit's tests (and its search index) import the very same file in Node.
//
// Distilled from the architecture of the reference theater (oso-dao-meet · js/theater.js · GPL-3.0-or-later):
// cues from WebVTT, optional word timing, binary-search sync, tap-to-seek, deep links `?channel=<id>&t=<seconds>`.
// Written fresh for this kit; see SOURCES.md.

const MAX_CUES = 20000;
const MAX_WORDS = 200000;
const MAX_TEXT = 2000;

/** "12" · "12.5" · "1:30" · "1:02:03.5" · "1m30s" · "1h2m3s" → seconds, or NaN. Bounded to < 100 hours. */
export function parseTime(input) {
  const s = String(input ?? '').trim();
  if (!s) return NaN;
  let m;
  let out = NaN;
  if ((m = /^(\d{1,6})(?:\.(\d{1,3}))?$/.exec(s))) out = Number(m[1]) + (m[2] ? Number('0.' + m[2]) : 0);
  else if ((m = /^(?:(\d{1,3}):)?([0-5]?\d):([0-5]?\d)(?:[.,](\d{1,3}))?$/.exec(s))) out = (m[1] ? Number(m[1]) * 3600 : 0) + Number(m[2]) * 60 + Number(m[3]) + (m[4] ? Number('0.' + m[4]) : 0);
  else if ((m = /^(?:(\d{1,3})h)?(?:(\d{1,4})m)?(?:(\d{1,6}(?:\.\d{1,3})?)s?)?$/.exec(s)) && /[hms]/.test(s)) out = (m[1] ? Number(m[1]) * 3600 : 0) + (m[2] ? Number(m[2]) * 60 : 0) + (m[3] ? Number(m[3]) : 0);
  return Number.isFinite(out) && out >= 0 && out < 360000 ? out : NaN;
}

/** m:ss or h:mm:ss */
export function clock(seconds) {
  const t = Math.max(0, Math.floor(Number(seconds) || 0));
  const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), s = t % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`;
}

const ENT = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&nbsp;': ' ', '&quot;': '"', '&#39;': "'" };
const decode = (s) => s.replace(/&(?:amp|lt|gt|nbsp|quot|#39);/g, (e) => ENT[e]);

/**
 * Drop every `<…>`: a "<" opens a tag that runs to the next ">", and a "<" with no ">" after it stays text. Exactly what
 * `s.replace(/<[^>]*>/g, sep)` does — in ONE pass. That pattern reads the rest of the cue again for every unclosed "<", so a
 * caption file of 100 kB of them froze the tab for 7 seconds and 256 kB for about a minute.
 */
export function stripTags(s, sep = '') {
  let out = '', from = 0;
  for (;;) {
    const lt = s.indexOf('<', from);
    if (lt < 0) break;
    const gt = s.indexOf('>', lt + 1);
    if (gt < 0) break; // no ">" anywhere after this point, so nothing after it can be a tag either
    out += s.slice(from, lt) + sep;
    from = gt + 1;
  }
  return out + s.slice(from);
}

const WS = /\s/;
/**
 * The speaker of a cue: the name in the earliest well-formed voice tag, `<v Name>` or `<v.class.class Name>` — or ''.
 * A scan, not the pattern /<v(?:\.[^\s>]+)*\s+([^>]+)>/: with `.` inside the class set that pattern may cut a run like `.a.a.a…` into
 * groups in every possible way before it gives up, so a 62-character cue froze the tab for good. Here each character is read a
 * bounded number of times: the closing ">" and the end of a class run are each looked for once and reused by the candidates after.
 */
function voiceOf(body) {
  let gt = -1;                  // the nearest ">" after the candidate; it only moves right
  let stop = -1, stopFrom = 0;  // the nearest whitespace (or gt) at or after stopFrom: candidates inside a run already measured reuse it
  for (let at = body.indexOf('<v'); at >= 0; at = body.indexOf('<v', at + 1)) {
    const from = at + 2;
    if (gt < from) { gt = body.indexOf('>', from); if (gt < 0) return ''; }
    let i = from;
    if (body[from] === '.') { // classes: a "." and at least one more character, up to the next whitespace
      if (!(stop >= from && stopFrom <= from)) { let j = from; while (j < gt && !WS.test(body[j])) j++; stop = j; stopFrom = from; }
      i = stop;
      if (i - from < 2) continue;
    }
    // whitespace, then at least one character of name before the ">"
    if (i < gt && gt - i >= 2 && WS.test(body[i])) return decode(body.slice(i, gt).trim()).slice(0, 120);
  }
  return '';
}

/**
 * WebVTT → cues [{ start, end, speaker, text }] sorted by start. Not a VTT file ⇒ []. Cue text is plain text:
 * voice tags (<v Name>) become `speaker`, every other tag is dropped, entities are decoded. Nothing here is ever HTML.
 */
export function parseVtt(raw) {
  if (typeof raw !== 'string') return [];
  const text = raw.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  if (!/^WEBVTT(?:[ \t].*)?(?:\n|$)/.test(text)) return [];
  const blocks = text.split(/\n{2,}/).slice(1);
  const cues = [];
  const stamp = (str) => parseTime(str.trim());
  for (const block of blocks) {
    const lines = block.split('\n');
    if (/^(?:NOTE|STYLE|REGION)(?:\s|$)/.test(lines[0])) continue;
    const ti = lines.findIndex((l) => l.includes('-->'));
    if (ti < 0 || ti > 1) continue;
    const m = /^\s*(\S+)\s+-->\s+(\S+)/.exec(lines[ti]);
    if (!m) continue;
    const start = stamp(m[1]), end = stamp(m[2]);
    if (!Number.isFinite(start) || !Number.isFinite(end)) continue;
    let body = lines.slice(ti + 1).join(' ');
    const speaker = voiceOf(body);
    body = decode(stripTags(body)).replace(/\s+/g, ' ').trim().slice(0, MAX_TEXT);
    if (!body) continue;
    cues.push({ start, end: Math.max(end, start), speaker, text: body });
    if (cues.length >= MAX_CUES) break;
  }
  return cues.sort((a, b) => a.start - b.start);
}

/** word timing JSON → [{ w, s, e }] sorted by s. Accepts { words:[…] } or a bare array. Anything malformed ⇒ []. */
export function parseWords(json) {
  const arr = Array.isArray(json) ? json : Array.isArray(json?.words) ? json.words : null;
  if (!arr) return [];
  const out = [];
  for (const x of arr) {
    if (!x || typeof x !== 'object') return []; // one bad entry spoils the file: fail closed rather than guess
    const w = typeof x.w === 'string' ? x.w : typeof x.word === 'string' ? x.word : null;
    const s = Number(x.s ?? x.start), e = Number(x.e ?? x.end);
    if (w === null || !Number.isFinite(s) || !Number.isFinite(e) || s < 0 || e < s) return [];
    out.push({ w: w.slice(0, 80), s, e });
    if (out.length >= MAX_WORDS) break;
  }
  return out.sort((a, b) => a.s - b.s);
}

/** give each cue the words that start inside it (two-pointer pass; words outside every cue are dropped) */
export function attachWords(cues, words) {
  if (!words.length) return cues.map((c) => ({ ...c, words: [] }));
  let j = 0;
  return cues.map((cue, i) => {
    const hi = i + 1 < cues.length ? Math.min(cue.end + 0.05, cues[i + 1].start - 0.0001) : cue.end + 0.05;
    const mine = [];
    while (j < words.length && words[j].s < cue.start - 0.05) j++;
    let k = j;
    while (k < words.length && words[k].s <= Math.max(hi, cue.start)) { mine.push(words[k]); k++; }
    j = k;
    return { ...cue, words: mine };
  });
}

/** no captions, only word timing: group the words into readable cues (≤ maxWords words, ≤ maxSpan seconds each) */
export function cuesFromWords(words, { maxWords = 8, maxSpan = 5 } = {}) {
  const cues = []; let cur = null;
  for (const w of words) {
    if (!cur || cur.n >= maxWords || w.e - cur.start > maxSpan) { cur = { start: w.s, end: w.e, speaker: '', text: '', n: 0 }; cues.push(cur); }
    cur.text += (cur.n ? ' ' : '') + w.w; cur.end = Math.max(cur.end, w.e); cur.n++;
  }
  return cues.map(({ start, end, speaker, text }) => ({ start, end, speaker, text }));
}

/** index of the cue that is "now" at time t (last cue starting ≤ t), or -1 in silence (t well past its end, before the next one) */
export function findCue(cues, t, gap = 0.35) {
  let lo = 0, hi = cues.length - 1, found = -1;
  while (lo <= hi) { const mid = (lo + hi) >> 1; if (cues[mid].start <= t) { found = mid; lo = mid + 1; } else hi = mid - 1; }
  if (found >= 0 && t > cues[found].end + gap && (found + 1 >= cues.length || t < cues[found + 1].start)) return -1;
  return found;
}
/** index of the word being sung at t (last word starting ≤ t), or -1 before the opening word */
export function findWord(words, t) {
  let lo = 0, hi = words.length - 1, found = -1;
  while (lo <= hi) { const mid = (lo + hi) >> 1; if (words[mid].s <= t) { found = mid; lo = mid + 1; } else hi = mid - 1; }
  return found;
}
/** 0..1 progress through a cue */
export function cueProgress(cue, t) { return Math.min(1, Math.max(0, (t - cue.start) / Math.max(0.6, cue.end - cue.start))); }

const ID = /^[a-z0-9](?:[a-z0-9-]{0,60}[a-z0-9])?$/;
/** `?channel=<id>&t=<seconds>&hall=<id>` → { channel, t, hall } with every field validated (bad ⇒ null) */
export function parseDeepLink(search) {
  const p = new URLSearchParams(String(search ?? '').replace(/^[?#]/, ''));
  const id = (k) => { const v = p.get(k); return v && ID.test(v) ? v : null; };
  const t = p.has('t') ? parseTime(p.get('t')) : NaN;
  return { channel: id('channel'), hall: id('hall'), t: Number.isFinite(t) ? t : null };
}
