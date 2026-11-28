// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
//
// "Give on any chain": the REAL gift card (vendor/gift-rail/rail.js — a byte-for-byte copy of packages/gift-rail/src/rail.js) in DEMO MODE.
//   · the wallet is a synthetic in-page EIP-1193 provider (demo-wallet.mjs): its keys are derived from public seed strings, anyone can re-derive
//     them, nothing here can hold or move real funds
//   · the recipient is a synthetic owner whose fork-wallet/0.1 manifest is signed, in this page, for THIS page's address
//   · the x402 facilitator is the in-process MOCK; every other network call is refused by a fetch shim (the demo never touches a network)
//   · the card itself loads its code only at the first tap (law L10)
import { $, $$, h } from './util.js';
import { mount } from '../vendor/gift-rail/rail.js';
import * as W from '../vendor/gift-rail/wallets.mjs';
import * as R from '../vendor/gift-rail/registry.mjs';
import { routesFor } from '../vendor/gift-rail/plan.mjs';
import { createDemoWallet, createSyntheticSigner } from '../vendor/gift-rail/demo-wallet.mjs';
import { createMockFacilitator } from '../vendor/gift-rail/mock-facilitator.mjs';

import { SYNTHETIC_SEEDS } from './guards.mjs'; // every wallet seed of this site is listed there — a kit that pays one of them pays nobody (SITE-1)
const OWNER_SEED = SYNTHETIC_SEEDS.railOwner;
const GIVER_SEED = SYNTHETIC_SEEDS.railGiver;
const UNLISTED = [[7000, 'Chain 7000 — not in the registry'], [424242, 'Chain 424242 — not in the registry']];

const ROUTE_TEXT = { x402: (r) => `${r.token.symbol} gas-free (x402)`, erc20: (r) => `${r.token.symbol} direct`, native: (r) => `${(r.native && r.native.symbol) || 'native'} direct` };
const nowIso = () => new Date().toISOString().replace(/\.\d+Z$/, 'Z');

function waysToGive(row) {
  const routes = routesFor(row);
  if (routes.length) return routes.map((r) => ROUTE_TEXT[r.id](r)).join(' · ');
  return row.family === 'evm' || row.family === 'tempo' ? '—' : 'address by hand (copy it)';
}

