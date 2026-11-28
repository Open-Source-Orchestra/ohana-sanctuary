// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// Hardening wave (PAʻA review), the wake gates:
//  RES-3 · a signature authenticates a KEY, not the kind the sender CLAIMS: a key registered for remote wakes could sign `kind:"owner"` and skip every gate;
//          an owner request is made in-process and can never arrive as data.
//  RES-6 · a request that arrived while a wake was in flight JOINED it without meeting any gate (a forged request was told "woken");
//  RES-11 · a request id was remembered only when it caused a restore, so a captured signed request could be replayed against an awake agent;
//          `max_per_hour` above 200 meant "no limit" (the registry keeps 200 wakes).
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { closeWorld, makeWorld } from './helpers/world.mjs';
import { cleanupAfterAll } from './helpers/tmp.mjs';
import { signWakeRequest } from '../src/index.mjs';
import { decideWake, normalizePolicy, validateWakeRequest } from '../src/policy.mjs';
import { generateOwnerKeys } from '../../capsule-core/src/index.mjs';

cleanupAfterAll();
const worlds = [];
const world = async (o = {}) => { const w = await makeWorld({ plainKeys: true, ...o }); worlds.push(w); return w; };
after(async () => { for (const w of worlds) await closeWorld(w); });
const settle = (p) => p.then((v) => v, (e) => e);

