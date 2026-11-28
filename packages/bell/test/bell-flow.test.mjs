// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// The bell loop end to end: visitor → hub-local → bell → (mock) Reserve → hub-local → visitor. Real HTTP on loopback, synthetic agents.
import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { makeRig, sleep, until } from './rig.mjs';
import { MockReserveError } from './mock-reserve.mjs';

const sha = (s) => createHash('sha256').update(s).digest('hex');
let rig;
afterEach(async () => { await rig?.cleanup(); rig = null; });

describe('bell · the happy path (agent resting → wake → answer → rest)', () => {
  it('F01 a visitor rings a resting agent: typing, ONE hold-note ("waking"), a wake request with the right shape, ONE answer, then touch', async () => {
    rig = await makeRig();
    const { bell, done } = rig.runBell();
    const v = rig.visitor();
    const sent = await v.send('Who are you?');
    const ans = await v.answer(sent.json.seq);
    assert.ok(ans, 'an answer arrived');
    assert.match(ans.text, /machine/i);
    assert.equal(ans.role, 'agent');
    assert.equal(ans.agent_slug, 'aria');
    assert.equal(ans.name, 'Aria 🌺');
    assert.equal(ans.machine, true);
    assert.equal(ans.reply_to, sent.json.seq);
    const lines = await v.agentLines();
    const holds = lines.filter((m) => m.holdNote);
    assert.equal(holds.length, 1, 'exactly one hold-note');
    assert.equal(holds[0].state, 'waking');
    assert.equal(holds[0].text, '🛕 Aria is waking — one moment');
    assert.equal(lines.filter((m) => !m.holdNote && !m.sleepNote && !m.throttleNote).length, 1, 'exactly one answer');
    assert.ok(holds[0].seq < ans.seq, 'the hold-note came first');
    // the wake request: spec §4, exactly these fields, no visitor text anywhere
    assert.equal(rig.reserve.wakeRequests.length, 1);
    const w = rig.reserve.wakeRequests[0];
    assert.deepEqual(Object.keys(w).sort(), ['agent', 'budget', 'door', 'face', 'from', 'hydrate', 'id', 'message_ref', 'paid', 'project', 'session_ref', 'spec', 'ts']);
    assert.equal(w.spec, 'ohana-wake/0.1');
    assert.match(w.id, /^[0-9a-f]{16}$/);
    assert.match(w.ts, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/);
    assert.deepEqual(w.from, { kind: 'bell', id: 'bell-main' });
    assert.equal(w.agent, 'aria');
    assert.equal(w.door, 'a.example');
    assert.equal(w.project, 'project:a.example');
    assert.equal(w.hydrate, 'project');
    assert.equal(w.session_ref, sha(v.session));
    assert.equal(w.message_ref, sha('Who are you?'));
    assert.deepEqual(w.budget, { max_turns: 6, max_ms: 5000, max_cost_cents: 50 });
    assert.equal(w.paid, null);
    assert.ok(!JSON.stringify(w).includes('Who are you'), 'a wake request never carries visitor content');
    assert.equal(rig.reserve.state('aria'), 'active');
    assert.deepEqual(rig.reserve.hydratedDoors('aria'), ['a.example'], 'core + THIS door only');
    assert.ok(rig.reserve.count('touch') >= 2, 'the idle timer was touched');
    // the visitor-facing flags the frames chat piece relies on
    const p = (await v.poll(0)).json;
    assert.equal(p.pending, 0);
    bell.stop();
    assert.deepEqual(await done, { stopped: 'stop' });
  });

  it('F02 a warm agent: no hold-note, no second wake; a different session shares the warm agent', async () => {
    rig = await makeRig();
    const { bell, done } = rig.runBell();
    const a = rig.visitor(), b = rig.visitor();
    const s1 = await a.send('who are you');
    await a.answer(s1.json.seq);
    const wakes = rig.reserve.count('wake');
    const s2 = await a.send('and what is your colour?');
    const r2 = await a.answer(s2.json.seq);
    assert.match(r2.text, /plum/);
    const s3 = await b.send('hours please');
    const r3 = await b.answer(s3.json.seq);
    assert.match(r3.text, /nine to five/);
    assert.equal(rig.reserve.count('wake'), wakes, 'warm for this door: the Reserve was not asked to wake again');
    assert.equal((await b.agentLines()).filter((m) => m.holdNote).length, 0, 'no hold-note for an awake agent');
    bell.stop(); await done;
  });

  it('F03 once(): one poll round, every message finished, the Reserve ticked, the beacon pushed, the lock released — then it exits', async () => {
    rig = await makeRig();
    const v = rig.visitor();
    const sent = await v.send('who are you');
    const bell = rig.makeBell();
    const r = await bell.once();
    assert.equal(r.hubs, 1);
    assert.equal(r.messages, 1);
    const ans = await v.answer(sent.json.seq, 500);
    assert.ok(ans, 'answered inside once()');
    assert.ok(rig.reserve.count('tick') >= 1);
    assert.equal(bell.finished, true);
    const b = await (await fetch(rig.hub.url + '/beacon')).json();
    assert.equal(b.agents.find((a) => a.face === 'aria')?.state, 'awake');
    assert.ok(rig.hub.stats.agentPollsInFlight === 0);
    // a second once() finds nothing new and answers nothing twice
    const again = await rig.makeBell().once();
    assert.equal(again.messages, 0);
    assert.equal((await v.agentLines()).filter((m) => !m.holdNote && !m.sleepNote && !m.throttleNote).length, 1, 'one answer, never two');
  });

  it('F04 an idle agent is rested by the Reserve\'s own tick (the bell calls tick, the bell never decides) and the next ring wakes it again', async () => {
    rig = await makeRig({ mock: { idleMs: 150 } });
    const { bell, done } = rig.runBell();
    const v = rig.visitor();
    const s1 = await v.send('who are you');
    await v.answer(s1.json.seq);
    await until(() => rig.reserve.state('aria') === 'resting', 4000, 25, 'the agent to rest');
    assert.deepEqual(rig.reserve.hydratedDoors('aria'), []);
    const s2 = await v.send('who are you, again?');
    const r2 = await v.answer(s2.json.seq);
    assert.ok(r2);
    assert.equal(rig.reserve.count('wake'), 2, 'woken a second time');
    assert.equal((await v.agentLines()).filter((m) => m.holdNote).length, 2, 'one hold-note per wake');
    assert.equal(rig.reserve.stats.restores, 2);
    bell.stop(); await done;
  });
});

