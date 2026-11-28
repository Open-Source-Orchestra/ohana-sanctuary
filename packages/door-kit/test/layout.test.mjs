// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// Pack layout ≠ Reserve layout, resolved in ONE place (src/kit/sandbox.mjs): agents/<slug>/ is the public pack; the Reserve's sandbox is derived.
// Pure rule tests + the round trip adopt → register → rest → wake, compared byte for byte; the lineage rule of `agent adopt` (--as).
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, writeFileSync, mkdirSync, symlinkSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { deriveSandbox, SANDBOX_RULE, doorPackText } from '../src/kit/sandbox.mjs';
import { newAgentPack, adoptAgentPack } from '../src/kit/agents.mjs';
import { tmp, cli, ALEX, read, write, listFiles, dirHash } from './helpers.mjs';

const haveReserve = existsSync(new URL('../../reserve/src/index.mjs', import.meta.url).pathname);
const FACTS = { door: 'alex.example.org', siteName: 'Alex Door', origin: 'https://alex.example.org', ownerName: 'Alex', contact: 'alex@example.org' };
const pack = (extra = {}) => new Map(Object.entries({ 'SOUL.md': '# Aria\nI am a machine.\n', 'agent.yaml': 'slug: aria\n', 'fork.json': '{"slug":"aria"}\n', 'BOOT.md': 'boot\n', NOTICE: 'notice\n', ...extra }));