describe('RES-3 · a signature authenticates a KEY, not the kind the sender claims', () => {
  const partner = generateOwnerKeys();
  // a policy that would refuse every non-owner wake: no hourly wakes at all and quiet hours all day
  const shut = { wake: { allowed_from: ['bell', 'owner', 'remote'], allowed_from_keys: [partner.publicKey], max_per_hour: 0, quiet_hours: { start: '00:00', end: '23:59', tz_offset_min: 0 } } };
  const mint = (w, from, extra = {}) => w.reserve.makeWakeRequest({ agent: 'aria', from, door: 'a.example', face: 'aria', project: 'project:a.example', hydrate: 'project', session: 's', ...extra });

  test('a REMOTE key signing kind "owner" is refused: no wake, no receipt, the gates are not skipped (PAʻA remote-kind.mjs)', async () => {
    const w = await world({ policy: shut });
    await w.reserve.rest('aria');
    const asRemote = await settle(w.reserve.wake(signWakeRequest(mint(w, { kind: 'remote', id: 'partner' }), partner.secretKey)));
    assert.ok(asRemote instanceof Error, 'a signed remote request is gated as intended');
    assert.equal(asRemote.code, 'quiet_hours');
    const asOwner = signWakeRequest(mint(w, { kind: 'owner', id: 'partner' }, { door: null, face: null, project: null, hydrate: 'full' }), partner.secretKey);
    const r = await settle(w.reserve.wake(asOwner));
    assert.ok(r instanceof Error, 'a signed OWNER request must be refused (it was accepted with hydrate "full" and a receipt saying from:"owner")');
    assert.equal(r.code, 'owner_not_signable');
    assert.equal(w.reserve.state('aria'), 'resting', 'nothing woke');
    assert.equal((await w.reserve.receipts('aria')).filter((x) => x.type === 'woke').length, 0, 'and no receipt was written');
  });

  test('a key is bound to ONE kind of request: a remote key cannot pose as the bell or an agent, a bell key cannot pose as remote', () => {
    const bellKey = generateOwnerKeys();
    const agentKey = generateOwnerKeys();
    const pol = normalizePolicy({ wake: { allowed_doors: ['a.example'], allowed_from: ['bell', 'remote', 'agent', 'owner'], allowed_agents: ['pip'], allowed_from_keys: [partner.publicKey, { key: bellKey.publicKey, kind: 'bell' }, { key: agentKey.publicKey, kind: 'agent' }] } });
    const entry = { state: 'resting', faces: ['aria'], policy: pol, wakes: [] };
    const base = { spec: 'ohana-wake/0.1', id: 'a'.repeat(16), ts: '2026-11-28T04:00:00Z', agent: 'aria', door: 'a.example', face: 'aria', session_ref: 'b'.repeat(64), project: 'project:a.example', hydrate: 'project', budget: null, message_ref: null, paid: null };
    const NOW = Date.parse('2026-11-28T04:00:00Z');
    const decide = (kind, id, sk) => decideWake({ req: validateWakeRequest(signWakeRequest({ ...base, from: { kind, id } }, sk)), entry, nowMs: NOW });
    assert.equal(decide('remote', 'p', partner.secretKey).ok, true, 'remote key → remote request');
    assert.equal(decide('bell', 'bell-main', bellKey.secretKey).ok, true, 'bell key → bell request');
    assert.equal(decide('agent', 'pip', agentKey.secretKey).ok, true, 'agent key → agent request');
    for (const [kind, id, sk, role] of [['bell', 'bell-main', partner.secretKey, 'remote'], ['agent', 'pip', partner.secretKey, 'remote'], ['remote', 'p', bellKey.secretKey, 'bell'], ['agent', 'pip', bellKey.secretKey, 'bell'], ['bell', 'bell-main', agentKey.secretKey, 'agent']]) {
      const d = decide(kind, id, sk);
      assert.equal(d.ok, false, `a "${role}" key signing "${kind}" must be refused`);
      assert.equal(d.code, 'key_kind_mismatch');
    }
    for (const sk of [partner.secretKey, bellKey.secretKey, agentKey.secretKey]) assert.equal(decide('owner', 'x', sk).code, 'owner_not_signable', 'no key, of any role, can make an owner request');
  });

  test('the policy: a plain key string still means "remote"; owner is not a role a key can have; one key, one role', () => {
    const k = generateOwnerKeys().publicKey;
    assert.deepEqual(normalizePolicy({ wake: { allowed_from_keys: [k] } }).wake.allowed_from_keys, [{ key: k, kind: 'remote' }]);
    assert.deepEqual(normalizePolicy({ wake: { allowed_from_keys: [{ key: k, kind: 'bell' }] } }).wake.allowed_from_keys, [{ key: k, kind: 'bell' }]);
    // normalising an already-normalised policy changes nothing (the registry stores and re-reads the object form)
    const once = normalizePolicy({ wake: { allowed_from_keys: [k] } });
    assert.deepEqual(normalizePolicy(once).wake.allowed_from_keys, once.wake.allowed_from_keys);
    for (const bad of [[{ key: k, kind: 'owner' }], [{ key: k }], [{ key: k, kind: 'remote', extra: 1 }], [{ key: k, kind: 'bell' }, { key: k, kind: 'remote' }], [{ key: 'short', kind: 'remote' }], [null], [7], 'nope']) {
      assert.throws(() => normalizePolicy({ wake: { allowed_from_keys: bad } }), { code: 'bad_policy' }, JSON.stringify(bad));
    }
    // a repeated entry for the same role is harmless and collapses
    assert.equal(normalizePolicy({ wake: { allowed_from_keys: [k, { key: k, kind: 'remote' }] } }).wake.allowed_from_keys.length, 1);
  });

  test('an owner request is made in this process: the same request as DATA (parsed JSON, a copy) is refused — nothing a transport hands over can be the owner', async () => {
    const w = await world();
    await w.reserve.rest('aria');
    const own = mint(w, { kind: 'owner', id: 'cli' }, { door: null, face: null, project: null, hydrate: 'core' });
    for (const [label, copy] of [['parsed JSON', JSON.parse(JSON.stringify(own))], ['an object spread', { ...own }], ['a structuredClone', structuredClone(own)]]) {
      const r = await settle(w.reserve.wake(copy));
      assert.ok(r instanceof Error, `${label} must be refused`);
      assert.equal(r.code, 'owner_not_in_process', label);
      assert.equal(w.reserve.state('aria'), 'resting', `${label}: nothing woke`);
    }
    const ok = await w.reserve.wake(own);
    assert.equal(ok.receipt.type, 'woke', 'the request this process made is the owner request');
    assert.equal(ok.receipt.wake.from, 'owner');
  });
});

