// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// Restart safety (spec §8): kill the process (SIGKILL) at injected points in the middle of a rest or a wake and prove that afterwards the
// registry is consistent, the copies are consistent, the receipt chain verifies, and NOTHING WAS RECLAIMED before the commit.
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { lstat, readdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createFsStorage, createLocalRuntime, createReserve, loadKeys } from '../src/index.mjs';
import { scanForSecrets } from '../src/capsule-bridge.mjs';
import { listTree } from '../src/sandbox.mjs';
import { readRegistrySync } from '../src/registry.mjs';
import { lockHeld } from '../src/lock.mjs';
import { ciphertextDrill } from '../src/drills.mjs';
import { realCapsule } from '../src/capsule-bridge.mjs';
import { closeWorld, makeWorld, START, wakeA } from './helpers/world.mjs';
import { cleanupAfterAll } from './helpers/tmp.mjs';

cleanupAfterAll();
const CHILD = join(dirname(fileURLToPath(import.meta.url)), 'helpers', 'crash-child.mjs');
const worlds = [];
const after_ = [];
after(async () => { for (const w of worlds) await closeWorld(w); for (const r of after_) await r.close(); });

async function crash(w, { killAt, op, approve = false, req = null }) {
  const cfg = join(w.dir, `child-${Math.random().toString(16).slice(2)}.json`);
  await writeFile(cfg, JSON.stringify({ dir: w.dir, killAt, op, approve, req, now: START + 120_000, tmpDir: w.tmpDir, storageRoots: w.storageRoots, sandboxRoot: w.sandboxRoot }));
  const r = spawnSync(process.execPath, [CHILD, cfg], { encoding: 'utf8', timeout: 60000 });
  assert.equal(r.signal, 'SIGKILL', `the child must die AT the failpoint "${killAt}" (status ${r.status}; stdout ${r.stdout}; stderr ${r.stderr.slice(0, 300)})`);
  assert.ok(!r.stdout.includes('DONE'));
  return r;
}

// a brand-new Reserve process-image over the same directory: what a restart sees
async function restart(w) {
  const { ownerKeys, refKey } = await loadKeys(w.dir);
  const r = createReserve({
    dir: w.dir, ownerKeys, refKey, clock: () => START + 600_000, tmpDir: w.tmpDir,
    storage: w.storageRoots.map((root, i) => createFsStorage({ root, name: `fs-${i}` })),
    runtimes: { local: createLocalRuntime({ sandboxRoot: w.sandboxRoot, scan: scanForSecrets, clock: () => START + 600_000 }) },
  });
  after_.push(r);
  return r;
}

async function assertConsistent(w, r, { state }) {
  const reg = readRegistrySync(join(w.dir, 'sanctuary/reserve/registry.json'));
  const e = reg.agents.aria;
  assert.equal(e.state, state);
  for (const k of ['pending_receipt', 'rest_op', 'waking']) assert.equal(e[k], undefined, `${k} must be cleared by recovery`);
  if (state !== 'verifying') assert.equal(e.pending?.ready, undefined);
  const v = await r.verifyChain('aria');
  assert.equal(v.ok, true, JSON.stringify(v.errors));
  assert.deepEqual(await readdir(join(w.dir, 'sanctuary/reserve/staging')), [], 'no plaintext staging directory is left behind');
  assert.ok(!(await readdir(join(w.dir, 'sanctuary/reserve'))).some((f) => /\.tmp-\d+-/.test(f)), 'no half-written temp file is left');
  assert.equal(await lockHeld(join(w.dir, 'sanctuary/reserve/locks/aria.lock')), false, 'the dead process\'s lock holds nothing (it is gone or provably stale)');
  if (e.head) {
    const c = await ciphertextDrill({ capsule: realCapsule, adapters: w.storage, agentRef: e.agent_ref, head: e.head, expectedOwnerPub: r.ownerPublicKey, tmpRoot: w.tmpDir, minCopies: 2 });
    assert.equal(c.ok, true, 'the head capsule is intact in every copy (checked without writing a receipt)');
  }
  return e;
}

