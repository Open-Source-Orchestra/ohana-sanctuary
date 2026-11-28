// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// Helpers of the L24 law test (laws/session-is-not-identity): spend is capped per AGENT and per HUB, not only per session, and an address is the socket (or the one header the owner NAMED), never a claim.
// Not a test file. Every check returns a list of SENTENCES that say what is wrong (empty = the law holds), each starting with the tag of the check, and the very same check is handed the mutants.
//   · the Reserve    capsWorld(code, …) builds a real Reserve from ANY copy of packages/reserve (the real one, or a throw-away copy with ONE line broken) with the local runtime or the openai-compatible runtime in
//                    front of a mock model; checks: rotation (+ no-model, same-refusal) · time · cost · concurrent · persisted (+ rolling) · legacy · mute · defaults · per-session · failed-calls
//   · the hubs       hubCode(t, kind, patches) → hub-local, or the Worker template behind the bell's fake-Durable-Object harness; startHub(code, knobs); requests carry a REAL socket source address (127.0.0.n —
//                    every address of 127/8 is this machine) or the one header the Worker believes; checks: address-flood · framed · named-header · fair-share · per-session; and the bell's caps in a loop with a
//                    mock Reserve (hub-cap · agent-cap · mute-cap · in-flight · default-finite)
//   · the real stack bootStack(t, …): a door built with the real `ohana`, the model on a mock server, small caps, `ohana hub dev` + `ohana bell run` as child processes
//   · static         lintGates(files): the model is reached only through the caps, the books are keyed by agent and hub, an address comes from the socket or one named header
//   · judges         judgeRotation · judgeFlood · judgeCapacity · lintGates are PURE: a log or a source that breaks the law can be handed to them
import { cpSync, mkdirSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync, chmodSync, existsSync } from 'node:fs';
import { createServer as createNetServer } from 'node:net';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash, randomBytes } from 'node:crypto';
import http from 'node:http';
import { REPO, OHANA_BIN, tmp, sleep, until, freePort, withTimeout } from './env.mjs';
import { ohana, startLong } from './proc.mjs';
import { buildDoor, readJson } from './door.mjs';
import { startMockModel } from './mock-model.mjs';
import { tokenize, matching } from './lint-core.mjs';
import { applyPatches } from './no-ai-delete-helpers.mjs';
import * as REAL_IMPL from '../../packages/reserve/src/index.mjs';
import * as REAL_POLICY from '../../packages/reserve/src/policy.mjs';
import { scanForSecrets } from '../../packages/reserve/src/capsule-bridge.mjs';
import { testClock, writePack, standardProbes } from '../../packages/reserve/test/helpers/world.mjs';
import { startMock } from '../../packages/reserve/test/helpers/mock-openai.mjs';
import { createHubLocal as REAL_HUB_LOCAL } from '../../packages/bell/src/hub-local.mjs';
import { createBell as REAL_BELL } from '../../packages/bell/src/bell.mjs';
import { DEFAULT_STRINGS } from '../../packages/bell/src/strings.mjs';
import { DEFAULT_CAPS as BELL_DEFAULT_CAPS } from '../../packages/bell/src/limits.mjs';
import { startWorkerHarness, WORKER_PATH } from '../../packages/bell/test/worker-harness.mjs';
import { createMockReserve } from '../../packages/bell/test/mock-reserve.mjs';

export { REAL_POLICY, BELL_DEFAULT_CAPS, DEFAULT_STRINGS };
export const sha = (s) => createHash('sha256').update(String(s)).digest('hex');
const rhex = (n = 4) => randomBytes(n).toString('hex');
const ok200 = (r) => r.status === 200;
const BELL_SRC = join(REPO, 'packages', 'bell', 'src');
const RESERVE_SRC = join(REPO, 'packages', 'reserve', 'src');

/** Run `fn(arg)` and return its result; the `cleanup` list runs afterwards whatever happens (reverse order, each one best effort). */
async function using(fn) {
  const cleanup = [];
  try { return await fn((c) => cleanup.push(c)); } finally { for (const c of cleanup.reverse()) { try { await c(); } catch { /* best effort */ } } }
}

// ═══════════════════════════════════════════════════ THE RESERVE ═══════════════════════════════════════════════════
// ───────────────────────────────────────── the code under test: real, or a copy with ONE line broken ─────────────────────────────────────────
/** → { label, impl (its index.mjs), policy (its policy.mjs), src }. `patches` = [[file under packages/reserve/src, from, to], …]; each `from` must occur exactly once (applyPatches fails loudly otherwise). */
export async function reserveCode(t, patches = null) {
  if (!patches) return { label: 'the Reserve', impl: REAL_IMPL, policy: REAL_POLICY, src: RESERVE_SRC, real: true };
  const root = tmp(t, 'ohana-l24-reserve-');
  mkdirSync(join(root, 'packages', 'reserve'), { recursive: true });
  cpSync(RESERVE_SRC, join(root, 'packages', 'reserve', 'src'), { recursive: true });
  cpSync(join(REPO, 'packages', 'reserve', 'package.json'), join(root, 'packages', 'reserve', 'package.json'));
  symlinkSync(join(REPO, 'packages', 'capsule-core'), join(root, 'packages', 'capsule-core'));   // one engine, whichever copy of the Reserve asks it
  const src = join(root, 'packages', 'reserve', 'src');
  applyPatches(src, patches);
  const [impl, policy] = await Promise.all([import(pathToFileURL(join(src, 'index.mjs')).href), import(pathToFileURL(join(src, 'policy.mjs')).href)]);
  return { label: 'the Reserve (mutant)', impl, policy, src, root };
}

// ───────────────────────────────────────── a world: a real Reserve, one synthetic agent, a model we can count ─────────────────────────────────────────
export const ZERO_PRICES = { in_per_mtok_cents: 0, out_per_mtok_cents: 0 };
export const PRICES = { in_per_mtok_cents: 100, out_per_mtok_cents: 400 };       // with the mock's 3 000 + 3 000 tokens: 1.5 ¢ a call
/** a policy the way an owner passes it to register(): per-session budget (turns) and agent-wide caps; whatever is not named keeps its (finite) default */
export const POLICY = (caps = {}, perSession = null) => ({ wake: { ...(perSession ? { budget: { max_turns: perSession, max_ms: 60000, max_cost_cents: 50 } } : {}), agent_caps: { hour: caps.hour ?? {}, day: caps.day ?? {} } } });

/**
 * A Reserve (from `code`) with a synthetic agent "aria". runtime 'local' (the brain; the counter = asks that reached the runtime) or 'openai' (the openai-compatible runtime in front of a mock model server;
 * the counter = the requests the SERVER saw). `delayMs` makes a call take time (so concurrent asks really overlap), `reportMs` makes the runtime report that much model time per call.
 * → { reserve, ask(sessionName, text?), calls(), seen { attempts, budgets }, wake(), registry(), editRegistry(fn), reopen(), clock, mock, close() }
 */
export async function capsWorld(code, o = {}) {
  const { runtime = 'local', policy, mock: mockOpts = {}, prices = ZERO_PRICES, delayMs = 0, reportMs = null, slug = 'aria' } = o;
  const { impl } = code;
  const dir = tmp(null, 'ohana-l24-rw-');
  const clock = o.clock ?? testClock();
  const { ownerKeys, refKey } = await impl.initKeys(dir);
  const storageRoots = ['a', 'b'].map((c) => join(dir, 'copies', c));
  const sandboxRoot = join(dir, 'sanctuary', 'sandboxes');
  const tmpDir = join(dir, 'tmp'); mkdirSync(tmpDir, { recursive: true });
  const mock = runtime === 'openai' ? await startMock({ delayMs, ...mockOpts }) : null;
  const seen = { attempts: 0, budgets: [] };
  const wrap = (rt) => {
    const real = rt.ask;
    rt.ask = async (...a) => {
      seen.attempts++; seen.budgets.push({ ...(a[1]?.budget ?? {}) });
      if (delayMs && !mock) await sleep(delayMs);
      const out = await real(...a);
      return reportMs === null ? out : { ...out, usage: { turns: 1, ms: reportMs, cost_cents: 0 } };
    };
    return rt;
  };
  const build = () => {
    const runtimes = { local: wrap(impl.createLocalRuntime({ sandboxRoot, scan: scanForSecrets, clock })) };
    if (mock) runtimes.openai = wrap(impl.createOpenAIRuntime({ sandboxRoot, baseUrl: mock.url, model: 'mock-model', auth: 'none', clock, prices }));
    return impl.createReserve({ dir, ownerKeys, refKey, runtimes, storage: storageRoots.map((root, i) => impl.createFsStorage({ root, name: `fs-${i}` })), clock, tmpDir });
  };
  const w = { code, impl, dir, clock, mock, seen, slug, reserves: [], reserve: build() };
  w.reserves.push(w.reserve);
  try {
    const pack = join(dir, 'pack');
    await writePack(pack);
    await w.reserve.register({ slug, name: 'Aria', emoji: '🌺', role: 'door steward', srcDir: pack, faces: ['aria'], doors: ['a.example', 'b.example'], probes: await standardProbes(pack), ...(runtime === 'openai' ? { runtime: 'openai' } : {}), ...(policy ? { policy } : {}) });
  } catch (e) { await w.close?.(); rmSync(dir, { recursive: true, force: true }); await mock?.close(); throw e; }
  const regPath = join(dir, 'sanctuary', 'reserve', 'registry.json');
  w.ask = (sess, text = 'who are you?') => w.reserve.ask(slug, { text, context: { door: 'a.example', face: 'aria', session_ref: sha(sess), project: 'project:a.example' } });
  w.calls = () => (mock ? mock.requests.length : seen.attempts);
  w.wake = async () => { await w.reserve.rest(slug); await w.reserve.wake(w.reserve.makeWakeRequest({ agent: slug, door: 'a.example', face: 'aria', project: 'project:a.example', hydrate: 'project', session: 'visitor-session-1', message: 'hello' })); };
  w.registry = () => JSON.parse(readFileSync(regPath, 'utf8'));
  /** what an owner's editor does to a STOPPED reserve's registry: fn(entry) edits the agent's entry in place */
  w.editRegistry = (fn) => { const r = w.registry(); fn(r.agents[slug]); writeFileSync(regPath, JSON.stringify(r, null, 2) + '\n'); };
  /** a restart: a NEW Reserve over the same folder, keys, copies and clock (close() the old one first — it writes the spend it still holds) */
  w.reopen = () => { const r = build(); w.reserves.push(r); w.reserve = r; return r; };
  w.close = async () => { for (const r of w.reserves) { try { await r.close(); } catch { /* best effort */ } } await mock?.close(); rmSync(dir, { recursive: true, force: true }); };
  return w;
}
async function withWorld(code, o, fn) {
  const w = await capsWorld(code, o);
  try { return await fn(w); } finally { await w.close(); }
}
const turnsOfLedger = (entry) => (entry?.spend?.b ?? []).reduce((n, s) => n + Number(String(s).split(':')[1] || 0), 0);

// ───────────────────────────────────────── pure judges ─────────────────────────────────────────
const refusalKey = (o) => JSON.stringify([o.refused, o.window ?? null, o.text, o.events, o.usage, o.declined]);
/**
 * (rotation) `outs` = what ask() returned, in order, for visitors who each rotate sessions; `counter[i]` = the model-call counter right after ask i; `cap` = how many answers the agent-wide cap allows.
 * The law: exactly `cap` answered, none after the first refusal, the model was called exactly that often and never again, and EVERY refusal is the same polite deterministic line.
 */
export function judgeRotation({ outs, counter, cap, marker, what, window = 'hour', code = 'budget_turns', expectCalls = cap }) {
  const p = [];
  const answered = outs.filter((o) => o.refused === null);
  const refused = outs.filter((o) => o.refused !== null);
  const first = outs.findIndex((o) => o.refused !== null);
  if (answered.length !== cap) p.push(`[rotation] ${what}: ${answered.length} of ${outs.length} asks were answered; the agent-wide cap allows ${cap} (a visitor who rotates sessions must buy nothing more)`);
  if (first >= 0 && outs.slice(first).some((o) => o.refused === null)) p.push(`[rotation] ${what}: an ask was answered AFTER the cap had been reached`);
  if (!refused.length) p.push(`[rotation] ${what}: nothing was refused`);
  const calls = counter[counter.length - 1] ?? 0;
  if (calls !== expectCalls) p.push(`[no-model] ${what}: the model was called ${calls} time(s); expected exactly ${expectCalls}`);
  const before = first > 0 ? counter[first - 1] : 0;
  if (first >= 0 && calls !== before) p.push(`[no-model] ${what}: the model-call counter moved from ${before} to ${calls} while asks were being refused`);
  const keys = new Set(refused.map(refusalKey));
  if (keys.size > 1) p.push(`[same-refusal] ${what}: ${keys.size} different refusals — the refusal must be one polite deterministic line, whoever asks`);
  const r = refused[0];
  if (r) {
    if (r.refused !== code) p.push(`[same-refusal] ${what}: the refusal says ${JSON.stringify(r.refused)}; expected ${JSON.stringify(code)}`);
    if (window !== undefined && r.window !== window) p.push(`[same-refusal] ${what}: the refusal says window ${JSON.stringify(r.window)}; expected ${JSON.stringify(window)} (an agent-wide refusal names its window)`);
    if (r.events?.length || r.usage !== null || r.declined !== null) p.push(`[same-refusal] ${what}: a refusal carried events, usage or a declined answer`);
    if (!String(r.text).includes(marker)) p.push(`[same-refusal] ${what}: the refusal lacks the machine marker`);
    if (typeof r.text !== 'string' || r.text.length < 20 || r.text.length > 400) p.push(`[same-refusal] ${what}: the refusal is not one short sentence`);
  }
  return p;
}

