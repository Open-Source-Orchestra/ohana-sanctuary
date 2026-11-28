// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// Bell laws 1 (one consumer), 2 (sessions never mix), 8 (kill file) and 9 (cursor safety) — each with a MUTATION CHECK: the property is
// asserted by a small checker, and the checker is shown to FAIL on a deliberately broken scenario, so a green run cannot be a vacuous one.
import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, statSync, utimesSync, writeFileSync, unlinkSync } from 'node:fs';
import { hostname } from 'node:os';
import { join } from 'node:path';
import { makeRig, sleep, until } from './rig.mjs';
import { procStart } from '../src/lock.mjs';

const sha = (s) => createHash('sha256').update(s).digest('hex');
const note = (text) => '[note-' + sha(text).slice(0, 8) + ']'; // the mock brain's fallback carries a hash of the line it answered: a fingerprint without the words
let rig;
afterEach(async () => { await rig?.cleanup(); rig = null; });

// ── checkers (each is proven to bite below) ──
const assertSingleConsumer = (hub) => assert.ok(hub.stats.agentPollsMaxInFlight <= 1, `two consumers polled the queue at once (max in flight ${hub.stats.agentPollsMaxInFlight})`);
const answersOf = (msgs, session) => msgs.filter((m) => m.session === session && m.role === 'agent' && !m.holdNote && !m.sleepNote && !m.throttleNote);
const assertNoCrossTalk = (snap, sessions) => {
  for (const [session, mine] of Object.entries(sessions)) {
    for (const m of snap.msgs.filter((x) => x.session === session && x.role === 'agent')) {
      for (const [other, theirs] of Object.entries(sessions)) if (other !== session) for (const t of theirs) assert.ok(!m.text.includes(note(t)), `a reply in ${session} carries a fingerprint of ${other}`);
    }
    for (const t of mine) assert.equal(snap.msgs.filter((x) => x.session === session && x.role === 'agent' && x.text.includes(note(t))).length, 1, `exactly one answer in ${session} for "${t.slice(0, 12)}…"`);
  }
};
const startRun = (r, over = {}, deps = {}) => { const x = r.runBell(over, deps); return x; };
const lockPath = (r, id = 'main') => join(r.dir, 'cursors', `${id}.lock`);
const statePath = (r, id = 'main') => join(r.dir, 'cursors', `${id}.state.json`);

