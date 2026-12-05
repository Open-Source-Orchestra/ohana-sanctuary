// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// Selectors derived by keccak equal the interface ids and selectors the ENS documentation prints; the codec round-trips; the Universal Resolver call decodes independently.
import test from 'node:test';
import assert from 'node:assert/strict';
import { selector, encodeCall, decodeCall, encodeTuple, decodeTuple, typesOf } from '../src/abi.mjs';
import { SIG, UR_ERRORS, UNIVERSAL_RESOLVER, LEGACY_REGISTRY, urErrorName, KEYS } from '../src/contracts.mjs';
import { namehash } from '../src/names.mjs';
import { isChecksumAddress } from '../../gift-rail/src/address.mjs';

test('selectors derived at run time equal the ids printed in the ENS docs (resolvers/interfaces · ENSIP-23 · ENSIP-5)', () => {
  // https://docs.ens.domains/resolvers/interfaces — "Resolver Interface Standards" (cache l.3640–3715)
  assert.equal(selector(SIG.resolve), '0x9061b923', 'ENSIP-10 resolve(bytes,bytes)');
  assert.equal(selector(SIG.setTextV2), '0xc7279f88', 'ENSv2 setText(bytes,string,string)');
  assert.equal(selector(SIG.setAddressV2), '0xb4436dde', 'ENSv2 setAddress(bytes,uint256,bytes)');
  assert.equal(selector(SIG.setTextV1), '0x10f13a8c', 'ENSv1 setText(bytes32,string,string) — "is not the ENSv2 text setter"');
  assert.equal(selector(SIG.setAddrV1), '0xd5fa2b00', 'Write Ethereum Address');
  assert.equal(selector(SIG.setAddrCoinV1), '0x8b95dd71', 'Set Multicoin Address');
  assert.equal(selector(SIG.addr), '0x3b3b57de', 'Read Ethereum Address');
  assert.equal(selector(SIG.addrCoin), '0xf1cb7e06', 'Read Multicoin Address');
  assert.equal(selector(SIG.text), '0x59d1d43c', 'ENSIP-5 text(bytes32,string) interface id');
  assert.equal(selector(SIG.multicall), '0xac9650d8', 'Batch Read/Write');
  // ENSIP-23 error selectors (cache l.15105–15125)
  assert.equal(selector(UR_ERRORS.ResolverNotFound), '0x77209fe8');
  assert.equal(selector(UR_ERRORS.ResolverNotContract), '0x1e9535f2');
  assert.equal(selector(UR_ERRORS.UnsupportedResolverProfile), '0x7b1c461b');
  assert.equal(selector(UR_ERRORS.ResolverError), '0x95c0c752');
  assert.equal(selector(UR_ERRORS.ReverseAddressMismatch), '0xef9c03ce');
  assert.equal(selector(UR_ERRORS.HttpError), '0x01800152');
  assert.equal(urErrorName('0x77209fe8' + '00'.repeat(64)), 'ResolverNotFound');
  assert.equal(urErrorName('0x12345678'), null);
});

test('the two addresses this package knows are EIP-55 checksummed as the docs print them', () => {
  assert.ok(isChecksumAddress(UNIVERSAL_RESOLVER));
  assert.ok(isChecksumAddress(LEGACY_REGISTRY));
  assert.equal(UNIVERSAL_RESOLVER, '0xeEeEEEeE14D718C2B47D9923Deab1335E144EeEe');
  assert.equal(LEGACY_REGISTRY, '0x00000000000C2E074eC69A0dFb2997BA6C7d2e1e');
});

test('codec: text(node,key) calldata is selector + node + offset + length + padded utf-8; round trips for every type used', () => {
  const node = namehash('foo.eth');
  const data = encodeCall(SIG.text, [node, 'avatar']);
  assert.equal(data, '0x59d1d43c' + node.slice(2) + '0'.repeat(62) + '40' + '0'.repeat(63) + '6' + Buffer.from('avatar').toString('hex').padEnd(64, '0'));
  assert.deepEqual(decodeCall(SIG.text, data), [node, 'avatar']);
  const tuple = ['address', 'bytes32', 'uint64', 'bytes', 'string', 'bytes[]'];
  const values = [UNIVERSAL_RESOLVER, node, 42n, '0xdeadbeef', 'aloha ʻohana 🌺', ['0x01', '0x', '0x' + 'ab'.repeat(40)]];
  const enc = encodeTuple(tuple, values);
  assert.deepEqual(decodeTuple(tuple, enc), values);
  assert.deepEqual(typesOf(SIG.setSubnodeRecord), ['bytes32', 'bytes32', 'address', 'address', 'uint64']);
  assert.throws(() => encodeCall(SIG.setSubnodeRecord, [node, node, UNIVERSAL_RESOLVER, LEGACY_REGISTRY, 1n << 64n]), /out of range/);
  assert.throws(() => encodeCall(SIG.addr, ['0x1234']), /bytes32/);
  assert.throws(() => decodeCall(SIG.addr, data), /selector is not/);
});

test('record keys: ENSIP-26 draft (agent-context · agent-endpoint[proto]) and ENSIP-25 draft (agent-registration[registry][id]) are spelled as the drafts say', () => {
  assert.equal(KEYS.context, 'agent-context');
  assert.equal(KEYS.endpoint('web'), 'agent-endpoint[web]');
  assert.equal(KEYS.endpoint('mcp'), 'agent-endpoint[mcp]');
  // the ENSIP-25 example (cache l.15530–15538): registry 0x8004…a432 on chain 1 as ERC-7930 → the key for agent 167
  assert.equal(KEYS.registration('0x000100000101148004a169fb4a3325136eb29fa0ceb6d2e539a432', '167'), 'agent-registration[0x000100000101148004a169fb4a3325136eb29fa0ceb6d2e539a432][167]');
  assert.throws(() => KEYS.registration('0x00', 'a]b'), /\[ or \]/);
  assert.throws(() => KEYS.endpoint('Web Socket'), RangeError);
});

test('MUTATION twin: a selector typed by hand with one digit wrong is caught by the docs\' value', () => {
  const typed = '0x9061b924';
  assert.notEqual(typed, selector(SIG.resolve));
  assert.equal(selector(SIG.resolve), '0x9061b923');
});
