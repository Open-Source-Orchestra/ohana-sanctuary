// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// O_EXCL lockfiles (stale only when the holder is verifiably gone) and the atomic, strictly validated registry.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFile, stat, writeFile, mkdir } from 'node:fs/promises';
import { hostname } from 'node:os';
import { join } from 'node:path';
import { acquireLock, holderGone, lockHeld, procStart, withLock } from '../src/lock.mjs';
import { Registry, emptyRegistry, validateRegistry } from '../src/registry.mjs';
import { cleanupAfterAll, makeTmp } from './helpers/tmp.mjs';

cleanupAfterAll();
const OWNER = 'A'.repeat(43);

const deadPid = () => {
  const r = spawnSync(process.execPath, ['-e', 'process.stdout.write(String(process.pid))'], { encoding: 'utf8' });
  return Number(r.stdout);
};
const fakeLock = (path, info) => writeFile(path, JSON.stringify(info));

describe('lockfiles', () => {
  test('O_EXCL: a second holder is refused while the first holds it, and may take it after release', async () => {
    const dir = await makeTmp();
    const p = join(dir, 'x.lock');
    const a = await acquireLock(p);
    await assert.rejects(() => acquireLock(p, { waitMs: 0 }), { code: 'busy' });
    await a.release();
    const b = await acquireLock(p, { waitMs: 0 });
    await b.release();
    await assert.rejects(() => stat(p), { code: 'ENOENT' });
  });

  test('the lock records pid, host, start time and process identity', async () => {
    const dir = await makeTmp();
    const p = join(dir, 'x.lock');
    const a = await acquireLock(p);
    const info = JSON.parse(await readFile(p, 'utf8'));
    assert.equal(info.pid, process.pid);
    assert.equal(info.host, hostname());
    assert.ok(Number.isFinite(info.start_ms));
    assert.equal(info.proc_start, procStart(process.pid));
    await a.release();
  });

  test('mutual exclusion: 25 concurrent critical sections never overlap', async () => {
    const dir = await makeTmp();
    const p = join(dir, 'm.lock');
    let inside = 0;
    let max = 0;
    let total = 0;
    await Promise.all(Array.from({ length: 25 }, () => withLock(p, { waitMs: 20000, retryMs: 2 }, async () => {
      inside += 1; max = Math.max(max, inside);
      await new Promise((r) => setTimeout(r, 3));
      total += 1; inside -= 1;
    })));
    assert.equal(max, 1);
    assert.equal(total, 25);
  });

  test('a holder that is verifiably gone (dead pid) is replaced at once, even though the lock is seconds old', async () => {
    const dir = await makeTmp();
    const p = join(dir, 'dead.lock');
    await fakeLock(p, { pid: deadPid(), host: hostname(), start_ms: Date.now(), proc_start: null, token: 'dead' });
    let stolen = null;
    const a = await acquireLock(p, { waitMs: 0, onSteal: (i) => { stolen = i; } });
    assert.ok(stolen, 'the steal is reported');
    await a.release();
  });

  test('a LIVE holder is never replaced, however old the lock claims to be (age alone steals nothing)', async () => {
    const dir = await makeTmp();
    const p = join(dir, 'live.lock');
    await fakeLock(p, { pid: process.pid, host: hostname(), start_ms: Date.now() - 3_600_000, proc_start: procStart(process.pid), token: 'live' });
    await assert.rejects(() => acquireLock(p, { waitMs: 0 }), { code: 'busy' });
    assert.equal(await lockHeld(p), true);
  });

  test('pid reuse: same pid but a different process start identity counts as gone', async () => {
    const dir = await makeTmp();
    const p = join(dir, 'reuse.lock');
    const info = { pid: process.pid, host: hostname(), start_ms: Date.now(), proc_start: '1', token: 'reuse' };
    assert.equal(holderGone(info), procStart(process.pid) !== null && procStart(process.pid) !== '1');
    if (procStart(process.pid) !== null) {
      await fakeLock(p, info);
      const a = await acquireLock(p, { waitMs: 0 });
      await a.release();
    }
  });

  test('an unreadable or foreign-host lock is replaced only after 5 minutes', async () => {
    const dir = await makeTmp();
    for (const [name, content] of [['torn.lock', '{"pid":'], ['foreign.lock', JSON.stringify({ pid: 1, host: 'some-other-machine', start_ms: Date.now(), proc_start: null, token: 'f' })]]) {
      const p = join(dir, name);
      await writeFile(p, content);
      await assert.rejects(() => acquireLock(p, { waitMs: 0 }), { code: 'busy' }, `${name} is respected while fresh`);
      assert.equal(await lockHeld(p), true);
      const later = () => Date.now() + 6 * 60_000;
      assert.equal(await lockHeld(p, { now: later }), false);
      const a = await acquireLock(p, { waitMs: 0, now: later });
      await a.release();
    }
  });

  test('a holder whose lock was replaced never deletes the new holder\'s lock', async () => {
    const dir = await makeTmp();
    const p = join(dir, 'tok.lock');
    const a = await acquireLock(p);
    await fakeLock(p, { pid: process.pid, host: hostname(), start_ms: Date.now(), proc_start: procStart(process.pid), token: 'someone-else' });
    assert.equal(await a.release(), false);
    assert.equal(JSON.parse(await readFile(p, 'utf8')).token, 'someone-else');
  });
});

