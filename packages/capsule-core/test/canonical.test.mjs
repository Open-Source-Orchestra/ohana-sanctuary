// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
import test from 'node:test';
import assert from 'node:assert/strict';
import { canonicalize, parseStrict, parseCanonical, canonicalizeJsonText, b64u, CapsuleError } from '../src/index.mjs';

const s = (v) => canonicalize(v).toString('utf8');

test('canonicalize: keys sorted, no whitespace, nested', () => {
  assert.equal(s({ b: 1, a: [true, null, { z: 'x', y: -5 }], c: '' }), '{"a":[true,null,{"y":-5,"z":"x"}],"b":1,"c":""}');
  assert.equal(s([]), '[]');
  assert.equal(s({}), '{}');
});

test('canonicalize: RFC 8785 string escaping and raw UTF-8', () => {
  assert.equal(s('a"b\\c\n\r\t\b\f'), '"a\\"b\\\\c\\n\\r\\t\\b\\f"');
  assert.equal(s('\u0001\u001f'), '"\\u0001\\u001f"'); // lowercase hex
  assert.equal(s('\u007f'), '"\u007f"');                // DEL is NOT escaped
  assert.equal(s('ʻohana 🌺 é'), '"ʻohana 🌺 é"');
  assert.deepEqual([...canonicalize('é')], [0x22, 0xc3, 0xa9, 0x22]); // UTF-8 bytes
});

test('canonicalize: integers up to 2^53 only', () => {
  assert.equal(s(0), '0');
  assert.equal(s(2 ** 53), '9007199254740992');
  assert.equal(s(-(2 ** 53)), '-9007199254740992');
  assert.equal(s(10n ** 3n), '1000');
  for (const bad of [1.5, 0.1, NaN, Infinity, -Infinity, 2 ** 53 + 2, -0, 1e21]) {
    assert.throws(() => canonicalize(bad), (e) => e instanceof CapsuleError && e.class === 'bad-json', String(bad));
  }
  assert.throws(() => canonicalize(2n ** 60n), CapsuleError);
});

test('canonicalize: non-ASCII keys, lone surrogates, undefined, non-plain objects are refused', () => {
  assert.throws(() => canonicalize({ 'é': 1 }), /ASCII/);
  assert.throws(() => canonicalize({ k: '\ud800' }), /surrogate/);
  assert.throws(() => canonicalize({ k: undefined }), CapsuleError);
  assert.throws(() => canonicalize([1, undefined]), CapsuleError);
  assert.throws(() => canonicalize([, 1]), CapsuleError); // sparse
  assert.throws(() => canonicalize(new Date()), CapsuleError);
  assert.throws(() => canonicalize(new Map()), CapsuleError);
  assert.throws(() => canonicalize(Buffer.from('x')), CapsuleError);
  assert.throws(() => canonicalize({ [Symbol('x')]: 1 }), CapsuleError);
  assert.throws(() => canonicalize(() => 1), CapsuleError);
  let deep = 1;
  for (let i = 0; i < 80; i++) deep = [deep];
  assert.throws(() => canonicalize(deep), /deep/);
});

test('parseStrict: duplicate keys, floats, BOM, bad escapes, trailing data are all refused', () => {
  const refuse = (text, re) => assert.throws(() => parseStrict(text), (e) => e instanceof CapsuleError && e.class === 'bad-json' && (!re || re.test(e.message)), text);
  refuse('{"a":1,"a":2}', /duplicate/);
  refuse('{"a":{"b":1,"b":1}}', /duplicate/);
  refuse('1.5', /float|integer/);
  refuse('1e3', /float|integer/);
  refuse('-0', /negative zero/);
  refuse('9007199254740993', /2\^53/);
  refuse('01', /leading zero/);
  refuse('{"é":1}', /ASCII/);
  refuse('"\\ud800"', /surrogate/);
  refuse('"\\x"', /escape/);
  refuse('"a\nb"', /control/);
  refuse('[1,]', undefined);
  refuse('{"a":1} x', /trailing/);
  refuse('﻿{}', /BOM/);
  assert.throws(() => parseStrict(Buffer.from([0xef, 0xbb, 0xbf, 0x7b, 0x7d])), /BOM/);
  assert.throws(() => parseStrict(Buffer.from([0xff, 0xfe])), /UTF-8/);
});

