// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// Storage adapter conformance: mem · fs · counting. Same suite for every adapter; path escapes are refused.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { lstat, mkdir, readFile, readdir, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createMemStorage } from '../src/adapters/storage-mem.mjs';
import { createFsStorage } from '../src/adapters/storage-fs.mjs';
import { createCountingStorage } from '../src/adapters/storage-counting.mjs';
import { validateStoragePath } from '../src/adapters/path.mjs';
import { cleanupAfterAll, makeTmp } from './helpers/tmp.mjs';

cleanupAfterAll();

const BAD_PATHS = [
  '../x', 'a/../../x', '/etc/passwd', 'a//b', 'a/./b', '', 'a\\b', 'a/..', '..', '.', 'a/\u0000b', 'a/b\nc', 'a/ b', 'a/b?', 'a/*', 'x'.repeat(201),
  'capsules/../../escape', './x', 'a/b/', '%2e%2e/x',
];

const factories = {
  mem: async () => createMemStorage(),
  fs: async () => createFsStorage({ root: join(await makeTmp('storage-fs-'), 'root') }),
  counting: async () => createCountingStorage(createMemStorage()),
};

for (const [kind, make] of Object.entries(factories)) {
  describe(`storage adapter: ${kind}`, () => {
    test('put/get/has/list/uri round trip; copies are independent of the caller buffer', async () => {
      const s = await make();
      const data = Buffer.from('hello capsule');
      await s.put('capsules/abc/1-def/capsule.json', data);
      data[0] = 0x58; // mutate the caller's buffer afterwards
      const got = await s.get('capsules/abc/1-def/capsule.json');
      assert.equal(got.toString(), 'hello capsule');
      got[0] = 0x59; // mutate what we received
      assert.equal((await s.get('capsules/abc/1-def/capsule.json')).toString(), 'hello capsule');
      assert.equal(await s.has('capsules/abc/1-def/capsule.json'), true);
      assert.equal(await s.has('capsules/abc/1-def/nope'), false);
      assert.equal(await s.get('capsules/abc/1-def/nope'), null);
      await s.put('capsules/abc/1-def/chunks/aa.chunk', Buffer.from('c'));
      await s.put('capsules/zzz/2-x/capsule.json', Buffer.from('z'));
      assert.deepEqual(await s.list('capsules/abc'), ['capsules/abc/1-def/capsule.json', 'capsules/abc/1-def/chunks/aa.chunk']);
      assert.deepEqual(await s.list('capsules/abc/'), ['capsules/abc/1-def/capsule.json', 'capsules/abc/1-def/chunks/aa.chunk']);
      assert.equal((await s.list('')).length, 3);
      assert.deepEqual(await s.list('capsules/ab'), [], 'a prefix matches whole directory names only');
      assert.deepEqual(await s.list('nothing/here'), []);
      const uri = s.uri('capsules/abc/1-def/capsule.json');
      assert.match(uri, /^[a-z]+:/);
      assert.ok(!uri.includes('/workspace'), 'uri is opaque: no host path');
      assert.ok(!uri.includes('/tmp'), 'uri is opaque: no host path');
    });

    test('overwrite replaces atomically; adapters expose no delete()', async () => {
      const s = await make();
      await s.put('a/b', Buffer.from('one'));
      await s.put('a/b', Buffer.from('two'));
      assert.equal((await s.get('a/b')).toString(), 'two');
      assert.equal(s.delete, undefined);
      assert.equal(s.remove, undefined);
      assert.equal(s.unlink, undefined);
    });

    test('rejects strings and non-bytes', async () => {
      const s = await make();
      await assert.rejects(() => s.put('a/b', 'text'), { code: 'bad_bytes' });
      await assert.rejects(() => s.put('a/b', { length: 3 }), { code: 'bad_bytes' });
    });

    for (const bad of BAD_PATHS) {
      test(`refuses path escape / junk: ${JSON.stringify(bad).slice(0, 40)}`, async () => {
        const s = await make();
        await assert.rejects(() => s.put(bad, Buffer.from('x')), { code: 'path_escape' });
        await assert.rejects(() => s.get(bad), { code: 'path_escape' });
        await assert.rejects(() => s.has(bad), { code: 'path_escape' });
      });
    }
  });
}

