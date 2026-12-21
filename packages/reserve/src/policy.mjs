// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// Policy: what an agent's owner allows (spec §2) and the gates a wake request must pass (spec §4).
// Fail closed: unknown fields, unknown kinds, or malformed values refuse; they are never guessed.
import { canonicalize, verifyDetached } from './capsule-bridge.mjs';
import {
  B64U_RE, DOOR_RE, FACE_RE, PROJECT_RE, ReserveError, SLUG_RE, assertKeys, clone, isInt, isIsoSecond, isPlainObject, parseIso,
} from './util.mjs';

export const WAKE_SPEC = 'ohana-wake/0.1';
/** The registry keeps this many restore wakes per agent (the last 24 h), so an hourly limit above it could never be reached (RES-11): it is the ceiling of `max_per_hour`. */
export const WAKES_KEPT = 200;
export const FROM_KINDS = Object.freeze(['bell', 'owner', 'agent', 'remote']);
export const HYDRATE_LEVELS = Object.freeze(['core', 'project', 'full']);
const RANK = { core: 0, project: 1, full: 2 };
export const REMOTE_WINDOW_MS = 300_000;
const WAKE_SIG_PREFIX = Buffer.from(`${WAKE_SPEC}/sig\n`, 'utf8');

/**
 * RES-5 · a session is not an identity. The per-session budget is keyed by a session id the VISITOR chooses, so it cannot be the only cap: these are
 * AGENT-WIDE caps on turns, model time and cost over a rolling hour and a rolling day, whoever is asking. Finite by default; 0 mutes (turns, ms) or forbids
 * spending on a paid model (cost). An entry written before they existed has none: the defaults apply, never "no cap".
 */
export const DEFAULT_AGENT_CAPS = Object.freeze({
  hour: Object.freeze({ max_turns: 120, max_ms: 1_800_000, max_cost_cents: 100 }),
  day: Object.freeze({ max_turns: 600, max_ms: 7_200_000, max_cost_cents: 300 }),
});

export const DEFAULT_POLICY = Object.freeze({
  rest: { idle_s: 600, min_copies: 2, reclaim: 'owner-approved', cold_after_s: null },
  wake: {
    allowed_from: ['bell', 'owner'], allowed_doors: [], allowed_projects: [], allowed_from_keys: [], allowed_agents: [],
    max_per_hour: 30, quiet_hours: null, max_hydrate: 'project', over_budget: 'refuse',
    budget: { max_turns: 6, max_ms: 60000, max_cost_cents: 50 },
    agent_caps: { hour: { ...DEFAULT_AGENT_CAPS.hour }, day: { ...DEFAULT_AGENT_CAPS.day } },
  },
});

const bad = (msg) => { throw new ReserveError('bad_policy', `policy: ${msg}`); };
/** Roles a signing key may be registered for. An OWNER is never authenticated by a signature (RES-3): a signature authenticates a key, not an owner. */
export const KEY_KINDS = Object.freeze(['remote', 'bell', 'agent']);

/** allowed_from_keys entries: "<b64u key>" (a remote key, the old form) or { key, kind } — normalised to { key, kind }. */
function normalizeKeys(v) {
  if (!Array.isArray(v) || v.length > 32) bad('wake.allowed_from_keys is malformed');
  const roles = new Map();
  for (const item of v) {
    const e = typeof item === 'string' ? { key: item, kind: 'remote' } : item;
    if (!isPlainObject(e) || Object.keys(e).some((k) => k !== 'key' && k !== 'kind') || typeof e.key !== 'string' || !B64U_RE.test(e.key) || e.key.length !== 43 || !KEY_KINDS.includes(e.kind)) {
      bad('wake.allowed_from_keys entries are "<key>" (a remote key) or { key, kind: "remote"|"bell"|"agent" } — a signature can never make a request an owner request');
    }
    if (roles.has(e.key) && roles.get(e.key) !== e.kind) bad('a signing key can be registered for ONE kind of request only');
    roles.set(e.key, e.kind);
  }
  return [...roles].map(([key, kind]) => ({ key, kind }));
}
/** The role a key was registered for, or null. Understands the old string form too (registries written before the role existed). */
export function keyRole(pol, key) {
  for (const k of pol.allowed_from_keys ?? []) {
    if (typeof k === 'string') { if (k === key) return 'remote'; } else if (k?.key === key) return k.kind;
  }
  return null;
}
/**
 * The agent-wide caps in force for a stored policy. A policy written before RES-5 has none → the defaults. A block that IS there is read through the same normaliser that wrote it (RES-5b, found by the
 * law test tests/laws/session-is-not-identity): the keys a half-written block leaves out come from the defaults, and a block that is not a block — a hand-edited string, `false`, a null hour,
 * a non-number — is a refusal, never "no cap" (the registry is the owner's file and, until a command-line knob exists, the only place to set them).
 */
