<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->
<!-- Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana -->
# EVIDENCE — the ETH → USDC split gift, simulated on Base mainnet state

Run by `tools/swap-simulate.mjs` (a machine ran it) at 2026-12-05T18:37:32.293Z with `OHANA_LIVE=1`: keyless JSON-RPC reads (eth_chainId · eth_blockNumber · eth_call · eth_simulateV1) on mainnet.base.org and base-rpc.publicnode.com. **No transaction was signed or sent; no key exists in this run;** the simulated blocks are discarded by the RPCs. The giver is a throwaway address `0xfb54D383Eb810239A07a0708466339Bf52FD250D` with a state-override balance.

Payees (arguments, law L21): artist `0x81CB42F180437637696182d828916c89e00D1d1d` · steward `0x0BA16CA22b49215eA4aC50eb990a6e4D3669095a` · even gift `0xe093C335aaf5e33118CEe29234F3BDE8E3aAf29D`.

```
$1 gift · 0.000756393522035575 ETH (sized by an exact-output quote at block 66527360) · exact-input quote at block 66527362: 1 USDC · minimum 0.995 · deadline 1796497050
  PASS mainnet.base.org · simulated block 66527379 (ts 1796495851) · gas 210649 · USDC out 1.000071 → artist 0.963068 · steward 0.036903 · even 0.0001 · router ΔUSDC 0 ΔWETH 0
  PASS base-rpc.publicnode.com · simulated block 66527379 (ts 1796495851) · gas 210649 · USDC out 1.000071 → artist 0.963068 · steward 0.036903 · even 0.0001 · router ΔUSDC 0 ΔWETH 0
$10 gift · 0.007563950043902773 ETH (sized by an exact-output quote at block 66527364) · exact-input quote at block 66527366: 10 USDC · minimum 9.95 · deadline 1796497051
  PASS mainnet.base.org · simulated block 66527381 (ts 1796495851) · gas 210627 · USDC out 9.99854 → artist 9.628594 · steward 0.368947 · even 0.000999 · router ΔUSDC 0 ΔWETH 0
  PASS base-rpc.publicnode.com · simulated block 66527382 (ts 1796495852) · gas 210627 · USDC out 9.99854 → artist 9.628594 · steward 0.368947 · even 0.000999 · router ΔUSDC 0 ΔWETH 0
```

Each line was judged by `src/swap/simulate.mjs` (`judgeAll`): router call status 1; one USDC transfer into the router and three out of it, in the order artist · steward · even gift, equal to the router's own arithmetic (`routerSplit`) and within the 96.3 / 3.69 / 0.01 tolerance (`splitProblems`); the output at or above the transaction's minimum; the router's USDC and WETH balances unchanged; each payee's balance up by its line; the throwaway giver's ETH sent once to the router; the deadline within the hour after the simulated block. Replay offline: `node tools/swap-simulate.mjs --offline test/fixtures/swap-simulate-recorded.json`.
