// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// A careful HTML scanner and an idempotent marker patcher. PURE: no node:, no fs, no process.
//
//   patchHtml(html, { piece, block })  → string   inject/refresh `<!-- ohana:<piece>:start v0.1 --> … :end -->` before the real </body>
//   patchHtmlDetailed(html, opts)      → { html, changed, status, reason }
//   status: 'patched' | 'unchanged' | 'removed' | 'unmanaged' (a hand-written frame tag is already there; left alone)
//         | 'skipped-fragment' (not a full page) | 'refused' (cannot be parsed safely: nothing changes)
//
// The scanner follows the HTML tokenizer only as far as it must to find the REAL closing tags: comments, CDATA, raw-text elements
// (script/style/textarea/title/xmp/iframe/noembed/noframes/noscript) and <template> content are skipped, so a "</body>" inside a
// script string, a comment or a template is never mistaken for the end of the page. Anything it cannot tokenize with certainty
// (unterminated comment/tag/script, <!-- … <script> double-escape, <plaintext>, <frameset>, malformed markers) is REFUSED.
import { MARK_VERSION } from './constants.mjs';

const RAW_TEXT = new Set(['script', 'style', 'textarea', 'title', 'xmp', 'iframe', 'noembed', 'noframes', 'noscript']);
const isWs = (c) => c === ' ' || c === '\t' || c === '\n' || c === '\r' || c === '\f';
const isAlpha = (c) => c !== undefined && ((c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z'));

/** Parse a start/end tag beginning at html[i] === '<'. Returns { name, attrs: [[name, value|null]], end } or null if unterminated. */
function parseTag(html, i, closing) {
  const n = html.length;
  let j = i + (closing ? 2 : 1);
  let k = j;
  while (k < n && !isWs(html[k]) && html[k] !== '/' && html[k] !== '>') k++;
  const name = html.slice(j, k).toLowerCase();
  j = k;
  const attrs = [];
  for (;;) {
    while (j < n && (isWs(html[j]) || html[j] === '/')) j++;
    if (j >= n) return null;
    if (html[j] === '>') return { name, attrs, end: j + 1 };
    const s = j;
    j++;
    while (j < n && !isWs(html[j]) && html[j] !== '/' && html[j] !== '>' && html[j] !== '=') j++;
    const an = html.slice(s, j).toLowerCase();
    while (j < n && isWs(html[j])) j++;
    let val = null;
    if (html[j] === '=') {
      j++;
      while (j < n && isWs(html[j])) j++;
      if (j >= n) return null;
      const q = html[j];
      if (q === '"' || q === "'") {
        const e = html.indexOf(q, j + 1);
        if (e < 0) return null;
        val = html.slice(j + 1, e);
        j = e + 1;
      } else {
        let e = j;
        while (e < n && !isWs(html[e]) && html[e] !== '>') e++;
        val = html.slice(j, e);
        j = e;
      }
    }
    attrs.push([an, val]);
  }
}

const CLOSE_RE = new Map();
function closeRe(name) {
  let r = CLOSE_RE.get(name);
  if (!r) { r = new RegExp('</' + name + '(?=[\\s/>]|$)', 'gi'); CLOSE_RE.set(name, r); }
  return r;
}

const MARKER_RE = /^\s*ohana:([a-z0-9-]+):(start|end)(?:\s+(v[0-9][0-9.]*))?\s*$/;

/**
 * Scan an HTML document.
 * → { ok, reason, bodyEnds:[{start,end}], htmlEnds:[{start,end}], bodyStart, htmlStart, doctype, frameset,
 *     scripts:[{start,end,src,attrs}], markers:[{piece,kind,version,start,end}], headOpen:{start,end}|null (the first <head> tag), metas:[{start,end,attrs}] }
 */
export function scanHtml(html) {
  const n = html.length;
  const res = { ok: true, reason: null, bodyEnds: [], htmlEnds: [], bodyStart: false, htmlStart: false, doctype: false, frameset: false, scripts: [], markers: [], headOpen: null, metas: [] };
  const fail = (reason) => { res.ok = false; res.reason = reason; return res; };
  let i = 0;
  let tpl = 0;
  let foreign = 0;   // depth of <svg>/<math> (foreign content): there `<![CDATA[` really is a CDATA section; in HTML content it is a bogus comment (DOOR-7)
  while (i < n) {
    const lt = html.indexOf('<', i);
    if (lt < 0) break;
    i = lt;
    const c1 = html[i + 1];
    if (c1 === '!') {
      if (html.startsWith('<!--', i)) {
        let end; let inner;
        if (html.startsWith('<!-->', i)) { end = i + 5; inner = ''; }
        else if (html.startsWith('<!--->', i)) { end = i + 6; inner = ''; }
        else {
          // the tokenizer ends a comment at "-->" OR at "--!>" (the "comment end bang" state), whichever comes first (DOOR-7)
          const e1 = html.indexOf('-->', i + 4); const e2 = html.indexOf('--!>', i + 4);
          const e = e1 < 0 ? e2 : e2 < 0 ? e1 : Math.min(e1, e2);
          if (e < 0) return fail('unterminated-comment');
          end = e + (e === e2 ? 4 : 3); inner = html.slice(i + 4, e);
        }
        const m = MARKER_RE.exec(inner);
        if (m) res.markers.push({ piece: m[1], kind: m[2], version: m[3] || null, start: i, end });
        i = end;
        continue;
      }
      if (foreign > 0 && html.startsWith('<![CDATA[', i)) {
        const e = html.indexOf(']]>', i + 9);
        if (e < 0) return fail('unterminated-cdata');
        i = e + 3;
        continue;
      }
      if (/^<!doctype/i.test(html.slice(i, i + 9))) res.doctype = true;
      const e = html.indexOf('>', i + 2);
      if (e < 0) return fail('unterminated-declaration');
      i = e + 1;
      continue;
    }
    if (c1 === '?') {
      const e = html.indexOf('>', i + 2);
      if (e < 0) return fail('unterminated-instruction');
      i = e + 1;
      continue;
    }
    if (c1 === '/') {
      if (!isAlpha(html[i + 2])) {
        // "</>" is ignored, "</ x>" is a bogus comment: both end at the next ">"
        const e = html.indexOf('>', i + 2);
        if (e < 0) return fail('unterminated-end-tag');
        i = e + 1;
        continue;
      }
      const t = parseTag(html, i, true);
      if (!t) return fail('unterminated-end-tag');
      if ((t.name === 'svg' || t.name === 'math') && foreign > 0) foreign--;
      if (t.name === 'template') { if (tpl > 0) tpl--; }
      else if (tpl === 0) {
        if (t.name === 'body') res.bodyEnds.push({ start: i, end: t.end });
        else if (t.name === 'html') res.htmlEnds.push({ start: i, end: t.end });
      }
      i = t.end;
      continue;
    }
    if (isAlpha(c1)) {
      const t = parseTag(html, i, false);
      if (!t) return fail('unterminated-tag');
      const name = t.name;
      if ((name === 'svg' || name === 'math') && html[t.end - 2] !== '/') foreign++;
      if (name === 'head' && tpl === 0 && !res.headOpen) res.headOpen = { start: i, end: t.end };
      if (name === 'meta' && tpl === 0) res.metas.push({ start: i, end: t.end, attrs: t.attrs });
      if (name === 'html') res.htmlStart = true;
      else if (name === 'body' && tpl === 0) res.bodyStart = true;
      else if (name === 'frameset') res.frameset = true;
      else if (name === 'plaintext') return fail('plaintext');
      else if (name === 'template') tpl++;
      if (name === 'script') {
        const srcAttr = t.attrs.find((a) => a[0] === 'src');
        res.scripts.push({ start: i, end: t.end, src: srcAttr ? srcAttr[1] : null, attrs: t.attrs, inTemplate: tpl > 0 });
      }
      if (RAW_TEXT.has(name)) {
        const rx = closeRe(name);
        rx.lastIndex = t.end;
        const mm = rx.exec(html);
        if (!mm) return fail('unterminated-' + name);
        const close = mm.index;
        if (name === 'script') {
          const body = html.slice(t.end, close);
          const d = body.indexOf('<!--');
          if (d >= 0 && /<script[\s/>]/i.test(body.slice(d))) return fail('script-double-escaped');
        }
        const e = html.indexOf('>', close + 2 + name.length);
        if (e < 0) return fail('unterminated-' + name);
        i = e + 1;
        continue;
      }
      i = t.end;
      continue;
    }
    i += 1; // a lone "<" is text
  }
  return res;
}

function detectEol(html) {
  let crlf = 0; let lf = 0;
  for (let i = 0; i < html.length; i++) {
    if (html.charCodeAt(i) === 10) { if (i > 0 && html.charCodeAt(i - 1) === 13) crlf++; else lf++; }
  }
  return crlf > lf ? '\r\n' : '\n';
}

export const startMarker = (piece, version = MARK_VERSION) => '<!-- ohana:' + piece + ':start ' + version + ' -->';
export const endMarker = (piece) => '<!-- ohana:' + piece + ':end -->';

function isFrameScript(s) {
  const src = (s.src || '').split(/[?#]/)[0];
  const base = src.slice(src.lastIndexOf('/') + 1).toLowerCase();
  if (base === 'frames.js' || base === 'frames.min.js') return true;
  return s.attrs.some((a) => a[0] === 'data-frame' || a[0] === 'data-door');
}

function countFrameTags(scan, piece) {
  const mine = scan.markers.filter((m) => m.piece === piece);
  const starts = mine.filter((m) => m.kind === 'start'); const ends = mine.filter((m) => m.kind === 'end');
  const malformed = starts.length !== ends.length || starts.length > 1 || (starts.length === 1 && ends[0].start < starts[0].end);
  const st = starts[0]; const en = ends[0];
  let managed = 0; let unmanaged = 0;
  for (const s of scan.scripts) {
    if (s.inTemplate || !isFrameScript(s)) continue;
    if (st && en && s.start > st.start && s.start < en.end) managed++; else unmanaged++;
  }
  return { ok: true, managed, unmanaged, total: managed + unmanaged, malformed };
}

/** How many frame <script> tags does this page carry? → { ok, managed, unmanaged, total, malformed } (managed = inside our markers; malformed = orphan/duplicate markers). */
export function findFrameTags(html, piece = 'frame') {
  const scan = scanHtml(html);
  if (!scan.ok) return { ok: false, reason: scan.reason, managed: 0, unmanaged: 0, total: 0 };
  return countFrameTags(scan, piece);
}

const isCspMeta = (m) => m.attrs.some((a) => a[0] === 'http-equiv' && String(a[1] || '').trim().toLowerCase() === 'content-security-policy');
const isCharsetMeta = (m) => m.attrs.some((a) => a[0] === 'charset' || (a[0] === 'http-equiv' && String(a[1] || '').trim().toLowerCase() === 'content-type'));

/**
 * A block that belongs in <head> (the Content-Security-Policy <meta> only counts there, and only for what comes after it): right after the page's own <meta charset> when it
 * leads the head (the charset must stay in the first 1024 bytes), else right after <head>. A page that already has a Content-Security-Policy of its own is `unmanaged` (the kit never
 * adds a second one — two policies intersect), and a page with no <head> tag is `skipped-no-head`. The block sits on its own lines when the anchor ends its line, inline otherwise,
 * so removing it restores the page byte for byte.
 */
function insertInHead(html, scan, piece, version, block, eol, lineStartOf, out) {
  if (!scan.headOpen) return out('skipped-no-head');
  if (scan.metas.some(isCspMeta)) return out('unmanaged');
  const charset = scan.metas.find((m) => m.start >= scan.headOpen.end && isCharsetMeta(m));
  const anchor = charset ? charset.end : scan.headOpen.end;
  const lines = String(block).split(/\r?\n/);
  const rest = html.slice(anchor);
  const ownLine = /^[ \t]*\r?\n/.test(rest) || rest === '';
  let next;
  if (ownLine) {
    // the indent of the line the anchor sits on (a <head> line indents its children by two more)
    const ls = lineStartOf(charset ? charset.start : scan.headOpen.start);
    const lead = /^[ \t]*/.exec(html.slice(ls))[0];
    const indent = charset ? lead : lead + '  ';
    next = html.slice(0, anchor) + eol + [startMarker(piece, version), ...lines, endMarker(piece)].map((l) => indent + l).join(eol) + html.slice(anchor);
  } else {
    next = html.slice(0, anchor) + [startMarker(piece, version), ...lines, endMarker(piece)].join(eol) + html.slice(anchor);   // (the same layout a refresh writes: the markers sit mid-line, the block's own lines are separate)
  }
  return out('patched', next);
}

/**
 * Patch (or remove) one marked block in an HTML page.
 * opts: { piece = 'frame', block: string (the tag; may hold several lines), version, remove = false }
 */
export function patchHtmlDetailed(html, opts = {}) {
  const piece = opts.piece || 'frame';
  const version = opts.version || MARK_VERSION;
  const remove = !!opts.remove;
  const out = (status, newHtml, reason) => ({ status, html: newHtml === undefined ? html : newHtml, changed: newHtml !== undefined && newHtml !== html, reason: reason || null });
  if (typeof html !== 'string') return out('refused', undefined, 'not-text');

  const scan = scanHtml(html);
  if (!scan.ok) return out('refused', undefined, scan.reason);
  if (scan.frameset) return out('refused', undefined, 'frameset');

  const mine = scan.markers.filter((m) => m.piece === piece);
  const starts = mine.filter((m) => m.kind === 'start');
  const ends = mine.filter((m) => m.kind === 'end');
  if (starts.length !== ends.length || starts.length > 1 || (starts.length === 1 && ends[0].start < starts[0].end)) return out('refused', undefined, 'markers-malformed');

  const eol = detectEol(html);
  const lineStartOf = (idx) => { const k = html.lastIndexOf('\n', idx - 1); return k < 0 ? 0 : k + 1; };

  if (starts.length === 1) {
    const a = starts[0].start; const b = ends[0].end;
    // DOOR-14: the kit replaces (or removes) only a block that IS the frame tag. Anything else between the markers is the owner's — never silently dropped.
    if (piece === 'frame' && !/^\s*<script\b[^<>]*\bdata-frame\b[^<>]*>\s*<\/script>\s*$/i.test(html.slice(starts[0].end, ends[0].start))) return out('refused', undefined, 'markers-foreign');
    const ls = lineStartOf(a);
    const pre = html.slice(ls, a);
    const ownLine = /^[ \t]*$/.test(pre);
    if (remove) {
      let from = a; let to = b;
      if (ownLine) from = ls;
      const tail = /^[ \t]*(\r?\n)/.exec(html.slice(to));
      if (ownLine && tail) to += tail[0].length;
      return out('removed', html.slice(0, from) + html.slice(to));
    }
    const indent = ownLine ? pre : '';
    const lines = String(opts.block).split(/\r?\n/);
    const body = lines.map((l) => indent + l).join(eol);
    const fresh = startMarker(piece, version) + eol + body + eol + indent + endMarker(piece);
    const next = html.slice(0, a) + fresh + html.slice(b);
    return out(next === html ? 'unchanged' : 'patched', next);
  }

  // no markers of ours yet
  if (remove) return out('unchanged');
  if (opts.where === 'head') return insertInHead(html, scan, piece, version, opts.block, eol, lineStartOf, out);
  if (piece === 'frame' && countFrameTags(scan, piece).unmanaged > 0) return out('unmanaged');

  const isPage = scan.htmlStart || scan.bodyStart || scan.doctype || scan.bodyEnds.length > 0 || scan.htmlEnds.length > 0;
  if (!isPage) return out('skipped-fragment');

  const lines = String(opts.block).split(/\r?\n/);
  let next;
  const target = scan.bodyEnds.length ? scan.bodyEnds[scan.bodyEnds.length - 1].start : scan.htmlEnds.length ? scan.htmlEnds[scan.htmlEnds.length - 1].start : -1;
  if (target >= 0) {
    const ls = lineStartOf(target);
    const pre = html.slice(ls, target);
    if (/^[ \t]*$/.test(pre)) {
      const text = [startMarker(piece, version), ...lines, endMarker(piece)].map((l) => pre + l).join(eol) + eol;
      next = html.slice(0, ls) + text + html.slice(ls);
    } else {
      // </body> shares its line with other content (minified page): the block sits right before it, so removing it restores the page exactly
      const text = [startMarker(piece, version), ...lines, endMarker(piece)].join(eol);
      next = html.slice(0, target) + text + html.slice(target);
    }
  } else {
    const lead = html === '' || html.endsWith('\n') ? '' : eol;
    next = html + lead + [startMarker(piece, version), ...lines, endMarker(piece)].join(eol) + eol;
  }
  return out('patched', next);
}

/** Pure-string convenience for callers that only want the page back. Throws an Error with .code when the page is refused. */
export function patchHtml(html, opts = {}) {
  const r = patchHtmlDetailed(html, opts);
  if (r.status === 'refused') { const e = new Error('cannot patch this page safely: ' + r.reason); e.code = r.reason; throw e; }
  return r.html;
}

export function unpatchHtml(html, piece = 'frame') {
  return patchHtmlDetailed(html, { piece, remove: true }).html;
}

export function hasMarkers(html, piece = 'frame') {
  const scan = scanHtml(html);
  return scan.ok && scan.markers.some((m) => m.piece === piece && m.kind === 'start');
}

/** The text between a piece's markers — null when the page has none (or they are malformed, or the page cannot be parsed safely). */
export function readMarkerBlock(html, piece = 'frame') {
  const scan = scanHtml(html);
  if (!scan.ok) return null;
  const mine = scan.markers.filter((m) => m.piece === piece);
  const starts = mine.filter((m) => m.kind === 'start'); const ends = mine.filter((m) => m.kind === 'end');
  if (starts.length !== 1 || ends.length !== 1 || ends[0].start < starts[0].end) return null;
  return html.slice(starts[0].end, ends[0].start);
}

/** The frame <script> tag the kit writes (one line). */
export function frameTag({ src, dataset, integrity }) {
  const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
  // a pinned CDN copy carries its Subresource Integrity hash (DOOR-6): the browser refuses the file if a single byte differs
  const sri = integrity ? ' integrity="' + esc(integrity) + '" crossorigin="anonymous"' : '';
  return '<script src="' + esc(src) + '"' + sri + ' data-frame="' + esc(dataset) + '" defer></script>';
}
