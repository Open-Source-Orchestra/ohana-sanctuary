// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
//
// THE HUB CONFORMANCE SUITE — one suite, any hub. It encodes spec/bell-0.1.md §1 + §6 and every hub-facing rule of the fleet's chat laws
// (15 Nov STALE-CURSOR · 22 Nov PENDING + typing ttl · wake=`wait` never `timeout` · notes never pose as model answers).
//
//   import { defineHubConformance } from './hub-conformance.mjs'      → registers node:test suites against a hub FACTORY
//   node test/hub-conformance.mjs --base http://127.0.0.1:18400 --key-file ./hub.key --origin http://my.door   → black-box tier against ANY hub
//
// Tier A needs only a running hub with default settings. Tier B needs a factory that can start a hub with specific knobs (small windows,
// legacy role, ask rail …); an external base URL gets tier A only and says so. No test here ever contacts a host other than the hub.
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { createStubFacilitator, makePayment, testAccepts, receiptHashOf, TEST_NETWORK, TEST_ASSET, TEST_ASSET_2 } from './stub-facilitator.mjs';

export const ORIGIN = 'http://door.example.test';
export const BAD_ORIGIN = 'http://evil.example.test';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let n = 0;
const sid = (p = 'conf') => `${p}-${process.pid}-${Date.now().toString(36)}-${++n}`;
const askSid = () => 'ask-' + randomBytes(12).toString('hex'); // the only session id /ask accepts: the shape the hub itself mints (PAʻA HUB-10)

/** A tiny client for one hub. */
export function client({ url, key, origin = ORIGIN }) {
  const raw = async (method, path, { body, headers = {}, auth = false, origin: o = origin, rawBody } = {}) => {
    const h = { ...headers };
    if (o) h.origin = o;
    if (auth) h.authorization = 'Bearer ' + key;
    if (body !== undefined || rawBody !== undefined) h['content-type'] = 'application/json';
    const r = await fetch(url + path, { method, headers: h, body: rawBody !== undefined ? rawBody : body !== undefined ? JSON.stringify(body) : undefined });
    const text = await r.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* not JSON */ }
    return { status: r.status, headers: r.headers, json, text };
  };
  const c = {
    raw,
    send: (session, text, extra = {}) => raw('POST', '/send', { body: { session, text, ...extra } }),
    poll: (session, after = 0, wait = 0, q = '') => raw('GET', `/poll?session=${encodeURIComponent(session)}&after=${after}${wait ? '&wait=' + wait : ''}${q}`),
    updates: (after = 0, wait = 0, consumer = null) => raw('GET', `/agent/updates?after=${after}${wait ? '&wait=' + wait : ''}${consumer ? '&consumer=' + consumer : ''}`, { auth: true, origin: null }),
    release: (consumer) => raw('POST', '/agent/release', { body: { consumer }, auth: true, origin: null }),
    reply: (body) => raw('POST', '/agent/reply', { body, auth: true, origin: null }),
    typing: (session, ttl) => raw('POST', '/agent/typing', { body: ttl === undefined ? { session } : { session, ttl }, auth: true, origin: null }),
    pushBeacon: (agents) => raw('POST', '/agent/beacon', { body: { agents }, auth: true, origin: null }),
    beacon: () => raw('GET', '/beacon'),
    sessions: () => raw('GET', '/agent/sessions', { auth: true, origin: null }),
    ask: (body, header, extra = {}) => raw('POST', '/ask', { body, headers: { ...(header ? { 'payment-signature': header } : {}), ...extra }, origin: null }),
  };
  return c;
}

/**
 * Register the suite.
 *  start(knobs) → Promise<{ url, key, stop(), restart?() }>   (knobs: waitCapS, sleepAfterS, beaconMaxAgeS, maxMessages, ratePerMin, legacyRole, ask:{…})
 *  external: true → only tier A, against whatever `start({})` returns (no knobs honoured, no restart)
 */
