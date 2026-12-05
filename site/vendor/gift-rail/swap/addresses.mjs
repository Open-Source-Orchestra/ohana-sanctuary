// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// The Uniswap contracts on Base the swap lane talks to — every address copied from the publisher's own documentation (the URL sits
// beside each one; never from memory) and kept in EIP-55 form so a typo fails the checksum test. Nothing here is a wallet of ours:
// the three payees of a gift come from the door owner's gift configuration (law L21), never from this file.
import { isChecksumAddress } from '../address.mjs';

export const BASE_CHAIN_ID = 8453;
export const BASE_CAIP2 = 'eip155:8453';

export const BASE = Object.freeze({
  chainId: BASE_CHAIN_ID,
  // Uniswap v3 periphery · QuoterV2 (quotes by eth_call; it is not a view function but reverts internally and never changes state)
  // source: https://developers.uniswap.org/docs/protocols/v3/deployments/v3-base-deployments  (table row "QuoterV2", column "Base Address")
  quoterV2: '0x3d4e44Eb1374240CE5F1B871ab261CD16335B76a',
  // Uniswap Universal Router, the "UniversalRouterV2" deployment (tag 2.0.0 of github.com/Uniswap/universal-router)
  // sources: https://developers.uniswap.org/docs/protocols/v3/deployments/v3-base-deployments  (row "UniversalRouter")
  //          https://developers.uniswap.org/docs/protocols/v4/deployments  (section "Base: 8453", row "Universal Router")
  //          https://github.com/Uniswap/universal-router/blob/main/deploy-addresses/base.json  (key "UniversalRouterV2")
  universalRouter: '0x6fF5693b99212Da76ad316178A184AB56D299b43',
  // Permit2 (the same address on every chain) — only NAMED here for the documented ERC-20 two-step path; the kit builds no call to it
  // source: https://developers.uniswap.org/docs/protocols/v3/deployments/v3-base-deployments  (row "Permit2")
  permit2: '0x000000000022D473030F116dDEE9F6B43aC78BA3',
  // WETH9 on Base (the wrapped native token the protocol swaps through; WRAP_ETH wraps the giver's ETH into it inside the router)
  // source: https://developers.uniswap.org/docs/protocols/v3/deployments/v3-base-deployments  (table "Wrapped Native Token Addresses", row Base 8453)
  weth: '0x4200000000000000000000000000000000000006',
  // USDC on Base — the gift's settlement token; the same row the gift-rail registry verified on chain (registry/chains.json, eip155:8453 → tokens[USDC])
  // source: https://developers.circle.com/stablecoins/usdc-contract-addresses  (Base)
  usdc: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913',
  usdcDecimals: 6,
});

/** Public JSON-RPC endpoints for Base used for keyless read-only quotes (two must agree; see quote.mjs). */
export const BASE_PUBLIC_RPCS = Object.freeze([
  // source: https://docs.base.org/base-chain/network-information  (table "Base Mainnet", row "RPC endpoint")
  'https://mainnet.base.org',
  // source: https://ethereum-rpc.publicnode.com/?base  (PublicNode's own endpoint list; the Base entry)
  'https://base-rpc.publicnode.com',
]);

/** Universal Router recipient flags (ActionConstants of @uniswap/v4-periphery, which the router's Dispatcher.map() honours)
 *  source: https://github.com/Uniswap/v4-periphery/blob/main/src/libraries/ActionConstants.sol  (MSG_SENDER = address(1), ADDRESS_THIS = address(2)) */
export const ROUTER_FLAG = Object.freeze({
  MSG_SENDER: '0x0000000000000000000000000000000000000001',
  ADDRESS_THIS: '0x0000000000000000000000000000000000000002',
});

/** every address above is well-formed and in canonical EIP-55 form (a drifted digit fails here before it fails on chain) */
export function addressesProblems() {
  const out = [];
  for (const [k, v] of Object.entries(BASE)) if (typeof v === 'string' && /^0x/.test(v) && !isChecksumAddress(v)) out.push(`BASE.${k} is not a checksummed address: ${v}`);
  for (const [k, v] of Object.entries(ROUTER_FLAG)) if (!/^0x0{39}[12]$/.test(v)) out.push(`ROUTER_FLAG.${k} is not address(1)/address(2): ${v}`);
  for (const u of BASE_PUBLIC_RPCS) if (!/^https:\/\/[a-z0-9.-]+\/?$/.test(u)) out.push(`not a plain https origin: ${u}`);
  return out;
}
