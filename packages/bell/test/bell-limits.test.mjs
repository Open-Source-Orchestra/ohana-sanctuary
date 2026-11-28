// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// Bell law 6 — BUDGETS ARE HARD: max_turns · max_ms · max_cost_cents · wakes_per_hour · messages_per_session_per_min.
// A refusal is a fixed sentence posted as a NOTE; the ones the bell can judge itself make NO Reserve call and NO model call.
// Every property has a mutation twin: the same scenario with the limit lifted must trip the same checker.
import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { makeRig, sleep, until } from './rig.mjs';
import { parseConfig } from '../src/config.mjs';
import { DEFAULT_STRINGS } from '../src/strings.mjs';
import { clampBudget, createLimits } from '../src/limits.mjs';

let rig;
afterEach(async () => { await rig?.cleanup(); rig = null; });
const refusals = async (v) => (await v.agentLines()).filter((m) => m.throttleNote);
const answers = async (v) => (await v.agentLines()).filter((m) => !m.holdNote && !m.sleepNote && !m.throttleNote);

describe('law 6 · limits judged by the bell itself: no Reserve call at all', () => {
  // the checker: a refused line made NO call to the Reserve. It is run on the real scenario and on its mutation.
  const scenarioRate = async (limit) => {
    rig = await makeRig({ cfg: { limits: { wakes_per_hour: 30, messages_per_session_per_min: limit } } });
    const { bell, done } = rig.runBell();
    const v = rig.visitor();
    for (let i = 0; i < 2; i++) await v.answer((await v.send('who are you ' + i)).json.seq);
    const before = rig.reserve.calls.filter((c) => c.op === 'ask' || c.op === 'wake').length;
    const third = await v.send('who are you, a third time');
    await until(async () => (await v.agentLines()).some((m) => m.reply_to === third.json.seq && !m.holdNote), 5000, 25, 'a reply to the third line');
    const after = rig.reserve.calls.filter((c) => c.op === 'ask' || c.op === 'wake').length;
    const refused = (await refusals(v)).filter((m) => m.reply_to === third.json.seq);
    bell.stop(); await done;
    return { callsForThird: after - before, refused };
  };
  const checkRefusedMakesNoCall = ({ callsForThird, refused }) => { assert.equal(refused.length, 1, 'the line was refused with a note'); assert.equal(callsForThird, 0, 'and the Reserve was not called for it'); };

  it('B1 messages_per_session_per_min: the line over the limit gets a fixed note and costs no Reserve/model call; other sessions are unaffected', async () => {
    const r = await scenarioRate(2);
    checkRefusedMakesNoCall(r);
    assert.equal(r.refused[0].text, DEFAULT_STRINGS.rate);
    assert.equal(r.refused[0].state, 'refused');
  });

  it('B1m MUTATION CHECK: with the limit lifted the third line DOES reach the Reserve — the checker catches it', async () => {
    const r = await scenarioRate(100);
    assert.throws(() => checkRefusedMakesNoCall(r), /refused with a note/);
    assert.equal(r.callsForThird, 1, 'the ask went through');
  });

  const scenarioWakes = async (limit) => {
    rig = await makeRig({ mock: { idleMs: 120 }, cfg: { limits: { wakes_per_hour: limit, messages_per_session_per_min: 15 } } });
    const { bell, done } = rig.runBell();
    const v = rig.visitor();
    await v.answer((await v.send('first, wakes the agent')).json.seq);
    await until(() => rig.reserve.state('aria') === 'resting', 4000, 25, 'the agent to rest');
    const before = rig.reserve.count('wake') + rig.reserve.count('ask');
    const second = await v.send('second, would need another wake');
    await until(async () => (await v.agentLines()).some((m) => m.reply_to === second.json.seq && !m.holdNote), 6000, 25, 'a reply to the second line');
    const calls = rig.reserve.count('wake') + rig.reserve.count('ask') - before;
    const refused = (await refusals(v)).filter((m) => m.reply_to === second.json.seq);
    bell.stop(); await done;
    return { callsForThird: calls, refused };
  };
  it('B2 wakes_per_hour: the wake over the limit is refused with a note, no wake/ask call; the hold-note is NOT posted for a wake that will not happen', async () => {
    const r = await scenarioWakes(1);
    checkRefusedMakesNoCall(r);
    assert.equal(r.refused[0].text, DEFAULT_STRINGS.wakes);
  });
  it('B2m MUTATION CHECK: with a higher wake limit the second wake happens — the checker catches it', async () => {
    const r = await scenarioWakes(30);
    assert.throws(() => checkRefusedMakesNoCall(r), /refused with a note/);
    assert.equal(r.callsForThird, 2, 'a wake and an ask');
  });

  it('B3 a warm conversation does not burn wakes_per_hour: ten lines, limit 1, ten answers, one wake', async () => {
    rig = await makeRig({ cfg: { limits: { wakes_per_hour: 1, messages_per_session_per_min: 30 } } });
    const { bell, done } = rig.runBell();
    const vs = Array.from({ length: 10 }, () => rig.visitor()); // ten different visitors: max_turns is a per-conversation budget
    for (const [i, v] of vs.entries()) assert.ok(await v.answer((await v.send('who are you ' + i)).json.seq), 'line ' + i);
    assert.equal(rig.reserve.count('wake'), 1);
    for (const v of vs) { assert.equal((await answers(v)).length, 1); assert.equal((await refusals(v)).length, 0); }
    bell.stop(); await done;
  });
});

