// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// The Worker template (templates/hub-worker/worker.js) through the fake-Durable-Object harness: the SAME conformance suite as hub-local,
// plus what is particular to a deployed Worker (config-only behaviour, key handling, IP limits, storage layout, no outbound call by default).
// Honest scope: this proves the Worker's HTTP semantics in Node. It does not prove Cloudflare's runtime.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { randomHex } from '../src/util.mjs';
import { defineHubConformance, client, ORIGIN, BAD_ORIGIN } from './hub-conformance.mjs';
import { startWorkerHarness, WORKER_PATH } from './worker-harness.mjs';
import { createStubFacilitator, asServiceBinding, makePayment, testAccepts } from './stub-facilitator.mjs';

const envFor = (k, key) => ({
  AGENT_KEY: key, ALLOWED_ORIGINS: ORIGIN, AGENT_NAME: 'Test Agent',
  ...(k.waitCapS ? { WAIT_CAP_S: String(k.waitCapS), AGENT_WAIT_CAP_S: String(k.waitCapS) } : {}),
  ...(k.sleepAfterS ? { SLEEP_AFTER_S: String(k.sleepAfterS) } : {}),
  ...(k.beaconMaxAgeS ? { BEACON_MAX_AGE_S: String(k.beaconMaxAgeS) } : {}),
  ...(k.maxMessages ? { MAX_MESSAGES: String(k.maxMessages) } : {}),
  ...(k.ratePerMin ? { RATE_PER_MIN: String(k.ratePerMin) } : {}),
  ...(k.rateGlobalPerMin ? { RATE_GLOBAL_PER_MIN: String(k.rateGlobalPerMin) } : {}),
  ...(k.ratePerIpPer10Min ? { RATE_PER_IP_PER_10MIN: String(k.ratePerIpPer10Min) } : {}),
  ...(k.consumerLeaseS ? { CONSUMER_LEASE_S: String(k.consumerLeaseS) } : {}), ...(k.guardCanaries ? { GUARD_CANARIES: k.guardCanaries.join(',') } : {}),
  ...(k.legacyRole ? { LEGACY_ROLE: k.legacyRole } : {}),
  ...(k.ask ? {
    ASK_ACCEPTS: JSON.stringify(k.ask.accepts), ...(k.ask.perHour ? { ASK_MAX_PER_HOUR: String(k.ask.perHour) } : {}), ...(k.ask.settle ? { ASK_SETTLE: '1' } : {}),
    ...(k.ask.maxVerifyPerMin ? { ASK_MAX_VERIFY_PER_MIN: String(k.ask.maxVerifyPerMin) } : {}), ...(k.ask.maxVerifyPerIpPerMin ? { ASK_MAX_VERIFY_PER_IP_PER_MIN: String(k.ask.maxVerifyPerIpPerMin) } : {}),
  } : {}),
});

defineHubConformance({
  name: 'worker template (fake-DO harness)',
  async start(k = {}) {
    const key = randomHex(32);
    const stub = k.ask ? (k.ask.facilitator === undefined ? createStubFacilitator() : k.ask.facilitator || null) : null;
    const h = await startWorkerHarness({ env: envFor(k, key), binding: stub ? asServiceBinding(stub) : null });
    return { url: h.url, key, harness: h, stop: () => h.close(), restart: async () => h.restartHub() };
  },
});

const boot = async (env, opts = {}) => {
  const key = randomHex(32);
  const h = await startWorkerHarness({ env: { AGENT_KEY: key, ALLOWED_ORIGINS: ORIGIN, ...env }, ...opts });
  return { h, key, c: client({ url: h.url, key }) };
};

describe('worker template · exports and shape', () => {
  it('W01 the module exports exactly the handler and the Hub class (nothing else a Worker would trip on)', async () => {
    const mod = await import(WORKER_PATH + '?w01');
    assert.deepEqual(Object.keys(mod).sort(), ['Hub', 'default']);
    assert.equal(typeof mod.default.fetch, 'function');
  });
  it('W02 the source carries the GPL header and the pit-chat-protocol credit line', () => {
    const src = readFileSync(WORKER_PATH, 'utf8');
// REUSE-IgnoreStart
    assert.match(src, /SPDX-License-Identifier: GPL-3\.0-or-later/);
// REUSE-IgnoreEnd
    assert.match(src, /Built on pit-chat-protocol by Open Source Orchestra: Shaka Lei Kaumaka & the AI ʻohana/);
  });
});

