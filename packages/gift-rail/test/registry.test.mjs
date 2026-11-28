// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// Registry conformance (gift-0.1 §5): schema validity · no duplicate CAIP-2 · every `live` has evidence · every EVM token row
// passes the recorded-RPC fixture checks · status is never above evidence · no recipient ever lives here (L21) —
// plus adversarial registries that the validator MUST refuse.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadRegistry, validateRegistryFull, readRegistryRaw, loadSchema } from '../src/registry-node.mjs';
import { validate as schemaValidate } from '../src/jsonschema-lite.mjs';
import { validateRegistry, deriveMaxStatus, statusCounts, chainsWhere, sliceRegistry, walletChainParams, findChain, findByChainId, STATUSES, statusRank, assertRegistry, RegistryError, isEvmish } from '../src/registry.mjs';
import { createReplayTransport, verifyRegistry } from '../tools/verify-chains.mjs';
import { isChecksumAddress } from '../src/address.mjs';
import { OHANA_FORBIDDEN } from './helpers/synthetic.mjs';

const REG = loadRegistry();
const clone = () => JSON.parse(JSON.stringify(REG));
const row = (reg, caip2) => reg.chains.find((c) => c.caip2 === caip2);
// semantic rules run on their own too, so a schema error cannot hide (or stand in for) the rule under test
const codes = (reg) => [...validateRegistryFull(reg).errors, ...validateRegistry(reg).errors].map((e) => e.code);
const fixture = () => JSON.parse(readFileSync(new URL('./fixtures/rpc-recorded.json', import.meta.url), 'utf8'));

test('the shipped registry is valid: schema.json + every semantic rule', () => {
  const r = validateRegistryFull(readRegistryRaw());
  assert.deepEqual(r.errors, []);
  assert.ok(r.ok);
  assert.ok(REG.chains.length >= 30);
  assert.equal(REG.spec, 'ohana-gift-registry/0.1');
});

test('no duplicate CAIP-2 ids or chain ids; caip2 and chain_id agree; EVM token addresses are EIP-55', () => {
  assert.equal(new Set(REG.chains.map((c) => c.caip2)).size, REG.chains.length);
  const ids = REG.chains.filter(isEvmish).map((c) => c.chain_id);
  assert.equal(new Set(ids).size, ids.length);
  for (const c of REG.chains.filter(isEvmish)) {
    assert.equal(c.caip2, `eip155:${c.chain_id}`);
    for (const t of c.tokens) assert.ok(isChecksumAddress(t.address), `${c.name} ${t.symbol}`);
  }
});

test('every `live` row carries machine-checked settlement evidence, and no row claims more than its evidence earns', () => {
  const live = REG.chains.filter((c) => c.status === 'live');
  assert.ok(live.length >= 1, 'Base is live (a facilitator-verified payment completed and was re-checked onchain)');
  for (const c of live) {
    const e = c.evidence.find((x) => x.kind === 'settled_payment');
    assert.ok(e && e.checked && e.checked.ok === true, `${c.name}: settled_payment.checked.ok`);
    assert.match(e.tx, /^0x[0-9a-f]{64}$/);
    assert.ok(c.facilitators.some((f) => f.name === e.facilitator && f.settled_live));
  }
  for (const c of REG.chains) assert.ok(statusRank(c.status) <= statusRank(deriveMaxStatus(c)), `${c.name}: ${c.status} ≤ ${deriveMaxStatus(c)}`);
  assert.equal(findChain(REG, 'eip155:8453').status, 'live');
});

test('every EVM token row passes the recorded-RPC fixture checks (offline replay of the live read-only run)', async () => {
  const results = await verifyRegistry(REG, createReplayTransport(fixture()));
  const evm = results.filter((r) => !r.skipped);
  assert.equal(evm.length, REG.chains.filter(isEvmish).length, 'every EVM row was replayed');
  assert.deepEqual(evm.filter((r) => !r.ok).map((r) => [r.caip2, r.failures, r.tokens.flatMap((t) => t.failures)]), []);
  for (const r of evm) {
    const rowReg = findChain(REG, r.caip2);
    for (const tv of r.tokens) {
      const t = rowReg.tokens.find((x) => x.address === tv.address);
      assert.equal(tv.checks.decimals, t.decimals);
      assert.equal(tv.checks.symbol, t.symbol);
      assert.ok(tv.checks.code_bytes > 0, 'code present');
      assert.ok(BigInt(tv.checks.total_supply) > 0n, 'totalSupply > 0');
      assert.equal(tv.checks.chain_id, rowReg.chain_id);
      // the registry's stored checks equal what the replay derives (the file is the recorded run, not a hand-edit)
      assert.equal(t.checks.code_bytes, tv.checks.code_bytes);
      assert.equal(t.checks.domain_separator, tv.checks.domain_separator);
      assert.equal(t.checks.eip3009, tv.checks.eip3009);
      assert.equal(t.methods.includes('eip3009'), tv.checks.domain_separator === 'ok' && tv.checks.eip3009 === 'ok');
    }
  }
});