const entry = (slug) => ({
  slug, name: 'N', emoji: '', role: '', agent_ref: 'A'.repeat(22), state: 'active', state_since: '2026-11-28T04:00:00Z', faces: [], doors: [], lineage: [slug], head: null, storage: [],
  runtime: { adapter: 'local', handle: null }, last_restore_verified_at: null, policy: { rest: {}, wake: {} }, counter: 0,
});

describe('registry', () => {
  const make = async () => {
    const dir = await makeTmp();
    const reg = new Registry({ path: join(dir, 'registry.json'), lockPath: join(dir, 'registry.lock') });
    await reg.open(OWNER);
    return { dir, reg };
  };

  test('open() creates the registry for one owner and refuses a different owner', async () => {
    const { reg } = await make();
    assert.equal((await reg.read()).owner_pub, OWNER);
    await assert.rejects(() => reg.open('B'.repeat(43)), { code: 'owner_mismatch' });
    await reg.open(OWNER); // same owner again is fine
  });

  test('concurrent read-modify-writes never lose an update (registry lock + atomic rename)', async () => {
    const { reg } = await make();
    await reg.update((d) => { d.agents.aria = entry('aria'); d.agents.pip = entry('pip'); });
    await Promise.all(Array.from({ length: 40 }, (_, i) => reg.updateAgent(i % 2 ? 'aria' : 'pip', (e) => { e.counter += 1; })));
    const d = await reg.read();
    assert.equal(d.agents.aria.counter + d.agents.pip.counter, 40);
    assert.equal(d.agents.aria.counter, 20);
  });

  test('a reader racing the writers always sees a whole, valid registry (never a torn file)', async () => {
    const { reg } = await make();
    await reg.update((d) => { d.agents.aria = entry('aria'); });
    let stop = false;
    let reads = 0;
    const reader = (async () => { while (!stop) { reg.readSync(); reads += 1; await new Promise((r) => setImmediate(r)); } })();
    for (let i = 0; i < 40; i++) await reg.updateAgent('aria', (e) => { e.counter += 1; e.padding = 'x'.repeat(2000 + i); });
    stop = true;
    await reader;
    assert.ok(reads > 5);
  });

  test('an update that throws leaves the file byte-identical; a no-op update does not rewrite it', async () => {
    const { dir, reg } = await make();
    await reg.update((d) => { d.agents.aria = entry('aria'); });
    const before = await readFile(join(dir, 'registry.json'), 'utf8');
    await assert.rejects(() => reg.update((d) => { d.agents.aria.counter = 99; throw new Error('boom'); }), /boom/);
    assert.equal(await readFile(join(dir, 'registry.json'), 'utf8'), before);
    const ino = (await stat(join(dir, 'registry.json'))).ino;
    await reg.update(() => {});
    assert.equal((await stat(join(dir, 'registry.json'))).ino, ino);
  });

  test('validation fails closed on a hand-edited or corrupt registry', () => {
    const ok = emptyRegistry(OWNER);
    ok.agents.aria = entry('aria');
    assert.doesNotThrow(() => validateRegistry(JSON.parse(JSON.stringify(ok))));
    const cases = {
      'unknown spec': (d) => { d.spec = 'ohana-reserve/9'; },
      'owner_pub': (d) => { d.owner_pub = 'short'; },
      'agents not an object': (d) => { d.agents = []; },
      'slug mismatch': (d) => { d.agents.aria.slug = 'other'; },
      'unknown state': (d) => { d.agents.aria.state = 'asleep'; },
      'state_since': (d) => { d.agents.aria.state_since = 'yesterday'; },
      'agent_ref': (d) => { d.agents.aria.agent_ref = 'x'; },
      'head shape': (d) => { d.agents.aria.head = { capsule_id: 'nope', seq: 1 }; },
      'head seq': (d) => { d.agents.aria.head = { capsule_id: 'a'.repeat(64), seq: 0 }; },
      'policy missing': (d) => { delete d.agents.aria.policy.wake; },
      'verified timestamp': (d) => { d.agents.aria.last_restore_verified_at = 'sometime'; },
      'receipt_head': (d) => { d.agents.aria.receipt_head = { seq: 1, id: 'z' }; },
    };
    for (const [name, mutate] of Object.entries(cases)) {
      const d = JSON.parse(JSON.stringify(ok));
      mutate(d);
      assert.throws(() => validateRegistry(d), { code: 'bad_registry' }, name);
    }
  });

  test('a registry file that is not JSON is refused, not guessed', async () => {
    const { dir, reg } = await make();
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, 'registry.json'), '{"spec": ');
    await assert.rejects(() => reg.read(), { code: 'bad_registry' });
    assert.throws(() => reg.readSync(), { code: 'bad_registry' });
  });
});
