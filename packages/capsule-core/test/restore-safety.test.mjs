// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// Path-traversal / symlink / case-collision fixtures (spec §11 item 6) and restart safety (spec §8: partial output is deleted).
// Hostile capsules are FORGED: correctly encrypted and signed, with a manifest the planner would never produce,
// so these tests exercise only the restore-side validation.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile, mkdir, writeFile, symlink, utimes } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cc, cleanup, forgeCapsule, openerFor, exists, stagingLeft, tmp, makeCapsule } from './helpers/fixtures.mjs';

after(cleanup);

async function restoreForged(files, extra = {}) {
  const f = await forgeCapsule({ files, ...extra });
  const dest = join(f.root, 'dest');
  const res = await cc.restoreCapsule({ dir: f.dir, destDir: dest, recipient: openerFor(f.k), hydrate: 'full' });
  return { f, dest, res };
}

const OK_FILE = { path: 'core/SOUL.md', data: 'I am Aria, a machine.' };

const HOSTILE = [
  ['parent traversal', '../evil.txt'],
  ['nested traversal', 'core/../../evil.txt'],
  ['dot segment', 'core/./SOUL2.md'],
  ['absolute path', '/etc/cron.d/evil'],
  ['empty segment', 'core//x.md'],
  ['trailing slash', 'core/dir/'],
  ['backslash traversal', 'core\\..\\..\\evil.txt'],
  ['windows drive', 'C:/Windows/evil.txt'],
  ['control character', 'core/bell\u0007.md'],
  ['newline in name', 'core/a\nb.md'],
  ['NUL byte', 'core/a\u0000b.md'],
  ['bidi override', 'core/\u202eexe.txt'],
  ['non-NFC (decomposed é)', 'core/cafe\u0301.md'],
  ['reserved report name', 'restore-report.json'],
  ['over-long segment', `core/${'x'.repeat(300)}`],
  ['over-long path', `core/${'d/'.repeat(600)}x`],
  ['empty path', ''],
];

for (const [label, path] of HOSTILE) {
  test(`hostile manifest path refused before any byte is written: ${label}`, async () => {
    const { f, dest, res } = await restoreForged([OK_FILE, { path, data: 'x' }].sort((a, b) => (a.path < b.path ? -1 : 1)));
    assert.equal(res.ok, false, `restored a hostile path: ${JSON.stringify(path)}`);
    assert.equal(res.report.failures[0].class, 'manifest-malformed');
    assert.equal(await exists(dest), false);
    assert.deepEqual(await stagingLeft(f.root), []);
    assert.equal(await exists(join(f.root, 'evil.txt')), false);
    // the same capsule fails deep verification with the same class (verifier and restorer agree)
    const v = await cc.verifyCapsule({ dir: f.dir, deep: { recipient: openerFor(f.k) } });
    assert.equal(v.ok, false);
    assert.ok(v.errors.some((e) => e.class === 'manifest-malformed'));
  });
}

test('case-folding and Unicode collisions, file-vs-directory conflicts, duplicates, disorder: all refused', async () => {
  const cases = {
    'case collision': [{ path: 'core/A.md', data: '1' }, { path: 'core/a.md', data: '2' }],
    'case collision in directory name': [{ path: 'core/Dir/x', data: '1' }, { path: 'core/dir/y', data: '2' }],
    'file and directory share a name': [{ path: 'core/a', data: '1' }, { path: 'core/a/b', data: '2' }],
    'file and directory share a name (case-folded)': [{ path: 'core/A', data: '1' }, { path: 'core/a/b', data: '2' }],
  };
  for (const [label, files] of Object.entries(cases)) {
    const { f, dest, res } = await restoreForged(files);
    assert.equal(res.ok, false, label);
    assert.equal(res.report.failures[0].class, 'manifest-malformed', label);
    assert.equal(await exists(dest), false, label);
    assert.deepEqual(await stagingLeft(f.root), [], label);
  }
});

test('forged capsules that are honest still restore (the forge itself is not what is being refused)', async () => {
  const { f, dest, res } = await restoreForged([OK_FILE, { path: 'core/zz/deep/er/file.md', data: 'ok' }, { path: 'memory/é.md', data: 'nfc name' }], { validate: true });
  assert.equal(res.ok, true, JSON.stringify(res.report.failures));
  assert.equal(await readFile(join(dest, 'core/zz/deep/er/file.md'), 'utf8'), 'ok');
  assert.equal(await readFile(join(dest, 'memory/é.md'), 'utf8'), 'nfc name'); // NFC path round trip
  assert.deepEqual(await stagingLeft(f.root), []);
});

