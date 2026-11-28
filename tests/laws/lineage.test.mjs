// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// LAW L14 — LINEAGE IS SACRED (Agent Pack law 2): fork.json only ever APPENDS a link; a break is an error, never repaired in silence. Test id: laws/lineage.
//   · THE DOOR KIT, through the real `ohana agent adopt`: a pack whose chain is broken (a middle link removed, two links swapped, a link renamed, `forked_from` not the link before the agent, `tree_root`
//     not in the lineage, the chain truncated) → exit 3 and NOTHING written; the same pack adopted twice is a no-op that never touches the owner's edits; a pack whose slug already holds ANOTHER lineage → exit 3
//     (the owner's fork.json unchanged) unless `--as <new-slug>` — after which both lineages are intact and the new one is exactly one link longer than the pack's; a hand-edited agents/<slug>/fork.json
//     makes `ohana doctor` fail; re-running init / door add / doctor never rewrites a fork.json
//   · THE RESERVE, in process: in a live (and in a woken) sandbox, a link removed / the chain truncated / two links swapped / a link renamed / the lineage emptied or removed / invalid JSON →
//     `rest` ends in lineage_break, the agent is QUARANTINED, no capsule is made, no copy is touched, the registry still holds the unbroken chain; APPENDING a link rests fine and becomes the new baseline
//     (and from then on the shorter chain is a break). The same through the command line of a generated door.
//   · `validateForkJson` accepts an append and rejects each STRUCTURAL rewrite — and the test says what it cannot see alone (a rename of a middle link): that is what the Reserve's comparison with history is for
// MUTATION TWINS: a checker that only compares lengths MISSES a rename and a swap, the one here catches both; a copy of the Reserve with its lineage comparison removed rests a renamed chain — the same property is red.
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { STARTER_PACK, tmp, dirHash, listFiles } from '../lib/env.mjs';
import { ohana } from '../lib/proc.mjs';
import { buildDoor, readJson } from '../lib/door.mjs';
import { reserveMutant } from '../lib/no-ai-delete-helpers.mjs';
import { miniWorld } from '../lib/reserve-mini.mjs';
import { validateForkJson } from '../../packages/door-kit/src/kit/agents.mjs';
import { closeWorld, makeWorld } from '../../packages/reserve/test/helpers/world.mjs';
import { cleanupAfterAll } from '../../packages/reserve/test/helpers/tmp.mjs';

cleanupAfterAll();
const worlds = [];
const world = async (o = {}) => { const w = await makeWorld({ plainKeys: true, ...o }); worlds.push(w); return w; };
after(async () => { for (const w of worlds) await closeWorld(w); });

// ───────────────────────────────────────── the rule, as two checkers ─────────────────────────────────────────
/** The law: the new chain starts with the whole old chain, in order, and adds only at the end. */
export const appendOnly = (prev, next) => Array.isArray(next) && next.length >= prev.length && prev.every((x, i) => next[i] === x);
/** The tempting shortcut — "it must not get shorter" — which a rename or a swap walks straight through. */
export const lengthOnly = (prev, next) => Array.isArray(next) && next.length >= prev.length;

const CHAIN = ['shaka', 'sysadmin', 'aria'];
/** every way to break ['shaka','sysadmin','aria'] and the one way to extend it */
const REWRITES = {
  'a middle link removed': (l) => ['shaka', 'aria'],
  'the chain truncated': (l) => ['shaka'],
  'two links swapped': (l) => ['sysadmin', 'shaka', 'aria'],
  'a link renamed': (l) => ['shaka', 'someone-else', 'aria'],
  'the root renamed': (l) => ['somebody', 'sysadmin', 'aria'],
  'the lineage emptied': () => [],
  'a link prepended': (l) => ['newcomer', ...l],
};
const APPENDS = { 'one link appended': (l) => [...l, 'pip'], 'two links appended': (l) => [...l, 'pip', 'pop'] };

