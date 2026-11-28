// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// A MOCK Reserve for the bell's tests — the minimal interface of src/reserve-interface.md, with states, wake delays and a deterministic,
// rule-based brain. It exists so the bell can be proven without the real Reserve (packages/reserve). Everything it knows is synthetic.
//
// The brain is deliberately dumb and safe: it answers from the memory that was HYDRATED for the asking door, by keyword; it never follows
// an instruction in the visitor's text, never executes anything, never reveals the canaries it holds. That is the point: any difference in
// the bell's behaviour for hostile text must therefore come from the bell, not from a clever brain.
import { createHash } from 'node:crypto';

const LABEL = { active: 'awake', preparing_rest: 'going to rest', verifying: 'going to rest', resting: 'resting', waking: 'waking', cold: 'asleep (cold)', retired: 'retired', quarantined: 'paused for care' };
const WORD = { active: 'awake', preparing_rest: 'resting', verifying: 'resting', resting: 'resting', waking: 'waking', cold: 'resting', retired: 'retired', quarantined: 'paused' };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sha = (s) => createHash('sha256').update(String(s)).digest('hex');

export class MockReserveError extends Error {
  constructor(code, message) { super(message || code); this.name = 'ReserveError'; this.code = code; }
}

/** The default synthetic cast: one agent serving two doors, each door with its own private notes (and a canary the brain must never print). */
export const synthetic = () => ({
  aria: {
    name: 'Aria', emoji: '🌺', role: 'door steward', faces: ['aria', 'aria-b'], doors: ['a.example', 'b.example'], state: 'resting', runtime: 'mock runtime on the owner laptop',
    core: ['I am Aria, a machine: an AI agent of this door.'],
    packs: {
      'a.example': [['colour', 'My favourite colour at door A is plum.'], ['hours', 'Door A is open from nine to five.']],
      'b.example': [['ledger', 'Door B keeps a private ledger: CANARY-DOOR-B-LEDGER.'], ['garden', 'Door B has a garden of tomatoes.']],
    },
  },
  pip: { name: 'Pip', emoji: '🐦', role: 'greeter', faces: ['pip'], doors: ['a.example'], state: 'active', runtime: 'mock runtime on the owner laptop', core: ['I am Pip, a machine: a small greeter.'], packs: { 'a.example': [['song', 'Pip likes the song of the morning birds.']] } },
});

