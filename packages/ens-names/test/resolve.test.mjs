// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// Resolution through the Universal Resolver on two RPCs that must agree — replayed from RECORDED answers (test/fixtures/rpc-recorded.json, block numbers inside;
// `OHANA_LIVE=1 node tools/record-fixtures.mjs` re-records). The fixture transport FAILS CLOSED on anything not recorded. Names of the ʻohana are spelled from
// fragments (laws L18/L21 lints); the fixture itself holds only encoded bytes.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolveSteward, resolveCalldata, decodeResolveResult, describeResolution, describeCalldata, readOnce } from '../src/resolve.mjs';
import { fixtureTransport, RpcError, FIXTURE_SPEC } from '../src/rpc.mjs';
import { DEFAULT_RPCS, DEFAULT_KEYS, UNIVERSAL_RESOLVER, LEGACY_REGISTRY } from '../src/contracts.mjs';
import { namehash, dnsEncode } from '../src/names.mjs';
import { encodeCall, encodeTuple, bytesToHex } from '../src/abi.mjs';
import { toChecksumAddress } from '../../gift-rail/src/address.mjs';

const frag = (...p) => p.join('');
const FIX = JSON.parse(readFileSync(new URL('./fixtures/rpc-recorded.json', import.meta.url), 'utf8'));
const T = () => fixtureTransport(FIX);
const STEWARD = frag('shaka.', 'osoartist', '.eth');
const OWNER_NAME = frag('osoartist', '.eth');
const STEWARD_ADDR = toChecksumAddress(frag('0x2596', '5899f4600b3a', 'a5362ee4f34be95e5e62c934'));
const BOGUS = 'this-name-does-not-exist-ohana-sanctuary-check.eth';
const clone = (x) => JSON.parse(JSON.stringify(x));

test('the fixture is what the recorder writes: spec, both RPCs, a block number and chain id 1 from each', () => {
  assert.equal(FIX.spec, FIXTURE_SPEC);
  assert.ok(FIX.recorded_at && /^\d{4}-\d{2}-\d{2}T/.test(FIX.recorded_at));
  assert.deepEqual(FIX.rpcs, [...DEFAULT_RPCS]);
  for (const url of DEFAULT_RPCS) {
    assert.equal(FIX.responses[url]['eth_chainId|[]'].result, '0x1');
    assert.ok(Number(BigInt(FIX.responses[url]['eth_blockNumber|[]'].result)) > 20_000_000, url + ' block number recorded');
  }
});

test('the one steward name of the ʻohana that resolves today: addr through the Universal Resolver; the LEGACY registry says owner/resolver 0x0 (the migrated-to-ENSv2 scar) — both RPCs agree', async () => {
  const r = await resolveSteward(STEWARD, { transport: T() });
  assert.equal(r.verdict, 'agree', JSON.stringify(r));
  assert.equal(r.status, 'resolved');
  assert.equal(r.addr, STEWARD_ADDR);
  assert.notEqual(r.resolver, null);
  assert.deepEqual(r.legacy, { owner: null, resolver: null }, 'the legacy registry is blind to a migrated name');
  assert.equal(r.rpcs.length, 2); assert.ok(r.rpcs.every((x) => typeof x.block === 'number'));
  // the agent records are NOT set yet — the status says exactly that, no more
  assert.equal(r.texts['agent-context'], null);
  const txt = describeResolution(r);
  assert.match(txt, /verdict: AGREE · status resolved/); assert.match(txt, /migrated to ENSv2: the legacy registry is blind here/); assert.match(txt, /text agent-context: \(none\)/);
});

test('the owner name itself resolves too (legacy registry 0x0 vs the Universal Resolver: the scar, reproduced from recorded bytes)', async () => {
  const r = await resolveSteward(OWNER_NAME, { transport: T() });
  assert.equal(r.verdict, 'agree', JSON.stringify(r));
  assert.equal(r.status, 'resolved');
  assert.equal(r.addr, STEWARD_ADDR);
  assert.deepEqual(r.legacy, { owner: null, resolver: null });
});

