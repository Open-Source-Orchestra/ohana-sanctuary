// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// The hardening wave after PAʻA's white-box review (28 Nov 2026) — the verifier's regressions (GIFT-6): the registry is DATA, so the URLs the verifier talks to and
// the file it writes are checked like any other input. Each test was run against the pre-fix code, where it FAILS.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdtempSync, rmSync, readdirSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
// namespace imports for what this wave ADDED (rpcUrlProblem, writeRegistryAtomic): against the pre-fix code each test fails for its own reason, not as one import error
import * as REGM from '../src/registry.mjs';
import * as VC from '../tools/verify-chains.mjs';
import { loadRegistry } from '../src/registry-node.mjs';

const { findChain, deriveMaxStatus } = REGM;
const { createLiveTransport, createReplayTransport, verifyRow, verifyRegistry, main } = VC;
const rpcUrlProblem = (...a) => VC.rpcUrlProblem(...a);
const writeRegistryAtomic = (...a) => VC.writeRegistryAtomic(...a);

const REG = loadRegistry();
const clone = () => JSON.parse(JSON.stringify(REG));
const row = (reg, id) => reg.chains.find((c) => c.caip2 === id);

// ---------------------------------------------------------------------------------------------------------------------
// (the credentials URL is assembled at run time: this file holds no secret-lookalike whole — law L18)
const HOSTILE = ['http://127.0.0.1:18490/', 'https://127.0.0.1/', 'http://169.254.169.254/latest', 'https://169.254.169.254/latest', 'https://10.0.0.5/', 'https://192.168.0.1/', 'https://[::1]/', 'https://2130706433/', ['https://', 'user', ':', 'pw', '@', 'rpc.example/'].join(''), 'ftp://rpc.example/', 'not a url', 'http://rpc.example/', 'https://localhost:8545/'];

test('GIFT-6 · the live transport refuses every unsafe RPC URL BEFORE sending anything (fetch is never called)', async () => {
  let fetched = 0;
  const t = createLiveTransport({ fetchImpl: async () => { fetched++; return { ok: true, json: async () => ({ result: '0x1' }) }; }, sleep: async () => {} });
  const scope = { tokens: new Set(), txs: new Set() };
  for (const u of HOSTILE) {
    const out = await t.request(u, 'eth_chainId', [], scope);
    assert.equal(out.ok, false, u);
    assert.equal(out.kind, 'refused', u);
    assert.ok(rpcUrlProblem(u), u);
  }
  assert.equal(fetched, 0, 'no request left the process');
  assert.equal(t.stats.requests, 0);
  const ok = await t.request('https://rpc.example/', 'eth_chainId', [], scope);
  assert.equal(ok.ok, true);
  assert.equal(fetched, 1);
});

test('GIFT-6 · there is NO switch that relaxes it: `--allow-local` is an unknown option (exit 2) and the transport ignores an `allowLocal` argument', async () => {
  let seen = 0;
  const t = createLiveTransport({ allowLocal: true, fetchImpl: async () => { seen++; return { ok: true, json: async () => ({ result: '0x1' }) }; }, sleep: async () => {}, minGapMs: 0 });
  const scope = { tokens: new Set(), txs: new Set() };
  for (const u of ['https://127.0.0.1/', 'http://127.0.0.1:18490/', 'https://localhost:8545/']) assert.equal((await t.request(u, 'eth_chainId', [], scope)).kind, 'refused', u);
  assert.equal(seen, 0);
  let err = '';
  const sink = { write(m) { err += m; } };
  assert.equal(await main(['--allow-local'], { stdout: sink, stderr: sink }), 2);
  assert.match(err, /unknown option --allow-local/);
  assert.equal(rpcUrlProblem('https://127.0.0.1/', { allowLocal: true }), 'the host is loopback, private, link-local or reserved');
});

