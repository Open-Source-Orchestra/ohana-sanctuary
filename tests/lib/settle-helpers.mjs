// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// Helpers of the L23 law test (laws/settle-before-enqueue): the ask rail, as a stranger sees it — over HTTP, on BOTH hubs (hub-local, and the Worker template behind the bell's fake-Durable-Object harness).
// Not a test file. A hub is started from "code" (the real one, or a throw-away copy with ONE line broken), the facilitator is a RECORDER around the bell's stub (it logs every call, and what the hub's
// queue held at that very moment, read through the hub's own HTTP surface), and every check returns a list of sentences that say what is wrong (empty = the law holds) — the same check is handed the mutants.
//   · hubs      startHub(code, …) → { url, key, ask(), updates(), paidLines(), poll(), health(), dump(), close() }      hubCode(t, kind, patches?) → the real code, or a copy with patches
//   · judges    judgeOrder · judgeIdempotency · judgeSecrecy — pure, so a log that fails the law can be handed to them
//   · checks    orderProblems · failedSettleProblems · cannotSettleProblems · idempotencyProblems · cheapFirstProblems · secrecyProblems · loopProblems (the bell + a mock Reserve: no model is asked)
//   · mutants   MUTANTS: one line each (the settle call removed · canSettle forced true · the line enqueued before the settlement · the idempotency key over the payload bytes · the cheap checks skipped ·
//               the per-address limit removed · refused attempts counted hub-wide · an IPv6 address limited alone), for the rail module AND the Worker
import { cpSync, writeFileSync, chmodSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { randomBytes } from 'node:crypto';
import { REPO, tmp, sleep, until } from './env.mjs';
import { applyPatches } from './no-ai-delete-helpers.mjs';
import { createHubLocal as REAL_HUB_LOCAL } from '../../packages/bell/src/hub-local.mjs';
import { createBell } from '../../packages/bell/src/bell.mjs';
import { createStubFacilitator, asServiceBinding, makePayment, testAccepts, TEST_NETWORK } from '../../packages/bell/test/stub-facilitator.mjs';
import { startWorkerHarness, WORKER_PATH } from '../../packages/bell/test/worker-harness.mjs';
import { createMockReserve } from '../../packages/bell/test/mock-reserve.mjs';

export { createStubFacilitator, makePayment, testAccepts };
export const HUB_KINDS = Object.freeze(['hub-local', 'worker']);
export const ORIGIN = 'http://door.example.test';
export const PAYER = '0x' + 'aa'.repeat(20);
const b64 = (o) => Buffer.from(JSON.stringify(o), 'utf8').toString('base64');
const rhex = (n) => randomBytes(n).toString('hex');
const sorted = (a) => [...a].sort();
const PAID_KEYS = ['amount', 'network', 'rail', 'receipt_hash', 'settled'];

// ───────────────────────────────────────── the code under test: real, or a copy with ONE line broken ─────────────────────────────────────────
/** → { kind, label, createHubLocal | workerPath }. `patches` = [[file, from, to], …] — each `from` must occur exactly once (applyPatches fails loudly otherwise). hub-local patches name a file of packages/bell/src, worker patches `worker.js`. */
export async function hubCode(t, kind, patches = null) {
  if (!HUB_KINDS.includes(kind)) throw new Error('unknown hub kind ' + kind);
  if (!patches) return kind === 'hub-local' ? { kind, label: 'hub-local', createHubLocal: REAL_HUB_LOCAL } : { kind, label: 'worker template', workerPath: WORKER_PATH };
  const root = tmp(t, 'ohana-l23-mut-');
  if (kind === 'hub-local') {
    cpSync(join(REPO, 'packages', 'bell', 'src'), join(root, 'src'), { recursive: true });
    applyPatches(join(root, 'src'), patches);
    const m = await import(pathToFileURL(join(root, 'src', 'hub-local.mjs')).href);
    return { kind, label: 'hub-local (mutant)', createHubLocal: m.createHubLocal, root };
  }
  cpSync(WORKER_PATH, join(root, 'worker.js'));
  applyPatches(root, patches);
  return { kind, label: 'worker template (mutant)', workerPath: join(root, 'worker.js'), root };
}

// ───────────────────────────────────────── a hub, as a stranger sees it ─────────────────────────────────────────
/**
 * Start a hub of `code.kind`. `facilitator` = an object with verify/settle (or only verify, or null = none configured); `ask` = { accepts, settle, perHour, maxVerifyPerMin, maxVerifyPerIpPerMin }
 * (accepts defaults to the stub's one price: 50 000 base units, to the stub's synthetic payee). waitCapS is 0: an ask answers 202 at once — these checks are about what happens BEFORE an answer.
 */
export async function startHub(code, { facilitator = null, ask = {}, knobs = {} } = {}) {
  const key = rhex(32);
  const cfg = { accepts: testAccepts(), settle: true, ...ask };
  const logs = [];
  let h; let close; let dump;
  if (code.kind === 'hub-local') {
    const hub = await code.createHubLocal({
      port: 0, agentKey: key, allowedOrigins: [ORIGIN], waitCapS: 0, trustProxyHeader: 'cf-connecting-ip', logger: (o) => logs.push(JSON.stringify(o)),
      ask: { accepts: cfg.accepts, facilitator, settle: cfg.settle === true, perHour: cfg.perHour, maxVerifyPerMin: cfg.maxVerifyPerMin, maxVerifyPerIpPerMin: cfg.maxVerifyPerIpPerMin }, ...knobs,
    });
    h = { url: hub.url };
    close = () => hub.close();
    dump = () => JSON.stringify([hub.snapshot(), logs]);
  } else {
    const env = {
      AGENT_KEY: key, ALLOWED_ORIGINS: ORIGIN, AGENT_NAME: 'Test Agent', WAIT_CAP_S: '0', AGENT_WAIT_CAP_S: '1',
      ASK_ACCEPTS: JSON.stringify(cfg.accepts), ...(cfg.settle === true ? { ASK_SETTLE: '1' } : {}), ...(cfg.perHour ? { ASK_MAX_PER_HOUR: String(cfg.perHour) } : {}),
      ...(cfg.maxVerifyPerMin ? { ASK_MAX_VERIFY_PER_MIN: String(cfg.maxVerifyPerMin) } : {}), ...(cfg.maxVerifyPerIpPerMin ? { ASK_MAX_VERIFY_PER_IP_PER_MIN: String(cfg.maxVerifyPerIpPerMin) } : {}),
    };
    const hub = await startWorkerHarness({ env, binding: facilitator ? asServiceBinding(facilitator) : null, workerPath: code.workerPath });
    h = { url: hub.url };
    close = () => hub.close();
    dump = () => JSON.stringify([...hub.storage.m.entries()]);
  }
  const call = async (method, path, { body, headers = {} } = {}) => {
    const r = await fetch(h.url + path, { method, headers: { ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...headers }, body: body !== undefined ? JSON.stringify(body) : undefined });
    const text = await r.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* not JSON */ }
    return { status: r.status, json, text, headers: r.headers };
  };
  const agent = { authorization: 'Bearer ' + key };
  const self = {
    kind: code.kind, url: h.url, key, logs,
    /** POST /ask — `ip` becomes cf-connecting-ip (both hubs read it for the per-address limit) */
    ask: (body, header, { ip, extra } = {}) => call('POST', '/ask', { body, headers: { ...(header ? { 'payment-signature': header } : {}), ...(ip ? { 'cf-connecting-ip': ip } : {}), ...(extra || {}) } }),
    /** the queue the bell consumes (lines of visitors and of the system), all sessions */
    updates: async () => (await call('GET', '/agent/updates?after=0', { headers: agent })).json?.messages ?? [],
    paidLines: async () => (await self.updates()).filter((m) => m.paid),
    poll: async (session) => (await call('GET', `/poll?session=${encodeURIComponent(session)}&after=0`)).json?.messages ?? [],
    health: async () => (await call('GET', '/health')).json,
    send: (session, text) => call('POST', '/send', { body: { session, text } }),
    /** everything the hub holds, as text (for "this never appears downstream") */
    dump: async () => dump() + JSON.stringify(await self.updates()),
    close,
  };
  return self;
}

