// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// The wizard's zero-dependency ZIP "store" writer: the archive must be valid for three independent readers (Info-ZIP `unzip -t`, Python's zipfile,
// and our own reader), byte-deterministic, and unable to write a hostile name.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { writeFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { makeZip, readZip, crc32, checkZipName } from '../../site/js/zip.mjs';
import { tmp } from './helpers/tmp.mjs';

const enc = new TextEncoder();
const sample = () => [
  { name: 'ohana.config.json', data: '{\n  "spec": "ohana-door/0.1"\n}\n' },
  { name: 'frames/doors/example.org.json', data: '{"frame":"osoframes/0.1"}\n' },
  { name: 'unicode/ʻŌlelo-café-🌺.txt', data: 'aloha ʻohana ✓' },
  { name: 'empty.txt', data: '' },
  { name: 'binary.bin', data: Uint8Array.from({ length: 70000 }, (_v, i) => (i * 31 + 7) & 255) },
];

test('crc32 matches the published check values', () => {
  assert.equal(crc32(enc.encode('123456789')), 0xcbf43926);
  assert.equal(crc32(new Uint8Array(0)), 0);
  assert.equal(crc32(enc.encode('The quick brown fox jumps over the lazy dog')), 0x414fa339);
});

test('the archive is valid for unzip -t and Python zipfile, and every file comes back byte for byte', (t) => {
  const dir = tmp(t);
  const zip = makeZip(sample());
  const file = join(dir, 'k.zip');
  writeFileSync(file, zip);
  const u = spawnSync('unzip', ['-t', file], { encoding: 'utf8' });
  assert.equal(u.status, 0, u.stdout + u.stderr);
  assert.match(u.stdout, /No errors detected/);
  const py = spawnSync('python3', ['-I', '-c', 'import sys,zipfile;z=zipfile.ZipFile(sys.argv[1]);assert z.testzip() is None;print(len(z.namelist()));print(sum(z.getinfo(n).compress_type for n in z.namelist()))', file], { encoding: 'utf8' });
  assert.equal(py.status, 0, py.stderr);
  assert.deepEqual(py.stdout.trim().split('\n'), ['5', '0'], 'five entries, all stored');
  const back = readZip(zip);
  for (const e of sample()) assert.deepEqual(Buffer.from(back.get(e.name)), Buffer.from(typeof e.data === 'string' ? enc.encode(e.data) : e.data), e.name);
  // extract with unzip and compare bytes on disk
  const out = join(dir, 'out');
  const x = spawnSync('unzip', ['-q', file, '-d', out], { encoding: 'utf8' });
  assert.equal(x.status, 0, x.stderr);
  assert.equal(readFileSync(join(out, 'ohana.config.json'), 'utf8'), sample()[0].data);
  assert.equal(readFileSync(join(out, 'unicode/ʻŌlelo-café-🌺.txt'), 'utf8'), 'aloha ʻohana ✓');
});

test('deterministic: the same files always make the same bytes', () => {
  assert.deepEqual(Buffer.from(makeZip(sample())), Buffer.from(makeZip(sample())));
});

test('hostile or malformed names are refused, never written', () => {
  for (const bad of ['../evil', '/abs', 'a/../b', 'a//b', 'a\\b', 'C:/x', 'dir/', '', 'a\u0000b', './x']) {
    assert.notEqual(checkZipName(bad), null, JSON.stringify(bad));
    assert.throws(() => makeZip([{ name: bad, data: 'x' }]), RangeError, JSON.stringify(bad));
  }
  assert.throws(() => makeZip([{ name: 'a', data: 'x' }, { name: 'a', data: 'y' }]), /duplicate/);
});

test('a flipped byte is caught by the reader (CRC)', () => {
  const zip = makeZip([{ name: 'a.txt', data: 'hello world' }]);
  const bad = new Uint8Array(zip);
  bad[40] ^= 1;
  assert.throws(() => readZip(bad), /CRC|bad/);
});