// the growth ledger is append-only and the rest appends derived events to it BEFORE snapshotting: everything else must be byte-identical
async function sameExceptLedger(after, before, msg) {
  const strip = (l) => l.filter((f) => f.path !== 'core/growth.jsonl');
  assert.deepEqual(strip(after), strip(before), msg);
  assert.ok(after.some((f) => f.path === 'core/growth.jsonl') || !before.some((f) => f.path === 'core/growth.jsonl'), 'the ledger was not deleted');
}

const REST_POINTS_BEFORE_COMMIT = ['registry:atomic:tmp_written#1', 'rest:preparing', 'rest:staged', 'rest:capsule_created', 'rest:verifying_marked', 'rest:put:0:chunk', 'rest:put:0:capsule.json', 'rest:replicated:0', 'rest:replicated', 'rest:copies_verified', 'rest:drilled'];

describe('kill mid-rest: the agent is still active, nothing is reclaimed, the registry and copies are consistent', () => {
  for (const killAt of REST_POINTS_BEFORE_COMMIT) {
    test(`SIGKILL at ${killAt} (with an approved reclaim in flight)`, async () => {
      const w = await makeWorld();
      worlds.push(w);
      const before = await listTree(join(w.sandboxRoot, 'aria', 'g0001'));
      await crash(w, { killAt, op: 'rest', approve: true });
      const r = await restart(w);
      const did = await r.recover();
      const e = await assertConsistent(w, r, { state: 'active' });
      assert.equal(e.head, null, 'no capsule became the head');
      assert.equal(e.last_restore_verified_at, null, 'nothing was verified');
      await sameExceptLedger(await listTree(join(w.sandboxRoot, 'aria', 'g0001')), before, 'NOTHING WAS RECLAIMED: every file of the live sandbox is byte-identical');
      assert.equal((await r.receipts('aria')).length, 0);
      if (killAt !== 'registry:atomic:tmp_written#1') assert.ok(did.some((d) => d.slug === 'aria'), `recovery had work to do: ${JSON.stringify(did)}`);
      // the agent keeps working, and the next rest is a normal one
      const ans = await r.ask('aria', { text: 'who are you?', context: { door: 'a.example', session_ref: 'a'.repeat(64) } });
      assert.match(ans.text, /Aria/);
      const rested = await r.rest('aria');
      assert.equal(rested.type, 'rested');
      assert.equal(rested.capsule_seq, 1);
      assert.equal((await r.verifyChain('aria')).ok, true);
    });
  }

  test('a copy half-written by the dead process is never mistaken for a capsule: it has no header, and it is not the head', async () => {
    const w = await makeWorld();
    worlds.push(w);
    await crash(w, { killAt: 'rest:put:0:chunk', op: 'rest' });
    const r = await restart(w);
    await r.recover();
    const base = join(w.storageRoots[0], 'capsules');
    const refs = await readdir(base);
    const dirs = (await Promise.all(refs.map(async (ref) => (await readdir(join(base, ref))).map((d) => join(base, ref, d))))).flat();
    assert.equal(dirs.length, 1);
    assert.deepEqual((await readdir(dirs[0])).sort(), ['chunks'], 'chunks only: no capsule.json, so it can never verify as a capsule');
    assert.equal(r.get('aria').orphans.length, 1, 'the unreferenced capsule is recorded for the owner, not deleted');
    assert.equal(r.get('aria').head, null);
    assert.deepEqual(await readdir(join(w.storageRoots[1])).catch(() => []), [], 'the second copy was never started');
  });
});

