// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// tools/verify-chains.mjs: read-only allowlist, ≤ 1 req/s per RPC domain, timeouts, UA, offline replay that FAILS CLOSED, and
// detection of every kind of chain/token drift (mutated fixtures). The network is never touched: live-transport tests use a fake fetch.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import {
  assertReadOnly, ReadOnlyViolation, READ_ONLY_METHODS, createLiveTransport, createReplayTransport, createRecordingTransport, verifyRegistry, verifyRow,
  applyToRegistry, renderMarkdown, rpcKey, registrableDomain, normalizeForFixture, USER_AGENT, AUTH_STATE_PROBE, MIN_GAP_MS, main,
} from '../tools/verify-chains.mjs';
import { loadRegistry, validateRegistryFull } from '../src/registry-node.mjs';
import { validateRegistry, findChain, statusCounts } from '../src/registry.mjs';
import { selector, SIG } from '../src/evm.mjs';

const REG = loadRegistry();
const fixture = () => JSON.parse(readFileSync(new URL('./fixtures/rpc-recorded.json', import.meta.url), 'utf8'));
const FIXTURE_PATH = new URL('./fixtures/rpc-recorded.json', import.meta.url).pathname;
const base = findChain(REG, 'eip155:8453');
const baseTok = base.tokens[0];
const scope = { tokens: new Set([baseTok.address.toLowerCase()]), txs: new Set(['0x' + 'ab'.repeat(32)]) };
const call = (data, to = baseTok.address) => ['eth_call', [{ to, data }, 'latest']];

test('the read-only allowlist: exactly six methods, and nothing that can move or sign anything', () => {
  assert.deepEqual([...READ_ONLY_METHODS].sort(), ['eth_blockNumber', 'eth_call', 'eth_chainId', 'eth_getBlockByNumber', 'eth_getCode', 'eth_getTransactionReceipt']);
  assert.ok(Object.isFrozen(READ_ONLY_METHODS));
  assert.doesNotThrow(() => assertReadOnly('eth_chainId', [], scope));
  assert.doesNotThrow(() => assertReadOnly('eth_blockNumber', [], scope));
  assert.doesNotThrow(() => assertReadOnly('eth_getBlockByNumber', ['latest', false], scope));
  assert.doesNotThrow(() => assertReadOnly('eth_getCode', [baseTok.address, 'latest'], scope));
  for (const sig of [SIG.name, SIG.symbol, SIG.decimals, SIG.totalSupply, SIG.version, SIG.domainSeparator]) assert.doesNotThrow(() => assertReadOnly(...call(selector(sig)).slice(0, 1), call(selector(sig))[1], scope));
  assert.doesNotThrow(() => assertReadOnly('eth_call', [{ to: baseTok.address, data: AUTH_STATE_PROBE }, 'latest'], scope));
  assert.doesNotThrow(() => assertReadOnly('eth_getTransactionReceipt', ['0x' + 'AB'.repeat(32)], scope));
});

test('everything else is refused BEFORE any request: sends, signs, accounts, balances, state overrides, non-token targets, other selectors', () => {
  const refuse = (m, p) => assert.throws(() => assertReadOnly(m, p, scope), ReadOnlyViolation, `${m} ${JSON.stringify(p).slice(0, 60)}`);
  for (const m of ['eth_sendRawTransaction', 'eth_sendTransaction', 'eth_sign', 'personal_sign', 'eth_signTypedData_v4', 'eth_accounts', 'eth_requestAccounts', 'eth_getBalance', 'eth_estimateGas', 'eth_gasPrice', 'eth_getLogs', 'eth_getTransactionByHash', 'debug_traceTransaction', 'wallet_switchEthereumChain', 'web3_clientVersion']) refuse(m, []);
  refuse('eth_getBlockByNumber', ['latest', true]);          // full transactions (could carry addresses)
  refuse('eth_getBlockByNumber', ['0x10', false]);
  refuse('eth_getCode', ['0x' + '11'.repeat(20), 'latest']);  // not a registry token
  refuse('eth_getCode', [baseTok.address, 'pending']);
  refuse('eth_call', [{ to: '0x' + '11'.repeat(20), data: selector(SIG.symbol) }, 'latest']);
  refuse('eth_call', [{ to: baseTok.address, data: selector(SIG.transfer) }, 'latest']);
  refuse('eth_call', [{ to: baseTok.address, data: selector(SIG.balanceOf) + '00'.repeat(32) }, 'latest']);
  refuse('eth_call', [{ to: baseTok.address, data: selector(SIG.symbol), from: '0x' + '22'.repeat(20) }, 'latest']);
  refuse('eth_call', [{ to: baseTok.address, data: selector(SIG.symbol), value: '0x1' }, 'latest']);
  refuse('eth_call', [{ to: baseTok.address, data: selector(SIG.symbol) }, 'latest', { [baseTok.address]: { code: '0x' } }]); // state override
  refuse('eth_call', [{ to: baseTok.address, data: selector(SIG.symbol) }, 'pending']);
  refuse('eth_getTransactionReceipt', ['0x' + 'cd'.repeat(32)]);
  refuse('eth_chainId', ['extra']);
});

