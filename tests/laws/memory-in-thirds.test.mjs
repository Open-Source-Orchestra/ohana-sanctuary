// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// LAW L25 — MEMORY IN THIRDS (Shaka's words, 20 Dec 2026: "always build the agent memory sanctuary in thirds… a two layer consensus mechanism"; spec/thirds-0.1.md;
// the thirds adapter packages/reserve/src/adapters/storage-thirds.mjs). Test id: laws/memory-in-thirds. Eight judges, each a pure function over ANY implementation of the
// Reserve (the real one, or a one-line mutant of it) → a list of problems; the law holds when the real Reserve has none and EVERY mutant has at least one:
//   (i)    ONE VOTE PER THIRD — a third with two member adapters (home ×2) and nothing else reports ONE place and cannot claim a quorum of two: put is `put_failed`,
//          get is `unavailable` (LOST, below quorum); and a home whose two members disagree ABSTAINS (no vote) while the other thirds decide;
//   (ii)   NO DELETE — the composite exposes no delete / remove / unlink / rm / rmdir / purge / destroy / clear, and its source defines none (law L5 for the composite);
//   (iii)  DISPUTED BYTES ARE NEVER RETURNED OR REPAIRED — a 1-1-1 disagreement: get refuses `integrity`, verify says DISPUTED, repair refuses and changes no byte;
//   (iv)   THE ANCHOR OUTRANKS A QUORUM IT CONTRADICTS, AND CASTS NO VOTE (PAʻA's review, THIRDS-1) — two thirds agreeing on evil bytes against an honest home whose
//          hash the anchor names: verify DISPUTED, get refuses, repair writes nothing (on the cheap path too: an unanchored winner cannot stop the read early);
//          and an anchor naming a hash no third holds makes nothing canonical;
//   (v)    ONLY HASHED BYTES LEAVE THE COMPOSITE (THIRDS-2) — a member that alters its buffer after answering changes neither what get() returns nor what repair writes;
//   (vi)   WHAT A MEMBER LISTS IS RE-VALIDATED AND SCOPED (THIRDS-3) — escapes and non-strings never abort the truth tick, a repair scoped to one agent never touches another's
//          objects, and the rejects are counted per third;
//   (vii)  LOST IS NOT TAMPER (THIRDS-4) — a lone copy or an outage is `unavailable`; `integrity` is for DISPUTED only (the Reserve quarantines on `integrity`);
//   (viii) ONE PLACE PER THIRD (THIRDS-5) — two thirds whose members share one place are refused `bad_adapter` by check() and before the first operation.
// MUTATION TWINS: (i) members counted as votes at put · a quorum of one at get; (ii) a delete() added; (iii) get returning the first copy · repair taking the first copy
// as truth; (iv) the anchor not consulted on verify/repair · the lazy stop ignoring the anchor · the anchor not consulted after the read · the anchor made a vote;
// (v) the member's buffer kept instead of a copy; (vi) listings taken as they come; (vii) LOST thrown as integrity; (viii) the place check disabled.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { REPO } from '../lib/env.mjs';
import { reserveMutant } from '../lib/no-ai-delete-helpers.mjs';
import * as pristine from '../../packages/reserve/src/index.mjs';

