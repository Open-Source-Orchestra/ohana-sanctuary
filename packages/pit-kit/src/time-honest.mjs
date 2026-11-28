// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
//
// time-honest — "No door may promise a past." (PIT Standard V2 §2.2)
// Any future-dated block (a hangout, a call, a show, a deadline) must carry <time datetime="…"> and be RETIRED the moment
// it is past: rewritten in past tense, with links to what happened and a way to join the next one.
// This scanner finds the blocks that were not retired: HTML and JSON files whose forward-looking block carries a date
// that has already gone by. It reads files only; it fixes nothing (retiring a block is a human, written act).
import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { walk } from './fsx.mjs';
import { stripTags } from '../../../templates/theater/js/karaoke.js';

const DAY = 86400000;
const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr']);
const RAW = new Set(['script', 'style', 'textarea', 'title']);
const BLOCK_TAGS = new Set(['p', 'li', 'td', 'dd', 'dt', 'blockquote', 'figcaption', 'div', 'span', 'tr']);
const SECTION_TAGS = new Set(['section', 'article', 'li', 'tr', 'details', 'aside', 'main', 'form', 'dl', 'table']);
const UPCOMING_STATUS = new Set(['upcoming', 'scheduled', 'announced', 'open', 'registration-open', 'planned', 'soon', 'tentative']);
const DATE_KEYS = ['when', 'at', 'date', 'datetime', 'start', 'starts', 'startsAt', 'start_at', 'startDate', 'begins', 'deadline', 'end', 'ends', 'endDate', 'until'];
const FUTURE_RE = /\b(?:will|going to|upcoming|coming up|join us|joining us|rsvp|register(?:ing)?|sign up|save the date|doors open|starts?|begins?|kicks? off|next (?:hangout|call|meeting|show|session|event|stream|gathering)|tickets?|deadline|apply by|tomorrow|tonight|this (?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|week|weekend))\b/i;
const PAST_RE = /\b(?:looked back|we looked|took place|was held|were held|happened|has ended|have ended|is over|has passed|recap|replay|in retrospect|became)\b/i;

/** the instant (ms) at which a date string is certainly over everywhere on Earth, or null if it cannot be read */
export function endOfWhen(str) {
  if (typeof str !== 'string') return null;
  let s = str.trim();
  if (s.includes('/') && /^\S+\/\S+$/.test(s)) s = s.split('/')[1]; // ISO interval: its end counts
  let m;
  if ((m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s))) { const t = Date.UTC(+m[1], +m[2] - 1, +m[3]); return Number.isNaN(t) ? null : t + DAY + 12 * 3600000; }
  if ((m = /^(\d{4})-(\d{2})$/.exec(s))) { const t = Date.UTC(+m[1], +m[2], 1); return Number.isNaN(t) ? null : t + 12 * 3600000; }
  if ((m = /^(\d{4})$/.exec(s))) return Date.UTC(+m[1] + 1, 0, 1) + 12 * 3600000;
  if ((m = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?)(Z|[+-]\d{2}:?\d{2})?$/.exec(s))) {
    const base = Date.parse(`${m[1]}T${m[2]}${m[3] ? (m[3] === 'Z' ? 'Z' : m[3].replace(/^([+-]\d{2})(\d{2})$/, '$1:$2')) : 'Z'}`);
    return Number.isNaN(base) ? null : base + (m[3] ? 0 : 12 * 3600000); // no zone given: assume the latest possible reading
  }
  return null;
}

