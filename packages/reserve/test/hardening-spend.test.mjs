// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// Hardening wave RES-5 (+ HUB-4's Reserve side) · A SESSION IS NOT AN IDENTITY.
// The per-session budget is keyed by a session id the VISITOR chooses, so rotating the id used to buy unlimited turns, model time and cost, and to fill the owner's inbox.
// Now the agent has AGENT-WIDE caps over a rolling hour and a rolling day (policy.wake.agent_caps), persisted in the registry, refused with the same deterministic polite
// answer and NO model call; per-session budgets stay.
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { closeWorld, makeWorld, sha, wakeA } from './helpers/world.mjs';
import { cleanupAfterAll } from './helpers/tmp.mjs';
import { createFsStorage, createLocalRuntime, createReserve, normalizePolicy } from '../src/index.mjs';
import { scanForSecrets } from '../src/capsule-bridge.mjs';

cleanupAfterAll();
const worlds = [];
const world = async (o = {}) => { const w = await makeWorld({ plainKeys: true, ...o }); worlds.push(w); return w; };
after(async () => { for (const w of worlds) await closeWorld(w); });

const caps = (hour = {}, day = {}) => ({ wake: { budget: { max_turns: 2, max_ms: 60000, max_cost_cents: 50 }, agent_caps: { hour, day } } });
const ctx = (s) => ({ door: 'a.example', face: 'aria', session_ref: sha(s), project: 'project:a.example' });
const ask = (w, s, text = 'who are you?') => w.reserve.ask('aria', { text, context: ctx(s) });
const awake = async (w) => { await w.reserve.rest('aria'); await w.reserve.wake(wakeA(w)); return w; };
const spendOf = (w) => JSON.parse(readFileSync(join(w.dir, 'sanctuary/reserve/registry.json'), 'utf8')).agents.aria.spend;

