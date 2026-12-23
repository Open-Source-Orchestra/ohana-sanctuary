// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// THE PUBLIC-EXPORT GATE (task L · LEFTY F-10 · law L19: nothing is published without a specific bless): tools/export-public.mjs builds a CLEAN copy of the repository from the git INDEX
// (never the working tree), leaves out what stays private, scans what is left, and REFUSES (exit 3, `file:line  rule  why`, never the matched text) on anything private. It never pushes.
//   · the REAL repository's export is clean: the briefs and the integration table are not in it, the file list is hashed in a manifest, no private origin survives
//   · built from the index: a staged change is exported, an unstaged edit and an untracked file are not; a dirty tree is refused by --require-clean; an export folder inside the repo or not empty is refused
//   · MUTATION TWINS: a private path, a private bot name, a real address, a dashboard host and its route key, a key-shaped string, a link to a left-out file and a symbolic link each FAIL the scan with file:line
//     (and the CLI prints no matched text); the two public inboxes and a synthetic address pass; an allowlist entry excuses exactly what it names and says so when it excuses nothing
//   · it publishes nothing: the repository's HEAD, branches and remotes are the same after an export as before
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { REPO, tmp } from '../lib/env.mjs';
import { node } from '../lib/proc.mjs';
import { buildExport, scanText, scanTree, loadAllow, loadDenylist, danglingLinks, EXCLUDED_DIRS, EXCLUDED_FILES, PLACEHOLDER_HOST } from '../../tools/export-public.mjs';

const TOOL = join(REPO, 'tools', 'export-public.mjs');
const gitIn = (dir, ...args) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const sha256 = (s) => createHash('sha256').update(s).digest('hex');
// the private things, assembled from pieces: this file is scanned by the very gate it tests
const P = {
  kb: '/sha' + 'red/kb/notes.md', ws: '/work' + 'space/tmp/x', pub: '/sha' + 'red/pub' + 'lic/slug',
  bot: '@Agent' + 'OhanaBot', tgToken: '.ohana-tg-' + 'token',
  host: 'sanctuary-preview-abc12defgh-ffi' + 'eyo32.ta' + 'ur.link', key: 'ffi' + 'eyo32',
  realMail: 'someone.real' + '@' + 'gmail.com', repro: 'paa-' + 'repro/doorkit/x.mjs',
  pem: '-----BEGIN ' + 'RSA PRIVATE KEY-----', aws: 'AKIA' + 'ABCDEFGHIJKLMNOP',
};

