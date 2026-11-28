// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// The ask rail's payment half: 402 challenge, verify+settle through an INJECTED facilitator, idempotent receipts, per-window caps,
// fail-closed on every error, and "the default configuration cannot reach a real facilitator". Mutation-checked.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createAskRail } from '../src/ask402.mjs';
import { createMockFacilitator } from '../src/mock-facilitator.mjs';
import { createHttpFacilitator, LiveSettlementDisabled } from '../src/http-facilitator.mjs';
import { acceptsViolations } from '../src/manifest.mjs';
import { createSyntheticSigner } from '../src/demo-wallet.mjs';
import { fromBase64, toBase64 } from '../src/bytes.mjs';
import { REGISTRY, forkRecipients, pay, nonce32 } from './helpers/payer.mjs';
import { loadMutantGraph } from './helpers/mutate.mjs';

const { recipients } = forkRecipients('https://fork.example');
const resource = { url: 'https://fork.example/ask', description: 'a paid question', mimeType: 'application/json' };
const T0 = Date.parse('2026-11-28T12:00:00Z');
const PRICE = '0.05';

function rig(mod, { limits, facilitatorOverride, clock = { t: T0 }, liveSettlement, paymentIdRequired } = {}) {
  const calls = { paid: [] };
  const fac = createMockFacilitator({ registry: REGISTRY, now: () => clock.t });
  const rail = mod.createAskRail({ registry: REGISTRY, recipients, facilitator: facilitatorOverride || fac, resource, priceUsd: PRICE, limits, now: () => clock.t, onPaid: async (r) => { calls.paid.push(r); }, liveSettlement, paymentIdRequired });
  const accept = rail.accepts().find((a) => a.network === 'eip155:8453');
  const payer = (name) => { const s = createSyntheticSigner('ask-suite ' + name); fac.fund('eip155:8453', accept.asset, s.address, 100_000_000n); return s; };
  const header = (signer, o = {}) => pay({ signer, accept, nowMs: clock.t, ...o }).header;
  const send = (h, extra = {}) => rail.pay({ headers: { 'payment-signature': h }, ...extra });
  return { rail, fac, accept, payer, header, send, calls, clock };
}
const permissive = { isMock: true, verify: async () => ({ isValid: true }), settle: async () => ({ success: true, transaction: '0x6d6f636b' + '00'.repeat(28) }) };

