// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// RES-1 (PAʻA, high): check-then-use-by-name. A hostile co-resident writer swaps a directory for a symlink between the moment the Reserve looks
// at it and the moment it opens it; a recursive delete then deletes files OUTSIDE the sandbox (law L5), and a recursive copy reads outside files
// into a snapshot. Every Reserve walk, copy, read, write and removal now goes through directories opened ONCE (O_NOFOLLOW) and addressed by
// descriptor. These tests flip a directory for a link in a tight loop while the real functions run. The harness itself is proven able to fail:
// it catches the pre-hardening algorithm (helpers/legacy-fs.mjs).
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { copyTree, listTree, reclaimSandbox, removeTree } from '../src/sandbox.mjs';
import { cleanupAfterAll, makeTmp } from './helpers/tmp.mjs';
import { countPrecious, fillPrecious, race } from './helpers/race.mjs';
import { legacyRemoveTree } from './helpers/legacy-fs.mjs';

cleanupAfterAll();

// a tree with a sub directory the writer will flip; `out` holds the precious files
const treeScenario = (removeFn) => async (base) => {
  const D = join(base, 'grave');
  const out = join(base, 'outside');
  mkdirSync(join(D, 'sub'), { recursive: true });
  for (let i = 0; i < 20; i++) writeFileSync(join(D, `f${i}`), 'x');
  for (let i = 0; i < 5; i++) writeFileSync(join(D, 'sub', `s${i}`), 'x');
  fillPrecious(out);
  return { target: join(D, 'sub'), out, act: () => removeFn(D), escaped: async () => 5 - countPrecious(out) };
};

describe('RES-1 · removing a tree never follows a swapped-in symlink', () => {
  test('HARNESS SENSITIVITY: the pre-hardening removeTree (check, then re-open by name) is caught deleting outside files', async () => {
    const base = await makeTmp('race-legacy-');
    let r = { escaped: 0 };
    for (let round = 0; round < 4 && r.escaped === 0; round++) r = await race({ base, attempts: 400, budgetMs: 8000, build: treeScenario(legacyRemoveTree) });
    assert.ok(r.escaped > 0, `the race harness must be able to catch the old algorithm (no escape in ${r.attempts} attempts)`);
  });

  test('removeTree: 300 racing attempts, not one outside file deleted', async () => {
    const base = await makeTmp('race-new-');
    const r = await race({ base, attempts: 300, budgetMs: 15000, build: treeScenario(removeTree) });
    assert.equal(r.escaped, 0, `removeTree deleted ${r.escaped} file(s) OUTSIDE the tree (attempt ${r.attempts}, ${r.ms} ms)`);
    assert.ok(r.attempts >= 30, `the race actually ran (${r.attempts} attempts)`);
  });

  test('reclaimSandbox: the agent folder is swapped for a link while the approved reclaim runs — nothing outside is touched', async () => {
    const base = await makeTmp('race-reclaim-');
    const build = async (b) => {
      const root = join(b, 'sandboxes');
      const out = join(b, 'outside');
      mkdirSync(join(root, 'aria', 'g0001', 'core'), { recursive: true });
      for (let i = 0; i < 12; i++) writeFileSync(join(root, 'aria', 'g0001', 'core', `f${i}`), 'x');
      fillPrecious(join(out, 'g0001'));
      return { target: join(root, 'aria'), out, act: () => reclaimSandbox({ root, dir: join(root, 'aria', 'g0001') }), escaped: async () => 5 - countPrecious(join(out, 'g0001')) };
    };
    const r = await race({ base, attempts: 250, budgetMs: 12000, build });
    assert.equal(r.escaped, 0, `reclaim moved or deleted ${r.escaped} outside file(s) (attempt ${r.attempts})`);
  });
});

describe('RES-1 · the read side: copying or listing a tree never reads through a swapped-in symlink', () => {
  test('copyTree: 300 racing attempts, no byte of the outside directory ends up in the copy', async () => {
    const base = await makeTmp('race-copy-');
    const build = async (b) => {
      const D = join(b, 'src');
      const dest = join(b, 'dest');
      const out = join(b, 'outside');
      mkdirSync(join(D, 'sub'), { recursive: true });
      mkdirSync(dest, { recursive: true });
      for (let i = 0; i < 15; i++) writeFileSync(join(D, `f${i}`), 'inside');
      for (let i = 0; i < 5; i++) writeFileSync(join(D, 'sub', `s${i}`), 'inside');
      mkdirSync(out, { recursive: true });
      for (let i = 0; i < 5; i++) writeFileSync(join(out, `leak-${i}.txt`), 'OUTSIDE-SECRET');
      const leaked = () => {
        let n = 0;
        const walk = (d) => { for (const e of readdirSync(d, { withFileTypes: true })) { const p = join(d, e.name); if (e.isDirectory()) walk(p); else if (e.isFile() && readFileSync(p, 'utf8').includes('OUTSIDE-SECRET')) n += 1; } };
        walk(dest);
        return n;
      };
      return { target: join(D, 'sub'), out, act: () => copyTree(D, dest), escaped: async () => leaked() };
    };
    const r = await race({ base, attempts: 300, budgetMs: 15000, build });
    assert.equal(r.escaped, 0, `${r.escaped} outside file(s) were copied into the snapshot (attempt ${r.attempts})`);
  });

  test('listTree: the sha-256 of an outside file never appears in a listing of the sandbox', async () => {
    const base = await makeTmp('race-list-');
    const { createHash } = await import('node:crypto');
    const secretHash = createHash('sha256').update('OUTSIDE-SECRET').digest('hex');
    const build = async (b) => {
      const D = join(b, 'src');
      const out = join(b, 'outside');
      mkdirSync(join(D, 'sub'), { recursive: true });
      for (let i = 0; i < 15; i++) writeFileSync(join(D, `f${i}`), 'inside');
      for (let i = 0; i < 5; i++) writeFileSync(join(D, 'sub', `s${i}`), 'inside');
      mkdirSync(out, { recursive: true });
      for (let i = 0; i < 5; i++) writeFileSync(join(out, `leak-${i}.txt`), 'OUTSIDE-SECRET');
      let seen = 0;
      return { target: join(D, 'sub'), out, act: async () => { const l = await listTree(D); seen += l.filter((x) => x.sha256 === secretHash).length; }, escaped: async () => seen };
    };
    const r = await race({ base, attempts: 300, budgetMs: 15000, build });
    assert.equal(r.escaped, 0, `listTree reported ${r.escaped} outside file(s) as part of the sandbox (attempt ${r.attempts})`);
  });
});