// ───────────────────────────────────────── the checks ─────────────────────────────────────────
const ROT_CAP = 5;
/** (rotation · no-model · same-refusal) 12 visitors × 2 asks, each session inside its own budget, under an agent-wide cap of 5 turns an hour — on the local runtime and on the openai-compatible one. */
export async function rotationProblems(code) {
  const p = [];
  for (const runtime of ['local', 'openai']) {
    await withWorld(code, { runtime, policy: POLICY({ hour: { max_turns: ROT_CAP } }, 2) }, async (w) => {
      await w.wake();
      const outs = []; const counter = [];
      for (let i = 0; i < 12; i++) for (let k = 0; k < 2; k++) { outs.push(await w.ask(`rot-${i}`, `who are you, visitor number ${i}, question ${k}?`)); counter.push(w.calls()); }   // every visitor says something else: a refusal must not depend on the words
      p.push(...judgeRotation({ outs, counter, cap: ROT_CAP, marker: w.impl.honestMarker('Aria'), what: `${runtime} runtime, 12 rotating sessions × 2 asks` }));
    });
  }
  return p;
}
/** (time) model time: sessions that each stay inside their own budget still stop at the agent-wide cap of 1 000 ms; the runtime is handed only what the window has left. */
export async function timeProblems(code) {
  const p = [];
  await withWorld(code, { runtime: 'local', policy: POLICY({ hour: { max_ms: 1000 } }), reportMs: 400 }, async (w) => {
    await w.wake();
    const outs = []; const counter = [];
    for (let i = 0; i < 8; i++) { outs.push(await w.ask(`ms-${i}`)); counter.push(w.calls()); }
    p.push(...judgeRotation({ outs, counter, cap: 3, code: 'budget_time', marker: w.impl.honestMarker('Aria'), what: 'model time (400 ms a call, cap 1 000 ms an hour)' }).map((s) => s.replace(/^\[(rotation|no-model|same-refusal)\]/, '[time]')));
    const given = w.seen.budgets.map((b) => b.max_ms);
    if (given[2] > 200) p.push(`[time] the third ask was handed ${given[2]} ms of model time; the window had 200 ms left (the runtime's own budget must be cut to what the cap leaves)`);
  });
  return p;
}
/** (cost) money: a priced model at 1.5 ¢ a call under an agent-wide cap of 4 ¢ an hour: three answers, then the server is not called again. */
export async function costProblems(code) {
  const p = [];
  await withWorld(code, { runtime: 'openai', prices: PRICES, mock: { usage: { prompt_tokens: 3000, completion_tokens: 3000 } }, policy: POLICY({ hour: { max_cost_cents: 4 } }) }, async (w) => {
    await w.wake();
    const outs = []; const counter = [];
    for (let i = 0; i < 10; i++) { outs.push(await w.ask(`$-${i}`)); counter.push(w.calls()); }
    p.push(...judgeRotation({ outs, counter, cap: 3, code: 'budget_cost', marker: w.impl.honestMarker('Aria'), what: 'cost (1.5 ¢ a call, cap 4 ¢ an hour)' }).map((s) => s.replace(/^\[(rotation|no-model|same-refusal)\]/, '[cost]')));
  });
  return p;
}
/** (concurrent) fourteen asks AT ONCE from fourteen sessions under a cap of 5: exactly 5 reach the model (the check and the count are one tick) — on both runtimes. */
export async function concurrentProblems(code) {
  const p = [];
  for (const runtime of ['local', 'openai']) {
    await withWorld(code, { runtime, delayMs: 40, policy: POLICY({ hour: { max_turns: 5 } }) }, async (w) => {
      await w.wake();
      const outs = await Promise.all(Array.from({ length: 14 }, (_, i) => w.ask(`c-${i}`)));
      const answered = outs.filter((o) => o.refused === null).length;
      if (answered !== 5) p.push(`[concurrent] ${runtime} runtime: ${answered} of 14 simultaneous asks were answered; the cap is 5 (asks in flight must count)`);
      if (w.calls() !== 5) p.push(`[concurrent] ${runtime} runtime: the model was called ${w.calls()} times; expected exactly 5`);
      const keys = new Set(outs.filter((o) => o.refused !== null).map(refusalKey));
      if (keys.size !== 1) p.push(`[concurrent] ${runtime} runtime: the ${14 - answered} refusals were ${keys.size} different lines`);
    });
  }
  return p;
}
/**
 * (persisted · rolling) caps 4 an hour / 6 a day. Four answers, then a RESTART (a new Reserve over the same folder): still refused, no model call, the ledger in the registry says 4 turns; 59 minutes later
 * still refused (a spend is held for the whole window); at 66 minutes the hour is free again but the DAY holds (two more answers, then a refusal that names the day); 22 hours on the day still holds; after 25 hours it lets
 * a visitor through.
 */
export async function persistedProblems(code) {
  const p = [];
  await withWorld(code, { runtime: 'openai', policy: POLICY({ hour: { max_turns: 4 }, day: { max_turns: 6 } }) }, async (w) => {
    const marker = w.impl.honestMarker('Aria');
    await w.wake();
    let n = 0; const fresh = () => `p-${n++}`;
    for (let i = 0; i < 4; i++) { const o = await w.ask(fresh()); if (o.refused !== null) p.push(`[persisted] ask ${i + 1} of 4 was refused (${o.refused}) before the cap`); }
    await w.reserve.close();
    const turns = turnsOfLedger(w.registry().agents.aria);
    if (turns !== 4) p.push(`[persisted] the registry's spend ledger holds ${turns} turn(s) after four answers and a clean close; expected 4`);
    w.reopen();
    const calls0 = w.calls();
    const again = await w.ask(fresh());
    if (again.refused !== 'budget_turns' || again.window !== 'hour') p.push(`[persisted] after a RESTART the next visitor was ${again.refused === null ? 'answered' : 'refused with ' + JSON.stringify([again.refused, again.window])}; the count must survive the restart (expected budget_turns / hour)`);
    if (w.calls() !== calls0) p.push('[persisted] after a restart a refused ask still reached the model');
    w.clock.advance(59 * 60_000);
    const late = await w.ask(fresh());
    if (late.refused !== 'budget_turns' || late.window !== 'hour') p.push(`[persisted] 59 minutes after the spend the hour window had already let go (${late.refused === null ? 'answered' : JSON.stringify([late.refused, late.window])}): a spend is held for the whole window`);
    w.clock.advance(7 * 60_000);
    const free = [await w.ask(fresh()), await w.ask(fresh())];
    if (free.some((o) => o.refused !== null)) p.push(`[persisted] 66 minutes after the spend the hour window did not roll: ${JSON.stringify(free.map((o) => [o.refused, o.window]))}`);
    const day = await w.ask(fresh());
    if (day.refused !== 'budget_turns' || day.window !== 'day') p.push(`[persisted] with six turns spent in the day the next ask was ${day.refused === null ? 'answered' : JSON.stringify([day.refused, day.window])}; expected a refusal that names the day`);
    if (day.window === 'day' && !String(day.text).includes(marker)) p.push('[persisted] the day refusal lacks the machine marker');
    w.clock.advance(21 * 3_600_000);
    const still = await w.ask(fresh());
    if (still.refused === null) p.push('[persisted] 22 hours after the first spend the day window had already let go');
    w.clock.advance(3 * 3_600_000);
    const next = await w.ask(fresh());
    if (next.refused !== null) p.push(`[persisted] 25 hours after the first spend the day window did not roll (${JSON.stringify([next.refused, next.window])})`);
  });
  return p;
}
/** (legacy) an entry written BEFORE the caps existed has none stored: the finite defaults apply, never "no cap". */
export async function legacyProblems(code) {
  const p = [];
  const d = code.policy.DEFAULT_AGENT_CAPS;
  for (const [what, v] of [['undefined', undefined], ['null', null], ['{}', {}], ['{ agent_caps: undefined }', { agent_caps: undefined }]]) {
    const c = code.policy.agentCaps(v);
    if (JSON.stringify(c) !== JSON.stringify(d)) p.push(`[legacy] agentCaps(${what}) is ${JSON.stringify(c)}; a policy without caps gets the finite defaults ${JSON.stringify(d)}`);
  }
  await withWorld(code, { runtime: 'local' }, async (w) => {
    await w.wake();
    w.editRegistry((e) => { delete e.policy.wake.agent_caps; });
    const limit = d.hour.max_turns;
    let answered = 0; let last = null;
    for (let i = 0; i < limit + 5; i++) { last = await w.ask(`legacy-${i}`); if (last.refused === null) answered++; }
    if (answered !== limit) p.push(`[legacy] an entry without agent_caps answered ${answered} of ${limit + 5} rotating visitors in the hour; the default cap is ${limit} (never "no cap")`);
    if (last?.window !== 'hour') p.push(`[legacy] the refusal of an entry without agent_caps did not name the hour window (${JSON.stringify(last?.window)})`);
  });
  return p;
}
/**
 * (malformed) the registry is the owner's file and, until a command-line knob exists, the only place an owner can set caps — so what a hand-edited MISTAKE does matters. A malformed `agent_caps` must never mean
 * "no cap" (RES-7's class: a non-number makes `s.turns >= cap` always false) and must be refused as a ReserveError, not leak a bare TypeError. 125 rotating visitors per shape; answers ≤ the default hour.
 * → sentences ([malformed]). THIS IS AN OPEN FINDING today (RES-5b, see the test): the check is marked `todo` there.
 */
