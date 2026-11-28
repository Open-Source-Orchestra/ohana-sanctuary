// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// Round trips (spec §11 items 3, 7, 8): three wrap types × three hydration levels, wrong keys, selective restore.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { cc, tmp, cleanup, makeCapsule, openerFor, SAMPLE, snapshot, exists, stagingLeft, newKeys, writeTree, ALLOW, AGENT, recipientsFor } from './helpers/fixtures.mjs';
import { sha256hex } from '../src/crypto.mjs';

after(cleanup);

const expectedFiles = (pred) => Object.entries(SAMPLE).filter(([p]) => pred(p)).map(([p]) => p).sort();
const isCore = (p) => p.startsWith('core/');
const isExample = (p) => p.startsWith('project-packs/example.org/');

test('create: header shape, groups, report, and capsule dir layout', async () => {
  const c = await makeCapsule({ kinds: ['raw', 'x25519', 'passphrase'] });
  assert.equal(c.header.spec, 'ohana-capsule/0.1');
  assert.equal(c.header.suite, 'oc1');
  assert.equal(c.header.seq, 1);
  assert.equal(c.header.previous, null);
  assert.deepEqual(c.header.hydration, ['core', 'project', 'full']);
  assert.match(c.header.capsule_id, /^[0-9a-f]{64}$/);
  assert.equal(c.capsuleId, c.header.capsule_id);
  assert.deepEqual(c.header.wrapped_keys.map((w) => [w.kid, w.type]), [['raw-1', 'raw'], ['recovery-1', 'x25519'], ['owner-pass-1', 'passphrase']]);
  assert.deepEqual((await readdir(c.dir)).sort(), ['capsule.json', 'capsule.sig', 'chunks', 'manifest.enc']);
  assert.equal((await readdir(join(c.dir, 'chunks'))).length, c.header.chunks.count);
  assert.equal(c.report.chunks, c.header.chunks.count);
  assert.deepEqual(c.report.included.map((f) => f.path).sort(), Object.keys(SAMPLE).sort());
  assert.deepEqual(c.report.blocked, []);
  // the header names nothing derived from plaintext
  const headerText = await readFile(join(c.dir, 'capsule.json'), 'utf8');
  for (const needle of ['aria', 'Aria', 'SOUL', 'example.org', 'core/', 'shaka']) assert.ok(!headerText.includes(needle), `header leaks ${needle}`);
  // agent_ref is HMAC(refKey, slug)
  assert.equal(c.header.agent_ref, cc.refKeyFor('aria', c.k.refKey));
  assert.notEqual(c.header.agent_ref, cc.refKeyFor('aria', Buffer.alloc(32, 1)));
  const v = await cc.verifyCapsule({ dir: c.dir, expectedOwnerPub: c.k.owner.publicKey, deep: { recipient: openerFor(c.k, 'raw') } });
  assert.deepEqual(v.errors, []);
  assert.equal(v.ok, true);
  assert.equal(v.trusted, true);
  assert.equal(v.deep, true);
});