describe('what the dead process had already written is not written twice', () => {
  test('growth events derived before the crash are not duplicated by the next rest (idempotent per type, ref and hash)', async () => {
    const w = await makeWorld();
    worlds.push(w);
    await crash(w, { killAt: 'rest:staged', op: 'rest' });
    const r = await restart(w);
    await r.recover();
    const rested = await r.rest('aria');
    assert.equal(rested.type, 'rested');
    const { readLedger } = await import('../src/ledger.mjs');
    const ledger = await readLedger(join(w.sandboxRoot, 'aria', 'g0001'));
    assert.equal(ledger.ok, true);
    const keys = ledger.events.map((e) => `${e.type}|${e.ref}|${e.hash}`);
    assert.equal(new Set(keys).size, keys.length, 'no duplicate event');
    assert.equal(rested.detail.growth.count, 2);
  });
});

describe('kill after the rest was verified: recovery FINISHES it (it never deletes anything itself)', () => {
  for (const killAt of ['rest:ready_marked', 'rest:before_reclaim']) {
    test(`SIGKILL at ${killAt} ⇒ resting, a signed receipt, the sandbox still there (recovery never acts on the approval itself)`, async () => {
      const w = await makeWorld();
      worlds.push(w);
      const before = await listTree(join(w.sandboxRoot, 'aria', 'g0001'));
      await crash(w, { killAt, op: 'rest', approve: true });
      const r = await restart(w);
      const did = await r.recover();
      assert.equal(did.length, 1);
      const e = await assertConsistent(w, r, { state: 'resting' });
      assert.equal(e.head.seq, 1);
      assert.ok(e.last_restore_verified_at, 'the drill had passed before the crash');
      const rs = await r.receipts('aria');
      assert.deepEqual(rs.map((x) => x.type), ['rested']);
      assert.equal(rs[0].reclaim, null, 'the receipt does not claim a reclamation that did not happen');
      await sameExceptLedger(await listTree(join(w.sandboxRoot, 'aria', 'g0001')), before, 'recovery never deletes: the sandbox is intact');
      const out = await r.wake(r.makeWakeRequest({ agent: 'aria', door: 'a.example', face: 'aria', project: 'project:a.example', hydrate: 'project', session: 'after' }));
      assert.equal(out.receipt.type, 'woke');
      assert.match((await r.ask('aria', { text: 'when does the garden door open?', context: { door: 'a.example', session_ref: 'a'.repeat(64) } })).text, /nine in the morning/);
    });
  }

  for (const killAt of ['rest:after_reclaim', 'registry:atomic:tmp_written#4', 'commit:registered']) {
    test(`SIGKILL at ${killAt}, after the reclaim ran: recovery writes the receipt and claims the reclamation because the sandbox really is gone; the agent wakes from the capsule alone`, async () => {
      const w = await makeWorld();
      worlds.push(w);
      await crash(w, { killAt, op: 'rest', approve: true });
      await assert.rejects(() => lstat(join(w.sandboxRoot, 'aria')), { code: 'ENOENT' }, 'the reclaim had happened (the owner approved it, the drill had passed)');
      const r = await restart(w);
      await r.recover();
      const e = await assertConsistent(w, r, { state: 'resting' });
      const [rs] = await r.receipts('aria');
      assert.equal(rs.type, 'rested');
      assert.equal(rs.reclaim.approved_by, 'owner');
      assert.ok(rs.reclaim.bytes > 500);
      assert.equal(e.head.seq, 1);
      const out = await r.wake(r.makeWakeRequest({ agent: 'aria', door: 'a.example', face: 'aria', project: 'project:a.example', hydrate: 'project', session: 'after' }));
      assert.equal(out.receipt.type, 'woke');
    });
  }

  test('recovery is idempotent: running it twice (or from two processes) changes nothing the second time', async () => {
    const w = await makeWorld();
    worlds.push(w);
    await crash(w, { killAt: 'commit:registered', op: 'rest' });
    const r = await restart(w);
    assert.equal((await r.recover()).length, 1);
    const snapshot = await readFile(join(w.dir, 'sanctuary/reserve/registry.json'), 'utf8');
    assert.deepEqual(await r.recover(), []);
    const r2 = await restart(w);
    assert.deepEqual(await r2.recover(), []);
    assert.equal(await readFile(join(w.dir, 'sanctuary/reserve/registry.json'), 'utf8'), snapshot);
  });
});