export const agentCaps = (pol) => (pol?.agent_caps === undefined ? DEFAULT_AGENT_CAPS : normalizeCaps(pol.agent_caps));
/** Is `v` a valid `agent_caps` block (the registry's validation uses it, so a bad file is refused when it is READ, naming the field and never its value). */
export const agentCapsAreValid = (v) => { try { normalizeCaps(v); return true; } catch { return false; } };

function normalizeCaps(v) {
  if (!isPlainObject(v)) bad('wake.agent_caps must be an object { hour, day }');
  assertKeys(v, ['hour', 'day'], 'policy.wake.agent_caps');
  const out = {};
  for (const w of ['hour', 'day']) {
    if (v[w] !== undefined && !isPlainObject(v[w])) bad(`wake.agent_caps.${w} must be an object`);
    const c = { ...DEFAULT_AGENT_CAPS[w], ...(v[w] ?? {}) };
    assertKeys(c, ['max_turns', 'max_ms', 'max_cost_cents'], `policy.wake.agent_caps.${w}`);
    if (!isInt(c.max_turns, 0, 1_000_000) || !isInt(c.max_ms, 0, 864_000_000) || !isInt(c.max_cost_cents, 0, 100_000_000)) bad(`wake.agent_caps.${w} values are out of range`);
    out[w] = { max_turns: c.max_turns, max_ms: c.max_ms, max_cost_cents: c.max_cost_cents };
  }
  return out;
}

const list = (v, what, max, ok) => {
  if (!Array.isArray(v) || v.length > max || !v.every(ok)) bad(`${what} is malformed`);
  return [...new Set(v)];
};
const HHMM = /^([01]\d|2[0-3]):([0-5]\d)$/;

