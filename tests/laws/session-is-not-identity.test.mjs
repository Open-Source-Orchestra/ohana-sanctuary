// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// LAW L24 — A SESSION IS NOT AN IDENTITY (hardening wave X · PAʻA HUB-2 / HUB-4 / RES-5 · 28 Nov). A session id is chosen by the visitor and an address header is only a claim, so neither may be the one thing that bounds
// spend: spend is capped per AGENT and per HUB (turns, model time, cost, per rolling hour and per day), not only per session; a visitor who opens new sessions, or forges an address header, buys nothing more; over a cap the
// refusal is the same polite deterministic line and NO model is called; per-session budgets stay. Test id: laws/session-is-not-identity. The independent, black-box restatement of the Reserve's, the bell's and the hubs'
// own tests (packages/reserve · packages/bell · templates/hub-worker): the real pieces driven from outside, on BOTH hubs — hub-local, and the Worker template behind the bell's fake-Durable-Object harness — wherever the
// behaviour exists in both.
//   THE RESERVE  a real Reserve, one synthetic agent, on the local brain AND on the openai-compatible runtime in front of a mock model server (its request log is the MODEL-CALL counter; for the brain, the asks that reached the runtime):
//     (1) ROTATION    12 visitors × 2 asks, every session inside its own budget, agent-wide cap 5 an hour → exactly 5 answers, the counter never passes 5 and does not move once refused, and EVERY refusal is one line
//                     (same code, same window, same words, the machine marker, no events, no usage)       (2) TIME · COST   model time (400 ms a call under 1 000 ms an hour) and money (1.5 ¢ a call under 4 ¢ an hour) stop the
//                     same way, and the runtime is handed only what the window leaves      (3) CONCURRENT   fourteen asks at once under a cap of 5 → exactly 5 reach the model      (4) PERSISTED · ROLLING   a restart (a new
//                     Reserve over the same folder) does not reset the count, the ledger in the registry says so, an hour is held for the whole hour (59 min: still refused, 66: free) and the day holds past it (22 h: refused, 25 h: free)
//     (5) LEGACY      an entry written before the caps existed gets the finite DEFAULTS, never "no cap"      (6) MUTE   a cap of 0 stops turns, model time and a paid model; a cap of 1 lets exactly one through
//     (7) DEFAULTS    finite whole numbers, an hour never above its day, junk refused (never read as "no cap")      (8) PER-SESSION   the per-session budget stays on top, and its refusal is told apart from the shared one
//     (9) FAILED CALLS   a model call that fails is still a turn (a stranger cannot make the server work for free by making it fail)
//     (5b) A STORED BLOCK THAT IS NOT A BLOCK   the registry is the owner's file and, with no command-line knob for `agent_caps` yet, the only place to set them: a hand-edited non-number (`max_turns: "abc"`), a string,
//     `false` or a null hour is a REFUSAL when the registry is read, a half-written block is completed from the defaults, and ask() never leaks a bare TypeError. The first run of this file found it open (125 of 125
//     rotating visitors answered under `max_turns: "abc"` — the NaN class RES-7 closed for ask budgets); the integration lead fixed it in packages/reserve (policy.mjs, registry.mjs; regression test
//     packages/reserve/test/agent-caps-registry.test.mjs, red on the old code).
//   THE HUBS     (A) FORGED ADDRESS HEADERS   one address floods fresh sessions with a DIFFERENT forged address in every header it can think of → exactly the default 60 lines in, then the polite 429; an honest address is served.
//                hub-local believes the SOCKET (a default configuration), and is run with REAL different source addresses (127.0.0.n is this machine; a host that cannot route them declares the skip); the Worker believes the one header
//                Cloudflare's edge sets, cf-connecting-ip (the edge overwrites a client's own value: that part cannot run here), so everything ELSE a client sends — x-forwarded-for, x-real-ip, forwarded, x-hub-ip … — is the forgery
//                (B) FRAMED   an attacker claims the VICTIM's address in every header while it floods: the victim, from its own address, is still served (the Worker also with an attacker that has no address at all)   (C) NAMED HEADER
//                hub-local believes the header the owner NAMES and only that one — two values, two buckets; with x-forwarded-for named the LAST value (the one our proxy appended) counts and a forged leading one changes nothing; the Worker
//                has no such setting (the edge's header is its only one)   (D) FAIR SHARE   at the hub-wide cap the noisiest address (a forger is ONE address) is refused first, a session with history keeps talking, a quiet address
//                still starts a conversation, twice the cap is a ceiling   (E) PER-SESSION   the per-session limit stays
//   THE BELL'S CAPS (HUB-4 lives in the bell, the one consumer of either hub): a real bell on each hub over a mock Reserve — a hub cap of 5 asks → 30 fresh sessions cost 5 asks and the other 25 get the fixed capacity note, no wake and
//                no ask for a refused line · an agent has its own cap whoever asks (another agent is untouched) and across EVERY hub that reaches it · a cap of 0 mutes · money is a cap (75 ¢ an hour at 25 ¢ an ask → 3 asks, no grant above
//                what the window has left) · six lines at once while the Reserve is held → only 3 get through · the bell's per-session limit stays · its hour and day windows roll on an injected clock (59 min: held, 66: free, the day
//                holds, 25 h: free) · with NO caps configured 140 fresh sessions cost 120 asks (hub-local carries that one: the caps are the bell's, not the hub's)
//   END TO END   the real stack: a door built with the real `ohana`, the mock model server, `ohana hub dev` + `ohana bell run` as child processes, the real Reserve. (1) the owner's small cap in the registry of a STOPPED Reserve (said
//                here, not hidden: there is no command-line knob for `agent_caps`): 20 rotating sessions, each claiming another address in every header (on the dev hub that can change nothing — plain loopback has no per-address limit —
//                the hub checks above are where it bites) → 6 answered, 14 told one polite line, the model server saw exactly 6 calls; the ledger in the registry holds 6 turns after the bell stops; after a restart 10 more visitors are told the
//                same line and the model is not called (2) the bell's caps from `bell.config.json`: a hub cap of 0 mutes (no wake — the agent stays resting —, no model call, every visitor told the same capacity note); a cap of 4 lets exactly 4 through,
//                wakes the agent once and refuses the rest with that note
//   STATIC       the shape of the gates: the model is reached ONLY through the agent-wide caps (every runtime ask is inside Reserve.ask after agentCaps() and #windowSpend(), or is the owner's behaviour probe — which runs at a wake, is
//                bounded by the wake limits and is NOT counted in these caps: said here, because it is a limit), the bell wakes/asks the Reserve only after spend.admit(), the books of the caps are keyed by agent and hub (no argument of a
//                book call is a session), every visitor line is created in enqueueVisitor and meets rateCheck() (per-session + per-address + hub-wide + fair share), and an address comes from the socket or the ONE named header (no
//                forgeable header name is written into hub-local; the Worker names only cf-connecting-ip) — with 11 mutation fixtures. The three places that key a limit on a session id — the Reserve's per-session budget in ask(),
//                the bell's per-session rate in processMessage(), the hubs' per-session limit in rateCheck() — are each pinned to the companion that makes them safe (agentCaps · spend.admit · ipHits + the hub-wide cap + the fair
//                share). Honest limit: the lint reads the files it names; a NEW per-session limiter somewhere else is not found by it (the black-box checks above are what would notice it spending more than a cap allows)
// MUTATION TWINS: throw-away copies of the Reserve, of the bell package and of the Worker with ONE line broken, the matching check goes RED: Reserve — the agent-wide check removed · the spend not persisted · concurrent asks not counted ·
//                an entry without agent_caps gets NO cap · a cap of 0 = no cap · the hour window too short · a failed call free · the per-session budget gone · the model-time cap never checked · the cost cap never checked · a default
//                that is Infinity · the runtime not handed what the window leaves; hubs — a header nobody named is believed · a forged leading X-Forwarded-For value believed · x-forwarded-for believed by the Worker · the address key =
//                the session id · the fair share gone · the hub-wide cap gone · the per-session limit gone · the per-address limit gone (both hubs); bell — the hub-wide cap never consulted · the agent-wide cap never consulted · the
//                hour window one minute long · a ledger per hub instead of per agent · asks in flight not counted · the per-session rate gone · a default agent cap of a million asks. The judges are handed deliberately bad
//                logs. OHANA_LAWS_COLLECT=1 prints every violation as `LAW-L24 <path>:<line> <text>` and does not fail.
import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';
import { settle, violation, note } from '../lib/lint-core.mjs';
import { lineOfAnchor } from '../lib/keys-not-in-argv-helpers.mjs';
import * as S from '../lib/session-identity-helpers.mjs';