describe('laws/lineage (L14) — the rule, and a checker that cannot be fooled by length', () => {
  it('L14 · MUTATION: a length-only checker MISSES a rename and a swap (same length) — the append-only checker catches every rewrite and accepts every append', () => {
    const missed = Object.entries(REWRITES).filter(([, f]) => lengthOnly(CHAIN, f(CHAIN))).map(([k]) => k);
    assert.deepEqual(missed.sort(), ['a link prepended', 'a link renamed', 'the root renamed', 'two links swapped'].sort(), 'what a length comparison cannot see');
    const caught = Object.entries(REWRITES).filter(([, f]) => !appendOnly(CHAIN, f(CHAIN))).map(([k]) => k);
    assert.deepEqual(caught.sort(), Object.keys(REWRITES).sort(), 'every rewrite is caught by the real rule');
    for (const [k, f] of Object.entries(APPENDS)) assert.ok(appendOnly(CHAIN, f(CHAIN)), k + ' is an append');
    assert.ok(appendOnly(CHAIN, [...CHAIN]), 'the same chain is not a break');
    assert.equal(appendOnly(CHAIN, 'shaka,sysadmin,aria'), false); assert.equal(appendOnly(CHAIN, undefined), false);
  });

  it('L14 · validateForkJson accepts an append and rejects every STRUCTURAL rewrite of a pack\'s fork.json (a link removed, truncated, swapped, a parent renamed, the tail changed, tree_root outside the chain)', () => {
    const fork = (over = {}) => ({ slug: 'aria', parent: 'sysadmin', tree_root: 'shaka', born: '2026-11-28', forked_from: 'sysadmin', forks: [], lineage: [...CHAIN], ...over });
    assert.deepEqual(validateForkJson(fork()), [], 'the sound chain');
    // an append = a fork of aria: a NEW pack whose chain is the old one plus its own slug
    assert.deepEqual(validateForkJson(fork({ slug: 'pip', parent: 'aria', forked_from: 'aria', lineage: [...CHAIN, 'pip'] })), []);
    assert.deepEqual(validateForkJson(fork({ slug: 'pop', parent: 'pip', forked_from: 'pip', lineage: [...CHAIN, 'pip', 'pop'] })), []);
    const rejected = {
      'a middle link removed': fork({ lineage: ['shaka', 'aria'] }),
      'the chain truncated': fork({ lineage: ['shaka'] }),
      'two links swapped': fork({ lineage: ['sysadmin', 'shaka', 'aria'] }),
      'the parent renamed': fork({ lineage: ['shaka', 'someone-else', 'aria'] }),
      'the tail replaced': fork({ lineage: ['shaka', 'sysadmin', 'aria2'] }),
      'tree_root outside the chain': fork({ tree_root: 'nobody' }),
      'forked_from is not the link before the agent': fork({ forked_from: 'shaka' }),
      'the lineage emptied': fork({ lineage: [] }),
      'the lineage missing': (() => { const f = fork(); delete f.lineage; return f; })(),
      'not an object': 'lineage',
    };
    for (const [name, f] of Object.entries(rejected)) assert.ok(validateForkJson(f).length >= 1, name + ' must be rejected');
    // the honest limit: from ONE file the kit can only see inconsistencies; a rename of a link that is neither the root, the parent nor the agent is consistent in itself.
    // It is the comparison with HISTORY — the Reserve's registry, the adopt flow's existing fork.json — that catches it (below).
    const longChain = fork({ slug: 'dee', parent: 'cee', forked_from: 'cee', lineage: ['shaka', 'aaa', 'bbb', 'cee', 'dee'] });
    assert.deepEqual(validateForkJson(longChain), []);
    assert.deepEqual(validateForkJson({ ...longChain, lineage: ['shaka', 'aaa', 'zzz', 'cee', 'dee'] }), [], 'a renamed middle link passes the structural check on its own — which is why history must be compared');
    assert.equal(appendOnly(longChain.lineage, ['shaka', 'aaa', 'zzz', 'cee', 'dee']), false, 'and the append-only rule catches it');
  });
});

