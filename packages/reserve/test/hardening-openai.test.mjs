// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// Hardening wave RES-8 · the openai-compatible adapter trusts the server's `usage` (negative token counts lowered the spend) and read the whole body before the size check.
// Only loopback servers, all started here.
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { createOpenAIRuntime } from '../src/index.mjs';
import { copyTree } from '../src/sandbox.mjs';
import { closeWorld, makeWorld, sha, wakeA, writePack } from './helpers/world.mjs';
import { cleanupAfterAll, makeTmp } from './helpers/tmp.mjs';

cleanupAfterAll();
const closers = [];
after(async () => { for (const c of closers) await c(); });

async function serve(handler) {
  const server = createServer(handler);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  closers.push(() => { server.closeAllConnections?.(); return new Promise((r) => server.close(r)); });
  return `http://127.0.0.1:${server.address().port}/v1`;
}
const replyWith = (usage, content = 'ok') => (req, res) => { req.resume(); req.on('end', () => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ choices: [{ message: { content } }], ...(usage === undefined ? {} : { usage }) })); }); };

async function rig(baseUrl, opts = {}) {
  const root = await makeTmp('oai8-');
  const sandboxRoot = join(root, 'sb');
  const rt = createOpenAIRuntime({ sandboxRoot, baseUrl, model: 'm', auth: 'none', ...opts });
  const pack = join(root, 'pack');
  await writePack(pack);
  const dir = join(sandboxRoot, 'aria', 'g0001');
  await rt.provision({ slug: 'aria', dir });
  await copyTree(pack, dir);
  const handle = await rt.start({ slug: 'aria', dir, hydrate: 'full', project: null, agent: { slug: 'aria', name: 'Aria', emoji: '🌺', role: 'door steward' } });
  const ask = (text = 'hello there', budget = { max_turns: 1, max_ms: 5000, max_cost_cents: 50 }) => rt.ask(handle, { text, context: { actor: 'visitor', door: 'a.example', face: 'aria', project: 'project:a.example', session_ref: 'a'.repeat(64) }, budget });
  return { rt, ask };
}
const PRICES = { in_per_mtok_cents: 100, out_per_mtok_cents: 100 };

describe('RES-8 · what the server says it used can raise the spend, never lower it', () => {
  test('negative token counts are ignored: the cost is never below zero (PAʻA budget.mjs case 4: prompt_tokens −5 000 000 gave −499.999 cents)', async () => {
    const { ask } = await rig(await serve(replyWith({ prompt_tokens: -5_000_000, completion_tokens: 10 })), { prices: PRICES });
    const r = await ask();
    assert.ok(r.usage.cost_cents >= 0, `cost ${r.usage.cost_cents}`);
    assert.ok(r.usage.prompt_tokens > 0);
  });

  test('non-integers, strings, NaN-like values and nulls fall back to our own estimate, never to zero or a negative', async () => {
    for (const usage of [{ prompt_tokens: 1.5, completion_tokens: '9' }, { prompt_tokens: null, completion_tokens: -1 }, { prompt_tokens: 'many', completion_tokens: {} }, {}, undefined]) {
      const { ask } = await rig(await serve(replyWith(usage)), { prices: PRICES });
      const r = await ask();
      assert.ok(r.usage.prompt_tokens > 0 && r.usage.completion_tokens > 0, JSON.stringify(usage));
      assert.ok(r.usage.cost_cents > 0, JSON.stringify(usage));
    }
  });

  test('a server that reports almost nothing is charged at least a quarter of a byte per token of what was sent and received', async () => {
    const long = 'x'.repeat(3000);
    const { ask } = await rig(await serve(replyWith({ prompt_tokens: 0, completion_tokens: 0 }, long)), { prices: PRICES, maxTokens: 2000 });
    const r = await ask();
    assert.ok(r.usage.completion_tokens >= 750, `3000 bytes cannot be fewer than 750 tokens (got ${r.usage.completion_tokens})`);
    assert.ok(r.usage.prompt_tokens >= 100);
    assert.ok(r.usage.cost_cents > 0);
  });

  test('an honest report is used as given when it is plausible, and an absurd one is capped', async () => {
    const a = await rig(await serve(replyWith({ prompt_tokens: 3000, completion_tokens: 3000 })), { prices: PRICES });
    const ok = await a.ask();
    assert.equal(ok.usage.prompt_tokens, 3000);
    assert.equal(ok.usage.completion_tokens, 3000);
    const b = await rig(await serve(replyWith({ prompt_tokens: Number.MAX_SAFE_INTEGER, completion_tokens: 1 })), { prices: PRICES });
    const huge = await b.ask();
    assert.ok(huge.usage.prompt_tokens <= 10_000_000 && Number.isFinite(huge.usage.cost_cents));
  });
});

