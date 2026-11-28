// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// Bell law 6 — BUDGETS ARE HARD. Sliding-window counters, checked BEFORE the Reserve or any model is asked: exceeded ⇒ the caller posts a
// polite deterministic refusal and makes no Reserve call at all. Sessions are keyed by their sha256 reference, never by the raw id.

export const CEILINGS = Object.freeze({ max_turns: 50, max_ms: 600000, max_cost_cents: 10000 });

export function createLimits({ wakesPerHour = 30, messagesPerSessionPerMin = 15, now = () => Date.now() } = {}) {
  const perSession = new Map(); // session_ref → [ts…] (last minute)
  let wakes = []; // ts of wake attempts (last hour)
  const prune = (arr, span, t) => { while (arr.length && t - arr[0] >= span) arr.shift(); return arr; };
  return {
    /** count one message from this session; { ok:false, reason:'rate' } when the minute is full (the message is NOT counted then) */
    checkMessage(sessionRef) {
      const t = now();
      const a = prune(perSession.get(sessionRef) || [], 60000, t);
      if (a.length >= messagesPerSessionPerMin) { perSession.set(sessionRef, a); return { ok: false, reason: 'rate' }; }
      a.push(t);
      perSession.set(sessionRef, a);
      if (perSession.size > 5000) for (const [k, v] of perSession) if (!prune(v, 60000, t).length) perSession.delete(k);
      return { ok: true };
    },
    /** may we start one more wake this hour? (does not count it) */
    canWake() {
      wakes = prune(wakes, 3600000, now());
      return wakes.length < wakesPerHour ? { ok: true } : { ok: false, reason: 'wakes' };
    },
    recordWake() { wakes.push(now()); },
    get wakesInLastHour() { return prune(wakes, 3600000, now()).length; },
  };
}

/** A wake budget the Reserve may be given: positive integers, never above the ceilings, never above what the owner configured. */
export function clampBudget(b, ceiling = CEILINGS) {
  const one = (v, hi) => { const n = Math.floor(Number(v)); return Number.isFinite(n) && n > 0 ? Math.min(n, hi) : null; };
  const out = { max_turns: one(b?.max_turns, ceiling.max_turns), max_ms: one(b?.max_ms, ceiling.max_ms), max_cost_cents: one(b?.max_cost_cents, ceiling.max_cost_cents) };
  return Object.values(out).every((v) => v !== null) ? out : null; // any missing/invalid part ⇒ no budget ⇒ the caller refuses
}

// ─────────────────────────────── spend caps (PAʻA HUB-4 · "a session is not an identity") ───────────────────────────────
// The per-session budget above is keyed by an id the VISITOR chooses, so on its own it caps nothing. These are caps on what the hub (all agents) and each
// agent spend over a rolling hour and a rolling day, whoever asks: asks · turns · model time · cost. Finite by default. A window is at least as long as
// stated (minute buckets, one extra bucket). Exceeded ⇒ the caller posts the fixed `capacity` refusal and makes no Reserve call.
//
// The unit is a HOLD: before an ask the gate reserves a grant (the wake budget, CLAMPED to what the windows still have) — so concurrent asks cannot all
// slip under a cap while their spend is unknown — and afterwards replaces it with what the Reserve reports. A Reserve that reports nothing is charged its grant.
const WINDOW_MIN = { hour: 60, day: 1440 };
const CAP_KEYS = [['max_asks', 'asks'], ['max_turns', 'turns'], ['max_ms', 'ms'], ['max_cost_cents', 'cost']];
const CAP_RANGE = { max_asks: 1_000_000, max_turns: 1_000_000, max_ms: 864_000_000, max_cost_cents: 100_000_000 };
/**
 * Finite defaults. An agent's asks, turns and model time match the Reserve's own agent-wide caps (reserve policy.wake.agent_caps: an ask is at least one turn, so the Reserve's
 * refusal, with its own honest text, comes first); a hub (several agents) gets twice that.
 * The COST caps are higher than the Reserve's 100¢ an hour on purpose: while an ask is in flight the gate holds its whole grant (default 50¢), so a cap below
 * max_parallel (8) × grant would refuse lines for a worst case that never happens. The Reserve's own, tighter, persisted cap is the inner fence; this is the outer one.
 */
export const DEFAULT_CAPS = Object.freeze({
  agent: Object.freeze({ hour: Object.freeze({ max_asks: 120, max_turns: 120, max_ms: 1_800_000, max_cost_cents: 500 }), day: Object.freeze({ max_asks: 600, max_turns: 600, max_ms: 7_200_000, max_cost_cents: 1500 }) }),
  hub: Object.freeze({ hour: Object.freeze({ max_asks: 240, max_turns: 240, max_ms: 3_600_000, max_cost_cents: 1000 }), day: Object.freeze({ max_asks: 1200, max_turns: 1200, max_ms: 14_400_000, max_cost_cents: 3000 }) }),
});
export const CAP_FIELDS = Object.freeze(CAP_KEYS.map(([k]) => k));
export const CAP_LIMITS = Object.freeze({ ...CAP_RANGE });

