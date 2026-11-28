// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// Regression tests for PAʻA's capsule findings CAP-9 and CAP-10 (hardening wave X): restore staging names, stale sweep.
// Each test FAILS on the code PAʻA reviewed (9ee7a2f); the receipt is in docs/SECURITY-NOTES.md.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile, mkdir, readdir, stat, chmod, rename, rm, symlink, open, utimes, lstat } from 'node:fs/promises';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { cc, tmp, cleanup, makeCapsule, openerFor, exists, copyCapsule, snapshot, stagingLeft } from './helpers/fixtures.mjs';
import { main } from '../src/cli.mjs';
import { fsSource } from '../src/source.mjs';

after(cleanup);
const quiet = () => { const o = { out: '', err: '' }; o.io = { stdout: { write: (s) => { o.out += s; } }, stderr: { write: (s) => { o.err += s; } }, readStdin: () => Buffer.from('') }; return o; };
const classes = (r) => [...new Set(r.errors.map((e) => e.class))].sort();
const sparse = async (p, size) => { const fh = await open(p, 'w'); await fh.truncate(size); await fh.close(); };

const stagingName = (destName, pid, hex = '0123456789abcdef') => `.${destName.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 96)}.ohcap-restore-${pid}-${hex}`;

test('CAP-9: restoring into a very long destination name works; the staging name is cut at 96 characters (spec §13.9) and the cut name is what is swept', async () => {
  const c = await makeCapsule();
  const longName = 'd'.repeat(230);
  const parent = join(c.root, 'wake');
  await mkdir(parent);
  // a left-over staging directory of a dead process, named the way §13.9 says (first 96 characters)
  const stale = join(parent, stagingName(longName, 99999999));
  await mkdir(stale, { mode: 0o700 });
  await writeFile(join(stale, '.ohcap-staging'), '99999999', { mode: 0o600 });
  await writeFile(join(stale, 'leftover-plaintext.txt'), 'x');
  const r = await cc.restoreCapsule({ dir: c.dir, destDir: join(parent, longName), recipient: openerFor(c.k), hydrate: 'full' });
  assert.equal(r.ok, true, JSON.stringify(r.report.failures));
  assert.equal(await exists(stale), false, 'the stale staging directory (cut name) was swept');
  // the staging directory of a LIVE restore has the cut name and stays a legal file name
  const seen = [];
  const source = async (rel) => {
    if (rel.startsWith('chunks/') && seen.length === 0) seen.push(...(await readdir(parent)).filter((n) => n.includes('.ohcap-restore-')));
    return readFile(join(c.dir, rel)).catch(() => null);
  };
  const r2 = await cc.restoreCapsule({ source, destDir: join(parent, 'e'.repeat(230)), recipient: openerFor(c.k), hydrate: 'full' });
  assert.equal(r2.ok, true, JSON.stringify(r2.report.failures));
  assert.equal(seen.length, 1);
  assert.ok(seen[0].length <= 255, `staging name is ${seen[0].length} characters`);
  assert.match(seen[0], /^\.e{96}\.ohcap-restore-\d+-[0-9a-f]{16}$/);
});

test('CAP-10: a stale staging directory is swept when its pid is dead OR when its marker is older than a day (pid reuse), and never when it is young, a look-alike, or a symlink', async () => {
  const c = await makeCapsule();
  const parent = join(c.root, 'wake');
  await mkdir(parent);
  const mk = async (name, pid, { marker = true, ageDays = 0 } = {}) => {
    const d = join(parent, name);
    await mkdir(d, { mode: 0o700 });
    await writeFile(join(d, 'plaintext.txt'), 'decrypted memory');
    if (marker) {
      await writeFile(join(d, '.ohcap-staging'), String(pid), { mode: 0o600 });
      if (ageDays) { const t = new Date(Date.now() - ageDays * 86400e3); await utimes(join(d, '.ohcap-staging'), t, t); }
    }
    return d;
  };
  const live = process.ppid; // a pid that is certainly alive and is not us
  const reusedOld = await mk(stagingName('sandbox', live, 'aaaaaaaaaaaaaaaa'), live, { ageDays: 2 });
  const reusedYoung = await mk(stagingName('sandbox', live, 'bbbbbbbbbbbbbbbb'), live, { ageDays: 0 });
  const deadYoung = await mk(stagingName('sandbox', 99999999, 'cccccccccccccccc'), 99999999);
  const noMarkerOld = await mk(stagingName('sandbox', 99999999, 'dddddddddddddddd'), 99999999, { marker: false });
  const otherDest = await mk(stagingName('elsewhere', 99999999, 'eeeeeeeeeeeeeeee'), 99999999);
  const target = join(c.root, 'real-target');
  await mkdir(target);
  await writeFile(join(target, 'keep.txt'), 'not ours');
  const link = join(parent, stagingName('sandbox', 99999999, 'ffffffffffffffff'));
  await symlink(target, link);
  const r = await cc.restoreCapsule({ dir: c.dir, destDir: join(parent, 'sandbox'), recipient: openerFor(c.k), hydrate: 'core' });
  assert.equal(r.ok, true, JSON.stringify(r.report.failures));
  assert.equal(await exists(reusedOld), false, 'pid reused by a live process, marker 2 days old → swept');
  assert.equal(await exists(deadYoung), false, 'dead pid → swept');
  assert.equal(await exists(reusedYoung), true, 'live pid + young marker = a restore that may still be running → left alone');
  assert.equal(await exists(noMarkerOld), true, 'no marker → not ours → left alone');
  assert.equal(await exists(otherDest), true, 'another destination name → left alone');
  assert.equal(await readFile(join(target, 'keep.txt'), 'utf8'), 'not ours', 'a symlink is never followed or removed');
  assert.ok((await lstat(link)).isSymbolicLink());
});

