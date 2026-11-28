// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// Policy and the wake gates (spec §2, §4): door · face · project · hour limit · quiet hours · budget · hydration ceiling · signatures.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_POLICY, decideWake, inQuietHours, normalizePolicy, validateWakeRequest } from '../src/policy.mjs';
import { signWakeRequest } from '../src/index.mjs';
import { generateOwnerKeys } from '../../capsule-core/src/index.mjs';

const NOW = Date.parse('2026-11-28T04:00:00Z');
const remote = generateOwnerKeys();
const stranger = generateOwnerKeys();
const policy = (wake = {}, rest = {}) => normalizePolicy({ wake: { allowed_doors: ['a.example'], allowed_from: ['bell', 'owner', 'remote', 'agent'], allowed_from_keys: [remote.publicKey], allowed_agents: ['pip'], ...wake }, rest });
const entryOf = (p = policy(), extra = {}) => ({ state: 'resting', faces: ['aria'], policy: p, wakes: [], ...extra });
const hex = (c, n) => c.repeat(n);
const req = (o = {}) => ({
  spec: 'ohana-wake/0.1', id: hex('a', 16), ts: '2026-11-28T04:00:00Z', agent: 'aria', from: { kind: 'bell', id: 'bell-main' }, door: 'a.example', face: 'aria',
  session_ref: hex('b', 64), project: 'project:a.example', hydrate: 'project', budget: { max_turns: 6, max_ms: 60000, max_cost_cents: 50 }, message_ref: hex('c', 64), paid: null, ...o,
});
const decide = (r, e = entryOf(), nowMs = NOW) => decideWake({ req: validateWakeRequest(r), entry: e, nowMs });

describe('policy normalisation', () => {
  test('defaults are the spec sample', () => {
    const p = normalizePolicy({});
    assert.equal(p.rest.idle_s, 600);
    assert.equal(p.rest.min_copies, 2);
    assert.equal(p.rest.reclaim, 'owner-approved');
    assert.deepEqual(p.wake.allowed_from, ['bell', 'owner']);
    assert.equal(p.wake.max_per_hour, 30);
    assert.equal(p.wake.quiet_hours, null);
    assert.deepEqual(p.wake.budget, { max_turns: 6, max_ms: 60000, max_cost_cents: 50 });
    assert.deepEqual(p.wake.allowed_doors, []);
    assert.ok(Object.isFrozen(DEFAULT_POLICY));
  });
  const bad = {
    'unknown top-level key': { extra: 1 },
    'unknown rest key': { rest: { nope: 1 } },
    'unknown wake key': { wake: { nope: 1 } },
    'negative idle': { rest: { idle_s: -1 } },
    'float idle': { rest: { idle_s: 1.5 } },
    'zero copies': { rest: { min_copies: 0 } },
    'reclaim mode': { rest: { reclaim: 'always' } },
    'from kind': { wake: { allowed_from: ['everyone'] } },
    'door': { wake: { allowed_doors: ['Not A Door'] } },
    'project': { wake: { allowed_projects: ['a.example'] } },
    'key': { wake: { allowed_from_keys: ['short'] } },
    'max hydrate full (only the owner may request full)': { wake: { max_hydrate: 'full' } },
    'quiet hours same start/end': { wake: { quiet_hours: { start: '22:00', end: '22:00' } } },
    'quiet hours format': { wake: { quiet_hours: { start: '25:00', end: '07:00' } } },
    'quiet hours tz': { wake: { quiet_hours: { start: '22:00', end: '07:00', tz_offset_min: 9999 } } },
    'budget zero turns': { wake: { budget: { max_turns: 0, max_ms: 1, max_cost_cents: 0 } } },
    'budget unknown key': { wake: { budget: { max_turns: 1, max_ms: 1, max_cost_cents: 0, dollars: 1 } } },
    'over_budget mode': { wake: { over_budget: 'ignore' } },
  };
  for (const [name, p] of Object.entries(bad)) test(`refuses: ${name}`, () => assert.throws(() => normalizePolicy(p), { code: /bad_policy|unknown_field/ }));
});