describe('fs adapter specifics', () => {
  test('atomic write leaves no temp files and files are 0600 in 0700 dirs', async () => {
    const root = join(await makeTmp('storage-fs-'), 'root');
    const s = createFsStorage({ root });
    await s.put('capsules/x/1-y/capsule.json', Buffer.from('{}'));
    const files = [];
    const walk = async (d) => { for (const e of await readdir(d, { withFileTypes: true })) { const p = join(d, e.name); e.isDirectory() ? await walk(p) : files.push(p); } };
    await walk(root);
    assert.equal(files.length, 1);
    assert.ok(!files.some((f) => f.includes('.tmp-')));
    assert.equal((await lstat(files[0])).mode & 0o777, 0o600);
    assert.equal((await lstat(join(root, 'capsules'))).mode & 0o777, 0o700);
  });

  test('a symlinked directory or file inside the root is never followed (put, get, has, list)', async () => {
    const tmp = await makeTmp('storage-fs-');
    const root = join(tmp, 'root');
    const outside = join(tmp, 'outside');
    await mkdir(root, { recursive: true });
    await mkdir(outside, { recursive: true });
    await writeFile(join(outside, 'secret.txt'), 'outside data');
    await symlink(outside, join(root, 'evil-dir'));
    await symlink(join(outside, 'secret.txt'), join(root, 'evil-file'));
    const s = createFsStorage({ root });
    await assert.rejects(() => s.put('evil-dir/new.txt', Buffer.from('x')), { code: 'path_escape' });
    await assert.rejects(() => s.get('evil-dir/secret.txt'), { code: 'path_escape' });
    await assert.rejects(() => s.get('evil-file'), { code: 'path_escape' });
    await assert.rejects(() => s.put('evil-file', Buffer.from('x')), { code: 'path_escape' });
    await assert.rejects(() => s.list('evil-dir'), { code: 'path_escape' });
    assert.deepEqual(await s.list(''), [], 'symlinks are skipped when listing');
    assert.equal(await readFile(join(outside, 'secret.txt'), 'utf8'), 'outside data', 'outside file untouched');
    assert.deepEqual(await readdir(outside), ['secret.txt'], 'nothing was written outside the root');
  });

  test('refuses a relative or missing root at construction', () => {
    assert.throws(() => createFsStorage({ root: 'relative/path' }), { code: 'bad_adapter' });
    assert.throws(() => createFsStorage({}), { code: 'bad_adapter' });
  });

  test('a half-written temp file is never listed or read as the object', async () => {
    const root = join(await makeTmp('storage-fs-'), 'root');
    const s = createFsStorage({ root });
    await s.put('d/real', Buffer.from('real'));
    await writeFile(join(root, 'd', 'real.tmp-123-deadbeef'), 'partial');
    assert.deepEqual(await s.list('d'), ['d/real']);
    assert.equal((await s.get('d/real')).toString(), 'real');
  });
});

describe('counting adapter', () => {
  test('records every get (misses too) and nothing else leaks into gets()', async () => {
    const c = createCountingStorage(createMemStorage());
    await c.put('a/1', Buffer.from('1'));
    await c.put('a/2', Buffer.from('2'));
    c.reset();
    await c.get('a/1');
    await c.get('a/missing');
    await c.has('a/2');
    await c.list('a');
    assert.deepEqual(c.gets(), ['a/1', 'a/missing']);
    assert.equal(c.count('has'), 1);
    assert.equal(c.count('list'), 1);
    assert.deepEqual([...c.getSet()].sort(), ['a/1', 'a/missing']);
    c.reset();
    assert.deepEqual(c.gets(), []);
  });

  test('wraps only real storage adapters', () => {
    assert.throws(() => createCountingStorage({ name: 'x' }), { code: 'bad_adapter' });
  });
});

test('validateStoragePath accepts the capsule object layout', () => {
  assert.equal(validateStoragePath('capsules/AbC-_dEf0123456789xyz/3-' + 'a'.repeat(64) + '/chunks/' + 'b'.repeat(64) + '.chunk').split('/').length, 5);
});
