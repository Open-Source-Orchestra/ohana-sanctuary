#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// REUSE-IgnoreStart  (everything below talks ABOUT SPDX tags; only the two header lines above are this file's own licence)
//
// reuse-check — law L15 "copyleft, with credit", made checkable: every file of the repository has a LICENCE and a COPYRIGHT holder, the licence is the RIGHT one for where the file lives,
// every licence used has its text in LICENSES/, the vendored third-party works are intact, and the root NOTICE names every area that is not plainly ours.
//
//   node tools/reuse-check.mjs [--root DIR] [--json] [--collect]       exit 0 clean · 1 violations · 2 usage
//
// How a file gets its licence (a subset of REUSE 3.x, enough for this repository; no dependency):
//   1. an `SPDX-License-Identifier:` tag in the first 8 KB of the file (it wins: precedence "closest"), else
//   2. the LAST matching `[[annotations]]` of REUSE.toml (`path` = a glob: `*` stays inside a folder, `**` crosses folders), else it is a violation.
// The copyright holder: the SPDX-FileCopyrightText tag or a copyright line in the file, or the annotation.
// "The right licence" is a POLICY (below): code is GPL-3.0-or-later, words and data are CC-BY-SA-4.0, a page with both says `… AND …`, the frames' own files and the radio player are
// AGPL-3.0-or-later with the §7(b) credit. CC0 is not allowed anywhere (the ʻohana retired it on 19 Nov 2026). Machines hold no copyright: the holder is never an agent.
// The checker is a pure function (`checkReuse`) so that a test can hand it a deliberately broken tree and see it fail.
// The official `reuse lint` is the SECOND judge (tools/reuse-lint.sh; tests/laws/license-credit.test.mjs runs it when the tool is installed): a checker that only agrees with itself is a mirror (LEFTY F-1).
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync, statSync, existsSync, lstatSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, relative, sep, dirname, extname, basename } from 'node:path';
import { fileURLToPath } from 'node:url';

export const CREDIT_LINE = 'Built on ʻOhana Sanctuary by Open Source Orchestra: Shaka Lei Kaumaka & the AI ʻohana (https://opensourceorchestra.org)';
export const HOLDER = /Shaka Lei Kaumaka/;
const GPL = 'GPL-3.0-or-later', CC = 'CC-BY-SA-4.0', AGPL = 'AGPL-3.0-or-later';
// LicenseRef-Shaka-Signature is NOT a licence this kit uses: no signature file is vendored (frames v0.1.11 ships none), so the licence text exists only inside the frames release (annotated AGPL there) — LEFTY F-3.
export const KNOWN = new Set([GPL, CC, AGPL]);

/** Areas the root NOTICE must name (each is licensed differently from the rest, or is somebody else's work). */
export const NOTICE_AREAS = ['packages/door-kit/vendor/frames', 'templates/hub-worker', 'templates/radio', 'templates/theater', 'packages/gift-rail/test/fixtures/frames'];