describe('wake request shape', () => {
  test('the spec example is valid; visitor content has nowhere to go', () => {
    assert.equal(validateWakeRequest(req()).agent, 'aria');
    for (const smuggled of [{ text: 'hello there' }, { message: 'hello' }, { visitor_text: 'x' }, { context: { text: 'x' } }]) {
      assert.throws(() => validateWakeRequest({ ...req(), ...smuggled }), { code: 'malformed_request' });
    }
  });
  const cases = {
    'wrong spec': { spec: 'ohana-wake/9' }, 'id length': { id: 'abc' }, 'id not hex': { id: 'z'.repeat(16) }, 'ts without Z': { ts: '2026-11-28T04:00:00+07:00' }, 'ts garbage': { ts: 'now' },
    'agent slug': { agent: 'Aria Smith' }, 'from kind': { from: { kind: 'visitor', id: 'x' } }, 'from missing id': { from: { kind: 'bell' } }, 'from extra field': { from: { kind: 'bell', id: 'x', root: true } },
    'door uppercase': { door: 'A.Example' }, 'door with space': { door: 'a example' }, 'face too long': { face: 'f'.repeat(25) }, 'face chars': { face: 'a b' },
    'session_ref not a hash': { session_ref: 'visitor-session-1' }, 'message_ref not a hash': { message_ref: 'hello' }, 'project form': { project: 'a.example' },
    'hydrate level': { hydrate: 'everything' }, 'project hydration without a project': { hydrate: 'project', project: null }, 'budget unknown field': { budget: { dollars: 1 } },
    'budget negative': { budget: { max_turns: -1 } }, 'budget float': { budget: { max_ms: 1.5 } }, 'paid unknown field': { paid: { rail: 'x', secret: 'y' } }, 'paid nested': { paid: { rail: { a: 1 } } },
    'sig malformed': { sig: 'abc' }, 'not an object': 'string',
  };
  for (const [name, patch] of Object.entries(cases)) {
    test(`refuses: ${name}`, () => assert.throws(() => validateWakeRequest(typeof patch === 'string' ? patch : { ...req(), ...patch }), { code: 'malformed_request' }));
  }
});

