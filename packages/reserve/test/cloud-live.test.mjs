// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// tools/cloud-live.mjs — the owner's live check — driven OFFLINE on its fileverse path, after PAʻA's review of 20 Dec 2026 (CLOUD-1 HIGH: the Pimlico key could reach stderr through
// viem's error text and the SDK's own console.error; CLOUD-5: --check-only deployed a portal). The "SDK" here is a stub handed in through `loadSdk` — a viem-shaped error whose message
// carries the RPC URL with the key, an Agent that console.error()s like the real one — plus the fake Agents client of helpers/fake-fileverse.mjs for the round trip. Nothing here reaches
// Sepolia, Pimlico or Pinata; the real SDK is never installed or imported by a test. Every secret in this file is built at run time from fragments (law L18).
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { main, buildDriver, scrub, safeError, quiet, readConfig, readWalletKey, portalStateFile, LiveError } from '../../../tools/cloud-live.mjs';
import { startFakeFileverse } from './helpers/fake-fileverse.mjs';
import { makeTmp, cleanupAfterAll } from './helpers/tmp.mjs';

cleanupAfterAll();
const KEY = '0x' + 'a1'.repeat(32); // obviously synthetic, generated here
const PIM = ['pim', '_', 'F4KEk3y'.repeat(4)].join(''); // a Pimlico-shaped key, from fragments
const JWT = ['eyJ', 'hbGciOiJIUzI1NiJ9', '.', 'eyJmYWtlIjp0cnVlfQ', '.', 'c2lnbmF0dXJl'.repeat(2)].join('');
const RPC_URL = ['https://api.pimlico.io/v2/sepolia/rpc?apikey=', PIM].join('');
const fakes = [];
after(async () => { for (const f of fakes) await f.close(); });

async function keyFile(mode = 0o600, content = KEY + '\n') { const d = await makeTmp('cl-live-key-'); const p = join(d, 'wallet.key'); writeFileSync(p, content, { mode }); chmodSync(p, mode); return p; }
async function configFile(block, mode = 0o600) { const d = await makeTmp('cl-live-cfg-'); const p = join(d, 'config.json'); writeFileSync(p, JSON.stringify({ fileverse: block }), { mode }); chmodSync(p, mode); return p; }
/** a viem-shaped error: name + a message that carries the request URL (src/errors/request.ts puts `URL: <url>` into HttpRequestError / RpcRequestError / TimeoutError) */
function viemError() { const e = new Error(`HTTP request failed.\n\nURL: ${RPC_URL}\nRequest body: {"method":"eth_getCode"}\n\nDetails: fetch failed\nVersion: viem@2.21.0`); e.name = 'HttpRequestError'; e.details = 'fetch failed'; e.metaMessages = [`URL: ${RPC_URL}`]; e.cause = new Error(`connect ECONNREFUSED ${RPC_URL}`); return e; }
/**
 * the stub SDK: Agent constructed from { chain, viemAccount, pimlicoAPIKey, storageProvider } like the real one; setupStorage() behaves as `mode` says —
 * 'throws' = console.error("Error deploying portal:", error) THEN throws the viem error (agent/index.js setupStorage's own shape) · 'fake' = delegates to the fake client
 */