export async function malformedCapsProblems(code) {
  const p = [];
  const limit = code.policy.DEFAULT_AGENT_CAPS.hour.max_turns;
  const full = (hour) => ({ hour, day: { max_turns: 600, max_ms: 7_200_000, max_cost_cents: 300 } });
  const shapes = {
    'a cap that is not a number (max_turns: "abc")': full({ max_turns: 'abc', max_ms: 1_800_000, max_cost_cents: 100 }),
    'only an hour (no day)': { hour: { max_turns: 3, max_ms: 1_800_000, max_cost_cents: 100 } },
    'a string instead of an object': 'none',
    'false': false,
    'an hour that is null': full(null),
  };
  for (const [what, caps] of Object.entries(shapes)) {
    await withWorld(code, { runtime: 'local' }, async (w) => {
      await w.wake();
      w.editRegistry((e) => { e.policy.wake.agent_caps = caps; });
      let answered = 0; const bare = new Set();
      for (let i = 0; i < limit + 5; i++) {
        try { const o = await w.ask(`bad-${i}`); if (o.refused === null) answered++; } catch (e) { if (typeof e?.code !== 'string') bare.add(e?.name ?? 'Error'); }
        if (bare.size && i >= 2) break;          // an ask that cannot even be judged needs no 125 repetitions
      }
      if (answered > limit) p.push(`[malformed] agent_caps = ${what}: ${answered} of ${limit + 5} rotating visitors were answered; the default hour is ${limit} — a malformed cap must never mean "no cap"`);
      if (bare.size) p.push(`[malformed] agent_caps = ${what}: ask() threw a bare ${[...bare].join('/')} instead of a ReserveError (a clear refusal with a code)`);
    });
  }
  return p;
}
/** (mute) a cap of 0 mutes: turns, model time and (on a paid model) cost — and a cap of 1 lets exactly one through. */
export async function muteProblems(code) {
  const p = [];
  for (const [what, caps, c, win] of [['turns an hour = 0', { hour: { max_turns: 0 } }, 'budget_turns', 'hour'], ['model time an hour = 0', { hour: { max_ms: 0 } }, 'budget_time', 'hour'], ['turns a day = 0', { day: { max_turns: 0 } }, 'budget_turns', 'day']]) {
    await withWorld(code, { runtime: 'local', policy: POLICY(caps) }, async (w) => {
      await w.wake();
      const outs = []; for (let i = 0; i < 4; i++) outs.push(await w.ask(`mute-${i}`));
      if (outs.some((o) => o.refused !== c || o.window !== win)) p.push(`[mute] ${what}: the asks were ${JSON.stringify(outs.map((o) => [o.refused, o.window]))}; expected every one refused as ${c} / ${win}`);
      if (w.calls() !== 0) p.push(`[mute] ${what}: ${w.calls()} model call(s) although the cap is 0`);
    });
  }
  await withWorld(code, { runtime: 'openai', prices: PRICES, mock: { usage: { prompt_tokens: 3000, completion_tokens: 3000 } }, policy: POLICY({ hour: { max_cost_cents: 0 } }) }, async (w) => {
    await w.wake();
    const outs = []; for (let i = 0; i < 4; i++) outs.push(await w.ask(`free-${i}`));
    if (w.calls() !== 0) p.push(`[mute] a cost cap of 0 on a paid model: ${w.calls()} call(s) reached the server`);
    if (outs.some((o) => o.refused === null)) p.push('[mute] a cost cap of 0 on a paid model answered a visitor');
    if (new Set(outs.map(refusalKey)).size !== 1) p.push('[mute] the refusals of a cost cap of 0 are not one line');
  });
  await withWorld(code, { runtime: 'local', policy: POLICY({ hour: { max_turns: 1 } }) }, async (w) => {
    await w.wake();
    const outs = []; for (let i = 0; i < 3; i++) outs.push(await w.ask(`one-${i}`));
    if (outs.filter((o) => o.refused === null).length !== 1) p.push(`[mute] control: a cap of 1 let ${outs.filter((o) => o.refused === null).length} through (expected exactly 1)`);
  });
  return p;
}
/** (defaults) the defaults are finite, whole, positive, an hour never above its day, stored on every new agent, and junk never turns into "no cap". */
export function defaultsProblems(code) {
  const p = [];
  const d = code.policy.DEFAULT_AGENT_CAPS;
  for (const w of ['hour', 'day']) for (const k of ['max_turns', 'max_ms', 'max_cost_cents']) {
    const v = d?.[w]?.[k];
    if (!Number.isInteger(v) || v <= 0 || v >= 1e9) p.push(`[defaults] DEFAULT_AGENT_CAPS.${w}.${k} is ${JSON.stringify(v)}; a default cap is a finite whole number above zero`);
  }
  for (const k of ['max_turns', 'max_ms', 'max_cost_cents']) if (!(d?.hour?.[k] <= d?.day?.[k])) p.push(`[defaults] the hour's ${k} (${d?.hour?.[k]}) is above the day's (${d?.day?.[k]})`);
  const norm = (input) => { try { return code.impl.normalizePolicy(input).wake.agent_caps; } catch (e) { p.push(`[defaults] normalising ${JSON.stringify(input)} threw ${e.code ?? e.name}: ${String(e.message).slice(0, 90)} — the defaults must be valid caps`); return null; } };
  const n = norm({});
  if (n && JSON.stringify(n) !== JSON.stringify(d)) p.push(`[defaults] a policy with no caps normalises to ${JSON.stringify(n)}, not to the defaults`);
  if (JSON.stringify(code.impl.DEFAULT_POLICY.wake.agent_caps) !== JSON.stringify(d)) p.push('[defaults] DEFAULT_POLICY.wake.agent_caps is not the defaults');
  const partial = norm({ wake: { agent_caps: { hour: { max_turns: 7 } } } });
  if (partial && (partial.hour.max_turns !== 7 || partial.hour.max_ms !== d.hour.max_ms || JSON.stringify(partial.day) !== JSON.stringify(d.day))) p.push(`[defaults] a partial setting does not merge with the defaults: ${JSON.stringify(partial)}`);
  for (const bad of [{ hour: { max_turns: Infinity } }, { hour: { max_turns: NaN } }, { hour: { max_turns: -1 } }, { hour: { max_turns: 'unlimited' } }, { hour: { max_turns: null } }, { hour: { max_turns: 1e12 } }, { hour: { max_ms: 1.5 } }, { day: { max_cost_cents: 'free' } }, null, 'none', []]) {
    let threw = false;
    try { code.impl.normalizePolicy({ wake: { agent_caps: bad } }); } catch { threw = true; }
    if (!threw) p.push(`[defaults] a junk cap ${JSON.stringify(bad)} was accepted by the policy (junk must be refused, never read as "no cap")`);
  }
  return p;
}
/** (per-session) the per-session budget stays on top of the agent-wide cap, and the two are told apart: a session over its OWN budget gets the per-conversation line (no window); the cap is shared by everyone. */
export async function perSessionProblems(code) {
  const p = [];
  await withWorld(code, { runtime: 'local', policy: POLICY({ hour: { max_turns: 3 } }, 2) }, async (w) => {
    await w.wake();
    const a = [await w.ask('ps-a'), await w.ask('ps-a'), await w.ask('ps-a')];
    if (a[0].refused !== null || a[1].refused !== null) p.push(`[per-session] a session was refused inside its own budget (${JSON.stringify(a.map((o) => o.refused))})`);
    if (a[2].refused !== 'budget_turns' || a[2].window !== undefined) p.push(`[per-session] a third ask in a session whose budget is 2 turns was ${a[2].refused === null ? 'answered' : JSON.stringify([a[2].refused, a[2].window])}; expected the per-conversation refusal (no window)`);
    const b = [await w.ask('ps-b'), await w.ask('ps-b')];
    if (b[0].refused !== null) p.push('[per-session] a second session did not get its own budget while the agent-wide cap had room');
    if (b[1].refused !== 'budget_turns' || b[1].window !== 'hour') p.push(`[per-session] the third answer of the hour was ${b[1].refused === null ? 'given' : JSON.stringify([b[1].refused, b[1].window])}; expected the agent-wide refusal that names the hour`);
    if (a[2].text === b[1].text) p.push('[per-session] the per-conversation refusal and the agent-wide refusal are the same words; a visitor cannot tell whose budget is spent');
  });
  return p;
}
/** (failed-calls) a model call that FAILS is still a turn against the cap: a stranger cannot make the model server work for free by making it fail. */
export async function failedCallsProblems(code) {
  const p = [];
  await withWorld(code, { runtime: 'openai', mock: { mode: 'http500' }, policy: POLICY({ hour: { max_turns: 4 } }) }, async (w) => {
    await w.wake();
    const outs = []; for (let i = 0; i < 8; i++) outs.push(await w.ask(`f-${i}`));
    if (w.calls() !== 4) p.push(`[failed-calls] eight asks against a failing model server made ${w.calls()} request(s); the cap is 4 turns, failed or not`);
    const tail = outs.slice(4);
    if (tail.some((o) => o.refused !== 'budget_turns' || o.window !== 'hour')) p.push(`[failed-calls] after four failures the next asks were ${JSON.stringify(tail.map((o) => [o.refused, o.window]))}; expected the agent-wide refusal`);
  });
  return p;
}
export const RESERVE_CHECKS = Object.freeze({ rotation: rotationProblems, 'no-model': rotationProblems, 'same-refusal': rotationProblems, time: timeProblems, cost: costProblems, concurrent: concurrentProblems, persisted: persistedProblems, legacy: legacyProblems, mute: muteProblems, defaults: async (c) => defaultsProblems(c), 'per-session': perSessionProblems, 'failed-calls': failedCallsProblems });

// ───────────────────────────────────────── the Reserve's mutants: ONE line broken ─────────────────────────────────────────
const RV = 'reserve.mjs';
/** `red` = the tags of the checks that must come back non-empty on the mutant (a tag is the bracketed word at the start of a sentence). */
export const RESERVE_MUTANTS = Object.freeze({
  'the agent-wide check removed (the caps loop never refuses)': { patches: [[RV, 'if (hit) { await this.#logCapOnce(slug, hit, w); return refuse(hit, w); }', 'if (false) { await this.#logCapOnce(slug, hit, w); return refuse(hit, w); }']], red: ['rotation', 'no-model', 'concurrent', 'legacy', 'mute', 'time', 'cost', 'failed-calls'] },
  'the spend is never written to the registry (a restart forgets it)': { patches: [[RV, 'await this.#reg.updateAgent(slug, (e) => { for (const b of list) e.spend = addSpend(e.spend, b.t * 300_000, b); });', 'await this.#reg.updateAgent(slug, (e) => { void list; void e; });']], red: ['persisted'] },
  'concurrent asks are not counted (nothing is held while the model thinks)': { patches: [[RV, 'this.#admitted.set(slug, (this.#admitted.get(slug) ?? 0) + 1);', 'void 0;']], red: ['concurrent'] },
  'an entry without agent_caps gets NO cap instead of the defaults': { patches: [['policy.mjs', 'export const agentCaps = (pol) => (pol?.agent_caps === undefined ? DEFAULT_AGENT_CAPS : normalizeCaps(pol.agent_caps));', 'export const agentCaps = (pol) => (pol?.agent_caps === undefined ? { hour: { max_turns: Infinity, max_ms: Infinity, max_cost_cents: Infinity }, day: { max_turns: Infinity, max_ms: Infinity, max_cost_cents: Infinity } } : normalizeCaps(pol.agent_caps));']], red: ['legacy'] },
  'a cap of 0 means "no cap" (turns)': { patches: [[RV, "const hit = s.turns >= c.max_turns ? 'budget_turns'", "const hit = c.max_turns > 0 && s.turns >= c.max_turns ? 'budget_turns'"]], red: ['mute'] },
  'the hour window is only the current five minutes (a spend is forgotten too early)': { patches: [['spend.mjs', 'const HOUR_BUCKETS = 12;', 'const HOUR_BUCKETS = 0;']], red: ['persisted'] },
  'a failed model call is free (not counted as a turn)': { patches: [[RV, 'await count({ turns: 1, ms: Date.now() - t0, cost: 0 });', 'void t0;']], red: ['failed-calls'] },
  'the per-session budget is gone': { patches: [[RV, "if (u.turns >= eff.max_turns) return refuse('budget_turns');", "if (false) return refuse('budget_turns');"]], red: ['per-session'] },
  'the model-time cap is never checked': { patches: [[RV, "s.ms >= c.max_ms ? 'budget_time'", "false ? 'budget_time'"]], red: ['time'] },
  'the cost cap is never checked': { patches: [[RV, "(c.max_cost_cents > 0 && s.cost >= c.max_cost_cents) ? 'budget_cost' : null", "false ? 'budget_cost' : null"]], red: ['cost'] },
  'a default cap is not finite (Infinity turns an hour)': { patches: [['policy.mjs', 'hour: Object.freeze({ max_turns: 120, max_ms: 1_800_000, max_cost_cents: 100 }),', 'hour: Object.freeze({ max_turns: Infinity, max_ms: 1_800_000, max_cost_cents: 100 }),']], red: ['defaults'] },
  'the runtime is not handed what the window leaves (its model time is not cut)': { patches: [[RV, 'const remainingMs = Math.max(1, Math.min(eff.max_ms - u.ms, room.ms));', 'const remainingMs = Math.max(1, Math.min(eff.max_ms - u.ms, Infinity));']], red: ['time'] },
});

// ═══════════════════════════════════════════════════ THE HUBS ═══════════════════════════════════════════════════
export const HUB_KINDS = Object.freeze(['hub-local', 'worker']);
export const ORIGIN = 'http://door.example.test';
const W_JS = 'worker.js';
const isBellFile = (f) => f !== W_JS;

// ───────────────────────────────────────── the code under test: real, or a copy with ONE line broken ─────────────────────────────────────────
/**
 * → { kind, label, createHubLocal, createBell, workerPath }. `patches` = [[file, from, to], …]: a file of packages/bell/src (hub-local.mjs, limits.mjs, bell.mjs, util.mjs) is patched in a copy of that folder
 * (and the hub, the bell and the spend gate then come from the copy), 'worker.js' is patched in a copy of the Worker template. Each `from` must occur exactly once.
 */
export async function hubCode(t, kind, patches = null) {
  if (!HUB_KINDS.includes(kind)) throw new Error('unknown hub kind ' + kind);
  const base = { kind, label: kind, createHubLocal: REAL_HUB_LOCAL, createBell: REAL_BELL, workerPath: WORKER_PATH };
  if (!patches) return base;
  const root = tmp(t, 'ohana-l24-hub-mut-');
  const bellPatches = patches.filter(([f]) => isBellFile(f));
  const workerPatches = patches.filter(([f]) => f === W_JS);
  const out = { ...base, label: kind + ' (mutant)', root };
  if (bellPatches.length) {
    cpSync(BELL_SRC, join(root, 'src'), { recursive: true });
    applyPatches(join(root, 'src'), bellPatches);
    const [hub, bell] = await Promise.all([import(pathToFileURL(join(root, 'src', 'hub-local.mjs')).href), import(pathToFileURL(join(root, 'src', 'bell.mjs')).href)]);
    out.createHubLocal = hub.createHubLocal; out.createBell = bell.createBell;
  }
  if (workerPatches.length) {
    cpSync(WORKER_PATH, join(root, W_JS));
    applyPatches(root, workerPatches);
    out.workerPath = join(root, W_JS);
  }
  return out;
}

// ───────────────────────────────────────── raw HTTP with a REAL source address ─────────────────────────────────────────
/** One request. `localAddress` (127.0.0.n — every address of 127/8 is this machine) makes the SOCKET's peer address differ; `headers` are whatever a client wants to claim. */
function rawCall(url, method, path, { body, headers = {}, localAddress } = {}) {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const payload = body === undefined ? null : Buffer.from(JSON.stringify(body));
    const req = http.request({ host: u.hostname, port: u.port, method, path, agent: false, ...(localAddress ? { localAddress } : {}), headers: { ...(payload ? { 'content-type': 'application/json', 'content-length': payload.length } : {}), ...headers } }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => { const text = Buffer.concat(chunks).toString('utf8'); let json = null; try { json = JSON.parse(text); } catch { /* not JSON */ } resolve({ status: res.statusCode, json, text, headers: res.headers }); });
    });
    req.on('error', reject);
    req.setTimeout(20000, () => req.destroy(new Error('timed out')));
    if (payload) req.write(payload);
    req.end();
  });
}

/**
 * Start a hub of `code.kind`. knobs: { exposed (hub-local: told it is reachable — its per-address limit is then ON by default), trust (hub-local: the header the owner NAMES as the client's address),
 * perMin (per session per minute), globalPerMin (hub-wide per minute), perIp (per address per 10 minutes), waitCapS }.
 * → { kind, url, key, post(session, text, who), poll(session), updates(), health(), snapshotLines(), close() }
 */
