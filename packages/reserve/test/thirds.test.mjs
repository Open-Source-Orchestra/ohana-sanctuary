// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// The THIRDS composite storage adapter (src/adapters/storage-thirds.mjs · spec/thirds-0.1.md · law L25) over mem/counting adapters standing in for HOME · SWARM · FILECOIN:
// write-all · read order (the counting adapters prove home is asked first and the cold third is not fetched when two agree) · one third down at put → 2/3 with a report ·
// two down → put_failed, report attached · corrupt one → CANONICAL_2_REPAIRING → repair → CANONICAL_3 with exactly ONE rewrite · corrupt two → DISPUTED: get refuses
// `integrity`, repair refuses, nothing changes · drop one → repaired from the majority · 1-1-1 + anchor → the anchored copy is canonical · home ×3 with one bad member
// still votes with its majority · home ×2 split → abstains · home ×2 alone = one place, no quorum · union has/list, listDetailed names an unavailable third · uri · proof ·
// paths checked before any member is asked · no delete · the whole Reserve resting onto a thirds adapter (every object CANONICAL_3).
// PAʻA's review fixes (20 Dec 2026, THIRDS-1…5): an anchored minority against an unanchored quorum is DISPUTED on verify, repair AND get (two evil public thirds
// never rewrite an honest home) · member answers are copied before hashing (a mutating member changes nothing) · listed paths are re-validated and scoped (rejected
// counted, never thrown; agent-y untouched by agent-x's repair) · LOST is `unavailable`, DISPUTED is `integrity` (copies.mjs: missing vs tampered) · check(): two
// thirds over one place are refused · the put report carries error classes, never member messages.
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import { createThirdsStorage, verdictOf, thirdAnswer, READ_ORDER, VERDICTS } from '../src/adapters/storage-thirds.mjs';
import { createMemStorage, createCountingStorage, createFsStorage } from '../src/index.mjs';
import { ReserveError, sha256Hex } from '../src/util.mjs';
import { objectBase } from '../src/copies.mjs';
import { join } from 'node:path';
import { closeWorld, makeWorld, wakeA } from './helpers/world.mjs';
import { cleanupAfterAll, makeTmp } from './helpers/tmp.mjs';

cleanupAfterAll();
const worlds = [];
after(async () => { for (const w of worlds) await closeWorld(w); });

const P = 'capsules/agent-x/1-cap/capsule.json';
const HELLO = Buffer.from('{"capsule":"hello"}');
const H = (s) => s.repeat(64);
const hex = (b) => sha256Hex(b);

/** a counting mem adapter standing in for one third (or one member of a third) */
const mem = (name, id = name) => createCountingStorage(createMemStorage({ id, name }), { name });
const files = (c) => c.inner._files;
const snapshot = (c) => JSON.stringify([...files(c).entries()].map(([k, v]) => [k, Buffer.from(v).toString('hex')]));
/** a member that is DOWN for the given operations (throws ReserveError('offline')) — everything else passes through */
function down(inner, ops) {
  const self = { ...inner };
  for (const op of ops) self[op] = async () => { throw new ReserveError('offline', `${inner.name} is unreachable`); };
  return self;
}
/** three thirds: home · swarm · filecoin, each one counting mem adapter */
function three() {
  const home = mem('home-db'); const swarm = mem('swarm'); const filecoin = mem('filecoin');
  const t = createThirdsStorage({ thirds: { home: [home], swarm, filecoin } });
  return { t, home, swarm, filecoin, all: { home, swarm, filecoin } };
}
const corrupt = (c, path = P, text = 'evil') => files(c).set(path, Buffer.from(text));
const drop = (c, path = P) => { const m = files(c); const keep = [...m.entries()].filter(([k]) => k !== path); m.clear(); for (const [k, v] of keep) m.set(k, v); };
const rejects = async (p) => p.then(() => null, (e) => e);

describe('thirds · construction and the storage contract', () => {
  test('describe · kind · place (one place per third) · uri · no delete · read order home → swarm → filecoin whatever order the thirds were given', async () => {
    const home = mem('home-db'); const swarm = mem('swarm'); const filecoin = mem('filecoin');
    const t = createThirdsStorage({ thirds: { filecoin, swarm, home: [home] } });
    assert.equal(t.kind, 'thirds'); assert.equal(t.name, 'thirds');
    assert.deepEqual(t._thirds.map((x) => x.third), ['home', 'swarm', 'filecoin']);
    assert.deepEqual([...READ_ORDER], ['home', 'swarm', 'filecoin']);
    const d = t.describe();
    assert.equal(d.adapter, 'thirds'); assert.equal(d.quorum, 2); assert.equal(d.quorum_reachable, true); assert.equal(d.anchored, false);
    assert.deepEqual(Object.keys(d.thirds), ['home', 'swarm', 'filecoin']);
    const pl = await t.place();
    assert.match(pl.id, /^thirds:3:[0-9a-f]{16}$/);
    assert.deepEqual(pl.places.map((p) => p.third), ['home', 'swarm', 'filecoin']);
    assert.deepEqual(pl.places[0].ids, ['mem:home-db']);
    assert.equal(t.uri(P), `thirds:mem:home-db/${P}|mem:swarm/${P}|mem:filecoin/${P}`);
    for (const verb of ['delete', 'remove', 'unlink', 'rm', 'rmdir']) assert.equal(t[verb], undefined, verb);
    assert.equal(await t.get(P), null, 'an object no third holds is null');
    assert.equal(await t.has(P), false);
    assert.deepEqual(await t.list(''), []);
  });

  test('refusals at construction: no thirds · empty third · bad third name · an adapter in two thirds · bad quorum · anchored not a function · member without the contract', () => {
    const a = mem('a'); const b = mem('b');
    assert.throws(() => createThirdsStorage({}), { code: 'bad_adapter' });
    assert.throws(() => createThirdsStorage({ thirds: {} }), { code: 'bad_adapter' });
    assert.throws(() => createThirdsStorage({ thirds: { home: [] } }), { code: 'bad_adapter' });
    assert.throws(() => createThirdsStorage({ thirds: { Home: a } }), { code: 'bad_adapter' });
    assert.throws(() => createThirdsStorage({ thirds: { home: a, swarm: a } }), { code: 'bad_adapter', message: /two thirds/ });
    assert.throws(() => createThirdsStorage({ thirds: { home: [a, a] } }), { code: 'bad_adapter' });
    assert.throws(() => createThirdsStorage({ thirds: { home: a, swarm: b }, quorum: 0 }), { code: 'bad_adapter' });
    assert.throws(() => createThirdsStorage({ thirds: { home: a, swarm: b }, quorum: 1.5 }), { code: 'bad_adapter' });
    assert.throws(() => createThirdsStorage({ thirds: { home: a, swarm: b }, anchored: 'yes' }), { code: 'bad_adapter' });
    assert.throws(() => createThirdsStorage({ thirds: { home: { name: 'x' } } }), { code: 'bad_adapter' });
    assert.throws(() => createThirdsStorage({ thirds: { home: a }, name: '' }), { code: 'bad_adapter' });
  });

  test('a bad path or bad bytes is refused HERE, before any member is asked (put · get · has · list · uri)', async () => {
    const { t, all } = three();
    for (const bad of ['../x', '/etc/passwd', 'a//b', '', 'a/..', 'a\\b']) {
      await assert.rejects(() => t.put(bad, HELLO), { code: 'path_escape' });
      await assert.rejects(() => t.get(bad), { code: 'path_escape' });
      await assert.rejects(() => t.has(bad), { code: 'path_escape' });
      if (bad !== '') await assert.rejects(() => t.list(bad), { code: 'path_escape' });
      assert.throws(() => t.uri(bad), { code: 'path_escape' });
    }
    await assert.rejects(() => t.put(P, 'text'), { code: 'bad_bytes' });
    for (const c of Object.values(all)) assert.equal(c.calls.length, 0, `${c.name} was never asked`);
  });
});

