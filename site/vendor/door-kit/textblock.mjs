// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// Idempotent marker blocks for plain-text files (llms.txt, .gitignore, …). Same contract as the HTML patcher:
// `<!-- ohana:<piece>:start v0.1 -->` … `<!-- ohana:<piece>:end -->` (style 'html') or `# ohana:<piece>:start v0.1` … (style 'hash').
// PURE: no node:, no fs, no process.
import { MARK_VERSION } from './constants.mjs';

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function eolOf(text) {
  let crlf = 0; let lf = 0;
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) === 10) { if (i > 0 && text.charCodeAt(i - 1) === 13) crlf++; else lf++; }
  return crlf > lf ? '\r\n' : '\n';
}

function markers(style, piece, version) {
  const hash = style === 'hash';
  const startLine = hash ? '# ohana:' + piece + ':start ' + version : '<!-- ohana:' + piece + ':start ' + version + ' -->';
  const endLine = hash ? '# ohana:' + piece + ':end' : '<!-- ohana:' + piece + ':end -->';
  const startRe = new RegExp('^[ \\t]*' + (hash ? esc('# ohana:' + piece + ':start') + '(?: v[0-9][0-9.]*)?' : esc('<!-- ohana:' + piece + ':start') + '(?: v[0-9][0-9.]*)? -->') + '[ \\t]*\\r?$', 'gm');
  const endRe = new RegExp('^[ \\t]*' + esc(endLine) + '[ \\t]*\\r?$', 'gm');
  return { startLine, endLine, startRe, endRe };
}

/**
 * Insert or refresh a managed block. `lines` = the lines between the markers.
 * → { text, changed, status: 'patched'|'unchanged'|'refused', reason }
 */
export function patchTextBlock(text, { piece, lines, style = 'html', version = MARK_VERSION, remove = false }) {
  const src = typeof text === 'string' ? text : '';
  const eol = eolOf(src);
  const m = markers(style, piece, version);
  const starts = [...src.matchAll(m.startRe)];
  const ends = [...src.matchAll(m.endRe)];
  if (starts.length !== ends.length || starts.length > 1 || (starts.length === 1 && ends[0].index < starts[0].index)) {
    return { text: src, changed: false, status: 'refused', reason: 'markers-malformed' };
  }
  const block = [m.startLine, ...lines, m.endLine].join(eol);
  if (starts.length === 1) {
    const a = starts[0].index;
    let b = ends[0].index + ends[0][0].replace(/\r$/, '').length;
    if (remove) {
      const tail = /^\r?\n/.exec(src.slice(b));
      if (tail) b += tail[0].length;
      const next = src.slice(0, a) + src.slice(b);
      return { text: next, changed: next !== src, status: next === src ? 'unchanged' : 'patched', reason: null };
    }
    const next = src.slice(0, a) + block + src.slice(b);
    return { text: next, changed: next !== src, status: next === src ? 'unchanged' : 'patched', reason: null };
  }
  if (remove) return { text: src, changed: false, status: 'unchanged', reason: null };
  if (src === '') return { text: block + eol, changed: true, status: 'patched', reason: null };
  const sep = (src.endsWith('\n') ? '' : eol) + eol; // a blank line between the owner's text and our block
  return { text: src + sep + block + eol, changed: true, status: 'patched', reason: null };
}