test('the live transport refuses a forbidden method WITHOUT calling fetch (no request ever leaves)', async () => {
  let fetched = 0;
  const tr = createLiveTransport({ fetchImpl: async () => { fetched++; return { ok: true, json: async () => ({ result: '0x1' }) }; }, sleep: async () => {} });
  await assert.rejects(tr.request('https://rpc.example/', 'eth_sendRawTransaction', ['0x00'], scope), ReadOnlyViolation);
  await assert.rejects(tr.request('https://rpc.example/', 'eth_call', [{ to: '0x' + '33'.repeat(20), data: '0x' }, 'latest'], scope), ReadOnlyViolation);
  assert.equal(fetched, 0);
});

test('the live transport: polite UA, JSON-RPC POST, a hard timeout, and classifies reverts vs transport failures', async () => {
  const seen = [];
  const tr = createLiveTransport({
    sleep: async () => {},
    fetchImpl: async (url, init) => {
      seen.push({ url, init });
      const body = JSON.parse(init.body);
      if (url.includes('revert')) return { ok: true, json: async () => ({ jsonrpc: '2.0', id: 1, error: { code: 3, message: 'execution reverted' } }) };
      if (url.includes('http500')) return { ok: false, status: 500, json: async () => ({}) };
      if (url.includes('hang')) return new Promise((_, rej) => init.signal.addEventListener('abort', () => rej(Object.assign(new Error('aborted'), { name: 'AbortError' }))));
      return { ok: true, json: async () => ({ jsonrpc: '2.0', id: body.id, result: '0x2105' }) };
    },
    timeoutMs: 30,
  });
  const ok = await tr.request('https://rpc.example/', 'eth_chainId', [], scope);
  assert.deepEqual(ok, { ok: true, result: '0x2105' });
  assert.equal(seen[0].init.headers['user-agent'], USER_AGENT);
  assert.match(USER_AGENT, /read-only/);
  assert.equal(seen[0].init.method, 'POST');
  assert.deepEqual(JSON.parse(seen[0].init.body), { jsonrpc: '2.0', id: 1, method: 'eth_chainId', params: [] });
  assert.equal((await tr.request('https://revert.example/', 'eth_chainId', [], scope)).kind, 'revert');
  assert.equal((await tr.request('https://http500.example/', 'eth_chainId', [], scope)).kind, 'http');
  assert.equal((await tr.request('https://hang.example/', 'eth_chainId', [], scope)).kind, 'timeout');
});

test('RATE LIMIT: ≤ 1 request/s per registrable domain (sub-domains share one budget); other domains do not wait', async () => {
  let clock = 1_000_000;
  const sleeps = [];
  const starts = [];
  const tr = createLiveTransport({
    now: () => clock,
    sleep: async (ms) => { sleeps.push(ms); clock += ms; },
    fetchImpl: async (url) => { starts.push([new URL(url).hostname, clock]); clock += 40; return { ok: true, json: async () => ({ result: '0x1' }) }; },
  });
  const urls = ['https://a.publicnode.com/', 'https://b.publicnode.com/', 'https://a.publicnode.com/', 'https://c.publicnode.com/', 'https://other.example/'];
  await Promise.all(urls.map((u) => tr.request(u, 'eth_chainId', [], scope)));
  const pn = starts.filter(([h]) => h.endsWith('publicnode.com')).map(([, t]) => t);
  assert.equal(pn.length, 4);
  for (let i = 1; i < pn.length; i++) assert.ok(pn[i] - pn[i - 1] >= MIN_GAP_MS, `gap ${pn[i] - pn[i - 1]}ms between publicnode requests`);
  assert.deepEqual(tr.stats.byDomain, { 'publicnode.com': 4, 'other.example': 1 });
  assert.equal(registrableDomain('worldchain-mainnet.g.alchemy.com'), 'alchemy.com');
  assert.equal(registrableDomain('localhost'), 'localhost');
  assert.equal(MIN_GAP_MS, 1000);
});

