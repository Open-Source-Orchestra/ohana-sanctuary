// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// LAW L25 — MEMORY IN THIRDS (Shaka's words, 20 Dec 2026: "always build the agent memory sanctuary in thirds… a two layer consensus mechanism"; spec/thirds-0.1.md;
// the thirds adapter packages/reserve/src/adapters/storage-thirds.mjs). Test id: laws/memory-in-thirds. Three judges, each a pure function over ANY implementation of the
// Reserve (the real one, or a one-line mutant of it) → a list of problems; the law holds when the real Reserve has none and EVERY mutant has at least one:
//   (i)   ONE VOTE PER THIRD — a third with two member adapters (home ×2) and nothing else reports ONE place and cannot claim a quorum of two: put is `put_failed`,
//         get is `integrity`; and a home whose two members disagree ABSTAINS (no vote) while the other thirds decide;
//   (ii)  NO DELETE — the composite exposes no delete / remove / unlink / rm / rmdir / purge / destroy / clear, and its source defines none (law L5 for the composite);
//   (iii) DISPUTED BYTES ARE NEVER RETURNED OR REPAIRED — a 1-1-1 disagreement: get refuses `integrity`, verify says DISPUTED, repair refuses and changes no byte.
// MUTATION TWINS: (i) members counted as votes at put · a quorum of one at get; (ii) a delete() added; (iii) get returning the first copy · repair taking the first copy as truth.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { REPO } from '../lib/env.mjs';
import { reserveMutant } from '../lib/no-ai-delete-helpers.mjs';
import * as pristine from '../../packages/reserve/src/index.mjs';