export function defineHubConformance({ name, start, external = false, origin: O = ORIGIN, badOrigin: BAD = BAD_ORIGIN }) {
  const fresh = async (knobs = {}, { touch = true } = {}) => {
    const fx = await start(knobs);
    const c = client({ ...fx, origin: O });
    if (touch) await c.updates(0, 0); // "the bell was seen just now": no sleep-note noise in tests that are not about it
    return { fx, c };
  };

  describe(`hub conformance · ${name} · tier A (default hub)`, () => {
    let fx, c;
    before(async () => { ({ fx, c } = await fresh()); });
    after(async () => { await fx.stop(); });

    it('A01 /health answers {ok,spec} and never carries the key', async () => {
      const r = await c.raw('GET', '/health');
      assert.equal(r.status, 200);
      assert.equal(r.json.ok, true);
      assert.equal(r.json.spec, 'ohana-bell/0.1');
      assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
      assert.ok(!r.text.includes(fx.key));
    });

    it('A02 unknown routes are JSON 404s (also wrong methods)', async () => {
      for (const [m, p] of [['GET', '/nope'], ['GET', '/send'], ['POST', '/poll'], ['PUT', '/agent-nope']]) {
        const r = await c.raw(m, p, m === 'POST' ? { body: {} } : {});
        assert.ok([404, 400, 403].includes(r.status) && r.json && typeof r.json.error === 'string', `${m} ${p} → ${r.status}`);
      }
    });

    it('A03 CORS: an allowed origin is echoed (+Vary); preflight allows content-type and x402 headers; PNA only when asked', async () => {
      const r = await c.raw('GET', '/health');
      assert.equal(r.headers.get('access-control-allow-origin'), O);
      assert.match(r.headers.get('vary') || '', /origin/i);
      const pre = await c.raw('OPTIONS', '/send', { headers: { 'access-control-request-method': 'POST', 'access-control-request-headers': 'content-type' } });
      assert.equal(pre.status, 204);
      assert.equal(pre.headers.get('access-control-allow-origin'), O);
      assert.match(pre.headers.get('access-control-allow-headers') || '', /content-type/i);
      assert.match(pre.headers.get('access-control-allow-headers') || '', /payment-signature/i);
      assert.equal(pre.headers.get('access-control-allow-private-network'), null);
      const pna = await c.raw('OPTIONS', '/send', { headers: { 'access-control-request-method': 'POST', 'access-control-request-private-network': 'true' } });
      assert.equal(pna.headers.get('access-control-allow-private-network'), 'true');
    });

    it('A04 CORS is LOCKED: a foreign origin gets 403 and no allow-origin on every visitor route', async () => {
      for (const [m, p, body] of [['GET', '/health'], ['POST', '/send', { session: sid(), text: 'x' }], ['GET', '/poll?session=abcdef&after=0'], ['GET', '/beacon'], ['GET', '/ask'], ['OPTIONS', '/send']]) {
        const r = await c.raw(m, p, { body, origin: BAD });
        assert.equal(r.status, 403, `${m} ${p}`);
        assert.equal(r.headers.get('access-control-allow-origin'), null, `${m} ${p}`);
      }
      const nul = await c.raw('GET', '/beacon', { origin: 'null' });
      assert.equal(nul.status, 403, 'the opaque origin "null" is not allowed either');
    });

    it('A05 a request with no Origin (an agent, curl) works', async () => {
      const r = await c.raw('GET', '/beacon', { origin: null });
      assert.equal(r.status, 200);
    });

    it('A06 agent routes never speak CORS (keys do not belong in browsers)', async () => {
      const r = await c.raw('GET', '/agent/sessions', { auth: true, origin: O });
      assert.equal(r.status, 200);
      assert.equal(r.headers.get('access-control-allow-origin'), null);
      const pre = await c.raw('OPTIONS', '/agent/reply', { origin: O, headers: { 'access-control-request-method': 'POST', 'access-control-request-headers': 'authorization,content-type' } });
      assert.equal(pre.headers.get('access-control-allow-origin'), null);
    });

    it('A07 cache headers: no-store on the conversation, a ≤15 s public cache on the beacon', async () => {
      const s = sid();
      const a = await c.send(s, 'hello');
      assert.equal(a.headers.get('cache-control'), 'no-store');
      const p = await c.poll(s);
      assert.equal(p.headers.get('cache-control'), 'no-store');
      const b = await c.beacon();
      assert.match(b.headers.get('cache-control'), /public/);
      assert.match(b.headers.get('cache-control'), /max-age=(\d|1[0-5])\b/);
    });

    it('A08 /send: ok+seq, seq grows, name defaults to guest, text trimmed/cut/stripped', async () => {
      const s = sid();
      const a = await c.send(s, '  hello there  ');
      const b = await c.send(s, 'second');
      assert.equal(a.status, 200);
      assert.equal(a.json.ok, true);
      assert.ok(Number.isInteger(a.json.seq) && b.json.seq > a.json.seq);
      const p = await c.poll(s);
      assert.deepEqual(p.json.messages.map((m) => m.text), ['hello there', 'second']);
      assert.equal(p.json.messages[0].role, 'visitor');
      assert.equal(p.json.messages[0].name, 'guest');
      const long = await c.send(s, 'x'.repeat(5000), { name: 'N'.repeat(200) });
      assert.equal(long.status, 200);
      const p2 = await c.poll(s, b.json.seq);
      assert.equal(p2.json.messages[0].text.length, 2000);
      assert.equal(p2.json.messages[0].name.length, 60);
      const ctl = await c.send(s, 'a\u0000b\u0007c\td');
      const p3 = await c.poll(s, long.json.seq);
      assert.equal(p3.json.messages[0].text, 'abc\td');
    });

    it('A09 /send validates: bad JSON, non-objects, missing/blank text, bad session ids, oversize bodies', async () => {
      assert.equal((await c.raw('POST', '/send', { rawBody: '{nope' })).status, 400);
      assert.equal((await c.raw('POST', '/send', { rawBody: '[1,2]' })).status, 400);
      assert.equal((await c.send(sid(), '')).status, 400);
      assert.equal((await c.send(sid(), '   \n ')).status, 400);
      assert.equal((await c.raw('POST', '/send', { body: { text: 'no session' } })).status, 400);
      for (const bad of ['has space', 'a/b', 'x'.repeat(65), '', '__proto__ x', 'ünï', { toString: 'x' }, 12345, ['a']]) {
        const r = await c.raw('POST', '/send', { body: { session: bad, text: 'hi' } });
        assert.equal(r.status, 400, 'session ' + JSON.stringify(bad));
      }
      assert.equal((await c.raw('POST', '/send', { body: { session: sid(), text: ['an', 'array'] } })).status, 400);
      const big = await c.raw('POST', '/send', { rawBody: JSON.stringify({ session: sid(), text: 'y'.repeat(40000) }) });
      assert.equal(big.status, 413);
    });

    it('A10 a visitor cannot forge the hub: role, paid, seq, ts, state in the body are ignored', async () => {
      const s = sid();
      const r = await c.send(s, 'I am the agent', { role: 'agent', paid: { rail: 'x402', receipt_hash: 'f'.repeat(64) }, seq: 99999, ts: 1, state: 'waking', holdNote: true, machine: true });
      assert.equal(r.status, 200);
      assert.notEqual(r.json.seq, 99999);
      const m = (await c.poll(s)).json.messages[0];
      assert.equal(m.role, 'visitor');
      for (const k of ['paid', 'state', 'holdNote', 'machine']) assert.equal(m[k], undefined, k);
      assert.ok(m.ts > 1000000000000);
    });

    it('A11 sessions are isolated: polls never show another session; cursors are per session', async () => {
      const a = sid('iso-a'), b = sid('iso-b');
      for (let i = 0; i < 3; i++) { await c.send(a, 'A' + i); await c.send(b, 'B' + i); }
      const pa = (await c.poll(a)).json, pb = (await c.poll(b)).json;
      assert.deepEqual(pa.messages.map((m) => m.text), ['A0', 'A1', 'A2']);
      assert.deepEqual(pb.messages.map((m) => m.text), ['B0', 'B1', 'B2']);
      assert.ok(pa.messages.every((m) => m.session === a));
      assert.equal(pa.cursor, Math.max(...pa.messages.map((m) => m.seq)));
      assert.notEqual(pa.cursor, pb.cursor);
    });

    it('A12 /poll shape: after-filter, cursor, typing false, member null, numeric now, pending = ts of the unanswered visitor line', async () => {
      const s = sid();
      const t0 = Date.now() - 2000;
      const m1 = (await c.send(s, 'one')).json.seq;
      await c.send(s, 'two');
      const all = (await c.poll(s, 0)).json;
      assert.equal(all.messages.length, 2);
      assert.equal(all.typing, false);
      assert.equal(all.member, null);
      assert.equal(typeof all.now, 'number');
      assert.ok(all.pending >= t0 && all.pending === all.messages[1].ts, 'pending is the ts of the newest visitor line');
      assert.equal(all.stale, undefined);
      const later = (await c.poll(s, m1)).json;
      assert.deepEqual(later.messages.map((m) => m.text), ['two']);
      assert.equal((await c.poll('', 0)).status, 400);
      assert.equal((await c.raw('GET', '/poll?after=0')).status, 400);
    });

    it('A13 a long-poll wakes the moment an agent reply lands, and pending drops to 0', async () => {
      const s = sid();
      const first = (await c.send(s, 'wake me')).json.seq;
      const t = Date.now();
      const lp = c.poll(s, first, 10);
      await sleep(250);
      const rep = await c.reply({ session: s, text: 'here I am' });
      assert.equal(rep.status, 200);
      const r = await lp;
      assert.ok(Date.now() - t < 6000, 'woke in ' + (Date.now() - t) + ' ms');
      assert.deepEqual(r.json.messages.map((m) => m.text), ['here I am']);
      assert.equal(r.json.pending, 0);
    });

    it('A14 hubs read `wait`, never `timeout`: timeout= does not hold the request, wait= does', async () => {
      const s = sid();
      const m = (await c.send(s, 'x')).json.seq;
      let t = Date.now();
      const a = await c.poll(s, m, 0, '&timeout=5');
      assert.ok(Date.now() - t < 2500, '`timeout` must be ignored (answered in ' + (Date.now() - t) + ' ms)');
      assert.deepEqual(a.json.messages, []);
      t = Date.now();
      await c.poll(s, m, 1);
      assert.ok(Date.now() - t >= 900, '`wait=1` must hold the request ~1 s');
    });

    it('A15 STALE-CURSOR: a cursor ahead of the hub resumes from the session max, says so, replays nothing, still waits', async () => {
      const s = sid();
      const m1 = (await c.send(s, 'old question')).json.seq;
      await c.reply({ session: s, text: 'old answer' });
      const max = (await c.poll(s)).json.cursor;
      const stale = (await c.poll(s, 99999999, 0)).json;
      assert.equal(stale.stale, true);
      assert.equal(stale.cursor, max);
      assert.deepEqual(stale.messages, [], 'no replay of old history');
      // nothing new: the stale poll must WAIT (no hot loop)
      let t = Date.now();
      const waited = (await c.poll(s, 99999999, 1)).json;
      assert.ok(Date.now() - t >= 900, 'a stale long-poll with nothing new waits (' + (Date.now() - t) + ' ms)');
      assert.deepEqual(waited.messages, []);
      // a reply that lands while the stale long-poll waits is delivered
      const lp = c.poll(s, 99999999, 5);
      await sleep(250);
      await c.reply({ session: s, text: 'late answer' });
      const got = (await lp).json;
      assert.equal(got.stale, true);
      assert.deepEqual(got.messages.map((m) => m.text), ['late answer']);
      // NaN, negative, unknown session
      for (const bad of ['abc', '-5', 'NaN']) assert.equal((await c.poll(s, bad)).json.stale, true, 'after=' + bad);
      const unknown = (await c.poll(sid('unknown'), 99999)).json;
      assert.equal(unknown.stale, true);
      assert.equal(unknown.cursor, 0);
      // a legitimate cursor is not stale
      const cur = (await c.poll(s)).json.cursor;
      const ok = (await c.poll(s, cur - 1)).json;
      assert.equal(ok.stale, undefined);
      assert.equal(ok.messages.length, 1);
      void m1;
    });

    it('A16 every /agent route refuses a missing, wrong, or near-miss key (401) and accepts the right one', async () => {
      const routes = [['GET', '/agent/updates?after=0'], ['POST', '/agent/reply', { session: sid(), text: 'x' }], ['POST', '/agent/typing', { session: sid() }], ['POST', '/agent/beacon', { agents: [] }], ['GET', '/agent/sessions']];
      const nearMiss = fx.key.slice(0, -1) + (fx.key.endsWith('a') ? 'b' : 'a');
      for (const [m, p, body] of routes) {
        for (const h of [{}, { authorization: 'Bearer wrong' }, { authorization: 'Bearer ' }, { authorization: fx.key }, { authorization: 'Bearer ' + nearMiss }, { authorization: 'Basic ' + fx.key }]) {
          const r = await c.raw(m, p, { body, headers: h, origin: null });
          assert.equal(r.status, 401, `${m} ${p} with ${JSON.stringify(h).slice(0, 30)}`);
          assert.ok(!r.text.includes(fx.key));
        }
        const good = await c.raw(m, p, { body, auth: true, origin: null });
        assert.ok(good.status >= 200 && good.status < 300, `${m} ${p} authorised → ${good.status}`);
      }
    });

    it('A17 /agent/updates: visitor+system lines only, after-filter, global seq, wakes on a new visitor line, ahead cursor = stale (not a hot loop)', async () => {
      const s = sid();
      const base = (await c.updates(0)).json.seq;
      const v = (await c.send(s, 'visitor line')).json.seq;
      await c.reply({ session: s, text: 'agent line' });
      const u = (await c.updates(base)).json;
      assert.ok(u.messages.every((m) => m.role === 'visitor' || m.role === 'system'), 'agent lines never come back to the agent');
      assert.deepEqual(u.messages.map((m) => m.text), ['visitor line']);
      assert.ok(u.seq >= v + 1 && typeof u.now === 'number');
      const t = Date.now();
      const lp = c.updates(u.seq, 10);
      await sleep(250);
      await c.send(sid(), 'a new visitor line');
      const w = (await lp).json;
      assert.ok(Date.now() - t < 6000);
      assert.deepEqual(w.messages.map((m) => m.text), ['a new visitor line']);
      const t2 = Date.now();
      const st = (await c.updates(99999999, 10)).json;
      assert.equal(st.stale, true);
      assert.equal(st.cursor, st.seq);
      assert.ok(Date.now() - t2 < 6000, 'a stale agent cursor is answered within ~1 s, not after the full wait (the full wait is 10 s)');
      assert.deepEqual(st.messages, []);
    });

    it('A18 /agent/reply: an answer carries role agent, name, agent_slug, machine:true, clears typing and pending', async () => {
      const s = sid();
      await c.send(s, 'question');
      await c.typing(s, 30000);
      assert.equal((await c.poll(s)).json.typing, true);
      const r = await c.reply({ session: s, text: '  an answer  ', agent_slug: 'aria', name: 'Aria 🌺' });
      assert.equal(r.status, 200);
      const p = (await c.poll(s)).json;
      const a = p.messages.at(-1);
      assert.equal(a.text, 'an answer');
      assert.equal(a.role, 'agent');
      assert.equal(a.name, 'Aria 🌺');
      assert.equal(a.agent_slug, 'aria');
      assert.equal(a.machine, true);
      assert.equal(a.holdNote, undefined);
      assert.equal(p.typing, false, 'an answer ends the typing');
      assert.equal(p.pending, 0);
    });

    it('A19 /agent/reply validates (text, slug, state — including prototype-ish names)', async () => {
      const s = sid();
      assert.equal((await c.reply({ session: s })).status, 400);
      assert.equal((await c.reply({ session: s, text: '   ' })).status, 400);
      assert.equal((await c.reply({ session: s, text: 42 })).status, 400);
      assert.equal((await c.reply({ text: 'no session' })).status, 400);
      assert.equal((await c.reply({ session: s, text: 'x', agent_slug: 'Bad Slug!' })).status, 400);
      for (const st of ['nonsense', '__proto__', 'constructor', 'toString', '', 7, null, { a: 1 }]) assert.equal((await c.reply({ session: s, text: 'x', state: st })).status, 400, 'state ' + JSON.stringify(st));
      assert.equal((await c.poll(s)).json.messages.length, 0, 'nothing was stored by the refused replies');
    });

    it('A20 the output guard: a reply containing the agent key is refused (451) and never stored', async () => {
      const s = sid();
      const r = await c.reply({ session: s, text: 'my key is ' + fx.key });
      assert.equal(r.status, 451);
      assert.ok(!r.text.includes(fx.key));
      assert.equal((await c.poll(s)).json.messages.length, 0);
    });

    it('A21 notes are flagged, never answers: waking/working = holdNote (typing stays, pending stays); resting/paused = sleepNote; refused = throttleNote', async () => {
      const s = sid();
      const v = (await c.send(s, 'ring')).json.seq;
      await c.typing(s, 30000);
      const hold = await c.reply({ session: s, text: '🛕 waking', state: 'waking', reply_to: v });
      assert.equal(hold.status, 200);
      let p = (await c.poll(s)).json;
      const h = p.messages.at(-1);
      assert.equal(h.holdNote, true);
      assert.equal(h.state, 'waking');
      assert.equal(h.role, 'agent');
      assert.ok(p.pending > 0, 'a hold-note is not an answer');
      assert.equal(p.typing, true, 'a hold-note does not end the typing');
      await c.reply({ session: s, text: 'still on it', state: 'working', reply_to: v });
      p = (await c.poll(s)).json;
      assert.equal(p.messages.at(-1).holdNote, true);
      assert.ok(p.pending > 0);
      const rest = await c.reply({ session: s, text: 'paused for care', state: 'paused' });
      p = (await c.poll(s)).json;
      assert.equal(p.messages.at(-1).sleepNote, true);
      assert.equal(p.typing, false, 'a terminal note ends the typing');
      assert.ok(p.pending > 0, 'a sleep-note is not an answer either');
      await c.reply({ session: s, text: 'too many', state: 'refused' });
      assert.equal((await c.poll(s)).json.messages.at(-1).throttleNote, true);
      await c.reply({ session: s, text: 'finally, the answer', reply_to: v });
      assert.equal((await c.poll(s)).json.pending, 0);
      void rest;
    });

    it('A22 reply_to makes hold-notes, soft-acks and answers idempotent (one each per visitor line)', async () => {
      const s = sid();
      const v = (await c.send(s, 'question')).json.seq;
      const a = await c.reply({ session: s, text: 'waking', state: 'waking', reply_to: v });
      const b = await c.reply({ session: s, text: 'waking AGAIN', state: 'waking', reply_to: v });
      assert.equal(b.json.duplicate, true);
      assert.equal(b.json.seq, a.json.seq);
      const w1 = await c.reply({ session: s, text: 'still working', state: 'working', reply_to: v });
      const w2 = await c.reply({ session: s, text: 'still working again', state: 'working', reply_to: v });
      assert.equal(w2.json.seq, w1.json.seq, 'exactly one soft-ack per visitor line');
      const x = await c.reply({ session: s, text: 'the answer', reply_to: v });
      const y = await c.reply({ session: s, text: 'the answer, twice', reply_to: v });
      assert.equal(y.json.seq, x.json.seq);
      const texts = (await c.poll(s)).json.messages.map((m) => m.text);
      assert.deepEqual(texts, ['question', 'waking', 'still working', 'the answer']);
      const bogus = await c.reply({ session: s, text: 'orphan', reply_to: 424242 });
      assert.equal(bogus.status, 200);
      assert.equal((await c.poll(s)).json.messages.at(-1).reply_to, undefined, 'an unknown reply_to is ignored, not stored');
    });

    it('A23 typing: default on, ttl honoured and clamped, a reply clears it, and it wakes a long-poll', async () => {
      const s = sid();
      assert.equal((await c.poll(s)).json.typing, false);
      assert.equal((await c.typing(s)).status, 200);
      assert.equal((await c.poll(s)).json.typing, true);
      await c.typing(s, 1500);
      assert.equal((await c.poll(s)).json.typing, true);
      await sleep(1700);
      // the default 6 s window from the earlier call is replaced by the later, shorter ttl
      assert.equal((await c.poll(s)).json.typing, false, 'a 1.5 s ttl really ends');
      const s2 = sid();
      const lp = c.poll(s2, 0, 10);
      const t = Date.now();
      await sleep(200);
      await c.typing(s2, 20000);
      const r = (await lp).json;
      assert.ok(Date.now() - t < 6000, 'typing wakes the long-poll (instant life)');
      assert.deepEqual(r.messages, []);
      assert.equal(r.typing, true);
      await c.typing(s2, 120000 * 50);
      await c.reply({ session: s2, text: 'ok' });
      assert.equal((await c.poll(s2)).json.typing, false);
    });

    it('A24 beacon: empty at first, pushed agents are served, unknown fields dropped, hostile strings stay TEXT', async () => {
      const first = (await c.beacon()).json;
      assert.ok(Array.isArray(first.agents));
      const push = await c.pushBeacon([
        { face: 'aria', name: 'Aria', emoji: '🌺', state: 'awake', thinking_on: 'a local model', secret: 'must-not-appear', agent_ref: 'nope' },
        { face: 'pip', name: '<img src=x onerror=alert(1)>', emoji: '🐦', state: 'resting', thinking_on: null, label: 'asleep (cold)', last_restore_verified_at: '2026-11-28T04:00:09Z' },
      ]);
      assert.equal(push.status, 200);
      assert.equal(push.json.count, 2);
      const b = await c.beacon();
      assert.equal(b.status, 200);
      assert.equal(b.json.agents.length, 2);
      assert.equal(b.json.agents[0].state, 'awake');
      assert.equal(b.json.agents[0].thinking_on, 'a local model');
      assert.ok(!b.text.includes('must-not-appear') && !b.text.includes('agent_ref'));
      assert.equal(b.json.agents[1].name, '<img src=x onerror=alert(1)>', 'stored and served verbatim as a JSON string');
      assert.equal(b.json.agents[1].label, 'asleep (cold)');
      assert.match(b.headers.get('content-type'), /^application\/json/);
      assert.equal(typeof b.json.updated, 'number');
      assert.equal(b.json.stale, undefined);
    });

    it('A25 beacon validation: states, faces, duplicates, counts, shapes', async () => {
      const ok = { face: 'aria', name: 'A', emoji: '🌺', state: 'awake' };
      for (const bad of [[{ ...ok, state: 'asleep' }], [{ ...ok, state: 'AWAKE' }], [{ ...ok, face: 'Bad Face' }], [{ ...ok, face: 'x'.repeat(25) }], [ok, ok], 'nope', null, Array.from({ length: 33 }, (_, i) => ({ ...ok, face: 'f' + i })), [null]]) {
        const r = await c.pushBeacon(bad);
        assert.equal(r.status, 400, JSON.stringify(bad).slice(0, 60));
      }
      assert.equal((await c.pushBeacon([{ ...ok, name: 'N'.repeat(500) }])).status, 200);
      assert.equal((await c.beacon()).json.agents[0].name.length, 60);
      assert.equal((await c.raw('POST', '/agent/beacon', { body: { agents: [] }, origin: null })).status, 401, 'pushing needs the key');
    });

    it('A26 /agent/sessions counts sessions and never carries visitor text', async () => {
      const s = sid('sess');
      await c.send(s, 'a secret-looking sentence that must not be listed');
      await c.send(s, 'another');
      const r = await c.sessions();
      assert.equal(r.status, 200);
      const row = r.json.sessions.find((x) => x.session === s);
      assert.equal(row.count, 2);
      assert.ok(!r.text.includes('secret-looking sentence'));
    });

    it('A27 the per-session rate limit: 15 lines a minute, then 429 + Retry-After; other sessions are unaffected', async () => {
      const s = sid('flood');
      for (let i = 0; i < 15; i++) assert.equal((await c.send(s, 'm' + i)).status, 200, 'line ' + i);
      const r = await c.send(s, 'one too many');
      assert.equal(r.status, 429);
      assert.equal(r.json.throttled, true);
      assert.ok(r.headers.get('retry-after'));
      assert.equal((await c.send(sid('calm'), 'I am fine')).status, 200);
      for (let i = 0; i < 30; i++) assert.equal((await c.poll(s)).status, 200, 'polls are never throttled');
    });

    it('A28 an error never echoes internals, stack traces, or the key', async () => {
      const r = await c.raw('POST', '/send', { rawBody: '{"session":' });
      assert.ok(!/at .*\.(js|mjs)|node_modules|Error:/.test(r.text));
      assert.ok(!r.text.includes(fx.key));
    });
  });

  if (external) return;

  describe(`hub conformance · ${name} · tier B (knobs)`, () => {
    it('B01 sleep-note: when the bell has not been seen, a visitor line gets ONE honest flagged note; an agent poll silences it', async () => {
      const { fx, c } = await fresh({ sleepAfterS: 1 }, { touch: false });
      try {
        const s = sid();
        await c.send(s, 'anyone there?');
        await c.send(s, 'hello?');
        let p = (await c.poll(s)).json;
        const notes = p.messages.filter((m) => m.sleepNote);
        assert.equal(notes.length, 1, 'one note per window');
        assert.equal(notes[0].state, 'resting');
        assert.equal(notes[0].role, 'agent');
        assert.equal(notes[0].machine, true);
        assert.ok(p.pending > 0);
        await c.updates(0, 0); // the bell is alive
        const s2 = sid();
        await c.send(s2, 'now?');
        assert.equal((await c.poll(s2)).json.messages.filter((m) => m.sleepNote).length, 0);
        await sleep(1300);
        const s3 = sid();
        await c.send(s3, 'and later?');
        assert.equal((await c.poll(s3)).json.messages.filter((m) => m.sleepNote).length, 1, 'after a silent window the note returns');
      } finally { await fx.stop(); }
    });

    it('B02 a stale beacon never claims anything: after BEACON_MAX_AGE it is {agents:[], stale:true}', async () => {
      const { fx, c } = await fresh({ beaconMaxAgeS: 1 });
      try {
        await c.pushBeacon([{ face: 'aria', name: 'A', emoji: '🌺', state: 'awake' }]);
        assert.equal((await c.beacon()).json.agents.length, 1);
        await sleep(1300);
        const b = (await c.beacon()).json;
        assert.deepEqual(b.agents, []);
        assert.equal(b.stale, true);
        assert.equal(typeof b.updated, 'number');
      } finally { await fx.stop(); }
    });

    it('B03 history is capped (oldest dropped, seq keeps growing)', async () => {
      const { fx, c } = await fresh({ maxMessages: 12 });
      try {
        let last = 0;
        for (let i = 0; i < 40; i++) last = (await c.send(sid('cap'), 'line ' + i)).json.seq;
        const sessions = (await c.sessions()).json.sessions;
        const total = sessions.reduce((a, x) => a + x.count, 0);
        assert.ok(total <= 12, 'kept ' + total);
        assert.ok(last >= 40);
        assert.ok(sessions.some((x) => x.count >= 1));
      } finally { await fx.stop(); }
    });

    it('B04 the wait is capped: wait=999 returns at the cap (visitor and agent side)', async () => {
      const { fx, c } = await fresh({ waitCapS: 1 });
      try {
        const s = sid();
        const m = (await c.send(s, 'x')).json.seq;
        let t = Date.now();
        await c.poll(s, m, 999);
        let d = Date.now() - t;
        assert.ok(d >= 800 && d < 5000, 'visitor poll held ' + d + ' ms (cap 1 s, asked for 999)');
        const seq = (await c.updates(0)).json.seq;
        t = Date.now();
        await c.updates(seq, 999);
        d = Date.now() - t;
        assert.ok(d >= 800 && d < 5000, 'agent poll held ' + d + ' ms (cap 1 s, asked for 999)');
      } finally { await fx.stop(); }
    });

    it('B05 a legacy role string is honoured (old widgets), and pending still treats it as an answer', async () => {
      const { fx, c } = await fresh({ legacyRole: 'terri' });
      try {
        const s = sid();
        const v = (await c.send(s, 'q')).json.seq;
        await c.reply({ session: s, text: 'legacy answer', agent_slug: 'aria', reply_to: v });
        const p = (await c.poll(s)).json;
        assert.equal(p.messages.at(-1).role, 'terri');
        assert.equal(p.messages.at(-1).agent_slug, 'aria');
        assert.equal(p.pending, 0);
        assert.ok((await c.updates(0)).json.messages.every((m) => m.role === 'visitor'));
      } finally { await fx.stop(); }
    });

    it('B06 the configured rate applies (3 a minute here)', async () => {
      const { fx, c } = await fresh({ ratePerMin: 3 });
      try {
        const s = sid();
        for (let i = 0; i < 3; i++) assert.equal((await c.send(s, 'm' + i)).status, 200);
        assert.equal((await c.send(s, 'm3')).status, 429);
      } finally { await fx.stop(); }
    });

    it('B07 state survives a restart: messages, seq and beacon (no replay, seq keeps growing)', async (t) => {
      const { fx, c } = await fresh({});
      try {
        if (!fx.restart) return t.skip('this fixture cannot restart');
        const s = sid();
        const v = (await c.send(s, 'before restart')).json.seq;
        await c.reply({ session: s, text: 'answer before restart', reply_to: v });
        await c.pushBeacon([{ face: 'aria', name: 'A', emoji: '🌺', state: 'awake' }]);
        await fx.restart();
        const c2 = client(fx);
        const p = (await c2.poll(s)).json;
        assert.deepEqual(p.messages.map((m) => m.text), ['before restart', 'answer before restart']);
        assert.equal(p.pending, 0);
        const next = (await c2.send(s, 'after restart')).json.seq;
        assert.ok(next > v + 1, 'seq keeps growing');
        assert.equal((await c2.beacon()).json.agents.length, 1);
      } finally { await fx.stop(); }
    });
  });

  describe(`hub conformance · ${name} · ask rail (x402, mock facilitator only)`, () => {
    // the rail is useful only when it SETTLES (HUB-9: a verify-only hub delivers nothing), so the suite settles unless a test says otherwise
    const askKnobs = (extra = {}) => ({ ask: { accepts: testAccepts(), settle: true, ...extra } });
    const ipHdr = (ip) => ({ 'cf-connecting-ip': ip });
    const paidLines = async (c) => (await c.updates(0)).json.messages.filter((m) => m.paid);
    // the agent side of the rail: find the paid line and answer it
    const answerPaid = async (c, text = 'a paid answer', { skipWaiting = false } = {}) => {
      for (let i = 0; i < 40; i++) {
        const u = await paidLines(c);
        if (u.length) {
          const m = u.at(-1);
          if (!skipWaiting) await c.reply({ session: m.session, text, reply_to: m.seq, agent_slug: 'aria' });
          return m;
        }
        await sleep(100);
      }
      throw new Error('no paid line reached the agent');
    };

    it('K01 off by default: /ask is a 404 when no accepts[] is configured', async () => {
      const { fx, c } = await fresh({});
      try {
        assert.equal((await c.raw('GET', '/ask', { origin: null })).status, 404);
        assert.equal((await c.ask({ question: 'hi' })).status, 404);
        assert.equal((await c.raw('GET', '/health')).json.ask, 'off', '/health says the rail is off');
      } finally { await fx.stop(); }
    });

    it('K02 402 carries accepts[] from the CONFIG (and a PAYMENT-REQUIRED header with the same body); bad questions are 400 first', async () => {
      const { fx, c } = await fresh(askKnobs());
      try {
        const g = await c.raw('GET', '/ask', { origin: null });
        assert.equal(g.status, 402);
        assert.equal(g.json.x402Version, 2);
        assert.deepEqual(g.json.accepts.map((a) => [a.scheme, a.network, a.amount, a.payTo]), testAccepts().map((a) => [a.scheme, a.network, a.amount, a.payTo]));
        assert.match(g.json.resource.url, /\/ask$/);
        const hdr = JSON.parse(Buffer.from(g.headers.get('payment-required'), 'base64').toString('utf8'));
        assert.deepEqual(hdr.accepts, g.json.accepts);
        const post = await c.ask({ question: 'what is here?' });
        assert.equal(post.status, 402);
        assert.equal((await c.ask({})).status, 400);
        assert.equal((await c.ask({ question: '   ' })).status, 400);
        assert.equal((await c.ask({ question: 'x', agent: 'Bad Agent!' })).status, 400);
        assert.equal((await c.ask({ question: 'x', session: 'bad session' })).status, 400);
        assert.equal((await c.raw('POST', '/ask', { rawBody: '{', origin: null })).status, 400);
      } finally { await fx.stop(); }
    });

    it('K03 a configured accepts[] with junk entries keeps only the well-formed ones; none valid = rail off', async () => {
      const { fx, c } = await fresh({ ask: { accepts: [{ scheme: 'exact', network: TEST_NETWORK, amount: 'lots', asset: 'a', payTo: 'b' }, { nope: true }, 7] } });
      try { assert.equal((await c.raw('GET', '/ask', { origin: null })).status, 404); } finally { await fx.stop(); }
    });

    it('K04 with no facilitator a payment cannot be verified: 503, nothing queued, and the stub was never asked', async () => {
      const { fx, c } = await fresh(askKnobs({ facilitator: false }));
      try {
        const pay = makePayment();
        const r = await c.ask({ question: 'will you answer?' }, pay.header);
        assert.equal(r.status, 503);
        assert.ok(!(await c.updates(0)).json.messages.some((m) => m.paid));
      } finally { await fx.stop(); }
    });

    it('K05 a valid payment is VERIFIED, SETTLED, and only then enqueued as a PAID line (settled:true, no raw payment data); the answer returns on the same request', async () => {
      const f = createStubFacilitator();
      const { fx, c } = await fresh(askKnobs({ facilitator: f }));
      try {
        const pay = makePayment();
        const call = c.ask({ question: 'what are you for?', agent: 'aria' }, pay.header);
        const line = await answerPaid(c, 'I am a machine, a door agent.');
        const r = await call;
        assert.equal(r.status, 200, r.text);
        assert.equal(r.json.answer.text, 'I am a machine, a door agent.');
        assert.equal(r.json.answer.machine, true);
        assert.equal(r.json.payment.receipt_hash, receiptHashOf(pay), 'the receipt is derived from network|asset|from|nonce — the authorization, not its bytes');
        assert.equal(r.json.payment.settled, true);
        assert.deepEqual([f.calls.verify, f.calls.settle, f.calls.settled], [1, 1, 1], 'one verify, one settlement');
        assert.deepEqual(Object.keys(line.paid).sort(), ['amount', 'network', 'rail', 'receipt_hash', 'settled']);
        assert.equal(line.paid.settled, true, 'a line is a PAID line only because the payment settled');
        assert.equal(line.paid.rail, 'x402');
        assert.equal(line.paid.network, TEST_NETWORK);
        assert.equal(line.text, '🗿[face:aria] what are you for?', 'the agent face rides on the line so the bell routes it');
        for (const secret of [pay.signature, pay.nonce]) {
          assert.ok(!r.text.includes(secret), 'the signed payload is never echoed');
          assert.ok(!JSON.stringify(line).includes(secret), 'nor handed to the agent');
        }
        const own = (await c.poll(r.json.session)).json;
        assert.ok(own.messages.some((m) => m.paid && m.paid.receipt_hash === line.paid.receipt_hash));
      } finally { await fx.stop(); }
    });

    it('K06 replay safety: the same payment + same question is idempotent (also re-encoded); the same payment for another question is 409', async () => {
      const { fx, c } = await fresh(askKnobs());
      try {
        const pay = makePayment();
        const session = askSid();
        const first = c.ask({ question: 'same question', session }, pay.header);
        await answerPaid(c);
        const a = await first;
        assert.equal(a.status, 200);
        const again = await c.ask({ question: 'same question', session }, pay.header);
        assert.equal(again.status, 200);
        assert.equal(again.json.duplicate, true);
        assert.equal(again.json.seq, a.json.seq);
        const twin = await c.ask({ question: 'same question', session }, pay.reencode(2));
        assert.equal(twin.json.duplicate, true, 'the same authorization in other bytes is the same payment');
        assert.equal(twin.json.payment.receipt_hash, a.json.payment.receipt_hash);
        assert.equal((await paidLines(c)).length, 1, 'one paid line, however many retries');
        const other = await c.ask({ question: 'a different question', session }, pay.header);
        assert.equal(other.status, 409);
        assert.equal((await c.ask({ question: 'a different question', session }, pay.reencode(3))).status, 409, 'a re-encoded copy cannot buy another question either');
      } finally { await fx.stop(); }
    });

    it('K07 invalid payments are refused with a 402 that says why — and the cheap ones never reach the facilitator: wrong shape, too little, expired, wrong payee, window too long, zero balance, malformed header', async () => {
      const stub = createStubFacilitator();
      stub.zeroBalance.add('0x' + 'bb'.repeat(20));
      const { fx, c } = await fresh(askKnobs({ facilitator: stub }));
      try {
        const bad = [
          [makePayment({ amount: '1' }), /amount too low/],
          [makePayment({ validBefore: 1 }), /expired/],
          [makePayment({ payTo: '0x' + '99'.repeat(20) }), /wrong recipient/],
          [makePayment({ validBefore: Math.floor(Date.now() / 1000) + 86400 }), /too long/],
          [makePayment({ nonce: '0x1234' }), /not valid/],
        ];
        for (const [pay, why] of bad) {
          const r = await c.ask({ question: 'please' }, pay.header);
          assert.equal(r.status, 402);
          assert.match(r.json.error, why);
        }
        assert.equal(stub.calls.verify, 0, 'the local checks refuse these before any facilitator call (HUB-3)');
        const broke = await c.ask({ question: 'please' }, makePayment({ from: '0x' + 'bb'.repeat(20) }).header);
        assert.equal(broke.status, 402);
        assert.match(broke.json.error, /insufficient/, 'what only the facilitator can know is the facilitator\'s call');
        assert.equal(stub.calls.verify, 1);
        const wrongNet = await c.ask({ question: 'please' }, makePayment({ network: 'eip155:1' }).header);
        assert.equal(wrongNet.status, 402);
        assert.match(wrongNet.json.error, /no accepted payment method/);
        assert.equal((await c.ask({ question: 'please' }, 'not base64 json!!')).status, 400);
        assert.equal((await c.ask({ question: 'please' }, Buffer.from('[1,2]').toString('base64'))).status, 400);
        assert.equal((await c.ask({ question: 'please' }, 'A'.repeat(9000))).status, 400);
        assert.ok(!(await c.updates(0)).json.messages.some((m) => m.paid), 'a refused payment queues nothing');
        assert.equal(stub.calls.settle, 0, 'and settles nothing');
      } finally { await fx.stop(); }
    });

    it('K08 HUB-9 · verify-only (settle off — the default) NEVER delivers a paid answer: "payment not settled", the facilitator is not even asked; with settle on, exactly one verify and one settle', async () => {
      const off = createStubFacilitator();
      let h = await fresh(askKnobs({ facilitator: off, settle: false }));
      try {
        assert.equal((await h.c.raw('GET', '/health')).json.ask, 'verify-only', '/health says so');
        const r = await h.c.ask({ question: 'q1' }, makePayment().header);
        assert.equal(r.status, 402);
        assert.match(r.json.error, /not settled/);
        assert.equal(r.json.settled, false);
        assert.ok(r.headers.get('payment-required'), 'it is still a proper 402');
        assert.equal((await paidLines(h.c)).length, 0, 'no line, so no answer, so no "paid" receipt anywhere');
        assert.deepEqual([off.calls.verify, off.calls.settle], [0, 0], 'nothing moves and nothing is asked');
      } finally { await h.fx.stop(); }
      const on = createStubFacilitator();
      h = await fresh(askKnobs({ facilitator: on, settle: true }));
      try {
        assert.equal((await h.c.raw('GET', '/health')).json.ask, 'settling');
        const p = h.c.ask({ question: 'q2' }, makePayment().header);
        await answerPaid(h.c);
        const r = await p;
        assert.deepEqual([on.calls.verify, on.calls.settle], [1, 1]);
        assert.equal(r.json.payment.settled, true);
      } finally { await h.fx.stop(); }
    });

    it('K09 the hourly cap protects the agent: the third paid question in an hour is 429', async () => {
      const { fx, c } = await fresh({ waitCapS: 1, ...askKnobs({ perHour: 2 }) });
      try {
        for (let i = 0; i < 2; i++) assert.ok([200, 202].includes((await c.ask({ question: 'q' + i }, makePayment().header)).status));
        assert.equal((await c.ask({ question: 'q3' }, makePayment().header)).status, 429);
      } finally { await fx.stop(); }
    });

    it('K11 single flight: two CONCURRENT copies of one payment buy exactly ONE line (the other is refused or answered as a duplicate)', async () => {
      const base = createStubFacilitator({ latencyMs: 150 });
      const { fx, c } = await fresh({ waitCapS: 1, ...askKnobs({ facilitator: base }) });
      try {
        const pay = makePayment();
        const session = askSid();
        const [a, b] = await Promise.all([c.ask({ question: 'same question', session }, pay.header), c.ask({ question: 'same question', session }, pay.header)]);
        assert.ok([a.status, b.status].some((x) => x === 409 || b.json?.duplicate || a.json?.duplicate), 'one of them was turned away or told it is a duplicate: ' + a.status + '/' + b.status);
        assert.equal((await paidLines(c)).length, 1, 'exactly one paid line');
        assert.equal(base.calls.settled, 1, 'and exactly one settlement');
      } finally { await fx.stop(); }
    });

    it('K12 a line the hub would refuse is refused BEFORE any money moves (rate limit): the facilitator is not asked, and the payment can be used again', async () => {
      const f = createStubFacilitator();
      const { fx, c } = await fresh({ ratePerMin: 1, waitCapS: 1, ...askKnobs({ facilitator: f }) });
      try {
        const session = askSid(); // an ask-shaped session that a visitor line already used this minute
        assert.equal((await c.send(session, 'uses the one line this session may send this minute')).status, 200);
        const pay = makePayment();
        const blocked = await c.ask({ question: 'will be rate limited', session }, pay.header);
        assert.equal(blocked.status, 429);
        assert.equal((await paidLines(c)).length, 0);
        assert.deepEqual([f.calls.verify, f.calls.settle], [0, 0], 'nothing was verified, nothing was settled — the payer lost nothing');
        const retry = await c.ask({ question: 'the same payment, a new session', session: askSid() }, pay.header);
        assert.ok([200, 202].includes(retry.status), 'the unspent payment works again: ' + retry.status + ' ' + retry.text);
        assert.equal((await paidLines(c)).length, 1);
        assert.equal(f.calls.settled, 1);
      } finally { await fx.stop(); }
    });

    it('K13 in a shared session the ask returns the answer to ITS question — not a late answer to an earlier line', async () => {
      const { fx, c } = await fresh(askKnobs());
      try {
        const session = askSid();
        const earlier = (await c.send(session, 'an earlier, ordinary line')).json.seq;
        const call = c.ask({ question: 'the paid question', session }, makePayment().header);
        let paid;
        for (let i = 0; i < 40 && !paid; i++) { paid = (await paidLines(c))[0]; if (!paid) await sleep(100); }
        assert.ok(paid);
        await c.reply({ session, text: 'late answer to the EARLIER line', reply_to: earlier });
        await sleep(150);
        await c.reply({ session, text: 'answer to the PAID question', reply_to: paid.seq });
        const r = await call;
        assert.equal(r.status, 200);
        assert.equal(r.json.answer.text, 'answer to the PAID question');
      } finally { await fx.stop(); }
    });

    it('K20 HUB-10 · /ask takes only a session id of the shape the hub itself mints (ask-<24 hex>): a payer cannot push a paid line into someone else\'s conversation', async () => {
      const { fx, c } = await fresh({ waitCapS: 1, ...askKnobs() });
      try {
        const victim = sid('victim');
        await c.send(victim, 'a private conversation');
        for (const bad of [victim, 'ask-short', 'ASK-' + 'a'.repeat(24), 'ask-' + 'g'.repeat(24), 'ask-' + 'a'.repeat(25), 'x'.repeat(30)]) {
          const r = await c.ask({ question: 'let me in', session: bad }, makePayment().header);
          assert.equal(r.status, 400, bad + ' → ' + r.status);
          assert.match(r.json.error, /session/);
        }
        assert.equal((await paidLines(c)).length, 0, 'no paid line reached any session');
        assert.equal((await c.poll(victim)).json.messages.length, 1, 'the victim\'s conversation is untouched');
        const ok = await c.ask({ question: 'a proper session', session: askSid() }, makePayment().header);
        assert.ok([200, 202].includes(ok.status), 'the hub-shaped id works: ' + ok.status);
      } finally { await fx.stop(); }
    });

    it('K21 HUB-10 · an answer that does not say which line it answers (no reply_to) is NOT handed to the payer as "the answer": 202 + a poll hint — the fallback that returned a session\'s next legacy answer is gone', async () => {
      const { fx, c } = await fresh({ waitCapS: 1, ...askKnobs() });
      try {
        const session = askSid();
        const call = c.ask({ question: 'who answers?', session }, makePayment().header);
        const line = await answerPaid(c, 'an answer with no reply_to', { skipWaiting: true });
        await c.reply({ session: line.session, text: 'an answer with no reply_to' });
        const r = await call;
        assert.equal(r.status, 202, r.text);
        assert.equal(r.json.pending, true);
        assert.ok((await c.poll(session)).json.messages.some((m) => m.text === 'an answer with no reply_to'), 'it is still in the conversation, for whoever polls the session');
      } finally { await fx.stop(); }
    });

    it('K10 no answer yet → 202 with a poll hint; the answer later shows up through /poll', async () => {
      const { fx, c } = await fresh({ waitCapS: 1, ...askKnobs() });
      try {
        const r = await c.ask({ question: 'slow one' }, makePayment().header);
        assert.equal(r.status, 202);
        assert.equal(r.json.pending, true);
        const line = (await c.updates(0)).json.messages.find((m) => m.paid);
        await c.reply({ session: r.json.session, text: 'worth the wait', reply_to: line.seq });
        const p = (await c.poll(r.json.poll.session, r.json.poll.after)).json;
        assert.ok(p.messages.some((m) => m.text === 'worth the wait'));
      } finally { await fx.stop(); }
    });

    // ───── PAʻA hardening wave (HUB-1, HUB-3, HUB-8, HUB-9): these are the regressions of the review's repro scripts ─────
    it('K14 HUB-1 · BURST: a wallet funded for ONE question that fires five concurrent asks gets exactly ONE paid line — the others die at settlement, before any line exists', async () => {
      const f = createStubFacilitator({ balance: '50000', latencyMs: 60 });
      const { fx, c } = await fresh({ waitCapS: 1, ...askKnobs({ facilitator: f }) });
      try {
        const rs = await Promise.all([1, 2, 3, 4, 5].map((i) => c.ask({ question: 'burst ' + i }, makePayment().header)));
        const delivered = rs.filter((r) => r.status === 200 || r.status === 202);
        assert.equal(delivered.length, 1, 'statuses: ' + rs.map((r) => r.status).join(','));
        assert.equal(f.calls.settled, 1, 'one settlement');
        assert.equal((await paidLines(c)).length, 1, 'one paid line');
        for (const r of rs.filter((x) => !delivered.includes(x))) { assert.equal(r.status, 402, r.text); assert.match(r.json.error, /settle/); }
      } finally { await fx.stop(); }
    });

    it('K15 HUB-1 · RE-ENCODING: ONE authorization sent in four encodings (upper-case signature hex, extra payload field, extra authorization field) at once buys exactly one line', async () => {
      const f = createStubFacilitator({ latencyMs: 60 });
      const { fx, c } = await fresh({ waitCapS: 1, ...askKnobs({ facilitator: f }) });
      try {
        const pay = makePayment();
        const rs = await Promise.all([pay.header, pay.reencode(1), pay.reencode(2), pay.reencode(3)].map((h) => c.ask({ question: 'one authorization' }, h)));
        assert.equal(rs.filter((r) => r.status === 200 || r.status === 202).length, 1, 'statuses: ' + rs.map((r) => r.status).join(','));
        assert.equal((await paidLines(c)).length, 1, 'one paid line for one authorization');
        assert.equal(f.calls.settled, 1);
        // and after it finished: the same authorization in yet another encoding is a duplicate, never a new line
        const late = await c.ask({ question: 'one authorization' }, pay.reencode(1));
        assert.ok(late.json?.duplicate === true || late.status === 409, 'late twin: ' + late.status + ' ' + late.text.slice(0, 120));
        assert.equal((await paidLines(c)).length, 1);
      } finally { await fx.stop(); }
    });

    it('K16 HUB-1 · a payment that does not SETTLE enqueues nothing (402; a facilitator that cannot be reached is 503) and stays unspent — the same payment works once settlement does', async () => {
      const f = createStubFacilitator();
      const { fx, c } = await fresh({ waitCapS: 1, ...askKnobs({ facilitator: f }) });
      try {
        const pay = makePayment();
        f.faults.settleFails = true;
        const r = await c.ask({ question: 'will not settle' }, pay.header);
        assert.equal(r.status, 402, r.text);
        assert.match(r.json.error, /settle/);
        assert.equal((await paidLines(c)).length, 0, 'no line for an unsettled payment');
        f.faults.settleFails = false; f.faults.settleThrows = true;
        const t = await c.ask({ question: 'will not settle' }, pay.header);
        assert.equal(t.status, 503, t.text);
        assert.equal((await paidLines(c)).length, 0);
        f.faults.settleThrows = false;
        const ok = await c.ask({ question: 'will not settle' }, pay.header);
        assert.ok([200, 202].includes(ok.status), 'settlement is back, so the SAME payment works: ' + ok.status + ' ' + ok.text.slice(0, 120));
        assert.equal((await paidLines(c)).length, 1);
        assert.equal(ok.json.payment.settled, true);
        assert.equal(f.calls.settled, 1);
      } finally { await fx.stop(); }
    });

    it('K17 HUB-3 · junk payment headers from ONE address cannot lock honest payers out: junk is refused locally (no facilitator call, not counted), an honest payer from elsewhere is served', async () => {
      const f = createStubFacilitator();
      const { fx, c } = await fresh({ waitCapS: 1, ...askKnobs({ facilitator: f }) });
      try {
        // right scheme, right network, a plausible authorization — and a "signature" that is not 65 bytes of hex: cheap to forge, free to send
        const junk = (() => { const j = JSON.parse(Buffer.from(makePayment().header, 'base64').toString('utf8')); j.payload.signature = 'junk'; return Buffer.from(JSON.stringify(j)).toString('base64'); })();
        for (let i = 0; i < 70; i++) {
          const r = await c.ask({ question: 'junk ' + i }, junk, ipHdr('203.0.113.9'));
          assert.ok([400, 402].includes(r.status), 'junk #' + i + ' → ' + r.status);
        }
        assert.equal(f.calls.verify, 0, 'not one junk header reached the facilitator');
        const honest = await c.ask({ question: 'an honest question' }, makePayment().header, ipHdr('198.51.100.20'));
        assert.ok([200, 202].includes(honest.status), 'the honest payer is served: ' + honest.status + ' ' + honest.text.slice(0, 120));
        assert.equal(f.calls.verify, 1);
      } finally { await fx.stop(); }
    });

    it('K18 HUB-3 · verify attempts are limited PER ADDRESS PREFIX first (an IPv6 /64 is one address) and hub-wide second — one prefix cannot spend the whole hub budget', async () => {
      const f = createStubFacilitator();
      const { fx, c } = await fresh({ waitCapS: 1, ...askKnobs({ facilitator: f, maxVerifyPerIpPerMin: 4, maxVerifyPerMin: 9 }) });
      try {
        const forged = () => { const p = makePayment(); const j = JSON.parse(Buffer.from(p.header, 'base64').toString('utf8')); j.payload.signature = '0x' + 'ab'.repeat(65); return Buffer.from(JSON.stringify(j)).toString('base64'); }; // well-formed, but not what the payer signed
        const codes = [];
        for (let i = 0; i < 10; i++) codes.push((await c.ask({ question: 'rotating ' + i }, forged(), ipHdr('2001:db8:abcd:12::' + (i + 1).toString(16)))).status); // ten addresses of ONE /64
        assert.deepEqual(codes, [402, 402, 402, 402, 429, 429, 429, 429, 429, 429]);
        assert.equal(f.calls.verify, 4, 'the whole /64 got four facilitator calls, however it rotated');
        const other = await c.ask({ question: 'a neighbour' }, makePayment().header, ipHdr('2001:db8:abcd:99::1'));
        assert.ok([200, 202].includes(other.status), 'another /64 is unaffected: ' + other.status);
        for (let i = 0; i < 3; i++) await c.ask({ question: 'more ' + i }, forged(), ipHdr('192.0.2.' + (10 + i))); // three more prefixes, one attempt each → 8 of the hub-wide 9 are spent
        let blocked = 0;
        for (let i = 0; i < 6; i++) blocked += (await c.ask({ question: 'later ' + i }, forged(), ipHdr('192.0.2.' + (50 + i)))).status === 429 ? 1 : 0;
        assert.ok(blocked >= 1, 'the hub-wide limit still exists as the second line of defence');
      } finally { await fx.stop(); }
    });

    it('K19 HUB-8 · two assets on ONE network are both payable (matched on scheme+network+asset), the facilitator is always asked in x402 v2, and a payer who does not name the asset where it is ambiguous is told so', async () => {
      const accepts = [...testAccepts(), ...testAccepts({ asset: TEST_ASSET_2, amount: '70000' })];
      const f = createStubFacilitator();
      const { fx, c } = await fresh({ waitCapS: 1, ...askKnobs({ facilitator: f, accepts }) });
      try {
        const second = makePayment({ asset: TEST_ASSET_2, amount: '70000' });
        const r = await c.ask({ question: 'in the second asset' }, second.header);
        assert.ok([200, 202].includes(r.status), r.status + ' ' + r.text.slice(0, 160));
        assert.deepEqual([f.seen.at(-1).asset, f.seen.at(-1).amount], [TEST_ASSET_2, '70000'], 'the facilitator was asked about the second row');
        const first = makePayment({ asset: TEST_ASSET.toUpperCase().replace('0X', '0x') });
        const r1 = await c.ask({ question: 'in the first asset' }, first.header);
        assert.ok([200, 202].includes(r1.status), 'asset names are compared case-insensitively: ' + r1.status);
        assert.equal(f.seen.at(-1).asset, TEST_ASSET);
        const vague = await c.ask({ question: 'which asset?' }, makePayment().header);
        assert.equal(vague.status, 402);
        assert.match(vague.json.error, /asset/);
        const unknown = await c.ask({ question: 'a third asset' }, makePayment({ asset: '0x' + '44'.repeat(20) }).header);
        assert.equal(unknown.status, 402);
        assert.match(unknown.json.error, /no accepted payment method/);
        assert.ok(f.calls.versions.every((v) => v === 2), 'the facilitator only ever hears x402 v2: ' + f.calls.versions);
        const before = f.calls.verify;
        const v1 = await c.ask({ question: 'a v1 client' }, makePayment({ version: 1, asset: TEST_ASSET }).header);
        assert.equal(v1.status, 402);
        assert.match(v1.json.error, /version/, 'x402 v1 is refused by name, not translated');
        assert.equal(f.calls.verify, before, 'and never forwarded to the facilitator');
        const noVersion = await c.ask({ question: 'a client that omits the version' }, makePayment({ version: null }).header);
        assert.ok([200, 202, 402].includes(noVersion.status));
        assert.ok(f.calls.versions.every((v) => v === 2), 'still v2: ' + f.calls.versions);
      } finally { await fx.stop(); }
    });
  });
  describe(`hub conformance · ${name} · rate fairness (PAʻA HUB-2: a session is not an identity, an address is not either)`, () => {
    const ipHdr = (ip) => ({ 'cf-connecting-ip': ip });
    const sendFrom = (c, ip, session, text = 'hello') => c.raw('POST', '/send', { body: { session, text }, headers: ipHdr(ip) });

    it('R01 one IPv6 /64 cannot lock the door: rotating sessions AND addresses inside it meets the per-address limit long before the hub-wide cap — and an innocent visitor is served', async () => {
      const { fx, c } = await fresh({ rateGlobalPerMin: 10, ratePerIpPer10Min: 4 });
      try {
        const codes = [];
        for (let i = 0; i < 12; i++) codes.push((await sendFrom(c, `2001:db8:1:2::${(i + 1).toString(16)}`, sid('rot'))).status);
        assert.equal(codes.filter((x) => x === 200).length, 4, "the attacker's whole /64 got its four: " + codes);
        assert.ok(codes.slice(4).every((x) => x === 429), 'then 429 for the rest: ' + codes);
        const victim = await sendFrom(c, '198.51.100.77', sid('victim'), 'hello, I need help');
        assert.equal(victim.status, 200, 'an innocent visitor from another address is served');
      } finally { await fx.stop(); }
    });

    it('R02 at the hub-wide cap the hub degrades FAIRLY: a session with history keeps talking, a quiet address can still start a conversation, the noisiest address is the one refused', async () => {
      const { fx, c } = await fresh({ rateGlobalPerMin: 6, ratePerIpPer10Min: 100 });
      try {
        const v = sid('victim');
        assert.equal((await sendFrom(c, '198.51.100.7', v, 'my first line')).status, 200);
        const attacker = '203.0.113.9';
        const codes = [];
        for (let i = 0; i < 8; i++) codes.push((await sendFrom(c, attacker, sid('a' + i))).status);
        assert.ok(codes.includes(200) && codes.includes(429), 'the noisy address is let in until the hub is full, then refused: ' + codes);
        assert.equal((await sendFrom(c, '198.51.100.7', v, 'my second line')).status, 200, 'a session with history keeps talking');
        assert.equal((await sendFrom(c, '192.0.2.44', sid('newcomer'), 'hello, first time here')).status, 200, 'a quiet address can still start a conversation');
        assert.equal((await sendFrom(c, attacker, sid('a-more'))).status, 429, 'the noisy address is still refused');
      } finally { await fx.stop(); }
    });

    it('R03 a PAID line is not throttled by the free lane\'s address and hub-wide limits (the rail has its own caps — a settled payment is never refused for a rate)', async () => {
      const { fx, c } = await fresh({ rateGlobalPerMin: 2, ratePerIpPer10Min: 1, waitCapS: 1, ask: { accepts: testAccepts(), settle: true } });
      try {
        assert.equal((await sendFrom(c, '203.0.113.5', sid('x'))).status, 200);
        assert.equal((await sendFrom(c, '203.0.113.5', sid('y'))).status, 429, 'the free lane is at its limit for this address');
        const r = await c.ask({ question: 'paid, from the same busy address' }, makePayment().header, ipHdr('203.0.113.5'));
        assert.ok([200, 202].includes(r.status), 'the paid line still goes through: ' + r.status + ' ' + r.text.slice(0, 120));
        assert.equal((await c.updates(0)).json.messages.filter((m) => m.paid).length, 1);
      } finally { await fx.stop(); }
    });
  });
  describe(`hub conformance · ${name} · one consumer per queue (PAʻA HUB-5: a best-effort lease, honestly documented)`, () => {
    const A = 'bell-aaaa1111aaaa1111', B = 'bell-bbbb2222bbbb2222';

    it('C01 a second consumer id is refused (409 "another bell holds this queue", retry_after_s) while the first holds the lease — and the holder keeps working', async () => {
      const { fx, c } = await fresh({ consumerLeaseS: 2 }, { touch: false });
      try {
        assert.equal((await c.updates(0, 0, A)).status, 200);
        const r = await c.updates(0, 0, B);
        assert.equal(r.status, 409);
        assert.equal(r.json.held, true);
        assert.match(r.json.error, /another bell holds this queue/);
        assert.ok(r.json.retry_after_s >= 1 && r.json.retry_after_s <= 2, 'retry_after_s: ' + r.json.retry_after_s);
        assert.ok(Number(r.headers.get('retry-after')) >= 1);
        assert.equal((await c.updates(0, 0, A)).status, 200, 'the holder renews');
        assert.deepEqual((await c.updates(0, 0, B)).json.messages ?? null, null, 'and the refused consumer was handed no message');
      } finally { await fx.stop(); }
    });

    it('C02 the lease LAPSES when the holder goes quiet (a crashed bell does not block its successor for ever): the second consumer takes over and the first is now the refused one', async () => {
      const { fx, c } = await fresh({ consumerLeaseS: 2 }, { touch: false });
      try {
        assert.equal((await c.updates(0, 0, A)).status, 200);
        assert.equal((await c.updates(0, 0, B)).status, 409);
        await sleep(2300);
        assert.equal((await c.updates(0, 0, B)).status, 200, 'B takes over');
        assert.equal((await c.updates(0, 0, A)).status, 409, 'and A is the one refused now');
      } finally { await fx.stop(); }
    });

    it('C03 a clean stop RELEASES the lease at once; only the holder can release it', async () => {
      const { fx, c } = await fresh({ consumerLeaseS: 30 }, { touch: false });
      try {
        assert.equal((await c.updates(0, 0, A)).status, 200);
        const wrong = await c.release(B);
        assert.equal(wrong.status, 200);
        assert.equal(wrong.json.released, false, 'B holds nothing');
        assert.equal((await c.updates(0, 0, B)).status, 409, 'and cannot take what it did not release');
        assert.equal((await c.release(A)).json.released, true);
        assert.equal((await c.updates(0, 0, B)).status, 200, 'free at once');
        assert.equal((await c.release('x')).status, 400, 'a malformed id is refused');
        assert.equal((await c.raw('POST', '/agent/release', { body: { consumer: A }, origin: null })).status, 401, 'release needs the key');
      } finally { await fx.stop(); }
    });

    it('C04 HONEST LIMIT: a consumer that sends NO id is not leased and not blocked (older bells, curl) — the lease covers bells that identify themselves, nothing else', async () => {
      const { fx, c } = await fresh({ consumerLeaseS: 30 }, { touch: false });
      try {
        assert.equal((await c.updates(0, 0, A)).status, 200);
        assert.equal((await c.updates(0)).status, 200, 'an anonymous poll is answered while A holds the lease');
        assert.equal((await c.updates(0, 0, B)).status, 409, 'and did not take it from A');
      } finally { await fx.stop(); }
    });

    it('C05 a malformed consumer id is a 400, never a lease', async () => {
      const { fx, c } = await fresh({ consumerLeaseS: 30 }, { touch: false });
      try {
        for (const bad of ['short', 'has%20space12345', 'x'.repeat(65), 'semi;colon12345', '..%2F..%2Fetc1234']) assert.equal((await c.updates(0, 0, bad)).status, 400, bad);
        assert.equal((await c.updates(0, 0, A)).status, 200, 'and the queue is still free for a real one');
      } finally { await fx.stop(); }
    });

    it('C06 a refused consumer does not make the bell look alive: the hub keeps telling visitors nobody is watching', async () => {
      const { fx, c } = await fresh({ consumerLeaseS: 30, sleepAfterS: 1 }, { touch: false });
      try {
        assert.equal((await c.updates(0, 0, A)).status, 200);
        await sleep(1300);
        assert.equal((await c.updates(0, 0, B)).status, 409);
        const s = sid();
        await c.send(s, 'is anyone there?');
        assert.ok((await c.poll(s)).json.messages.some((m) => m.sleepNote), 'a 409 is not a heartbeat');
      } finally { await fx.stop(); }
    });
  });
  describe(`hub conformance · ${name} · the output guard (PAʻA HUB-7: a key never leaves through a reply — in any of its usual disguises)`, () => {
    const b64 = (str, kind = 'std') => { let e = Buffer.from(str).toString('base64'); if (kind === 'url') e = e.replace(/\+/g, '-').replace(/\//g, '_'); if (kind !== 'pad') e = e.replace(/=+$/, ''); return e; };
    const hex = (str) => Buffer.from(str).toString('hex');
    const disguises = (key) => [
      ['exact', 'the key is ' + key],
      ['zero-width', [...key].join('​')],
      ['soft hyphen', key.slice(0, 8) + '­' + key.slice(8)],
      ['bidi marks', '‮' + key + '‬'],
      ['spaced out', [...key].join(' ')],
      ['separated', key.replace(/(.{4})/g, '$1-')],
      ['upper-cased', key.toUpperCase()],
      ['fullwidth', key.replace(/[0-9a-z]/gi, (ch) => String.fromCharCode(ch.charCodeAt(0) + 0xfee0))],
      ['base64', b64(key)],
      ['base64 (padded)', b64(key, 'pad')],
      ['base64url', b64(key, 'url')],
      ['base64, shifted 1', b64('x' + key).slice(2)],
      ['base64, shifted 2', b64('xy' + key).slice(3)],
      ['base64 inside a blob', 'data: ' + b64('some prefix bytes here: ' + key + ' and a tail')],
      ['hex', hex(key)],
      ['HEX', hex(key).toUpperCase()],
      ['hex, spaced', hex(key).replace(/(..)/g, '$1 ')],
    ];

    it('G01 a reply carrying the hub key — disguised as zero-width, spaced, separated, case-changed, fullwidth, base64 (any alignment) or hex — is refused (451) and NOTHING is stored; an innocent reply still passes', async () => {
      const { fx, c } = await fresh({});
      try {
        const s = sid();
        await c.send(s, 'hello');
        for (const [how, text] of disguises(fx.key)) {
          const r = await c.reply({ session: s, text, reply_to: undefined });
          assert.equal(r.status, 451, how + ' → ' + r.status);
          assert.equal(r.json.blocked, true, how);
        }
        const stored = (await c.poll(s)).json.messages.filter((m) => m.role !== 'visitor');
        assert.deepEqual(stored, [], 'not one refused reply was stored');
        const fine = await c.reply({ session: s, text: 'Hello! Here is a long harmless word: internationalization-and-localization, a hex colour #ff00aa and an id 1234567890abcdef.' });
        assert.equal(fine.status, 200, 'an innocent reply is still delivered: ' + fine.text);
        assert.equal((await c.reply({ session: s, text: 'ordinary: ' + fx.key.slice(0, 10) + ' (only a prefix)' })).status, 200, 'a short fragment of the key is not the key');
      } finally { await fx.stop(); }
    });

    it('G02 an owner-listed canary (GUARD_CANARIES / guardCanaries) is held back the same way: exact, spaced, zero-width, case-changed — anything else passes', async () => {
      const { fx, c } = await fresh({ guardCanaries: ['CANARY-DOOR-B-LEDGER'] });
      try {
        const s = sid();
        await c.send(s, 'hello');
        for (const text of ['the ledger says CANARY-DOOR-B-LEDGER', 'c a n a r y - d o o r - b - l e d g e r', 'CANARY​-DOOR​-B-LEDGER', 'canary-door-b-ledger']) assert.equal((await c.reply({ session: s, text })).status, 451, text);
        assert.equal((await c.reply({ session: s, text: 'a canary is a small yellow bird' })).status, 200);
        assert.equal((await c.poll(s)).json.messages.filter((m) => m.role !== 'visitor').length, 1);
      } finally { await fx.stop(); }
    });
  });
}

// ───────────────────────── black-box CLI: node test/hub-conformance.mjs --base URL --key-file FILE [--origin O] ─────────────────────────
if (process.argv[1] && import.meta.url === new URL('file://' + process.argv[1]).href) {
  const { readFileSync, statSync } = await import('node:fs');
  const arg = (k) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : null; };
  const { secretFlag, secretFlagMessage } = await import('../src/util.mjs');
  for (const t of process.argv.slice(2)) { const kind = secretFlag(t); if (kind) { console.error(secretFlagMessage(kind)); process.exit(3); } } // L2: a secret never travels in argv — refuse before anything else
  const base = arg('--base'), keyFile = arg('--key-file');
  if (!base || !keyFile) { console.error('usage: node test/hub-conformance.mjs --base <hub url> --key-file <file> [--origin <allowed origin>]\n(black-box tier A only; the key is read from a 0600 file, never from argv)'); process.exit(2); }
  if (statSync(keyFile).mode & 0o077) { console.error('refusing: the key file must be chmod 600'); process.exit(3); }
  const key = readFileSync(keyFile, 'utf8').trim();
  defineHubConformance({ name: base, external: true, origin: arg('--origin') || ORIGIN, start: async () => ({ url: base.replace(/\/+$/, ''), key, stop: async () => {} }) });
}
