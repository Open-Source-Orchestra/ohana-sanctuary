// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// plan.mjs — which routes the card may offer on which chain. The registry's status is the only truth; the owner's signature the only
// thing that makes an address payable; any EVM chain gets the universal native route, even one the registry has never heard of.
import test from 'node:test';
import assert from 'node:assert/strict';
import { routesFor, planChoices } from '../src/plan.mjs';
import { findChain, statusRank } from '../src/registry.mjs';
import { resolveRecipients } from '../src/wallets.mjs';
import { REGISTRY as REG, forkRecipients } from './helpers/payer.mjs';

const { recipients } = forkRecipients('https://fork.example');
const ids = (row) => routesFor(findChain(REG, row)).map((r) => r.id);

test('routesFor: x402 only on a `live` row with a facilitator that settled for us; erc20 from verified-direct; native when the row says gift:true', () => {
  assert.deepEqual(ids('eip155:8453'), ['x402', 'erc20', 'native']);
  assert.deepEqual(ids('eip155:10'), ['erc20', 'native'], 'verified-direct without a live facilitator: no gas-free route');
  assert.deepEqual(ids('eip155:42220'), ['erc20', 'native'], 'Celo has a DOCUMENTED facilitator but it never settled for us: x402 stays off');
  assert.deepEqual(ids('eip155:56'), ['erc20', 'native'], 'Binance-Peg USDC has no EIP-3009');
  assert.deepEqual(ids('eip155:4217'), ['erc20'], 'Tempo: token only, no native gift (stablecoin gas)');
  assert.deepEqual(ids('eip155:534352'), ['native'], 'Scroll: no verified token, native only');
  for (const hand of ['hedera:mainnet', 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp', 'bip122:000000000019d6689c085ae165831e93']) assert.deepEqual(ids(hand), [], hand + ' has no in-page route');
});

test('routesFor never offers more than the status allows (mutating the status removes routes)', () => {
  const base = JSON.parse(JSON.stringify(findChain(REG, 'eip155:8453')));
  base.status = 'verified-direct';
  assert.deepEqual(routesFor(base).map((r) => r.id), ['erc20', 'native']);
  base.status = 'listed';
  assert.deepEqual(routesFor(base).map((r) => r.id), ['native']);
  base.status = 'hand';
  assert.deepEqual(routesFor(base).map((r) => r.id), []);
  const noSettle = JSON.parse(JSON.stringify(findChain(REG, 'eip155:8453')));
  delete noSettle.facilitators[0].settled_live;
  assert.ok(!routesFor(noSettle).some((r) => r.id === 'x402'));
  const unverified = JSON.parse(JSON.stringify(findChain(REG, 'eip155:10')));
  unverified.tokens[0].verified_at = null; unverified.tokens[0].checks = null;
  assert.deepEqual(routesFor(unverified).map((r) => r.id), ['native'], 'an unverified token is never offered');
});

test('planChoices: mainnets only by default, each with ≥ 1 route; testnets on request; best chains are all in the registry', () => {
  const p = planChoices({ registry: REG, recipients, walletChainId: 8453 });
  assert.ok(p.chains.length > 15);
  assert.ok(p.chains.every((c) => !c.testnet && c.routes.length > 0 && c.row));
  assert.deepEqual(p.chains.filter((c) => c.current).map((c) => c.key), ['eip155:8453']);
  assert.ok(planChoices({ registry: REG, recipients, allowTestnets: true }).chains.some((c) => c.testnet));
  assert.equal(p.evm, recipients.evm.address);
});

test('planChoices: a wallet on a chain the registry does not know gets the universal native route (and only that)', () => {
  const p = planChoices({ registry: REG, recipients, walletChainId: 7000 });
  const cur = p.chains.find((c) => c.key === '__current__');
  assert.ok(cur && cur.current && cur.row === null);
  assert.deepEqual(cur.routes.map((r) => r.id), ['native']);
  assert.equal(cur.routes[0].unknownChain, true);
  assert.ok(!planChoices({ registry: REG, recipients, walletChainId: 8453 }).chains.some((c) => c.key === '__current__'), 'a known chain has no fallback entry');
});

test('planChoices: NO verified owner ⇒ NO chains at all; non-EVM proposals appear only as unsigned hand rows', () => {
  assert.deepEqual(planChoices({ registry: REG, recipients: resolveRecipients(null), walletChainId: 8453 }).chains, []);
  const withHedera = forkRecipients('https://fork.example', undefined, { hedera: '0.0.424242' }).recipients;
  const p = planChoices({ registry: REG, recipients: withHedera });
  assert.deepEqual(p.hand.map((h) => [h.caip2, h.address, h.signed]), [['hedera:mainnet', '0.0.424242', false]]);
  assert.ok(p.chains.every((c) => statusRank(c.row ? c.row.status : 'listed') >= statusRank('listed')));
});
