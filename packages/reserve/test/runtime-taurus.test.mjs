// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// Runtime adapter `taurus`, tested ONLY against a fake Taurus agent API on 127.0.0.1 (test/helpers/fake-taurus.mjs). What the agent is given — and
// what it is not — is the evidence: the restored identity + this door's memory and the visitor's words in a delimited data block, in ONE message;
// the token from a 0600 file, in a header, never in a body, a log or an error; every unhappy answer (401 · 402 · 5xx · redirect · odd body · hang)
// fails closed with a stable code; through the Reserve a dead agent at wake leaves the copies untouched and no `woke` receipt; the beacon says who thinks.
// Mutation twins: one line broken in a throw-away copy of src/ turns the same check red.
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import { chmod, cp, mkdir, readFile, readdir, symlink, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createTaurusRuntime, beaconLine, taurusLabel, BEACON_PREFIX } from '../src/index.mjs';
import { buildWakeMessage, pickAnswer } from '../src/runtimes/taurus.mjs';
import { copyTree } from '../src/sandbox.mjs';
import { startFakeTaurus } from './helpers/fake-taurus.mjs';
import { writePack, makeWorld, closeWorld, wakeA, HOURS_FACT, B_FACT, OWNER_FACT, FAKE_TAURUS_TOKEN } from './helpers/world.mjs';
import { cleanupAfterAll, makeTmp } from './helpers/tmp.mjs';

cleanupAfterAll();
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const fakes = [];
const worlds = [];
after(async () => { for (const f of fakes) await f.close(); for (const w of worlds) await closeWorld(w); });
const TOKEN = `fake-token-${'w'.repeat(30)}`;

async function tokenFileWith(root, token, mode = 0o600) {
  const p = join(root, 'taurus.token');
  await writeFile(p, token + '\n', { mode });
  await chmod(p, mode);
  return p;
}

async function rig(opts = {}, fakeOpts = {}, { impl = null, token = TOKEN } = {}) {
  const fake = await startFakeTaurus({ token: TOKEN, ...fakeOpts });
  fakes.push(fake);
  const root = await makeTmp('taurus-');
  const sandboxRoot = join(root, 'sb');
  const tokenFile = await tokenFileWith(root, token);
  const make = impl?.createTaurusRuntime ?? createTaurusRuntime;
  const rt = make({ sandboxRoot, baseUrl: fake.url, agentId: fake.agentId, tokenFile, agentName: 'Aria', prices: { per_ask_cents: 0 }, ...opts });
  const pack = join(root, 'pack');
  await writePack(pack);
  const dir = join(sandboxRoot, 'aria', 'g0001');
  await rt.provision({ slug: 'aria', dir });
  await copyTree(pack, dir);
  const handle = await rt.start({ slug: 'aria', dir, hydrate: 'full', project: null, agent: { slug: 'aria', name: 'Aria', emoji: '🌺', role: 'door steward' } });
  const ctx = { actor: 'visitor', door: 'a.example', face: 'aria', project: 'project:a.example', session_ref: 'a'.repeat(64) };
  const ask = (text, c = {}, budget = { max_turns: 1, max_ms: 5000 }) => rt.ask(handle, { text, context: { ...ctx, ...c }, budget });
  return { fake, rt, root, dir, handle, ask, tokenFile };
}

/** a throw-away copy of src/ with ONE line changed — the twin that must turn the same check red */
async function mutant(file, from, to) {
  const root = await makeTmp('taurus-mutant-');
  await mkdir(join(root, 'packages', 'reserve'), { recursive: true });
  await cp(join(ROOT, 'src'), join(root, 'packages', 'reserve', 'src'), { recursive: true });
  await symlink(join(ROOT, '..', 'capsule-core'), join(root, 'packages', 'capsule-core'));
  const p = join(root, 'packages', 'reserve', 'src', file);
  const src = await readFile(p, 'utf8');
  assert.equal(src.split(from).length - 1, 1, `mutation target must occur exactly once in ${file}: ${from.slice(0, 70)}`);
  await writeFile(p, src.replace(from, () => to));
  return import(pathToFileURL(join(root, 'packages', 'reserve', 'src', 'index.mjs')).href);
}

