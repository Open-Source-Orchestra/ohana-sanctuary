// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// LAW L4 — DEFAULT DENY (CROPS · 29 Oct): only allowlisted paths enter a capsule; an unknown file is excluded AND reported. Test id: laws/default-deny.
//   · THE CHECKER (pure, so it can be mutated): every `included` path matches the allowlist and is a regular file of the source; every other entry of the source is in `blocked` (or sits under a pruned
//     directory that is) with a reason from the stable vocabulary; nothing is dropped silently
//   · BOTH IMPLEMENTATIONS through their real command lines (`capsule create`, `ohcap create`) on a tree of unknown files at the top, in unknown directories, with odd names (dotfiles, spaces, unicode, very
//     long, `..`-looking, case variants of the allowed folders), symlinks (to a file, a folder, outside) and a fifo: none enters; each is reported; the two implementations agree BYTE FOR BYTE on what was
//     included and blocked — and agree on the refusals (a case collision, a tree with nothing allowed)
//   · THE DOOR KIT (`deriveSandbox`): README, docs, binary and denied paths are reported and never copied; every mapped path is a normalized, allowlisted one
//   · THE RESERVE: files outside the layout of an agent pack never reach the sandbox (`ohana sanctuary init` on a door whose pack holds a README, docs, a binary, a link and a stray folder; and the Reserve's
//     own `register` on a pack with a fifo and a symlink)
// MUTATION TWINS: the very same checker, handed a capsule made with an allow-everything policy (`--allow '**'`), FLAGS the unknown files; a doctored report that lost a blocked entry is flagged too.
// OHANA_LAWS_COLLECT=1 prints every violation as `LAW-L4 <path>:<line> <text>` and does not fail.
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { REPO, tmp, listFiles } from '../lib/env.mjs';
import { ohana, run } from '../lib/proc.mjs';
import { buildDoor } from '../lib/door.mjs';
import { settle, violation } from '../lib/lint-core.mjs';
import { makeKeys, buildTree, createVia } from '../lib/capsule-cli-helpers.mjs';
import { DEFAULT_ALLOW, matchGlob } from '../../packages/capsule-core/src/index.mjs';
import { deriveSandbox, SANDBOX_RULE } from '../../packages/door-kit/src/kit/sandbox.mjs';
import { closeWorld, makeWorld } from '../../packages/reserve/test/helpers/world.mjs';
import { cleanupAfterAll } from '../../packages/reserve/test/helpers/tmp.mjs';

cleanupAfterAll();
const S = {};
const worlds = [];
after(async () => { for (const w of worlds) await closeWorld(w); });
const lineIn = (rel, re) => { try { const t = readFileSync(join(REPO, rel), 'utf8'); const m = re.exec(t); return m ? t.slice(0, m.index).split('\n').length : 1; } catch { return 1; } };

const ALLOW = ['core/**', 'memory/**', 'project-packs/**', 'skills/**', 'tasks/**'];
const allowed = (p) => ALLOW.some((g) => matchGlob(g, p));
const REASON = /^(?:not-allowed|deny:(?:builtin|policy)|symlink|not-regular-file|too-large|unreadable:[a-z-]+|unsafe-path:[a-z0-9-]+|secret:[a-z0-9-]+)$/;

/**
 * THE CHECKER (pure). `entries` = what the source tree holds ({ path, kind: 'file' | 'symlink' | 'fifo' | 'dir' }), `report` = { included, blocked } of the capsule made from it.
 * → problems[] (empty = the law holds).
 */