export async function startHub(code, knobs = {}) {
  const key = rhex(32);
  let close; let url; let config = null;
  if (code.kind === 'hub-local') {
    const hub = await code.createHubLocal({
      port: 0, host: '127.0.0.1', agentKey: key, allowedOrigins: [ORIGIN], waitCapS: knobs.waitCapS ?? 0,
      ...(knobs.exposed ? { allowNonLoopback: true } : {}), ...(knobs.trust ? { trustProxyHeader: knobs.trust } : {}),
      ...(knobs.perMin ? { ratePerMin: knobs.perMin } : {}), ...(knobs.globalPerMin ? { rateGlobalPerMin: knobs.globalPerMin } : {}), ...(knobs.perIp !== undefined ? { ratePerIpPer10Min: knobs.perIp } : {}),
    });
    url = hub.url; close = () => hub.close(); config = hub.config;
  } else {
    const env = {
      AGENT_KEY: key, ALLOWED_ORIGINS: ORIGIN, AGENT_NAME: 'Test Agent', WAIT_CAP_S: String(knobs.waitCapS ?? 0), AGENT_WAIT_CAP_S: '1',
      ...(knobs.perMin ? { RATE_PER_MIN: String(knobs.perMin) } : {}), ...(knobs.globalPerMin ? { RATE_GLOBAL_PER_MIN: String(knobs.globalPerMin) } : {}), ...(knobs.perIp ? { RATE_PER_IP_PER_10MIN: String(knobs.perIp) } : {}),
    };
    const hub = await startWorkerHarness({ env, binding: null, workerPath: code.workerPath });
    url = hub.url; close = () => hub.close();
  }
  const agent = { authorization: 'Bearer ' + key };
  const self = {
    kind: code.kind, url, key, close, config,
    /** one visitor line. `who` = { localAddress?, headers? } (see client()) */
    post: (session, text, who = {}) => rawCall(url, 'POST', '/send', { body: { session, text }, headers: who.headers ?? {}, localAddress: who.localAddress }),
    poll: async (session) => (await rawCall(url, 'GET', `/poll?session=${encodeURIComponent(session)}&after=0`)).json?.messages ?? [],
    updates: async () => (await rawCall(url, 'GET', '/agent/updates?after=0', { headers: agent })).json?.messages ?? [],
    health: async () => (await rawCall(url, 'GET', '/health')).json,
  };
  return self;
}
async function withHub(code, knobs, fn) {
  const hub = await startHub(code, knobs);
  try { return await fn(hub); } finally { await hub.close(); }
}

/** Every address of 127/8 is this machine on Linux; some hosts route only 127.0.0.1. → null when a connection FROM 127.0.0.2 works, else the reason (a declared skip, never a silent one). */
export async function loopbackAliasSkip() {
  const srv = http.createServer((req, res) => res.end(req.socket.remoteAddress));
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  try {
    const r = await rawCall('http://127.0.0.1:' + srv.address().port, 'GET', '/', { localAddress: '127.0.0.2' });
    return r.text === '127.0.0.2' ? null : `a connection from 127.0.0.2 arrived as ${r.text}`;
  } catch (e) { return 'this host does not route 127.0.0.2 (' + (e.code || e.message) + '): the socket-address checks of hub-local need distinct loopback sources'; }
  finally { srv.closeAllConnections?.(); await new Promise((r) => srv.close(r)); }
}

// ───────────────────────────────────────── who a client is, and what an attacker forges ─────────────────────────────────────────
/**
 * A client number n. hub-local believes the SOCKET (a default configuration): n is the source address 127.0.0.n. The Worker believes ONE header, cf-connecting-ip, which Cloudflare's edge sets
 * (it overwrites a client's own value there; that part cannot run here). With `named`, the hub-local test names that header as the client address.
 */
export function client(kind, n, { named = null } = {}) {
  if (kind === 'worker') return { who: `198.51.100.${n}`, headers: { 'cf-connecting-ip': `198.51.100.${n}` } };
  if (named) return { who: `198.51.100.${n}`, headers: { [named]: `198.51.100.${n}` } };
  return { who: `127.0.0.${n}`, localAddress: `127.0.0.${n}`, headers: {} };
}
/** every header a client may SAY its address is in (the Worker's own x-hub-ip too) */
export const FORGEABLE = Object.freeze(['x-forwarded-for', 'x-real-ip', 'forwarded', 'true-client-ip', 'x-client-ip', 'fastly-client-ip', 'x-cluster-client-ip', 'x-hub-ip']);
/** the claim in every header for request i: a DIFFERENT address each time (IPv4 and IPv6 /64s), or `as` (somebody else's address) every time; `cf` adds cf-connecting-ip (hub-local default only: the Worker's is the edge's) */
export function forged(i, { as = null, cf = true } = {}) {
  const ip = as ?? (i % 2 ? `2001:db8:${(i + 16).toString(16)}::1` : `203.0.113.${(i % 250) + 1}`);
  const h = Object.fromEntries(FORGEABLE.map((n) => [n, n === 'forwarded' ? `for=${ip.includes(':') ? '"[' + ip + ']"' : ip}` : ip]));
  if (cf) h['cf-connecting-ip'] = ip;
  return h;
}
/** n lines, each in a FRESH session (the visitor's to choose) from `who`, carrying forge(i); sequential, so the accounting order is the order sent. → [{ status, json }] */
export async function flood(hub, n, who, { forge = () => ({}), tag = 'f' } = {}) {
  const out = [];
  for (let i = 0; i < n; i++) out.push(await hub.post(`${tag}-${i}-${rhex(3)}`, 'hello there', { ...who, headers: { ...(who.headers ?? {}), ...forge(i) } }));
  return out;
}

// ───────────────────────────────────────── pure judges ─────────────────────────────────────────
/** (address) `out` = the answers of a flood from ONE address: exactly `limit` accepted, then only the polite 429 — never more (a forged header bought an address) and never fewer (a lock-out). */
export function judgeFlood(out, { limit, what, tag = 'address-flood' }) {
  const p = [];
  const accepted = out.filter(ok200).length;
  if (accepted !== limit) p.push(`[${tag}] ${what}: ${accepted} of ${out.length} lines were accepted; one address may have ${limit} (${accepted > limit ? 'a forged address header or a fresh session bought more' : 'the address was locked out early'})`);
  const first = out.findIndex((r) => !ok200(r));
  if (first >= 0 && out.slice(first).some(ok200)) p.push(`[${tag}] ${what}: a line was accepted AFTER the address had been refused`);
  const odd = out.find((r) => !ok200(r) && !(r.status === 429 && r.json?.throttled === true));
  if (odd) p.push(`[${tag}] ${what}: a refusal was ${odd.status} ${JSON.stringify(odd.json ?? odd.text).slice(0, 80)}; expected the polite 429 { throttled: true }`);
  const bodies = new Set(out.filter((r) => !ok200(r)).map((r) => JSON.stringify(r.json)));
  if (bodies.size > 1) p.push(`[${tag}] ${what}: ${bodies.size} different refusal bodies; the refusal is one polite deterministic line`);
  return p;
}
/**
 * (capacity) the bell's loop: `asks` = what reached the Reserve's ask(), `wakes` = its wake() calls, `notes` = the final line of every refused session, `lines` = visitor lines sent.
 * The law: exactly `cap` asks, every other line got the SAME fixed capacity note (state refused, a note, not an answer), and refused lines woke nothing.
 */
export function judgeCapacity({ asks, wakes, notes, lines, cap, what, maxWakes = 1 }) {
  const p = [];
  if (asks !== cap) p.push(`[capacity] ${what}: ${asks} of ${lines} lines reached the Reserve; the cap allows ${cap} (a visitor who opens new sessions must buy nothing more)`);
  if (notes.length !== lines - cap) p.push(`[capacity] ${what}: ${notes.length} lines got the capacity note; expected ${lines - cap}`);
  const texts = new Set(notes.map((n) => n.text));
  if (texts.size > 1) p.push(`[capacity] ${what}: ${texts.size} different refusal texts; the note is fixed`);
  if (notes[0] && notes[0].text !== DEFAULT_STRINGS.capacity) p.push(`[capacity] ${what}: the refusal says ${JSON.stringify(String(notes[0].text).slice(0, 80))}; expected the fixed capacity note`);
  if (notes.some((n) => n.state !== 'refused' || !n.throttleNote)) p.push(`[capacity] ${what}: a refusal was not delivered as a refused NOTE`);
  if (wakes > maxWakes) p.push(`[capacity] ${what}: the Reserve was woken ${wakes} times (≤ ${maxWakes} expected): a refused line must not wake anything`);
  return p;
}

// ───────────────────────────────────────── the hub checks ─────────────────────────────────────────
const FLOOD_N = 75;       // lines sent in a flood; a default address limit is 60 per 10 minutes
/**
 * (address-flood) ONE address floods fresh sessions and puts a different address into every header a client can set. In the default configuration the hub (hub-local: told it is exposed — its limit is then
 * 60 per 10 minutes; the Worker: 60) counts ONE address: exactly 60 lines in, the rest 429; an honest address is still served. The Worker's real address (cf-connecting-ip) is the edge's, so the forgery covers
 * every OTHER header, x-hub-ip (the Worker's own, which no client can set) included.
 */
export async function addressFloodProblems(code) {
  const p = [];
  await withHub(code, { exposed: true }, async (hub) => {
    if (hub.config && hub.config.ratePerIpPer10Min !== 60) p.push(`[address-flood] hub-local's default per-address limit is ${hub.config.ratePerIpPer10Min} an exposed hub; this check was written for 60 — review the limit and the check together`);
    const A = client(code.kind, 1);
    const out = await flood(hub, FLOOD_N, A, { forge: (i) => forged(i, { cf: code.kind === 'hub-local' }), tag: 'af' });
    p.push(...judgeFlood(out, { limit: 60, what: `${code.kind}: ${FLOOD_N} fresh sessions from one address, a different forged address in every header each time` }));
    const honest = await hub.post('honest-' + rhex(3), 'hello, I am somebody else', client(code.kind, 9));
    if (!ok200(honest)) p.push(`[address-flood] ${code.kind}: an honest address was refused (${honest.status}) after another address's flood`);
  });
  return p;
}
/**
 * (framed) an attacker claims the VICTIM's address in every header while it floods: the victim, from its own address, is still served — and keeps its whole allowance. The Worker is run twice: the attacker
 * has an address of its own, or none at all (an address-less request must never be given the address a header claims).
 */
export async function framedProblems(code) {
  const p = [];
  const variants = code.kind === 'worker' ? ['with its own address', 'with no address'] : ['by its socket'];
  for (const variant of variants) {
    await withHub(code, { exposed: true }, async (hub) => {
      const V = client(code.kind, 2);
      const A = variant === 'with no address' ? { who: 'none', headers: {} } : client(code.kind, 1);
      const out = await flood(hub, FLOOD_N, A, { forge: (i) => forged(i, { as: V.who, cf: code.kind === 'hub-local' }), tag: 'fr' });
      const refused = out.filter((r) => !ok200(r)).length;
      const mine = []; for (let i = 0; i < 12; i++) mine.push(await hub.post('victim-' + i + rhex(2), 'hello, it is me', V));
      const bad = mine.filter((r) => !ok200(r));
      if (bad.length) p.push(`[framed] ${code.kind} (attacker ${variant}): the victim was refused ${bad.length} of 12 times (${bad[0].status}) after the attacker claimed the victim's address in ${FLOOD_N} requests — an address header is a claim, not a fact`);
      if (variant !== 'with no address' && refused === 0) p.push(`[framed] ${code.kind} (attacker ${variant}): the attacker was never refused (${FLOOD_N} lines accepted): the control did not run`);
    });
  }
  return p;
}
/**
 * (named-header) hub-local: the header the owner NAMES is believed, and only that one: two values = two buckets (limit 3 each); with x-forwarded-for named, the LAST value (the one OUR proxy appended) is the client —
 * a forged leading value changes nothing — and cf-connecting-ip / x-real-ip, not named, are ignored. The Worker's equivalent: cf-connecting-ip, two values = two buckets; x-forwarded-for is never read (the (framed)
 * check above covers it) — it has no named-header setting at all, the edge's header is the only one.
 */
export async function namedHeaderProblems(code) {
  const p = [];
  if (code.kind === 'hub-local') {
    await withHub(code, { trust: 'cf-connecting-ip', perIp: 3 }, async (hub) => {
      const X = client('hub-local', 21, { named: 'cf-connecting-ip' }); const Y = client('hub-local', 22, { named: 'cf-connecting-ip' });
      p.push(...judgeFlood(await flood(hub, 6, X, { tag: 'nx' }), { limit: 3, what: 'hub-local, cf-connecting-ip NAMED, value X', tag: 'named-header' }));
      p.push(...judgeFlood(await flood(hub, 6, Y, { tag: 'ny' }), { limit: 3, what: 'hub-local, cf-connecting-ip NAMED, value Y (a second bucket)', tag: 'named-header' }));
    });
    await withHub(code, { trust: 'x-forwarded-for', perIp: 3 }, async (hub) => {
      const out = [];
      for (let i = 0; i < 8; i++) out.push(await hub.post(`xf-${i}-${rhex(2)}`, 'hello there', { headers: { 'x-forwarded-for': `${forged(i)['x-forwarded-for']}, 192.0.2.50`, 'cf-connecting-ip': `203.0.113.${100 + i}`, 'x-real-ip': `203.0.113.${150 + i}` } }));
      p.push(...judgeFlood(out, { limit: 3, what: 'hub-local, x-forwarded-for NAMED: a different forged first value (and forged cf-connecting-ip / x-real-ip) each time, the proxy\'s own value last', tag: 'named-header' }));
    });
  } else {
    await withHub(code, { perIp: 3 }, async (hub) => {
      const X = client('worker', 21); const Y = client('worker', 22);
      p.push(...judgeFlood(await flood(hub, 6, X, { forge: (i) => forged(i, { cf: false }), tag: 'nx' }), { limit: 3, what: 'worker, cf-connecting-ip value X (other headers forged)', tag: 'named-header' }));
      p.push(...judgeFlood(await flood(hub, 6, Y, { tag: 'ny' }), { limit: 3, what: 'worker, cf-connecting-ip value Y (a second bucket)', tag: 'named-header' }));
    });
  }
  return p;
}
const FS_CAP = 6;
/**
 * (fair-share) the hub-wide cap (6 lines a minute here) is shared FAIRLY: an address that floods fresh sessions, a different forged address in every header each time, is refused at the cap — it is ONE address —
 * while a session with history keeps talking and a quiet address still starts a conversation; the noisy one stays refused; and twice the cap is a ceiling for new sessions. The Worker is run twice: its flooder
 * has an address of its own, or none (then everybody without an address is one address, and the cap binds them all).
 */