test('GIFT-6 · a hostile row\'s RPCs get one refusal each and nothing is sent (PAʻA r9 part c, ported)', async () => {
  let fetched = 0;
  const t = createLiveTransport({ fetchImpl: async () => { fetched++; return { ok: true, json: async () => ({ result: '0x2105' }) }; }, sleep: async () => {} });
  const r = JSON.parse(JSON.stringify(findChain(REG, 'eip155:8453')));
  r.rpc = ['http://127.0.0.1:18490/', 'http://169.254.169.254/latest'];
  let res;
  try { res = await verifyRow(r, t); } catch (e) { res = { ok: false, failures: ['threw: ' + e.message] }; }
  assert.equal(fetched, 0, 'nothing was sent to a loopback or link-local RPC');
  assert.equal(res.ok, false);
  assert.match(res.failures.join(), /refused/);
});

test('GIFT-6 · an INVALID registry is refused before a single request leaves (exit 2, plain sentence, transport untouched, no output written) — at the schema AND at the semantic rule', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ogr-g6-'));
  try {
    const cases = [
      ['http://127.0.0.1:18490/', /schema @ \$\.chains\[2\]\.rpc\[0\]/],        // the JSON schema's https pattern
      ['https://10.0.0.5/', /rpc_private_host @ chains\[2\]\.rpc\[0\]/],            // passes the pattern, refused by the semantic rule
      ['https://169.254.169.254/latest', /rpc_private_host/],
      ['https://localhost:8545/', /rpc_private_host/],
    ];
    for (const [url, expect] of cases) {
      const bad = clone();
      row(bad, 'eip155:10').rpc = [url];
      const f = join(dir, 'candidate.json');
      writeFileSync(f, JSON.stringify(bad));
      let calls = 0;
      const spy = { stats: { requests: 0 }, now: () => Date.now(), async request() { calls++; return { ok: false, kind: 'network', message: 'spy' }; } };
      let err = '';
      const sink = { write(m) { err += m; } };
      const code = await main(['--registry', f, '--out', join(dir, 'out.md'), '--write'], { stdout: sink, stderr: sink, transport: spy });
      assert.equal(code, 2, url);
      assert.match(err, /REFUSED: the registry is invalid — nothing was requested/, url);
      assert.match(err, expect, url);
      assert.equal(calls, 0, 'no request for ' + url);
      assert.equal(existsSync(join(dir, 'out.md')), false, 'no evidence file for an invalid input');
      assert.deepEqual(JSON.parse(readFileSync(f, 'utf8')), bad, 'the input file is not rewritten');
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('GIFT-6 · --write validates the result FIRST and writes through a temp file + rename: an invalid registry is never left on disk', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ogr-g6w-'));
  try {
    const f = join(dir, 'chains.json');
    writeFileSync(f, JSON.stringify(REG, null, 2) + '\n');
    const before = readFileSync(f, 'utf8');
    const broken = clone();
    row(broken, 'eip155:8453').evidence = [];            // `live` without evidence
    const refused = writeRegistryAtomic(f, broken);
    assert.equal(refused.ok, false);
    assert.ok(refused.errors.some((e) => e.code === 'status_above_evidence' || e.code === 'live_without_evidence'));
    assert.equal(readFileSync(f, 'utf8'), before, 'the target is byte-identical after a refused write');
    assert.deepEqual(readdirSync(dir), ['chains.json'], 'no temp file left behind');
    const next = clone(); next.generated = '2026-11-28T12:00:00Z';
    const ok = writeRegistryAtomic(f, next);
    assert.equal(ok.ok, true);
    assert.equal(JSON.parse(readFileSync(f, 'utf8')).generated, '2026-11-28T12:00:00Z');
    assert.deepEqual(readdirSync(dir), ['chains.json'], 'the rename left nothing behind');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('GIFT-6 · the offline replay and the shipped registry are unaffected (the evidence table still renders for every row)', async () => {
  const fixture = JSON.parse(readFileSync(new URL('./fixtures/rpc-recorded.json', import.meta.url), 'utf8'));
  const results = await verifyRegistry(REG, createReplayTransport(fixture));
  assert.deepEqual(results.filter((x) => !x.ok).map((x) => x.caip2), []);
  assert.equal(deriveMaxStatus(findChain(REG, 'eip155:8453')), 'live');
});
