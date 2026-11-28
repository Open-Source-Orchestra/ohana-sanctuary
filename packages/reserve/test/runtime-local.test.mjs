// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// Runtime adapter `local` and the sandbox guards: provisioning, handles, handoff, and the ONLY deletion path (reclaim).
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { lstat, mkdir, readFile, readdir, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createLocalRuntime } from '../src/index.mjs';
import { scanForSecrets } from '../src/capsule-bridge.mjs';
import { assertInside, copyTree, listTree, reclaimSandbox, removeTree } from '../src/sandbox.mjs';
import { makeBench } from './helpers/bench.mjs';
import { cleanupAfterAll, makeTmp } from './helpers/tmp.mjs';

cleanupAfterAll();
const APPROVAL = { approved_by: 'owner', scope: 'synthetic-sandbox', slug: 'aria' };

describe('provision / start / health / stop', () => {
  test('provision creates a clean directory inside the root and refuses anything else', async () => {
    const root = await makeTmp('rt-');
    const rt = createLocalRuntime({ sandboxRoot: join(root, 'sb'), scan: scanForSecrets });
    const ok = join(root, 'sb', 'aria', 'g0001');
    await rt.provision({ slug: 'aria', dir: ok });
    assert.equal((await lstat(ok)).mode & 0o777, 0o700);
    await writeFile(join(ok, 'file'), 'x');
    await assert.rejects(() => rt.provision({ slug: 'aria', dir: ok }), { code: 'sandbox_occupied' }, 'a wake restores into a CLEAN directory');
    await assert.rejects(() => rt.provision({ slug: 'x', dir: join(root, 'elsewhere') }), { code: 'path_escape' });
    await assert.rejects(() => rt.provision({ slug: 'x', dir: join(root, 'sb', '..', 'elsewhere') }), { code: 'path_escape' });
    await assert.rejects(() => rt.provision({ slug: 'x', dir: join(root, 'sb') }), { code: 'path_escape' }, 'the root itself is not a sandbox');
  });

  test('an agent without a SOUL does not start; a stopped handle is stale', async () => {
    const b = await makeBench();
    const empty = join(b.sandboxRoot, 'pip', 'g0001');
    await b.rt.provision({ slug: 'pip', dir: empty });
    await assert.rejects(() => b.rt.start({ slug: 'pip', dir: empty, hydrate: 'core', agent: {} }), { code: 'no_soul' });
    assert.equal((await b.rt.health(b.handle)).ok, true);
    await b.rt.stop(b.handle);
    assert.equal((await b.rt.health(b.handle)).ok, false);
    await assert.rejects(() => b.rt.ask(b.handle, { text: 'hi' }), { code: 'stale_handle' });
  });

  test('handles never show the sandbox path when logged or serialised', async () => {
    const b = await makeBench();
    assert.ok(!JSON.stringify(b.handle).includes(b.root));
    assert.ok(!Object.keys(b.handle).includes('dir'));
  });

  test('health goes red when the identity file disappears', async () => {
    const b = await makeBench();
    await removeTree(join(b.dir, 'core'));
    assert.equal((await b.rt.health(b.handle)).ok, false);
  });
});

describe('handoff of open tasks', () => {
  const inProgress = JSON.stringify({ id: 'half', title: 'Half done', status: 'in_progress' });
  test('by default the runtime offers no handoff (the Reserve will refuse a rest with tasks open)', async () => {
    const b = await makeBench();
    assert.equal(b.rt.handoff, undefined);
  });
  test('with autoHandoff the runtime writes a handoff note into the task file and nothing else', async () => {
    const b = await makeBench({ runtimeOptions: { autoHandoff: true } });
    await writeFile(join(b.dir, 'tasks', 'half.json'), inProgress);
    const before = await listTree(b.dir);
    const r = await b.rt.handoff(b.handle);
    assert.equal(r.written, 1);
    const t = JSON.parse(await b.read('tasks/half.json'));
    assert.equal(t.status, 'in_progress');
    assert.match(t.handoff, /resume on the next wake/);
    const changed = (await listTree(b.dir)).filter((f) => !before.some((o) => o.path === f.path && o.sha256 === f.sha256)).map((f) => f.path);
    assert.deepEqual(changed, ['tasks/half.json']);
    assert.equal((await b.rt.handoff(b.handle)).written, 0, 'idempotent');
  });
});