export async function initRailDemo() {
  const registry = await (await fetch('data/chains.json')).json();
  const origin = location.origin;
  const owner = createSyntheticSigner(OWNER_SEED);
  const giver = createSyntheticSigner(GIVER_SEED);
  const artist = 'Demo Owner (synthetic)';
  const statement = W.canonicalStatement({ artist, origin: W.normalizeOrigin(origin), evm: owner.address, signedAt: nowIso() });
  const manifest = { protocol: W.PROTOCOL, artist, slug: 'demo-owner', origin: W.normalizeOrigin(origin), wallets: { evm: owner.address }, statement, signature: owner.personalSign(statement), scheme: 'eip191' };

  // ── the in-process mock facilitator, funded for the synthetic giver; every other URL is refused ──
  const fac = createMockFacilitator({ registry, now: () => Date.now() });
  for (const row of registry.chains) for (const t of row.tokens || []) if (t.verified_at && (row.family === 'evm' || row.family === 'tempo')) fac.fund(row.caip2, t.address, giver.address, 5_000_000n);
  const json = (o) => new Response(JSON.stringify(o), { status: 200, headers: { 'content-type': 'application/json' } });
  const demoFetch = async (url, init = {}) => {
    const path = new URL(url, location.href).pathname;
    if (path.endsWith('/supported')) return json(await fac.supported());
    if ((init.method || 'GET') === 'POST' && (path.endsWith('/verify') || path.endsWith('/settle'))) {
      const b = JSON.parse(init.body);
      return json(path.endsWith('/verify') ? await fac.verify(b.paymentPayload, b.paymentRequirements) : await fac.settle(b.paymentPayload, b.paymentRequirements));
    }
    throw new Error('The demo never touches a network.');
  };

  const walletChains = () => {
    const chains = {};
    for (const r of registry.chains.filter((c) => c.chain_id && !c.testnet)) {
      const tokens = {};
      for (const t of (r.tokens || []).filter((x) => x.verified_at)) {
        tokens[t.address] = { symbol: t.symbol, name: t.name || (t.checks && t.checks.name), decimals: t.decimals, version: t.eip712 ? t.eip712.version : '2', domainName: t.eip712 ? t.eip712.name : t.name, supply: 100000000000000n, balances: { [giver.address]: 5_000_000n } };
      }
      chains[r.chain_id] = { name: r.name, nativeBalance: 5n * 10n ** 18n, tokens };
    }
    return chains;
  };

  // ── the chain picker ──
  const select = $('#rail-chain');
  const evmRows = registry.chains.filter((c) => (c.family === 'evm' || c.family === 'tempo') && !c.testnet && c.chain_id);
  select.replaceChildren(
    h('optgroup', { label: 'Not in the registry' }, UNLISTED.map(([id, label]) => h('option', { value: String(id), text: label }))),
    h('optgroup', { label: 'In the registry' }, evmRows.map((r) => h('option', { value: String(r.chain_id), text: `${r.name} — ${r.status}` }))));
  select.value = String(UNLISTED[0][0]);

  const anchor = $('#rail-open');
  const log = $('#rail-log');
  let controller = null;
  let wallet = null;
  const calls = () => (wallet ? wallet.calls.map((c) => c.method) : []);
  const say = (t) => { log.textContent = t; };

  function rebuild() {
    if (controller) { try { controller.destroy(); } catch { /* ignore */ } controller = null; }
    const id = Number(select.value);
    const row = evmRows.find((r) => r.chain_id === id);
    $('#rail-chain-help').textContent = row
      ? `${row.name} is in the registry with status “${row.status}”: the card offers only the ways its status has earned.`
      : `Chain ${id} is NOT in the registry, so the card offers that chain’s own token as a native gift — and says plainly what kind of gift it is. It never invents a price.`;
    wallet = createDemoWallet({ signer: giver, chainId: id, chains: walletChains() });
    controller = mount({ registry, wallets: manifest, origin, anchor, demo: true, provider: wallet, fetch: demoFetch, labels: { receipt: 'See the receipt link — in this demo the transaction does not exist' } });
    say('');
    document.documentElement.setAttribute('data-rail', controller.mounted ? 'mounted' : 'refused');
  }
  select.addEventListener('change', rebuild);
  anchor.addEventListener('gift:sent', (e) => {
    const d = e.detail || {};
    say(`Demo gift sent: ${d.amount} ${d.symbol} on ${d.network}, by the “${d.route}” route. Nothing real moved. The fake wallet was asked: ${calls().slice(-6).join(' → ')}.`);
    window.__railLast = d;
  });
  anchor.addEventListener('gift:refused', (e) => { say(`The card refused: ${(e.detail && e.detail.reason) || 'a check failed'}`); });
  anchor.addEventListener('gift:close', () => { document.documentElement.setAttribute('data-rail-open', 'false'); });
  anchor.addEventListener('gift:open', () => { document.documentElement.setAttribute('data-rail-open', 'true'); });
  rebuild();

  // ── the registry table ──
  const table = $('#rail-table');
  const counts = $('#rail-counts');
  const filter = $('#rail-filter');
  const testBox = h('label', { class: 'check', style: 'min-height:44px;padding:.3rem .7rem' }, h('input', { type: 'checkbox', id: 'rail-testnets' }), h('span', {}, h('span', { class: 'ct', text: 'Show test networks' })));
  filter.parentElement.append(testBox);
  const c = R.statusCounts(registry);
  counts.replaceChildren(
    h('li', {}, h('b', { text: String(c.mainnetTotal) }), ' mainnet rows'),
    ...R.STATUSES.slice().reverse().map((s) => h('li', {}, h('span', { class: 'status-badge', 'data-s': s, text: s }), ' ', h('b', { text: String(c.mainnet[s]) }))),
    h('li', {}, h('b', { text: String(c.testnetTotal) }), ' test networks (hidden unless you ask)'));
  function renderTable() {
    const q = filter.value.trim().toLowerCase();
    const showTest = $('#rail-testnets').checked;
    const rows = registry.chains.filter((r) => (showTest || !r.testnet) && (q === '' || `${r.name} ${r.family} ${r.status} ${r.caip2} ${r.kind || ''}`.toLowerCase().includes(q)))
      .sort((a, b) => R.statusRank(b.status) - R.statusRank(a.status) || a.name.localeCompare(b.name));
    table.replaceChildren(h('table', {},
      h('thead', {}, h('tr', {}, ['Chain', 'Family', 'Status', 'Ways to give', 'Evidence'].map((x) => h('th', { scope: 'col', text: x })))),
      h('tbody', {}, rows.length ? rows.map((r) => h('tr', { 'data-caip2': r.caip2 },
        h('td', {}, h('strong', { text: r.name }), r.testnet ? ' (test)' : '', h('br'), h('code', { text: r.caip2 })),
        h('td', { text: r.family }),
        h('td', {}, h('span', { class: 'status-badge', 'data-s': r.status, text: r.status })),
        h('td', { text: waysToGive(r) }),
        h('td', { class: 'small', text: `${(r.evidence || []).length} record${(r.evidence || []).length === 1 ? '' : 's'}${(r.evidence || []).some((e) => e.kind === 'onchain_check') ? ' · onchain check' : ''}` })))
        : [h('tr', {}, h('td', { colspan: '5', text: 'No row matches.' }))])));
    table.setAttribute('data-rows', String(rows.length));
  }
  filter.addEventListener('input', renderTable);
  $('#rail-testnets').addEventListener('change', renderTable);
  renderTable();
  window.__rail = { manifest, owner: owner.address, giver: giver.address, calls, wallet: () => wallet, rebuild };
}
