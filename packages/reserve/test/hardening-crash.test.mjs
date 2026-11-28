// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// Hardening wave RES-9 · after a crash, decrypted plaintext stayed on disk: the ".reclaim-*" grave of an interrupted reclaim was never finished (while the signed receipt said
// the bytes were reclaimed), and the plaintext of a drill or an additive restore stayed in tmpDir. Real SIGKILLs, as in crash.test.mjs.
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { readdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createFsStorage, createLocalRuntime, createReserve, loadKeys } from '../src/index.mjs';
import { scanForSecrets, realCapsule } from '../src/capsule-bridge.mjs';
import { readRegistrySync } from '../src/registry.mjs';
import { seam } from '../src/safefs.mjs';
import { acquireLock } from '../src/lock.mjs';
import { closeWorld, makeWorld, START, wrapEngine } from './helpers/world.mjs';
import { cleanupAfterAll } from './helpers/tmp.mjs';

cleanupAfterAll();
const CHILD = join(dirname(fileURLToPath(import.meta.url)), 'helpers', 'crash-child.mjs');
const worlds = [];
const extra = [];
after(async () => { seam.beforeUnlink = null; for (const w of worlds) await closeWorld(w); for (const r of extra) await r.close(); });

async function crash(w, cfgExtra) {
  const cfg = join(w.dir, `child-${Math.random().toString(16).slice(2)}.json`);
  await writeFile(cfg, JSON.stringify({ dir: w.dir, now: START + 120_000, tmpDir: w.tmpDir, storageRoots: w.storageRoots, sandboxRoot: w.sandboxRoot, ...cfgExtra }));
  const r = spawnSync(process.execPath, [CHILD, cfg], { encoding: 'utf8', timeout: 60000 });
  assert.equal(r.signal, 'SIGKILL', `the child must die at its failpoint (status ${r.status}; stderr ${r.stderr.slice(0, 300)})`);
  return r;
}
async function restart(w, o = {}) {
  const { ownerKeys, refKey } = await loadKeys(w.dir);
  const r = createReserve({
    dir: w.dir, ownerKeys, refKey, clock: () => START + 600_000, tmpDir: w.tmpDir, ...o,
    storage: w.storageRoots.map((root, i) => createFsStorage({ root, name: `fs-${i}` })),
    runtimes: { local: createLocalRuntime({ sandboxRoot: w.sandboxRoot, scan: scanForSecrets, clock: () => START + 600_000 }) },
  });
  extra.push(r);
  return r;
}
const graves = async (w) => (await readdir(w.sandboxRoot)).filter((n) => n.startsWith('.reclaim-'));
const world = async (o = {}) => { const w = await makeWorld(o); worlds.push(w); return w; };
const deadPid = () => spawnSync(process.execPath, ['-e', '0']).pid;

describe('RES-9 · SIGKILL in the middle of an approved reclaim: recovery finishes the removal BEFORE the receipt says the bytes are gone (PAʻA crash-reclaim.mjs)', () => {
  test('the half-deleted sandbox is removed, the receipt names the bytes of the whole sandbox, the chain verifies, the agent wakes from its capsule', async () => {
    const w = await world();
    await crash(w, { op: 'rest', approve: true, killAfterHook: 'rest:before_reclaim', killUnlinkN: 3 });
    const planned = readRegistrySync(join(w.dir, 'sanctuary/reserve/registry.json')).agents.aria.pending.ready.planned_bytes; // what the Reserve measured before it started
    assert.ok(planned > 0);
    const dead = await graves(w);
    assert.equal(dead.length, 1, 'precondition: the process died with the sandbox renamed to a grave');
    assert.match(dead[0], /^\.reclaim-aria-[0-9a-f]{12}$/, 'the grave carries the agent\'s slug (so recovery can respect its lock)');
    assert.ok((await readdir(join(w.sandboxRoot, dead[0]))).length > 0, 'precondition: plaintext is still in it');
    const r = await restart(w);
    await r.recover();
    assert.deepEqual(await graves(w), [], 'no plaintext is left behind');
    assert.equal(r.state('aria'), 'resting');
    const last = (await r.receipts('aria')).at(-1);
    assert.equal(last.type, 'rested');
    assert.equal(last.reclaim.bytes, planned, 'the receipt\'s reclaim is the whole sandbox, and it is true now');
    assert.equal((await r.verifyChain('aria')).ok, true);
    const woke = await r.wake(r.makeWakeRequest({ agent: 'aria', from: { kind: 'owner', id: 'cli' }, hydrate: 'full' }));
    assert.equal(woke.receipt.type, 'woke');
  });

  test('if the removal CANNOT be finished, the receipt says so instead of claiming it; the next recovery finishes it', async () => {
    const w = await world();
    await crash(w, { op: 'rest', approve: true, killAfterHook: 'rest:before_reclaim', killUnlinkN: 3 });
    const r = await restart(w);
    seam.beforeUnlink = () => { throw Object.assign(new Error('simulated: the disk refuses'), { code: 'EBUSY' }); };
    try { await r.recover(); } finally { seam.beforeUnlink = null; }
    assert.equal((await graves(w)).length, 1, 'the grave is still there (looked at before anything else can run recovery again)');
    const last = (await r.receipts('aria')).at(-1); // (this call starts the Reserve, which runs recovery again — now without the fault)
    assert.equal(last.type, 'rested');
    assert.equal(last.reclaim, null, 'it must not claim bytes that are still on disk');
    assert.equal(last.detail.reclaim_refused, 'reclaim_interrupted');
    assert.deepEqual(await graves(w), [], 'and the next recovery removes it');
  });
});

