// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// The pure primitives: paths, bytes/sha256, keccak256 + EIP-55, the mini JSON-Schema validator, colour contrast, unified diff.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { checkRel, normalizeRel, isWithin, relative, dirname, resolveFrom } from '../src/kit/path.mjs';
import { sha256Hex, utf8Encode, utf8Decode } from '../src/kit/bytes.mjs';
import { keccak256Hex, toChecksumAddress, isChecksumAddress } from '../src/kit/keccak.mjs';
import { validateSchema } from '../src/kit/schema-validate.mjs';
import { accentContrast, contrastRatio } from '../src/kit/color.mjs';
import { unifiedDiff } from '../src/kit/diff.mjs';

test('path: unsafe relative paths are refused, safe ones normalised', () => {
  for (const bad of ['', '/etc/passwd', '../x', 'a/../../x', '..', 'C:\\x', 'C:/x', '~/x', 'a\\b', 'a\u0000b', 'a\nb', 'x'.repeat(300)]) assert.equal(checkRel(bad).ok, false, JSON.stringify(bad));
  assert.equal(normalizeRel('./a//b/./c'), 'a/b/c');
  assert.equal(normalizeRel('a/b/../c'), 'a/c');
  assert.equal(normalizeRel('.'), '');
  assert.equal(normalizeRel('a/../..'), null);
  assert.equal(checkRel('a/..').ok, true);
  assert.ok(isWithin('', 'x') && isWithin('a', 'a/b') && isWithin('a', 'a') && !isWithin('a', 'ab'));
  assert.equal(relative('frames/doors', 'vendor/frames/frames/minimal.json'), '../../vendor/frames/frames/minimal.json');
  assert.equal(relative('', 'a/b.json'), 'a/b.json');
  assert.equal(dirname('a/b/c'), 'a/b');
  assert.equal(resolveFrom('a/b/c.html', '../d.html'), 'a/d.html');
  assert.equal(resolveFrom('a/b/c.html', '/x.html'), 'x.html');
});

test('bytes: utf8 round-trips and sha256 equals node:crypto (incl. block boundaries)', () => {
  const s = 'ʻohana 🌺 é — \u{1F3B6}';
  assert.deepEqual(Buffer.from(utf8Encode(s)), Buffer.from(s));
  assert.equal(utf8Decode(utf8Encode(s)), s);
  assert.equal(utf8Decode(Uint8Array.from([0xff, 0x41, 0xc3])), '\ufffdA\ufffd');
  for (const n of [0, 1, 54, 55, 56, 63, 64, 65, 119, 120, 128, 1000]) {
    const t = 'x'.repeat(n);
    assert.equal(sha256Hex(t), createHash('sha256').update(t).digest('hex'), 'length ' + n);
  }
  const bin = Uint8Array.from({ length: 300 }, (_, i) => (i * 7) & 255);
  assert.equal(sha256Hex(bin), createHash('sha256').update(bin).digest('hex'));
});

test('keccak256: published vectors (incl. a multi-block message checked against pycryptodome)', () => {
  assert.equal(keccak256Hex(''), 'c5d2460186f7233c927e7db2dcc703c0e500b653ca82273b7bfad8045d85a470');
  assert.equal(keccak256Hex('abc'), '4e03657aea45a94fc7d47ba826c8d667c0d1e6e33a64a036ec44f58fa12d6c45');
  assert.equal(keccak256Hex('a'.repeat(300)), '5b7e0e47a96f32a88b4f14ca177982790807c40e1a105742ba0fc1babe1ef826');
});

test('EIP-55: the specification vectors verify; a one-letter change, lowercase typos and bad lengths do not', () => {
  const vectors = [
    '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed', '0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359', '0xdbF03B407c01E7cD3CBea99509d93f8DDDC8C6FB', '0xD1220A0cf47c7B9Be7A2E6BA89F429762e7b9aDb',
    '0x52908400098527886E0F7030069857D2E4169EE7', '0x8617E340B3D01FA5F11F306F4090FD50E238070D', '0xde709f2102306220921060314715629080e2fb77', '0x27b1fdb04752bbc536007a920d24acb045561c26',
  ];
  for (const v of vectors) { assert.ok(isChecksumAddress(v), v); assert.equal(toChecksumAddress(v.toLowerCase()), v); }
  const good = vectors[0];
  assert.equal(isChecksumAddress(good.replace('5aAeb', '5aaeb')), false);              // one case flipped
  assert.equal(isChecksumAddress(good.toLowerCase()), false);                           // lowercase of a mixed-case address carries no checksum
  assert.equal(isChecksumAddress(good.slice(0, -1)), false);                            // 39 hex
  assert.equal(isChecksumAddress(good + '0'), false);                                   // 41 hex
  assert.equal(isChecksumAddress('0x' + 'g'.repeat(40)), false);
  assert.equal(toChecksumAddress(5), null);
});