describe('reclaim: the only deletion — needs approval, stays inside the sandbox root', () => {
  const setup = async () => {
    const b = await makeBench();
    const outside = join(b.root, 'outside');
    await mkdir(outside, { recursive: true });
    await writeFile(join(outside, 'canary.txt'), 'precious');
    await mkdir(join(outside, 'dir'), { recursive: true });
    await writeFile(join(outside, 'dir', 'inner.txt'), 'precious too');
    return { b, outside, agentRoot: join(b.sandboxRoot, 'aria') };
  };
  const canary = async (outside) => [await readFile(join(outside, 'canary.txt'), 'utf8'), await readFile(join(outside, 'dir', 'inner.txt'), 'utf8')];

  test('refused without an approval object; refused with a forged approver', async () => {
    const { b, agentRoot } = await setup();
    await assert.rejects(() => b.rt.reclaim({ slug: 'aria', dir: agentRoot }), { code: 'reclaim_not_approved' });
    await assert.rejects(() => b.rt.reclaim({ slug: 'aria', dir: agentRoot, approval: { approved_by: 'policy', scope: 'sandbox' } }), { code: 'reclaim_not_approved' });
    await assert.rejects(() => b.rt.reclaim({ slug: 'aria', dir: agentRoot, approval: { approved_by: 'ai' } }), { code: 'reclaim_not_approved' });
    assert.ok((await readdir(agentRoot)).length > 0, 'nothing was deleted');
  });

  test('with an approval it deletes exactly the agent\'s sandbox and reports the bytes; siblings and the root survive', async () => {
    const { b, outside, agentRoot } = await setup();
    await b.rt.provision({ slug: 'pip', dir: join(b.sandboxRoot, 'pip', 'g0001') });
    await writeFile(join(b.sandboxRoot, 'pip', 'g0001', 'keep.txt'), 'keep');
    const r = await b.rt.reclaim({ slug: 'aria', dir: agentRoot, approval: APPROVAL });
    assert.ok(r.bytes > 500 && r.files >= 9);
    await assert.rejects(() => lstat(agentRoot), { code: 'ENOENT' });
    assert.equal(await readFile(join(b.sandboxRoot, 'pip', 'g0001', 'keep.txt'), 'utf8'), 'keep');
    assert.deepEqual(await canary(outside), ['precious', 'precious too']);
    assert.ok((await readdir(b.sandboxRoot)).every((n) => !n.startsWith('.reclaim-')), 'no leftovers');
  });

  test('path-escape fixtures: `..`, an absolute path elsewhere, the root itself, a sibling prefix — all refused, nothing deleted', async () => {
    const { b, outside } = await setup();
    const attempts = [join(b.sandboxRoot, '..', 'outside'), outside, b.sandboxRoot, `${b.sandboxRoot}-evil`, join(b.sandboxRoot, 'aria', '..', '..', 'outside'), join(b.sandboxRoot, 'aria', '..')];
    for (const dir of attempts) await assert.rejects(() => b.rt.reclaim({ slug: 'aria', dir, approval: APPROVAL }), { code: 'path_escape' }, dir);
    assert.deepEqual(await canary(outside), ['precious', 'precious too']);
    assert.ok((await lstat(join(b.sandboxRoot, 'aria'))).isDirectory());
    await assert.rejects(() => b.rt.reclaim({ slug: 'aria', dir: 'relative/path', approval: APPROVAL }), { code: 'path_escape' });
  });

  test('symlink fixtures: a symlinked agent directory is refused; a symlinked sandbox root is refused; the targets are untouched', async () => {
    const { b, outside } = await setup();
    await symlink(outside, join(b.sandboxRoot, 'linked'));
    await assert.rejects(() => b.rt.reclaim({ slug: 'x', dir: join(b.sandboxRoot, 'linked'), approval: APPROVAL }), { code: 'path_escape' });
    await assert.rejects(() => b.rt.reclaim({ slug: 'x', dir: join(b.sandboxRoot, 'linked', 'dir'), approval: APPROVAL }), { code: 'path_escape' });
    const evilRoot = join(b.root, 'evil-root');
    await symlink(b.sandboxRoot, evilRoot);
    await assert.rejects(() => reclaimSandbox({ root: evilRoot, dir: join(evilRoot, 'aria') }), { code: 'path_escape' });
    assert.deepEqual(await canary(outside), ['precious', 'precious too']);
    assert.ok((await readdir(b.sandboxRoot)).includes('aria'));
  });

  test('a symlink INSIDE the sandbox is unlinked, never followed: the outside target survives', async () => {
    const { b, outside, agentRoot } = await setup();
    await symlink(outside, join(b.dir, 'escape-dir'));
    await symlink(join(outside, 'canary.txt'), join(b.dir, 'escape-file'));
    await b.rt.reclaim({ slug: 'aria', dir: agentRoot, approval: APPROVAL });
    await assert.rejects(() => lstat(agentRoot), { code: 'ENOENT' });
    assert.deepEqual(await canary(outside), ['precious', 'precious too']);
  });

  test('MUTATION CHECK: a naive recursive delete WOULD have followed the symlink — which is why the guard test above is meaningful', async () => {
    const { b, outside } = await setup();
    await symlink(outside, join(b.dir, 'escape-dir'));
    // what a careless implementation does: resolve first, then delete the resolved path
    const resolved = await (await import('node:fs/promises')).realpath(join(b.dir, 'escape-dir'));
    assert.equal(resolved, outside, 'following the link lands in the precious directory');
    await assert.rejects(() => assertInside(b.sandboxRoot, join(b.dir, 'escape-dir', 'dir')), { code: 'path_escape' }, 'the guard refuses that very path');
  });

  test('assertInside: lexical and real-path checks, including a path whose last component does not exist yet', async () => {
    const { b } = await setup();
    assert.equal(await assertInside(b.sandboxRoot, join(b.sandboxRoot, 'new-agent', 'g0001')), join(b.sandboxRoot, 'new-agent', 'g0001'));
    await assert.rejects(() => assertInside(b.sandboxRoot, join(b.sandboxRoot, 'a', '..', '..', 'x')), { code: 'path_escape' });
    await assert.rejects(() => assertInside('relative', '/abs'), { code: 'path_escape' });
  });

  test('copyTree and listTree refuse symlinks and special files instead of reading through them', async () => {
    const { b, outside } = await setup();
    const src = join(b.root, 'src-with-link');
    await mkdir(src, { recursive: true });
    await writeFile(join(src, 'a.txt'), 'a');
    await symlink(join(outside, 'canary.txt'), join(src, 'link.txt'));
    await assert.rejects(() => listTree(src), { code: 'sandbox_symlink' });
    await assert.rejects(() => copyTree(src, join(b.root, 'dest')), { code: 'sandbox_symlink' });
  });
});