function stubSdk({ mode = 'fake', fake = null } = {}) {
  const seen = { constructed: 0, setupStorage: 0, pinata: null, agentOpts: null };
  class Agent {
    constructor(opts) { seen.constructed++; seen.agentOpts = opts; this.opts = opts; }
    async setupStorage(ns) { seen.setupStorage++; if (mode === 'throws') { const e = viemError(); console.error('Error deploying portal:', e); throw e; } return fake.client.setupStorage(ns); }
    async create(bytes) { return fake.client.create(bytes); }
    async getFile(id) { return fake.client.getFile(id); }
  }
  class PinataStorageProvider { constructor(o) { seen.pinata = o; } }
  const load = async () => ({ agents: { Agent }, storage: { PinataStorageProvider }, viem: { privateKeyToAccount: (k) => { assert.equal(k, KEY, 'the key from the file reaches the account constructor'); return { address: '0x' + 'ab'.repeat(20) }; } } });
  return { load, seen };
}
/** run main with every channel captured: stdout, stderr, console.* — returns what the owner would have seen */
async function run(argv, env, { loadSdk, cwd }) {
  const seenOut = []; const seenErr = []; const seenConsole = [];
  const so = process.stdout.write.bind(process.stdout); const se = process.stderr.write.bind(process.stderr);
  const savedConsole = { error: console.error, warn: console.warn, log: console.log };
  process.stdout.write = (s) => { seenOut.push(String(s)); return true; };
  process.stderr.write = (s) => { seenErr.push(String(s)); return true; };
  console.error = (...a) => seenConsole.push(a.map(String).join(' ')); console.warn = console.error; console.log = console.error;
  let code = null; let error = null;
  try { code = await main(argv, env, { loadSdk, cwd }); } catch (e) { error = e; } finally {
    process.stdout.write = so; process.stderr.write = se; Object.assign(console, savedConsole);
  }
  return { code, error, out: seenOut.join(''), err: seenErr.join(''), console: seenConsole.join('\n'), all: seenOut.join('') + seenErr.join('') + seenConsole.join('\n') + (error ? error.message : '') };
}
async function fileverseSetup({ withState = true, gateway } = {}) {
  const f = await startFakeFileverse(); fakes.push(f);
  const cwd = await makeTmp('cl-live-cwd-');
  if (withState) { mkdirSync(join(cwd, 'creds')); writeFileSync(portalStateFile(cwd, 'ohana-test', 'sepolia'), JSON.stringify({ portalAddress: f.portalAddress, note: 'synthetic portal state; the tool never reads it, only asks whether it exists' })); }
  const sdkDir = await makeTmp('cl-live-sdk-');
  const cfg = await configFile({ chain: 'sepolia', namespace: 'ohana-test', sdkDir, walletKeyFile: await keyFile(), pimlicoApiKey: PIM, pinataJwt: JWT, pinataGateway: gateway ?? f.gateway });
  return { f, cwd, cfg, env: { OHANA_LIVE: '1', OHANA_CLOUD_CONFIG: cfg } };
}

describe('scrub() and safeError() — what an error may say on the owner\'s console (CLOUD-1)', () => {
  test('scrub: the apikey= value, Bearer tokens, key/token/jwt pairs, JWT-shaped strings, long hex and any 32+ character token are gone; short words and the shape stay; idempotent; never throws', () => {
    const s = scrub(`HTTP request failed. URL: ${RPC_URL} Details: fetch failed`);
    assert.ok(!s.includes(PIM) && !s.includes(PIM.slice(5, 20)), s); assert.match(s, /apikey=…/); assert.match(s, /HTTP request failed/); assert.match(s, /fetch failed/);
    assert.ok(!scrub(`Authorization: Bearer ${JWT}`).includes(JWT.slice(0, 12))); assert.match(scrub(`Bearer ${JWT}`), /Bearer …/);
    assert.ok(!scrub(`pinataJWT: ${JWT}`).includes('eyJ')); assert.ok(!scrub(`{"pimlicoAPIKey":"${PIM}"}`).includes(PIM));
    assert.ok(!scrub(`token=${'t'.repeat(12)}&x=1`).includes('t'.repeat(12))); assert.ok(!scrub(`secret: ${'s'.repeat(10)}`).includes('s'.repeat(10)));
    assert.ok(!scrub(`key ${KEY} leaked`).includes(KEY.slice(2, 20))); assert.ok(!scrub('a'.repeat(32)).includes('a'.repeat(32)));
    assert.equal(scrub('setupStorage failed: portal not found'), 'setupStorage failed: portal not found', 'plain words stay');
    assert.equal(scrub(scrub(`URL: ${RPC_URL}`)), scrub(`URL: ${RPC_URL}`), 'idempotent');
    assert.equal(scrub(null), ''); assert.equal(scrub(undefined), ''); assert.equal(scrub(42), '42');
  });
  test('safeError: NAME + scrubbed message cut to 300 characters — never the stack, the cause, viem\'s details or metaMessages', () => {
    const e = viemError();
    const s = safeError(e);
    assert.match(s, /^HttpRequestError: HTTP request failed/); assert.match(s, /apikey=…/);
    assert.ok(!s.includes(PIM.slice(0, 10)), 'the key is not in it'); assert.ok(!s.includes('ECONNREFUSED'), 'the cause is not in it'); assert.ok(!/\n\s+at /.test(s), 'no stack'); assert.ok(s.length <= 300 + 'HttpRequestError: '.length);
    assert.equal(safeError(null), 'Error'); assert.equal(safeError({ name: 'Weird Name!', message: 'x' }), 'WeirdName: x'); assert.equal(safeError(new Error('')), 'Error');
    assert.equal(safeError({ name: 'X', message: 'word '.repeat(300) }).length, 'X: '.length + 300, 'cut to 300 characters'); assert.equal(safeError({ name: 'X', message: 'y'.repeat(1000) }), 'X: …', 'a 1000-character token is a token: scrubbed whole');
  });
  test('quiet(): console.error/warn/log/info/debug/trace are silent inside and restored after, even when fn throws', async () => {
    const saved = console.error; const calls = [];
    console.error = (...a) => calls.push(a);
    try {
      assert.equal(await quiet(async () => { console.error('inside'); console.log('inside'); return 7; }), 7);
      await assert.rejects(() => quiet(async () => { console.error('inside'); throw new Error('boom'); }), /boom/);
      assert.equal(calls.length, 0, 'nothing reached the console from inside');
      console.error('after'); assert.equal(calls.length, 1, 'restored');
    } finally { console.error = saved; }
  });
});

