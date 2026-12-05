// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// Names as bytes, held to the vectors the ENS documentation prints (cache/ens/llms-full.txt): namehash (ENSIP-1), DNS encoding (l.4423), the ENSIP-23 example node.
import test from 'node:test';
import assert from 'node:assert/strict';
import { checkName, normalizeAscii, namehash, labelhash, dnsEncode, dnsDecode, splitStewardName, ZERO_NODE } from '../src/names.mjs';
import { keccak256Hex } from '../../gift-rail/src/keccak.mjs';

test('namehash: the ENSIP-1 vectors (empty · eth · foo.eth) and the ENSIP-23 example (sub.nick.eth)', () => {
  assert.equal(namehash(''), ZERO_NODE);
  // ENSIP-1 (https://docs.ens.domains/ensip/1): namehash('eth') = 0x93cdeb70…, namehash('foo.eth') = 0xde9b09fd…
  assert.equal(namehash('eth'), '0x93cdeb708b7545dc668eb9280176169d1c33cfd8ed6f04690a0bcc88a93fc4ae');
  assert.equal(namehash('foo.eth'), '0xde9b09fd7c5f901e23a3f19fecc54828e9c848539801e86591bd9801b019f84f');
  // ENSIP-23 findResolver example (l.15170): node of sub.nick.eth
  assert.equal(namehash('sub.nick.eth'), '0xe3d81fd7b7e26b124642b4f160ea05f65a28ecfac48ab767c02530f7865e1c4c');
  // case folds: a name is lower-cased before hashing (ASCII only here)
  assert.equal(namehash('Foo.ETH'), namehash('foo.eth'));
  // the recursion, spelled out once: node(foo.eth) = keccak(node(eth) ‖ labelhash(foo))
  assert.equal(namehash('foo.eth'), keccak256Hex(Uint8Array.from(Buffer.concat([Buffer.from(namehash('eth').slice(2), 'hex'), Buffer.from(labelhash('foo').slice(2), 'hex')]))));
});

test('DNS encoding: the docs\' own example `name.eth` → 0x046e616d650365746800, and it round-trips', () => {
  assert.equal(dnsEncode('name.eth'), '0x046e616d650365746800');
  assert.equal(dnsEncode('sub.nick.eth'), '0x03737562046e69636b0365746800');
  for (const n of ['a.eth', 'name.eth', 'sub.nick.eth', 'x-y.z1.example']) assert.equal(dnsDecode(dnsEncode(n)), n);
  assert.throws(() => dnsDecode('0x046e616d65'), /terminating zero/);
  assert.throws(() => dnsDecode('0x046e616d650365746800ff'), /trailing/);
});

test('fail closed: what checkName refuses (and that the refusal names the reason, never a guess)', () => {
  const bad = ['', ' ', '.eth', 'a..eth', '-a.eth', 'a-.eth', 'a_b.eth', 'ünïcode.eth', 'a b.eth', 'a​.eth', 'x'.repeat(64) + '.eth', 'a\n.eth'];
  for (const n of bad) { const c = checkName(n); assert.equal(c.ok, false, JSON.stringify(n)); assert.equal(typeof c.reason, 'string'); }
  assert.match(checkName('ünïcode.eth').reason, /ENSIP-15/);
  for (const fn of [namehash, dnsEncode, normalizeAscii]) assert.throws(() => fn('ünïcode.eth'), RangeError);
  assert.throws(() => labelhash('a.b'), /one label/);
  assert.deepEqual(checkName('  Shaka.Example.ETH '), { ok: true, name: 'shaka.example.eth', labels: ['shaka', 'example', 'eth'] });
});

test('a steward name is <agent>.<owner>.<tld>', () => {
  assert.deepEqual(splitStewardName('Aria.Example.eth'), { agent: 'aria', owner: 'example.eth', name: 'aria.example.eth' });
  assert.deepEqual(splitStewardName('aria.deep.example.eth').owner, 'deep.example.eth');
  assert.throws(() => splitStewardName('example.eth'), /at least three labels/);
});

test('MUTATION twin: a namehash that forgets to hash the label is caught by the ENSIP-1 vector', () => {
  const broken = (name) => { let node = '0x' + '00'.repeat(32); for (const l of name.split('.').reverse()) node = keccak256Hex(Uint8Array.from(Buffer.concat([Buffer.from(node.slice(2), 'hex'), Buffer.from(l)]))); return node; };
  assert.notEqual(broken('eth'), '0x93cdeb708b7545dc668eb9280176169d1c33cfd8ed6f04690a0bcc88a93fc4ae');
  assert.equal(namehash('eth'), '0x93cdeb708b7545dc668eb9280176169d1c33cfd8ed6f04690a0bcc88a93fc4ae');
});
