// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// TERMINAL SAFETY (found while hardening the sandbox mapper, law L4): a file name from a stranger's checkout is data, and some of it reaches a message. `ohana agent adopt` on a pack
// that holds a file called "a<ESC>[2Jb.md" refused it — and echoed the name raw, so the owner's terminal would have CLEARED. Every line the CLI prints now passes `terminalSafe`:
// controls (but not newline and tab), DEL, C1, line/paragraph separators and bidi marks become visible \uXXXX escapes (also valid inside a JSON string, so --json still parses to the
// same value); only the colours `paint` itself writes survive. Each test FAILS on the old code (it printed the raw bytes).
import test from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync, mkdirSync, cpSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmp, cli, ALEX, REPO } from './helpers.mjs';
import { terminalSafe } from '../src/cli/main.mjs';

const U = String.fromCharCode;
const RAW = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]/;

test('terminalSafe: escape sequences that move the cursor, clear the screen, set the title or link text are shown, not run; newline, tab and the kit\'s own colours pass', () => {
  const hostile = ['a' + U(0x1b) + '[2Jb', 'a' + U(0x1b) + ']0;owned' + U(7), 'a' + U(0x1b) + ']8;;https://evil.example' + U(7) + 'click', 'safe' + U(13) + 'EVIL', 'nul' + U(0) + 'x', 'del' + U(0x7f), 'csi' + U(0x9b) + '2J', 'next' + U(0x85) + 'line',
    'sep' + U(0x2028) + 'sep' + U(0x2029), 'bidi' + U(0x202e) + 'gnp.exe', 'iso' + U(0x2066) + 'x' + U(0x2069), 'hide' + U(0x1b) + '[8mthis', 'bs' + U(8) + U(8) + 'x', 'ff' + U(12) + 'x', 'vt' + U(11) + 'x'];
  for (const h of hostile) { const out = terminalSafe('name: ' + h + ' — ok'); assert.ok(!RAW.test(out), JSON.stringify(h) + ' → ' + JSON.stringify(out)); assert.match(out, /\\u[0-9a-f]{4}/, 'shown as an escape'); assert.ok(out.startsWith('name: ') && out.endsWith(' — ok')); }
  assert.equal(terminalSafe('a' + U(0x1b) + '[2Jb'), 'a\\u001b[2Jb');
  assert.equal(terminalSafe('line one\n\tindented\nline three'), 'line one\n\tindented\nline three', 'newline and tab pass');
  assert.equal(terminalSafe('plain ʻŌlelo, 日本語, 🌺 and ' + U(0xe9)), 'plain ʻŌlelo, 日本語, 🌺 and ' + U(0xe9), 'text in every script passes');
  const own = U(0x1b) + '[31mred' + U(0x1b) + '[0m ' + U(0x1b) + '[1mbold' + U(0x1b) + '[0m ' + U(0x1b) + '[2mdim' + U(0x1b) + '[0m ' + U(0x1b) + '[32mgreen' + U(0x1b) + '[33myellow';
  assert.equal(terminalSafe(own), own, 'the colours paint() writes survive');
  assert.notEqual(terminalSafe(U(0x1b) + '[8m'), U(0x1b) + '[8m', 'a "conceal" sequence is not one of ours');
});

test('terminalSafe keeps --json output valid: a raw U+0085 or U+2028 inside a JSON string becomes the JSON escape, and the text parses to the same value', () => {
  const value = { path: 'a' + U(0x85) + 'b' + U(0x2028) + 'c' + U(0x7f) + 'd' + U(0x202e) + 'e', ok: true };
  const out = terminalSafe(JSON.stringify(value));
  assert.ok(!RAW.test(out));
  assert.deepEqual(JSON.parse(out), value);
});

test('end to end: `ohana agent adopt` on a pack with a hostile file name refuses (exit 3) and the message carries no raw control, escape or bidi character', async (t) => {
  const dir = tmp(t, 'door-kit-term-');
  const door = join(dir, 'door'); const pack = join(dir, 'pack');
  assert.equal((await cli(['init', door, '--starter', ...ALEX])).code, 0);
  cpSync(join(REPO, 'templates', 'agent-pack-starter'), pack, { recursive: true });
  rmSync(join(pack, 'memory', 'hot', 'DUMMY-SECRET-for-scanner-proof.txt'), { force: true });
  mkdirSync(join(pack, 'memory'), { recursive: true });
  writeFileSync(join(pack, 'memory', 'a' + U(0x1b) + '[2Jb.md'), 'x\n');
  writeFileSync(join(pack, 'memory', 'evil' + U(0x202e) + 'gnp.md'), 'y\n');
  const r = await cli(['agent', 'adopt', pack, '-C', door]);
  const said = r.out + r.err;
  assert.equal(r.code, 3, said);
  assert.match(said, /refused/);
  assert.ok(!RAW.test(said), 'nothing in the output can drive a terminal: ' + JSON.stringify(said.slice(0, 200)));
  assert.match(said, /\\u001b\[2J|\\u202e/, 'the hostile name is shown as an escape, so the owner can see what it was');
});