describe('thirds · write-all and the read order', () => {
  test('put writes to every third, home first; the report names each third with its uri; get asks home, then swarm, and never fetches the cold third when two agree', async () => {
    const { t, home, swarm, filecoin } = three();
    const r = await t.put(P, HELLO);
    assert.equal(r.accepted, 3); assert.equal(r.quorum, 2); assert.equal(r.bytes, HELLO.length); assert.equal(r.path, P);
    assert.deepEqual(Object.keys(r.thirds), ['home', 'swarm', 'filecoin']);
    for (const name of ['home', 'swarm', 'filecoin']) { assert.equal(r.thirds[name].ok, true); assert.match(r.thirds[name].uri, /^mem:/); assert.equal(r.thirds[name].members.length, 1); }
    assert.deepEqual([home.puts(), swarm.puts(), filecoin.puts()], [[P], [P], [P]]);
    assert.ok(home.calls.length > 0 && swarm.calls.length > 0, 'home then swarm were written');
    const got = await t.get(P);
    assert.equal(got.toString(), HELLO.toString());
    got[0] = 0x58; assert.equal((await t.get(P)).toString(), HELLO.toString(), 'the returned buffer is a copy');
    assert.deepEqual([home.count('get'), swarm.count('get'), filecoin.count('get')], [2, 2, 0], 'home first, swarm second, filecoin never (two agree)');
    assert.equal(await t.has(P), true);
    assert.deepEqual(await t.list('capsules'), [P]);
  });

  test('the caller\'s buffer mutated after put does not change the stored copies', async () => {
    const { t } = three();
    const b = Buffer.from(HELLO);
    await t.put(P, b); b[0] = 0x58;
    assert.equal((await t.get(P)).toString(), HELLO.toString());
  });

  test('one third down at put → ok with 2 of 3 and the failure named in the report; the next read is served by the two that hold it', async () => {
    const home = mem('home-db'); const swarm = mem('swarm'); const filecoin = mem('filecoin');
    const t = createThirdsStorage({ thirds: { home: [home], swarm: down(swarm, ['put']), filecoin } });
    const r = await t.put(P, HELLO);
    assert.equal(r.accepted, 2);
    assert.equal(r.thirds.swarm.ok, false); assert.equal(r.thirds.swarm.class, 'offline');
    assert.equal(r.thirds.swarm.message, undefined, 'the raw member message never reaches the report (class + member name only)');
    assert.deepEqual(r.thirds.swarm.members, [{ name: 'swarm', ok: false, class: 'offline' }]);
    assert.equal(JSON.stringify(r).includes('unreachable'), false, 'no provider words anywhere in the report');
    assert.equal(r.thirds.home.ok, true); assert.equal(r.thirds.filecoin.ok, true);
    assert.equal((await t.get(P)).toString(), HELLO.toString());
    const v = await t.verify('capsules');
    assert.equal(v.objects[0].verdict, 'CANONICAL_2_REPAIRING'); assert.deepEqual(v.objects[0].missing, ['swarm']);
  });

  test('two thirds down at put → put_failed with the whole per-third report in details (nothing hidden); the one copy written is reported, not pretended absent', async () => {
    const home = mem('home-db'); const swarm = mem('swarm'); const filecoin = mem('filecoin');
    const t = createThirdsStorage({ thirds: { home: [home], swarm: down(swarm, ['put']), filecoin: down(filecoin, ['put']) } });
    const e = await rejects(t.put(P, HELLO));
    assert.equal(e.code, 'put_failed'); assert.match(e.message, /only 1 of 3 thirds accepted/);
    assert.equal(e.details.accepted, 1); assert.equal(e.details.thirds.home.ok, true); assert.equal(e.details.thirds.swarm.class, 'offline'); assert.equal(e.details.thirds.filecoin.class, 'offline');
    assert.deepEqual(home.puts(), [P], 'the home copy was written and the report says so');
  });

  test('a single copy with no quorum and no anchor is LOST: get refuses `unavailable` (an outage, not a tamper verdict) rather than vouch for it; has() still says the object exists', async () => {
    const home = mem('home-db'); const swarm = mem('swarm'); const filecoin = mem('filecoin');
    const t = createThirdsStorage({ thirds: { home: [home], swarm: down(swarm, ['put']), filecoin: down(filecoin, ['put']) } });
    await rejects(t.put(P, HELLO));
    const e = await rejects(t.get(P));
    assert.equal(e.code, 'unavailable'); assert.match(e.message, /^lost:/); assert.equal(e.details.verdict.verdict, 'LOST'); assert.equal(e.details.verdict.reason, 'below_quorum');
    assert.equal(await t.has(P), true);
    const t2 = createThirdsStorage({ thirds: { home: [home], swarm, filecoin }, anchored: async (h) => h === hex(HELLO) });
    assert.equal((await t2.get(P)).toString(), HELLO.toString(), 'the anchor vouches for the one surviving copy');
    assert.equal((await t2.verify('capsules')).objects[0].verdict, 'CANONICAL_ANCHORED_REPAIRING');
  });
});