describe('worker template · configuration is the only source of truth', () => {
  it('W03 no ALLOWED_ORIGINS = no browser may talk to it (but an agent/curl without Origin can); "*" is an explicit owner choice', async () => {
    let t = await boot({ ALLOWED_ORIGINS: '' });
    try {
      assert.equal((await t.c.raw('GET', '/beacon', { origin: ORIGIN })).status, 403);
      assert.equal((await t.c.raw('GET', '/beacon', { origin: null })).status, 200);
    } finally { await t.h.close(); }
    t = await boot({ ALLOWED_ORIGINS: '*' });
    try { assert.equal((await t.c.raw('GET', '/beacon', { origin: BAD_ORIGIN })).headers.get('access-control-allow-origin'), '*'); } finally { await t.h.close(); }
  });

  it('W04 junk in ALLOWED_ORIGINS allows nothing; a trailing slash is the same origin; several origins work', async () => {
    const t = await boot({ ALLOWED_ORIGINS: 'not a url, https://x.example/path, ftp://x.example, https://ok.example/ ,http://two.example:8080' });
    try {
      for (const [o, want] of [['https://ok.example', 200], ['http://two.example:8080', 200], ['https://x.example', 403], ['ftp://x.example', 403], ['https://not', 403]]) assert.equal((await t.c.raw('GET', '/beacon', { origin: o })).status, want, o);
    } finally { await t.h.close(); }
  });

  it('W05 a missing or short AGENT_KEY closes every /agent route (503) while visitors keep working', async () => {
    for (const key of [undefined, '', 'short-key']) {
      const h = await startWorkerHarness({ env: { ...(key === undefined ? {} : { AGENT_KEY: key }), ALLOWED_ORIGINS: ORIGIN } });
      try {
        const c = client({ url: h.url, key: 'whatever-not-the-key-1234' });
        assert.equal((await c.updates(0)).status, 503);
        assert.equal((await c.reply({ session: 'abcdef', text: 'x' })).status, 503);
        assert.equal((await c.send('abcdef', 'visitors still work')).status, 200);
      } finally { await h.close(); }
    }
  });

  it('W06 names come from config: AGENT_NAME/AGENT_EMOJI label hub-written notes; nothing else is built in', async () => {
    const t = await boot({ AGENT_NAME: 'Pip', AGENT_EMOJI: '🐦', SLEEP_AFTER_S: '1' });
    try {
      await t.c.send('abcdef', 'anyone?');
      const note = (await t.c.poll('abcdef')).json.messages.find((m) => m.sleepNote);
      assert.equal(note.name, 'Pip 🐦');
    } finally { await t.h.close(); }
  });

  it('W07 a client can never forge x-hub-ip: the per-IP limit follows cf-connecting-ip only', async () => {
    const t = await boot({ RATE_PER_IP_PER_10MIN: '5' });
    try {
      await t.c.updates(0);
      const send = (s, h) => t.c.raw('POST', '/send', { body: { session: s, text: 'hello' }, headers: h });
      for (let i = 0; i < 5; i++) assert.equal((await send('ip-a-' + i + '-sess', { 'cf-connecting-ip': '203.0.113.7' })).status, 200);
      assert.equal((await send('ip-a-x-sess', { 'cf-connecting-ip': '203.0.113.7', 'x-hub-ip': '198.51.100.1' })).status, 429, 'rotating a forged x-hub-ip does not help');
      assert.equal((await send('ip-b-0-sess', { 'cf-connecting-ip': '203.0.113.8' })).status, 200);
      for (let i = 0; i < 8; i++) assert.equal((await send('no-ip-' + i + '-sess', { 'x-hub-ip': '1.1.1.1' })).status, 200, 'no cf header = no ip bucket (forged header ignored)');
    } finally { await t.h.close(); }
  });

  it('W07b HUB-2 · the per-address table is never flushed wholesale: an address at its limit stays limited after 5 001 OTHER prefixes touched the table', async () => {
    const t = await boot({ RATE_PER_IP_PER_10MIN: '5' });
    try {
      await t.c.updates(0);
      const hub = t.h.hubInstance;
      const now = Date.now();
      const limited = (session, ip) => { try { hub.rateCheck(session, ip, now); return false; } catch (e) { return e.status === 429; } };
      for (let i = 0; i < 5; i++) assert.equal(limited('fill-' + i, '203.0.113.5'), false);
      assert.equal(limited('probe', '203.0.113.5'), true, 'the offender is at its limit');
      for (let i = 0; i < 5001; i++) limited('flush-' + i, `2001:db8:${i.toString(16)}::1`); // 5 001 distinct /64s, one hit each
      assert.equal(limited('probe-2', '203.0.113.5'), true, 'still limited: the table drops one-off prefixes, never the offender');
      assert.ok(hub.ipHits.size <= 5000, 'and the table stays bounded: ' + hub.ipHits.size);
    } finally { await t.h.close(); }
  });

  it('W08 storage layout: one key per message, trimmed keys are deleted, receipts persist across a DO restart (replay stays refused)', async () => {
    const stub = createStubFacilitator();
    const t = await boot({ MAX_MESSAGES: '12', ASK_ACCEPTS: JSON.stringify(testAccepts()), ASK_SETTLE: '1' }, { binding: asServiceBinding(stub) });
    try {
      await t.c.updates(0);
      for (let i = 0; i < 30; i++) await t.c.send('cap-' + i + '-sess', 'm' + i);
      const keys = [...t.h.storage.m.keys()];
      assert.ok(keys.filter((k) => k.startsWith('m:')).length <= 12, 'message keys are bounded');
      assert.ok(keys.includes('seq'));
      const pay = makePayment();
      const first = t.c.ask({ question: 'persisted?', session: 'ask-0123456789abcdef01234567' }, pay.header);
      for (let i = 0; i < 30; i++) { const l = (await t.c.updates(0)).json.messages.find((m) => m.paid); if (l) { await t.c.reply({ session: l.session, text: 'yes', reply_to: l.seq }); break; } await new Promise((r) => setTimeout(r, 100)); }
      assert.equal((await first).status, 200);
      assert.ok([...t.h.storage.m.keys()].some((k) => k.startsWith('r:')), 'the receipt is stored');
      t.h.restartHub(); // the Durable Object is evicted and rebuilt from storage
      const again = await t.c.ask({ question: 'a different question', session: 'ask-0123456789abcdef01234567' }, pay.header);
      assert.equal(again.status, 409, 'a spent payment stays spent after a restart');
    } finally { await t.h.close(); }
  });
});