async function runAskSuite(mod) {
  const out = [];
  const t = async (name, fn) => { try { const d = await fn(); out.push({ name, ok: d === true || d === undefined, detail: d }); } catch (e) { out.push({ name, ok: false, detail: String(e && e.message) }); } };

  await t('a paid request: 200 + receipt + PAYMENT-RESPONSE; onPaid fires once', async () => {
    const w = rig(mod); const a = w.payer('a'); const r = await w.send(w.header(a));
    const hdr = JSON.parse(fromBase64(r.headers['PAYMENT-RESPONSE']));
    return r.status === 200 && r.body.paid === true && r.body.receipt.mock === true && r.body.receipt.payer === a.address && r.body.receipt.amount_atomic === '50000'
      && hdr.success === true && hdr.transaction === r.body.receipt.tx && w.calls.paid.length === 1 && w.fac.settlements().length === 1 && /^0x[0-9a-f]{64}$/.test(r.body.receipt.receipt_hash);
  });
  await t('IDEMPOTENT: the same payment twice returns the SAME receipt, one settlement, one delivery', async () => {
    const w = rig(mod); const h = w.header(w.payer('a')); const r1 = await w.send(h); const r2 = await w.send(h);
    return r1.status === 200 && r2.status === 200 && r2.idempotent === true && r1.body.receipt.receipt_hash === r2.body.receipt.receipt_hash && w.fac.settlements().length === 1 && w.calls.paid.length === 1 && w.rail.receipts().length === 1;
  });
  await t('IDEMPOTENT: concurrent duplicates coalesce into ONE settlement', async () => {
    const w = rig(mod); const h = w.header(w.payer('a'));
    const rs = await Promise.all([1, 2, 3, 4, 5].map(() => w.send(h)));
    return rs.every((r) => r.status === 200) && new Set(rs.map((r) => r.body.receipt.receipt_hash)).size === 1 && w.fac.settlements().length === 1 && w.calls.paid.length === 1;
  });
  await t('IDEMPOTENT: a payment id reused for a DIFFERENT question is a 409, not a cached answer', async () => {
    const w = rig(mod); const a = w.payer('a'); const id = 'pay_0123456789abcdef0123';
    const nonce = nonce32();
    const r1 = await w.send(w.header(a, { paymentId: id, nonce }), { operation: 'question-1' });
    const r2 = await w.send(w.header(a, { paymentId: id, nonce }), { operation: 'question-2' });
    return r1.status === 200 && r2.status === 409 && r2.body.error === 'payment_id_conflict' && w.fac.settlements().length === 1;
  });
  await t('REPLAY: the same authorization under a different payment id is refused (409), not settled again', async () => {
    const w = rig(mod); const a = w.payer('a'); const nonce = nonce32();
    const r1 = await w.send(w.header(a, { paymentId: 'pay_aaaaaaaaaaaaaaaaaaaa', nonce }));
    const r2 = await w.send(w.header(a, { paymentId: 'pay_bbbbbbbbbbbbbbbbbbbb', nonce }));
    return r1.status === 200 && r2.status === 409 && r2.body.error === 'nonce_replay' && w.fac.settlements().length === 1;
  });
  await t('CAP per payer (USD): the third 5¢ payment inside a window of 10¢ is a 429 with Retry-After', async () => {
    const w = rig(mod, { limits: { maxPayerUsd: '0.10' } }); const a = w.payer('a');
    const rs = []; for (let i = 0; i < 3; i++) rs.push(await w.send(w.header(a)));
    return rs[0].status === 200 && rs[1].status === 200 && rs[2].status === 429 && rs[2].body.cap === 'payer_usd' && Number(rs[2].headers['retry-after']) > 0 && w.fac.settlements().length === 2;
  });
  await t('CAP per window (USD, all payers)', async () => {
    const w = rig(mod, { limits: { maxTotalUsd: '0.10', maxPayerUsd: '1' } });
    const rs = []; for (const n of ['a', 'b', 'c']) rs.push(await w.send(w.header(w.payer(n))));
    return rs[0].status === 200 && rs[1].status === 200 && rs[2].status === 429 && rs[2].body.cap === 'window_total_usd';
  });
  await t('CAP on payment COUNT per payer', async () => {
    const w = rig(mod, { limits: { maxPaymentsPerPayer: 1 } }); const a = w.payer('a');
    const r1 = await w.send(w.header(a)); const r2 = await w.send(w.header(a));
    return r1.status === 200 && r2.status === 429 && r2.body.cap === 'payer_payments';
  });
  await t('CAP window rolls over: after windowMs the same payer may pay again', async () => {
    const w = rig(mod, { limits: { maxPaymentsPerPayer: 1, windowMs: 60_000 } }); const a = w.payer('a');
    const r1 = await w.send(w.header(a)); const r2 = await w.send(w.header(a)); w.clock.t += 61_000; const r3 = await w.send(w.header(a));
    return r1.status === 200 && r2.status === 429 && r3.status === 200;
  });
  await t('CAPS cannot be beaten by concurrency: 6 payers at once against a 2-payment cap ⇒ exactly 2 settle', async () => {
    const w = rig(mod, { limits: { maxPaymentsTotal: 2 } });
    const rs = await Promise.all(['a', 'b', 'c', 'd', 'e', 'f'].map((n) => w.send(w.header(w.payer(n)))));
    return rs.filter((r) => r.status === 200).length === 2 && rs.filter((r) => r.status === 429).length === 4 && w.fac.settlements().length === 2;
  });
  await t('a refused payment does not consume the cap (zero balance → 402; later payment still fits)', async () => {
    const w = rig(mod, { limits: { maxPaymentsPerPayer: 1 } }); const broke = createSyntheticSigner('ask-suite broke');
    const r1 = await w.send(w.header(broke));
    w.fac.fund('eip155:8453', w.accept.asset, broke.address, 1_000_000n);
    const r2 = await w.send(w.header(broke));
    return r1.status === 402 && r1.body.error === 'invalid_exact_evm_insufficient_balance' && r2.status === 200;
  });
  await t('a failed settlement releases its reservation and is not recorded as a receipt', async () => {
    let n = 0; const flaky = { isMock: true, verify: async () => ({ isValid: true }), settle: async () => (++n === 1 ? { success: false, errorReason: 'boom' } : { success: true, transaction: '0x6d6f636b' + '11'.repeat(28) }) };
    const w = rig(mod, { facilitatorOverride: flaky, limits: { maxPaymentsPerPayer: 1 } }); const a = createSyntheticSigner('ask-suite flaky');
    const r1 = await w.send(w.header(a)); const r2 = await w.send(w.header(a));
    return r1.status === 402 && r1.body.error === 'boom' && r2.status === 200 && w.rail.receipts().length === 1;
  });
  await t('a facilitator that THROWS is a clean 503 — nothing charged, nothing recorded', async () => {
    const angry = { isMock: true, verify: async () => { throw new Error('socket hang up'); }, settle: async () => ({ success: true, transaction: 'x' }) };
    const w = rig(mod, { facilitatorOverride: angry }); const r = await w.send(w.header(createSyntheticSigner('ask-suite x')));
    return r.status === 503 && r.body.error === 'facilitator_unavailable' && w.rail.receipts().length === 0;
  });
  await t('no payment header → the 402 challenge (accepts[] ⊆ registry, priced per question)', async () => {
    const w = rig(mod); const r = await w.rail.pay({ headers: {} });
    const hdr = JSON.parse(fromBase64(r.headers['PAYMENT-REQUIRED']));
    return r.status === 402 && hdr.x402Version === 2 && acceptsViolations(hdr.accepts, REGISTRY).length === 0 && hdr.accepts.every((a) => a.amount === '50000') && JSON.stringify(hdr) === JSON.stringify(r.body);
  });
  await t('garbage headers: not base64 / not JSON / not an object → 400, never a settlement', async () => {
    const w = rig(mod);
    const rs = [await w.send('%%%not-base64%%%'), await w.send(toBase64('not json')), await w.send(toBase64('[1,2,3]')), await w.send(toBase64('"str"'))];
    return rs.every((r) => r.status === 400) && w.fac.settlements().length === 0;
  });
  await t('a payment on a network we do not accept → 402 (the client\'s own claims are never trusted)', async () => {
    const w = rig(mod); const p = pay({ signer: w.payer('a'), accept: w.accept, nowMs: T0 }); p.payload.accepted.network = 'eip155:424242';
    const r = await w.send(toBase64(JSON.stringify(p.payload))); return r.status === 402 && w.fac.settlements().length === 0;
  });
  await t('RECIPIENT binding holds even if the facilitator is permissive (defence in depth)', async () => {
    const w = rig(mod, { facilitatorOverride: permissive }); const s = createSyntheticSigner('ask-suite thief');
    const r = await w.send(w.header(s, { to: createSyntheticSigner('ask-suite elsewhere').address })); return r.status === 402 && r.body.error === 'invalid_exact_evm_payload_recipient_mismatch' && w.rail.receipts().length === 0;
  });
  await t('AMOUNT binding holds even if the facilitator is permissive: paying less than the price is refused', async () => {
    const w = rig(mod, { facilitatorOverride: permissive }); const s = createSyntheticSigner('ask-suite cheap');
    const r = await w.send(w.header(s, { amount: 1n })); return r.status === 402 && r.body.error === 'invalid_exact_evm_payload_authorization_value' && w.rail.receipts().length === 0;
  });
  await t('x402 v1 header (X-PAYMENT) is understood and answered with X-PAYMENT-RESPONSE', async () => {
    const w = rig(mod); const a = w.payer('a'); const h = pay({ signer: a, accept: w.accept, nowMs: T0, version: 1 }).header;
    const r = await w.rail.pay({ headers: { 'X-PAYMENT': h } }); return r.status === 200 && JSON.parse(fromBase64(r.headers['X-PAYMENT-RESPONSE'])).success === true;
  });
  await t('pause() is a kill switch: 503 until resume()', async () => {
    const w = rig(mod); const a = w.payer('a'); w.rail.pause(); const r1 = await w.send(w.header(a)); w.rail.resume(); const r2 = await w.send(w.header(a));
    return r1.status === 503 && r2.status === 200;
  });
  await t('DEFAULT CONFIG CANNOT REACH A REAL FACILITATOR: a non-mock facilitator without liveSettlement:true cannot even be wired', async () => {
    const real = createHttpFacilitator({ url: 'https://facilitator.example', fetchImpl: () => { throw new Error('fetch must not be called'); } });
    try { mod.createAskRail({ registry: REGISTRY, recipients, facilitator: real, resource }); return 'constructed (BUG)'; } catch (e) { return e instanceof LiveSettlementDisabled; }
  });
  await t('…and with liveSettlement:true but the http client\'s own allowLive off, it still never touches fetch (clean 503)', async () => {
    let fetched = 0;
    const real = createHttpFacilitator({ url: 'https://facilitator.example', fetchImpl: () => { fetched++; throw new Error('no'); } });
    const w = rig(mod, { facilitatorOverride: real, liveSettlement: true }); const r = await w.send(w.header(createSyntheticSigner('ask-suite y')));
    return r.status === 503 && r.body.error === 'live_settlement_disabled' && fetched === 0;
  });
  await t('stats never expose a per-donor amount (only counts)', async () => {
    const w = rig(mod); await w.send(w.header(w.payer('a'))); const s = w.rail.stats();
    return JSON.stringify(Object.keys(s).sort()) === JSON.stringify(['payers', 'paused', 'payments', 'total_usd_micro', 'window_start'].sort());
  });
  return out;
}