// ───────────────────────────────────────── the recording facilitator ─────────────────────────────────────────
/**
 * Wrap a stub facilitator: every verify / settle is logged with what the hub's queue held at that moment (`observe` is set once the hub is up). `gate` (a promise) holds the next settle.
 * The methods close over their state (they are handed to a service binding unbound).
 */
export function recorder(stub) {
  const events = [];
  const self = { events, stub, calls: stub.calls, faults: stub.faults, used: stub.used, zeroBalance: stub.zeroBalance, observe: null, gate: null };
  const begin = async (op, req) => {
    const ev = { op, at: Date.now(), nonce: req?.paymentPayload?.payload?.authorization?.nonce ?? null, queued: self.observe ? await self.observe() : null };
    events.push(ev);
    return ev;
  };
  self.verify = async (req) => { const ev = await begin('verify', req); try { const r = await stub.verify(req); ev.out = r; return r; } catch (e) { ev.threw = true; throw e; } };
  self.settle = async (req) => {
    const ev = await begin('settle', req);
    if (self.gate) await self.gate;
    try { const r = await stub.settle(req); ev.out = r; return r; } catch (e) { ev.threw = true; throw e; }
  };
  return self;
}
/** hub + recorder + stub in one go; `fn({ hub, stub, rec })`; the hub is closed afterwards. `stubOpts` go to createStubFacilitator; `facilitator` overrides the recorder (null = none, an object = as is). */
export async function withHub(code, { ask = {}, stubOpts = {}, facilitator } = {}, fn) {
  const stub = createStubFacilitator(stubOpts);
  const rec = recorder(stub);
  const hub = await startHub(code, { facilitator: facilitator === undefined ? rec : facilitator, ask });
  rec.observe = () => hub.paidLines();
  try { return await fn({ hub, stub, rec }); } finally { await hub.close(); }
}
const okStatus = (s) => s === 200 || s === 202;

// ───────────────────────────────────────── pure judges ─────────────────────────────────────────
/**
 * (1) ORDER. `events` = what the facilitator saw (op, queued = the paid lines the hub's queue held at that moment), `lines` = the paid lines after the answer, `res` = the HTTP answer.
 * The law: verify, then settle, ONCE each, and at both of them the queue holds NO paid line; afterwards exactly one, with paid.settled === true and only receipt facts.
 */
export function judgeOrder({ events, lines, res }) {
  const p = [];
  const ops = events.map((e) => e.op);
  if (JSON.stringify(ops) !== '["verify","settle"]') p.push(`[order] the facilitator was asked ${JSON.stringify(ops)}; expected /verify then /settle, once each`);
  for (const e of events) if ((e.queued?.length ?? 0) > 0) p.push(`[order] at /${e.op} the hub's queue ALREADY held ${e.queued.length} paid line(s): a line was enqueued before the payment settled`);
  if (!okStatus(res.status)) p.push(`[order] a settled payment was answered ${res.status}`);
  if (res.json?.payment?.settled !== true) p.push('[order] the answer does not say payment.settled === true');
  if (lines.length !== 1) p.push(`[order] ${lines.length} paid line(s) after one settled payment (expected exactly 1)`);
  else {
    const paid = lines[0].paid;
    if (paid?.settled !== true) p.push('[order] the paid line does not say paid.settled === true');
    if (JSON.stringify(sorted(Object.keys(paid ?? {}))) !== JSON.stringify(PAID_KEYS)) p.push(`[order] the paid line carries ${JSON.stringify(sorted(Object.keys(paid ?? {})))}; expected exactly the receipt facts ${JSON.stringify(PAID_KEYS)}`);
  }
  return p;
}
/**
 * (4) IDEMPOTENCY of ONE authorization asked many ways at once. `responses` = [{status,json}], `lines` = paid lines, `calls` = the stub's counters.
 * The law: exactly one answer created the line (the others are duplicates or "being processed"), one line, one /verify, one /settle, nothing in the 5xx.
 */
