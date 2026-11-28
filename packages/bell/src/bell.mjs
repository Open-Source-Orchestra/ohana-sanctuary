// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
//
// THE BELL — a bell, not an alarm clock. One free HTTP loop polls every hub; a sleeping agent wakes only when a real visitor rings, then
// rests again with a receipt. Polling costs zero model tokens: this file contains no model call and no timer that wakes one.
// Descended from pit-chat-protocol's bell.py + web_daemon.py (GPL-3.0-or-later). Built on pit-chat-protocol by Open Source Orchestra:
// Shaka Lei Kaumaka & the AI ʻohana (https://opensourceorchestra.org)
//
// The ten laws of spec/bell-0.1.md §4 and where each one lives:
//  1 one consumer per queue ........ lock.mjs (O_EXCL lock, live holders are never displaced) + the state-file owner token
//  2 never cross-pollinate sessions  per-session promise chain; a reply carries the session it answers and reply_to
//  3 at most one soft-ack .......... one timer per message, a flag, and the hub's own reply_to idempotency
//  4 visitor text is untrusted data . untrusted.mjs: its own field + an unforgeable data block; never in an instruction/path/URL/command/log
//  5 compartments .................. one door at a time per agent (the gate) + door/project on every wake and ask
//  6 budgets are hard .............. limits.mjs + max_ms deadline + usage check: refusals are fixed text and make NO Reserve call when pre-checked
//  7 honest beacon ................. beacon.mjs (state from the Reserve's public view only)
//  8 kill file ..................... STOP file: no new message starts, in-flight ones finish, then the bell exits cleanly
//  9 cursor safety ................. state.mjs (low-watermark, persisted; stale hubs follow the STALE-CURSOR law)
// 10 no PII in logs ................ log.mjs (allow-listed fields, token-shaped values, errors by code only)
import { existsSync, mkdirSync } from 'node:fs';
import { hostname } from 'node:os';
import { join, resolve } from 'node:path';
import { BellError, SESSION_RE, clean, randomHex, sha256hex, sleep } from './util.mjs';
import { parseConfig } from './config.mjs';
import { readKeyFile } from './keyfile.mjs';
import { acquireLock } from './lock.mjs';
import { openHubState } from './state.mjs';
import { createFaceMap, parseFace } from './faces.mjs';
import { clampBudget, createLimits, createSpendGate } from './limits.mjs';
import { buildBeacon } from './beacon.mjs';
import { createHubClient } from './hub-client.mjs';
import { createLogger, errCode, sanitizeLog } from './log.mjs';
import { delimit, sanitizeVisitorText } from './untrusted.mjs';
import { say } from './strings.mjs';

const WAKE_SPEC = 'ohana-wake/0.1';
const REST_STATES = new Set(['preparing_rest', 'verifying']);
// Reserve error/refusal code → [bell string, hub note state]
const CODE_MAP = new Map([
  ['rate_limited', ['wakes', 'refused']], ['quiet_hours', ['quiet', 'paused']],
  ['agent_retired', ['retired', 'paused']], ['agent_quarantined', ['paused', 'paused']],
  ['budget_above_policy', ['budget', 'refused']], ['budget_turns', ['budget', 'refused']], ['budget_time', ['budget', 'refused']], ['budget_cost', ['budget', 'refused']], ['budget_exceeded', ['budget', 'refused']],
  ['door_not_allowed', ['unrouted', 'refused']], ['face_not_allowed', ['unrouted', 'refused']], ['project_not_allowed', ['unrouted', 'refused']], ['door_required', ['unrouted', 'refused']],
  ['from_not_allowed', ['unrouted', 'refused']], ['project_required', ['unrouted', 'refused']], ['unknown_agent', ['unrouted', 'refused']],
  ['resting_in_progress', ['busy', 'refused']], ['E_DEADLINE', ['timeout', 'refused']],
]);
const PAID_RE = { rail: /^[a-z0-9_-]{1,24}$/, network: /^[A-Za-z0-9:_.-]{1,64}$/, amount: /^[0-9]{1,40}$/, receipt_hash: /^[0-9a-f]{64}$/ };
const isoSecond = (ms) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z');