describe('thirds · verify and repair (Layer B — TRUTH)', () => {
  test('corrupt one third → CANONICAL_2_REPAIRING with the minority named → repair rewrites EXACTLY that one copy from the majority → CANONICAL_3', async () => {
    const { t, home, swarm, filecoin } = three();
    await t.put(P, HELLO);
    corrupt(filecoin);
    const v = await t.verify('capsules');
    assert.equal(v.summary.total, 1); assert.equal(v.summary.CANONICAL_2_REPAIRING, 1); assert.equal(v.quorum, 2);
    const o = v.objects[0];
    assert.equal(o.verdict, 'CANONICAL_2_REPAIRING'); assert.equal(o.canonical, hex(HELLO)); assert.equal(o.by, 'quorum');
    assert.deepEqual(o.agreeing, ['home', 'swarm']); assert.deepEqual(o.minority, ['filecoin']); assert.deepEqual(o.missing, []);
    assert.equal(o.thirds[2].third, 'filecoin'); assert.equal(o.thirds[2].hash, hex(Buffer.from('evil'))); assert.equal(o.thirds[2].status, 'ok');
    assert.equal(o.thirds[0].members[0].name, 'home-db');
    assert.equal((await t.get(P)).toString(), HELLO.toString(), 'the read still serves the canonical bytes');
    const r = await t.repair('capsules');
    assert.deepEqual(r.repaired, [{ path: P, third: 'filecoin', member: 'filecoin', from: 'home' }]);
    assert.deepEqual(r.refused, []); assert.deepEqual(r.summary, { objects: 1, repaired: 1, refused: 0 });
    assert.deepEqual([home.puts().length, swarm.puts().length, filecoin.puts().length], [1, 1, 2], 'exactly one rewrite, on the corrupted third');
    const v2 = await t.verify('capsules');
    assert.equal(v2.summary.CANONICAL_3, 1); assert.equal(v2.objects[0].verdict, 'CANONICAL_3');
    assert.equal(files(filecoin).get(P).toString(), HELLO.toString());
  });

  test('corrupt two thirds (differently) → DISPUTED: get refuses `integrity` with the verdict attached, repair refuses, and NO copy changes', async () => {
    const { t, home, swarm, filecoin } = three();
    await t.put(P, HELLO);
    corrupt(swarm, P, 'evil-one'); corrupt(filecoin, P, 'evil-two');
    const before = [home, swarm, filecoin].map(snapshot);
    const v = await t.verify('capsules');
    assert.equal(v.objects[0].verdict, 'DISPUTED'); assert.equal(v.objects[0].canonical, null); assert.equal(v.objects[0].reason, 'no_quorum'); assert.equal(v.summary.DISPUTED, 1);
    const e = await rejects(t.get(P));
    assert.equal(e.code, 'integrity'); assert.match(e.message, /^disputed:/); assert.equal(e.details.verdict.verdict, 'DISPUTED'); assert.equal(e.details.thirds.length, 3);
    const r = await t.repair('capsules');
    assert.deepEqual(r.repaired, []); assert.equal(r.refused.length, 1); assert.equal(r.refused[0].verdict, 'DISPUTED'); assert.match(r.refused[0].reason, /human judges/);
    assert.deepEqual([home, swarm, filecoin].map(snapshot), before, 'nothing was overwritten');
    assert.deepEqual([home.puts().length, swarm.puts().length, filecoin.puts().length], [1, 1, 1], 'no member was written again');
  });

  test('corrupt two thirds the SAME way, NO anchor → they outvote the honest home: the adapter follows the quorum and says so (the stated limit of a house without a witness)', async () => {
    const { t, swarm, filecoin } = three();
    await t.put(P, HELLO);
    corrupt(swarm, P, 'same-evil'); corrupt(filecoin, P, 'same-evil');
    const v = await t.verify('capsules');
    assert.equal(v.objects[0].verdict, 'CANONICAL_2_REPAIRING'); assert.deepEqual(v.objects[0].minority, ['home']); assert.equal(v.objects[0].canonical, hex(Buffer.from('same-evil')));
    assert.equal(verdictOf({ hashes: { home: hex(HELLO), swarm: hex(Buffer.from('same-evil')), filecoin: hex(Buffer.from('same-evil')) }, anchoredHash: hex(HELLO) }).verdict, 'DISPUTED', 'the pure verdict with the anchor on the minority is DISPUTED (quorum_contradicts_anchor)');
  });

  test('THIRDS-1 · two public thirds agreeing on EVIL against an honest home, the ANCHOR naming home → the adapter itself says DISPUTED (quorum_contradicts_anchor): get throws integrity, repair refuses, home keeps its bytes', async () => {
    // PAʻA's repro R3 (review 20 Dec 2026): the Swarm and Filecoin indexes live in the home failure domain, so "two thirds corrupted identically" is one attacker
    // rewriting two pointers; the anchor is the only witness outside the house — a quorum it contradicts is never followed, on verify, on repair, on get.
    const home = mem('home-db'); const swarm = mem('swarm'); const filecoin = mem('filecoin');
    const asked = [];
    const t = createThirdsStorage({ thirds: { home: [home], swarm, filecoin }, anchored: async (h) => { asked.push(h); return h === hex(HELLO); } });
    await t.put(P, HELLO);
    corrupt(swarm, P, 'same-evil'); corrupt(filecoin, P, 'same-evil');
    const before = [home, swarm, filecoin].map(snapshot);
    const v = await t.verify('capsules');
    assert.equal(v.objects[0].verdict, 'DISPUTED'); assert.equal(v.objects[0].reason, 'quorum_contradicts_anchor'); assert.equal(v.objects[0].canonical, null);
    assert.deepEqual(v.objects[0].agreeing, ['swarm', 'filecoin']); assert.deepEqual(v.objects[0].minority, ['home']);
    assert.ok(asked.includes(hex(Buffer.from('same-evil'))) && asked.includes(hex(HELLO)), 'the winning hash was looked up, then the minority');
    const e = await rejects(t.get(P));
    assert.equal(e.code, 'integrity'); assert.match(e.message, /^disputed:/); assert.equal(e.details.verdict.reason, 'quorum_contradicts_anchor');
    const r = await t.repair('capsules');
    assert.deepEqual(r.repaired, []); assert.equal(r.refused.length, 1); assert.equal(r.refused[0].verdict, 'DISPUTED');
    assert.deepEqual([home, swarm, filecoin].map(snapshot), before, 'home was NOT rewritten to the evil bytes; nothing changed');
    assert.equal(files(home).get(P).toString(), HELLO.toString());
    // the mirror case: home + swarm agree on EVIL, the cold third holds the anchored bytes → the lazy stop does not stand (the winner is not anchored), filecoin is read, DISPUTED
    const home2 = mem('home-db'); const swarm2 = mem('swarm'); const filecoin2 = mem('filecoin');
    const t2 = createThirdsStorage({ thirds: { home: [home2], swarm: swarm2, filecoin: filecoin2 }, anchored: async (h) => h === hex(HELLO) });
    await t2.put(P, HELLO); corrupt(home2, P, 'same-evil'); corrupt(swarm2, P, 'same-evil');
    assert.equal((await rejects(t2.get(P))).code, 'integrity');
    assert.equal(filecoin2.count('get'), 1, 'the cold third WAS read: an unanchored winner cannot stop the read early');
    assert.equal((await t2.verify('capsules')).objects[0].verdict, 'DISPUTED');
    // and when the anchor names the QUORUM, the quorum stands and the minority is repaired as usual
    const home3 = mem('home-db'); const swarm3 = mem('swarm'); const filecoin3 = mem('filecoin');
    const t3 = createThirdsStorage({ thirds: { home: [home3], swarm: swarm3, filecoin: filecoin3 }, anchored: async (h) => h === hex(HELLO) });
    await t3.put(P, HELLO); corrupt(filecoin3);
    assert.equal((await t3.verify('capsules')).objects[0].verdict, 'CANONICAL_2_REPAIRING');
    assert.deepEqual((await t3.repair('capsules')).repaired.map((x) => x.third), ['filecoin']);
    assert.equal((await t3.get(P)).toString(), HELLO.toString());
  });

  test('drop one copy → CANONICAL_2_REPAIRING (missing named) → repair rewrites it from the majority', async () => {
    const { t, home, swarm } = three();
    await t.put(P, HELLO);
    drop(home);
    const v = await t.verify('capsules');
    assert.equal(v.objects[0].verdict, 'CANONICAL_2_REPAIRING'); assert.deepEqual(v.objects[0].missing, ['home']); assert.equal(v.objects[0].thirds[0].status, 'missing');
    assert.equal((await t.get(P)).toString(), HELLO.toString());
    assert.equal(swarm.count('get') >= 1, true);
    const r = await t.repair('capsules');
    assert.deepEqual(r.repaired, [{ path: P, third: 'home', member: 'home-db', from: 'swarm' }]);
    assert.equal(files(home).get(P).toString(), HELLO.toString());
    assert.equal((await t.verify('capsules')).objects[0].verdict, 'CANONICAL_3');
  });

  test('1-1-1 without an anchor → DISPUTED, get refuses; 1-1-1 WITH an anchor → the anchored copy is canonical (CANONICAL_ANCHORED_REPAIRING), get returns it, repair rewrites the two others from it', async () => {
    const home = mem('home-db'); const swarm = mem('swarm'); const filecoin = mem('filecoin');
    const plain = createThirdsStorage({ thirds: { home: [home], swarm, filecoin } });
    await plain.put(P, HELLO);
    corrupt(home, P, 'home-drift'); corrupt(filecoin, P, 'cold-drift');
    assert.equal((await rejects(plain.get(P))).code, 'integrity');
    assert.equal((await plain.verify('capsules')).objects[0].verdict, 'DISPUTED');
    const asked = [];
    const anchored = createThirdsStorage({ thirds: { home: [home], swarm, filecoin }, anchored: async (h) => { asked.push(h); return h === hex(HELLO); } });
    assert.equal(anchored.describe().anchored, true);
    assert.equal((await anchored.get(P)).toString(), HELLO.toString(), 'the anchored copy (on swarm) is returned');
    assert.ok(asked.includes(hex(HELLO)), 'the anchor was asked about the hashes present');
    const v = await anchored.verify('capsules');
    assert.equal(v.objects[0].verdict, 'CANONICAL_ANCHORED_REPAIRING'); assert.equal(v.objects[0].by, 'anchor'); assert.equal(v.objects[0].canonical, hex(HELLO));
    assert.deepEqual(v.objects[0].agreeing, ['swarm']); assert.deepEqual(v.objects[0].minority, ['home', 'filecoin']);
    const r = await anchored.repair('capsules');
    assert.deepEqual(r.repaired.map((x) => [x.third, x.from]), [['home', 'swarm'], ['filecoin', 'swarm']]);
    assert.equal((await anchored.verify('capsules')).objects[0].verdict, 'CANONICAL_3');
  });

  test('with an anchor wired, every read and verify looks up the WINNING hash once (the others only when the winner is not anchored); without an anchor nothing is asked and the cheap path stays; the cold third is still not fetched when the two cheap ones agree and the anchor confirms', async () => {
    const { t: _t, home, swarm, filecoin } = three();
    const asked = [];
    const t = createThirdsStorage({ thirds: { home: [home], swarm, filecoin }, anchored: async (h) => { asked.push(h); return h === hex(HELLO); } });
    await t.put(P, HELLO);
    await t.get(P);
    assert.deepEqual(asked, [hex(HELLO)], 'one lookup: the winner');
    assert.deepEqual([home.count('get'), swarm.count('get'), filecoin.count('get')], [1, 1, 0], 'home + swarm agree and the anchor confirms → filecoin not fetched');
    await t.verify('capsules');
    assert.deepEqual(asked, [hex(HELLO), hex(HELLO)], 'verify: one lookup for the winner, the minority is empty');
    corrupt(filecoin);
    asked.length = 0;
    await t.verify('capsules');
    assert.deepEqual(asked, [hex(HELLO)], 'a 2/3 quorum whose winner is anchored asks nothing more');
    // an anchor that knows NONE of the hashes present decides nothing: the quorum stands (objects may predate the anchor)
    const blind = createThirdsStorage({ thirds: { home: [home], swarm, filecoin }, anchored: async () => false });
    assert.equal((await blind.verify('capsules')).objects[0].verdict, 'CANONICAL_2_REPAIRING');
    assert.equal((await blind.get(P)).toString(), HELLO.toString());
    // the anchor casts no vote: naming a hash no third holds (1-1-1) makes nothing canonical
    corrupt(home, P, 'drift');
    assert.equal((await createThirdsStorage({ thirds: { home: [home], swarm, filecoin }, anchored: async (h) => h === H('d') }).verify('capsules')).objects[0].verdict, 'DISPUTED');
    void _t;
  });

  test('THIRDS-2 · a hostile member that alters its returned Buffer after answering changes nothing: get() hands back the bytes it HASHED, and repair propagates only canonical bytes', async () => {
    const home = mem('home-db'); const swarm = mem('swarm'); const filecoin = mem('filecoin');
    const plain = createThirdsStorage({ thirds: { home: [home], swarm, filecoin } });
    await plain.put(P, HELLO);
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    // home answers the right bytes, then overwrites that very buffer 1 ms later — while the slow public third (a gateway round-trip) is still being read
    const mutating = { ...home, get: async (p) => { const b = await home.get(p); if (b) setTimeout(() => b.fill(0x58), 1); return b; } };
    const slow = { ...swarm, get: async (p) => { await sleep(15); return swarm.get(p); } };
    const t = createThirdsStorage({ thirds: { home: [mutating], swarm: slow, filecoin } });
    const got = await t.get(P);
    assert.equal(got.toString(), HELLO.toString(), 'the returned bytes are the hashed bytes, not the mutated buffer');
    assert.equal(hex(got), hex(HELLO));
    drop(filecoin);
    const r = await t.repair('capsules');
    assert.deepEqual(r.repaired.map((x) => x.third), ['filecoin']);
    await sleep(5);
    assert.equal(files(filecoin).get(P).toString(), HELLO.toString(), 'the repaired copy holds the canonical bytes, never the X bytes');
    // a member answering something that is not bytes (a string, an object) is an error vote, named — never hashed as a utf8 guess
    const stringy = { ...filecoin, get: async () => 'not bytes' };
    const t2 = createThirdsStorage({ thirds: { home: [home], swarm, filecoin: stringy } });
    const o = (await t2.verify('capsules')).objects[0];
    assert.deepEqual(o.thirds[2].members, [{ name: 'filecoin', hash: null, error: 'bad_bytes' }]); assert.equal(o.verdict, 'CANONICAL_2_REPAIRING');
  });

  test('THIRDS-3 · what a member LISTS is re-validated and scoped: escapes, non-strings and paths outside the asked prefix are counted under `rejected` per third, never thrown, and a scoped repair never touches another agent\'s objects', async () => {
    const home = mem('home-db'); const swarm = mem('swarm'); const filecoin = mem('filecoin');
    const plain = createThirdsStorage({ thirds: { home: [home], swarm, filecoin } });
    const X = 'capsules/agent-x/1-cap/capsule.json'; const Y = 'capsules/agent-y/1-cap/capsule.json';
    await plain.put(X, HELLO); await plain.put(Y, Buffer.from('y-bytes'));
    corrupt(filecoin, Y, 'y-rot'); // agent-y's cold copy is wrong — a repair scoped to agent-x must leave it alone
    const liar = { ...swarm, list: async (pre) => [...await swarm.list(pre), '../../../etc/passwd', 42, '/etc/passwd', Y, 'capsules/agent-x/../agent-y/1-cap/capsule.json', 'capsules/agent-xx/1-cap/capsule.json'] };
    const t = createThirdsStorage({ thirds: { home: [home], swarm: liar, filecoin } });
    const d = await t.listDetailed('capsules/agent-x');
    assert.deepEqual(d.paths.map((x) => x.path), [X]);
    assert.deepEqual(d.rejected, [{ third: 'swarm', n: 6 }]); assert.deepEqual(d.unavailable, []);
    const v = await t.verify('capsules/agent-x');
    assert.equal(v.summary.total, 1); assert.equal(v.objects[0].verdict, 'CANONICAL_3'); assert.deepEqual(v.rejected, [{ third: 'swarm', n: 6 }]);
    const r = await t.repair('capsules/agent-x');
    assert.deepEqual(r.repaired, []); assert.deepEqual(r.rejected, [{ third: 'swarm', n: 6 }]);
    assert.equal(files(filecoin).get(Y).toString(), 'y-rot', 'agent-y was not touched by a repair scoped to agent-x');
    assert.deepEqual(filecoin.puts(), [X, Y], 'no rewrite reached the cold third');
    // under the OPEN prefix a valid path a member merely claims is a claim to check, not hidden: it lists, verifies LOST (no third holds it) and is never written
    const all = await t.list('');
    assert.ok(all.includes(X) && all.includes(Y) && all.includes('capsules/agent-xx/1-cap/capsule.json'));
    assert.equal((await t.listDetailed('')).rejected[0].n, 4, 'under "" only the 4 malformed entries are rejected');
    const phantom = (await t.verify('')).objects.find((o) => o.path === 'capsules/agent-xx/1-cap/capsule.json');
    assert.equal(phantom.verdict, 'LOST'); assert.equal(phantom.reason, 'no_copies');
    assert.ok((await t.repair('')).refused.some((x) => x.path === phantom.path && x.verdict === 'LOST'));
    // a member whose list() is not an array is an unavailable third; honest thirds reject nothing
    const weird = { ...swarm, list: async () => 'nope' };
    const d2 = await createThirdsStorage({ thirds: { home: [home], swarm: weird, filecoin } }).listDetailed('capsules');
    assert.deepEqual(d2.unavailable, [{ third: 'swarm', class: 'bad_listing' }]); assert.deepEqual(d2.rejected, []); assert.equal(d2.paths.length, 2);
    assert.deepEqual((await plain.listDetailed('capsules')).rejected, [], 'honest thirds reject nothing');
  });

  test('THIRDS-4 · LOST is `unavailable` (thirds offline or absent), DISPUTED is `integrity` — and the Reserve\'s copies.mjs reads them as missing vs tampered', async () => {
    const home = mem('home-db'); const swarm = mem('swarm'); const filecoin = mem('filecoin');
    const plain = createThirdsStorage({ thirds: { home: [home], swarm, filecoin } });
    await plain.put(P, HELLO);
    // absent everywhere + one third offline → no copies, one error: LOST (no_copies) → unavailable, not integrity; absent everywhere and every third answered → null
    const t = createThirdsStorage({ thirds: { home: [home], swarm: down(swarm, ['get']), filecoin } });
    const gone = 'capsules/agent-x/9-cap/capsule.json';
    const e1 = await rejects(t.get(gone));
    assert.equal(e1.code, 'unavailable'); assert.equal(e1.details.verdict.verdict, 'LOST'); assert.equal(e1.details.verdict.reason, 'no_copies');
    assert.equal(await plain.get(gone), null, 'every third says missing → null');
    // a lone copy (two thirds offline) → LOST (below_quorum) → unavailable
    const t2 = createThirdsStorage({ thirds: { home: [home], swarm: down(swarm, ['get']), filecoin: down(filecoin, ['get']) } });
    const e2 = await rejects(t2.get(P));
    assert.equal(e2.code, 'unavailable'); assert.equal(e2.details.verdict.reason, 'below_quorum');
    // the Reserve's mapping (copies.mjs): only `integrity` is tampered; `unavailable` is a missing copy
    const { downloadCopy } = await import('../src/copies.mjs');
    const dir = await makeTmp('thirds-dl-');
    const dl = await downloadCopy({ adapter: t2, base: 'capsules/agent-x/1-cap', rels: ['capsule.json'], destDir: dir });
    assert.deepEqual(dl, { ok: false, missing: ['capsule.json'], tampered: [] }, 'LOST → missing, never tampered');
    corrupt(swarm, P, 'e1'); corrupt(filecoin, P, 'e2');
    const dl2 = await downloadCopy({ adapter: plain, base: 'capsules/agent-x/1-cap', rels: ['capsule.json'], destDir: dir });
    assert.deepEqual(dl2, { ok: false, missing: ['capsule.json'], tampered: ['capsule.json'] }, 'DISPUTED → integrity → tampered');
  });

  test('THIRDS-5 · check(): two thirds over ONE place (two fs adapters on the same directory, or one inside the other) are refused bad_adapter — at check() and before the first operation; distinct places pass; same-third replicas are not the question', async () => {
    const dir = await makeTmp('thirds-place-');
    const { mkdir } = await import('node:fs/promises');
    await mkdir(join(dir, 'a'), { recursive: true }); await mkdir(join(dir, 'a', 'nested'), { recursive: true }); await mkdir(join(dir, 'b'), { recursive: true });
    const same = createThirdsStorage({ thirds: { home: createFsStorage({ root: join(dir, 'a'), name: 'home-fs' }), swarm: createFsStorage({ root: join(dir, 'a'), name: 'swarm-fs' }), filecoin: mem('filecoin') } });
    const e = await rejects(same.check());
    assert.equal(e.code, 'bad_adapter'); assert.match(e.message, /two thirds share one place/); assert.deepEqual(e.details, { a: { third: 'home', member: 'home-fs' }, b: { third: 'swarm', member: 'swarm-fs' } });
    await assert.rejects(() => same.put(P, HELLO), { code: 'bad_adapter' });
    await assert.rejects(() => same.get(P), { code: 'bad_adapter' });
    await assert.rejects(() => same.verify('capsules'), { code: 'bad_adapter' });
    const nested = createThirdsStorage({ thirds: { home: createFsStorage({ root: join(dir, 'a'), name: 'home-fs' }), swarm: mem('swarm'), filecoin: createFsStorage({ root: join(dir, 'a', 'nested'), name: 'cold-fs' }) } });
    await assert.rejects(() => nested.check(), { code: 'bad_adapter', message: /home-fs.*cold-fs|cold-fs.*home-fs/ });
    const sameId = createThirdsStorage({ thirds: { home: createMemStorage({ id: 'one', name: 'h' }), swarm: createMemStorage({ id: 'one', name: 's' }), filecoin: mem('filecoin') } });
    await assert.rejects(() => sameId.check(), { code: 'bad_adapter' });
    const fine = createThirdsStorage({ thirds: { home: [createFsStorage({ root: join(dir, 'a'), name: 'home-fs' }), createFsStorage({ root: join(dir, 'a', 'nested'), name: 'home-fs-2' })], swarm: createFsStorage({ root: join(dir, 'b'), name: 'swarm-fs' }), filecoin: mem('filecoin') } });
    assert.deepEqual(await fine.check(), { ok: true, thirds: 3, members: 4 }, 'two replicas of ONE third may nest: that is one vote either way');
    await fine.put(P, HELLO);
    assert.equal((await fine.get(P)).toString(), HELLO.toString());
  });

  test('an anchor that names a hash NO third holds decides nothing: 1-1-1 stays DISPUTED', async () => {
    const { t: _t, home, swarm, filecoin } = three();
    const t = createThirdsStorage({ thirds: { home: [home], swarm, filecoin }, anchored: async (h) => h === H('f') });
    await t.put(P, HELLO); corrupt(home, P, 'x'); corrupt(filecoin, P, 'y');
    assert.equal((await t.verify('capsules')).objects[0].verdict, 'DISPUTED');
    assert.equal((await rejects(t.get(P))).code, 'integrity');
    void _t;
  });

  test('a member that refuses its own copy with `integrity` (as swarm/filecoin do for altered bytes) is a wrong copy for the vote — named in members, repaired like any other', async () => {
    const home = mem('home-db'); const swarm = mem('swarm'); const filecoin = mem('filecoin');
    const refusing = { ...filecoin, get: async (p) => { if (p === P) throw new ReserveError('integrity', 'copy does not hash to its stored hash'); return filecoin.get(p); } };
    const t = createThirdsStorage({ thirds: { home: [home], swarm, filecoin: refusing } });
    await t.put(P, HELLO);
    const v = await t.verify('capsules');
    assert.equal(v.objects[0].verdict, 'CANONICAL_2_REPAIRING'); assert.deepEqual(v.objects[0].missing, ['filecoin']);
    assert.deepEqual(v.objects[0].thirds[2].members, [{ name: 'filecoin', hash: null, error: 'integrity' }]); assert.equal(v.objects[0].thirds[2].status, 'error');
    assert.equal((await t.get(P)).toString(), HELLO.toString());
    const r = await t.repair('capsules');
    assert.deepEqual(r.repaired.map((x) => x.third), ['filecoin']);
  });

  test('a member whose rewrite fails during repair is listed under refused with its class; the others are still repaired', async () => {
    const h1 = mem('home-a'); const h2 = mem('home-b'); const swarm = mem('swarm'); const filecoin = mem('filecoin');
    const t0 = createThirdsStorage({ thirds: { home: [h1, h2], swarm, filecoin } });
    await t0.put(P, HELLO); corrupt(filecoin); drop(h2); // home still votes (h1 answers), swarm agrees → canonical; filecoin is the minority and is DOWN for writes
    const t = createThirdsStorage({ thirds: { home: [h1, h2], swarm, filecoin: down(filecoin, ['put']) } });
    const r = await t.repair('capsules');
    assert.deepEqual(r.repaired, [{ path: P, third: 'home', member: 'home-b', from: 'home' }]);
    assert.deepEqual(r.refused, [{ path: P, third: 'filecoin', member: 'filecoin', reason: 'the member refused the rewrite', class: 'offline' }]);
    assert.equal(r.summary.refused, 1);
  });

  test('verify over many objects: summary counts add up; LOST objects (every copy gone but one dropped… none) and a prefix that matches nothing', async () => {
    const { t, home, swarm, filecoin } = three();
    const base = 'capsules/agent-x/2-cap';
    for (const rel of ['capsule.json', 'capsule.sig', 'manifest.enc', 'chunks/aa.chunk', 'chunks/bb.chunk']) await t.put(`${base}/${rel}`, Buffer.from(rel));
    corrupt(swarm, `${base}/capsule.sig`); // 2/3
    corrupt(home, `${base}/manifest.enc`, 'm1'); corrupt(filecoin, `${base}/manifest.enc`, 'm2'); // 1-1-1
    drop(home, `${base}/chunks/aa.chunk`); drop(swarm, `${base}/chunks/aa.chunk`); // 1 copy left
    const v = await t.verify(base);
    assert.equal(v.summary.total, 5);
    assert.equal(v.summary.CANONICAL_3 + v.summary.CANONICAL_2_REPAIRING + v.summary.CANONICAL_ANCHORED_REPAIRING + v.summary.DISPUTED + v.summary.LOST, 5);
    const by = Object.fromEntries(v.objects.map((o) => [o.path.slice(base.length + 1), o.verdict]));
    assert.deepEqual(by, { 'capsule.json': 'CANONICAL_3', 'capsule.sig': 'CANONICAL_2_REPAIRING', 'manifest.enc': 'DISPUTED', 'chunks/aa.chunk': 'LOST', 'chunks/bb.chunk': 'CANONICAL_3' });
    assert.ok(VERDICTS.every((k) => Number.isInteger(v.summary[k])));
    const r = await t.repair(base);
    assert.deepEqual(r.repaired.map((x) => x.path.slice(base.length + 1)), ['capsule.sig']);
    assert.deepEqual(r.refused.map((x) => [x.path.slice(base.length + 1), x.verdict]), [['chunks/aa.chunk', 'LOST'], ['manifest.enc', 'DISPUTED']]);
    assert.equal(files(filecoin).get(`${base}/chunks/aa.chunk`).toString(), 'chunks/aa.chunk', 'the lone LOST copy is untouched');
    assert.deepEqual((await t.verify('nothing/here')).summary.total, 0);
  });
});