// ── the policy: the FIRST matching rule says which licences a path may carry ────────────────────────────────────────────────────────────────────────────────────────
const CODE = /\.(?:mjs|cjs|js|py|sh|css|ts)$/i;
const BIN = /\.(?:png|jpe?g|gif|webp|ico|wav|mp3|ogg|mp4|webm|woff2?|pdf|svg)$/i;
const POLICY = [
  { id: 'license-texts', globs: ['LICENSES/**'], allow: null, why: 'licence texts are exempt from needing a tag (they are checked against the canonical copies instead)' },
  { id: 'vendored-frames', globs: ['packages/door-kit/vendor/frames/**', 'site/vendor/frames/**'], allow: [AGPL, CC, GPL], why: 'the frames release, byte for byte: AGPL-3.0-or-later (code, notice, the licence texts), CC-BY-SA-4.0 (datasets, words)' },
  { id: 'radio-player', globs: ['templates/radio/js/guard.js', 'site/previews/radio/js/guard.js'], allow: [GPL], why: 'written for this kit' },
  { id: 'radio-template', globs: ['templates/radio/**', 'site/previews/radio/**'], allow: [AGPL, CC, `${AGPL} AND ${CC}`], why: 'adapted from LIVE PIT (AGPL-3.0-or-later + §7(b)); its words and data are CC-BY-SA-4.0' },
  { id: 'frames-copies', globs: ['packages/door-kit/src/kit/frames-data.mjs', 'packages/door-kit/src/audit/**', 'packages/gift-rail/test/fixtures/frames/**', 'packages/gift-rail/proposals/frames-gift-v2.*', 'packages/gift-rail/tools/dev-make-frames-patches.mjs', 'site/vendor/door-kit/**'], allow: [AGPL, GPL, CC], why: 'copies or derivatives of the frames repository keep its licence (AGPL-3.0-or-later); the kit\'s own pure generators are GPL' },
  { id: 'config', globs: ['**/package.json', '**/pyproject.toml', '**/setup.cfg', '**/.gitignore', '**/wrangler*.jsonc', '.gitignore', 'tools/preview-origin.txt'], allow: [GPL], why: 'configuration is code' },
  { id: 'pages', globs: ['**/*.html', '**/*.htm'], allow: [CC, GPL, `${GPL} AND ${CC}`, AGPL, `${AGPL} AND ${CC}`, `${GPL} AND ${AGPL}`], why: 'a page has words (CC-BY-SA-4.0) and may have scripts (GPL-3.0-or-later)' },
  { id: 'css', globs: ['**/*.css'], allow: [GPL, CC, AGPL, `${GPL} AND ${CC}`], why: 'a style sheet is design (CC-BY-SA-4.0) or code (GPL-3.0-or-later), by the notice of the folder it lives in' },
  { id: 'code', globs: ['**/*.mjs', '**/*.cjs', '**/*.js', '**/*.py', '**/*.sh', '**/*.ts'], allow: [GPL, AGPL], why: 'code is GPL-3.0-or-later (AGPL only where a file is the frames\' own)' },
  { id: 'words-and-data', globs: ['**'], allow: [CC, GPL, `${GPL} AND ${CC}`, AGPL], why: 'words, specifications, datasets and synthetic media are CC-BY-SA-4.0' },
];
// the vendored frames are byte-pinned (VENDORED.json): their own headers keep a `· Copyright (C) …` tail on the tag line, which only this kit's lenient reader (and the official tool) tolerates there
const LENIENT_TAG = /^(?:packages\/door-kit|site)\/vendor\/frames\//;
const FORBIDDEN = [/CC0/i, /Unlicense/i, /\bWTFPL\b/, /public[- ]domain/i, /\bMIT\b/, /Apache/i, /\bBSD/i];

// ── glob → RegExp (REUSE rules: `*` inside a path segment, `**` across segments, `\` escapes) ────────────────────────────────────────────────────────────────────────
export function globToRegExp(glob) {
  let re = '';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === '\\') { re += '\\' + (glob[++i] ?? ''); continue; }
    if (c === '*') {
      if (glob[i + 1] === '*') {
        i++;
        if (glob[i + 1] === '/') { i++; re += '(?:.*/)?'; } else re += '.*';
      } else re += '[^/]*';
      continue;
    }
    re += /[.+^${}()|[\]]/.test(c) ? '\\' + c : c === '?' ? '[^/]' : c;
  }
  return new RegExp('^' + re + '$');
}
const matchesAny = (globs, path) => globs.some((g) => globToRegExp(g).test(path));
// verbatim licence texts keep the copyright line of the text itself (the FSF's, Creative Commons'), not the kit's
const LICENSE_TEXT = [/(^|\/)LICENSE$/, /(^|\/)LICENSES\/[^/]+\.txt$/, /(^|\/)licenses\/[A-Za-z0-9.+\-]+\.txt$/];

