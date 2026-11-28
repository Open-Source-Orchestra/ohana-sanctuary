// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// Regression tests for PAʻA's capsule findings CAP-11 and CAP-14 (hardening wave X): bounded reads, no exceptions, no links below the capsule directory.
// Each test FAILS on the code PAʻA reviewed (9ee7a2f); the receipt is in docs/SECURITY-NOTES.md.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile, mkdir, readdir, stat, chmod, rename, rm, symlink, open, utimes, lstat } from 'node:fs/promises';
import { join } from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { cc, tmp, cleanup, makeCapsule, openerFor, exists, copyCapsule } from './helpers/fixtures.mjs';
import { main } from '../src/cli.mjs';
import { fsSource } from '../src/source.mjs';

after(cleanup);
const quiet = () => { const o = { out: '', err: '' }; o.io = { stdout: { write: (s) => { o.out += s; } }, stderr: { write: (s) => { o.err += s; } }, readStdin: () => Buffer.from('') }; return o; };
const classes = (r) => [...new Set(r.errors.map((e) => e.class))].sort();
const sparse = async (p, size) => { const fh = await open(p, 'w'); await fh.truncate(size); await fh.close(); };

test('CAP-11: verifyCapsule returns {ok:false} (never throws) for an oversized chunk or manifest object, and never reads more than chunk_size+17 / manifest.bytes+1 bytes', async () => {
  const c = await makeCapsule();
  const w = join(c.root, 'big');
  const { copyCapsule } = await import('./helpers/fixtures.mjs');
  await copyCapsule(c.dir, w);
  const [chunk] = (await readdir(join(w, 'chunks'))).sort();
  await rm(join(w, 'chunks', chunk));
  await sparse(join(w, 'chunks', chunk), 2 ** 28 + 65); // PAʻA's repro: a sparse file just over the old fixed limit
  let res;
  const t0 = Date.now();
  await assert.doesNotReject(async () => { res = await cc.verifyCapsule({ dir: w, expectedOwnerPub: c.k.owner.publicKey }); });
  assert.equal(res.ok, false);
  assert.ok(classes(res).includes('chunk-hash-mismatch'), classes(res).join());
  assert.ok(Date.now() - t0 < 5000, `took ${Date.now() - t0} ms: the oversized object must not be read whole`);
  // same for the manifest and for a chunk far above any limit (1 GiB sparse) — in restore too
  const w2 = join(c.root, 'big2');
  await copyCapsule(c.dir, w2);
  await rm(join(w2, 'manifest.enc'));
  await sparse(join(w2, 'manifest.enc'), 2 ** 30 + 7);
  const r2 = await cc.verifyCapsule({ dir: w2, expectedOwnerPub: c.k.owner.publicKey });
  assert.equal(r2.ok, false);
  assert.ok(classes(r2).includes('manifest-hash-mismatch'), classes(r2).join());
  const rr = await cc.restoreCapsule({ dir: w2, destDir: join(c.root, 'rr'), recipient: openerFor(c.k), expectedOwnerPub: c.k.owner.publicKey });
  assert.equal(rr.ok, false);
  assert.equal(rr.report.failures[0].class, 'manifest-hash-mismatch');
  const w3 = join(c.root, 'big3');
  await copyCapsule(c.dir, w3);
  const names = (await readdir(join(w3, 'chunks'))).sort();
  await rm(join(w3, 'chunks', names[0]));
  await sparse(join(w3, 'chunks', names[0]), 2 ** 30 + 7);
  const r3 = await cc.restoreCapsule({ dir: w3, destDir: join(c.root, 'rr3'), recipient: openerFor(c.k), hydrate: 'full', expectedOwnerPub: c.k.owner.publicKey });
  assert.equal(r3.ok, false);
  assert.equal(r3.report.failures[0].class, 'chunk-hash-mismatch');
  assert.equal(await exists(join(c.root, 'rr3')), false);
});

