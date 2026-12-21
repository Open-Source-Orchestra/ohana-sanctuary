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
// (v) the member's buffer kept instead of a copy; (vi) listings taken as they come; (vii) LOST thrown as integrity; (viii) the place check disabled; (x) two of three
// accepted · the cooling ignored · the key left in the vault · the caller's clock re-allowed at completion and at request (PAʻA TRI-1) · the owner's key as a holder ·
// one signer under two roles (PAʻA TRI-2).
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { REPO, tmp } from '../lib/env.mjs';
import { reserveMutant } from '../lib/no-ai-delete-helpers.mjs';
import * as pristine from '../../packages/reserve/src/index.mjs';
import { signForgetShare, FORGET_ROLES } from '../../packages/reserve/src/forget.mjs';
import { hasAgentShredKey } from '../../packages/reserve/src/keys.mjs';
import { objectBase, downloadCopy, classify } from '../../packages/reserve/src/copies.mjs';
import { generateOwnerKeys, generateX25519, scanForSecrets, verifyCapsule } from '../../packages/capsule-core/src/index.mjs';
import { writePack, standardProbes, testClock } from '../../packages/reserve/test/helpers/world.mjs';

const FILE = 'adapters/storage-thirds.mjs';
const VERDICT_FILE = 'adapters/thirds-verdict.mjs';   // THE VERDICT itself (verdictOf · tally) lives in its own pure module since 21 Dec 2026 (copied into the preview site); the twins that bend the rule patch it there
const RESERVE_FILE = 'reserve.mjs';                    // the forget flow (v0.2 §3) lives in the Reserve; the twins that bend it patch it there
const FORGET_FILE = 'forget.mjs';                      // the pure 3-of-3 rule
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

/** (ix) MIRRORS NEVER VOTE (v0.2 §1): the owner's places take every write and the first read, are repaired FROM the triangle and never the reverse, and cast ZERO votes → [problem] */
async function mirrorsNeverVoteProblems(impl) {
  const problems = [];
  const EVIL = Buffer.from('same-evil');
  const [swarm, filecoin, third, disk, drive] = mems(impl, 'swarm', 'filecoin', 'third', 'disk', 'drive');
  const t = impl.createThirdsStorage({ triangle: { swarm, filecoin, third }, mirrors: [disk, drive] });
  await t.put(P, HELLO);
  // two mirrors agreeing on evil, one side missing, two sides honest: the two sides decide; two mirrors are not two votes
  disk._files.set(P, Buffer.from(EVIL)); drive._files.set(P, Buffer.from(EVIL)); third._files.clear();
  const v = await outcome(t.verify('capsules'));
  if (!v.ok) problems.push(`verify failed with mirrors present: ${v.code}`);
  else {
    const o = v.value.objects[0];
    if (o?.verdict !== 'CANONICAL_2_REPAIRING' || o?.canonical !== sha(HELLO)) problems.push(`two mirrors outvoted (or tied) the triangle: ${o?.verdict} canonical ${o?.canonical === sha(EVIL) ? 'EVIL' : o?.canonical === sha(HELLO) ? 'honest' : o?.canonical} (must be CANONICAL_2_REPAIRING on the honest hash)`);
  }
  const get = await outcome(t.get(P));
  if (!get.ok) problems.push(`get() refused honest bytes the triangle agrees on: ${get.code}`);
  else if (sha(get.value) !== sha(HELLO)) problems.push('get() served the mirrors\' evil bytes against the triangle');
  // the same sides with NO mirror at all must give the same verdicts (mirrors come and go)
  const bare = impl.createThirdsStorage({ triangle: { swarm, filecoin, third } });
  const vb = await outcome(bare.verify('capsules'));
  if (v.ok && vb.ok) { const a = v.value.objects.map((o) => [o.path, o.verdict, o.canonical]); const b = vb.value.objects.map((o) => [o.path, o.verdict, o.canonical]); if (JSON.stringify(a) !== JSON.stringify(b)) problems.push('dropping the mirrors changed a verdict'); }
  // repair: the mirrors are rewritten FROM the triangle; no side is ever written from a mirror
  const r = await outcome(t.repair('capsules'));
  if (!r.ok) problems.push(`repair failed: ${r.code}`);
  else {
    if (sha(disk._files.get(P)) !== sha(HELLO) || sha(drive._files.get(P)) !== sha(HELLO)) problems.push('a mirror holding other bytes was not rewritten from the triangle');
    if (sha(third._files.get(P) ?? Buffer.alloc(0)) !== sha(HELLO)) problems.push('the missing side was not repaired from the honest sides');
    if (sha(swarm._files.get(P)) !== sha(HELLO) || sha(filecoin._files.get(P)) !== sha(HELLO)) problems.push('an honest side was overwritten (a mirror was taken as a source)');
  }
  return problems;
}