describe('RES-8 · the body is read as it arrives and cut off at the limit', () => {
  test('a server that streams 64 MiB is cancelled at 1 MiB: the adapter refuses and the server never gets to send it all', async () => {
    const TOTAL = 64 * 1024 * 1024;
    const state = { sent: 0, closed: false };
    const url = await serve((req, res) => {
      req.resume();
      req.on('end', () => {
        res.writeHead(200, { 'content-type': 'application/json' });
        const chunk = Buffer.alloc(64 * 1024, 0x20);
        res.on('close', () => { state.closed = true; });
        const pump = () => {
          while (state.sent < TOTAL && !res.destroyed) {
            if (!res.write(chunk)) { res.once('drain', pump); return; }
            state.sent += chunk.length;
          }
          if (!res.destroyed) res.end();
        };
        pump();
      });
    });
    const { ask } = await rig(url, { prices: PRICES });
    const t0 = Date.now();
    await assert.rejects(() => ask(), { code: 'runtime_bad_response' });
    await new Promise((r) => setTimeout(r, 100));
    assert.ok(state.sent < TOTAL / 4, `the server managed to send ${(state.sent / 1048576).toFixed(1)} MiB of 64 (the old adapter read all of it before looking at the size)`);
    assert.ok(state.closed, 'and the connection was closed');
    assert.ok(Date.now() - t0 < 5000);
  });

  test('a declared content-length above the limit is refused before reading anything; a body just under it is fine', async () => {
    const big = await serve((req, res) => { req.resume(); req.on('end', () => { res.writeHead(200, { 'content-type': 'application/json', 'content-length': String(3 * 1024 * 1024) }); res.write(' '); }); });
    await assert.rejects(() => (async () => (await rig(big, { prices: PRICES })).ask())(), { code: 'runtime_bad_response' });
    const pad = 'y'.repeat(900 * 1024);
    const near = await serve((req, res) => { req.resume(); req.on('end', () => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ choices: [{ message: { content: 'fine' } }], pad, usage: { prompt_tokens: 10, completion_tokens: 5 } })); }); });
    const r = await (await rig(near, { prices: PRICES })).ask();
    assert.match(r.text, /fine/);
  });
});

describe('RES-8 · the Reserve does not let a runtime lower a session\'s spend either', () => {
  test('a runtime that reports a negative cost counts as zero: the per-session cost cap still closes', async () => {
    const w = await makeWorld({ plainKeys: true, agent: { policy: { wake: { budget: { max_turns: 6, max_ms: 60000, max_cost_cents: 2 } } } } });
    try {
      await w.reserve.rest('aria');
      await w.reserve.wake(wakeA(w));
      const real = w.local.ask;
      const costs = [1.5, -1000, 1.5, 1.5];
      let i = 0;
      w.local.ask = async (...a) => ({ ...(await real(...a)), usage: { turns: 1, ms: 1, cost_cents: costs[i++] } });
      const ctx = { door: 'a.example', face: 'aria', session_ref: sha('one-session'), project: 'project:a.example' };
      const out = [];
      for (let k = 0; k < 4; k++) out.push((await w.reserve.ask('aria', { text: 'who are you?', context: ctx })).refused);
      assert.deepEqual(out, [null, null, null, 'budget_cost'], '1.5 + 0 + 1.5 = 3 ≥ 2: it closes after the third (a −1000 report would have kept it open for ever)');
    } finally { await closeWorld(w); }
  });
});

describe('RES-15 · allowNonLoopback is not a licence to reach the machine\'s own network or its cloud\'s metadata service (PAʻA openai-adapter.mjs)', () => {
  const base = { sandboxRoot: '/workspace/tmp/x-res15-sb', model: 'm', auth: 'none', allowNonLoopback: true };
  const make = (baseUrl, extra = {}) => createOpenAIRuntime({ ...base, baseUrl, ...extra });

  test('private, link-local, unique-local, CGNAT, mapped and well-known-internal addresses are refused — in every spelling the URL parser knows', () => {
    for (const u of [
      'https://169.254.169.254/v1', 'https://2852039166/v1', 'https://0xa9.254.169.254/v1', 'https://0251.0376.0251.0376/v1',
      'https://10.0.0.5/v1', 'https://172.16.0.1/v1', 'https://172.31.255.254/v1', 'https://192.168.1.10/v1', 'https://100.64.0.1/v1', 'https://100.127.255.254/v1', 'https://0.0.0.0/v1', 'https://224.0.0.1/v1',
      'https://[fd00::1]/v1', 'https://[fc00::1]/v1', 'https://[fe80::1]/v1', 'https://[::ffff:10.0.0.1]/v1', 'https://[::ffff:169.254.169.254]/v1', 'https://[::]/v1',
      'https://metadata.google.internal/v1', 'https://metadata/v1', 'https://instance-data/v1', 'https://gpu-box.internal/v1', 'https://printer.local/v1', 'https://nas.lan/v1', 'https://localhost.localdomain/v1',
    ]) assert.throws(() => make(u), { code: 'network_off' }, u);
  });

  test('real public addresses still work, and a LAN model server works when the owner says so', () => {
    for (const u of ['https://api.example.org/v1', 'https://8.8.8.8/v1', 'https://172.15.0.1/v1', 'https://172.32.0.1/v1', 'https://100.63.0.1/v1', 'https://100.128.0.1/v1', 'https://[2606:4700::1]/v1']) assert.doesNotThrow(() => make(u), u);
    assert.doesNotThrow(() => make('https://192.168.1.10/v1', { allowPrivateNetwork: true }));
    assert.doesNotThrow(() => make('https://metadata.google.internal/v1', { allowPrivateNetwork: true }), 'the owner can opt in — it is a decision, not a default');
    assert.doesNotThrow(() => createOpenAIRuntime({ sandboxRoot: '/workspace/tmp/x-res15-sb', model: 'm', auth: 'none', baseUrl: 'http://127.0.0.1:11434/v1' }), 'loopback needs no opt-in');
  });
});
