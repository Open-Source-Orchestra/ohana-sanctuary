// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// Bell law 7 — HONEST BEACON. What a door's chip says comes from the Reserve's public view only: never "awake" before the Reserve says
// so, no claim for an agent we cannot map, the runtime named only while an agent is awake or waking, and silence (a stale beacon) when
// the bell is gone — never a frozen "awake".
import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { makeRig, sleep, until } from './rig.mjs';
import { buildBeacon } from '../src/beacon.mjs';

let rig;
afterEach(async () => { await rig?.cleanup(); rig = null; });
const beacon = async (hub) => (await fetch(hub.url + '/beacon')).json();
const face = (b, f) => b.agents.find((a) => a.face === f);

describe('beacon · the mapping (pure)', () => {
  const view = (state, extra = {}) => ({ agents: [{ name: 'Aria', emoji: '🌺', role: 'steward', state, faces: ['aria'], last_restore_verified_at: null, ...extra }] });
  const one = (state, extra, thinkingOn, rt) => buildBeacon(view(state, extra), [['aria', 'aria']], thinkingOn, rt)[0];

  it('BE1 every public label maps to one of the four honest words; "going to rest" is NOT reported as a verified rest, retired says nothing', () => {
    assert.equal(one('awake').state, 'awake');
    assert.equal(one('waking').state, 'waking');
    assert.equal(one('resting').state, 'resting');
    assert.equal(one('paused for care').state, 'paused');
    assert.deepEqual([one('going to rest').state, one('going to rest').label], ['resting', 'going to rest']);
    assert.deepEqual([one('asleep (cold)').state, one('asleep (cold)').label], ['resting', 'asleep (cold)']);
    for (const s of ['retired', 'dreaming', '', undefined, null, 'AWAKE-ISH', 42]) assert.equal(one(s), undefined, `no claim for ${JSON.stringify(s)}`);
  });

  it('BE2 machine state names are tolerated (active → awake, quarantined → paused, preparing_rest/verifying → resting)', () => {
    assert.equal(one('active').state, 'awake');
    assert.equal(one('quarantined').state, 'paused');
    assert.equal(one('preparing_rest').state, 'resting');
    assert.equal(one('verifying').state, 'resting');
    assert.equal(one('cold').state, 'resting');
  });

  it('BE3 the runtime is named only while the agent is awake or waking — never for a sleeper, never invented', () => {
    const rt = { agents: [{ face: 'aria', thinking_on: 'a local model' }] };
    assert.equal(one('awake', {}, {}, rt).thinking_on, 'a local model');
    assert.equal(one('waking', {}, {}, rt).thinking_on, 'a local model');
    for (const s of ['resting', 'going to rest', 'paused for care', 'asleep (cold)']) assert.equal(one(s, {}, {}, rt).thinking_on, null, s);
    assert.equal(one('awake').thinking_on, null, 'nothing to name → null, not a guess');
    assert.equal(one('awake', {}, { aria: 'the owner\'s own words' }).thinking_on, 'the owner\'s own words');
    assert.equal(one('awake', { thinking_on: 'from the view' }, { aria: 'config' }, rt).thinking_on, 'from the view', 'the Reserve outranks the config');
  });

  it('BE4 last_restore_verified_at passes through ONLY when the Reserve says it; the beacon lists only this hub\'s faces', () => {
    assert.equal(one('resting').last_restore_verified_at, undefined);
    assert.equal(one('resting', { last_restore_verified_at: '2026-11-28T04:00:09Z' }).last_restore_verified_at, '2026-11-28T04:00:09Z');
    const v = { agents: [{ name: 'Aria', emoji: '🌺', state: 'awake', faces: ['aria'] }, { name: 'Pip', emoji: '🐦', state: 'awake', faces: ['pip'] }] };
    assert.deepEqual(buildBeacon(v, [['aria', 'aria']]).map((a) => a.face), ['aria']);
    assert.deepEqual(buildBeacon(v, [['aria', 'aria'], ['ghost', 'ghost']]).map((a) => a.face), ['aria'], 'a face the Reserve does not know is left out');
    assert.deepEqual(buildBeacon(null, [['aria', 'aria']]), []);
  });
});