test('OFFLINE replay verifies every row of the shipped registry, with no network and no exceptions', async () => {
  const tr = createReplayTransport(fixture());
  const results = await verifyRegistry(REG, tr);
  assert.deepEqual(results.filter((r) => !r.ok).map((r) => [r.caip2, r.failures]), []);
  assert.ok(results.filter((r) => !r.skipped).length >= 30);
  const md = renderMarkdown(results, { at: '2026-11-28T00:00:00Z', requests: tr.stats.requests });
  assert.match(md, /\| Base \| 8453 \| https:\/\/mainnet\.base\.org \| 8453 \|/);
  assert.match(md, /Settlement evidence/);
  assert.match(md, /AuthorizationUsed/);
  assert.match(md, /Not verified onchain \(non-EVM\)/);
});

test('OFFLINE FAILS CLOSED: an unrecorded request is a failure, never a guess; the fixture carries no wallet addresses', async () => {
  const fx = fixture();
  const url = REG.chains.find((c) => c.caip2 === 'eip155:10').rpc[0];
  delete fx.responses[url][rpcKey('eth_chainId', [])];
  const r = (await verifyRegistry(REG, createReplayTransport(fx), { only: ['eip155:10'] }))[0];
  assert.equal(r.ok, false);
  assert.match(r.failures.join(), /no recorded response|offline/);
  assert.throws(() => createReplayTransport({}), /fixture/);
  assert.throws(() => createReplayTransport({ spec: 'ohana-gift-rpc-fixture/0.1', responses: {}, recorded_at: 'never' }), /recorded_at/);
  // L21: the recorded receipt keeps only topic0 of each log; no 32-byte address-padded topic survives anywhere
  const text = JSON.stringify(fx);
  for (const field of ['"miner"', '"logsBloom"', '"transactions"', '"from"', '"contractAddress"']) assert.ok(!text.includes(field), 'fixture must not carry ' + field);
  const rec = Object.values(fx.responses).flatMap((m) => Object.entries(m)).find(([k]) => k.startsWith('eth_getTransactionReceipt'));
  assert.ok(rec[1].result.logs.every((l) => l.topics.length === 1), 'receipt logs are redacted to topic0');
  assert.ok(!('from' in rec[1].result));
});

test('recording normalisation drops wallet-bearing fields (blocks → number+timestamp; receipts → status/to/block/logs[topic0,data])', () => {
  assert.deepEqual(normalizeForFixture('eth_getBlockByNumber', { number: '0x1', timestamp: '0x2', miner: '0xabc', transactions: [] }), { number: '0x1', timestamp: '0x2' });
  const r = normalizeForFixture('eth_getTransactionReceipt', { status: '0x1', to: '0xt', from: '0xf', blockNumber: '0x5', logs: [{ address: '0xa', topics: ['0xt0', '0xpayer', '0xpayee'], data: '0x10' }] });
  assert.deepEqual(r.logs, [{ address: '0xa', topics: ['0xt0'], data: '0x10' }]);
  assert.ok(!('from' in r));
});