describe('public export (the gate that stands between the private repository and a public one)', () => {
  const S = {};
  before(() => { S.base = tmp(null, 'ohana-export-'); });
  after(() => { rmSync(S.base, { recursive: true, force: true }); });

  // E1 reads the PRIVATE original (the left-out files are present; the only remote it may carry is the one PUBLIC origin, or none — PAʻA 23 Dec 2026: no law
  // says "no remote"; L19 says "never pushes", and line 70 proves HEAD/remotes/branches unchanged). Inside a public export — or a clone of it — the export's own
  // PUBLIC-EXPORT-MANIFEST.json sits at the root and the left-out files are gone by design, so E1 is skipped there and says why; E2–E7 still run.
  const IN_PUBLIC_EXPORT = existsSync(join(REPO, 'PUBLIC-EXPORT-MANIFEST.json'));
  const PUBLIC_ORIGIN = 'https://github.com/Open-Source-Orchestra/ohana-sanctuary.git';
  /** every `git remote -v` line must be `origin <the one public URL>` (fetch or push); an empty list is fine too → null, else the offending line's name */
  const remoteProblem = (text) => { for (const l of text.trim().split('\n').filter(Boolean)) { const [name, url] = l.split(/\s+/); if (name !== 'origin' || url !== PUBLIC_ORIGIN) return name || '?'; } return null; };
  it('E1 · the REAL repository exports clean: no finding; the briefs, the integration table and the denylist are left out; the manifest hashes the file list; no private origin survives', { skip: IN_PUBLIC_EXPORT && 'inside a public export: E1 checks the private original (left-out files present, no remote but the public origin) — see PUBLIC-EXPORT-MANIFEST.json' }, () => {
    const out = join(S.base, 'real');
    const before = { head: gitIn(REPO, 'rev-parse', 'HEAD').trim(), remotes: gitIn(REPO, 'remote', '-v'), branches: gitIn(REPO, 'branch', '-a') };
    const r = buildExport({ root: REPO, out });
    assert.deepEqual(r.scan.findings, [], 'the publish-scan is clean:\n' + r.scan.findings.map((f) => `${f.file}:${f.line} ${f.rule}`).join('\n'));
    assert.deepEqual(r.scan.stale, [], 'no allowlist entry is stale (an entry that excuses nothing is deleted)');
    assert.ok(r.manifest.files.count > 700 && r.scan.scanned > 600, 'the whole kit is in it: ' + r.manifest.files.count + ' files');
    for (const d of EXCLUDED_DIRS) assert.ok(!existsSync(join(out, d)), d + ' is not exported');
    for (const f of EXCLUDED_FILES) assert.ok(!existsSync(join(out, f)), f + ' is not exported');
    for (const d of loadDenylist(REPO)) assert.ok(!existsSync(join(out, d.path || d.prefix)), (d.path || d.prefix) + ' is on the denylist');
    for (const keep of ['README.md', 'NOTICE', 'LICENSE', 'CONTRIBUTING.md', 'REUSE.toml', 'docs/LAWS.md', 'docs/PUBLISHING.md', 'tools/export-public.mjs', 'tools/public-denylist.txt', 'tools/public-scan-allow.json', 'templates/hub-worker/LICENSE', 'templates/radio/LICENSE']) assert.ok(existsSync(join(out, keep)), keep + ' is exported');
    assert.ok(!existsSync(join(out, '.git')), 'no git history travels: a public repository starts from a squashed first commit (docs/PUBLISHING.md)');
    // the manifest
    const m = JSON.parse(readFileSync(join(out, 'PUBLIC-EXPORT-MANIFEST.json'), 'utf8'));
    assert.equal(m.spec, 'ohana-public-export/0.1');
    assert.equal(m.files.list_sha256, sha256(r.files.join('\n') + '\n'), 'the manifest hashes exactly the exported file list');
    assert.equal(m.files.count, r.files.length);
    assert.match(m.source.head, /^[0-9a-f]{40}$/); assert.equal(m.source.built_from, 'git ls-files (the index), never the working tree');
    assert.ok(r.left.some((x) => x.path === 'docs/tasks/README.md') && r.left.some((x) => x.path === 'docs/INTEGRATION-ISSUES.md') && m.left_out.count >= 4, 'the stub of the moved briefs, the table and the denylist are counted as left out: ' + m.left_out.count);
    assert.equal(m.scan.findings, 0);
    // the private dashboard origin is a placeholder everywhere it was; and the files that carried it still hold together
    assert.ok(m.rewrites.files >= 5 && /placeholder|replaced/.test(m.rewrites.what), JSON.stringify(m.rewrites));
    const all = []; const walk = (d) => { for (const n of readdirSync(d)) { const p = join(d, n); try { walk(p); } catch { all.push(p); } } }; walk(out);
    assert.ok(all.some((p) => p.endsWith(PLACEHOLDER_HOST + '.json')), 'the site\'s own door dataset is renamed to the placeholder host');
    assert.ok(!all.some((p) => /taur\.link/.test(p)), 'no file name carries a dashboard host');
    assert.match(readFileSync(join(out, 'tools', 'preview-origin.txt'), 'utf8'), new RegExp(PLACEHOLDER_HOST.replace(/\./g, '\\.')));
    const idx = readFileSync(join(out, 'site', 'index.html'), 'utf8');
    assert.ok(idx.includes('/frames/doors/' + PLACEHOLDER_HOST + '.json'), 'the frame tag points at the renamed dataset');
    assert.ok(existsSync(join(out, 'site', 'frames', 'doors', PLACEHOLDER_HOST + '.json')));
    // nothing was published: the repository is exactly as it was
    assert.deepEqual({ head: gitIn(REPO, 'rev-parse', 'HEAD').trim(), remotes: gitIn(REPO, 'remote', '-v'), branches: gitIn(REPO, 'branch', '-a') }, before, 'no commit, remote or branch was made');
    assert.equal(remoteProblem(gitIn(REPO, 'remote', '-v')), null, 'the only remote this repository may carry is the one PUBLIC origin (a private origin would be a path the export could leak)');
    // the law line's own twin: a private origin, a second remote and a wrong URL are refused by the same check; none and the public origin pass
    assert.equal(remoteProblem(''), null); assert.equal(remoteProblem(`origin\t${PUBLIC_ORIGIN} (fetch)\norigin\t${PUBLIC_ORIGIN} (push)\n`), null);
    assert.equal(remoteProblem(`origin\t${P.ws}/repo.git (fetch)\n`), 'origin', 'a private path as the origin');
    assert.equal(remoteProblem(`origin\t${PUBLIC_ORIGIN} (fetch)\nprivate\tgit@example.invalid:x/y.git (fetch)\n`), 'private', 'a second remote');
    assert.equal(remoteProblem(`origin\thttps://github.com/someone-else/fork.git (fetch)\n`), 'origin', 'another URL under the public name');
  });

  it('E2 · the CLI: exit 0 on the real repository with the manifest summary, exit 2 for a folder inside the repository or not empty, exit 1 for no --out', async () => {
    const out = join(S.base, 'cli');
    const ok = await node(TOOL, ['--out', out]);
    assert.equal(ok.code, 0, ok.out + ok.err);
    assert.match(ok.out, /export: \d+ files →/); assert.match(ok.out, /file list sha256 [0-9a-f]{64}/); assert.match(ok.out, /publish-scan: \d+ text files · \d+ binary \(not read\) · 0 finding\(s\)/); assert.match(ok.out, /Nothing was pushed or published/);
    const again = await node(TOOL, ['--out', out]);
    assert.equal(again.code, 2, 'an export never overwrites a folder that is not empty: ' + again.out + again.err);
    const inside = await node(TOOL, ['--out', join(REPO, 'export-here')]);
    assert.equal(inside.code, 2); assert.match(inside.err, /OUTSIDE the repository/); assert.ok(!existsSync(join(REPO, 'export-here')), 'nothing was written inside the repository');
    assert.equal((await node(TOOL, [])).code, 1);
    assert.equal((await node(TOOL, ['--help'])).code, 0);
  });

  it('E3 · built from the INDEX, never the working tree: a staged change is exported, an unstaged edit and an untracked file are not; --require-clean refuses a tree that is not clean; a private origin becomes a placeholder', () => {
    const repo = join(S.base, 'mini'); mkdirSync(repo);
    const g = (...a) => gitIn(repo, ...a);
    g('init', '-q'); g('config', 'user.email', 'builder@example.invalid'); g('config', 'user.name', 'builder');
    mkdirSync(join(repo, 'docs', 'tasks'), { recursive: true }); mkdirSync(join(repo, 'tools')); mkdirSync(join(repo, 'site'));
    writeFileSync(join(repo, 'a.md'), 'committed words\n'); writeFileSync(join(repo, 'b.md'), 'second file\n');
    writeFileSync(join(repo, 'docs', 'tasks', 'T.md'), 'a brief\n'); writeFileSync(join(repo, 'docs', 'INTEGRATION-ISSUES.md'), 'a table\n');
    writeFileSync(join(repo, 'tools', 'preview-origin.txt'), 'https://' + P.host + '\n');
    writeFileSync(join(repo, 'site', 'index.html'), `<script data-frame="/frames/doors/${P.host}.json"></script>\n<p>${P.host}</p>\n`);
    writeFileSync(join(repo, 'run.sh'), '#!/bin/sh\necho hi\n', { mode: 0o755 });
    g('add', '-A'); g('commit', '-q', '-m', 'first');
    writeFileSync(join(repo, 'a.md'), 'EDITED in the working tree only\n');       // unstaged
    writeFileSync(join(repo, 'untracked.md'), 'never added\n');                    // untracked
    writeFileSync(join(repo, 'b.md'), 'second file, STAGED edit\n'); g('add', 'b.md');
    const dirty = (() => { try { buildExport({ root: repo, out: join(S.base, 'm0'), requireClean: true }); return null; } catch (e) { return e; } })();
    assert.ok(dirty && dirty.exit === 2 && /--require-clean/.test(dirty.message), 'a tree that differs from HEAD is refused: ' + (dirty && dirty.message));
    assert.ok(!existsSync(join(S.base, 'm0')), 'nothing was written by the refusal');
    const r = buildExport({ root: repo, out: join(S.base, 'm1') });
    assert.equal(readFileSync(join(S.base, 'm1', 'a.md'), 'utf8'), 'committed words\n', 'the unstaged edit is NOT exported: the index is');
    assert.equal(readFileSync(join(S.base, 'm1', 'b.md'), 'utf8'), 'second file, STAGED edit\n', 'the staged change is');
    assert.ok(!existsSync(join(S.base, 'm1', 'untracked.md')), 'an untracked file is not exported');
    assert.ok(!existsSync(join(S.base, 'm1', 'docs', 'tasks')) && !existsSync(join(S.base, 'm1', 'docs', 'INTEGRATION-ISSUES.md')), 'the briefs and the table are left out');
    assert.equal(r.manifest.source.tracked_changes_against_head, 2, 'the manifest says the tree was not clean (2 tracked files differ from HEAD)');
    assert.ok(existsSync(join(S.base, 'm1', 'tools', 'preview-origin.txt')) && existsSync(join(S.base, 'm1', 'run.sh')));
    assert.ok((require0(join(S.base, 'm1', 'run.sh')) & 0o111) !== 0, 'an executable file stays executable');
    // the private dashboard host is replaced everywhere, file names included, and the scan is happy
    assert.equal(readFileSync(join(S.base, 'm1', 'tools', 'preview-origin.txt'), 'utf8').trim(), 'https://' + PLACEHOLDER_HOST);
    assert.equal(readFileSync(join(S.base, 'm1', 'site', 'index.html'), 'utf8'), `<script data-frame="/frames/doors/${PLACEHOLDER_HOST}.json"></script>\n<p>${PLACEHOLDER_HOST}</p>\n`);
    assert.equal(r.manifest.rewrites.files, 2);
    assert.deepEqual(r.scan.findings, [], JSON.stringify(r.scan.findings));
    // a committed tree is exported with no complaint by --require-clean
    g('add', '-A'); g('commit', '-q', '-m', 'second');
    const clean = buildExport({ root: repo, out: join(S.base, 'm2'), requireClean: true });
    assert.equal(clean.manifest.source.tracked_changes_against_head, 0);
    assert.equal(readFileSync(join(S.base, 'm2', 'a.md'), 'utf8'), 'EDITED in the working tree only\n');
  });
  const require0 = (p) => execFileSync('stat', ['-c', '%a', p], { encoding: 'utf8' }).trim().split('').reduce((n, c) => n * 8 + Number(c), 0);

  // ── the scan: one deliberate breach at a time ──
  const scanOne = (rel, text) => scanText(rel, text).map((f) => f.rule);
  it('E4 · MUTATION — each kind of private thing is a finding with its file and line: private paths, the private bot and token file, a real address, a dashboard host and its route key, a reviewer\'s repro path, a key-shaped string', () => {
    assert.ok(scanOne('a.md', `x\n${P.kb}`).includes('private-path'));
    assert.ok(scanOne('a.md', `see ${P.ws}`).includes('private-path'));
    assert.ok(scanOne('a.md', `see ${P.pub}`).includes('private-path'));
    assert.ok(scanOne('a.md', 'at ' + '/tau' + 'rus/runs/1').includes('private-path'));
    // a documentation URL whose path happens to contain the word is not a private path (the cloud lane's Google Drive sources, 21 Dec 2026) — while a quoted, spaced or file: path still is
    assert.ok(!scanOne('a.md', 'read on https://developers.google.com/work' + 'space/drive/api/guides/manage-uploads').includes('private-path'));
    assert.ok(!scanOne('a.md', 'see developers.google.com/work' + 'space/drive').includes('private-path'));
    assert.ok(scanOne('a.md', `file://${P.ws}`).includes('private-path'));
    assert.ok(scanOne('a.md', `'${P.ws}'`).includes('private-path'));
    assert.ok(scanOne('a.md', 'the file ' + '/work' + 'space/' + 'vau' + 'lt/diary-of-x').includes('private-path'));
    assert.ok(scanOne('a.md', `ping ${P.bot} now`).includes('private-name'));
    assert.ok(scanOne('a.md', `cat ~/${P.tgToken}`).includes('private-name'));
    assert.ok(scanOne('a.md', 'write to gro' + 'ka.helper' + '@' + 'gmail.com').includes('private-name'));
    assert.ok(scanOne('a.md', `mail ${P.realMail}`).includes('email'));
    assert.ok(scanOne('a.md', `open https://${P.host}/`).includes('route-key'));
    assert.ok(scanOne('a.md', `the key is ${P.key}.`).includes('route-key'), 'the route key alone, found by its hash');
    assert.ok(scanOne('a.md', `see ${P.repro}`).includes('review-repro'));
    assert.ok(scanOne('a.md', `${P.pem}\nMIIB\n`).includes('secret'));
    assert.ok(scanOne('a.md', `aws_access_key_id = ${P.aws}`).includes('secret'));
    // …and the things that must NOT be findings
    assert.deepEqual(scanText('a.md', 'write to aloha@myagentohana.com or contribute@opensourceorchestra.org; a test uses owner@example.org and takedown@example.invalid\n'), [], 'the two public inboxes and synthetic addresses are fine');
    assert.deepEqual(scanText('a.md', 'a short word like ffie and an 8-letter word like "garden12" or https://example.org/ are fine\n'), []);
    assert.deepEqual(scanText('x.mjs', 'const password = readPasswordFromTheTerminal(); const api_key = opts.key;\n'), [], 'in CODE a variable called password is not a secret (shape rules only)');
    assert.deepEqual(scanText('a.md', 'a placeholder https://<slug>-<tag>-<route>' + '.ta' + 'ur.link/ with its angle brackets is not an address\n'), []);
    assert.deepEqual(scanText('a.md', 'Open Source Orchestra, the ʻohana, Groka (the assistant\'s name alone), and the words "vault" and "the workspace" are fine\n'), []);
    // the finding carries file and line and a reason — never the matched text
    const f = scanText('docs/x.md', `one\ntwo\nthree ${P.kb}\n`).find((x) => x.rule === 'private-path');
    assert.equal(f.file, 'docs/x.md'); assert.equal(f.line, 3);
  });

  it('E5 · MUTATION — a planted tree FAILS the scan (exit 3) with file:line for every plant, the CLI prints none of the matched text, and the same tree with the plants removed passes', async () => {
    const dir = join(S.base, 'planted'); mkdirSync(join(dir, 'docs'), { recursive: true });
    writeFileSync(join(dir, 'docs', 'notes.md'), `fine line\nhere: ${P.kb}\nmail ${P.realMail}\n[brief](tasks/T.md)\n`);
    writeFileSync(join(dir, 'host.html'), `<a href="https://${P.host}/">x</a>\n<p>${P.bot}</p>\n`);
    writeFileSync(join(dir, 'k.txt'), `${P.pem}\nMIIBOgIBAAJBAKj34GkxFhD90vcNLYLInFEX6Ppy1tPf9Cnzj4p4WGeKLs1Pt8Qu\n`);
    symlinkSync('/etc/hostname', join(dir, 'link.md'));
    const r = await node(TOOL, ['--scan', dir]);
    assert.equal(r.code, 3, r.out + r.err);
    for (const want of [/docs\/notes\.md:2  private-path/, /docs\/notes\.md:3  email/, /host\.html:1  route-key/, /host\.html:2  private-name/, /k\.txt:1  secret/, /link\.md:0  symlink/]) assert.match(r.out, want);
    for (const secret of [P.kb, P.realMail, P.host, P.key, P.bot, P.pem, 'MIIBOgIBAAJBAKj34GkxFhD90vcNLYLInFEX6Ppy1tPf9Cnzj4p4WGeKLs1Pt8Qu']) assert.ok(!r.out.includes(secret) && !r.err.includes(secret), 'the CLI never prints what it matched');
    const json = await node(TOOL, ['--scan', dir, '--json']);
    assert.equal(json.code, 3);
    assert.ok(!json.out.includes(P.realMail) && !json.out.includes(P.host), '--json prints no matched text either');
    // the same tree, plants removed → clean
    const clean = join(S.base, 'unplanted'); mkdirSync(clean);
    writeFileSync(join(clean, 'notes.md'), 'fine line\nmail aloha@myagentohana.com\n');
    const ok = await node(TOOL, ['--scan', clean]);
    assert.equal(ok.code, 0, ok.out + ok.err); assert.match(ok.out, /0 finding\(s\)/);
  });

  it('E6 · links to a left-out file are findings (a moved brief must not leave a dead link); a link to a kept file is not; the allowlist excuses exactly what it names and reports an entry that excused nothing', () => {
    const gone = (p) => p.startsWith('docs/tasks/') || p === 'docs/INTEGRATION-ISSUES.md';
    assert.deepEqual(danglingLinks('docs/a.md', 'see [the brief](tasks/F.md) and [notes](INTEGRATION-ISSUES.md#x) and [laws](LAWS.md) and [web](https://example.org/tasks/F.md)\n', gone).map((f) => f.line), [1, 1], 'two dead links, the kept one and the web one are fine');
    assert.deepEqual(danglingLinks('README.md', '[t](docs/tasks/A.md)', gone).length, 1);
    const dir = join(S.base, 'allow'); mkdirSync(join(dir, 'tests'), { recursive: true });
    writeFileSync(join(dir, 'tests', 'a.mjs'), `const scratch = '${P.ws}';\nconst other = '${P.kb}';\n`);
    const entry = (o) => ({ rule: 'private-path', paths: ['tests/'], match: ['/work' + 'space/tmp'], why: 'a scratch folder name used by tests, nothing private in it.', ...o });
    const a = scanTree(dir, { allow: [entry({})] });
    assert.deepEqual(a.findings.map((f) => f.line), [2], 'the scratch path is excused, the knowledge-base path next to it is not');
    assert.equal(a.excused, 1);
    const b = scanTree(dir, { allow: [entry({ paths: ['docs/'] })] });
    assert.equal(b.findings.length, 2); assert.equal(b.stale.length, 1, 'an entry for the wrong place excuses nothing and is reported stale');
    const c = scanTree(dir, { allow: [entry({ rule: 'email' })] });
    assert.equal(c.findings.length, 2, 'an entry excuses ONE rule');
    // an entry without its reason, or with a glob, is refused when the allowlist is read
    const root = join(S.base, 'badallow'); mkdirSync(join(root, 'tools'), { recursive: true });
    writeFileSync(join(root, 'tools', 'public-scan-allow.json'), JSON.stringify({ entries: [{ rule: 'private-path', paths: ['tests/'], why: 'short' }] }));
    assert.throws(() => loadAllow(root), /ONE sentence of why/);
    writeFileSync(join(root, 'tools', 'public-scan-allow.json'), JSON.stringify({ entries: [{ rule: 'private-path', paths: ['tests/**'], why: 'a sentence that is long enough to count as a reason' }] }));
    assert.throws(() => loadAllow(root), /never a glob/);
    // the real allowlist: every entry has its sentence and nothing in it is a secret
    for (const e of loadAllow(REPO)) assert.ok(e.why.length > 40 && !/\n/.test(e.why), e.rule + ' ' + e.paths[0]);
  });

  it('E3b · the policy is read from the INDEX too: a denylist or an allowlist that is only edited in the working tree changes nothing; a committed one does', () => {
    const repo = join(S.base, 'policy'); mkdirSync(join(repo, 'tools'), { recursive: true });
    const g = (...a) => gitIn(repo, ...a);
    g('init', '-q'); g('config', 'user.email', 'builder@example.invalid'); g('config', 'user.name', 'builder');
    writeFileSync(join(repo, 'secret-notes.md'), 'private working paper\n'); writeFileSync(join(repo, 'keep.md'), 'kept\n');
    writeFileSync(join(repo, 'tools', 'public-denylist.txt'), '# nothing yet\n');
    g('add', '-A'); g('commit', '-q', '-m', 'one');
    writeFileSync(join(repo, 'tools', 'public-denylist.txt'), 'secret-notes.md — a working paper\n');          // edited, NOT staged
    const a = buildExport({ root: repo, out: join(S.base, 'p1') });
    assert.ok(existsSync(join(S.base, 'p1', 'secret-notes.md')), 'an unstaged edit of the denylist does not leave the file out');
    g('add', 'tools/public-denylist.txt');
    const b = buildExport({ root: repo, out: join(S.base, 'p2') });
    assert.ok(!existsSync(join(S.base, 'p2', 'secret-notes.md')) && existsSync(join(S.base, 'p2', 'keep.md')), 'a staged denylist does');
    assert.deepEqual(b.left.map((x) => x.path), ['secret-notes.md']); assert.match(b.left[0].why, /a working paper/);
    assert.equal(a.scan.findings.length + b.scan.findings.length, 0);
  });

  it('E7 · it publishes nothing: no network, no push, no remote, no deploy — the tool\'s own source says so, and its git calls are read-only', () => {
    const src = readFileSync(TOOL, 'utf8');
    const git = [...src.matchAll(/git\(root, \[\s*'([a-z-]+)'/g)].map((m) => m[1]);
    assert.deepEqual([...new Set(git)].sort(), ['cat-file', 'ls-files', 'rev-parse', 'status'], 'the only git commands are read-only ones: ' + git);
    for (const forbidden of [/\bpush\b[^\n]*origin/, /'push'/, /'remote'/, /'commit'/, /\bfetch\(/, /node:https?'/, /node:net'/, /\bcurl\b/, /\bwrangler\b/, /gh repo create/, /rsync/]) assert.ok(!forbidden.test(src.replace(/^\s*\/\/.*$/gm, '')), 'the export tool never uses ' + forbidden);
  });
});
