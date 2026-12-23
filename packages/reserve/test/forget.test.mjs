// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// FORGET by crypto-shredding (memory in thirds v0.2, spec/thirds-0.2.md §3 · src/forget.mjs · reserve.mjs forget/cancelForget/completeForget/tick · keys.mjs shred keys):
// a forgettable agent's capsules are wrapped for its ONE shred key (never the owner's recovery key) · 2-of-3 shares are refused (needs_all_three) · 3-of-3 → forget_pending,
// state `forgetting`, no wake · ANY one holder cancels during the cooling period → back where it was, nothing lost, the agent wakes again · a replayed request id is refused ·
// before the cooling period → `cooling` · after 30 days tick() completes: the shred key file is gone, the `forgotten` receipt is written and ANCHORED, the agent is `forgotten`
// (no wake, no drill, a fresh Reserve on the same dir agrees) · NOTHING NETWORK-SIDE IS TOUCHED: every side of the fake triangle holds byte-identical ciphertext, no side was
// written or asked to delete (mem adapters have no delete) · and NO KEY the Reserve holds opens the capsule: the owner's recovery key is refused as a wrong key · a
// non-forgettable agent is `not_forgettable` · an awake agent is `not_resting` · the pure shares: malformed, another agent, another request, a stranger's signature, a duplicate role.
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import { chmod, readFile, stat, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { createThirdsStorage, createMemStorage, createCountingStorage, createReserve, verifyReceiptChain } from '../src/index.mjs';
import { FORGET_SPEC, FORGET_ROLES, FORGET_COOLING_DAYS, signForgetShare, checkForgetShare, checkForgetShares, checkCancelShare, coolingUntil, normalizeHolders } from '../src/forget.mjs';
import { agentKeysDir, hasAgentShredKey, SHRED_KID } from '../src/keys.mjs';
import { generateOwnerKeys, realCapsule } from '../src/capsule-bridge.mjs';
import { objectBase, downloadCopy, classify } from '../src/copies.mjs';
import { closeWorld, makeWorld, wakeA } from './helpers/world.mjs';
import { cleanupAfterAll, makeTmp } from './helpers/tmp.mjs';
import { receiptAnchor } from '../../hcs-anchor/src/envelope.mjs';

cleanupAfterAll();
const worlds = [];
after(async () => { for (const w of worlds) await closeWorld(w); });

const mem = (name) => createCountingStorage(createMemStorage({ id: name, name }), { name });
const snapshot = (c) => JSON.stringify([...c.inner._files.entries()].map(([k, v]) => [k, Buffer.from(v).toString('hex')]));
const keys = () => { const o = generateOwnerKeys(); return { publicKey: o.publicKey, secretKey: o.secretKey }; };
const rid = () => randomBytes(16).toString('hex');
const rejects = async (p) => p.then(() => null, (e) => e);
/**
 * a Reserve on a triangle (three mem sides + one mirror) with a FORGETTABLE agent whose holders are G (the agent's key) and W (a witness), and a fake anchor that can be
 * taken down (`anchorCtl.down = true`); `hooks` are the Reserve's failpoints. Shares are signed AT THE WORLD'S CLOCK (the Reserve refuses a share older or younger than 300 s).
 */
async function forgetWorld({ forgettable = true, holders = true, hooks } = {}) {
  const swarm = mem('swarm'); const filecoin = mem('filecoin'); const third = mem('storj'); const disk = mem('disk');
  const thirds = createThirdsStorage({ triangle: { swarm, filecoin, third }, mirrors: [disk] });
  const G = keys(); const W = keys();
  const anchored = [];
  const anchorCtl = { down: false, calls: 0 };
  // the fake runs the REAL envelope builder on every receipt (PAʻA L4-1: forget_pending · forget_cancelled · forgotten must be anchorable for real — a fake that skips it hides a bad_kind); its result has the real shape (a known network, `<s>.<ns>`)
  const anchors = { name: 'fake-anchor', network: 'testnet', topic: '0.0.1', anchor: async (r) => { anchorCtl.calls++; receiptAnchor(r); if (anchorCtl.down) throw Object.assign(new Error('topic unreachable'), { code: 'anchor_down' }); anchored.push(r); return { network: 'testnet', topic: '0.0.1', sequence: anchored.length, consensus_timestamp: `${anchored.length}.000000000` }; } };
  const w = await makeWorld({ plainKeys: true, anchors, hooks, storageOverride: () => [thirds, createMemStorage({ id: 'beside-triangle' })], agent: { ...(forgettable ? { forgettable: true } : {}), ...(holders ? { holders: { agent: G.publicKey, witness: W.publicKey } } : {}) } });
  worlds.push(w);
  const S = w.bundle.owner; // the steward's key IS the owner key
  const at = (ms) => () => new Date(ms).toISOString();
  const shares = (requestId, roles = FORGET_ROLES, action = 'forget', ms = undefined) => roles.map((role) => signForgetShare({ agentRef: w.ref, role, requestId, action, keys: role === 'steward' ? S : role === 'agent' ? G : W, now: at(ms ?? w.clock.now()) }));
  return { w, thirds, sides: [swarm, filecoin, third], disk, G, W, S, anchored, anchorCtl, shares, at };
}
const headBase = (w) => { const e = w.reserve.get('aria'); return objectBase(e.agent_ref, e.head.seq, e.head.capsule_id); };

describe('forget.mjs — the pure shares (3-of-3, one-holder cancel, cooling)', () => {
  test('a share is signed by its holder for one agent, one request and one action; the checks name every refusal; 2-of-3 is needs_all_three with the missing role; duplicates and strangers are refused; a cancel share is any one holder\'s', () => {
    const S = keys(); const G = keys(); const W = keys(); const stranger = keys();
    const holders = { steward: S.publicKey, agent: G.publicKey, witness: W.publicKey };
    const agentRef = 'A'.repeat(22); const id = rid();
    const sS = signForgetShare({ agentRef, role: 'steward', requestId: id, keys: S });
    const sG = signForgetShare({ agentRef, role: 'agent', requestId: id, keys: G });
    const sW = signForgetShare({ agentRef, role: 'witness', requestId: id, keys: W });
    assert.equal(sS.spec, FORGET_SPEC); assert.equal(sS.action, 'forget'); assert.equal(sS.alg, 'ed25519'); assert.equal(sS.signer, S.publicKey);
    assert.deepEqual(checkForgetShares({ shares: [sS, sG, sW], holders, agentRef }), { ok: true, request_id: id, by: ['steward', 'agent', 'witness'] });
    assert.deepEqual(checkForgetShares({ shares: [sS, sG], holders, agentRef }), { ok: false, reason: 'needs_all_three', missing: ['witness'] });
    assert.deepEqual(checkForgetShares({ shares: [sW], holders, agentRef }), { ok: false, reason: 'needs_all_three', missing: ['steward', 'agent'] });
    assert.deepEqual(checkForgetShares({ shares: [], holders, agentRef }), { ok: false, reason: 'shares_missing', missing: ['steward', 'agent', 'witness'] });
    assert.deepEqual(checkForgetShares({ shares: [sS, sG, sG], holders, agentRef }), { ok: false, reason: 'duplicate_role', role: 'agent' }, 'the agent key cannot sign twice');
    // PAʻA TRI-2: one signer under two roles is two humans, not three — even when the holders block names the same key twice (a legacy registry)
    const sGbyS = signForgetShare({ agentRef, role: 'agent', requestId: id, keys: S });
    assert.deepEqual(checkForgetShares({ shares: [sS, sGbyS, sW], holders: { ...holders, agent: S.publicKey }, agentRef }), { ok: false, reason: 'signer_reused', role: 'agent' });
    // PAʻA TRI-1/TRI-12: with the Reserve's clock given, a share is fresh for ±300 s — older or future shares are share_stale; without a clock the pure check does not judge time
    const t = Date.parse('2026-12-21T10:00:00Z');
    const fresh = (role, keysOf, atMs) => signForgetShare({ agentRef, role, requestId: id, keys: keysOf, now: () => new Date(atMs).toISOString() });
    const set = (atMs) => [fresh('steward', S, atMs), fresh('agent', G, atMs), fresh('witness', W, atMs)];
    assert.equal(checkForgetShares({ shares: set(t - 299_000), holders, agentRef, nowMs: t }).ok, true);
    assert.equal(checkForgetShares({ shares: set(t + 299_000), holders, agentRef, nowMs: t }).ok, true);
    assert.deepEqual(checkForgetShares({ shares: set(t - 301_000), holders, agentRef, nowMs: t }), { ok: false, reason: 'share_stale', role: 'steward' });
    assert.deepEqual(checkForgetShares({ shares: set(t + 301_000), holders, agentRef, nowMs: t }), { ok: false, reason: 'share_stale', role: 'steward' });
    assert.equal(checkForgetShares({ shares: set(Date.parse('2020-01-01T00:00:00Z')), holders, agentRef, nowMs: t }).reason, 'share_stale', 'a share set signed once is not good for ever');
    assert.equal(checkForgetShares({ shares: set(Date.parse('2020-01-01T00:00:00Z')), holders, agentRef }).ok, true, 'no clock given: the pure check leaves time to the caller');
    assert.equal(checkCancelShare({ share: fresh('witness', W, t - 400_000), holders, agentRef, requestId: id, nowMs: t }).reason, 'share_for_another_action');
    assert.equal(checkCancelShare({ share: signForgetShare({ agentRef, role: 'witness', requestId: id, action: 'cancel', keys: W, now: () => new Date(t - 400_000).toISOString() }), holders, agentRef, requestId: id, nowMs: t }).reason, 'share_stale');
    assert.equal(checkForgetShares({ shares: [sS, sG, signForgetShare({ agentRef, role: 'witness', requestId: id, keys: stranger })], holders, agentRef }).reason, 'share_not_by_holder');
    assert.equal(checkForgetShares({ shares: [sS, sG, { ...sW, sig: sS.sig }], holders, agentRef }).reason, 'share_signature_invalid');
    assert.equal(checkForgetShares({ shares: [sS, sG, { ...sW, ts: '2027-01-01T00:00:00Z' }], holders, agentRef }).reason, 'share_signature_invalid', 'the time is signed');
    assert.equal(checkForgetShares({ shares: [sS, sG, signForgetShare({ agentRef, role: 'witness', requestId: rid(), keys: W })], holders, agentRef }).reason, 'share_for_another_request');
    assert.equal(checkForgetShares({ shares: [sS, sG, sW], holders, agentRef: 'B'.repeat(22) }).reason, 'share_for_another_agent');
    assert.equal(checkForgetShares({ shares: [sS, sG, sW], holders: { steward: S.publicKey, agent: G.publicKey }, agentRef }).reason, 'holders_missing');
    assert.equal(checkForgetShares({ shares: [sS, sG, 'nope'], holders, agentRef }).reason, 'share_malformed');
    assert.equal(checkForgetShares({ shares: [sS, sG, { ...sW, role: 'provider' }], holders, agentRef }).reason, 'unknown_role');
    assert.equal(checkForgetShare({ share: { ...sW, alg: 'ml-dsa-65' }, holders, agentRef }).reason, 'share_malformed', 'another algorithm is another share shape (the pq lane adds hybrid)');
    const c = signForgetShare({ agentRef, role: 'witness', requestId: id, action: 'cancel', keys: W });
    assert.deepEqual(checkCancelShare({ share: c, holders, agentRef, requestId: id }), { ok: true, role: 'witness' });
    assert.equal(checkCancelShare({ share: sW, holders, agentRef, requestId: id }).reason, 'share_for_another_action', 'a forget share is not a cancel');
    assert.equal(checkForgetShares({ shares: [sS, sG, c], holders, agentRef }).reason, 'share_for_another_action');
    assert.throws(() => signForgetShare({ agentRef, role: 'owner', requestId: id, keys: S }), { code: 'bad_keys' });
    assert.throws(() => signForgetShare({ agentRef, role: 'steward', requestId: 'short', keys: S }), { code: 'bad_keys' });
    assert.throws(() => signForgetShare({ agentRef: 'x', role: 'steward', requestId: id, keys: S }), { code: 'bad_keys' });
    assert.throws(() => signForgetShare({ agentRef, role: 'steward', requestId: id, action: 'delete', keys: S }), { code: 'bad_keys' });
  });
  test('the cooling period: 30 days by default, ISO seconds; holders are two different Ed25519 keys (the steward is always the owner key)', () => {
    assert.equal(FORGET_COOLING_DAYS, 30);
    assert.equal(coolingUntil(Date.parse('2026-12-21T08:00:00Z')), '2027-01-20T08:00:00Z');
    assert.equal(coolingUntil(Date.parse('2026-12-21T08:00:00Z'), 0), '2026-12-21T08:00:00Z');
    assert.throws(() => coolingUntil(NaN), { code: 'bad_config' }); assert.throws(() => coolingUntil(0, 5000), { code: 'bad_config' });
    const a = keys(); const b = keys();
    assert.deepEqual(normalizeHolders({ agent: a.publicKey, witness: b.publicKey }), { agent: a.publicKey, witness: b.publicKey });
    assert.equal(normalizeHolders(undefined), null);
    assert.throws(() => normalizeHolders({ agent: a.publicKey, witness: a.publicKey }), { code: 'bad_agent', message: /two different keys/ });
    // PAʻA TRI-2: neither holder may be the steward's own key (the Reserve always passes the owner public key)
    const steward = keys().publicKey;
    assert.deepEqual(normalizeHolders({ agent: a.publicKey, witness: b.publicKey }, { steward }), { agent: a.publicKey, witness: b.publicKey });
    assert.throws(() => normalizeHolders({ agent: steward, witness: b.publicKey }, { steward }), { code: 'holder_is_owner', message: /one key cannot hold two of the three/ });
    assert.throws(() => normalizeHolders({ agent: a.publicKey, witness: steward }, { steward }), { code: 'holder_is_owner' });
    assert.throws(() => normalizeHolders({ agent: a.publicKey, witness: b.publicKey }, { steward: 'not-a-key' }), { code: 'bad_keys' });
    assert.throws(() => normalizeHolders({ agent: a.publicKey, witness: b.publicKey, steward: a.publicKey }), { code: 'bad_agent', message: /always the owner key/ });
    assert.throws(() => normalizeHolders({ agent: 'x', witness: b.publicKey }), { code: 'bad_agent' });
  });
});

describe('the Reserve — forgetting an agent on the triangle', () => {
  test('a forgettable agent rests wrapped for its ONE shred key (not the owner\'s recovery key): the capsule header names the shred kid only; the vault holds the key file; the agent wakes and rests as always', async () => {
    const { w, sides } = await forgetWorld();
    assert.equal(w.reserve.get('aria').shred_key.kid, SHRED_KID); assert.match(w.reserve.get('aria').shred_key.publicKey, /^[A-Za-z0-9_-]{43}$/);
    assert.equal(await hasAgentShredKey(w.dir, 'aria'), true);
    assert.equal(((await stat(join(agentKeysDir(w.dir), 'aria.x25519.pkcs8'))).mode & 0o777), 0o600);
    await w.reserve.rest('aria');
    const base = headBase(w);
    const header = JSON.parse((await sides[0].get(`${base}/capsule.json`)).toString('utf8'));
    assert.deepEqual(header.wrapped_keys.map((k) => [k.kid, k.type]), [[SHRED_KID, 'x25519']], 'one recipient: the agent\'s shred key');
    const out = await w.reserve.wake(wakeA(w, { session: 's-1' }));
    assert.equal(out.receipt.wake.hydrate, 'project');
    await w.reserve.rest('aria');
    assert.equal(w.reserve.state('aria'), 'resting');
  });

  test('2-of-3 is refused (needs_all_three, missing named; no receipt, state unchanged); an awake agent is not_resting; a non-forgettable agent is not_forgettable; missing holders are holders_missing', async () => {
    const { w, shares } = await forgetWorld();
    const e0 = await rejects(w.reserve.forget('aria', { shares: shares(rid()) }));
    assert.equal(e0.code, 'not_resting');
    await w.reserve.rest('aria');
    const n = (await w.reserve.receipts('aria')).length;
    const two = await rejects(w.reserve.forget('aria', { shares: shares(rid(), ['steward', 'agent']) }));
    assert.equal(two.code, 'forget_refused'); assert.equal(two.details.reason, 'needs_all_three'); assert.deepEqual(two.details.missing, ['witness']);
    assert.equal((await rejects(w.reserve.forget('aria', { shares: shares(rid(), ['steward', 'witness']) }))).details.missing[0], 'agent');
    assert.equal((await rejects(w.reserve.forget('aria', { shares: [] }))).details.reason, 'shares_missing');
    assert.equal(w.reserve.state('aria'), 'resting'); assert.equal((await w.reserve.receipts('aria')).length, n, 'a refused forget writes no receipt');
    const plain = await forgetWorld({ forgettable: false });
    await plain.w.reserve.rest('aria');
    const e1 = await rejects(plain.w.reserve.forget('aria', { shares: plain.shares(rid()) }));
    assert.equal(e1.code, 'not_forgettable'); assert.match(e1.message, /recovery key/);
    const noHolders = await forgetWorld({ holders: false });
    await noHolders.w.reserve.rest('aria');
    assert.equal((await rejects(noHolders.w.reserve.forget('aria', { shares: noHolders.shares(rid()) }))).code, 'holders_missing');
  });

  test('3-of-3 → forget_pending (anchored), state forgetting, no wake (agent_forgetting), no failover; before the cooling period completeForget is `cooling`; ANY ONE holder cancels → forget_cancelled, back to resting, the agent wakes again, nothing lost; the same request id cannot be replayed', async () => {
    const { w, shares, anchored, sides, disk } = await forgetWorld();
    await w.reserve.rest('aria');
    const before = sides.map(snapshot);
    const id = rid();
    const r = await w.reserve.forget('aria', { shares: shares(id) });
    assert.equal(r.type, 'forget_pending'); assert.equal(r.detail.request_id, id); assert.deepEqual(r.detail.by, ['steward', 'agent', 'witness']); assert.equal(r.detail.cooling_days, 30);
    assert.equal(r.detail.holders.steward, w.bundle.owner.publicKey);
    assert.equal(w.reserve.state('aria'), 'forgetting'); assert.equal(w.reserve.get('aria').forget.cooling_until, r.detail.cooling_until);
    assert.equal(anchored.at(-1).id, r.id, 'the pending receipt was anchored');
    assert.equal((await rejects(w.reserve.wake(wakeA(w, { session: 's-2' })))).code, 'agent_forgetting');
    assert.equal((await rejects(w.reserve.failover('aria', { toRuntime: 'local' }))).code, 'not_failoverable');
    assert.equal((await rejects(w.reserve.completeForget('aria'))).code, 'cooling');
    w.clock.advance(10 * 86_400_000);
    assert.equal((await rejects(w.reserve.completeForget('aria'))).code, 'cooling', 'ten days is not thirty');
    assert.deepEqual(await w.reserve.tick(), [], 'tick does not complete it early');
    // the agent's own key cancels (one holder is enough)
    const cancel = signForgetShare({ agentRef: w.ref, role: 'agent', requestId: id, action: 'cancel', keys: (await forgetWorldKeys(w)).G, now: () => new Date(w.clock.now()).toISOString() });
    assert.equal((await rejects(w.reserve.cancelForget('aria', { share: cancel }))).code, 'cancel_refused', 'a key that is not a holder cannot cancel');
    const c = await w.reserve.cancelForget('aria', { share: shares(id, ['witness'], 'cancel')[0] });
    assert.equal(c.type, 'forget_cancelled'); assert.equal(c.detail.cancelled_by, 'witness'); assert.equal(c.detail.nothing_lost, true); assert.equal(c.detail.back_to, 'resting');
    assert.equal(w.reserve.state('aria'), 'resting'); assert.equal(w.reserve.get('aria').forget, undefined);
    assert.deepEqual(sides.map(snapshot), before, 'nothing changed on any side');
    assert.equal(await hasAgentShredKey(w.dir, 'aria'), true, 'the key is still there');
    const out = await w.reserve.wake(wakeA(w, { session: 's-3' }));
    assert.equal(out.receipt.type, 'woke');
    await w.reserve.rest('aria');
    assert.equal((await rejects(w.reserve.forget('aria', { shares: shares(id) }))).code, 'replayed_request');
    assert.equal((await rejects(w.reserve.cancelForget('aria', { share: shares(id, ['witness'], 'cancel')[0] }))).code, 'not_forgetting');
    void disk;
  });

  test('after 30 days tick() COMPLETES the forget: `forgotten` receipt (anchored, honest words), state forgotten, the shred key file is gone, no wake / drill / failover / forget again, a fresh Reserve on the same dir agrees — and the triangle is byte-identical: no side written, the ciphertext still there, and the owner\'s recovery key does NOT open it', async () => {
    const { w, shares, anchored, sides, disk, thirds } = await forgetWorld();
    await w.reserve.rest('aria');
    const base = headBase(w);
    const before = sides.map(snapshot); const puts = sides.map((s) => s.puts().length);
    const id = rid();
    await w.reserve.forget('aria', { shares: shares(id) });
    w.clock.advance(FORGET_COOLING_DAYS * 86_400_000 + 1000);
    const ticked = await w.reserve.tick();
    assert.equal(ticked.length, 1); assert.equal(ticked[0].type, 'forgotten');
    const r = ticked[0];
    assert.equal(r.detail.request_id, id); assert.deepEqual(r.detail.by, ['steward', 'agent', 'witness']);
    assert.match(r.detail.networks, /unreadable by anyone, including us/); assert.match(r.detail.key.wraps_destroyed, /unlinked/);
    assert.equal(r.detail.copies[0].triangle, 'untouched'); assert.equal(r.detail.copies[0].mirrors[0].mirror, 'disk'); assert.ok(r.detail.copies[0].mirrors[0].objects >= 4);
    assert.equal(r.detail.copies[1].kind, 'mem'); assert.ok(r.detail.copies[1].objects >= 4); assert.match(r.detail.copies[1].note, /wipe it by hand/);
    assert.equal(anchored.at(-1).id, r.id, 'the forgotten receipt was anchored');
    assert.equal(w.reserve.get('aria').anchor.state, 'anchored');
    assert.equal(w.reserve.state('aria'), 'forgotten'); assert.equal(w.reserve.get('aria').shred_key.publicKey, undefined); assert.equal(w.reserve.get('aria').forgotten.request_id, id);
    // two phases (PAʻA TRI-3/TRI-7): the receipt says the destruction was owed at the moment it was signed; the registry says it was then done, by tick
    assert.equal(r.detail.key.destruction, 'pending'); assert.equal(r.detail.completed_by, 'tick'); assert.equal(r.detail.key.kid, SHRED_KID);
    assert.equal(w.reserve.get('aria').forgotten.completed_by, 'tick'); assert.equal(w.reserve.get('aria').forgotten.key_destruction, 'destroyed'); assert.match(w.reserve.get('aria').shred_key.destroyed_at, /^\d{4}-\d\d-\d\dT/);
    assert.equal(await hasAgentShredKey(w.dir, 'aria'), false, 'the vault file is gone');
    assert.deepEqual(await w.reserve.tick(), [], 'a second tick has nothing left to finish'); assert.equal(await hasAgentShredKey(w.dir, 'aria'), false);
    assert.deepEqual(sides.map(snapshot), before, 'every side of the triangle holds byte-identical ciphertext');
    assert.deepEqual(sides.map((s) => s.puts().length), puts, 'no side was written');
    for (const s of [...sides, disk]) for (const verb of ['delete', 'remove', 'unlink', 'rm']) assert.equal(s.inner[verb], undefined, `${s.name} has no ${verb}`);
    assert.equal((await rejects(w.reserve.wake(wakeA(w, { session: 's-4' })))).code, 'agent_forgotten');
    assert.equal((await rejects(w.reserve.drill('aria'))).code, 'not_drillable');
    assert.equal((await rejects(w.reserve.drill('aria', { kind: 'ciphertext' }))).code, 'not_drillable');
    assert.equal((await rejects(w.reserve.forget('aria', { shares: shares(rid()) }))).code, 'not_resting');
    assert.equal((await rejects(w.reserve.retire('aria', { approval: { by: 'owner' } }))).code, 'illegal_transition');
    assert.equal(w.reserve.publicView().agents.find((a) => a.name === 'Aria').state, 'forgotten');
    const chain = verifyReceiptChain(await w.reserve.receipts('aria'), { ownerPub: w.bundle.owner.publicKey, agentRef: w.reserve.get('aria').agent_ref, head: w.reserve.get('aria').receipt_head });
    assert.equal(chain.ok, true, JSON.stringify(chain.errors));
    assert.deepEqual((await w.reserve.receipts('aria')).map((x) => x.type), ['rested', 'forget_pending', 'forgotten']);
    // the ciphertext is still readable as bytes through the triangle — and NO key the Reserve holds opens it
    const got = await thirds.get(`${base}/capsule.json`);
    assert.ok(got && got.length > 0, 'the sealed header is still on the triangle');
    const dir = await makeTmp('forgotten-copy-');
    const rels = (await thirds.list(base)).map((p) => p.slice(base.length + 1));
    const dl = await downloadCopy({ adapter: thirds, base, rels, destDir: dir });
    assert.equal(dl.ok, true);
    const shallow = await realCapsule.verifyCapsule({ dir, expectedOwnerPub: w.bundle.owner.publicKey });
    assert.equal(shallow.ok, true, 'the signed header still verifies: the bytes are intact, only the key is gone');
    const deep = await realCapsule.verifyCapsule({ dir, expectedOwnerPub: w.bundle.owner.publicKey, deep: { recipient: { type: 'x25519', secretKey: w.bundle.recovery.secretKey } } });
    assert.equal(deep.ok, false); assert.equal(classify(deep.errors[0].class), 'wrong_key', 'the owner\'s recovery key never wrapped this capsule: ' + deep.errors[0].class);
    // a fresh Reserve on the same directory: forgotten stays forgotten, and its openers are gone
    const r2 = createReserve({ dir: w.dir, ownerKeys: w.ownerKeys, refKey: w.refKey, storage: w.storage, runtimes: w.runtimes, clock: w.clock, tmpDir: w.tmpDir });
    assert.equal(r2.state('aria'), 'forgotten');
    assert.equal((await rejects(r2.wake(r2.makeWakeRequest({ agent: 'aria', door: 'a.example', face: 'aria', project: 'project:a.example', hydrate: 'project', session: 'x' })))).code, 'agent_forgotten');
  });

  test('completeForget() by the owner\'s hand after the cooling period (not only tick); a forget from `cold` goes back to cold on cancel; the registry refuses a malformed holders block at register', async () => {
    const { w, shares } = await forgetWorld();
    await w.reserve.rest('aria');
    await w.reserve.cool('aria');
    assert.equal(w.reserve.state('aria'), 'cold');
    const id = rid();
    await w.reserve.forget('aria', { shares: shares(id) });
    assert.equal(w.reserve.get('aria').forget.from, 'cold');
    const c = await w.reserve.cancelForget('aria', { share: shares(id, ['steward'], 'cancel')[0] });
    assert.equal(c.detail.back_to, 'cold'); assert.equal(w.reserve.state('aria'), 'cold');
    const id2 = rid();
    await w.reserve.forget('aria', { shares: shares(id2) });
    w.clock.advance(31 * 86_400_000);
    const done = await w.reserve.completeForget('aria');
    assert.equal(done.type, 'forgotten'); assert.equal(w.reserve.state('aria'), 'forgotten'); assert.equal(done.detail.completed_by, 'owner'); assert.equal(w.reserve.get('aria').forgotten.completed_by, 'owner');
    assert.equal(await hasAgentShredKey(w.dir, 'aria'), false, 'the owner\'s completion destroys the key in the same call (phase 2 right after phase 1)');
    assert.equal((await rejects(w.reserve.completeForget('aria'))).code, 'not_forgetting');
    const a = keys();
    await assert.rejects(() => w.reserve.register({ slug: 'pip', name: 'Pip', srcDir: w.packDir, holders: { agent: a.publicKey, witness: a.publicKey } }), { code: 'bad_agent' });
    // PAʻA TRI-2: the owner's own key as a holder is refused at register (two keys would complete a "3-of-3")
    await assert.rejects(() => w.reserve.register({ slug: 'pip', name: 'Pip', srcDir: w.packDir, forgettable: true, holders: { agent: w.bundle.owner.publicKey, witness: a.publicKey } }), { code: 'holder_is_owner' });
    await assert.rejects(() => w.reserve.register({ slug: 'pip', name: 'Pip', srcDir: w.packDir, forgettable: true, holders: { agent: a.publicKey, witness: w.bundle.owner.publicKey } }), { code: 'holder_is_owner' });
    assert.throws(() => w.reserve.get('pip'), { code: 'unknown_agent' }, 'nothing was registered'); assert.equal(await hasAgentShredKey(w.dir, 'pip'), false, 'no key was made for it');
    await assert.rejects(() => w.reserve.register({ slug: 'pip', name: 'Pip', srcDir: w.packDir, forgettable: 'yes' }), { code: 'bad_agent' });
    await assert.rejects(() => w.reserve.register({ slug: 'pip', name: 'Pip', state: 'resting', head: { capsule_id: 'a'.repeat(64), seq: 1 }, forgettable: true }), { code: 'bad_agent', message: /adopted/ });
  });
});

describe('the Reserve — the PAʻA fixes of 21 Dec 2026 (TRI-1 the clock · TRI-3/TRI-7 two phases · TRI-4 no stuck waking)', () => {
  test('TRI-1 · the cooling clock is the Reserve\'s: a caller\'s `now` neither fast-forwards completeForget nor back-dates forget; shares older or younger than 300 s are share_stale (replay of an old set impossible); the cancel share is held to the same freshness', async () => {
    const { w, shares, at, W } = await forgetWorld();
    await w.reserve.rest('aria');
    const t0 = w.clock.now(); const DAY = 86_400_000;
    // stale and future shares at the door
    const old = await rejects(w.reserve.forget('aria', { shares: shares(rid(), FORGET_ROLES, 'forget', t0 - 301_000) }));
    assert.equal(old.code, 'forget_refused'); assert.equal(old.details.reason, 'share_stale');
    const future = await rejects(w.reserve.forget('aria', { shares: shares(rid(), FORGET_ROLES, 'forget', t0 + 301_000) }));
    assert.equal(future.details.reason, 'share_stale');
    assert.equal((await rejects(w.reserve.forget('aria', { shares: shares(rid(), FORGET_ROLES, 'forget', Date.parse('2020-01-01T00:00:00Z')) }))).details.reason, 'share_stale', 'PAʻA R1c: 2020 is not now');
    assert.equal(w.reserve.state('aria'), 'resting');
    // PAʻA R1b: a back-dated request — the caller's `now` is ignored (it is not part of the signature), the cooling period is 30 days from the Reserve's clock
    const id = rid();
    const r = await w.reserve.forget('aria', { shares: shares(id), now: t0 - 31 * DAY });
    assert.equal(r.type, 'forget_pending'); assert.equal(Date.parse(r.detail.cooling_until), t0 + 30 * DAY, 'the cooling period runs from the Reserve\'s clock, not the caller\'s');
    assert.equal(w.reserve.get('aria').forget.requested_at, new Date(t0).toISOString().replace(/\.\d{3}Z$/, 'Z'));
    // PAʻA R1a: a fast-forwarded completion — the caller's `now` is ignored
    assert.equal((await rejects(w.reserve.completeForget('aria', { now: t0 + 31 * DAY }))).code, 'cooling');
    assert.equal((await rejects(w.reserve.completeForget('aria', { now: '2099-01-01T00:00:00Z' }))).code, 'cooling');
    assert.deepEqual(await w.reserve.tick(t0 + 31 * DAY), [], 'tick\'s `now` drives the idle timer only — never the cooling clock');
    assert.equal(w.reserve.state('aria'), 'forgetting'); assert.equal(await hasAgentShredKey(w.dir, 'aria'), true);
    // the cancel share is held to the same freshness; a fresh one by the witness cancels
    const staleCancel = signForgetShare({ agentRef: w.ref, role: 'witness', requestId: id, action: 'cancel', keys: W, now: at(t0 - 400_000) });
    const sc = await rejects(w.reserve.cancelForget('aria', { share: staleCancel }));
    assert.equal(sc.code, 'cancel_refused'); assert.equal(sc.details.reason, 'share_stale');
    w.clock.advance(5 * DAY);
    const c = await w.reserve.cancelForget('aria', { share: shares(id, ['witness'], 'cancel')[0] });
    assert.equal(c.type, 'forget_cancelled'); assert.equal(w.reserve.state('aria'), 'resting');
    // the registry remembers the request id (the belt under the freshness rule): a replay is replayed_request even with fresh-looking shares re-signed now
    assert.equal((await rejects(w.reserve.forget('aria', { shares: shares(id) }))).code, 'replayed_request');
  });

  test('TRI-3/TRI-7 · two phases: the `forgotten` receipt is committed (and anchored) BEFORE the key is destroyed; a crash between the phases leaves state forgotten + destruction pending (no wake, no cancel, no half-living agent) and the next tick() destroys the key; nothing is written twice', async () => {
    let armed = false; let hits = 0;
    const hooks = { at: async (name) => { if (name === 'forget:committed' && armed) { armed = false; hits++; throw new Error('simulated crash between the phases'); } } };
    const { w, shares, anchored, sides } = await forgetWorld({ hooks });
    await w.reserve.rest('aria');
    const before = sides.map(snapshot);
    const id = rid();
    await w.reserve.forget('aria', { shares: shares(id) });
    w.clock.advance(31 * 86_400_000);
    armed = true;
    const crashed = await rejects(w.reserve.completeForget('aria'));
    assert.match(crashed.message, /simulated crash/); assert.equal(hits, 1);
    const e1 = w.reserve.get('aria');
    assert.equal(e1.state, 'forgotten', 'phase 1 stood'); assert.equal(e1.shred_key.destruction, 'pending'); assert.equal(e1.forgotten.key_destruction, 'pending'); assert.equal(e1.shred_key.publicKey, undefined);
    assert.equal(await hasAgentShredKey(w.dir, 'aria'), true, 'phase 2 did not run: the key file is still in the vault');
    const receipts1 = await w.reserve.receipts('aria');
    assert.deepEqual(receipts1.map((x) => x.type), ['rested', 'forget_pending', 'forgotten']); assert.equal(anchored.at(-1).id, receipts1.at(-1).id, 'the forgotten receipt was anchored before the crash');
    assert.equal(receipts1.at(-1).detail.key.destruction, 'pending');
    // a forgotten agent with its key still on disk is STILL forgotten: no wake, no cancel, no drill
    assert.equal((await rejects(w.reserve.wake(wakeA(w, { session: 's-crash' })))).code, 'agent_forgotten');
    assert.equal((await rejects(w.reserve.cancelForget('aria', { share: shares(id, ['witness'], 'cancel')[0] }))).code, 'not_forgetting');
    assert.equal((await rejects(w.reserve.drill('aria'))).code, 'not_drillable');
    // the next tick finishes phase 2: the key is destroyed, the registry says so, no new receipt (the record was already made)
    assert.deepEqual(await w.reserve.tick(), []);
    const e2 = w.reserve.get('aria');
    assert.equal(await hasAgentShredKey(w.dir, 'aria'), false, 'tick destroyed the key'); assert.equal(e2.shred_key.destruction, undefined); assert.match(e2.shred_key.destroyed_at, /^\d{4}-/); assert.equal(e2.forgotten.key_destruction, 'destroyed');
    assert.equal((await w.reserve.receipts('aria')).length, 3, 'no second receipt: the act completes the record, it does not make a new one');
    assert.deepEqual(sides.map(snapshot), before, 'no side of the triangle changed');
    const log = await readFile(join(w.dir, 'sanctuary', 'reserve', 'log', 'reserve.log.jsonl'), 'utf8');
    assert.match(log, /"event":"key_destroyed"/);
    assert.deepEqual(await w.reserve.tick(), [], 'and then nothing is left to do');
    // a fresh Reserve on the directory agrees and has nothing to finish either
    const r2 = createReserve({ dir: w.dir, ownerKeys: w.ownerKeys, refKey: w.refKey, storage: w.storage, runtimes: w.runtimes, clock: w.clock, tmpDir: w.tmpDir });
    assert.equal(r2.state('aria'), 'forgotten'); assert.deepEqual(await r2.tick(), []); assert.equal(await hasAgentShredKey(w.dir, 'aria'), false);
  });

  test('TRI-7 · the anchor is evidence, not a gate: with the anchor DOWN completeForget still commits the receipt (anchor failed, recorded) and destroys the key; when the anchor is back, tick() re-anchors the `forgotten` receipt — the proof is never given up', async () => {
    const { w, shares, anchored, anchorCtl } = await forgetWorld();
    await w.reserve.rest('aria');
    const id = rid();
    await w.reserve.forget('aria', { shares: shares(id) });
    w.clock.advance(31 * 86_400_000);
    anchorCtl.down = true;
    const r = await w.reserve.completeForget('aria');
    assert.equal(r.type, 'forgotten'); assert.equal(w.reserve.state('aria'), 'forgotten');
    const e1 = w.reserve.get('aria');
    assert.equal(e1.anchor.state, 'failed'); assert.equal(e1.anchor.error, 'anchor_down'); assert.equal(e1.anchor.receipt_id, r.id);
    assert.equal(await hasAgentShredKey(w.dir, 'aria'), false, 'destruction did not wait for the anchor (the cooling period was the human\'s window; the anchor is retried)');
    assert.notEqual(anchored.at(-1)?.id, r.id);
    assert.deepEqual(await w.reserve.tick(), [], 'still down: the retry fails quietly'); assert.equal(w.reserve.get('aria').anchor.state, 'failed');
    anchorCtl.down = false;
    assert.deepEqual(await w.reserve.tick(), []);
    const e2 = w.reserve.get('aria');
    assert.equal(e2.anchor.state, 'anchored'); assert.equal(e2.anchor.receipt_id, r.id); assert.equal(anchored.at(-1).id, r.id, 'the forgotten receipt reached the anchor on the retry');
    const calls = anchorCtl.calls;
    await w.reserve.tick();
    assert.equal(anchorCtl.calls, calls, 'anchored once: no further retries');
  });

  test('TRI-3 · a key that is GONE while forgetting cannot be cancelled back to life: cancelForget is key_gone (state stays forgetting, no receipt); the forget can only complete — and the receipt says the file was already gone', async () => {
    const { w, shares } = await forgetWorld();
    await w.reserve.rest('aria');
    const id = rid();
    await w.reserve.forget('aria', { shares: shares(id) });
    await unlink(join(agentKeysDir(w.dir), 'aria.x25519.pkcs8')); // the loss: a crash of an older build, a disk, a hand
    const n = (await w.reserve.receipts('aria')).length;
    const c = await rejects(w.reserve.cancelForget('aria', { share: shares(id, ['witness'], 'cancel')[0] }));
    assert.equal(c.code, 'key_gone'); assert.equal(w.reserve.state('aria'), 'forgetting'); assert.equal((await w.reserve.receipts('aria')).length, n);
    assert.equal((await rejects(w.reserve.wake(wakeA(w, { session: 's-gone' })))).code, 'agent_forgetting');
    w.clock.advance(31 * 86_400_000);
    const done = await w.reserve.completeForget('aria');
    assert.equal(done.type, 'forgotten'); assert.match(done.detail.key.wraps_destroyed, /already gone/); assert.equal(w.reserve.state('aria'), 'forgotten');
    assert.equal(w.reserve.get('aria').forgotten.key_destruction, 'destroyed');
  });

  test('TRI-4 · a resting forgettable agent whose shred key file is gone or loose wakes into `no_shred_key` and stays RESTING — never a stuck `waking`; the cached key does not outlive its file; a fresh Reserve says the same', async () => {
    const { w } = await forgetWorld();
    await w.reserve.rest('aria');
    const out = await w.reserve.wake(wakeA(w, { session: 's-1' }));
    assert.equal(out.receipt.type, 'woke', 'the key was loaded (and cached) by this wake');
    await w.reserve.rest('aria');
    const keyFile = join(agentKeysDir(w.dir), 'aria.x25519.pkcs8');
    const saved = await readFile(keyFile);
    await unlink(keyFile);
    const e = await rejects(w.reserve.wake(wakeA(w, { session: 's-2' })));
    assert.equal(e.code, 'no_shred_key', 'the honest word, not key_missing'); assert.equal(w.reserve.state('aria'), 'resting', 'not stuck in waking'); assert.equal(w.reserve.get('aria').waking, undefined);
    assert.equal((await rejects(w.reserve.drill('aria'))).code, 'no_shred_key'); assert.equal(w.reserve.state('aria'), 'resting');
    const r2 = createReserve({ dir: w.dir, ownerKeys: w.ownerKeys, refKey: w.refKey, storage: w.storage, runtimes: w.runtimes, clock: w.clock, tmpDir: w.tmpDir });
    assert.equal((await rejects(r2.wake(r2.makeWakeRequest({ agent: 'aria', door: 'a.example', face: 'aria', project: 'project:a.example', hydrate: 'project', session: 'x' })))).code, 'no_shred_key');
    assert.equal(r2.state('aria'), 'resting');
    // a loose mode is key_perms, and no stuck waking either
    await writeFile(keyFile, saved, { mode: 0o644 });
    const loose = await rejects(w.reserve.wake(wakeA(w, { session: 's-3' })));
    assert.equal(loose.code, 'key_perms'); assert.equal(w.reserve.state('aria'), 'resting');
    await chmod(keyFile, 0o600);
    const again = await w.reserve.wake(wakeA(w, { session: 's-4' }));
    assert.equal(again.receipt.type, 'woke', 'the key back in place: the agent wakes');
  });
});

/** the keys of a world's agent holder for a NON-holder cancel attempt: a fresh key that is nobody's */
async function forgetWorldKeys() { return { G: keys() }; }
