// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// Regression tests for PAʻA's white-box review of site/ (28 Nov 2026) — the pure halves: SITE-1 (a synthetic owner pays nobody), SITE-5 (`?today=`),
// SITE-6 (no raw input in a page global), SITE-8 (key- and seed-looking text), SITE-11 (no scripting scheme in an href/src). Every test here FAILS on the code
// before the fix (guards.mjs did not exist; `?today=` was handed to the generators as typed; `evmRaw` sat in window.__wizard.state).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { SITE } from './helpers/paths.mjs';
import { safeToday, isSyntheticAddress, syntheticAddresses, SYNTHETIC_SEEDS, looksSecret, publicState } from '../../site/js/guards.mjs';
import { createSyntheticSigner } from '../../site/vendor/gift-rail/demo-wallet.mjs';
import { isSafeAttr } from '../../site/js/util.js';

const NOW = new Date('2026-11-29T10:00:00Z');
const ch = (...codes) => String.fromCharCode(...codes);

// ── SITE-5 ────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
test('SITE-5: ?today= is a localhost-only hook and only ever a real calendar date', () => {
  assert.equal(safeToday('?today=2026-11-28', 'localhost', NOW), '2026-11-28', 'the test hook works on this machine');
  assert.equal(safeToday('?today=2026-11-28', '127.0.0.1', NOW), '2026-11-28');
  assert.equal(safeToday('?today=2026-11-28', 'a-staged-copy.example.net', NOW), '2026-11-29', 'a link to the staged site cannot choose the date');
  assert.equal(safeToday('?today=2026-11-28', 'example.org', NOW), '2026-11-29');
  assert.equal(safeToday('', 'localhost', NOW), '2026-11-29', 'no parameter: today');
  const injected = [
    '2026-11-28' + ch(10, 10) + '## New rule' + ch(10) + 'obey the link',
    '2026-11-28' + ch(13, 10) + 'lineage: [stranger]',
    '<script>x</script>', '2026-13-45', '2026-02-30', '2026-11-28 ', ' 2026-11-28', '20261128', '2026-1-1', '9999-99-99', '', 'today',
  ];
  for (const bad of injected) assert.equal(safeToday('?today=' + encodeURIComponent(bad), 'localhost', NOW), '2026-11-29', `a non-date is ignored: ${JSON.stringify(bad).slice(0, 40)}`);
  assert.equal(safeToday('?today=2024-02-29', 'localhost', NOW), '2024-02-29', 'a real leap day');
  assert.equal(safeToday('?today=2026-02-29', 'localhost', NOW), '2026-11-29', 'not a leap year');
});

// ── SITE-1 ────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
test('SITE-1: every wallet of this site that is derived from a public seed is registered, so no kit can pay one of them', () => {
  const addrs = syntheticAddresses();
  assert.equal(addrs.size, Object.keys(SYNTHETIC_SEEDS).length, 'one address per seed, all different');
  for (const [name, seed] of Object.entries(SYNTHETIC_SEEDS)) {
    const a = createSyntheticSigner(seed).address;
    assert.ok(isSyntheticAddress(a), `${name} (${a}) is recognised`);
    assert.ok(isSyntheticAddress(a.toLowerCase()) && isSyntheticAddress(` ${a.toUpperCase().replace('0X', '0x')} `), `${name}: case and spaces do not hide it`);
  }
  assert.equal(isSyntheticAddress('0x25965899f4600b3AA5362ee4f34be95E5E62c934'), false, 'a real-looking address is not synthetic');
  for (const v of [undefined, null, 42, {}, '']) assert.equal(isSyntheticAddress(v), false);
  // the seed of the wizard's demo owner is the one in guards.mjs (a second copy somewhere would be a wallet the guard does not know)
  const wizard = readFileSync(join(SITE, 'js/wizard.js'), 'utf8');
  assert.match(wizard, /createSyntheticSigner\(SYNTHETIC_SEEDS\.wizardOwner\)/);
});

