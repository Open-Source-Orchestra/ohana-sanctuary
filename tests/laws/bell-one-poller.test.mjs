// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// LAW L12 — ONE POLLER, MANY SLEEPERS (the 14 Aug 2026 scar: a month of quota in 55 minutes).
//   · No LLM on a timer: an idle bell polls, ticks and pushes its beacon for seconds and makes ZERO wake()/ask() calls.
//   · One consumer per queue: a second bell on the same hub refuses to start; the queue never sees two consumers.
//   · A STOP file silences the whole system without touching config.
//   · Static: in the bell's sources, wake/ask are reachable only from the per-message path — never from a timer, a loop of its own, or the maintenance tick.
// Mutation twin: two bells that do not share a lock directory DO double-consume, and the same checker sees it.
import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeRig, sleep } from '../../packages/bell/test/rig.mjs';

const BELL_SRC = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'packages', 'bell', 'src');
let rig;
afterEach(async () => { await rig?.cleanup(); rig = null; });
const singleConsumer = (hub) => assert.ok(hub.stats.agentPollsMaxInFlight <= 1, `two consumers polled at once (${hub.stats.agentPollsMaxInFlight})`);

describe('laws/bell-one-poller (L12)', () => {
  it('an IDLE bell never wakes or asks anyone: polls, ticks and beacons only — no model on a timer', async () => {
    rig = await makeRig({ cfg: { tick_ms: 30, beacon: { interval_ms: 60 } } });
    const { bell, done } = rig.runBell();
    await sleep(2500);
    bell.stop(); await done;
    assert.ok(bell.stats.polls >= 2 && bell.stats.ticks >= 10 && bell.stats.beacons >= 2, JSON.stringify(bell.stats));
    assert.equal(rig.reserve.count('wake') + rig.reserve.count('ask'), 0, 'zero model-bearing calls while nobody rang');
  });

  it('a second bell on the same hub refuses to start; the queue sees one consumer', async () => {
    rig = await makeRig();
    const a = rig.runBell();
    await sleep(500);
    await assert.rejects(() => rig.makeBell().run(), (e) => e.code === 'E_BELL_LOCKED');
    await sleep(1200);
    singleConsumer(rig.hub);
    a.bell.stop(); await a.done;
  });

  it('HUB-5 · two bells on DIFFERENT machines (no shared lock directory) still see one consumer: the hub leases the queue to the first and refuses the second', async () => {
    rig = await makeRig({ hub: { consumerLeaseS: 5 } });
    const a = rig.runBell({ cursor_dir: join(rig.dir, 'a') }), b = rig.runBell({ cursor_dir: join(rig.dir, 'b') });
    await sleep(1800);
    singleConsumer(rig.hub);
    a.bell.stop(); b.bell.stop(); await Promise.all([a.done, b.done]);
  });

  it('MUTATION: without a shared lock directory AND without a consumer id two bells double-consume and the checker sees it', async () => {
    rig = await makeRig();
    const anon = { fetch: (u, init) => { const x = new URL(u); x.searchParams.delete('consumer'); return globalThis.fetch(x, init); } };
    const a = rig.runBell({ cursor_dir: join(rig.dir, 'a') }, anon), b = rig.runBell({ cursor_dir: join(rig.dir, 'b') }, anon);
    await sleep(1500);
    assert.throws(() => singleConsumer(rig.hub), /two consumers/);
    a.bell.stop(); b.bell.stop(); await Promise.all([a.done, b.done]);
  });

  it('touch STOP: the bell exits cleanly and stays silent (no hub call, no tick) — config untouched', async () => {
    rig = await makeRig();
    const { bell, done } = rig.runBell();
    await sleep(400);
    writeFileSync(rig.stopFile, '');
    assert.deepEqual(await Promise.race([done, sleep(5000).then(() => 'hung')]), { stopped: 'stop-file' });
    const before = [rig.hub.stats.requests, rig.reserve.count('tick')];
    await sleep(500);
    assert.deepEqual([rig.hub.stats.requests, rig.reserve.count('tick')], before);
    void bell;
  });

  it('STATIC: wake() and ask() are reachable only from the per-message path of bell.mjs — not from any timer or the maintenance loop', () => {
    const src = readFileSync(join(BELL_SRC, 'bell.mjs'), 'utf8');
    const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').split('\n').filter((l) => !l.trim().startsWith('//')).join('\n');
    const code = strip(src);
    assert.equal((code.match(/reserve\.ask\(/g) || []).length, 1, 'one ask call site');
    assert.equal((code.match(/reserve\.wake\(/g) || []).length, 1, 'one wake call site');
    const fnOf = (needle) => { const i = code.indexOf(needle); const start = code.lastIndexOf('\n  async function ', i); return code.slice(start, start + 40).trim().split('(')[0]; };
    assert.match(fnOf('reserve.ask('), /processMessage/);
    assert.match(fnOf('reserve.wake('), /processMessage/);
    const maintenance = code.slice(code.indexOf('async function maintainOnce'), code.indexOf('// ── lifecycle'));
    assert.ok(!/reserve\.(ask|wake)\(/.test(maintenance), 'the maintenance tick calls neither');
    for (const f of ['hub-local.mjs', 'ask-rail.mjs', 'beacon.mjs', 'limits.mjs', 'faces.mjs', 'state.mjs', 'lock.mjs']) assert.ok(!/reserve\.(ask|wake)\(/.test(readFileSync(join(BELL_SRC, f), 'utf8')), f);
    assert.ok(!existsSync(join(BELL_SRC, 'llm.mjs')));
  });
});