test('status counts are COMPUTED from the rows and add up (Law L17)', () => {
  const c = statusCounts(REG);
  assert.equal(c.total, REG.chains.length);
  for (const s of STATUSES) {
    assert.equal(c.all[s], REG.chains.filter((x) => x.status === s).length);
    assert.equal(c.all[s], c.mainnet[s] + c.testnet[s]);
  }
  assert.equal(STATUSES.reduce((n, s) => n + c.all[s], 0), c.total);
  assert.equal(c.mainnetTotal + c.testnetTotal, c.total);
  assert.equal(Object.values(c.byFamily).reduce((a, b) => a + b, 0), c.total);
  assert.equal(chainsWhere(REG, { statuses: ['live'], testnets: 'include' }).length, c.all.live);
});

test('test networks are hidden unless asked for; filters compose', () => {
  assert.ok(chainsWhere(REG).every((c) => !c.testnet));
  assert.ok(chainsWhere(REG, { testnets: 'only' }).every((c) => c.testnet));
  assert.equal(chainsWhere(REG, { testnets: 'include' }).length, REG.chains.length);
  assert.ok(chainsWhere(REG, { minStatus: 'verified-direct' }).every((c) => statusRank(c.status) >= statusRank('verified-direct')));
  assert.deepEqual(chainsWhere(REG, { ids: ['eip155:10', 'eip155:1'] }).map((c) => c.caip2).sort(), ['eip155:1', 'eip155:10']);
  assert.equal(findByChainId(REG, 8453).name, 'Base');
});

test('slice (a door\'s gift/chains.json) is verbatim and refuses unknown chains', () => {
  const s = sliceRegistry(REG, ['eip155:8453', 'eip155:10']);
  assert.deepEqual(s.chains, [findChain(REG, 'eip155:8453'), findChain(REG, 'eip155:10')]);
  assert.equal(validateRegistry(s).ok, true, 'a slice is itself a valid registry');
  assert.throws(() => sliceRegistry(REG, ['eip155:999999']), /not in the registry/);
});

test('wallet_addEthereumChain params come from registry rows only', () => {
  const p = walletChainParams(findChain(REG, 'eip155:8453'));
  assert.deepEqual(p, { chainId: '0x2105', chainName: 'Base', nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 }, rpcUrls: ['https://mainnet.base.org'], blockExplorerUrls: ['https://basescan.org'] });
  assert.throws(() => walletChainParams(findChain(REG, 'hedera:mainnet')), /EVM row/);
});

test('L21: the registry contains no recipient — no ʻohana wallet, no ENS name, no address that is not a listed token', () => {
  const text = JSON.stringify(REG).toLowerCase();
  for (const bad of OHANA_FORBIDDEN) assert.ok(!text.includes(bad.toLowerCase()), 'forbidden: ' + bad);
  assert.ok(!/\.eth\b/.test(text), 'no ENS names');
});

test('honest status strings: nothing in the registry says permanent / guaranteed / zero-knowledge / unhackable / first', () => {
  const text = JSON.stringify(REG).replace(/fork-the-first-artist/g, '');
  assert.ok(!/\b(permanent|permanently|guaranteed|zero[- ]knowledge|unhackable|first)\b/i.test(text));
});

test('the schema file is itself strict: unknown keywords are rejected by the validator (a typo cannot weaken it)', () => {
  assert.throws(() => schemaValidate({ type: 'object', requird: ['x'] }, {}), /unsupported keyword/);
  assert.ok(loadSchema().$defs.chain.required.includes('status'));
});