describe('RES-6 · a request meets the gates BEFORE it may join a wake in flight', () => {
  const owner = (w, extra = {}) => w.reserve.makeWakeRequest({ agent: 'aria', from: { kind: 'owner', id: 'cli' }, door: null, face: null, project: null, hydrate: 'full', session: 'lead', ...extra });
  const inFlight = async (w) => { const lead = w.reserve.wake(owner(w)); await new Promise((r) => setImmediate(r)); return lead; };

  test('forged requests that arrive second are refused, each with its own gate\'s code — not returned as a success (PAʻA wake-join.mjs)', async () => {
    const w = await world({ policy: { wake: { allowed_from: ['bell', 'owner'], allowed_doors: ['a.example'] } } });
    await w.reserve.rest('aria');
    const forged = {
      'unsigned remote, kind not allowed': { from: { kind: 'remote', id: 'stranger' }, door: 'evil.example', face: 'nobody', project: null, hydrate: 'core', budget: { max_turns: 9999 } },
      'a door that is not allowed': { door: 'evil.example', face: 'aria', project: 'project:evil.example', hydrate: 'project' },
      'a face that is not hers': { door: 'a.example', face: 'nobody', project: 'project:a.example', hydrate: 'project' },
      'another door\'s pack': { door: 'a.example', face: 'aria', project: 'project:b.example', hydrate: 'project' },
      'a budget above the policy': { door: 'a.example', face: 'aria', project: 'project:a.example', hydrate: 'project', budget: { max_turns: 9999 } },
    };
    const codes = {};
    for (const [name, extra] of Object.entries(forged)) codes[name] = (await settle(w.reserve.wake(w.reserve.makeWakeRequest({ agent: 'aria', ...extra }))))?.code;
    assert.deepEqual(codes, { 'unsigned remote, kind not allowed': 'from_not_allowed', 'a door that is not allowed': 'door_not_allowed', 'a face that is not hers': 'face_not_allowed', 'another door\'s pack': 'project_not_allowed', 'a budget above the policy': 'budget_above_policy' }, 'alone, each is refused');
    // …and while a wake is in flight, exactly the same
    const lead = w.reserve.wake(owner(w));
    await new Promise((r) => setImmediate(r));
    const joined = {};
    for (const [name, extra] of Object.entries(forged)) joined[name] = await settle(w.reserve.wake(w.reserve.makeWakeRequest({ agent: 'aria', ...extra })));
    await lead;
    for (const [name, r] of Object.entries(joined)) {
      assert.ok(r instanceof Error, `${name}: arrived second, was told "${JSON.stringify(Object.keys(r))}" — gates skipped`);
      assert.equal(r.code, codes[name], name);
    }
    assert.equal((await w.reserve.receipts('aria')).filter((x) => x.type === 'woke').length, 1, 'and only the real wake left a receipt');
  });

  test('a request that passes the gates still joins — with its own result: the awake agent, never the leader\'s receipt or restore report', async () => {
    const w = await world({ policy: { wake: { allowed_doors: ['a.example'] } } });
    await w.reserve.rest('aria');
    const lead = w.reserve.wake(w.reserve.makeWakeRequest({ agent: 'aria', door: 'a.example', face: 'aria', project: 'project:a.example', hydrate: 'project', session: 'first' }));
    await new Promise((r) => setImmediate(r));
    const second = await w.reserve.wake(w.reserve.makeWakeRequest({ agent: 'aria', door: 'a.example', face: 'aria', project: 'project:a.example', hydrate: 'project', session: 'second' }));
    const first = await lead;
    assert.equal(second.joined, true);
    assert.equal(second.receipt, null, 'the leader\'s receipt names ITS request, door session and message');
    assert.equal(second.restoreReport, null, 'the leader\'s report lists what was restored');
    assert.ok(second.handle);
    assert.equal(first.receipt.type, 'woke');
    assert.equal(first.joined, undefined);
  });
});