for (const wrap of ['raw', 'x25519', 'passphrase']) {
  test(`restore: ${wrap} wrap × core/project/full — exact files, report numbers, probes`, async () => {
    const c = await makeCapsule({
      kinds: ['raw', 'x25519', 'passphrase'],
      extra: {
        probes: [
          { id: 'identity', kind: 'file-contains', path: 'core/SOUL.md', needle: 'Aria' },
          { id: 'fork-depth', kind: 'json-path', path: 'core/fork.json', pointer: '/depth', equals: 3 },
          { id: 'example-facts', kind: 'file-sha256', path: 'project-packs/example.org/facts.md', sha256: sha256hex(Buffer.from(SAMPLE['project-packs/example.org/facts.md'])) },
        ],
        growth: [{ t: '2026-11-28T04:00:00Z', type: 'skill_added', ref: 'skills/haiku/SKILL.md', hash: sha256hex(Buffer.from(SAMPLE['skills/haiku/SKILL.md'])) }],
      },
    });
    const cases = [
      ['core', undefined, (p) => isCore(p)],
      ['project', 'example.org', (p) => isCore(p) || isExample(p)],
      ['full', undefined, () => true],
    ];
    for (const [hydrate, project, pred] of cases) {
      const dest = join(c.root, `restore-${wrap}-${hydrate}`);
      const res = await cc.restoreCapsule({ dir: c.dir, destDir: dest, recipient: openerFor(c.k, wrap), hydrate, project, expectedOwnerPub: c.k.owner.publicKey });
      assert.equal(res.ok, true, JSON.stringify(res.report.failures));
      const want = expectedFiles(pred);
      const snap = await snapshot(dest);
      assert.deepEqual(Object.keys(snap).filter((p) => p !== 'restore-report.json').sort(), want, `${wrap}/${hydrate}`);
      for (const p of want) assert.equal(snap[p], sha256hex(Buffer.from(SAMPLE[p])), p);
      const r = res.report;
      assert.equal(r.files_total, Object.keys(SAMPLE).length);
      assert.equal(r.files_restored, want.length);
      assert.equal(r.bytes_restored, want.reduce((a, p) => a + Buffer.byteLength(SAMPLE[p]), 0));
      assert.deepEqual([...r.skipped_by_hydration].sort(), Object.keys(SAMPLE).filter((p) => !pred(p)).sort());
      assert.equal(r.owner_trusted, true);
      assert.equal(r.ok, true);
      assert.equal(r.project, project ? `project:${project}` : null);
      // probes: only those whose file was restored are run; the rest are named as skipped, never silently dropped
      const ran = r.probes.map((x) => x.id).sort();
      const skipped = [...r.probes_skipped].sort();
      assert.equal(ran.length + skipped.length, 3);
      assert.ok(r.probes.every((x) => x.ok));
      if (hydrate === 'core') assert.deepEqual(skipped, ['example-facts']);
      if (hydrate !== 'core') assert.deepEqual(skipped, []);
      // the report file on disk is the same report (canonical JSON)
      assert.deepEqual(JSON.parse(await readFile(join(dest, 'restore-report.json'), 'utf8')), r);
      assert.deepEqual(await stagingLeft(c.root), []);
    }
  });
}

test('restore: file modes keep permission bits but never grant group/other write or drop owner rw', async () => {
  const c = await makeCapsule({ files: { 'core/run.sh': '#!/bin/sh\necho hi\n', 'core/a.txt': 'a' } });
  const { chmod } = await import('node:fs/promises');
  // rebuild with exec bit set on the source
  await chmod(join(c.src, 'core/run.sh'), 0o775);
  await chmod(join(c.src, 'core/a.txt'), 0o400);
  const k = newKeys();
  const made = await cc.createCapsule({ srcDir: c.src, outDir: join(c.root, 'out2'), agent: AGENT, policy: { allow: [...ALLOW] }, recipients: recipientsFor(k), ownerSecretKey: k.owner.secretKey, refKey: k.refKey });
  const dest = join(c.root, 'modes');
  const res = await cc.restoreCapsule({ dir: made.dir, destDir: dest, recipient: { type: 'raw', key: k.raw }, hydrate: 'core' });
  assert.equal(res.ok, true);
  assert.equal((await stat(join(dest, 'core/run.sh'))).mode & 0o777, 0o755);
  assert.equal((await stat(join(dest, 'core/a.txt'))).mode & 0o777, 0o600);
});