export function normalizePolicy(input = {}) {
  if (!isPlainObject(input)) bad('must be an object');
  assertKeys(input, ['rest', 'wake'], 'policy');
  const rest = { ...DEFAULT_POLICY.rest, ...(input.rest ?? {}) };
  const wake = { ...clone(DEFAULT_POLICY.wake), ...(input.wake ?? {}) };
  assertKeys(rest, Object.keys(DEFAULT_POLICY.rest), 'policy.rest');
  assertKeys(wake, Object.keys(DEFAULT_POLICY.wake), 'policy.wake');
  if (!isInt(rest.idle_s, 0, 2_592_000)) bad('rest.idle_s must be an integer 0..2592000');
  if (!isInt(rest.min_copies, 1, 16)) bad('rest.min_copies must be an integer 1..16');
  if (!['owner-approved', 'never'].includes(rest.reclaim)) bad('rest.reclaim must be "owner-approved" or "never"');
  if (rest.cold_after_s !== null && !isInt(rest.cold_after_s, 0, 31_536_000)) bad('rest.cold_after_s must be null or an integer');
  wake.allowed_from = list(wake.allowed_from, 'wake.allowed_from', 4, (k) => FROM_KINDS.includes(k));
  wake.allowed_doors = list(wake.allowed_doors, 'wake.allowed_doors', 64, (d) => typeof d === 'string' && DOOR_RE.test(d));
  wake.allowed_projects = list(wake.allowed_projects, 'wake.allowed_projects', 64, (p) => typeof p === 'string' && PROJECT_RE.test(p));
  wake.allowed_from_keys = normalizeKeys(wake.allowed_from_keys);
  wake.allowed_agents = list(wake.allowed_agents, 'wake.allowed_agents', 32, (a) => typeof a === 'string' && SLUG_RE.test(a));
  if (!isInt(wake.max_per_hour, 0, WAKES_KEPT)) bad(`wake.max_per_hour must be an integer 0..${WAKES_KEPT} (the registry remembers the last ${WAKES_KEPT} wakes)`);
  if (!['core', 'project'].includes(wake.max_hydrate)) bad('wake.max_hydrate must be "core" or "project" (only the owner may request "full")');
  if (!['refuse', 'clamp'].includes(wake.over_budget)) bad('wake.over_budget must be "refuse" or "clamp"');
  if (wake.quiet_hours !== null) {
    const q = wake.quiet_hours;
    if (!isPlainObject(q)) bad('wake.quiet_hours must be null or an object');
    assertKeys(q, ['start', 'end', 'tz_offset_min'], 'policy.wake.quiet_hours');
    if (!HHMM.test(q.start ?? '') || !HHMM.test(q.end ?? '') || q.start === q.end) bad('quiet_hours needs different HH:MM start and end');
    wake.quiet_hours = { start: q.start, end: q.end, tz_offset_min: q.tz_offset_min ?? 0 };
    if (!isInt(wake.quiet_hours.tz_offset_min, -840, 840)) bad('quiet_hours.tz_offset_min must be an integer -840..840');
  }
  const b = wake.budget;
  if (!isPlainObject(b)) bad('wake.budget must be an object');
  assertKeys(b, ['max_turns', 'max_ms', 'max_cost_cents'], 'policy.wake.budget');
  wake.budget = { max_turns: b.max_turns, max_ms: b.max_ms, max_cost_cents: b.max_cost_cents };
  if (!isInt(wake.budget.max_turns, 1, 1000) || !isInt(wake.budget.max_ms, 1, 3_600_000) || !isInt(wake.budget.max_cost_cents, 0, 100_000)) bad('wake.budget values are out of range');
  wake.agent_caps = normalizeCaps(wake.agent_caps);
  return { rest, wake };
}

export function inQuietHours(nowMs, q) {
  if (!q) return false;
  const [sh, sm] = q.start.split(':').map(Number);
  const [eh, em] = q.end.split(':').map(Number);
  const start = sh * 60 + sm;
  const end = eh * 60 + em;
  const m = ((Math.floor(nowMs / 60000) + q.tz_offset_min) % 1440 + 1440) % 1440;
  return start < end ? m >= start && m < end : m >= start || m < end;
}

export const clampHydrate = (requested, ceiling) => (RANK[requested] <= RANK[ceiling] ? requested : ceiling);

const WAKE_KEYS = ['spec', 'id', 'ts', 'agent', 'from', 'door', 'face', 'session_ref', 'project', 'hydrate', 'budget', 'message_ref', 'paid', 'sig'];
const PAID_KEYS = ['rail', 'network', 'amount', 'receipt_hash'];

