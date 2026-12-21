// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// CONTENT CLASSES (spec/thirds-0.2.md §1.6 · src/adapters/storage-classes.mjs · thirds-roles.mjs declaredVerdict): the triangle is declared PER CLASS — `memory` with the
// design's three networks, `media` with two (filecoin · storj) — and the router sends every object to its class by path. A class with three networks declared votes three
// (CANONICAL_3); a class with two declared never claims CANONICAL_3 (CANONICAL_2_REPAIRING · fewer_than_three_declared) and adding its third network makes it CANONICAL_3;
// the verdict rule is otherwise identical per class; list/verify/repair/pending are the union with each object's class; an undeclared class is refused `bad_class` and
// nothing is written; the whole Reserve rests onto a classed storage (every object of today's capsule is `memory`: the engine names no media prefix yet — said in the header).
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import { createClassedStorage, defaultClassify, CLASSES_SPEC } from '../src/adapters/storage-classes.mjs';
import { createThirdsStorage, declaredVerdict, DESIGN_SIDES } from '../src/adapters/storage-thirds.mjs';
import { createMemStorage, createCountingStorage } from '../src/index.mjs';
import { ReserveError, sha256Hex } from '../src/util.mjs';
import { objectBase } from '../src/copies.mjs';
import { closeWorld, makeWorld, wakeA } from './helpers/world.mjs';
import { cleanupAfterAll } from './helpers/tmp.mjs';

cleanupAfterAll();
const worlds = [];
after(async () => { for (const w of worlds) await closeWorld(w); });

const mem = (name) => createCountingStorage(createMemStorage({ id: name, name }), { name });
const files = (c) => c.inner._files;
const corrupt = (c, path, text = 'evil') => files(c).set(path, Buffer.from(text));
const rejects = async (p) => p.then(() => null, (e) => e);
const CORE = 'capsules/agent-x/1-cap/chunks/aa.chunk';
const MEDIA = 'capsules/agent-x/1-cap/media/clip-00.chunk';
const BYTES = Buffer.from('ciphertext-shaped bytes');

/** memory = swarm · filecoin · storj (+ a disk mirror); media = filecoin · storj (+ the same kind of mirror) — two triangles, two classes */
function world() {
  const m = { swarm: mem('swarm'), filecoin: mem('filecoin'), third: mem('storj'), disk: mem('disk') };
  const v = { filecoin: mem('media-filecoin'), third: mem('storj'), disk: mem('media-disk') };
  const memory = createThirdsStorage({ triangle: { swarm: m.swarm, filecoin: m.filecoin, third: m.third }, mirrors: [m.disk], name: 'memory-triangle' });
  const media = createThirdsStorage({ triangle: { filecoin: v.filecoin, third: v.third }, mirrors: [v.disk], name: 'media-triangle' });
  const t = createClassedStorage({ classes: { memory, media } });
  return { t, memory, media, m, v };
}