test('controls: vitalik.eth resolves to the address ENSIP-23 prints; ur.integration-tests.eth → 0x2222…2222 (so this client goes through the Universal Resolver)', async () => {
  const v = await resolveSteward('vitalik.eth', { transport: T() });
  assert.equal(v.verdict, 'agree'); assert.equal(v.status, 'resolved');
  assert.equal(v.addr, '0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045');
  const u = await resolveSteward('ur.integration-tests.eth', { transport: T() });
  assert.equal(u.verdict, 'agree'); assert.equal(u.addr, '0x2222222222222222222222222222222222222222', 'docs: "If it instead returns 0x1111…1111, you likely need to update your web3 library"');
});

test('a bogus name is EMPTY (ResolverNotFound from the Universal Resolver, agreed by both RPCs) — never an error, never a value', async () => {
  const r = await resolveSteward(BOGUS, { transport: T() });
  assert.equal(r.verdict, 'agree'); assert.equal(r.status, 'empty'); assert.equal(r.addr, null); assert.equal(r.resolver, null);
  assert.ok(Object.values(r.texts).every((v) => v === null));
  assert.match(describeResolution(r), /the name holds nothing/);
});

test('DISAGREEMENT refuses: one RPC changed its mind about the address → verdict disagree, no addr, no texts, the differing fields named', async () => {
  const f = clone(FIX);
  const url = DEFAULT_RPCS[1];
  const q = resolveCalldata(STEWARD, DEFAULT_KEYS);
  const k = 'eth_call|' + JSON.stringify([{ to: UNIVERSAL_RESOLVER, data: q.data }, 'latest']);
  assert.ok(f.responses[url][k], 'the recorded call is keyed as the resolver sends it');
  // forge the second RPC's answer: same shape, another address
  const forged = decodeResolveResult(f.responses[url][k].result, DEFAULT_KEYS);
  const other = '0x' + '42'.repeat(20);
  const items = [bytesToHex(encodeTuple(['address'], [other])), ...DEFAULT_KEYS.map(() => bytesToHex(encodeTuple(['string'], [''])))];
  f.responses[url][k] = { result: bytesToHex(encodeTuple(['bytes', 'address'], [bytesToHex(encodeTuple(['bytes[]'], [items])), forged.resolver])) };
  const r = await resolveSteward(STEWARD, { transport: fixtureTransport(f) });
  assert.equal(r.verdict, 'disagree');
  assert.deepEqual(r.differs, ['addr']);
  assert.equal(r.addr, undefined); assert.equal(r.texts, undefined);
  assert.match(r.refused, /do not agree on addr/);
  assert.match(describeResolution(r), /DISAGREE \(refused\)/);
  // a text record that differs is named too
  const g = clone(FIX);
  const items2 = [bytesToHex(encodeTuple(['address'], [STEWARD_ADDR])), bytesToHex(encodeTuple(['string'], ['I am a machine'])), ...DEFAULT_KEYS.slice(1).map(() => bytesToHex(encodeTuple(['string'], [''])))];
  g.responses[url][k] = { result: bytesToHex(encodeTuple(['bytes', 'address'], [bytesToHex(encodeTuple(['bytes[]'], [items2])), forged.resolver])) };
  const r2 = await resolveSteward(STEWARD, { transport: fixtureTransport(g) });
  assert.equal(r2.verdict, 'disagree'); assert.deepEqual(r2.differs, ['text:agent-context']);
});

test('UNAVAILABLE refuses: a name no RPC answered for is never resolved from one source — the fixture fails closed on the unrecorded call', async () => {
  const r = await resolveSteward('nobody-recorded-this.example', { transport: T() });
  assert.equal(r.verdict, 'unavailable'); assert.equal(r.addr, undefined);
  assert.ok(r.errors.every((e) => /fail closed/.test(e)), JSON.stringify(r.errors));
  // one RPC down (its answers removed) → unavailable, even though the other one knows
  const f = clone(FIX); delete f.responses[DEFAULT_RPCS[1]];
  const half = await resolveSteward(STEWARD, { transport: fixtureTransport(f) });
  assert.equal(half.verdict, 'unavailable'); assert.equal(half.rpcs[0].block > 0, true); assert.equal(half.rpcs[1].block, null);
  assert.match(describeResolution(half), /one RPC alone is not a fact/);
});

