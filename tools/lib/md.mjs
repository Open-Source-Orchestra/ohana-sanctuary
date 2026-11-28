// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
//
// A tiny, zero-dependency Markdown → HTML renderer for the repo's OWN docs (docs/BLUEPRINT.md, spec/*.md), used only at build time by
// tools/build-site.mjs. It understands exactly the Markdown those documents use: ATX headings, paragraphs, bullet/numbered lists (one nesting
// level by indentation), block quotes, fenced code, pipe tables, horizontal rules, **bold**, *italic*, `code`, [links](url).
// Everything is HTML-escaped first; there is no raw-HTML passthrough, so a document can never inject markup or script.
// Links: https:// and mailto: stay as they are (rel=noopener), `#anchor` stays, links to other docs are rewritten through `linkMap`,
// every other relative link (repo paths that are not on this site) is shown as plain code, never as a dead link.

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ESC[c]);

export const slugOf = (text) =>
  String(text)
    .toLowerCase()
    .replace(/`/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '') || 'section';

/** inline: code spans first (protected), then links, bold, italic. */
export function inline(src, { linkMap = {} } = {}) {
  const stash = [];
  const hold = (html) => { stash.push(html); return `\u0000${stash.length - 1}\u0000`; };
  let s = String(src);
  // code spans (double-backtick first so `` a`b `` works)
  s = s.replace(/``([^`]+?)``|`([^`\n]+?)`/g, (_m, a, b) => hold(`<code>${esc(a ?? b)}</code>`));
  // links [text](url)
  s = s.replace(/\[([^\]\n]+)\]\(([^)\s]+)\)/g, (_m, text, url) => {
    const inner = finish(text, stash);
    if (/^https:\/\//i.test(url) || /^mailto:/i.test(url)) return hold(`<a href="${esc(url)}" rel="noopener noreferrer">${inner}</a>`);
    if (url.startsWith('#')) return hold(`<a href="${esc(url)}">${inner}</a>`);
    const clean = url.split('#')[0];
    const hash = url.includes('#') ? url.slice(url.indexOf('#')) : '';
    const mapped = linkMap[clean] ?? linkMap[clean.replace(/^(?:\.\.?\/)+/, '')];
    if (mapped) return hold(`<a href="${esc(mapped + hash)}">${inner}</a>`);
    return hold(`<span class="nolink" title="a file in the repository; not part of this preview">${inner}</span>`);
  });
  return finish(s, stash);
}
function finish(s, stash) {
  let out = esc(s.replace(/\u0000(\d+)\u0000/g, '\u0001$1\u0001'));
  out = out.replace(/\*\*([^*\n]+?)\*\*/g, '<strong>$1</strong>');
  out = out.replace(/(^|[^*\w])\*([^*\n]+?)\*(?![*\w])/g, '$1<em>$2</em>');
  out = out.replace(/(^|[^\w])_([^_\n]+?)_(?![\w])/g, '$1<em>$2</em>');
  // restore stashed HTML (indices were protected from esc() by the \u0001 markers)
  return out.replace(/\u0001(\d+)\u0001/g, (_m, i) => stash[Number(i)]);
}

const isTableSep = (l) => /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(l) && l.includes('-');
const splitRow = (l) => {
  const t = l.trim().replace(/^\|/, '').replace(/\|$/, '');
  const cells = [];
  let cur = '';
  let inCode = false;
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (c === '`') inCode = !inCode;
    if (c === '\\' && t[i + 1] === '|') { cur += '|'; i++; continue; }
    if (c === '|' && !inCode) { cells.push(cur.trim()); cur = ''; continue; }
    cur += c;
  }
  cells.push(cur.trim());
  return cells;
};

/** @returns {{ html: string, headings: {level:number,text:string,id:string}[], title: string|null }} */
export function render(md, opts = {}) {
  const lines = String(md).replace(/\r\n?/g, '\n').split('\n');
  const out = [];
  const headings = [];
  const used = new Set();
  const uniq = (id) => { let x = id; let n = 2; while (used.has(x)) x = `${id}-${n++}`; used.add(x); return x; };
  const I = (t) => inline(t, opts);
  let i = 0;

  const para = [];
  const flushPara = () => { if (para.length) { out.push(`<p>${I(para.join(' '))}</p>`); para.length = 0; } };

  while (i < lines.length) {
    const line = lines[i];
    // HTML comments on their own line (SPDX headers) are dropped
    if (/^\s*<!--.*-->\s*$/.test(line)) { i++; continue; }
    // fenced code
    const fence = /^(\s*)(```+|~~~+)\s*([\w+-]*)\s*$/.exec(line);
    if (fence) {
      flushPara();
      const buf = [];
      i++;
      while (i < lines.length && !new RegExp(`^\\s*${fence[2][0]}{${fence[2].length},}\\s*$`).test(lines[i])) { buf.push(lines[i].startsWith(fence[1]) ? lines[i].slice(fence[1].length) : lines[i]); i++; }
      i++;
      out.push(`<pre class="code" tabindex="0"><code${fence[3] ? ` class="lang-${esc(fence[3])}"` : ''}>${esc(buf.join('\n'))}</code></pre>`);
      continue;
    }
    // heading
    const h = /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line);
    if (h) {
      flushPara();
      const level = h[1].length;
      const text = h[2];
      const plain = text.replace(/[`*_]/g, '');
      const id = uniq(slugOf(plain));
      headings.push({ level, text: plain, id });
      out.push(`<h${level} id="${id}">${I(text)}</h${level}>`);
      i++;
      continue;
    }
    // hr
    if (/^\s*(?:---+|\*\*\*+|___+)\s*$/.test(line)) { flushPara(); out.push('<hr>'); i++; continue; }
    // table
    if (line.includes('|') && i + 1 < lines.length && isTableSep(lines[i + 1])) {
      flushPara();
      const head = splitRow(line);
      i += 2;
      const rows = [];
      while (i < lines.length && lines[i].includes('|') && lines[i].trim() !== '') { rows.push(splitRow(lines[i])); i++; }
      out.push(`<div class="table-wrap" tabindex="0"><table><thead><tr>${head.map((c) => `<th scope="col">${I(c)}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${head.map((_c, k) => `<td>${I(r[k] ?? '')}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`);
      continue;
    }
    // block quote
    if (/^\s*>/.test(line)) {
      flushPara();
      const buf = [];
      while (i < lines.length && /^\s*>/.test(lines[i])) { buf.push(lines[i].replace(/^\s*>\s?/, '')); i++; }
      out.push(`<blockquote>${render(buf.join('\n'), opts).html}</blockquote>`);
      continue;
    }
    // lists
    const li = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/.exec(line);
    if (li) {
      flushPara();
      const base = li[1].length;
      const ordered = /\d/.test(li[2]);
      const items = [];
      while (i < lines.length) {
        const m = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/.exec(lines[i]);
        if (m && m[1].length === base) { items.push({ text: [m[3]], sub: [] }); i++; continue; }
        if (m && m[1].length > base && items.length) { items[items.length - 1].sub.push(lines[i].slice(base)); i++; continue; }
        if (lines[i].trim() === '' ) {
          // a blank line ends the list unless the next non-blank line continues it
          let j = i + 1;
          while (j < lines.length && lines[j].trim() === '') j++;
          const n = j < lines.length ? /^(\s*)([-*+]|\d+[.)])\s+/.exec(lines[j]) : null;
          if (n && n[1].length >= base) { i = j; continue; }
          break;
        }
        if (/^\s+\S/.test(lines[i]) && items.length) {
          // continuation of the item text (indented), or of a sub-block
          if (items[items.length - 1].sub.length) items[items.length - 1].sub.push(lines[i].slice(base)); else items[items.length - 1].text.push(lines[i].trim());
          i++;
          continue;
        }
        break;
      }
      const tag = ordered ? 'ol' : 'ul';
      out.push(`<${tag}>${items.map((it) => `<li>${I(it.text.join(' '))}${it.sub.length ? render(it.sub.join('\n'), opts).html : ''}</li>`).join('')}</${tag}>`);
      continue;
    }
    if (line.trim() === '') { flushPara(); i++; continue; }
    para.push(line.trim());
    i++;
  }
  flushPara();
  const title = headings.find((x) => x.level === 1)?.text ?? null;
  return { html: out.join('\n'), headings, title };
}