test('CAP-11: the file source reads at most `maxBytes + 1` bytes of an object (the limit travels with the request)', async () => {
  const root = await tmp('hard-src-');
  await mkdir(join(root, 'chunks'));
  const name = `${'a'.repeat(64)}.chunk`;
  await writeFile(join(root, 'chunks', name), Buffer.alloc(5000, 7));
  const src = fsSource(root);
  const got = await src(`chunks/${name}`, { maxBytes: 100 });
  assert.equal(got.length, 101, 'one byte more than allowed: enough for the caller to see the object is too long, not more');
  assert.equal((await src(`chunks/${name}`, { maxBytes: 6000 })).length, 5000);
  assert.equal(await src(`chunks/${'b'.repeat(64)}.chunk`, { maxBytes: 100 }), null);
});

test('CAP-11: an unreadable object is a classified error, not an exception (verify) — and a hostile storage hook that returns a huge buffer is a hash mismatch', async () => {
  const c = await makeCapsule();
  const w = join(c.root, 'unreadable');
  const { copyCapsule } = await import('./helpers/fixtures.mjs');
  await copyCapsule(c.dir, w);
  const [chunk] = (await readdir(join(w, 'chunks'))).sort();
  await rm(join(w, 'chunks', chunk));
  await symlink('/etc/hostname', join(w, 'chunks', chunk)); // a symlink where a chunk file should be
  const v = await cc.verifyCapsule({ dir: w, expectedOwnerPub: c.k.owner.publicKey });
  assert.equal(v.ok, false);
  assert.ok(classes(v).some((x) => ['unexpected-entry', 'chunk-hash-mismatch', 'source-unreadable', 'chunk-count-mismatch'].includes(x)), classes(v).join());
  // restore through a hook that hands back more than chunk_size+16 bytes for a chunk
  const source = async (rel) => (rel.startsWith('chunks/') ? Buffer.alloc(c.header.chunk_size + 1000, 1) : readFile(join(c.dir, rel)).catch(() => null));
  const r = await cc.restoreCapsule({ source, destDir: join(c.root, 'hooked'), recipient: openerFor(c.k), hydrate: 'full', expectedOwnerPub: c.k.owner.publicKey });
  assert.equal(r.ok, false);
  assert.equal(r.report.failures[0].class, 'chunk-hash-mismatch');
});

test('CAP-14: restore refuses a symlinked chunks/ directory (as verify and the Python restorer do) — the capsule directory is read without following links below it', async () => {
  const c = await makeCapsule();
  const w = join(c.root, 'linked');
  const { copyCapsule } = await import('./helpers/fixtures.mjs');
  await copyCapsule(c.dir, w);
  await rename(join(w, 'chunks'), join(c.root, 'elsewhere'));
  await symlink(join(c.root, 'elsewhere'), join(w, 'chunks'));
  const v = await cc.verifyCapsule({ dir: w, expectedOwnerPub: c.k.owner.publicKey });
  assert.equal(v.ok, false);
  assert.ok(classes(v).includes('unexpected-entry'));
  const r = await cc.restoreCapsule({ dir: w, destDir: join(c.root, 'd'), recipient: openerFor(c.k), hydrate: 'full', expectedOwnerPub: c.k.owner.publicKey });
  assert.equal(r.ok, false, 'restore must not follow a symlinked chunks/ directory');
  assert.equal(r.report.failures[0].class, 'source-unreadable');
  assert.equal(await exists(join(c.root, 'd')), false);
  // a symlinked capsule.json / manifest.enc is refused the same way
  const w2 = join(c.root, 'linked2');
  await copyCapsule(c.dir, w2);
  await rename(join(w2, 'manifest.enc'), join(c.root, 'manifest.elsewhere'));
  await symlink(join(c.root, 'manifest.elsewhere'), join(w2, 'manifest.enc'));
  const r2 = await cc.restoreCapsule({ dir: w2, destDir: join(c.root, 'd2'), recipient: openerFor(c.k), hydrate: 'full', expectedOwnerPub: c.k.owner.publicKey });
  assert.equal(r2.ok, false);
  assert.equal(r2.report.failures[0].class, 'source-unreadable');
});