// ───────────────────────────────────────── the door kit: ohana agent adopt ─────────────────────────────────────────
describe('laws/lineage (L14) — ohana agent adopt', () => {
  const S = {};
  before(() => {
    S.base = tmp(null, 'ohana-l14-');
    S.root = join(S.base, 'door');
  });
  after(() => { rmSync(S.base, { recursive: true, force: true }); });

  /** the starter pack, with its chain replaced (and the deliberate fake secret removed, so only the lineage is under test) */
  const pack = (name, chain) => {
    const d = join(S.base, 'pack-' + name);
    cpSync(STARTER_PACK, d, { recursive: true });
    rmSync(join(d, 'memory', 'hot'), { recursive: true, force: true });
    const f = readJson(join(d, 'fork.json'));
    Object.assign(f, { slug: 'aria', parent: 'sysadmin', tree_root: 'shaka', forked_from: 'sysadmin', lineage: ['shaka', 'sysadmin', 'aria'] });
    chain(f);
    writeFileSync(join(d, 'fork.json'), JSON.stringify(f, null, 2) + '\n');
    return d;
  };
  const agentsHash = () => dirHash(S.root);

  it('L14 · a pack with a broken chain is refused with exit 3 and NOTHING is written: a middle link removed, two links swapped, a link renamed, forked_from wrong, tree_root outside the chain, truncated, emptied', async () => {
    const init = await ohana(['init', S.root, '--yes', '--name', 'Lineage Door', '--origin', 'https://lineage-door.example.org', '--owner', 'Example Owner', '--site-dir', 'public']);
    assert.equal(init.code, 0, init.err);
    const cases = {
      'a middle link removed': (f) => { f.lineage = ['shaka', 'aria']; },
      'two links swapped': (f) => { f.lineage = ['sysadmin', 'shaka', 'aria']; },
      'a link renamed': (f) => { f.lineage = ['shaka', 'other', 'aria']; },
      'forked_from is not the link before the agent': (f) => { f.forked_from = 'shaka'; },
      'tree_root is not in the lineage': (f) => { f.tree_root = 'nobody'; },
      'the chain truncated': (f) => { f.lineage = ['shaka']; },
      'the lineage emptied': (f) => { f.lineage = []; },
      'the lineage missing': (f) => { delete f.lineage; },
    };
    const before = agentsHash();
    for (const [name, mut] of Object.entries(cases)) {
      const r = await ohana(['agent', 'adopt', pack('bad', mut), '--as', 'newcomer', '-C', S.root]);
      assert.equal(r.code, 3, name + ': ' + r.out + r.err);
      assert.match(r.err + r.out, /refused/, name);
      assert.ok(!/\bat .*\.mjs:\d+|Error:/.test(r.err + r.out), name + ': no stack trace');
      assert.equal(agentsHash(), before, name + ': nothing was written');
      assert.ok(!existsSync(join(S.root, 'agents', 'newcomer')), name + ': no agent folder');
      rmSync(join(S.base, 'pack-bad'), { recursive: true, force: true });
    }
    // a pack with NO fork.json at all has no whakapapa: refused too
    const none = pack('none', () => {}); rmSync(join(none, 'fork.json'));
    const r = await ohana(['agent', 'adopt', none, '-C', S.root]);
    assert.equal(r.code, 3); assert.equal(agentsHash(), before);
  });

  it('L14 · a sound pack is adopted with exactly ONE more link; adopting it AGAIN is a no-op that never touches what the owner edited since', async () => {
    const good = pack('good', () => {});
    const a = await ohana(['agent', 'adopt', good, '-C', S.root]);
    assert.equal(a.code, 0, a.err + a.out);
    const fork = readJson(join(S.root, 'agents', 'aria', 'fork.json'));
    assert.deepEqual(fork.lineage, ['shaka', 'sysadmin', 'aria', 'aria'], 'the pack\'s chain, then this door\'s own link');
    assert.ok(appendOnly(['shaka', 'sysadmin', 'aria'], fork.lineage) && fork.lineage.length === 4);
    // the owner edits the soul and the skills
    const soul = join(S.root, 'agents', 'aria', 'SOUL.md');
    writeFileSync(soul, readFileSync(soul, 'utf8') + '\n- The owner added this line after adoption.\n');
    mkdirSync(join(S.root, 'agents', 'aria', 'skills', 'mine'), { recursive: true }); writeFileSync(join(S.root, 'agents', 'aria', 'skills', 'mine', 'SKILL.md'), '# mine\n');
    const before = { all: agentsHash(), soul: readFileSync(soul), fork: readFileSync(join(S.root, 'agents', 'aria', 'fork.json')) };
    const b = await ohana(['agent', 'adopt', good, '-C', S.root]);
    assert.equal(b.code, 0, b.err + b.out);
    assert.match(b.out, /already adopted/);
    assert.deepEqual(readFileSync(soul), before.soul, 'the owner\'s edit is untouched');
    assert.deepEqual(readFileSync(join(S.root, 'agents', 'aria', 'fork.json')), before.fork, 'fork.json is byte-identical');
    assert.equal(agentsHash(), before.all, 'a second adoption changed nothing at all');
  });

  it('L14 · a pack whose slug already holds ANOTHER lineage is refused (exit 3, the owner\'s fork.json unchanged) — adopted with --as <new-slug> both lineages are intact and the new one is exactly one link longer than its pack\'s', async () => {
    const before = agentsHash();
    const ariaFork = readFileSync(join(S.root, 'agents', 'aria', 'fork.json'));
    const other = pack('other', (f) => { f.lineage = ['shaka', 'aria']; f.parent = 'shaka'; f.forked_from = 'shaka'; });
    const refused = await ohana(['agent', 'adopt', other, '-C', S.root]);
    assert.equal(refused.code, 3, refused.out + refused.err);
    assert.match(refused.err + refused.out, /different lineage|rewrite history/);
    assert.equal(agentsHash(), before, 'nothing written');
    const as = await ohana(['agent', 'adopt', other, '--as', 'second', '-C', S.root]);
    assert.equal(as.code, 0, as.err + as.out);
    assert.deepEqual(readFileSync(join(S.root, 'agents', 'aria', 'fork.json')), ariaFork, 'the first lineage is intact, byte for byte');
    const second = readJson(join(S.root, 'agents', 'second', 'fork.json'));
    assert.deepEqual(second.lineage, ['shaka', 'aria', 'second']);
    assert.equal(second.lineage.length, readJson(join(other, 'fork.json')).lineage.length + 1, 'exactly one more link than the pack had');
    assert.ok(appendOnly(readJson(join(other, 'fork.json')).lineage, second.lineage));
    assert.deepEqual(second.forks, []);
  });

  it('L14 · a hand-edited agents/<slug>/fork.json that drops a link fails `ohana doctor` (exit ≠ 0, names the pack); init / door add / doctor never rewrite one', async () => {
    const f = join(S.root, 'agents', 'second', 'fork.json');
    const sound = readFileSync(f);
    for (const cmd of [['init', '--full'], ['door', 'add'], ['doctor']]) { const r = await ohana([...cmd, '-C', S.root]); assert.ok([0, 1].includes(r.code), cmd.join(' ') + ': ' + r.err + r.out.slice(0, 200)); assert.deepEqual(readFileSync(f), sound, cmd.join(' ') + ' left fork.json alone'); }
    const broken = readJson(f); broken.lineage = ['shaka', 'second'];
    writeFileSync(f, JSON.stringify(broken, null, 2) + '\n');
    const d = await ohana(['doctor', '-C', S.root]);
    assert.notEqual(d.code, 0, 'the doctor must go red on a broken chain: ' + d.out.slice(-300));
    assert.match(d.out + d.err, /second/, 'it names the pack');
    assert.match(d.out + d.err, /chain|lineage|link/i);
    writeFileSync(f, sound);
    const back = await ohana(['doctor', '-C', S.root]);
    assert.ok([0, 1].includes(back.code), 'restored: the doctor is not red about lineage any more: ' + back.out.slice(-200));
  });
});

