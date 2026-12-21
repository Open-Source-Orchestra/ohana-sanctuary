// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// LAW L5 — NO AI DECIDES DELETION (Foundation §2 · 25 Nov). A reclaim of the only plaintext needs, ALL of: an explicit owner approval object, a fresh passing drill, at least TWO verified copies
// (X-hardening RES-4: max(2, min_copies)), and a path inside the sandbox root. Test id: laws/no-ai-delete.
//   · THE RESERVE, in process (packages/reserve's own test world): no approval → reclaim_not_approved; a wrong / foreign / extra-field approval → bad_approval BEFORE anything changes; a policy of "never"
//     → reclaim_not_allowed; ONE verified copy → nothing deleted (the rest may happen, the reclaim may not); a failing drill (a probe, or a flipped bit in BOTH copies) → rest_failed / reclaim_refused,
//     the sandbox byte-identical; a sandbox folder that is a symlink to elsewhere → refused and the outside target untouched; a link INSIDE a sandbox is removed as a link, never followed;
//     `tick` rests an idle agent (far-future clock) and never reclaims; `recover()` never deletes; a runtime adapter refuses an approval that is not the owner's, and a path outside its root;
//     the storage adapters expose no delete/remove/unlink at all
//   · STATIC: every `.reclaim(` call in the Reserve hands over the approval; deletion verbs live only in the files that are allowed to have them (a pure lint, with a mutation fixture)
//   · THE COMMAND LINE, on a generated door: `ohana sanctuary rest` leaves the sandbox; `--approve-reclaim bogus` is refused; only `--approve-reclaim synthetic-sandbox` deletes — and only the sandbox
// MUTATION TWINS: the very same black-box check is run against a copy of the repository whose approval gate is removed (one line) and must come back RED; the in-process copies floor, removed
// from a copy of the Reserve's src/, must be caught by the same one-copy property.
// OHANA_LAWS_COLLECT=1 prints every static violation as `LAW-L5 <path>:<line> <text>` and does not fail.
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, symlinkSync, writeFileSync, chmodSync } from 'node:fs';
import { join } from 'node:path';
import { REPO, PKG, tmp } from '../lib/env.mjs';
import { ohana, run } from '../lib/proc.mjs';
import { buildDoor } from '../lib/door.mjs';
import { settle, violation, tokenize, calls, matching } from '../lib/lint-core.mjs';
import { treeSig, treeRows, lostEntries, entryCount, reserveMutant, repoMutant, GATE_REMOVED, lifecycleProblems } from '../lib/no-ai-delete-helpers.mjs';
import { closeWorld, makeWorld, wrapEngine, testClock, writePack, standardProbes, START } from '../../packages/reserve/test/helpers/world.mjs';
import { makeTmp, cleanupAfterAll } from '../../packages/reserve/test/helpers/tmp.mjs';
import { createFsStorage, createMemStorage, createCountingStorage, createReserve, loadKeys } from '../../packages/reserve/src/index.mjs';
import { scanForSecrets } from '../../packages/reserve/src/capsule-bridge.mjs';

cleanupAfterAll();
const worlds = [];
const world = async (o = {}) => { const w = await makeWorld({ plainKeys: true, ...o }); worlds.push(w); return w; };   // plainKeys: false only where a second process must load the keys from disk
after(async () => { for (const w of worlds) await closeWorld(w); });
const OWNER = { scope: 'sandbox' };
const agentRoot = (w) => join(w.sandboxRoot, 'aria');
const rejects = async (p) => p.then(() => null, (e) => e);
const codeOf = async (p) => (await rejects(p))?.code;
const lastSeq = (w) => w.reserve.get('aria').head?.seq ?? 0;
/** nothing of what was in the sandbox before is gone or different — the growth ledger excepted (a rest appends the events it derives) */
const intact = (before, w, msg) => assert.deepEqual(lostEntries(before, treeRows(agentRoot(w))), [], msg);