test('the ask rail passes its whole scenario suite', async () => {
  const results = await runAskSuite({ createAskRail });
  assert.deepEqual(results.filter((r) => !r.ok).map((r) => [r.name, r.detail]), []);
  assert.ok(results.length >= 22);
});

const F = 'src/ask402.mjs';
const mutants = [
  ['per-payer USD cap', [["if (pp.micro + micro > caps.payer) return capHit('payer_usd');", '']], /CAP per payer/],
  ['window USD cap', [["if (w.totalMicro + micro > caps.total) return capHit('window_total_usd');", '']], /CAP per window/],
  ['per-payer count cap', [["if (pp.count + 1 > cfg.maxPaymentsPerPayer) return capHit('payer_payments');", '']], /COUNT/],
  ['idempotent receipts', [['const kept = done.get(key);', 'const kept = undefined;']], /IDEMPOTENT: the same payment twice/],
  ['single flight', [['const pending = inflight.get(key);', 'const pending = undefined;']], /concurrent duplicates/],
  ['nonce replay guard', [["if (nonces.has(nk) && nonces.get(nk) !== key) return respond(409, { error: 'nonce_replay', message: 'this authorization was already used under another payment id' });", '']], /REPLAY/],
  ['recipient binding', [["if (n.authorization.to.toLowerCase() !== accept.payTo.toLowerCase()) return respond402('invalid_exact_evm_payload_recipient_mismatch');", '']], /RECIPIENT/],
  ['amount binding', [["if (n.authorization.value !== BigInt(accept.amount)) return respond402('invalid_exact_evm_payload_authorization_value');", '']], /AMOUNT/],
  ['live-settlement guard', [['facilitator.isMock !== true && liveSettlement !== true', 'false']], /DEFAULT CONFIG/],
  ['reserve-before-await (concurrency)', [['    w.totalMicro += micro; w.count += 1; w.byPayer.set(payerKey, { micro: pp.micro + micro, count: pp.count + 1 });\n    nonces.set(nk, key);', '    nonces.set(nk, key);']], /CAPS cannot be beaten by concurrency/],
  ['pause switch', [["if (paused) return respond(503, { error: 'paused', message: 'the ask rail is paused by its owner' });", '']], /pause\(\)/],
];
for (const [name, patches, expectIn] of mutants) {
  test(`MUTATION: removing the ${name} turns the suite red`, async () => {
    const mod = await loadMutantGraph({ [F]: patches }, F);
    const red = (await runAskSuite(mod)).filter((r) => !r.ok).map((r) => r.name);
    assert.ok(red.length > 0, `mutant "${name}" survived`);
    assert.ok(red.some((n) => expectIn.test(n)), `a scenario about "${name}" must fail; got: ${red.join(' | ')}`);
  });
}