describe('the fileverse path of the tool against the stub SDK — nothing of the key reaches any channel; --check-only deploys nothing', () => {
  test('a viem-shaped failure in setupStorage(): the SDK\'s console.error is silenced, the thrown LiveError and everything written carry the error NAME and a scrubbed URL — the Pimlico key, the JWT and the wallet key appear NOWHERE (CLOUD-1)', async () => {
    const { cwd, env } = await fileverseSetup({ withState: true });
    const sdk = stubSdk({ mode: 'throws' });
    const r = await run(['fileverse'], env, { loadSdk: sdk.load, cwd });
    assert.ok(r.error instanceof LiveError, 'refused with a LiveError'); assert.equal(r.error.exit, 1);
    assert.match(r.error.message, /setupStorage\(\) could not load the portal \(HttpRequestError: HTTP request failed/);
    assert.match(r.error.message, /apikey=…/, 'the URL shape stays, the key goes');
    for (const [what, frag] of [['Pimlico key', PIM], ['Pimlico key fragment', PIM.slice(4, 16)], ['JWT', JWT.slice(0, 20)], ['wallet key', KEY.slice(2, 30)]]) assert.ok(!r.all.includes(frag), `${what} reached a channel: ${r.all.slice(0, 200)}`);
    assert.equal(r.console, '', 'the SDK\'s console.error("Error deploying portal:", error) was silenced'); assert.equal(r.err, '', 'the tool itself wrote nothing to stderr (main throws; the bin wrapper prints the scrubbed line)');
    assert.equal(sdk.seen.setupStorage, 1); assert.equal(sdk.seen.constructed, 1);
    assert.equal(sdk.seen.agentOpts.pimlicoAPIKey, PIM, 'the key DID reach the Agent — it is the owner\'s to use, not to print'); assert.deepEqual(sdk.seen.pinata, { pinataJWT: JWT, pinataGateway: env_gateway(env) });
  });
  test('an SDK that cannot even be loaded or constructed → exit 1 with the error name, scrubbed', async () => {
    const { cwd, env } = await fileverseSetup();
    const r = await run(['fileverse'], env, { loadSdk: async () => { const e = new Error(`Cannot find module at ${RPC_URL}`); e.name = 'ERR_MODULE_NOT_FOUND'; e.code = 'ERR_MODULE_NOT_FOUND'; throw e; }, cwd });
    assert.equal(r.error?.exit, 1); assert.match(r.error.message, /could not be loaded or the Agent constructed \(ERR_MODULE_NOT_FOUND: Cannot find module/); assert.ok(!r.all.includes(PIM));
    const r2 = await run(['fileverse'], env, { loadSdk: async () => ({ agents: { Agent: class { constructor() { throw Object.assign(new Error(`bad key ${KEY}`), { name: 'InvalidPrivateKeyError' }); } } }, storage: { PinataStorageProvider: class {} }, viem: { privateKeyToAccount: () => ({}) } }), cwd });
    assert.equal(r2.error?.exit, 1); assert.match(r2.error.message, /InvalidPrivateKeyError/); assert.ok(!r2.all.includes(KEY.slice(2, 30)), 'the wallet key in the SDK\'s message is scrubbed');
  });
  test('--check-only (CLOUD-5): the Agent is constructed, setupStorage() is NEVER called, nothing is written; the output says whether the portal state exists and what a non-check run would do', async () => {
    for (const withState of [false, true]) {
      const { cwd, env, f } = await fileverseSetup({ withState });
      const sdk = stubSdk({ mode: 'throws' }); // would throw loudly if setupStorage were called
      const r = await run(['fileverse', '--check-only'], env, { loadSdk: sdk.load, cwd });
      assert.equal(r.error, null, r.error?.message); assert.equal(r.code, 0);
      assert.equal(sdk.seen.constructed, 1); assert.equal(sdk.seen.setupStorage, 0, 'setupStorage() not called in a check');
      assert.match(r.out, /Agent constructed, setupStorage\(\) NOT called/); assert.match(r.out, /check-only: nothing written, nothing deployed/);
      assert.match(r.out, withState ? /portal state .*: present — a run without --check-only will LOAD it/ : /portal state .*: absent — a run without --check-only will be REFUSED/);
      assert.equal(f.calls.length, 0, 'nothing reached the client'); assert.equal(f.requests.length, 0, 'nothing reached the gateway');
      assert.ok(!r.all.includes(PIM) && !r.all.includes(JWT.slice(0, 20)) && !r.all.includes(KEY.slice(2, 30)));
      assert.ok(!existsSync(join(cwd, 'creds')) || withState, 'no creds directory appeared');
    }
  });
  test('without --check-only and WITHOUT the portal state file → exit 3 refused before setupStorage(); the message names the file and says the tool deploys nothing', async () => {
    const { cwd, env } = await fileverseSetup({ withState: false });
    const sdk = stubSdk({ mode: 'throws' });
    const r = await run(['fileverse'], env, { loadSdk: sdk.load, cwd });
    assert.equal(r.error?.exit, 3); assert.match(r.error.message, /refused: no portal state at \.\/creds\/ohana-test-sepolia\.json/); assert.match(r.error.message, /deploys nothing/);
    assert.equal(sdk.seen.setupStorage, 0); assert.equal(sdk.seen.constructed, 1, 'the Agent was constructed (the SDK and the key file are proven) but never asked to deploy');
  });
  test('the full run with the portal state present: setupStorage() LOADS (once), ONE synthetic object goes up through the fake client and comes back equal, the fixture is written outside the repo, and no secret is in any channel or in the fixture', async () => {
    const { cwd, env, f } = await fileverseSetup({ withState: true });
    const sdk = stubSdk({ mode: 'fake', fake: f });
    const fixtures = await makeTmp('cl-live-fx-');
    const r = await run(['fileverse', '--fixtures', fixtures], env, { loadSdk: sdk.load, cwd });
    assert.equal(r.error, null, r.error?.message); assert.equal(r.code, 0);
    assert.equal(sdk.seen.setupStorage, 1); assert.deepEqual(f.calls.map((c) => c.op).slice(0, 2), ['setupStorage', 'create']);
    assert.match(r.out, /driver: \{.*"driver":"fileverse".*\}/); assert.match(r.out, /PUBLIC pin/); assert.match(r.out, /put: 1024 B → fileverse:0x/); assert.match(r.out, /get: 1024 B, sha256 [0-9a-f]{64} — equal/);
    const files = readdirSync(fixtures); assert.equal(files.length, 1); assert.match(files[0], /^cloud-live-fileverse-\d{4}-\d{2}-\d{2}\.json$/);
    const fx = JSON.parse(readFileSync(join(fixtures, files[0]), 'utf8'));
    assert.equal(fx.provider, 'fileverse'); assert.equal(fx.exposure, 'public-network'); assert.equal(fx.bytes, 1024); assert.match(fx.synthetic, /random bytes/); assert.match(fx.note, /no delete/);
    for (const frag of [PIM, JWT.slice(0, 20), KEY.slice(2, 30)]) { assert.ok(!r.all.includes(frag)); assert.ok(!JSON.stringify(fx).includes(frag)); }
    assert.ok(!f.calls.some((c) => ['update', 'delete', 'unpin'].includes(c.op)), 'never update/delete/unpin (law L5)');
  });
  test('the gates before anything loads: no OHANA_LIVE → 3; a secret-shaped argument (pim_…, eyJ…, 0x + 64 hex) → 3 and never echoed; gnosis without --i-mean-mainnet → 3; a loose config → 3; a loose or malformed wallet key file → 3; the SDK is never loaded', async () => {
    const { cwd, env, cfg } = await fileverseSetup();
    let loads = 0; const loadSdk = async () => { loads++; throw new Error('should not load'); };
    assert.equal((await run(['fileverse'], { OHANA_CLOUD_CONFIG: cfg }, { loadSdk, cwd })).error?.exit, 3);
    for (const a of [PIM, JWT, KEY, '--apikey=' + PIM, '--token', KEY.slice(2)]) { const r = await run(['fileverse', a], env, { loadSdk, cwd }); assert.equal(r.error?.exit, 3, a.slice(0, 6)); for (const frag of [PIM, JWT.slice(0, 20), KEY.slice(2, 30)]) assert.ok(!r.all.includes(frag), 'not echoed'); }
    const gnosis = await configFile({ chain: 'gnosis', namespace: 'ohana-test', sdkDir: cwd, walletKeyFile: await keyFile(), pimlicoApiKey: PIM, pinataJwt: JWT, pinataGateway: 'gw.example.test' });
    assert.equal((await run(['fileverse', '--check-only'], { OHANA_LIVE: '1', OHANA_CLOUD_CONFIG: gnosis }, { loadSdk, cwd })).error?.exit, 3, 'gnosis needs --i-mean-mainnet');
    assert.equal((await run(['fileverse', '--i-mean-mainnet'], { OHANA_LIVE: '1', OHANA_CLOUD_CONFIG: gnosis }, { loadSdk, cwd })).error?.exit, 3, '…and OHANA_MAINNET=1');
    const loose = await configFile({ chain: 'sepolia', namespace: 'ohana-test', sdkDir: cwd, walletKeyFile: await keyFile(), pimlicoApiKey: PIM, pinataJwt: JWT, pinataGateway: 'gw.example.test' }, 0o644);
    const rl = await run(['fileverse', '--check-only'], { OHANA_LIVE: '1', OHANA_CLOUD_CONFIG: loose }, { loadSdk, cwd }); assert.equal(rl.error?.exit, 3); assert.match(rl.error.message, /mode 644/);
    assert.throws(() => readConfig('relative.json', 'fileverse'), (e) => e.exit === 2); assert.throws(() => readConfig(cfg, 's3'), (e) => e.exit === 2 && /no "s3" block/.test(e.message));
    for (const [why, p] of [['loose', await keyFile(0o644)], ['not a key', await keyFile(0o600, 'secret-looking-text\n')], ['missing', '/nonexistent/wallet.key']]) { let e = null; try { readWalletKey(p); } catch (x) { e = x; } assert.equal(e?.exit, 3, why); assert.ok(!e.message.includes('secret-looking')); }
    const badKey = await configFile({ chain: 'sepolia', namespace: 'ohana-test', sdkDir: cwd, walletKeyFile: await keyFile(0o644), pimlicoApiKey: PIM, pinataJwt: JWT, pinataGateway: 'gw.example.test' });
    assert.equal((await run(['fileverse', '--check-only'], { OHANA_LIVE: '1', OHANA_CLOUD_CONFIG: badKey }, { loadSdk, cwd })).error?.exit, 3, 'the key file is checked before the SDK loads');
    assert.equal(typeof buildDriver, 'function');
    assert.equal(loads, 0, 'the SDK was never loaded by a refused run');
  });
});
/** the gateway named in a config file (the test reads it back from the 0600 file it wrote; the tool itself prints no config value) */
function env_gateway(env) { return JSON.parse(readFileSync(env.OHANA_CLOUD_CONFIG, 'utf8')).fileverse.pinataGateway; }