test('CAP-10: the sweep verdict is a pure function — directory, owner, marker, pid and age (a foreign owner is never swept)', async () => {
  const { staleStagingVerdict } = await import('../src/restore.mjs');
  const base = { isDirectory: true, isSymlink: false, uid: 1000, myUid: 1000, markerIsFile: true, markerAgeMs: 1000, pidAlive: false };
  assert.equal(staleStagingVerdict(base), true);
  assert.equal(staleStagingVerdict({ ...base, pidAlive: true }), false);
  assert.equal(staleStagingVerdict({ ...base, pidAlive: true, markerAgeMs: 86400e3 + 1 }), true);
  assert.equal(staleStagingVerdict({ ...base, pidAlive: true, markerAgeMs: 86400e3 - 1000 }), false);
  assert.equal(staleStagingVerdict({ ...base, isDirectory: false }), false);
  assert.equal(staleStagingVerdict({ ...base, isSymlink: true }), false);
  assert.equal(staleStagingVerdict({ ...base, uid: 0 }), false, 'owned by someone else');
  assert.equal(staleStagingVerdict({ ...base, markerIsFile: false }), false);
  assert.equal(staleStagingVerdict({ ...base, myUid: null, uid: 1000 }), true, 'no uid on this platform: the other checks decide');
});

test('CAP-10 (end to end): after SIGKILL mid-restore the staging dir is private; a later restore sweeps it even if its pid now belongs to a live process and the marker is 2 days old', async () => {
  const c = await makeCapsule({ files: Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`core/f${String(i).padStart(2, '0')}.txt`, `PLAINTEXT-${i} `.repeat(4000)])), chunkSize: 4096 });
  const parent = join(c.root, 'r');
  await mkdir(parent);
  const child = join(c.root, 'child.mjs');
  await writeFile(child, `
    import { restoreCapsule } from ${JSON.stringify(new URL('../src/index.mjs', import.meta.url).href)};
    import { readFile } from 'node:fs/promises';
    import { join } from 'node:path';
    let n = 0;
    const source = async (rel) => {
      if (rel.startsWith('chunks/') && ++n > 12) { process.stdout.write('MIDWAY\\n'); await new Promise(() => {}); }
      return readFile(join(${JSON.stringify(c.dir)}, rel)).catch(() => null);
    };
    await restoreCapsule({ source, destDir: ${JSON.stringify(join(parent, 'dest'))}, recipient: { type: 'raw', key: Buffer.from(${JSON.stringify(c.k.raw.toString('hex'))}, 'hex') }, hydrate: 'full', expectedOwnerPub: ${JSON.stringify(c.k.owner.publicKey)} });
  `);
  const p = spawn(process.execPath, [child], { stdio: ['ignore', 'pipe', 'inherit'] });
  await new Promise((resolve, reject) => { p.stdout.on('data', (d) => d.toString().includes('MIDWAY') && resolve()); p.on('exit', () => reject(new Error('child exited early'))); setTimeout(() => reject(new Error('timeout')), 20000); });
  p.kill('SIGKILL');
  await new Promise((r) => p.on('exit', r));
  const [left] = (await readdir(parent)).filter((n) => n.includes('.ohcap-restore-'));
  assert.ok(left, 'a staging directory was left behind');
  assert.equal((await stat(join(parent, left))).mode & 0o777, 0o700, 'left-over staging is private');
  // pid reuse: pretend the dead pid now belongs to a live process (our parent), marker two days old
  const reused = left.replace(/ohcap-restore-\d+-/, `ohcap-restore-${process.ppid}-`);
  await rename(join(parent, left), join(parent, reused));
  const old = new Date(Date.now() - 2 * 86400e3);
  await utimes(join(parent, reused, '.ohcap-staging'), old, old);
  const r = await cc.restoreCapsule({ dir: c.dir, destDir: join(parent, 'dest'), recipient: openerFor(c.k), hydrate: 'core', expectedOwnerPub: c.k.owner.publicKey });
  assert.equal(r.ok, true, JSON.stringify(r.report.failures));
  assert.equal(await exists(join(parent, reused)), false, 'the stale plaintext is gone');
});