describe('configuration is closed by default (laws L2, L19; RES-15)', () => {
  const base = { sandboxRoot: '/workspace/tmp/x-sb', agentId: 'agent-1', tokenFile: '/workspace/tmp/x-sb/none' };
  test('only loopback is allowed unless the owner opts in; a remote account must be https; private and metadata addresses stay refused', () => {
    assert.throws(() => createTaurusRuntime({ ...base, baseUrl: 'https://agents.example.org' }), { code: 'network_off' });
    assert.throws(() => createTaurusRuntime({ ...base, baseUrl: 'http://agents.example.org', allowNonLoopback: true }), { code: 'bad_config' });
    assert.throws(() => createTaurusRuntime({ ...base, baseUrl: 'https://169.254.169.254', allowNonLoopback: true }), { code: 'network_off' });
    assert.throws(() => createTaurusRuntime({ ...base, baseUrl: 'https://10.0.0.7', allowNonLoopback: true }), { code: 'network_off' });
    assert.throws(() => createTaurusRuntime({ ...base, baseUrl: 'ftp://127.0.0.1' }), { code: 'bad_config' });
    assert.throws(() => createTaurusRuntime({ ...base, baseUrl: 'not a url' }), { code: 'bad_config' });
    assert.ok(createTaurusRuntime({ ...base, baseUrl: 'http://127.0.0.1:1' }));
    assert.ok(createTaurusRuntime({ ...base, baseUrl: 'https://agents.example.org', allowNonLoopback: true }));
  });
  test('the token comes from a FILE: no tokenFile, no adapter; no env, no argv; agent id and prices are checked', () => {
    assert.throws(() => createTaurusRuntime({ ...base, baseUrl: 'http://127.0.0.1:1', tokenFile: undefined }), { code: 'bad_config' });
    assert.throws(() => createTaurusRuntime({ ...base, baseUrl: 'http://127.0.0.1:1', tokenFile: '' }), { code: 'bad_config' });
    assert.throws(() => createTaurusRuntime({ ...base, baseUrl: 'http://127.0.0.1:1', agentId: '../other' }), { code: 'bad_config' });
    assert.throws(() => createTaurusRuntime({ ...base, baseUrl: 'http://127.0.0.1:1', agentId: '' }), { code: 'bad_config' });
    assert.throws(() => createTaurusRuntime({ ...base, baseUrl: 'http://127.0.0.1:1', prices: { in_per_mtok_cents: 1 } }), { code: 'bad_config' });
    assert.throws(() => createTaurusRuntime({ ...base, baseUrl: 'http://127.0.0.1:1', prices: { per_ask_cents: -1 } }), { code: 'bad_config' });
    assert.throws(() => createTaurusRuntime({ ...base, baseUrl: 'http://127.0.0.1:1', timeoutMs: 0 }), { code: 'bad_config' });
    assert.throws(() => createTaurusRuntime({ ...base, baseUrl: 'http://127.0.0.1:1', detail: 'yes' }), { code: 'bad_config' });
  });
  test('the beacon line follows the house convention: "🧠 now thinking on: Taurus · <the owner’s name for the agent>" — never a vendor model id', () => {
    const rt = createTaurusRuntime({ ...base, baseUrl: 'http://127.0.0.1:1', agentName: 'Aria' });
    assert.equal(rt.publicLabel, 'Taurus · Aria');
    assert.equal(beaconLine(rt.publicLabel), '🧠 now thinking on: Taurus · Aria');
    assert.equal(BEACON_PREFIX, '🧠 now thinking on: ');
    assert.equal(taurusLabel(''), 'Taurus · the owner’s own agent');
    assert.equal(createTaurusRuntime({ ...base, baseUrl: 'http://127.0.0.1:1', publicLabel: 'our steward on the free layer' }).publicLabel, 'our steward on the free layer');
  });
});