export function defaultDenyProblems(entries, report) {
  const problems = [];
  const inc = new Map(report.included.map((f) => [f.path, f])); const blocked = new Map(report.blocked.map((b) => [b.path, b]));
  const nfc = (p) => p.normalize('NFC');                               // a capsule path is always NFC: a file named in NFD is reported under its NFC name
  const byPath = new Map(entries.map((e) => [nfc(e.path), e]));
  for (const f of report.included) {
    if (!allowed(f.path)) problems.push(`${f.path} ENTERED the capsule but is not on the allowlist`);
    const e = byPath.get(f.path);
    if (!e) problems.push(`${f.path} is in the capsule but not in the source`);
    else if (e.kind !== 'file') problems.push(`${f.path} (a ${e.kind}) entered the capsule: only regular files may`);
  }
  const prunedDirs = [...blocked.keys()].filter((p) => p.endsWith('/'));
  for (const e of entries) {
    if (e.kind === 'dir' || inc.has(nfc(e.path))) continue;
    if (blocked.has(nfc(e.path)) || blocked.has(e.path) || prunedDirs.some((d) => nfc(e.path).startsWith(d))) continue;
    problems.push(`${e.path} was left out but NOT REPORTED`);
  }
  for (const b of report.blocked) {
    if (!REASON.test(b.reason)) problems.push(`${b.path}: the reason "${b.reason}" is not in the stable vocabulary`);
    if (b.action !== 'excluded') problems.push(`${b.path}: action "${b.action}" (expected "excluded")`);
    if (inc.has(b.path)) problems.push(`${b.path} is both included and blocked`);
  }
  return problems;
}
const kindOf = (e) => (e.symlink !== undefined ? 'symlink' : e.fifo ? 'fifo' : e.dir ? 'dir' : 'file');
const toEntries = (list) => list.map((e) => ({ path: e.path, kind: kindOf(e) }));
const canon = (r) => JSON.stringify({ included: r.included, blocked: r.blocked });

const LONG = 'n'.repeat(200);
const RICH = [
  { path: 'core/SOUL.md', content: '# Soul\n\nI am a machine.\n' }, { path: 'core/fork.json', content: '{}\n' },
  { path: 'memory/ok.md', content: 'ok\n' },
  { path: 'memory/.hidden', content: 'a dotfile\n' }, { path: 'memory/with space.md', content: 'spaces\n' }, { path: 'memory/ünï-cödé-日本.md', content: 'unicode\n' },
  { path: 'memory/' + LONG + '.md', content: 'a very long name\n' }, { path: 'memory/..dots.md', content: 'dots\n' }, { path: 'memory/a..b.md', content: 'dots\n' },
  { path: 'memory/empty.md', content: '' }, { path: 'memory/exec.sh', content: '#!/bin/sh\n', mode: 0o755 },
  { path: 'project-packs/example.org/memory/a.md', content: 'p\n' }, { path: 'skills/s/skill.json', content: '{}\n' }, { path: 'tasks/t.json', content: '{}\n' },
  // — what must NOT get in —
  { path: 'README.md', content: 'x\n' }, { path: '.hidden-top', content: 'x\n' }, { path: 'scratch/log.txt', content: 'x\n' }, { path: 'unknown-dir/deep/er/file.md', content: 'x\n' },
  { path: 'inbox/proposals.jsonl', content: '{}\n' }, { path: 'Memory/upper.md', content: 'x\n' }, { path: 'MEMORY/upper2.md', content: 'x\n' }, { path: 'notes/tab-in-the-name.txt', content: 'x\n' },
  { path: 'memory/a\\b.md', content: 'a backslash in the name\n' }, { path: 'memory/tab\tname.md', content: 'a control character in the name\n' },
  { path: 'memory/link-to-outside', symlink: '/etc/hostname' }, { path: 'memory/link-to-file', symlink: 'ok.md' }, { path: 'memory/dirlink', symlink: '../core' },
  { path: 'memory/fifo', fifo: true },
];
const MUST_STAY_OUT = ['README.md', '.hidden-top', 'scratch/log.txt', 'unknown-dir/deep/er/file.md', 'inbox/proposals.jsonl', 'Memory/upper.md', 'MEMORY/upper2.md', 'notes/tab-in-the-name.txt', 'memory/a\\b.md', 'memory/tab\tname.md', 'memory/link-to-outside', 'memory/link-to-file', 'memory/dirlink', 'memory/fifo'];
const EXPECTED_REASON = { 'README.md': 'not-allowed', '.hidden-top': 'not-allowed', 'scratch/log.txt': 'not-allowed', 'unknown-dir/deep/er/file.md': 'not-allowed', 'inbox/proposals.jsonl': 'not-allowed', 'notes/tab-in-the-name.txt': 'not-allowed', 'Memory/upper.md': 'not-allowed', 'MEMORY/upper2.md': 'not-allowed', 'memory/a\\b.md': 'unsafe-path:backslash', 'memory/tab\tname.md': 'unsafe-path:control-character', 'memory/link-to-outside': 'symlink', 'memory/link-to-file': 'symlink', 'memory/dirlink': 'symlink', 'memory/fifo': 'not-regular-file' };