test('wrong credentials: wrong passphrase, wrong raw key, wrong x25519 key, wrong kid — clean failure, nothing on disk', async () => {
  const c = await makeCapsule({ kinds: ['raw', 'x25519', 'passphrase'] });
  const other = newKeys();
  const wrongs = [
    { type: 'passphrase', passphrase: 'not the passphrase' },
    { type: 'raw', key: other.raw },
    { type: 'x25519', secretKey: other.x25519.secretKey },
    { type: 'raw', kid: 'does-not-exist', key: c.k.raw },
    { type: 'passphrase', kid: 'raw-1', passphrase: c.k.passphrase }, // right secret, wrong kid/type pairing
  ];
  for (const recipient of wrongs) {
    const dest = join(c.root, `wrong-${Math.random().toString(16).slice(2)}`);
    const res = await cc.restoreCapsule({ dir: c.dir, destDir: dest, recipient, hydrate: 'full' });
    assert.equal(res.ok, false);
    assert.equal(res.report.failures[0].class, 'wrong-key');
    assert.equal(res.destDir, null);
    assert.equal(await exists(dest), false);
    assert.equal(res.report.files_restored, 0);
    assert.doesNotMatch(JSON.stringify(res.report), /not the passphrase/);
  }
  assert.deepEqual(await stagingLeft(c.root), []);
  const deep = await cc.verifyCapsule({ dir: c.dir, deep: { recipient: wrongs[0] } });
  assert.equal(deep.ok, false);
  assert.ok(deep.errors.some((e) => e.class === 'wrong-key'));
});

test('wrong owner_pub: a capsule signed by an unknown key is valid but untrusted, and is never restored as "ours"', async () => {
  const c = await makeCapsule();
  const stranger = cc.generateOwnerKeys();
  const v = await cc.verifyCapsule({ dir: c.dir, expectedOwnerPub: stranger.publicKey });
  assert.equal(v.ok, false);
  assert.equal(v.trusted, false);
  assert.deepEqual(v.errors.map((e) => e.class), ['owner-untrusted']);
  const dest = join(c.root, 'untrusted');
  const res = await cc.restoreCapsule({ dir: c.dir, destDir: dest, recipient: openerFor(c.k), expectedOwnerPub: stranger.publicKey });
  assert.equal(res.ok, false);
  assert.equal(res.report.failures[0].class, 'owner-untrusted');
  assert.equal(await exists(dest), false);
  // without an expectation: restorable but flagged untrusted in the report
  const free = await cc.restoreCapsule({ dir: c.dir, destDir: join(c.root, 'free'), recipient: openerFor(c.k) });
  assert.equal(free.ok, true);
  assert.equal(free.report.owner_trusted, false);
  const v2 = await cc.verifyCapsule({ dir: c.dir });
  assert.equal(v2.ok, true);
  assert.equal(v2.trusted, false);
});

test('restore: destination is never overwritten (non-empty dir, symlink, file) and the parent stays clean', async () => {
  const c = await makeCapsule();
  const { mkdir, writeFile, symlink } = await import('node:fs/promises');
  const nonEmpty = join(c.root, 'busy');
  await mkdir(nonEmpty);
  await writeFile(join(nonEmpty, 'mine.txt'), 'keep me');
  let res = await cc.restoreCapsule({ dir: c.dir, destDir: nonEmpty, recipient: openerFor(c.k) });
  assert.equal(res.report.failures[0].class, 'dest-not-empty');
  assert.equal(await readFile(join(nonEmpty, 'mine.txt'), 'utf8'), 'keep me');
  const target = join(c.root, 'elsewhere');
  await mkdir(target);
  const link = join(c.root, 'link');
  await symlink(target, link);
  res = await cc.restoreCapsule({ dir: c.dir, destDir: link, recipient: openerFor(c.k) });
  assert.equal(res.report.failures[0].class, 'dest-is-symlink');
  assert.deepEqual(await readdir(target), []);
  const f = join(c.root, 'afile');
  await writeFile(f, 'x');
  res = await cc.restoreCapsule({ dir: c.dir, destDir: f, recipient: openerFor(c.k) });
  assert.equal(res.report.failures[0].class, 'dest-not-directory');
  // an existing EMPTY directory is fine and keeps its place
  const empty = join(c.root, 'empty');
  await mkdir(empty);
  res = await cc.restoreCapsule({ dir: c.dir, destDir: empty, recipient: openerFor(c.k) });
  assert.equal(res.ok, true);
  assert.ok(await exists(join(empty, 'core/SOUL.md')));
  assert.deepEqual(await stagingLeft(c.root), []);
});