// --- drift detection: mutate the recorded chain state and check that the verifier SEES it ---------------------------------
function mutated(mutate, caip2 = 'eip155:8453') {
  const fx = fixture();
  const row = findChain(REG, caip2);
  const url = row.rpc[0];
  const get = (method, params) => fx.responses[url][rpcKey(method, params)];
  mutate({ fx, url, row, get, tok: row.tokens[0] });
  return verifyRow(row, createReplayTransport(fx));
}
const callKey = (sig, tok) => rpcKey('eth_call', [{ to: tok.address, data: selector(sig) }, 'latest']);
const word = (n) => '0x' + BigInt(n).toString(16).padStart(64, '0');
const drift = [
  ['wrong chain id', ({ get }) => { get('eth_chainId', []).result = '0x1'; }, /chain id 1/],
  ['stale block (halted chain)', ({ get }) => { get('eth_getBlockByNumber', ['latest', false]).result.timestamp = '0x1'; }, /old|halted/],
  ['no code at the token', ({ fx, url, tok }) => { fx.responses[url][rpcKey('eth_getCode', [tok.address, 'latest'])].result = '0x'; }, /no contract code/],
  ['symbol differs', ({ fx, url, tok }) => { fx.responses[url][callKey(SIG.symbol, tok)].result = '0x' + '00'.repeat(31) + '20' + '00'.repeat(31) + '03' + '555344' + '00'.repeat(29); }, /symbol\(\)/],
  ['decimals differ', ({ fx, url, tok }) => { fx.responses[url][callKey(SIG.decimals, tok)].result = word(18); }, /decimals\(\)/],
  ['zero totalSupply', ({ fx, url, tok }) => { fx.responses[url][callKey(SIG.totalSupply, tok)].result = word(0); }, /totalSupply\(\) is zero/],
  ['rpc error / unreachable', ({ fx, url }) => { fx.responses[url][rpcKey('eth_chainId', [])] = { error: { kind: 'http', message: 'HTTP 502' } }; }, /eth_chainId/],
];
for (const [name, mutate, expect] of drift) {
  test(`drift is detected: ${name}`, async () => {
    const r = await mutated(mutate);
    assert.equal(r.ok, false);
    assert.match([...r.failures, ...r.tokens.flatMap((t) => t.failures)].join(' | '), expect);
  });
}

test('drift: a DOMAIN_SEPARATOR that is not the one the registry/onchain names produce ⇒ the token loses eip3009 (no x402 route)', async () => {
  const r = await mutated(({ fx, url, tok }) => { fx.responses[url][callKey(SIG.domainSeparator, tok)].result = '0x' + 'ee'.repeat(32); });
  assert.equal(r.tokens[0].checks.domain_separator, 'mismatch');
  const next = applyToRegistry(REG, [r], { at: '2026-11-28T12:00:00Z' });
  const t = findChain(next, 'eip155:8453').tokens[0];
  assert.deepEqual(t.methods, ['erc20']);
  assert.equal(t.eip712, null);
  assert.equal(findChain(next, 'eip155:8453').status, 'verified-direct', 'live demoted: the settlement evidence rested on an EIP-3009 token');
  assert.equal(validateRegistry(next).ok, true);
});

test('drift: a settlement tx whose log amount differs, or without AuthorizationUsed, is NOT evidence', async () => {
  const txKey = (fx, url) => Object.keys(fx.responses[url]).find((k) => k.startsWith('eth_getTransactionReceipt'));
  const amount = await mutated(({ fx, url }) => { const k = txKey(fx, url); fx.responses[url][k].result.logs[1].data = word(4201); }, 'eip155:8453');
  assert.equal(amount.evidence[0].ok, false);
  assert.match(amount.evidence[0].failures.join(), /exactly 4200/);
  const noAuth = await mutated(({ fx, url }) => { const k = txKey(fx, url); fx.responses[url][k].result.logs = fx.responses[url][k].result.logs.slice(1); }, 'eip155:8453');
  assert.match(noAuth.evidence[0].failures.join(), /AuthorizationUsed/);
  const failed = await mutated(({ fx, url }) => { const k = txKey(fx, url); fx.responses[url][k].result.status = '0x0'; }, 'eip155:8453');
  assert.match(failed.evidence[0].failures.join(), /did not succeed/);
});

test('applyToRegistry: failing token loses its evidence ⇒ the validator then refuses the old status (a human must demote or remove)', async () => {
  const r = await mutated(({ fx, url, tok }) => { fx.responses[url][callKey(SIG.decimals, tok)].result = word(18); }, 'eip155:10');
  const next = applyToRegistry(REG, [r], { at: '2026-11-28T12:00:00Z' });
  const t = findChain(next, 'eip155:10').tokens[0];
  assert.equal(t.verified_at, null);
  assert.equal(t.checks, null);
  assert.equal(findChain(next, 'eip155:10').status, 'listed', 'the status is lowered to what the evidence earns');
  assert.equal(validateRegistryFull(next).ok, true);
});