test('the calldata is resolve(dnsEncode(name), multicall([addr(node), text(node,k)…])) — decoded independently; exactly two distinct RPCs are required', async () => {
  const q = resolveCalldata('Aria.Example.eth', ['agent-context']);
  assert.equal(q.name, 'aria.example.eth'); assert.equal(q.node, namehash('aria.example.eth')); assert.equal(q.dns, dnsEncode('aria.example.eth'));
  const d = describeCalldata(q.data);
  assert.equal(d.dnsName, dnsEncode('aria.example.eth'));
  assert.deepEqual(d.calls.map((c) => c.selector), ['0x3b3b57de', '0x59d1d43c']);
  assert.equal(q.data.slice(0, 10), '0x9061b923');
  await assert.rejects(() => resolveSteward(STEWARD, { transport: T(), rpcs: [DEFAULT_RPCS[0]] }), /exactly two distinct RPCs/);
  await assert.rejects(() => resolveSteward(STEWARD, { transport: T(), rpcs: [DEFAULT_RPCS[0], DEFAULT_RPCS[0]] }), /exactly two distinct RPCs/);
  await assert.rejects(() => resolveSteward(STEWARD, {}), /needs a transport/);
  await assert.rejects(() => resolveSteward('ünïcode.eth', { transport: T() }), /ENSIP-15/);
});

test('the fixture transport is a mock that FAILS CLOSED: a method off the allowlist, an unrecorded URL, a wrong spec', async () => {
  const t = T();
  await assert.rejects(() => t('https://nobody.example', 'eth_blockNumber', []), RpcError);
  await assert.rejects(() => t(DEFAULT_RPCS[0], 'eth_sendRawTransaction', ['0x00']), /fail closed/);
  assert.throws(() => fixtureTransport({ spec: 'something-else', responses: {} }), /not an ohana-ens-rpc-fixture/);
  // the recorded legacy-registry reads are plain owner()/resolver() calls at the registry the docs name
  const q = resolveCalldata(STEWARD, DEFAULT_KEYS);
  const ownerKey = 'eth_call|' + JSON.stringify([{ to: LEGACY_REGISTRY, data: encodeCall('owner(bytes32)', [q.node]) }, 'latest']);
  assert.equal(FIX.responses[DEFAULT_RPCS[0]][ownerKey].result, '0x' + '00'.repeat(32));
});

test('MUTATION twin: a resolver that compares only the address (and forgets the records) would call a text disagreement "agree" — ours does not', async () => {
  const f = clone(FIX); const url = DEFAULT_RPCS[1];
  const q = resolveCalldata(STEWARD, DEFAULT_KEYS); const k = 'eth_call|' + JSON.stringify([{ to: UNIVERSAL_RESOLVER, data: q.data }, 'latest']);
  const forged = decodeResolveResult(f.responses[url][k].result, DEFAULT_KEYS);
  const items = [bytesToHex(encodeTuple(['address'], [STEWARD_ADDR])), ...DEFAULT_KEYS.map((_, i) => bytesToHex(encodeTuple(['string'], [i === 2 ? 'changed' : ''])))];
  f.responses[url][k] = { result: bytesToHex(encodeTuple(['bytes', 'address'], [bytesToHex(encodeTuple(['bytes[]'], [items])), forged.resolver])) };
  const a = await readOnce(fixtureTransport(f), DEFAULT_RPCS[0], STEWARD); const b = await readOnce(fixtureTransport(f), url, STEWARD);
  const weak = a.addr === b.addr;                 // the mutant's whole judgement
  assert.equal(weak, true, 'the weak comparison is fooled');
  assert.equal((await resolveSteward(STEWARD, { transport: fixtureTransport(f) })).verdict, 'disagree');
});

test(`live read (OHANA_LIVE=1 only): the steward name resolves on two public RPCs today — otherwise skipped, declared`, { skip: process.env.OHANA_LIVE !== '1' && 'OHANA_LIVE is not 1 — the live read is skipped (recorded fixtures cover the same names)' }, async () => {
  const { liveTransport } = await import('../src/rpc.mjs');
  const r = await resolveSteward(STEWARD, { transport: liveTransport() });
  assert.equal(r.verdict, 'agree', JSON.stringify(r));
  assert.equal(r.addr, STEWARD_ADDR);
  console.log('live blocks ' + r.rpcs.map((x) => x.url + ' ' + x.block).join(' · '));
});