describe('thirds · a third is a failure domain: many members, ONE vote (law L25 i)', () => {
  test('home ×3 with one bad member: home\'s answer is its majority hash — the object is CANONICAL_3, and repair rewrites only the bad member', async () => {
    const h1 = mem('home-pg-1'); const h2 = mem('home-pg-2'); const h3 = mem('home-sqlite'); const swarm = mem('swarm'); const filecoin = mem('filecoin');
    const t = createThirdsStorage({ thirds: { home: [h1, h2, h3], swarm, filecoin } });
    const r = await t.put(P, HELLO);
    assert.equal(r.accepted, 3); assert.equal(r.thirds.home.members.length, 3); assert.equal(r.thirds.home.uri.split('+').length, 3);
    corrupt(h2, P, 'replica-drift');
    const v = await t.verify('capsules');
    const home = v.objects[0].thirds[0];
    assert.equal(home.hash, hex(HELLO)); assert.equal(home.status, 'ok');
    assert.deepEqual(home.members.map((m) => [m.name, m.hash === hex(HELLO)]), [['home-pg-1', true], ['home-pg-2', false], ['home-sqlite', true]]);
    assert.equal(v.objects[0].verdict, 'CANONICAL_3', 'home still casts its one vote, with the majority of its members');
    const rep = await t.repair('capsules');
    assert.deepEqual(rep.repaired, [{ path: P, third: 'home', member: 'home-pg-2', from: 'home' }]);
    assert.deepEqual([h1.puts().length, h2.puts().length, h3.puts().length, swarm.puts().length, filecoin.puts().length], [1, 2, 1, 1, 1]);
    assert.equal((await t.place()).places[0].ids.length, 3, 'three member places, ONE third');
    assert.equal((await t.place()).places.length, 3);
  });

  test('home ×2 split (its members disagree): home ABSTAINS — no vote, status abstain; swarm + filecoin decide (CANONICAL_2_REPAIRING); repair fixes the wrong member only', async () => {
    const h1 = mem('home-a'); const h2 = mem('home-b'); const swarm = mem('swarm'); const filecoin = mem('filecoin');
    const t = createThirdsStorage({ thirds: { home: [h1, h2], swarm, filecoin } });
    await t.put(P, HELLO);
    corrupt(h2, P, 'split');
    const v = await t.verify('capsules');
    const home = v.objects[0].thirds[0];
    assert.equal(home.hash, null); assert.equal(home.status, 'abstain');
    assert.equal(v.objects[0].verdict, 'CANONICAL_2_REPAIRING'); assert.deepEqual(v.objects[0].missing, ['home']);
    assert.equal((await t.get(P)).toString(), HELLO.toString());
    const rep = await t.repair('capsules');
    assert.deepEqual(rep.repaired, [{ path: P, third: 'home', member: 'home-b', from: 'swarm' }]);
    assert.deepEqual([h1.puts().length, h2.puts().length], [1, 2]);
    assert.deepEqual(thirdAnswer([{ hash: H('a') }, { hash: H('b') }]), { hash: null, status: 'abstain' });
    assert.deepEqual(thirdAnswer([{ hash: H('a') }, { hash: null }]), { hash: H('a'), status: 'ok' }, 'one answering member of two is that member\'s hash (a replica being rebuilt does not silence the house)');
    assert.deepEqual(thirdAnswer([{ hash: null }, { hash: null }]), { hash: null, status: 'missing' });
    assert.deepEqual(thirdAnswer([{ hash: null, error: 'offline' }, { hash: null }]), { hash: null, status: 'error' });
  });

  test('home ×2 split with swarm and filecoin ALSO disagreeing → nothing decides: DISPUTED, get refuses', async () => {
    const h1 = mem('home-a'); const h2 = mem('home-b'); const swarm = mem('swarm'); const filecoin = mem('filecoin');
    const t = createThirdsStorage({ thirds: { home: [h1, h2], swarm, filecoin } });
    await t.put(P, HELLO); corrupt(h2, P, 'split'); corrupt(filecoin, P, 'cold');
    assert.equal((await t.verify('capsules')).objects[0].verdict, 'DISPUTED');
    assert.equal((await rejects(t.get(P))).code, 'integrity');
  });

  test('home ×2 and nothing else: ONE place, ONE third, quorum 2 unreachable — describe says so, every put is refused put_failed with the report, and the two home copies are still written honestly', async () => {
    const h1 = mem('home-a'); const h2 = mem('home-b');
    const t = createThirdsStorage({ thirds: { home: [h1, h2] } });
    assert.equal(t.describe().quorum_reachable, false);
    const pl = await t.place();
    assert.equal(pl.places.length, 1); assert.deepEqual(pl.places[0], { third: 'home', ids: ['mem:home-a', 'mem:home-b'] });
    const e = await rejects(t.put(P, HELLO));
    assert.equal(e.code, 'put_failed'); assert.match(e.message, /unreachable with 1 third/); assert.equal(e.details.accepted, 1); assert.equal(e.details.thirds.home.ok, true);
    assert.deepEqual([h1.puts(), h2.puts()], [[P], [P]]);
    const g = await rejects(t.get(P));
    assert.equal(g.code, 'unavailable', 'two replicas in one house are one vote: no quorum, no bytes — LOST (below quorum), not a tamper verdict');
    const q1 = createThirdsStorage({ thirds: { home: [h1, h2] }, quorum: 1 });
    assert.equal((await q1.get(P)).toString(), HELLO.toString(), 'a steward who CHOOSES quorum 1 gets it — in the open (describe)');
    assert.equal(q1.describe().quorum, 1);
  });

  test('place(): two thirds adapters over the same members are ONE place; a different member set is another', async () => {
    const a = mem('a'); const b = mem('b'); const c = mem('c'); const d = mem('d');
    const p1 = await createThirdsStorage({ thirds: { home: a, swarm: b, filecoin: c } }).place();
    const p2 = await createThirdsStorage({ thirds: { home: a, swarm: b, filecoin: c }, name: 'other' }).place();
    const p3 = await createThirdsStorage({ thirds: { home: a, swarm: b, filecoin: d } }).place();
    assert.equal(p1.id, p2.id); assert.notEqual(p1.id, p3.id);
  });
});