describe('beacon · pushed to a real hub', () => {
  it('BE5 the chip follows the Reserve: resting → waking → awake (with the runtime named) → resting again; the hub serves exactly that', async () => {
    rig = await makeRig({ mock: { wakeMs: 700, idleMs: 200 }, cfg: { beacon: { interval_ms: 100 } } });
    const { bell, done } = rig.runBell();
    await until(async () => face(await beacon(rig.hub), 'aria')?.state === 'resting', 4000, 40, 'a resting beacon');
    assert.equal(face(await beacon(rig.hub), 'aria').thinking_on, null);
    const v = rig.visitor();
    const sent = await v.send('who are you');
    await until(async () => face(await beacon(rig.hub), 'aria')?.state === 'waking', 4000, 30, 'a waking beacon');
    assert.equal(face(await beacon(rig.hub), 'aria').thinking_on, null, 'while it wakes, nobody is thinking yet: the Reserve names no runtime and the bell invents none');
    await v.answer(sent.json.seq);
    const awake = await until(async () => { const f = face(await beacon(rig.hub), 'aria'); return f?.state === 'awake' && f; }, 4000, 30, 'an awake beacon');
    assert.equal(awake.thinking_on, 'mock runtime on the owner laptop');
    assert.equal(awake.name, 'Aria');
    assert.equal(awake.emoji, '🌺');
    await until(async () => face(await beacon(rig.hub), 'aria')?.state === 'resting', 6000, 40, 'resting again after idling');
    assert.equal(face(await beacon(rig.hub), 'aria').thinking_on, null);
    bell.stop(); await done;
  });

  it('BE6 a quarantined agent shows "paused"; a retired one disappears from the chip; an agent never claims more than the Reserve said', async () => {
    rig = await makeRig({ cfg: { beacon: { interval_ms: 100 } } });
    rig.reserve.set('aria', 'quarantined');
    rig.reserve.set('pip', 'retired');
    const { bell, done } = rig.runBell();
    await until(async () => face(await beacon(rig.hub), 'aria')?.state === 'paused', 4000, 40, 'paused');
    const b = await beacon(rig.hub);
    assert.equal(face(b, 'pip'), undefined, 'retired: no claim at all');
    assert.equal(face(b, 'aria').thinking_on, null);
    bell.stop(); await done;
  });

  it('BE7 when the bell is gone the beacon goes STALE — empty, flagged — it never freezes on "awake"', async () => {
    rig = await makeRig({ hub: { beaconMaxAgeS: 1 }, cfg: { beacon: { interval_ms: 100 } } });
    const { bell, done } = rig.runBell();
    await until(async () => (await beacon(rig.hub)).agents.length > 0, 4000, 40, 'a beacon');
    bell.stop(); await done;
    await sleep(1300);
    const b = await beacon(rig.hub);
    assert.deepEqual(b.agents, []);
    assert.equal(b.stale, true);
  });

  it('BE8 an unchanged beacon is not re-pushed more often than interval_ms (the hub is not hammered)', async () => {
    rig = await makeRig({ cfg: { beacon: { interval_ms: 400 }, tick_ms: 30 } });
    const { bell, done } = rig.runBell();
    await sleep(2100);
    bell.stop(); await done;
    assert.ok(bell.stats.beacons >= 2 && bell.stats.beacons <= 10, 'pushed ' + bell.stats.beacons + ' times in 2.1 s at 400 ms');
  });

  it('BE9 the hub beacon is public data only: no slug, no storage, no policy, no budgets, no capsule ids', async () => {
    rig = await makeRig({ cfg: { beacon: { interval_ms: 100 } } });
    const { bell, done } = rig.runBell();
    await until(async () => (await beacon(rig.hub)).agents.length > 0, 4000, 40, 'a beacon');
    const text = JSON.stringify(await beacon(rig.hub));
    for (const forbidden of ['agent_ref', 'storage', 'policy', 'budget', 'capsule', 'key', rig.key, 'door', 'a.example', 'b.example']) assert.ok(!text.includes(forbidden), forbidden);
    bell.stop(); await done;
  });
});