export async function fairShareProblems(code) {
  const p = [];
  const variants = code.kind === 'worker' ? ['with its own address', 'with no address'] : ['by its socket'];
  for (const variant of variants) {
    await withHub(code, { globalPerMin: FS_CAP, perIp: code.kind === 'worker' ? 10000 : undefined }, async (hub) => {
      const noAddr = variant === 'with no address';
      const V = noAddr ? { who: 'none', headers: {} } : client(code.kind, 2);
      const N = noAddr ? { who: 'none', headers: {} } : client(code.kind, 1);
      const forge = (i) => forged(i, { cf: code.kind === 'hub-local' });
      const vs = 'victim-' + rhex(3);
      const v1 = await hub.post(vs, 'my first line', V);
      const out = await flood(hub, 14, N, { forge, tag: 'fs' });
      const accepted = out.filter(ok200).length;
      let freshAccepted = (ok200(v1) ? 1 : 0) + accepted;
      if (!ok200(v1)) p.push(`[fair-share] ${code.kind} (flooder ${variant}): the first line of a quiet visitor was refused (${v1.status})`);
      if (accepted > FS_CAP) p.push(`[fair-share] ${code.kind} (flooder ${variant}): the noisy address got ${accepted} fresh-session lines in; the hub-wide cap is ${FS_CAP} a minute (a forged address in every header is still ONE address)`);
      if (accepted < 1) p.push(`[fair-share] ${code.kind} (flooder ${variant}): the noisy address got nothing in at all`);
      const v2 = await hub.post(vs, 'my second line', V);
      if (!ok200(v2)) p.push(`[fair-share] ${code.kind} (flooder ${variant}): a session with history was refused at the cap (${v2.status}); it must keep talking`);
      if (!noAddr) {
        const q = await hub.post('quiet-' + rhex(3), 'hello, first time here', client(code.kind, 3));
        if (!ok200(q)) p.push(`[fair-share] ${code.kind} (flooder ${variant}): a quiet address could not start a conversation at the cap (${q.status}); the noisiest address must be refused first`);
        else freshAccepted++;
        const again = await hub.post('noisy-' + rhex(3), 'still me', { ...N, headers: { ...N.headers, ...forged(99, { cf: code.kind === 'hub-local' }) } });
        if (ok200(again)) p.push(`[fair-share] ${code.kind} (flooder ${variant}): the noisy address was let in again after a quiet one had been served`);
        for (let i = 0; i < 14; i++) { const r = await hub.post('crowd-' + i + rhex(2), 'hello', client(code.kind, 40 + i)); if (ok200(r)) freshAccepted++; }
      }
      if (freshAccepted > 2 * FS_CAP) p.push(`[fair-share] ${code.kind} (flooder ${variant}): ${freshAccepted} new conversations were accepted in a minute; twice the cap (${2 * FS_CAP}) is a ceiling`);
    });
  }
  return p;
}
/** (per-session) the per-session limit stays: the 16th line of one session within a minute is a polite 429 (default 15), while a second session from the same address goes on. */
export async function perSessionRateProblems(code) {
  const p = [];
  await withHub(code, { perMin: 5 }, async (hub) => {
    const who = client(code.kind, 1);
    const out = []; for (let i = 0; i < 8; i++) out.push(await hub.post('chatty-session', 'one more thing', who));
    p.push(...judgeFlood(out, { limit: 5, what: `${code.kind}: one session, 8 lines in a minute, limit 5`, tag: 'per-session-rate' }));
    if (!ok200(await hub.post('another-session-' + rhex(2), 'hello', who))) p.push(`[per-session-rate] ${code.kind}: a second session of the same address was refused by the first one's per-session limit`);
  });
  return p;
}
export const HUB_CHECKS = Object.freeze({ 'address-flood': addressFloodProblems, framed: framedProblems, 'named-header': namedHeaderProblems, 'fair-share': fairShareProblems, 'per-session-rate': perSessionRateProblems });

// ───────────────────────────────────────── the hub's mutants: ONE line broken ─────────────────────────────────────────
const HL = 'hub-local.mjs';
/** one entry per mutation; `red` = the check tags that must come back non-empty, per hub kind (`kinds` = which hubs it applies to) */
export const HUB_MUTANTS = Object.freeze({
  'a header nobody named is believed (cf-connecting-ip is the client without being asked)': { kinds: ['hub-local'], patches: [[HL, "trustProxyHeader: /^[A-Za-z0-9-]{1,40}$/.test(String(opts.trustProxyHeader || '')) ? String(opts.trustProxyHeader).toLowerCase() : null,", "trustProxyHeader: /^[A-Za-z0-9-]{1,40}$/.test(String(opts.trustProxyHeader || '')) ? String(opts.trustProxyHeader).toLowerCase() : 'cf-connecting-ip',"]], red: ['address-flood', 'framed', 'fair-share'] },
  'a forged leading X-Forwarded-For value is believed (the leading value, not the trailing one)': { kinds: ['hub-local'], patches: [[HL, ".split(',').pop().trim()", ".split(',')[0].trim()"]], red: ['named-header'] },
  'x-forwarded-for is believed when cf-connecting-ip is missing': { kinds: ['worker'], patches: [[W_JS, 'fwd.set("x-hub-ip", req.headers.get("cf-connecting-ip") || "");', 'fwd.set("x-hub-ip", req.headers.get("cf-connecting-ip") || req.headers.get("x-forwarded-for") || "");']], red: ['framed', 'fair-share'] },
  'the address key is the session id (a fresh session is a fresh address)': {
    kinds: HUB_KINDS,
    'hub-local': [[HL, 'const m = enqueueVisitor(sess, name, text, clientKey(req));', 'const m = enqueueVisitor(sess, name, text, sess);']],
    worker: [[W_JS, 'const m = await this.enqueueVisitor(session, name, text, ip);', 'const m = await this.enqueueVisitor(session, name, text, session);']],
    red: ['address-flood', 'fair-share'],
  },
  'the fair share is gone (only the hard ceiling of twice the cap is left)': {
    kinds: HUB_KINDS,
    'hub-local': [[HL, 'if (g >= 2 * o.rateGlobalPerMin || mine >= fair) throw refuse();', 'if (g >= 2 * o.rateGlobalPerMin) throw refuse();']],
    worker: [[W_JS, 'if (g >= 2 * c.rateGlobalPerMin || mine >= fair) throw refuse();', 'if (g >= 2 * c.rateGlobalPerMin) throw refuse();']],
    red: ['fair-share'],
  },
  'the hub-wide cap is gone': {
    kinds: HUB_KINDS,
    'hub-local': [[HL, 'if (g >= o.rateGlobalPerMin && sessionMax(sess) === 0) {', 'if (false) {']],
    worker: [[W_JS, 'if (g >= c.rateGlobalPerMin && this.sessionMax(session) === 0) {', 'if (false) {']],
    red: ['fair-share'],
  },
  'the per-session limit is gone': {
    kinds: HUB_KINDS,
    'hub-local': [[HL, 'if (n >= o.ratePerMin) throw refuse();', 'if (false) throw refuse();']],
    worker: [[W_JS, 'if (n >= c.ratePerMin) throw refuse();', 'if (false) throw refuse();']],
    red: ['per-session-rate'],
  },
  'the per-address limit is gone': {
    kinds: HUB_KINDS,
    'hub-local': [[HL, 'if (hits.length >= o.ratePerIpPer10Min) { ipHits.set(ipk, hits); throw refuse(); }', 'if (false) { ipHits.set(ipk, hits); throw refuse(); }']],
    worker: [[W_JS, 'if (hits.length >= c.rateIpPer10Min) { this.ipHits.set(ipk, hits); throw refuse(); }', 'if (false) { this.ipHits.set(ipk, hits); throw refuse(); }']],
    red: ['address-flood'],
  },
});
export const patchesFor = (m, kind) => m[kind] ?? m.patches;

// ═══════════════════════════════════════════════════ THE BELL'S CAPS, IN A LOOP ═══════════════════════════════════════════════════
// The hub-wide and agent-wide ask caps (PAʻA HUB-4) live in the bell — the ONE consumer of either hub — so a real bell (from `code`) with a mock Reserve is run on each hub: a visitor who opens
// new sessions buys nothing more, over a cap the visitor gets the fixed capacity note, and the Reserve is neither woken nor asked.
export const bellCaps = (hour = {}, day = {}) => ({ hour, day: { max_asks: 100000, max_turns: 100000, max_ms: 100_000_000, max_cost_cents: 100000, ...day } });
const HOUR_FREE = { max_turns: 100000, max_ms: 3_600_000, max_cost_cents: 100000 };
/** a bell on `hub`, over a mock Reserve; `fn({ hub, reserve, bell, dir })`; everything is stopped afterwards. `limits` are bell.config limits (hub_caps / agent_caps …). */
export async function bellLoop(code, { hubKnobs = {}, limits = {}, mock = {}, hubCfg = {}, second = false } = {}, fn) {
  return using(async (later) => {
    const hub = await startHub(code, hubKnobs); later(() => hub.close());
    const hub2 = second ? await startHub(code, hubKnobs) : null; if (hub2) later(() => hub2.close());
    const dir = tmp(null, 'ohana-l24-loop-'); later(() => rmSync(dir, { recursive: true, force: true }));
    const keyFile = join(dir, 'hub.key'); writeFileSync(keyFile, hub.key + '\n', { mode: 0o600 }); chmodSync(keyFile, 0o600);
    const keyFile2 = join(dir, 'hub2.key'); if (hub2) { writeFileSync(keyFile2, hub2.key + '\n', { mode: 0o600 }); chmodSync(keyFile2, 0o600); }
    const reserve = createMockReserve(mock);
    const entry = (id, h, kf, door) => ({ id, url: h.url, key_file: kf, door, default: 'aria', faces: { aria: 'aria', 'aria-b': 'aria', pip: 'pip' }, wake: { hydrate: 'project', budget: { max_turns: 6, max_ms: 5000, max_cost_cents: 50 } }, soft_ack_ms: 60000, ...hubCfg });
    const cfg = {
      spec: 'ohana-bell/0.1', hubs: [entry('main', hub, keyFile, 'a.example'), ...(hub2 ? [entry('second', hub2, keyFile2, 'b.example')] : [])],
      poll: { wait_s: 1, backoff_ms: [50, 100, 200] }, limits: { wakes_per_hour: 30, messages_per_session_per_min: 15, ...limits }, stop_file: join(dir, 'STOP'), cursor_dir: join(dir, 'cursors'), beacon: { interval_ms: 100 }, tick_ms: 50, typing_refresh_ms: 200,
    };
    const bell = code.createBell({ reserve, ...cfg, log: () => {}, baseDir: dir });
    const done = bell.run(); done.catch(() => {});
    later(async () => { bell.stop(); await withTimeout(done.catch(() => {}), 15000); });
    return fn({ hub, hub2, reserve, bell, dir });
  });
}
/** every session's final line (an answer, or a terminal note — a hold-note or a soft-ack is not final) → [line] in the order of `sessions` */
export async function settleSessions(hub, sessions, ms = 25000) {
  const final = new Map();
  await until(async () => {
    for (const s of sessions) {
      if (final.has(s)) continue;
      const done = (await hub.poll(s)).find((m) => m.role !== 'visitor' && !m.holdNote && !m.sleepNote && m.reply_to);
      if (done) final.set(s, done);
    }
    return final.size === sessions.length;
  }, ms, `${sessions.length} sessions to get a final line (${final.size} did)`, 80);
  return sessions.map((s) => final.get(s));
}
const freshSessions = (tag, n) => Array.from({ length: n }, (_, i) => `${tag}-${i}-${rhex(2)}`);
const retag = (list, tag) => list.map((s) => s.replace(/^\[capacity\]/, `[${tag}]`));
const askedOf = (reserve, slug) => reserve.calls.filter((c) => c.op === 'ask' && c.slug === slug).length;