describe('laws/default-deny (L4) — the capsule, both implementations, real command lines', () => {
  before(async () => {
    S.base = tmp(null, 'ohana-l4-');
    S.keys = await makeKeys(join(S.base, 'keys'));
    S.skipped = buildTree(join(S.base, 'tree'), RICH);
  });
  after(() => { rmSync(S.base, { recursive: true, force: true }); });

  it('L4 · the default allowlist is exactly core/** memory/** skills/** tasks/** project-packs/** (and the checker\'s own copy of it is the same)', () => {
    assert.deepEqual([...DEFAULT_ALLOW].sort(), ALLOW);
    assert.deepEqual(SANDBOX_RULE.keep.map((k) => k + '**').concat('core/**').sort(), ALLOW, 'the Door Kit maps exactly the same folders');
    assert.deepEqual(S.skipped, [], 'the odd tree could be built (links, fifo): ' + S.skipped);
  });

  for (const impl of ['node', 'python']) {
    it(`L4 · ${impl}: by default NOTHING unknown enters — every one of ${MUST_STAY_OUT.length} odd or unknown entries is excluded AND reported, with the stable reason; only allowlisted regular files are included`, async () => {
      const r = await createVia(impl, { src: join(S.base, 'tree'), out: join(S.base, 'out-' + impl), keys: S.keys });
      assert.equal(r.code, 0, r.out + r.err);
      const problems = defaultDenyProblems(toEntries(RICH), r.json);
      settle('L4', problems.map((p) => violation('L4', impl === 'node' ? 'packages/capsule-core/src/plan.mjs' : 'packages/capsule-py/ohcap/create.py', 1, `${impl}: ${p}`)), `${impl} let a path in that the law keeps out, or dropped one silently`);
      const inc = new Set(r.json.included.map((f) => f.path));
      for (const p of MUST_STAY_OUT) { assert.ok(!inc.has(p), p + ' stayed out'); assert.equal(r.json.blocked.find((b) => b.path === p)?.reason, EXPECTED_REASON[p], p); }
      for (const p of ['memory/.hidden', 'memory/with space.md', 'memory/ünï-cödé-日本.md', 'memory/..dots.md', 'memory/a..b.md', 'memory/empty.md', 'memory/exec.sh', 'memory/' + LONG + '.md']) assert.ok(inc.has(p), p + ' is an ordinary allowlisted file and enters');
      assert.equal(r.json.included.length + r.json.blocked.length, RICH.filter((e) => e.dir !== true).length, 'every file of the source is accounted for, exactly once');
    });
  }

  it('L4 · the two implementations agree BYTE FOR BYTE on `included` and `blocked` for the same tree (only spec rules apply to it)', async () => {
    const n = await createVia('node', { src: join(S.base, 'tree'), out: join(S.base, 'cmp-node'), keys: S.keys });
    const p = await createVia('python', { src: join(S.base, 'tree'), out: join(S.base, 'cmp-py'), keys: S.keys });
    assert.equal(n.code, 0); assert.equal(p.code, 0);
    assert.equal(canon(p.json), canon(n.json), 'Python and Node disagree on what a capsule may hold');
  });

  it('L4 · more trees, one verdict: Unicode normalization, case variants and nested folders give the same `included`/`blocked` in both implementations; refusals (a case collision, nothing allowed) are refused by both, for the same reason', async () => {
    const trees = {
      'normalization': [{ path: 'core/SOUL.md', content: 's\n' }, { path: 'memory/café.md', content: 'nfc\n' }, { path: 'memory/café-nfd.md', content: 'nfd\n' }, { path: 'memory/Å.md', content: 'x\n' }],
      'case variants of the allowed folders': [{ path: 'core/SOUL.md', content: 's\n' }, { path: 'Core/other.md', content: 'x\n' }, { path: 'MEMORY/x.md', content: 'x\n' }, { path: 'Skills/s.md', content: 'x\n' }, { path: 'memory/ok.md', content: 'x\n' }],
      'nested unknown folders': [{ path: 'core/SOUL.md', content: 's\n' }, ...Array.from({ length: 6 }, (_, i) => ({ path: `a${i}/b/c/d/e/f.md`, content: 'x\n' })), { path: '.config/app/settings.json', content: '{}\n' }, { path: 'tasks/ok.json', content: '{}\n' }],
      'an unknown file next to every allowed folder': [...ALLOW.map((a) => ({ path: a.replace('/**', '') + '/ok.md', content: 'ok\n' })), ...ALLOW.map((a) => ({ path: a.replace('/**', '') + '-sibling/x.md', content: 'x\n' })), { path: 'coreX', content: 'x\n' }],
    };
    for (const [name, entries] of Object.entries(trees)) {
      const src = join(S.base, 'tree-' + name.replace(/\W+/g, '-'));
      buildTree(src, entries);
      const n = await createVia('node', { src, out: join(S.base, 'o-n-' + name.replace(/\W+/g, '-')), keys: S.keys });
      const p = await createVia('python', { src, out: join(S.base, 'o-p-' + name.replace(/\W+/g, '-')), keys: S.keys });
      assert.equal(n.code, 0, name + ' node: ' + n.out + n.err); assert.equal(p.code, 0, name + ' python: ' + p.out + p.err);
      assert.equal(canon(p.json), canon(n.json), name + ': Python and Node disagree');
      const problems = defaultDenyProblems(toEntries(entries), n.json);
      assert.deepEqual(problems, [], name);
    }
    // refusals: a fold collision, and a tree with nothing on the allowlist
    const refusals = { 'a case collision': [{ path: 'core/SOUL.md', content: 's\n' }, { path: 'memory/Readme.md', content: 'a\n' }, { path: 'memory/README.md', content: 'b\n' }], 'nothing allowed': [{ path: 'README.md', content: 'x\n' }, { path: 'docs/a.md', content: 'x\n' }] };
    for (const [name, entries] of Object.entries(refusals)) {
      const src = join(S.base, 'ref-' + name.replace(/\W+/g, '-'));
      buildTree(src, entries);
      const n = await createVia('node', { src, out: join(S.base, 'r-n-' + name.replace(/\W+/g, '-')), keys: S.keys });
      const p = await createVia('python', { src, out: join(S.base, 'r-p-' + name.replace(/\W+/g, '-')), keys: S.keys });
      assert.notEqual(n.code, 0, name + ' node must refuse'); assert.notEqual(p.code, 0, name + ' python must refuse');
      assert.equal(n.code, p.code, name + ': the same exit code');
      const cls = name === 'a case collision' ? /path-collision/ : /nothing-to-capsule/;
      assert.match(n.out + n.err, cls, name + ' node'); assert.match(p.out + p.err, cls, name + ' python');
      assert.ok(!existsSync(join(S.base, 'r-n-' + name.replace(/\W+/g, '-'))) || readdirSync(join(S.base, 'r-n-' + name.replace(/\W+/g, '-'))).length === 0, 'nothing was written');
    }
  });

  it('L4 · MUTATION: the SAME checker, handed a capsule made with an allow-everything policy (--allow \'**\'), FLAGS the unknown files — in Node and in Python; a doctored report that lost a blocked entry is flagged too', async () => {
    // (case variants of one folder would collide once everything is allowed — that refusal is its own protection — so the mutation tree leaves them out)
    const MUT = RICH.filter((e) => !/^(?:Memory|MEMORY)\//.test(e.path));
    buildTree(join(S.base, 'tree-mut'), MUT);
    for (const impl of ['node', 'python']) {
      const r = await createVia(impl, { src: join(S.base, 'tree-mut'), out: join(S.base, 'mut-' + impl), keys: S.keys, extra: ['--allow', '**'] });
      assert.equal(r.code, 0, r.out + r.err);
      const problems = defaultDenyProblems(toEntries(MUT), r.json);
      assert.ok(problems.length >= 4, impl + ': the allow-all capsule must be flagged: ' + problems.length);
      for (const p of ['README.md', 'scratch/log.txt', 'unknown-dir/deep/er/file.md', 'inbox/proposals.jsonl']) assert.ok(problems.some((x) => x.startsWith(p + ' ENTERED')), `${impl}: ${p} is named as having entered`);
    }
    const good = await createVia('node', { src: join(S.base, 'tree'), out: join(S.base, 'doctored'), keys: S.keys });
    assert.deepEqual(defaultDenyProblems(toEntries(RICH), good.json), []);
    const lost = { ...good.json, blocked: good.json.blocked.filter((b) => b.path !== 'README.md') };
    assert.ok(defaultDenyProblems(toEntries(RICH), lost).some((x) => /README\.md was left out but NOT REPORTED/.test(x)));
    const bad = { ...good.json, blocked: good.json.blocked.map((b) => (b.path === 'scratch/log.txt' ? { ...b, reason: 'because i said so' } : b)) };
    assert.ok(defaultDenyProblems(toEntries(RICH), bad).some((x) => /stable vocabulary/.test(x)));
    const linked = { ...good.json, included: [...good.json.included, { path: 'memory/link-to-file', bytes: 3, group: 'rest' }] };
    assert.ok(defaultDenyProblems(toEntries(RICH), linked).some((x) => /a symlink\) entered|both included and blocked/.test(x)));
  });
});