const FILE = 'adapters/storage-thirds.mjs';
const SRC = join(REPO, 'packages', 'reserve', 'src', FILE);
const P = 'capsules/agent-x/1-cap/capsule.json';
const HELLO = Buffer.from('{"capsule":"hello, thirds"}');
const strip = (src) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`\\])\/\/.*$/gm, '$1');
const DELETE_VERBS = ['delete', 'remove', 'unlink', 'rm', 'rmdir', 'purge', 'destroy', 'clear', 'truncate'];
const outcome = (p) => p.then((v) => ({ ok: true, value: v }), (e) => ({ ok: false, code: e?.code, message: e?.message }));
const mems = (impl, ...names) => names.map((n) => impl.createMemStorage({ id: n, name: n }));
const snapshot = (m) => JSON.stringify([...m._files.entries()].map(([k, v]) => [k, Buffer.from(v).toString('hex')]));

/** (i) one vote per third → [problem] */
async function oneVoteProblems(impl) {
  const problems = [];
  const [a, b] = mems(impl, 'home-a', 'home-b');
  const alone = impl.createThirdsStorage({ thirds: { home: [a, b] } });
  const place = await alone.place();
  if (!Array.isArray(place.places) || place.places.length !== 1) problems.push(`home ×2 alone reports ${place.places?.length} places, not ONE (a third is one failure domain)`);
  else if (place.places[0].ids.length !== 2) problems.push('the one home place does not name its two member places');
  if (alone.describe().quorum_reachable !== false) problems.push('home ×2 alone claims the quorum of two is reachable');
  const put = await outcome(alone.put(P, HELLO));
  if (put.ok) problems.push('two replicas in one house were counted as a quorum at put (the put succeeded)');
  else if (put.code !== 'put_failed') problems.push(`the refused put is ${put.code}, not put_failed`);
  const get = await outcome(alone.get(P));
  if (get.ok && get.value !== null) problems.push('bytes were served from ONE third alone (two replicas counted as two votes at get)');
  else if (get.ok) problems.push('home ×2 alone answered null for an object its two members hold — the copies must be reported, not hidden');
  else if (get.code !== 'integrity') problems.push(`the refused get is ${get.code}, not integrity`);
  // the abstention: home's two members disagree → home has no vote; swarm + filecoin decide
  const [h1, h2, swarm, filecoin] = mems(impl, 'h1', 'h2', 'swarm', 'filecoin');
  const t = impl.createThirdsStorage({ thirds: { home: [h1, h2], swarm, filecoin } });
  await t.put(P, HELLO);
  h2._files.set(P, Buffer.from('split'));
  const v = await t.verify('capsules');
  const home = v.objects[0]?.thirds?.find((x) => x.third === 'home');
  if (!home || home.hash !== null || home.status !== 'abstain') problems.push(`a home whose members disagree must ABSTAIN (hash null, status abstain); got ${JSON.stringify(home && { hash: home.hash, status: home.status })}`);
  if (v.objects[0]?.verdict !== 'CANONICAL_2_REPAIRING') problems.push(`with home abstaining, swarm + filecoin decide (CANONICAL_2_REPAIRING); got ${v.objects[0]?.verdict}`);
  return problems;
}

/** (ii) no delete, on the built adapter and in the source text → [problem] */
function noDeleteProblems(impl, source) {
  const problems = [];
  const [a, b, c] = mems(impl, 'a', 'b', 'c');
  const t = impl.createThirdsStorage({ thirds: { home: a, swarm: b, filecoin: c } });
  for (const verb of DELETE_VERBS) if (verb in t) problems.push(`the composite exposes ${verb}`);
  const m = /\b(delete|remove|unlink|rm|rmdir|purge|destroy|truncate)\s*[:(]/.exec(strip(source));
  if (m) problems.push(`the source defines a deletion verb: ${m[0]}`);
  return problems;
}

/** (iii) DISPUTED bytes are never returned or repaired → [problem] */
async function disputedProblems(impl) {
  const problems = [];
  const [home, swarm, filecoin] = mems(impl, 'home', 'swarm', 'filecoin');
  const t = impl.createThirdsStorage({ thirds: { home, swarm, filecoin } });
  await t.put(P, HELLO);
  home._files.set(P, Buffer.from('home-drift')); filecoin._files.set(P, Buffer.from('cold-drift')); // 1-1-1
  const before = [home, swarm, filecoin].map(snapshot);
  const v = await t.verify('capsules');
  if (v.objects[0]?.verdict !== 'DISPUTED') problems.push(`1-1-1 must be DISPUTED; got ${v.objects[0]?.verdict}`);
  const get = await outcome(t.get(P));
  if (get.ok) problems.push('DISPUTED bytes were RETURNED by get()');
  else if (get.code !== 'integrity') problems.push(`the refused get is ${get.code}, not integrity`);
  const r = await t.repair('capsules');
  if (r.repaired.length !== 0) problems.push(`repair REWROTE ${r.repaired.length} DISPUTED cop${r.repaired.length === 1 ? 'y' : 'ies'}`);
  if (!r.refused.some((x) => x.path === P && x.verdict === 'DISPUTED')) problems.push('repair did not name the DISPUTED object under refused');
  const after = [home, swarm, filecoin].map(snapshot);
  if (JSON.stringify(after) !== JSON.stringify(before)) problems.push('a copy of a DISPUTED object changed');
  return problems;
}

const source = readFileSync(SRC, 'utf8');
const mutate = (from, to) => { assert.equal(source.split(from).length - 1, 1, 'mutation target occurs exactly once: ' + from.slice(0, 60)); return source.replace(from, () => to); };
const red = (what, problems, re) => { assert.ok(problems.length >= 1, `${what}: the judge must fail on the mutant`); assert.ok(problems.some((p) => re.test(p)), `${what}: for the right reason (${re}); got ${problems.join(' | ')}`); };

describe('laws/memory-in-thirds (L25) — the real Reserve', () => {
  it('L25 · (i) a third casts ONE vote however many members it holds: home ×2 alone is one place, cannot claim quorum (put_failed, integrity), and a split home abstains', async () => {
    assert.deepEqual(await oneVoteProblems(pristine), []);
  });
  it('L25 · (ii) the composite exposes no delete, and its source defines no deletion verb', () => {
    assert.deepEqual(noDeleteProblems(pristine, source), []);
  });
  it('L25 · (iii) DISPUTED bytes are never returned by get() and never overwritten by repair()', async () => {
    assert.deepEqual(await disputedProblems(pristine), []);
  });
  it('L25 · the law is in the table with its source (his words) and the spec exists', () => {
    const laws = readFileSync(join(REPO, 'docs', 'LAWS.md'), 'utf8');
    assert.match(laws, /^\| L25 \| \*\*Memory in thirds\*\*.*`laws\/memory-in-thirds` \|$/m);
    assert.match(laws, /in thirds… a two layer consensus/);
    assert.match(readFileSync(join(REPO, 'spec', 'thirds-0.1.md'), 'utf8'), /^# `ohana-thirds\/0\.1`/m);
  });
});

describe('laws/memory-in-thirds (L25) — mutation twins (one line broken in a throw-away copy of the Reserve → the same judge is RED)', () => {
  it('L25 · MUTATION (i-put): members counted as votes at put → home ×2 alone succeeds → red', async (t) => {
    const m = await reserveMutant(t, [[FILE, 'if (ok) accepted++;', 'accepted += good.length;']]);
    red('members as votes', await oneVoteProblems(m), /counted as a quorum at put/);
  });
  it('L25 · MUTATION (i-get): a quorum of one at the verdict → bytes served from one third → red', async (t) => {
    const m = await reserveMutant(t, [[FILE, 'if (!tie && count >= quorum) {', 'if (!tie && count >= 1) {']]);
    red('quorum of one', await oneVoteProblems(m), /served from ONE third alone/);
  });
  it('L25 · MUTATION (ii): a delete() added to the composite → red (on the object AND in the source text)', async (t) => {
    const from = "kind: 'thirds',"; const to = "kind: 'thirds', delete: async () => true,";
    const m = await reserveMutant(t, [[FILE, from, to]]);
    red('delete added', noDeleteProblems(m, mutate(from, to)), /exposes delete/);
    red('delete added (source)', noDeleteProblems(pristine, mutate(from, to)), /defines a deletion verb: delete/);
  });
  it('L25 · MUTATION (iii-get): get() returning the first copy present when nothing decides → red', async (t) => {
    const m = await reserveMutant(t, [[FILE, "if (!v.canonical) throw new ReserveError('integrity'", "if (!v.canonical) return Buffer.from(reads.find((r) => r.hash).bytes); if (false) throw new ReserveError('integrity'"]]);
    red('disputed returned', await disputedProblems(m), /DISPUTED bytes were RETURNED/);
  });
  it('L25 · MUTATION (iii-repair): repair() taking the first copy as the truth → red', async (t) => {
    const m = await reserveMutant(t, [[FILE, 'if (!x.canonical) { refused.push', 'if (!x.canonical) { const f = x.reads.find((r) => r.hash); x.canonical = f.hash; x.bytes = f.bytes; x.from = f.third; } if (false) { refused.push']]);
    red('disputed repaired', await disputedProblems(m), /REWROTE|changed/);
  });
});