export function judgeIdempotency({ responses, lines, calls, what = 'one authorization' }) {
  const p = [];
  const created = responses.filter((r) => okStatus(r.status) && r.json?.duplicate !== true);
  const dupes = responses.filter((r) => (r.status === 200 && r.json?.duplicate === true) || r.status === 409);
  if (responses.some((r) => r.status >= 500)) p.push(`[idempotency] ${what}: a ${responses.find((r) => r.status >= 500).status} (${JSON.stringify(responses.map((r) => r.status))})`);
  if (created.length !== 1) p.push(`[idempotency] ${what}: ${created.length} answers CREATED a paid line (statuses ${JSON.stringify(responses.map((r) => r.status))}); exactly one may`);
  if (created.length + dupes.length !== responses.length) p.push(`[idempotency] ${what}: a response was neither the line nor a duplicate / 409 (${JSON.stringify(responses.map((r) => r.status))})`);
  if (lines.length !== 1) p.push(`[idempotency] ${what}: ${lines.length} paid line(s) for one payment (expected exactly 1)`);
  if (calls.settle !== 1 || calls.settled !== 1) p.push(`[idempotency] ${what}: /settle was called ${calls.settle}× and settled ${calls.settled}× (expected 1 and 1)`);
  if (calls.verify !== 1) p.push(`[idempotency] ${what}: /verify was called ${calls.verify}× (expected 1)`);
  return p;
}
/** (6) Nothing a payer signed travels on: `haystack` (every place downstream, as text) must hold neither the header, the signature (any case), the nonce nor the payer's address in a payment object. */
export function judgeSecrecy(haystack, pay) {
  const p = [];
  const things = [['the PAYMENT-SIGNATURE header', pay.header], ['the signature', pay.signature], ['the signature in upper case', '0x' + pay.signature.slice(2).toUpperCase()], ['the nonce', pay.nonce]];
  for (const [what, needle] of things) if (needle && haystack.includes(needle)) p.push(`[secrecy] ${what} appears downstream (queue, state, log or wake request)`);
  return p;
}

// ───────────────────────────────────────── the checks ─────────────────────────────────────────
/** (1) ORDER, with the settlement HELD: while /settle is pending the queue stays empty (looked at three times); then the line appears, once. (7)(iii) turns this red. */
export async function orderProblems(code) {
  return withHub(code, { stubOpts: {} }, async ({ hub, stub, rec }) => {
    const p = [];
    const pay = makePayment();
    let release; rec.gate = new Promise((r) => { release = r; });
    const asking = hub.ask({ question: 'what is here?' }, pay.header);
    try {
      await until(() => rec.events.some((e) => e.op === 'settle'), 2000, 'the hub to call /settle');
      for (let i = 0; i < 3; i++) { await sleep(60); const q = await hub.paidLines(); if (q.length) p.push(`[order] while /settle was still pending the hub's queue held ${q.length} paid line(s)`); }
    } catch (e) { p.push(`[order] /settle was never reached: ${String(e.message).slice(0, 100)}`); }
    release();
    const res = await asking;
    const lines = await hub.paidLines();
    p.push(...judgeOrder({ events: rec.events, lines, res }));
    if (stub.calls.settled !== 1) p.push(`[order] the facilitator settled ${stub.calls.settled}× (expected 1)`);
    return p;
  });
}

/** (2) A settlement that FAILS (success:false) or THROWS delivers nothing and leaves the payment unspent: the same authorization works once the facilitator heals — not locked out, not charged twice. */
export async function failedSettleProblems(code) {
  const p = [];
  for (const mode of ['fails', 'throws']) {
    await withHub(code, {}, async ({ hub, stub }) => {
      const tag = `[failed-settle] settle ${mode}:`;
      stub.faults[mode === 'fails' ? 'settleFails' : 'settleThrows'] = true;
      const pay = makePayment();
      const q = { question: 'will this settle?' };
      const r1 = await hub.ask(q, pay.header);
      if (r1.status !== 402 && r1.status !== 503) p.push(`${tag} answered ${r1.status}, expected 402 or 503`);
      if (r1.json?.payment || r1.json?.answer) p.push(`${tag} the refusal carries a payment or an answer`);
      if (stub.calls.settle !== 1) p.push(`${tag} /settle was attempted ${stub.calls.settle}× (expected 1)`);
      const all = await hub.updates();
      if (all.length) p.push(`${tag} ${all.length} line(s) reached the queue (${all.filter((m) => m.paid).length} of them paid) although nothing settled`);
      if (stub.calls.settled !== 0 || stub.used.size !== 0) p.push(`${tag} the facilitator says it settled (${stub.calls.settled}) — the money moved`);
      // the facilitator heals: the SAME authorization, the SAME question
      stub.faults.settleFails = false; stub.faults.settleThrows = false;
      const r2 = await hub.ask(q, pay.header);
      if (!okStatus(r2.status)) p.push(`${tag} after the facilitator healed, the same authorization was answered ${r2.status} (locked out? expected 200/202)`);
      const lines = await hub.paidLines();
      if (lines.length !== 1) p.push(`${tag} after healing there are ${lines.length} paid line(s), expected 1`);
      if (stub.calls.settled !== 1) p.push(`${tag} after healing the payment settled ${stub.calls.settled}× (expected exactly 1)`);
      const r3 = await hub.ask(q, pay.header);
      if (!(r3.status === 200 && r3.json?.duplicate === true)) p.push(`${tag} asking again after the line exists was ${r3.status} ${JSON.stringify(r3.json?.duplicate)} (expected a duplicate, not a second charge)`);
      if (stub.calls.settled !== 1) p.push(`${tag} the payment was charged ${stub.calls.settled}× in the end`);
    });
  }
  return p;
}