// ---------------------------------------------------------------------------------------------------------------------
// adversarial registries — each must be refused with the RIGHT code
// ---------------------------------------------------------------------------------------------------------------------
const mutations = [
  ['dup_caip2', (r) => { r.chains.push(JSON.parse(JSON.stringify(r.chains[0]))); }],
  ['dup_chain_id', (r) => { const c = JSON.parse(JSON.stringify(r.chains[1])); c.caip2 = 'eip155:1'; c.chain_id = 1; r.chains.push(c); }],
  ['caip2_chain_id_mismatch', (r) => { row(r, 'eip155:10').chain_id = 11; }],
  ['status_above_evidence', (r) => { const c = row(r, 'eip155:534352'); c.status = 'verified-direct'; }],
  ['status_above_evidence', (r) => { const c = row(r, 'eip155:10'); c.status = 'live'; }],
  ['live_without_evidence', (r) => { const c = row(r, 'eip155:8453'); c.evidence = c.evidence.filter((e) => e.kind !== 'settled_payment'); }],
  ['live_without_check', (r) => { const c = row(r, 'eip155:8453'); c.evidence.find((e) => e.kind === 'settled_payment').checked = null; }],
  ['settled_without_evidence', (r) => { const c = row(r, 'eip155:42220'); c.facilitators[0].settled_live = '2026-11-01'; }],
  ['bad_checksum', (r) => { row(r, 'eip155:1').tokens[0].address = row(r, 'eip155:1').tokens[0].address.toLowerCase(); }],
  ['bridged_token', (r) => { row(r, 'eip155:1').tokens[0].symbol = 'USDC.e'; }],
  ['bridged_token', (r) => { row(r, 'eip155:1').tokens[0].name = 'Bridged USDC (Stargate)'; }],
  ['eip3009_without_domain', (r) => { row(r, 'eip155:1').tokens[0].eip712 = null; }],
  ['domain_without_eip3009', (r) => { const t = row(r, 'eip155:56').tokens[0]; t.eip712 = { name: 'USD Coin', version: '2' }; }],
  ['eip3009_unproven', (r) => { row(r, 'eip155:56').tokens[0].methods = ['eip3009', 'erc20']; row(r, 'eip155:56').tokens[0].eip712 = { name: 'USD Coin', version: '2' }; }],
  ['decimals_mismatch', (r) => { row(r, 'eip155:56').tokens[0].decimals = 6; }],
  ['symbol_mismatch', (r) => { row(r, 'eip155:10').tokens[0].symbol = 'USDT'; }],
  ['check_chain_mismatch', (r) => { row(r, 'eip155:10').tokens[0].checks.chain_id = 1; }],
  ['verified_without_checks', (r) => { row(r, 'eip155:10').tokens[0].checks = null; }],
  ['rpc_not_plain', (r) => { row(r, 'eip155:10').rpc = ['https://rpc.example/${API_KEY}']; }],
  ['no_rpc', (r) => { row(r, 'eip155:10').rpc = []; }],
  ['direct_without_token', (r) => { const c = row(r, 'eip155:534352'); c.status = 'verified-direct'; c.tokens = []; }],
  ['token_without_source', (r) => { delete row(r, 'eip155:10').tokens[0].source_url; }],
  ['testnet_flag', (r) => { row(r, 'eip155:84532').testnet = false; }],
  ['bad_explorer', (r) => { row(r, 'eip155:10').explorer = 'javascript:alert(1)'; }],
  ['bad_explorer', (r) => { row(r, 'eip155:10').explorer = 'https://ok.example/"onmouseover="x'; }],
  ['address_in_registry', (r) => { row(r, 'eip155:10').notes = 'tips go to 0x' + 'ab'.repeat(20); }],
  ['ens_name_in_registry', (r) => { row(r, 'eip155:10').notes = 'pay example-artist.eth'; }],
  ['address_in_registry', (r) => { row(r, 'eip155:10').evidence.push({ kind: 'note', text: 'wallet 0x' + 'cd'.repeat(20) }); }],
];
for (const [code, mutate] of mutations) {
  test(`validator refuses: ${code}`, () => {
    const r = clone();
    mutate(r);
    const got = codes(r);
    assert.ok(got.includes(code), `expected ${code}, got ${[...new Set(got)].join(', ') || 'a valid registry (BUG)'}`);
    assert.throws(() => assertRegistry(r), RegistryError);
  });
}