describe('laws/default-deny (L4) — the Door Kit mapping and the Reserve\'s staging', () => {
  const FACTS = { door: 'a.example', siteName: 'A Door', origin: 'https://a.example', ownerName: 'An Owner' };
  const pack = () => new Map([
    ['SOUL.md', 'I am a machine.\n'], ['fork.json', '{}\n'], ['agent.yaml', 'slug: aria\n'], ['MEMORY.seed.md', 'seed\n'],
    ['memory/facts.md', 'f\n'], ['skills/g/SKILL.md', 's\n'], ['tasks/t.json', '{}\n'], ['project-packs/a.example/memory/n.md', 'n\n'],
    ['README.md', 'readme\n'], ['docs/guide.md', 'guide\n'], ['scratch/x.txt', 'x\n'], ['weird dir/ünï.md', 'x\n'], ['.hidden', 'x\n'],
    ['bin.dat', Buffer.from([0, 1, 2, 255])], ['memory/.env', 'X=1\n'], ['memory/id_rsa', 'k\n'], ['credentials.json', '{}\n'], ['node_modules/x/i.js', 'x\n'], ['.git/config', 'x\n'],
  ]);

  it('L4 · deriveSandbox: README, docs, scratch, unknown folders, dotfiles, binary and denied paths are REPORTED and never copied; every mapped path is on the allowlist', () => {
    const m = deriveSandbox(pack(), FACTS);
    const mapped = [...m.files.keys()];
    for (const p of mapped) assert.ok(allowed(p), p + ' is mapped but not allowlisted');
    const reportedAs = Object.fromEntries(m.skipped.map((s) => [s.path, s.reason]));
    for (const p of ['README.md', 'docs/guide.md', 'scratch/x.txt', 'weird dir/ünï.md', '.hidden']) assert.equal(reportedAs[p], 'outside the capsule policy', p);
    assert.equal(reportedAs['bin.dat'], 'not-text');
    for (const p of ['memory/.env', 'memory/id_rsa', 'credentials.json', 'node_modules/x/i.js', '.git/config']) assert.equal(reportedAs[p], 'denied-path', p);
    assert.equal(mapped.length + m.skipped.length, pack().size + m.derived.length, 'every file of the pack is accounted for: mapped or reported');
    assert.deepEqual(m.derived, ['project-packs/a.example/memory/door.md'].filter(() => false), 'a pack that already holds this door\'s project pack gets no derived one');
  });

  it('L4 · MUTATION: the mapping check flags a mapped file outside the allowlist (the checker is not vacuous)', () => {
    const bad = new Map([['core/SOUL.md', 'x'], ['README.md', 'x']]);
    assert.ok([...bad.keys()].some((p) => !allowed(p)), 'README.md is not allowlisted, so a mapping that kept it would be flagged');
  });

  it('L4 · deriveSandbox: a name with a dot-segment, an empty segment or a backslash is not mapped as it is (the map must hold normalized relative paths only)', () => {
    const hostile = new Map([['SOUL.md', 's'], ['memory/../escape.md', 'x'], ['memory//double.md', 'x'], ['project-packs/x/../../core/SOUL.md', 'x'], ['memory\\win.md', 'x'], ['memory/./dot.md', 'x']]);
    const m = deriveSandbox(hostile, FACTS);
    const bad = [...m.files.keys()].filter((p) => p.split('/').some((s) => s === '' || s === '.' || s === '..') || p.includes('\\'));
    settle('L4', bad.map((p) => violation('L4', 'packages/door-kit/src/kit/sandbox.mjs', lineIn('packages/door-kit/src/kit/sandbox.mjs', /SANDBOX_RULE\.keep\.some/), `deriveSandbox maps the name ${JSON.stringify(p)} as it is: a dot-segment, empty segment or backslash never belongs in a capsule path`)), 'deriveSandbox keeps non-normalized names');
  });

  describe('through `ohana sanctuary init` on a generated door, and the Reserve\'s own register', () => {
    before(async () => {
      S.rbase = tmp(null, 'ohana-l4r-');
      S.door = await buildDoor(S.rbase);
    });
    after(() => { rmSync(S.rbase, { recursive: true, force: true }); });

    it('L4 · `ohana sanctuary init` on a door whose agent pack holds a README, docs, a binary, a link, a stray folder and a .env: only layout files reach the sandbox, and every skipped one is NAMED in what the command says', async () => {
      const a = join(S.door.root, 'agents', 'aria');
      mkdirSync(join(a, 'memory'), { recursive: true });
      writeFileSync(join(a, 'README.md'), '# readme\n'); mkdirSync(join(a, 'docs'), { recursive: true }); writeFileSync(join(a, 'docs', 'guide.md'), 'g\n');
      writeFileSync(join(a, 'scratch.bin'), Buffer.from([0, 1, 2, 255])); writeFileSync(join(a, 'memory', '.env'), 'X=1\n');
      mkdirSync(join(a, 'weird dir'), { recursive: true }); writeFileSync(join(a, 'weird dir', 'f.md'), 'w\n');
      writeFileSync(join(a, 'memory', 'ok note.md'), 'a note with a space\n');
      symlinkSync('/etc/hostname', join(a, 'memory', 'link-out'));
      const r = await ohana(['sanctuary', 'init', '-C', S.door.root]);
      assert.equal(r.code, 0, r.err + r.out);
      const gen = join(S.door.root, 'sanctuary', 'sandboxes', 'aria', 'g0001');
      const files = listFiles(gen);
      assert.ok(files.length >= 8, 'the agent is in the sandbox: ' + files.length);
      for (const f of files) assert.ok(allowed(f), f + ' is in the sandbox but not on the allowlist');
      for (const f of files) assert.ok(!lstatSync(join(gen, f)).isSymbolicLink(), f + ' is a link');
      for (const gone of ['README.md', 'docs/guide.md', 'scratch.bin', 'memory/.env', 'memory/link-out', 'weird dir/f.md']) assert.ok(!files.includes(gone) && !existsSync(join(gen, gone)), gone + ' did not reach the sandbox');
      assert.ok(files.includes('memory/ok note.md'), 'an ordinary file with a space does');
      const said = r.out + r.err;
      const unnamed = ['README.md', 'docs/guide.md', 'scratch.bin', 'memory/link-out', 'weird dir/f.md', 'memory/.env'].filter((p) => !said.includes(p));
      settle('L4', unnamed.map((p) => violation('L4', 'packages/door-kit/src/cli/lanes/sanctuary.mjs', lineIn('packages/door-kit/src/cli/lanes/sanctuary.mjs', /was not read|not part of the Reserve layout/), `\`ohana sanctuary init\` left ${p} out of the sandbox without saying so`)), 'a skipped file was not reported');
    });

    // the Reserve's own register, on a pack folder that holds things a pack must not: either it REFUSES (fails closed, with the plain code, nothing registered, no half-built sandbox) or it registers
    // WITHOUT them — in no case does a link, a fifo, a README or a stray folder reach the sandbox
    const registerOutcome = async (w, p) => {
      const { standardProbes } = await import('../../packages/reserve/test/helpers/world.mjs');
      const err = await w.reserve.register({ slug: 'aria', name: 'Aria', emoji: '🌺', role: 'door steward', srcDir: p, faces: ['aria'], doors: ['a.example', 'b.example'], probes: await standardProbes(p) }).then(() => null, (e) => e);
      const gen = join(w.sandboxRoot, 'aria', 'g0001');
      const registered = (() => { try { w.reserve.get('aria'); return true; } catch { return false; } })();
      return { err, registered, gen, files: existsSync(gen) ? listFiles(gen) : [] };
    };

    it('L4 · the Reserve\'s own register on a pack with a README, a stray folder, hidden and odd names: the sandbox holds allowlisted regular files only', async () => {
      const w = await makeWorld({ plainKeys: true, register: false }); worlds.push(w);
      const p = w.packDir;
      writeFileSync(join(p, 'README.md'), 'readme\n'); mkdirSync(join(p, 'scratch'), { recursive: true }); writeFileSync(join(p, 'scratch', 'log.txt'), 'x\n');
      writeFileSync(join(p, 'memory', 'odd name ünï.md'), 'o\n'); writeFileSync(join(p, 'memory', '.hidden'), 'h\n');
      const before = readdirSync(p).sort().join();
      const r = await registerOutcome(w, p);
      assert.equal(r.err, null, String(r.err?.message)); assert.ok(r.registered);
      assert.ok(r.files.length >= 8, 'the agent is there: ' + r.files.length);
      for (const f of r.files) { assert.ok(allowed(f), f + ' is not on the allowlist'); assert.ok(lstatSync(join(r.gen, f)).isFile(), f + ' is not a regular file'); }
      for (const gone of ['README.md', 'scratch/log.txt']) assert.ok(!r.files.includes(gone) && !existsSync(join(r.gen, gone)), gone + ' did not reach the sandbox');
      assert.ok(r.files.includes('memory/odd name ünï.md') && r.files.includes('memory/.hidden'), 'ordinary odd names do');
      assert.equal(readdirSync(p).sort().join(), before, 'the pack itself was not touched');
    });

    for (const [what, make] of [
      ['a symlink to a file outside, and one to the pack itself', (w, p) => { const o = join(w.dir, 'outside-secret.txt'); writeFileSync(o, 'not part of any agent'); symlinkSync(o, join(p, 'memory', 'link-out')); symlinkSync(p, join(p, 'memory', 'link-to-pack')); return () => assert.equal(readFileSync(o, 'utf8'), 'not part of any agent'); }],
      ['a FIFO', async (w, p) => { const { spawnSync } = await import('node:child_process'); if (spawnSync('mkfifo', [join(p, 'memory', 'fifo')]).status !== 0) return null; return () => {}; }],
    ]) {
      it(`L4 · ${what} in the pack: the Reserve fails closed (a plain refusal, nothing registered, no half-built sandbox) or leaves it out — it never enters the sandbox`, async () => {
        const w = await makeWorld({ plainKeys: true, register: false }); worlds.push(w);
        const check = await make(w, w.packDir);
        if (check === null) return;                                                   // no mkfifo in this container: nothing to prove here
        const r = await registerOutcome(w, w.packDir);
        if (r.err) {
          assert.match(r.err.code, /^sandbox_(?:symlink|special_file)$/, 'the refusal is the plain one: ' + r.err.code + ' ' + r.err.message);
          assert.equal(r.registered, false, 'nothing was registered');
          assert.ok(!existsSync(r.gen) || listFiles(r.gen).length === 0, 'no half-built sandbox is left behind');
        } else {
          for (const f of r.files) assert.ok(lstatSync(join(r.gen, f)).isFile() && allowed(f), f);
          assert.ok(!r.files.some((f) => /link-|fifo/.test(f)), 'registered, and the links / fifo are not in it');
        }
        check();
      });
    }

    it('L4 · MUTATION: the sandbox-listing checker flags a stray README in a sandbox (the staging checks are not vacuous)', () => {
      assert.equal(['core/SOUL.md', 'memory/a.md'].every(allowed), true);
      assert.equal(['core/SOUL.md', 'README.md'].every(allowed), false, 'a sandbox that kept README.md fails the same predicate');
    });
  });
});