/** (3) A hub that cannot settle delivers no paid answer: settle switch off · a facilitator without settle · no facilitator at all. */
export async function cannotSettleProblems(code) {
  const p = [];
  const noLine = async (hub, tag) => { const all = await hub.updates(); if (all.length) p.push(`${tag} ${all.length} line(s) reached the queue`); };
  // (a) the switch is off (the default), the facilitator could settle
  await withHub(code, { ask: { settle: false } }, async ({ hub, stub }) => {
    const tag = '[cannot-settle] settle switch off:';
    const r = await hub.ask({ question: 'will you answer?' }, makePayment().header);
    if (r.status !== 402) p.push(`${tag} answered ${r.status}, expected 402`);
    if (!/not settled/i.test(String(r.json?.error))) p.push(`${tag} the refusal does not say "payment not settled": ${JSON.stringify(r.json?.error)}`);
    if (r.json?.settled !== false) p.push(`${tag} the body does not say settled:false`);
    if (!r.headers.get('payment-required')) p.push(`${tag} it is not a proper 402 (no payment-required header)`);
    if (stub.calls.verify !== 0 || stub.calls.settle !== 0) p.push(`${tag} the facilitator was asked (verify ${stub.calls.verify}, settle ${stub.calls.settle}) — a hub that cannot settle must not even look`);
    await noLine(hub, tag);
    const health = await hub.health();
    if (health?.ask !== 'verify-only') p.push(`${tag} /health says ask:${JSON.stringify(health?.ask)}, expected "verify-only"`);
  });
  // (b) a facilitator that only knows /verify (no settle at all), the switch on
  await withHub(code, { facilitator: { verify: createStubFacilitator().verify } }, async ({ hub }) => {
    const tag = '[cannot-settle] a facilitator without settle:';
    const r = await hub.ask({ question: 'will you answer?' }, makePayment().header);
    if (!(r.status === 402 || r.status === 503)) p.push(`${tag} answered ${r.status}, expected 402 or 503`);
    if (r.json?.payment || r.json?.answer) p.push(`${tag} the refusal carries a payment or an answer`);
    await noLine(hub, tag);
    if (code.kind === 'hub-local') {
      if (!/not settled/i.test(String(r.json?.error))) p.push(`${tag} hub-local knows it cannot settle and must say "payment not settled": ${JSON.stringify(r.json?.error)}`);
      if ((await hub.health())?.ask !== 'verify-only') p.push(`${tag} /health does not say verify-only`);
    }
  });
  // (c) no facilitator configured at all
  await withHub(code, { facilitator: null }, async ({ hub }) => {
    const tag = '[cannot-settle] no facilitator:';
    const r = await hub.ask({ question: 'will you answer?' }, makePayment().header);
    if (r.status !== 503) p.push(`${tag} answered ${r.status}, expected 503`);
    await noLine(hub, tag);
    if ((await hub.health())?.ask !== 'no-facilitator') p.push(`${tag} /health says ask:${JSON.stringify((await hub.health())?.ask)}, expected "no-facilitator"`);
  });
  return p;
}