test('restore: option misuse throws (caller bugs are loud), data problems return ok:false', async () => {
  const c = await makeCapsule();
  const base = { dir: c.dir, destDir: join(c.root, 'x'), recipient: openerFor(c.k) };
  await assert.rejects(cc.restoreCapsule({ ...base, hydrate: 'everything' }), /hydrate/);
  await assert.rejects(cc.restoreCapsule({ ...base, hydrate: 'project' }), /project name/);
  await assert.rejects(cc.restoreCapsule({ ...base, hydrate: 'core', project: 'example.org' }), /only valid/);
  await assert.rejects(cc.restoreCapsule({ destDir: join(c.root, 'y'), recipient: openerFor(c.k) }), /dir or source/);
  const nf = await cc.restoreCapsule({ ...base, hydrate: 'project', project: 'no-such-project' });
  assert.equal(nf.ok, false);
  assert.equal(nf.report.failures[0].class, 'project-not-found');
  assert.equal(await exists(base.destDir), false);
});

test('source hook: restore needs only header/sig/manifest + the chunk files of the hydration level (counting source)', async () => {
  const c = await makeCapsule({ kinds: ['raw'] });
  const manifestGroups = async () => {
    const { openCapsuleManifest } = await import('../src/engine.mjs');
    const { fsSource } = await import('../src/source.mjs');
    const opened = await openCapsuleManifest(fsSource(c.dir), c.header, openerFor(c.k));
    opened.cdk.fill(0);
    return opened;
  };
  const { manifest, tables } = await manifestGroups();
  const chunkNamesOf = (names) => names.flatMap((n) => tables.groupByName.get(n).chunks.map((i) => manifest.chunk_ct_sha256[i]));
  const all = manifest.chunk_ct_sha256;
  const counts = {};
  for (const [hydrate, project, groups] of [['core', undefined, ['core']], ['project', 'example.org', ['core', 'project:example.org']], ['full', undefined, [...tables.groupByName.keys()]]]) {
    const calls = [];
    const source = async (rel) => {
      calls.push(rel);
      try { return await readFile(join(c.dir, rel)); } catch { return null; }
    };
    const res = await cc.restoreCapsule({ source, destDir: join(c.root, `count-${hydrate}`), recipient: openerFor(c.k), hydrate, project });
    assert.equal(res.ok, true, JSON.stringify(res.report.failures));
    const chunkCalls = calls.filter((r) => r.startsWith('chunks/'));
    const want = chunkNamesOf(groups).map((h) => `chunks/${h}.chunk`);
    assert.deepEqual([...chunkCalls].sort(), [...want].sort(), `${hydrate}: exactly the needed chunks`);
    assert.equal(new Set(chunkCalls).size, chunkCalls.length, `${hydrate}: no chunk fetched twice`);
    assert.deepEqual(calls.filter((r) => !r.startsWith('chunks/')).sort(), ['capsule.json', 'capsule.sig', 'manifest.enc']);
    counts[hydrate] = chunkCalls.length;
  }
  assert.ok(counts.core < counts.project && counts.project < counts.full, JSON.stringify(counts));
  assert.equal(counts.full, all.length);
});

test('source hook: missing chunk ⇒ chunk-missing and nothing left; a throwing source is contained', async () => {
  const c = await makeCapsule();
  const source = async (rel) => (rel.startsWith('chunks/') ? null : readFile(join(c.dir, rel)));
  let res = await cc.restoreCapsule({ source, destDir: join(c.root, 'm1'), recipient: openerFor(c.k), hydrate: 'full' });
  assert.equal(res.ok, false);
  assert.equal(res.report.failures[0].class, 'chunk-missing');
  assert.equal(await exists(join(c.root, 'm1')), false);
  const boom = async () => { throw new Error('storage exploded: secret-looking-token-should-not-leak'); };
  res = await cc.restoreCapsule({ source: boom, destDir: join(c.root, 'm2'), recipient: openerFor(c.k) });
  assert.equal(res.ok, false);
  assert.equal(res.report.failures[0].class, 'internal-error');
  assert.doesNotMatch(JSON.stringify(res.report), /secret-looking-token/);
  assert.deepEqual(await stagingLeft(c.root), []);
});