// ── a TOML subset: comments, `key = "string" | 'literal' | [array of strings] | true/false`, `[[annotations]]` ───────────────────────────────────────────────────────
export function parseToml(text) {
  const top = {}; const tables = []; let cur = top;
  const lines = text.split('\n');
  const str = (v) => {
    v = v.trim();
    if (v.startsWith('"')) { const m = /^"((?:[^"\\]|\\.)*)"/.exec(v); if (!m) throw new Error('bad string: ' + v.slice(0, 40)); return m[1].replace(/\\(["\\nt])/g, (_, c) => ({ '"': '"', '\\': '\\', n: '\n', t: '\t' }[c])); }
    if (v.startsWith("'")) { const m = /^'([^']*)'/.exec(v); if (!m) throw new Error('bad literal: ' + v.slice(0, 40)); return m[1]; }
    if (v === 'true') return true; if (v === 'false') return false;
    if (/^-?\d+$/.test(v)) return Number(v);
    throw new Error('unsupported TOML value: ' + v.slice(0, 40));
  };
  const stripComment = (l) => { let q = null; for (let i = 0; i < l.length; i++) { const c = l[i]; if (q) { if (c === '\\' && q === '"') i++; else if (c === q) q = null; } else if (c === '"' || c === "'") q = c; else if (c === '#') return l.slice(0, i); } return l; };
  for (let i = 0; i < lines.length; i++) {
    let l = stripComment(lines[i]).trim();
    if (!l) continue;
    if (l === '[[annotations]]') { cur = {}; tables.push(cur); continue; }
    const kv = /^([A-Za-z0-9_.\-"]+)\s*=\s*(.*)$/.exec(l);
    if (!kv) throw new Error(`REUSE.toml line ${i + 1}: cannot read "${l.slice(0, 60)}"`);
    const key = kv[1].replace(/"/g, ''); let v = kv[2].trim();
    if (v.startsWith('[')) {
      while (!stripComment(v).trim().endsWith(']')) { i++; if (i >= lines.length) throw new Error('unterminated array'); v += ' ' + lines[i]; }
      v = stripComment(v).trim().slice(1, -1);
      const items = []; let rest = v.trim();
      while (rest) { const m = /^("(?:[^"\\]|\\.)*"|'[^']*')\s*,?\s*/.exec(rest); if (!m) throw new Error('bad array: ' + rest.slice(0, 40)); items.push(str(m[1])); rest = rest.slice(m[0].length); }
      cur[key] = items;
    } else cur[key] = str(v);
  }
  return { top, annotations: tables };
}

// ── SPDX expressions (just AND / OR / WITH, no parentheses games): → { ok, ids:[…], text } ─────────────────────────────────────────────────────────────────────────────
export function parseExpression(raw) {
  let s = String(raw).trim();
  // the informal form some templates still use: "AGPL-3.0-or-later (code) · CC-BY-SA-4.0 (words & design)" — reported, and read as AND
  const informal = /^([A-Za-z0-9.+\-]+)\s*\((?:code)\)\s*[·,;]\s*([A-Za-z0-9.+\-]+)\s*\([^)]*\)\s*$/.exec(s);
  if (informal) return { ok: true, ids: [informal[1], informal[2]], text: `${informal[1]} AND ${informal[2]}`, informal: true };
  const toks = s.split(/\s+/);
  const ids = []; let expectId = true;
  for (const t of toks) {
    if (expectId) { if (!/^[A-Za-z0-9.+\-]+$/.test(t) || /^(AND|OR|WITH)$/.test(t)) return { ok: false, ids, text: s }; ids.push(t); expectId = false; }
    else { if (!/^(AND|OR)$/.test(t)) return { ok: false, ids, text: s }; expectId = true; }
  }
  return { ok: !expectId && ids.length > 0, ids, text: s };
}

// where a tag ends: a dot-separator (· — –), the end of an HTML comment, the end of a block comment, a plus sign, a backtick
const TAG_END = new RegExp(['\\s+[·—–]\\s+', '\\s*-->', '\\s*\\*/', '\\s+\\+\\s+', '`'].join('|'));

/** The text REUSE reads: what lies between its ignore-start and ignore-end markers is blanked (newlines kept) — code and tests that WRITE or QUOTE tags wrap them so they are not read as the file's own licence (LEFTY F-2). */
export const maskIgnored = (text) => text.replace(new RegExp('REUSE-' + 'IgnoreStart[\\s\\S]*?REUSE-' + 'IgnoreEnd', 'g'), (m) => m.replace(/[^\n\r]/g, ' '));

// the official tool reads a line that carries a copyright notice AS a copyright notice and takes no licence from it (probed with reuse 6.3.0: `<!-- SPDX-… X · Copyright (C) 2026 … -->` → no licence from the file, the REUSE.toml default wins silently)
const COPYRIGHT_MARK = /Copyright\s*(?:\(C\)|\(c\)|©)|SPDX-FileCopyrightText:/;

/** EVERY tag of the whole file as REUSE reads it (the rest of the line minus a comment closer), outside the ignore blocks, lines that carry a copyright notice left out: [{ value, line }]. */
export function allTags(text) {
  const out = [];
  const t = maskIgnored(text);
  for (const m of t.matchAll(/SPDX-License-Identifier:[ \t]*([^\n\r]*)/g)) {
    const ls = t.lastIndexOf('\n', m.index) + 1; const le = t.indexOf('\n', m.index);
    if (COPYRIGHT_MARK.test(t.slice(ls, le < 0 ? t.length : le))) continue;
    out.push({ value: m[1].replace(/\s*(?:-->|\*\/)\s*$/, '').trim(), line: t.slice(0, m.index).split('\n').length });
  }
  return out;
}

/**
 * The tag in a file's head: the licence expression after `SPDX-License-Identifier:`.
 * STRICT (the default; LEFTY F-1): the tag line holds the expression and NOTHING else but a comment closer — the official REUSE tool reads the whole rest of the line as the expression, so
 * `<expr> · Copyright (C) …` or `<expr> · some words` is an invalid expression there and the file ends up with no licence. A strict read of such a line returns the whole rest of the line, and the caller
 * (`checkReuse`) reports it (`tag-not-alone`). `{ strict: false }` is the old lenient read (cut at the first separator): only the vendored frames, whose bytes are pinned, are read that way.
 */
export function inFileTag(text, { strict = true } = {}) {
  const head = maskIgnored(text.slice(0, 8192));
  const m = /SPDX-License-Identifier:[ \t]*([^\n\r]*)/.exec(head);
  if (!m) return null;
  let v = m[1];
  // keep an informal "X (code) · Y (words…)" intact, otherwise cut at the first separator
  const informal = /^([A-Za-z0-9.+\-]+\s*\(code\)\s*[·,;]\s*[A-Za-z0-9.+\-]+\s*\([^)]*\))/.exec(v);
  if (informal) return informal[1];
  if (strict && (/\s[·—–]\s/.test(v.replace(/\s*(?:-->|\*\/)\s*$/, '')) || COPYRIGHT_MARK.test(v))) return v.replace(/\s*(?:-->|\*\/)\s*$/, '').trim();    // let parseExpression() / checkReuse reject it
  v = v.split(TAG_END)[0];
  return v.trim() || null;
}
const inFileCopyright = (text) => { const head = maskIgnored(text.slice(0, 8192)); const m = /SPDX-FileCopyrightText:[ \t]*([^\n\r]*)/.exec(head) || /Copyright(?:\s*\(C\)|\s*\(c\)|\s*©)\s*([^\n\r]*)/.exec(head); return m ? m[1].replace(/\s*(?:-->|\*\/).*$/, '').trim() : null; };