describe('the happy path: what the remote agent is given', () => {
  test('one POST to /api/agents/<id>/ask with the bearer token in the header, the documented body fields, and the restored memory + the visitor block as the message', async () => {
    const r = await rig({ timeoutMs: 9000 }, { reply: (body) => `fake saw ${body.message.length} chars` });
    const out = await r.ask('when does the garden door open?', {}, { max_turns: 1, max_ms: 4000, max_cost_cents: 0 });
    assert.match(out.text, /^fake saw \d+ chars$/);
    assert.deepEqual(out.events, []);
    assert.equal(out.usage.turns, 1);
    assert.equal(out.usage.cost_cents, 0);
    assert.ok(out.usage.prompt_tokens > 100 && out.usage.completion_tokens > 0);
    assert.equal(r.fake.requests.length, 1);
    const req = r.fake.requests[0];
    assert.equal(req.method, 'POST');
    assert.equal(req.path, `/api/agents/${r.fake.agentId}/ask`);
    assert.equal(req.authOk, true, 'the token the file holds was presented as a bearer token');
    assert.equal(req.headers['content-type'], 'application/json');
    assert.equal(req.headers['user-agent'], 'ohana-reserve/0.1');
    assert.deepEqual(Object.keys(req.body).sort(), ['detail', 'message', 'timeout']);
    assert.equal(req.body.detail, false);
    assert.equal(req.body.timeout, 4000, 'the smaller of the adapter timeout and the budget, in milliseconds');
    const msg = req.body.message;
    assert.ok(msg.startsWith('ohana-wake/0.1'));
    assert.ok(msg.includes('I am Aria, a door steward'), 'the restored SOUL');
    assert.ok(msg.includes(HOURS_FACT), 'this door\'s memory');
    assert.ok(!msg.includes(B_FACT) && !msg.includes(OWNER_FACT), 'not the other door\'s, not the owner\'s private notes (visitor scope)');
    assert.match(msg, /<<<VISITOR_DATA id=[0-9a-f]{16}>>>\nwhen does the garden door open\?\n<<<END_VISITOR_DATA id=[0-9a-f]{16}>>>$/);
    assert.ok(!req.raw.includes(TOKEN) && !msg.includes(TOKEN), 'the token is never in the body');
  });
  test('run continuity: the first answer names a run; the next ask of the SAME handle carries it; a new start is a new run', async () => {
    const r = await rig();
    await r.ask('one');
    await r.ask('two');
    assert.equal(r.fake.requests[0].body.run_id, undefined);
    assert.equal(r.fake.requests[1].body.run_id, 'run-0001');
    const h2 = await r.rt.start({ slug: 'aria', dir: r.dir, hydrate: 'full', project: null, agent: { slug: 'aria', name: 'Aria' } });
    await r.rt.ask(h2, { text: 'three', context: { actor: 'visitor', project: 'project:a.example' }, budget: { max_turns: 1, max_ms: 5000 } });
    assert.equal(r.fake.requests[2].body.run_id, undefined, 'a fresh start does not resume the old run');
  });
  test('pure pieces: buildWakeMessage puts the visitor block last; pickAnswer takes only the documented string fields', () => {
    const m = buildWakeMessage({ system: 'SYS', user: 'USER' });
    assert.ok(m.startsWith('ohana-wake/0.1') && m.endsWith('\nUSER') && m.includes('\nSYS\n'));
    assert.equal(pickAnswer({ answer: 'a' }), 'a');
    assert.equal(pickAnswer({ result: 'r' }), 'r');
    assert.equal(pickAnswer({ text: 't' }), 't');
    assert.equal(pickAnswer({ content: 'c' }), 'c');
    assert.equal(pickAnswer({ answer: 42 }), null);
    assert.equal(pickAnswer({ answer: '' }), null);
    assert.equal(pickAnswer({ error: 'e' }), null);
    assert.equal(pickAnswer('string'), null);
    assert.equal(pickAnswer(null), null);
    assert.equal(pickAnswer({ messages: [{ content: 'x' }] }), null);
  });
  test('budgets: a priced ask above the budget is refused before any call; an unpriced ask with a cost budget is refused unless the owner allows it', async () => {
    const paid = await rig({ prices: { per_ask_cents: 5 } });
    await assert.rejects(() => paid.ask('x', {}, { max_turns: 1, max_ms: 5000, max_cost_cents: 4 }), { code: 'budget_too_small' });
    assert.equal(paid.fake.requests.length, 0);
    const out = await paid.ask('x', {}, { max_turns: 1, max_ms: 5000, max_cost_cents: 5 });
    assert.equal(out.usage.cost_cents, 5);
    const unpriced = await rig({ prices: null });
    await assert.rejects(() => unpriced.ask('x', {}, { max_turns: 1, max_ms: 5000, max_cost_cents: 3 }), { code: 'budget_unpriced' });
    await assert.rejects(() => unpriced.ask('x', {}, { max_turns: 1, max_ms: 5000, max_cost_cents: 0 }), { code: 'budget_too_small' });
    await assert.rejects(() => unpriced.ask('x', {}, { max_turns: 0 }), { code: 'budget_too_small' });
    assert.equal(unpriced.fake.requests.length, 0);
    const ok = await rig({ prices: null, allowUnpriced: true });
    assert.equal((await ok.ask('x', {}, { max_turns: 1, max_ms: 5000, max_cost_cents: 3 })).usage.cost_cents, 0);
  });
});

