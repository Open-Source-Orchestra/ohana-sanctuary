// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// The ROLES of memory in thirds v0.2 (spec/thirds-0.2.md · src/adapters/storage-thirds.mjs over thirds-roles.mjs) on the composite itself: the TRIANGLE
// (swarm · filecoin · third) votes, the MIRRORS (the owner's own places) never — every write, read first, repaired from the triangle, never the reverse; mirrors may be
// dropped or added with no effect on any verdict; write states COMPLETE · PENDING_COMPLETE (pending() + completePending(), the Reserve tick finishing it) · put_failed;
// the legacy { thirds: { home } } form still works and says so in describe(); PUBLIC MEANS NO TAKEDOWN: a public consent (swarm, or a public-network cloud provider)
// without no_takedown_ack is refused `no_takedown_ack`.
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { createThirdsStorage, THIRDS_SPEC, LEGACY_SPEC, TRIANGLE_ORDER, WRITE_STATES } from '../src/adapters/storage-thirds.mjs';
import { createMemStorage, createCountingStorage, createFsStorage } from '../src/index.mjs';
import { signConsent, checkConsent } from '../src/adapters/storage-swarm.mjs';
import { signCloudConsent, checkCloudConsent } from '../src/adapters/storage-object.mjs';
import { generateOwnerKeys } from '../src/capsule-bridge.mjs';
import { ReserveError, sha256Hex } from '../src/util.mjs';
import { objectBase } from '../src/copies.mjs';
import { closeWorld, makeWorld, wakeA } from './helpers/world.mjs';
import { cleanupAfterAll, makeTmp } from './helpers/tmp.mjs';

cleanupAfterAll();
const worlds = [];
after(async () => { for (const w of worlds) await closeWorld(w); });

const P = 'capsules/agent-x/1-cap/capsule.json';
const HELLO = Buffer.from('{"capsule":"hello, triangle"}');
const hex = (b) => sha256Hex(b);
const mem = (name, id = name) => createCountingStorage(createMemStorage({ id, name }), { name });
const files = (c) => c.inner._files;
const snapshot = (c) => JSON.stringify([...files(c).entries()].map(([k, v]) => [k, Buffer.from(v).toString('hex')]));
const corrupt = (c, path = P, text = 'evil') => files(c).set(path, Buffer.from(text));
const drop = (c, path = P) => { const m = files(c); const keep = [...m.entries()].filter(([k]) => k !== path); m.clear(); for (const [k, v] of keep) m.set(k, v); };
function down(inner, ops) { const self = { ...inner }; for (const op of ops) self[op] = async () => { throw new ReserveError('offline', `${inner.name} is unreachable`); }; return self; }
const rejects = async (p) => p.then(() => null, (e) => e);
/** the triangle: swarm · filecoin · third, two mirrors (a disk and a drive) */
function triangle({ mirrors = 2, pending, anchored } = {}) {
  const swarm = mem('swarm'); const filecoin = mem('filecoin'); const third = mem('storj');
  const disk = mem('disk'); const drive = mem('drive');
  const M = [disk, drive].slice(0, mirrors);
  const t = createThirdsStorage({ triangle: { third, swarm, filecoin }, mirrors: M, ...(pending ? { pending } : {}), ...(anchored ? { anchored } : {}) });
  return { t, swarm, filecoin, third, disk, drive, sides: [swarm, filecoin, third], mirrors: M };
}
const verdicts = async (t, prefix = 'capsules') => (await t.verify(prefix)).objects.map((o) => [o.path, o.verdict, o.canonical, o.by]);

