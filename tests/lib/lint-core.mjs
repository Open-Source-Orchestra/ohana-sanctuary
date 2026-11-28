// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// Shared eyes of the "lint" laws (L6 honest status · L17 no static counts · L18 synthetic only · L19 no auto-publish · L20 names).
// Not a test file (the runner only picks up *.test.mjs). Everything here is a PURE function over text, so a law test can hand the SAME checker a
// deliberately broken fixture (its mutation twin: "a test that cannot fail is not a test").
//   · tokenize(src)   a small JavaScript scanner: strings, template text, regex literals and comments are told apart (so a law looks at what we EMIT, not at what we comment)
//   · segmentsOf()    the human-visible text of ANY file by its type (prose as-is · HTML minus script/style, entities decoded · JSON/JS string values · Python string constants
//                     through the interpreter's own `ast` · shell quoted strings · a patch's added lines)
//   · allowlists      { path | paths | basename, re, why } — exact repo-relative paths (never globs), a regex of the LINE, and one sentence of reason; every use is counted and printed
//   · COLLECT         OHANA_LAWS_COLLECT=1 → a scanning test prints every violation as `LAW-L<n> <path>:<line> <text>` on stdout and does not fail
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { extname, basename } from 'node:path';

export const COLLECT = process.env.OHANA_LAWS_COLLECT === '1';
export const sha256 = (s) => createHash('sha256').update(s).digest('hex');
const oneLine = (s, n = 220) => String(s).replace(/\s+/g, ' ').trim().slice(0, n);

// ───────────────────────────────────────────── the JavaScript scanner ─────────────────────────────────────────────
const KW_BEFORE_REGEX = new Set(['return', 'typeof', 'case', 'do', 'else', 'in', 'instanceof', 'new', 'void', 'delete', 'throw', 'of', 'yield', 'await', 'extends']);
const ID_RUN = /[A-Za-z0-9_$\u0080-￿]+/y;
const NUM_RUN = /(?:0[xX][0-9a-fA-F_]+|0[bB][01_]+|0[oO][0-7_]+|(?:\d[\d_]*\.?[\d_]*|\.\d[\d_]*)(?:[eE][+-]?\d+)?)n?/y;

/** Decode one JavaScript string-literal body (the text between the quotes), escapes included. */
export function unescapeJs(raw) {
  if (!raw.includes('\\')) return raw;
  let out = '';
  for (let i = 0; i < raw.length; i++) {
    const c = raw[i];
    if (c !== '\\') { out += c; continue; }
    const d = raw[++i];
    if (d === undefined) break;
    if (d === 'n') out += '\n'; else if (d === 't') out += '\t'; else if (d === 'r') out += '\r'; else if (d === 'b') out += '\b'; else if (d === 'f') out += '\f'; else if (d === 'v') out += '\v';
    else if (d === '0' && !/\d/.test(raw[i + 1] || '')) out += '\0';
    else if (d === 'x' && /^[0-9a-fA-F]{2}/.test(raw.slice(i + 1, i + 3))) { out += String.fromCharCode(parseInt(raw.slice(i + 1, i + 3), 16)); i += 2; }
    else if (d === 'u') {
      if (raw[i + 1] === '{') { const e = raw.indexOf('}', i); const cp = parseInt(raw.slice(i + 2, e), 16); if (Number.isFinite(cp) && cp <= 0x10ffff) { out += String.fromCodePoint(cp); i = e; } else out += 'u'; }
      else if (/^[0-9a-fA-F]{4}/.test(raw.slice(i + 1, i + 5))) { out += String.fromCharCode(parseInt(raw.slice(i + 1, i + 5), 16)); i += 4; }
      else out += 'u';
    } else if (d === '\r') { if (raw[i + 1] === '\n') i++; } else if (d === '\n' || d === ' ' || d === ' ') { /* line continuation */ } else out += d;
  }
  return out;
}