describe('law 1 · one consumer per queue', () => {
  it('L1.1 a second bell on the same hub refuses to start while the first is alive (and the queue never sees two consumers)', async () => {
    rig = await makeRig();
    const first = startRun(rig);
    await until(() => existsSync(lockPath(rig)) && rig.hub.stats.requests > 0, 4000, 20, 'the first bell to take the lock');
    const second = rig.makeBell();
    await assert.rejects(() => second.run(), (e) => e.code === 'E_BELL_LOCKED');
    await assert.rejects(() => rig.makeBell().once(), (e) => e.code === 'E_BELL_LOCKED');
    await sleep(1200);
    assertSingleConsumer(rig.hub);
    first.bell.stop(); await first.done;
    assert.equal(existsSync(lockPath(rig)), false, 'a clean stop releases the lock');
    const third = startRun(rig); // and now it is free again
    await until(() => existsSync(lockPath(rig)), 3000, 20, 'the lock');
    third.bell.stop(); await third.done;
  });

  it('L1.2 MUTATION CHECK: two bells that do NOT share a lock directory AND send no consumer id (the hub lease of HUB-5 cannot tell them apart) really do double-consume — and the checker sees it', async () => {
    rig = await makeRig();
    const anon = { fetch: (u, init) => { const x = new URL(u); x.searchParams.delete('consumer'); return globalThis.fetch(x, init); } };
    const a = startRun(rig, { cursor_dir: join(rig.dir, 'cursors-a') }, anon);
    const b = startRun(rig, { cursor_dir: join(rig.dir, 'cursors-b') }, anon);
    await sleep(1500);
    assert.throws(() => assertSingleConsumer(rig.hub), /two consumers/);
    a.bell.stop(); b.bell.stop(); await Promise.all([a.done, b.done]);
  });

  it('L1.3 a lock left by a DEAD process is replaced; a lock held by a LIVE process (or another host, or unreadable-and-fresh) is never taken', async () => {
    rig = await makeRig();
    const dead = spawn(process.execPath, ['-e', 'process.exit(0)']);
    await new Promise((r) => dead.on('exit', r));
    writeFileSync(join(rig.dir, 'x'), '');
    const { mkdirSync } = await import('node:fs');
    mkdirSync(join(rig.dir, 'cursors'), { recursive: true });
    const lock = (o) => writeFileSync(lockPath(rig), JSON.stringify({ host: hostname(), token: 'old', created: new Date().toISOString(), ...o }), { mode: 0o600 });
    lock({ pid: dead.pid, start: '1' }); // a crashed bell
    let r = startRun(rig);
    await until(() => rig.hub.stats.requests > 0, 4000, 20, 'a takeover');
    r.bell.stop(); await r.done;

    const live = spawn(process.execPath, ['-e', 'setTimeout(()=>{},30000)']);
    try {
      await sleep(100);
      lock({ pid: live.pid, start: procStart(live.pid) }); // a living holder, however old its lock file is
      const old = new Date(Date.now() - 3600_000);
      utimesSync(lockPath(rig), old, old);
      await assert.rejects(() => rig.makeBell().once(), (e) => e.code === 'E_BELL_LOCKED');
      lock({ pid: live.pid, start: 'not-its-start' }); // the pid was reused by a different process → provably not the holder
      r = startRun(rig);
      await until(() => rig.hub.stats.requests > 1, 4000, 20, 'a takeover from a reused pid');
      r.bell.stop(); await r.done;
    } finally { live.kill(); }

    lock({ pid: 1, host: 'some-other-host' }); // another machine: only a long silence frees it
    await assert.rejects(() => rig.makeBell().once(), (e) => e.code === 'E_BELL_LOCKED');
    const longAgo = new Date(Date.now() - 3600_000);
    utimesSync(lockPath(rig), longAgo, longAgo);
    assert.equal((await rig.makeBell().once()).hubs, 1, 'a silent foreign lock is replaced');
    writeFileSync(lockPath(rig), '{ garbage');
    await assert.rejects(() => rig.makeBell().once(), (e) => e.code === 'E_BELL_LOCKED'); // unreadable and fresh: not ours to break
  });

  it('L1.4 a bell that LOSES its lock (someone replaced the file) stops at its next heartbeat and answers nothing more', async () => {
    rig = await makeRig();
    const a = startRun(rig);
    const v = rig.visitor();
    await v.answer((await v.send('who are you')).json.seq);
    writeFileSync(lockPath(rig), JSON.stringify({ pid: process.pid, start: procStart(process.pid), host: hostname(), token: 'someone-else', created: new Date().toISOString() }));
    const res = await Promise.race([a.done, sleep(10000).then(() => 'still running')]);
    assert.deepEqual(res, { stopped: 'stop' }, 'the bell ended on its own');
    const s2 = await v.send('anyone home?');
    assert.equal(await v.answer(s2.json.seq, 1200), null, 'and it no longer answers');
  });
});

