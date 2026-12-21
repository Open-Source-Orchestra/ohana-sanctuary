#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
//
// export-public — build a CLEAN copy of this repository for publication, and refuse it when the publish-scan finds anything private.
// It NEVER pushes, publishes, posts or creates a remote (law L19: no deploy, no public repo, no post, no spend without a specific bless). Publishing stays a manual step: docs/PUBLISHING.md.
//
//   node tools/export-public.mjs --out DIR [--require-clean] [--json]    build DIR from the git INDEX (`git ls-files`, never the working tree), scan it, write DIR/PUBLIC-EXPORT-MANIFEST.json
//   node tools/export-public.mjs --scan DIR [--json]                      the publish-scan alone, over any directory
//   exit 0 clean · 1 usage or I/O error · 2 refused (DIR is not empty or lies inside the repository; --require-clean on a tree that is not clean) · 3 the publish-scan found something
//
// What is left out of the export (and why): docs/tasks/ (the builders' briefs: they name private notes and paths), docs/INTEGRATION-ISSUES.md (the integration lane's working table),
// and every path listed in tools/public-denylist.txt (one reason per line). What is rewritten: the staged preview's private dashboard origin (tools/preview-origin.txt) becomes a placeholder
// host in the files that carry it, so the exported site/ is coherent and holds no capability URL (rebuild it with `node tools/build-site.mjs --origin https://your-domain`).
// The publish-scan then reads every text file of the export and FAILS (exit 3, `file:line  rule  why` — NEVER the matched text) on:
//   private-path    a path on the private shared volume (knowledge base, dashboards, sibling repositories), in an agent's workspace, of the hosting platform, or inside the private vault
//   private-name    the private chat/bot names and token file names, a mailbox of the night-admiral assistant
//   route-key       the tree's dashboard route key (kept only as a hash here) and any hosted dashboard address (a capability URL)
//   review-repro    the reviewers' repro paths and private review files
//   email           a real address other than the two public inboxes (aloha@myagentohana.com, contribute@opensourceorchestra.org) or a synthetic domain
//   shield          a word of the family shield (kept only as hashes, in the shield's own list: tests/lib/lint-synthetic.mjs)
//   secret          a token-/key-shaped string (the capsule-core scanner; code files only by SHAPE rules — a variable called `password` is not a secret)
//   dangling-link   a Markdown link to a path that the export leaves out
// A finding is excused only by an entry of tools/public-scan-allow.json (exact path or folder prefix · one rule · what it may match · ONE sentence of why); an entry that excused nothing is reported as stale.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, writeFileSync, chmodSync, lstatSync } from 'node:fs';
import { dirname, join, relative, resolve, sep, posix } from 'node:path';
import { fileURLToPath } from 'node:url';
import { scanForSecrets } from '../packages/capsule-core/src/scan.mjs';
import { shieldHits, emailProblems } from '../tests/lib/lint-synthetic.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, '..');
const sha256 = (b) => createHash('sha256').update(b).digest('hex');

// ── what is left out ────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
export const EXCLUDED_DIRS = Object.freeze(['docs/tasks/']);
export const EXCLUDED_FILES = Object.freeze(['docs/INTEGRATION-ISSUES.md']);
export const PLACEHOLDER_HOST = 'preview.example.invalid';
export const PUBLIC_INBOXES = Object.freeze(['aloha@myagentohana.com', 'contribute@opensourceorchestra.org']);

/** tools/public-denylist.txt → [{ path | prefix, why }]  (`# comment` lines and blanks ignored; a trailing slash = a folder; text after ` — ` is the reason). */
export function loadDenylist(root = REPO) {
  const p = join(root, 'tools', 'public-denylist.txt');
  return existsSync(p) ? parseDenylist(readFileSync(p, 'utf8')) : [];
}
export function parseDenylist(text) {
  return text.split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#')).map((l) => {
    const [pathPart, ...why] = l.split(/\s+—\s+/);
    const path = pathPart.trim();
    return path.endsWith('/') ? { prefix: path, why: why.join(' — ') } : { path, why: why.join(' — ') };
  });
}
export function excludedBecause(rel, denylist = []) {
  if (EXCLUDED_DIRS.some((d) => rel.startsWith(d))) return 'excluded folder';
  if (EXCLUDED_FILES.includes(rel)) return 'excluded file';
  for (const d of denylist) if ((d.path && d.path === rel) || (d.prefix && rel.startsWith(d.prefix))) return 'public-denylist.txt' + (d.why ? ' — ' + d.why : '');
  return null;
}