// ── the rule itself (pure) ───────────────────────────────────────────────────────────────────────────────────────────────
test('sandbox rule: core files go under core/ byte for byte; the seed, memory, skills, tasks and project packs keep their place; README and friends are reported, never copied', () => {
  const p = pack({ 'MEMORY.seed.md': 'seed\n', 'memory/learned/aaaaaaaaaaaa.md': 'a fact\n', 'skills/greet/SKILL.md': 'greet\n', 'tasks/t1.json': '{}\n', 'project-packs/other.example/facts.md': 'other\n', 'README.md': 'read me\n', 'docs/notes.md': 'notes\n', '.env': 'X=1\n', 'logo.bin': new Uint8Array([1, 2, 3]) });
  const sb = deriveSandbox(p, FACTS);
  for (const n of SANDBOX_RULE.core) assert.equal(sb.files.get('core/' + n), p.get(n), n);
  assert.equal(sb.files.get('memory/MEMORY.seed.md'), 'seed\n');
  for (const k of ['memory/learned/aaaaaaaaaaaa.md', 'skills/greet/SKILL.md', 'tasks/t1.json', 'project-packs/other.example/facts.md']) assert.equal(sb.files.get(k), p.get(k), k);
  assert.deepEqual(sb.skipped.map((s) => [s.path, s.reason]), [['.env', 'denied-path'], ['README.md', 'outside the capsule policy'], ['docs/notes.md', 'outside the capsule policy'], ['logo.bin', 'not-text']]);
  for (const k of sb.files.keys()) assert.match(k, /^(?:core|memory|skills|tasks|project-packs)\//, k + ' is inside the capsule layout');
  assert.ok(![...sb.files.keys()].some((k) => /README|\.env|docs\//.test(k)));
  assert.deepEqual(sb.derived, ['project-packs/alex.example.org/memory/door.md'], 'a pack with project packs for OTHER doors still gets its own door pack — under memory/, where a runtime reads a door\'s facts');
  assert.deepEqual(sb.missing, []);
  assert.deepEqual(sb.missingRequired, []);
});

test('sandbox rule: the door pack is derived only when the pack has none for this door, only for a valid door name, and carries public facts only', () => {
  const own = deriveSandbox(pack({ 'project-packs/alex.example.org/memory/door.md': 'mine\n' }), FACTS);
  assert.deepEqual(own.derived, []);
  assert.equal(own.files.get('project-packs/alex.example.org/memory/door.md'), 'mine\n', 'the owner\'s own door pack is never replaced');
  // …and any file of the owner's under that door's pack means the owner wrote it: nothing is derived beside it
  assert.deepEqual(deriveSandbox(pack({ 'project-packs/alex.example.org/skills/x/skill.json': '{}\n' }), FACTS).derived, []);
  for (const door of ['Bad_Host', '', '../x', 'a/b', 'x'.repeat(65)]) assert.deepEqual(deriveSandbox(pack(), { ...FACTS, door }).derived, [], JSON.stringify(door));
  assert.deepEqual(deriveSandbox(pack(), { siteName: 'x' }).derived, [], 'no door fact, no derived pack');
  const text = doorPackText(FACTS);
  assert.match(text, /machine/);
  assert.match(text, /alex\.example\.org/);
  assert.ok(!/0x[0-9a-fA-F]{40}|BEGIN|secret|passphrase/i.test(text), 'a door pack never carries a wallet or a key');
  assert.equal(doorPackText(FACTS), doorPackText({ ...FACTS }), 'deterministic');
  assert.match(doorPackText({ ...FACTS, contact: undefined }), /write to the owner of this door/);
});

test('sandbox rule: a missing soul or lineage is reported as REQUIRED; the optional core files only as missing; determinism and byte exactness (CRLF, BOM, no trailing newline, non-ASCII)', () => {
  const empty = deriveSandbox(new Map(), FACTS);
  assert.deepEqual(empty.missing, SANDBOX_RULE.core);
  assert.deepEqual(empty.missingRequired, ['SOUL.md', 'fork.json']);
  const noBoot = deriveSandbox(new Map([...pack()].filter(([k]) => k !== 'BOOT.md')), FACTS);
  assert.deepEqual([noBoot.missing, noBoot.missingRequired], [['BOOT.md'], []]);
  const odd = '﻿# Ʌria 🌺\r\nline two\r\nno newline at the end';
  const sb = deriveSandbox(pack({ 'SOUL.md': odd }), FACTS);
  assert.equal(sb.files.get('core/SOUL.md'), odd);
  assert.deepEqual([...deriveSandbox(pack(), FACTS).files], [...deriveSandbox(new Map([...pack()].reverse()), FACTS).files], 'the order of the pack never changes the result');
});

// ── the round trip (real Reserve, real capsules) ─────────────────────────────────────────────────────────────────────────
function sandboxDirs(dir, slug) {
  const root = join(dir, 'sanctuary', 'sandboxes', slug);
  return readdirSync(root).filter((n) => /^g\d{4}$/.test(n)).sort().map((n) => join(root, n));
}
const bytes = (p) => readFileSync(p);

async function sourcePack(t) {
  // "another door's" public pack, made by the kit, plus the awkward files a real pack has
  const src = tmp(t, 'door-kit-srcpack-');
  const files = newAgentPack({ slug: 'star', name: 'Star', emoji: '⭐', ownerName: 'Src Owner', siteName: 'Src Door', born: '2026-11-01' });
  files.set('SOUL.md', files.get('SOUL.md').replace(/\n/g, '\r\n') + '\r\nA soul written on another machine — CRLF, ünïcödé ✨, and no newline at the end');
  files.set('README.md', '# Star\nhow to fork me\n');
  files.set('docs/how.md', 'docs never enter the capsule\n');
  files.set('project-packs/src.example/facts.md', 'Facts of Src Door only.\n');
  files.set('memory/learned/0123456789ab.md', 'Star remembers the lamp.\n');
  for (const [p, c] of files) { mkdirSync(dirname(join(src, p)), { recursive: true }); writeFileSync(join(src, p), c); }
  return { src, files };
}

test('ROUND TRIP: agent adopt → sanctuary register → rest → wake: the restored sandbox\'s core/ equals the pack\'s files byte for byte (and nothing outside the layout enters the capsule)', { skip: !haveReserve, timeout: 240000 }, async (t) => {
  const dir = tmp(t, 'door-kit-layout-');
  assert.equal((await cli(['init', dir, '--starter', ...ALEX, '--agent', 'aria', '--full'])).code, 0);
  assert.equal((await cli(['sanctuary', 'init', '-C', dir])).code, 0);
  const { src } = await sourcePack(t);

  // adopt under a new slug, and read the report: it says how the Reserve will see the pack
  const ad = await cli(['agent', 'adopt', src, '--as', 'star-jr', '-C', dir]);
  assert.equal(ad.code, 0, ad.err + ad.out);
  assert.match(ad.out, /the Reserve will see this pack as core\/SOUL\.md · core\/agent\.yaml · core\/fork\.json · core\/BOOT\.md · core\/NOTICE · memory\/MEMORY\.seed\.md/);
  assert.match(ad.out, /project-packs\/alex\.example\.org\/memory\/door\.md \(derived\)/);
  assert.match(ad.out, /not mapped: docs\/how\.md, README\.md \(outside the capsule policy\)|not mapped: README\.md, docs\/how\.md \(outside the capsule policy\)/);
  const mine = join(dir, 'agents', 'star-jr');

  // register ONLY the new agent (aria was registered by `sanctuary init`)
  const reg = await cli(['sanctuary', 'register', '--agent', 'star-jr', '-C', dir]);
  assert.equal(reg.code, 0, reg.err + reg.out);
  assert.match(reg.out, /1 agent\(s\) registered in the Reserve; 1 already there/);
  assert.match((await cli(['sanctuary', 'status', '-C', dir])).out, /^star-jr\tactive\t/m);

  // the sandbox the Reserve built at registration (generation 1) already has the derived layout
  const [g1] = sandboxDirs(dir, 'star-jr');
  for (const n of SANDBOX_RULE.core) if (existsSync(join(mine, n))) assert.deepEqual(bytes(join(g1, 'core', n)), bytes(join(mine, n)), 'g1 core/' + n);
  assert.ok(existsSync(join(g1, 'project-packs', 'alex.example.org', 'memory', 'door.md')));
  assert.ok(existsSync(join(g1, 'project-packs', 'src.example', 'facts.md')), 'the pack\'s own project pack travels');
  assert.ok(!existsSync(join(g1, 'README.md')) && !existsSync(join(g1, 'docs')), 'nothing outside the layout enters the sandbox');
  assert.ok(!existsSync(join(dir, 'sanctuary', 'staging', 'star-jr')), 'the private stage is removed after registration');

  // rest (snapshot → 2 copies → clean-host drill → receipt), then wake into a NEW generation
  const rest = await cli(['sanctuary', 'rest', '--agent', 'star-jr', '-C', dir]);
  assert.equal(rest.code, 0, rest.err + rest.out);
  const wake = await cli(['sanctuary', 'wake', '--agent', 'star-jr', '--hydrate', 'full', '-C', dir]);
  assert.equal(wake.code, 0, wake.err + wake.out);
  const gens = sandboxDirs(dir, 'star-jr');
  assert.ok(gens.length >= 2, 'a wake restores into a NEW generation: ' + gens.length);
  const restored = gens[gens.length - 1];
  const compared = [];
  for (const n of SANDBOX_RULE.core) {
    if (!existsSync(join(mine, n))) continue;
    assert.deepEqual(bytes(join(restored, 'core', n)), bytes(join(mine, n)), 'restored core/' + n + ' = agents/star-jr/' + n + ', byte for byte');
    compared.push(n);
  }
  assert.deepEqual(compared, ['SOUL.md', 'agent.yaml', 'fork.json', 'BOOT.md', 'NOTICE']);
  assert.deepEqual(bytes(join(restored, 'memory', 'MEMORY.seed.md')), bytes(join(mine, 'MEMORY.seed.md')));
  assert.deepEqual(bytes(join(restored, 'memory', 'learned', '0123456789ab.md')), bytes(join(mine, 'memory', 'learned', '0123456789ab.md')));
  assert.equal(readFileSync(join(restored, 'project-packs', 'alex.example.org', 'memory', 'door.md'), 'utf8'), doorPackText({ door: 'alex.example.org', siteName: 'Alex Door', origin: 'https://alex.example.org', ownerName: 'Alex', contact: undefined }));
  assert.ok(!existsSync(join(restored, 'README.md')) && !existsSync(join(restored, 'docs')));
  // I-3 (docs/INTEGRATION-ISSUES.md): the derived door facts are READ by a runtime — a visitor of THIS door can be told them from the restored sandbox,
  // and the SPDX header line is not one of them. (When the facts sat at the pack's root, every runtime ignored them.)
  const { loadScope } = await import('../../reserve/src/scope.mjs');
  const vs = await loadScope(restored, { project: 'project:alex.example.org', actor: 'visitor', agent: { name: 'Star Jr' } });
  assert.ok(vs.facts.some((f) => /^Address: https:\/\/alex\.example\.org/.test(f.text)), 'the door\'s address is a fact a visitor can be told: ' + JSON.stringify(vs.facts.map((f) => f.text)));
  assert.ok(vs.facts.every((f) => !/SPDX|<!--/.test(f.text)), 'markup is not a fact');
  // the soul kept its awkward bytes: CRLF and the missing final newline survived adopt, register, snapshot, encryption and restore
  const soul = bytes(join(restored, 'core', 'SOUL.md')).toString('utf8');
  assert.ok(soul.includes('\r\n') && soul.endsWith('no newline at the end'));

  // the test can fail: a one-byte change anywhere is seen by the same comparison
  const tampered = Buffer.from(bytes(join(restored, 'core', 'SOUL.md'))); tampered[3] ^= 1;
  assert.notDeepEqual(tampered, bytes(join(mine, 'SOUL.md')));

  // the lineage in the Reserve is the pack's: an unbroken chain src-door → star → star-jr
  const fork = JSON.parse(read(dir, 'agents/star-jr/fork.json'));
  assert.deepEqual(fork.lineage.slice(-2), ['star', 'star-jr']);
  assert.deepEqual(JSON.parse(readFileSync(join(restored, 'core', 'fork.json'), 'utf8')).lineage, fork.lineage, 'the restored soul carries the same, unbroken lineage');
  assert.equal((await cli(['doctor', '-C', dir])).code, 0);
});

test('register: an agent without a soul is not registered (exit 1, a plain sentence); missing optional files are reported, never block; an agent not on the door is a usage error', { skip: !haveReserve, timeout: 120000 }, async (t) => {
  const dir = tmp(t, 'door-kit-layout-');
  assert.equal((await cli(['init', dir, '--starter', ...ALEX, '--agent', 'aria', '--full'])).code, 0);
  assert.equal((await cli(['sanctuary', 'keys', '-C', dir])).code, 0);
  // optional files gone: still registers, says so; a symlink in the pack is never followed and is reported
  for (const f of ['BOOT.md', 'NOTICE']) rmFile(dir, 'agents/aria/' + f);
  symlinkSync(join(dir, 'ohana.config.json'), join(dir, 'agents/aria/shortcut.md'));
  const ok = await cli(['sanctuary', 'register', '--agent', 'aria', '-C', dir]);
  assert.equal(ok.code, 0, ok.err + ok.out);
  assert.match(ok.out, /the pack has no BOOT\.md, NOTICE \(optional; registered without\)/);
  assert.match(ok.out, /agent aria: shortcut\.md \(symlink\) was not read, so it is not in the Reserve/);
  const g1 = sandboxDirs(dir, 'aria')[0];
  assert.ok(!existsSync(join(g1, 'shortcut.md')) && !existsSync(join(g1, 'core', 'shortcut.md')), 'a symlink never enters the sandbox');
  // a second agent whose SOUL.md is gone
  assert.equal((await cli(['agent', 'new', 'pip', '-C', dir])).code, 0);
  rmFile(dir, 'agents/pip/SOUL.md');
  const bad = await cli(['sanctuary', 'register', '--agent', 'pip', '-C', dir]);
  assert.equal(bad.code, 1);
  assert.match(bad.out + bad.err, /the pack lacks SOUL\.md — nothing was registered/);
  assert.match(bad.err, /agent "pip" was not registered/);
  const nobody = await cli(['sanctuary', 'register', '--agent', 'nobody', '-C', dir]);
  assert.equal(nobody.code, 2);
  assert.match(nobody.err, /not on this door/);
  assert.ok(!existsSync(join(dir, 'sanctuary', 'staging', 'pip')), 'no stage left behind');
});

import { rmSync } from 'node:fs';
function rmFile(dir, rel) { rmSync(join(dir, rel), { force: true }); }

// ── the lineage rule of `agent adopt` (law L14) ───────────────────────────────────────────────────────────────────────
test('adopt: an existing slug with ANOTHER lineage is refused (exit 3, nothing written) and the message names --as; --as <new-slug> adopts it beside; re-adopting is a no-op; --slug is the same flag', async (t) => {
  const dir = tmp(t, 'door-kit-lineage-');
  assert.equal((await cli(['init', dir, '--starter', ...ALEX])).code, 0);
  const { src } = await sourcePack(t);
  assert.equal((await cli(['agent', 'adopt', src, '-C', dir])).code, 0);                       // agents/star/ — lineage: src-door → star → star
  const first = JSON.parse(read(dir, 'agents/star/fork.json'));
  // another pack with the SAME slug but a different history
  const other = tmp(t, 'door-kit-srcpack2-');
  const o = newAgentPack({ slug: 'star', name: 'Star', emoji: '⭐', ownerName: 'Someone Else', siteName: 'Else Door', born: '2026-10-01' });
  for (const [p, c] of o) { mkdirSync(dirname(join(other, p)), { recursive: true }); writeFileSync(join(other, p), c); }
  const before = dirHash(dir);
  const clash = await cli(['agent', 'adopt', other, '-C', dir]);
  assert.equal(clash.code, 3, clash.err + clash.out);
  assert.match(clash.err, /different lineage/);
  assert.match(clash.err, /law L14/);
  assert.match(clash.err, /--as <new-slug>/);
  assert.equal(dirHash(dir), before, 'nothing was written');
  assert.deepEqual(JSON.parse(read(dir, 'agents/star/fork.json')), first, 'the existing history is untouched');
  // --as keeps both
  const aside = await cli(['agent', 'adopt', other, '--as', 'star-two', '-C', dir]);
  assert.equal(aside.code, 0, aside.err + aside.out);
  assert.deepEqual(JSON.parse(read(dir, 'agents/star-two/fork.json')).lineage.slice(-2), ['star', 'star-two']);
  assert.deepEqual(JSON.parse(read(dir, 'agents/star/fork.json')), first);
  // idempotent
  const h = dirHash(dir);
  const again = await cli(['agent', 'adopt', other, '--as', 'star-two', '-C', dir]);
  assert.equal(again.code, 0);
  assert.match(again.out, /already adopted/);
  assert.equal(dirHash(dir), h);
  // --slug is the old spelling of --as; both together must agree; a bad slug is a usage error
  assert.equal((await cli(['agent', 'adopt', other, '--slug', 'star-two', '-C', dir])).code, 0);
  assert.equal((await cli(['agent', 'adopt', other, '--as', 'a', '--slug', 'b', '-C', dir])).code, 2);
  assert.equal((await cli(['agent', 'adopt', other, '--as', 'Bad Slug', '-C', dir])).code, 2);
  // the pure function says the same thing, with the same law
  const pureSrc = new Map([...o]);
  const r = adoptAgentPack(pureSrc, { today: '2026-11-28', existing: new Map([['agents/star/fork.json', read(dir, 'agents/star/fork.json')]]) });
  assert.equal(r.ok, false);
  assert.equal(r.errors[0].law, 'lineage');
  assert.match(r.errors[0].message, /--as <new-slug>/);
});

test('adopt --as is for a pack folder: a slug that is already under agents/ is only registered (a rename there is a usage error)', async (t) => {
  const dir = tmp(t, 'door-kit-lineage-');
  assert.equal((await cli(['init', dir, '--starter', ...ALEX, '--agent', 'aria', '--full'])).code, 0);
  assert.equal((await cli(['agent', 'new', 'pip', '-C', dir])).code, 0);
  const r = await cli(['agent', 'adopt', 'pip', '--as', 'pop', '-C', dir]);
  assert.equal(r.code, 2);
  assert.match(r.err, /already under agents\//);
  assert.deepEqual(listFiles(join(dir, 'agents')).filter((f) => f.startsWith('pop')), []);
  void write;
});