describe('thirds v0.2 · construction, describe, read order', () => {
  test('the triangle form: roles "triangle", spec 0.2, sides in read order swarm → filecoin → third whatever order given, mirrors listed apart in describe() and place(); the legacy form says "legacy" with a deprecation note and spec 0.1', async () => {
    const { t, disk, drive } = triangle();
    assert.equal(t.kind, 'thirds'); assert.equal(t._roles, 'triangle');
    assert.deepEqual(t._thirds.map((x) => x.third), ['swarm', 'filecoin', 'third']);
    assert.deepEqual([...TRIANGLE_ORDER], ['swarm', 'filecoin', 'third']);
    const d = t.describe();
    assert.equal(d.spec, THIRDS_SPEC); assert.equal(d.roles, 'triangle'); assert.equal(d.quorum, 2); assert.equal(d.quorum_reachable, true);
    assert.deepEqual(Object.keys(d.triangle), ['swarm', 'filecoin', 'third']); assert.equal(d.thirds, undefined); assert.equal(d.deprecation, undefined);
    assert.equal(d.mirrors.length, 2); assert.equal(d.pending, 0);
    const pl = await t.place();
    assert.match(pl.id, /^thirds:3:[0-9a-f]{16}$/); assert.deepEqual(pl.places.map((p) => p.third), ['swarm', 'filecoin', 'third']); assert.deepEqual(pl.mirrors, ['mem:disk', 'mem:drive']);
    void disk; void drive;
    const legacy = createThirdsStorage({ thirds: { home: [mem('h')], swarm: mem('s'), filecoin: mem('f') } });
    const ld = legacy.describe();
    assert.equal(legacy._roles, 'legacy'); assert.equal(ld.spec, LEGACY_SPEC); assert.equal(ld.roles, 'legacy'); assert.deepEqual(Object.keys(ld.thirds), ['home', 'swarm', 'filecoin']);
    assert.match(ld.deprecation, /HOME included/); assert.match(ld.deprecation, /triangle/); assert.deepEqual(ld.mirrors, []);
    assert.deepEqual(await legacy.check(), { ok: true, thirds: 3, members: 3 }, 'the legacy check() shape is unchanged');
    assert.deepEqual(await t.check(), { ok: true, thirds: 3, members: 3, mirrors: 2 });
  });

  test('refusals: both forms at once · mirrors not an array · a mirror that is also a side · a mirror twice · a member without the contract · a malformed pending entry', () => {
    const a = mem('a'); const b = mem('b'); const c = mem('c'); const m = mem('m');
    assert.throws(() => createThirdsStorage({ thirds: { home: a }, triangle: { swarm: b } }), { code: 'bad_adapter', message: /not both/ });
    assert.throws(() => createThirdsStorage({ triangle: { swarm: a, filecoin: b }, mirrors: m }), { code: 'bad_adapter', message: /mirrors must be an array/ });
    assert.throws(() => createThirdsStorage({ triangle: { swarm: a, filecoin: b }, mirrors: [a] }), { code: 'bad_adapter', message: /both a side .* and a mirror/ });
    assert.throws(() => createThirdsStorage({ triangle: { swarm: a, filecoin: b }, mirrors: [m, m] }), { code: 'bad_adapter' });
    assert.throws(() => createThirdsStorage({ triangle: { swarm: a, filecoin: b }, mirrors: [{ name: 'x' }] }), { code: 'bad_adapter' });
    assert.throws(() => createThirdsStorage({ triangle: { swarm: a, filecoin: b, third: c }, pending: [{ path: P }] }), { code: 'bad_adapter', message: /pending entry/ });
    assert.throws(() => createThirdsStorage({ triangle: {} }), { code: 'bad_adapter' });
    assert.throws(() => createThirdsStorage({ triangle: { swarm: a }, pending: 'x' }), { code: 'bad_adapter' });
  });

  test('WRITE_STATES are the four of the spec (COMPLETE_OF_DECLARED since the PAʻA review of 21 Dec 2026)', () => { assert.deepEqual([...WRITE_STATES], ['COMPLETE', 'COMPLETE_OF_DECLARED', 'PENDING_COMPLETE', 'put_failed']); });

  test('PAʻA TRI-6 · a triangle declaring TWO sides: every declared side accepting is COMPLETE_OF_DECLARED with note fewer_than_three_declared, declared 2, design_sides 3 — never COMPLETE; three declared → COMPLETE, declared 3, no note; one side with quorum 1 → COMPLETE_OF_DECLARED too; the legacy roles keep COMPLETE', async () => {
    const two = createThirdsStorage({ triangle: { filecoin: mem('f'), third: mem('s') }, mirrors: [mem('d')] });
    const r2 = await two.put(P, HELLO);
    assert.equal(r2.state, 'COMPLETE_OF_DECLARED'); assert.equal(r2.accepted, 2); assert.equal(r2.declared, 2); assert.equal(r2.design_sides, 3); assert.equal(r2.note, 'fewer_than_three_declared'); assert.equal(r2.pending, undefined);
    assert.deepEqual(two.pending(), [], 'nothing is owed: every declared side holds it');
    const v2 = await two.verify('capsules');
    assert.equal(v2.objects[0].verdict, 'CANONICAL_2_REPAIRING'); assert.equal(v2.objects[0].reason, 'fewer_than_three_declared'); assert.equal(v2.objects[0].declared, 2);
    const { t } = triangle();
    const r3 = await t.put(P, HELLO);
    assert.equal(r3.state, 'COMPLETE'); assert.equal(r3.declared, 3); assert.equal(r3.design_sides, 3); assert.equal(r3.note, undefined);
    const one = createThirdsStorage({ triangle: { third: mem('only') }, quorum: 1 });
    const r1 = await one.put(P, HELLO);
    assert.equal(r1.state, 'COMPLETE_OF_DECLARED'); assert.equal(r1.declared, 1); assert.equal(r1.note, 'fewer_than_three_declared');
    const legacy = createThirdsStorage({ thirds: { home: mem('h'), swarm: mem('s2') } });
    const rl = await legacy.put(P, HELLO);
    assert.equal(rl.state, 'COMPLETE', 'the legacy roles are 0.1: no design count'); assert.equal(rl.note, undefined);
  });

  test('PAʻA TRI-5 · a MIRROR over a side\'s place is refused by check() — "a mirror shares a place with a side" — and before the first put; a mirror in its own place passes', async () => {
    const root = await makeTmp('thirds-mirror-side-');
    const side = createFsStorage({ root: join(root, 'x'), name: 'side-fs' });
    const mirrorSame = createFsStorage({ root: join(root, 'x'), name: 'mirror-fs' });
    const mirrorInside = createFsStorage({ root: join(root, 'x', 'sub'), name: 'mirror-inside' });
    const mirrorOwn = createFsStorage({ root: join(root, 'y'), name: 'mirror-own' });
    const bad = createThirdsStorage({ triangle: { swarm: mem('s'), filecoin: mem('f'), third: side }, mirrors: [mirrorSame], allowLocalSides: true });
    const e = await rejects(bad.check());
    assert.equal(e.code, 'bad_adapter'); assert.match(e.message, /a mirror shares a place with a side/); assert.deepEqual(e.details, { mirror: 'mirror-fs', side: { third: 'third', member: 'side-fs' } });
    assert.equal((await rejects(bad.put(P, HELLO))).code, 'bad_adapter', 'the first operation runs the check');
    assert.equal((await rejects(createThirdsStorage({ triangle: { swarm: mem('s'), filecoin: mem('f'), third: side }, mirrors: [mirrorInside], allowLocalSides: true }).check())).code, 'bad_adapter', 'one inside the other is one place');
    const good = createThirdsStorage({ triangle: { swarm: mem('s'), filecoin: mem('f'), third: side }, mirrors: [mirrorOwn], allowLocalSides: true });
    assert.deepEqual(await good.check(), { ok: true, thirds: 3, members: 3, mirrors: 1 });
    assert.equal((await good.put(P, HELLO)).state, 'COMPLETE');
  });

  test('PAʻA TRI-13 · the kit\'s fs adapter — the owner\'s disk — is refused as a SIDE of the triangle (local_side) unless allowLocalSides: true (tests only); it is welcome as a mirror; the legacy roles are untouched', async () => {
    const root = await makeTmp('thirds-local-side-');
    const disk = createFsStorage({ root: join(root, 'disk'), name: 'disk' });
    const e = assert.throws(() => createThirdsStorage({ triangle: { swarm: mem('s'), filecoin: mem('f'), third: disk } }), { code: 'bad_adapter', message: /owner's own disk and cannot be a SIDE/ });
    void e;
    try { createThirdsStorage({ triangle: { home: disk, swarm: mem('s') } }); assert.fail('accepted'); } catch (err) { assert.equal(err.details.reason, 'local_side'); assert.equal(err.details.third, 'home'); }
    assert.equal(createThirdsStorage({ triangle: { swarm: mem('s'), filecoin: mem('f'), third: disk }, allowLocalSides: true })._roles, 'triangle');
    assert.equal(createThirdsStorage({ triangle: { swarm: mem('s'), filecoin: mem('f'), third: mem('t') }, mirrors: [disk] })._mirrors.length, 1, 'a disk is a mirror');
    assert.equal(createThirdsStorage({ thirds: { home: disk, swarm: mem('s') } })._roles, 'legacy', 'legacy roles: home votes, as 0.1 said');
    assert.throws(() => createThirdsStorage({ triangle: { swarm: mem('s') }, allowLocalSides: 'yes' }), { code: 'bad_adapter' });
  });
});

describe('thirds v0.2 · the mirrors take every write and the first read, and cast no vote', () => {
  test('put writes the mirrors first, then every side; the report counts SIDES only (accepted 3, state COMPLETE) and lists the mirrors apart; get reads the mirrors first and serves a mirror\'s bytes when they match the triangle\'s verdict — the triangle is still read for the quorum', async () => {
    const { t, swarm, filecoin, third, disk, drive } = triangle();
    const r = await t.put(P, HELLO);
    assert.equal(r.accepted, 3); assert.equal(r.quorum, 2); assert.equal(r.state, 'COMPLETE'); assert.equal(r.pending, undefined);
    assert.deepEqual(Object.keys(r.thirds), ['swarm', 'filecoin', 'third']);
    assert.deepEqual(r.mirrors.map((m) => [m.name, m.ok]), [['disk', true], ['drive', true]]);
    for (const c of [swarm, filecoin, third, disk, drive]) assert.deepEqual(c.puts(), [P], c.name);
    const got = await t.get(P);
    assert.equal(got.toString(), HELLO.toString());
    assert.deepEqual([disk.count('get'), drive.count('get')], [1, 1], 'the mirrors are read first');
    assert.deepEqual([swarm.count('get'), filecoin.count('get'), third.count('get')], [1, 1, 0], 'swarm + filecoin agree → the third is not fetched (the lazy quorum stands)');
    got[0] = 0x58; assert.equal((await t.get(P)).toString(), HELLO.toString(), 'the returned buffer is a copy');
  });

  test('a mirror holding OTHER bytes changes nothing: get serves the triangle\'s canonical bytes, verify says CANONICAL_3 with the mirror flagged agrees:false, repair overwrites the mirror FROM the triangle (never the reverse) — the sides are not written', async () => {
    const { t, swarm, filecoin, third, disk, drive } = triangle();
    await t.put(P, HELLO);
    corrupt(disk, P, 'mirror-drift');
    const before = [swarm, filecoin, third].map(snapshot);
    assert.equal((await t.get(P)).toString(), HELLO.toString());
    const v = await t.verify('capsules');
    const o = v.objects[0];
    assert.equal(o.verdict, 'CANONICAL_3'); assert.equal(o.canonical, hex(HELLO)); assert.deepEqual(o.agreeing, ['swarm', 'filecoin', 'third']);
    assert.deepEqual(o.mirrors, [{ name: 'disk', hash: hex(Buffer.from('mirror-drift')), status: 'ok', agrees: false }, { name: 'drive', hash: hex(HELLO), status: 'ok', agrees: true }]);
    assert.equal(v.summary.mirrors_to_repair, 1); assert.equal(v.summary.CANONICAL_3, 1);
    const r = await t.repair('capsules');
    assert.deepEqual(r.repaired, [{ path: P, mirror: 'disk', from: 'swarm' }]); assert.deepEqual(r.refused, []);
    assert.deepEqual([swarm, filecoin, third].map(snapshot), before, 'no side was written');
    assert.deepEqual([swarm.puts().length, filecoin.puts().length, third.puts().length, disk.puts().length, drive.puts().length], [1, 1, 1, 2, 1]);
    assert.equal(files(disk).get(P).toString(), HELLO.toString());
    assert.equal((await t.verify('capsules')).summary.mirrors_to_repair, 0);
  });

  test('MIRRORS NEVER VOTE: two mirrors agreeing on evil against a triangle that agrees → the triangle wins and both mirrors are rewritten; sides 1-1-1 with every mirror holding the same bytes → DISPUTED, get refuses integrity, nothing is written anywhere', async () => {
    const { t, swarm, filecoin, third, disk, drive } = triangle();
    await t.put(P, HELLO);
    corrupt(disk, P, 'same-evil'); corrupt(drive, P, 'same-evil');
    assert.equal((await t.get(P)).toString(), HELLO.toString(), 'two mirrors are not two votes');
    const v = await t.verify('capsules');
    assert.equal(v.objects[0].verdict, 'CANONICAL_3'); assert.equal(v.summary.mirrors_to_repair, 2);
    const r = await t.repair('capsules');
    assert.deepEqual(r.repaired.map((x) => x.mirror), ['disk', 'drive']);
    // the tie: sides disagree three ways, both mirrors hold the original — a mirror cannot break the tie
    corrupt(swarm, P, 'drift-1'); corrupt(third, P, 'drift-3');
    const before = [swarm, filecoin, third, disk, drive].map(snapshot);
    const v2 = await t.verify('capsules');
    assert.equal(v2.objects[0].verdict, 'DISPUTED'); assert.equal(v2.objects[0].reason, 'no_quorum');
    assert.deepEqual(v2.objects[0].mirrors.map((m) => m.agrees), [null, null], 'with no canonical hash a mirror neither agrees nor disagrees');
    const e = await rejects(t.get(P));
    assert.equal(e.code, 'integrity'); assert.equal(e.details.mirrors.length, 2, 'the refusal names the mirrors too');
    const r2 = await t.repair('capsules');
    assert.deepEqual(r2.repaired, []); assert.equal(r2.refused[0].verdict, 'DISPUTED');
    assert.deepEqual([swarm, filecoin, third, disk, drive].map(snapshot), before, 'nothing was written, on any side or mirror');
  });

  test('DROP TWO MIRRORS: every verdict of a prefix is unchanged with no mirror at all (mirrors may be added or removed between sessions); a fresh mirror is filled by repair', async () => {
    const { t, swarm, filecoin, third } = triangle();
    const base = 'capsules/agent-x/2-cap';
    for (const rel of ['capsule.json', 'capsule.sig', 'manifest.enc', 'chunks/aa.chunk']) await t.put(`${base}/${rel}`, Buffer.from(rel));
    corrupt(third, `${base}/capsule.sig`); drop(swarm, `${base}/manifest.enc`); corrupt(swarm, `${base}/chunks/aa.chunk`, 'x'); corrupt(filecoin, `${base}/chunks/aa.chunk`, 'y');
    const withMirrors = await verdicts(t, base);
    const bare = createThirdsStorage({ triangle: { swarm, filecoin, third } });
    assert.deepEqual(await verdicts(bare, base), withMirrors, 'the same verdicts without the mirrors');
    assert.deepEqual(withMirrors.map((x) => x[1]), ['CANONICAL_3', 'CANONICAL_2_REPAIRING', 'DISPUTED', 'CANONICAL_2_REPAIRING']);
    const fresh = mem('new-laptop');
    const t2 = createThirdsStorage({ triangle: { swarm, filecoin, third }, mirrors: [fresh] });
    assert.deepEqual(await verdicts(t2, base), withMirrors, 'a new, empty mirror changes no verdict either');
    const r = await t2.repair(base);
    assert.deepEqual(r.repaired.filter((x) => x.mirror).map((x) => x.path.slice(base.length + 1)).sort(), ['capsule.json', 'capsule.sig', 'manifest.enc'], 'the new mirror receives every object with a canonical hash — not the DISPUTED one');
    assert.equal(files(fresh).has(`${base}/chunks/aa.chunk`), false);
  });

  test('an object only a mirror holds is not memory of record: list() does not name it, get() is LOST (unavailable), verify over the sides sees nothing — and an object nobody holds is null', async () => {
    const { t, disk } = triangle();
    await disk.put(P, HELLO);
    assert.deepEqual(await t.list('capsules'), []);
    assert.equal(await t.has(P), true, 'has() asks the mirrors first — the copy exists somewhere');
    const e = await rejects(t.get(P));
    assert.equal(e.code, 'unavailable'); assert.equal(e.details.verdict.reason, 'no_copies');
    assert.equal(await t.get('capsules/agent-x/1-cap/nothing'), null);
  });

  test('a mirror that is DOWN hides nothing: the put still COMPLETEs (mirror failure reported by class), get serves from the triangle', async () => {
    const swarm = mem('swarm'); const filecoin = mem('filecoin'); const third = mem('storj'); const disk = mem('disk');
    const t = createThirdsStorage({ triangle: { swarm, filecoin, third }, mirrors: [down(disk, ['put', 'get'])] });
    const r = await t.put(P, HELLO);
    assert.equal(r.state, 'COMPLETE'); assert.deepEqual(r.mirrors, [{ name: 'disk', ok: false, class: 'offline' }]);
    assert.equal(JSON.stringify(r).includes('unreachable'), false, 'no provider words in the report');
    assert.equal((await t.get(P)).toString(), HELLO.toString());
    const v = await t.verify('capsules');
    assert.deepEqual(v.objects[0].mirrors, [{ name: 'disk', hash: null, status: 'error', error: 'offline', agrees: false }]);
  });
});

describe('thirds v0.2 · write states: COMPLETE · PENDING_COMPLETE · put_failed, and the pending list', () => {
  test('one side down at put → PENDING_COMPLETE with the owed side named; pending() lists it; completePending() rewrites that side once it is back and clears it; a second put of the same path replaces the entry', async () => {
    const swarm = mem('swarm'); const filecoin = mem('filecoin'); const third = mem('storj');
    const pending = [];
    const t = createThirdsStorage({ triangle: { swarm, filecoin, third: down(third, ['put']) }, pending });
    const r = await t.put(P, HELLO);
    assert.equal(r.state, 'PENDING_COMPLETE'); assert.equal(r.accepted, 2); assert.deepEqual(r.pending, ['third']); assert.equal(r.thirds.third.class, 'offline');
    assert.deepEqual(t.pending(), [{ path: P, sha256: hex(HELLO), sides: ['third'] }]);
    assert.deepEqual(pending, [{ path: P, sha256: hex(HELLO), sides: ['third'] }], 'the owner\'s array holds it (persisted like an index)');
    assert.equal(t.describe().pending, 1);
    // still down: the debt stays, with the class
    const c1 = await t.completePending();
    assert.deepEqual(c1, { completed: [], still_pending: [{ path: P, sides: ['third'], reason: 'side_refused' }], superseded: [] });
    // the side comes back (a new composite over the same adapters and the same pending array — a new session)
    const t2 = createThirdsStorage({ triangle: { swarm, filecoin, third }, pending });
    const c2 = await t2.completePending();
    assert.deepEqual(c2, { completed: [{ path: P, sides: ['third'] }], still_pending: [], superseded: [] });
    assert.deepEqual(t2.pending(), []); assert.deepEqual(pending, []);
    assert.equal(files(third).get(P).toString(), HELLO.toString());
    assert.equal((await t2.verify('capsules')).objects[0].verdict, 'CANONICAL_3');
    // a put that COMPLETEs clears any older debt for the path; one that is pending again replaces it
    const t3 = createThirdsStorage({ triangle: { swarm, filecoin, third: down(third, ['put']) }, pending });
    await t3.put(P, Buffer.from('v2')); await t3.put(P, Buffer.from('v3'));
    assert.deepEqual(t3.pending(), [{ path: P, sha256: hex(Buffer.from('v3')), sides: ['third'] }]);
  });

  test('two sides down → put_failed (state in details, the one written copy named); a pending object whose canonical hash moved on is superseded; one whose triangle has no canonical hash stays pending (no_canonical) and nothing is written', async () => {
    const swarm = mem('swarm'); const filecoin = mem('filecoin'); const third = mem('storj');
    const t = createThirdsStorage({ triangle: { swarm, filecoin: down(filecoin, ['put']), third: down(third, ['put']) } });
    const e = await rejects(t.put(P, HELLO));
    assert.equal(e.code, 'put_failed'); assert.equal(e.details.state, 'put_failed'); assert.equal(e.details.accepted, 1); assert.equal(e.details.thirds.swarm.ok, true);
    assert.deepEqual(t.pending(), [], 'a refused put owes nothing: it did not happen');
    // superseded: the debt is for v1, the triangle now holds v2 by a quorum
    const pending = [{ path: P, sha256: hex(HELLO), sides: ['third'] }];
    const ok = createThirdsStorage({ triangle: { swarm, filecoin, third }, pending });
    await ok.put(P, Buffer.from('v2'));
    assert.deepEqual(pending, [], 'a COMPLETE put of the path cleared the debt');
    pending.push({ path: P, sha256: hex(HELLO), sides: ['third'] });
    assert.deepEqual(await ok.completePending(), { completed: [], still_pending: [], superseded: [P] });
    // no canonical: the sides disagree three ways → the debt waits, nothing written
    corrupt(swarm, P, 'a'); corrupt(filecoin, P, 'b');
    pending.push({ path: P, sha256: hex(HELLO), sides: ['third'] });
    const before = snapshot(third);
    assert.deepEqual(await ok.completePending(), { completed: [], still_pending: [{ path: P, sides: ['third'], reason: 'no_canonical' }], superseded: [] });
    assert.equal(snapshot(third), before);
  });

  test('the Reserve tick finishes a PENDING_COMPLETE put: rest with the third side down → every object pending; the side returns; tick() → completed, the triangle CANONICAL_3 everywhere', async () => {
    const swarm = mem('swarm'); const filecoin = mem('filecoin'); const third = mem('storj'); const disk = mem('disk');
    const pending = [];
    const flaky = { ...third, put: async (p, b) => { if (flaky.down) throw new ReserveError('offline', 'storj is unreachable'); return third.put(p, b); } };
    flaky.down = true;
    const thirds = createThirdsStorage({ triangle: { swarm, filecoin, third: flaky }, mirrors: [disk], pending });
    const w = await makeWorld({ plainKeys: true, storageOverride: () => [thirds, createMemStorage({ id: 'beside-triangle' })] });
    worlds.push(w);
    await w.reserve.rest('aria');
    const e = w.reserve.get('aria');
    const base = objectBase(e.agent_ref, e.head.seq, e.head.capsule_id);
    assert.ok(thirds.pending().length >= 4, 'every object of the capsule is owed to the third side: ' + thirds.pending().length);
    assert.ok(thirds.pending().every((x) => x.sides.length === 1 && x.sides[0] === 'third'));
    assert.equal((await thirds.verify(base)).summary.CANONICAL_2_REPAIRING, thirds.pending().length);
    flaky.down = false;
    await w.reserve.tick();
    assert.deepEqual(thirds.pending(), []);
    const v = await thirds.verify(base);
    assert.equal(v.summary.CANONICAL_3, v.summary.total); assert.equal(v.summary.mirrors_to_repair, 0);
    const out = await w.reserve.wake(wakeA(w, { session: 's-triangle' }));
    assert.equal(out.receipt.wake.hydrate, 'project');
  });
});

describe('PUBLIC MEANS NO TAKEDOWN (thirds v0.2 §3) — a public yes carries no_takedown_ack: true, signed', () => {
  const owner = () => { const o = generateOwnerKeys(); return { publicKey: o.publicKey, secretKey: o.secretKey }; };
  test('swarm: a public consent without no_takedown_ack is refused `no_takedown_ack`; with it, granted; a record edited to add the flag fails its signature; signConsent refuses a noTakedownAck that is not exactly true', () => {
    const keys = owner();
    const without = signConsent({ agentRef: 'agent-1', artistChoice: 'public', ownerKeys: keys });
    assert.equal(without.no_takedown_ack, undefined);
    assert.deepEqual(checkConsent({ record: without, ownerPub: keys.publicKey, agentRef: 'agent-1', artistChoice: 'public' }), { ok: false, reason: 'no_takedown_ack' });
    const withAck = signConsent({ agentRef: 'agent-1', artistChoice: 'public', noTakedownAck: true, ownerKeys: keys });
    assert.equal(withAck.no_takedown_ack, true);
    assert.deepEqual(checkConsent({ record: withAck, ownerPub: keys.publicKey, agentRef: 'agent-1', artistChoice: 'public' }), { ok: true, sig_alg: 'ed25519', legacy: false }); // the gate says which signature it saw (pq lane)
    assert.deepEqual(checkConsent({ record: { ...without, no_takedown_ack: true }, ownerPub: keys.publicKey, agentRef: 'agent-1', artistChoice: 'public' }), { ok: false, reason: 'consent_signature_invalid' }, 'the acknowledgement is signed with the rest: it cannot be added afterwards');
    assert.throws(() => signConsent({ agentRef: 'agent-1', artistChoice: 'public', noTakedownAck: 'yes', ownerKeys: keys }), { code: 'bad_keys' });
    assert.throws(() => signConsent({ agentRef: 'agent-1', artistChoice: 'public', noTakedownAck: false, ownerKeys: keys }), { code: 'bad_keys' });
  });
  test('cloud: a public-network consent (storj, fileverse) without no_takedown_ack is refused `no_takedown_ack`; a private-cloud consent needs none (a mirror is deletable); the reason comes after the exposure check and before the agent check', () => {
    const keys = owner();
    const base = { ownerPub: keys.publicKey, agentRef: 'agent-1', choice: 'ciphertext-copy', provider: 'storj', account: 'storj.net/addr', exposure: 'public-network', artistChoice: 'public' };
    const pub = signCloudConsent({ agentRef: 'agent-1', provider: 'storj', account: 'storj.net/addr', exposure: 'public-network', ownerKeys: keys });
    assert.deepEqual(checkCloudConsent({ ...base, record: pub }), { ok: false, reason: 'no_takedown_ack' });
    const ack = signCloudConsent({ agentRef: 'agent-1', provider: 'storj', account: 'storj.net/addr', exposure: 'public-network', noTakedownAck: true, ownerKeys: keys });
    assert.deepEqual(checkCloudConsent({ ...base, record: ack }), { ok: true, sig_alg: 'ed25519', legacy: false });
    assert.deepEqual(checkCloudConsent({ ...base, record: { ...pub, no_takedown_ack: true } }), { ok: false, reason: 'consent_signature_invalid' });
    const priv = signCloudConsent({ agentRef: 'agent-1', provider: 's3', account: 'host/bucket', ownerKeys: keys });
    assert.equal(priv.no_takedown_ack, undefined);
    assert.deepEqual(checkCloudConsent({ ...base, record: priv, provider: 's3', account: 'host/bucket', exposure: 'private-cloud', artistChoice: 'private' }), { ok: true, sig_alg: 'ed25519', legacy: false }, 'a mirror needs no forever: it can be deleted to save money');
    const other = signCloudConsent({ agentRef: 'agent-2', provider: 'storj', account: 'storj.net/addr', exposure: 'public-network', ownerKeys: keys });
    assert.equal(checkCloudConsent({ ...base, record: other }).reason, 'no_takedown_ack', 'the acknowledgement is asked before the agent is compared');
    assert.throws(() => signCloudConsent({ agentRef: 'a', provider: 'storj', account: 'x', exposure: 'public-network', noTakedownAck: 1, ownerKeys: keys }), { code: 'bad_keys' });
  });
});