// ── the git index, read as git stores it ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
const git = (root, args, opts = {}) => execFileSync('git', ['-C', root, ...args], { ...(opts.buffer ? {} : { encoding: 'utf8' }), maxBuffer: 1024 * 1024 * 1024, stdio: ['pipe', 'pipe', 'pipe'], input: opts.input });

/** `git ls-files -s` → [{ path, mode, hash }] (the index: what `git commit` would record). */
export function listIndex(root = REPO) {
  return git(root, ['ls-files', '-s', '-z']).split('\0').filter(Boolean).map((e) => {
    const m = /^(\d+) ([0-9a-f]{40,64}) (\d)\t([\s\S]+)$/.exec(e);
    if (!m) throw new Error('cannot read a `git ls-files -s` entry');
    return { mode: m[1], hash: m[2], stage: m[3], path: m[4] };
  });
}
/** The exact bytes of blobs (never the working tree): Map<hash, Buffer>, through ONE `git cat-file --batch`. */
export function readBlobs(root, hashes) {
  const uniq = [...new Set(hashes)];
  const out = new Map();
  if (!uniq.length) return out;
  const buf = git(root, ['cat-file', '--batch'], { buffer: true, input: uniq.join('\n') + '\n' });
  let i = 0;
  for (const h of uniq) {
    const nl = buf.indexOf(0x0a, i);
    const head = buf.toString('utf8', i, nl).split(' ');
    if (head[1] !== 'blob') throw new Error('not a blob: ' + head.join(' '));
    const size = Number(head[2]);
    out.set(h, Buffer.from(buf.subarray(nl + 1, nl + 1 + size)));
    i = nl + 1 + size + 1;
  }
  return out;
}

// ── the publish-scan ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
// The private names are built from pieces on purpose: this very file is scanned, and must not carry what it forbids.
const PRIVATE_PATHS = [
  // a PATH starts at a boundary — not inside a host name's path (developers.google.com/workspace/drive is Google's documentation, not an agent's workspace; 21 Dec 2026)
  [new RegExp('(?<![\\w.-])/sha' + 'red/', 'g'), 'a path on the private shared volume (private knowledge base, dashboards, sibling repositories)'],
  [new RegExp('(?<![\\w.-])/work' + 'space/', 'g'), 'a path in a private agent workspace'],
  [new RegExp('(?<![\\w.-])/tau' + 'rus/', 'g'), 'a path of the hosting platform'],
  [new RegExp('(?<![\\w.-])vault/(?:diary|tripwire|\\.ohana|github)', 'g'), 'a path inside the private vault'],
];
const PRIVATE_NAMES = [
  [new RegExp('Agent' + 'Ohana' + 'Bot', 'i'), 'the private chat bot'],
  [new RegExp('\\.ohana-tg-' + 'token'), 'the name of a private token file'],
  [new RegExp('\\bgro' + 'ka[\\w.+-]*@[\\w.-]+\\.[a-z]{2,}', 'i'), 'a mailbox of the night-admiral assistant'],
];
const ROUTE_KEY_SHA256 = 'f0e0d6ea21757766013dace673929565426f203821862215161732a61bb7be4a';   // the tree's dashboard route key: only its hash is kept here
const TAUR_HOST = new RegExp('\\b[a-z0-9][a-z0-9-]*\\.ta' + 'ur\\.link\\b', 'i');
const PAA = new RegExp(['paa-' + 'repro', 'PAA-SANCTUARY-' + 'REVIEW', 'LEFTY-SANCTUARY-' + 'LICENSE', 'sanctuary/' + 'reviews/'].join('|'));
const CODE_FILE = /\.(?:mjs|cjs|js|py|sh|ts)$/i;
const SHAPE_ONLY_IN_CODE = new Set(['kv-secret-field', 'env-secret-assignment']);   // an assignment to a variable called `password` is how code is written; in code only the SHAPE of a value counts
const TEXT_TOO_BIG = 8 * 1024 * 1024;

