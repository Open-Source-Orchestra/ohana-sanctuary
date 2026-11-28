// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// Hardening wave (PAʻA review), malformed input must fail CLOSED:
//  RES-10 · a slug is validated before ANY lock or directory is created (a lock file creates its parent directories, so `../` in a slug used to
//           make folders and lock files outside the Reserve);
//  RES-7  · a NaN / string / object / negative budget on ask() used to turn the per-session caps OFF (Math.min(NaN, …) is NaN).
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { closeWorld, makeWorld, wakeA } from './helpers/world.mjs';
import { cleanupAfterAll } from './helpers/tmp.mjs';

cleanupAfterAll();
const worlds = [];
const world = async (o) => { const w = await makeWorld(o); worlds.push(w); return w; };
after(async () => { for (const w of worlds) await closeWorld(w); });

describe('RES-10 · slugs are validated before any path is built', () => {
  const verbs = (w) => ({
    quarantine: (s) => w.reserve.quarantine(s), clear: (s) => w.reserve.clear(s), retire: (s) => w.reserve.retire(s, { approval: { by: 'owner' } }),
    reclaim: (s) => w.reserve.reclaim(s, { approval: { scope: 'sandbox' } }), cool: (s) => w.reserve.cool(s), drill: (s) => w.reserve.drill(s), rest: (s) => w.reserve.rest(s),
    failover: (s) => w.reserve.failover(s, { toRuntime: 'local' }), ask: (s) => w.reserve.ask(s, { text: 'hi' }), touch: async (s) => w.reserve.touch(s),
    get: async (s) => w.reserve.get(s), state: async (s) => w.reserve.state(s), verifyChain: (s) => w.reserve.verifyChain(s), receipts: (s) => w.reserve.receipts(s),
  });

  test('a traversal slug on any owner verb creates NO directory or lock file anywhere (the lock used to be taken — and its parent folders made — before the slug was checked)', async () => {
    const w = await world();
    const esc = `res10-escape-${process.pid}`;
    const outsideDir = join(w.dir, '..', esc);
    const evil = [`../../../../${esc}/x`, `../${esc}`, `../../${esc}`, '..', '.', '', 'a/b', 'a\\b', 'a\u0000b', '-rf/'];
    const locksBefore = readdirSync(join(w.dir, 'sanctuary/reserve/locks')).sort();
    for (const [name, fn] of Object.entries(verbs(w))) {
      for (const s of evil) {
        const err = await fn(s).then(() => null, (e) => e);
        assert.equal(err?.code, 'bad_slug', `${name}(${JSON.stringify(s).slice(0, 40)}) must be refused as bad_slug, got ${err?.code}`);
      }
    }
    assert.equal(existsSync(outsideDir), false, 'a directory was created OUTSIDE the Reserve');
    assert.deepEqual(readdirSync(join(w.dir, 'sanctuary/reserve/locks')).sort(), locksBefore, 'no lock file was created for a bad slug');
    for (const d of ['sanctuary', 'sanctuary/reserve', 'sanctuary/sandboxes']) assert.ok(!readdirSync(join(w.dir, d)).some((n) => /escape/.test(n)));
  });

  test('a slug may not be a name every object inherits ("constructor" matches the pattern and used to find Object itself in the registry)', async () => {
    const w = await world({ register: false });
    for (const s of ['constructor', 'toString', 'hasOwnProperty', 'valueOf', '__proto__', 'A', 'x'.repeat(60)]) {
      for (const [name, fn] of Object.entries(verbs(w))) {
        const err = await fn(s).then(() => null, (e) => e);
        assert.equal(err?.code, 'bad_slug', `${name}(${s}) must be refused as bad_slug, got ${err?.code ?? err}`);
      }
      await assert.rejects(() => w.reserve.register({ slug: s, name: 'X', srcDir: w.packDir }), { code: 'bad_slug' });
    }
  });

  test('a wake request for a hostile agent slug is refused as malformed before anything is touched', async () => {
    const w = await world();
    await w.reserve.rest('aria');
    const before = JSON.stringify(readdirSync(join(w.dir, 'sanctuary/reserve/locks')));
    for (const agent of ['../x', '..', 'A', '__proto__']) await assert.rejects(() => w.reserve.wake({ ...wakeA(w), agent }), { code: 'malformed_request' });
    assert.equal(JSON.stringify(readdirSync(join(w.dir, 'sanctuary/reserve/locks'))), before);
  });
});

