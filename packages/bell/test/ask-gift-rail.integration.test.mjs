// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// hub-local's ask rail driven by packages/gift-rail's REAL `ask402` + `mock-facilitator`: a synthetic agent signs an EIP-3009 authorization
// (EIP-712, secp256k1 — keys derived in code from public seed strings, never funded), the mock facilitator RECOVERS the signer and verifies/settles
// against an in-memory ledger (no network, no funds), the hub enqueues a PAID line, the bell wakes the face's agent, the answer returns.
// SKIPS CLEANLY when packages/gift-rail is not on disk. The adapter below is the whole coupling: gift-rail speaks challenge()/pay(); the hub speaks
// requirements()/authorize()/commit() (src/ask-rail.mjs) — settlement here is gift-rail's MOCK ledger, which is the only thing it can settle on.
import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeRig } from './rig.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const GR = join(HERE, '..', '..', 'gift-rail');
const need = ['src/ask402.mjs', 'src/mock-facilitator.mjs', 'src/demo-wallet.mjs', 'test/helpers/payer.mjs'].map((f) => join(GR, f));
const skip = need.every(existsSync) ? false : 'packages/gift-rail (ask402 + mock-facilitator + test helpers) is not on disk yet — Task C';
const sha = (s) => createHash('sha256').update(s).digest('hex');