/** (hub-cap) 30 fresh sessions under a hub cap of 5 asks an hour: 5 asks reach the Reserve, 25 lines get the fixed capacity note, and nobody is woken for a refused line. */
export async function hubCapProblems(code, { cap = 5, n = 30 } = {}) {
  return bellLoop(code, { limits: { hub_caps: bellCaps({ ...HOUR_FREE, max_asks: cap }) } }, async ({ hub, reserve }) => {
    const sessions = freshSessions('hc', n);
    for (const s of sessions) await hub.post(s, 'who are you');
    const finals = await settleSessions(hub, sessions);
    return retag(judgeCapacity({ asks: reserve.count('ask'), wakes: reserve.count('wake'), notes: finals.filter((m) => m.throttleNote), lines: n, cap, what: `${code.kind}: a hub cap of ${cap} asks an hour, ${n} lines from ${n} fresh sessions` }), 'hub-cap');
  });
}
/** (agent-cap) an agent has its own cap, whoever asks: aria is capped at 3 asks an hour (5 visitors), pip — another agent behind the same hub — is not (2 visitors). */
export async function agentCapProblems(code) {
  return bellLoop(code, { limits: { agent_caps: bellCaps({ ...HOUR_FREE, max_asks: 3 }) } }, async ({ hub, reserve }) => {
    const aria = freshSessions('ac-a', 5); const pip = freshSessions('ac-p', 2);
    for (const s of aria) await hub.post(s, 'who are you');
    for (const s of pip) await hub.post(s, '🗿[face:pip] who are you');
    const finals = await settleSessions(hub, [...aria, ...pip]);
    const p = judgeCapacity({ asks: askedOf(reserve, 'aria'), wakes: 0, notes: finals.slice(0, 5).filter((m) => m.throttleNote), lines: 5, cap: 3, what: `${code.kind}: an agent cap of 3 asks an hour, 5 lines from 5 fresh sessions` });
    if (askedOf(reserve, 'pip') !== 2) p.push(`[capacity] ${code.kind}: the other agent was asked ${askedOf(reserve, 'pip')} time(s); its own cap is untouched (expected 2)`);
    if (finals.slice(5).some((m) => m.throttleNote)) p.push(`[capacity] ${code.kind}: the other agent's visitors were refused for aria's cap`);
    return retag(p, 'agent-cap');
  });
}
/** (mute-cap) a cap of 0 mutes: no wake and no ask — the agent stays asleep — and every line is told so with the same note. */
export async function muteCapProblems(code) {
  return bellLoop(code, { limits: { hub_caps: bellCaps({ ...HOUR_FREE, max_asks: 0 }) } }, async ({ hub, reserve }) => {
    const sessions = freshSessions('mc', 6);
    for (const s of sessions) await hub.post(s, 'who are you');
    const finals = await settleSessions(hub, sessions);
    return retag(judgeCapacity({ asks: reserve.count('ask'), wakes: reserve.count('wake'), notes: finals.filter((m) => m.throttleNote), lines: 6, cap: 0, what: `${code.kind}: a hub cap of 0 (mute), 6 lines`, maxWakes: 0 }), 'mute-cap');
  });
}
/** (in-flight) six lines at once while the Reserve is HELD (every ask is thinking): under a cap of 3 only 3 reach it — the spend is unknown until the ask ends, so what is in flight must count. */
export async function inFlightProblems(code) {
  return bellLoop(code, { limits: { hub_caps: bellCaps({ ...HOUR_FREE, max_asks: 3 }) } }, async ({ hub, reserve }) => {
    const release = reserve.hold();
    try {
      const sessions = freshSessions('if', 6);
      for (const s of sessions) await hub.post(s, 'who are you');
      const noteCount = async () => { let c = 0; for (const s of sessions) if ((await hub.poll(s)).some((m) => m.throttleNote)) c++; return c; };
      try { await until(async () => reserve.count('ask') >= 6 || (await noteCount()) >= 3, 15000, 'three refusals (or six asks) while the asks are held', 60); } catch { /* neither happened: judged below */ }
      await sleep(150);          // a late fourth ask would arrive in this moment
      const p = [];
      const held = reserve.count('ask');
      if (held !== 3) p.push(`[in-flight] ${code.kind}: ${held} of 6 simultaneous lines reached the Reserve; the cap allows 3 (what is in flight must count)`);
      release();
      const finals = await settleSessions(hub, sessions);
      if (reserve.count('ask') !== 3) p.push(`[in-flight] ${code.kind}: after the asks ended ${reserve.count('ask')} lines had reached the Reserve; expected 3`);
      if (finals.filter((m) => m.throttleNote).length !== 3) p.push(`[in-flight] ${code.kind}: ${finals.filter((m) => m.throttleNote).length} lines got the capacity note; expected 3`);
      return p;
    } finally { release(); }
  });
}
/** (cost-cap) money is a cap too: at 25 ¢ an ask a hub cap of 75 ¢ an hour lets exactly 3 of 5 sequential visitors through, and no grant handed to the Reserve is more than what the window had left. */
export async function costCapProblems(code) {
  return bellLoop(code, { limits: { hub_caps: bellCaps({ ...HOUR_FREE, max_asks: 1000, max_cost_cents: 75 }) }, mock: { usage: { cost_cents: 25 } } }, async ({ hub, reserve }) => {
    const p = [];
    const finals = [];
    for (let i = 0; i < 5; i++) { const s = `cc-${i}-${rhex(2)}`; await hub.post(s, 'who are you'); finals.push((await settleSessions(hub, [s]))[0]); }
    if (reserve.count('ask') !== 3) p.push(`[cost-cap] ${code.kind}: ${reserve.count('ask')} of 5 sequential lines reached the Reserve; at 25 ¢ an ask a hub cap of 75 ¢ an hour allows 3`);
    const notes = finals.filter((m) => m.throttleNote);
    if (notes.length !== 2 || notes.some((m) => m.text !== DEFAULT_STRINGS.capacity)) p.push(`[cost-cap] ${code.kind}: ${notes.length} line(s) got the capacity note; expected 2 (the fixed sentence)`);
    reserve.received.forEach((r, i) => { const left = 75 - 25 * i; if (!(r.budget?.max_cost_cents <= left)) p.push(`[cost-cap] ${code.kind}: ask ${i + 1} was handed a cost budget of ${r.budget?.max_cost_cents} ¢; the window had ${left} ¢ left`); });
    return p;
  });
}
/** (cross-hub) an agent is capped across EVERY hub that reaches it: two hubs (two doors of the same agent), a cap of 4 asks an hour → 6 visitors, 3 on each hub, cost 4 asks. */
export async function crossHubProblems(code) {
  return bellLoop(code, { second: true, limits: { agent_caps: bellCaps({ ...HOUR_FREE, max_asks: 4 }) } }, async ({ hub, hub2, reserve }) => {
    const a = freshSessions('xa', 3); const b = freshSessions('xb', 3);
    for (let i = 0; i < 3; i++) { await hub.post(a[i], 'who are you'); await hub2.post(b[i], 'who are you'); }
    const fa = await settleSessions(hub, a); const fb = await settleSessions(hub2, b);
    return retag(judgeCapacity({ asks: askedOf(reserve, 'aria'), wakes: 0, notes: [...fa, ...fb].filter((m) => m.throttleNote), lines: 6, cap: 4, what: `${code.kind}: an agent cap of 4 asks an hour across two hubs (two doors), 3 fresh sessions on each` }), 'cross-hub');
  });
}
/** (bell-windows, pure) the bell's own ledgers over an injected clock: a hub cap of 3 an hour / 5 a day — 3 pass, the 4th is refused; 59 min later still refused (held for the whole hour); at 66 min two more pass, then the DAY refuses; 22 h on still refused; 25 h on free; an agent's cap is shared across hubs and not with another agent. */
export async function bellWindowsProblems(code) {
  const p = [];
  const limits = await import(pathToFileURL(code.root ? join(code.root, 'src', 'limits.mjs') : join(BELL_SRC, 'limits.mjs')).href);
  let t = Date.UTC(2026, 10, 28, 4, 0, 0);
  const big = { max_asks: 100000, max_turns: 100000, max_ms: 100_000_000, max_cost_cents: 100000 };
  const gate = limits.createSpendGate({ hubCaps: { hour: { ...big, max_asks: 3 }, day: { ...big, max_asks: 5 } }, agentCaps: { hour: big, day: big }, now: () => t });
  const budget = { max_turns: 6, max_ms: 5000, max_cost_cents: 50 };
  const go = (hubId = 'main', slug = 'aria') => { const a = gate.admit(hubId, slug, budget); if (a.ok) a.settle({ turns: 1, ms: 10, cost: 0 }); return a; };
  const want = (what, a, ok, cap) => { if (a.ok !== ok || (!ok && a.cap !== cap)) p.push(`[bell-windows] ${what}: ${JSON.stringify({ ok: a.ok, cap: a.cap })}; expected ${ok ? 'admitted' : 'refused as ' + cap}`); };
  for (let i = 0; i < 3; i++) want(`ask ${i + 1} of the hour`, go(), true);
  want('the 4th ask of the hour', go(), false, 'hub.hour.max_asks');
  t += 59 * 60_000; want('59 minutes later (the hour is held for the whole hour)', go(), false, 'hub.hour.max_asks');
  t += 7 * 60_000; want('66 minutes later (the hour has rolled) · 1st', go(), true); want('66 minutes later · 2nd', go(), true);
  want('the 6th ask of the day', go(), false, 'hub.day.max_asks');
  t += 21 * 3_600_000; want('22 hours after the first spend (the day holds)', go(), false, 'hub.day.max_asks');
  t += 3 * 3_600_000; want('25 hours after the first spend (the day has rolled)', go(), true);
  const g2 = limits.createSpendGate({ hubCaps: { hour: big, day: big }, agentCaps: { hour: { ...big, max_asks: 2 }, day: { ...big, max_asks: 100 } }, now: () => t });
  const one = (hubId, slug) => { const a = g2.admit(hubId, slug, budget); if (a.ok) a.settle({ turns: 1, ms: 10, cost: 0 }); return a; };
  want('an agent\'s 1st ask (hub one)', one('one', 'aria'), true); want('an agent\'s 2nd ask (hub two)', one('two', 'aria'), true);
  want('an agent\'s 3rd ask (hub one again): the cap is shared across hubs', one('one', 'aria'), false, 'agent.hour.max_asks');
  want('another agent behind the same hubs is untouched', one('one', 'pip'), true);
  return p;
}
/** (per-session-bell) the bell's own per-session limit stays: one session may ring only `messages_per_session_per_min` times a minute (here 3), and the sixth line of a chatty session costs no Reserve call; another session goes on. */
export async function perSessionBellProblems(code) {
  return bellLoop(code, { hubKnobs: { perMin: 100 }, limits: { messages_per_session_per_min: 3 } }, async ({ hub, reserve }) => {
    const p = [];
    const s = 'chatty-' + rhex(2);
    for (let i = 0; i < 6; i++) await hub.post(s, 'who are you, once more ' + i);
    const finals = () => hub.poll(s).then((ms) => ms.filter((m) => m.role !== 'visitor' && !m.holdNote && !m.sleepNote && m.reply_to));
    await until(async () => (await finals()).length >= 6, 25000, 'six final lines of one chatty session', 80);
    const notes = (await finals()).filter((m) => m.throttleNote);
    if (reserve.count('ask') !== 3) p.push(`[per-session-bell] ${code.kind}: ${reserve.count('ask')} of 6 lines of ONE session reached the Reserve; its own limit is 3 a minute`);
    if (notes.length !== 3 || notes.some((m) => m.text !== DEFAULT_STRINGS.rate)) p.push(`[per-session-bell] ${code.kind}: the chatty session got ${notes.length} rate note(s) (expected 3, the fixed rate sentence)`);
    const other = 'other-' + rhex(2);
    await hub.post(other, 'who are you');
    const [fin] = await settleSessions(hub, [other]);
    if (!fin || fin.throttleNote) p.push(`[per-session-bell] ${code.kind}: a second session was refused for the first one's chatter`);
    return p;
  });
}
/** (default-finite) with NO caps configured the bell is still bounded: the agent's default hour (120 asks) is what gets spent by 140 fresh sessions — hub-local carries it (the caps are the bell's, not the hub's). */
export async function defaultFiniteProblems(code) {
  const cap = BELL_DEFAULT_CAPS.agent.hour.max_asks;
  const n = cap + 20;
  return bellLoop(code, { mock: { askMs: 1, wakeMs: 5 } }, async ({ hub, reserve }) => {
    const sessions = freshSessions('df', n);
    for (const s of sessions) await hub.post(s, 'who are you');
    const finals = await settleSessions(hub, sessions, 60000);
    return retag(judgeCapacity({ asks: reserve.count('ask'), wakes: reserve.count('wake'), notes: finals.filter((m) => m.throttleNote), lines: n, cap, what: `${code.kind}: NO caps configured, ${n} lines from ${n} fresh sessions (the default hour is ${cap} asks)` }), 'default-finite');
  });
}
/** (default-finite, pure) the bell's defaults are finite, whole and positive; an hour is never above its day, an agent never above a hub. */
export function bellDefaultsProblems(caps = BELL_DEFAULT_CAPS) {
  const p = [];
  for (const scope of ['agent', 'hub']) for (const w of ['hour', 'day']) for (const k of ['max_asks', 'max_turns', 'max_ms', 'max_cost_cents']) {
    const v = caps?.[scope]?.[w]?.[k];
    if (!Number.isInteger(v) || v <= 0 || v >= 1e9) p.push(`[default-finite] DEFAULT_CAPS.${scope}.${w}.${k} is ${JSON.stringify(v)}; a default cap is a finite whole number above zero`);
  }
  for (const scope of ['agent', 'hub']) for (const k of ['max_asks', 'max_turns', 'max_ms', 'max_cost_cents']) if (!(caps?.[scope]?.hour?.[k] <= caps?.[scope]?.day?.[k])) p.push(`[default-finite] ${scope}: the hour's ${k} is above the day's`);
  for (const w of ['hour', 'day']) for (const k of ['max_asks', 'max_turns', 'max_ms', 'max_cost_cents']) if (!(caps?.agent?.[w]?.[k] <= caps?.hub?.[w]?.[k])) p.push(`[default-finite] the agent's ${w} ${k} is above the hub's`);
  return p;
}
export const LOOP_CHECKS = Object.freeze({ 'hub-cap': hubCapProblems, 'agent-cap': agentCapProblems, 'mute-cap': muteCapProblems, 'in-flight': inFlightProblems, 'cost-cap': costCapProblems, 'cross-hub': crossHubProblems, 'bell-windows': bellWindowsProblems, 'per-session-bell': perSessionBellProblems, 'default-finite': defaultFiniteProblems });
const BL = 'limits.mjs';
export const BELL_MUTANTS = Object.freeze({
  'the hub-wide ask cap is never consulted': { kinds: HUB_KINDS, patches: [[BL, "if (rh.hit) return { ok: false, cap: 'hub.' + rh.hit };", 'if (false) return { ok: false, cap: "hub." };']], red: ['hub-cap', 'mute-cap', 'cost-cap', 'bell-windows'] },
  'the agent-wide ask cap is never consulted': { kinds: ['hub-local'], patches: [[BL, "if (ra.hit) return { ok: false, cap: 'agent.' + ra.hit };", 'if (false) return { ok: false, cap: "agent." };']], red: ['agent-cap', 'cross-hub', 'default-finite', 'bell-windows'] },
  'the bell\'s per-session limit is gone': { kinds: ['hub-local'], patches: [['bell.mjs', "if (!H.limits.checkMessage(sessionRef).ok) return await refuse('rate');", "if (false) return await refuse('rate');"]], red: ['per-session-bell'] },
  'the default agent cap is a million asks and a million turns (finite, but not a cap)': { kinds: ['hub-local'], patches: [[BL, 'max_asks: 120, max_turns: 120, max_ms: 1_800_000, max_cost_cents: 500', 'max_asks: 1000000, max_turns: 1000000, max_ms: 1_800_000, max_cost_cents: 500']], red: ['default-finite'] },
  'the hour window is one minute long (a spend is forgotten too early)': { kinds: ['hub-local'], patches: [[BL, 'const WINDOW_MIN = { hour: 60, day: 1440 };', 'const WINDOW_MIN = { hour: 1, day: 1440 };']], red: ['bell-windows'] },
  'every hub has its own ledger for an agent (the agent-wide cap is per hub, not per agent)': { kinds: ['hub-local'], patches: [[BL, 'const hub = ledger(hubs, hubId, hubCaps), ag = ledger(agents, slug, agentCaps);', 'const hub = ledger(hubs, hubId, hubCaps), ag = ledger(agents, hubId + "/" + slug, agentCaps);']], red: ['cross-hub', 'bell-windows'] },
  'asks in flight are not counted (nothing is held while the Reserve thinks)': { kinds: ['hub-local'], patches: [[BL, 'for (const d of Object.keys(held)) b[d] += held[d];', 'void held;']], red: ['in-flight', 'hub-cap'] },
});