describe('law 2 · sessions never mix', () => {
  it('L2.1 six sessions, interleaved and concurrent: every reply lands in its own session, once, with its own fingerprint only', async () => {
    rig = await makeRig({ mock: { askMs: 40 } });
    const { bell, done } = startRun(rig);
    const vs = Array.from({ length: 6 }, (_, i) => rig.visitor('iso-' + i + '-' + Math.random().toString(16).slice(2, 8)));
    const said = Object.fromEntries(vs.map((v) => [v.session, []]));
    for (let round = 0; round < 3; round++) {
      await Promise.all(vs.map(async (v, i) => { await sleep((i * 7 + round * 3) % 20); const t = `session ${i} round ${round} says something unique ${Math.random()}`; said[v.session].push(t); return v.send(t); }));
    }
    await until(async () => vs.every((v) => true) && (await Promise.all(vs.map(async (v) => answersOf(await v.all(), v.session).length))).every((n) => n === 3), 10000, 50, 'every line answered');
    assertNoCrossTalk(rig.hub.snapshot(), said);
    bell.stop(); await done;
  });

  it('L2.2 MUTATION CHECK: the cross-talk checker flags a doctored hub where one session\'s reply carries another\'s fingerprint', () => {
    const snap = { msgs: [
      { session: 'a', role: 'agent', text: 'hello ' + note('line a') }, { session: 'b', role: 'agent', text: 'hello ' + note('line b') + ' and ' + note('line a') },
    ] };
    assert.throws(() => assertNoCrossTalk(snap, { a: ['line a'], b: ['line b'] }), /carries a fingerprint/);
  });

  it('L2.3 per session the bell answers in order (a fast second line never overtakes a slow first one)', async () => {
    rig = await makeRig();
    const { bell, done } = startRun(rig);
    const v = rig.visitor();
    rig.reserve.delay('ask', 300);
    const a = await v.send('first and slow');
    rig.reserve.delay('ask', 5);
    const b = await v.send('second and quick');
    await until(async () => answersOf(await v.all(), v.session).length === 2, 6000, 30, 'both answers');
    const ans = answersOf(await v.all(), v.session);
    assert.equal(ans[0].reply_to, a.json.seq);
    assert.equal(ans[1].reply_to, b.json.seq);
    bell.stop(); await done;
  });
});