test('schema validator: types, patterns, required, additionalProperties, $ref, if/then, oneOf — and it never echoes the value', () => {
  const schema = {
    type: 'object', required: ['a'], additionalProperties: false,
    properties: {
      a: { type: 'string', pattern: '^[a-z]+$', 'x-message': 'lower-case letters only' },
      n: { type: 'integer', minimum: 1, maximum: 3 },
      list: { type: 'array', maxItems: 2, uniqueItems: true, items: { $ref: '#/$defs/s' } },
      mode: { enum: ['x', 'y'] },
      one: { oneOf: [{ type: 'string' }, { type: 'number' }] },
      cond: { type: 'object', if: { properties: { k: { const: 'door' } } }, then: { required: ['label'] } },
    },
    $defs: { s: { type: 'string', maxLength: 3 } },
  };
  const E = (v) => validateSchema(schema, v);
  assert.deepEqual(E({ a: 'ok' }), []);
  assert.ok(E({}).some((e) => e.code === 'required' && e.path === '/a'));
  assert.ok(E({ a: 'ok', z: 1 }).some((e) => e.code === 'additionalProperties' && e.path === '/z'));
  const bad = E({ a: 'SECRET-VALUE-123' });
  assert.equal(bad[0].message, 'lower-case letters only');
  assert.ok(!JSON.stringify(bad).includes('SECRET-VALUE'));
  assert.ok(E({ a: 'ok', n: 0 }).some((e) => e.code === 'minimum'));
  assert.ok(E({ a: 'ok', n: 1.5 }).some((e) => e.code === 'type'));
  assert.ok(E({ a: 'ok', list: ['a', 'a'] }).some((e) => e.code === 'uniqueItems'));
  assert.ok(E({ a: 'ok', list: ['toolong'] }).some((e) => e.path === '/list/0' && e.code === 'maxLength'));
  assert.ok(E({ a: 'ok', mode: 'z' }).some((e) => e.code === 'enum'));
  assert.ok(E({ a: 'ok', one: true }).some((e) => e.code === 'oneOf'));
  assert.ok(E({ a: 'ok', cond: { k: 'door' } }).some((e) => e.path === '/cond/label'));
  assert.deepEqual(E({ a: 'ok', cond: { k: 'other' } }), []);
  assert.ok(validateSchema({ $ref: '#/nope' }, 1).some((e) => e.code === 'bad-ref'));
});

test('colour: WCAG contrast; the default accent passes on the plum glass, a dark one does not', () => {
  assert.equal(Math.round(contrastRatio('#000000', '#ffffff')), 21);
  assert.ok(accentContrast('#e8c476').ok);
  assert.ok(accentContrast('#fbe2a0').ok);
  const dark = accentContrast('#222222');
  assert.equal(dark.ok, false);
  assert.ok(dark.ratio < 4.5);
  assert.equal(accentContrast('nope').ok, false);
});

test('unified diff: create, replace, identical, and a hunk header that counts right', () => {
  assert.equal(unifiedDiff('a\nb\n', 'a\nb\n', 'x.txt'), '');
  const created = unifiedDiff(null, 'one\ntwo\n', 'new.txt');
  assert.match(created, /^--- \/dev\/null\n\+\+\+ b\/new\.txt\n@@ -0,0 \+1,2 @@\n\+one\n\+two\n$/);
  const changed = unifiedDiff('a\nb\nc\nd\n', 'a\nB\nc\nd\ne\n', 'f.txt');
  assert.match(changed, /^--- a\/f\.txt\n\+\+\+ b\/f\.txt\n@@ -1,4 \+1,5 @@\n a\n-b\n\+B\n c\n d\n\+e\n$/);
  assert.equal(unifiedDiff('x\r\ny\r\n', 'x\r\ny\r\n', 'c.txt'), '');
});