const FILE = 'adapters/storage-thirds.mjs';
const VERDICT_FILE = 'adapters/thirds-verdict.mjs';   // THE VERDICT itself (verdictOf · tally) lives in its own pure module since 21 Dec 2026 (copied into the preview site); the twins that bend the rule patch it there
const SRC = join(REPO, 'packages', 'reserve', 'src', FILE);
const P = 'capsules/agent-x/1-cap/capsule.json';
const HELLO = Buffer.from('{"capsule":"hello, thirds"}');
const sha = (b) => createHash('sha256').update(b).digest('hex');
const strip = (src) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`\\])\/\/.*$/gm, '$1');
const DELETE_VERBS = ['delete', 'remove', 'unlink', 'rm', 'rmdir', 'purge', 'destroy', 'clear', 'truncate'];
const outcome = (p) => p.then((v) => ({ ok: true, value: v }), (e) => ({ ok: false, code: e?.code, message: e?.message }));
const mems = (impl, ...names) => names.map((n) => impl.createMemStorage({ id: n, name: n }));
const snapshot = (m) => JSON.stringify([...m._files.entries()].map(([k, v]) => [k, Buffer.from(v).toString('hex')]));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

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
  else if (get.code !== 'unavailable') problems.push(`the refused get is ${get.code}, not unavailable (one copy below quorum is LOST, not tampered)`);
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

/** (iv) the anchor outranks a quorum it contradicts (verify · get · repair, cheap path included) and casts no vote → [problem] */
async function anchorProblems(impl) {
  const problems = [];
  const EVIL = Buffer.from('same-evil');
  const namesHello = async (h) => h === sha(HELLO);
  // A — PAʻA's R3: honest home, two public thirds agreeing on evil, the anchor names home
  {
    const [home, swarm, filecoin] = mems(impl, 'home', 'swarm', 'filecoin');
    const t = impl.createThirdsStorage({ thirds: { home, swarm, filecoin }, anchored: namesHello });
    await t.put(P, HELLO);
    swarm._files.set(P, Buffer.from(EVIL)); filecoin._files.set(P, Buffer.from(EVIL));
    const before = [home, swarm, filecoin].map(snapshot);
    const v = await t.verify('capsules');
    if (v.objects[0]?.verdict !== 'DISPUTED') problems.push(`verify followed an unanchored quorum against the anchored home: ${v.objects[0]?.verdict} (must be DISPUTED)`);
    const get = await outcome(t.get(P));
    if (get.ok) problems.push('get() returned bytes the anchor contradicts (the evil quorum won the read)');
    else if (get.code !== 'integrity') problems.push(`the refused get is ${get.code}, not integrity`);
    const r = await t.repair('capsules');
    if (r.repaired.length !== 0) problems.push(`repair REWROTE ${r.repaired.length} cop${r.repaired.length === 1 ? 'y' : 'ies'} following a quorum the anchor contradicts`);
    if (JSON.stringify([home, swarm, filecoin].map(snapshot)) !== JSON.stringify(before)) problems.push('the honest home was overwritten with the evil quorum');
  }
  // B — the mirror on the cheap path: home + swarm agree on evil, the cold third holds the anchored bytes — the lazy stop must not stand
  {
    const [home, swarm, filecoin] = mems(impl, 'home', 'swarm', 'filecoin');
    const t = impl.createThirdsStorage({ thirds: { home, swarm, filecoin }, anchored: namesHello });
    await t.put(P, HELLO);
    home._files.set(P, Buffer.from(EVIL)); swarm._files.set(P, Buffer.from(EVIL));
    const get = await outcome(t.get(P));
    if (get.ok) problems.push('get() stopped early on an UNANCHORED quorum and returned the evil bytes (the cold third, anchored, was never read)');
    else if (get.code !== 'integrity') problems.push(`the refused get is ${get.code}, not integrity`);
  }
  // C — the anchor is not a vote: naming a hash no third holds (1-1-1) makes nothing canonical
  {
    const [home, swarm, filecoin] = mems(impl, 'home', 'swarm', 'filecoin');
    const t = impl.createThirdsStorage({ thirds: { home, swarm, filecoin }, anchored: async (h) => h === 'd'.repeat(64) });
    await t.put(P, HELLO);
    home._files.set(P, Buffer.from('a')); filecoin._files.set(P, Buffer.from('c'));
    const v = await outcome(t.verify('capsules'));
    if (!v.ok || v.value.objects[0]?.verdict !== 'DISPUTED') problems.push(`the anchor made an absent hash canonical: ${v.ok ? v.value.objects[0]?.verdict : v.code} (must be DISPUTED)`);
    const get = await outcome(t.get(P));
    if (get.ok) problems.push('get() returned bytes for an object whose anchored hash no third holds');
    // the adapter asks the anchor only about hashes PRESENT, so the pure rule is judged too (spec vector v06): an absent anchored hash decides nothing
    const pv = impl.verdictOf({ hashes: { home: sha(Buffer.from('a')), swarm: sha(HELLO), filecoin: sha(Buffer.from('c')) }, anchoredHash: 'd'.repeat(64) });
    if (pv.verdict !== 'DISPUTED' || pv.canonical !== null) problems.push(`verdictOf: the anchor made an absent hash canonical (${pv.verdict}, canonical ${pv.canonical})`);
  }
  return problems;
}

/** (v) only hashed bytes leave the composite → [problem] */
async function hashedBytesProblems(impl) {
  const problems = [];
  const [home, swarm, filecoin] = mems(impl, 'home', 'swarm', 'filecoin');
  const plain = impl.createThirdsStorage({ thirds: { home, swarm, filecoin } });
  await plain.put(P, HELLO);
  const mutating = { ...home, get: async (p) => { const b = await home.get(p); if (b) setTimeout(() => b.fill(0x58), 1); return b; } };
  const slow = { ...swarm, get: async (p) => { await sleep(15); return swarm.get(p); } };
  const t = impl.createThirdsStorage({ thirds: { home: mutating, swarm: slow, filecoin } });
  const got = await outcome(t.get(P));
  if (!got.ok) problems.push(`get() failed on honest bytes: ${got.code}`);
  else if (sha(got.value) !== sha(HELLO)) problems.push('get() returned bytes that differ from the bytes it hashed (a member altered its buffer after answering)');
  filecoin._files.clear();
  const r = await t.repair('capsules');
  await sleep(5);
  if (!r.repaired.some((x) => x.third === 'filecoin')) problems.push('the dropped cold copy was not repaired');
  else if (sha(filecoin._files.get(P)) !== sha(HELLO)) problems.push('repair wrote bytes that are not the canonical bytes (a member altered its buffer after answering)');
  return problems;
}

/** (vi) listed paths are re-validated and scoped → [problem] */
async function listedPathsProblems(impl) {
  const problems = [];
  const X = 'capsules/agent-x/1-cap/capsule.json'; const Y = 'capsules/agent-y/1-cap/capsule.json';
  const [home, swarm, filecoin] = mems(impl, 'home', 'swarm', 'filecoin');
  const plain = impl.createThirdsStorage({ thirds: { home, swarm, filecoin } });
  await plain.put(X, HELLO); await plain.put(Y, Buffer.from('y-bytes'));
  filecoin._files.set(Y, Buffer.from('y-rot'));
  const liar = { ...swarm, list: async (pre) => [...await swarm.list(pre), '../../../etc/passwd', 42, Y] };
  const t = impl.createThirdsStorage({ thirds: { home, swarm: liar, filecoin } });
  const v = await outcome(t.verify('capsules/agent-x'));
  if (!v.ok) problems.push(`one lying third ABORTED verify for everyone: ${v.code}`);
  else {
    if (v.value.objects.some((o) => o.path !== X)) problems.push(`verify of agent-x inspected paths outside its scope: ${v.value.objects.map((o) => o.path).join(', ')}`);
    const rej = Array.isArray(v.value.rejected) ? v.value.rejected.find((x) => x.third === 'swarm') : null;
    if (!rej || !(rej.n >= 3)) problems.push(`the rejected listings were not counted for the lying third (got ${JSON.stringify(v.value.rejected)})`);
  }
  const r = await outcome(t.repair('capsules/agent-x'));
  if (!r.ok) problems.push(`one lying third ABORTED repair for everyone: ${r.code}`);
  if (filecoin._files.get(Y).toString() !== 'y-rot') problems.push('a repair scoped to agent-x REWROTE an object of agent-y (the lying third widened the scope)');
  return problems;
}

/** (vii) LOST is `unavailable`, DISPUTED is `integrity` → [problem] */
async function lostIsNotTamperProblems(impl) {
  const problems = [];
  const [home, swarm, filecoin] = mems(impl, 'home', 'swarm', 'filecoin');
  const plain = impl.createThirdsStorage({ thirds: { home, swarm, filecoin } });
  await plain.put(P, HELLO);
  const offline = (m) => ({ ...m, get: async () => { throw Object.assign(new Error('unreachable'), { code: 'offline' }); } });
  const lone = impl.createThirdsStorage({ thirds: { home, swarm: offline(swarm), filecoin: offline(filecoin) } });
  const get = await outcome(lone.get(P));
  if (get.ok) problems.push('a lone copy (two thirds offline) was served');
  else if (get.code === 'integrity') problems.push('an OUTAGE (two thirds offline, one honest copy) was reported as integrity — the Reserve would quarantine the agent for a tamper that never happened');
  else if (get.code !== 'unavailable') problems.push(`a lone copy is ${get.code}, not unavailable`);
  swarm._files.set(P, Buffer.from('e1')); filecoin._files.set(P, Buffer.from('e2'));
  const dis = await outcome(plain.get(P));
  if (dis.ok || dis.code !== 'integrity') problems.push(`DISPUTED must stay integrity; got ${dis.ok ? 'bytes' : dis.code}`);
  return problems;
}

/** (viii) one place per third → [problem] */
async function onePlaceProblems(impl) {
  const problems = [];
  const shared = impl.createThirdsStorage({ thirds: { home: impl.createMemStorage({ id: 'one-disk', name: 'h' }), swarm: impl.createMemStorage({ id: 'one-disk', name: 's' }), filecoin: impl.createMemStorage({ id: 'cold', name: 'f' }) } });
  const c = typeof shared.check === 'function' ? await outcome(shared.check()) : { ok: true, value: 'no check()' };
  if (c.ok) problems.push('two thirds over ONE place passed check() (one disk would vote twice)');
  else if (c.code !== 'bad_adapter') problems.push(`the refusal is ${c.code}, not bad_adapter`);
  const put = await outcome(shared.put(P, HELLO));
  if (put.ok) problems.push('a put went through two thirds over ONE place (the check did not run before the first operation)');
  const [a, b, d] = mems(impl, 'a', 'b', 'd');
  const fine = impl.createThirdsStorage({ thirds: { home: a, swarm: b, filecoin: d } });
  const ok = await outcome(fine.put(P, HELLO));
  if (!ok.ok) problems.push(`three distinct places were refused: ${ok.code}`);
  return problems;
}

const source = readFileSync(SRC, 'utf8');
const mutate = (from, to) => { assert.equal(source.split(from).length - 1, 1, 'mutation target occurs exactly once: ' + from.slice(0, 60)); return source.replace(from, () => to); };
const red = (what, problems, re) => { assert.ok(problems.length >= 1, `${what}: the judge must fail on the mutant`); assert.ok(problems.some((p) => re.test(p)), `${what}: for the right reason (${re}); got ${problems.join(' | ')}`); };

describe('laws/memory-in-thirds (L25) — the real Reserve', () => {
  it('L25 · (i) a third casts ONE vote however many members it holds: home ×2 alone is one place, cannot claim quorum (put_failed, unavailable), and a split home abstains', async () => {
    assert.deepEqual(await oneVoteProblems(pristine), []);
  });
  it('L25 · (ii) the composite exposes no delete, and its source defines no deletion verb', () => {
    assert.deepEqual(noDeleteProblems(pristine, source), []);
  });
  it('L25 · (iii) DISPUTED bytes are never returned by get() and never overwritten by repair()', async () => {
    assert.deepEqual(await disputedProblems(pristine), []);
  });
  it('L25 · (iv) the anchor outranks a quorum it contradicts (verify, get, repair — cheap path included) and casts no vote', async () => {
    assert.deepEqual(await anchorProblems(pristine), []);
  });
  it('L25 · (v) only the bytes the composite hashed leave it: a member altering its buffer after answering changes nothing', async () => {
    assert.deepEqual(await hashedBytesProblems(pristine), []);
  });
  it('L25 · (vi) what a member lists is re-validated and scoped: no abort, no widened repair, rejects counted', async () => {
    assert.deepEqual(await listedPathsProblems(pristine), []);
  });
  it('L25 · (vii) LOST is unavailable, DISPUTED is integrity — an outage is never a tamper verdict', async () => {
    assert.deepEqual(await lostIsNotTamperProblems(pristine), []);
  });
  it('L25 · (viii) two thirds over one place are refused by check() and before the first operation', async () => {
    assert.deepEqual(await onePlaceProblems(pristine), []);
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
    const m = await reserveMutant(t, [[VERDICT_FILE, 'if (!tie && count >= quorum) {', 'if (!tie && count >= 1) {']]);
    red('quorum of one', await oneVoteProblems(m), /served from ONE third alone/);
  });
  it('L25 · MUTATION (ii): a delete() added to the composite → red (on the object AND in the source text)', async (t) => {
    const from = "kind: 'thirds',"; const to = "kind: 'thirds', delete: async () => true,";
    const m = await reserveMutant(t, [[FILE, from, to]]);
    red('delete added', noDeleteProblems(m, mutate(from, to)), /exposes delete/);
    red('delete added (source)', noDeleteProblems(pristine, mutate(from, to)), /defines a deletion verb: delete/);
  });
  it('L25 · MUTATION (iii-get): get() returning the first copy present when nothing decides → red', async (t) => {
    const m = await reserveMutant(t, [[FILE, 'if (!v.canonical) throw noBytes(v, p, reads);', 'if (!v.canonical) return Buffer.from(reads.find((r) => r.hash).bytes);']]);
    red('disputed returned', await disputedProblems(m), /DISPUTED bytes were RETURNED/);
  });
  it('L25 · MUTATION (iii-repair): repair() taking the first copy as the truth → red', async (t) => {
    const m = await reserveMutant(t, [[FILE, 'if (!x.canonical) { refused.push', 'if (!x.canonical) { const f = x.reads.find((r) => r.hash); x.canonical = f.hash; x.bytes = f.bytes; x.from = f.third; } if (false) { refused.push']]);
    red('disputed repaired', await disputedProblems(m), /REWROTE|changed/);
  });
  it('L25 · MUTATION (iv-inspect): verify/repair never consult the anchor (the pre-review `needsAnchor` guard) → the evil quorum wins and repair rewrites home → red', async (t) => {
    const m = await reserveMutant(t, [[FILE, 'present.length && anchored ? await anchorAmong(Object.values(hashes), anchorMemo()) : null', 'null']]);
    red('anchor not consulted on verify', await anchorProblems(m), /verify followed an unanchored quorum|REWROTE|home was overwritten/);
  });
  it('L25 · MUTATION (iv-stop): the lazy stop ignores the anchor → home + swarm agreeing on evil are served, the anchored cold copy never read → red', async (t) => {
    const m = await reserveMutant(t, [[FILE, 'if (!anchored || await A.is(ranked[0][0])) break;', 'break;']]);
    red('lazy stop ignores the anchor', await anchorProblems(m), /stopped early on an UNANCHORED quorum/);
  });
  it('L25 · MUTATION (iv-read): get() never consults the anchor after reading → the evil quorum is returned → red', async (t) => {
    const m = await reserveMutant(t, [[FILE, 'const anchoredHash = anchored ? await anchorAmong(Object.values(hashes), A) : null;', 'const anchoredHash = null;']]);
    red('anchor not consulted on get', await anchorProblems(m), /get\(\) returned bytes the anchor contradicts|stopped early/);
  });
  it('L25 · MUTATION (iv-vote): the anchor made a vote (an absent anchored hash becomes canonical) → red', async (t) => {
    const m = await reserveMutant(t, [[VERDICT_FILE, 'if (anchor !== null && ranked.some(([h]) => h === anchor))', 'if (anchor !== null)']]);
    red('anchor as a vote', await anchorProblems(m), /made an absent hash canonical/);
  });
  it('L25 · MUTATION (v): the member\'s own buffer kept instead of a copy → mutated bytes returned → red', async (t) => {
    const m = await reserveMutant(t, [[FILE, 'const b = asBytes(b0);', 'const b = b0;']]);
    red('member buffer kept', await hashedBytesProblems(m), /differ from the bytes it hashed|not the canonical bytes/);
  });
  it('L25 · MUTATION (vi): listings taken as they come → agent-y rewritten by agent-x\'s repair, nothing counted → red', async (t) => {
    const m = await reserveMutant(t, [[FILE, 'if (inScope(x)) union.add(x); else bad++;', 'union.add(x);']]);
    red('listings unvalidated', await listedPathsProblems(m), /REWROTE an object of agent-y|outside its scope|not counted/);
  });
  it('L25 · MUTATION (vii): LOST thrown as integrity → an outage becomes a tamper verdict → red', async (t) => {
    const m = await reserveMutant(t, [[FILE, "(v.verdict === 'DISPUTED'", '(true']]);
    red('lost as integrity', await lostIsNotTamperProblems(m), /reported as integrity/);
  });
  it('L25 · MUTATION (viii): the place check disabled → two thirds over one disk pass → red', async (t) => {
    const m = await reserveMutant(t, [[FILE, 'places[i].third !== places[j].third && sharesPlace(places[i].place, places[j].place)', 'false']]);
    red('place check disabled', await onePlaceProblems(m), /passed check\(\)|went through two thirds over ONE place/);
  });
});
