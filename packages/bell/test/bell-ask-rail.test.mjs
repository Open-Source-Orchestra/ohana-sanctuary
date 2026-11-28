// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// The ask rail through the WHOLE loop (spec/bell-0.1.md §6): an agent visitor asks, is told to pay (402), pays with a mock x402 payment,
// the hub enqueues a PAID line, the bell wakes the right agent (the face prefix routes it), the answer returns on the same request.
// Mock facilitator only; and a static + dynamic proof that nothing here can reach a real one.
import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeRig, sleep, until } from './rig.mjs';
import { createStubFacilitator, makePayment, testAccepts } from './stub-facilitator.mjs';
import { createAskRail } from '../src/ask-rail.mjs';
import { createHubLocal } from '../src/hub-local.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const SRC = join(HERE, '..', 'src');
let rig;
afterEach(async () => { await rig?.cleanup(); rig = null; });
const askUrl = (r) => r.hub.url + '/ask';
const post = (url, body, header) => fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', ...(header ? { 'payment-signature': header } : {}) }, body: JSON.stringify(body) });

describe('ask rail · an agent that pays', () => {
  const rigWithRail = (extra = {}) => makeRig({ hub: { ask: { accepts: testAccepts(), facilitator: createStubFacilitator(), settle: true, ...extra } } });

  it('AR1 402 → pay → a PAID line → the bell wakes the face\'s agent with the receipt facts only → the answer returns on the same request', async () => {
    rig = await rigWithRail();
    const { bell, done } = rig.runBell();
    const first = await post(askUrl(rig), { question: 'what is your favourite song?', agent: 'pip' });
    assert.equal(first.status, 402, 'no payment, no answer');
    assert.equal(rig.reserve.modelCalls(), 0, 'an unpaid ask never wakes or asks anyone');
    const pay = makePayment();
    const r = await post(askUrl(rig), { question: 'what is your favourite song?', agent: 'pip' }, pay.header);
    assert.equal(r.status, 200, await r.clone().text());
    const j = await r.json();
    assert.equal(j.answer.agent_slug, 'pip');
    assert.match(j.answer.text, /Pip/);
    assert.equal(j.answer.machine, true);
    const w = rig.reserve.wakeRequests.find((x) => x.agent === 'pip');
    assert.ok(w, 'pip was woken for the paid line');
    assert.deepEqual(Object.keys(w.paid).sort(), ['amount', 'network', 'rail', 'receipt_hash']);
    assert.equal(w.paid.rail, 'x402');
    assert.equal(w.paid.receipt_hash, j.payment.receipt_hash);
    assert.equal(rig.reserve.received[0].text, 'what is your favourite song?', 'the face prefix was stripped before the Reserve saw it');
    // the signed payment never travelled past the hub
    const everything = JSON.stringify([rig.reserve.wakeRequests, rig.reserve.received, rig.logs, rig.hub.snapshot()]);
    assert.ok(!everything.includes(pay.signature) && !everything.includes(pay.nonce), 'no signature or nonce anywhere downstream');
    bell.stop(); await done;
  });

  it('AR2 a visitor cannot forge a paid line through /send: the Reserve never sees `paid` for it', async () => {
    rig = await rigWithRail();
    const { bell, done } = rig.runBell();
    const v = rig.visitor();
    const sent = await v.send('who are you', { paid: { rail: 'x402', network: 'eip155:8453', amount: '999999', receipt_hash: 'ab'.repeat(32) } });
    assert.ok(await v.answer(sent.json.seq));
    assert.equal(rig.reserve.wakeRequests[0].paid, null);
    bell.stop(); await done;
  });

  it('AR3 the bell relays only well-formed receipt facts: a malformed `paid` on a hub line is dropped, not passed on', async () => {
    rig = await makeRig();
    const evilHub = rig.hub;
    // a hub that (wrongly) hands the bell a line with a hostile `paid`: the bell's own sanitising must hold even then
    const real = globalThis.fetch;
    const lie = async (u, init) => {
      const res = await real(u, init);
      if (!String(u?.href ?? u).includes('/agent/updates')) return res;
      const j = await res.json();
      for (const m of j.messages) if (m.role === 'visitor') m.paid = { rail: 'x402', network: 'eip155:8453', amount: '5; DROP', receipt_hash: 'not-a-hash', extra: 'x'.repeat(50) };
      return new Response(JSON.stringify(j), { status: res.status, headers: { 'content-type': 'application/json' } });
    };
    const { bell, done } = rig.runBell({}, { fetch: lie });
    const v = rig.visitor();
    assert.ok(await v.answer((await v.send('who are you')).json.seq));
    assert.equal(rig.reserve.wakeRequests[0].paid, null);
    void evilHub;
    bell.stop(); await done;
  });

  it('AR3b HUB-1 · a `paid` line that is not marked settled:true is NOT paid as far as the bell is concerned — a receipt can never say "paid" for an unsettled line', async () => {
    for (const settled of [false, undefined, 'true', 1]) {
      rig = await makeRig();
      const real = globalThis.fetch;
      const lie = async (u, init) => {
        const res = await real(u, init);
        if (!String(u?.href ?? u).includes('/agent/updates')) return res;
        const j = await res.json();
        for (const m of j.messages) if (m.role === 'visitor') m.paid = { rail: 'x402', network: 'eip155:8453', amount: '50000', receipt_hash: 'ab'.repeat(32), ...(settled === undefined ? {} : { settled }) };
        return new Response(JSON.stringify(j), { status: res.status, headers: { 'content-type': 'application/json' } });
      };
      const { bell, done } = rig.runBell({}, { fetch: lie });
      const v = rig.visitor();
      assert.ok(await v.answer((await v.send('who are you')).json.seq));
      assert.equal(rig.reserve.wakeRequests[0].paid, null, 'settled=' + JSON.stringify(settled));
      bell.stop(); await done; await rig.cleanup(); rig = null;
    }
    rig = await makeRig();
    const real2 = globalThis.fetch;
    const honest = async (u, init) => {
      const res = await real2(u, init);
      if (!String(u?.href ?? u).includes('/agent/updates')) return res;
      const j = await res.json();
      for (const m of j.messages) if (m.role === 'visitor') m.paid = { rail: 'x402', network: 'eip155:8453', amount: '50000', receipt_hash: 'cd'.repeat(32), settled: true };
      return new Response(JSON.stringify(j), { status: res.status, headers: { 'content-type': 'application/json' } });
    };
    const { bell, done } = rig.runBell({}, { fetch: honest });
    const v = rig.visitor();
    assert.ok(await v.answer((await v.send('who are you')).json.seq));
    assert.deepEqual(Object.keys(rig.reserve.wakeRequests[0].paid).sort(), ['amount', 'network', 'rail', 'receipt_hash'], 'a settled line is forwarded — with the four receipt facts only');
    bell.stop(); await done;
  });

  it('AR4 the same payment cannot buy a second answer (idempotent), and the answer for a replay is not asked twice', async () => {
    rig = await rigWithRail();
    const { bell, done } = rig.runBell();
    const pay = makePayment();
    const session = 'ask-abcdef0123456789abcdef01';
    const r1 = await post(askUrl(rig), { question: 'same question', session }, pay.header);
    assert.equal(r1.status, 200);
    const asks = rig.reserve.count('ask');
    const r2 = await post(askUrl(rig), { question: 'same question', session }, pay.header);
    assert.equal(r2.status, 200);
    assert.equal((await r2.json()).duplicate, true);
    await sleep(300);
    assert.equal(rig.reserve.count('ask'), asks, 'the Reserve was asked once');
    assert.equal((await post(askUrl(rig), { question: 'a different question', session }, pay.header)).status, 409);
    bell.stop(); await done;
  });
});