/** The raw findings of one text file: [{ rule, file, line, why, token? }]. `token` (the matched text) is for the allowlist only and is never printed. */
export function scanText(rel, text) {
  const out = [];
  const add = (rule, line, why, token) => out.push({ rule, file: rel, line, why, token });
  const lines = text.split('\n');
  const memo = new Map();
  lines.forEach((l, i) => {
    const n = i + 1;
    for (const [re, why] of PRIVATE_PATHS) { re.lastIndex = 0; for (let m; (m = re.exec(l));) add('private-path', n, why, l.slice(m.index, m.index + 60).split(/[\s"'`)\]>,;]/)[0]); }
    for (const [re, why] of PRIVATE_NAMES) { const m = re.exec(l); if (m) add('private-name', n, why, m[0]); }
    if (TAUR_HOST.test(l)) add('route-key', n, 'a hosted dashboard address (a capability URL)', (TAUR_HOST.exec(l) || [''])[0]);
    for (const m of l.matchAll(/(?<![a-z0-9])[a-z0-9]{8}(?![a-z0-9])/gi)) { if (sha256(m[0].toLowerCase()) === ROUTE_KEY_SHA256) add('route-key', n, 'the tree\'s dashboard route key', m[0]); }
    if (PAA.test(l)) add('review-repro', n, 'a reviewer\'s repro path or private review file');
    for (const a of emailProblems(l, PUBLIC_INBOXES)) add('email', n, 'an e-mail address that is not one of the two public inboxes', a.toLowerCase());
    if (shieldHits(l, undefined, memo)) add('shield', n, 'a word of the family shield');
  });
  const code = CODE_FILE.test(rel);
  for (const s of scanForSecrets(text, { path: rel })) if (!(code && SHAPE_ONLY_IN_CODE.has(s.rule))) add('secret', s.line, 'a token-/key-shaped string (' + s.rule + ')', s.rule);
  return out;
}

/** An allowlist entry: { rule, paths: [exact path | folder prefix ending in "/"], match?: [text a finding's token must start with (private-path, email: what is excused)], why }. */
export function loadAllow(root = REPO) {
  const p = join(root, 'tools', 'public-scan-allow.json');
  return existsSync(p) ? parseAllow(readFileSync(p, 'utf8')) : [];
}
export function parseAllow(text) {
  const j = JSON.parse(text);
  for (const e of j.entries) {
    if (!e.rule || !Array.isArray(e.paths) || !e.paths.length || typeof e.why !== 'string' || e.why.length < 25 || /\n/.test(e.why)) throw new Error('every allowlist entry names its rule, its exact paths and ONE sentence of why: ' + JSON.stringify(e).slice(0, 120));
    if (e.paths.some((x) => /[*?[\]{}]/.test(x))) throw new Error('allowlist paths are exact or a folder prefix, never a glob: ' + e.paths.join(' '));
  }
  return j.entries;
}
const entryCovers = (e, f) => e.rule === f.rule && e.paths.some((p) => (p.endsWith('/') ? f.file.startsWith(p) : f.file === p)) && (!e.match || e.match.some((m) => String(f.token || '').startsWith(m)));

/** Markdown links to a path the export leaves out (relative links only). */
export function danglingLinks(rel, text, isGone) {
  const out = [];
  text.split('\n').forEach((l, i) => {
    for (const m of l.matchAll(/\]\(([^)#\s]+)(?:#[^)]*)?\)/g)) {
      const href = m[1];
      if (/^[a-z][a-z0-9+.-]*:/i.test(href) || href.startsWith('/') || href.startsWith('#')) continue;
      const target = posix.normalize(posix.join(posix.dirname(rel), href.split('?')[0]));
      if (isGone(target)) out.push({ rule: 'dangling-link', file: rel, line: i + 1, why: 'a link to a file the export leaves out (' + target + ')' });
    }
  });
  return out;
}

const isBinary = (b) => b.includes(0);
/** Scan a directory: every text file. → { findings (after the allowlist), excused: n, stale: [entries], scanned, binary, total } */
export function scanTree(dir, { allow = [], isGone = () => false } = {}) {
  const files = [];
  const walk = (d) => { for (const n of readdirSync(d).sort()) { const p = join(d, n); const st = lstatSync(p); if (st.isSymbolicLink()) files.push({ rel: relative(dir, p).split(sep).join('/'), link: true }); else if (st.isDirectory()) walk(p); else files.push({ rel: relative(dir, p).split(sep).join('/'), abs: p, size: st.size }); } };
  walk(dir);
  const used = new Map(allow.map((e) => [e, 0]));
  const findings = []; let excused = 0; let scanned = 0; let binary = 0;
  for (const f of files) {
    if (f.rel === 'PUBLIC-EXPORT-MANIFEST.json') continue;
    if (f.link) { findings.push({ rule: 'symlink', file: f.rel, line: 0, why: 'a symbolic link (it could point anywhere)' }); continue; }
    if (f.size > TEXT_TOO_BIG) { binary++; continue; }
    const b = readFileSync(f.abs);
    if (isBinary(b)) { binary++; continue; }
    scanned++;
    const text = b.toString('utf8');
    const raw = [...scanText(f.rel, text), ...(/\.md$/i.test(f.rel) ? danglingLinks(f.rel, text, isGone) : [])];
    for (const x of raw) {
      const e = allow.find((en) => entryCovers(en, x));
      if (e) { used.set(e, used.get(e) + 1); excused++; continue; }
      findings.push({ rule: x.rule, file: x.file, line: x.line, why: x.why });
    }
  }
  return { findings, excused, stale: allow.filter((e) => !used.get(e)), scanned, binary, total: files.length };
}

// ── the export ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
const inside = (child, parent) => { const r = relative(parent, child); return r === '' || (!r.startsWith('..') && !r.startsWith(sep)); };

/** The private preview origin recorded in tools/preview-origin.txt → { host, id } (to be replaced by a placeholder) or null. */
function privateOrigin(map) {
  const b = map.get('tools/preview-origin.txt'); if (!b) return null;
  const m = new RegExp('https?://([a-z0-9.-]+\\.ta' + 'ur\\.link)\\b', 'i').exec(b.toString('utf8'));
  return m ? { host: m[1], id: m[1].replace(/\./g, '-') } : null;
}

/**
 * Build the export. → { out, files, manifest, scan }  (throws { exit, message } for a refusal).
 * `requireClean`: refuse when the working tree or the index differs from HEAD (the commit you would publish is not what is on disk).
 */
export function buildExport({ root = REPO, out, requireClean = false } = {}) {
  if (!out) throw Object.assign(new Error('--out DIR is required'), { exit: 1 });
  const outAbs = resolve(out);
  if (inside(outAbs, realpathSync(root)) || inside(outAbs, root)) throw Object.assign(new Error('the export folder must lie OUTSIDE the repository: ' + outAbs), { exit: 2 });
  if (existsSync(outAbs) && readdirSync(outAbs).length) throw Object.assign(new Error('the export folder is not empty: ' + outAbs + ' (an export never overwrites anything)'), { exit: 2 });
  const head = git(root, ['rev-parse', 'HEAD']).trim();
  const status = git(root, ['status', '--porcelain', '--untracked-files=no']).split('\n').filter(Boolean);
  if (requireClean && status.length) throw Object.assign(new Error('--require-clean: ' + status.length + ' tracked file(s) differ from HEAD (commit or stash first)'), { exit: 2 });
  const index = listIndex(root);
  // the policy files are read from the INDEX as well (never from the working tree): what is exported is judged by the rules that are committed
  const policy = new Map(index.filter((e) => e.path === 'tools/public-denylist.txt' || e.path === 'tools/public-scan-allow.json').map((e) => [e.path, e.hash]));
  const policyBlobs = readBlobs(root, [...policy.values()]);
  const policyText = (p) => (policy.has(p) ? policyBlobs.get(policy.get(p)).toString('utf8') : null);
  const denylist = policyText('tools/public-denylist.txt') !== null ? parseDenylist(policyText('tools/public-denylist.txt')) : [];
  const kept = []; const left = [];
  for (const e of index) {
    const why = excludedBecause(e.path, denylist);
    if (why) { left.push({ path: e.path, why }); continue; }
    if (e.mode === '120000') throw Object.assign(new Error('the index holds a symbolic link (' + e.path + '): an export never carries one'), { exit: 3 });
    kept.push(e);
  }
  const blobs = readBlobs(root, kept.map((e) => e.hash));
  const byPath = new Map(kept.map((e) => [e.path, blobs.get(e.hash)]));
  const po = privateOrigin(byPath);
  let rewritten = 0;
  const target = (p) => (po ? p.split(po.host).join(PLACEHOLDER_HOST) : p);
  mkdirSync(outAbs, { recursive: true });
  for (const e of kept) {
    let b = byPath.get(e.path);
    if (po && !isBinary(b)) { const t = b.toString('utf8'); if (t.includes(po.host) || t.includes(po.id)) { b = Buffer.from(t.split(po.host).join(PLACEHOLDER_HOST).split(po.id).join(PLACEHOLDER_HOST.replace(/\./g, '-')), 'utf8'); rewritten++; } }
    const dest = join(outAbs, target(e.path));
    mkdirSync(dirname(dest), { recursive: true });
    writeFileSync(dest, b);
    if (e.mode === '100755') chmodSync(dest, 0o755);
  }
  const gone = (p) => EXCLUDED_DIRS.some((d) => p.startsWith(d)) || EXCLUDED_FILES.includes(p) || denylist.some((d) => (d.path && d.path === p) || (d.prefix && p.startsWith(d.prefix)));
  const allow = policyText('tools/public-scan-allow.json') !== null ? parseAllow(policyText('tools/public-scan-allow.json')) : [];
  const scan = scanTree(outAbs, { allow, isGone: gone });
  const files = kept.map((e) => target(e.path)).sort();
  const manifest = {
    spec: 'ohana-public-export/0.1',
    note: 'Built by tools/export-public.mjs from the git INDEX. Nothing was pushed, published or announced (law L19): publishing is a manual step, docs/PUBLISHING.md.',
    source: { head, tracked_changes_against_head: status.length, built_from: 'git ls-files (the index), never the working tree' },
    files: { count: files.length, list_sha256: sha256(files.join('\n') + '\n') },
    left_out: { count: left.length, folders: [...EXCLUDED_DIRS], files: [...EXCLUDED_FILES], denylist: denylist.map((d) => d.path || d.prefix) },
    rewrites: { files: rewritten, what: po ? 'the staged preview\'s private dashboard host was replaced by ' + PLACEHOLDER_HOST : 'none' },
    scan: { rules: ['private-path', 'private-name', 'route-key', 'review-repro', 'email', 'shield', 'secret', 'dangling-link', 'symlink'], text_files: scan.scanned, binary_files: scan.binary, findings: scan.findings.length, excused_by_allowlist: scan.excused, stale_allowlist_entries: scan.stale.length },
  };
  writeFileSync(join(outAbs, 'PUBLIC-EXPORT-MANIFEST.json'), JSON.stringify(manifest, null, 2) + '\n');
  return { out: outAbs, files, left, manifest, scan };
}

// ── CLI ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
const fmt = (f) => `${f.file}:${f.line}  ${f.rule}  ${f.why}`;
function report(scan, json) {
  if (json) return;
  for (const f of scan.findings.slice(0, 400)) console.log(fmt(f));
  if (scan.findings.length > 400) console.log(`… and ${scan.findings.length - 400} more`);
  for (const e of scan.stale) console.log(`note: the allowlist entry for ${e.rule} (${e.paths[0]}…) excused nothing — delete it`);
}
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const args = process.argv.slice(2);
  const opt = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : null; };
  const json = args.includes('--json');
  if (args.includes('--help') || args.includes('-h') || !args.length) { console.log('usage: node tools/export-public.mjs --out DIR [--require-clean] [--json]\n       node tools/export-public.mjs --scan DIR [--json]\n(it builds a clean export from the git index and scans it; it never pushes or publishes — see docs/PUBLISHING.md)'); process.exit(args.length ? 0 : 1); }
  try {
    if (opt('--scan')) {
      const dir = resolve(opt('--scan'));
      const allow = loadAllow(REPO); const denylist = loadDenylist(REPO);
      const scan = scanTree(dir, { allow, isGone: (p) => !!excludedBecause(p, denylist) });
      if (json) console.log(JSON.stringify({ findings: scan.findings, scanned: scan.scanned }, null, 2)); else { report(scan, json); console.log(`publish-scan: ${scan.scanned} text files · ${scan.findings.length} finding(s) · ${scan.excused} excused by the allowlist`); }
      process.exit(scan.findings.length ? 3 : 0);
    }
    if (!opt('--out')) { console.error('usage: node tools/export-public.mjs --out DIR  (or --scan DIR)'); process.exit(1); }
    const r = buildExport({ root: REPO, out: opt('--out'), requireClean: args.includes('--require-clean') });
    if (json) console.log(JSON.stringify({ out: r.out, manifest: r.manifest, findings: r.scan.findings }, null, 2));
    else {
      report(r.scan, json);
      console.log(`export: ${r.manifest.files.count} files → ${r.out}`);
      console.log(`  file list sha256 ${r.manifest.files.list_sha256}`);
      console.log(`  left out ${r.manifest.left_out.count} (docs/tasks/, docs/INTEGRATION-ISSUES.md, tools/public-denylist.txt) · rewrites ${r.manifest.rewrites.files}`);
      console.log(`  publish-scan: ${r.scan.scanned} text files · ${r.scan.binary} binary (not read) · ${r.scan.findings.length} finding(s) · ${r.scan.excused} excused by tools/public-scan-allow.json`);
      console.log(r.scan.findings.length ? 'REFUSED: the export is NOT fit to publish (exit 3). Nothing was pushed.' : 'clean. Nothing was pushed or published: docs/PUBLISHING.md says what Shaka blesses and the exact commands.');
    }
    process.exit(r.scan.findings.length ? 3 : 0);
  } catch (e) {
    console.error('export-public: ' + (e && e.message ? e.message : e));
    process.exit(e && e.exit ? e.exit : 1);
  }
}