test('manifest lies are refused: wrong file hash, wrong sizes, wrong order, files claimed under a group they do not belong to', async () => {
  const { sealCapsule } = await import('../src/seal.mjs');
  const { orderIntoGroups } = await import('../src/plan.mjs');
  const { sha256hex } = await import('../src/crypto.mjs');
  const { groupOf } = await import('../src/paths.mjs');
  const { newKeys, recipientsFor } = await import('./helpers/fixtures.mjs');
  const { AGENT } = await import('./helpers/fixtures.mjs');
  const base = async (mutate) => {
    const k = newKeys();
    const mk = (path, data) => ({ path, data: Buffer.from(data), bytes: Buffer.byteLength(data), sha256: sha256hex(Buffer.from(data)), mode: 0o644, group: groupOf(path) });
    const list = [mk('core/a.md', 'alpha'), mk('core/b.md', 'bravo')];
    const groups = orderIntoGroups(list);
    mutate({ list, groups });
    const root = await tmp('lie-');
    const r = await sealCapsule({ outDir: join(root, 'out'), ownerSecretKey: k.owner.secretKey, refKey: k.refKey, agent: AGENT, seq: 1, previous: null, created: '2026-11-28T04:00:00Z', chunkSize: 64, groups, growth: [], probes: [], blocked: [], policy: { allow: ['**'], deny: [] }, recipients: recipientsFor(k), validate: false });
    const dest = join(root, 'dest');
    const res = await cc.restoreCapsule({ dir: r.dir, destDir: dest, recipient: { type: 'raw', key: k.raw }, hydrate: 'full' });
    return { res, dest, root };
  };
  // 1. recorded sha-256 does not match the bytes: seal itself refuses (TOCTOU guard), so tamper the recorded hash AFTER hashing the data
  const lie1 = await (async () => {
    const k = newKeys();
    const data = Buffer.from('alpha');
    const f = { path: 'core/a.md', data, bytes: 5, sha256: sha256hex(Buffer.from('not alpha')), mode: 0o644, group: 'core' };
    const root = await tmp('lie-');
    await assert.rejects(sealCapsule({ outDir: join(root, 'out'), ownerSecretKey: k.owner.secretKey, refKey: k.refKey, agent: AGENT, seq: 1, previous: null, created: '2026-11-28T04:00:00Z', chunkSize: 64, groups: orderIntoGroups([f]), growth: [], probes: [], blocked: [], policy: { allow: ['**'], deny: [] }, recipients: recipientsFor(k), validate: false }), (e) => e.class === 'file-changed');
    return true;
  })();
  assert.ok(lie1);
  // 2. unsorted files
  let r = await base(({ groups }) => groups[0].files.reverse());
  assert.equal(r.res.ok, false);
  assert.equal(r.res.report.failures[0].class, 'manifest-malformed');
  assert.equal(await exists(r.dest), false);
  // 3. wrong offset
  r = await base(({ groups }) => { groups[0].files[1].offset += 1; });
  assert.equal(r.res.report.failures[0].class, 'manifest-malformed');
  // 4. a file filed under a group its path does not belong to
  r = await base(({ list, groups }) => { groups.splice(0, groups.length, { name: 'rest', kind: 'rest', bytes: list[0].bytes, files: [Object.assign(list[0], { group: 'rest', offset: 0 })] }); });
  assert.equal(r.res.ok, false);
  assert.equal(r.res.report.failures[0].class, 'manifest-malformed');
  assert.equal(await exists(r.dest), false);
});

test('symlinked sources are never followed into a capsule; a hostile source tree cannot smuggle host files', async () => {
  const root = await tmp();
  const src = join(root, 'src');
  const outside = join(root, 'outside');
  await mkdir(join(src, 'core'), { recursive: true });
  await mkdir(outside, { recursive: true });
  await writeFile(join(outside, 'host-secret.txt'), 'DO-NOT-CAPSULE-THIS-HOST-FILE');
  await writeFile(join(src, 'core/SOUL.md'), 'I am Aria, a machine.');
  await symlink(join(outside, 'host-secret.txt'), join(src, 'core/leak.md'));
  await symlink(outside, join(src, 'core/linkdir'));
  const k = (await import('./helpers/fixtures.mjs')).newKeys();
  const made = await cc.createCapsule({ srcDir: src, outDir: join(root, 'out'), agent: { slug: 'aria', name: 'Aria', born: '2026-11-28', lineage: [] }, policy: { allow: ['core/**'] }, recipients: [{ type: 'raw', kid: 'k', key: k.raw }], ownerSecretKey: k.owner.secretKey, refKey: k.refKey });
  assert.deepEqual(made.report.included.map((x) => x.path), ['core/SOUL.md']);
  const why = Object.fromEntries(made.report.blocked.map((b) => [b.path, b.reason]));
  assert.equal(why['core/leak.md'], 'symlink');
  assert.equal(why['core/linkdir'], 'symlink');
  const dest = join(root, 'dest');
  const res = await cc.restoreCapsule({ dir: made.dir, destDir: dest, recipient: { type: 'raw', key: k.raw }, hydrate: 'full' });
  assert.equal(res.ok, true);
  assert.deepEqual((await readdir(join(dest, 'core'))).sort(), ['SOUL.md']);
  assert.deepEqual(res.report.excluded_at_export.map((x) => x.reason).sort(), ['symlink', 'symlink']);
  assert.doesNotMatch(await readFile(join(dest, 'restore-report.json'), 'utf8'), /DO-NOT-CAPSULE/);
});

