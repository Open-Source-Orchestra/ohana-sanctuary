// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// RES-1, deterministically: the safefs test seam fires at the EXACT instants a hostile writer would strike (after the listing, before the
// child is opened, before an unlink) and swaps a directory for a symlink to a precious folder right there. Whatever the timing, the outcome is the
// same: links are unlinked or refused, never followed; the precious folder is untouched.
import { test, describe, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { copyTree, listTree, readFileSafe, reclaimSandbox, removeTree, writeFileSafe } from '../src/sandbox.mjs';
import { seam } from '../src/safefs.mjs';
import { cleanupAfterAll, makeTmp } from './helpers/tmp.mjs';

cleanupAfterAll();
afterEach(() => { seam.afterList = null; seam.beforeOpenChild = null; seam.beforeUnlink = null; });

const swapForLink = (path, out) => { renameSync(path, `${path}.moved`); symlinkSync(out, path); };
async function scene() {
  const base = await makeTmp('seam-');
  const D = join(base, 'tree');
  const out = join(base, 'outside');
  mkdirSync(join(D, 'sub', 'deeper'), { recursive: true });
  writeFileSync(join(D, 'a.txt'), 'inside-a');
  writeFileSync(join(D, 'sub', 'b.txt'), 'inside-b');
  writeFileSync(join(D, 'sub', 'deeper', 'c.txt'), 'inside-c');
  mkdirSync(out, { recursive: true });
  for (let i = 0; i < 3; i++) writeFileSync(join(out, `precious-${i}.txt`), 'OUTSIDE-SECRET');
  return { base, D, out };
}
const preciousIntact = (out) => readdirSync(out).filter((n) => n.startsWith('precious-')).length === 3 && readFileSync(join(out, 'precious-0.txt'), 'utf8') === 'OUTSIDE-SECRET';
const named = (name) => (n) => Buffer.from(n).toString() === name;

describe('removeTree at the instants of the race', () => {
  test('the directory is swapped for a link AFTER it was listed as a directory, BEFORE it is opened', async () => {
    const { D, out } = await scene();
    let fired = 0;
    seam.beforeOpenChild = async (_p, name) => { if (named('sub')(name) && !fired++) swapForLink(join(D, 'sub'), out); };
    await removeTree(D);
    assert.equal(fired, 1, 'the swap really happened');
    assert.ok(preciousIntact(out), 'the precious folder is untouched');
    assert.equal(existsSync(D), false);
    assert.ok(existsSync(join(D, '..', 'outside', 'precious-0.txt')));
  });

  test('swapped right after the listing of its parent', async () => {
    const { D, out } = await scene();
    let fired = 0;
    seam.afterList = async (_dh, entries) => { if (entries.some((e) => named('sub')(e.name)) && !fired++) swapForLink(join(D, 'sub'), out); };
    await removeTree(D);
    assert.equal(fired, 1);
    assert.ok(preciousIntact(out));
    assert.equal(existsSync(D), false);
  });

  test('a nested directory swapped for a link (two levels down)', async () => {
    const { D, out } = await scene();
    let fired = 0;
    seam.beforeOpenChild = async (_p, name) => { if (named('deeper')(name) && !fired++) swapForLink(join(D, 'sub', 'deeper'), out); };
    await removeTree(D);
    assert.equal(fired, 1);
    assert.ok(preciousIntact(out));
    assert.equal(existsSync(D), false);
  });

  test('the ROOT of the removal is swapped for a link at the last instant: only the link goes', async () => {
    const { D, out } = await scene();
    let fired = 0;
    seam.beforeOpenChild = async (_p, name) => { if (named('tree')(name) && !fired++) swapForLink(D, out); };
    await removeTree(D);
    assert.equal(fired, 1);
    assert.ok(preciousIntact(out), 'the folder the link pointed to is untouched');
    assert.equal(existsSync(D), false, 'the link itself is gone');
  });

  test('a file swapped for a directory right before its unlink is emptied on the next pass; a file swapped for a link loses only the link', async () => {
    const { D, out } = await scene();
    let n = 0;
    seam.beforeUnlink = async (_dh, name) => {
      if (named('a.txt')(name) && n++ === 0) { rmSync(join(D, 'a.txt')); mkdirSync(join(D, 'a.txt')); writeFileSync(join(D, 'a.txt', 'x'), 'late'); }
      if (named('b.txt')(name) && n++ === 1) { rmSync(join(D, 'sub', 'b.txt')); symlinkSync(join(out, 'precious-0.txt'), join(D, 'sub', 'b.txt')); }
    };
    await removeTree(D);
    assert.ok(preciousIntact(out));
    assert.equal(existsSync(D), false);
  });

  test('names that are not valid UTF-8, start with a dash, or hold a newline are removed too (a hostile runtime cannot make cleanup fail)', async () => {
    const { D } = await scene();
    const weird = [Buffer.from([0x66, 0xff, 0xfe, 0x67]), Buffer.from('-rf'), Buffer.from('line\nbreak'), Buffer.from('.hidden'), Buffer.from('sp ace')];
    for (const n of weird) writeFileSync(Buffer.concat([Buffer.from(`${D}/`), n]), 'x');
    mkdirSync(Buffer.concat([Buffer.from(`${D}/`), Buffer.from([0xc3, 0x28])]));
    const r = await removeTree(D);
    assert.equal(existsSync(D), false);
    assert.ok(r.files >= 8);
  });

  test('a path that is a link or a plain file: only that entry is removed; a missing path is not an error', async () => {
    const { base, out } = await scene();
    symlinkSync(out, join(base, 'lnk'));
    writeFileSync(join(base, 'plain'), 'x');
    assert.deepEqual(await removeTree(join(base, 'lnk')), { bytes: 0, files: 0 });
    assert.deepEqual(await removeTree(join(base, 'plain')), { bytes: 1, files: 1 });
    assert.deepEqual(await removeTree(join(base, 'never-existed')), { bytes: 0, files: 0 });
    assert.ok(preciousIntact(out));
  });

  test('a deep tree (300 levels) is removed without a stack or path-length problem', async () => {
    const { base } = await scene();
    let p = join(base, 'deep');
    mkdirSync(p);
    const parts = [];
    for (let i = 0; i < 300; i++) parts.push('d');
    // build it relative, one level at a time (the absolute path would exceed PATH_MAX)
    const { openDir, openDirAt } = await import('../src/safefs.mjs');
    let dh = await openDir(p);
    for (let i = 0; i < 300; i++) { const { mkdir } = await import('node:fs/promises'); await mkdir(dh.at('d')); const next = await openDirAt(dh, 'd'); await dh.close(); dh = next; }
    writeFileSync(dh.at('leaf'), 'x');
    await dh.close();
    const r = await removeTree(p);
    assert.equal(existsSync(p), false);
    assert.equal(r.files, 1);
  });
});

describe('reads, copies and writes at the instants of the race', () => {
  test('copyTree: the sub directory is swapped for a link after the listing — the copy refuses and carries not one byte of the outside folder', async () => {
    const { base, D, out } = await scene();
    const dest = join(base, 'dest');
    mkdirSync(dest);
    let fired = 0;
    seam.afterList = async (_dh, entries) => { if (entries.some((e) => named('sub')(e.name)) && !fired++) swapForLink(join(D, 'sub'), out); };
    await assert.rejects(() => copyTree(D, dest), { code: 'path_escape' });
    assert.equal(fired, 1);
    const files = [];
    const walk = (d) => { for (const e of readdirSync(d, { withFileTypes: true })) { const q = join(d, e.name); if (e.isDirectory()) walk(q); else files.push(readFileSync(q, 'utf8')); } };
    walk(dest);
    assert.ok(!files.some((t) => t.includes('OUTSIDE-SECRET')));
  });

  test('listTree: same swap — it refuses instead of listing the outside folder as part of the sandbox', async () => {
    const { D, out } = await scene();
    let fired = 0;
    seam.beforeOpenChild = async (_p, name) => { if (named('sub')(name) && !fired++) swapForLink(join(D, 'sub'), out); };
    await assert.rejects(() => listTree(D), { code: 'path_escape' });
    assert.equal(fired, 1);
  });

  test('readFileSafe: a path component swapped for a link before it is opened — nothing outside is read', async () => {
    const { D, out } = await scene();
    mkdirSync(join(D, 'core'));
    writeFileSync(join(D, 'core', 'SOUL.md'), 'inside soul');
    writeFileSync(join(out, 'SOUL.md'), 'OUTSIDE-SECRET soul');
    seam.beforeOpenChild = async (_p, name) => { if (named('core')(name)) swapForLink(join(D, 'core'), out); };
    await assert.rejects(() => readFileSafe(D, 'core/SOUL.md'), { code: 'path_escape' });
  });

  test('writeFileSafe: a parent swapped for a link before it is opened — nothing is written outside', async () => {
    const { D, out } = await scene();
    mkdirSync(join(D, 'memory'));
    seam.beforeOpenChild = async (_p, name) => { if (named('memory')(name)) swapForLink(join(D, 'memory'), out); };
    await assert.rejects(() => writeFileSafe(D, 'memory/learned/x.md', 'planted'), { code: 'path_escape' });
    assert.deepEqual(readdirSync(out).sort(), ['precious-0.txt', 'precious-1.txt', 'precious-2.txt']);
  });

  test('reclaimSandbox: the agent folder swapped for a link just before the parent chain is opened — refused, nothing renamed or deleted', async () => {
    const { base, out } = await scene();
    const root = join(base, 'sandboxes');
    mkdirSync(join(root, 'aria', 'g0001'), { recursive: true });
    writeFileSync(join(root, 'aria', 'g0001', 'f'), 'x');
    mkdirSync(join(out, 'g0001'));
    writeFileSync(join(out, 'g0001', 'keep.txt'), 'OUTSIDE-SECRET');
    let fired = 0;
    seam.beforeOpenChild = async (_p, name) => { if (named('aria')(name) && !fired++) swapForLink(join(root, 'aria'), out); };
    await assert.rejects(() => reclaimSandbox({ root, dir: join(root, 'aria', 'g0001') }), { code: 'path_escape' });
    assert.equal(fired, 1);
    assert.equal(readFileSync(join(out, 'g0001', 'keep.txt'), 'utf8'), 'OUTSIDE-SECRET');
    assert.deepEqual(readdirSync(root).filter((n) => n.startsWith('.reclaim-')), [], 'no grave was made');
  });

  test('a symlinked sandbox ROOT and a symlinked source root are refused outright', async () => {
    const { base, D, out } = await scene();
    symlinkSync(D, join(base, 'rootlink'));
    await assert.rejects(() => listTree(join(base, 'rootlink')), { code: 'path_escape' });
    await assert.rejects(() => reclaimSandbox({ root: join(base, 'rootlink'), dir: join(base, 'rootlink', 'sub') }), { code: 'path_escape' });
    assert.ok(preciousIntact(out));
  });
});