// ═══════════════════════════════════════════════════ THE REAL STACK ═══════════════════════════════════════════════════
/** Pick a free port of [lo, hi] AND HOLD IT (a listener on 127.0.0.1) until release(): the door takes a moment to build, and other test runs of this container pick ports too. */
async function holdPort(lo, hi) {
  const port = await freePort(lo, hi);
  const srv = createNetServer();
  await new Promise((resolve, reject) => { srv.once('error', reject); srv.listen(port, '127.0.0.1', resolve); });
  return { port, release: () => new Promise((r) => srv.close(() => r())) };
}
/**
 * A door built with the real `ohana` (init → adopt the starter agent → init --full → sanctuary init), a mock model server on loopback, the agent failed over to it (the openai-compatible runtime: the
 * server's request log is the MODEL-CALL counter), and — what an owner's editor does with the Reserve STOPPED — small agent-wide caps written into the registry (there is no command-line knob for them yet:
 * the registry's `policy.wake.agent_caps` is the owner's file). `ohana hub dev` runs as a child process; the bell is started and stopped by startBell() / stopBell().
 * opts: { reserveCaps: { hour, day } (all three fields each) · bellLimits: bell.config.json `limits` · rest: rest the agent again after the failover }
 * → { base, root, HUB, model, regPath, registry(), receipts(), startBell(), stopBell(), setBellLimits(limits), stop() }
 */