test('previous chain: seq/previous link capsules; verify checks the predecessor', async () => {
  const c1 = await makeCapsule();
  const k = c1.k;
  const second = await cc.createCapsule({
    srcDir: c1.src, outDir: join(c1.root, 'out'), agent: AGENT, policy: { allow: [...ALLOW] }, recipients: recipientsFor(k),
    ownerSecretKey: k.owner.secretKey, refKey: k.refKey, seq: 2, previous: c1.capsuleId, chunkSize: 64,
  });
  assert.equal(second.header.seq, 2);
  assert.equal(second.header.previous, c1.capsuleId);
  let v = await cc.verifyCapsule({ dir: second.dir, previousDir: c1.dir });
  assert.equal(v.ok, true, JSON.stringify(v.errors));
  v = await cc.verifyCapsule({ dir: c1.dir, previousDir: second.dir });
  assert.equal(v.ok, false); // seq 1 cannot have a predecessor
  const third = await cc.createCapsule({
    srcDir: c1.src, outDir: join(c1.root, 'out'), agent: AGENT, policy: { allow: [...ALLOW] }, recipients: recipientsFor(k),
    ownerSecretKey: k.owner.secretKey, refKey: k.refKey, seq: 3, previous: c1.capsuleId, // skips seq 2
  });
  v = await cc.verifyCapsule({ dir: third.dir, previousDir: c1.dir });
  assert.equal(v.ok, false);
  assert.ok(v.errors.some((e) => e.class === 'previous-mismatch'));
  await assert.rejects(cc.createCapsule({ srcDir: c1.src, outDir: join(c1.root, 'o3'), agent: AGENT, policy: { allow: [...ALLOW] }, recipients: recipientsFor(k), ownerSecretKey: k.owner.secretKey, refKey: k.refKey, seq: 2, previous: null }), /previous/);
  await assert.rejects(cc.createCapsule({ srcDir: c1.src, outDir: join(c1.root, 'o3'), agent: AGENT, policy: { allow: [...ALLOW] }, recipients: recipientsFor(k), ownerSecretKey: k.owner.secretKey, refKey: k.refKey, seq: 1, previous: c1.capsuleId }), /previous/);
});

test('create refuses bad options up front (no plaintext or key echoed)', async () => {
  const root = await tmp();
  const src = join(root, 'src');
  await writeTree(src, SAMPLE);
  const k = newKeys();
  const ok = { srcDir: src, outDir: join(root, 'out'), agent: AGENT, policy: { allow: [...ALLOW] }, recipients: recipientsFor(k), ownerSecretKey: k.owner.secretKey, refKey: k.refKey };
  const refused = async (patch, re) => assert.rejects(cc.createCapsule({ ...ok, ...patch }), (e) => re.test(e.message) && !/correct horse/.test(e.message));
  await refused({ policy: undefined }, /policy\.allow/);
  await refused({ policy: { allow: [] } }, /nothing|empty/);
  await refused({ recipients: [] }, /recipient/);
  await refused({ recipients: [{ type: 'raw', kid: 'a', key: Buffer.alloc(31) }] }, /32 bytes/);
  await refused({ recipients: [{ type: 'raw', kid: 'a', key: k.raw }, { type: 'raw', kid: 'a', key: k.raw }] }, /unique/);
  await refused({ recipients: [{ type: 'passphrase', kid: 'p', passphrase: '' }] }, /empty/);
  await refused({ recipients: [{ type: 'weird', kid: 'p' }] }, /unknown type/);
  await refused({ refKey: Buffer.alloc(8) }, /refKey/);
  await refused({ ownerSecretKey: k.x25519.secretKey }, /Ed25519/);
  await refused({ agent: { ...AGENT, slug: 'Bad Slug' } }, /slug/);
  await refused({ chunkSize: 3 }, /chunkSize/);
  await refused({ srcDir: join(root, 'missing') }, /srcDir/);
  await refused({ policy: { allow: ['core/**'], deny: ['[bad'] } }, /glob/);
  await refused({ probes: [{ id: 'p', kind: 'file-contains', path: 'core/not-there.md', needle: 'x' }] }, /not in the capsule/);
  assert.deepEqual(await readdir(root), ['src']); // nothing was written
});