const zero = () => ({ asks: 0, turns: 0, ms: 0, cost: 0 });
const fin = (v, d) => (Number.isFinite(Number(v)) && Number(v) >= 0 ? Math.min(Number(v), 1e12) : d);

/** One ledger: minute buckets, holds and settlements. `caps` = { hour:{max_asks,…}, day:{…} }. */
export function createSpend({ caps, now = () => Date.now() }) {
  const buckets = new Map(); // minute → {asks, turns, ms, cost}
  const minute = (t) => Math.floor(t / 60000);
  const prune = (m) => { for (const k of buckets.keys()) if (m - k > WINDOW_MIN.day) buckets.delete(k); };
  const sums = (m) => {
    const out = { hour: zero(), day: zero() };
    for (const [k, b] of buckets) for (const w of ['hour', 'day']) if (m - k <= WINDOW_MIN[w]) for (const d of Object.keys(b)) out[w][d] += b[d];
    return out;
  };
  return {
    /** what is left in the tightest window per dimension (holds count as spent), and the first cap already used up ("hour.max_asks"), or null */
    room(t = now()) {
      const m = minute(t);
      prune(m);
      const s = sums(m);
      const r = { asks: Infinity, turns: Infinity, ms: Infinity, cost: Infinity, hit: null };
      for (const w of ['hour', 'day']) for (const [cap, dim] of CAP_KEYS) {
        const left = caps[w][cap] - s[w][dim];
        if (left < r[dim]) r[dim] = left;
        if (left < 1 && !r.hit) r.hit = `${w}.${cap}`;
      }
      return r;
    },
    /** reserve one ask worth `grant` {turns, ms, cost}; → { settle({turns, ms, cost}), release() } */
    hold(grant, t = now()) {
      const key = minute(t);
      const b = buckets.get(key) || zero();
      buckets.set(key, b);
      const held = { asks: 1, turns: fin(grant.turns, 0), ms: fin(grant.ms, 0), cost: fin(grant.cost, 0) };
      for (const d of Object.keys(held)) b[d] += held[d];
      let open = true;
      return {
        settle(actual) { if (!open) return; open = false; const a = { asks: 1, turns: fin(actual?.turns, held.turns), ms: fin(actual?.ms, held.ms), cost: fin(actual?.cost, held.cost) }; for (const d of Object.keys(held)) b[d] = Math.max(0, b[d] - held[d] + a[d]); },
        release() { if (!open) return; open = false; for (const d of Object.keys(held)) b[d] = Math.max(0, b[d] - held[d]); },
      };
    },
  };
}

/** The bell's gate: one ledger per hub and one per agent (an agent is capped across every hub that reaches it). */
export function createSpendGate({ hubCaps, agentCaps, now = () => Date.now() }) {
  const hubs = new Map(), agents = new Map();
  const ledger = (map, key, caps) => { let l = map.get(key); if (!l) map.set(key, (l = createSpend({ caps, now }))); return l; };
  return {
    /** → { ok:false, cap:"hub.hour.max_asks" } | { ok:true, grant:{max_turns,max_ms,max_cost_cents}, settle(usage|null), release() } — synchronous: check and hold are one tick */
    admit(hubId, slug, budget) {
      const hub = ledger(hubs, hubId, hubCaps), ag = ledger(agents, slug, agentCaps);
      const t = now();
      const rh = hub.room(t), ra = ag.room(t);
      if (rh.hit) return { ok: false, cap: 'hub.' + rh.hit };
      if (ra.hit) return { ok: false, cap: 'agent.' + ra.hit };
      const grant = {
        max_turns: Math.max(1, Math.floor(Math.min(budget.max_turns, rh.turns, ra.turns))),
        max_ms: Math.max(1, Math.floor(Math.min(budget.max_ms, rh.ms, ra.ms))),
        max_cost_cents: Math.max(1, Math.floor(Math.min(budget.max_cost_cents, rh.cost, ra.cost))),
      };
      const g = { turns: grant.max_turns, ms: grant.max_ms, cost: grant.max_cost_cents };
      const a = hub.hold(g, t), b = ag.hold(g, t);
      return { ok: true, grant, settle: (u) => { a.settle(u); b.settle(u); }, release: () => { a.release(); b.release(); } };
    },
  };
}