/** (x) FORGETTING IS KEY DESTRUCTION BY ALL THREE (v0.2 §3): 2-of-3 refused · a cooling period honoured · afterwards the shred key is gone, no network byte changed, no key the Reserve holds opens the capsule, no wake → [problem] */
async function forgetProblems(impl, t) {
  const problems = [];
  const dir = tmp(t, 'ohana-l25-forget-');
  const o = generateOwnerKeys(); const rec = generateX25519(); const G = generateOwnerKeys(); const W = generateOwnerKeys();
  const ownerKeys = new impl.OwnerKeys({ publicKey: o.publicKey, secretKey: o.secretKey, recovery: { publicKey: rec.publicKey, secretKey: rec.secretKey } });
  const [swarm, filecoin, third, disk] = mems(impl, 'swarm', 'filecoin', 'third', 'disk');
  const thirds = impl.createThirdsStorage({ triangle: { swarm, filecoin, third }, mirrors: [disk] });
  const clock = testClock();
  const sandboxRoot = join(dir, 'sanctuary', 'sandboxes');
  const local = impl.createLocalRuntime({ sandboxRoot, scan: scanForSecrets, clock });
  const reserve = impl.createReserve({ dir, ownerKeys, refKey: randomBytes(32), runtimes: { local }, storage: [thirds, impl.createMemStorage({ id: 'beside' })], clock, tmpDir: join(dir, 'tmp') });
  try {
    const packDir = join(dir, 'pack');
    await writePack(packDir);
    await reserve.register({ slug: 'aria', name: 'Aria', srcDir: packDir, faces: ['aria'], doors: ['a.example'], probes: await standardProbes(packDir), forgettable: true, holders: { agent: G.publicKey, witness: W.publicKey } });
    await reserve.rest('aria');
    const e = reserve.get('aria');
    const base = objectBase(e.agent_ref, e.head.seq, e.head.capsule_id);
    const before = [swarm, filecoin, third].map(snapshot);
    const keysOf = (role) => (role === 'steward' ? o : role === 'agent' ? G : W);
    const share = (role, requestId, action = 'forget', atMs = clock()) => signForgetShare({ agentRef: e.agent_ref, role, requestId, action, keys: keysOf(role), now: () => new Date(atMs).toISOString() });
    const id = randomBytes(8).toString('hex');
    // (x-a) THE CLOCK IS THE RESERVE'S (PAʻA TRI-1): a back-dated request — shares signed 31 days ago and a caller's `now` to match — never completes with zero cooling
    const idBack = randomBytes(8).toString('hex'); const tBack = clock() - 31 * 86_400_000;
    const back = await outcome(reserve.forget('aria', { shares: FORGET_ROLES.map((r) => share(r, idBack, 'forget', tBack)), now: tBack }));
    if (back.ok) {
      const done0 = await outcome(reserve.completeForget('aria'));
      if (done0.ok) { problems.push('a BACK-DATED request (shares and the caller\'s now 31 days in the past) COMPLETED a forget with zero cooling'); return problems; }
      const undo = await outcome(reserve.cancelForget('aria', { share: share('witness', idBack, 'cancel') }));
      if (!undo.ok) { problems.push(`the back-dated forget could not be cancelled: ${undo.code}`); return problems; }
    } else if (back.code !== 'forget_refused') problems.push(`a back-dated share set was refused as ${back.code}, not forget_refused`);
    // (x-b) THREE KEYS, THREE HOLDERS (PAʻA TRI-2): the owner's key is refused as a holder at register, and one signer under two roles is refused by the pure 3-of-3
    const pipPack = join(dir, 'pack-pip');
    await writePack(pipPack, { name: 'Pip', slug: 'pip', lineage: ['shaka', 'pip'] });
    const ownerHolder = await outcome(reserve.register({ slug: 'pip', name: 'Pip', srcDir: pipPack, faces: ['pip'], doors: ['a.example'], probes: [{ id: 'identity', kind: 'file-contains', path: 'core/SOUL.md', needle: 'Pip' }], forgettable: true, holders: { agent: o.publicKey, witness: W.publicKey } }));
    if (ownerHolder.ok) problems.push('the OWNER KEY was accepted as the agent holder at register: two keys would complete a "3-of-3"');
    else if (ownerHolder.code !== 'holder_is_owner') problems.push(`the owner key as a holder was refused as ${ownerHolder.code}, not holder_is_owner`);
    if (typeof impl.checkForgetShares === 'function') {
      const idDup = randomBytes(8).toString('hex');
      const byOwnerAsAgent = signForgetShare({ agentRef: e.agent_ref, role: 'agent', requestId: idDup, keys: o, now: () => new Date(clock()).toISOString() });
      const reused = impl.checkForgetShares({ shares: [share('steward', idDup), byOwnerAsAgent, share('witness', idDup)], holders: { steward: o.publicKey, agent: o.publicKey, witness: W.publicKey }, agentRef: e.agent_ref, nowMs: clock() });
      if (reused.ok) problems.push('ONE SIGNER under two roles satisfied the 3-of-3 (two keys, not three)');
      else if (reused.reason !== 'signer_reused') problems.push(`one signer under two roles was refused as ${reused.reason}, not signer_reused`);
    } else problems.push('the implementation does not export checkForgetShares (the pure 3-of-3 cannot be judged)');
    const two = await outcome(reserve.forget('aria', { shares: [share('steward', id), share('agent', id)] }));
    if (two.ok) problems.push('TWO of three holders forgot an agent (needs all three)');
    else if (two.code !== 'forget_refused') problems.push(`2-of-3 refused as ${two.code}, not forget_refused`);
    if (reserve.state('aria') !== 'resting') problems.push(`a refused forget changed the state to ${reserve.state('aria')}`);
    const three = await outcome(reserve.forget('aria', { shares: FORGET_ROLES.map((r) => share(r, id)) }));
    if (!three.ok) { problems.push(`3-of-3 was refused: ${three.code}`); return problems; }
    if (reserve.state('aria') !== 'forgetting') problems.push(`after 3-of-3 the state is ${reserve.state('aria')}, not forgetting`);
    const early = await outcome(reserve.completeForget('aria'));
    if (early.ok) problems.push('the forget COMPLETED before the cooling period (no time for a holder to cancel)');
    else if (early.code !== 'cooling') problems.push(`an early completion is ${early.code}, not cooling`);
    // (x-a) the CALLER'S clock fast-forwarded: ignored — the Reserve's clock stands still, so it is still cooling
    const fastForward = await outcome(reserve.completeForget('aria', { now: clock() + 31 * 86_400_000 }));
    if (fastForward.ok) problems.push('the CALLER\'S CLOCK completed the forget (now = +31 days while the Reserve clock stood still)');
    else if (fastForward.code !== 'cooling') problems.push(`a fast-forwarded completion is ${fastForward.code}, not cooling`);
    clock.advance(31 * 86_400_000);
    const done = await outcome(reserve.completeForget('aria'));
    if (!done.ok) { problems.push(`the forget did not complete after the cooling period: ${done.code}`); return problems; }
    if (done.value.type !== 'forgotten') problems.push(`the completing receipt is ${done.value.type}, not forgotten`);
    if (reserve.state('aria') !== 'forgotten') problems.push(`after completion the state is ${reserve.state('aria')}`);
    if (await hasAgentShredKey(dir, 'aria')) problems.push('the shred key file SURVIVED the forget (nothing was destroyed)');
    const after = reserve.get('aria');
    if (after.shred_key?.publicKey) problems.push('the registry still carries the shred key\'s public half after the forget');
    if (after.forgotten?.key_destruction !== 'destroyed') problems.push(`the registry does not record the destruction as done (${after.forgotten?.key_destruction})`);
    if (JSON.stringify([swarm, filecoin, third].map(snapshot)) !== JSON.stringify(before)) problems.push('a byte on a side of the triangle changed during the forget (networks are never touched)');
    const wake = await outcome(reserve.wake(reserve.makeWakeRequest({ agent: 'aria', door: 'a.example', face: 'aria', project: 'project:a.example', hydrate: 'project', session: 'x' })));
    if (wake.ok) problems.push('a forgotten agent WOKE'); else if (wake.code !== 'agent_forgotten') problems.push(`the refused wake is ${wake.code}, not agent_forgotten`);
    // the ciphertext is still on the triangle, intact — and the owner's recovery key does not open it
    const copy = tmp(t, 'ohana-l25-forgotten-copy-');
    const rels = (await thirds.list(base)).map((p) => p.slice(base.length + 1));
    const dl = await downloadCopy({ adapter: thirds, base, rels, destDir: copy });
    if (!dl.ok) problems.push('the sealed bytes are no longer readable from the triangle as bytes');
    else {
      const shallow = await verifyCapsule({ dir: copy, expectedOwnerPub: o.publicKey });
      if (!shallow.ok) problems.push('the forgotten capsule\'s signed header no longer verifies (bytes were touched)');
      const deep = await verifyCapsule({ dir: copy, expectedOwnerPub: o.publicKey, deep: { recipient: { type: 'x25519', secretKey: rec.secretKey } } });
      if (deep.ok) problems.push('the OWNER\'S RECOVERY KEY opens a forgotten agent\'s capsule (it was wrapped for more than the shred key)');
      else if (classify(deep.errors[0]?.class) !== 'wrong_key') problems.push(`the recovery key fails for another reason than wrong key: ${deep.errors[0]?.class}`);
    }
  } finally { await reserve.close().catch(() => {}); }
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
  it('L25 · (ix) MIRRORS NEVER VOTE: two mirrors agreeing on evil do not outvote or tie the triangle, dropping them changes no verdict, repair rewrites mirrors from the triangle and never a side from a mirror', async () => {
    assert.deepEqual(await mirrorsNeverVoteProblems(pristine), []);
  });
  it('L25 · (x) FORGETTING IS KEY DESTRUCTION BY ALL THREE: 2-of-3 refused, the cooling period honoured, then the shred key is gone, no network byte changed, the recovery key opens nothing, no wake', async (t) => {
    assert.deepEqual(await forgetProblems(pristine, t), []);
  });
  it('L25 · the law is in the table with its source (his words), the two specs exist, and the row says the v0.2 rules (mirrors, forgetting, no takedown)', () => {
    const laws = readFileSync(join(REPO, 'docs', 'LAWS.md'), 'utf8');
    assert.match(laws, /^\| L25 \| \*\*Memory in thirds\*\*.*`laws\/memory-in-thirds` \|$/m);
    assert.match(laws, /in thirds… a two layer consensus/);
    const row = laws.split('\n').find((l) => l.startsWith('| L25 |'));
    for (const must of ['MIRRORS', 'ZERO votes', 'PENDING_COMPLETE', 'FORGETTING is key destruction', 'ALL THREE', 'cooling', 'unreadable by anyone, including us', 'no_takedown_ack']) assert.ok(row.includes(must), `the L25 row says "${must}"`);
    assert.match(readFileSync(join(REPO, 'spec', 'thirds-0.1.md'), 'utf8'), /^# `ohana-thirds\/0\.1`/m);
    assert.match(readFileSync(join(REPO, 'spec', 'thirds-0.2.md'), 'utf8'), /^# `ohana-thirds\/0\.2`/m);
  });
});

describe('laws/memory-in-thirds (L25) — mutation twins (one line broken in a throw-away copy of the Reserve → the same judge is RED)', () => {
  it('L25 · MUTATION (i-put): a side\'s members counted as votes at the put\'s refusal → home ×2 alone succeeds → red', async (t) => {
    const m = await reserveMutant(t, [[FILE, "if (accepted < quorum) throw new ReserveError('put_failed',", "if (accepted < quorum && report[T[0].third].members.filter((x) => x.ok).length < quorum) throw new ReserveError('put_failed',"]]); // the refusal bent: a side's MEMBERS counted as votes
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
    const m = await reserveMutant(t, [[FILE, 'if (!v.canonical) throw noBytes(v, p, reads, mirrorsRead);', 'if (!v.canonical) return Buffer.from(reads.find((r) => r.hash).bytes);']]);
    red('disputed returned', await disputedProblems(m), /DISPUTED bytes were RETURNED/);
  });
  it('L25 · MUTATION (ix-vote): the mirrors\' hashes counted into the verdict → two evil mirrors tie or outvote the triangle → red', async (t) => {
    const m = await reserveMutant(t, [[FILE, "const hashes = Object.fromEntries(reads.map((r) => [r.third, r.hash])); // the SIDES alone: a mirror's hash never enters the verdict", 'const hashes = Object.fromEntries([...reads.map((r) => [r.third, r.hash]), ...(await readMirrors(p)).map((m) => [m.name, m.hash])]);']]);
    red('mirrors vote', await mirrorsNeverVoteProblems(m), /outvoted \(or tied\) the triangle|dropping the mirrors changed a verdict/);
  });
  it('L25 · MUTATION (x-two): two of three holders accepted by the pure rule → an agent is forgotten by two → red', async (t) => {
    const m = await reserveMutant(t, [[FORGET_FILE, "if (missing.length) return { ok: false, reason: 'needs_all_three', missing };", "if (missing.length > 1) return { ok: false, reason: 'needs_all_three', missing };"]]);
    red('two of three', await forgetProblems(m, t), /TWO of three holders forgot/);
  });
  it('L25 · MUTATION (x-cool): the cooling period ignored → the forget completes at once, no time to cancel → red', async (t) => {
    const m = await reserveMutant(t, [[RESERVE_FILE, "if (nowMs < Date.parse(entry.forget.cooling_until)) throw new ReserveError('cooling',", "if (false) throw new ReserveError('cooling',"]]);
    red('cooling ignored', await forgetProblems(m, t), /COMPLETED before the cooling period/);
  });
  it('L25 · MUTATION (x-key): the shred key left in the vault at completion → "forgotten" while the key survives → red', async (t) => {
    const m = await reserveMutant(t, [[RESERVE_FILE, 'const key = had ? await destroyAgentShredKey(this.#dir, slug) : { kid: entry.shred_key?.kid ?? null, destroyed: false, already_gone: true };', "const key = { kid: entry.shred_key?.kid ?? null, destroyed: true }; void had;"]]);
    red('key survives', await forgetProblems(m, t), /shred key file SURVIVED/);
  });
  it('L25 · MUTATION (x-now-complete, PAʻA TRI-1): completeForget re-allowed to take the caller\'s `now` → the steward fast-forwards 31 days and the key is destroyed with zero cooling → red', async (t) => {
    const m = await reserveMutant(t, [
      [RESERVE_FILE, 'async completeForget(slug) {', 'async completeForget(slug, opts = {}) {'],
      [RESERVE_FILE, "return this.#run(() => this.#completeForget(slug, 'owner'));", "return this.#run(() => this.#completeForget(slug, 'owner', opts.now));"],
      [RESERVE_FILE, 'async #completeForget(slug, completedBy) {', 'async #completeForget(slug, completedBy, now) {'],
      [RESERVE_FILE, "const nowMs = this.#now(); // the cooling clock is the Reserve's — never the caller's (PAʻA TRI-1)", 'const nowMs = now === undefined ? this.#now() : toMs(now);'],
    ]);
    red('caller clock at completion', await forgetProblems(m, t), /CALLER'S CLOCK completed the forget/);
  });
  it('L25 · MUTATION (x-now-forget, PAʻA TRI-1): forget re-allowed to take the caller\'s `now` → a back-dated request has an expired cooling period at birth → red', async (t) => {
    const m = await reserveMutant(t, [
      [RESERVE_FILE, 'async forget(slug, { shares } = {}) {', 'async forget(slug, { shares, now } = {}) {'],
      [RESERVE_FILE, "const nowMs = this.#now(); // the cooling clock is the Reserve's — never a caller's (PAʻA TRI-1)", 'const nowMs = now === undefined ? this.#now() : toMs(now);'],
    ]);
    red('caller clock at request', await forgetProblems(m, t), /BACK-DATED request .* COMPLETED/);
  });
  it('L25 · MUTATION (x-owner-holder, PAʻA TRI-2): the owner\'s key accepted as a holder at register → one human holds two of the three → red', async (t) => {
    const m = await reserveMutant(t, [[FORGET_FILE, "for (const r of ['agent', 'witness']) if (h[r] === steward) throw new ReserveError('holder_is_owner',", "for (const r of []) if (h[r] === steward) throw new ReserveError('holder_is_owner',"]]);
    red('owner as holder', await forgetProblems(m, t), /OWNER KEY was accepted as the agent holder/);
  });
  it('L25 · MUTATION (x-signer, PAʻA TRI-2): one signer under two roles accepted by the pure 3-of-3 → two keys forget → red', async (t) => {
    const m = await reserveMutant(t, [[FORGET_FILE, "if (signers.has(r.signer)) return { ok: false, reason: 'signer_reused', role: r.role };", "if (false) return { ok: false, reason: 'signer_reused', role: r.role };"]]);
    red('signer reused', await forgetProblems(m, t), /ONE SIGNER under two roles/);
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