// ───────────────────────────────────────── the Reserve ─────────────────────────────────────────
describe('laws/lineage (L14) — the Reserve refuses a rest that rewrites history', () => {
  const forkOf = (w, n = 1) => join(w.sandboxRoot, 'aria', `g${String(n).padStart(4, '0')}`, 'core', 'fork.json');
  const REWRITE_CASES = {
    'a link removed': (f) => { f.lineage = ['shaka', 'aria']; },
    'the chain truncated': (f) => { f.lineage = ['shaka']; },
    'two links swapped': (f) => { f.lineage = ['sysadmin', 'shaka', 'aria']; },
    'a link renamed': (f) => { f.lineage = ['shaka', 'someone-else', 'aria']; },
    'the root renamed': (f) => { f.lineage = ['somebody', 'sysadmin', 'aria']; },
    'the lineage emptied': (f) => { f.lineage = []; },
    'the lineage removed': (f) => { delete f.lineage; },
  };

  for (const [name, mutate] of Object.entries(REWRITE_CASES)) {
    it(`L14 · ${name} in the live sandbox ⇒ rest ends in lineage_break: the agent is quarantined, no capsule is made, no copy is touched, the registry keeps the unbroken chain`, async () => {
      const w = await world();
      const copiesBefore = w.storageRoots.map((r) => (existsSync(r) ? readdirSync(r).sort().join() : ''));
      const fork = JSON.parse(readFileSync(forkOf(w), 'utf8')); mutate(fork);
      writeFileSync(forkOf(w), JSON.stringify(fork));
      const err = await w.reserve.rest('aria').then(() => null, (e) => e);
      assert.equal(err?.code, 'lineage_break', String(err?.message));
      assert.equal(w.reserve.state('aria'), 'quarantined');
      assert.equal(w.reserve.get('aria').head, null, 'no capsule became the head');
      assert.deepEqual(w.storageRoots.map((r) => (existsSync(r) ? readdirSync(r).sort().join() : '')), copiesBefore, 'nothing was written to any copy');
      assert.equal((await w.reserve.receipts('aria')).at(-1).detail.reason, 'lineage_break', 'a signed alarm receipt says why');
      assert.deepEqual(w.reserve.get('aria').lineage, CHAIN, 'the registry still holds the unbroken chain');
    });
  }

  it('L14 · the same in a WOKEN sandbox: rest → wake (a new generation) → a link renamed → rest is a lineage_break; the earlier capsule still verifies and its chain is intact', async () => {
    const w = await world();
    assert.equal((await w.reserve.rest('aria')).type, 'rested');
    await w.reserve.wake(w.reserve.makeWakeRequest({ agent: 'aria', from: { kind: 'owner', id: 'test' }, hydrate: 'full' }));
    const f = forkOf(w, 2);
    const fork = JSON.parse(readFileSync(f, 'utf8')); fork.lineage = ['shaka', 'someone-else', 'aria'];
    writeFileSync(f, JSON.stringify(fork));
    assert.equal((await w.reserve.rest('aria').then(() => null, (e) => e))?.code, 'lineage_break');
    assert.equal(w.reserve.state('aria'), 'quarantined');
    assert.equal(w.reserve.get('aria').head.seq, 1, 'the head is still the capsule made before the break');
    assert.equal((await w.reserve.verifyChain('aria')).ok, true);
  });

  it('L14 · invalid JSON is a break too; APPENDING a link rests fine and becomes the new baseline — after which the shorter chain is a break', async () => {
    const bad = await world();
    writeFileSync(forkOf(bad), '{ not json');
    assert.equal((await bad.reserve.rest('aria').then(() => null, (e) => e))?.code, 'lineage_break');
    for (const [name, extend] of Object.entries(APPENDS)) {
      const w = await world();
      const fork = JSON.parse(readFileSync(forkOf(w), 'utf8')); fork.lineage = extend(fork.lineage); fork.forks.push('pip');
      writeFileSync(forkOf(w), JSON.stringify(fork));
      assert.equal((await w.reserve.rest('aria')).type, 'rested', name);
      assert.deepEqual(w.reserve.get('aria').lineage, fork.lineage, name + ': the longer chain is the baseline');
      await w.reserve.wake(w.reserve.makeWakeRequest({ agent: 'aria', from: { kind: 'owner', id: 'test' }, hydrate: 'full' }));
      const again = JSON.parse(readFileSync(forkOf(w, 2), 'utf8')); again.lineage = [...CHAIN];
      writeFileSync(forkOf(w, 2), JSON.stringify(again));
      assert.equal((await w.reserve.rest('aria').then(() => null, (e) => e))?.code, 'lineage_break', name + ': back to the old, shorter chain');
    }
  });

  it('L14 · MUTATION: a copy of the Reserve with its lineage comparison reduced to a length check RESTS a renamed chain — the same property that passes on the real Reserve is red on the mutant', async (t) => {
    const property = async (impl) => {
      const problems = [];
      const w = await miniWorld(impl, { pack: { lineage: CHAIN } });
      const f = join(w.gen(1), 'core', 'fork.json');
      const fork = JSON.parse(readFileSync(f, 'utf8')); fork.lineage = ['shaka', 'someone-else', 'aria'];
      writeFileSync(f, JSON.stringify(fork));
      const err = await w.reserve.rest('aria').then(() => null, (e) => e);
      if (err?.code !== 'lineage_break') problems.push('a renamed link was not a lineage_break (' + (err ? err.code : 'the rest went through') + ')');
      if (w.reserve.state('aria') !== 'quarantined') problems.push('the agent is not quarantined (' + w.reserve.state('aria') + ')');
      await w.reserve.close();
      return problems;
    };
    const real = await import('../../packages/reserve/src/index.mjs');
    assert.deepEqual(await property(real), [], 'the real Reserve holds the property');
    const mutant = await reserveMutant(t, [['reserve.mjs', 'if (l.length < old.length || old.some((x, i) => l[i] !== x)) throw', 'if (l.length < old.length) throw']]);   // the length-only comparison
    const bad = await property(mutant);
    assert.ok(bad.length >= 1 && /not a lineage_break|rest went through/.test(bad.join()), 'the length-only mutant lets the rename through: ' + JSON.stringify(bad));
  });

  describe('through the command line of a generated door', () => {
    const S = {};
    before(async () => {
      S.base = tmp(null, 'ohana-l14r-');
      const d = await buildDoor(S.base);
      S.root = d.root;
      const init = await ohana(['sanctuary', 'init', '-C', d.root]);
      assert.equal(init.code, 0, init.err);
    });
    after(() => { rmSync(S.base, { recursive: true, force: true }); });

    it('L14 · `ohana sanctuary rest`: a link APPENDED to the sandbox\'s fork.json rests fine; after a wake, a link REMOVED is refused (lineage_break), the agent is quarantined and no new capsule is made', async () => {
      const root = S.root;
      const sandboxFork = (gen) => join(root, 'sanctuary', 'sandboxes', 'aria', gen, 'core', 'fork.json');
      assert.ok(existsSync(sandboxFork('g0001')), 'the live sandbox holds the agent\'s fork.json');
      const capsules = () => listFiles(join(root, 'sanctuary', 'copies')).filter((f) => f.endsWith('capsule.json')).length;
      const fork = JSON.parse(readFileSync(sandboxFork('g0001'), 'utf8'));
      writeFileSync(sandboxFork('g0001'), JSON.stringify({ ...fork, lineage: [...fork.lineage, 'pip'], forks: [...fork.forks, 'pip'] }));
      const ok = await ohana(['sanctuary', 'rest', '--agent', 'aria', '-C', root]);
      assert.equal(ok.code, 0, ok.err + ok.out);
      assert.match(ok.out, /rested #1/);
      assert.equal((await ohana(['sanctuary', 'wake', '--agent', 'aria', '--hydrate', 'full', '-C', root])).code, 0);
      const woken = JSON.parse(readFileSync(sandboxFork('g0002'), 'utf8'));
      assert.deepEqual(woken.lineage, [...fork.lineage, 'pip'], 'the longer chain survived the capsule');
      writeFileSync(sandboxFork('g0002'), JSON.stringify({ ...woken, lineage: woken.lineage.slice(1) }));
      const n0 = capsules();
      const r = await ohana(['sanctuary', 'rest', '--agent', 'aria', '-C', root]);
      assert.ok([1, 3].includes(r.code), 'a refusal, not a success (the command line exits 1 here; 3 is "refused by a law"): ' + r.out + r.err);
      assert.match(r.err + r.out, /lineage_break/);
      assert.match((await ohana(['sanctuary', 'status', '-C', root])).out, /^aria\tquarantined\t/m);
      assert.equal(capsules(), n0, 'no capsule was made');
    });
  });
});