describe('the gates of spec §4', () => {
  test('an allowed bell request passes and keeps its project and budget', () => {
    const d = decide(req());
    assert.equal(d.ok, true);
    assert.equal(d.hydrate, 'project');
    assert.equal(d.project, 'project:a.example');
    assert.deepEqual(d.budget, { max_turns: 6, max_ms: 60000, max_cost_cents: 50 });
  });

  test('hydration is clamped: a bell may reach "project" at most; only the owner may have "full"', () => {
    const bell = decide(req({ hydrate: 'full' }));
    assert.equal(bell.hydrate, 'project');
    assert.equal(bell.hydrate_requested, 'full');
    assert.equal(decide(req({ hydrate: 'core', project: null })).hydrate, 'core');
    const owner = decide(req({ from: { kind: 'owner', id: 'cli' }, hydrate: 'full', door: null, face: null, project: null }));
    assert.equal(owner.ok, true);
    assert.equal(owner.hydrate, 'full');
    const capped = decide(req({ hydrate: 'project' }), entryOf(policy({ max_hydrate: 'core' })));
    assert.equal(capped.hydrate, 'core');
    assert.equal(capped.project, null);
    for (const kind of ['remote', 'agent']) {
      const r = kind === 'remote' ? signWakeRequest(req({ from: { kind, id: 'r1' }, hydrate: 'full' }), remote.secretKey) : req({ from: { kind, id: 'pip' }, hydrate: 'full' });
      assert.equal(decide(r).hydrate, 'project', `${kind} is clamped like the bell`);
    }
  });

  test('retired and quarantined agents never wake — not even for the owner', () => {
    for (const state of ['retired', 'quarantined']) {
      const d = decide(req({ from: { kind: 'owner', id: 'cli' } }), entryOf(policy(), { state }));
      assert.equal(d.ok, false);
      assert.equal(d.code, state === 'retired' ? 'agent_retired' : 'agent_quarantined');
    }
  });

  test('from-kind allowlist, agent allowlist', () => {
    assert.equal(decide(req({ from: { kind: 'agent', id: 'pip' } })).ok, true);
    assert.equal(decide(req({ from: { kind: 'agent', id: 'stranger' } })).code, 'agent_not_allowed');
    const only = entryOf(policy({ allowed_from: ['owner'] }));
    assert.equal(decide(req(), only).code, 'from_not_allowed');
  });

  test('door and face gates (non-owner)', () => {
    assert.equal(decide(req({ door: 'evil.example' })).code, 'door_not_allowed');
    assert.equal(decide(req({ door: null })).code, 'door_required');
    assert.equal(decide(req({ face: 'pip' })).code, 'face_not_allowed');
    assert.equal(decide(req({ face: null })).ok, true);
    assert.equal(decide(req({ from: { kind: 'owner', id: 'cli' }, door: 'anywhere.example', face: 'whatever', project: 'project:anywhere.example' })).ok, true, 'the owner is not gated by doors');
  });

  test('compartments: a door may only wake its OWN project pack', () => {
    assert.equal(decide(req({ project: 'project:b.example' })).code, 'project_not_allowed');
    const shared = entryOf(policy({ allowed_projects: ['project:b.example'] }));
    assert.equal(decide(req({ project: 'project:b.example' }), shared).ok, true);
  });

  test('hourly limit: counts wakes in the last hour, not older ones; the owner is exempt', () => {
    const p = policy({ max_per_hour: 3 });
    const recent = (n, ageMs) => Array.from({ length: n }, (_, i) => ({ id: `${i}`, t: NOW - ageMs }));
    assert.equal(decide(req(), entryOf(p, { wakes: recent(2, 60_000) })).ok, true);
    assert.equal(decide(req(), entryOf(p, { wakes: recent(3, 60_000) })).code, 'rate_limited');
    assert.equal(decide(req(), entryOf(p, { wakes: recent(9, 3_700_000) })).ok, true, 'wakes older than an hour do not count');
    assert.equal(decide(req({ from: { kind: 'owner', id: 'cli' } }), entryOf(p, { wakes: recent(9, 1000) })).ok, true);
    assert.equal(decide(req(), entryOf(policy({ max_per_hour: 0 }))).code, 'rate_limited');
  });

  test('quiet hours: wrap past midnight, local offset, owner exempt', () => {
    const q = { start: '22:00', end: '07:00' };
    const at = (iso) => Date.parse(iso);
    assert.equal(inQuietHours(at('2026-11-28T23:30:00Z'), { ...q, tz_offset_min: 0 }), true);
    assert.equal(inQuietHours(at('2026-11-28T06:59:00Z'), { ...q, tz_offset_min: 0 }), true);
    assert.equal(inQuietHours(at('2026-11-28T07:00:00Z'), { ...q, tz_offset_min: 0 }), false, 'end is exclusive');
    assert.equal(inQuietHours(at('2026-11-28T22:00:00Z'), { ...q, tz_offset_min: 0 }), true, 'start is inclusive');
    assert.equal(inQuietHours(at('2026-11-28T12:00:00Z'), { ...q, tz_offset_min: 0 }), false);
    assert.equal(inQuietHours(at('2026-11-28T16:00:00Z'), { ...q, tz_offset_min: 420 }), true, '16:00Z = 23:00 in UTC+7');
    assert.equal(inQuietHours(at('2026-11-28T12:00:00Z'), { start: '09:00', end: '17:00', tz_offset_min: 0 }), true, 'a same-day window');
    assert.equal(inQuietHours(0, null), false);
    const e = entryOf(policy({ quiet_hours: { start: '03:00', end: '05:00' } }));
    assert.equal(decide(req(), e).code, 'quiet_hours');
    assert.equal(decide(req({ from: { kind: 'owner', id: 'cli' } }), e).ok, true);
    assert.equal(decide(req(), e, Date.parse('2026-11-28T06:00:00Z')).ok, true);
  });

  test('budget: above policy is refused (spec §4); with over_budget "clamp" it is clamped and says so; omitted fields take the policy value', () => {
    const over = req({ budget: { max_turns: 7, max_ms: 60000, max_cost_cents: 50 } });
    assert.equal(decide(over).code, 'budget_above_policy');
    assert.equal(decide(req({ budget: { max_cost_cents: 51 } })).code, 'budget_above_policy');
    const clamp = decide(over, entryOf(policy({ over_budget: 'clamp' })));
    assert.equal(clamp.ok, true);
    assert.equal(clamp.clamped, true);
    assert.equal(clamp.budget.max_turns, 6);
    assert.deepEqual(decide(req({ budget: { max_turns: 2 } })).budget, { max_turns: 2, max_ms: 60000, max_cost_cents: 50 });
    assert.deepEqual(decide(req({ budget: null })).budget, { max_turns: 6, max_ms: 60000, max_cost_cents: 50 });
  });

  test('remote requests: must be signed by a listed key, fresh, and unaltered', () => {
    const base = req({ from: { kind: 'remote', id: 'r1' } });
    assert.equal(decide(base).code, 'signature_required');
    const good = signWakeRequest(base, remote.secretKey);
    assert.equal(decide(good).ok, true);
    assert.equal(decide(signWakeRequest(base, stranger.secretKey)).code, 'key_not_allowed');
    assert.equal(decide({ ...good, door: 'a.example', face: 'aria', hydrate: 'core', project: null }).code, 'bad_signature', 'any change after signing breaks it');
    assert.equal(decide(signWakeRequest(req({ from: { kind: 'remote', id: 'r1' }, ts: '2026-11-28T03:50:00Z' }), remote.secretKey)).code, 'stale_request');
    assert.equal(decide(signWakeRequest(req({ from: { kind: 'remote', id: 'r1' }, ts: '2026-11-28T04:04:00Z' }), remote.secretKey)).ok, true, 'within the 5-minute window');
    // a signed bell request is checked too (a signature that does not verify is never ignored) — and only by a key registered for the bell (RES-3)
    const bellKey = generateOwnerKeys();
    const bellEntry = entryOf(policy({ allowed_from_keys: [remote.publicKey, { key: bellKey.publicKey, kind: 'bell' }] }));
    const signedBell = signWakeRequest(req(), bellKey.secretKey);
    assert.equal(decide(signedBell, bellEntry).ok, true);
    assert.equal(decide({ ...signedBell, id: hex('d', 16) }, bellEntry).code, 'bad_signature');
    assert.equal(decide(signWakeRequest(req(), remote.secretKey), bellEntry).code, 'key_kind_mismatch', 'a remote key cannot sign as the bell');
  });
});