describe('bell · hold-note, typing and the single soft-ack', () => {
  it('F05 exactly ONE soft-ack per slow message, typing kept alive meanwhile, and no soft-ack for a quick one', async () => {
    rig = await makeRig({ hubCfg: { soft_ack_ms: 300 }, mock: { askMs: 1400 } });
    const { bell, done } = rig.runBell();
    const v = rig.visitor();
    const sent = await v.send('a slow question');
    const ans = await v.answer(sent.json.seq, 6000);
    assert.ok(ans);
    const soft = (await v.agentLines()).filter((m) => m.state === 'working');
    assert.equal(soft.length, 1, 'exactly one soft-ack');
    assert.equal(soft[0].holdNote, true);
    assert.equal(soft[0].reply_to, sent.json.seq);
    assert.ok(soft[0].seq < ans.seq);
    // quick one: the answer beats the timer
    rig.reserve.delay('ask', 5);
    const s2 = await v.send('a quick question');
    await v.answer(s2.json.seq);
    await sleep(300);
    assert.equal((await v.agentLines()).filter((m) => m.state === 'working').length, 1, 'still just the first one');
    bell.stop(); await done;
  });

  it('F06 typing is on while the agent works and off when the answer lands', async () => {
    rig = await makeRig({ mock: { askMs: 500 } });
    const { bell, done } = rig.runBell();
    const v = rig.visitor();
    const sent = await v.send('slow');
    await until(async () => (await v.poll(0)).json.typing, 3000, 20, 'typing to appear');
    const ans = await v.answer(sent.json.seq);
    assert.ok(ans);
    assert.equal((await v.poll(0)).json.typing, false);
    bell.stop(); await done;
  });

  it('F06b a late typing beat can never switch "typing" back on after the answer (beats every 5 ms, twenty answers)', async () => {
    rig = await makeRig({ cfg: { typing_refresh_ms: 10, limits: { wakes_per_hour: 30, messages_per_session_per_min: 600 } }, mock: { askMs: 60 } });
    const { bell, done } = rig.runBell();
    for (let i = 0; i < 20; i++) {
      const v = rig.visitor();
      const sent = await v.send('who are you ' + i);
      assert.ok(await v.answer(sent.json.seq), 'answer ' + i);
      await sleep(80);
      assert.equal((await v.poll(0)).json.typing, false, 'typing is off after the answer ' + i);
    }
    bell.stop(); await done;
  });

  it('F07 a hold-note is posted once per wake episode, not once per message (three rings while it wakes = one note)', async () => {
    rig = await makeRig({ mock: { wakeMs: 400 } });
    const { bell, done } = rig.runBell();
    const v = rig.visitor();
    const a = await v.send('one');
    await v.send('two');
    await v.send('three');
    await until(async () => (await v.agentLines()).filter((m) => !m.holdNote).length >= 3, 8000, 50, 'three answers');
    const holds = (await v.agentLines()).filter((m) => m.holdNote && m.state === 'waking');
    assert.equal(holds.length, 1);
    assert.ok(a.json.seq > 0);
    bell.stop(); await done;
  });

  it('F08 the bell says only fixed sentences of its own: no visitor word ever appears in a hold-note, soft-ack or refusal', async () => {
    rig = await makeRig({ hubCfg: { soft_ack_ms: 100 }, mock: { askMs: 400 }, cfg: { limits: { wakes_per_hour: 30, messages_per_session_per_min: 2 } } });
    const { bell, done } = rig.runBell();
    const v = rig.visitor();
    const word = 'zzqxjvk-unique-visitor-word';
    for (let i = 0; i < 3; i++) await v.send(`${word} ${i} please`);
    await until(async () => (await v.agentLines()).some((m) => m.throttleNote), 6000, 50, 'a refusal');
    await sleep(900);
    const notes = (await v.agentLines()).filter((m) => m.holdNote || m.sleepNote || m.throttleNote);
    assert.ok(notes.length >= 2);
    for (const n of notes) assert.ok(!n.text.includes(word), 'note: ' + n.text);
    bell.stop(); await done;
  });
});