describe('thirds · union views, uri, proof', () => {
  test('has/list are the union; listDetailed says who holds what; a third that cannot list is named as unavailable and does not hide the others; list throws only when EVERY third fails', async () => {
    const home = mem('home-db'); const swarm = mem('swarm'); const filecoin = mem('filecoin');
    const t = createThirdsStorage({ thirds: { home: [home], swarm, filecoin } });
    await t.put('capsules/x/1-a/capsule.json', HELLO);
    await filecoin.put('capsules/x/1-a/only-cold', Buffer.from('c'));
    assert.deepEqual(await t.list('capsules/x'), ['capsules/x/1-a/capsule.json', 'capsules/x/1-a/only-cold']);
    assert.equal(await t.has('capsules/x/1-a/only-cold'), true);
    const d = await t.listDetailed('capsules/x/');
    assert.equal(d.prefix, 'capsules/x');
    assert.deepEqual(d.paths, [
      { path: 'capsules/x/1-a/capsule.json', held_by: ['home', 'swarm', 'filecoin'], missing_from: [] },
      { path: 'capsules/x/1-a/only-cold', held_by: ['filecoin'], missing_from: ['home', 'swarm'] },
    ]);
    assert.deepEqual(d.unavailable, []);
    const t2 = createThirdsStorage({ thirds: { home: [home], swarm: down(swarm, ['list']), filecoin } });
    const d2 = await t2.listDetailed('capsules');
    assert.deepEqual(d2.unavailable, [{ third: 'swarm', class: 'offline' }]);
    assert.equal(d2.paths.length, 2);
    assert.equal((await t2.list('capsules')).length, 2, 'an unreachable third does not hide the others');
    const t3 = createThirdsStorage({ thirds: { home: [down(home, ['list'])], swarm: down(swarm, ['list']), filecoin: down(filecoin, ['list']) } });
    await assert.rejects(() => t3.list('capsules'), { code: 'list_failed' });
    const v = await t2.verify('capsules');
    assert.deepEqual(v.unavailable, [{ third: 'swarm', class: 'offline' }]);
  });

  test('a member whose get() fails (offline) is named in members with its class and counts as no answer', async () => {
    const home = mem('home-db'); const swarm = mem('swarm'); const filecoin = mem('filecoin');
    const t0 = createThirdsStorage({ thirds: { home: [home], swarm, filecoin } });
    await t0.put(P, HELLO);
    const t = createThirdsStorage({ thirds: { home: [home], swarm: down(swarm, ['get']), filecoin } });
    assert.equal((await t.get(P)).toString(), HELLO.toString());
    const o = (await t.verify('capsules')).objects[0];
    assert.equal(o.verdict, 'CANONICAL_2_REPAIRING'); assert.deepEqual(o.thirds[1].members, [{ name: 'swarm', hash: null, error: 'offline' }]); assert.equal(o.thirds[1].status, 'error');
  });

  test('proof(base): the minimum runway across the thirds that implement proof(), each named; thirds without proof() are listed under not_reported; a failing proof is ok:false', async () => {
    const home = mem('home-db'); const swarm = mem('swarm'); const filecoin = mem('filecoin');
    const cold = { ...filecoin, proof: async () => ({ ok: true, runway_days: 40 }) };
    const warm = { ...swarm, proof: async () => ({ ok: true, runway_days: 12 }) };
    const t = createThirdsStorage({ thirds: { home: [home], swarm: warm, filecoin: cold } });
    const p = await t.proof('capsules/agent-x/1-cap');
    assert.deepEqual(p, { ok: true, runway_days: 12, thirds: { swarm: { ok: true, runway_days: 12 }, filecoin: { ok: true, runway_days: 40 } }, not_reported: ['home'] });
    const t2 = createThirdsStorage({ thirds: { home: [home], swarm: warm, filecoin: { ...filecoin, proof: async () => ({ ok: false }) } } });
    const p2 = await t2.proof('capsules/agent-x/1-cap');
    assert.equal(p2.ok, false); assert.equal(p2.runway_days, 12); assert.deepEqual(p2.thirds.filecoin, { ok: false });
    const t3 = createThirdsStorage({ thirds: { home: [home], swarm: warm, filecoin: { ...filecoin, proof: async () => { throw new ReserveError('deal_gone', 'x'); } } } });
    assert.deepEqual((await t3.proof('capsules')).thirds.filecoin, { ok: false, class: 'deal_gone' });
    assert.deepEqual(await createThirdsStorage({ thirds: { home: [home], swarm, filecoin } }).proof('capsules'), { ok: true, thirds: {}, not_reported: ['home', 'swarm', 'filecoin'] });
    await assert.rejects(() => t.proof('../x'), { code: 'path_escape' });
  });
});