// A line is PAID only if the hub says the payment SETTLED (`settled === true`, PAʻA HUB-1): a verified-but-unsettled line, a line from an older
// hub that does not say, or a forged value is simply not paid — the Reserve never records "paid" for it. `settled` itself is not forwarded
// (the wake request carries the four receipt facts of a payment that settled).
function cleanPaid(p) {
  if (!p || typeof p !== 'object' || p.settled !== true) return null;
  const o = {};
  for (const k of Object.keys(PAID_RE)) { if (typeof p[k] !== 'string' || !PAID_RE[k].test(p[k])) return null; o[k] = p[k]; }
  return o;
}
const abortErr = (signal) => new BellError(signal.reason === 'deadline' ? 'E_DEADLINE' : 'E_ABORTED', 'aborted');
/** await p, but give up the moment `signal` aborts (p keeps running; its late result is ignored and its rejection handled) */
const raceAbort = (p, signal) => new Promise((resolve, reject) => {
  const pr = Promise.resolve(p);
  if (signal.aborted) { pr.catch(() => {}); return reject(abortErr(signal)); }
  const on = () => reject(abortErr(signal));
  signal.addEventListener('abort', on, { once: true });
  pr.then(resolve, reject).finally(() => signal.removeEventListener('abort', on));
});
class Sem {
  constructor(n) { this.n = n; this.q = []; }
  async acquire() { if (this.n > 0) { this.n--; return; } await new Promise((r) => this.q.push(r)); }
  release() { const r = this.q.shift(); if (r) r(); else this.n++; }
}

/**
 * createBell({ reserve, …config })  — config is the shape of bell.config.json (spec §3); extra keys: baseDir, fetch, log, now, readKey.
 * `reserve` is injected: see src/reserve-interface.md. Returns { run, once, stop, abort, stats }.
 */