describe('RES-5 · agent-wide caps: rotating session ids buy nothing', () => {
  test('40 rotating sessions get exactly the hourly turn cap — then a polite, honest refusal and NOT ONE more model call (PAʻA budget.mjs case 3)', async () => {
    const w = await world({ openai: true, openaiOptions: { prices: { in_per_mtok_cents: 0, out_per_mtok_cents: 0 } }, agent: { runtime: 'openai', policy: caps({ max_turns: 10 }) } });
    await awake(w);
    const out = [];
    for (let i = 0; i < 40; i++) out.push(await ask(w, `rot-${i}`));
    assert.equal(out.filter((a) => a.refused === null).length, 10, 'ten answers, whoever asked');
    assert.equal(w.mock.requests.length, 10, 'the model server was called ten times — and never again');
    const refused = out.filter((a) => a.refused !== null);
    assert.ok(refused.every((a) => a.refused === 'budget_turns' && a.window === 'hour' && a.events.length === 0 && a.usage === null), 'the same refusal code a bell already relays, plus which window');
    assert.match(refused[0].text, /everyone this hour/);
    assert.match(refused[0].text, /machine|AI|Aria/, 'and it still carries the honest machine marker');
  });

  test('the daily cap holds after the hour window has rolled; both lift as time passes (a spend counts for 60–65 minutes, and for a day)', async () => {
    const w = await world({ agent: { policy: caps({ max_turns: 100 }, { max_turns: 6 }) } });
    await awake(w);
    let n = 0;
    for (let i = 0; i < 8; i++) { if ((await ask(w, `d-${i}`)).refused === null) n++; w.clock.advance(60_000); }
    assert.equal(n, 6, 'six answers in the first 8 minutes');
    w.clock.advance(2 * 3_600_000);                                  // two hours later: the hour window is empty, the day window is not
    const day = await ask(w, 'd-later');
    assert.equal(day.refused, 'budget_turns');
    assert.equal(day.window, 'day');
    assert.match(day.text, /today/);
    w.clock.advance(24 * 3_600_000);                                  // a day and two hours after the first answers
    assert.equal((await ask(w, 'd-next-day')).refused, null, 'the day window has rolled');
  });

  test('the hour window rolls in 5-minute steps and never early: refused at 59 minutes, free after 66', async () => {
    const w = await world({ agent: { policy: caps({ max_turns: 3 }) } });
    await awake(w);
    for (let i = 0; i < 3; i++) assert.equal((await ask(w, `h-${i}`)).refused, null);
    assert.equal((await ask(w, 'h-x')).refused, 'budget_turns');
    w.clock.advance(59 * 60_000);
    assert.equal((await ask(w, 'h-59')).refused, 'budget_turns', 'a spend is held for the whole stated window');
    w.clock.advance(7 * 60_000);                                       // 66 minutes after the first answers
    assert.equal((await ask(w, 'h-66')).refused, null);
  });

  test('model time: sessions that each stay inside their own budget still stop at the agent-wide model-time cap', async () => {
    const w = await world({ agent: { policy: caps({ max_ms: 1000 }) } });
    const real = w.local.ask;
    w.local.ask = async (...a) => ({ ...(await real(...a)), usage: { turns: 1, ms: 400, cost_cents: 0 } });
    await awake(w);
    const out = [];
    for (let i = 0; i < 6; i++) out.push(await ask(w, `ms-${i}`));
    assert.deepEqual(out.map((a) => a.refused), [null, null, null, 'budget_time', 'budget_time', 'budget_time'], '3 × 400 ms ≥ 1000 ms');
    assert.equal(out[3].window, 'hour');
  });

  test('money: rotating sessions cannot spend past the agent-wide cost cap — the model server is not called again once it is reached', async () => {
    const prices = { in_per_mtok_cents: 100, out_per_mtok_cents: 400 };
    const w = await world({ openai: true, openaiOptions: { prices }, mockOptions: { usage: { prompt_tokens: 3000, completion_tokens: 3000 } }, agent: { runtime: 'openai', policy: caps({ max_cost_cents: 4 }) } });
    await awake(w);
    const out = [];
    for (let i = 0; i < 10; i++) out.push(await ask(w, `$-${i}`));
    assert.deepEqual(out.map((a) => a.refused), [null, null, null, ...Array(7).fill('budget_cost')], '1.5 cents a call: 4.5 ≥ 4 stops it after the third');
    assert.equal(w.mock.requests.length, 3, 'no fourth call');
    assert.equal(out[3].window, 'hour');
  });

  test('concurrent asks cannot all squeeze under the cap together: exactly the cap is answered', async () => {
    const w = await world({ agent: { policy: caps({ max_turns: 5 }) } });
    const real = w.local.ask;
    w.local.ask = async (...a) => { await new Promise((r) => setTimeout(r, 40)); return real(...a); };
    await awake(w);
    const out = await Promise.all(Array.from({ length: 12 }, (_, i) => ask(w, `c-${i}`)));
    assert.equal(out.filter((a) => a.refused === null).length, 5);
    assert.equal(out.filter((a) => a.refused === 'budget_turns').length, 7);
  });

  test('a failed model call is still a turn against the agent-wide cap (a stranger cannot make the model server work for free by making it fail)', async () => {
    const w = await world({ openai: true, mockOptions: { mode: 'http500' }, openaiOptions: { prices: { in_per_mtok_cents: 0, out_per_mtok_cents: 0 } }, agent: { runtime: 'openai', policy: caps({ max_turns: 4 }) } });
    await awake(w);
    const out = [];
    for (let i = 0; i < 8; i++) out.push(await ask(w, `f-${i}`));
    assert.deepEqual(out.map((a) => a.refused), ['runtime_error', 'runtime_error', 'runtime_error', 'runtime_error', ...Array(4).fill('budget_turns')]);
    assert.equal(w.mock.requests.length, 4);
  });

  test('per-session budgets remain: one session is still held to its own turns, and a successful ask reports its usage', async () => {
    const w = await world({ agent: { policy: caps({ max_turns: 100 }) } });
    await awake(w);
    const a1 = await ask(w, 'same');
    assert.equal(a1.refused, null);
    assert.deepEqual(Object.keys(a1.usage).sort(), ['cost_cents', 'ms', 'turns']);
    assert.equal(a1.usage.turns, 1);
    assert.equal((await ask(w, 'same')).refused, null);
    const third = await ask(w, 'same');
    assert.equal(third.refused, 'budget_turns');
    assert.equal(third.window, undefined, 'a per-session refusal does not claim to be agent-wide');
    assert.match(third.text, /this conversation/);
    // the per-session count survives a rest and a wake (the old code tried to reset it with a key that never matched)
    w.clock.advance(11 * 60_000);
    await w.reserve.tick();
    await w.reserve.wake(wakeA(w, { session: 'same' }));
    assert.equal((await ask(w, 'same')).refused, 'budget_turns');
  });
});

