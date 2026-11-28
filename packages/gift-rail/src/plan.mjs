// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// Which gift routes may the card offer on which chain? Pure and data-driven: the registry's `status` is the only truth
// (gift-0.1 law 4), the owner's signature is the only thing that makes an address payable (law 2 / L21).
//   x402    EIP-3009 signature settled by a facilitator that has ACTUALLY settled for us (row `live`, facilitator.settled_live)
//   erc20   direct token transfer — needs an onchain-verified token and status ≥ verified-direct
//   native  the chain's own gas token via eth_sendTransaction — any EVM chain (a row says gift:true) and, with no row at all,
//           the "chain my wallet is on" fallback
import { chainsWhere, isEvmish, statusRank, verifiedTokens } from './registry.mjs';
import { payableAddress, proposedAddress } from './wallets.mjs';

export const ROUTE_ORDER = ['x402', 'erc20', 'native'];

/** the routes a registry row offers (no owner needed; the caller decides whether an owner address exists). */
export function routesFor(row) {
  const out = [];
  if (!isEvmish(row)) return out;
  const tokens = verifiedTokens(row);
  if (row.status === 'live') {
    for (const f of row.facilitators) {
      if (!f.settled_live || !f.schemes.includes('exact')) continue;
      for (const t of tokens) if (t.methods.includes('eip3009') && t.eip712) out.push({ id: 'x402', token: t, facilitator: f, gasFree: true });
    }
  }
  if (statusRank(row.status) >= statusRank('verified-direct')) {
    for (const t of tokens) if (t.methods.includes('erc20')) out.push({ id: 'erc20', token: t, gasFree: false });
  }
  if (row.native && row.native.gift && statusRank(row.status) >= statusRank('listed')) out.push({ id: 'native', native: row.native, gasFree: false });
  return out.sort((a, b) => ROUTE_ORDER.indexOf(a.id) - ROUTE_ORDER.indexOf(b.id));
}

/**
 * What the card's picker shows. `walletChainId` (number|null) adds the "chain my wallet is on" entry when it is not in the registry.
 * Returns { chains: [{key, caip2|null, name, row|null, current, testnet, routes}], hand: [{caip2, name, address, signed}] }.
 */
export function planChoices({ registry, recipients, walletChainId = null, allowTestnets = false }) {
  const payEvm = payableAddress(recipients, 'evm');
  const chains = [];
  if (payEvm) {
    for (const row of chainsWhere(registry, { minStatus: 'listed', testnets: allowTestnets ? 'include' : 'exclude', families: ['evm', 'tempo'] })) {
      const routes = routesFor(row);
      if (routes.length) chains.push({ key: row.caip2, caip2: row.caip2, name: row.name, row, current: walletChainId === row.chain_id, testnet: row.testnet, routes });
    }
    if (walletChainId && !registry.chains.some((c) => isEvmish(c) && c.chain_id === walletChainId)) {
      chains.push({ key: '__current__', caip2: `eip155:${walletChainId}`, name: `chain ${walletChainId}`, row: null, current: true, testnet: false, routes: [{ id: 'native', native: null, gasFree: false, unknownChain: true }] });
    }
  }
  const hand = [];
  for (const row of chainsWhere(registry, { minStatus: 'hand', testnets: allowTestnets ? 'include' : 'exclude' })) {
    if (isEvmish(row)) continue;
    const proposed = proposedAddress(recipients, row.family);
    if (proposed) hand.push({ caip2: row.caip2, name: row.name, address: proposed, signed: false });
  }
  return { chains, hand, evm: payEvm };
}