/** (4) IDEMPOTENCY: one authorization in its four byte-spellings, sequentially and AT ONCE, with the same and another question; and the wallet funded for one question that fires five. */
export async function idempotencyProblems(code) {
  const p = [];
  // (a) sequentially: the three re-encodings of the same authorization are duplicates of the first answer; a second question on any spelling is 409
  await withHub(code, {}, async ({ hub, stub }) => {
    const pay = makePayment();
    const q = { question: 'one question, one payment' };
    const first = await hub.ask(q, pay.header);
    if (!okStatus(first.status)) { p.push(`[idempotency] the first ask was ${first.status}`); return; }
    const before = { verify: stub.calls.verify, settle: stub.calls.settle };
    for (const v of [0, 1, 2, 3]) {
      const again = await hub.ask(q, pay.reencode(v));
      if (!(again.status === 200 && again.json?.duplicate === true && again.json?.session === first.json?.session && again.json?.seq === first.json?.seq)) p.push(`[idempotency] spelling ${v} of the same authorization and question was ${again.status}${again.json?.duplicate ? ' duplicate' : ' NOT a duplicate'}: it must be the first answer again, never a new line`);
      const other = await hub.ask({ question: 'a different question' }, pay.reencode(v));
      if (other.status !== 409) p.push(`[idempotency] a second QUESTION on spelling ${v} was ${other.status}, expected 409`);
    }
    if (stub.calls.verify !== before.verify || stub.calls.settle !== before.settle) p.push(`[idempotency] the facilitator was asked again for a spelling it had already settled (verify ${before.verify}→${stub.calls.verify}, settle ${before.settle}→${stub.calls.settle})`);
    const lines = await hub.paidLines();
    if (lines.length !== 1) p.push(`[idempotency] ${lines.length} paid line(s) after 8 further asks on one authorization (expected 1)`);
    if (stub.calls.settled !== 1) p.push(`[idempotency] settled ${stub.calls.settled}× (expected 1)`);
  });
  // (b) at once: six asks, four spellings
  await withHub(code, { stubOpts: { latencyMs: 40 } }, async ({ hub, stub }) => {
    const pay = makePayment();
    const q = { question: 'all at once' };
    const responses = await Promise.all([pay.header, pay.reencode(1), pay.reencode(2), pay.reencode(3), pay.header, pay.reencode(1)].map((h) => hub.ask(q, h)));
    p.push(...judgeIdempotency({ responses, lines: await hub.paidLines(), calls: stub.calls, what: 'six concurrent asks, four spellings of one authorization' }));
  });
  // (c) at once, with DIFFERENT questions on one authorization: one question wins, the rest are 409
  await withHub(code, { stubOpts: { latencyMs: 40 } }, async ({ hub, stub }) => {
    const pay = makePayment();
    const responses = await Promise.all([0, 1, 2, 3].map((i) => hub.ask({ question: 'question number ' + i }, pay.reencode(i))));
    const lines = await hub.paidLines();
    if (lines.length !== 1) p.push(`[idempotency] four different questions on one authorization made ${lines.length} paid line(s) (expected 1)`);
    if (stub.calls.settled !== 1) p.push(`[idempotency] four different questions on one authorization settled ${stub.calls.settled}× (expected 1)`);
    if (responses.some((r) => r.status >= 500)) p.push(`[idempotency] a 5xx among ${JSON.stringify(responses.map((r) => r.status))}`);
    if (responses.filter((r) => okStatus(r.status) && !r.json?.duplicate).length !== 1) p.push(`[idempotency] ${responses.filter((r) => okStatus(r.status) && !r.json?.duplicate).length} of four different questions on one authorization were accepted (statuses ${JSON.stringify(responses.map((r) => r.status))})`);
  });
  // (d) the burst: a wallet funded for ONE question fires five asks, five different authorizations — the others die at settlement, before any line exists
  await withHub(code, { stubOpts: { latencyMs: 40, balance: 50000 } }, async ({ hub, stub }) => {
    const responses = await Promise.all([1, 2, 3, 4, 5].map((i) => hub.ask({ question: 'burst ' + i }, makePayment().header)));
    const lines = await hub.paidLines();
    if (lines.length !== 1) p.push(`[idempotency] a wallet funded for ONE question got ${lines.length} paid lines from five concurrent asks`);
    if (stub.calls.settled !== 1) p.push(`[idempotency] the burst settled ${stub.calls.settled}× (expected 1)`);
    const delivered = responses.filter((r) => okStatus(r.status));
    if (delivered.length !== 1) p.push(`[idempotency] ${delivered.length} of five asks were DELIVERED (statuses ${JSON.stringify(responses.map((r) => r.status))}); the wallet paid for one`);
    for (const r of responses.filter((x) => !okStatus(x.status))) if (r.status !== 402 || r.json?.payment || r.json?.answer) p.push(`[idempotency] a refused ask of the burst was ${r.status} ${JSON.stringify(r.json?.error)}`);
  });
  return p;
}

/**
 * (5) CHEAP LOCAL CHECKS FIRST: junk headers never reach the facilitator and never lock an honest payer out; the per-address limit (an IPv6 /64 is one address) comes before the hub-wide one,
 * and an attempt it refuses does not eat the hub-wide quota.
 */