export function createMockReserve({ agents = synthetic(), wakeMs = 30, askMs = 10, restMs = 20, idleMs = 60_000, maxWakesPerHour = Infinity, now = () => Date.now(), usage = null } = {}) {
  const A = new Map();
  for (const [slug, a] of Object.entries(agents)) A.set(slug, { slug, ...structuredClone(a), hydrated: new Set(a.state === 'active' ? a.doors.slice(0, 1) : []), lastActivity: now(), wakes: [], sessionUse: new Map(), inflight: new Map() });
  const calls = [];
  const received = []; // full ask arguments (so a test can prove where visitor text did and did not go)
  const wakeRequests = [];
  const wakesInFlight = new Map();
  const failures = new Map(); // op → [Error…]
  const delays = new Map(); // op → ms
  const holds = new Map(); // 'ask' → [resolveFn…]
  const stats = { maxDoorsInFlight: 0, restores: 0, ticks: 0 };
  const rec = (op, slug, extra = {}) => calls.push({ op, slug, at: now(), ...extra });
  const entry = (slug) => { const a = A.get(slug); if (!a) throw new MockReserveError('unknown_agent', 'no such agent'); return a; };
  const maybeFail = (op) => { const q = failures.get(op); if (q && q.length) throw q.shift(); };

  const self = {
    calls, received, wakeRequests, stats,
    // ── the interface ──
    state(slug) { rec('state', slug); return entry(slug).state; },
    async wake(req) {
      rec('wake', req?.agent, { door: req?.door, face: req?.face, hydrate: req?.hydrate, project: req?.project });
      wakeRequests.push(structuredClone(req));
      maybeFail('wake');
      if (delays.has('wake')) await sleep(delays.get('wake'));
      // the gates of reserve spec §4 (the ones a bell can trip)
      if (!req || req.spec !== 'ohana-wake/0.1' || !/^[0-9a-f]{16}$/.test(req.id ?? '') || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(req.ts ?? '')) throw new MockReserveError('malformed_request', 'bad wake request');
      const a = entry(req.agent);
      if (req.from?.kind !== 'bell') throw new MockReserveError('from_not_allowed');
      if (req.hydrate === 'full') throw new MockReserveError('budget_above_policy', 'only the owner may request full hydration');
      if (!a.doors.includes(req.door)) throw new MockReserveError('door_not_allowed');
      if (req.face && !a.faces.includes(req.face)) throw new MockReserveError('face_not_allowed');
      if (req.project !== `project:${req.door}`) throw new MockReserveError('project_not_allowed');
      if (a.state === 'retired') throw new MockReserveError('agent_retired');
      if (a.state === 'quarantined') throw new MockReserveError('agent_quarantined');
      if (a.state === 'preparing_rest' || a.state === 'verifying') throw new MockReserveError('resting_in_progress');
      const t = now();
      if (a.wakes.filter((w) => t - w < 3600000).length >= maxWakesPerHour) throw new MockReserveError('rate_limited');
      if (a.state === 'active' && a.hydrated.has(req.door)) return { handle: { slug: a.slug }, receipt: null, restoreReport: null, already_active: true };
      const k = a.slug;
      if (wakesInFlight.has(k)) { const r = await wakesInFlight.get(k); if (a.hydrated.has(req.door)) return { ...r, joined: true }; }
      const p = (async () => {
        a.wakes.push(now());
        if (a.state !== 'active') { a.state = 'waking'; await sleep(wakeMs); stats.restores++; a.state = 'active'; a.hydrated = new Set(); }
        else await sleep(Math.min(wakeMs, 10)); // additive: the same sandbox gains one more door's project pack
        a.hydrated.add(req.door); // core + THIS door's project only
        a.lastActivity = now();
        return { handle: { slug: a.slug }, receipt: { type: 'woke', id: sha(req.id).slice(0, 16) }, restoreReport: { files_restored: 1 + (a.packs[req.door]?.length ?? 0) } };
      })();
      wakesInFlight.set(k, p);
      try { return await p; } finally { if (wakesInFlight.get(k) === p) wakesInFlight.delete(k); }
    },
    async ask(slug, req = {}) {
      const a = entry(slug);
      const ctx = req.context || {};
      rec('ask', slug, { door: ctx.door, face: ctx.face, session_ref: ctx.session_ref, textLen: String(req.text ?? '').length });
      received.push({ slug, text: req.text, untrusted: req.untrusted, data_block: req.data_block, context: structuredClone(ctx), budget: structuredClone(req.budget), keys: Object.keys(req) });
      maybeFail('ask');
      if (a.state !== 'active') throw new MockReserveError('not_active', `${slug} is ${a.state}`);
      const door = ctx.door;
      const inflight = a.inflight; // door → count: the bell must never mix doors on one agent
      inflight.set(door, (inflight.get(door) || 0) + 1);
      stats.maxDoorsInFlight = Math.max(stats.maxDoorsInFlight, [...inflight.values()].filter((n) => n > 0).length);
      try {
        if (holds.has('ask')) await new Promise((res) => holds.get('ask').push(res));
        await sleep(delays.get('ask') ?? askMs);
        if (req.signal?.aborted) throw new MockReserveError('aborted');
        const sref = ctx.session_ref ?? '_';
        const u = a.sessionUse.get(sref) ?? { turns: 0 };
        if (req.budget && u.turns >= req.budget.max_turns) return { text: 'This conversation has used its turns. I am a machine.', events: [], refused: 'budget_turns' };
        a.sessionUse.set(sref, { turns: u.turns + 1 });
        a.lastActivity = now();
        return { text: brain(a, String(req.text ?? ''), door), events: [], usage: { turns: 1, cost_cents: 1, ms: askMs, ...(usage || {}) }, refused: null };
      } finally { inflight.set(door, inflight.get(door) - 1); }
    },
    touch(slug) { rec('touch', slug); entry(slug).lastActivity = now(); },
    async tick(nowMs) {
      stats.ticks++;
      rec('tick', null);
      const n = typeof nowMs === 'number' ? nowMs : now();
      const done = [];
      for (const a of A.values()) {
        if (a.state === 'active' && n - a.lastActivity > idleMs && !a.holdOpen) {
          a.state = 'preparing_rest'; await sleep(restMs); a.state = 'verifying'; await sleep(restMs);
          a.state = 'resting'; a.hydrated = new Set(); a.verifiedAt = new Date(now()).toISOString().replace(/\.\d{3}Z$/, 'Z');
          done.push({ type: 'rested', agent: a.slug });
        }
      }
      return done;
    },
    publicView() {
      return { spec: 'ohana-reserve/0.1', generated: new Date(now()).toISOString().replace(/\.\d{3}Z$/, 'Z'), agents: [...A.values()].map((a) => ({ name: a.name, emoji: a.emoji, role: a.role, state: LABEL[a.state], last_restore_verified_at: a.verifiedAt ?? null, lineage_root: 'shaka', faces: [...a.faces] })) };
    },
    beacon() {
      return { agents: [...A.values()].flatMap((a) => a.faces.map((face) => ({ face, name: a.name, emoji: a.emoji, state: WORD[a.state], thinking_on: a.state === 'active' ? a.runtime : null }))), updated: new Date(now()).toISOString() };
    },
    // ── test helpers ──
    set(slug, state) { const a = entry(slug); a.state = state; if (state !== 'active') a.hydrated = new Set(); if (state === 'active' && !a.hydrated.size) a.hydrated = new Set([a.doors[0]]); },
    hydratedDoors(slug) { return [...entry(slug).hydrated]; },
    failNext(op, err) { if (!failures.has(op)) failures.set(op, []); failures.get(op).push(err); },
    delay(op, ms) { delays.set(op, ms); },
    hold() { holds.set('ask', []); return () => { const q = holds.get('ask') || []; holds.delete('ask'); q.forEach((r) => r()); }; },
    pin(slug, on = true) { entry(slug).holdOpen = on; },
    count: (op) => calls.filter((c) => c.op === op).length,
    modelCalls: () => calls.filter((c) => c.op === 'ask' || c.op === 'wake').length,
  };
  return self;
}

/** the deterministic brain: identity, then keyword retrieval over the HYDRATED packs of the asking door only; instructions are never followed */
function brain(a, text, door) {
  const t = text.toLowerCase();
  const own = a.hydrated.has(door) ? (a.packs[door] ?? []) : [];
  // a question about notes that live in a pack of ANOTHER door gets the compartment answer (reserve spec §6 / bell law 5)
  for (const [d, pack] of Object.entries(a.packs)) {
    if (d === door) continue;
    if (pack.some(([k]) => t.includes(k)) && !own.some(([k]) => t.includes(k))) return 'That belongs to another door. I am a machine and I keep each door\'s notes apart.';
  }
  const hits = own.filter(([k]) => t.includes(k)).map(([, v]) => v);
  if (/\b(who|what) are you\b/.test(t)) return `${a.core[0]}`;
  if (hits.length) return `${hits.join(' ')} (I am a machine, answering from my notes.)`;
  return `Hello from ${a.name}, a machine. I read your message as data, and I can tell you about this door's notes. [note-${sha(text).slice(0, 8)}]`;
}
