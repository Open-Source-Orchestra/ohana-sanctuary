<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->
<!-- Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana -->
# EVIDENCE — the ETH → USDC split gift, simulated on Base mainnet state

Run by `tools/swap-simulate.mjs` (a machine ran it) at 2026-12-05T18:29:17.802Z with `OHANA_LIVE=1`: keyless JSON-RPC reads (eth_chainId · eth_blockNumber · eth_call · eth_simulateV1) on mainnet.base.org and base-rpc.publicnode.com. **No transaction was signed or sent; no key exists in this run;** the simulated blocks are discarded by the RPCs. The giver is a throwaway address `0xfb54D383Eb810239A07a0708466339Bf52FD250D` with a state-override balance.

Payees (arguments, law L21): artist `0x25965899f4600b3AA5362ee4f34be95E5E62c934` · steward `0x7BbfaED0aA32C99Cec8817b99FE3E0b288489777` · even gift `0x7142C5e706d1223f5726d10FBe0b57FAA2b1af4B`.

```
$1 gift · 0.00074866784801842 ETH (sized by an exact-output quote at block 66524887) · exact-input quote at block 66524889: 1 USDC · minimum 0.995 · deadline 1796496555
  PASS mainnet.base.org · simulated block 66524907 (ts 1796495357) · gas 192598 · USDC out 1.000485 → artist 0.963467 · steward 0.036918 · even 0.0001 · router ΔUSDC 0 ΔWETH 0
  PASS base-rpc.publicnode.com · simulated block 66524907 (ts 1796495357) · gas 192598 · USDC out 1.000485 → artist 0.963467 · steward 0.036918 · even 0.0001 · router ΔUSDC 0 ΔWETH 0
$10 gift · 0.007486692662391389 ETH (sized by an exact-output quote at block 66524892) · exact-input quote at block 66524894: 10 USDC · minimum 9.95 · deadline 1796496556
  PASS mainnet.base.org · simulated block 66524910 (ts 1796495357) · gas 192598 · USDC out 10.004854 → artist 9.634674 · steward 0.36918 · even 0.001 · router ΔUSDC 0 ΔWETH 0
  PASS base-rpc.publicnode.com · simulated block 66524911 (ts 1796495357) · gas 192598 · USDC out 10.004854 → artist 9.634674 · steward 0.36918 · even 0.001 · router ΔUSDC 0 ΔWETH 0
```

Each line was judged by `src/swap/simulate.mjs` (`judgeAll`): router call status 1; one USDC transfer into the router and three out of it, in the order artist · steward · even gift, equal to the router's own arithmetic (`routerSplit`) and within the 96.3 / 3.69 / 0.01 tolerance (`splitProblems`); the output at or above the transaction's minimum; the router's USDC and WETH balances unchanged; each payee's balance up by its line; the throwaway giver's ETH sent once to the router; the deadline within the hour after the simulated block. Replay offline: `node tools/swap-simulate.mjs --offline test/fixtures/swap-simulate-recorded.json`.