/**
 * Scan JavaScript (or JSON / JSONC). → tokens [{ k:'id'|'num'|'str'|'tpl'|'re'|'p', v, line, segs? }]. `str` and `tpl` carry `v` (decoded text) and `segs` = one
 * { text, line } per PHYSICAL line of the literal (so a multi-line template reports the right line). Comments are dropped; a regex literal is ONE token (its quotes
 * are not strings); a template's `${ … }` is scanned as code and its text parts are `tpl` tokens.
 */
export function tokenize(src) {
  const toks = [];
  const n = src.length;
  let i = 0; let line = 1; let prev = null;
  const tmpl = []; let depth = 0;
  const emit = (t) => { toks.push(t); prev = t; };
  if (src.startsWith('#!')) { while (i < n && src[i] !== '\n') i++; }
  // reads string/template TEXT from i until the closing quote (or, in a template, a `${`). → { v (decoded), segs (one per PHYSICAL line), closedBy }
  const readText = (q) => {
    const s0 = i; let closedBy = null; let nl = 0;
    while (i < n) {
      const c = src[i];
      if (c === '\\') { if (src[i + 1] === '\n') nl++; else if (src[i + 1] === '\r' && src[i + 2] === '\n') { nl++; i++; } i += 2; continue; }
      if (c === q) { closedBy = q; break; }
      if (q === '`' && c === '$' && src[i + 1] === '{') { closedBy = '${'; break; }
      if (c === '\n') { if (q !== '`') { closedBy = 'nl'; break; } nl++; }      // an unterminated '…' string stops at the line end: it never runs away
      i++;
    }
    const body = src.slice(s0, Math.min(i, n)).replace(/\r\n?/g, '\n');
    if (closedBy === q) i++; else if (closedBy === '${') i += 2;
    const startLine = line; line += nl;
    return { v: unescapeJs(body), segs: body.split('\n').map((part, k) => ({ text: unescapeJs(part), line: startLine + k })), closedBy };
  };
  const startTemplatePart = () => {
    const { v, segs, closedBy } = readText('`');
    emit({ k: 'tpl', v, line: segs[0].line, segs });
    if (closedBy === '${') tmpl.push(depth);
  };
  while (i < n) {
    const c = src[i];
    if (c === '\n') { line++; i++; continue; }
    if (c === ' ' || c === '\t' || c === '\r' || c === '\f' || c === '\v' || c === ' ' || c === '﻿' || c === ' ' || c === ' ') { i++; continue; }
    if (c === '/' && src[i + 1] === '/') { while (i < n && src[i] !== '\n') i++; continue; }
    if (c === '/' && src[i + 1] === '*') { const e = src.indexOf('*/', i + 2); const stop = e < 0 ? n : e + 2; for (let j = i; j < stop; j++) if (src[j] === '\n') line++; i = stop; continue; }
    if (c === '"' || c === "'") {
      i++;
      const { v, segs } = readText(c);
      emit({ k: 'str', v, line: segs[0].line, segs });
      continue;
    }
    if (c === '`') { i++; startTemplatePart(); continue; }
    if (c === '/') {
      const regexAllowed = !prev || (prev.k === 'p' && !(prev.v === ')' || prev.v === ']')) || (prev.k === 'id' && KW_BEFORE_REGEX.has(prev.v));
      if (regexAllowed) {
        let j = i + 1; let inClass = false; let ok = false;
        while (j < n) {
          const d = src[j];
          if (d === '\n') break;
          if (d === '\\') { j += 2; continue; }
          if (d === '[') inClass = true; else if (d === ']') inClass = false;
          else if (d === '/' && !inClass) { ok = true; break; }
          j++;
        }
        if (ok) { j++; while (j < n && /[a-z]/i.test(src[j])) j++; emit({ k: 're', v: src.slice(i, j), line }); i = j; continue; }
      }
      emit({ k: 'p', v: '/', line }); i++; continue;
    }
    if (/[0-9]/.test(c) || (c === '.' && /[0-9]/.test(src[i + 1] || ''))) { NUM_RUN.lastIndex = i; const m = NUM_RUN.exec(src); const len = m && m[0].length ? m[0].length : 1; emit({ k: 'num', v: src.slice(i, i + len), line }); i += len; continue; }
    if (/[A-Za-z_$\u0080-￿]/.test(c)) { ID_RUN.lastIndex = i; const m = ID_RUN.exec(src); emit({ k: 'id', v: m[0], line }); i += m[0].length; continue; }
    if (c === '#' && /[A-Za-z_$]/.test(src[i + 1] || '')) { ID_RUN.lastIndex = i + 1; const m = ID_RUN.exec(src); emit({ k: 'id', v: '#' + m[0], line }); i += 1 + m[0].length; continue; }
    if (c === '{') { depth++; emit({ k: 'p', v: '{', line }); i++; continue; }
    if (c === '}') {
      if (tmpl.length && depth === tmpl[tmpl.length - 1]) { tmpl.pop(); i++; startTemplatePart(); continue; }
      depth--; emit({ k: 'p', v: '}', line }); i++; continue;
    }
    emit({ k: 'p', v: c, line }); i++;
  }
  return toks;
}

