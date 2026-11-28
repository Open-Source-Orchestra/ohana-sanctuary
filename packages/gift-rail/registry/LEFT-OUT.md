<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->
<!-- Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana -->
# Left out of the registry — and why (read-only observations of 28 Nov 2026)

**Rule:** a chain enters `chains.json` only if `tools/verify-chains.mjs` passes it on public RPCs the same day. Closed chains and halted
sequencers are removed; **doubt ⇒ out**. A token address comes from the issuer's list or docs **and** an onchain check — never from memory,
never a bridged variant (`USDbC`, `USDC.e`, "Bridged USDC …"). This file is the other half of the registry: what we looked at and did not add.

## Re-checked today with the verifier (the 9 Nov exclusions)

| Chain | CAIP-2 | Decision | What the verifier saw on 28 Nov 2026 · why |
|---|---|---|---|
| Lisk | `eip155:1135` | **out** | RPC `rpc.api.lisk.com` does not answer (`fetch failed`). The chain announced its closure on 2 Nov 2026. |
| Blast | `eip155:81457` | **out** | none of the three listed public RPCs answered (`rpc.blast.io` fetch failed · `rpc.ankr.com` HTTP 403 · `blast.din.dev` fetch failed). No reachable public RPC ⇒ nothing to verify against. |
| Taiko Alethia | `eip155:167000` | **out** | the RPC answers `eth_chainId` with a block one second old, so the verifier cannot call it halted. It stays out because of the June 2026 chain-state-verification incident (bridge exploit and halt): *doubt ⇒ out* until a human has read the incident's closure. No token was ever listed for it. |

## Carried from the 9 Nov table (not re-checked today)

| Chain | Decision | Why |
|---|---|---|
| Polygon zkEVM | out | sequencer switched off on 2026-07-03 (ethskills `l2s`). |
| Robinhood Chain (`eip155:4663`) | out | the x402 docs list "Global Dollar" (USDG, a different issuer from USDC), and its ArbOS transaction filtering can censor even force-included transactions (ethskills `l2s` / `crops`). |
| Scroll · Soneium · Zora · Mode | **in, as native-only rows** (`listed`) | no Circle-issued USDC on Circle's list (only bridged variants), so no token is offered; the universal native-token gift works there like on any EVM chain. |
| Never | — | bridged `USDbC` on Base, `USDC.e` anywhere. The validator refuses these symbols and names outright. |

## Candidates from the x402 "default assets" table

| Chain | CAIP-2 | Decision | Why |
|---|---|---|---|
| Avalanche C-Chain · Monad · Sei · XDC Network | `eip155:43114` · `143` · `1329` · `50` | **in** (`verified-direct`) | issuer-native USDC at the address the x402 docs list; the verifier passed chain id, fresh block, code, symbol, decimals, supply, EIP-712 domain separator and the EIP-3009 probe. XDC's first listed RPC (`rpc.xdc.org`) answered HTTP 502 and two community endpoints failed; `erpc.xinfin.network` answered correctly and is the only RPC kept. No facilitator of ours has settled on these chains, so none is `live`. |
| ADI Chain (`eip155:36900`) | out | the docs' default asset is `USDC.e` — a bridged variant. |
| HPP · HPP Sepolia (`eip155:190415` · `181228`) | out | "Bridged USDC". |
| Hemi · Hemi Testnet (`eip155:43111` · `743111`) | out | "Bridged USDC (Stargate)" / `USDC.e`. |
| Arc · Arc Testnet (`eip155:5042` · `5042002`) | not attempted | Circle's own chain, in Circle's list — but no vetted public RPC was on disk and none is typed from memory. Add it with the verifier when an RPC is known. |
| Flare · Stable · Stable Testnet (`eip155:14` · `988` · `2201`) | not attempted | the default asset is USD₮0 (Tether's omnichain token, allowed by the kit's "USDC/USD₮-class" rule), but no vetted RPC was on disk and the onchain symbol/name handling for it has not been looked at. |
| MegaETH · Mezo · Mezo Testnet · Radius · Radius Testnet · Igra | not attempted | Permit2-only or non-Circle dollar tokens; no vetted RPC on disk. The kit offers no Permit2 route, so they would be `listed` at best. |
| Celo USDT and USAT (extra tokens on a chain already in) | not added | one token per row in this release; Celo's USDC is verified. |
| Test networks of the chains added today (Monad, Sei, XDC Apothem, Avalanche Fuji) | not added | low value; the verifier handles them the day someone needs one. |
| Other chains Circle lists (Sonic · HyperEVM · Plume · Morph · Codex · EDGE · X Layer · Cronos · Plasma · Pharos · Injective) | not attempted | the 9 Nov decision stands: not Ethereum L2s / not tested; easy to add with the same verifier. |

## Not verified onchain at all

* **Non-EVM rows** (Hedera, Solana, Sui, Stellar, XRPL, NEAR, Bitcoin) carry `tokens: []`. The verifier speaks EVM JSON-RPC only; the x402 docs name USDC on Solana, Stellar, NEAR, Hedera and others, but nothing about them is claimed here beyond the network ids. Their statuses rest on documentation and our own notes, and none is above `listed`.
* **Tempo** is in as `verified-direct` for its OUSD token (symbol, decimals and supply verified today; the token has no EIP-3009 and its domain separator does not match, so no x402 route is claimed). The direct-transfer path was exercised on Tempo's test network only; no mainnet transfer has been sent by us.

## A finding worth a second pair of eyes

The 9 Nov table spells the **World Chain USDC** address in mixed case that is *not* a valid EIP-55 checksum. The registry stores the corrected
checksum of the same 20 bytes (the verifier found the contract, symbol `USDC`, 6 decimals and the matching EIP-712 domain there today). A page that passes the
old spelling to a checksum-strict library (`getAddress` in ethers or viem) will throw for that chain.