export function createBell(opts = {}) {
  const { reserve, fetch: fetchImpl = globalThis.fetch, log: sink = null, now = () => Date.now(), baseDir, readKey = readKeyFile, config, ...rest } = opts;
  for (const m of ['state', 'wake', 'ask', 'touch', 'tick', 'publicView']) {
    if (typeof reserve?.[m] !== 'function') throw new BellError('E_RESERVE', `the reserve must implement ${m}() — see src/reserve-interface.md`);
  }
  const cfg = parseConfig(config ?? rest, { baseDir });
  const out = sink || createLogger({ now });
  const emit = (ev, fields) => { try { out(sanitizeLog(ev, fields)); } catch { /* a broken sink never stops the bell */ } };
  const stats = { polls: 0, messages: 0, replies: 0, hold_notes: 0, soft_acks: 0, refusals: 0, wakes: 0, asks: 0, errors: 0, stale_resets: 0, beacons: 0, ticks: 0 };

  // PAʻA HUB-4: a session is not an identity — caps on what a hub and each agent spend over an hour and a day, whoever asks (limits.mjs)
  const spend = createSpendGate({ hubCaps: cfg.limits.hub_caps, agentCaps: cfg.limits.agent_caps, now });
  const agents = new Map(); // slug → { warmDoor, door, n, waiters }   (bell-wide: one agent may serve several hubs/doors)
  const tasks = new Set();
  const crash = new AbortController(); // abort(): a simulated kill — in-flight work is dropped, no state is written
  const pollCtl = new AbortController(); // stop(): ends the long-polls
  let hubs = [];
  let started = false, finished = false, stopping = false, crashed = false, stopReason = null;
  let viewCache = { at: 0, v: null };

  const stopRequested = () => stopping || crashed || existsSync(cfg.stop_file);

  // ── the Reserve, tolerantly ──
  const readState = async (slug, signal) => {
    try {
      const v = await raceAbort(reserve.state(slug), signal);
      const s = typeof v === 'string' ? v : v && typeof v.state === 'string' ? v.state : null;
      return s;
    } catch (e) { if (errCode(e) === 'E_DEADLINE' || errCode(e) === 'E_ABORTED') throw e; return null; } // an unknown agent is "not routable", not a crash
  };
  async function view() {
    const t = now();
    if (viewCache.v && t - viewCache.at < 3000) return viewCache.v;
    try { viewCache = { at: t, v: await reserve.publicView() }; } catch { /* keep the old one */ }
    return viewCache.v;
  }
  async function display(face, slug) {
    const v = await view();
    const a = (v?.agents || []).find((x) => x && Array.isArray(x.faces) && ((face && x.faces.includes(face)) || x.faces.includes(slug)));
    return { name: clean(a?.name || slug, 60) || slug, emoji: clean(a?.emoji || '', 16) };
  }

  // ── compartments (law 5): an agent serves ONE door at a time ──
  const gate = (slug) => { let g = agents.get(slug); if (!g) agents.set(slug, (g = { warmDoor: null, door: null, n: 0, waiters: new Set(), episode: 0, episodeOpen: false, wake: null })); return g; };
  async function enter(slug, door, signal) {
    const g = gate(slug);
    while (g.n > 0 && g.door !== door) {
      await new Promise((resolve, reject) => {
        const w = { resolve };
        const onAbort = () => { g.waiters.delete(w); reject(abortErr(signal)); };
        w.resolve = () => { signal.removeEventListener('abort', onAbort); resolve(); };
        g.waiters.add(w);
        if (signal.aborted) onAbort(); else signal.addEventListener('abort', onAbort, { once: true });
      });
    }
    g.door = door; g.n++;
    let done = false;
    return () => { if (done) return; done = true; g.n--; if (g.n === 0) { g.door = null; for (const w of [...g.waiters]) { g.waiters.delete(w); w.resolve(); } } };
  }

  // ── talking to a hub ──
  async function postWithRetry(H, body) {
    let last;
    for (let i = 0; i < 3; i++) {
      if (crashed) throw new BellError('E_ABORTED', 'aborted');
      try { const r = await H.client.reply(body, crash.signal); if (!r.duplicate) stats.replies++; return r; }
      catch (e) {
        last = e;
        if (e.status && e.status >= 400 && e.status < 500 && e.status !== 429) throw e; // the hub refused it: retrying will not help
        await sleep([200, 800][i] ?? 800, crash.signal);
      }
    }
    throw last;
  }

  // ── the message: one visitor line, from the hub to a reply ──
  async function processMessage(H, m) {
    if (crashed) return;
    if (stopRequested()) { emit('stop_skip', { hub: H.cfg.id, seq: m.seq }); return; } // left pending: it is replayed after a restart
    const t0 = now();
    const sessionRef = sha256hex(m.session);
    const base = { hub: H.cfg.id, seq: m.seq, session_ref: sessionRef };
    const { face, text: visitorText } = parseFace(sanitizeVisitorText(m.text));
    const budgetCfg = H.cfg.wake.budget;
    let hold = null, askAt = 0, charged = false; // the spend cap's hold for this line (HUB-4)
    const ctl = new AbortController();
    const budgetTimer = setTimeout(() => ctl.abort('deadline'), budgetCfg.max_ms);
    const onCrash = () => ctl.abort('crash');
    crash.signal.addEventListener('abort', onCrash, { once: true });
    let typingTimer = null, softTimer = null, finishing = false, softSent = false, beatP = Promise.resolve();
    // before the LAST thing is said, stop the typing beats and let the one in flight land: a late beat must never switch "typing" back on after the answer
    const quiet = async () => { clearInterval(typingTimer); await beatP; };
    let slug = null, label = null, dispName = 'The agent';
    const finish = () => H.state.done(m.seq, Number(m.ts) || 0);
    const speak = (body) => postWithRetry(H, { session: m.session, reply_to: m.seq, agent_slug: slug ?? undefined, name: label ?? undefined, ...body });
    const refuse = async (key, state = 'refused', text = null, detail = null) => {
      stats.refusals++;
      finishing = true;
      await quiet();
      await speak({ text: text || say(cfg.strings, key, dispName), state });
      finish();
      emit('refused', { ...base, agent: slug, reason: key, ms: now() - t0, ...(detail || {}) });
    };
    try {
      if (!visitorText.trim()) { finish(); return; } // only a face prefix: nothing to answer
      // route (law: never hop desks) and pin
      const pinned = H.state.pinned(sessionRef);
      const route = H.faceMap.route(face, pinned);
      slug = route.slug;
      if (!pinned) H.state.pin(sessionRef, slug);
      const disp = await display(route.face, slug);
      dispName = disp.name;
      label = disp.name + (disp.emoji ? ' ' + disp.emoji : '');
      emit('route', { ...base, agent: slug, face: route.face, reason: route.reason });
      // life signs: typing at once; ONE soft-ack if the answer is slow (law 3)
      const beat = () => { beatP = H.client.typing(m.session, 20000, crash.signal).catch(() => {}); };
      beat();
      typingTimer = setInterval(beat, cfg.typing_refresh_ms);
      softTimer = setTimeout(() => {
        if (finishing || softSent || crashed) return;
        softSent = true; stats.soft_acks++;
        speak({ text: say(cfg.strings, 'working', dispName), state: 'working' }).catch(() => {});
      }, H.cfg.soft_ack_ms);

      // budgets that can be judged WITHOUT asking anyone (law 6): no Reserve call, no model call
      if (!H.limits.checkMessage(sessionRef).ok) return await refuse('rate');
      let budget = clampBudget(budgetCfg);
      if (!budget) return await refuse('budget');
      // HUB-4: caps on the hub and on this agent, whoever asks — judged here, before any wake or ask. The grant is the budget CLAMPED to what the windows have left.
      const adm = spend.admit(H.cfg.id, slug, budget);
      if (!adm.ok) return await refuse('capacity', 'refused', null, { cap: adm.cap });
      hold = adm; budget = adm.grant;

      let st = await readState(slug, ctl.signal);
      if (st === null) return await refuse('unrouted');
      if (st === 'retired') return await refuse('retired', 'paused');
      if (st === 'quarantined') return await refuse('paused', 'paused');
      if (REST_STATES.has(st)) { // a rest in progress is waited out (bounded), never interrupted
        const until = Math.min(now() + 15000, t0 + budget.max_ms - 1000);
        while (REST_STATES.has(st) && now() < until) { await sleep(250, ctl.signal); if (ctl.signal.aborted) throw abortErr(ctl.signal); st = await readState(slug, ctl.signal); }
        if (REST_STATES.has(st)) return await refuse('busy');
      }

      const release = await enter(slug, H.cfg.door, ctl.signal);
      try {
        const g = gate(slug);
        // ONE wake per (agent, door) at a time: lines that arrive while it wakes JOIN it (they count once against wakes_per_hour, share its
        // fate, and each still gets its own hold-note). Everything between reading the state and registering the leader is synchronous.
        const wakeOnce = async () => {
          st = await readState(slug, ctl.signal);
          if (st === 'retired') return refuse('retired', 'paused').then(() => false);
          if (st === 'quarantined') return refuse('paused', 'paused').then(() => false);
          if (st === 'active' && g.warmDoor === H.cfg.door) return true;
          if (st !== 'active') g.warmDoor = null;
          const joined = !!g.wake && g.wake.door === H.cfg.door;
          if (!joined && !H.limits.canWake().ok) return refuse('wakes').then(() => false);
          if (st !== 'active' && !g.episodeOpen) { g.episodeOpen = true; g.episode++; }
          let lead = g.wake?.promise;
          if (!joined) {
            H.limits.recordWake(); stats.wakes++;
            lead = (async () => {
              try {
                for (let i = 0; ; i++) {
                  const req = {
                    spec: WAKE_SPEC, id: randomHex(8), ts: isoSecond(now()), agent: slug, from: { kind: 'bell', id: 'bell-' + H.cfg.id },
                    door: H.cfg.door, face: route.face, session_ref: sessionRef, project: 'project:' + H.cfg.door, hydrate: H.cfg.wake.hydrate,
                    budget: { ...budget }, message_ref: sha256hex(visitorText), paid: cleanPaid(m.paid),
                  };
                  try { await reserve.wake(req); break; }
                  catch (e) { if (errCode(e) === 'resting_in_progress' && i < 20) { await sleep(400, crash.signal); continue; } throw e; }
                }
                g.warmDoor = H.cfg.door;
                beaconSoon();
              } finally { g.episodeOpen = false; }
            })();
            g.wake = { door: H.cfg.door, promise: lead };
            const clear = () => { if (g.wake && g.wake.promise === lead) g.wake = null; }; // cleared when the WAKE settles, not when one waiter gives up
            lead.then(clear, clear);
          }
          if (st !== 'active' && holdNoteDue(H, m.session, g.episode)) { // told while it wakes, and always before the answer
            stats.hold_notes++;
            await speak({ text: say(cfg.strings, 'waking', dispName), state: 'waking' }).catch(() => {}); // a hold-note is a courtesy: never fatal
            beaconSoon();
          }
          await raceAbort(lead, ctl.signal); // followers and the leader each handle the outcome themselves
          return true;
        };
        if (!(await wakeOnce())) return;
        // ask: the visitor's words go in their own field, as data (law 4)
        const { block } = delimit(visitorText);
        let ans;
        askAt = now();
        for (let attempt = 0; ; attempt++) {
          stats.asks++;
          Promise.resolve().then(() => reserve.touch(slug)).catch(() => {}); // the idle timer must not fire mid-flight
          try {
            ans = await raceAbort(reserve.ask(slug, {
              text: visitorText, untrusted: true, data_block: block,
              context: { door: H.cfg.door, face: route.face, session_ref: sessionRef, project: 'project:' + H.cfg.door },
              budget: { ...budget }, signal: ctl.signal,
            }), ctl.signal);
            break;
          } catch (e) {
            if (errCode(e) === 'not_active' && attempt === 0) { g.warmDoor = null; if (!(await wakeOnce())) return; continue; } // it rested between wake and ask
            throw e;
          }
        }
        if (!ans || typeof ans !== 'object') throw new BellError('E_BAD_ANSWER', 'the reserve answered with something unreadable');
        // what this ask really cost: what the Reserve reports (the wall clock can only raise the time); a Reserve that reports nothing is charged its whole grant;
        // a refusal of the Reserve's own that spent nothing gives the hold back
        {
          const u0 = ans.usage && typeof ans.usage === 'object' ? ans.usage : null;
          const ms = now() - askAt;
          if (hold && !charged) {
            charged = true;
            if (u0) hold.settle({ turns: Number.isFinite(u0.turns) ? u0.turns : 1, ms: Math.max(ms, Number.isFinite(u0.ms) ? u0.ms : 0), cost: Number.isFinite(u0.cost_cents) ? u0.cost_cents : hold.grant.max_cost_cents });
            else if (typeof ans.refused === 'string' && ans.refused) hold.release();
            else hold.settle({ turns: hold.grant.max_turns, ms: Math.max(ms, hold.grant.max_ms), cost: hold.grant.max_cost_cents });
          }
        }
        const text = clean(ans.text ?? '', 4000);
        if (typeof ans.refused === 'string' && ans.refused) { // the Reserve's own deterministic refusal (budget, runtime): relayed as a note, never as an answer
          const [key] = CODE_MAP.get(ans.refused) || (/^budget_/.test(ans.refused) ? ['budget'] : ['error']);
          return await refuse(key, 'refused', text || null);
        }
        const u = ans.usage;
        if (u && ((Number.isFinite(u.turns) && u.turns > budget.max_turns) || (Number.isFinite(u.cost_cents) && u.cost_cents > budget.max_cost_cents))) return await refuse('budget'); // over budget: not relayed
        if (!text) return await refuse('error');
        finishing = true;
        await quiet();
        try { await speak({ text }); }
        catch (e) {
          if (e.status === 451 || e.blocked) return await refuse('error'); // the hub's output guard stopped it
          H.retry.push({ m, body: { session: m.session, reply_to: m.seq, agent_slug: slug, name: label, text }, at: now() });
          emit('reply_deferred', { ...base, code: errCode(e), status: e.status });
          return; // stays pending: retried by the maintenance loop, replayed after a restart
        }
        finish();
        Promise.resolve().then(() => reserve.touch(slug)).catch(() => {});
        emit('answered', { ...base, agent: slug, ms: now() - t0 });
        beaconSoon();
      } finally { release(); }
    } catch (e) {
      if (crashed) return;
      const code = errCode(e);
      if (code === 'E_ABORTED') return;
      if (code === 'E_LOST_LOCK') { stopping = true; pollCtl.abort(); emit('lock_lost', { hub: H.cfg.id }); return; } // another bell owns this hub now: say nothing more
      const mapped = CODE_MAP.get(code) || (/^budget_/.test(code) ? ['budget', 'refused'] : null); // any budget_* a Reserve invents is still a budget refusal
      const [key, state] = mapped || ['error', 'refused'];
      if (!mapped) { stats.errors++; emit('message_error', { ...base, agent: slug, code }); }
      try { await refuse(key, state); }
      catch (e2) { H.retry.push({ m, body: { session: m.session, reply_to: m.seq, agent_slug: slug ?? undefined, name: label ?? undefined, text: say(cfg.strings, key, dispName), state }, at: now() }); emit('reply_deferred', { ...base, code: errCode(e2) }); }
    } finally {
      clearTimeout(budgetTimer); clearInterval(typingTimer); clearTimeout(softTimer);
      crash.signal.removeEventListener('abort', onCrash);
      if (hold && !charged) { // the line ended without the Reserve's report: nothing was asked ⇒ nothing spent; asked and timed out ⇒ the whole grant; asked and failed ⇒ one turn and the time it took
        charged = true;
        if (!askAt) hold.release();
        else if (ctl.signal.aborted && ctl.signal.reason === 'deadline') hold.settle({ turns: hold.grant.max_turns, ms: hold.grant.max_ms, cost: hold.grant.max_cost_cents });
        else hold.settle({ turns: 1, ms: now() - askAt, cost: 0 });
      }
    }
  }

  // one hold-note per session per wake EPISODE: three rings while an agent wakes get one note; a later wake gets a fresh one
  const holdNoteDue = (H, session, episode) => {
    if (H.holdNoted.get(session) === episode) return false;
    H.holdNoted.set(session, episode);
    if (H.holdNoted.size > 2000) H.holdNoted.delete(H.holdNoted.keys().next().value);
    return true;
  };

  // ── ingesting what the hub hands us ──
  function schedule(H, m) {
    const prev = H.chains.get(m.session) || Promise.resolve();
    const p = prev.then(async () => {
      await H.sem.acquire();
      try { await processMessage(H, m); } finally { H.sem.release(); }
    }).catch((e) => { stats.errors++; emit('task_error', { hub: H.cfg.id, code: errCode(e) }); }).finally(() => {
      if (H.chains.get(m.session) === p) H.chains.delete(m.session);
      tasks.delete(p);
    });
    H.chains.set(m.session, p);
    tasks.add(p);
  }
  function ingest(H, m) {
    if (!m || typeof m !== 'object' || !Number.isInteger(m.seq) || m.seq <= H.pollAfter) return 0;
    H.pollAfter = m.seq; // seen, valid or not
    if (H.state.receive(m.seq) !== 'new') return 0;
    const ts = Number.isFinite(m.ts) ? m.ts : 0;
    if (m.role !== 'visitor' || typeof m.session !== 'string' || !SESSION_RE.test(m.session) || typeof m.text !== 'string') { H.state.done(m.seq, ts); return 0; }
    if (ts && ts <= H.state.floorTs) { H.state.done(m.seq, 0); emit('stale_skip', { hub: H.cfg.id, seq: m.seq }); return 0; } // already handled before the hub was swapped
    if (ts && now() - ts > cfg.max_message_age_s * 1000) { H.state.done(m.seq, ts); emit('stale_drop', { hub: H.cfg.id, seq: m.seq, age_s: Math.round((now() - ts) / 1000) }); return 0; } // STALE LAW: never answer hours late
    stats.messages++;
    schedule(H, m);
    return 1;
  }
  async function pollOnce(H, waitS) {
    stats.polls++;
    const r = await H.client.updates({ after: H.pollAfter, wait: waitS, consumer: H.consumer, signal: pollCtl.signal });
    if (r.stale === true || (Number.isInteger(r.seq) && r.seq < H.pollAfter)) { // the hub was reset or swapped under our cursor (STALE-CURSOR law)
      stats.stale_resets++;
      H.state.resetForStaleHub();
      H.pollAfter = 0;
      emit('stale_hub', { hub: H.cfg.id, seq: Number.isInteger(r.seq) ? r.seq : null });
      return 0;
    }
    let n = 0;
    for (const m of Array.isArray(r.messages) ? r.messages : []) n += ingest(H, m);
    return n;
  }

  // ── beacon, tick, deferred replies ──
  let beaconTimer = null;
  const beaconSoon = () => { if (beaconTimer || stopRequested()) return; beaconTimer = setTimeout(() => { beaconTimer = null; Promise.all(hubs.map((H) => pushBeacon(H, false))).catch(() => {}); }, 150); };
  async function pushBeacon(H, force) {
    if (stopRequested() && !force) return;
    let v, rt = null;
    try { v = await reserve.publicView(); } catch (e) { emit('view_error', { hub: H.cfg.id, code: errCode(e) }); return; }
    try { if (typeof reserve.beacon === 'function') rt = await reserve.beacon(); } catch { /* the runtime label is optional */ }
    const agentsOut = buildBeacon(v, H.faceMap.entries(), cfg.beacon.thinking_on, rt);
    const key = JSON.stringify(agentsOut);
    const t = now();
    if (!force && key === H.lastBeaconKey && t - H.lastBeaconAt < cfg.beacon.interval_ms) return;
    try {
      await H.client.beacon(agentsOut, crash.signal);
      H.lastBeaconKey = key; H.lastBeaconAt = t; stats.beacons++;
    } catch (e) { emit('beacon_error', { hub: H.cfg.id, code: errCode(e), status: e.status }); }
  }
  async function retryReplies(H) {
    const items = H.retry.splice(0);
    for (const it of items) {
      if (now() - (Number(it.m.ts) || it.at) > cfg.max_message_age_s * 1000) { H.state.done(it.m.seq, Number(it.m.ts) || 0); emit('stale_drop', { hub: H.cfg.id, seq: it.m.seq }); continue; }
      try { await postWithRetry(H, it.body); H.state.done(it.m.seq, Number(it.m.ts) || 0); emit('reply_retried', { hub: H.cfg.id, seq: it.m.seq }); }
      catch (e) { if (e.status === 451 || (e.status && e.status < 500 && e.status !== 429)) H.state.done(it.m.seq, Number(it.m.ts) || 0); else H.retry.push(it); }
    }
  }
  let ticking = false;
  async function maintainOnce({ force = false } = {}) {
    if (!ticking) {
      ticking = true;
      try { await reserve.tick(now()); stats.ticks++; } // rests idle agents: a plain timer, no model (law 12)
      catch (e) { emit('tick_error', { code: errCode(e) }); } finally { ticking = false; }
    }
    for (const H of hubs) {
      try { H.lock.heartbeat(); } catch (e) { stopping = true; pollCtl.abort(); emit('lock_lost', { hub: H.cfg.id }); continue; }
      await pushBeacon(H, force);
      await retryReplies(H);
    }
  }

  // ── lifecycle ──
  function start() {
    if (started) throw new BellError('E_STATE', 'this bell was already started; create a new one');
    started = true;
    mkdirSync(cfg.cursor_dir, { recursive: true, mode: 0o700 });
    const made = [];
    try {
      for (const hc of cfg.hubs) {
        const key = readKey(hc.key_file); // refuses anything looser than 0600
        const lock = acquireLock(join(cfg.cursor_dir, `${hc.id}.lock`));
        // HUB-5: the name this bell gives the hub's one-consumer lease. Stable for the same bell (same host + cursor directory + hub id), so a restart takes its own
        // lease back at once; different for a bell on another machine — which is exactly the second consumer the hub must refuse. A hash: no host name leaves the bell.
        const H = { cfg: hc, lock, key: null, consumer: 'bell-' + sha256hex([hostname(), resolve(cfg.cursor_dir), hc.id].join('|')).slice(0, 16), heldWarned: 0 };
        made.push(H);
        H.state = openHubState({ dir: cfg.cursor_dir, hubId: hc.id, owner: lock.token });
        H.client = createHubClient({ url: hc.url, key, userAgent: cfg.user_agent, fetchImpl });
        H.faceMap = createFaceMap({ faces: hc.faces, default: hc.default });
        H.limits = createLimits({ wakesPerHour: cfg.limits.wakes_per_hour, messagesPerSessionPerMin: cfg.limits.messages_per_session_per_min, now });
        H.sem = new Sem(cfg.max_parallel);
        H.chains = new Map();
        H.retry = [];
        H.holdNoted = new Map();
        H.pollAfter = H.state.after;
        H.lastBeaconKey = null; H.lastBeaconAt = 0;
      }
    } catch (e) { for (const H of made) { try { H.lock?.release(); } catch { /* */ } } throw e; }
    hubs = made;
    if (cfg.poll.mode === 'push') emit('mode_fallback', { mode: 'poll', reason: 'push-not-built' }); // spec §1: push falls back to polling on any ws failure
    emit('started', { n: hubs.length, pid: process.pid });
  }
  async function shutdown() {
    if (beaconTimer) { clearTimeout(beaconTimer); beaconTimer = null; }
    // give the queue back, so a standby bell takes over now instead of when the lease lapses (best effort, ≤ 2 s; a crash simply lets it lapse)
    await Promise.allSettled(hubs.map((H) => H.client.release(H.consumer, AbortSignal.timeout(2000))));
    for (const H of hubs) { try { H.lock.release(); } catch { /* */ } }
    finished = true;
  }
  async function drain() {
    const cap = Math.max(...cfg.hubs.map((h) => h.wake.budget.max_ms)) + 5000;
    const quit = new AbortController(); // F-14: the sleep is cancelled the moment the work is done — a finished bell leaves no timer behind
    await Promise.race([Promise.allSettled([...tasks]).finally(() => quit.abort()), sleep(cap, quit.signal)]);
  }

  async function hubLoop(H) {
    let fails = 0;
    while (!stopRequested()) {
      try {
        H.lock.heartbeat();
        await pollOnce(H, cfg.poll.wait_s);
        fails = 0;
      } catch (e) {
        if (stopRequested()) break;
        const code = errCode(e);
        if (code === 'E_LOST_LOCK') { stopping = true; pollCtl.abort(); emit('lock_lost', { hub: H.cfg.id }); break; }
        if (code === 'E_BELL_LOCKED') { // another bell (on another machine) holds this hub's queue: stand by, and take over when it stops or its lease lapses
          const wait = Math.min(Math.max(1, e.retry_after_s || 5) * 1000, cfg.poll.backoff_ms[cfg.poll.backoff_ms.length - 1]);
          emit('queue_held', { hub: H.cfg.id, status: 409, retry_ms: wait });
          fails = 0;
          await sleep(wait, pollCtl.signal);
          continue;
        }
        fails++;
        const delay = cfg.poll.backoff_ms[Math.min(fails - 1, cfg.poll.backoff_ms.length - 1)];
        emit('poll_error', { hub: H.cfg.id, code, status: e.status, retry_ms: delay, attempt: fails });
        await sleep(delay, pollCtl.signal);
      }
    }
  }
  async function maintenanceLoop() {
    while (!stopRequested()) {
      await maintainOnce();
      await sleep(cfg.tick_ms, pollCtl.signal);
    }
  }

  return {
    config: cfg,
    stats,
    /** Daemon mode: poll every hub until the STOP file appears, stop() is called, or SIGTERM is routed to stop(). */
    async run() {
      if (existsSync(cfg.stop_file)) { emit('stopped', { reason: 'stop-file', mode: 'run' }); return { stopped: 'stop-file' }; } // silence: nothing is contacted, no lock is taken
      start();
      const watcher = setInterval(() => { if (existsSync(cfg.stop_file)) { stopping = true; stopReason = 'stop-file'; pollCtl.abort(); } }, 200);
      try { await Promise.all([...hubs.map(hubLoop), maintenanceLoop()]); }
      finally {
        clearInterval(watcher);
        if (!crashed) { await drain(); await shutdown(); }
      }
      const reason = crashed ? 'abort' : stopReason || (existsSync(cfg.stop_file) ? 'stop-file' : 'stop');
      emit('stopped', { reason, mode: 'run' });
      return { stopped: reason };
    },
    /** One poll round per hub, finish every message it brought, tick the Reserve, push the beacon, exit. For cron and supervisors. */
    async once() {
      if (existsSync(cfg.stop_file)) { emit('stopped', { reason: 'stop-file', mode: 'once' }); return { stopped: 'stop-file', hubs: 0, messages: 0 }; }
      start();
      const before = stats.messages;
      let held = null;
      try {
        for (const H of hubs) {
          try { H.lock.heartbeat(); await pollOnce(H, 0); }
          catch (e) {
            emit(errCode(e) === 'E_BELL_LOCKED' ? 'queue_held' : 'poll_error', { hub: H.cfg.id, code: errCode(e), status: e.status });
            if (errCode(e) === 'E_BELL_LOCKED') held = H.cfg.id; // cron/supervisor mode must not look like a quiet success
          }
        }
        await Promise.allSettled([...tasks]);
        await maintainOnce({ force: true });
        await Promise.allSettled([...tasks]);
      } finally { if (!crashed) await shutdown(); }
      if (held) throw new BellError('E_BELL_LOCKED', 'another bell holds the queue of a hub this bell was asked to poll (the hub allows one consumer per queue)');
      return { stopped: null, hubs: hubs.length, messages: stats.messages - before, stats: { ...stats } };
    },
    /** Graceful: no new message starts, in-flight ones finish, the loops end, locks are released. */
    stop() { stopping = true; stopReason = stopReason || 'stop'; pollCtl.abort(); },
    /** A simulated kill -9 (tests): in-flight work is dropped and NOTHING more is written; only the lock is released (a real crash leaves a stale one that the next bell replaces). */
    abort() {
      crashed = true; stopReason = 'abort';
      crash.abort(); pollCtl.abort();
      for (const H of hubs) { try { H.lock.release(); } catch { /* */ } }
    },
    get finished() { return finished; },
  };
}