describe('RES-11 · a request id is good once — a join and an awake agent count too — and max_per_hour is a number the registry can honour', () => {
  const partner = generateOwnerKeys();
  const pol = { wake: { allowed_from: ['bell', 'owner', 'remote'], allowed_doors: ['a.example'], allowed_from_keys: [partner.publicKey] } };
  const remoteReq = (w, session = 's') => signWakeRequest(w.reserve.makeWakeRequest({ agent: 'aria', from: { kind: 'remote', id: 'partner' }, door: 'a.example', face: 'aria', project: 'project:a.example', hydrate: 'project', session }), partner.secretKey);

  test('a captured signed request cannot be replayed against an AWAKE agent (it kept it awake and re-granted its budget) (PAʻA wake-gates.mjs)', async () => {
    const w = await world({ policy: pol });
    await w.reserve.rest('aria');
    await w.reserve.wake(w.reserve.makeWakeRequest({ agent: 'aria', door: 'a.example', face: 'aria', project: 'project:a.example', hydrate: 'project' })); // awake
    const signed = remoteReq(w);
    const first = await w.reserve.wake(signed);
    assert.equal(first.already_active, true, 'accepted once, against an awake agent');
    const again = await settle(w.reserve.wake(signed));
    assert.ok(again instanceof Error, 'the same signed request, a minute later');
    assert.equal(again.code, 'replayed_request');
  });

  test('…nor against a wake it joined; and a request refused by a gate may be sent again once the gate lifts (a refusal is not an acceptance)', async () => {
    const w = await world({ policy: pol });
    await w.reserve.rest('aria');
    const lead = w.reserve.wake(w.reserve.makeWakeRequest({ agent: 'aria', door: 'a.example', face: 'aria', project: 'project:a.example', hydrate: 'project', session: 'lead' }));
    await new Promise((r) => setImmediate(r));
    const signed = remoteReq(w, 'joiner');
    assert.equal((await w.reserve.wake(signed)).joined, true);
    await lead;
    assert.equal((await settle(w.reserve.wake(signed))).code, 'replayed_request');
    // refused → not burned
    const tooEarly = w.reserve.makeWakeRequest({ agent: 'aria', from: { kind: 'remote', id: 'partner' }, door: 'a.example', face: 'aria', project: 'project:a.example', hydrate: 'project' });
    const unsigned = await settle(w.reserve.wake(tooEarly));
    assert.equal(unsigned.code, 'signature_required');
    const nowSigned = signWakeRequest(tooEarly, partner.secretKey);
    assert.equal(nowSigned.id, tooEarly.id);
    assert.equal((await w.reserve.wake(nowSigned)).already_active, true, 'the same id, now properly signed, is accepted: the refusal did not use it up');
  });

  test('the ids survive in the registry (not just in memory): a second Reserve over the same folder refuses the replay too', async () => {
    const w = await world({ policy: pol });
    await w.reserve.rest('aria');
    await w.reserve.wake(w.reserve.makeWakeRequest({ agent: 'aria', door: 'a.example', face: 'aria', project: 'project:a.example', hydrate: 'project' }));
    const signed = remoteReq(w);
    await w.reserve.wake(signed);
    const seen = JSON.parse(readFileSync(join(w.dir, 'sanctuary/reserve/registry.json'), 'utf8')).agents.aria.seen;
    assert.ok(seen.some((x) => x.startsWith(`${signed.id}:`)), 'the id is on disk as <id>:<ms>');
    await w.reserve.close();
    const { createReserve, createFsStorage, createLocalRuntime } = await import('../src/index.mjs');
    const { scanForSecrets } = await import('../src/capsule-bridge.mjs');
    const again = createReserve({ dir: w.dir, ownerKeys: w.ownerKeys, refKey: w.refKey, clock: w.clock, tmpDir: w.tmpDir, storage: w.storageRoots.map((root) => createFsStorage({ root })), runtimes: { local: createLocalRuntime({ sandboxRoot: w.sandboxRoot, scan: scanForSecrets, clock: w.clock }) } });
    worlds.push({ reserve: again });
    assert.equal((await settle(again.wake(signed))).code, 'replayed_request');
  });

  test('max_per_hour is at most 200 (the registry remembers 200 wakes): a limit above it is refused at registration, and a stored one is held to 200 — not read as "no limit"', () => {
    assert.throws(() => normalizePolicy({ wake: { max_per_hour: 201 } }), { code: 'bad_policy' });
    assert.equal(normalizePolicy({ wake: { max_per_hour: 200 } }).wake.max_per_hour, 200);
    const NOW = Date.parse('2026-11-28T04:00:00Z');
    const wakes = Array.from({ length: 200 }, (_, i) => ({ id: i.toString(16).padStart(16, '0'), t: NOW - 60_000 - i }));
    const req = validateWakeRequest({ spec: 'ohana-wake/0.1', id: 'a'.repeat(16), ts: '2026-11-28T04:00:00Z', agent: 'aria', from: { kind: 'bell', id: 'bell-main' }, door: 'a.example', face: 'aria', session_ref: 'b'.repeat(64), project: 'project:a.example', hydrate: 'project', budget: null, message_ref: null, paid: null });
    const entryWith = (max) => { const p = normalizePolicy({ wake: { allowed_doors: ['a.example'] } }); p.wake.max_per_hour = max; return { state: 'resting', faces: ['aria'], policy: p, wakes }; };
    assert.equal(decideWake({ req, entry: entryWith(200), nowMs: NOW }).code, 'rate_limited', '200 wakes in the hour with a limit of 200');
    assert.equal(decideWake({ req, entry: entryWith(500), nowMs: NOW }).code, 'rate_limited', 'a policy stored with 500 is held to what the registry can count (it used to mean "no limit")');
    assert.equal(decideWake({ req, entry: entryWith(100_000), nowMs: NOW }).code, 'rate_limited');
  });
});