describe('RES-7 · a malformed ask() budget never means "no limit"', () => {
  test('NaN, Infinity, strings, objects, arrays, booleans, null and negatives are refused (bad_ask) and no model is called', async () => {
    const w = await world({ agent: { policy: { wake: { budget: { max_turns: 2, max_ms: 60000, max_cost_cents: 50 } } } } });
    await w.reserve.rest('aria');
    await w.reserve.wake(wakeA(w));
    let calls = 0;
    const real = w.local.ask;
    w.local.ask = async (...a) => { calls += 1; return real(...a); };
    const ctx = { door: 'a.example', session_ref: 'a'.repeat(64) };
    const bad = [NaN, Infinity, -Infinity, -1, '99', 'lots', '', {}, [], [5], true, false, null];
    for (const k of ['max_turns', 'max_ms', 'max_cost_cents']) {
      for (const v of bad) {
        const err = await w.reserve.ask('aria', { text: 'who are you?', context: ctx, budget: { [k]: v } }).then(() => null, (e) => e);
        assert.equal(err?.code, 'bad_ask', `budget.${k} = ${JSON.stringify(v) ?? String(v)} must be refused (got ${err?.code})`);
      }
    }
    for (const b of ['many', 5, true, []]) await assert.rejects(() => w.reserve.ask('aria', { text: 'who are you?', context: ctx, budget: b }), { code: 'bad_ask' });
    assert.equal(calls, 0, 'no model was called for any malformed budget');
    // the caps still hold afterwards: 2 turns, then a deterministic refusal
    assert.equal((await w.reserve.ask('aria', { text: 'who are you?', context: ctx })).refused, null);
    assert.equal((await w.reserve.ask('aria', { text: 'who are you?', context: ctx })).refused, null);
    assert.equal((await w.reserve.ask('aria', { text: 'who are you?', context: ctx })).refused, 'budget_turns');
    assert.equal(calls, 2);
  });

  test('valid budgets still work: absent, null, zero (spend nothing), and a lower cap than the policy', async () => {
    const w = await world();
    await w.reserve.rest('aria');
    await w.reserve.wake(wakeA(w));
    const ask = (budget, s) => w.reserve.ask('aria', { text: 'who are you?', context: { door: 'a.example', session_ref: s.repeat(64) }, budget });
    assert.equal((await ask(undefined, 'a')).refused, null);
    assert.equal((await ask(null, 'b')).refused, null);
    assert.equal((await ask({}, 'c')).refused, null);
    assert.equal((await ask({ max_turns: 0 }, 'd')).refused, 'budget_turns');
    assert.equal((await ask({ max_turns: 1 }, 'e')).refused, null);
    assert.equal((await ask({ max_turns: 1 }, 'e')).refused, 'budget_turns');
    assert.equal((await ask({ max_ms: 0 }, 'f')).refused, 'budget_time');
  });
});

describe('the capsule engine\'s built-in deny list is the only deny list (CAP-2 consumer)', () => {
  test('a pack\'s Credentials.md, Secrets/…, .ENV and signing.KEY.bak never reach the sandbox — whatever the case — and ordinary files do', async () => {
    const { writeFile, mkdir } = await import('node:fs/promises');
    const w = await world({ register: false });
    const pack = join(w.dir, 'pack-deny');
    const { writePack } = await import('./helpers/world.mjs');
    await writePack(pack, { extra: {} });
    for (const [p, c] of Object.entries({
      'memory/Credentials.md': '- the harbour office opens at nine\n', 'memory/Secrets/plan.md': '- a plan\n', 'memory/.ENV': 'GREETING=hello\n', 'core/notes.PEM.old': 'not a key, only a name\n', 'memory/Signing.KEY.bak': 'x\n', 'memory/NODE_MODULES/x.js': '1\n',
      'memory/ordinary.md': '- a plain note about tea\n',
    })) { await mkdir(join(pack, p, '..'), { recursive: true }); await writeFile(join(pack, p), c); }
    const entry = await w.reserve.register({ slug: 'aria', name: 'Aria', emoji: '🌺', role: 'door steward', srcDir: pack, faces: ['aria'], doors: ['a.example'], probes: await (await import('./helpers/world.mjs')).standardProbes(pack) });
    assert.equal(entry.state, 'active');
    const { listTree } = await import('../src/sandbox.mjs');
    const held = (await listTree(join(w.sandboxRoot, 'aria', 'g0001'), { hash: false })).map((f) => f.path);
    assert.ok(held.includes('memory/ordinary.md'), 'ordinary files are kept');
    for (const bad of ['memory/Credentials.md', 'memory/Secrets/plan.md', 'memory/.ENV', 'core/notes.PEM.old', 'memory/Signing.KEY.bak', 'memory/NODE_MODULES/x.js']) assert.ok(!held.includes(bad), `${bad} must not be in the sandbox (it would be denied at the first rest anyway)`);
  });
});

describe('RES-16 · a secret pasted by mistake does not reach a log', () => {
  test('the CLI names a stray positional argument by its position, never by its text', async () => {
    const { spawnSync } = await import('node:child_process');
    const secret = `sk-${'PAAFAKE'.repeat(5)}`;
    const bin = new URL('../bin/reserve.mjs', import.meta.url).pathname;
    for (const argv of [['rest', secret], ['status', 'x', secret], ['wake', '--agent', 'aria', secret]]) {
      const r = spawnSync(process.execPath, [bin, ...argv], { encoding: 'utf8', timeout: 30000 });
      assert.ok(!(r.stdout + r.stderr).includes(secret), `echoed: ${r.stderr.slice(0, 120)}`);
      assert.match(r.stderr, /unexpected argument #\d/);
      assert.equal(r.status, 2, 'a usage error');
    }
  });

  test('the scrubber covers secrets of 4 characters and more (a 7-character passphrase used to pass through unredacted)', async () => {
    const { makeScrubber } = await import('../src/util.mjs');
    const s = makeScrubber(['abcd1234', 'tea', 'p7q9x2m']);
    assert.equal(s('the pass is p7q9x2m, really'), 'the pass is [redacted], really');
    assert.equal(s('abcd1234 and abcd1234'), '[redacted] and [redacted]');
    assert.equal(s('tea stays: too short to scrub safely'), 'tea stays: too short to scrub safely', 'below 4 characters nothing is scrubbed (it would mangle ordinary text)');
    assert.equal(makeScrubber(['abcd'])('x abcd y'), 'x [redacted] y');
  });
});