/** Every string/template text of a JavaScript source as [{ text, line }] (one entry per physical line). */
export function jsStrings(src) {
  const out = [];
  for (const t of tokenize(src)) if (t.k === 'str' || t.k === 'tpl') for (const s of t.segs) if (s.text !== '') out.push({ text: s.text, line: s.line });
  return out;
}

/** Index of the token that closes the bracket opened at `open` (a '(' | '[' | '{' token), or -1. */
export function matching(toks, open) {
  const pair = { '(': ')', '[': ']', '{': '}' }[toks[open].v];
  if (!pair) return -1;
  let d = 0;
  for (let j = open; j < toks.length; j++) {
    const t = toks[j];
    if (t.k !== 'p') continue;
    if (t.v === '(' || t.v === '[' || t.v === '{') d++;
    else if (t.v === ')' || t.v === ']' || t.v === '}') { d--; if (d === 0) return t.v === pair ? j : -1; }
  }
  return -1;
}

/** Every call `name(…)` in a token stream → [{ callee ('a.b.c' or 'c'), line, args: tokens between the parentheses }]. */
export function calls(toks) {
  const out = [];
  for (let i = 0; i < toks.length; i++) {
    // a computed member call  cp['spawnSync'](…)  is a call of cp.spawnSync
    if (toks[i].k === 'p' && toks[i].v === '(' && i >= 4 && toks[i - 1].k === 'p' && toks[i - 1].v === ']' && toks[i - 2].k === 'str' && toks[i - 3].k === 'p' && toks[i - 3].v === '[' && toks[i - 4].k === 'id') {
      const close = matching(toks, i);
      if (close > 0) out.push({ callee: toks[i - 4].v + '.' + toks[i - 2].v, line: toks[i].line, args: toks.slice(i + 1, close) });
      continue;
    }
    const t = toks[i];
    if (t.k !== 'id' || !(toks[i + 1] && toks[i + 1].k === 'p' && toks[i + 1].v === '(')) continue;
    if (i > 0 && toks[i - 1].k === 'id' && (toks[i - 1].v === 'function' || toks[i - 1].v === 'class')) continue;     // a declaration, not a call
    let callee = t.v; let j = i - 1;
    while (j >= 1 && toks[j].k === 'p' && (toks[j].v === '.') && toks[j - 1].k === 'id') { callee = toks[j - 1].v + '.' + callee; j -= 2; }
    const close = matching(toks, i + 1);
    if (close < 0) continue;
    if (toks[close + 1] && toks[close + 1].k === 'p' && toks[close + 1].v === '{') continue;     // `fetch(req, env) {` is a method DEFINITION (and `if (x) {` a statement), never a call
    out.push({ callee, line: t.line, args: toks.slice(i + 2, close) });
  }
  return out;
}