export async function cheapFirstProblems(code) {
  const p = [];
  const good = () => makePayment();
  const junk = () => {
    const now = Math.floor(Date.now() / 1000);
    const g = good();
    const hand = (mod) => { const a = { ...g.authorization }; const payload = { signature: g.signature, authorization: a }; mod(a, payload); return b64({ x402Version: 2, accepted: { scheme: 'exact', network: TEST_NETWORK }, payload }); };
    return [
      ['not base64 / not JSON', 'not base64 json!!'], ['base64 of a JSON array', b64([1, 2])], ['a header over 8 KiB', 'A'.repeat(9000)],
      ['the wrong payee', makePayment({ payTo: '0x' + '44'.repeat(20) }).header], ['an amount too low', makePayment({ amount: '49999' }).header],
      ['an authorization already expired', makePayment({ validBefore: now - 30 }).header], ['an authorization valid for far too long', makePayment({ validBefore: now + 3600 }).header],
      ['a nonce of the wrong shape', makePayment({ nonce: '0xabc' }).header], ['a signature of the wrong shape', hand((a, pl) => { pl.signature = '0x1234'; })],
      ['a number that is not a number', hand((a) => { a.value = 'lots'; })], ['an x402 v1 claim', makePayment({ version: 1 }).header],
      ['another network', makePayment({ network: 'eip155:1' }).header], ['an asset nobody offers', makePayment({ asset: '0x' + '99'.repeat(20) }).header],
    ];
  };
  // (a) every junk header: no facilitator call, no line, 400/402 — and 40 of them in a row from one address do not lock out an honest payer from that address
  await withHub(code, {}, async ({ hub, stub }) => {
    const ip = '203.0.113.7';
    for (let round = 0; round < 3; round++) for (const [what, header] of junk()) {
      const r = await hub.ask({ question: 'junk' }, header, { ip });
      if (r.status !== 400 && r.status !== 402) p.push(`[cheap-first] ${what}: answered ${r.status}, expected 400 or 402`);
    }
    if (stub.calls.verify !== 0 || stub.calls.settle !== 0) p.push(`[cheap-first] junk reached the facilitator: ${stub.calls.verify} verify and ${stub.calls.settle} settle call(s) from ${3 * junk().length} junk headers (expected 0 and 0)`);
    const honest = await hub.ask({ question: 'a real question' }, good().header, { ip });
    if (!okStatus(honest.status)) p.push(`[cheap-first] after ${3 * junk().length} junk headers an honest payer from the same address was answered ${honest.status} (locked out? expected 200/202)`);
    if ((await hub.paidLines()).length !== 1 || stub.calls.settled !== 1) p.push('[cheap-first] the honest payment did not become exactly one settled line');
  });
  // (b) the per-address limit comes BEFORE the hub-wide one: A's refused attempts must not eat the hub-wide quota
  await withHub(code, { ask: { maxVerifyPerIpPerMin: 2, maxVerifyPerMin: 3 }, stubOpts: {} }, async ({ hub, stub }) => {
    stub.zeroBalance.add(PAYER); // locally valid, refused by the chain: these attempts COUNT
    const A = '198.51.100.1'; const B = '198.51.100.2'; const C = '198.51.100.3';
    const at = (ip) => hub.ask({ question: 'q' }, makePayment({ from: PAYER }).header, { ip });
    const a1 = await at(A); const a2 = await at(A);
    if (a1.status !== 402 || a2.status !== 402) p.push(`[cheap-first] the first two attempts from one address should reach the facilitator and be refused 402; got ${a1.status}, ${a2.status}`);
    for (let i = 0; i < 4; i++) {
      const r = await at(A);
      if (r.status !== 429 || !/address/i.test(String(r.json?.error))) p.push(`[cheap-first] attempt ${i + 3} from the same address: ${r.status} ${JSON.stringify(r.json?.error)}; expected 429 naming the ADDRESS`);
    }
    if (stub.calls.verify !== 2) p.push(`[cheap-first] a refused-by-address attempt reached the facilitator (verify ${stub.calls.verify}, expected 2)`);
    const b1 = await at(B);
    if (b1.status !== 402 || stub.calls.verify !== 3) p.push(`[cheap-first] another address was refused after A's flood (${b1.status}, verify ${stub.calls.verify}): A's refused attempts must not count against the hub-wide limit`);
    const c1 = await at(C);
    if (c1.status !== 429 || /address/i.test(String(c1.json?.error))) p.push(`[cheap-first] the hub-wide limit (3 a minute) did not hold for a third address: ${c1.status} ${JSON.stringify(c1.json?.error)}`);
    if (stub.calls.verify !== 3) p.push(`[cheap-first] the hub-wide limit let a fourth attempt through (verify ${stub.calls.verify})`);
  });
  // (c) an IPv6 /64 is ONE address
  await withHub(code, { ask: { maxVerifyPerIpPerMin: 2 }, stubOpts: {} }, async ({ hub, stub }) => {
    stub.zeroBalance.add(PAYER);
    const at = (ip) => hub.ask({ question: 'q' }, makePayment({ from: PAYER }).header, { ip });
    const r = [await at('2001:db8:1:2::1'), await at('2001:db8:1:2::2'), await at('2001:db8:1:2:ffff:ffff:ffff:ffff'), await at('2001:DB8:1:2:0:0:0:9')];
    if (r[0].status !== 402 || r[1].status !== 402) p.push(`[cheap-first] the first two addresses of a /64 should be refused by the facilitator (402); got ${r[0].status}, ${r[1].status}`);
    if (r[2].status !== 429 || r[3].status !== 429) p.push(`[cheap-first] a third and fourth address inside the same IPv6 /64 were ${r[2].status}, ${r[3].status}: a /64 is ONE address (expected 429, 429)`);
    const other = await at('2001:db8:1:3::1');
    if (other.status !== 402) p.push(`[cheap-first] another /64 was ${other.status}; it is another address (expected 402)`);
    if (stub.calls.verify !== 3) p.push(`[cheap-first] the facilitator saw ${stub.calls.verify} verify call(s) for 2 + 0 + 1 admitted attempts (expected 3)`);
  });
  return p;
}

/** (6) After a settled paid ask: the signed header, the signature (either case) and the nonce appear nowhere the hub keeps or serves (queue, session, state, logs). */
export async function secrecyProblems(code) {
  return withHub(code, {}, async ({ hub }) => {
    const pay = makePayment();
    const r = await hub.ask({ question: 'who are you?' }, pay.header);
    const p = [];
    if (!okStatus(r.status)) p.push(`[secrecy] the control ask was ${r.status}`);
    const session = r.json?.session;
    const hay = (await hub.dump()) + JSON.stringify(await hub.poll(session)) + r.text + JSON.stringify(Object.fromEntries(r.headers));
    p.push(...judgeSecrecy(hay, pay));
    const line = (await hub.paidLines())[0];
    if (!line) p.push('[secrecy] the control produced no paid line');
    else if (JSON.stringify(sorted(Object.keys(line.paid))) !== JSON.stringify(PAID_KEYS)) p.push(`[secrecy] the paid line holds ${JSON.stringify(sorted(Object.keys(line.paid)))}; only the receipt facts ${JSON.stringify(PAID_KEYS)} may`);
    return p;
  });
}

// ───────────────────────────────────────── the whole loop: the bell and a mock Reserve ─────────────────────────────────────────
/**
 * The bell is the hub's only consumer and the only thing that ever asks a model. A free line wakes it (the positive control, so the silences below mean something); then: a settlement that fails,
 * one that throws, a hub that cannot settle, and junk — each followed by a window in which NOTHING may wake the Reserve; a settled payment wakes it exactly once with the four receipt facts and
 * nothing a payer signed. → sentences
 */