test('applyToRegistry only promotes on request, and only rows that passed; a clean replay changes no status', async () => {
  const results = await verifyRegistry(REG, createReplayTransport(fixture()));
  const same = applyToRegistry(REG, results, { at: REG.generated });
  assert.deepEqual(statusCounts(same), statusCounts(REG));
  const seeded = JSON.parse(JSON.stringify(REG));
  findChain(seeded, 'eip155:10').status = 'listed';
  assert.equal(findChain(applyToRegistry(seeded, results, { at: REG.generated }), 'eip155:10').status, 'listed', 'no --promote ⇒ never raised');
  assert.equal(findChain(applyToRegistry(seeded, results, { at: REG.generated, promote: true }), 'eip155:10').status, 'verified-direct');
});

test('the verified-registry file IS the recorded run: stored checks equal what the replay derives', async () => {
  const results = await verifyRegistry(REG, createReplayTransport(fixture()));
  const next = applyToRegistry(REG, results, { at: REG.generated, promote: true });
  for (const c of next.chains) {
    const old = findChain(REG, c.caip2);
    assert.equal(c.status, old.status, c.name + ' status');
    for (const [i, t] of c.tokens.entries()) assert.deepEqual(t.checks && { ...t.checks, block_age_s: 0 }, old.tokens[i].checks && { ...old.tokens[i].checks, block_age_s: 0 }, c.name + ' token checks');
  }
});

test('recording transport wraps a transport and writes a replayable fixture', async () => {
  const inner = createReplayTransport(fixture());
  const rec = createRecordingTransport(inner);
  await verifyRegistry(REG, rec, { only: ['eip155:10'] });
  const fx = rec.fixture();
  assert.equal(fx.spec, 'ohana-gift-rpc-fixture/0.1');
  const again = await verifyRegistry(REG, createReplayTransport(fx), { only: ['eip155:10'] });
  assert.equal(again[0].ok, true);
});

// --- CLI ---------------------------------------------------------------------------------------------------------------------
const run = (args) => spawnSync(process.execPath, [new URL('../tools/verify-chains.mjs', import.meta.url).pathname, ...args], { encoding: 'utf8' });

test('CLI --offline: exit 0 and an evidence table on the shipped registry', () => {
  const r = run(['--offline', FIXTURE_PATH]);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Gift-rail chain verification/);
  assert.match(r.stdout, /Passed: \d+ · failed: 0/);
});

test('CLI exit codes: 1 on a failing row, 2 on bad usage, 2 when asked to --write from an offline replay, never an uncaught stack', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ogr-cli-'));
  try {
    const fx = fixture();
    const url = findChain(REG, 'eip155:8453').rpc[0];
    fx.responses[url][rpcKey('eth_chainId', [])].result = '0x1';
    const bad = join(dir, 'bad.json');
    writeFileSync(bad, JSON.stringify(fx));
    const fail = run(['--offline', bad, '--only', 'eip155:8453', '--json', join(dir, 'out.json')]);
    assert.equal(fail.status, 1);
    assert.equal(JSON.parse(readFileSync(join(dir, 'out.json'), 'utf8')).results[0].ok, false);
    assert.equal(run(['--frobnicate']).status, 2);
    assert.equal(run(['--offline', FIXTURE_PATH, '--record', join(dir, 'x.json')]).status, 2);
    assert.equal(run(['--promote']).status, 2);
    const w = run(['--offline', FIXTURE_PATH, '--write']);
    assert.equal(w.status, 2);
    assert.match(w.stderr, /offline replay/);
    assert.equal(run(['--registry', join(dir, 'nope.json')]).status, 2);
    assert.equal(run(['--offline', join(dir, 'missing.json')]).status, 2);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('main() programmatic: a ReadOnlyViolation anywhere surfaces as exit 3 ("refused by a law") with a plain message', async () => {
  let err = '';
  const sink = { write(m) { err += m; } };
  const hostile = { stats: { requests: 0 }, now: () => Date.now(), async request() { throw new ReadOnlyViolation('eth_sendRawTransaction is not allowed'); } };
  const code = await main(['--only', 'eip155:8453'], { stdout: sink, stderr: sink, transport: hostile });
  assert.equal(code, 3);
  assert.match(err, /REFUSED \(read-only law\)/);
  const ok = await main(['--offline', FIXTURE_PATH, '--only', 'eip155:8453'], { stdout: sink, stderr: sink });
  assert.equal(ok, 0);
});