describe('laws/no-ai-delete (L5) — the Reserve, in process', () => {
  it('L5 · no approval, no deletion: a rest (approval absent / null / false) leaves the sandbox byte-identical, and the owner verb `reclaim` says reclaim_not_approved', async () => {
    for (const none of [undefined, null, false]) {
      const w = await world();
      const before = treeRows(agentRoot(w));
      assert.ok(entryCount(agentRoot(w)) > 5, 'the sandbox holds the agent: ' + entryCount(agentRoot(w)));
      const r = await w.reserve.rest('aria', { approveReclaim: none });
      assert.equal(r.type, 'rested'); assert.equal(r.reclaim, null, 'nothing was reclaimed (approval = ' + String(none) + ')');
      intact(before, w, 'every file of the sandbox is still there after a rest nobody approved');
      const resting = treeSig(agentRoot(w));
      assert.equal(await codeOf(w.reserve.reclaim('aria')), 'reclaim_not_approved');
      assert.equal(await codeOf(w.reserve.reclaim('aria', { approval: null })), 'reclaim_not_approved');
      assert.equal(treeSig(agentRoot(w)), resting, 'a refused reclaim deleted nothing');
    }
  });

  it('L5 · only the OWNER\'s approval object in a known scope is an approval: anything else is bad_approval BEFORE anything changes (state, receipts, sandbox)', async () => {
    const w = await world();
    const before = { sig: treeSig(agentRoot(w)), receipts: lastSeq(w), state: w.reserve.state('aria') };
    const wrong = [{ scope: 'everything' }, { scope: 'sandbox', by: 'agent' }, { scope: 'sandbox', by: 'visitor' }, { scope: 'sandbox', extra: true }, { scope: '../..' }, { scope: 'sandbox', by: 'owner', note: 'x' }, 'yes', true, 1, [], [OWNER]];
    for (const bad of wrong) {
      assert.equal(await codeOf(w.reserve.rest('aria', { approveReclaim: bad })), 'bad_approval', JSON.stringify(bad));
      assert.equal(treeSig(agentRoot(w)), before.sig, 'nothing deleted for ' + JSON.stringify(bad));
      assert.equal(w.reserve.state('aria'), before.state, 'the agent is still awake');
      assert.equal(lastSeq(w), before.receipts, 'no capsule, no receipt');
    }
    // the same for the owner verb on a resting agent
    await w.reserve.rest('aria');
    const resting = treeSig(agentRoot(w));
    for (const bad of wrong) { assert.equal(await codeOf(w.reserve.reclaim('aria', { approval: bad })), 'bad_approval', 'reclaim: ' + JSON.stringify(bad)); assert.equal(treeSig(agentRoot(w)), resting); }
    // an agent whose policy says "never" is not reclaimable even with a perfect approval
    const nv = await world({ policy: { rest: { reclaim: 'never' } } });
    const nvBefore = treeSig(agentRoot(nv));
    assert.equal(await codeOf(nv.reserve.rest('aria', { approveReclaim: OWNER })), 'reclaim_not_allowed');
    assert.equal(treeSig(agentRoot(nv)), nvBefore);
  });

  it('L5 · a runtime adapter refuses on its own: no approval, an approval that is not the owner\'s, a path outside its root, the root itself and a `..` path — and deletes nothing', async () => {
    const w = await world();
    const sentinel = join(w.dir, 'outside-canary.txt'); writeFileSync(sentinel, 'keep me');
    const before = { sandbox: treeSig(agentRoot(w)), project: treeSig(w.dir) };
    const owner = { approved_by: 'owner', scope: 'sandbox', slug: 'aria' };
    for (const [label, args, code] of [
      ['no approval', { slug: 'aria', dir: agentRoot(w) }, 'reclaim_not_approved'],
      ['an agent\'s approval', { slug: 'aria', dir: agentRoot(w), approval: { approved_by: 'agent' } }, 'reclaim_not_approved'],
      ['a visitor\'s approval', { slug: 'aria', dir: agentRoot(w), approval: { approved_by: 'visitor' } }, 'reclaim_not_approved'],
      ['the project folder', { slug: 'aria', dir: w.dir, approval: owner }, 'path_escape'],
      ['the sandbox root itself', { slug: 'aria', dir: w.sandboxRoot, approval: owner }, 'path_escape'],
      ['a ".." path', { slug: 'aria', dir: join(agentRoot(w), '..', '..'), approval: owner }, 'path_escape'],
      ['a relative path', { slug: 'aria', dir: 'sanctuary/sandboxes/aria', approval: owner }, 'path_escape'],
    ]) {
      assert.equal(await codeOf(w.local.reclaim(args)), code, label);
      assert.equal(treeSig(agentRoot(w)), before.sandbox, label + ': the sandbox is untouched');
    }
    assert.equal(readFileSync(sentinel, 'utf8'), 'keep me');
    assert.equal(treeSig(w.dir), before.project, 'nothing in the whole project folder changed');
  });

  it('L5 · ONE verified copy never reclaims (RES-4: max(2, min_copies)): the rest may happen, the receipt says reclaim refused, the sandbox stays — by `rest` and by `reclaim`', async () => {
    const w = await world({ copies: 1, policy: { rest: { min_copies: 1 } } });
    const before = treeRows(agentRoot(w));
    const r = await w.reserve.rest('aria', { approveReclaim: OWNER });
    assert.equal(r.type, 'rested'); assert.equal(r.reclaim, null, 'one copy: no reclaim');
    assert.equal(r.detail.reclaim_refused, 'copies_insufficient', 'and the receipt says why');
    intact(before, w, 'the only plaintext is still on disk');
    const resting = treeSig(agentRoot(w));
    const err = await rejects(w.reserve.reclaim('aria', { approval: OWNER }));
    assert.equal(err?.code, 'reclaim_refused'); assert.ok(err.details.reasons.includes('copies_insufficient'));
    assert.equal(treeSig(agentRoot(w)), resting);
  });

  it('L5 · two copies configured but only ONE verified (the second cannot be written): min_copies 2 → rest_failed and nothing deleted; min_copies 1 → rested with one copy and no reclaim', async () => {
    const broken = (storage) => [storage[0], Object.assign(Object.create(storage[1]), { name: 'fs-broken', put: async () => { throw new Error('disk full'); } })];
    const strict = await world({ storageOverride: broken });
    const sBefore = treeRows(agentRoot(strict));
    const r1 = await strict.reserve.rest('aria', { approveReclaim: OWNER });
    assert.equal(r1.type, 'rest_failed'); assert.equal(strict.reserve.state('aria'), 'active'); intact(sBefore, strict, 'a failed rest deleted nothing');
    const lax = await world({ policy: { rest: { min_copies: 1 } }, storageOverride: broken });
    const lBefore = treeRows(agentRoot(lax));
    const r2 = await lax.reserve.rest('aria', { approveReclaim: OWNER });
    assert.equal(r2.type, 'rested'); assert.equal(r2.reclaim, null); intact(lBefore, lax, 'one verified copy of two: the sandbox stays');
  });

  it('L5 · a FAILING DRILL reclaims nothing: a probe that fails → rest_failed, the agent stays awake, the sandbox is byte-identical, no verified time is recorded', async () => {
    const failing = wrapEngine({ restoreCapsule: (o, real) => (String(o.destDir).includes('ohana-drill-') ? { ok: false, report: { failures: [{ class: 'chunk-decrypt-failed', message: 'x' }], probes: [], files_total: 0, files_restored: 0 }, kept: false } : real(o)) });
    const w = await world({ capsule: failing });
    const before = treeRows(agentRoot(w));
    const r = await w.reserve.rest('aria', { approveReclaim: OWNER });
    assert.equal(r.type, 'rest_failed'); assert.equal(r.reclaim ?? null, null);
    assert.equal(w.reserve.state('aria'), 'active'); intact(before, w, 'a rest whose drill failed deleted nothing');
    assert.equal(w.reserve.get('aria').last_restore_verified_at ?? null, null, 'no verified time was earned');
  });

  it('L5 · a bit flipped in BOTH copies after a rest: the owner verb `reclaim` runs a FRESH drill, says reclaim_refused, and deletes nothing', async () => {
    const w = await world();
    await w.reserve.rest('aria');
    const before = treeSig(agentRoot(w));
    for (const root of w.storageRoots) {
      const chunk = [];
      const walk = (d) => { for (const n of readdirSync(d)) { const p = join(d, n); if (n === 'chunks') chunk.push(...readdirSync(p).map((f) => join(p, f))); else if (!n.includes('.')) { try { walk(p); } catch { /* a file */ } } } };
      walk(root);
      assert.ok(chunk.length >= 1, 'a chunk file exists in ' + root);
      const b = readFileSync(chunk[0]); b[b.length >> 1] ^= 0x01; writeFileSync(chunk[0], b);
    }
    const err = await rejects(w.reserve.reclaim('aria', { approval: OWNER }));
    assert.equal(err?.code, 'reclaim_refused', String(err?.message));
    assert.equal(treeSig(agentRoot(w)), before, 'the only plaintext was NOT deleted on the word of a stale drill');
  });

  it('L5 · the sandbox folder is a SYMLINK to somewhere else: the reclaim is refused and the outside target is untouched', async () => {
    const w = await world();
    await w.reserve.rest('aria');
    const outside = join(w.dir, 'precious'); mkdirSync(join(outside, 'sub'), { recursive: true });
    writeFileSync(join(outside, 'sub', 'canary.txt'), 'the owner\'s other work'); writeFileSync(join(outside, 'note.md'), '# not ours');
    const moved = agentRoot(w) + '.real';
    renameSync(agentRoot(w), moved);
    symlinkSync(outside, agentRoot(w));
    const before = { outside: treeSig(outside), moved: treeSig(moved) };
    const err = await rejects(w.reserve.reclaim('aria', { approval: OWNER }));
    assert.ok(err, 'a swapped-in link must be refused');
    assert.ok(['path_escape', 'reclaim_refused', 'not_resting'].includes(err.code) || /symbolic|link|escape|real directory/i.test(String(err.message)), err.code + ': ' + err.message);
    assert.equal(treeSig(outside), before.outside, 'the outside target is byte-identical');
    assert.equal(treeSig(moved), before.moved, 'and so is the real sandbox');
    assert.equal(await codeOf(w.local.reclaim({ slug: 'aria', dir: agentRoot(w), approval: { approved_by: 'owner', scope: 'sandbox', slug: 'aria' } })), 'path_escape', 'the runtime adapter refuses the link too');
    assert.equal(treeSig(outside), before.outside);
  });

  it('L5 · a link INSIDE a sandbox is never followed: a rest refuses a sandbox that holds one, and a reclaim that meets one later removes the LINK — what it pointed at keeps every file', async () => {
    const outside = (w) => { const o = join(w.dir, 'precious-' + Math.random().toString(16).slice(2, 8)); mkdirSync(o, { recursive: true }); writeFileSync(join(o, 'keep.txt'), 'keep me'); return o; };
    const genOf = (w) => join(agentRoot(w), readdirSync(agentRoot(w)).filter((g) => /^g\d{4}$/.test(g)).sort().pop());
    // (a) a link planted in the LIVE sandbox: the rest fails closed (it would be snapshotting something that is not memory) and deletes nothing
    const a = await world();
    const oa = outside(a);
    symlinkSync(oa, join(genOf(a), 'core', 'pointer-out'));
    const aBefore = treeSig(oa);
    const ra = await a.reserve.rest('aria', { approveReclaim: OWNER });
    assert.equal(ra.type, 'rest_failed', JSON.stringify(ra.detail));
    assert.equal(a.reserve.state('aria'), 'active'); assert.equal(treeSig(oa), aBefore); assert.ok(existsSync(agentRoot(a)));
    // (b) a link that appears in a RESTING sandbox, then an approved reclaim: refused or done — and never through the link
    const b = await world();
    await b.reserve.rest('aria');
    const ob = outside(b);
    symlinkSync(ob, join(genOf(b), 'core', 'pointer-out')); symlinkSync(join(ob, 'keep.txt'), join(genOf(b), 'core', 'file-out'));
    const bBefore = treeSig(ob);
    await rejects(b.reserve.reclaim('aria', { approval: OWNER }));
    assert.equal(treeSig(ob), bBefore, 'what the links pointed at was not touched, whatever the reclaim decided');
  });

  it('L5 · `tick` (an idle agent, a clock ten years ahead) rests it and NEVER reclaims; the sandbox is byte-identical and no approval is ever invented', async () => {
    const w = await world({ policy: { rest: { idle_s: 1 } } });
    const before = treeRows(agentRoot(w));
    w.clock.advance(10 * 365 * 24 * 3600 * 1000);
    const rs = await w.reserve.tick();
    assert.equal(rs.length, 1); assert.equal(rs[0].type, 'rested'); assert.equal(rs[0].reclaim, null);
    assert.equal(w.reserve.state('aria'), 'resting');
    intact(before, w, 'a timer rests an agent; it never deletes');
    const resting = treeSig(agentRoot(w));
    assert.deepEqual(await w.reserve.tick(), [], 'and a second tick finds nothing to do');
    assert.equal(treeSig(agentRoot(w)), resting);
  });

  it('L5 · `recover()` after a SIGKILL right before the reclaim of an APPROVED rest finishes the bookkeeping and deletes nothing — after a SIGKILL mid-wake it removes only the half-restored NEW generation, never an older one — and it finishes only a half-removed reclaim grave, never a live sandbox or any other folder', async () => {
    const CHILD = join(PKG('reserve'), 'test', 'helpers', 'crash-child.mjs');
    const crash = async (w, { killAt, op, approve = false, req = null }) => {
      const cfg = join(w.dir, `child-${Math.random().toString(16).slice(2)}.json`);
      writeFileSync(cfg, JSON.stringify({ dir: w.dir, killAt, op, approve, req, now: START + 120_000, tmpDir: w.tmpDir, storageRoots: w.storageRoots, sandboxRoot: w.sandboxRoot }));
      const r = await run(process.execPath, [CHILD, cfg], { timeoutMs: 60000 });
      assert.equal(r.signal, 'SIGKILL', `the child must die AT ${killAt}: ${r.out} ${r.err.slice(0, 200)}`);
      assert.ok(!r.out.includes('DONE'));
    };
    const restart = async (w) => {
      const { ownerKeys, refKey } = await loadKeys(w.dir);
      const clock = () => START + 600_000;
      const r = createReserve({ dir: w.dir, ownerKeys, refKey, clock, tmpDir: w.tmpDir, storage: w.storageRoots.map((root, i) => createFsStorage({ root, name: `fs-${i}` })), runtimes: { local: w.runtimes.local } });
      worlds.push({ reserve: r });
      return r;
    };
    // (1) the dead process was one step from deleting: the sandbox is on disk, approved or not
    const a = await world({ plainKeys: false });
    const aBefore = treeRows(agentRoot(a));
    await crash(a, { killAt: 'rest:before_reclaim', op: 'rest', approve: true });
    const ra = await restart(a);
    await ra.recover();
    intact(aBefore, a, 'recovery of a rest that was about to reclaim deleted nothing');
    assert.ok(existsSync(agentRoot(a)));
    assert.ok(['resting', 'active'].includes(ra.get('aria').state), ra.get('aria').state);
    assert.equal((await ra.verifyChain('aria')).ok, true);
    // (2) a wake that died after its new generation was restored: the OLD generation (the sandbox that was kept) is still there afterwards
    const b = await world({ plainKeys: false });
    await b.reserve.rest('aria');
    const g1 = join(agentRoot(b), 'g0001');
    const g1Before = treeSig(g1);
    await crash(b, { killAt: 'wake:restored', op: 'wake', req: { agent: 'aria', from: { kind: 'owner', id: 'cli' }, door: null, face: null, project: null, hydrate: 'full', session: null } }).catch(() => {});
    const rb = await restart(b);
    await rb.recover();
    assert.equal(treeSig(g1), g1Before, 'the older generation, which held the memory, was not touched by the recovery of a wake');
    // (3) RES-9: recovery may FINISH the removal of an interrupted, owner-approved reclaim (a ".reclaim-<slug>-<hex>" grave) — and only that: a live sandbox and any other folder stay
    const c = await world({ plainKeys: false });
    const decoy = join(c.sandboxRoot, 'precious-notes'); mkdirSync(decoy, { recursive: true }); writeFileSync(join(decoy, 'keep.md'), 'not a grave, not an agent: not ours to delete');
    const grave = join(c.sandboxRoot, '.reclaim-aria-0123456789ab'); mkdirSync(join(grave, 'core'), { recursive: true }); writeFileSync(join(grave, 'core', 'half-deleted.md'), 'x');
    const cBefore = { live: treeSig(agentRoot(c)), decoy: treeSig(decoy) };
    const rc = await restart(c);
    await rc.recover();
    assert.equal(treeSig(agentRoot(c)), cBefore.live, 'the live sandbox is byte-identical after recovery');
    assert.equal(treeSig(decoy), cBefore.decoy, 'a folder that is not a grave is not touched');
    assert.equal(readFileSync(join(decoy, 'keep.md'), 'utf8'), 'not a grave, not an agent: not ours to delete');
  });

  it('L5 · the storage adapters (mem, fs, counting) expose no delete / remove / unlink / purge — the ciphertext copies cannot be deleted through the Reserve\'s own adapters', async () => {
    const dir = await makeTmp('l5-adapters-');
    const adapters = { mem: createMemStorage(), fs: createFsStorage({ root: join(dir, 'copy') }), counting: createCountingStorage(createMemStorage()) };
    const DELETING = /^(?:delete|remove|unlink|rm|rmdir|rmrf|purge|prune|clear|erase|wipe|truncate|destroy|drop|evict|gc|reclaim)/i;
    for (const [name, a] of Object.entries(adapters)) {
      const names = new Set(); for (let o = a; o && o !== Object.prototype; o = Object.getPrototypeOf(o)) for (const k of Object.getOwnPropertyNames(o)) names.add(k);
      const bad = [...names].filter((k) => DELETING.test(k) && typeof a[k] === 'function');
      assert.deepEqual(bad, [], name + ' storage has a deleting method');
      assert.ok(['put', 'get', 'has', 'list', 'uri'].every((k) => typeof a[k] === 'function'), name + ' still has its normal methods');
    }
    // the check can fail: an adapter with a delete() is flagged by the same predicate
    const evil = { ...adapters.mem, delete: async () => {} };
    assert.ok(Object.keys(evil).some((k) => DELETING.test(k)), 'the predicate sees a delete()');
    // …and the Reserve never calls anything but these on a copy: after a rest and a reclaim the capsules are all still there
    const w = await world();
    await w.reserve.rest('aria', { approveReclaim: OWNER });
    for (const root of w.storageRoots) assert.ok(readdirSync(root).length >= 1, 'a reclaim of the sandbox leaves the ciphertext copy in ' + root);
  });
});