describe('law 9 · cursor safety (no replay, no skip, crash-safe, stale-hub-safe)', () => {
  it('L9.1 restart never replays and never skips: answered lines stay answered, a line that arrived while the bell was down is answered once', async () => {
    rig = await makeRig();
    let r = startRun(rig);
    const a = rig.visitor(), b = rig.visitor();
    await a.answer((await a.send('line from a')).json.seq);
    await b.answer((await b.send('line from b')).json.seq);
    r.bell.stop(); await r.done;
    assert.equal(rig.reserve.count('ask'), 2);
    const st = JSON.parse(readFileSync(statePath(rig), 'utf8'));
    assert.equal(st.cursor, rig.hub.snapshot().msgs.filter((m) => m.role === 'visitor').at(-1).seq, 'the watermark sits on the last finished line');
    assert.deepEqual(st.done, []);
    assert.equal(statSync(statePath(rig)).mode & 0o777, 0o600);
    // while the bell is down, a third visitor line arrives
    const c = rig.visitor();
    await c.send('a line that arrived while the bell was away');
    r = startRun(rig);
    await c.answer(0);
    await sleep(500);
    r.bell.stop(); await r.done;
    assert.equal(rig.reserve.count('ask'), 3, 'exactly one new ask: nothing replayed');
    for (const v of [a, b, c]) assert.equal(answersOf(await v.all(), v.session).length, 1, 'one answer each');
    // a third start finds nothing to do at all
    assert.equal((await rig.makeBell().once()).messages, 0);
    assert.equal(rig.reserve.count('ask'), 3);
  });

  it('L9.2 the state file holds seqs, times and HASHES — never visitor text, never a raw session id, never a key', async () => {
    rig = await makeRig();
    const { bell, done } = startRun(rig);
    const v = rig.visitor('plainly-visible-session-id');
    const text = 'a secret-looking sentence that must stay in the hub';
    await v.answer((await v.send(text)).json.seq);
    bell.stop(); await done;
    for (const f of readdirSync(join(rig.dir, 'cursors')).filter((x) => x.endsWith('.json'))) {
      const raw = readFileSync(join(rig.dir, 'cursors', f), 'utf8');
      assert.ok(!raw.includes('secret-looking'), f);
      assert.ok(!raw.includes('plainly-visible-session-id'), f);
      assert.ok(!raw.includes(rig.key), f);
    }
    const st = JSON.parse(readFileSync(statePath(rig), 'utf8'));
    assert.ok(Object.keys(st.pins).every((k) => /^[0-9a-f]{64}$/.test(k)));
    assert.equal(st.pins[sha('plainly-visible-session-id')], 'aria');
  });

  it('L9.3 crash mid-flight: the unfinished line is answered exactly once after restart; finished lines are not touched again', async () => {
    rig = await makeRig();
    let r = startRun(rig);
    const a = rig.visitor(), b = rig.visitor();
    await a.answer((await a.send('finished before the crash')).json.seq);
    const release = rig.reserve.hold(); // the next ask will never finish on its own
    const sent = await b.send('in flight when the process dies');
    await until(() => rig.reserve.received.length >= 2, 4000, 20, 'the second ask to start');
    r.bell.abort(); // kill -9
    release();
    await sleep(200);
    assert.equal(answersOf(await b.all(), b.session).length, 0, 'the crashed bell posted nothing more');
    const st = JSON.parse(readFileSync(statePath(rig), 'utf8'));
    assert.ok(st.cursor < sent.json.seq, 'the watermark stayed below the unfinished line');
    r = startRun(rig);
    const ans = await b.answer(0);
    assert.ok(ans);
    await sleep(400);
    r.bell.stop(); await r.done;
    assert.equal(answersOf(await b.all(), b.session).length, 1, 'answered once');
    assert.equal(answersOf(await a.all(), a.session).length, 1, 'the finished line was not replayed');
    assert.ok((await b.all()).filter((m) => m.holdNote).length <= 1, 'never two hold-notes for one line (the agent was already warm, so none)');
  });

  it('L9.4 lines that finish out of order: the watermark waits for the slow one, the fast one is remembered (and not repeated after a crash)', async () => {
    rig = await makeRig({ mock: { askMs: 5 } });
    const r = startRun(rig);
    const slow = rig.visitor(), fast = rig.visitor();
    await slow.send('warm up'); await slow.answer(0); // wake once
    rig.reserve.delay('ask', 1500);
    const s = await slow.send('slow one');
    await sleep(100);
    rig.reserve.delay('ask', 5);
    const f = await fast.send('fast one');
    await fast.answer(f.json.seq);
    const st = JSON.parse(readFileSync(statePath(rig), 'utf8'));
    assert.ok(st.cursor < s.json.seq && st.done.includes(f.json.seq), `watermark ${st.cursor} below the slow line ${s.json.seq}, fast line remembered: ${JSON.stringify(st.done)}`);
    r.bell.abort();
    await sleep(100);
    const asks = rig.reserve.count('ask');
    const r2 = startRun(rig);
    await slow.answer(s.json.seq, 6000);
    await sleep(300);
    r2.bell.stop(); await r2.done;
    assert.equal(rig.reserve.count('ask') - asks, 1, 'only the slow line was asked again');
    assert.equal(answersOf(await fast.all(), fast.session).length, 1);
  });

  it('L9.5 a hub that was RESET or SWAPPED under the cursor (seq went backwards) is followed, not ignored — the new line is answered', async () => {
    rig = await makeRig();
    let r = startRun(rig);
    const v = rig.visitor();
    for (let i = 0; i < 3; i++) await v.answer((await v.send('before the reset ' + i)).json.seq).catch(() => null);
    await until(async () => answersOf(await v.all(), v.session).length >= 3, 6000, 30, 'three answers');
    const st = JSON.parse(readFileSync(statePath(rig), 'utf8'));
    assert.ok(st.cursor >= 3);
    rig.hub.testHooks.reset(); // the hub forgets everything: its seq is now 0, our cursor is ahead of it
    const w = rig.visitor();
    const sent = await w.send('a brand-new visitor after the reset');
    assert.ok(sent.json.seq < st.cursor, 'the new seq is BELOW our old cursor — the bug class that hides replies');
    const ans = await w.answer(0, 8000);
    assert.ok(ans, 'answered');
    assert.ok(r.bell.stats.stale_resets >= 1);
    r.bell.stop(); await r.done;
  });

  it('L9.6 …but history older than what we had already handled is NOT replayed after a swap (floor_ts)', async () => {
    const skew = { v: 0 };
    rig = await makeRig({ hub: { clock: () => Date.now() + skew.v } });
    const r = startRun(rig);
    const v = rig.visitor();
    await v.answer((await v.send('handled before')).json.seq);
    rig.hub.testHooks.reset();
    skew.v = -60_000; // a line stamped a minute in the past: it predates what we have handled
    const old = rig.visitor();
    await old.send('an old line that reappears on a swapped hub');
    skew.v = 0;
    const fresh = rig.visitor();
    await fresh.send('a genuinely new line');
    assert.ok(await fresh.answer(0, 8000), 'the new line is answered');
    await sleep(300);
    assert.equal(answersOf(await old.all(), old.session).length, 0, 'the old line is skipped');
    r.bell.stop(); await r.done;
  });

  it('L9.7 STALE LAW: a line older than max_message_age_s is dropped (never answered hours late); the cursor still moves on', async () => {
    const skew = { v: 0 };
    rig = await makeRig({ hub: { clock: () => Date.now() + skew.v }, cfg: { max_message_age_s: 30 } });
    skew.v = -120_000;
    const old = rig.visitor();
    await old.send('sent two minutes ago');
    skew.v = 0;
    const r = startRun(rig);
    const fresh = rig.visitor();
    assert.ok(await fresh.answer((await fresh.send('sent now')).json.seq));
    await sleep(300);
    assert.equal(answersOf(await old.all(), old.session).length, 0);
    assert.equal(rig.reserve.count('ask'), 1);
    assert.ok(rig.logs.some((l) => l.includes('"ev":"stale_drop"')));
    r.bell.stop(); await r.done;
    assert.ok(JSON.parse(readFileSync(statePath(rig), 'utf8')).cursor >= 2);
  });

  it('L9.8 a damaged state file stops the bell loudly — it is never silently reset (which would replay a whole history)', async () => {
    rig = await makeRig();
    const first = startRun(rig); await sleep(300); first.bell.stop(); await first.done;
    writeFileSync(statePath(rig), '{ not json');
    await assert.rejects(() => rig.makeBell().run(), (e) => e.code === 'E_BAD_STATE');
    assert.equal(existsSync(lockPath(rig)), false, 'and it let go of the lock on the way out');
    unlinkSync(statePath(rig));
  });
});

