// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// Spec §11 item 8 (10 MiB file, exact chunk boundaries at the default chunk size), many small files, and concurrency.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { writeFile, readFile, mkdir } from 'node:fs/promises';
import { randomBytes, createHash } from 'node:crypto';
import { join } from 'node:path';
import { cc, tmp, cleanup, writeTree, newKeys, recipientsFor, openerFor, AGENT, ALLOW, snapshot, stagingLeft, exists } from './helpers/fixtures.mjs';
import { DEFAULT_CHUNK_SIZE } from '../src/index.mjs';

after(cleanup);
const MiB = 1024 * 1024;
const sha = (b) => createHash('sha256').update(b).digest('hex');

test('10 MiB file (40 chunks exactly, chunk-aligned) and a 10 MiB + 17 byte file round-trip at the default chunk size; core restore fetches no big chunk', async () => {
  const root = await tmp('large-');
  const src = join(root, 'src');
  await mkdir(join(src, 'core'), { recursive: true });
  await mkdir(join(src, 'memory'), { recursive: true });
  await mkdir(join(src, 'project-packs/example.org'), { recursive: true });
  const big = randomBytes(10 * MiB);
  const big2 = randomBytes(10 * MiB + 17);
  await writeFile(join(src, 'core/SOUL.md'), 'I am Aria, a machine.\n');
  await writeFile(join(src, 'memory/big.bin'), big);
  await writeFile(join(src, 'project-packs/example.org/big2.bin'), big2);
  const k = newKeys();
  const t0 = Date.now();
  const made = await cc.createCapsule({ srcDir: src, outDir: join(root, 'out'), agent: AGENT, policy: { allow: [...ALLOW] }, recipients: recipientsFor(k, ['raw', 'passphrase']), ownerSecretKey: k.owner.secretKey, refKey: k.refKey });
  assert.equal(made.header.chunk_size, DEFAULT_CHUNK_SIZE);
  assert.equal(DEFAULT_CHUNK_SIZE, 262144);
  assert.equal(made.header.chunks.count, 1 + 40 + Math.ceil((10 * MiB + 17) / DEFAULT_CHUNK_SIZE)); // 1 + 40 + 41
  const deep = await cc.verifyCapsule({ dir: made.dir, expectedOwnerPub: k.owner.publicKey, deep: { recipient: openerFor(k, 'raw') } });
  assert.deepEqual(deep.errors, []);

  const fetched = { core: [], project: [], full: [] };
  for (const [hydrate, project] of [['core', undefined], ['project', 'example.org'], ['full', undefined]]) {
    const source = async (rel) => { if (rel.startsWith('chunks/')) fetched[hydrate].push(rel); return readFile(join(made.dir, rel)).catch(() => null); };
    const dest = join(root, `r-${hydrate}`);
    const res = await cc.restoreCapsule({ source, destDir: dest, recipient: openerFor(k, 'passphrase'), hydrate, project, expectedOwnerPub: k.owner.publicKey });
    assert.equal(res.ok, true, JSON.stringify(res.report.failures));
    if (hydrate !== 'core') assert.equal(sha(await readFile(join(dest, 'project-packs/example.org/big2.bin'))), sha(big2));
    if (hydrate === 'full') assert.equal(sha(await readFile(join(dest, 'memory/big.bin'))), sha(big));
  }
  assert.equal(fetched.core.length, 1, 'core needs one chunk');
  assert.equal(fetched.project.length, 1 + 41);
  assert.equal(fetched.full.length, made.header.chunks.count);
  assert.ok(Date.now() - t0 < 60000, `took ${Date.now() - t0} ms`);
});

test('2 000 small files in nested directories: create → deep verify → restore keeps every byte, quickly', async () => {
  const root = await tmp('many-');
  const src = join(root, 'src');
  const files = { 'core/SOUL.md': 'I am Aria, a machine.\n' };
  for (let i = 0; i < 2000; i++) files[`memory/d${i % 37}/sub${i % 5}/note-${String(i).padStart(4, '0')}.md`] = `note ${i} ${'x'.repeat(i % 97)}\n`;
  await writeTree(src, files);
  const k = newKeys();
  const t0 = Date.now();
  const made = await cc.createCapsule({ srcDir: src, outDir: join(root, 'out'), agent: AGENT, policy: { allow: [...ALLOW] }, recipients: recipientsFor(k), ownerSecretKey: k.owner.secretKey, refKey: k.refKey });
  assert.equal(made.report.included.length, 2001);
  assert.deepEqual((await cc.verifyCapsule({ dir: made.dir, deep: { recipient: openerFor(k) } })).errors, []);
  const dest = join(root, 'r');
  const res = await cc.restoreCapsule({ dir: made.dir, destDir: dest, recipient: openerFor(k), hydrate: 'full' });
  assert.equal(res.ok, true);
  assert.equal(res.report.files_restored, 2001);
  const snap = await snapshot(dest);
  delete snap['restore-report.json'];
  const want = await snapshot(src);
  assert.deepEqual(snap, want);
  assert.ok(Date.now() - t0 < 30000, `took ${Date.now() - t0} ms`);
});

test('concurrency: two restores to DIFFERENT destinations both succeed; two to the SAME destination: exactly one wins, the other is refused, nothing is merged or left over', async () => {
  const root = await tmp('conc-');
  const src = join(root, 'src');
  await writeTree(src, { 'core/SOUL.md': 'I am Aria, a machine.\n', 'memory/a.md': 'a'.repeat(5000), 'memory/b.md': 'b'.repeat(5000) });
  const k = newKeys();
  const made = await cc.createCapsule({ srcDir: src, outDir: join(root, 'out'), agent: AGENT, policy: { allow: [...ALLOW] }, recipients: recipientsFor(k), ownerSecretKey: k.owner.secretKey, refKey: k.refKey, chunkSize: 256 });
  const go = (dest) => cc.restoreCapsule({ dir: made.dir, destDir: dest, recipient: openerFor(k), hydrate: 'full' });
  const [x, y] = await Promise.all([go(join(root, 'dx')), go(join(root, 'dy'))]);
  assert.ok(x.ok && y.ok);
  for (let round = 0; round < 5; round++) {
    const dest = join(root, `same-${round}`);
    const results = await Promise.all([go(dest), go(dest), go(dest)]);
    const winners = results.filter((r) => r.ok);
    assert.equal(winners.length, 1, `round ${round}: exactly one restore wins`);
    for (const r of results.filter((x2) => !x2.ok)) assert.equal(r.report.failures[0].class, 'dest-not-empty');
    const snap = await snapshot(dest);
    delete snap['restore-report.json'];
    assert.deepEqual(Object.keys(snap).sort(), ['core/SOUL.md', 'memory/a.md', 'memory/b.md']);
    assert.deepEqual(await stagingLeft(root), []);
  }
});