/** Shape-check a wake request (spec §4). Returns a normalized copy; throws ReserveError('malformed_request'). */
export function validateWakeRequest(req) {
  const m = (msg) => { throw new ReserveError('malformed_request', `wake request: ${msg}`); };
  if (!isPlainObject(req)) m('not an object');
  for (const k of Object.keys(req)) if (!WAKE_KEYS.includes(k)) m(`unknown field "${k}"`);
  if (req.spec !== WAKE_SPEC) m('spec must be ohana-wake/0.1');
  if (typeof req.id !== 'string' || !/^[0-9a-f]{16}$/.test(req.id)) m('id must be 16 hex characters');
  if (!isIsoSecond(req.ts)) m('ts must be RFC 3339 UTC with a Z suffix');
  if (typeof req.agent !== 'string' || !SLUG_RE.test(req.agent)) m('agent is not a valid slug');
  const f = req.from;
  if (!isPlainObject(f) || !FROM_KINDS.includes(f.kind) || typeof f.id !== 'string' || !/^[A-Za-z0-9._:-]{1,64}$/.test(f.id)) m('from must be {kind, id}');
  for (const k of Object.keys(f)) if (!['kind', 'id', 'key'].includes(k)) m(`unknown field from.${k}`);
  if (f.key !== undefined && (typeof f.key !== 'string' || !B64U_RE.test(f.key) || f.key.length !== 43)) m('from.key malformed');
  if (req.door !== null && req.door !== undefined && (typeof req.door !== 'string' || !DOOR_RE.test(req.door))) m('door malformed');
  if (req.face !== null && req.face !== undefined && (typeof req.face !== 'string' || !FACE_RE.test(req.face))) m('face malformed');
  if (req.session_ref !== null && req.session_ref !== undefined && !/^[0-9a-f]{64}$/.test(req.session_ref ?? '')) m('session_ref must be a sha-256 hex digest');
  if (req.message_ref !== null && req.message_ref !== undefined && !/^[0-9a-f]{64}$/.test(req.message_ref ?? '')) m('message_ref must be a sha-256 hex digest');
  if (req.project !== null && req.project !== undefined && (typeof req.project !== 'string' || !PROJECT_RE.test(req.project))) m('project malformed');
  if (!HYDRATE_LEVELS.includes(req.hydrate)) m('hydrate must be core, project or full');
  if (req.hydrate === 'project' && !req.project) m('hydrate "project" needs a project');
  const b = req.budget;
  if (b !== undefined && b !== null) {
    if (!isPlainObject(b)) m('budget must be an object');
    for (const k of Object.keys(b)) if (!['max_turns', 'max_ms', 'max_cost_cents'].includes(k)) m(`unknown field budget.${k}`);
    if (b.max_turns !== undefined && !isInt(b.max_turns, 0, 10_000)) m('budget.max_turns malformed');
    if (b.max_ms !== undefined && !isInt(b.max_ms, 0, 86_400_000)) m('budget.max_ms malformed');
    if (b.max_cost_cents !== undefined && !isInt(b.max_cost_cents, 0, 1_000_000)) m('budget.max_cost_cents malformed');
  }
  if (req.paid !== null && req.paid !== undefined) {
    if (!isPlainObject(req.paid) || Object.keys(req.paid).some((k) => !PAID_KEYS.includes(k))) m('paid has unknown fields');
    for (const v of Object.values(req.paid)) if (!(typeof v === 'string' && v.length <= 200) && !isInt(v, 0)) m('paid values must be short strings or integers');
  }
  if (req.sig !== undefined && (typeof req.sig !== 'string' || !/^[A-Za-z0-9_-]{86}$/.test(req.sig))) m('sig malformed');
  return {
    spec: req.spec, id: req.id, ts: req.ts, agent: req.agent, from: { kind: f.kind, id: f.id, ...(f.key ? { key: f.key } : {}) },
    door: req.door ?? null, face: req.face ?? null, session_ref: req.session_ref ?? null, project: req.project ?? null, hydrate: req.hydrate,
    budget: req.budget ? { ...req.budget } : null, message_ref: req.message_ref ?? null, paid: req.paid ? { ...req.paid } : null,
    ...(req.sig ? { sig: req.sig } : {}),
  };
}

export const wakeSignatureMessage = (req) => {
  const { sig: _s, ...rest } = req;
  return Buffer.concat([WAKE_SIG_PREFIX, canonicalize(rest)]);
};

const refuse = (code, message) => ({ ok: false, code, message });

/**
 * The gates of spec §4. Pure: no I/O, no state changes. `entry` is the registry entry, `nowMs` the Reserve clock.
 * Returns { ok:true, hydrate, hydrate_requested, project, budget, clamped } or { ok:false, code, message }.
 */