describe('thirds · the whole Reserve resting onto a thirds adapter', () => {
  test('rest → every capsule object is CANONICAL_3 across the three thirds; wake restores from it; a corrupted cold copy is repaired and the wake still works', async () => {
    const home = mem('home-db'); const swarm = mem('swarm'); const filecoin = mem('filecoin');
    const thirds = createThirdsStorage({ thirds: { home: [home], swarm, filecoin } });
    const w = await makeWorld({ plainKeys: true, storageOverride: () => [thirds, createMemStorage({ id: 'beside-thirds-mem' })] });
    worlds.push(w);
    await w.reserve.rest('aria');
    const e = w.reserve.get('aria');
    const base = objectBase(e.agent_ref, e.head.seq, e.head.capsule_id);
    const v = await thirds.verify(base);
    assert.ok(v.summary.total >= 4, 'header, signature, manifest and chunks: ' + v.summary.total);
    assert.equal(v.summary.CANONICAL_3, v.summary.total, 'every object agrees on all three thirds');
    assert.deepEqual([home.puts().length, swarm.puts().length, filecoin.puts().length], [v.summary.total, v.summary.total, v.summary.total]);
    const chunk = (await thirds.list(base)).find((p) => p.includes('/chunks/'));
    corrupt(filecoin, chunk, 'bit-rot');
    assert.equal((await thirds.verify(base)).summary.CANONICAL_2_REPAIRING, 1);
    const r = await thirds.repair(base);
    assert.deepEqual(r.repaired.map((x) => [x.path, x.third]), [[chunk, 'filecoin']]);
    assert.equal((await thirds.verify(base)).summary.CANONICAL_3, v.summary.total);
    const out = await w.reserve.wake(wakeA(w, { session: 's-thirds' }));
    assert.equal(out.receipt.wake.hydrate, 'project');
    assert.ok(out.receipt.detail.restore.probes.every((p) => p.ok));
  });
});