test('parseStrict: valid documents, __proto__ is just a key', () => {
  assert.deepEqual(parseStrict(' { "a" : [ 1 , -2 , "x\\u00e9\\n" ] , "b" : null } '), { a: [1, -2, 'xé\n'], b: null });
  const o = parseStrict('{"__proto__":{"polluted":true}}');
  assert.equal(Object.hasOwn(o, '__proto__'), true);
  assert.equal({}.polluted, undefined);
  assert.equal(o.polluted, undefined);
  assert.equal(parseStrict('"\\ud83c\\udf3a"'), '🌺');
});

test('parseCanonical: only the canonical encoding passes (whitespace, key order, escapes)', () => {
  const ok = Buffer.from('{"a":1,"b":[2]}');
  assert.deepEqual(parseCanonical(ok), { a: 1, b: [2] });
  for (const text of ['{"b":[2],"a":1}', '{"a":1, "b":[2]}', ' {"a":1,"b":[2]}', '{"a":1,"b":[2]}\n', '{"a":"\\u0041"}']) {
    assert.throws(() => parseCanonical(Buffer.from(text)), (e) => e.class === 'bad-json' && /canonical/.test(e.message), text);
  }
});

test('canonicalizeJsonText: duplicates and floats rejected on the text path', () => {
  assert.equal(canonicalizeJsonText('{ "b":1, "a":2 }').toString(), '{"a":2,"b":1}');
  assert.throws(() => canonicalizeJsonText('{"a":1,"a":1}'), /duplicate/);
  assert.throws(() => canonicalizeJsonText('{"a":1.0}'), /float|integer/);
});

test('round trip: parseStrict(canonicalize(x)) deep-equals x for random restricted documents', () => {
  let seed = 12345;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  const word = () => String.fromCharCode(...Array.from({ length: 1 + Math.floor(rnd() * 6) }, () => 97 + Math.floor(rnd() * 26)));
  const gen = (d) => {
    const r = rnd();
    if (d > 3 || r < 0.3) return [0, -7, 2 ** 53, true, false, null, 'ʻ🌺\n"\\', word()][Math.floor(rnd() * 8)];
    if (r < 0.6) return Array.from({ length: Math.floor(rnd() * 4) }, () => gen(d + 1));
    return Object.fromEntries(Array.from({ length: Math.floor(rnd() * 4) }, () => [word(), gen(d + 1)]));
  };
  for (let i = 0; i < 300; i++) {
    const v = gen(0);
    const bytes = canonicalize(v);
    assert.deepEqual(parseStrict(bytes), v);
    assert.deepEqual(canonicalize(parseStrict(bytes)), bytes);
  }
});

test('b64u: no padding, url alphabet, strict decode', () => {
  assert.equal(b64u.encode(Buffer.from([0xfb, 0xff, 0xfe])), '-__-');
  assert.equal(b64u.encode(Buffer.alloc(0)), '');
  assert.equal(b64u.encode(Buffer.from('a')), 'YQ');
  assert.deepEqual(b64u.decode('YQ'), Buffer.from('a'));
  for (const bad of ['YQ==', 'Y', 'a+b', 'a/b', 'YR', ' YQ', 'YQ\n']) {
    assert.throws(() => b64u.decode(bad), (e) => e.class === 'bad-encoding', JSON.stringify(bad)); // 'YR' = non-canonical trailing bits
  }
  assert.throws(() => b64u.decodeFixed('YQ', 2), /2 bytes/);
  const buf = Buffer.from(Array.from({ length: 200 }, (_, i) => (i * 37) & 0xff));
  assert.deepEqual(b64u.decode(b64u.encode(buf)), buf);
});