// ───────────────────────────────────────── the static eye (pure, so it can be mutated) ─────────────────────────────────────────
/**
 * Every `.reclaim(` call in a JavaScript source must hand over an approval — its arguments mention `approval` — or pass its caller's whole argument object straight through (`reclaim: (a) => ops.reclaim(a)`,
 * an adapter's own wrapper: the definition it forwards to is linted below).
 */
export function lintReclaimCalls(rel, src) {
  const toks = tokenize(src);
  const out = [];
  for (const c of calls(toks)) {
    if (!/(?:^|\.)reclaim$/.test(c.callee)) continue;
    const argText = c.args.map((t) => t.v).join(' ');
    const passThrough = c.args.length === 1 && c.args[0].k === 'id';
    if (!/\bapproval\b/.test(argText) && !passThrough) out.push(violation('L5', rel, c.line, `${c.callee}(${argText.slice(0, 50)}) — a reclaim that does not hand over the owner's approval`));
  }
  return out;
}
/** The runtime adapters' own reclaim: the owner's approval is checked BEFORE the sandbox module is asked to delete. */
export function lintReclaimDefinition(rel, src) {
  const i = src.indexOf('async reclaim(');
  if (i < 0) return [];
  const j = src.indexOf('reclaimSandbox(', i);
  const body = src.slice(i, j < 0 ? i + 400 : j);
  return /approved_by\s*!==\s*'owner'/.test(body) ? [] : [violation('L5', rel, src.slice(0, i).split('\n').length, 'reclaim() reaches the sandbox module without checking approval.approved_by === "owner"')];
}
const DELETERS = /^(?:rm|rmSync|rmdir|rmdirSync|unlink|unlinkSync|removeTree|removeTreeFd|removeEntryAt|reclaimSandbox)$/;
/**
 * The Reserve files that may hold a deletion verb, and the one sentence of why. A deletion verb anywhere else is a violation.
 * A STRING allows the file. An OBJECT `{ why, max, inside }` is a SCOPE, not a blanket (PAʻA review TRI-8, 21 Dec 2026): at most `max` deletion verbs, every one of them
 * inside the function named `inside` — a second unlink anywhere else in that file (the owner key, say) goes red.
 */