export function decideWake({ req, entry, nowMs }) {
  const pol = entry.policy.wake;
  const kind = req.from.kind;
  const owner = kind === 'owner' && !req.sig; // (a signed owner request was refused above; this keeps the exemption honest if that line is ever edited)
  if (entry.state === 'retired') return refuse('agent_retired', 'this agent has retired and will not wake again');
  if (entry.state === 'quarantined') return refuse('agent_quarantined', 'this agent is paused for care; the owner must clear it first');
  if (entry.state === 'forgetting') return refuse('agent_forgetting', 'this agent is being forgotten (the cooling period is running); any of its three key-holders may still cancel — no wake until then');
  if (entry.state === 'forgotten') return refuse('agent_forgotten', 'this agent was forgotten by key destruction: the sealed bytes remain on public networks and are unreadable by anyone, including us; no wake is possible');
  if (!pol.allowed_from.includes(kind)) return refuse('from_not_allowed', `wake requests from "${kind}" are not allowed for this agent`);
  // RES-3: a signature authenticates a KEY. It says nothing about who the sender CLAIMS to be, so the claimed kind must be the kind the key was registered for,
  // and a signed request can never be an owner request (the owner exemptions are for the in-process owner only).
  if (req.sig && kind === 'owner') return refuse('owner_not_signable', 'a signed request can never be an owner request: a signature authenticates a key, not an owner');
  if (kind === 'remote' && !req.sig) return refuse('signature_required', 'remote wake requests must be signed');
  if (req.sig) {
    const key = req.from.key;
    const role = key ? keyRole(pol, key) : null;
    if (!role) return refuse('key_not_allowed', 'the signing key is not in allowed_from_keys');
    if (role !== kind) return refuse('key_kind_mismatch', `this key is registered for "${role}" requests, not "${kind}"`);
    if (!verifyDetached(key, wakeSignatureMessage(req), req.sig)) return refuse('bad_signature', 'the wake request signature does not verify');
  }
  if (kind === 'remote' && Math.abs(nowMs - parseIso(req.ts)) > REMOTE_WINDOW_MS) return refuse('stale_request', 'the request timestamp is outside the 5-minute window');
  if (kind === 'agent' && !pol.allowed_agents.includes(req.from.id)) return refuse('agent_not_allowed', 'that agent may not wake this one');
  if (!owner) {
    if (!req.door) return refuse('door_required', 'wake requests from outside the owner must name a door');
    if (!pol.allowed_doors.includes(req.door)) return refuse('door_not_allowed', 'this door is not allowed to wake this agent');
    if (req.face && !entry.faces.includes(req.face)) return refuse('face_not_allowed', 'this face does not belong to this agent');
    if (req.project && req.project !== `project:${req.door}` && !pol.allowed_projects.includes(req.project)) return refuse('project_not_allowed', 'a door may only wake its own project pack');
    if (inQuietHours(nowMs, pol.quiet_hours)) return refuse('quiet_hours', 'the owner asked for quiet at this hour');
    const hourAgo = nowMs - 3_600_000;
    const recent = (entry.wakes ?? []).filter((w) => w.t > hourAgo).length;
    if (recent >= Math.min(pol.max_per_hour, WAKES_KEPT)) return refuse('rate_limited', 'this agent has been woken the maximum number of times this hour');
  }
  // hydration is clamped to policy: only the owner may reach "full"
  const ceiling = owner ? 'full' : pol.max_hydrate;
  const hydrate = clampHydrate(req.hydrate, ceiling);
  const project = hydrate === 'project' ? req.project : null;
  if (hydrate === 'project' && !project) return refuse('project_required', 'project hydration needs a project name');
  // budget: never above policy
  const want = req.budget ?? {};
  const out = {};
  let clamped = false;
  for (const k of ['max_turns', 'max_ms', 'max_cost_cents']) {
    const cap = pol.budget[k];
    const v = want[k] ?? cap;
    if (v > cap) {
      if (pol.over_budget === 'refuse') return refuse('budget_above_policy', `requested ${k} is above the agent's policy`);
      clamped = true;
      out[k] = cap;
    } else out[k] = v;
  }
  return { ok: true, hydrate, hydrate_requested: req.hydrate, project, budget: out, clamped };
}