// ── SITE-9 (PAʻA, 28 Nov 2026): names that are safe from traversal but not from a spoofed or colliding extraction ─────────────────────────────────
const U = (...codes) => String.fromCodePoint(...codes);

test('SITE-9: names that look other than they are, or land on another file on someone else’s computer, are refused', () => {
  const hostile = {
    'C1 control': 'a' + U(0x85) + 'b', 'bidi override': 'pub' + U(0x202e) + 'lic/x.txt', 'bidi isolate': 'a' + U(0x2066) + 'b', 'zero-width space': 'a' + U(0x200b) + 'b',
    'zero-width joiner': 'a' + U(0x200d) + 'b', 'soft hyphen': 'a' + U(0xad) + 'b', 'byte-order mark': U(0xfeff) + 'a', 'line separator': 'a' + U(0x2028) + 'b',
    'NTFS stream': 'dir/a:b', 'drive letter in a later segment': 'x/C:/y', 'trailing dot (folder)': 'dir./x', 'trailing space (folder)': 'dir /x', 'trailing dot (file)': 'x/y.',
    'device CON': 'CON/x', 'device with extension': 'x/nul.txt', 'device COM1': 'COM1', 'device lpt9': 'a/lpt9.log', 'angle bracket': 'a<b', 'question mark': 'a?b', star: 'a*b', pipe: 'a|b', quote: 'a"b',
  };
  for (const [what, name] of Object.entries(hostile)) {
    assert.notEqual(checkZipName(name), null, what);
    assert.throws(() => makeZip([{ name, data: 'x' }]), RangeError, what);
  }
});

test('SITE-9: every name the kit really writes still passes (nothing legitimate is refused)', () => {
  for (const n of ['START-HERE.txt', 'ohana.config.json', '.well-known/ohana.json', '.gitignore', 'frames/doors/example.org.json', 'agents/aria/SOUL.md', 'gift/chains.json', 'NOTICE-ohana-sanctuary',
    'llms.txt', 'unicode/' + U(0x2bb, 0x14c) + 'lelo-caf' + U(0xe9) + '-' + U(0x1f33a) + '.txt', 'x402-bless.json', 'artist.json', 'vendor/frames/LICENSES/AGPL-3.0-or-later.txt', 'bell/bell.config.json', 'ohana-my-door-example-net/START-HERE.txt', 'console.log.txt', 'conx/readme']) {
    assert.equal(checkZipName(n), null, n);
  }
});

test('SITE-9: names that differ only by case or by Unicode form would overwrite each other on macOS and Windows — refused', () => {
  assert.throws(() => makeZip([{ name: 'A.txt', data: '1' }, { name: 'a.txt', data: '2' }]), /duplicate/);
  assert.throws(() => makeZip([{ name: 'caf' + U(0xe9), data: '1' }, { name: 'cafe' + U(0x301), data: '2' }]), /duplicate/);
  assert.throws(() => makeZip([{ name: 'dir/X.json', data: '1' }, { name: 'dir/x.JSON', data: '2' }]), /duplicate/);
  assert.doesNotThrow(() => makeZip([{ name: 'a.txt', data: '1' }, { name: 'b.txt', data: '2' }]));
});

test('SITE-9: an archive that would need ZIP64 is refused before anything is written — the whole size is checked, not only where each entry starts', () => {
  const big = () => { const b = new Uint8Array(1); Object.defineProperty(b, 'length', { value: 0x90000000 }); return b; };
  assert.throws(() => makeZip([{ name: 'a.bin', data: big() }, { name: 'b.bin', data: big() }]), /ZIP64/, 'two entries under 4 GiB each, together over it');
  assert.throws(() => makeZip([{ name: 'a.bin', data: big() }, { name: 'b.bin', data: new Uint8Array(0x7ffffff0 > 0 ? 1 : 0) }, { name: 'c.bin', data: big() }]), /ZIP64/);
});
