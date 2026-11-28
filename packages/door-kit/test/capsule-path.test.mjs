// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// LAW L4 (default deny), found by lane I's tests/laws/default-deny.test.mjs — not by the outside review: `deriveSandbox` mapped a pack file name AS IT WAS, so a Map that held
// "memory/../escape.md", "memory//double.md", "memory/./dot.md" or a name with a backslash put a path in the sandbox that capsule-core refuses and that a stager must never join.
// The kit now applies capsule-core's own rule (`pathProblem`: POSIX, relative, NFC, no traversal, no control or bidi character, bounded) to every name before it maps it; the unsafe
// ones are NAMED in `skipped` (reason "unsafe-path (…)"), never mapped. `capsulePathProblem` is a pure port, held to capsule-core's function (same verdict AND same reason) on a hostile corpus.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { capsulePathProblem } from '../src/kit/path.mjs';
import { deriveSandbox } from '../src/kit/sandbox.mjs';

const haveCore = existsSync(new URL('../../capsule-core/src/paths.mjs', import.meta.url).pathname);
const core = haveCore ? await import('../../capsule-core/src/paths.mjs') : null;
const U = String.fromCharCode;   // odd characters by code: no editor or tool can fold them in this file
const FACTS = { door: 'a.example', siteName: 'A', origin: 'https://a.example', ownerName: 'Alex' };

const TABLE = [
  ['SOUL.md', null], ['memory/notes.md', null], ['memory/a b.md', null], ['memory/' + U(0xe9) + '.md', null], ['project-packs/a.example/memory/door.md', null], ['a/b/c/d.txt', null],
  ['', 'empty-path'], ['memory/../escape.md', 'dot-segment'], ['memory/./dot.md', 'dot-segment'], ['..', 'dot-segment'], ['.', 'dot-segment'], ['memory//double.md', 'empty-segment'], ['memory/', 'empty-segment'],
  ['/etc/passwd', 'absolute-path'], ['memory\\win.md', 'backslash'], ['C:x', 'drive-letter'], ['c:/x', 'drive-letter'], ['a/b' + U(7) + 'c', 'control-character'], ['a/b' + U(0x1b) + '[2J', 'control-character'],
  ['a' + U(0x7f), 'control-character'], ['a' + U(0x85), 'control-character'], ['evil' + U(0x202e) + 'gnp.md', 'control-character'], ['a' + U(0x2066), 'control-character'], ['e' + U(0x301) + '.md', 'not-nfc'],
  ['a' + U(0xd800) + 'b', 'ill-formed-unicode'], ['x'.repeat(256), 'segment-too-long'], ['a/'.repeat(600), 'path-too-long'], ['restore-report.json', 'reserved-name'],
];

test('capsulePathProblem: the verdicts and the reasons of capsule-core\'s pathProblem, on a table of safe and hostile names', () => {
  for (const [p, reason] of TABLE) assert.equal(capsulePathProblem(p), reason, JSON.stringify(p.length > 40 ? p.slice(0, 40) + '…' : p));
  assert.equal(capsulePathProblem(undefined), 'empty-path'); assert.equal(capsulePathProblem(42), 'empty-path');
});

test('differential: capsulePathProblem agrees with capsule-core\'s pathProblem (same verdict, same reason) on every name above and on 8 000 seeded compositions of hostile pieces', { skip: !haveCore }, () => {
  const agree = (p) => assert.equal(capsulePathProblem(p), core.pathProblem(p), JSON.stringify(String(p).slice(0, 50)));
  for (const [p] of TABLE) agree(p);
  const pieces = ['memory', 'skills', 'SOUL.md', '..', '.', '', 'a b', U(0xe9), 'e' + U(0x301), 'x'.repeat(255), 'x'.repeat(256), U(0x20ac).repeat(85), U(0x20ac).repeat(86), U(0xd83d) + U(0xde00), U(0xd800), U(0xdc00), U(0xdc00) + U(0xd800),
    U(0x202e), U(0x2066), U(0x2069), U(0x2028), U(0x85), U(0x7f), U(0x9f), U(7), U(0), U(0x1b), '\\', 'C:', 'c:', 'a:b', 'restore-report.json', '~', '-rf', 'CON', U(0xfffd), U(0x200b), U(0xa0), U(0x1c5), 'a.md'];
  let seed = 90210;
  const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
  for (let i = 0; i < 8000; i++) {
    const depth = 1 + Math.floor(rnd() * 6);
    agree(Array.from({ length: depth }, () => pieces[Math.floor(rnd() * pieces.length)]).join(rnd() < 0.9 ? '/' : ''));
  }
});

test('deriveSandbox maps NORMALIZED relative names only: a dot-segment, an empty segment, a backslash, a control character or a bidi mark is named in `skipped` and never mapped — every file is accounted for', () => {
  const hostile = new Map([['SOUL.md', 's'], ['fork.json', '{}'], ['memory/ok note.md', 'o'], ['memory/../escape.md', 'x'], ['memory//double.md', 'x'], ['project-packs/x/../../core/SOUL.md', 'x'], ['memory\\win.md', 'x'], ['memory/./dot.md', 'x'],
    ['memory/a' + U(0x1b) + '[2Jb.md', 'x'], ['memory/evil' + U(0x202e) + 'gnp.md', 'x'], ['memory/e' + U(0x301) + '.md', 'x'], ['skills/' + 'x'.repeat(256) + '.md', 'x']]);
  const m = deriveSandbox(hostile, FACTS);
  assert.deepEqual([...m.files.keys()].filter((p) => capsulePathProblem(p)), [], 'nothing unsafe is mapped');
  assert.deepEqual([...m.files.keys()].sort(), ['core/SOUL.md', 'core/fork.json', 'memory/ok note.md', 'project-packs/a.example/memory/door.md'].sort());
  const unsafe = m.skipped.filter((s) => /^unsafe-path \(/.test(s.reason));
  assert.equal(unsafe.length, 9, 'the nine hostile names are each reported: ' + unsafe.map((s) => s.reason).join(' | '));
  assert.deepEqual(new Set(unsafe.map((s) => s.reason.replace(/^unsafe-path \(|\)$/g, ''))), new Set(['dot-segment', 'empty-segment', 'backslash', 'control-character', 'not-nfc', 'segment-too-long']));
  assert.equal(m.mapped.length + m.skipped.length, hostile.size, 'mapped + reported = every file of the pack');
  // an ordinary pack is untouched: spaces, non-ASCII (NFC) and deep folders still map
  const fine = deriveSandbox(new Map([['SOUL.md', 's'], ['fork.json', '{}'], ['memory/' + U(0xe9) + 't' + U(0xe9) + ' 2026.md', 'x'], ['skills/a/b/c/SKILL.md', 'x']]), FACTS);
  assert.deepEqual(fine.skipped, []);
});