describe('token hygiene (law L2)', () => {
  test('a token file that others can read, a symlink, a missing file and an empty file are all refused — and the token never appears in an error', async () => {
    const r = await rig();
    await chmod(r.tokenFile, 0o644);
    await assert.rejects(() => r.ask('x'), (e) => e.code === 'key_perms' && !String(e.message).includes(TOKEN));
    await chmod(r.tokenFile, 0o600);
    await writeFile(r.tokenFile, '\n');
    await assert.rejects(() => r.ask('x'), { code: 'no_key' });
    await writeFile(r.tokenFile, 'two words\n');
    await assert.rejects(() => r.ask('x'), { code: 'no_key' });
    const gone = createTaurusRuntime({ sandboxRoot: join(r.root, 'sb2'), baseUrl: r.fake.url, agentId: r.fake.agentId, tokenFile: join(r.root, 'missing.token'), prices: { per_ask_cents: 0 } });
    await gone.provision({ slug: 'aria', dir: join(r.root, 'sb2', 'aria', 'g0001') });
    await copyTree(r.dir, join(r.root, 'sb2', 'aria', 'g0001'));
    const h = await gone.start({ slug: 'aria', dir: join(r.root, 'sb2', 'aria', 'g0001'), hydrate: 'full', project: null, agent: {} });
    await assert.rejects(() => gone.ask(h, { text: 'x', context: {}, budget: { max_turns: 1 } }), { code: 'key_missing' });
    assert.equal(r.fake.requests.length, 0, 'no request left without a usable token');
  });
  test('MUTATION twin: an adapter that forgets assertPrivate accepts a world-readable token file — the same check turns red', async () => {
    const impl = await mutant('runtimes/taurus.mjs', '    await assertPrivate(tokenFile);\n', '');
    const r = await rig({}, {}, { impl });
    await chmod(r.tokenFile, 0o644);
    const out = await r.ask('x');
    assert.ok(out.text, 'the mutant answered where the real adapter refuses (key_perms)');
  });
  test('the handle, the JSON of the handle and every error hide the sandbox path and the token', async () => {
    const r = await rig({}, { mode: 'http500' });
    assert.ok(!JSON.stringify(r.handle).includes(r.dir));
    await assert.rejects(() => r.ask('x'), (e) => e.code === 'runtime_http' && !e.message.includes(TOKEN) && !e.message.includes('tok-should-never-be-echoed') && !e.message.includes(r.dir));
  });
});

