// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// The write layer: idempotent plans, --dry-run, --check, nothing outside the target, no symlink writes, marker blocks.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { writeFile, readFile, symlink, mkdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { Plan, PathError, MarkerError, safeJoin, isSafeRel, replaceMarkerBlock, markerBlock, countMarkers, readMarkerBlock, unifiedDiff, treeHash, walk, hashFile, sha256Hex } from '../src/fsx.mjs';
import { mkTmp, cleanup } from './helpers/tmp.mjs';
after(cleanup);

test('isSafeRel / safeJoin: only plain relative POSIX paths inside the root', () => {
  for (const good of ['a', 'a/b.txt', 'theater/media/x.wav', '.gitignore', 'a.b/c']) assert.equal(isSafeRel(good), true, good);
  for (const bad of ['', '/etc/passwd', '../x', 'a/../b', 'a/./b', 'a//b', 'a/', 'a\\b', 'C:/x', 'a\0b', '..', '.', 'x'.repeat(401), null, 3]) assert.equal(isSafeRel(bad), false, String(bad));
  assert.throws(() => safeJoin('/tmp/site', '../escape'), PathError);
  assert.throws(() => safeJoin('/tmp/site', '/abs'), PathError);
  assert.equal(safeJoin('/tmp/site', 'a/b'), '/tmp/site/a/b');
});

test('a Plan is idempotent: the second apply changes nothing', async () => {
  const root = join(await mkTmp('plan'), 'site');
  const src = join(await mkTmp('src'), 'in.bin'); await writeFile(src, Buffer.from([1, 2, 3, 4]));
  const mk = () => new Plan(root).write('a/b.txt', 'hello\n').write('c.json', '{}\n').copy('media/in.bin', src);
  const r1 = await mk().apply();
  assert.deepEqual(r1.created.sort(), ['a/b.txt', 'c.json', 'media/in.bin']); assert.equal(r1.pending, true);
  const h1 = await treeHash(root);
  const r2 = await mk().apply();
  assert.equal(r2.pending, false); assert.deepEqual(r2.unchanged.sort(), ['a/b.txt', 'c.json', 'media/in.bin']);
  assert.equal(await treeHash(root), h1, 'byte-identical');
  assert.equal((await stat(join(root, 'a/b.txt'))).mode & 0o777, 0o644);
});

test('--dry-run writes nothing (not even the folder) and shows diffs; --check is "pending"', async () => {
  const root = join(await mkTmp('dry'), 'site');
  const r = await new Plan(root).write('x.txt', 'one\n').apply({ dryRun: true });
  assert.equal(r.pending, true); assert.equal(r.changes[0].action, 'created'); assert.equal(r.changes[0].after, 'one\n');
  await assert.rejects(stat(root), { code: 'ENOENT' });
  await new Plan(root).write('x.txt', 'one\n').apply();
  const r2 = await new Plan(root).write('x.txt', 'two\n').apply({ dryRun: true });
  assert.equal(r2.pending, true); assert.equal(r2.changes[0].action, 'updated');
  assert.equal(await readFile(join(root, 'x.txt'), 'utf8'), 'one\n', 'still the old content');
  const d = unifiedDiff('x.txt', r2.changes[0].before, r2.changes[0].after);
  assert.match(d, /^--- a\/x\.txt\n\+\+\+ b\/x\.txt\n@@ -1,1 \+1,1 @@\n-one\n\+two\n$/);
  assert.equal(unifiedDiff('x', 'same\n', 'same\n'), '');
});

test('NOTHING IS WRITTEN OUTSIDE THE TARGET: escapes are refused before anything is touched', async () => {
  const base = await mkTmp('esc'); const root = join(base, 'site');
  for (const bad of ['../outside.txt', '/etc/ohana-test', 'a/../../outside.txt', 'a\\..\\x']) assert.throws(() => new Plan(root).write(bad, 'x'), PathError, bad);
  await assert.rejects(stat(join(base, 'outside.txt')), { code: 'ENOENT' });
});

test('NO WRITING THROUGH SYMLINKS (a linked folder, or a linked file)', async () => {
  const base = await mkTmp('sym'); const root = join(base, 'site'); const outside = join(base, 'outside');
  await mkdir(root, { recursive: true }); await mkdir(outside, { recursive: true });
  await symlink(outside, join(root, 'linked'));
  await assert.rejects(new Plan(root).write('linked/pwn.txt', 'x').apply(), (e) => e instanceof PathError && e.code === 'symlink');
  await assert.rejects(stat(join(outside, 'pwn.txt')), { code: 'ENOENT' });
  await writeFile(join(outside, 'target.txt'), 'precious');
  await symlink(join(outside, 'target.txt'), join(root, 'file-link.txt'));
  await assert.rejects(new Plan(root).write('file-link.txt', 'x').apply(), (e) => e instanceof PathError);
  assert.equal(await readFile(join(outside, 'target.txt'), 'utf8'), 'precious');
  await assert.rejects(new Plan(root).remove('linked/target.txt').apply(), PathError);
});

