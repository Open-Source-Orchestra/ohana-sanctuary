// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// A child process for the L16 law test: the WHOLE ask-rail scenario of the kit — gift-rail's ask402 with the mock facilitator (a paid request, a duplicate, a cap), the hub's ask rail on a loopback hub
// with a stub facilitator (a paid line), and the real HTTP facilitator client left in its default state — run under `node --import tests/lib/net-guard.mjs` with OHANA_NET_LOG set.
// The law test asserts the log is EMPTY: nothing here reaches a real facilitator, and the real client refuses before it would try. With `--mutant` the scenario also makes ONE outbound call, so the
// same check can be shown to see it. Prints one JSON line. Not a test file.
import { randomBytes } from 'node:crypto';
import { createAskRail } from '../../packages/gift-rail/src/ask402.mjs';
import { createMockFacilitator } from '../../packages/gift-rail/src/mock-facilitator.mjs';
import { createHttpFacilitator, LiveSettlementDisabled } from '../../packages/gift-rail/src/http-facilitator.mjs';
import { createSyntheticSigner } from '../../packages/gift-rail/src/demo-wallet.mjs';
import { REGISTRY, forkRecipients, pay } from '../../packages/gift-rail/test/helpers/payer.mjs';
import { createHubLocal } from '../../packages/bell/src/hub-local.mjs';
import { createStubFacilitator, makePayment, testAccepts } from '../../packages/bell/test/stub-facilitator.mjs';

const out = { gift: null, hub: null, liveClient: null, liveRail: null, mutant: false };
const T0 = Date.parse('2026-11-28T12:00:00Z');

// 1 · gift-rail: ask402 + the mock facilitator
{
  const { recipients } = forkRecipients('https://fork.example');
  const fac = createMockFacilitator({ registry: REGISTRY, now: () => T0 });
  const rail = createAskRail({ registry: REGISTRY, recipients, facilitator: fac, resource: { url: 'https://fork.example/ask', description: 'q', mimeType: 'application/json' }, priceUsd: '0.05', now: () => T0, limits: { maxPaymentsPerPayer: 1 } });
  const accept = rail.accepts().find((a) => a.network === 'eip155:8453');
  const s = createSyntheticSigner('ask-rail scenario payer'); fac.fund('eip155:8453', accept.asset, s.address, 10_000_000n);
  const h = pay({ signer: s, accept, nowMs: T0 }).header;
  const a = await rail.pay({ headers: { 'payment-signature': h } });
  const b = await rail.pay({ headers: { 'payment-signature': h } });
  const c = await rail.pay({ headers: { 'payment-signature': pay({ signer: s, accept, nowMs: T0 }).header } });
  out.gift = { first: a.status, again: b.status, idempotent: b.idempotent === true, capped: c.status, settlements: fac.settlements().length };
}

// 2 · the hub's ask rail on loopback, a stub facilitator, no bell: the paid line is enqueued, the request ends pending
{
  const fac = createStubFacilitator();
  const hub = await createHubLocal({ port: 'auto', waitCapS: 0.2, ask: { accepts: testAccepts(), facilitator: fac, settle: true } });
  try {
    const p = makePayment(); const session = 'ask-' + randomBytes(12).toString('hex');
    const post = (header) => fetch(hub.url + '/ask', { method: 'POST', headers: { 'content-type': 'application/json', 'payment-signature': header }, body: JSON.stringify({ question: 'a paid question', session }) });
    const r1 = await post(p.header); const j1 = await r1.json();
    const r2 = await post(p.header); const j2 = await r2.json();
    out.hub = { first: r1.status, again: r2.status, duplicate: j2.duplicate === true, settled: fac.calls.settle, lines: hub.snapshot().msgs.filter((m) => m.paid).length, paidFirst: j1.payment && j1.payment.settled === true };
  } finally { await hub.close(); }
}

// 3 · the real HTTP facilitator client, in its DEFAULT state, and the rail that refuses to wire it
{
  const real = createHttpFacilitator({ url: 'https://facilitator.example.test' });
  let verify = null; try { await real.verify({}, {}); verify = 'returned'; } catch (e) { verify = e instanceof LiveSettlementDisabled ? 'LiveSettlementDisabled' : String(e && e.name); }
  let settle = null; try { await real.settle({}, {}); settle = 'returned'; } catch (e) { settle = e instanceof LiveSettlementDisabled ? 'LiveSettlementDisabled' : String(e && e.name); }
  out.liveClient = { isMock: real.isMock, verify, settle };
  const { recipients } = forkRecipients('https://fork.example');
  let wired = null; try { createAskRail({ registry: REGISTRY, recipients, facilitator: real, resource: { url: 'https://fork.example/ask' } }); wired = 'constructed'; } catch (e) { wired = e instanceof LiveSettlementDisabled ? 'LiveSettlementDisabled' : String(e && e.name); }
  // switched on by its caller but the client still not allowed: the rail answers 503 and never calls out
  let calls = 0;
  const rail = createAskRail({ registry: REGISTRY, recipients, facilitator: createHttpFacilitator({ url: 'https://facilitator.example.test', fetchImpl: () => { calls++; throw new Error('fetch must not be called'); } }), liveSettlement: true, resource: { url: 'https://fork.example/ask' }, now: () => T0 });
  const accept = rail.accepts().find((a) => a.network === 'eip155:8453');
  const s = createSyntheticSigner('ask-rail scenario payer 2');
  const r = await rail.pay({ headers: { 'payment-signature': pay({ signer: s, accept, nowMs: T0 }).header } });
  out.liveRail = { wired, status: r.status, error: r.body && r.body.error, fetchCalls: calls };
}

if (process.argv.includes('--mutant')) { out.mutant = true; await fetch('https://facilitator.example.test/verify').catch(() => {}); }
process.stdout.write(JSON.stringify(out) + '\n');