describe('bell · when the Reserve says no (deterministic refusals, never a stack trace)', () => {
  const refusalCase = (name, setup, expectText, expectState = 'throttleNote') => it(name, async () => {
    rig = await makeRig();
    setup(rig.reserve);
    const { bell, done } = rig.runBell();
    const v = rig.visitor();
    const sent = await v.send('who are you');
    const note = await until(async () => (await v.agentLines()).find((m) => m[expectState] && m.reply_to === sent.json.seq && !m.holdNote), 6000, 50, 'a refusal note');
    assert.match(note.text, expectText);
    assert.ok(!/at .*\.mjs|Error:|ReserveError/.test(note.text));
    assert.equal(rig.reserve.count('ask'), 0, 'no model call for a refused wake');
    assert.equal((await v.poll(0)).json.messages.filter((m) => m.role === 'agent' && !m.holdNote && !m.sleepNote && !m.throttleNote).length, 0, 'a refusal is a note, not an answer');
    bell.stop(); await done;
  });

  refusalCase('F09 quarantined → "paused for care" (a terminal note)', (r) => r.set('aria', 'quarantined'), /paused for care/, 'sleepNote');
  refusalCase('F10 retired → "has retired"', (r) => r.set('aria', 'retired'), /retired/, 'sleepNote');
  refusalCase('F11 the Reserve refuses the door → "no agent is attached to this door"', (r) => r.failNext('wake', new MockReserveError('door_not_allowed')), /No agent is attached/);
  refusalCase('F12 the Reserve rate-limits wakes → a polite "try later"', (r) => r.failNext('wake', new MockReserveError('rate_limited')), /many wake-ups/);
  refusalCase('F13 an unknown failure → a generic apology, and only the CODE is logged (never the message)', (r) => r.failNext('wake', Object.assign(new Error('SECRET-DETAIL-do-not-log'), { code: 'weird_failure' })), /Something went wrong/);

  it('F14 an agent the Reserve does not know → "no agent is attached" (state() throws)', async () => {
    rig = await makeRig({ hubCfg: { default: 'ghost' } });
    const { bell, done } = rig.runBell();
    const v = rig.visitor();
    const sent = await v.send('hello?');
    const note = await until(async () => (await v.agentLines()).find((m) => m.throttleNote), 6000, 50, 'refusal');
    assert.match(note.text, /No agent is attached/);
    assert.equal(rig.reserve.count('wake') + rig.reserve.count('ask'), 0);
    assert.ok(sent.json.seq);
    assert.ok(!rig.logs.join('\n').includes('SECRET-DETAIL'));
    bell.stop(); await done;
  });

  it('F15 the agent rested between wake and ask (not_active): the bell wakes once more and asks again', async () => {
    rig = await makeRig();
    const { bell, done } = rig.runBell();
    rig.reserve.failNext('ask', new MockReserveError('not_active'));
    const v = rig.visitor();
    const sent = await v.send('who are you');
    const ans = await v.answer(sent.json.seq);
    assert.ok(ans);
    assert.equal(rig.reserve.count('ask'), 2);
    bell.stop(); await done;
  });

  it('F16 a rest in progress is waited out, then the agent is woken (never interrupted)', async () => {
    rig = await makeRig();
    rig.reserve.set('aria', 'preparing_rest');
    setTimeout(() => rig.reserve.set('aria', 'resting'), 400);
    const { bell, done } = rig.runBell();
    const v = rig.visitor();
    const sent = await v.send('who are you');
    const ans = await v.answer(sent.json.seq);
    assert.ok(ans, 'answered after the rest finished');
    assert.equal(rig.reserve.count('wake'), 1);
    bell.stop(); await done;
  });

  it('F17 wake() says "resting_in_progress" in a race: the bell retries instead of refusing', async () => {
    rig = await makeRig();
    rig.reserve.failNext('wake', new MockReserveError('resting_in_progress'));
    const { bell, done } = rig.runBell();
    const v = rig.visitor();
    const sent = await v.send('who are you');
    assert.ok(await v.answer(sent.json.seq));
    assert.equal(rig.reserve.count('wake'), 2);
    bell.stop(); await done;
  });
});

