// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// The PRODUCT CODE of the kit — what ships and runs — found by walking folders, not by asking git (a law test must also work on a plain export of the repository):
//   packages/*/src · packages/*/bin · packages/*/ohcap (Python) · packages/*/tools · packages/*/registry · templates/** · site/js/**
// never: tests, fixtures, test helpers, third-party vendored code (packages/door-kit/vendor — upstream's, byte-identical), node_modules, caches.
// `codeSegments()` then reads such a file the way a person reads CODE: JavaScript tokens (comments dropped; strings and identifiers kept), Python through the interpreter's own ast. Not a test file.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, extname } from 'node:path';
import { REPO } from './env.mjs';
import { tokenize, pyAnalyze, fileKind } from './lint-core.mjs';

const SKIP_DIR = /^(?:node_modules|__pycache__|\.git|\.pytest_cache|\.ruff_cache|test|tests|fixtures|vendor|\.cache|coverage|dist)$/;
const BINARY = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.ico', '.woff', '.woff2', '.ttf', '.otf', '.wav', '.mp3', '.ogg', '.mp4', '.webm', '.zip', '.gz', '.pdf', '.pyc']);

function walk(dir, rel, out, { skipDir = SKIP_DIR } = {}) {
  let names;
  try { names = readdirSync(dir).sort(); } catch { return; }
  for (const name of names) {
    const abs = join(dir, name); const r = rel ? rel + '/' + name : name;
    let st; try { st = statSync(abs); } catch { continue; }
    if (st.isDirectory()) { if (!skipDir.test(name)) walk(abs, r, out, { skipDir }); continue; }
    if (!st.isFile() || BINARY.has(extname(name).toLowerCase()) || st.size > 3 * 1024 * 1024) continue;
    if (/\.test\.m?js$/.test(name) || /^(?:test_[^/]*|conftest)\.py$/.test(name)) continue;
    out.push(r);
  }
}

/** Every product-code file as repo-relative paths (sorted). */
export function productPaths({ root = REPO } = {}) {
  const out = [];
  let pkgs = []; try { pkgs = readdirSync(join(root, 'packages')).sort(); } catch { /* none */ }
  for (const p of pkgs) for (const d of ['src', 'bin', 'ohcap', 'tools', 'registry', 'schema', 'templates']) walk(join(root, 'packages', p, d), `packages/${p}/${d}`, out);
  walk(join(root, 'templates'), 'templates', out);
  walk(join(root, 'site', 'js'), 'site/js', out);
  return out.sort();
}

/** `[{ rel, text }]` for every product-code file (read as UTF-8). */
export function productFiles({ root = REPO, filter = () => true } = {}) {
  const out = [];
  for (const rel of productPaths({ root })) { if (!filter(rel)) continue; try { const text = readFileSync(join(root, rel), 'utf8'); if (!text.includes('\0')) out.push({ rel, text }); } catch { /* unreadable: not product code we can read */ } }
  return out;
}

/**
 * What a file SAYS, minus its comments: → { kind, strings: [{ text, line }], idents: [{ text, line }], calls?: …, imports: [{ name, line }], raw }
 *   js/mjs  tokens: string + template text, identifiers, `import … from 'x'` / `require('x')` / `import('x')` specifiers
 *   py      ast: string constants (no docstrings), call names, imports
 *   json/html/other  the raw text line by line as `strings` (html comments blanked; there is no comment syntax to drop in json)
 */
export function codeSegments(rel, text, { py } = {}) {
  const kind = fileKind(rel, text);
  const strings = []; const idents = []; const imports = [];
  if (kind === 'js') {
    const toks = tokenize(text);
    toks.forEach((t, i) => {
      if (t.k === 'str' || t.k === 'tpl') for (const s of t.segs) { if (s.text !== '') strings.push({ text: s.text, line: s.line }); }
      else if (t.k === 'id') idents.push({ text: t.v, line: t.line });
      if (t.k === 'id' && t.v === 'from' && toks[i + 1] && toks[i + 1].k === 'str') imports.push({ name: toks[i + 1].v, line: t.line });
      if (t.k === 'id' && t.v === 'import' && toks[i + 1] && toks[i + 1].k === 'str') imports.push({ name: toks[i + 1].v, line: t.line });
      if (t.k === 'id' && (t.v === 'require' || t.v === 'import') && toks[i + 1] && toks[i + 1].v === '(' && toks[i + 2] && toks[i + 2].k === 'str') imports.push({ name: toks[i + 2].v, line: t.line });
    });
  } else if (kind === 'py') {
    const a = py || pyAnalyze([{ rel, text }])[rel] || { strings: [], calls: [], imports: [] };
    for (const s of a.strings) strings.push(s);
    for (const c of a.calls) idents.push({ text: c.callee, line: c.line });
    for (const i of a.imports) imports.push(i);
  } else {
    const body = kind === 'html' ? text.replace(/<!--[\s\S]*?-->/g, (m) => m.replace(/[^\n]/g, ' ')) : text;
    body.split('\n').forEach((l, i) => { if (l.trim()) strings.push({ text: l, line: i + 1 }); });
  }
  return { kind, strings, idents, imports };
}
