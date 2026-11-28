// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// Hardening wave RES-4 (law L5, "at least two verified copies before the only plaintext goes"):
//   · `min_copies: 1` was accepted and a reclaim then deleted the sandbox with ONE verified copy;
//   · two storage adapters that are the same directory (a symlink, a nested root) counted as two copies.
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, renameSync, rmSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { closeWorld, makeWorld } from './helpers/world.mjs';
import { makeTmp, cleanupAfterAll } from './helpers/tmp.mjs';
import { createFsStorage } from '../src/index.mjs';

cleanupAfterAll();
const worlds = [];
const world = async (o = {}) => { const w = await makeWorld({ plainKeys: true, ...o }); worlds.push(w); return w; };
after(async () => { for (const w of worlds) await closeWorld(w); });
const APPROVE = { scope: 'sandbox' };
const agentRoot = (w) => join(w.sandboxRoot, 'aria');

describe('RES-4 · a reclaim needs at least TWO verified copies, whatever min_copies says', () => {
  test('min_copies 1 and one storage place: the agent may rest, but the approved reclaim is refused and the sandbox stays (PAʻA reclaim.mjs case 1)', async () => {
    const w = await world({ copies: 1, policy: { rest: { min_copies: 1 } } });
    const r = await w.reserve.rest('aria', { approveReclaim: APPROVE });
    assert.equal(r.type, 'rested', 'resting without reclaim is allowed with one copy');
    assert.equal(r.reclaim, null, 'but nothing was reclaimed');
    assert.equal(r.detail.reclaim_refused, 'copies_insufficient', 'and the receipt says why');
    assert.equal(existsSync(agentRoot(w)), true, 'the only plaintext is still on disk');
    assert.equal(r.copies.filter((c) => c.ok).length, 1);
  });

  test('the same law holds for the owner verb reclaim(): one verified copy → reclaim_refused, nothing deleted', async () => {
    const w = await world({ copies: 1, policy: { rest: { min_copies: 1 } } });
    await w.reserve.rest('aria');
    assert.equal(existsSync(agentRoot(w)), true, 'a rest without approval leaves the sandbox');
    const err = await w.reserve.reclaim('aria', { approval: APPROVE }).then(() => null, (e) => e);
    assert.equal(err?.code, 'reclaim_refused');
    assert.ok(err.details?.reasons?.includes('copies_insufficient'), 'reason named');
    assert.equal(existsSync(agentRoot(w)), true);
  });

  test('with two independent places the reclaim still happens (the law is a floor, not a ban)', async () => {
    const w = await world({ policy: { rest: { min_copies: 1 } } });
    const r = await w.reserve.rest('aria', { approveReclaim: APPROVE });
    assert.equal(r.type, 'rested');
    assert.ok(r.reclaim && r.reclaim.bytes > 0);
    assert.equal(existsSync(agentRoot(w)), false);
  });
});

describe('RES-4 · two copies must be two PLACES', () => {
  const aliasOf = (base) => {
    const a = join(base, 'copy-a');
    mkdirSync(a, { recursive: true });
    const link = join(base, 'copy-b-link');
    symlinkSync(a, link);
    return [a, link];
  };

  test('two roots that are one directory (the second is a symlink to the first) are refused at start (PAʻA reclaim.mjs case 2)', async () => {
    const base = await makeTmp('res4-alias-');
    const [a, b] = aliasOf(base);
    await assert.rejects(() => world({ storageOverride: () => [createFsStorage({ root: a }), createFsStorage({ root: b })] }), { code: 'bad_config' });
  });

  test('a root nested inside another root is refused (they die together)', async () => {
    const base = await makeTmp('res4-nest-');
    await assert.rejects(() => world({ storageOverride: () => [createFsStorage({ root: join(base, 'n') }), createFsStorage({ root: join(base, 'n', 'inner') })] }), { code: 'bad_config' });
  });

  test('a storage root that overlaps the sandboxes is refused (a reclaim would delete the "copy")', async () => {
    // the world's own sandbox root is <dir>/sanctuary/sandboxes; the default first copy is <dir>/copies/copy-a
    await assert.rejects(() => world({ storageOverride: (s) => [s[0], createFsStorage({ root: join(s[0]._root, '..', '..', 'sanctuary', 'sandboxes', 'copy') })] }), { code: 'bad_config' });
    await assert.rejects(() => world({ storageOverride: (s) => [s[0], createFsStorage({ root: join(s[0]._root, '..', '..', 'sanctuary') })] }), { code: 'bad_config' }, 'a root that CONTAINS the sandboxes too');
  });

  test('siblings with a common name prefix are NOT nested (…/copy-a vs …/copy-ab)', async () => {
    const base = await makeTmp('res4-prefix-');
    const w = await world({ storageOverride: () => [createFsStorage({ root: join(base, 'copy-a') }), createFsStorage({ root: join(base, 'copy-ab') })] });
    assert.equal((await w.reserve.rest('aria')).type, 'rested');
  });

  test('a root swapped for a link to the other root AFTER start does not count twice: the rest fails closed, nothing is reclaimed, the agent keeps serving', async () => {
    const w = await world();
    const [a, b] = w.storageRoots;
    mkdirSync(a, { recursive: true });
    rmSync(b, { recursive: true, force: true });
    symlinkSync(a, b);
    const r = await w.reserve.rest('aria', { approveReclaim: APPROVE });
    assert.equal(r.type, 'rest_failed', 'two adapters on one directory are ONE verified copy < min_copies 2');
    assert.ok(r.detail.reasons.includes('copies_insufficient'));
    assert.equal(r.reclaim ?? null, null);
    assert.equal(existsSync(agentRoot(w)), true, 'the sandbox is untouched');
    assert.equal(w.reserve.state('aria'), 'active');
  });

  test('the key-free drill counts places too: a swapped root cannot make one copy look like two', async () => {
    const w = await world();
    await w.reserve.rest('aria');
    const [a, b] = w.storageRoots;
    renameSync(b, `${b}.real`);
    symlinkSync(a, b);
    const d = await w.reserve.drill('aria', { kind: 'ciphertext' });
    assert.equal(d.drill.ok, false);
    assert.ok(d.detail.reasons.includes('copies_insufficient'), JSON.stringify(d.detail));
  });

  test('place(): identity is the real directory (device:inode), a link to it is the same place, a missing root is told by its real path, nesting is seen', async () => {
    const { sharesPlace, placeOf } = await import('../src/places.mjs'); // (imported here so the file still loads — and the other tests still run — against the old code)
    const base = await makeTmp('res4-place-');
    const [a, link] = aliasOf(base);
    const pa = await placeOf(createFsStorage({ root: a }));
    const pl = await placeOf(createFsStorage({ root: link }));
    assert.equal(pa.id, pl.id);
    assert.match(pa.id, /^fs:\d+:\d+$/);
    const missing = await placeOf(createFsStorage({ root: join(base, 'not-yet', 'x') }));
    assert.equal(missing.id, `fs-path:${missing.path}`);
    assert.equal(sharesPlace(pa, await placeOf(createFsStorage({ root: join(a, 'inner') }))), true, 'inside → same failure domain');
    assert.equal(sharesPlace(pa, await placeOf(createFsStorage({ root: join(base, 'copy-ab') }))), false, 'name prefix is not nesting');
    const viaLink = await placeOf(createFsStorage({ root: join(link, 'inner') }));
    assert.equal(sharesPlace(pa, viaLink), true, 'a path through a link to the root is inside the root');
  });
});
