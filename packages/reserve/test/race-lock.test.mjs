// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// RES-2 (PAʻA, medium): after a crash leaves a stale lock behind, several processes start at once and all find it stale. The old code let each of them
// "rename away whatever is at the path now" — so the slower one removed the FRESH lock the faster one had just created: two holders at once, and lost
// updates in the registry. Stealing is now serialised behind an O_EXCL guard and removes only the very record that was judged stale.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { hostname } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { emptyRegistry } from '../src/registry.mjs';
import { cleanupAfterAll, makeTmp } from './helpers/tmp.mjs';

cleanupAfterAll();
const CHILD = join(dirname(fileURLToPath(import.meta.url)), 'helpers', 'lock-child.mjs');
const N = 8;
const deadPid = () => spawnSync(process.execPath, ['-e', '0']).pid; // a pid that is verifiably gone: what a SIGKILLed Reserve leaves behind
const stale = () => JSON.stringify({ pid: deadPid(), host: hostname(), start_ms: Date.now() - 1000, proc_start: null, token: 'deadbeefdeadbeef' });
const run = (args) => new Promise((res) => { const c = spawn(process.execPath, [CHILD, ...args], { stdio: 'ignore' }); c.on('exit', res); });

describe('RES-2 · a stale lock is replaced by exactly one process', () => {
  test(`${N} processes find the same stale lock at the same instant: never two inside the critical section (8 rounds)`, async () => {
    const base = await makeTmp('race-lock-');
    let overlap = 0;
    let rounds = 0;
    for (let round = 0; round < 8 && overlap === 0; round++) {
      rounds += 1;
      const path = join(base, `r${round}.lock`);
      const log = join(base, `r${round}.log`);
      writeFileSync(path, stale());
      writeFileSync(log, '');
      const startAt = Date.now() + 350;
      await Promise.all(Array.from({ length: N }, () => run(['lock', path, log, String(startAt)])));
      const ev = readFileSync(log, 'utf8').trim().split('\n').map((l) => l.split(' ')).map(([k, pid, t]) => ({ k, pid, t: BigInt(t) })).sort((a, b) => (a.t < b.t ? -1 : 1));
      assert.equal(ev.length, 2 * N, `every process got the lock in the end (round ${round})`);
      let inside = 0;
      let max = 0;
      for (const e of ev) { inside += e.k === 'E' ? 1 : -1; max = Math.max(max, inside); }
      if (max > 1) overlap += 1;
    }
    assert.equal(overlap, 0, `two processes held the same lock at once after a stale-lock steal (round ${rounds})`);
  });

  test(`the registry keeps every update when ${N} processes each do one read-modify-write after a crash left registry.lock behind (6 rounds)`, async () => {
    const base = await makeTmp('race-reg-');
    let lost = 0;
    let rounds = 0;
    for (let round = 0; round < 6 && lost === 0; round++) {
      rounds += 1;
      const dir = join(base, `reg${round}`);
      mkdirSync(dir);
      const regPath = join(dir, 'registry.json');
      const lockPath = join(dir, 'registry.lock');
      const data = emptyRegistry('A'.repeat(43));
      data.agents.aria = { slug: 'aria', name: 'Aria', emoji: '', role: '', agent_ref: 'B'.repeat(22), state: 'resting', state_since: '2026-11-28T04:00:00Z', faces: [], doors: [], lineage: ['aria'], head: null, storage: [], runtime: { adapter: 'local' }, last_restore_verified_at: null, policy: { rest: {}, wake: {} }, receipt_head: null };
      writeFileSync(regPath, JSON.stringify(data));
      writeFileSync(lockPath, stale());
      const startAt = Date.now() + 350;
      await Promise.all(Array.from({ length: N }, () => run(['reg', regPath, lockPath, String(startAt)])));
      const got = JSON.parse(readFileSync(regPath, 'utf8')).agents.aria.counter;
      if (got !== N) lost = N - got;
    }
    assert.equal(lost, 0, `LOST UPDATE: ${lost} of ${N} read-modify-writes vanished after a stale registry.lock (round ${rounds})`);
  });

  test('a steal guard left behind by a process that died inside the steal does not wedge the lock', async () => {
    const base = await makeTmp('race-guard-');
    const path = join(base, 'x.lock');
    writeFileSync(path, stale());
    writeFileSync(`${path}.steal`, JSON.stringify({ pid: deadPid(), host: hostname(), start_ms: Date.now(), proc_start: null, token: 'g' }));
    const log = join(base, 'x.log');
    writeFileSync(log, '');
    await run(['lock', path, log, String(Date.now() + 50)]);
    assert.equal(readFileSync(log, 'utf8').trim().split('\n').length, 2, 'the lock was taken and released');
  });

  test('a live holder is still never replaced (the serialisation did not weaken the stale rule)', async () => {
    const { acquireLock } = await import('../src/lock.mjs');
    const base = await makeTmp('race-live-');
    const a = await acquireLock(join(base, 'l.lock'));
    await assert.rejects(() => acquireLock(join(base, 'l.lock'), { waitMs: 60, retryMs: 5 }), { code: 'busy' });
    await a.release();
  });
});