test('an integrity failure part-way through a multi-file restore deletes everything (no partial plaintext)', async () => {
  const c = await makeCapsule();
  const names = await readdir(join(c.dir, 'chunks'));
  const { openCapsuleManifest } = await import('../src/engine.mjs');
  const { fsSource } = await import('../src/source.mjs');
  const opened = await openCapsuleManifest(fsSource(c.dir), c.header, openerFor(c.k));
  opened.cdk.fill(0);
  const last = opened.manifest.chunk_ct_sha256[opened.manifest.chunk_ct_sha256.length - 1];
  assert.ok(names.includes(`${last}.chunk`));
  const written = [];
  const source = async (rel) => {
    const bytes = await readFile(join(c.dir, rel));
    if (rel === `chunks/${last}.chunk`) { bytes[0] ^= 1; } // the LAST chunk is bad: earlier files already hit the staging dir
    else if (rel.startsWith('chunks/')) written.push(rel);
    return bytes;
  };
  const dest = join(c.root, 'part');
  const res = await cc.restoreCapsule({ source, destDir: dest, recipient: openerFor(c.k), hydrate: 'full' });
  assert.equal(res.ok, false);
  assert.equal(res.report.failures[0].class, 'chunk-hash-mismatch');
  assert.ok(written.length > 3, 'several chunks were processed before the failure');
  assert.equal(await exists(dest), false);
  assert.deepEqual(await stagingLeft(c.root), []);
  assert.equal(res.report.files_restored, 0);
  assert.equal(res.report.bytes_restored, 0);
});

test('restart safety: a restore killed mid-way leaves only a marked staging dir; destDir never appears; the next restore cleans it up', async () => {
  const c = await makeCapsule();
  const parent = join(c.root, 'wake');
  await mkdir(parent);
  const dest = join(parent, 'sandbox');
  const here = dirname(fileURLToPath(import.meta.url));
  const child = join(c.root, 'child.mjs');
  await writeFile(child, `
    import { restoreCapsule } from ${JSON.stringify(join(here, '../src/index.mjs'))};
    import { readFile } from 'node:fs/promises';
    import { join } from 'node:path';
    let n = 0;
    const source = async (rel) => {
      if (rel.startsWith('chunks/') && ++n > 3) { process.stdout.write('MIDWAY\\n'); await new Promise(() => {}); }
      return readFile(join(${JSON.stringify(c.dir)}, rel));
    };
    await restoreCapsule({ source, destDir: ${JSON.stringify(dest)}, recipient: { type: 'raw', key: Buffer.from(${JSON.stringify(c.k.raw.toString('hex'))}, 'hex') }, hydrate: 'full', expectedOwnerPub: ${JSON.stringify(c.k.owner.publicKey)} });
  `);
  const p = spawn(process.execPath, [child], { stdio: ['ignore', 'pipe', 'inherit'] });
  await new Promise((resolve, reject) => {
    p.stdout.on('data', (d) => d.toString().includes('MIDWAY') && resolve());
    p.on('exit', () => reject(new Error('child exited early')));
    setTimeout(() => reject(new Error('timeout waiting for child')), 15000);
  });
  p.kill('SIGKILL');
  await new Promise((r) => p.on('exit', r));
  assert.equal(await exists(dest), false, 'destDir must never appear for a killed restore');
  const left = await stagingLeft(parent);
  assert.equal(left.length, 1, 'a single marked staging dir remains for the sweeper');
  assert.ok(await exists(join(parent, left[0], '.ohcap-staging')));
  const res = await cc.restoreCapsule({ dir: c.dir, destDir: dest, recipient: openerFor(c.k), hydrate: 'full' });
  assert.equal(res.ok, true, JSON.stringify(res.report.failures));
  assert.deepEqual(await stagingLeft(parent), [], 'stale staging from the dead process was swept');
  assert.ok(await exists(join(dest, 'core/SOUL.md')));
});

test('the sweeper only removes marked staging dirs of dead processes — never a look-alike or a live restore', async () => {
  const c = await makeCapsule();
  const parent = join(c.root, 'wake2');
  await mkdir(parent);
  const lookalike = join(parent, '.sandbox.ohcap-restore-99999999-0123456789abcdef'); // dead pid, but no marker
  await mkdir(lookalike);
  await writeFile(join(lookalike, 'precious.txt'), 'not ours');
  const live = join(parent, `.sandbox.ohcap-restore-${process.pid}-fedcba9876543210`); // live pid + marker
  await mkdir(live);
  await writeFile(join(live, '.ohcap-staging'), String(process.pid));
  await writeFile(join(live, 'inflight.txt'), 'another restore in this process');
  const res = await cc.restoreCapsule({ dir: c.dir, destDir: join(parent, 'sandbox'), recipient: openerFor(c.k), hydrate: 'core' });
  assert.equal(res.ok, true);
  assert.equal(await readFile(join(lookalike, 'precious.txt'), 'utf8'), 'not ours');
  assert.equal(await readFile(join(live, 'inflight.txt'), 'utf8'), 'another restore in this process');
});
