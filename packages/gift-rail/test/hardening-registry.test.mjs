// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// The hardening wave after PAʻA's white-box review (28 Nov 2026) — the registry validator's regressions. Each test is named for the finding it pins and was
// run against the pre-fix code, where it FAILS (the browser-side scenarios live in test/browser/run.mjs; the verifier's in test/hardening-verifier.test.mjs).
//   GIFT-3 an EVM chain's native currency is counted in 18 decimals · GIFT-5 the browser's check is the CI check · GIFT-6 (validator half) public hosts only
import test from 'node:test';
import assert from 'node:assert/strict';
// a namespace import for what this wave ADDED, so that against the pre-fix code each test fails for its own reason (a missing rule), not as one import error
import * as REGM from '../src/registry.mjs';
import { loadRegistry, validateRegistryFull } from '../src/registry-node.mjs';
import { planChoices } from '../src/plan.mjs';
import { forkRecipients } from './helpers/payer.mjs';

const { validateRegistry, findChain } = REGM;
const isNonPublicHost = (...a) => REGM.isNonPublicHost(...a);

const REG = loadRegistry();
const clone = () => JSON.parse(JSON.stringify(REG));
const row = (reg, id) => reg.chains.find((c) => c.caip2 === id);
const codes = (reg, opts) => validateRegistry(reg, opts).errors.map((e) => e.code);

// ---------------------------------------------------------------------------------------------------------------------
test('GIFT-3 · an EVM chain\'s native currency has 18 decimals: 20 is refused by the schema AND by the semantic rule, in both validators; other families keep their own', () => {
  const r = clone();
  row(r, 'eip155:8453').native.decimals = 20;
  assert.ok(codes(r).includes('native_decimals'));
  assert.ok(codes(r, { level: 'light' }).includes('native_decimals'), 'the browser\'s check refuses it too (the card shows 0.01 and would have asked the wallet for 1)');
  const full = validateRegistryFull(r);
  assert.equal(full.ok, false);
  assert.ok(full.errors.some((e) => e.code === 'schema' && /oneOf|decimals/.test(e.message + e.path)), 'the JSON schema refuses it on its own: ' + JSON.stringify(full.errors.slice(0, 2)));
  for (const d of [0, 6, 17, 19, 36]) { const x = clone(); row(x, 'eip155:10').native.decimals = d; assert.ok(codes(x).includes('native_decimals'), 'decimals ' + d); }
  const tempo = clone(); row(tempo, 'eip155:4217').native.decimals = 6;
  assert.ok(codes(tempo).includes('native_decimals'), 'Tempo is EVM-compatible too');
  assert.equal(findChain(REG, 'hedera:mainnet').native.decimals, 8, 'non-EVM natives keep their own decimals');
  assert.equal(validateRegistryFull(REG).ok, true);
});