describe('RES-5 · the count is persisted, so a restart does not reset it', () => {
  const reopen = (w) => createReserve({
    dir: w.dir, ownerKeys: w.ownerKeys, refKey: w.refKey, clock: w.clock, tmpDir: w.tmpDir,
    storage: w.storageRoots.map((root) => createFsStorage({ root })),
    runtimes: { local: createLocalRuntime({ sandboxRoot: w.sandboxRoot, scan: scanForSecrets, clock: w.clock }) },
  });

  test('the first ask after quiet is written at once; a burst is coalesced and close() writes the rest; a new Reserve over the same folder is still refused', async () => {
    const w = await world({ agent: { policy: caps({ max_turns: 6 }) } });
    await awake(w);
    assert.equal(spendOf(w), undefined);
    await ask(w, 'p-0');
    assert.equal(spendOf(w).b.length, 1, 'written through the first time');
    assert.match(spendOf(w).b[0], /^\d+:1:\d+:\d+\.\d{6}$/);
    for (let i = 1; i < 6; i++) assert.equal((await ask(w, `p-${i}`)).refused, null);
    assert.equal((await ask(w, 'p-over')).refused, 'budget_turns', 'in memory the count is exact the moment it happens');
    await w.reserve.close();
    assert.equal(Number(spendOf(w).b[0].split(':')[1]), 6, 'close() wrote what was waiting');
    const again = reopen(w);
    worlds.push({ reserve: again });
    const r = await again.ask('aria', { text: 'who are you?', context: ctx('p-restart') });
    assert.equal(r.refused, 'budget_turns', 'a restart did not hand the visitor a fresh allowance');
    assert.equal(r.window, 'hour');
  });

  test('a policy written before the caps existed has none stored: the finite defaults apply, never "no cap" (120 turns an hour)', async () => {
    const w = await world();
    await awake(w);
    const path = join(w.dir, 'sanctuary/reserve/registry.json');
    const reg = JSON.parse(await readFile(path, 'utf8'));
    delete reg.agents.aria.policy.wake.agent_caps;
    writeFileSync(path, JSON.stringify(reg, null, 2) + '\n');
    let answered = 0;
    let last = null;
    for (let i = 0; i < 125; i++) { last = await ask(w, `legacy-${i}`); if (last.refused === null) answered++; }
    assert.equal(answered, 120);
    assert.equal(last.window, 'hour');
  });
});

describe('RES-5 · the policy', () => {
  test('agent_caps: finite defaults, partial settings merge with them, bad values and unknown fields are refused', () => {
    const d = normalizePolicy({}).wake.agent_caps;
    assert.deepEqual(d, { hour: { max_turns: 120, max_ms: 1_800_000, max_cost_cents: 100 }, day: { max_turns: 600, max_ms: 7_200_000, max_cost_cents: 300 } });
    assert.deepEqual(normalizePolicy({ wake: { agent_caps: { hour: { max_turns: 7 } } } }).wake.agent_caps, { hour: { ...d.hour, max_turns: 7 }, day: d.day });
    assert.deepEqual(normalizePolicy(normalizePolicy({ wake: { agent_caps: { day: { max_cost_cents: 0 } } } })).wake.agent_caps.day.max_cost_cents, 0, 'normalising twice changes nothing; 0 is allowed (it mutes or forbids spending)');
    for (const bad of [null, 'x', [], { week: {} }, { hour: 'x' }, { hour: { max_turns: -1 } }, { hour: { max_turns: 1.5 } }, { hour: { max_turns: NaN } }, { hour: { max_turns: Infinity } }, { hour: { max_ms: 'a' } }, { day: { max_cost_cents: 1e12 } }, { hour: { max_turns: 1, bogus: 1 } }]) {
      assert.throws(() => normalizePolicy({ wake: { agent_caps: bad } }), { code: /bad_policy|unknown_field/ }, JSON.stringify(bad));
    }
  });
});

describe('RES-5 · the owner\'s inbox is not filled by throw-away sessions (PAʻA visitor-writes.mjs)', () => {
  test('205 notes from rotating sessions in one hour: 20 are kept, the rest are refused politely — and an hour later a real visitor is heard', async () => {
    const w = await world({ agent: { policy: caps({ max_turns: 5000 }, { max_turns: 5000 }) } });
    await awake(w);
    let kept = 0;
    let last = null;
    for (let i = 0; i < 205; i++) { last = await ask(w, `junk-${i}`, `remember that junk note number ${i} zq${i}`); if (/passed your note/.test(last.text)) kept++; }
    assert.equal(kept, 20, 'the door takes 20 notes an hour');
    assert.match(last.text, /a lot of notes lately/);
    w.clock.advance(61 * 60_000);
    const real = await ask(w, 'real-visitor', 'remember that the gate hinge squeaks');
    assert.match(real.text, /passed your note/, 'the next real note is not locked out');
    const lines = (await readFile(join(w.sandboxRoot, 'aria', 'g0002', 'project-packs/a.example/inbox/proposals.jsonl'), 'utf8')).trim().split('\n');
    assert.equal(lines.length, 21);
  });
});