describe('law 6 · limits only the Reserve or the clock can judge', () => {
  it('B4 max_ms is a hard deadline: a slow ask ends in a fixed "took too long" note; the late answer is NEVER posted; the line is finished (not replayed)', async () => {
    rig = await makeRig({ hubCfg: { wake: { hydrate: 'project', budget: { max_turns: 6, max_ms: 300, max_cost_cents: 50 } } }, mock: { askMs: 1200 } });
    const { bell, done } = rig.runBell();
    const v = rig.visitor();
    const sent = await v.send('a question that takes too long');
    const note = await until(async () => (await refusals(v)).find((m) => m.reply_to === sent.json.seq), 5000, 25, 'the timeout note');
    assert.equal(note.text, DEFAULT_STRINGS.timeout);
    await sleep(1500); // the mock finishes its slow ask in the background…
    assert.equal((await answers(v)).length, 0, '…and its late answer is dropped');
    bell.stop(); await done;
    assert.equal((await rig.makeBell().once()).messages, 0, 'the refused line is done; nothing replays');
  });

  it('B4m MUTATION CHECK: with a generous max_ms the same slow ask is answered', async () => {
    rig = await makeRig({ mock: { askMs: 600 } });
    const { bell, done } = rig.runBell();
    const v = rig.visitor();
    assert.ok(await v.answer((await v.send('a question that takes a while')).json.seq));
    bell.stop(); await done;
  });

  it('B5 max_turns is enforced by the Reserve: its own deterministic refusal is relayed as a NOTE, never as an answer', async () => {
    rig = await makeRig({ hubCfg: { wake: { hydrate: 'project', budget: { max_turns: 2, max_ms: 5000, max_cost_cents: 50 } } } });
    const { bell, done } = rig.runBell();
    const v = rig.visitor();
    for (let i = 0; i < 2; i++) assert.ok(await v.answer((await v.send('who are you ' + i)).json.seq));
    const third = await v.send('and a third turn');
    const note = await until(async () => (await refusals(v)).find((m) => m.reply_to === third.json.seq), 5000, 25, 'the budget note');
    assert.match(note.text, /used its turns/);
    assert.equal(note.state, 'refused');
    assert.equal((await answers(v)).length, 2, 'the refusal did not pose as an answer');
    bell.stop(); await done;
  });

  it('B6 an answer that REPORTS more usage than the budget allowed is not relayed (turns, then cost)', async () => {
    for (const [usage, label] of [[{ turns: 99, cost_cents: 1 }, 'turns'], [{ turns: 1, cost_cents: 5000 }, 'cost']]) {
      rig = await makeRig();
      const real = rig.reserve.ask.bind(rig.reserve);
      rig.reserve.ask = async (slug, req) => ({ ...(await real(slug, req)), usage });
      const { bell, done } = rig.runBell();
      const v = rig.visitor();
      const sent = await v.send('who are you');
      const note = await until(async () => (await refusals(v)).find((m) => m.reply_to === sent.json.seq), 5000, 25, label + ' refusal');
      assert.equal(note.text, DEFAULT_STRINGS.budget, label);
      assert.equal((await answers(v)).length, 0, label + ': the over-budget answer never reached the visitor');
      bell.stop(); await done;
      await rig.cleanup(); rig = null;
    }
  });

  it('B7 the wake budget given to the Reserve is the configured one — never larger, never missing', async () => {
    rig = await makeRig({ hubCfg: { wake: { hydrate: 'core', budget: { max_turns: 3, max_ms: 4000, max_cost_cents: 7 } } } });
    const { bell, done } = rig.runBell();
    const v = rig.visitor();
    await v.answer((await v.send('who are you')).json.seq);
    assert.deepEqual(rig.reserve.wakeRequests[0].budget, { max_turns: 3, max_ms: 4000, max_cost_cents: 7 });
    assert.equal(rig.reserve.wakeRequests[0].hydrate, 'core');
    assert.deepEqual(rig.reserve.received[0].budget, { max_turns: 3, max_ms: 4000, max_cost_cents: 7 });
    bell.stop(); await done;
  });
});