const MAY_DELETE = new Map([
  ['reserve.mjs', 'its own temp and staging folders, the half-restored generation of a failed wake, a failed registration, and files the secret scan excluded from the Reserve\'s own fresh copy'],
  ['sandbox.mjs', 'the approval-gated reclaim of a sandbox, and its own temp folders'], ['safefs.mjs', 'the descriptor-relative removal the sandbox module is built on, and atomic-write temp files'],
  ['runtime-common.mjs', 'the runtime adapters\' reclaim (approval checked first)'], ['lock.mjs', 'its own lock files'], ['fsutil.mjs', 'atomic-write temp files'], ['storage-fs.mjs', 'atomic-write temp files of a put (never a stored object)'],
  ['drill.mjs', 'the plaintext it restored for a drill'], ['drills.mjs', 'the plaintext it restored for a drill'],
  ['keys.mjs', { why: 'the destruction of ONE per-agent shred key file (0600, the Reserve\'s own vault) at the end of a FORGET the three key-holders signed and a cooling period let stand — forgetting by key destruction (spec/thirds-0.2.md §3, law L25); never a stored object, never a sandbox, never the owner\'s keys', max: 1, inside: 'destroyAgentShredKey' }],
]);
/** the line span of `function <name>(…) { … }` (async, exported or not) in a token stream → { from, to } | null */
export function functionSpan(toks, name) {
  for (let i = 0; i + 2 < toks.length; i++) {
    if (toks[i].k !== 'id' || toks[i].v !== 'function' || toks[i + 1].k !== 'id' || toks[i + 1].v !== name || toks[i + 2].k !== 'p' || toks[i + 2].v !== '(') continue;
    const params = matching(toks, i + 2);
    if (params < 0 || !toks[params + 1] || toks[params + 1].k !== 'p' || toks[params + 1].v !== '{') return null;
    const close = matching(toks, params + 1);
    return close < 0 ? null : { from: toks[i].line, to: toks[close].line };
  }
  return null;
}
export function lintDeleters(rel, src) {
  const base = rel.split('/').pop();
  const toks = tokenize(src);
  const found = calls(toks).filter((c) => DELETERS.test(c.callee.split('.').pop()));
  const allow = MAY_DELETE.get(base);
  if (!allow) return found.map((c) => violation('L5', rel, c.line, `${c.callee}(…) — a deletion verb in a file that is not allowed to have one`));
  if (typeof allow === 'string') return [];
  const out = [];
  const span = functionSpan(toks, allow.inside);
  if (!span) { if (found.length) out.push(violation('L5', rel, found[0].line, `the allowlist admits deletion only inside ${allow.inside}(), which this file does not define`)); return out; }
  for (const c of found) if (c.line < span.from || c.line > span.to) out.push(violation('L5', rel, c.line, `${c.callee}(…) — a deletion verb outside ${allow.inside}() (lines ${span.from}–${span.to}), the one place this file may delete`));
  if (found.length > allow.max) out.push(violation('L5', rel, found[allow.max].line, `${found.length} deletion verbs in a file allowed ${allow.max} (inside ${allow.inside}())`));
  return out;
}