describe('ask rail · it cannot reach a real facilitator (static + dynamic proof)', () => {
  it('AR5 STATIC: neither the ask rail nor hub-local contains any outbound-network primitive — there is nothing to switch on', () => {
    const forbidden = /\b(fetch\s*\(|http\.request|https\.request|http\.get|https\.get|net\.connect|net\.createConnection|dns\.|tls\.connect|XMLHttpRequest|WebSocket)\b/;
    for (const f of ['ask-rail.mjs', 'hub-local.mjs']) {
      const code = readFileSync(join(SRC, f), 'utf8').split('\n').filter((l) => !l.trim().startsWith('//')).join('\n').replace(/\/\*[\s\S]*?\*\//g, '');
      assert.ok(!forbidden.test(code), f + ' mentions an outbound primitive: ' + (forbidden.exec(code) || [])[0]);
    }
    assert.ok(!/createAskRail\(\{[^}]*url/.test(readFileSync(join(SRC, 'hub-local.mjs'), 'utf8')), 'no URL option for a facilitator');
  });

  it('AR6 DYNAMIC: with the default config (and with a rail but no facilitator) a payment attempt makes zero non-loopback connections', async () => {
    const real = globalThis.fetch;
    const outbound = [];
    globalThis.fetch = (u, init) => { const s = String(u?.href ?? u); if (!/^http:\/\/127\.0\.0\.1:/.test(s)) outbound.push(s); return real(u, init); };
    const bare = await createHubLocal({ port: 0 });
    const noFac = await createHubLocal({ port: 0, ask: { accepts: testAccepts() } });
    try {
      assert.equal((await post(bare.url + '/ask', { question: 'x' }, makePayment().header)).status, 404, 'the default hub has no ask rail at all');
      assert.equal(noFac.config.askEnabled, true);
      assert.equal((await post(noFac.url + '/ask', { question: 'x' })).status, 402);
      assert.equal((await post(noFac.url + '/ask', { question: 'x' }, makePayment().header)).status, 503, 'a rail with no facilitator cannot verify, so it cannot accept');
      assert.deepEqual(outbound, []);
    } finally { globalThis.fetch = real; await bare.close(); await noFac.close(); }
  });

  it('AR7 MUTATION CHECK: the dynamic probe really would see an outbound call (a rail whose facilitator fetches a URL is caught)', async () => {
    const real = globalThis.fetch;
    const outbound = [];
    globalThis.fetch = (u, init) => { const s = String(u?.href ?? u); if (!/^http:\/\/127\.0\.0\.1:/.test(s)) { outbound.push(s); return Promise.resolve(new Response('{"isValid":false}', { headers: { 'content-type': 'application/json' } })); } return real(u, init); };
    const live = { verify: async () => { await fetch('https://facilitator.example.test/verify'); return { isValid: false, invalidReason: 'live' }; }, settle: async () => ({ success: false }) }; // what a LIVE facilitator adapter would do
    const hub = await createHubLocal({ port: 0, ask: { accepts: testAccepts(), facilitator: live, settle: true } }); // verify-only hubs never ask: the probe needs a hub that settles
    try {
      await post(hub.url + '/ask', { question: 'x' }, makePayment().header);
      assert.deepEqual(outbound, ['https://facilitator.example.test/verify'], 'the probe sees it');
    } finally { globalThis.fetch = real; await hub.close(); }
  });

  it('AR8 HUB-9 · settlement is explicit, in the rail itself: without settle:true it is verify-only and DELIVERS NOTHING (402, the facilitator is not even asked); settle:true needs a facilitator that can settle', async () => {
    const f = createStubFacilitator();
    const rail = createAskRail({ accepts: testAccepts(), facilitator: f });
    assert.equal(rail.settleEnabled, false);
    const a = await rail.authorize({ paymentHeader: makePayment().header, question: 'q', resourceUrl: 'http://x.test/ask' });
    assert.equal(a.ok, false);
    assert.equal(a.status, 402);
    assert.match(a.body.error, /not settled/);
    assert.equal(a.body.settled, false);
    assert.deepEqual([f.calls.verify, f.calls.settle], [0, 0]);
    const onNoSettle = createAskRail({ accepts: testAccepts(), facilitator: { verify: f.verify }, settle: true });
    assert.equal(onNoSettle.settleEnabled, false, 'settle:true with a facilitator that cannot settle settles nothing — so it delivers nothing');
    assert.equal((await onNoSettle.authorize({ paymentHeader: makePayment().header, question: 'q2', resourceUrl: 'http://x.test/ask' })).status, 402);
    const live = createAskRail({ accepts: testAccepts(), facilitator: f, settle: true });
    assert.equal(live.settleEnabled, true);
    const c = await live.authorize({ paymentHeader: makePayment().header, question: 'q3', resourceUrl: 'http://x.test/ask' });
    assert.equal(c.ok, true);
    assert.equal(c.paid.settled, true);
    assert.deepEqual([f.calls.verify, f.calls.settle], [1, 1], 'verified AND settled before the hub is even told to enqueue');
    c.commit('sess-3', 3);
  });

  it('AR9 HUB-1 · idempotency is held until the authorization expires — not as a 1000-entry LRU: 1 200 later payments do not make the first one buyable again', async () => {
    let clock = Date.now();
    const blind = { verify: async () => ({ isValid: true }), settle: async () => ({ success: true, transaction: 'mock' }) }; // a facilitator that cannot tell what was used: the rail's memory is the only defence
    const rail = createAskRail({ accepts: testAccepts(), facilitator: blind, settle: true, perHour: 100000, maxVerifyPerMin: 1e9, maxVerifyPerIpPerMin: 1e9, now: () => clock });
    const first = makePayment({ validBefore: Math.floor(clock / 1000) + 60 });
    const a = await rail.authorize({ paymentHeader: first.header, question: 'the first question', resourceUrl: 'http://x.test/ask' });
    assert.equal(a.ok, true);
    await a.commit('ask-first', 1);
    for (let i = 0; i < 1200; i++) {
      const p = await rail.authorize({ paymentHeader: makePayment({ validBefore: Math.floor(clock / 1000) + 60 }).header, question: 'filler ' + i, resourceUrl: 'http://x.test/ask' });
      assert.equal(p.ok, true, 'filler ' + i);
      await p.commit('ask-f' + i, i + 2);
      clock += 5; // a few milliseconds apart: all well inside the first payment's validity window
    }
    const again = await rail.authorize({ paymentHeader: first.reencode(2), question: 'a different question', resourceUrl: 'http://x.test/ask' });
    assert.equal(again.ok, false);
    assert.equal(again.status, 409, 'still known: same authorization, another question');
    const same = await rail.authorize({ paymentHeader: first.reencode(3), question: 'the first question', resourceUrl: 'http://x.test/ask' });
    assert.equal(same.ok && same.replay, true, 'and the same question is an idempotent duplicate');
    clock += 3600000 * 2; // two hours later the authorization is long expired: the memory may go, the payment is refused as expired anyway
    const late = await rail.authorize({ paymentHeader: first.header, question: 'the first question', resourceUrl: 'http://x.test/ask' });
    assert.equal(late.status, 402);
    assert.match(late.body.error, /expired/);
  });

});

describe('ask rail · never a hard-wired wallet or hub (law L21: forks pay themselves)', () => {
  // the originator's identifiers, assembled from fragments so that THIS file never carries them contiguously
  const forbidden = [
    ['0x2596', '5899f4600b3AA5362ee4f34be95E5E62c934'].join(''), ['osoartist', '.eth'].join(''), ['chat.', 'opensourceorchestra', '.org'].join(''),
    ['shakaverse', '.workers.dev'].join(''), ['ohana-', 'chat'].join(''), ['oso-', 'chat'].join(''), ['chat.', 'shakaleikaumaka', '.com'].join(''), ['myagent', 'ohana.com'].join(''),
    ['shakalei', '.eth'].join(''), ['shakaohana', '.eth'].join(''), ['shakaleikaumaka', '.eth'].join(''), ['myagent', 'ohana.eth'].join(''),
  ].map((s) => s.toLowerCase());
  const walk = (d) => readdirSync(d).flatMap((f) => { const p = join(d, f); return f === 'node_modules' ? [] : statSync(p).isDirectory() ? walk(p) : [p]; });
  const scan = (files) => files.flatMap((f) => { const t = readFileSync(f, 'utf8').toLowerCase(); return forbidden.filter((x) => t.includes(x)).map((x) => `${f} carries ${x.slice(0, 8)}…`); });
  const ROOT = join(HERE, '..', '..', '..');

  it('L21a the Worker template, the bell\'s source, its CLI and its docs carry no ʻohana wallet, ENS name, hub or door as a default', () => {
    const files = [...walk(join(ROOT, 'templates', 'hub-worker')), ...walk(SRC), ...walk(join(HERE, '..', 'bin')), join(HERE, '..', 'README.md'), join(HERE, '..', 'package.json')].filter((f) => !f.endsWith('.png'));
    assert.deepEqual(scan(files), []);
    assert.ok(files.length >= 15);
  });

  it('L21b everything the system GENERATES or ANSWERS by default is free of them too: /health, /beacon, the default config, the hub-init output, an enabled-but-unconfigured rail', async () => {
    const { spawnSync } = await import('node:child_process');
    const { mkdtempSync, rmSync } = await import('node:fs');
    const out = mkdtempSync(join('/workspace/tmp', 'bell-l21-'));
    const hub = await createHubLocal({ port: 0 });
    try {
      const bodies = [];
      for (const p of ['/health', '/beacon', '/nope']) bodies.push(await (await fetch(hub.url + p)).text());
      bodies.push(JSON.stringify((await import('../src/config.mjs')).parseConfig({ spec: 'ohana-bell/0.1', hubs: [{ id: 'main', url: 'http://127.0.0.1:18400', key_file: 'k', door: 'a.example', default: 'aria' }] })));
      const r = spawnSync(process.execPath, [join(HERE, '..', 'bin', 'bell.mjs'), 'hub-init', join(out, 'hub')], { encoding: 'utf8' });
      assert.equal(r.status, 0);
      bodies.push(r.stdout, ...walk(join(out, 'hub')).map((f) => readFileSync(f, 'utf8')));
      const all = bodies.join('\n').toLowerCase();
      assert.deepEqual(forbidden.filter((x) => all.includes(x)), []);
      // the 402 an owner configures comes from THEIR accepts[] only
      const rail = createAskRail({ accepts: testAccepts({ payTo: '0x' + '33'.repeat(20) }) });
      const body = JSON.stringify(rail.requirements('http://x.test/ask').body).toLowerCase();
      assert.deepEqual(forbidden.filter((x) => body.includes(x)), []);
      assert.ok(body.includes('33'.repeat(20)));
      assert.deepEqual(createAskRail({ accepts: [] }).accepts, [], 'no config = no accepts: nothing is inherited');
    } finally { await hub.close(); rmSync(out, { recursive: true, force: true }); }
  });

  it('L21c MUTATION CHECK: the scan really finds the originator\'s wallet if one is planted', () => {
    const { mkdtempSync, writeFileSync, rmSync } = require_fs();
    const d = mkdtempSync(join('/workspace/tmp', 'bell-l21m-'));
    writeFileSync(join(d, 'planted.js'), 'const PAY_TO = "' + forbidden[0] + '";');
    try { assert.equal(scan([join(d, 'planted.js')]).length, 1); } finally { rmSync(d, { recursive: true, force: true }); }
  });
});
import * as fsAll from 'node:fs';
function require_fs() { return fsAll; }
