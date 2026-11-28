// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// Policy gates on wake, reclaim rules (law L5: no AI decides deletion), the idle timer, and hard budgets — all through the Reserve.
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import { lstat, mkdir, readFile, readdir, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { acquireLock } from '../src/lock.mjs';
import { objectBase } from '../src/copies.mjs';
import { signWakeRequest } from '../src/index.mjs';
import { generateOwnerKeys } from '../../capsule-core/src/index.mjs';
import { closeWorld, makeWorld, registerPip, wakeA, wrapEngine } from './helpers/world.mjs';
import { cleanupAfterAll } from './helpers/tmp.mjs';

cleanupAfterAll();
const worlds = [];
const world = async (o) => { const w = await makeWorld(o); worlds.push(w); return w; };
after(async () => { for (const w of worlds) await closeWorld(w); });
const S = 'a'.repeat(64);
const APPROVE = { scope: 'synthetic-sandbox' };
const gen = (w, n, slug = 'aria') => join(w.sandboxRoot, slug, `g${String(n).padStart(4, '0')}`);
const logLines = async (w) => (await readFile(join(w.dir, 'sanctuary/reserve/log/reserve.log.jsonl'), 'utf8')).trim().split('\n').map((l) => JSON.parse(l));
const spyProvision = (w) => { const c = { n: 0 }; const real = w.local.provision; w.local.provision = async (a) => { c.n += 1; return real(a); }; return c; };

describe('wake gates, through the Reserve', () => {
  test('refusals change nothing: no receipt, no state change, the runtime is never touched, the log says why — and holds no visitor text', async () => {
    const w = await world({ agent: { policy: { wake: { quiet_hours: { start: '22:00', end: '23:00' } } } } });
    await w.reserve.rest('aria');
    const p = spyProvision(w);
    const before = JSON.stringify(w.reserve.get('aria'));
    const secretMessage = 'my very private visitor sentence about the lantern';
    const refused = {
      door_not_allowed: wakeA(w, { door: 'evil.example', project: 'project:evil.example', message: secretMessage }),
      face_not_allowed: wakeA(w, { face: 'pip' }),
      project_not_allowed: wakeA(w, { project: 'project:b.example' }),
      budget_above_policy: wakeA(w, { budget: { max_turns: 99 } }),
      from_not_allowed: wakeA(w, { from: { kind: 'agent', id: 'pip' } }),
      door_required: wakeA(w, { door: null }),
    };
    for (const [code, req] of Object.entries(refused)) await assert.rejects(() => w.reserve.wake(req), { code }, code);
    w.clock.set(Date.parse('2026-11-28T22:30:00Z'));
    await assert.rejects(() => w.reserve.wake(wakeA(w, { message: secretMessage })), { code: 'quiet_hours' });
    w.clock.set(Date.parse('2026-11-28T04:00:00Z'));
    await assert.rejects(() => w.reserve.wake({ ...wakeA(w), text: secretMessage }), { code: 'malformed_request' });
    assert.equal(p.n, 0, 'no sandbox was provisioned for any refused request');
    assert.equal(JSON.stringify(w.reserve.get('aria')), before);
    assert.equal((await w.reserve.receipts('aria')).length, 1, 'only the rest receipt exists');
    const lines = await logLines(w);
    assert.equal(lines.filter((l) => l.event === 'wake_refused').length, 8);
    assert.ok(!JSON.stringify(lines).includes('lantern'), 'no visitor text in the log');
    assert.ok(lines.filter((l) => l.event === 'wake_refused').every((l) => Object.keys(l).every((k) => ['ts', 'event', 'slug', 'code', 'kind'].includes(k))));
    // the owner is not subject to quiet hours, doors or the hourly limit
    const o = await w.reserve.wake(w.reserve.makeWakeRequest({ agent: 'aria', from: { kind: 'owner', id: 'cli' }, hydrate: 'core' }));
    assert.equal(o.receipt.type, 'woke');
  });

  test('the hourly limit counts restores in the last hour (rest/wake cycles); after an hour it opens again; the owner is exempt', async () => {
    const w = await world({ agent: { policy: { wake: { max_per_hour: 2 } } } });
    for (let i = 0; i < 2; i++) { await w.reserve.rest('aria'); await w.reserve.wake(wakeA(w, { session: `s${i}` })); w.clock.advance(60_000); }
    await w.reserve.rest('aria');
    await assert.rejects(() => w.reserve.wake(wakeA(w, { session: 's3' })), { code: 'rate_limited' });
    assert.equal(w.reserve.state('aria'), 'resting');
    assert.equal((await w.reserve.wake(w.reserve.makeWakeRequest({ agent: 'aria', from: { kind: 'owner', id: 'cli' }, hydrate: 'core' }))).receipt.type, 'woke');
    await w.reserve.rest('aria');
    w.clock.advance(3_600_000);
    assert.equal((await w.reserve.wake(wakeA(w, { session: 's4' }))).receipt.type, 'woke');
  });

  test('hydration is clamped to the policy: a bell asking for "full" gets "project", and the receipt shows both', async () => {
    const w = await world();
    await w.reserve.rest('aria');
    const out = await w.reserve.wake(wakeA(w, { hydrate: 'full' }));
    assert.equal(out.receipt.wake.hydrate, 'project');
    assert.equal(out.receipt.wake.hydrate_requested, 'full');
    assert.ok(!(await readdir(gen(w, 2))).includes('memory'), 'the rest group did not come back');
  });

  test('over_budget "clamp": the request is accepted and the receipt records the budget actually granted', async () => {
    const w = await world({ agent: { policy: { wake: { over_budget: 'clamp' } } } });
    await w.reserve.rest('aria');
    const out = await w.reserve.wake(wakeA(w, { budget: { max_turns: 99, max_ms: 80_000_000, max_cost_cents: 5000 } }));
    assert.deepEqual(out.receipt.wake.budget, { max_turns: 6, max_ms: 60000, max_cost_cents: 50 });
  });

  test('replay: a wake request id is good once; remote requests need a listed key and are never trusted when altered', async () => {
    const remote = generateOwnerKeys();
    const w = await world({ agent: { policy: { wake: { allowed_from: ['bell', 'owner', 'remote'], allowed_from_keys: [remote.publicKey] } } } });
    await w.reserve.rest('aria');
    const req = wakeA(w);
    await w.reserve.wake(req);
    await w.reserve.rest('aria');
    await assert.rejects(() => w.reserve.wake(req), { code: 'replayed_request' });
    const signed = signWakeRequest(w.reserve.makeWakeRequest({ agent: 'aria', from: { kind: 'remote', id: 'edge-1' }, door: 'a.example', face: 'aria', project: 'project:a.example', hydrate: 'project', session: 'r1' }), remote.secretKey);
    await assert.rejects(() => w.reserve.wake({ ...signed, door: 'b.example' }), { code: 'bad_signature' });
    await assert.rejects(() => w.reserve.wake(signWakeRequest(w.reserve.makeWakeRequest({ agent: 'aria', from: { kind: 'remote', id: 'edge-1' }, door: 'a.example', project: 'project:a.example', hydrate: 'project' }), generateOwnerKeys().secretKey)), { code: 'key_not_allowed' });
    assert.equal((await w.reserve.wake(signed)).receipt.wake.from, 'remote');
  });
});

describe('reclaim: owner-approved, drilled, backed by enough copies, inside the sandbox root (law L5)', () => {
  test('without an approval the sandbox is KEPT; with one it is deleted, the bytes are reported, and nothing outside is touched', async () => {
    const w = await world();
    const outside = join(w.dir, 'outside');
    await mkdir(outside, { recursive: true });
    await writeFile(join(outside, 'canary.txt'), 'precious');
    const kept = await w.reserve.rest('aria');
    assert.equal(kept.reclaim, null);
    assert.ok((await lstat(gen(w, 1))).isDirectory(), 'no approval ⇒ the sandbox stays');
    await w.reserve.wake(wakeA(w));
    const done = await w.reserve.rest('aria', { approveReclaim: APPROVE });
    assert.equal(done.reclaim.approved_by, 'owner');
    assert.equal(done.reclaim.scope, 'synthetic-sandbox');
    assert.ok(done.reclaim.bytes > 500);
    await assert.rejects(() => lstat(join(w.sandboxRoot, 'aria')), { code: 'ENOENT' }, 'every generation of that agent\'s sandbox is gone');
    assert.equal(await readFile(join(outside, 'canary.txt'), 'utf8'), 'precious');
    assert.equal(w.reserve.get('aria').sandbox, null);
    // the agent wakes again from the capsule alone
    assert.equal((await w.reserve.wake(wakeA(w, { session: 'next' }))).receipt.type, 'woke');
  });

  test('approval objects are checked: a forged approver, a wrong scope, unknown fields — all refused BEFORE anything changes', async () => {
    const w = await world();
    for (const bad of [{ scope: 'synthetic-sandbox', by: 'policy' }, { scope: 'everything' }, { scope: 'sandbox', note: 'x' }, 'yes', { by: 'owner' }]) {
      await assert.rejects(() => w.reserve.rest('aria', { approveReclaim: bad }), { code: 'bad_approval' }, JSON.stringify(bad));
      assert.equal(w.reserve.state('aria'), 'active');
    }
    assert.equal((await w.reserve.receipts('aria')).length, 0);
  });

  test('policy "never": even an owner approval is refused up front', async () => {
    const w = await world({ agent: { policy: { rest: { reclaim: 'never' } } } });
    await assert.rejects(() => w.reserve.rest('aria', { approveReclaim: APPROVE }), { code: 'reclaim_not_allowed' });
    assert.equal(w.reserve.state('aria'), 'active');
    assert.equal((await w.reserve.rest('aria')).type, 'rested', 'a plain rest is still fine');
  });

  test('fewer verified copies than min_copies ⇒ the rest FAILS and nothing is reclaimed, approval or not', async () => {
    const failingSecond = (s) => [s[0], Object.assign(Object.create(s[1]), { name: s[1].name, kind: s[1].kind, describe: () => s[1].describe(), get: s[1].get.bind(s[1]), has: s[1].has.bind(s[1]), list: s[1].list.bind(s[1]), uri: s[1].uri.bind(s[1]), put: async () => { throw new Error('disk full'); } })];
    const w = await world({ storageOverride: failingSecond });
    const r = await w.reserve.rest('aria', { approveReclaim: APPROVE });
    assert.equal(r.type, 'rest_failed');
    assert.ok(r.detail.reasons.includes('copies_insufficient'));
    assert.deepEqual(r.copies.map((c) => c.ok), [true, false]);
    assert.equal(r.reclaim, null);
    assert.equal(w.reserve.state('aria'), 'active');
    assert.ok((await lstat(gen(w, 1))).isDirectory());
    assert.equal(w.reserve.get('aria').last_restore_verified_at, null);
  });

  test('a copy that ACCEPTS the write but cannot be read back does not count (copies are counted by verification, not by puts)', async () => {
    const lying = (s) => [s[0], Object.assign(Object.create(s[1]), { name: s[1].name, kind: s[1].kind, describe: () => s[1].describe(), put: s[1].put.bind(s[1]), has: s[1].has.bind(s[1]), list: s[1].list.bind(s[1]), uri: s[1].uri.bind(s[1]), get: async (p) => { const b = await s[1].get(p); if (b && p.includes('/chunks/')) { b[0] ^= 1; } return b; } })];
    const w = await world({ storageOverride: lying });
    const r = await w.reserve.rest('aria', { approveReclaim: APPROVE });
    assert.equal(r.type, 'rest_failed');
    assert.equal(r.copies[1].ok, false);
    assert.equal(r.copies[1].class, 'integrity');
    assert.ok((await lstat(gen(w, 1))).isDirectory(), 'nothing reclaimed');
  });

  test('min_copies above the number of adapters is a configuration error, caught before the agent changes state', async () => {
    const w = await world({ copies: 1 });
    await assert.rejects(() => w.reserve.rest('aria'), { code: 'copies_unavailable' });
    assert.equal(w.reserve.state('aria'), 'active');
    const one = await world({ copies: 1, agent: { policy: { rest: { min_copies: 1 } } } });
    assert.equal((await one.reserve.rest('aria')).type, 'rested');
  });

  test('reserve.reclaim(): a RESTING agent only; needs approval AND a fresh passing drill; refuses a sandbox that became a symlink; siblings survive', async () => {
    const w = await world();
    await registerPip(w);
    await w.reserve.rest('pip');
    await w.reserve.rest('aria');
    await assert.rejects(() => w.reserve.reclaim('aria'), { code: 'reclaim_not_approved' });
    const outside = join(w.dir, 'outside');
    await mkdir(outside, { recursive: true });
    await writeFile(join(outside, 'canary.txt'), 'precious');
    // a hostile swap: the agent's sandbox folder becomes a symlink to the outside
    await rename(join(w.sandboxRoot, 'aria'), join(w.dir, 'aria-moved'));
    await symlink(outside, join(w.sandboxRoot, 'aria'));
    await assert.rejects(() => w.reserve.reclaim('aria', { approval: APPROVE }), { code: 'path_escape' });
    assert.equal(await readFile(join(outside, 'canary.txt'), 'utf8'), 'precious');
    assert.ok((await lstat(join(w.dir, 'aria-moved', 'g0001'))).isDirectory());
    await rm(join(w.sandboxRoot, 'aria'));
    await rename(join(w.dir, 'aria-moved'), join(w.sandboxRoot, 'aria'));
    // a damaged capsule means the fresh drill fails, so nothing is deleted
    const e = w.reserve.get('aria');
    const base = objectBase(e.agent_ref, e.head.seq, e.head.capsule_id);
    for (const c of [0, 1]) await rm(join(w.storageRoots[c], base, 'manifest.enc'));
    await assert.rejects(() => w.reserve.reclaim('aria', { approval: APPROVE }), { code: 'reclaim_refused' });
    assert.ok((await lstat(gen(w, 1))).isDirectory());
    // an awake agent cannot be reclaimed
    // an awake agent cannot be reclaimed; once it rests, pip's reclaim touches pip only
    await w.reserve.wake(w.reserve.makeWakeRequest({ agent: 'pip', from: { kind: 'owner', id: 'cli' }, hydrate: 'core' }));
    await assert.rejects(() => w.reserve.reclaim('pip', { approval: APPROVE }), { code: 'not_resting' });
    await w.reserve.rest('pip');
    const p = await w.reserve.reclaim('pip', { approval: APPROVE });
    assert.equal(p.type, 'drill');
    assert.equal(p.drill.kind, 'restore');
    assert.ok(p.reclaim.bytes > 0);
    await assert.rejects(() => lstat(join(w.sandboxRoot, 'pip')), { code: 'ENOENT' });
    assert.ok((await lstat(gen(w, 1))).isDirectory(), 'aria\'s sandbox was not touched by pip\'s reclaim');
  });

  test('tick never reclaims, however idle the agent', async () => {
    const w = await world({ agent: { policy: { rest: { idle_s: 10 } } } });
    w.clock.advance(60_000);
    const out = await w.reserve.tick();
    assert.equal(out.length, 1);
    assert.equal(out[0].type, 'rested');
    assert.equal(out[0].reclaim, null);
    assert.ok((await lstat(gen(w, 1))).isDirectory());
  });
});

describe('the idle timer (tick): a plain timer — no model, no reclaim, no surprises', () => {
  test('rests only idle agents; touch() resets the clock; an agent is "idle > idle_s", not ≥', async () => {
    const w = await world({ agent: { policy: { rest: { idle_s: 600 } } } });
    await registerPip(w, { policy: { rest: { idle_s: 60 } } });
    w.clock.advance(60_000);
    assert.deepEqual((await w.reserve.tick()).length, 0, 'exactly idle_s is not yet idle for pip');
    w.clock.advance(1000);
    const first = await w.reserve.tick();
    assert.deepEqual(first.map((r) => r.type), ['rested']);
    assert.equal(w.reserve.state('pip'), 'resting');
    assert.equal(w.reserve.state('aria'), 'active');
    w.clock.advance(500_000);
    await w.reserve.touch('aria');
    w.clock.advance(500_000);
    assert.equal((await w.reserve.tick()).length, 0, 'touched 500 s ago ⇒ not idle');
    w.clock.advance(101_000);
    assert.equal((await w.reserve.tick()).length, 1);
    assert.equal(w.reserve.state('aria'), 'resting');
    assert.equal((await w.reserve.tick()).length, 0, 'resting agents are left alone');
  });

  test('tick never calls a model: not the local brain, not a remote model server', async () => {
    const w = await world({ openai: true, agent: { runtime: 'openai', policy: { rest: { idle_s: 1 } } } });
    let asks = 0;
    for (const rt of Object.values(w.runtimes)) { const real = rt.ask; rt.ask = async (...a) => { asks += 1; return real(...a); }; }
    w.clock.advance(10_000);
    const out = await w.reserve.tick();
    assert.equal(out[0].type, 'rested');
    assert.equal(asks, 0);
    assert.equal(w.mock.requests.length, 0, 'the model server saw nothing');
    assert.equal(out[0].reclaim, null);
  });

  test('an agent that is busy (its lock is held by a live process) is skipped, not blocked on', async () => {
    const w = await world({ agent: { policy: { rest: { idle_s: 1 } } } });
    w.clock.advance(10_000);
    const lock = await acquireLock(join(w.dir, 'sanctuary/reserve/locks/aria.lock'));
    const t0 = Date.now();
    assert.deepEqual(await w.reserve.tick(), []);
    assert.ok(Date.now() - t0 < 2000);
    assert.ok((await logLines(w)).some((l) => l.event === 'tick_skip' && l.code === 'busy'));
    await lock.release();
    assert.equal((await w.reserve.tick()).length, 1);
  });

  test('after a failed rest the agent is left alone for a back-off (no receipt spam every tick); open tasks are skipped quietly', async () => {
    const engine = wrapEngine({ restoreCapsule: (o, real) => (String(o.destDir).includes('ohana-drill-') ? { ok: false, report: { failures: [{ class: 'chunk-decrypt-failed', message: 'x' }], probes: [], files_total: 0, files_restored: 0 }, kept: false } : real(o)) });
    const w = await world({ capsule: engine, agent: { policy: { rest: { idle_s: 1 } } } });
    w.clock.advance(10_000);
    assert.equal((await w.reserve.tick())[0].type, 'rest_failed');
    w.clock.advance(60_000);
    assert.equal((await w.reserve.tick()).length, 0, 'inside the back-off');
    w.clock.advance(300_000);
    assert.equal((await w.reserve.tick())[0].type, 'rest_failed', 'tries again after the back-off');
    assert.equal((await w.reserve.receipts('aria')).length, 2);
    const w2 = await world({ agent: { policy: { rest: { idle_s: 1 } } } });
    await writeFile(join(gen(w2, 1), 'tasks', 'half.json'), JSON.stringify({ id: 'half', title: 'Half', status: 'in_progress' }));
    w2.clock.advance(10_000);
    assert.deepEqual(await w2.reserve.tick(), []);
    assert.equal((await w2.reserve.receipts('aria')).length, 0);
  });

  test('resting → cold after cold_after_s, by the same plain timer', async () => {
    const w = await world({ agent: { policy: { rest: { cold_after_s: 100 } } } });
    await w.reserve.rest('aria');
    w.clock.advance(50_000);
    await w.reserve.tick();
    assert.equal(w.reserve.state('aria'), 'resting');
    w.clock.advance(60_000);
    await w.reserve.tick();
    assert.equal(w.reserve.state('aria'), 'cold');
  });
});

describe('budgets are hard (the bell\'s law 6)', () => {
  const ask = (w, text, extra = {}) => w.reserve.ask('aria', { text, context: { door: 'a.example', face: 'aria', session_ref: S, ...extra } });

  test('turns: the third ask of a 2-turn budget is a deterministic refusal and the runtime is not called; another session has its own budget', async () => {
    const w = await world({ agent: { policy: { wake: { budget: { max_turns: 2, max_ms: 60000, max_cost_cents: 50 } } } } });
    await w.reserve.rest('aria');
    await w.reserve.wake(wakeA(w));
    let calls = 0;
    const real = w.local.ask;
    w.local.ask = async (...a) => { calls += 1; return real(...a); };
    assert.ok(!(await ask(w, 'who are you?')).refused);
    assert.ok(!(await ask(w, 'who are you?')).refused);
    const third = await ask(w, 'who are you?');
    assert.equal(third.refused, 'budget_turns');
    assert.match(third.text, /reached the limit/);
    assert.match(third.text, /a machine \(AI agent\)/, 'a refusal is still honest about what speaks');
    assert.equal(calls, 2);
    assert.ok(!(await ask(w, 'who are you?', { session_ref: 'b'.repeat(64) })).refused);
    assert.equal(calls, 3);
  });

  test('an ask can lower its budget but never raise it above the policy', async () => {
    const w = await world({ agent: { policy: { wake: { budget: { max_turns: 2, max_ms: 60000, max_cost_cents: 50 } } } } });
    await w.reserve.rest('aria');
    await w.reserve.wake(wakeA(w));
    const ask1 = (b) => w.reserve.ask('aria', { text: 'who are you?', context: { door: 'a.example', session_ref: S }, budget: b });
    assert.ok(!(await ask1({ max_turns: 100 })).refused);
    assert.ok(!(await ask1({ max_turns: 100 })).refused);
    assert.equal((await ask1({ max_turns: 100 })).refused, 'budget_turns');
    assert.equal((await ask(w, 'who are you?', { session_ref: 'c'.repeat(64) })).refused, null, 'a new session has its own budget');
    const once = () => w.reserve.ask('aria', { text: 'who are you?', context: { door: 'a.example', session_ref: 'd'.repeat(64) }, budget: { max_turns: 1 } });
    assert.equal((await once()).refused, null);
    assert.equal((await once()).refused, 'budget_turns', 'a caller may lower the limit');
  });

  test('time: a runtime that is too slow is cut off at max_ms with a refusal (and the caller gets control back promptly)', async () => {
    const w = await world({ agent: { policy: { wake: { budget: { max_turns: 6, max_ms: 150, max_cost_cents: 50 } } } } });
    await w.reserve.rest('aria');
    await w.reserve.wake(wakeA(w));
    const real = w.local.ask;
    w.local.ask = async (...a) => { await new Promise((r) => setTimeout(r, 600)); return real(...a); };
    const t0 = Date.now();
    const r = await ask(w, 'who are you?');
    assert.equal(r.refused, 'budget_time');
    assert.ok(Date.now() - t0 < 450);
    assert.equal((await ask(w, 'who are you?')).refused, 'budget_time', 'the session\'s time is spent');
  });

  test('cost: the usage a runtime reports is charged; once spent, the model server is not called again', async () => {
    const prices = { in_per_mtok_cents: 100, out_per_mtok_cents: 400 };
    const w = await world({ openai: true, openaiOptions: { prices }, mockOptions: { usage: { prompt_tokens: 3000, completion_tokens: 3000 } }, agent: { runtime: 'openai', policy: { wake: { budget: { max_turns: 6, max_ms: 60000, max_cost_cents: 1 } } } } });
    await w.reserve.rest('aria');
    await w.reserve.wake(wakeA(w));
    const first = await ask(w, 'who are you?');
    assert.equal(first.refused, null);
    assert.equal(w.mock.requests.length, 1);
    assert.ok(w.mock.requests[0].body.max_tokens <= 2350, 'the output cap was derived from the cost budget');
    const second = await ask(w, 'who are you?');
    assert.equal(second.refused, 'budget_cost');
    assert.equal(w.mock.requests.length, 1, 'no second call: 1.5 cents were charged against a 1 cent budget');
  });

  test('a cost budget the runtime cannot price is refused, not guessed — and the model server is not called', async () => {
    const w = await world({ openai: true, agent: { runtime: 'openai', policy: { wake: { budget: { max_turns: 6, max_ms: 60000, max_cost_cents: 5 } } } } });
    await w.reserve.rest('aria');
    await w.reserve.wake(wakeA(w));
    assert.equal((await ask(w, 'who are you?')).refused, 'budget_cost');
    assert.equal(w.mock.requests.length, 0);
  });

  test('ask on an agent that is not awake is refused with its state', async () => {
    const w = await world();
    await w.reserve.rest('aria');
    await assert.rejects(() => ask(w, 'hi'), (e) => e.code === 'not_active' && e.details.state === 'resting');
    await assert.rejects(() => w.reserve.ask('nobody', { text: 'hi' }), { code: 'unknown_agent' });
  });
});

describe('honest status: nothing is "awake" or "verified" before it is', () => {
  test('while a wake is in flight the state is "waking" (public: "waking"), and "awake" only after the probes passed', async () => {
    const w = await world();
    await w.reserve.rest('aria');
    const seen = [];
    const real = w.local.start;
    w.local.start = async (a) => { seen.push([w.reserve.state('aria'), w.reserve.publicView().agents[0].state, w.reserve.beacon().agents[0].state]); return real(a); };
    await w.reserve.wake(wakeA(w));
    assert.deepEqual(seen, [['waking', 'waking', 'waking']]);
    assert.deepEqual([w.reserve.state('aria'), w.reserve.publicView().agents[0].state, w.reserve.beacon().agents[0].state], ['active', 'awake', 'awake']);
  });

  test('during a rest the state is "going to rest" until the drill passed; "resting" only after', async () => {
    const seen = [];
    const hooks = { at: (name) => { if (['rest:preparing', 'rest:capsule_created', 'rest:replicated', 'rest:drilled', 'rest:ready_marked'].includes(name)) seen.push([name, w.reserve.state('aria'), w.reserve.publicView().agents[0].state]); } };
    const w = await world({ hooks });
    await w.reserve.rest('aria');
    assert.deepEqual(seen.map((s) => s[2]), ['going to rest', 'going to rest', 'going to rest', 'going to rest', 'going to rest']);
    assert.deepEqual(seen.map((s) => s[1]), ['preparing_rest', 'preparing_rest', 'verifying', 'verifying', 'verifying']);
    assert.equal(w.reserve.publicView().agents[0].state, 'resting');
  });

  test('beacon: names WHICH runtime is thinking, only while awake', async () => {
    const w = await world({ openai: true });
    assert.equal(w.reserve.beacon().agents[0].thinking_on, w.local.publicLabel);
    await w.reserve.rest('aria');
    assert.equal(w.reserve.beacon().agents[0].thinking_on, null);
    assert.equal(w.reserve.beacon().agents[0].state, 'resting');
  });
});