test('remove deletes, and a removal of nothing is "absent"; copy never loads media into memory', async () => {
  const root = await mkTmp('rm');
  await new Plan(root).write('m/a.bin', Buffer.from('abc')).apply();
  const r = await new Plan(root).remove('m/a.bin').remove('m/none.bin').apply();
  assert.deepEqual(r.removed, ['m/a.bin']); assert.equal(r.changes.find((c) => c.path === 'm/none.bin').action, 'absent');
  const big = join(await mkTmp('big'), 'big.bin'); await writeFile(big, Buffer.alloc(3 * 1024 * 1024, 7));
  await new Plan(root).copy('m/big.bin', big).apply();
  assert.deepEqual(await hashFile(join(root, 'm/big.bin')), await hashFile(big));
  assert.equal((await new Plan(root).copy('m/big.bin', big).apply()).pending, false);
});

test('two different operations on one file are a plan conflict; set() replaces a planned write', () => {
  const p = new Plan('/tmp/x'); p.write('a.txt', '1');
  assert.doesNotThrow(() => p.write('a.txt', '1'));
  assert.throws(() => p.write('a.txt', '2'), /plan conflict/);
  assert.throws(() => p.remove('a.txt'), /plan conflict/);
  assert.doesNotThrow(() => p.set('a.txt', '2'));
  assert.equal(p.items.get('a.txt').data.toString(), '2');
});

test('plan.readText sees pending writes before the disk', async () => {
  const root = await mkTmp('peek'); await writeFile(join(root, 'f.txt'), 'disk');
  const p = new Plan(root);
  assert.equal(await p.readText('f.txt'), 'disk'); assert.equal(await p.readText('none.txt'), null);
  p.write('f.txt', 'pending'); assert.equal(await p.readText('f.txt'), 'pending');
  const q = new Plan(root).remove('f.txt'); assert.equal(await q.readText('f.txt'), null);
});

test('marker blocks: replace in place, refuse duplicates and unbalanced pairs (fail closed)', () => {
  const html = `<head>\n${markerBlock('data', 'old')}\n</head>`;
  const r = replaceMarkerBlock(html, 'data', 'new <b>1</b>');
  assert.equal(r.found, true); assert.match(r.text, /<!-- ohana:data:start v0\.1 -->\nnew <b>1<\/b>\n<!-- ohana:data:end -->/);
  assert.equal(replaceMarkerBlock(r.text, 'data', 'new <b>1</b>').text, r.text, 'idempotent');
  assert.equal(readMarkerBlock(r.text, 'data'), 'new <b>1</b>');
  assert.equal(replaceMarkerBlock('<p>no markers</p>', 'data', 'x').found, false);
  const dupe = html + '\n' + markerBlock('data', 'again');
  assert.throws(() => replaceMarkerBlock(dupe, 'data', 'x'), MarkerError);
  assert.throws(() => replaceMarkerBlock('<!-- ohana:data:start v0.1 -->\nno end', 'data', 'x'), MarkerError);
  assert.throws(() => replaceMarkerBlock('<!-- ohana:data:end -->', 'data', 'x'), MarkerError);
  assert.deepEqual(countMarkers(dupe, 'data'), { starts: 2, ends: 2 });
  assert.throws(() => markerBlock('Bad Name!', 'x'), MarkerError);
  const hash = replaceMarkerBlock('keep\n# ohana:g:start v0.1\nold\n# ohana:g:end\nmine\n', 'g', 'x/\ny/', 'hash');
  assert.equal(hash.text, 'keep\n# ohana:g:start v0.1\nx/\ny/\n# ohana:g:end\nmine\n');
});

test('walk skips dot-folders and symlinks; treeHash changes when a byte changes', async () => {
  const root = await mkTmp('walk');
  await new Plan(root).write('a.txt', '1').write('d/b.txt', '2').write('.hidden/c.txt', '3').write('.dot', '4').apply();
  assert.deepEqual(await walk(root), ['a.txt', 'd/b.txt']);
  assert.deepEqual(await walk(root, { includeDot: true }), ['.dot', '.hidden/c.txt', 'a.txt', 'd/b.txt']);
  const h = await treeHash(root); await writeFile(join(root, 'a.txt'), '9'); assert.notEqual(await treeHash(root), h);
  assert.equal(sha256Hex('abc'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
});