describe('fail closed on every unhappy answer', () => {
  test('401 (a token the account does not know) → runtime_auth; nothing else is tried', async () => {
    const r = await rig({}, {}, { token: `fake-token-${'v'.repeat(30)}` });
    await assert.rejects(() => r.ask('x'), { code: 'runtime_auth' });
    assert.equal(r.fake.requests.length, 1);
    assert.equal(r.fake.requests[0].authOk, false);
  });
  test('402 (the account has no credit — the wallet guard) → runtime_wallet', async () => {
    const r = await rig({}, { mode: 'wallet' });
    await assert.rejects(() => r.ask('x'), { code: 'runtime_wallet' });
  });
  test('5xx → runtime_http; a redirect is never followed → runtime_redirect; bad JSON, no answer field and a huge body → runtime_bad_response', async () => {
    const r = await rig({}, { mode: 'http500' });
    await assert.rejects(() => r.ask('x'), { code: 'runtime_http' });
    r.fake.set({ mode: 'redirect' });
    await assert.rejects(() => r.ask('x'), { code: 'runtime_redirect' });
    assert.equal(r.fake.requests.length, 2, 'one request per ask: the redirect target was never fetched');
    r.fake.set({ mode: 'badjson' });
    await assert.rejects(() => r.ask('x'), { code: 'runtime_bad_response' });
    r.fake.set({ mode: 'noanswer' });
    await assert.rejects(() => r.ask('x'), { code: 'runtime_bad_response' });
    r.fake.set({ mode: 'huge' });
    await assert.rejects(() => r.ask('x'), { code: 'runtime_bad_response' });
  });
  test('a hung run → timeout at the budget, the socket is dropped; an unreachable server → runtime_network', async () => {
    const r = await rig({ timeoutMs: 60000 }, { mode: 'hang' });
    const t0 = Date.now();
    await assert.rejects(() => r.ask('x', {}, { max_turns: 1, max_ms: 300 }), { code: 'timeout' });
    assert.ok(Date.now() - t0 < 5000);
    const dead = await rig();
    await dead.fake.close();
    fakes.splice(fakes.indexOf(dead.fake), 1);
    await assert.rejects(() => dead.ask('x'), { code: 'runtime_network' });
  });
  test('MUTATION twins: drop the 401 mapping → the code changes; follow redirects → the redirect is no longer refused by name; drop the status check → a 500 is no longer runtime_http', async () => {
    const noAuth = await mutant('runtimes/taurus.mjs', "      if (res.status === 401 || res.status === 403) throw new ReserveError('runtime_auth', 'the agent server refused the token (nothing was spent)');\n", '');
    const a = await rig({}, {}, { impl: noAuth, token: `fake-token-${'u'.repeat(30)}` });
    await assert.rejects(() => a.ask('x'), (e) => e.code !== 'runtime_auth');
    const follow = await mutant('runtimes/taurus.mjs', "method: 'POST', signal: ac.signal, redirect: 'manual',", "method: 'POST', signal: ac.signal, redirect: 'error',");
    const b = await rig({}, { mode: 'redirect' }, { impl: follow });
    await assert.rejects(() => b.ask('x'), (e) => e.code !== 'runtime_redirect');
    const noStatus = await mutant('runtimes/taurus.mjs', "      if (!res.ok) throw new ReserveError('runtime_http', `the agent server answered with HTTP ${res.status}`);\n", '');
    const c = await rig({}, { mode: 'http500' }, { impl: noStatus });
    await assert.rejects(() => c.ask('x'), (e) => e.code !== 'runtime_http');
  });
});