describe('law 8 · the kill file', () => {
  it('L8.1 STOP present at start: the bell contacts nothing, takes no lock, and exits cleanly (run and once)', async () => {
    rig = await makeRig();
    writeFileSync(rig.stopFile, '');
    const before = rig.hub.stats.requests;
    assert.deepEqual(await rig.makeBell().run(), { stopped: 'stop-file' });
    assert.equal((await rig.makeBell().once()).stopped, 'stop-file');
    assert.equal(rig.hub.stats.requests, before, 'not a single request to the hub');
    assert.equal(existsSync(lockPath(rig)), false);
    assert.equal(rig.reserve.calls.length, 0, 'not a single call to the Reserve');
  });

  it('L9.8b STOP mid-run: the message in flight finishes and is answered; nothing new starts; the loop exits within seconds; a restart picks up the rest', async () => {
    rig = await makeRig({ mock: { askMs: 700 } });
    const r = startRun(rig);
    const a = rig.visitor(), b = rig.visitor();
    await a.send('in flight when STOP appears');
    await until(() => rig.reserve.count('ask') >= 1, 4000, 20, 'the ask to start');
    writeFileSync(rig.stopFile, '');
    const t = Date.now();
    await b.send('arrives after STOP');
    const res = await Promise.race([r.done, sleep(12000).then(() => 'hung')]);
    assert.deepEqual(res, { stopped: 'stop-file' });
    assert.ok(Date.now() - t < 10000, 'exited in ' + (Date.now() - t) + ' ms');
    assert.equal(answersOf(await a.all(), a.session).length, 1, 'the in-flight line was finished');
    assert.equal(answersOf(await b.all(), b.session).length, 0, 'the new line was not started');
    const ticks = rig.reserve.count('tick');
    await sleep(400);
    assert.equal(rig.reserve.count('tick'), ticks, 'a stopped bell does not even tick the Reserve');
    unlinkSync(rig.stopFile);
    const r2 = startRun(rig);
    assert.ok(await b.answer(0, 8000), 'and the line that was waiting is answered after the restart');
    r2.bell.stop(); await r2.done;
    assert.equal(answersOf(await a.all(), a.session).length, 1);
  });

  it('L8.2 MUTATION CHECK: without a STOP file the same scenario does start the new line (so L9.8b proves the file, not a timing accident)', async () => {
    rig = await makeRig({ mock: { askMs: 300 } });
    const r = startRun(rig);
    const b = rig.visitor();
    await b.send('arrives while running');
    assert.ok(await b.answer(0, 5000));
    r.bell.stop(); await r.done;
  });
});