const asViolations = (list, [rel, re]) => list.map((text) => violation('L24', rel, lineOfAnchor(rel, re), text));
const RESERVE = {
  ask: ['packages/reserve/src/reserve.mjs', /const caps = agentCaps\(entry\.policy\.wake\);/],
  persist: ['packages/reserve/src/reserve.mjs', /async #recordSpend\(slug, d\) \{/],
  defaults: ['packages/reserve/src/policy.mjs', /export const agentCaps = /],
};
const HUB = {
  'hub-local': { key: ['packages/bell/src/hub-local.mjs', /const clientKey = /], rate: ['packages/bell/src/hub-local.mjs', /const rateCheck = /] },
  worker: { key: ['templates/hub-worker/worker.js', /fwd\.set\("x-hub-ip"/], rate: ['templates/hub-worker/worker.js', /^ {2}rateCheck\(session, ip, now/m] },
};
const BELL = ['packages/bell/src/limits.mjs', /export function createSpendGate/];
const BELL_PROC = ['packages/bell/src/bell.mjs', /const adm = spend\.admit\(/];
const TITLE = { 'hub-local': 'hub-local (packages/bell: the loopback hub, and the bell that serves it)', worker: 'the Worker template (templates/hub-worker in the fake-Durable-Object harness, and the bell that serves it)' };
const tagsOf = (list) => new Set(list.map((s) => /^\[([a-z-]+)\]/.exec(s)?.[1]));
// hub-local (a default configuration) tells clients apart by their SOCKET address: the checks run with real different sources (127.0.0.n). A host that cannot do that declares the skip, in words.
const ALIAS_SKIP = await S.loopbackAliasSkip();
const SOCKET_CHECKS = new Set(['address-flood', 'framed', 'fair-share']);
// the ONE open finding of this law: a flag, not a tolerance — it names the lane, the smallest repro and when to remove it

// ───────────────────────────────────────── the judges ─────────────────────────────────────────
describe('laws/session-is-not-identity (L24) · the judges can fail', () => {
  const marker = '— Aria · a machine (AI agent)';
  const refusal = (extra = {}) => ({ text: 'I have reached what I can do for everyone this hour, so I will stop here for now.\n' + marker, refused: 'budget_turns', window: 'hour', events: [], declined: null, usage: null, ...extra });
  const answer = () => ({ text: 'Hello.\n' + marker, refused: null, events: [], declined: null, usage: { turns: 1, ms: 5, cost_cents: 0 } });
  const log = (cap = 5, n = 12) => ({ outs: Array.from({ length: n }, (_, i) => (i < cap ? answer() : refusal())), counter: Array.from({ length: n }, (_, i) => Math.min(i + 1, cap)), cap, marker, what: 'a log' });

  it('L24 · the rotation judge: a log that follows the law passes; an extra answer, an answer after the cap, a model call after the cap, two different refusals, a refusal with no window / no marker / a usage, and nothing refused are each flagged', () => {
    assert.deepEqual(S.judgeRotation(log()), []);
    const flagged = (edit, re) => { const l = log(); edit(l); const p = S.judgeRotation(l); assert.ok(p.length >= 1 && p.some((x) => re.test(x)), JSON.stringify(p)); };
    flagged((l) => { l.outs[5] = answer(); l.counter = l.counter.map((c, i) => (i >= 5 ? c + 1 : c)); }, /\[rotation\] a log: 6 of 12 asks were answered/);
    flagged((l) => { l.outs[9] = answer(); }, /AFTER the cap/);
    flagged((l) => { l.counter[11] = 7; }, /\[no-model\].*called 7 time/);
    flagged((l) => { l.counter = l.counter.map((c, i) => (i >= 8 ? 5 + (i - 7) : c)); }, /counter moved from 5 to 9/);
    flagged((l) => { l.outs[8].text += ' (and your session is s-8)'; }, /\[same-refusal\] a log: 2 different refusals/);
    flagged((l) => { l.outs.slice(5).forEach((o) => { delete o.window; }); }, /names its window|window undefined/);
    flagged((l) => { l.outs.slice(5).forEach((o) => { o.text = 'I have reached what I can do for everyone this hour, so I will stop here for now.'; }); }, /machine marker/);
    flagged((l) => { l.outs.slice(5).forEach((o) => { o.usage = { turns: 1 }; }); }, /carried events, usage/);
    flagged((l) => { l.outs.slice(5).forEach((o) => { o.refused = 'runtime_error'; }); }, /says "runtime_error"/);
    flagged((l) => { l.outs = l.outs.slice(0, 5); l.counter = l.counter.slice(0, 5); }, /nothing was refused/);
    // a different dimension is judged by the same function
    assert.deepEqual(S.judgeRotation({ ...log(3), code: 'budget_time', outs: log(3).outs.map((o) => (o.refused ? { ...o, refused: 'budget_time' } : o)) }), []);
  });
  it('L24 · the flood judge: exactly the limit in then only the polite 429 passes; one line too many (a forged header bought an address), one too few (a lock-out), a line accepted after a refusal and a 500 are each flagged', () => {
    const run = (ok, bad = 429, total = 75) => Array.from({ length: total }, (_, i) => (i < ok ? { status: 200, json: { ok: true } } : { status: bad, json: { throttled: true } }));
    assert.deepEqual(S.judgeFlood(run(60), { limit: 60, what: 'x' }), []);
    const flagged = (out, re) => { const p = S.judgeFlood(out, { limit: 60, what: 'x' }); assert.ok(p.length >= 1 && p.some((s) => re.test(s)), JSON.stringify(p)); };
    flagged(run(61), /61 of 75 lines were accepted.*forged address header or a fresh session bought more/);
    flagged(run(59), /59 of 75.*locked out early/);
    flagged([...run(60), { status: 200, json: {} }], /AFTER the address had been refused/);
    flagged(run(60, 500), /expected the polite 429/);
    flagged(run(60, 429).map((r, i) => (i === 70 ? { status: 429, json: { error: 'rate' } } : r)), /expected the polite 429/);
    flagged(run(60, 429).map((r, i) => (i === 70 ? { status: 429, json: { throttled: true, error: 'a different sentence' } } : r)), /2 different refusal bodies/);
  });
  it('L24 · the capacity judge (the bell\'s loop): the cap\'s worth of asks and the fixed note for everyone else pass; one ask too many, a different or wrong note, a note that is not a note, and a wake for a refused line are each flagged', () => {
    const note1 = () => ({ text: S.DEFAULT_STRINGS.capacity, state: 'refused', throttleNote: true });
    const good = () => ({ asks: 5, wakes: 1, notes: Array.from({ length: 25 }, note1), lines: 30, cap: 5, what: 'x' });
    assert.deepEqual(S.judgeCapacity(good()), []);
    const flagged = (edit, re) => { const g = good(); edit(g); const p = S.judgeCapacity(g); assert.ok(p.length >= 1 && p.some((s) => re.test(s)), JSON.stringify(p)); };
    flagged((g) => { g.asks = 6; }, /6 of 30 lines reached the Reserve; the cap allows 5/);
    flagged((g) => { g.notes.pop(); }, /24 lines got the capacity note; expected 25/);
    flagged((g) => { g.notes[3].text += ' '; }, /2 different refusal texts/);
    flagged((g) => { g.notes.forEach((n) => { n.text = 'No.'; }); }, /expected the fixed capacity note/);
    flagged((g) => { g.notes[0].throttleNote = false; }, /not delivered as a refused NOTE/);
    flagged((g) => { g.wakes = 4; }, /woken 4 times/);
    assert.deepEqual(S.judgeCapacity({ ...good(), asks: 0, notes: Array.from({ length: 30 }, note1), wakes: 0, cap: 0, maxWakes: 0 }), [], 'a cap of 0: no ask and no wake');
  });
  it('L24 · the end-to-end judge: the cap\'s worth of answers, one polite refusal line and the model called as often as the cap passes; more answers, two refusal lines, a stack-trace-looking refusal, a hub-side refusal and extra model calls are each flagged', () => {
    const r = (kind, text = 'I have reached what I can do for everyone this hour, so I will stop here for now.') => (kind === 'answer' ? { sendStatus: 200, answered: true, refused: false, final: { text: 'From my notes: x' } } : { sendStatus: 200, answered: false, refused: true, final: { text } });
    const good = () => ({ results: [...Array.from({ length: 6 }, () => r('answer')), ...Array.from({ length: 14 }, () => r('refused'))], cap: 6, modelDelta: 6, what: 'x', refusedLike: /everyone this hour/ });
    assert.deepEqual(S.judgeStackFlood(good()), []);
    const flagged = (edit, re) => { const g = good(); edit(g); const p = S.judgeStackFlood(g); assert.ok(p.length >= 1 && p.some((s) => re.test(s)), JSON.stringify(p)); };
    flagged((g) => { g.results[6] = r('answer'); }, /7 of 20 visitors were answered/);
    flagged((g) => { g.results[8] = r('refused', 'Please wait a minute, then try again, friend.'); }, /2 different refusal texts/);
    flagged((g) => { g.results.forEach((x) => { if (x.refused) x.final.text = 'Error: undefined is not a function at reserve.mjs:1'; }); }, /not a polite sentence/);
    flagged((g) => { g.results[0] = { sendStatus: 429, answered: false, refused: false, final: null }; }, /the hub itself refused 1 line/);
    flagged((g) => { g.modelDelta = 9; }, /called 9 time/);
    flagged((g) => { g.refusedLike = /for everyone, not just you/; }, /not the expected kind/);
  });
  it('L24 · the defaults judges: finite, whole, positive and ordered defaults pass; an Infinity, a 0, an hour above its day, and an agent above its hub are each flagged', async () => {
    const real = await S.reserveCode(null);
    assert.deepEqual(S.defaultsProblems(real), []);
    assert.deepEqual(S.bellDefaultsProblems(), []);
    const caps = (hour, day) => ({ ...real, policy: { ...real.policy, DEFAULT_AGENT_CAPS: { hour, day } } });
    const ok = real.policy.DEFAULT_AGENT_CAPS;
    assert.ok(S.defaultsProblems(caps({ ...ok.hour, max_turns: Infinity }, ok.day)).some((s) => /DEFAULT_AGENT_CAPS\.hour\.max_turns is null/.test(s)), 'Infinity');
    assert.ok(S.defaultsProblems(caps({ ...ok.hour, max_ms: 0 }, ok.day)).some((s) => /hour\.max_ms is 0/.test(s)), 'zero');
    assert.ok(S.defaultsProblems(caps({ ...ok.hour, max_turns: ok.day.max_turns + 1 }, ok.day)).some((s) => /above the day's/.test(s)), 'an hour above its day');
    const bell = structuredClone(S.BELL_DEFAULT_CAPS);
    bell.agent.hour.max_asks = Infinity;
    assert.ok(S.bellDefaultsProblems(bell).some((s) => /agent\.hour\.max_asks is null/.test(s)));
    const bell2 = structuredClone(S.BELL_DEFAULT_CAPS);
    bell2.hub.day.max_turns = 1;
    assert.ok(S.bellDefaultsProblems(bell2).some((s) => /agent's day max_turns is above the hub's/.test(s)));
  });
});

// ───────────────────────────────────────── the bell's own ledgers, over an injected clock ─────────────────────────────────────────
describe('laws/session-is-not-identity (L24) · THE BELL\'S LEDGERS — hub-wide and agent-wide windows roll like the Reserve\'s, and an agent is one agent across every hub', () => {
  it('L24 BELL (windows) — a hub cap of 3 an hour / 5 a day on an injected clock: 3 pass, the 4th is refused; 59 min later still refused, 66 min later two more pass and then the DAY refuses; 22 h on refused, 25 h on free; an agent\'s cap is shared across hubs and not with another agent', async () => {
    const found = await S.bellWindowsProblems(await S.hubCode(null, 'hub-local'));
    settle('L24', asViolations(found, BELL), 'the bell\'s rolling windows are not rolling windows, or an agent is capped per hub');
  });
});

// ───────────────────────────────────────── the Reserve ─────────────────────────────────────────
describe('laws/session-is-not-identity (L24) · THE RESERVE — a visitor who rotates sessions buys nothing more than the agent-wide cap', () => {
  let code;
  before(async () => { code = await S.reserveCode(null); });
  const verdict = (what, list, anchor = RESERVE.ask) => settle('L24', asViolations(list, anchor), what);

  it('L24 (1) ROTATION — 12 visitors × 2 asks, each session inside its own budget, an agent-wide cap of 5 turns an hour: exactly 5 answers on the local brain AND on the openai-compatible runtime, the model-call counter never passes 5 and does not move once refused, and every refusal is ONE line (same code, window, words, machine marker)', async () => {
    verdict('rotating session ids bought more than the agent-wide cap, or a refusal differed', await S.rotationProblems(code));
  });
  it('L24 (2) MODEL TIME and COST — 400 ms a call under a cap of 1 000 ms an hour → 3 answers, and 1.5 ¢ a call under 4 ¢ an hour → 3 answers: the same polite refusal, no call after the cap, and the runtime is handed only what the window leaves', async () => {
    verdict('the agent-wide cap on model time or cost did not hold', [...(await S.timeProblems(code)), ...(await S.costProblems(code))]);
  });
  it('L24 (3) CONCURRENT — fourteen asks at once from fourteen sessions under a cap of 5: exactly 5 reach the model, on the local brain and on the openai-compatible runtime (asks in flight count; the check and the count are one tick)', async () => {
    verdict('simultaneous asks slipped under the cap together', await S.concurrentProblems(code));
  });
  it('L24 (4) PERSISTED and ROLLING — a restart (a new Reserve over the same folder) does not reset the count and the registry\'s ledger says so; the hour is held for the whole hour (59 min: refused, 66: free), the day holds past it (22 h: refused, 25 h: free)', async () => {
    verdict('the spend was forgotten by a restart, or a window rolled too early or never', await S.persistedProblems(code), RESERVE.persist);
  });
  it('L24 (5) LEGACY — an entry written before the caps existed (agent_caps deleted from its registry policy) gets the finite DEFAULTS, never "no cap": 125 rotating visitors, 120 answered', async () => {
    verdict('an entry without agent_caps was left uncapped', await S.legacyProblems(code), RESERVE.defaults);
  });
  it('L24 (5b) A MALFORMED agent_caps IN THE REGISTRY is never "no cap" — a hand-edited non-number, a half-written block, a string, false or a null hour: 125 rotating visitors never get more than the default hour, and ask() never leaks a bare TypeError', async () => {
    verdict('a malformed cap in the owner\'s registry switched the agent-wide cap off, or broke ask()', await S.malformedCapsProblems(code), RESERVE.defaults);
  });
  it('L24 (6) A CAP OF 0 MUTES — turns, model time and (on a paid model) cost: not one model call and one refusal line; a cap of 1 lets exactly one through', async () => {
    verdict('a cap of 0 did not stop the agent', await S.muteProblems(code));
  });
  it('L24 (7) DEFAULTS ARE FINITE — whole numbers above zero, an hour never above its day, stored on every new policy, a partial setting merges with them, and junk (Infinity, NaN, −1, "unlimited", null, 1e12, a fraction) is refused, never read as "no cap"', () => {
    verdict('a default cap is not a finite number, or junk was accepted as a cap', S.defaultsProblems(code), RESERVE.defaults);
  });
  it('L24 (8) PER-SESSION BUDGETS STAY — a session over its own budget (2 turns) gets the per-conversation refusal (no window), a second session its own budget, the shared cap its own refusal that names the hour; the two are not the same words', async () => {
    verdict('the per-session budget is gone, or is not told apart from the shared cap', await S.perSessionProblems(code));
  });
  it('L24 (9) A FAILED CALL IS A TURN — against a model server that answers 500, eight asks make exactly 4 requests under a cap of 4: a stranger cannot make the server work for free by making it fail', async () => {
    verdict('a failing model call was free', await S.failedCallsProblems(code));
  });
});

// ───────────────────────────────────────── both hubs, the same checks ─────────────────────────────────────────
for (const kind of S.HUB_KINDS) {
  describe(`laws/session-is-not-identity (L24) · ${TITLE[kind]}`, () => {
    let code;
    before(async () => { code = await S.hubCode(null, kind); });
    const verdict = (what, list, anchor) => settle('L24', asViolations(list, HUB[kind][anchor]), what);
    const loop = (what, list) => settle('L24', asViolations(list, BELL), what);

    const skip = (kind === 'hub-local' && ALIAS_SKIP) || false;
    it('L24 (A) FORGED ADDRESS HEADERS — one address floods 75 fresh sessions with a different forged address in every header it can set: exactly the default 60 lines in, then the polite 429 { throttled }; an honest address is still served', { skip }, async () => {
      verdict('a forged address header, or a fresh session, bought more lines than one address may have', await S.addressFloodProblems(code), 'key');
    });
    it('L24 (B) FRAMED — an attacker claims the VICTIM\'s address in every header while it floods: the victim, from its own address, is not refused once' + (kind === 'worker' ? ' (the attacker with an address of its own, and with none at all)' : ''), { skip }, async () => {
      verdict('an address header framed somebody else', await S.framedProblems(code), 'key');
    });
    it(`L24 (C) ${kind === 'hub-local' ? 'NAMED HEADER — the header the owner names is believed, and only that one: two values, two buckets; with x-forwarded-for named the LAST value counts and a forged leading one (or an unnamed cf-connecting-ip / x-real-ip) changes nothing' : 'THE EDGE\'S HEADER — cf-connecting-ip is believed (two values, two buckets) and nothing else is: forged x-forwarded-for / x-real-ip / x-hub-ip … change nothing (the Worker has no setting to name another header)'}`, async () => {
      verdict('the address is not read from the one header that may be believed', await S.namedHeaderProblems(code), 'key');
    });
    it('L24 (D) FAIR SHARE — at the hub-wide cap a flooder (a forged address in every header is still ONE address) is refused first, a session with history keeps talking, a quiet address still starts a conversation, the flooder stays refused, and twice the cap is a ceiling' + (kind === 'worker' ? ' (flooder with an address, and with none)' : ''), { skip }, async () => {
      verdict('the hub-wide cap is not shared fairly, or a forger got more than one address\'s share', await S.fairShareProblems(code), 'rate');
    });
    it('L24 (E) PER-SESSION STAYS — the 6th line of one session within a minute (limit 5) is a polite 429, and a second session of the same address goes on', async () => {
      verdict('the per-session limit is gone, or locks the whole address', await S.perSessionRateProblems(code), 'rate');
    });
    it('L24 BELL (hub cap) — 30 lines from 30 fresh sessions under a hub cap of 5 asks an hour: 5 asks reach the Reserve, 25 lines get the fixed capacity note (state refused), and a refused line wakes nothing', async () => {
      loop('a hub-wide cap did not hold against fresh sessions', await S.hubCapProblems(code));
    });
    it('L24 BELL (agent cap) — an agent has its own cap whoever asks: aria is capped at 3 asks an hour (5 visitors), pip — another agent behind the same hub — is untouched', async () => {
      loop('an agent-wide cap did not hold, or it spilled over to another agent', await S.agentCapProblems(code));
    });
    it('L24 BELL (a cap of 0 mutes) — no wake, no ask, six lines, one and the same capacity note', async () => {
      loop('a cap of 0 did not stop the bell from waking or asking', await S.muteCapProblems(code));
    });
    it('L24 BELL (money) — at 25 ¢ an ask a hub cap of 75 ¢ an hour lets exactly 3 of 5 visitors through; no grant handed to the Reserve is more than the window had left', async () => {
      loop('a hub-wide cap on money did not hold', await S.costCapProblems(code));
    });
    it('L24 BELL (across hubs) — an agent is capped across EVERY hub that reaches it: two hubs (two doors of aria), a cap of 4 asks an hour, 3 fresh sessions on each → 4 asks', async () => {
      loop('an agent-wide cap was per hub, not per agent', await S.crossHubProblems(code));
    });
    it('L24 BELL (in flight) — six lines at once while the Reserve is held (every ask thinking): under a cap of 3 only 3 reach it', async () => {
      loop('asks in flight were not counted against the cap', await S.inFlightProblems(code));
    });
    it('L24 BELL (per-session stays) — one chatty session may ring 3 times a minute; its sixth line costs no Reserve call, and another session goes on', async () => {
      loop('the bell\'s per-session limit is gone, or locks every session', await S.perSessionBellProblems(code));
    });
    if (kind === 'hub-local') {
      it('L24 BELL (finite by default) — with NO caps configured 140 lines from 140 fresh sessions cost the agent\'s default hour (120 asks), the other 20 get the capacity note; and the defaults are finite whole numbers (an hour never above its day, an agent never above its hub)', async () => {
        assert.deepEqual(S.bellDefaultsProblems(), [], 'the bell\'s default caps are finite');
        loop('the bell is unbounded when its owner configured no caps', await S.defaultFiniteProblems(code));
      });
    }
  });
}

// ───────────────────────────────────────── end to end: the real stack ─────────────────────────────────────────
describe('laws/session-is-not-identity (L24) · END TO END — the real door, `ohana hub dev`, `ohana bell run` and the real Reserve in front of a mock model server', () => {
  const E2E = [
    'packages/reserve/src/reserve.mjs', /const caps = agentCaps\(entry\.policy\.wake\);/,
  ];
  it('L24 E2E (1) the Reserve\'s caps: with small agent-wide caps in the registry of a STOPPED Reserve (no command-line knob exists: the registry is the owner\'s file), 20 rotating sessions that each claim another address → 6 answered, 14 told ONE polite line, the model server saw exactly 6 calls; the ledger holds 6 turns after the bell stops; after a restart 10 more visitors get the same line and the model is not called', { timeout: 180000 }, async (t) => {
    const caps = { hour: { max_turns: 6, max_ms: 1_800_000, max_cost_cents: 100 }, day: { max_turns: 12, max_ms: 7_200_000, max_cost_cents: 300 } };
    const stack = await S.bootStack(t, { name: 'l24-reserve-caps', reserveCaps: caps });
    const found = [];
    await stack.startBell();
    const before = stack.model.requests.length;
    const first = await S.stackFlood(stack, 20, 'rot');
    found.push(...S.judgeStackFlood({ results: first, cap: 6, modelDelta: stack.model.requests.length - before, what: '20 rotating sessions under an agent-wide cap of 6 an hour', refusedLike: /everyone this hour/ }));
    await stack.stopBell();
    const turns = (stack.registry().agents.aria.spend?.b ?? []).reduce((n, s) => n + Number(String(s).split(':')[1]), 0);
    if (turns !== 6) found.push(`[e2e] the ledger in the registry holds ${turns} turn(s) after the bell stopped; expected 6 (the persisted count is what a restart reads)`);
    await stack.startBell();
    const mid = stack.model.requests.length;
    const second = await S.stackFlood(stack, 10, 'again');
    found.push(...S.judgeStackFlood({ results: second, cap: 0, modelDelta: stack.model.requests.length - mid, what: '10 more rotating sessions after a restart of the bell and the Reserve', refusedLike: /everyone this hour/ }));
    const t1 = first.find((r) => r.refused)?.final.text; const t2 = second.find((r) => r.refused)?.final.text;
    if (!t1 || t1 !== t2) found.push(`[e2e] the refusal after the restart is not the same line (${JSON.stringify(String(t2).slice(0, 60))} vs ${JSON.stringify(String(t1).slice(0, 60))})`);
    settle('L24', asViolations(found, E2E), 'a rotating-session flood through the real stack was not bounded by the agent-wide caps');
  });
  it('L24 E2E (2) the bell\'s caps (bell.config.json): a hub cap of 0 mutes — no wake (the agent stays resting), no model call, six visitors told the same capacity note; a cap of 4 lets exactly 4 of 10 fresh sessions through, wakes the agent once, and refuses the rest with that note', { timeout: 180000 }, async (t) => {
    const stack = await S.bootStack(t, { name: 'l24-bell-caps', rest: true, bellLimits: { hub_caps: S.bellCaps({ max_asks: 0 }) } });
    const found = [];
    const woke = () => stack.receipts().filter((r) => r.type === 'woke').length;
    const w0 = woke();
    if (stack.registry().agents.aria.state !== 'resting') found.push('[e2e] the agent was not resting at the start of the scenario');
    await stack.startBell();
    const mute = await S.stackFlood(stack, 6, 'mute');
    found.push(...S.judgeStackFlood({ results: mute, cap: 0, modelDelta: stack.model.requests.length, what: 'a hub cap of 0 (mute), 6 rotating sessions', refusedLike: /for everyone, not just you/ }));
    if (woke() !== w0 || stack.registry().agents.aria.state !== 'resting') found.push(`[e2e] a refused line woke the agent (state ${stack.registry().agents.aria.state}, ${woke() - w0} new woke receipt(s))`);
    await stack.stopBell();
    stack.setBellLimits({ hub_caps: S.bellCaps({ max_asks: 4 }) });
    await stack.startBell();
    const four = await S.stackFlood(stack, 10, 'four');
    found.push(...S.judgeStackFlood({ results: four, cap: 4, modelDelta: stack.model.requests.length, what: 'a hub cap of 4 asks an hour, 10 rotating sessions', refusedLike: /for everyone, not just you/ }));
    if (woke() - w0 !== 1) found.push(`[e2e] ${woke() - w0} woke receipt(s) for the whole scenario; the agent should have been woken exactly once, by the first admitted line`);
    settle('L24', asViolations(found, ['packages/bell/src/limits.mjs', /export function createSpendGate/]), 'a rotating-session flood through the real stack was not bounded by the bell\'s caps');
  });
});

// ───────────────────────────────────────── static: the shape of the gates ─────────────────────────────────────────
describe('laws/session-is-not-identity (L24) · STATIC — the model is reached only through the caps, the books are keyed by agent and hub, every visitor line meets the address-wide and hub-wide limits', () => {
  it('L24 · MUTATION (the lint): 11 broken copies of the real sources — a model call before the caps are read, a second model call site, books keyed by a session (Reserve and bell), the Reserve woken before spend.admit, a Reserve call outside processMessage, rateCheck without its per-address table, a forgeable header name written into hub-local, a visitor line outside enqueueVisitor, the Worker believing x-forwarded-for, enqueueVisitor skipping rateCheck — are each flagged for the right reason; and the unmodified sources are clean', () => {
    const real = S.lintGates(S.gateFiles());
    assert.deepEqual(real.violations, [], 'the lint is quiet on the real sources');
    for (const [name, fx] of Object.entries(S.GATE_FIXTURES)) {
      const { violations } = S.lintGates(S.gateFixture(fx.edits));
      assert.ok(violations.some((v) => fx.re.test(v.text)), `${name}: the lint must flag it for the right reason (${fx.re}); it said ${JSON.stringify(violations.map((v) => v.text.slice(0, 80)))}`);
    }
    assert.equal(Object.keys(S.GATE_FIXTURES).length, 11, 'the title says 11 fixtures');
    // "0 violations" is not "0 found": the lint SAW the shapes it guards
    assert.ok(real.seen.askCalls >= 2 && real.seen.bookCalls >= 10 && real.seen.bellModelCalls >= 2 && real.seen.limitersChecked === 2 && real.seen.visitorLineSites === 2 && real.seen.addressNames >= 3, 'the lint saw the code: ' + JSON.stringify(real.seen));
  });
  it('L24 · the whole product code: every runtime ask is inside Reserve.ask() after agentCaps() and #windowSpend() (or is the owner\'s probe) and the spend is booked · no argument of a book call (#recordSpend · #windowSpend · addSpend · spend.admit · the bell\'s ledgers) is a session · the bell wakes/asks the Reserve only after spend.admit() · every visitor line is made in enqueueVisitor() and meets rateCheck() on both hubs · an address is the socket or the ONE named header', () => {
    const { violations, seen } = S.lintGates(S.gateFiles());
    note(`L24 static: ${seen.askCalls} runtime ask call(s) · ${seen.bookCalls} book call(s) · ${seen.bellModelCalls} bell→Reserve call(s) · ${seen.limitersChecked} hub limiter(s) · ${seen.visitorLineSites} visitor-line site(s) · ${seen.addressNames} address-header name(s) written in the hubs`);
    settle('L24', violations.map((v) => violation('L24', v.rel, v.line, v.text)), 'a path to the model that skips the caps, books keyed by a session, a visitor line that skips the limits, or an address nobody named');
  });
});

// ───────────────────────────────────────── the mutants ─────────────────────────────────────────
describe('laws/session-is-not-identity (L24) · MUTATION TWINS — one line broken in a throw-away copy, and the matching check goes RED', { concurrency: 4 }, () => {
  before(() => {
    const runs = (table) => Object.values(table).reduce((n, m) => n + m.kinds.length, 0);
    note(`L24 mutants: ${Object.keys(S.RESERVE_MUTANTS).length} of the Reserve · ${Object.keys(S.HUB_MUTANTS).length} of the hubs (${runs(S.HUB_MUTANTS)} runs: hub-local and the Worker) · ${Object.keys(S.BELL_MUTANTS).length} of the bell (${runs(S.BELL_MUTANTS)} runs) — each one line of a throw-away copy`);
  });
  for (const [name, m] of Object.entries(S.RESERVE_MUTANTS)) {
    it(`L24 · MUTANT (the Reserve) — ${name}: ${m.red.map((r) => `(${r})`).join(' ')} come back red`, async (t) => {
      const code = await S.reserveCode(t, m.patches);
      const found = new Set();
      for (const fn of new Set(m.red.map((tag) => S.RESERVE_CHECKS[tag]))) for (const tag of tagsOf(await fn(code))) found.add(tag);
      for (const tag of m.red) assert.ok(found.has(tag), `the "${tag}" check must go RED on this mutant; it flagged ${JSON.stringify([...found])}`);
    });
  }
  for (const [name, m] of Object.entries(S.HUB_MUTANTS)) {
    for (const kind of m.kinds) {
      const skip = (kind === 'hub-local' && m.red.some((r) => SOCKET_CHECKS.has(r)) && ALIAS_SKIP) || false;
      it(`L24 · MUTANT (${kind}) — ${name}: ${m.red.map((r) => `(${r})`).join(' ')} come back red`, { skip }, async (t) => {
        const code = await S.hubCode(t, kind, S.patchesFor(m, kind));
        for (const tag of m.red) {
          const p = await S.HUB_CHECKS[tag](code);
          assert.ok(p.length >= 1 && p.every((x) => x.startsWith('[')), `the "${tag}" check must fail on this mutant; it found ${JSON.stringify(p.map((x) => x.slice(0, 80)))}`);
          assert.ok(tagsOf(p).has(tag), `the "${tag}" check must fail for its own reason: ${JSON.stringify([...tagsOf(p)])}`);
        }
      });
    }
  }
  for (const [name, m] of Object.entries(S.BELL_MUTANTS)) {
    for (const kind of m.kinds) {
      it(`L24 · MUTANT (the bell on ${kind}) — ${name}: ${m.red.map((r) => `(${r})`).join(' ')} come back red`, async (t) => {
        const code = await S.hubCode(t, kind, S.patchesFor(m, kind));
        for (const tag of m.red) {
          const p = await S.LOOP_CHECKS[tag](code);
          assert.ok(p.length >= 1, `the "${tag}" check must fail on this mutant; it found nothing`);
          assert.ok(tagsOf(p).has(tag), `the "${tag}" check must fail for its own reason: ${JSON.stringify([...tagsOf(p)])}`);
        }
      });
    }
  }
});