describe('hub-local ← gift-rail ask402 + mock facilitator (real EIP-3009 signatures, mock ledger)', { skip }, () => {
  let rig;
  afterEach(async () => { await rig?.cleanup(); rig = null; });

  async function setup() {
    const { createAskRail } = await import(join(GR, 'src/ask402.mjs'));
    const { createMockFacilitator } = await import(join(GR, 'src/mock-facilitator.mjs'));
    const { createSyntheticSigner } = await import(join(GR, 'src/demo-wallet.mjs'));
    const payerH = await import(join(GR, 'test/helpers/payer.mjs'));
    const { recipients, signer: ownerSigner } = payerH.forkRecipients('https://fork.example');
    // the hub needs its rail at creation, the rail needs the hub's URL: a holder bridges the two
    const holder = {};
    const lazy = {
      get enabled() { return !!holder.rail; }, get accepts() { return holder.rail?.accepts ?? []; }, settleEnabled: true, counters: {},
      requirements: (...a) => holder.rail.requirements(...a), authorize: (...a) => holder.rail.authorize(...a), snapshot: () => [], restore: () => {},
    };
    rig = await makeRig({ hub: { ask: { rail: lazy } } });
    const clock = { t: Date.now() };
    const fac = createMockFacilitator({ registry: payerH.REGISTRY, now: () => clock.t });
    const g = createAskRail({ registry: payerH.REGISTRY, recipients, facilitator: fac, resource: { url: rig.hub.url + '/ask', description: 'a paid question', mimeType: 'application/json' }, priceUsd: '0.05', now: () => clock.t });
    const seen = new Map();
    holder.rail = {
      enabled: true, accepts: g.accepts(),
      requirements: () => { const c = g.challenge(); return { body: c.body, header: c.headers['PAYMENT-REQUIRED'] }; },
      async authorize({ paymentHeader, question, agent }) {
        if (!paymentHeader) { const c = g.challenge(); return { ok: false, status: 402, body: c.body, header: c.headers['PAYMENT-REQUIRED'] }; }
        const r = await g.pay({ headers: { 'payment-signature': paymentHeader }, operation: sha(question + '\n' + (agent || '')).slice(0, 32) });
        if (r.status !== 200) return { ok: false, status: r.status, body: r.body, header: r.headers['PAYMENT-REQUIRED'] };
        const rc = r.body.receipt;
        const receipt_hash = rc.receipt_hash.replace(/^0x/, '');
        if (r.idempotent) { const prev = seen.get(receipt_hash); return { ok: true, replay: true, body: { ok: true, duplicate: true, session: prev?.session, seq: prev?.seq, pending: true, payment: { receipt_hash, network: rc.network, amount: rc.amount_atomic } } }; }
        // gift-rail's pay() VERIFIES AND SETTLES before it answers 200 — so by the time the hub enqueues, the line is genuinely settled
        return { ok: true, paid: { rail: 'x402', network: rc.network, amount: rc.amount_atomic, receipt_hash, settled: true }, commit: async (session, seq) => { seen.set(receipt_hash, { session, seq }); }, abandon() {} };
      },
    };
    const accept = g.accepts().find((a) => a.network === 'eip155:8453');
    const agentSigner = createSyntheticSigner('bell-integration synthetic agent payer');
    fac.fund('eip155:8453', accept.asset, agentSigner.address, 100_000_000n);
    const header = (o = {}) => payerH.pay({ signer: agentSigner, accept, nowMs: clock.t, ...o }).header;
    return { g, fac, accept, header, ownerSigner, recipients, agentSigner };
  }
  const post = (rig, body, header) => fetch(rig.hub.url + '/ask', { method: 'POST', headers: { 'content-type': 'application/json', ...(header ? { 'payment-signature': header } : {}) }, body: JSON.stringify(body) });

  it('GR1 the 402 is built from the OWNER\'s verified recipient (never an inherited one); an EIP-712-signed payment buys one answer through the whole loop; settlement is the mock ledger\'s', async () => {
    const w = await setup();
    const { bell, done } = rig.runBell();
    const ch = await (await fetch(rig.hub.url + '/ask')).json();
    assert.equal(ch.x402Version, 2);
    assert.ok(ch.accepts.length >= 1);
    for (const a of ch.accepts.filter((x) => x.network.startsWith('eip155:'))) assert.equal(a.payTo.toLowerCase(), w.ownerSigner.address.toLowerCase(), 'every EVM option pays the configured owner');
    const r = await post(rig, { question: 'what do you like?', agent: 'pip' }, w.header());
    assert.equal(r.status, 200, await r.clone().text());
    const j = await r.json();
    assert.equal(j.answer.agent_slug, 'pip');
    assert.equal(w.fac.settlements().length, 1, 'one settlement, on the mock ledger');
    const wake = rig.reserve.wakeRequests.find((x) => x.agent === 'pip');
    assert.deepEqual(Object.keys(wake.paid).sort(), ['amount', 'network', 'rail', 'receipt_hash']);
    assert.match(wake.paid.receipt_hash, /^[0-9a-f]{64}$/);
    assert.equal(wake.paid.receipt_hash, j.payment.receipt_hash);
    const downstream = JSON.stringify([rig.reserve.wakeRequests, rig.reserve.received, rig.logs]).toLowerCase();
    assert.ok(!downstream.includes(w.agentSigner.address.slice(2).toLowerCase()), 'the payer\'s address never travels past the hub');
    bell.stop(); await done;
  });

  it('GR2 refusals come back through the hub as gift-rail says them: wrong amount → 402 with the reason, nothing queued, nothing settled; a replay is idempotent; the same payment for another question is 409', async () => {
    const w = await setup();
    const { bell, done } = rig.runBell();
    const cheap = await post(rig, { question: 'too cheap' }, w.header({ amount: '1' }));
    assert.equal(cheap.status, 402);
    assert.match(JSON.stringify(await cheap.json()), /invalid_exact_evm/);
    assert.equal(w.fac.settlements().length, 0);
    assert.equal(rig.hub.snapshot().msgs.filter((m) => m.paid).length, 0);
    const h = w.header();
    const session = 'ask-9876543210fedcba98765432';
    const first = await post(rig, { question: 'one question', session }, h);
    assert.equal(first.status, 200);
    const again = await post(rig, { question: 'one question', session }, h);
    assert.equal(again.status, 200);
    assert.equal((await again.json()).duplicate, true);
    assert.equal(w.fac.settlements().length, 1, 'still one settlement');
    assert.equal(rig.hub.snapshot().msgs.filter((m) => m.paid).length, 1, 'one paid line');
    const other = await post(rig, { question: 'a different question', session }, h);
    assert.ok([409, 402].includes(other.status), 'the same authorization cannot buy a second question: ' + other.status);
    bell.stop(); await done;
  });

  it('GR3 the ʻohana\'s own wallet appears nowhere in what the hub served (L21 across the integration): challenge, answers, paid lines', async () => {
    const w = await setup();
    const { bell, done } = rig.runBell();
    const bodies = [JSON.stringify(await (await fetch(rig.hub.url + '/ask')).json())];
    const r = await post(rig, { question: 'hello there' }, w.header());
    bodies.push(await r.text(), JSON.stringify(rig.hub.snapshot()));
    const forbidden = [['0x2596', '5899f4600b3AA5362ee4f34be95E5E62c934'].join('').toLowerCase(), ['osoartist', '.eth'].join('')];
    for (const f of forbidden) assert.ok(!bodies.join('\n').toLowerCase().includes(f));
    bell.stop(); await done;
  });
});