// ---------------------------------------------------------------------------------------------------------------------
test('GIFT-5 · the browser\'s light check is the CI check: an unproven `live` row, a http RPC, a http/private facilitator are all refused with the SAME codes', () => {
  const unproven = clone();
  const b = row(unproven, 'eip155:8453');
  b.evidence = [];
  b.facilitators = [{ ...b.facilitators[0], url: 'https://facilitator.attacker.example' }];
  const light = codes(unproven, { level: 'light' });
  for (const c of ['status_above_evidence', 'live_without_evidence', 'settled_without_evidence']) assert.ok(light.includes(c), `light check must refuse ${c} (got ${light.join()})`);
  assert.deepEqual([...new Set(light)].sort(), [...new Set(codes(unproven, { level: 'full' }))].sort(), 'light and full agree');
  const planned = planChoices({ registry: unproven, recipients: forkRecipients('https://fork.example').recipients, walletChainId: 8453 });
  assert.ok(planned.chains.find((c) => c.caip2 === 'eip155:8453').routes.some((r) => r.id === 'x402'), '(the planner trusts what the validator passed and WOULD offer the gas-free route — which is why the validator must not pass this row)');

  const http = clone(); row(http, 'eip155:10').rpc = ['http://rpc.attacker.example/'];
  assert.ok(codes(http, { level: 'light' }).includes('rpc_not_https'), 'a plain-http RPC would be handed to wallet_addEthereumChain');
  const fac = clone(); row(fac, 'eip155:42220').facilitators[0].url = 'http://facilitator.attacker.example';
  assert.ok(codes(fac, { level: 'light' }).includes('facilitator_not_https'));
  const priv = clone(); row(priv, 'eip155:42220').facilitators[0].url = 'https://192.168.0.9/';
  assert.ok(codes(priv, { level: 'light' }).includes('facilitator_private_host'));
  const rpcPriv = clone(); row(rpcPriv, 'eip155:10').rpc = ['https://169.254.169.254/latest'];
  assert.ok(codes(rpcPriv, { level: 'light' }).includes('rpc_private_host'));
  const loop = clone(); row(loop, 'eip155:42220').facilitators[0].url = 'http://127.0.0.1:18430/facilitator';
  assert.equal(validateRegistry(loop, { level: 'light' }).ok, true, 'a loopback facilitator (ohana dev, the demo\'s mock) stays allowed');
  assert.equal(validateRegistry(REG, { level: 'light' }).ok, true, 'the shipped registry passes');
});

test('GIFT-5 · hostile SHAPES fail closed as `malformed`, never as an exception inside the page', () => {
  for (const mutate of [(r) => { r.chains[1].tokens = 'x'; }, (r) => { r.chains[1].facilitators = [null]; }, (r) => { r.chains[1].tokens = [null]; }, (r) => { r.chains[2].evidence = [null]; }, (r) => { r.chains[0] = 7; }, (r) => { r.chains = 'x'; }]) {
    const r = clone(); mutate(r);
    let out;
    assert.doesNotThrow(() => { out = validateRegistry(r, { level: 'light' }); });
    assert.equal(out.ok, false);
  }
  assert.equal(validateRegistry(undefined).ok, false);
  assert.equal(validateRegistry(JSON.parse('{"spec":"ohana-gift-registry/0.1","chains":[{"__proto__":{"x":1},"caip2":"a"}]}')).ok, false);
});

// ---------------------------------------------------------------------------------------------------------------------
test('GIFT-6 · isNonPublicHost: loopback, private, link-local, CGNAT, reserved, IPv6 non-global, decimal/hex/octal tricks and local names are all non-public; ordinary names are public', () => {
  for (const u of ['http://127.0.0.1:1/', 'https://127.0.0.1/', 'https://127.1.2.3/', 'https://169.254.169.254/latest', 'https://10.0.0.5/', 'https://192.168.1.1/', 'https://172.16.0.1/', 'https://172.31.255.255/', 'https://100.64.0.1/', 'https://0.0.0.0/', 'https://224.0.0.1/', 'https://2130706433/', 'https://0x7f.1/', 'https://0177.0.0.1/', 'https://[::1]/', 'https://[fe80::1]/', 'https://[fd00::1]/', 'https://[::ffff:7f00:1]/', 'https://localhost/', 'https://foo.localhost/', 'https://printer.local/', 'https://db.internal/', 'https://nas.localdomain/']) {
    assert.equal(isNonPublicHost(u), true, u);
  }
  for (const u of ['https://mainnet.base.org', 'https://rpc.example/', 'https://8.8.8.8/', 'https://172.32.0.1/', 'https://100.128.0.1/', 'https://[2606:4700::1111]/', 'https://ethereum-rpc.publicnode.com']) assert.equal(isNonPublicHost(u), false, u);
  assert.equal(isNonPublicHost('http://127.0.0.1:1/', { loopbackOk: true }), false, 'loopback only when asked');
  assert.equal(isNonPublicHost('https://169.254.169.254/', { loopbackOk: true }), true, 'link-local never');
  assert.equal(isNonPublicHost('https://10.0.0.5/', { loopbackOk: true }), true, 'private never');
});
