// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// The mock facilitator: verify/settle with replay, expiry, wrong-network, wrong-chain-signature, zero-balance, token-mismatch,
// amount/recipient/signature refusals — fail closed. Then MUTATION: each guard is deliberately removed from a COPY of the
// module and the same suite must go red, proving the tests can fail.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as real from '../src/mock-facilitator.mjs';
import { createFacilitatorFetch, MOCK_TX_PREFIX } from '../src/mock-facilitator.mjs';
import { runFacilitatorSuite, baseAccept, agent, NOW } from './helpers/facilitator-suite.mjs';
import { loadMutantGraph } from './helpers/mutate.mjs';
import { REGISTRY, pay } from './helpers/payer.mjs';

test('the mock facilitator passes its whole scenario suite', async () => {
  const results = await runFacilitatorSuite(real);
  const failed = results.filter((r) => !r.ok);
  assert.deepEqual(failed.map((r) => [r.name, r.detail]), []);
  assert.ok(results.length >= 20, 'the suite is not vacuous: ' + results.length + ' scenarios');
});

const FILE = 'src/mock-facilitator.mjs';
const mutants = [
  ['replay guard', FILE, [["if (used.has(nonceKey(n))) return bad('invalid_exact_evm_nonce_already_used');", '']], /REPLAY/],
  ['expiry guard', FILE, [["if (a.validBefore < nowSec + BigInt(skewSeconds)) return bad('invalid_exact_evm_payload_authorization_valid_before');", '']], /EXPIRY/],
  ['not-yet-valid guard', FILE, [["if (a.validAfter > nowSec) return bad('invalid_exact_evm_payload_authorization_valid_after');", '']], /not-yet-valid/],
  ['balance guard', FILE, [["if ((balances.get(balKey(n.network, n.asset, a.from)) ?? 0n) < n.amount) return bad('invalid_exact_evm_insufficient_balance');", '']], /BALANCE/],
  ['signer comparison', FILE, [["if (signer !== a.from) return bad('invalid_exact_evm_payload_signature');", '']], /SIGNATURE/],
  ['strict low-s', FILE, [['{ strictLowS: true }', '{ strictLowS: false }']], /high-s/],
  ['amount binding', FILE, [['n.amount <= 0n || a.value !== n.amount', 'n.amount <= 0n']], /AMOUNT/],
  ['recipient binding', FILE, [["if (a.to.toLowerCase() !== n.payTo.toLowerCase()) return bad('invalid_exact_evm_payload_recipient_mismatch');", '']], /RECIPIENT/],
  ['EIP-712 domain from the registry', FILE, [["if (!n.extra || n.extra.name !== tk.domain.name || n.extra.version !== tk.domain.version) return bad('invalid_exact_evm_extra_mismatch');", '']], /EIP-712 domain/],
];
for (const [name, file, patches, expectIn] of mutants) {
  test(`MUTATION: removing the ${name} turns the suite red (the guard is really tested)`, async () => {
    const mod = await loadMutantGraph({ [file]: patches }, file);
    const results = await runFacilitatorSuite(mod);
    const red = results.filter((r) => !r.ok).map((r) => r.name);
    assert.ok(red.length > 0, `mutant "${name}" survived — no scenario noticed`);
    assert.ok(red.some((n) => expectIn.test(n)), `a scenario about "${name}" must be among the failures; got: ${red.join(' | ')}`);
  });
}

test('MUTATION: x402.mjs without the payload↔requirements network check lets a wrong-network payment through', async () => {
  const mod = await loadMutantGraph({ 'src/x402.mjs': [["if (payloadNetwork !== reqNetwork) return fail('invalid_network');", '']], [FILE]: [] }, FILE);
  const red = (await runFacilitatorSuite(mod)).filter((r) => !r.ok).map((r) => r.name);
  assert.ok(red.some((n) => /WRONG NETWORK/.test(n)), red.join(' | '));
});

test('a mutant that passes everything is rejected by the same suite (sanity: the harness can fail)', async () => {
  const results = await runFacilitatorSuite({ createMockFacilitator: () => ({ isMock: true, fund() {}, spend() {}, balanceOf: () => 0n, settlements: () => [], supported: async () => ({ kinds: [] }), verify: async () => ({ isValid: true }), settle: async () => ({ success: true, transaction: '0x1' }) }) });
  assert.ok(results.filter((r) => !r.ok).length >= 10);
});

test('fetch adapter: GET /supported, POST /verify, POST /settle — and nothing else (no network involved)', async () => {
  const f = real.createMockFacilitator({ registry: REGISTRY, now: () => NOW });
  f.fund('eip155:8453', baseAccept.asset, agent.address, 1_000_000n);
  const fx = createFacilitatorFetch(f, 'https://mock.facilitator.test');
  const sup = await (await fx('https://mock.facilitator.test/supported')).json();
  assert.ok(sup.kinds.length > 0);
  const p = pay({ signer: agent, accept: baseAccept, nowMs: NOW });
  const body = JSON.stringify({ x402Version: 2, paymentPayload: p.payload, paymentRequirements: p.requirements });
  const v = await (await fx('https://mock.facilitator.test/verify', { method: 'POST', body })).json();
  assert.equal(v.isValid, true);
  const s = await (await fx('https://mock.facilitator.test/settle', { method: 'POST', body })).json();
  assert.equal(s.success, true);
  assert.ok(s.transaction.startsWith(MOCK_TX_PREFIX));
  assert.equal((await fx('https://mock.facilitator.test/nope')).status, 404);
  assert.equal((await fx('https://elsewhere.test/verify', { method: 'POST', body })).status, 404);
  assert.equal((await fx('https://mock.facilitator.test/verify', { method: 'POST', body: '{not json' })).status, 400);
});

test('the mock facilitator source has no way to reach a network (no fetch, http, net, dns, sockets)', () => {
  const src = readFileSync(new URL('../src/mock-facilitator.mjs', import.meta.url), 'utf8').replace(/\/\/.*$/gm, '');
  assert.ok(!/\b(fetch|XMLHttpRequest|WebSocket|EventSource|sendBeacon)\s*\(/.test(src.replace(/createFacilitatorFetch|mockFetch/g, '')), 'no network primitives');
  assert.ok(!/from\s+['"]node:(http|https|net|dgram|dns|tls|http2)['"]/.test(src));
});