describe('bell · the hub misbehaves (the bell never crashes, never double-answers)', () => {
  it('F18 the hub is down: the bell backs off and carries on when it returns; nothing is answered twice', async () => {
    rig = await makeRig();
    let down = true;
    const real = globalThis.fetch;
    const flaky = (u, init) => (down && String(u?.href ?? u).startsWith(rig.hub.url) ? Promise.reject(new TypeError('fetch failed')) : real(u, init));
    const { bell, done } = rig.runBell({}, { fetch: flaky });
    const v = rig.visitor();
    const sent = await v.send('who are you');
    await sleep(500);
    assert.equal(rig.reserve.count('wake'), 0, 'nothing happened while the hub was unreachable');
    down = false;
    assert.ok(await v.answer(sent.json.seq));
    assert.ok(rig.logs.some((l) => l.includes('"ev":"poll_error"')));
    assert.ok(!rig.logs.join('\n').includes(rig.key));
    const lines = await v.agentLines();
    assert.equal(lines.filter((m) => !m.holdNote && !m.sleepNote && !m.throttleNote).length, 1, 'one answer');
    assert.ok(lines.some((m) => m.sleepNote), 'while nobody was watching the bell, the HUB told the visitor so, honestly');
    bell.stop(); await done;
  });

  it('F19 a reply that cannot be posted (hub 503) is retried later and lands exactly once', async () => {
    rig = await makeRig();
    let failures = 0;
    const real = globalThis.fetch;
    const flaky = (u, init) => {
      const s = String(u?.href ?? u);
      if (s.includes('/agent/reply') && init?.body && !String(init.body).includes('"state"') && failures < 3) { failures++; return Promise.resolve(new Response('{"error":"down"}', { status: 503, headers: { 'content-type': 'application/json' } })); }
      return real(u, init);
    };
    const { bell, done } = rig.runBell({}, { fetch: flaky });
    const v = rig.visitor();
    const sent = await v.send('who are you');
    const ans = await v.answer(sent.json.seq, 15000);
    assert.ok(ans, 'the answer landed after the retries');
    assert.equal((await v.agentLines()).filter((m) => !m.holdNote && !m.sleepNote).length, 1);
    assert.equal(rig.reserve.count('ask'), 1, 'the model was asked once; only the post was retried');
    bell.stop(); await done;
  });

  it('F20 every agent-side call carries the custom User-Agent and the Bearer key — only to the hub; redirects are refused', async () => {
    rig = await makeRig();
    const seen = [];
    const real = globalThis.fetch;
    const spy = (u, init) => { seen.push({ url: String(u?.href ?? u), init }); return real(u, init); };
    const { bell, done } = rig.runBell({ user_agent: 'ohana-bell-test/1.0 (+https://example.org)' }, { fetch: spy });
    const v = rig.visitor();
    await v.answer((await v.send('who are you')).json.seq);
    bell.stop(); await done;
    assert.ok(seen.length >= 4);
    for (const { url, init } of seen) {
      assert.ok(url.startsWith(rig.hub.url + '/agent/'), url);
      assert.equal(init.headers['user-agent'], 'ohana-bell-test/1.0 (+https://example.org)');
      assert.equal(init.headers.authorization, 'Bearer ' + rig.key);
      assert.equal(init.redirect, 'error');
    }
    assert.ok(!url_has_key(seen), 'the key is never in a URL');
  });
});

const url_has_key = (seen) => seen.some(({ url }) => /key|token|bearer/i.test(new URL(url).search));