// ───────────────────────── CAP-6 (Node half: the spec counts characters as Unicode CODE POINTS) ─────────────────────────

test('CAP-6: string limits count code points — 150 emoji are a legal agent name, 201 are not; a control character in a lineage entry is refused (both implementations)', async () => {
  const { newKeys, recipientsFor, writeTree, AGENT, ALLOW } = await import('./helpers/fixtures.mjs');
  const root = await tmp('cp6-');
  await writeTree(join(root, 'src'), { 'core/SOUL.md': 'I am Aria.\n' });
  const k = newKeys();
  const make = (agent, extra = {}) => cc.createCapsule({ srcDir: join(root, 'src'), outDir: join(root, `out-${Math.random().toString(16).slice(2)}`), agent: { ...AGENT, ...agent }, policy: { allow: [...ALLOW] }, recipients: recipientsFor(k), ownerSecretKey: k.owner.secretKey, refKey: k.refKey, ...extra });
  const emoji = (n) => '\u{1F33A}'.repeat(n);
  const ok = await make({ name: emoji(150) });
  assert.equal((await cc.restoreCapsule({ dir: ok.dir, destDir: join(root, 'r'), recipient: openerFor(k), hydrate: 'full', expectedOwnerPub: k.owner.publicKey })).ok, true, 'a capsule Python may make must restore in Node');
  const at200 = await make({ name: emoji(200), lineage: [emoji(200)] });
  assert.ok(at200.capsuleId);
  await assert.rejects(make({ name: emoji(201) }), (e) => e.class === 'manifest-malformed');
  await assert.rejects(make({ lineage: [emoji(201)] }), (e) => e.class === 'manifest-malformed');
  await assert.rejects(make({ lineage: ['shaka\nsysadmin'] }), (e) => e.class === 'manifest-malformed', 'no control characters in lineage');
  // probe needle (≤ 4096 code points) and the restricted-JSON nesting limit (16 containers)
  const probe = (needle) => ({ id: 'p', kind: 'file-contains', path: 'core/SOUL.md', needle });
  assert.ok((await make({}, { probes: [probe('I'.repeat(10) + emoji(3000))] })).capsuleId);
  await assert.rejects(make({}, { probes: [probe(emoji(4097))] }), (e) => e.class === 'manifest-malformed');
  const deep = (n) => { let v = 1; for (let i = 0; i < n; i++) v = [v]; return v; };
  const jp = (equals) => ({ id: 'j', kind: 'json-path', path: 'core/SOUL.md', pointer: '', equals });
  assert.ok((await make({}, { probes: [jp(deep(16))] })).capsuleId);
  await assert.rejects(make({}, { probes: [jp(deep(17))] }), (e) => e.class === 'manifest-malformed');
});

// ───────── lane B's differential (SPEC-NOTES X-B3): `verify` NEVER throws and never waits — a link, a directory or a FIFO in place of an object ─────────
// The old verifier threw `source-unreadable` for a linked capsule.json / capsule.sig, said `manifest-missing` (not §13.1's `source-unreadable`) for a linked manifest.enc, and
// WAITED FOR EVER on a FIFO: opening one for reading blocks until somebody writes to it.

const mkfifo = (path) => spawnSync('mkfifo', [path], { stdio: 'ignore' }).status === 0;
/** What a reader that is stuck on a FIFO is waiting for: a writer. Opening it read-write never blocks and lets the stuck open() return (a test must not leave a thread of its own process behind). */
const unstick = async (path) => { try { const fh = await open(path, 'r+'); await fh.close(); } catch { /* not a FIFO any more */ } };
const withTimeout = (promise, ms, what) => Promise.race([promise, new Promise((_, rej) => setTimeout(() => rej(new Error(`${what}: still waiting after ${ms} ms (a reader that blocks on a special file)`)), ms).unref())]);