export async function loopProblems(t, code) {
  const p = [];
  const dir = tmp(t, 'ohana-l23-loop-');
  const keyFile = join(dir, 'hub.key');
  const reserve = createMockReserve();
  const logs = [];
  const stub = createStubFacilitator();
  const rec = recorder(stub);
  const hub = await startHub(code, { facilitator: rec });
  rec.observe = () => hub.paidLines();
  writeFileSync(keyFile, hub.key + '\n', { mode: 0o600 }); chmodSync(keyFile, 0o600);
  const cfg = {
    spec: 'ohana-bell/0.1', hubs: [{ id: 'main', url: hub.url, key_file: keyFile, door: 'a.example', default: 'aria', faces: { aria: 'aria', 'aria-b': 'aria', pip: 'pip' }, wake: { hydrate: 'project', budget: { max_turns: 6, max_ms: 5000, max_cost_cents: 50 } }, soft_ack_ms: 60000 }],
    poll: { wait_s: 1, backoff_ms: [50, 100, 200] }, limits: { wakes_per_hour: 30, messages_per_session_per_min: 15 }, stop_file: join(dir, 'STOP'), cursor_dir: join(dir, 'cursors'), beacon: { interval_ms: 100 }, tick_ms: 50, typing_refresh_ms: 200,
  };
  const bell = createBell({ reserve, ...cfg, log: (o) => logs.push(JSON.stringify(o)), baseDir: dir });
  const done = bell.run(); done.catch(() => {});
  try {
    // the positive control: a FREE line from a visitor wakes the bell and the Reserve (so "nothing woke it" below is a statement about the hub)
    const free = await hub.send('free-visitor-1', 'hello there');
    if (free.status !== 200) p.push(`[loop] the control /send was ${free.status}`);
    await until(() => reserve.modelCalls() >= 2, 8000, 'the bell to wake the Reserve for a free line');
    await until(async () => (await hub.poll('free-visitor-1')).some((m) => m.role !== 'visitor' && !m.holdNote && !m.sleepNote), 8000, 'the free answer');
    const base = reserve.modelCalls();
    const quiet = async (what) => { await sleep(500); const n = reserve.modelCalls(); if (n !== base) p.push(`[loop] ${what}: the Reserve was asked ${n - base} time(s) — a model call for a payment that did not settle`); };
    // a settlement that fails; one that throws
    const pay = makePayment();
    stub.faults.settleFails = true;
    let r = await hub.ask({ question: 'who are you?', agent: 'pip' }, pay.header);
    if (r.status !== 402 && r.status !== 503) p.push(`[loop] a failing settlement was answered ${r.status}`);
    await quiet('after a failing settlement');
    stub.faults.settleFails = false; stub.faults.settleThrows = true;
    r = await hub.ask({ question: 'who are you?', agent: 'pip' }, pay.header);
    if (r.status !== 402 && r.status !== 503) p.push(`[loop] a throwing settlement was answered ${r.status}`);
    await quiet('after a throwing settlement');
    // junk
    for (const header of ['not base64 json!!', makePayment({ amount: '1' }).header, makePayment({ version: 1 }).header]) await hub.ask({ question: 'junk' }, header);
    await quiet('after junk headers');
    // the facilitator heals: the SAME authorization is delivered, once, and the bell wakes the Reserve for it
    stub.faults.settleThrows = false;
    r = await hub.ask({ question: 'who are you?', agent: 'pip' }, pay.header);
    if (!okStatus(r.status)) p.push(`[loop] after the facilitator healed the same authorization was answered ${r.status}`);
    await until(() => reserve.wakeRequests.some((w) => w.paid), 8000, 'the bell to wake the Reserve for the settled line');
    const woke = reserve.wakeRequests.filter((w) => w.paid);
    if (woke.length !== 1) p.push(`[loop] ${woke.length} wake request(s) carried a payment (expected exactly 1)`);
    const facts = Object.keys(woke[0]?.paid ?? {});
    if (!facts.every((k) => PAID_KEYS.includes(k)) || !facts.includes('receipt_hash')) p.push(`[loop] the wake request's paid object holds ${JSON.stringify(facts)}; only receipt facts ${JSON.stringify(PAID_KEYS)} may travel`);
    if (stub.calls.settled !== 1) p.push(`[loop] the payment settled ${stub.calls.settled}× (expected 1)`);
    // nothing a payer signed travelled on to the Reserve, the logs or the hub's state
    await sleep(200);
    const hay = JSON.stringify([reserve.wakeRequests, reserve.received, reserve.calls]) + logs.join('\n') + (await hub.dump());
    p.push(...judgeSecrecy(hay, pay));
  } finally {
    bell.stop();
    await done;
    await hub.close();
  }
  // a hub that cannot settle never wakes anything for a payment
  await withHub(code, { ask: { settle: false } }, async ({ hub: h2, stub: s2 }) => {
    const reserve2 = createMockReserve();
    const dir2 = tmp(t, 'ohana-l23-loop2-');
    const kf = join(dir2, 'hub.key'); writeFileSync(kf, h2.key + '\n', { mode: 0o600 }); chmodSync(kf, 0o600);
    const bell2 = createBell({ reserve: reserve2, ...cfg, hubs: [{ ...cfg.hubs[0], url: h2.url, key_file: kf }], stop_file: join(dir2, 'STOP'), cursor_dir: join(dir2, 'cursors'), log: () => {}, baseDir: dir2 });
    const done2 = bell2.run(); done2.catch(() => {});
    try {
      await h2.send('free-visitor-2', 'hello there');
      await until(() => reserve2.modelCalls() >= 2, 8000, 'the bell of the verify-only hub to wake the Reserve for a free line');
      await until(async () => (await h2.poll('free-visitor-2')).some((m) => m.role !== 'visitor' && !m.holdNote && !m.sleepNote), 8000, 'the free answer');
      const base2 = reserve2.modelCalls();
      const r = await h2.ask({ question: 'who are you?', agent: 'pip' }, makePayment().header);
      if (r.status !== 402) p.push(`[loop] a verify-only hub answered a payment ${r.status}`);
      await sleep(500);
      if (reserve2.modelCalls() !== base2) p.push(`[loop] a hub that cannot settle woke the Reserve for a payment (${reserve2.modelCalls() - base2} model call(s))`);
      if (s2.calls.verify !== 0 || s2.calls.settle !== 0) p.push(`[loop] a hub that cannot settle asked the facilitator (verify ${s2.calls.verify}, settle ${s2.calls.settle})`);
    } finally { bell2.stop(); await done2; }
  });
  return p;
}