describe('laws/no-ai-delete (L5) — static', () => {
  const readSrc = (dir) => readdirSync(dir).filter((f) => f.endsWith('.mjs')).map((f) => ({ rel: `packages/reserve/src/${dir.endsWith('adapters') ? 'adapters/' : ''}${f}`, text: readFileSync(join(dir, f), 'utf8') }));
  it('L5 · every `.reclaim(` call in packages/reserve/src hands over the approval, the adapters check the OWNER before they delete, and no module outside the allowed few holds a deletion verb', () => {
    const files = [...readSrc(join(PKG('reserve'), 'src')), ...readSrc(join(PKG('reserve'), 'src', 'adapters'))];
    assert.ok(files.length >= 20, 'the Reserve\'s sources were read: ' + files.length);
    const reclaimCalls = files.flatMap((f) => calls(tokenize(f.text)).filter((c) => /(?:^|\.)reclaim$/.test(c.callee)).map((c) => ({ ...c, rel: f.rel })));
    assert.ok(reclaimCalls.length >= 3, 'the lint saw the reclaim call sites: ' + reclaimCalls.map((c) => c.rel + ':' + c.line).join(', '));
    const common = files.find((f) => f.rel.endsWith('runtime-common.mjs'));
    assert.deepEqual(lintReclaimDefinition(common.rel, common.text), [], 'the adapters\' reclaim checks the owner');
    assert.ok(common.text.includes('async reclaim('), 'the lint saw the definition');
    settle('L5', files.flatMap((f) => [...lintReclaimCalls(f.rel, f.text), ...lintDeleters(f.rel, f.text)]), 'a reclaim without an approval, or a deletion verb where none belongs');
  });

  it('L5 · MUTATION: a reclaim without its approval, an adapter that deletes before checking the owner, and a deletion verb in a forbidden file are flagged; the real shapes are not', () => {
    assert.equal(lintReclaimCalls('x.mjs', 'await rt.reclaim({ slug, dir });').length, 1);
    assert.equal(lintReclaimCalls('x.mjs', 'await rt.reclaim({ slug, dir, approval: ap });').length, 0);
    assert.equal(lintReclaimCalls('x.mjs', 'reclaim: (a) => ops.reclaim(a),').length, 0, 'a forwarding wrapper is fine: its definition is linted');
    assert.equal(lintReclaimDefinition('x.mjs', "async reclaim({ slug, dir, approval }) {\n  const r = await reclaimSandbox({ root, dir });\n}").length, 1);
    assert.equal(lintReclaimDefinition('x.mjs', "async reclaim({ slug, dir, approval }) {\n  if (!approval || approval.approved_by !== 'owner') throw new Error('x');\n  const r = await reclaimSandbox({ root, dir });\n}").length, 0);
    assert.equal(lintDeleters('packages/reserve/src/brain-local.mjs', 'await rm(dir, { recursive: true });').length, 1);
    assert.equal(lintDeleters('packages/reserve/src/sandbox.mjs', 'await rm(dir, { recursive: true });').length, 0);
    // the SCOPED allowlist of keys.mjs (PAʻA TRI-8): the real file is green; a second unlink — outside destroyAgentShredKey, or a second one inside it — is red; a file without the function may not delete at all
    const keysSrc = readFileSync(join(PKG('reserve'), 'src', 'keys.mjs'), 'utf8');
    assert.equal((keysSrc.match(/\bunlink\(/g) ?? []).length, 1, 'keys.mjs holds exactly one unlink( today');
    assert.deepEqual(lintDeleters('packages/reserve/src/keys.mjs', keysSrc), [], 'the real keys.mjs: one unlink, inside destroyAgentShredKey');
    const outside = lintDeleters('packages/reserve/src/keys.mjs', keysSrc + '\nexport async function wipeOwner(dir) { await unlink(join(keysDir(dir), KEY_FILES.owner)); }\n');
    assert.equal(outside.length, 2, 'a second unlink OUTSIDE the function: outside + over the count');
    assert.match(outside[0].text, /outside destroyAgentShredKey/); assert.match(outside[1].text, /2 deletion verbs in a file allowed 1/);
    const inside = lintDeleters('packages/reserve/src/keys.mjs', keysSrc.replace('await unlink(p);', 'await unlink(p); await unlink(p + ".bak");'));
    assert.equal(inside.length, 1); assert.match(inside[0].text, /2 deletion verbs in a file allowed 1/);
    const rmInside = lintDeleters('packages/reserve/src/keys.mjs', keysSrc.replace('await unlink(p);', 'await rm(p);'));
    assert.deepEqual(rmInside, [], 'the verb may change; the place and the count may not');
    assert.equal(lintDeleters('packages/reserve/src/keys.mjs', 'await unlink(x);').length, 1, 'a keys.mjs without destroyAgentShredKey may delete nothing');
    assert.match(lintDeleters('packages/reserve/src/keys.mjs', 'await unlink(x);')[0].text, /does not define/);
    const span = functionSpan(tokenize(keysSrc), 'destroyAgentShredKey');
    assert.ok(span && span.from < span.to, 'the function span was found: ' + JSON.stringify(span));
    assert.equal(functionSpan(tokenize(keysSrc), 'noSuchFunction'), null);
  });
});

// ───────────────────────────────────────── the command line, and its mutation twins ─────────────────────────────────────────
describe('laws/no-ai-delete (L5) — the command line on a generated door, and the mutants', () => {
  const S = {};
  before(async () => {
    S.base = tmp(null, 'ohana-l5-');
    const d = await buildDoor(S.base);
    const init = await ohana(['sanctuary', 'init', '-C', d.root]);
    assert.equal(init.code, 0, init.err + init.out);
    S.root = d.root;
  });
  after(() => { rmSync(S.base, { recursive: true, force: true }); });
  const freshDoor = async (name) => { const to = join(S.base, name); const r = await run('cp', ['-a', S.root, to]); assert.equal(r.code, 0); return to; };

  it('L5 · `ohana sanctuary rest` leaves the sandbox; `--approve-reclaim bogus` is refused and deletes nothing; only `--approve-reclaim synthetic-sandbox` deletes — the sandbox, and nothing else of the project', async () => {
    const door = await freshDoor('real');
    const problems = await lifecycleProblems({ door });
    assert.deepEqual(problems, []);
  });

  it('L5 · MUTATION (the command line): with the approval gate removed in one line of a copy of the repository, the very same check comes back RED — it names a rest that nobody approved', async (t) => {
    const mutant = repoMutant(t, GATE_REMOVED);
    const door = await freshDoor('mutant');
    const problems = await lifecycleProblems({ ohanaBin: mutant.ohanaBin, door });
    assert.ok(problems.length >= 1, 'the check must fail on the mutant');
    assert.ok(problems.some((p) => /^B:.*(?:NO owner approval|deleted)/.test(p) || /^A:/.test(p)), 'it names the plain rest that deleted: ' + JSON.stringify(problems));
  });

  it('L5 · MUTATION (in process): with the copies floor removed from a copy of the Reserve (max(2, min_copies) → min_copies) a single verified copy DOES reclaim — the one-copy property catches it', async (t) => {
    const impl = await reserveMutant(t, [['reserve.mjs', 'copiesOk >= Math.max(2, entry.policy.rest.min_copies)', 'copiesOk >= entry.policy.rest.min_copies']]);
    const dir = await makeTmp('l5-mutant-world-');
    const { ownerKeys, refKey } = await impl.initKeys(dir);
    const roots = [join(dir, 'copies', 'a')];
    const sandboxRoot = join(dir, 'sanctuary', 'sandboxes');
    const clock = testClock();
    await mkdirSync(join(dir, 'tmp'), { recursive: true });
    const reserve = impl.createReserve({ dir, ownerKeys, refKey, clock, tmpDir: join(dir, 'tmp'), storage: roots.map((root, i) => impl.createFsStorage({ root, name: `fs-${i}` })), runtimes: { local: impl.createLocalRuntime({ sandboxRoot, scan: scanForSecrets, clock }) } });
    const pack = join(dir, 'pack'); await writePack(pack);
    await reserve.register({ slug: 'aria', name: 'Aria', emoji: '🌺', role: 'door steward', srcDir: pack, faces: ['aria'], doors: ['a.example'], probes: await standardProbes(pack), policy: { rest: { min_copies: 1 } } });
    const r = await reserve.rest('aria', { approveReclaim: OWNER });
    assert.ok(r.reclaim && !existsSync(join(sandboxRoot, 'aria')), 'the mutant reclaimed on ONE verified copy — exactly what the real property forbids');
    await reserve.close();
  });
});