const OBJECT_KINDS = {
  symlink: async (dir, name, root) => { const real = join(root, `real-${name}`); await rename(join(dir, name), real); await symlink(real, join(dir, name)); },
  directory: async (dir, name) => { await rm(join(dir, name)); await mkdir(join(dir, name)); },
  fifo: async (dir, name) => { await rm(join(dir, name)); if (!mkfifo(join(dir, name))) throw new Error('mkfifo is not available'); },
};

test('verify never throws and never waits: a link, a directory or a FIFO in place of capsule.json, capsule.sig or manifest.enc is `source-unreadable` + `unexpected-entry` (spec §13.1)', async () => {
  const c = await makeCapsule();
  let n = 0;
  for (const name of ['capsule.json', 'capsule.sig', 'manifest.enc']) {
    for (const [kind, make] of Object.entries(OBJECT_KINDS)) {
      const dir = join(c.root, `v${n++}`);
      await copyCapsule(c.dir, dir);
      try {
        await make(dir, name, c.root);
        const what = `${name} is a ${kind}`;
        const res = await withTimeout(cc.verifyCapsule({ dir, expectedOwnerPub: c.k.owner.publicKey }), 4000, what);
        assert.equal(res.ok, false, what);
        assert.deepEqual(classes(res), ['source-unreadable', 'unexpected-entry'], what);
        assert.equal(res.trusted, name === 'manifest.enc', `${what}: the capsule is trusted when its header and signature were read and checked (the manifest is not part of that)`);
        assert.equal(res.header === null, name === 'capsule.json', `${what}: the header is known unless capsule.json itself was unreadable`);
        // inspect (header only) says the same about the two header objects and never throws either
        if (name !== 'manifest.enc') {
          const ins = await withTimeout(cc.inspectCapsuleHeader({ dir, expectedOwnerPub: c.k.owner.publicKey }), 4000, `inspect: ${what}`);
          assert.equal(ins.ok, false);
          assert.ok(classes(ins).includes('source-unreadable'), `inspect: ${what}: ${classes(ins).join()}`);
        }
      } finally {
        if (kind === 'fifo') await unstick(join(dir, name));
      }
    }
  }
});

test('restore never waits either: a chunk, the manifest or the header that is a FIFO is `source-unreadable` and nothing is written', async () => {
  const c = await makeCapsule();
  let n = 0;
  for (const rel of ['capsule.json', 'manifest.enc', 'chunk']) {
    const dir = join(c.root, `rf${n++}`);
    await copyCapsule(c.dir, dir);
    const victim = rel === 'chunk' ? `chunks/${(await readdir(join(dir, 'chunks'))).sort()[0]}` : rel;
    await rm(join(dir, victim));
    if (!mkfifo(join(dir, victim))) return; // no mkfifo on this platform
    try {
      const dest = join(c.root, `rfd${n}`);
      const r = await withTimeout(cc.restoreCapsule({ dir, destDir: dest, recipient: openerFor(c.k), hydrate: 'full', expectedOwnerPub: c.k.owner.publicKey }), 4000, `restore with ${victim} a FIFO`);
      assert.equal(r.ok, false, victim);
      assert.equal(r.report.failures[0].class, 'source-unreadable', victim);
      assert.equal(await exists(dest), false, `${victim}: nothing was written`);
    } finally {
      await unstick(join(dir, victim));
    }
  }
});

test('the planner does not wait on a file swapped for a FIFO between its lstat and its open (readRegularFile)', async () => {
  const { readRegularFile } = await import('../src/plan.mjs');
  const root = await tmp('hard-fifo-');
  const path = join(root, 'memory.md');
  if (!mkfifo(path)) return;
  try {
    const r = await withTimeout(readRegularFile(path, 1024), 4000, 'readRegularFile on a FIFO');
    assert.deepEqual(r, { problem: 'not-regular-file' });
  } finally {
    await unstick(path);
  }
});