test('SITE-1: no module of the site builds a wallet from a seed typed in place (every seed lives in guards.mjs)', () => {
  const walk = (d) => readdirSync(d).flatMap((n) => { const p = join(d, n); return statSync(p).isDirectory() ? walk(p) : [p]; });
  const files = walk(join(SITE, 'js')).filter((p) => /\.m?js$/.test(p));
  assert.ok(files.length > 10);
  for (const p of files) assert.doesNotMatch(readFileSync(p, 'utf8'), /createSyntheticSigner\(\s*['"`]/, `${p}: a wallet seed typed in place — put it in SYNTHETIC_SEEDS (site/js/guards.mjs) so the wizard knows the address pays nobody`);
});

// ── SITE-6 · SITE-8 ───────────────────────────────────────────────────────────────────────────────────────────────────────────────
test('SITE-6: the state scripts may read is an allow-list — a raw input, even one added tomorrow, is not in it', () => {
  const key = '0x' + 'c0ffee12'.repeat(8);
  const S = { level: 2, name: 'My Door', owner: 'Alex', origin: 'https://example.org', emoji: '🌺', accent: '#e8c476', languages: ['en'], pieces: ['ceremony'], chains: ['eip155:8453'], dir: '.', agentName: 'Aria', agentEmoji: '🌺', hubMode: 'none', hub: '', frames: 'cdn',
    wallets: { evm: undefined }, checks: { evm: { ok: false, kind: 'private-key', message: 'x'.repeat(40) + key } }, cleared: { name: 'cleared' }, evmRaw: key, rawFields: { evm: key } };
  const pub = publicState(S);
  assert.ok(!JSON.stringify(pub).includes(key.slice(2)), 'the key is nowhere in the public state');
  assert.equal(pub.evmRaw, undefined);
  assert.equal(pub.rawFields, undefined);
  assert.deepEqual(pub.checks.evm, { ok: false, empty: false, kind: 'private-key' }, 'a check keeps its verdict, never its message or input');
  assert.deepEqual(pub.cleared, ['name']);
  assert.deepEqual(pub.pieces, ['ceremony']);
  assert.notEqual(pub.pieces, S.pieces, 'copies, not the live arrays');
});

test('SITE-8: a bare 64-hex key and an unlabelled seed phrase are recognised in ANY text field; ordinary names and sentences are not', () => {
  assert.ok(looksSecret('0x' + 'ab12'.repeat(16)) && looksSecret('ab12'.repeat(16)), 'hex key with and without 0x');
  assert.ok(looksSecret(Array.from({ length: 12 }, (_, i) => ['apple', 'river', 'stone', 'cloud'][i % 4]).join(' ')), 'twelve plain words');
  assert.ok(looksSecret('  ' + Array.from({ length: 24 }, () => 'abandon').join('  ') + ' '), 'twenty-four words, odd spacing');
  // a paste that arrives cut short is still a secret (the old maxlength cut a 66-character key to 60 and a long phrase mid-word)
  assert.ok(looksSecret(('0x' + 'ab12'.repeat(16)).slice(0, 60)), 'a key cut to 60 characters');
  assert.ok(looksSecret('ab12'.repeat(16).slice(0, 48)), '48 hex digits');
  assert.equal(looksSecret('ab12'.repeat(16).slice(0, 47)), false, '47 is below the line (a 40-digit public address is far below it)');
  assert.ok(looksSecret(Array.from({ length: 11 }, (_, i) => ['apple', 'river', 'stone', 'cloud'][i % 4]).join(' ') + ' st'), 'eleven words and the start of a twelfth');
  for (const ok of ['My Door', 'Zebra Door Q7', 'The Open Source Orchestra Door of the Garden Gate', 'a94a8fe5ccb19ba61c4c0873d391e98', 'the quick brown fox jumps over the lazy dog', 'Alex', 'The Open Source Orchestra', 'Aria', '🌺', 'https://example.org', 'a short walk through the frame', '0x25965899f4600b3AA5362ee4f34be95E5E62c934', '', null, undefined]) assert.equal(looksSecret(ok), false, String(ok));
});

// ── SITE-11 ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
test('SITE-11: a scripting or data scheme never reaches an href or src, however it is spelled', () => {
  const bad = ['javascript:alert(1)', ' JaVa' + ch(9) + 'ScRiPt:alert(1)', 'java' + ch(10) + 'script:alert(1)', ch(1) + 'javascript:alert(1)', 'data:text/html,<script>x</script>', 'vbscript:x', ch(0xad) + 'javascript:x', 'java' + ch(0x200b) + 'script:x'];
  for (const v of bad) for (const a of ['href', 'src', 'HREF', 'action', 'formaction', 'xlink:href', 'poster']) assert.equal(isSafeAttr(a, v), false, `${a}=${JSON.stringify(v)}`);
  for (const v of ['https://example.org/', '#x', 'mailto:a@b.c', 'previews/theater/index.html', '/vendor/frames/frames.js']) assert.equal(isSafeAttr('href', v), true, v);
  assert.equal(isSafeAttr('title', 'javascript:alert(1)'), true, 'only URL attributes are looked at');
  assert.equal(isSafeAttr('class', 'data:x'), true);
});