// ───────────────────────────────────────── mutants: ONE line broken ─────────────────────────────────────────
const RAIL = 'ask-rail.mjs';
const W = 'worker.js';
const WIRE = ['const wire = { x402Version: 2, paymentPayload: pay, paymentRequirements: reqs };', 'var wire = { x402Version: 2, paymentPayload: pay, paymentRequirements: reqs };'];
/**
 * One line each — for the rail module (hub-local) and the Worker template. `red` = the tags of the checks that must come back non-empty on the mutant.
 * (iii) is the one that needs three edits: the verification stays where it was, the settlement moves into the callback that runs AFTER the hub enqueued the line.
 */
export const MUTANTS = Object.freeze({
  'the settle call removed (settlement assumed, the facilitator never asked)': {
    red: ['order', 'failed-settle'],
    'hub-local': [[RAIL, 'try { counters.settle++; st = await facilitator.settle(wire); }', 'try { counters.settle++; st = { success: true }; }']],
    worker: [[W, 'const st = await this.facilitate("/settle", wire);', 'const st = { success: true };']],
  },
  'canSettle forced true (the settle switch and the facilitator\'s abilities ignored)': {
    red: ['cannot-settle'],
    'hub-local': [[RAIL, "const canSettle = !!settle && !!facilitator && typeof facilitator.settle === 'function';", 'const canSettle = true;']],
    worker: [[W, 'if (!a.settle) return this.pay402(', 'if (false) return this.pay402(']],
  },
  'the line enqueued BEFORE the settlement (settle moved behind the enqueue)': {
    red: ['order', 'failed-settle', 'idempotency'],
    'hub-local': [[RAIL, ...WIRE], [RAIL, 'try { counters.settle++; st = await facilitator.settle(wire); }', 'try { counters.settle++; st = { success: true }; }'], [RAIL, 'commit(session, seq) {', 'async commit(session, seq) {\n        try { await facilitator.settle(wire); } catch { /* too late: the line is already queued */ }']],
    worker: [[W, ...WIRE], [W, 'const st = await this.facilitate("/settle", wire);', 'const st = { success: true };'], [W, 'm = await this.enqueueVisitor(session, "agent-visitor", text, ip, { paid });', 'm = await this.enqueueVisitor(session, "agent-visitor", text, ip, { paid });\n      if (typeof wire !== "undefined") await this.facilitate("/settle", wire).catch(() => {});']],
  },
  'the idempotency key hashed over the payload bytes again': {
    red: ['idempotency'],
    'hub-local': [[RAIL, "const receipt_hash = sha256hex([reqs.network, reqs.asset, au.from, au.nonce].join('|').toLowerCase());", 'const receipt_hash = sha256hex(JSON.stringify(pay.payload));']],
    worker: [[W, 'const receipt_hash = await sha256([reqs.network, reqs.asset, au.from, au.nonce].join("|").toLowerCase());', 'const receipt_hash = await sha256(JSON.stringify(pay.payload));']],
  },
  'the cheap local checks skipped (junk goes to the facilitator)': {
    red: ['cheap-first'],
    'hub-local': [[RAIL, 'const bad = localCheck(pay, reqs, t);', 'const bad = null;']],
    worker: [[W, 'const bad = localCheck(pay, reqs, this.now());', 'const bad = null;']],
  },
  'the per-address limit removed': {
    red: ['cheap-first'],
    'hub-local': [[RAIL, 'if (mine.length >= maxVerifyPerIpPerMin) {', 'if (false) {']],
    worker: [[W, 'if (mine.length >= a.maxVerifyPerIpPerMin) {', 'if (false) {']],
  },
  'an attempt refused for its address also eats the hub-wide quota (the two limits in the wrong order)': {
    red: ['cheap-first'],
    'hub-local': [[RAIL, 'if (mine.length >= maxVerifyPerIpPerMin) { ipTries.set(k, mine); return', 'if (mine.length >= maxVerifyPerIpPerMin) { ipTries.set(k, mine); tries.push(t); return']],
    worker: [[W, 'if (mine.length >= a.maxVerifyPerIpPerMin) { this.askIpTries.set(k, mine); throw', 'if (mine.length >= a.maxVerifyPerIpPerMin) { this.askIpTries.set(k, mine); this.askTries.push(now); throw']],
  },
  'an IPv6 address limited by itself, not by its /64': {
    red: ['cheap-first'],
    'hub-local': [['util.mjs', "return 'v6:' + g.slice(0, 4).join(':');", "return 'v6:' + g.join(':');"]],
    worker: [[W, 'return "v6:" + g.slice(0, 4).join(":");', 'return "v6:" + g.join(":");']],
  },
});
/** the check that goes with each tag */
export const CHECKS = Object.freeze({ order: orderProblems, 'failed-settle': failedSettleProblems, 'cannot-settle': cannotSettleProblems, idempotency: idempotencyProblems, 'cheap-first': cheapFirstProblems, secrecy: secrecyProblems });
