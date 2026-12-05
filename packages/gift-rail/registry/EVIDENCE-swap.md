<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->
<!-- Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana -->
# EVIDENCE — swap lane (read-only live quote)

Run by `tools/swap-quote.mjs` at 2026-12-05T01:17:57.369Z with `OHANA_LIVE=1`: keyless JSON-RPC reads (eth_chainId · eth_blockNumber · eth_call), two public RPCs that had to agree byte for byte at the same block. No transaction, no key, no wallet.

| what | value |
|---|---|
| chain | Base · eip155:8453 |
| QuoterV2 | `0x3d4e44Eb1374240CE5F1B871ab261CD16335B76a` |
| pool | WETH `0x4200000000000000000000000000000000000006` → USDC `0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913` · fee 500 (0.05 %) |
| amount in | 0.01 ETH (10000000000000000 wei) |
| block (from the response) | 66215507 (`0x3f25e53`) |
| sources that agreed | mainnet.base.org · base-rpc.publicnode.com |
| amount out | 13884552 = 13.884552 USDC |
| ticks crossed · gas estimate | 1 · 72973 |
| router split at the quote | artist 13.370823 · steward 0.512341 · even gift 0.001388 USDC |

The quote is a snapshot of one block; the recorded exchange is `test/fixtures/swap-quote-recorded.json` and the offline tests replay it. A quote is not a settlement: nothing was swapped, nothing was sent.