// ── the walk ────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
function listFiles(root) {
  try {
    const run = (...a) => execFileSync('git', ['-C', root, ...a], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] }).split('\0').filter(Boolean);
    const set = new Set([...run('ls-files', '-z'), ...run('ls-files', '-z', '--others', '--exclude-standard')]);
    return [...set].filter((f) => { try { return !statSync(join(root, f)).isDirectory(); } catch { return false; } }).sort();
  } catch { /* not a git checkout: walk */ }
  const out = [];
  const walk = (d) => { for (const n of readdirSync(d).sort()) { if (n === '.git' || n === 'node_modules') continue; const p = join(d, n); const st = lstatSync(p); if (st.isDirectory()) walk(p); else out.push(relative(root, p).split(sep).join('/')); } };
  walk(root);
  return out;
}
const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');
const readHead = (p) => { try { const b = readFileSync(p); return b.includes(0) ? null : b.toString('utf8'); } catch { return null; } };

/**
 * Check a tree. → { ok, violations: [{ id, path, message }], notes: [...], stats: { files, tagged, annotated, informal, licences: {id: n} } }
 * `root` is a directory (a git checkout or a plain folder). Nothing is written.
 */
export function checkReuse({ root }) {
  const V = []; const notes = [];
  const bad = (id, path, message) => V.push({ id, path, message });
  const stats = { files: 0, tagged: 0, annotated: 0, informal: 0, licences: {}, annotatedPaths: [] };
  const effective = {};                                                          // path → the licence expression the checker settled on (the second judge is compared with it)
  const tomlPath = join(root, 'REUSE.toml');
  let toml = { top: {}, annotations: [] };
  if (!existsSync(tomlPath)) bad('no-reuse-toml', 'REUSE.toml', 'REUSE.toml is missing: files that cannot carry a tag (data, binaries, licence texts) have no licence');
  else { try { toml = parseToml(readFileSync(tomlPath, 'utf8')); } catch (e) { bad('bad-reuse-toml', 'REUSE.toml', String(e.message)); } }
  const anns = toml.annotations.map((a, i) => {
    const paths = Array.isArray(a.path) ? a.path : [a.path];
    if (!paths.every((p) => typeof p === 'string')) bad('bad-annotation', 'REUSE.toml', `annotation #${i + 1} has no path`);
    return { i, paths: paths.filter((p) => typeof p === 'string'), license: a['SPDX-License-Identifier'], copyright: a['SPDX-FileCopyrightText'], precedence: a.precedence || 'closest', used: 0 };
  });
  for (const a of anns) {
    if (!a.license) bad('bad-annotation', 'REUSE.toml', `annotation #${a.i + 1} (${a.paths[0]}) has no SPDX-License-Identifier`);
    if (!a.copyright) bad('bad-annotation', 'REUSE.toml', `annotation #${a.i + 1} (${a.paths[0]}) has no SPDX-FileCopyrightText`);
  }
  const files = listFiles(root);
  const used = new Set();
  const policyFor = (path) => POLICY.find((r) => matchesAny(r.globs, path));
  for (const path of files) {
    stats.files++;
    const rule = policyFor(path);
    if (rule && rule.allow === null) continue;                                    // LICENSES/**
    const text = BIN.test(path) ? null : readHead(join(root, path));
    const lenient = LENIENT_TAG.test(path);
    let tag = text ? inFileTag(text, { strict: !lenient }) : null;
    let holder = text ? inFileCopyright(text) : null;
    let source = 'tag';
    const hits = anns.filter((a) => matchesAny(a.paths, path));
    const ann = hits[hits.length - 1];
    if (!tag) {
      if (ann) { ann.used++; tag = ann.license; holder = holder || ann.copyright; source = 'annotation'; stats.annotated++; stats.annotatedPaths.push(path); }
    } else { stats.tagged++; if (!holder && ann) { holder = ann.copyright; ann.used++; } }       // a file that has its tag but no copyright line takes the annotation's holder (aggregate)
    if (!tag) { bad('no-license', path, 'no SPDX-License-Identifier in the file and no REUSE.toml annotation covers it'); continue; }
    if (!holder) bad('no-copyright', path, 'no copyright holder (SPDX-FileCopyrightText / Copyright (C) in the file, or in the annotation)');
    else if (!HOLDER.test(holder) && !LICENSE_TEXT.some((re) => re.test(path))) bad('wrong-holder', path, 'the copyright holder is not Shaka Lei Kaumaka & the Open Source Orchestra ʻohana: "' + holder.slice(0, 60) + '"' + (/\b(AI|agent|claude|gpt)\b/i.test(holder) ? ' — machines hold no copyright' : ''));
    const ex = parseExpression(tag);
    if (!ex.ok) { bad(source === 'tag' && /\s[·—–]\s/.test(String(tag)) ? 'tag-not-alone' : 'bad-expression', path, `"${String(tag).slice(0, 70)}" is not a valid SPDX expression (${source})${source === 'tag' && /\s[·—–]\s/.test(String(tag)) ? ' — the tag line must hold the expression and nothing else (REUSE reads the whole rest of the line); put the words on their own line (LEFTY F-1)' : ''}`); continue; }
    effective[path] = ex.text;
    // REUSE reads EVERY tag of the file: a second, different one makes the file `A AND B`, an unreadable one makes it invalid (LEFTY F-2) — code that writes or quotes a tag wraps it in REUSE's ignore markers
    if (text && source === 'tag' && !lenient) {
      const norm = (s) => [...new Set(String(s).split(/\s+AND\s+/))].sort().join(' AND ');
      for (const t of allTags(text)) {
        const e2 = parseExpression(t.value);
        if (!e2.ok) bad('bad-expression', path, `line ${t.line}: "${t.value.slice(0, 70)}" is read by REUSE as an invalid SPDX expression — wrap code or prose that writes or quotes a tag in REUSE's ignore markers (LEFTY F-2)`);
        else if (norm(e2.text) !== norm(ex.text)) bad('extra-tag', path, `line ${t.line}: a second tag "${t.value.slice(0, 50)}" makes REUSE read this file as "${ex.text} AND ${e2.text}" — wrap it in REUSE's ignore markers (LEFTY F-2)`);
      }
    }
    if (ex.informal) { stats.informal++; bad('informal-tag', path, `"${String(tag).slice(0, 70)}" is not an SPDX expression (read as "${ex.text}") — write "SPDX-License-Identifier: ${ex.text}" and say which part is code and which is words in the line below`); }
    for (const id of ex.ids) {
      stats.licences[id] = (stats.licences[id] || 0) + 1;
      used.add(id);
      if (FORBIDDEN.some((re) => re.test(id))) bad('forbidden-license', path, `${id} is not allowed in this repository (copyleft with credit: GPL-3.0-or-later code, CC-BY-SA-4.0 words; CC0 was retired)`);
      else if (!KNOWN.has(id)) bad('unknown-license', path, `${id} is not a licence this repository uses`);
    }
    if (rule && rule.allow && !ex.ids.some((id) => FORBIDDEN.some((re) => re.test(id)))) {
      const norm = (s) => [...new Set(s.split(/\s+AND\s+/))].sort().join(' AND ');
      const okSet = new Set(rule.allow.map(norm));
      if (!okSet.has(norm(ex.text))) bad('wrong-license', path, `${ex.text} is not what "${rule.id}" paths may carry (${rule.allow.join(' | ')}) — ${rule.why}`);
    }
  }
  for (const a of anns) if (!a.used && a.paths.length) notes.push({ id: 'unused-annotation', path: a.paths[0], message: 'this annotation covers no file that lacks its own tag (stale?)' });

  // every licence used has its text in LICENSES/, and the canonical ones are the canonical text
  const canon = { [GPL]: 'LICENSE', [AGPL]: 'packages/door-kit/vendor/frames/LICENSES/AGPL-3.0-or-later.txt', [CC]: 'packages/door-kit/vendor/frames/LICENSES/CC-BY-SA-4.0.txt' };
  for (const id of used) {
    if (!KNOWN.has(id)) continue;
    const p = `LICENSES/${id}.txt`;
    if (!existsSync(join(root, p))) { bad('missing-license-text', p, `${id} is used but LICENSES/${id}.txt is missing`); continue; }
    const c = canon[id];
    if (c && existsSync(join(root, c)) && sha256(readFileSync(join(root, p))) !== sha256(readFileSync(join(root, c)))) bad('license-text-differs', p, `LICENSES/${id}.txt differs from the canonical text kept in ${c}`);
  }
  // the vendored frames are intact: every file named in VENDORED.json is there with the recorded hash
  for (const vd of ['packages/door-kit/vendor/frames', 'site/vendor/frames']) {
    const mp = join(root, vd, 'VENDORED.json');
    if (!existsSync(mp)) continue;
    let m; try { m = JSON.parse(readFileSync(mp, 'utf8')); } catch { bad('vendored-manifest', `${vd}/VENDORED.json`, 'the vendoring manifest is not valid JSON'); continue; }
    for (const [name, want] of Object.entries(m.files || {})) {
      const fp = join(root, vd, name);
      if (!existsSync(fp)) { bad('vendored-missing', `${vd}/${name}`, 'a vendored file named in VENDORED.json is missing'); continue; }
      if (sha256(readFileSync(fp)) !== want) bad('vendored-hash-mismatch', `${vd}/${name}`, 'the vendored file differs from the release it claims to be (the §7(b) credit lives inside it)');
    }
    for (const must of ['NOTICE', 'LICENSE']) if (!existsSync(join(root, vd, must))) bad('vendored-missing', `${vd}/${must}`, `the vendored frames must keep their ${must}`);
  }
  // the root NOTICE: the credit line, and every area that is not plainly ours
  const np = join(root, 'NOTICE');
  if (!existsSync(np)) bad('notice-missing', 'NOTICE', 'the root NOTICE is missing');
  else {
    const n = readFileSync(np, 'utf8');
    if (!n.includes(CREDIT_LINE)) bad('notice-credit', 'NOTICE', 'the credit line is not in the root NOTICE, unbroken');
    for (const area of NOTICE_AREAS) if (existsSync(join(root, area)) && !n.includes(area)) bad('notice-area', 'NOTICE', `the root NOTICE does not name ${area} (a differently licensed or third-party area)`);
    if (!/AGPL-3\.0-or-later/.test(n) || !/7\(b\)/.test(n)) bad('notice-agpl', 'NOTICE', 'the root NOTICE must say that the frames and the radio template are AGPL-3.0-or-later with the §7(b) attribution term');
  }
  return { ok: V.length === 0, violations: V, notes, stats, effective };
}

// ── CLI ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const args = process.argv.slice(2);
  const root = args.includes('--root') ? args[args.indexOf('--root') + 1] : join(dirname(fileURLToPath(import.meta.url)), '..');
  if (args.includes('--help') || args.includes('-h')) { console.log('usage: node tools/reuse-check.mjs [--root DIR] [--json] [--collect]'); process.exit(0); }
  const r = checkReuse({ root });
  if (args.includes('--json')) console.log(JSON.stringify(r, null, 2));
  else {
    for (const v of r.violations) console.log(`${args.includes('--collect') ? 'LAW-L15 ' : ''}${v.path}: ${v.id} — ${v.message}`);
    for (const n of r.notes) console.log(`note ${n.path}: ${n.id} — ${n.message}`);
    console.log(`reuse-check: ${r.stats.files} files · ${r.stats.tagged} tagged · ${r.stats.annotated} by annotation · licences ${JSON.stringify(r.stats.licences)} · ${r.violations.length} violation(s)`);
  }
  process.exit(r.ok || args.includes('--collect') ? 0 : 1);
}
void basename; void extname;
// REUSE-IgnoreEnd