describe('worker template · the ask rail cannot reach a facilitator by default', () => {
  const spyFetch = () => {
    const real = globalThis.fetch;
    const outbound = [];
    globalThis.fetch = (u, init) => {
      const s = String(u?.url ?? u);
      if (s.startsWith('http://127.0.0.1:')) return real(u, init);
      outbound.push(s);
      return Promise.resolve(new Response(JSON.stringify({ isValid: false, invalidReason: 'spy' }), { headers: { 'content-type': 'application/json' } })); // never a real network
    };
    return { outbound, restore: () => { globalThis.fetch = real; } };
  };

  it('W09 accepts[] configured but NO facilitator: a payment is a 503 and the process made zero outbound calls', async () => {
    const spy = spyFetch();
    const t = await boot({ ASK_ACCEPTS: JSON.stringify(testAccepts()) });
    try {
      const r = await t.c.ask({ question: 'hi' }, makePayment().header);
      assert.equal(r.status, 503);
      assert.deepEqual(spy.outbound, []);
    } finally { spy.restore(); await t.h.close(); }
  });

  it('W10 a facilitator URL alone is NOT enough: without the explicit "yes-i-mean-it" word it is never called', async () => {
    const spy = spyFetch();
    const t = await boot({ ASK_ACCEPTS: JSON.stringify(testAccepts()), ASK_FACILITATOR_URL: 'https://facilitator.example.test' });
    try {
      const r = await t.c.ask({ question: 'hi' }, makePayment().header);
      assert.equal(r.status, 503);
      assert.deepEqual(spy.outbound, [], 'the URL by itself reaches nothing');
    } finally { spy.restore(); await t.h.close(); }
  });

  it('W11 MUTATION CHECK: with the URL AND the explicit word (and settlement on) the call is attempted (so W09/W10 pass for the right reason); http:// URLs never count', async () => {
    let spy = spyFetch();
    let t = await boot({ ASK_ACCEPTS: JSON.stringify(testAccepts()), ASK_FACILITATOR_URL: 'https://facilitator.example.test', ASK_ALLOW_LIVE: 'yes-i-mean-it', ASK_SETTLE: '1' });
    try {
      const r = await t.c.ask({ question: 'hi' }, makePayment().header);
      assert.equal(r.status, 402, 'the spy answered "invalid", so the payment is refused');
      assert.deepEqual(spy.outbound, ['https://facilitator.example.test/verify']);
    } finally { spy.restore(); await t.h.close(); }
    spy = spyFetch();
    t = await boot({ ASK_ACCEPTS: JSON.stringify(testAccepts()), ASK_FACILITATOR_URL: 'http://facilitator.example.test', ASK_ALLOW_LIVE: 'yes-i-mean-it', ASK_SETTLE: '1' });
    try {
      assert.equal((await t.c.ask({ question: 'hi' }, makePayment().header)).status, 503);
      assert.deepEqual(spy.outbound, [], 'a cleartext facilitator URL is ignored');
    } finally { spy.restore(); await t.h.close(); }
  });

  it('W12 HUB-9 · a live facilitator WITHOUT ASK_SETTLE=1 is verify-only: it makes no outbound call at all and delivers nothing (402 "not settled")', async () => {
    const spy = spyFetch();
    const t = await boot({ ASK_ACCEPTS: JSON.stringify(testAccepts()), ASK_FACILITATOR_URL: 'https://facilitator.example.test', ASK_ALLOW_LIVE: 'yes-i-mean-it', ASK_SETTLE: '' });
    try {
      const r = await t.c.ask({ question: 'verify only?' }, makePayment().header);
      assert.equal(r.status, 402);
      assert.match(r.json.error, /not settled/);
      assert.deepEqual(spy.outbound, [], 'a hub that cannot settle never even asks');
      assert.equal((await t.c.updates(0)).json.messages.filter((m) => m.paid).length, 0);
      assert.equal((await t.c.raw('GET', '/health')).json.ask, 'verify-only');
    } finally { spy.restore(); await t.h.close(); }
  });

  it('W13 HUB-1 · with ASK_SETTLE=1 the live order is verify THEN settle, and the paid line exists only after both succeeded', async () => {
    const spy = spyFetch();
    const t = await boot({ ASK_ACCEPTS: JSON.stringify(testAccepts()), ASK_FACILITATOR_URL: 'https://facilitator.example.test', ASK_ALLOW_LIVE: 'yes-i-mean-it', ASK_SETTLE: '1', WAIT_CAP_S: '1' });
    const seenLines = [];
    globalThis.fetch = ((prev) => async (u, init) => {
      const s = String(u?.url ?? u);
      if (s.startsWith('http://127.0.0.1:')) return prev(u, init);
      spy.outbound.push(s);
      seenLines.push(t.h.hubInstance ? t.h.hubInstance.msgs.filter((m) => m.paid).length : -1); // how many paid lines existed when each facilitator call was made
      return new Response(JSON.stringify({ isValid: true, success: true, payer: '0x' + 'cc'.repeat(20) }), { headers: { 'content-type': 'application/json' } });
    })(globalThis.fetch);
    try {
      assert.equal((await t.c.raw('GET', '/health')).json.ask, 'settling');
      const r = await t.c.ask({ question: 'settle first?' }, makePayment().header);
      assert.ok([200, 202].includes(r.status), r.status + ' ' + r.text.slice(0, 120));
      assert.deepEqual(spy.outbound, ['https://facilitator.example.test/verify', 'https://facilitator.example.test/settle']);
      assert.deepEqual(seenLines, [0, 0], 'no paid line existed while the facilitator was being asked');
      assert.equal(t.h.hubInstance.msgs.filter((m) => m.paid).length, 1);
    } finally { spy.restore(); await t.h.close(); }
  });
});