describe('kill mid-wake: the agent is asleep again, the capsule untouched, no half-restored directory', () => {
  for (const killAt of ['wake:waking_marked', 'wake:restored', 'wake:before_commit']) {
    test(`SIGKILL at ${killAt}`, async () => {
      const w = await makeWorld();
      worlds.push(w);
      await w.reserve.rest('aria');
      const head = w.reserve.get('aria').head;
      const gens = await readdir(join(w.sandboxRoot, 'aria'));
      await crash(w, { killAt, op: 'wake', req: wakeA(w) });
      const r = await restart(w);
      const did = await r.recover();
      assert.ok(did.some((d) => d.did.includes('wake_aborted')));
      const e = await assertConsistent(w, r, { state: 'resting' });
      assert.deepEqual(e.head, head);
      assert.deepEqual(await readdir(join(w.sandboxRoot, 'aria')), gens, 'the restore the dead process was doing is gone; the old sandbox is untouched');
      assert.equal(e.wakes?.length ?? 0, 0, 'the wake never counted');
      assert.equal((await r.receipts('aria')).length, 1, 'only the rest receipt exists');
      const out = await r.wake(r.makeWakeRequest({ agent: 'aria', door: 'a.example', face: 'aria', project: 'project:a.example', hydrate: 'project', session: 'retry' }));
      assert.equal(out.receipt.type, 'woke');
    });
  }

  test('SIGKILL after the wake was committed but before its receipt reached the file: recovery appends it; the agent is awake and answers', async () => {
    const w = await makeWorld();
    worlds.push(w);
    await w.reserve.rest('aria');
    await crash(w, { killAt: 'commit:registered', op: 'wake', req: wakeA(w) });
    const r = await restart(w);
    await r.recover();
    const e = await assertConsistent(w, r, { state: 'active' });
    assert.equal(e.sandbox.gen, 2);
    assert.deepEqual((await r.receipts('aria')).map((x) => x.type), ['rested', 'woke']);
    assert.match((await r.ask('aria', { text: 'when does the garden door open?', context: { door: 'a.example', session_ref: 'a'.repeat(64) } })).text, /nine in the morning/, 're-attached to the restored sandbox');
  });
});

describe('two processes, one agent: the lock makes concurrent wakes one restore (across processes)', () => {
  test('a child and the parent wake the same sleeping agent at the same time: exactly one `woke` receipt', async () => {
    const w = await makeWorld();
    worlds.push(w);
    await w.reserve.rest('aria');
    const cfg = join(w.dir, 'child-xproc.json');
    const req = wakeA(w, { session: 'child-session' });
    await writeFile(cfg, JSON.stringify({ dir: w.dir, killAt: 'never', op: 'wake-print', req, now: START + 120_000, tmpDir: w.tmpDir, storageRoots: w.storageRoots, sandboxRoot: w.sandboxRoot }));
    const { spawn } = await import('node:child_process');
    const child = spawn(process.execPath, [CHILD, cfg], { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    child.stdout.on('data', (d) => { out += d; });
    const parent = w.reserve.wake(wakeA(w, { session: 'parent-session' }));
    const [p] = await Promise.all([parent, new Promise((res) => child.on('exit', res))]);
    assert.match(out, /DONE/);
    const rs = await w.reserve.receipts('aria');
    assert.equal(rs.filter((x) => x.type === 'woke').length, 1, 'one restore, whichever process won the lock');
    assert.equal(w.reserve.state('aria'), 'active');
    assert.ok(p.receipt || p.already_active || p.joined);
    assert.equal((await w.reserve.verifyChain('aria')).ok, true);
  });
});