export async function bootStack(t, { name = 'l24', reserveCaps = null, bellLimits = null, rest = false } = {}) {
  const base = tmp(null, 'ohana-l24-e2e-');
  const held = await holdPort(18400, 18409);
  const HUB = 'http://127.0.0.1:' + held.port;
  const cleanups = [];
  const stack = { base, HUB, hubPort: held.port };
  const cleanAll = async () => { for (const c of cleanups.reverse()) { try { await c(); } catch { /* best effort */ } } rmSync(base, { recursive: true, force: true }); };
  try {
    stack.model = await startMockModel({ port: await freePort(18440, 18449) });
    cleanups.push(() => stack.model.close());
    const door = await buildDoor(base, { name, hub: HUB });
    stack.door = door; stack.root = door.root;
    const cfgPath = join(door.root, 'ohana.config.json');
    const cfg = readJson(cfgPath);
    cfg.sanctuary.runtimes = [{ name: 'rack', adapter: 'openai-compatible', base_url: stack.model.url, model: 'scripted-model-1', label: 'a scripted model on this machine' }];
    writeFileSync(cfgPath, JSON.stringify(cfg, null, 2) + '\n');
    for (const args of [['init', '--full'], ['sanctuary', 'init']]) { const r = await ohana([...args, '-C', door.root]); if (r.code !== 0) throw new Error(args.join(' ') + ' failed: ' + r.err + r.out); }
    stack.regPath = join(door.root, 'sanctuary', 'reserve', 'registry.json');
    stack.registry = () => JSON.parse(readFileSync(stack.regPath, 'utf8'));
    if (reserveCaps) { const reg = stack.registry(); reg.agents.aria.policy.wake.agent_caps = reserveCaps; writeFileSync(stack.regPath, JSON.stringify(reg, null, 2) + '\n'); }
    for (const args of [['sanctuary', 'rest', '--agent', 'aria'], ['failover', '--to', 'rack', '--agent', 'aria'], ...(rest ? [['sanctuary', 'rest', '--agent', 'aria']] : [])]) { const r = await ohana([...args, '-C', door.root]); if (r.code !== 0) throw new Error(args.join(' ') + ' failed: ' + r.err + r.out); }
    stack.bellCfgPath = join(door.root, 'bell', 'bell.config.json');
    stack.setBellLimits = (limits) => { const bc = readJson(stack.bellCfgPath); bc.poll = { ...bc.poll, wait_s: 1 }; bc.beacon = { interval_ms: 500 }; bc.tick_ms = 1000; bc.typing_refresh_ms = 2000; bc.limits = { ...bc.limits, ...limits }; writeFileSync(stack.bellCfgPath, JSON.stringify(bc, null, 2) + '\n'); };
    stack.setBellLimits(bellLimits ?? {});
    await held.release();
    for (let attempt = 1; ; attempt++) {
      try { stack.hubProc = await startLong(process.execPath, [OHANA_BIN, 'hub', 'dev', '--port', String(held.port), '-C', door.root], { ready: /listening on/, label: 'ohana hub dev', timeoutMs: 60000 }); break; }
      catch (e) { if (attempt >= 3) throw e; await sleep(1500); }
    }
    cleanups.push(() => stack.hubProc.stop());
    stack.startBell = async () => {
      stack.bellProc = await startLong(process.execPath, [OHANA_BIN, 'bell', 'run', '-C', door.root], { ready: /"ev":"started"/, label: 'ohana bell run', timeoutMs: 60000 });
    };
    stack.stopBell = async () => {
      if (!stack.bellProc) return;
      writeFileSync(join(door.root, 'bell', 'STOP'), '');
      const r = await withTimeout(stack.bellProc.exited, 30000);
      if (!r) await stack.bellProc.stop('SIGKILL', 2000);
      rmSync(join(door.root, 'bell', 'STOP'), { force: true });
      stack.bellProc = null;
    };
    cleanups.push(() => stack.stopBell());
    stack.receipts = () => { const p = join(door.root, 'sanctuary', 'reserve', 'receipts', 'aria.jsonl'); return existsSync(p) ? readFileSync(p, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []; };
  } catch (e) { await held.release().catch(() => {}); await cleanAll(); throw e; }
  stack.stop = cleanAll;
  if (t && typeof t.after === 'function') t.after(() => stack.stop());
  return stack;
}
/** One visitor line over HTTP, the way the chat piece does it (with whatever headers the visitor wants to claim), then wait for the end of the exchange. → { sendStatus, final, answered, refused } */
export async function askLine(hubUrl, session, text, headers = {}, ms = 60000) {
  const r = await fetch(hubUrl + '/send', { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify({ session, text }) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) return { sendStatus: r.status, send: j, answered: false, refused: false, final: null };
  const seq = Number(j.seq);
  let after = 0; const lines = [];
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const pr = await fetch(`${hubUrl}/poll?session=${encodeURIComponent(session)}&after=${after}&wait=1`);
    const pj = await pr.json();
    for (const m of pj.messages || []) { after = Math.max(after, Number(m.seq) || 0); lines.push(m); }
    const final = lines.find((m) => m.role !== 'visitor' && m.reply_to === seq && !m.holdNote);
    if (final) return { sendStatus: 200, seq, final, answered: !(final.holdNote || final.sleepNote || final.throttleNote), refused: !!final.throttleNote };
  }
  throw new Error('no final line for ' + session + ' within ' + ms + ' ms');
}
/** n visitors at once, each in a fresh session, each claiming a different address in every header; the same benign question about the house tea */
export function stackFlood(stack, n, tag) {
  const question = 'what is the house tea at Aria Door?';
  return Promise.all(Array.from({ length: n }, (_, i) => askLine(stack.HUB, `${tag}-${i}-${rhex(2)}`, question, forged(i, { cf: true }))));
}
/**
 * (e2e) a flood through the real stack: exactly `cap` answers, every other visitor told the SAME polite thing (and that thing is `expectText`'s kind), the model server called exactly `cap` times more, and the hub itself
 * took every line (the caps — not the hub's own limits — did the bounding).
 */
export function judgeStackFlood({ results, cap, modelDelta, what, refusedLike = null }) {
  const p = [];
  const answered = results.filter((r) => r.answered);
  const refused = results.filter((r) => r.refused);
  const other = results.filter((r) => !r.answered && !r.refused);
  if (results.some((r) => r.sendStatus !== 200)) p.push(`[e2e] ${what}: the hub itself refused ${results.filter((r) => r.sendStatus !== 200).length} line(s) (${results.find((r) => r.sendStatus !== 200).sendStatus}); this scenario is about the caps`);
  if (answered.length !== cap) p.push(`[e2e] ${what}: ${answered.length} of ${results.length} visitors were answered; the cap allows ${cap}`);
  if (refused.length !== results.length - cap) p.push(`[e2e] ${what}: ${refused.length} visitors were refused; expected ${results.length - cap}`);
  if (other.length) p.push(`[e2e] ${what}: ${other.length} visitor(s) got neither an answer nor a refusal note`);
  const texts = new Set(refused.map((r) => r.final.text));
  if (texts.size > 1) p.push(`[e2e] ${what}: ${texts.size} different refusal texts; the refusal is one polite line`);
  const t = refused[0]?.final.text ?? '';
  if (refused.length && (t.length < 20 || t.length > 400 || /\b(error|undefined|exception|stack)\b/i.test(t))) p.push(`[e2e] ${what}: the refusal is not a polite sentence: ${JSON.stringify(t.slice(0, 100))}`);
  if (refusedLike && refused.length && !refusedLike.test(t)) p.push(`[e2e] ${what}: the refusal ${JSON.stringify(t.slice(0, 100))} is not the expected kind (${refusedLike})`);
  if (modelDelta !== cap) p.push(`[e2e] ${what}: the model server was called ${modelDelta} time(s); expected exactly ${cap}`);
  return p;
}

// ═══════════════════════════════════════════════════ STATIC: THE GATES ═══════════════════════════════════════════════════
// "A session is not an identity" as the shape of the code: the model is reached ONLY through the caps, the books of the caps are keyed by agent and hub (never by anything a visitor chose), every visitor line
// meets the address-wide and hub-wide limits, and an address comes from the socket or from the ONE header an owner named. Pure functions over source text (a mutated copy is handed to the same lint).
export const FORGEABLE_NAMES = Object.freeze(['x-forwarded-for', 'cf-connecting-ip', 'x-real-ip', 'forwarded', 'true-client-ip', 'x-client-ip', 'fastly-client-ip', 'x-cluster-client-ip', 'x-hub-ip']);
const SESSIONISH = /sess|sref|session/i;
const isId = (t, v) => t && t.k === 'id' && (v === undefined || t.v === v);

/** the bodies of every function/method/arrow-function called `name` → [{ from, to, line }] (token indices of the inside of the braces) */
function bodiesOf(toks, name) {
  const out = [];
  for (let i = 0; i < toks.length; i++) {
    if (!isId(toks[i], name) || toks[i - 1]?.v === '.') continue;
    let open = -1;
    if (toks[i + 1]?.v === '(') { const close = matching(toks, i + 1); if (close > 0 && toks[close + 1]?.v === '{') open = close + 1; }
    else if (toks[i + 1]?.v === '=') {
      let j = i + 2; if (isId(toks[j], 'async')) j++;
      if (toks[j]?.v === '(') { const close = matching(toks, j); if (close > 0 && toks[close + 1]?.v === '=' && toks[close + 2]?.v === '>' && toks[close + 3]?.v === '{') open = close + 3; }
    }
    if (open < 0) continue;
    const end = matching(toks, open);
    if (end > 0) out.push({ from: open + 1, to: end, line: toks[i].line });
  }
  return out;
}
/** every occurrence of the token-value sequence `seq` ([ 'spend', '.', 'admit', '(' ]) → indices of its first token */
function seqAt(toks, seq, from = 0, to = toks.length) {
  const out = [];
  for (let i = from; i + seq.length <= to; i++) if (seq.every((v, k) => toks[i + k].v === v && (toks[i + k].k === 'p' || toks[i + k].k === 'id'))) out.push(i);
  return out;
}
const inside = (i, bodies) => bodies.some((b) => i >= b.from && i < b.to);
/** the identifiers among the arguments of the call whose '(' is at `paren` */
function argIds(toks, paren) { const close = matching(toks, paren); return close < 0 ? [] : toks.slice(paren + 1, close).filter((t) => t.k === 'id').map((t) => t.v); }
const strTokens = (toks) => toks.filter((t) => t.k === 'str' || t.k === 'tpl');

/**
 * `files` = { reserve: [{ rel, text }…] (packages/reserve/src/*.mjs, not adapters), bell: text of bell.mjs, limits: text of limits.mjs, hubLocal: text, worker: text }. → { violations, seen }
 * `seen` counts what the lint actually looked at, so a lint that finds nothing cannot pass by being blind.
 */
export function lintGates(files) {
  const v = []; const seen = { askCalls: 0, bookCalls: 0, bellModelCalls: 0, limitersChecked: 0, visitorLineSites: 0, addressNames: 0 };
  const add = (rel, line, text) => v.push({ law: 'L24', rel, line, text });
  // ── G1 · the model is reached only through the Reserve's agent-wide caps ──
  for (const f of files.reserve) {
    const toks = tokenize(f.text);
    const asks = toks.map((t, i) => (isId(t, 'ask') && toks[i - 1]?.v === '.' && toks[i + 1]?.v === '(' ? i : -1)).filter((i) => i >= 0);
    if (!asks.length) continue;
    const askBody = bodiesOf(toks, 'ask'); const probeBody = bodiesOf(toks, '#behaviorProbes');
    for (const i of asks) {
      seen.askCalls++;
      if (!inside(i, askBody) && !inside(i, probeBody)) add(f.rel, toks[i].line, `a runtime .ask( call outside Reserve.ask() and the owner's behaviour probes: a model call that does not pass the agent-wide caps`);
    }
    for (const b of askBody) {
      const caps = seqAt(toks, ['agentCaps', '('], b.from, b.to)[0]; const win = seqAt(toks, ['this', '.', '#windowSpend', '('], b.from, b.to)[0];
      const own = asks.filter((i) => i >= b.from && i < b.to)[0]; const rec = seqAt(toks, ['this', '.', '#recordSpend', '('], b.from, b.to)[0];
      if (caps === undefined) add(f.rel, b.line, 'Reserve.ask() never reads agentCaps(): the agent-wide caps are not consulted');
      if (win === undefined) add(f.rel, b.line, 'Reserve.ask() never reads #windowSpend(): what the agent has spent is not looked at');
      if (own === undefined) add(f.rel, b.line, 'Reserve.ask() never asks a runtime: the lint has nothing to guard (the shape changed)');
      else if ((caps !== undefined && own < caps) || (win !== undefined && own < win)) add(f.rel, toks[own].line, 'the runtime is asked BEFORE the agent-wide caps are read: a model call that is not capped');
      if (rec === undefined) add(f.rel, b.line, 'Reserve.ask() never books its spend (#recordSpend): the next visitor sees an agent that has spent nothing');
    }
  }
  // ── G2 · the books are keyed by AGENT and HUB: no argument of a book call is, or comes from, a session ──
  const books = (rel, text, seqs) => {
    const toks = tokenize(text);
    for (const seq of seqs) for (const i of seqAt(toks, seq)) {
      seen.bookCalls++;
      const bad = argIds(toks, i + seq.length - 1).filter((n) => SESSIONISH.test(n));
      if (bad.length) add(rel, toks[i].line, `${seq.filter((s) => s !== '(' && s !== '.').join('.')}( … ${bad.join(', ')} … ): the agent-wide books are keyed by something a visitor chose`);
    }
  };
  for (const f of files.reserve) books(f.rel, f.text, [['this', '.', '#recordSpend', '('], ['this', '.', '#windowSpend', '('], ['addSpend', '('], ['readBuckets', '(']]);
  books('packages/bell/src/bell.mjs', files.bell, [['spend', '.', 'admit', '('], ['createSpendGate', '(']]);
  books('packages/bell/src/limits.mjs', files.limits, [['ledger', '('], ['createSpend', '('], ['hub', '.', 'hold', '('], ['ag', '.', 'hold', '('], ['hub', '.', 'room', '('], ['ag', '.', 'room', '(']]);
  // ── G3 · the bell asks the Reserve ONLY after the caps admitted the line ──
  {
    const toks = tokenize(files.bell);
    const proc = bodiesOf(toks, 'processMessage');
    const calls = [...seqAt(toks, ['reserve', '.', 'wake', '(']), ...seqAt(toks, ['reserve', '.', 'ask', '('])];
    seen.bellModelCalls += calls.length;
    if (!proc.length) add('packages/bell/src/bell.mjs', 1, 'processMessage() was not found: the lint has nothing to guard (the shape changed)');
    for (const i of calls) if (!inside(i, proc)) add('packages/bell/src/bell.mjs', toks[i].line, 'reserve.wake( / reserve.ask( outside processMessage(): a Reserve call that does not pass the hub-wide and agent-wide caps');
    for (const b of proc) {
      const admit = seqAt(toks, ['spend', '.', 'admit', '('], b.from, b.to)[0];
      if (admit === undefined) add('packages/bell/src/bell.mjs', b.line, 'processMessage() never calls spend.admit(: no hub-wide or agent-wide cap is consulted');
      else for (const i of calls.filter((c) => inside(c, [b]))) if (i < admit) add('packages/bell/src/bell.mjs', toks[i].line, 'the Reserve is woken or asked BEFORE spend.admit( has judged the line');
    }
  }
  // ── G4 · every visitor line meets the address-wide and hub-wide limits, and an address is the socket or ONE named header ──
  for (const [rel, text, kind] of [['packages/bell/src/hub-local.mjs', files.hubLocal, 'hub-local'], ['templates/hub-worker/worker.js', files.worker, 'worker']]) {
    const toks = tokenize(text);
    const rate = bodiesOf(toks, 'rateCheck'); const enq = bodiesOf(toks, 'enqueueVisitor');
    if (!rate.length || !enq.length) { add(rel, 1, 'rateCheck() or enqueueVisitor() was not found: the lint has nothing to guard (the shape changed)'); continue; }
    seen.limitersChecked++;
    const has = (b, name) => toks.slice(b.from, b.to).some((t) => isId(t, name));
    for (const [need, what] of [['ipHits', 'the per-address table (ipHits)'], ['fair', 'the fair share'], ['rateGlobalPerMin', 'the hub-wide cap (rateGlobalPerMin)'], ['ratePerMin', 'the per-session limit (ratePerMin)']]) if (!has(rate[0], need)) add(rel, rate[0].line, `rateCheck() no longer consults ${what}: the limits would stand alone`);
    if (!seqAt(toks, [kind === 'worker' ? 'this' : 'rateCheck', ...(kind === 'worker' ? ['.', 'rateCheck'] : []), '('], enq[0].from, enq[0].to).length) add(rel, enq[0].line, 'enqueueVisitor() does not call rateCheck(): a visitor line would skip every limit');
    const sites = toks.map((t, i) => (isId(t, 'role') && toks[i + 1]?.v === ':' && toks[i + 2]?.k === 'str' && toks[i + 2].v === 'visitor' ? i : -1)).filter((i) => i >= 0);
    seen.visitorLineSites += sites.length;
    for (const i of sites) if (!inside(i, enq)) add(rel, toks[i].line, 'a visitor line is created outside enqueueVisitor(): it would skip the per-session, per-address and hub-wide limits');
    const names = strTokens(toks).filter((t) => FORGEABLE_NAMES.includes(String(t.v).toLowerCase()));
    seen.addressNames += names.length;
    if (kind === 'hub-local') {
      for (const t of names) add(rel, t.line, `the header name "${t.v}" is written into the hub: a client address may come only from the socket or from the header the OWNER named (o.trustProxyHeader)`);
      const ck = bodiesOf(toks, 'clientKey')[0];
      if (!ck) add(rel, 1, 'clientKey() was not found: the lint has nothing to guard (the shape changed)');
      else {
        const body = toks.slice(ck.from, ck.to);
        if (!body.some((t, i) => isId(t, 'remoteAddress'))) add(rel, ck.line, 'clientKey() no longer falls back to the socket address (remoteAddress)');
        const guard = seqAt(toks, ['if', '(', 'o', '.', 'trustProxyHeader', ')'], ck.from, ck.to)[0]; const read = seqAt(toks, ['req', '.', 'headers', '['], ck.from, ck.to)[0];
        if (read !== undefined && (guard === undefined || read < guard)) add(rel, toks[read].line, 'clientKey() reads a request header outside the `if (o.trustProxyHeader)` guard');
      }
    } else {
      const ok = names.filter((t) => String(t.v).toLowerCase() === 'cf-connecting-ip' || String(t.v).toLowerCase() === 'x-hub-ip');
      for (const t of names) if (!ok.includes(t)) add(rel, t.line, `the Worker names the header "${t.v}": the only client-address header it may believe is cf-connecting-ip (Cloudflare's edge sets it); x-hub-ip is its own`);
      if (!names.some((t) => String(t.v).toLowerCase() === 'cf-connecting-ip')) add(rel, 1, 'the Worker no longer reads cf-connecting-ip: the lint has nothing to guard (the shape changed)');
    }
  }
  return { violations: v, seen };
}
/** the texts lintGates reads, from a repository root (the live one, or any copy) */
export function gateFiles(root = REPO) {
  const rd = (rel) => readFileSync(join(root, rel), 'utf8');
  const reserve = readdirSync(join(root, 'packages', 'reserve', 'src')).filter((f) => f.endsWith('.mjs')).sort().map((f) => ({ rel: 'packages/reserve/src/' + f, text: rd('packages/reserve/src/' + f) }));   // every module of the Reserve (the runtime adapters are the runtimes themselves: their `ask` is what the caps guard)
  return { reserve, bell: rd('packages/bell/src/bell.mjs'), limits: rd('packages/bell/src/limits.mjs'), hubLocal: rd('packages/bell/src/hub-local.mjs'), worker: rd('templates/hub-worker/worker.js') };
}
/** a copy of the real texts with ONE edit — `edit(files)` returns the text it changed; a replace that matches nothing (or twice) is an error, so a refactor cannot turn a fixture into a no-op */
export function gateFixture(edits) {
  const f = gateFiles();
  const sub = (get, set, from, to, all = false) => { const t = get(); const n = t.split(from).length - 1; if (n < 1 || (!all && n !== 1)) throw new Error(`gate fixture target must occur ${all ? 'at least once' : 'exactly once'} (found ${n}): ${from.slice(0, 70)}`); set(all ? t.split(from).join(to) : t.replace(from, () => to)); };
  const reserve = f.reserve.find((x) => x.rel.endsWith('/reserve.mjs'));
  const where = { reserve: [() => reserve.text, (x) => { reserve.text = x; }], bell: [() => f.bell, (x) => { f.bell = x; }], limits: [() => f.limits, (x) => { f.limits = x; }], hubLocal: [() => f.hubLocal, (x) => { f.hubLocal = x; }], worker: [() => f.worker, (x) => { f.worker = x; }] };
  for (const [file, from, to, all] of edits) sub(...where[file], from, to, all);
  return f;
}
export const GATE_FIXTURES = Object.freeze({
  'a model call BEFORE the caps are read (inside Reserve.ask)': { edits: [['reserve', 'const pol = entry.policy.wake.budget;', 'await rt.ask(handle, { text, context: ctx }); const pol = entry.policy.wake.budget;']], re: /BEFORE the agent-wide caps/ },
  'a second model call site outside Reserve.ask': { edits: [['reserve', 'touch(slug, { now } = {}) {', 'async sneaky(rt, handle) { return rt.ask(handle, { text: "x" }); }\n  touch(slug, { now } = {}) {']], re: /outside Reserve\.ask/ },
  'the books keyed by the session (Reserve)': { edits: [['reserve', 'await this.#recordSpend(slug, d);', 'await this.#recordSpend(sess, d);']], re: /keyed by something a visitor chose/ },
  'the books keyed by the session (bell)': { edits: [['bell', 'const adm = spend.admit(H.cfg.id, slug, budget);', 'const adm = spend.admit(H.cfg.id, sessionRef, budget);']], re: /keyed by something a visitor chose/ },
  'the Reserve woken BEFORE spend.admit': { edits: [['bell', 'const adm = spend.admit(H.cfg.id, slug, budget);', 'await reserve.wake({}); const adm = spend.admit(H.cfg.id, slug, budget);']], re: /BEFORE spend\.admit/ },
  'a Reserve call outside processMessage': { edits: [['bell', 'class Sem {', 'async function sneaky(reserve) { return reserve.ask("aria", {}); }\nclass Sem {']], re: /outside processMessage/ },
  'hub-local: rateCheck without the per-address table': { edits: [['hubLocal', 'ipHits', 'tableOfNothing', true]], re: /per-address table/ },
  'hub-local: a forgeable header name written into the hub': { edits: [['hubLocal', 'const h = req.headers[o.trustProxyHeader];', "const h = req.headers[o.trustProxyHeader] ?? req.headers['x-forwarded-for'];"]], re: /written into the hub/ },
  'hub-local: a visitor line created outside enqueueVisitor': { edits: [['hubLocal', 'function reply(b) {', "function reply(b) {\n    store({ seq: ++S.seq, session: 'x', role: 'visitor', name: 'x', text: 'x', ts: now() });"]], re: /outside enqueueVisitor/ },
  'the Worker: x-forwarded-for believed': { edits: [['worker', 'fwd.set("x-hub-ip", req.headers.get("cf-connecting-ip") || "");', 'fwd.set("x-hub-ip", req.headers.get("cf-connecting-ip") || req.headers.get("x-forwarded-for") || "");']], re: /only client-address header/ },
  'the Worker: enqueueVisitor skips rateCheck': { edits: [['worker', 'this.rateCheck(session, ip, now, { paid: !!(extra && extra.paid) });', 'void ip;']], re: /does not call rateCheck/ },
});