// ───────────────────────────────────────────── other file types ─────────────────────────────────────────────
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', middot: '·', hellip: '…', rarr: '→', larr: '←', le: '≤', ge: '≥', times: '×', copy: '©', laquo: '«', raquo: '»', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', ouml: 'ö' };
export const decodeEntities = (s) => s.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z]+);/g, (m, e) => {
  if (e[0] === '#') { const cp = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10); return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : m; }
  return Object.hasOwn(ENTITIES, e) ? ENTITIES[e] : m;
});

/** HTML → the words a visitor can read, with the SAME number of lines: <script>/<style>/comments blanked, tags dropped (their alt/title/aria-label/placeholder/content values kept), entities decoded. */
export function htmlText(html) {
  const keepNl = (m) => m.replace(/[^\n]/g, ' ');
  let s = html.replace(/<!--[\s\S]*?-->/g, keepNl).replace(/<(script|style)\b[\s\S]*?<\/\1\s*>/gi, keepNl);
  // a table cell, list item or block is a boundary: "<td>9</td><td>Door Kit</td>" must not read as "9 Door Kit" (inline tags stay invisible: "<b>12</b> agents" is one phrase)
  s = s.replace(/<\/(?:td|th|li|tr|p|h[1-6]|div|section|dt|dd|figcaption|summary|option|blockquote|pre)\s*>|<br\s*\/?>/gi, (m) => ' ¦ ' + m.replace(/[^\n]/g, ' ').slice(3));
  s = s.replace(/<[^>]*>/g, (tag) => {
    const keep = [];
    if (!/^<meta\b[^>]*\bname\s*=\s*["'](?:viewport|theme-color|robots)/i.test(tag)) {
      for (const m of tag.matchAll(/\b(?:alt|title|aria-label|placeholder|label|content|value)\s*=\s*(?:"([^"]*)"|'([^']*)')/gi)) keep.push((m[1] ?? m[2]).replace(/\s+/g, ' '));
    }
    const K = keep.join(' '); let ki = 0; let out = '';
    for (const ch of tag) out += ch === '\n' ? '\n' : ki < K.length ? K[ki++] : ' ';          // same number of lines as the tag had
    return out + K.slice(ki);
  });
  return decodeEntities(s);
}

/** The words of a file as a list of physical lines: [{ text, line }]. */
export const linesOf = (text) => text.split('\n').map((t, k) => ({ text: t.replace(/\r$/, ''), line: k + 1 }));

const PY_HELPER = `
import ast, json, sys
data = json.load(sys.stdin)
out = {}
def dotted(f):
    parts = []
    while isinstance(f, ast.Attribute):
        parts.append(f.attr); f = f.value
    if isinstance(f, ast.Name): parts.append(f.id)
    return '.'.join(reversed(parts))
for rel, src in data.items():
    try: tree = ast.parse(src)
    except Exception as e:
        out[rel] = {'error': str(e)[:120], 'strings': [], 'calls': []}; continue
    doc = set()
    for node in ast.walk(tree):
        if isinstance(node, (ast.Module, ast.ClassDef, ast.FunctionDef, ast.AsyncFunctionDef)) and node.body:
            b = node.body[0]
            if isinstance(b, ast.Expr) and isinstance(b.value, ast.Constant) and isinstance(b.value.value, str): doc.add(id(b.value))
    strings, cl, imports = [], [], []
    for node in ast.walk(tree):
        if isinstance(node, ast.Constant) and isinstance(node.value, str) and id(node) not in doc:
            parts = node.value.split('\\n')
            for k, p in enumerate(parts):
                if p.strip(): strings.append({'text': p, 'line': node.lineno + k})
        elif isinstance(node, ast.Call):
            lits = [n.value for a in list(node.args) + [kw.value for kw in node.keywords] for n in ast.walk(a) if isinstance(n, ast.Constant) and isinstance(n.value, str)]
            cl.append({'callee': dotted(node.func), 'line': node.lineno, 'strings': lits})
        elif isinstance(node, ast.Import):
            imports += [{'name': a.name, 'line': node.lineno} for a in node.names]
        elif isinstance(node, ast.ImportFrom):
            imports.append({'name': node.module or '', 'line': node.lineno})
    out[rel] = {'strings': strings, 'calls': cl, 'imports': imports}
json.dump(out, sys.stdout)
`;

/** Python files → { rel: { strings:[{text,line}] (no docstrings), calls:[{callee,line,strings}], imports:[{name,line}] } } through the interpreter's own ast (python3 -I; nothing is executed). */
export function pyAnalyze(files) {
  if (!files.length) return {};
  const input = JSON.stringify(Object.fromEntries(files.map((f) => [f.rel, f.text])));
  const r = spawnSync('python3', ['-I', '-c', PY_HELPER], { input, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  if (r.status !== 0) throw new Error('python3 ast helper failed: ' + String(r.stderr).slice(0, 300));
  return JSON.parse(r.stdout);
}

export const fileKind = (rel, text = '') => {
  const ext = extname(rel).toLowerCase();
  if (['.mjs', '.js', '.cjs'].includes(ext)) return 'js';
  if (ext === '.py' || (!ext && /^#!.*\bpython/.test(text.slice(0, 80)))) return 'py';
  if (ext === '.sh' || (!ext && /^#!.*\b(?:ba)?sh\b/.test(text.slice(0, 40)))) return 'sh';
  if (['.json', '.jsonc'].includes(ext)) return 'json';
  if (['.html', '.htm'].includes(ext)) return 'html';
  if (['.md', '.markdown'].includes(ext)) return 'md';
  if (ext === '.patch' || ext === '.diff') return 'patch';
  if (['.yaml', '.yml', '.toml'].includes(ext)) return 'yaml';
  if (ext === '.css') return 'css';
  return 'text';
};

/** Is this repo path test code or a test fixture (not something the kit EMITS)? */
export const isTestPath = (rel) => /(?:^|\/)tests?\//.test(rel) || /\.test\.m?js$/.test(rel) || /(?:^|\/)(?:test_[^/]*|conftest)\.py$/.test(rel);

/** Quoted strings of a shell script's non-comment lines. */
export function shStrings(text) {
  const out = [];
  linesOf(text).forEach(({ text: l, line }) => {
    if (/^\s*#/.test(l)) return;
    for (const m of l.matchAll(/"((?:[^"\\]|\\.)*)"|'([^']*)'/g)) { const t = m[1] ?? m[2]; if (t && t.trim()) out.push({ text: t, line }); }
    if (/^\s*(?:echo|printf)\b/.test(l)) out.push({ text: l.replace(/^\s*(?:echo|printf)\s+/, ''), line });
  });
  return out;
}

/**
 * The human-visible text of any file as [{ text, line }]: what a person (or a screen reader, or a terminal) is shown.
 *  prose (md/txt/NOTICE/LICENSE/yaml) as-is · html: script/style/comments blanked, entities decoded · json/js: string values · py: string constants (no docstrings)
 *  sh: quoted strings and echo lines · patch: the ADDED lines only · css: nothing.  `py` is the result of pyAnalyze for this file (when the caller batched it).
 */
export function segmentsOf(rel, text, { py } = {}) {
  switch (fileKind(rel, text)) {
    case 'js': case 'json': return jsStrings(text);
    case 'html': return linesOf(htmlText(text)).filter((l) => l.text.trim());
    case 'py': return py ? py.strings : [];
    case 'sh': return shStrings(text);
    case 'patch': return linesOf(text).filter((l) => /^\+(?!\+\+)/.test(l.text)).map((l) => ({ text: l.text.slice(1), line: l.line }));
    case 'css': return [];
    default: return linesOf(text).filter((l) => l.text.trim());
  }
}

// ───────────────────────────────────────────── copies: scan a generated duplicate once ─────────────────────────────────────────────
/** Group files with byte-identical text (the site vendors copies of the kit's sources). → [{ rel (the representative), text, copies: [other rels] }]. */
export function groupByContent(files) {
  const by = new Map();
  for (const f of files) { const k = sha256(f.text); if (!by.has(k)) by.set(k, []); by.get(k).push(f); }
  const rank = (rel) => (/^site\/vendor\//.test(rel) ? 2 : /(?:^|\/)vendor\//.test(rel) ? 1 : 0);
  return [...by.values()].map((g) => { g.sort((a, b) => rank(a.rel) - rank(b.rel) || a.rel.length - b.rel.length || (a.rel < b.rel ? -1 : 1)); return { rel: g[0].rel, text: g[0].text, copies: g.slice(1).map((x) => x.rel) }; });
}

// ───────────────────────────────────────────── what the repository EMITS ─────────────────────────────────────────────
/**
 * Is this repo file something the kit shows to people? Prose of any kind (md, html, txt, NOTICE, LICENSE, yaml, patches) anywhere; code and data (js, json, py, sh) only when it is not
 * test code, a fixture or a conformance vector (those are inputs, not output).
 */
export function emittedScope(rel, kind = fileKind(rel)) {
  if (/(?:^|\/)(?:fixtures?|vectors)\//.test(rel) || /^site\/qa\//.test(rel)) return false;
  if (kind === 'css') return false;
  if (['md', 'html', 'text', 'yaml', 'patch'].includes(kind)) return true;
  return !isTestPath(rel);
}

/** Documentation (the denial rule of L6 applies there): markdown and the pages rendered from it. */
export const isDocPath = (rel) => /\.md$/i.test(rel) || /^site\/(?:spec|blueprint)\/.+\.html$/.test(rel);

/** Files → [{ rel, copies, kind, text, segments }]: identical copies scanned once, Python batched through ast. `include(rel, kind)` selects (default: everything the kit emits). */
export function emittedGroups(files, include = emittedScope) {
  const kept = files.filter((f) => include(f.rel, fileKind(f.rel, f.text)));
  const groups = groupByContent(kept);
  const py = pyAnalyze(groups.filter((g) => fileKind(g.rel, g.text) === 'py').map(({ rel, text }) => ({ rel, text })));
  return groups.map((g) => { const kind = fileKind(g.rel, g.text); return { ...g, kind, segments: segmentsOf(g.rel, g.text, { py: py[g.rel] }) }; });
}

// ───────────────────────────────────────────── allowlists ─────────────────────────────────────────────
/**
 * An allowlist is a list of { path | paths | basename, re, why [, rule] }:  the EXACT repo-relative path(s) (never a glob) — or, for a sign-off line that every NOTICE carries,
 * the exact base name — a regex of the LINE (the visible text), and ONE sentence saying why that is honest. Every use is counted; `report()` lists them all (so the
 * excused lines are never silent) and `stale()` lists entries that matched nothing (delete them).
 */
export function makeAllow(entries) {
  for (const e of entries) {
    assert.ok(typeof e.why === 'string' && e.why.length > 20 && !/\n/.test(e.why), 'every allowlist entry needs a one-sentence reason: ' + JSON.stringify(e).slice(0, 120));
    assert.ok(e.path || e.paths || e.basename, 'an allowlist entry names its exact path(s)');
    for (const p of [e.path, ...(e.paths || [])].filter(Boolean)) assert.ok(!/[*?[\]{}]/.test(p), 'allowlist paths are exact (no globs): ' + p);
    assert.ok(e.re instanceof RegExp, 'an allowlist entry has a line regex');
    if (e.perFile !== undefined) assert.ok(Number.isInteger(e.perFile) && e.perFile > 0, 'perFile is a positive whole number: ' + JSON.stringify(e).slice(0, 120));
  }
  const used = new Map(entries.map((e) => [e, []]));
  const seen = new Map(entries.map((e) => [e, new Set()]));   // distinct "path:line" excused (when the caller says which line) — what `perFile` counts
  return {
    entries,
    /** the first entry that excuses `text` in any of `rels` (the file and its identical copies) for `rule` (when the entry names one); `line` (optional) lets an entry with `perFile` count DISTINCT lines */
    match(rels, text, rule, line) {
      const list = Array.isArray(rels) ? rels : [rels];
      for (const e of entries) {
        if (e.rule && rule && e.rule !== rule) continue;
        const paths = new Set([e.path, ...(e.paths || [])].filter(Boolean));
        const ok = (e.basename && list.some((r) => basename(r) === e.basename)) || list.some((r) => paths.has(r));
        if (!ok) continue;
        e.re.lastIndex = 0;
        if (!e.re.test(text)) continue;
        used.get(e).push(list[0]);
        if (line !== undefined) seen.get(e).add(list[0] + ':' + line);
        return e;
      }
      return null;
    },
    report(label) {
      const rows = entries.map((e) => ({ e, n: used.get(e).length })).filter((x) => x.n > 0);
      return `allowlist ${label}: ${entries.length} entries, ${rows.length} used, ${rows.reduce((s, x) => s + x.n, 0)} lines excused\n` + rows.map((x) => `    · ${x.n}× ${[x.e.path, ...(x.e.paths || []), x.e.basename && '(any ' + x.e.basename + ')'].filter(Boolean).join(' | ')} — ${x.e.why}`).join('\n');
    },
    stale() { return entries.filter((e) => used.get(e).length === 0); },
    /** An entry may carry `perFile: N`: EXACTLY N excused DISTINCT lines in EACH of its paths (callers pass the line number to `match`) — a corpus file that grows or shrinks is a reviewed change, never a free pass.
     *  → [{ path, expected, got }] for the paths that differ. */
    drift() {
      const out = [];
      for (const e of entries) {
        if (e.perFile === undefined) continue;
        for (const p of [e.path, ...(e.paths || [])].filter(Boolean)) {
          const got = [...seen.get(e)].filter((k) => k.startsWith(p + ':')).length;
          if (got !== e.perFile) out.push({ path: p, expected: e.perFile, got });
        }
      }
      return out;
    },
    count() { return [...used.values()].reduce((s, a) => s + a.length, 0); },
  };
}

// ───────────────────────────────────────────── reporting ─────────────────────────────────────────────
/** A violation record: { law, rel, line, text, copies? }. The text is shortened to one line. */
export const violation = (law, rel, line, text, extra = {}) => ({ law, rel, line, text: oneLine(text), ...extra });
export const formatViolation = (v) => `LAW-${v.law} ${v.rel}:${v.line} ${v.text}${v.copies && v.copies.length ? '  [identical copies: ' + v.copies.join(', ') + ']' : ''}`;

/**
 * The end of a scanning test. With OHANA_LAWS_COLLECT=1 every violation is printed (`LAW-L<n> <path>:<line> <text>`) plus a total, and nothing fails;
 * otherwise the first `max` are in the failure message and the count is exact.
 */
export function settle(law, violations, what, { max = 40 } = {}) {
  if (COLLECT) {
    for (const v of violations) process.stdout.write(formatViolation(v) + '\n');
    process.stdout.write(`LAW-${law} TOTAL ${violations.length} (${what})\n`);
    return;
  }
  if (violations.length) {
    const head = violations.slice(0, max).map(formatViolation).join('\n');
    assert.fail(`${violations.length} violation(s) of ${law} — ${what}\n${head}${violations.length > max ? `\n… and ${violations.length - max} more (OHANA_LAWS_COLLECT=1 prints them all)` : ''}`);
  }
}

/** Print an informational block into the test output (never part of a verdict). */
export const note = (s) => process.stdout.write(s.replace(/\n?$/, '\n'));

/** At the end of a test file: allowlist entries that excused nothing in this run are stale — say so (delete them; an allowlist is as small as honesty allows). */
export function reportStale(label, ...allows) {
  const stale = allows.flatMap((a) => a.stale());
  if (stale.length) note(`STALE allowlist entries (${label}) — they excused nothing in this run, delete them:\n` + stale.map((e) => '    · ' + [e.path, ...(e.paths || []), e.basename && '(any ' + e.basename + ')'].filter(Boolean).join(' | ')).join('\n'));
}