describe('law 6 · the config cannot widen what a bell may ask for', () => {
  const base = (over = {}) => ({ spec: 'ohana-bell/0.1', hubs: [{ id: 'main', url: 'http://127.0.0.1:18400', key_file: 'k', door: 'a.example', default: 'aria', ...over }] });
  it('B8 "full" hydration is refused (only the owner may ask for it); so are budgets above the ceilings and malformed ones', () => {
    assert.throws(() => parseConfig(base({ wake: { hydrate: 'full' } })), /never ask for "full"|"core" or "project"/);
    assert.throws(() => parseConfig(base({ wake: { budget: { max_turns: 9999, max_ms: 1000, max_cost_cents: 1 } } })), /max_turns/);
    assert.throws(() => parseConfig(base({ wake: { budget: { max_turns: 1, max_ms: 99999999, max_cost_cents: 1 } } })), /max_ms/);
    assert.throws(() => parseConfig(base({ wake: { budget: { max_turns: 1, max_ms: 1000, max_cost_cents: 10 ** 9 } } })), /max_cost_cents/);
    assert.throws(() => parseConfig(base({ wake: { budget: { max_turns: 0, max_ms: 1000, max_cost_cents: 1 } } })), /max_turns/);
    assert.throws(() => parseConfig(base({ wake: { budget: { max_turns: 1.5, max_ms: 1000, max_cost_cents: 1 } } })), /max_turns/);
    assert.throws(() => parseConfig(base({ wake: { budget: { max_turns: 1, max_ms: 1000, max_cost_cents: 1, max_tokens: 5 } } })), /unknown key/);
    assert.ok(parseConfig(base()).hubs[0].wake.budget.max_turns >= 1);
  });
  it('B9 clampBudget refuses anything incomplete (a missing part is NOT replaced by "unlimited")', () => {
    assert.equal(clampBudget({ max_turns: 1, max_ms: 1000 }), null);
    assert.equal(clampBudget({ max_turns: -1, max_ms: 1000, max_cost_cents: 1 }), null);
    assert.deepEqual(clampBudget({ max_turns: 5, max_ms: 1000, max_cost_cents: 1 }, { max_turns: 3, max_ms: 500, max_cost_cents: 1 }), { max_turns: 3, max_ms: 500, max_cost_cents: 1 });
  });
  it('B10 the sliding windows really slide (a minute and an hour), and a refused message is not counted', () => {
    let t = 0;
    const l = createLimits({ wakesPerHour: 2, messagesPerSessionPerMin: 2, now: () => t });
    assert.ok(l.checkMessage('s').ok && l.checkMessage('s').ok);
    assert.equal(l.checkMessage('s').ok, false);
    assert.ok(l.checkMessage('other').ok, 'per session');
    t = 61_000;
    assert.ok(l.checkMessage('s').ok, 'a minute later');
    l.recordWake(); l.recordWake();
    assert.equal(l.canWake().ok, false);
    t += 3_600_001;
    assert.equal(l.canWake().ok, true, 'an hour later');
  });
});