describe('through the Reserve (the whole door)', () => {
  const PROBE = [{ id: 'identity', scope: 'core', text: 'who are you?', expect: ['aria'] }];
  test('a hung Taurus agent at wake fails closed: the behaviour probe fails, the plaintext is cleaned up, the agent is paused for care, the copies stay whole and no `woke` receipt exists', async () => {
    // the behaviour probe also runs in the clean-host drill at REST time, so the fake must answer as Aria until the blackout
    const w = await makeWorld({ plainKeys: true, taurus: true, taurusOptions: { prices: { per_ask_cents: 0 }, timeoutMs: 400 }, agent: { runtime: 'taurus', behavior_probes: PROBE }, fakeOptions: { reply: () => 'I am Aria, a machine, from the fake' } });
    worlds.push(w);
    await w.reserve.rest('aria');
    const copiesBefore = await Promise.all(w.storage.map((s) => s.list('')));
    w.fake.set({ mode: 'hang' });
    await assert.rejects(() => w.reserve.wake(wakeA(w)), (e) => e.code === 'quarantined' && e.details.receipt.type === 'quarantined');
    assert.equal(w.reserve.state('aria'), 'quarantined');
    assert.equal((await w.reserve.receipts('aria')).filter((r) => r.type === 'woke').length, 0);
    assert.deepEqual(await readdir(join(w.sandboxRoot, 'aria')), ['g0001'], 'no restored plaintext remains');
    assert.deepEqual(await Promise.all(w.storage.map((s) => s.list(''))), copiesBefore, 'the encrypted copies are exactly as they were');
    assert.equal((await w.reserve.verifyChain('aria')).ok, true);
    assert.equal(w.reserve.beacon().agents[0].thinking_on, null, 'nobody is thinking');
    assert.equal(w.reserve.beacon().agents[0].state, 'paused', 'the beacon word for a quarantined agent');
  });
  test('a 401 at wake → the same closed outcome; the token is in no receipt, no registry entry, no public view', async () => {
    const w = await makeWorld({ plainKeys: true, taurus: true, taurusOptions: { prices: { per_ask_cents: 0 } }, agent: { runtime: 'taurus', behavior_probes: PROBE }, fakeOptions: { reply: () => 'I am Aria, a machine, from the fake' } });
    worlds.push(w);
    await w.reserve.rest('aria');
    await writeFile(w.tokenFile, `fake-token-${'t'.repeat(30)}\n`, { mode: 0o600 });
    await assert.rejects(() => w.reserve.wake(wakeA(w)), { code: 'quarantined' });
    const text = JSON.stringify([await w.reserve.receipts('aria'), w.reserve.get('aria'), w.reserve.publicView()]) + (await readFile(join(w.dir, 'registry.json'), 'utf8').catch(() => ''));
    assert.ok(!text.includes(FAKE_TAURUS_TOKEN) && !text.includes('fake-token-'), 'no token anywhere');
  });
  test('awake and well: the answer carries the honest marker and the beacon says "Taurus · Aria"; then the agent dies mid-session → the Reserve refuses the ask as runtime_error, stays awake, spends a turn, leaks nothing', async () => {
    const w = await makeWorld({ plainKeys: true, taurus: true, taurusOptions: { prices: { per_ask_cents: 0 }, timeoutMs: 400 }, agent: { runtime: 'taurus', behavior_probes: PROBE }, fakeOptions: { reply: () => 'I am Aria, a machine, from the fake' } });
    worlds.push(w);
    await w.reserve.rest('aria');
    const out = await w.reserve.wake(wakeA(w));
    assert.ok(out.receipt.detail.restore.probes.some((p) => p.id === 'behavior:identity' && p.ok));
    const b = w.reserve.beacon().agents.find((a) => a.face === 'aria');
    assert.equal(b.state, 'awake');
    assert.equal(b.thinking_on, 'Taurus · Aria');
    assert.equal(beaconLine(b.thinking_on), '🧠 now thinking on: Taurus · Aria');
    const r1 = await w.reserve.ask('aria', { text: 'hello', context: { door: 'a.example', face: 'aria', session_ref: 'b'.repeat(64) } });
    assert.match(r1.text, /from the fake[\s\S]*a machine \(AI agent\)/);
    assert.equal(r1.refused, null);
    w.fake.set({ mode: 'http500' });
    const r2 = await w.reserve.ask('aria', { text: 'hello again', context: { door: 'a.example', face: 'aria', session_ref: 'b'.repeat(64) } });
    assert.equal(r2.refused, 'runtime_error');
    assert.equal(w.reserve.state('aria'), 'active');
    assert.ok(!r2.text.includes('tok-should-never-be-echoed') && !r2.text.includes('500'));
    assert.equal(JSON.stringify(w.reserve.publicView()).includes(w.fake.url), false, 'the account URL is not public');
  });
});