// ── a small, forgiving HTML scanner ─────────────────────────────────────────────────────────────────────────
const TAG = /<(\/?)([a-zA-Z][a-zA-Z0-9-]*)((?:\s+[^\s"'<>/=]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>`]+))?)*)\s*(\/?)>/g;
const ATTR = /([^\s"'<>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
function parseAttrs(src) { const out = {}; let m; ATTR.lastIndex = 0; while ((m = ATTR.exec(src))) out[m[1].toLowerCase()] = m[2] ?? m[3] ?? m[4] ?? ''; return out; }
/** line numbers by binary search over the newline offsets, built once, when a finding needs it (counting from the top for every finding is quadratic on a page with thousands) */
function lineIndex(text) {
  let nl = null;
  return (offset) => {
    if (!nl) { nl = []; for (let i = text.indexOf('\n'); i >= 0; i = text.indexOf('\n', i + 1)) nl.push(i); }
    let lo = 0, hi = nl.length; // how many newlines lie before the offset
    while (lo < hi) { const mid = (lo + hi) >> 1; if (nl[mid] < offset) lo = mid + 1; else hi = mid; }
    return lo + 1;
  };
}
const plain = (html) => stripTags(html, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
/** blank out every <!-- … --> with spaces of the same length, so offsets stay stable; an unclosed one is left as it is */
function blankComments(html) {
  let out = '', from = 0;
  for (;;) {
    const a = html.indexOf('<!--', from);
    if (a < 0) break;
    const b = html.indexOf('-->', a + 4);
    if (b < 0) break; // no "-->" anywhere after this point: nothing after it can close either
    out += html.slice(from, a) + ' '.repeat(b + 3 - a);
    from = b + 3;
  }
  return out + html.slice(from);
}
const hasClass = (el, c) => (el.attrs.class || '').split(/\s+/).includes(c);

function parseHtml(html) {
  const stack = []; const times = []; const jsonld = []; const marked = [];
  const open = new Map(); // tag → how many of that tag are open: a closing tag nobody opened costs nothing (walking the stack for it was quadratic)
  // what an element needs to know about the ones above it is settled when it opens — no walk up the tree per element, however deep it stands
  const nodeOf = (tag, attrs, start) => {
    const parent = stack[stack.length - 1] || null;
    const retired = attrs['data-retired'] !== undefined || attrs['data-when'] === 'past' || hasClass({ attrs }, 'retired') || hasClass({ attrs }, 'looked-back');
    const upcoming = attrs['data-when'] === 'upcoming' || attrs['data-status'] === 'upcoming' || hasClass({ attrs }, 'upcoming');
    return { tag, attrs, start, end: null, parent, retired: retired || !!(parent && parent.retired), upcoming: upcoming || !!(parent && parent.upcoming),
      block: parent ? (BLOCK_TAGS.has(parent.tag) ? parent : parent.block) : null, section: parent ? (SECTION_TAGS.has(parent.tag) ? parent : parent.section) : null };
  };
  const clean = blankComments(html); // keeps offsets stable
  TAG.lastIndex = 0; let m;
  while ((m = TAG.exec(clean))) {
    const [full, slash, name0, attrSrc, selfc] = m; const tag = name0.toLowerCase();
    if (slash) { // close
      if (!open.get(tag)) continue;
      for (let i = stack.length - 1; i >= 0; i--) if (stack[i].tag === tag) { for (let j = stack.length - 1; j >= i; j--) { stack[j].end = m.index; open.set(stack[j].tag, open.get(stack[j].tag) - 1); } stack.length = i; break; }
      continue;
    }
    const attrs = parseAttrs(attrSrc);
    const el = nodeOf(tag, attrs, m.index);
    el.innerStart = m.index + full.length;
    if (RAW.has(tag) && !selfc) {
      const close = new RegExp(`</${tag}\\s*>`, 'i'); close.lastIndex = 0;
      const rest = clean.slice(TAG.lastIndex); const c = close.exec(rest);
      const inner = c ? rest.slice(0, c.index) : rest;
      if (tag === 'script' && /ld\+json/i.test(attrs.type || '')) jsonld.push({ text: html.slice(TAG.lastIndex, TAG.lastIndex + inner.length), offset: TAG.lastIndex });
      TAG.lastIndex += c ? c.index + c[0].length : rest.length; continue;
    }
    if (tag === 'time' && attrs.datetime !== undefined) times.push(el);
    if (attrs['data-when'] === 'upcoming' || attrs['data-status'] === 'upcoming' || hasClass({ attrs }, 'upcoming')) marked.push(el);
    if (!VOID.has(tag) && !selfc) { stack.push(el); open.set(tag, (open.get(tag) || 0) + 1); }
  }
  for (const el of stack) el.end = html.length;
  return { times, marked, jsonld };
}
// element end offsets are set while closing; elements still open end at the document end
const textOf = (html, el, max = 900) => plain(html.slice(el.innerStart ?? el.start, Math.min(el.end ?? html.length, (el.innerStart ?? el.start) + 6000))).slice(0, max);

/** scan one HTML text. `now` = a Date. Returns findings. */
export function scanHtml(html, { file = '(html)', now = new Date(), graceMs = 0 } = {}) {
  const out = []; const doc = parseHtml(html); const lineOf = lineIndex(html);
  const past = (when) => { const e = endOfWhen(when); return e !== null && now.getTime() > e + graceMs; };
  const seen = new Set();
  for (const t of doc.times) {
    if (!past(t.attrs.datetime)) continue;
    if (t.retired) continue; // the element or any element above it is retired
    const marked = t.upcoming; // the element or any element above it is marked upcoming
    const block = t.block; const section = t.section; // the nearest block / section above it
    const blockText = block ? textOf(html, block, 500) : ''; const sectionText = section ? textOf(html, section, 900) : blockText;
    let rule = null;
    if (marked) rule = 'upcoming-block-past';
    else if ((FUTURE_RE.test(blockText) || FUTURE_RE.test(sectionText)) && !PAST_RE.test(sectionText)) rule = 'future-tense-past-date';
    if (!rule) continue;
    const key = `${t.start}`; if (seen.has(key)) continue; seen.add(key);
    out.push({ file, line: lineOf(t.start), rule, datetime: t.attrs.datetime, excerpt: (blockText || sectionText).slice(0, 140), suggestion: 'Retire it: rewrite in past tense, link what happened (film, notes, transcript) and how to join the next one; mark the block data-retired.' });
  }
  for (const el of doc.marked) { // a block marked upcoming with its own date attribute and no <time>
    const when = el.attrs.datetime ?? el.attrs['data-datetime'];
    if (when === undefined || !past(when) || el.retired) continue;
    const key = `${el.start}`; if (seen.has(key)) continue; seen.add(key);
    out.push({ file, line: lineOf(el.start), rule: 'upcoming-block-past', datetime: when, excerpt: textOf(html, el, 140), suggestion: 'Retire it: rewrite in past tense and mark the block data-retired.' });
  }
  for (const j of doc.jsonld) {
    let data; try { data = JSON.parse(j.text); } catch { continue; }
    out.push(...scanJsonValue(data, { file, now, graceMs, line: lineOf(j.offset) }));
  }
  return out;
}

/** scan one parsed JSON value */
export function scanJsonValue(value, { file = '(json)', now = new Date(), graceMs = 0, line = null } = {}) {
  const out = []; const nowMs = now.getTime();
  const isPast = (w) => { const e = endOfWhen(w); return e !== null && nowMs > e + graceMs; };
  const walkJ = (v, path, depth) => {
    if (depth > 40 || v === null || typeof v !== 'object') return;
    if (Array.isArray(v)) { v.forEach((x, i) => walkJ(x, `${path}/${i}`, depth + 1)); return; }
    const status = typeof v.status === 'string' ? v.status.toLowerCase() : null;
    const upcoming = (status && UPCOMING_STATUS.has(status)) || v.upcoming === true;
    const isEvent = v['@type'] === 'Event' && !/EventCancelled|EventCompleted|EventPostponed/.test(String(v.eventStatus || ''));
    if (upcoming || isEvent) {
      const dates = [];
      for (const k of isEvent ? ['startDate', 'endDate'] : DATE_KEYS) { const x = v[k]; for (const w of Array.isArray(x) ? x : [x]) if (typeof w === 'string' && endOfWhen(w) !== null) dates.push([k, w]); }
      if (dates.length) {
        const latest = dates.reduce((a, b) => (endOfWhen(b[1]) > endOfWhen(a[1]) ? b : a));
        if (isPast(latest[1])) out.push({ file, line, jsonPath: path || '/', rule: isEvent ? 'event-past' : 'upcoming-json-past', datetime: latest[1], excerpt: String(v.title || v.name || v.id || '').slice(0, 140), suggestion: 'Retire it: set a past status, link what happened, and add the next one.' });
      }
    }
    for (const [k, x] of Object.entries(v)) walkJ(x, `${path}/${k}`, depth + 1);
  };
  walkJ(value, '', 0);
  return out;
}

/**
 * scanTimeHonest(root, { now, graceMs, paths, skipDirs }) → { ok, now, scanned, findings, skipped }
 * Looks at *.html / *.htm / *.json under `root` (default: the whole site), never into dot-folders, node_modules or media/.
 */
export async function scanTimeHonest(root, { now = new Date(), graceMs = 0, skipDirs = ['node_modules', '.git', 'media', 'vendor'], maxBytes = 2 * 1024 * 1024 } = {}) {
  const when = now instanceof Date ? now : new Date(now);
  if (Number.isNaN(when.getTime())) throw new Error('time-honest: `now` is not a valid time');
  const findings = []; const skipped = []; let scanned = 0;
  for (const rel of await walk(root, { skipDirs })) {
    if (!/\.(?:html?|json)$/i.test(rel)) continue;
    const abs = join(root, rel);
    const st = await stat(abs);
    if (st.size > maxBytes) { skipped.push({ file: rel, reason: 'larger than the scan limit' }); continue; }
    const text = await readFile(abs, 'utf8'); scanned++;
    if (/\.json$/i.test(rel)) {
      let data; try { data = JSON.parse(text); } catch { skipped.push({ file: rel, reason: 'not valid JSON' }); continue; }
      findings.push(...scanJsonValue(data, { file: rel, now: when, graceMs }));
    } else findings.push(...scanHtml(text, { file: rel, now: when, graceMs }));
  }
  findings.sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : (a.line ?? 0) - (b.line ?? 0)));
  return { ok: findings.length === 0, now: when.toISOString(), scanned, findings, skipped };
}
export const formatTimeFindings = (r) => r.findings.map((f) => `${f.file}${f.line ? ':' + f.line : ''}${f.jsonPath ? ' ' + f.jsonPath : ''}  ${f.rule}  datetime=${f.datetime}  “${f.excerpt}”`).join('\n');