describe('RES-9 · graves and drill plaintext of dead processes are swept; nothing a live process owns is touched', () => {
  test('a stray grave is removed, one whose agent is locked by a live process is not, and nothing outside our naming is touched — a link is never followed', async () => {
    const w = await world();
    await w.reserve.rest('aria');
    const mk = (name, file = 'secret.md') => { const d = join(w.sandboxRoot, name); mkdirSync(join(d, 'g0001', 'memory'), { recursive: true }); writeFileSync(join(d, 'g0001', 'memory', file), 'plaintext'); return d; };
    mk('.reclaim-aria-0123456789ab');
    mk('.reclaim-pip-0123456789ab');
    mk('.reclaim-0123456789ab');                       // the slug-less name an earlier build used: swept only while no agent lock is held anywhere
    mk('.reclaim-Aria-0123456789ab');                  // not a slug
    const outside = join(w.dir, 'outside');
    mkdirSync(outside);
    writeFileSync(join(outside, 'keep.txt'), 'must survive');
    symlinkSync(outside, join(w.sandboxRoot, '.reclaim-evil-0123456789ab'));
    const lock = await acquireLock(join(w.dir, 'sanctuary/reserve/locks/pip.lock'));
    try { await w.reserve.recover(); } finally { await lock.release(); }
    assert.deepEqual((await graves(w)).sort(), ['.reclaim-0123456789ab', '.reclaim-Aria-0123456789ab', '.reclaim-pip-0123456789ab'], 'aria\'s grave went; pip\'s is locked (and while any lock is held, a slug-less grave waits); the not-a-slug name is left alone; the link entry itself was removed');
    assert.equal(existsSync(join(outside, 'keep.txt')), true, 'a link named like a grave is never followed');
    await w.reserve.recover();
    assert.deepEqual(await graves(w), ['.reclaim-Aria-0123456789ab'], 'once the lock is released, pip\'s grave and the slug-less one go too; a name that is not ours stays');
  });

  test('SIGKILL inside a drill leaves decrypted memory in tmpDir; the next recovery removes it (PAʻA crash-drill.mjs)', async () => {
    const w = await world();
    await w.reserve.rest('aria');
    const c = await crash(w, { op: 'drill', killInRestoreInto: 'ohana-drill-' });
    const left = (await readdir(w.tmpDir)).filter((n) => n.startsWith('ohana-'));
    assert.equal(left.length, 1, 'precondition: the plaintext of the dead drill is on disk');
    assert.match(left[0], new RegExp(`^ohana-drill-${c.pid}-[A-Za-z0-9]{6}$`), 'named for the process that made it');
    const r = await restart(w);
    await r.recover();
    assert.deepEqual((await readdir(w.tmpDir)).filter((n) => n.startsWith('ohana-')), []);
    assert.equal(r.state('aria'), 'resting');
  });

  test('only our own pid-named temp folders of DEAD processes are removed: this process\'s, other names and links are not touched', async () => {
    const w = await world();
    const dead = deadPid();
    const put = (name) => { const d = join(w.tmpDir, name); mkdirSync(join(d, 'restored'), { recursive: true }); writeFileSync(join(d, 'restored', 'x.md'), 'plaintext'); return d; };
    const mine = put(`ohana-drill-${process.pid}-aaaaaa`);
    const gone = [put(`ohana-drill-${dead}-bbbbbb`), put(`ohana-add-${dead}-cccccc`), put(`ohana-cdrill-${dead}-dddddd`), put(`ohana-canary-${dead}-eeeeee`)];
    const other = [put('ohana-drill-nopid-ffffff'), put(`ohana-other-${dead}-gggggg`), put(`notes-${dead}`), put(`ohana-drill-${dead}-toolong1`)];
    const outside = join(w.dir, 'outside-tmp');
    mkdirSync(outside);
    writeFileSync(join(outside, 'keep.txt'), 'must survive');
    symlinkSync(outside, join(w.tmpDir, `ohana-add-${dead}-hhhhhh`));
    await w.reserve.recover();
    assert.equal(existsSync(mine), true, 'a live process\'s folder (this one) is never swept');
    for (const d of gone) assert.equal(existsSync(d), false, `${d} belonged to a dead process`);
    for (const d of other) assert.equal(existsSync(d), true, `${d} is not one of ours`);
    assert.equal(existsSync(join(outside, 'keep.txt')), true, 'a link is never followed');
  });

  test('by default the plaintext of a drill lives under the Reserve\'s own private folder, not in the shared system temp', async () => {
    const seen = [];
    const capsule = wrapEngine({ restoreCapsule: async (opts, real) => { seen.push(String(opts.destDir)); return real(opts); } });
    const w = await world({ capsule });
    const { ownerKeys, refKey } = await loadKeys(w.dir);
    const noTmp = createReserve({
      dir: w.dir, ownerKeys, refKey, clock: w.clock, capsule,
      storage: w.storageRoots.map((root, i) => createFsStorage({ root, name: `fs-${i}` })),
      runtimes: { local: createLocalRuntime({ sandboxRoot: w.sandboxRoot, scan: scanForSecrets, clock: w.clock }) },
    });
    extra.push(noTmp);
    assert.equal(noTmp.paths.tmp, join(w.dir, 'sanctuary', 'reserve', 'tmp'));
    await noTmp.rest('aria');
    const drilled = seen.filter((p) => p.includes('ohana-drill-'));
    assert.ok(drilled.length >= 1);
    for (const p of drilled) assert.ok(p.startsWith(join(w.dir, 'sanctuary', 'reserve', 'tmp') + '/'), p);
    assert.deepEqual((await readdir(noTmp.paths.tmp)).filter((n) => n.startsWith('ohana-')), [], 'and it is gone when the drill is over');
    void realCapsule;
  });
});
