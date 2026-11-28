<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->
<!-- Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana -->
# Gift-rail chain verification — 2026-11-28T05:07:30Z

Verifier `tools/verify-chains.mjs 0.1` · read-only JSON-RPC (eth_chainId, eth_blockNumber, eth_getBlockByNumber, eth_getCode, eth_call, eth_getTransactionReceipt) · ≤ 1 request/s per RPC domain · 299 requests · polite User-Agent · registry `registry/chains.json`.
Rows checked: 33 EVM · 7 non-EVM rows skipped (no onchain check is performed for them). Passed: 33 · failed: 0.

| Chain | chainId | RPC used | eth_chainId | block age s | symbol | name | decimals | totalSupply | code bytes | domain separator | EIP-3009 | result |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| Ethereum | 1 | https://ethereum-rpc.publicnode.com | 1 | 7 | USDC | USD Coin | 6 | 45,028,582,864.30 | 2186 | ok | ok | ✅ |
| Base | 8453 | https://mainnet.base.org | 8453 | 0 | USDC | USD Coin | 6 | 4,273,719,132.80 | 1852 | ok | ok | ✅ |
| OP Mainnet | 10 | https://mainnet.optimism.io | 10 | 0 | USDC | USD Coin | 6 | 130,230,397.16 | 1852 | ok | ok | ✅ |
| Arbitrum One | 42161 | https://arb1.arbitrum.io/rpc | 42161 | 0 | USDC | USD Coin | 6 | 2,597,140,467.41 | 1852 | ok | ok | ✅ |
| World Chain | 480 | https://worldchain-mainnet.g.alchemy.com/public | 480 | 0 | USDC | USDC | 6 | 17,183,513.10 | 1852 | ok | ok | ✅ |
| Unichain | 130 | https://mainnet.unichain.org | 130 | 0 | USDC | USDC | 6 | 19,710,017.98 | 1798 | ok | ok | ✅ |
| Ink | 57073 | https://rpc-gel.inkonchain.com | 57073 | 1 | USDC | USDC | 6 | 71,313,529.31 | 1798 | ok | ok | ✅ |
| Celo | 42220 | https://forno.celo.org | 42220 | 2 | USDC | USDC | 6 | 16,524,830.00 | 1798 | ok | ok | ✅ |
| Linea | 59144 | https://rpc.linea.build | 59144 | 4 | USDC | USDC | 6 | 24,332,512.46 | 1852 | ok | ok | ✅ |
| ZKsync Era | 324 | https://mainnet.era.zksync.io | 324 | 1 | USDC | USDC | 6 | 10,636,431.82 | 8672 | ok | ok | ✅ |
| Polygon PoS | 137 | https://polygon-bor-rpc.publicnode.com | 137 | 0 | USDC | USD Coin | 6 | 608,698,313.33 | 1852 | ok | ok | ✅ |
| BNB Smart Chain | 56 | https://bsc-dataseed1.bnbchain.org | 56 | 0 | USDC | USD Coin | 18 | 1,488,999,877.43 | 1596 | unavailable | absent | ✅ |
| Tempo | 4217 | https://rpc.tempo.xyz | 4217 | 0 | OUSD | OpenUSD | 6 | 645,267,340.06 | 1 | mismatch | absent | ✅ |
| Scroll | 534352 | https://rpc.scroll.io | 534352 | 0 | — | — | — | — | — | — | — | ✅ (no token: native gift only) |
| Soneium | 1868 | https://rpc.soneium.org | 1868 | 0 | — | — | — | — | — | — | — | ✅ (no token: native gift only) |
| Zora | 7777777 | https://rpc.zora.energy | 7777777 | 0 | — | — | — | — | — | — | — | ✅ (no token: native gift only) |
| Mode | 34443 | https://mainnet.mode.network | 34443 | 0 | — | — | — | — | — | — | — | ✅ (no token: native gift only) |
| Ethereum Sepolia | 11155111 | https://ethereum-sepolia-rpc.publicnode.com | 11155111 | 15 | USDC | USDC | 6 | 10,741,870,349,539.22 | 1798 | ok | ok | ✅ |
| Base Sepolia | 84532 | https://sepolia.base.org | 84532 | 0 | USDC | USDC | 6 | 89,291,676,288.93 | 1798 | ok | ok | ✅ |
| OP Sepolia | 11155420 | https://sepolia.optimism.io | 11155420 | 0 | USDC | USDC | 6 | 40,938,636,415.96 | 1798 | ok | ok | ✅ |
| Arbitrum Sepolia | 421614 | https://sepolia-rollup.arbitrum.io/rpc | 421614 | 0 | USDC | USD Coin | 6 | 68,752,749,991.84 | 1798 | ok | ok | ✅ |
| World Chain Sepolia | 4801 | https://worldchain-sepolia.g.alchemy.com/public | 4801 | 0 | USDC | USDC | 6 | 6,345,185.85 | 1852 | ok | ok | ✅ |
| Unichain Sepolia | 1301 | https://sepolia.unichain.org | 1301 | 0 | USDC | USDC | 6 | 46,888,055.44 | 1798 | ok | ok | ✅ |
| Ink Sepolia | 763373 | https://rpc-gel-sepolia.inkonchain.com | 763373 | 1 | USDC | USDC | 6 | 3,201,012.95 | 1798 | ok | ok | ✅ |
| Celo Sepolia | 11142220 | https://forno.celo-sepolia.celo-testnet.org | 11142220 | 2 | USDC | USDC | 6 | 986,259,764.29 | 1798 | ok | ok | ✅ |
| Linea Sepolia | 59141 | https://rpc.sepolia.linea.build | 59141 | 2 | USDC | USD//C | 6 | 6,140,751,209.55 | 1852 | mismatch | ok | ✅ |
| ZKsync Sepolia | 300 | https://sepolia.era.zksync.dev | 300 | 4 | USDC | USDC | 6 | 216,647,344.89 | 8672 | ok | ok | ✅ |
| Tempo Moderato | 42431 | https://rpc.moderato.tempo.xyz | 42431 | 0 | OUSD | OpenUSD | 6 | 3,731,804,000,000.00 | 1 | mismatch | absent | ✅ |
| Polygon Amoy | 80002 | https://polygon-amoy-bor-rpc.publicnode.com | 80002 | 0 | USDC | USDC | 6 | 110,937,255,329.53 | 1798 | ok | ok | ✅ |
| Avalanche C-Chain | 43114 | https://api.avax.network/ext/bc/C/rpc | 43114 | 1 | USDC | USD Coin | 6 | 212,099,560.43 | 1852 | ok | ok | ✅ |
| Monad | 143 | https://rpc.monad.xyz | 143 | 0 | USDC | USDC | 6 | 179,941,392.62 | 1798 | ok | ok | ✅ |
| Sei | 1329 | https://evm-rpc.sei-apis.com | 1329 | 0 | USDC | USDC | 6 | 36,533,444.97 | 1798 | ok | ok | ✅ |
| XDC Network | 50 | https://erpc.xinfin.network | 50 | 0 | USDC | USDC | 6 | 57,472,004.95 | 1798 | ok | ok | ✅ |

## Settlement evidence (rows claiming `live`)

| Chain | tx | block | result |
|---|---|---|---|
| Base | `0x98f082d946cfe13125ad0aa5151d0cbed8dbe978616e002c08138795b1409c2e` | 49975559 | ✅ status 1 · Transfer log of the stated amount · AuthorizationUsed (both emitted by the token) |

## Not verified onchain (non-EVM)

- Hedera (`hedera:mainnet`): non-EVM row: no onchain check is performed; its status rests on docs/notes only
- Solana (`solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp`): non-EVM row: no onchain check is performed; its status rests on docs/notes only
- Sui (`sui:mainnet`): non-EVM row: no onchain check is performed; its status rests on docs/notes only
- Stellar (`stellar:pubnet`): non-EVM row: no onchain check is performed; its status rests on docs/notes only
- XRP Ledger (`xrpl:0`): non-EVM row: no onchain check is performed; its status rests on docs/notes only
- NEAR (`near:mainnet`): non-EVM row: no onchain check is performed; its status rests on docs/notes only
- Bitcoin (`bip122:000000000019d6689c085ae165831e93`): non-EVM row: no onchain check is performed; its status rests on docs/notes only