describe('content classes · the router', () => {
  test('defaultClassify: <capsule>/media/… is media, everything else memory; describe/place/check name the classes; refusals at construction', async () => {
    assert.equal(defaultClassify(MEDIA), 'media'); assert.equal(defaultClassify(CORE), 'memory'); assert.equal(defaultClassify('capsules/a/1-x/capsule.json'), 'memory'); assert.equal(defaultClassify('media/x'), 'memory');
    const { t, memory, media } = world();
    assert.equal(t.kind, 'classes'); assert.equal(t.name, 'classes');
    const d = t.describe();
    assert.equal(d.spec, CLASSES_SPEC); assert.deepEqual(Object.keys(d.classes), ['memory', 'media']); assert.match(d.classify, /path-prefix/);
    assert.equal(d.classes.memory.sides_declared, 3); assert.equal(d.classes.media.sides_declared, 2); assert.equal(d.classes.media.design_sides, DESIGN_SIDES);
    const pl = await t.place();
    assert.match(pl.id, /^classes:2:[0-9a-f]{16}$/); assert.deepEqual(Object.keys(pl.classes), ['memory', 'media']); assert.equal(pl.classes.memory, (await memory.place()).id);
    const c = await t.check();
    assert.equal(c.ok, true); assert.equal(c.classes.memory.thirds, 3); assert.equal(c.classes.media.thirds, 2);
    for (const verb of ['delete', 'remove', 'unlink', 'rm']) assert.equal(t[verb], undefined);
    assert.throws(() => createClassedStorage({ classes: { media } }), { code: 'bad_adapter', message: /"memory" class/ });
    assert.throws(() => createClassedStorage({ classes: { memory, Media: media } }), { code: 'bad_adapter' });
    assert.throws(() => createClassedStorage({ classes: { memory, media: memory } }), { code: 'bad_adapter', message: /two classes/ });
    assert.throws(() => createClassedStorage({ classes: { memory }, classify: 'media' }), { code: 'bad_adapter' });
    assert.throws(() => createClassedStorage({ classes: [memory] }), { code: 'bad_adapter' });
    assert.throws(() => createClassedStorage({ classes: { memory }, name: '' }), { code: 'bad_adapter' });
  });

  test('a class with THREE networks declared votes three (CANONICAL_3); a class with TWO declared never claims CANONICAL_3 — CANONICAL_2_REPAIRING with reason fewer_than_three_declared, nothing to rewrite — and adding its third network makes it CANONICAL_3; the rule is otherwise identical per class', async () => {
    const { t, memory, media, m, v } = world();
    const rc = await t.put(CORE, BYTES); const rm = await t.put(MEDIA, BYTES);
    assert.equal(rc.class, 'memory'); assert.equal(rc.state, 'COMPLETE'); assert.equal(rc.accepted, 3);
    // PAʻA TRI-6: two declared, both accepted → whole for what was declared, never COMPLETE for the triangle; the result says so
    assert.equal(rm.class, 'media'); assert.equal(rm.state, 'COMPLETE_OF_DECLARED'); assert.equal(rm.accepted, 2); assert.equal(rm.declared, 2); assert.equal(rm.design_sides, 3); assert.equal(rm.note, 'fewer_than_three_declared');
    assert.equal(rc.declared, 3); assert.equal(rc.note, undefined);
    assert.deepEqual([m.swarm.puts(), m.filecoin.puts(), m.third.puts(), m.disk.puts()], [[CORE], [CORE], [CORE], [CORE]]);
    assert.deepEqual([v.filecoin.puts(), v.third.puts(), v.disk.puts()], [[MEDIA], [MEDIA], [MEDIA]]);
    const ver = await t.verify('capsules');
    const byPath = Object.fromEntries(ver.objects.map((o) => [o.path, o]));
    assert.equal(byPath[CORE].class, 'memory'); assert.equal(byPath[CORE].verdict, 'CANONICAL_3'); assert.equal(byPath[CORE].declared, 3);
    assert.equal(byPath[MEDIA].class, 'media'); assert.equal(byPath[MEDIA].verdict, 'CANONICAL_2_REPAIRING'); assert.equal(byPath[MEDIA].reason, 'fewer_than_three_declared'); assert.equal(byPath[MEDIA].declared, 2); assert.equal(byPath[MEDIA].canonical, sha256Hex(BYTES));
    assert.equal(ver.summary.total, 2); assert.equal(ver.summary.CANONICAL_3, 1); assert.equal(ver.summary.CANONICAL_2_REPAIRING, 1); assert.deepEqual(ver.classes.media, (await media.verify('capsules')).summary);
    const rep = await t.repair('capsules');
    assert.deepEqual(rep.repaired, [], 'nothing to rewrite: the two declared sides agree; the missing third is a declaration, not a copy');
    assert.equal((await t.get(MEDIA)).toString(), BYTES.toString(), 'bytes are served: two of two is a quorum');
    // the same two sides and a third network declared → CANONICAL_3
    const swarm2 = mem('media-swarm');
    const media3 = createThirdsStorage({ triangle: { filecoin: v.filecoin, third: v.third, swarm: swarm2 }, mirrors: [v.disk] });
    const t3 = createClassedStorage({ classes: { memory, media: media3 } });
    assert.equal((await t3.verify('capsules')).objects.find((o) => o.path === MEDIA).verdict, 'CANONICAL_2_REPAIRING', 'the third network holds nothing yet: a quorum, repairing');
    assert.deepEqual((await t3.repair('capsules')).repaired.filter((x) => x.class === 'media').map((x) => x.third), ['swarm']);
    assert.equal((await t3.verify('capsules')).objects.find((o) => o.path === MEDIA).verdict, 'CANONICAL_3');
    // identical rule per class: two media sides disagreeing → DISPUTED, get refuses, nothing written
    corrupt(v.filecoin, MEDIA, 'drift');
    assert.equal((await t.verify('capsules')).objects.find((o) => o.path === MEDIA).verdict, 'DISPUTED');
    assert.equal((await rejects(t.get(MEDIA))).code, 'integrity');
    assert.equal((await t.get(CORE)).toString(), BYTES.toString(), 'the other class is untouched');
    // the pure rule
    assert.equal(declaredVerdict({ verdict: 'CANONICAL_3', canonical: 'a'.repeat(64) }, 2).verdict, 'CANONICAL_2_REPAIRING');
    assert.equal(declaredVerdict({ verdict: 'CANONICAL_3', canonical: 'a'.repeat(64) }, 3).verdict, 'CANONICAL_3');
    assert.equal(declaredVerdict({ verdict: 'DISPUTED', canonical: null }, 2).verdict, 'DISPUTED');
    assert.throws(() => declaredVerdict(null, 2), { code: 'bad_verdict_input' });
  });

  test('an undeclared class is refused bad_class before anything is written; list/has/uri/pending/completePending/mirrorsHolding are the union with the class named; a class without verify() is listed, not hidden', async () => {
    const { t, m, v } = world();
    const odd = createClassedStorage({ classes: { memory: createThirdsStorage({ triangle: { swarm: m.swarm, filecoin: m.filecoin, third: m.third } }) }, classify: (p) => (p.includes('media') ? 'video' : 'memory') });
    await assert.rejects(() => odd.put(MEDIA, BYTES), { code: 'bad_class' });
    await assert.rejects(() => odd.get(MEDIA), { code: 'bad_class' });
    assert.throws(() => odd.uri(MEDIA), { code: 'bad_class' });
    assert.deepEqual([m.swarm.puts(), m.filecoin.puts()], [[], []], 'nothing was written');
    const thrower = createClassedStorage({ classes: { memory: createThirdsStorage({ triangle: { swarm: m.swarm, filecoin: m.filecoin, third: m.third } }) }, classify: () => { throw new Error('boom'); } });
    await assert.rejects(() => thrower.put(CORE, BYTES), { code: 'bad_class' });
    await t.put(CORE, BYTES); await t.put(MEDIA, BYTES);
    assert.deepEqual(await t.list('capsules'), [CORE, MEDIA].sort());
    assert.equal(await t.has(MEDIA), true); assert.equal(await t.has('capsules/agent-x/1-cap/media/none'), false);
    assert.match(t.uri(MEDIA), /^classes:media:thirds:/); assert.match(t.uri(CORE), /^classes:memory:thirds:/);
    assert.deepEqual(t.pending(), []);
    assert.deepEqual(await t.completePending(), { completed: [], still_pending: [], superseded: [] });
    const mh = await t.mirrorsHolding('capsules');
    assert.deepEqual(mh.map((x) => [x.class, x.mirror, x.objects]), [['memory', 'disk', 1], ['media', 'media-disk', 1]]);
    // pending flows through with its class
    const flaky = { ...v.third, put: async () => { throw new ReserveError('offline', 'storj is unreachable'); } };
    const tp = createClassedStorage({ classes: { memory: createThirdsStorage({ triangle: { swarm: mem('s2'), filecoin: mem('f2'), third: mem('a2') } }), media: createThirdsStorage({ triangle: { filecoin: mem('mf2'), third: flaky, extra: mem('mx2') } }) } });
    const r = await tp.put(MEDIA, BYTES);
    assert.equal(r.state, 'PENDING_COMPLETE'); assert.deepEqual(r.pending, ['third']); assert.equal(r.class, 'media');
    assert.deepEqual(tp.pending().map((e) => [e.class, e.path, e.sides]), [['media', MEDIA, ['third']]]);
    // a plain adapter as a class: list works, verify lists it as not_verified
    const plain = createClassedStorage({ classes: { memory: createThirdsStorage({ triangle: { swarm: mem('s3'), filecoin: mem('f3'), third: mem('a3') } }), media: mem('plain-media') } });
    await plain.put(MEDIA, BYTES);
    const pv = await plain.verify('capsules');
    assert.deepEqual(pv.not_verified, ['media']); assert.equal(pv.summary.total, 0);
    assert.deepEqual((await plain.repair('capsules')).not_repaired, ['media']);
    assert.deepEqual(await plain.proof('capsules'), { ok: true, classes: { memory: { ok: true, thirds: {}, not_reported: ['swarm', 'filecoin', 'third'] } }, not_reported: ['media'] });
  });

  test('the whole Reserve rests onto a classed storage: every object of today\'s capsule is `memory` (the engine names no media prefix yet — honest), all CANONICAL_3, and the agent wakes from it', async () => {
    const { t, media } = world();
    const w = await makeWorld({ plainKeys: true, storageOverride: () => [t, createMemStorage({ id: 'beside-classes' })] });
    worlds.push(w);
    await w.reserve.rest('aria');
    const e = w.reserve.get('aria');
    const base = objectBase(e.agent_ref, e.head.seq, e.head.capsule_id);
    const v = await t.verify(base);
    assert.ok(v.summary.total >= 4);
    assert.equal(v.summary.CANONICAL_3, v.summary.total);
    assert.ok(v.objects.every((o) => o.class === 'memory'), 'no object of the capsule is under a media/ prefix today');
    assert.equal((await media.verify(base)).summary.total, 0);
    const out = await w.reserve.wake(wakeA(w, { session: 's-classes' }));
    assert.equal(out.receipt.wake.hydrate, 'project');
  });
});
