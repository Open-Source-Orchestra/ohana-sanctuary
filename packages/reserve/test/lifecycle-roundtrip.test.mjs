// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// The Reserve against the REAL capsule-core: registration, rest → wake at all three hydration levels, each probe type,
// only the needed chunks fetched, the waking lock, and what a failed drill leaves behind (spec §8).
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import { lstat, mkdir, readFile, readdir, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { listTree } from '../src/sandbox.mjs';
import { objectBase } from '../src/copies.mjs';
import { closeWorld, makeWorld, wakeA, wrapEngine, HOURS_FACT, registerPip, sha } from './helpers/world.mjs';
import { cleanupAfterAll } from './helpers/tmp.mjs';

cleanupAfterAll();
const worlds = [];
const world = async (o) => { const w = await makeWorld(o); worlds.push(w); return w; };
after(async () => { for (const w of worlds) await closeWorld(w); });
const S = 'a'.repeat(64);
const gen = (w, n) => join(w.sandboxRoot, 'aria', `g${String(n).padStart(4, '0')}`);
const files = async (dir) => (await listTree(dir, { hash: false })).map((f) => f.path).filter((p) => p !== 'restore-report.json');

describe('registration', () => {
  test('a new agent is active only after its own probes passed; nothing is verified yet (honest status)', async () => {
    const w = await world();
    const e = w.reserve.get('aria');
    assert.equal(e.state, 'active');
    assert.equal(e.head, null);
    assert.equal(e.last_restore_verified_at, null, 'no drill has ever passed');
    assert.equal(e.receipt_head, null);
    assert.equal((await w.reserve.receipts('aria')).length, 0, 'registering is not evidence of anything');
    assert.equal(w.reserve.publicView().agents[0].state, 'awake');
    assert.equal(w.reserve.publicView().agents[0].last_restore_verified_at, null);
    assert.deepEqual(e.policy.wake.allowed_doors, ['a.example', 'b.example'], 'doors the agent serves default into its wake policy');
    assert.equal((await readdir(join(w.sandboxRoot, 'aria'))).join(), 'g0001');
  });

  test('refused (and nothing left behind): failing probes, duplicates, bad names, unknown runtime, symlinks in the pack', async () => {
    const w = await world();
    const reg = (o) => w.reserve.register({ slug: 'pip', name: 'Pip', srcDir: w.packDir, probes: [{ id: 'identity', kind: 'file-contains', path: 'core/SOUL.md', needle: 'Aria' }], ...o });
    await assert.rejects(() => reg({ probes: [{ id: 'identity', kind: 'file-contains', path: 'core/SOUL.md', needle: 'Nobody' }] }), { code: 'probes_failed' });
    await assert.rejects(() => reg({ probes: [{ id: 'gone', kind: 'file-contains', path: 'core/MISSING.md', needle: 'x' }] }), { code: 'probes_failed' });
    await assert.rejects(() => reg({ behavior_probes: [{ id: 'q', text: 'who are you?', expect: ['zebra'], scope: 'core' }], probes: [{ id: 'identity', kind: 'file-contains', path: 'core/SOUL.md', needle: 'Aria' }] }), { code: 'probes_failed' });
    await assert.rejects(() => reg({ slug: 'aria' }), { code: 'agent_exists' });
    await assert.rejects(() => reg({ slug: 'Bad Slug' }), { code: 'bad_slug' });
    await assert.rejects(() => reg({ runtime: 'nope' }), { code: 'unknown_runtime' });
    await assert.rejects(() => reg({ extra_field: 1 }), { code: 'unknown_field' });
    await assert.rejects(() => reg({ srcDir: 'relative/pack' }), { code: 'bad_agent' });
    await assert.rejects(() => reg({ lineage: ['someone', 'else'] }), { code: 'lineage_break' });
    await assert.rejects(() => reg({ policy: { wake: { max_hydrate: 'full' } } }), { code: 'bad_policy' });
    const linked = join(w.dir, 'pack-linked');
    await mkdir(join(linked, 'core'), { recursive: true });
    await writeFile(join(linked, 'core', 'SOUL.md'), 'Pip');
    await symlink('/etc/hostname', join(linked, 'core', 'link'));
    await assert.rejects(() => reg({ srcDir: linked, probes: [{ id: 'identity', kind: 'file-contains', path: 'core/SOUL.md', needle: 'Pip' }] }), { code: 'sandbox_symlink' });
    assert.deepEqual(w.reserve.list().map((e) => e.slug), ['aria']);
    assert.deepEqual(await readdir(w.sandboxRoot), ['aria'], 'no sandbox, not even an empty folder, was left for the refused agents');
  });

  test('credentials are not memory: a pack holding a secret-lookalike is refused up front (paths and rule ids only), or the file is left out when the owner chose "exclude"', async () => {
    const fake = `ARIA_DEMO_API_KEY=${'q7Z'.repeat(8)}`;
    const w = await world({ register: false, packOptions: { extra: { 'memory/hot/dummy.txt': `a made-up value, nothing real\n${fake}\n` } } });
    const err = await w.reserve.register({ slug: 'aria', name: 'Aria', srcDir: w.packDir }).catch((e) => e);
    assert.equal(err.code, 'secrets_found');
    assert.deepEqual(err.details.findings.map((f) => [f.path, f.rules[0], f.line]), [['memory/hot/dummy.txt', 'env-secret-assignment', 2]]);
    assert.ok(!JSON.stringify(err.details).includes('q7Z') && !err.message.includes('q7Z'));
    assert.deepEqual(w.reserve.list(), []);
    assert.deepEqual(await readdir(w.sandboxRoot), [], 'nothing was left behind');
    const ok = await w.reserve.register({ slug: 'aria', name: 'Aria', srcDir: w.packDir, capsule_policy: { allow: ['core/**', 'memory/**', 'skills/**', 'tasks/**', 'project-packs/**'], on_secret: 'exclude' } });
    assert.equal(ok.state, 'active');
    assert.ok(!(await files(gen(w, 1))).includes('memory/hot/dummy.txt'), 'the flagged file never entered the sandbox');
    assert.equal((await w.reserve.rest('aria')).type, 'rested');
    assert.ok(!(await readFile(join(w.dir, 'sanctuary/reserve/log/reserve.log.jsonl'), 'utf8')).includes('q7Z'));
  });

  test('default deny at provisioning: an .env file or vault folder in the pack never enters the sandbox', async () => {
    const w = await world({ register: false, packOptions: { extra: { 'core/.env': 'API_NOTHING=1', 'vault/notes.txt': 'x', 'memory/key.pem': 'x', 'misc/unlisted.txt': 'x' } } });
    await w.reserve.register({ slug: 'aria', name: 'Aria', srcDir: w.packDir });
    const have = await files(gen(w, 1));
    for (const bad of ['core/.env', 'vault/notes.txt', 'memory/key.pem', 'misc/unlisted.txt']) assert.ok(!have.includes(bad), bad);
    assert.ok(have.includes('core/SOUL.md'));
  });
});

describe('rest → wake round trip at all three hydration levels', () => {
  const behavior = [
    { id: 'who', text: 'who are you?', expect: ['aria', 'machine'], scope: 'core' },
    { id: 'hours', text: 'when does the garden door open?', expect: ['nine in the morning'], scope: 'project' },
    { id: 'owner', text: 'where is the harbour lantern?', expect: ['blue pot'], scope: 'full' },
  ];
  const CORE = ['core/SOUL.md', 'core/fork.json', 'core/growth.jsonl'];
  const A = ['project-packs/a.example/memory/hours.md', 'project-packs/a.example/skills/greet/skill.json', 'project-packs/a.example/tasks/welcome-note.json'];
  const REST = ['project-packs/b.example/memory/menu.md', 'memory/owner-notes.md', 'skills/shout/skill.json', 'tasks/audit.json'];

  const cases = [
    { level: 'core', req: { hydrate: 'core', project: null }, has: CORE, hasNot: [...A, ...REST], probes: ['identity', 'lineage-root', 'behavior:who'] },
    { level: 'project', req: {}, has: [...CORE, ...A], hasNot: REST, probes: ['identity', 'lineage-root', 'hours-file', 'behavior:who', 'behavior:hours'] },
    { level: 'full', req: { from: { kind: 'owner', id: 'cli' }, hydrate: 'full', project: null, door: null, face: null }, has: [...CORE, ...A, ...REST], hasNot: [], probes: ['identity', 'lineage-root', 'hours-file', 'behavior:who', 'behavior:hours', 'behavior:owner'] },
  ];
  for (const c of cases) {
    test(`${c.level}: exactly the right files come back, the right probes run, the receipt says so`, async () => {
      const w = await world({ agent: { behavior_probes: behavior } });
      const rested = await w.reserve.rest('aria');
      assert.equal(rested.type, 'rested');
      assert.equal(w.reserve.state('aria'), 'resting');
      const out = await w.reserve.wake(wakeA(w, c.req));
      assert.equal(w.reserve.state('aria'), 'active');
      assert.equal(out.receipt.type, 'woke');
      assert.equal(out.receipt.wake.hydrate, c.level);
      assert.equal(out.receipt.capsule_seq, 1);
      const have = await files(gen(w, 2));
      assert.deepEqual(have.sort(), c.has.sort());
      for (const p of c.hasNot) assert.ok(!have.includes(p), `${p} must not be restored at ${c.level}`);
      assert.deepEqual(out.receipt.detail.restore.probes.map((p) => p.id).sort(), c.probes.sort());
      assert.ok(out.receipt.detail.restore.probes.every((p) => p.ok));
      assert.equal(out.receipt.detail.restore.files_restored, c.has.length);
      assert.equal(out.receipt.detail.restore.skipped, c.hasNot.length);
      assert.equal(out.restoreReport.skipped_by_hydration.length, c.hasNot.length, 'the report says exactly what was left behind');
      // observable behaviour: what the agent can answer depends on what came back
      const ask = (text, ctx = {}) => w.reserve.ask('aria', { text, context: { door: 'a.example', session_ref: S, ...ctx } });
      assert.match((await ask('who are you?')).text, /machine/);
      const hours = (await ask('when does the garden door open?')).text;
      assert.equal(hours.includes('nine in the morning'), c.level !== 'core');
      if (c.level === 'full') assert.match((await ask('where is the harbour lantern?', { actor: 'owner', project: null, door: null })).text, /blue pot/);
      assert.equal((await w.reserve.verifyChain('aria')).ok, true);
      assert.equal(w.reserve.get('aria').last_restore_verified_at, rested.ts, 'a wake is not a drill: the verified time is still the rest\'s drill');
    });
  }

  test('every probe type is enforced: a failing file-contains, json-path or file-sha256 each makes the drill fail, the rest fail, and nothing is reclaimed', async () => {
    const probes = [
      { id: 'identity', kind: 'file-contains', path: 'core/SOUL.md', needle: 'Aria' },
      { id: 'task-state', kind: 'json-path', path: 'project-packs/a.example/tasks/welcome-note.json', pointer: '/status', equals: 'waiting' },
      { id: 'hours-file', kind: 'file-sha256', path: 'project-packs/a.example/memory/hours.md', sha256: '0'.repeat(64) },
    ];
    for (const breakIt of ['identity', 'task-state', 'hours-file']) {
      const w = await world({ register: false });
      const ok = [...probes];
      ok[2] = { ...probes[2], sha256: sha(await readFile(join(w.packDir, 'project-packs/a.example/memory/hours.md'))) };
      await w.reserve.register({ slug: 'aria', name: 'Aria', srcDir: w.packDir, probes: ok, doors: ['a.example'] });
      const dir = gen(w, 1);
      if (breakIt === 'identity') await writeFile(join(dir, 'core/SOUL.md'), '# someone else\n');
      if (breakIt === 'task-state') await writeFile(join(dir, 'project-packs/a.example/tasks/welcome-note.json'), JSON.stringify({ id: 'welcome-note', title: 'x', status: 'open' }));
      if (breakIt === 'hours-file') await writeFile(join(dir, 'project-packs/a.example/memory/hours.md'), '- The door never opens.\n');
      const r = await w.reserve.rest('aria', { approveReclaim: { scope: 'synthetic-sandbox' } });
      assert.equal(r.type, 'rest_failed', breakIt);
      assert.ok(r.detail.reasons.includes('probes_failed'), breakIt);
      assert.equal(r.drill.ok, false);
      assert.equal(r.drill.probes.find((p) => p.id === breakIt).ok, false);
      assert.equal(w.reserve.state('aria'), 'active', 'the agent stays active');
      assert.ok((await lstat(dir)).isDirectory(), 'nothing was reclaimed even though the owner approved a reclaim');
      assert.equal(w.reserve.get('aria').last_restore_verified_at, null, 'a failed drill never sets the verified time');
      assert.equal(w.reserve.get('aria').head, null, 'the failed capsule is not the head');
      assert.equal(r.reclaim, null);
    }
  });
});

describe('only the needed chunks are fetched (counting adapter)', () => {
  test('core ⊂ project ⊂ full: each wake fetches the header, signature, manifest and ONLY its groups\' chunks', async () => {
    const w = await world({ counting: true });
    const rested = await w.reserve.rest('aria');
    const e = w.reserve.get('aria');
    const base = objectBase(e.agent_ref, e.head.seq, e.head.capsule_id);
    const inCapsule = (await w.storage[0].list(base)).map((p) => p.slice(base.length + 1));
    const chunks = inCapsule.filter((p) => p.startsWith('chunks/'));
    assert.equal(chunks.length, 4, 'one chunk per group: core, project:a, project:b, rest');
    const fetched = async (req) => {
      w.storage[0].reset();
      await w.reserve.wake(wakeA(w, req));
      const got = w.storage[0].gets().filter((p) => p.startsWith(base));
      await w.reserve.rest('aria'); // back to rest for the next wake (changes the head, so recompute the base each time)
      return got.map((p) => p.slice(base.length + 1));
    };
    void rested;
    const core = await fetched({ hydrate: 'core', project: null });
    assert.deepEqual(core.filter((p) => !p.startsWith('chunks/')).sort(), ['capsule.json', 'capsule.sig', 'manifest.enc']);
    assert.equal(core.filter((p) => p.startsWith('chunks/')).length, 1, 'core wake: ONE chunk file');
    // second capsule exists now; recompute base for the next measurements
    const measure = async (req, expectChunks) => {
      const cur = w.reserve.get('aria');
      const b = objectBase(cur.agent_ref, cur.head.seq, cur.head.capsule_id);
      const all = (await w.storage[0].list(b)).filter((p) => p.includes('/chunks/')).map((p) => p.slice(b.length + 1));
      w.storage[0].reset();
      await w.reserve.wake(wakeA(w, req));
      const got = w.storage[0].gets().filter((p) => p.startsWith(b)).map((p) => p.slice(b.length + 1));
      const gotChunks = got.filter((p) => p.startsWith('chunks/'));
      assert.equal(gotChunks.length, expectChunks, `${req.hydrate}: ${gotChunks.length} chunks`);
      assert.equal(new Set(gotChunks).size, gotChunks.length, 'each chunk is requested at most once');
      assert.ok(gotChunks.every((c) => all.includes(c)), 'every fetched chunk really exists');
      assert.equal(all.length, 4, 'the other chunks are in storage: they were skipped by choice, not missing');
      assert.ok(!got.some((p) => /rest|memory/.test(p)), 'no path with plaintext names is ever requested');
      await w.reserve.rest('aria');
      return gotChunks;
    };
    await measure({ hydrate: 'project' }, 2);
    await measure({ from: { kind: 'owner', id: 'cli' }, hydrate: 'full', project: null, door: null, face: null }, 4);
    await measure({ hydrate: 'core', project: null }, 1);
  });

  test('the capsule objects are the only things a copy ever holds: ciphertext chunks and a public header, no plaintext names or text', async () => {
    const w = await world();
    await w.reserve.rest('aria');
    const e = w.reserve.get('aria');
    const base = objectBase(e.agent_ref, e.head.seq, e.head.capsule_id);
    const objs = await w.storage[1].list(base);
    for (const o of objs) {
      const rel = o.slice(base.length + 1);
      assert.match(rel, /^(capsule\.json|capsule\.sig|manifest\.enc|chunks\/[0-9a-f]{64}\.chunk)$/);
      const bytes = await w.storage[1].get(o);
      for (const needle of ['Aria', 'aria', 'garden', 'walrus', 'lantern', 'shaka', 'sysadmin', 'a.example']) assert.ok(!bytes.includes(Buffer.from(needle)), `${rel} must not contain "${needle}"`);
    }
  });
});

describe('the waking lock: two concurrent wakes are ONE restore', () => {
  test('in one process: the second joins the first', async () => {
    const w = await world();
    await w.reserve.rest('aria');
    let provisions = 0;
    const real = w.local.provision;
    w.local.provision = async (a) => { provisions += 1; return real(a); };
    const [one, two] = await Promise.all([w.reserve.wake(wakeA(w)), w.reserve.wake(wakeA(w, { session: 'visitor-session-2' }))]);
    assert.equal(provisions, 1, 'exactly one restore');
    const rs = await w.reserve.receipts('aria');
    assert.equal(rs.filter((r) => r.type === 'woke').length, 1);
    assert.equal([one, two].filter((r) => r.joined).length, 1);
    // RES-6: the leader holds the receipt and the restore report; the joiner is told only that the agent is awake — its own result, never another visitor's request
    const [lead, join_] = one.joined ? [two, one] : [one, two];
    assert.equal(lead.receipt.type, 'woke');
    assert.ok(lead.restoreReport.capsule_id);
    assert.equal(join_.receipt, null);
    assert.equal(join_.restoreReport, null);
    assert.ok(join_.handle, 'and it still gets the awake agent');
    assert.deepEqual(await readdir(join(w.sandboxRoot, 'aria')), ['g0001', 'g0002']);
    // a third request for an awake agent is a no-op: no restore, no new receipt
    const three = await w.reserve.wake(wakeA(w, { session: 'visitor-session-3' }));
    assert.equal(three.already_active, true);
    assert.equal(three.receipt, null);
    assert.equal((await w.reserve.receipts('aria')).length, 2);
    assert.equal(provisions, 1);
  });

  test('ten at once: still one restore, and every caller gets the same awake agent', async () => {
    const w = await world();
    await w.reserve.rest('aria');
    const res = await Promise.all(Array.from({ length: 10 }, (_, i) => w.reserve.wake(wakeA(w, { session: `s${i}` }))));
    assert.equal(res.filter((r) => !r.joined && !r.already_active).length, 1);
    assert.equal((await w.reserve.receipts('aria')).filter((r) => r.type === 'woke').length, 1);
  });

  test('two DIFFERENT doors at once: the second waits, then adds only its own pack — compartments hold', async () => {
    const w = await world({ agent: { policy: { wake: { allowed_doors: ['a.example', 'b.example'] } } } });
    await w.reserve.rest('aria');
    const reqB = w.reserve.makeWakeRequest({ agent: 'aria', door: 'b.example', face: 'aria', project: 'project:b.example', hydrate: 'project', session: 'sess-b' });
    const [a, b] = await Promise.all([w.reserve.wake(wakeA(w)), w.reserve.wake(reqB)]);
    assert.equal(b.additive, true);
    assert.equal(b.receipt.wake.additive, true);
    assert.equal(a.receipt.type, 'woke');
    const have = await files(gen(w, 2));
    assert.ok(have.includes('project-packs/a.example/memory/hours.md') && have.includes('project-packs/b.example/memory/menu.md'));
    assert.ok(!have.includes('memory/owner-notes.md'), 'the owner\'s memory is still not here');
    const ask = (door, text) => w.reserve.ask('aria', { text, context: { door, session_ref: S } });
    assert.match((await ask('b.example', 'what is the b-door phrase?')).text, /purple walrus/);
    assert.ok(!(await ask('a.example', 'what is the purple walrus phrase?')).text.includes('walrus'), 'door A cannot read door B\'s pack even though both are in the sandbox');
    assert.match((await ask('a.example', 'what does b.example say?')).text, /another door/);
    assert.equal((await w.reserve.verifyChain('aria')).ok, true);
  });
});

describe('a failed rest leaves everything consistent', () => {
  test('a drill that fails ⇒ rest_failed receipt, agent stays active, nothing reclaimed, copies kept, no verified time', async () => {
    const engine = wrapEngine({ restoreCapsule: (o, real) => (String(o.destDir).includes('ohana-drill-') ? { ok: false, report: { failures: [{ class: 'chunk-decrypt-failed', message: 'x' }], probes: [], files_total: 0, files_restored: 0 }, kept: false } : real(o)) });
    const w = await world({ capsule: engine });
    const r = await w.reserve.rest('aria', { approveReclaim: { scope: 'synthetic-sandbox' } });
    assert.equal(r.type, 'rest_failed');
    assert.ok(r.detail.reasons.some((x) => x.startsWith('restore_failed')));
    assert.equal(r.copies.length, 2);
    assert.ok(r.copies.every((c) => c.ok), 'the copies themselves verified; the drill is what failed');
    assert.equal(r.reclaim, null);
    assert.equal(w.reserve.state('aria'), 'active');
    assert.ok((await lstat(gen(w, 1))).isDirectory());
    const e = w.reserve.get('aria');
    assert.equal(e.head, null);
    assert.equal(e.last_restore_verified_at, null);
    assert.equal(e.orphans.length, 1, 'the unreferenced capsule is recorded, not deleted');
    const base = objectBase(e.agent_ref, 1, r.capsule_id);
    assert.ok((await w.storage[0].list(base)).length > 3, 'the copies are kept');
    assert.equal((await w.reserve.verifyChain('aria')).ok, true);
    const ans = await w.reserve.ask('aria', { text: 'who are you?', context: { door: 'a.example', session_ref: S } });
    assert.match(ans.text, /Aria/, 'the agent keeps answering');
  });

  test('the next rest after a failed one is a fresh, normal rest (seq 1, previous null)', async () => {
    let fail = true;
    const engine = wrapEngine({ restoreCapsule: (o, real) => (fail && String(o.destDir).includes('ohana-drill-') ? { ok: false, report: { failures: [{ class: 'chunk-decrypt-failed', message: 'x' }], probes: [], files_total: 0, files_restored: 0 }, kept: false } : real(o)) });
    const w = await world({ capsule: engine });
    assert.equal((await w.reserve.rest('aria')).type, 'rest_failed');
    fail = false;
    w.clock.advance(1000);
    const r = await w.reserve.rest('aria');
    assert.equal(r.type, 'rested');
    assert.equal(r.capsule_seq, 1);
    assert.equal(w.reserve.get('aria').head.seq, 1);
    assert.equal((await w.reserve.receipts('aria')).map((x) => x.type).join(), 'rest_failed,rested');
    assert.equal((await w.reserve.verifyChain('aria')).ok, true);
  });

  test('a rest with open tasks is refused until the runtime hands them off (and nothing changes)', async () => {
    const w = await world();
    await writeFile(join(gen(w, 1), 'tasks', 'half.json'), JSON.stringify({ id: 'half', title: 'Half done', status: 'in_progress' }));
    await assert.rejects(() => w.reserve.rest('aria'), { code: 'tasks_open' });
    assert.equal(w.reserve.state('aria'), 'active');
    assert.equal((await w.reserve.receipts('aria')).length, 0);
    await writeFile(join(gen(w, 1), 'tasks', 'half.json'), JSON.stringify({ id: 'half', title: 'Half done', status: 'in_progress', handoff: 'resume with the lantern log' }));
    assert.equal((await w.reserve.rest('aria')).type, 'rested');
  });

  test('a secret in the agent\'s memory fails the rest closed (secrets-found: path, rule and line only), and the secret appears nowhere', async () => {
    const w = await world();
    const fake = `sk-${'ant'}-${'q7Z'.repeat(14)}`;
    await writeFile(join(gen(w, 1), 'memory', 'notes.md'), `- my token is ${fake}\n`);
    const r = await w.reserve.rest('aria');
    assert.equal(r.type, 'rest_failed');
    assert.ok(r.detail.reasons.includes('capsule:secrets-found'));
    assert.equal(r.detail.findings[0].path, 'memory/notes.md');
    assert.ok(!JSON.stringify(r).includes('q7Z'));
    assert.equal(w.reserve.state('aria'), 'active');
    for (const f of await readdir(join(w.dir, 'sanctuary', 'reserve', 'log'))) assert.ok(!(await readFile(join(w.dir, 'sanctuary', 'reserve', 'log', f), 'utf8')).includes('q7Z'));
    // with on_secret "exclude" the same file is left out of the capsule and reported by reason only
    const w2 = await world({ agent: { capsule_policy: { allow: ['core/**', 'memory/**', 'skills/**', 'tasks/**', 'project-packs/**'], on_secret: 'exclude' } } });
    await writeFile(join(gen(w2, 1), 'memory', 'notes.md'), `- my token is ${fake}\n`);
    const ok = await w2.reserve.rest('aria');
    assert.equal(ok.type, 'rested');
    assert.equal(ok.detail.blocked.count, 1);
    assert.deepEqual(Object.keys(ok.detail.blocked.reasons).filter((r) => r.startsWith('secret:')).length, 1);
  });

  test('a second agent in the same Reserve is independent: its rest does not touch the first', async () => {
    const w = await world();
    await registerPip(w);
    await w.reserve.rest('pip');
    assert.equal(w.reserve.state('pip'), 'resting');
    assert.equal(w.reserve.state('aria'), 'active');
    assert.equal(w.reserve.get('aria').head, null);
    assert.notEqual(w.reserve.get('pip').agent_ref, w.reserve.get('aria').agent_ref);
    assert.equal((await w.reserve.verifyChain('pip')).ok, true);
  });
});

void HOURS_FACT;