test('inspectCapsuleHeader: header-only check through a source hook touches nothing but capsule.json and capsule.sig', async () => {
  const c = await makeCapsule();
  const calls = [];
  const source = async (rel) => { calls.push(rel); return readFile(join(c.dir, rel)).catch(() => null); };
  const r = await cc.inspectCapsuleHeader({ source, expectedOwnerPub: c.k.owner.publicKey });
  assert.equal(r.ok, true, JSON.stringify(r.errors));
  assert.equal(r.trusted, true);
  assert.equal(r.capsuleId, c.capsuleId);
  assert.deepEqual(calls.sort(), ['capsule.json', 'capsule.sig']);
  const other = await cc.inspectCapsuleHeader({ dir: c.dir, expectedOwnerPub: cc.generateOwnerKeys().publicKey });
  assert.equal(other.ok, false);
  assert.deepEqual(other.errors.map((e) => e.class), ['owner-untrusted']);
  const bad = await cc.inspectCapsuleHeader({ source: async (rel) => (rel === 'capsule.sig' ? Buffer.from('x'.repeat(86)) : readFile(join(c.dir, rel))) });
  assert.deepEqual(bad.errors.map((e) => e.class), ['signature-invalid']);
  const none = await cc.inspectCapsuleHeader({ source: async () => null });
  assert.deepEqual(none.errors.map((e) => e.class), ['header-missing']);
  const boom = await cc.inspectCapsuleHeader({ source: async () => { throw new Error('storage down'); } });
  assert.equal(boom.ok, false);
  assert.equal(boom.errors[0].class, 'internal-error');
  await assert.rejects(cc.inspectCapsuleHeader({}), /needs/);
});

test('re-creating an identical capsule (deterministic mode) into the same outDir is refused with `exists`, and no temp directory is left behind', async () => {
  const { makeDrbg } = await import('../tools/vectors.mjs');
  const { ownerKeyFromSeed } = await import('../src/keys.mjs');
  const root = await tmp();
  const src = join(root, 'src');
  await writeTree(src, SAMPLE);
  const args = () => ({
    srcDir: src, outDir: join(root, 'out'), agent: AGENT, policy: { allow: [...ALLOW] }, recipients: [{ type: 'raw', kid: 'k', key: Buffer.alloc(32, 4) }],
    ownerSecretKey: ownerKeyFromSeed(Buffer.alloc(32, 9)), refKey: Buffer.alloc(32, 3), now: '2026-11-28T04:00:00Z', rng: makeDrbg(Buffer.alloc(32, 1)).rng,
  });
  const first = await cc.createCapsule(args());
  await assert.rejects(cc.createCapsule(args()), (e) => e.class === 'exists');
  assert.deepEqual(await readdir(join(root, 'out')), [first.capsuleId], 'only the first capsule is there; the failed attempt left no .capsule-tmp-* directory');
  assert.equal((await cc.verifyCapsule({ dir: first.dir })).ok, true);
});

test('a malformed credential is caller misuse and throws (bad-recipient); a WRONG credential is a returned failure', async () => {
  const c = await makeCapsule();
  const dest = join(c.root, 'mis');
  for (const bad of [{ type: 'passphrase' }, { type: 'x25519' }, { type: 'x25519', secretKey: 'not a key' }, { type: 'raw', key: Buffer.alloc(5) }, { type: 'mystery' }, 'raw']) {
    await assert.rejects(cc.restoreCapsule({ dir: c.dir, destDir: dest, recipient: bad }), (e) => ['bad-recipient', 'bad-key', 'bad-options'].includes(e.class), JSON.stringify(bad));
    await assert.rejects(cc.verifyCapsule({ dir: c.dir, deep: { recipient: bad } }), (e) => ['bad-recipient', 'bad-key'].includes(e.class), JSON.stringify(bad));
  }
  assert.equal(await exists(dest), false);
  const wrong = await cc.restoreCapsule({ dir: c.dir, destDir: dest, recipient: { type: 'raw', key: Buffer.alloc(32, 1) } });
  assert.equal(wrong.ok, false);
  assert.equal(wrong.report.failures[0].class, 'wrong-key');
});