test('the ask rail needs a payable owner and a paid endpoint (fail closed at construction)', () => {
  assert.throws(() => createAskRail({ registry: REGISTRY, recipients: { verified: false }, facilitator: permissive, resource }), /recipient/);
  assert.throws(() => createAskRail({ registry: REGISTRY, recipients, facilitator: permissive }), /resource\.url/);
  assert.throws(() => createAskRail({ registry: REGISTRY, recipients, resource }), /facilitator/);
});

test('the http facilitator client is OFF by default: verify/settle throw LiveSettlementDisabled and never call fetch', async () => {
  let fetched = 0;
  const f = createHttpFacilitator({ url: 'https://facilitator.example/', fetchImpl: async () => { fetched++; return { json: async () => ({}) }; } });
  await assert.rejects(f.verify({}, {}), LiveSettlementDisabled);
  await assert.rejects(f.settle({}, {}), LiveSettlementDisabled);
  await assert.rejects(f.supported(), LiveSettlementDisabled);
  assert.equal(fetched, 0);
  const on = createHttpFacilitator({ url: 'https://facilitator.example', allowLive: true, fetchImpl: async (u, init) => { fetched++; assert.equal(u, 'https://facilitator.example/verify'); assert.equal(init.method, 'POST'); return { json: async () => ({ isValid: false }) }; } });
  assert.deepEqual(await on.verify({ x402Version: 2 }, {}), { isValid: false });
  assert.equal(fetched, 1);
  for (const bad of ['http://facilitator.example', 'https://user:pw@facilitator.example', 'https://facilitator.example/?key=1', 'not a url']) assert.throws(() => createHttpFacilitator({ url: bad }), TypeError, bad);
  assert.doesNotThrow(() => createHttpFacilitator({ url: 'http://127.0.0.1:18431' }));
});