const schemaMutations = [
  ['wrong spec', (r) => { r.spec = 'something-else/9'; }],
  ['missing required field', (r) => { delete row(r, 'eip155:10').status; }],
  ['unknown extra property', (r) => { row(r, 'eip155:10').recipient = 'x'; }],
  ['bad status enum', (r) => { row(r, 'eip155:10').status = 'very-live'; }],
  ['non-https explorer', (r) => { row(r, 'eip155:10').explorer = 'http://insecure.example'; }],
  ['bad timestamp', (r) => { r.generated = 'yesterday'; }],
  ['token decimals out of range', (r) => { row(r, 'eip155:10').tokens[0].decimals = 99; }],
  ['rpc with credentials', (r) => { row(r, 'eip155:10').rpc = ['https://user:pw@rpc.example']; }],
  ['eip155 id format', (r) => { row(r, 'eip155:10').caip2 = 'eip155:0x10'; }],
  ['tx hash format', (r) => { row(r, 'eip155:8453').evidence.find((e) => e.kind === 'settled_payment').tx = '0x1234'; }],
];
for (const [name, mutate] of schemaMutations) {
  test(`schema refuses: ${name}`, () => {
    const r = clone();
    mutate(r);
    const res = validateRegistryFull(r);
    assert.equal(res.ok, false);
    assert.ok(res.errors.some((e) => e.code === 'schema' || e.code === 'malformed'), JSON.stringify(res.errors.slice(0, 2)));
  });
}

test('deriveMaxStatus: the lattice — settled+checked ⇒ live; verified token ⇒ verified-direct; doc/facilitator/EVM ⇒ listed; else hand', () => {
  assert.equal(deriveMaxStatus(findChain(REG, 'eip155:8453')), 'live');
  assert.equal(deriveMaxStatus(findChain(REG, 'eip155:10')), 'verified-direct');
  assert.equal(deriveMaxStatus(findChain(REG, 'eip155:534352')), 'listed');
  assert.equal(deriveMaxStatus(findChain(REG, 'hedera:mainnet')), 'listed');
  assert.equal(deriveMaxStatus(findChain(REG, 'bip122:000000000019d6689c085ae165831e93')), 'hand');
  const c = JSON.parse(JSON.stringify(findChain(REG, 'eip155:8453')));
  c.tokens[0].verified_at = null; c.tokens[0].checks = null;
  assert.equal(deriveMaxStatus(c), 'listed', 'an unverified token earns nothing');
  const d = JSON.parse(JSON.stringify(findChain(REG, 'eip155:8453')));
  d.evidence.find((e) => e.kind === 'settled_payment').checked.ok = false;
  assert.equal(deriveMaxStatus(d), 'verified-direct', 'unchecked settlement evidence cannot make a row live');
});

test('light validation (what the browser runs) still refuses the corrupting mistakes', () => {
  assert.equal(validateRegistry(REG, { level: 'light' }).ok, true);
  const r = clone();
  row(r, 'eip155:1').tokens[0].address = row(r, 'eip155:1').tokens[0].address.toLowerCase();
  assert.ok(validateRegistry(r, { level: 'light' }).errors.some((e) => e.code === 'bad_checksum'));
  const d = clone(); d.chains.push(d.chains[0]);
  assert.ok(validateRegistry(d, { level: 'light' }).errors.some((e) => e.code === 'dup_caip2'));
  const x = clone(); row(x, 'eip155:10').explorer = 'javascript:alert(1)';
  assert.ok(validateRegistry(x, { level: 'light' }).errors.some((e) => e.code === 'bad_explorer'), 'a hostile explorer link is refused even by the browser\'s light check');
  assert.equal(validateRegistry(null).ok, false);
  assert.equal(validateRegistry({ spec: 'x' }).ok, false);
});

test('the non-EVM rows are honest: no token, no onchain claim, and none is above `listed`', () => {
  for (const c of REG.chains.filter((x) => !isEvmish(x))) {
    assert.deepEqual(c.tokens, [], c.name);
    assert.ok(statusRank(c.status) <= statusRank('listed'), c.name);
  }
  assert.equal(findChain(REG, 'bip122:000000000019d6689c085ae165831e93').status, 'hand');
});