// ───────── INTEGRATION (28 Nov, lane F's bisect named CAP-9/10 for the full-flow step-4 timeout): restores that overlap in time ─────────
// The Reserve and the bell restore into sibling directories of one parent while other restores run. Three things must hold, whatever the names:
// a live staging directory is never swept (not by a restore whose CUT staging name is the same, not by one in the same process), two restores do
// not share a staging directory, and two restores into the very same destination end with exactly one winner and no staging left behind.

const treeWithoutReport = async (dir) => { const t = await snapshot(dir); delete t['restore-report.json']; return t; };

test('CAP-9/10: a restore that is paused mid-way keeps its staging directory when another restore — whose destination name is cut to the SAME staging name — runs and finishes beside it', async () => {
  const c = await makeCapsule();
  const parent = join(c.root, 'wake');
  await mkdir(parent);
  const nameA = `${'s'.repeat(100)}-alpha`;
  const nameB = `${'s'.repeat(100)}-bravo`;
  assert.equal(stagingName(nameA, 1), stagingName(nameB, 1), 'precondition: the two names are equal for 96 characters, so they are swept by the same pattern');
  let release; const gate = new Promise((r) => { release = r; });
  let reached; const atChunk = new Promise((r) => { reached = r; });
  let paused = false;
  const sourceA = async (rel) => {
    if (rel.startsWith('chunks/') && !paused) { paused = true; reached(); await gate; } // A: staging made, marker written, first chunk not yet read
    return readFile(join(c.dir, rel)).catch(() => null);
  };
  const pA = cc.restoreCapsule({ source: sourceA, destDir: join(parent, nameA), recipient: openerFor(c.k), hydrate: 'full' });
  await atChunk;
  const liveBefore = await stagingLeft(parent);
  assert.equal(liveBefore.length, 1, 'A is in flight: exactly one staging directory');
  assert.match(liveBefore[0], new RegExp(`^\\.s{96}\\.ohcap-restore-${process.pid}-[0-9a-f]{16}$`));
  const rB = await cc.restoreCapsule({ dir: c.dir, destDir: join(parent, nameB), recipient: openerFor(c.k), hydrate: 'full' }); // B sweeps the parent while A is alive
  assert.equal(rB.ok, true, JSON.stringify(rB.report.failures));
  assert.deepEqual(await stagingLeft(parent), liveBefore, "B's sweep left A's live staging directory (and only that) in place");
  assert.equal(await exists(join(parent, liveBefore[0], '.ohcap-staging')), true, "…with its marker");
  release();
  const rA = await pA;
  assert.equal(rA.ok, true, `A must still finish (its staging was not swept from under it): ${JSON.stringify(rA.report.failures)}`);
  assert.deepEqual(await stagingLeft(parent), [], 'no staging directory is left once both are done');
  assert.deepEqual(await treeWithoutReport(join(parent, nameA)), await treeWithoutReport(join(parent, nameB)), 'both destinations hold the same, complete tree');
  assert.ok(Object.keys(await treeWithoutReport(join(parent, nameA))).length > 0);
});

test('CAP-9/10: many restores at once into long destination names equal for 96 characters all finish, each in its own staging directory, with nothing left behind', async () => {
  const c = await makeCapsule();
  const parent = join(c.root, 'wake');
  await mkdir(parent);
  const names = Array.from({ length: 8 }, (_, i) => `${'g'.repeat(120)}-${i}`);
  const results = await Promise.all(names.map((n) => cc.restoreCapsule({ dir: c.dir, destDir: join(parent, n), recipient: openerFor(c.k), hydrate: 'full' })));
  for (const [i, r] of results.entries()) assert.equal(r.ok, true, `restore ${i}: ${JSON.stringify(r.report.failures)}`);
  assert.deepEqual(await stagingLeft(parent), []);
  const first = await treeWithoutReport(join(parent, names[0]));
  for (const n of names) assert.deepEqual(await treeWithoutReport(join(parent, n)), first, n);
  assert.deepEqual((await readdir(parent)).sort(), [...names].sort(), 'nothing but the eight destinations');
});

test('CAP-9/10: two restores into the SAME destination at once end with exactly one winner (the other is `dest-not-empty`), a complete tree and no staging left behind', async () => {
  const c = await makeCapsule();
  const parent = join(c.root, 'wake');
  await mkdir(parent);
  const dest = join(parent, 'aria-sandbox');
  const [x, y] = await Promise.all([0, 1].map(() => cc.restoreCapsule({ dir: c.dir, destDir: dest, recipient: openerFor(c.k), hydrate: 'full' })));
  const wins = [x, y].filter((r) => r.ok);
  const losses = [x, y].filter((r) => !r.ok);
  assert.equal(wins.length, 1, `one winner: ${JSON.stringify([x.report.failures, y.report.failures])}`);
  assert.equal(losses.length, 1);
  assert.equal(losses[0].report.failures[0].class, 'dest-not-empty');
  assert.deepEqual(await stagingLeft(parent), []);
  const t = await treeWithoutReport(dest);
  assert.ok(Object.keys(t).length > 0 && t['core/SOUL.md'] !== undefined, 'the destination is complete');
});
