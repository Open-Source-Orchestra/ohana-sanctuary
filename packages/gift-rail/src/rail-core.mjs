// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// The pure core the browser card needs — one barrel so rail.js can load it with a single dynamic import() at the FIRST TAP
// (nothing but rail.js itself is fetched before the visitor acts: Law L10). No side effects on import.
export { verifyOwnerManifest, resolveRecipients, payableAddress, proposedAddress, normalizeOrigin } from './wallets.mjs';
export { validateRegistry, chainsWhere, findByChainId, findChain, isEvmish, statusRank, verifiedTokens, walletChainParams, explorerTxUrl } from './registry.mjs';
export { parseDecimal, formatAtomic, usdToAtomic, nativeFromUsd, atomicToUsdApprox, isPositiveAmount } from './amounts.mjs';
export { selector, SIG, transferCalldata, balanceOfCalldata, decodeString, decodeUint } from './evm.mjs';
export { domainSeparator, buildTransferWithAuthorizationTypedData } from './eip712.mjs';
export { makeAuthorization, toWirePayload, toWireRequirements, pickVersion } from './x402.mjs';
export { planChoices, routesFor, ROUTE_ORDER } from './plan.mjs';
export { toChecksumAddress, isChecksumAddress, isAddress } from './address.mjs';
export { bytesToHex, hexToBytes } from './bytes.mjs';
export { keccak256Hex } from './keccak.mjs';
// the swap lane (any token → USDC through Uniswap on Base, split 96.3 / 3.69 / 0.01 by the Universal Router inside the GIVER's own transaction): pure quote + build only — ledger.mjs is Node-side
export { quoteExactInputSingle, quoteExactOutputSingle, simulateOnSources, providerSource, rpcSource, QuoteRefused } from './swap/quote.mjs';
// the swap route's FIRST-GIFT flag (6 Dec 2026): rehearse the built call on Base before the wallet is asked; pure rules + the judge
export { simulationParams, judgeAll, simulationLines } from './swap/simulate.mjs';
export { firstGiftConfig, usdToUsdcAtomic, switchIsOpen, simRefusalReason, stillFresh } from './swap/first-gift.mjs';
export { buildNativeGiftSwap, payeesProblems } from './swap/build.mjs';
export { routerSplit } from './swap/split.mjs';
export { BASE as SWAP_BASE } from './swap/addresses.mjs';
export { pickWallet, discoverWallets, LEGACY_RDNS } from './swap/pick-wallet.mjs';
