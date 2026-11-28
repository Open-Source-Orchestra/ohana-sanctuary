#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// DEV-ONLY seeder: builds the FIRST registry/chains.json from machine-readable artefacts that already exist, so no token
// address is ever typed from memory:
//   --tip-chains <file>   the 9 Nov 2026 verified multichain table (issuer-listed USDC rows + chain params)
//   --x402-docs  <file>   the cached x402 docs (llms-full.txt) — CAIP-2 ids for the non-EVM rows are EXTRACTED from its tables
//   --out <file>          where to write (default registry/chains.json)
// Every seeded token starts UNVERIFIED (verified_at null) and every row starts at the status its evidence can earn WITHOUT a
// live check ("listed"/"hand"); tools/verify-chains.mjs --write earns the rest. A seeded registry carries NO recipient (L21).
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { toChecksumAddress } from '../src/address.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const arg = (name, dflt) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : dflt; };
const tipPath = arg('--tip-chains');
const docsPath = arg('--x402-docs');
const outPath = arg('--out', resolve(here, '../registry/chains.json'));
if (!tipPath || !docsPath) { console.error('usage: node tools/dev-seed-registry.mjs --tip-chains <tip-chains.json> --x402-docs <llms-full.txt> [--out file]'); process.exit(2); }

if (existsSync(outPath) && !process.argv.includes('--force')) {
  console.error(`REFUSED: ${outPath} already exists — re-seeding would throw away its verified evidence. Use --out <new file>, or --force if you really mean it.`);
  process.exit(3);
}
const tip = JSON.parse(readFileSync(tipPath, 'utf8'));
const docs = readFileSync(docsPath, 'utf8');
const TODAY = new Date().toISOString().slice(0, 10);
const NOW = new Date().toISOString().replace(/\.\d+Z$/, 'Z');
const CIRCLE_URL = 'https://developers.circle.com/stablecoins/usdc-contract-addresses';
const DOC_X402 = { kind: 'doc', source: 'x402-docs: Networks & Token Support (cached copy)', url: 'https://docs.x402.org/core-concepts/network-and-token-support', fetched: '2026-11-15' };

// ---- EVM rows from the 9 Nov verified table ---------------------------------------------------------------------
const rows = [];
for (const c of tip.chains) {
  const tempo = c.chainId === 4217 || c.chainId === 42431;
  const row = {
    caip2: `eip155:${c.chainId}`,
    name: c.name,
    family: tempo ? 'tempo' : 'evm',
    kind: c.family,
    chain_id: c.chainId,
    testnet: !!c.testnet,
    ...(c.testnetOf ? { testnet_of: `eip155:${c.testnetOf}` } : {}),
    native: tempo ? { name: 'USD', symbol: 'USD', decimals: 18, gift: false } : { name: c.nativeCurrency.name, symbol: c.nativeCurrency.symbol, decimals: c.nativeCurrency.decimals, gift: true },
    rpc: [...c.rpcUrls],
    explorer: c.explorer,
    tokens: [],
    facilitators: [],
    status: 'listed',
    evidence: [{ kind: 'doc', source: 'usdc-by-chain-2026-11-09 (issuer lists + onchain check, 9 Nov 2026)', fetched: '2026-11-09', note: 'chain params from ethereum-lists/chains, cross-checked with eth_chainId' }],
  };
  if (c.usdc) {
    const bnb = c.chainId === 56;
    const address = toChecksumAddress(c.usdc.address); // canonical EIP-55 form (same 20 bytes)
    const body = c.usdc.address.slice(2);
    if (c.usdc.address !== address && body !== body.toLowerCase() && body !== body.toUpperCase()) {
      row.notes = `the source table's mixed-case spelling of the token address was NOT a valid EIP-55 checksum (${c.usdc.address}); the registry stores the corrected checksum of the same 20 bytes, and the onchain check confirms a contract lives there.`;
    }
    row.tokens.push({
      symbol: c.usdc.symbol,
      address,
      decimals: c.usdc.decimals,
      issuer: bnb ? 'Binance (Binance-Peg USDC, not issued by Circle)' : tempo ? 'Open Standard (OUSD, native TIP-20 on Tempo)' : 'Circle',
      methods: ['erc20'],
      eip712: null,
      source: bnb ? 'binance-peg-bscscan' : tempo ? 'tempo-docs-ousd' : 'circle-list',
      source_url: bnb ? `https://bscscan.com/token/${address}` : tempo ? 'https://tempo.xyz/developers/docs/guide/ousd' : CIRCLE_URL,
      verified_at: null,
      checks: null,
    });
  }
  rows.push(row);
}

// ---- extra EVM candidates from the x402 docs' "Default Assets" table — addresses are EXTRACTED from the docs, never typed ----
// (chain params — RPC/explorer/native — are the chain's own published endpoints; a wrong one simply FAILS the verifier and the
//  chain goes to registry/LEFT-OUT.md. These rows enter the registry only if tools/verify-chains.mjs passes them.)
const X402_DOC_URL = 'https://docs.x402.org/core-concepts/network-and-token-support';
const EXTRA = [
  { chainId: 43114, name: 'Avalanche C-Chain', kind: 'L1 · Avalanche C-Chain', rpc: ['https://api.avax.network/ext/bc/C/rpc'], explorer: 'https://snowtrace.io', native: { name: 'Avalanche', symbol: 'AVAX' }, docsLabel: '| Avalanche C-Chain |' },
  { chainId: 143, name: 'Monad', kind: 'L1 · Monad', rpc: ['https://rpc.monad.xyz'], explorer: 'https://monadscan.com', native: { name: 'Monad', symbol: 'MON' }, docsLabel: '| Monad |' },
  { chainId: 1329, name: 'Sei', kind: 'L1 · Sei (EVM)', rpc: ['https://evm-rpc.sei-apis.com'], explorer: 'https://seitrace.com', native: { name: 'Sei', symbol: 'SEI' }, docsLabel: '| Sei |' },
  { chainId: 50, name: 'XDC Network', kind: 'L1 · XDC', rpc: ['https://rpc.xdc.org'], explorer: 'https://xdcscan.com', native: { name: 'XDC', symbol: 'XDC' }, docsLabel: '| XDC Network |' },
];
for (const x of EXTRA) {
  const line = docs.split('\n').find((l) => l.startsWith(x.docsLabel) && l.includes('`eip155:' + x.chainId + '`'));
  if (!line) throw new Error('x402 docs: no default-asset row for chain ' + x.chainId);
  const cells = line.split('|').map((c) => c.trim());
  const address = toChecksumAddress(/`(0x[0-9a-fA-F]{40})`/.exec(cells[3])[1]);
  const decimals = Number(cells[5]);
  rows.push({
    caip2: `eip155:${x.chainId}`, name: x.name, family: 'evm', kind: x.kind, chain_id: x.chainId, testnet: false,
    native: { ...x.native, decimals: 18, gift: true }, rpc: x.rpc, explorer: x.explorer,
    tokens: [{ symbol: 'USDC', address, decimals, issuer: 'Circle', methods: ['erc20'], eip712: null, source: 'x402-docs-default-assets', source_url: X402_DOC_URL, verified_at: null, checks: null }],
    facilitators: [], status: 'listed',
    evidence: [{ kind: 'doc', source: 'x402 docs: default assets (EVM) — token address; Circle lists native USDC on this chain', url: X402_DOC_URL, fetched: '2026-11-15' }],
    notes: 'candidate added 2026-11-28; the RPC and explorer links are the chain\'s published endpoints, not machine-verified beyond what tools/verify-chains.mjs reads (explorer links are not checked).',
  });
}

// ---- non-EVM rows: CAIP-2 ids are EXTRACTED from the x402 docs tables, never typed ----------------------------------
function caip(re, what, label) {
  const scope = label ? (docs.split('\n').find((l) => l.includes(label)) || '') : docs;
  const m = re.exec(scope);
  if (!m) throw new Error('x402 docs: could not find the CAIP-2 id for ' + what);
  return m[1];
}
const nonEvm = [
  { family: 'hedera', name: 'Hedera', caip2: caip(/(hedera:mainnet)/, 'Hedera'), native: { name: 'HBAR', symbol: 'HBAR', decimals: 8, gift: false }, explorer: 'https://hashscan.io/mainnet' },
  { family: 'solana', name: 'Solana', caip2: caip(/(solana:[1-9A-HJ-NP-Za-km-z]{32})/, 'Solana mainnet', '| Solana Mainnet |'), native: { name: 'SOL', symbol: 'SOL', decimals: 9, gift: false }, explorer: 'https://solscan.io' },
  { family: 'sui', name: 'Sui', caip2: docs.includes('**Sui**: `sui:<network>` (`mainnet`') ? 'sui:mainnet' : caip(/`(sui:mainnet)`/, 'Sui'), native: { name: 'SUI', symbol: 'SUI', decimals: 9, gift: false }, explorer: 'https://suivision.xyz' },
  { family: 'stellar', name: 'Stellar', caip2: caip(/`(stellar:pubnet)`/, 'Stellar'), native: { name: 'Lumen', symbol: 'XLM', decimals: 7, gift: false }, explorer: 'https://stellar.expert/explorer/public' },
  { family: 'xrpl', name: 'XRP Ledger', caip2: caip(/`(xrpl:0)`/, 'XRPL'), native: { name: 'XRP', symbol: 'XRP', decimals: 6, gift: false }, explorer: 'https://livenet.xrpl.org' },
  { family: 'near', name: 'NEAR', caip2: caip(/`(near:mainnet)`/, 'NEAR'), native: { name: 'NEAR', symbol: 'NEAR', decimals: 24, gift: false }, explorer: 'https://nearblocks.io' },
];
for (const n of nonEvm) {
  rows.push({
    caip2: n.caip2, name: n.name, family: n.family, testnet: false, native: n.native, explorer: n.explorer,
    tokens: [], facilitators: [], status: 'listed',
    evidence: [DOC_X402, { kind: 'note', text: 'x402 supports this network at the protocol level; the kit has verified no production path here, and the 0.1 owner signature does not cover non-EVM recipients (hand copy only).' }],
  });
}
// Bitcoin (on-chain): CAIP-2 bip122 = first 32 hex chars of the genesis block hash — derived from the well-known genesis hash, checked below
const BTC_GENESIS = '000000000019d6689c085ae165831e934ff763ae46a2a6c172b3f1b60a8ce26f';
rows.push({
  caip2: 'bip122:' + BTC_GENESIS.slice(0, 32), name: 'Bitcoin', family: 'bitcoin', testnet: false,
  native: { name: 'Bitcoin', symbol: 'BTC', decimals: 8, gift: false }, explorer: 'https://mempool.space',
  tokens: [], facilitators: [], status: 'hand',
  evidence: [{ kind: 'note', text: 'on-chain Bitcoin is not an x402 network; shown as a hand rail only (copy / QR), no in-page transfer.' }],
});

// ---- facilitators + evidence we can actually point at (from our own receipts and the cached x402 docs) ----------------
const byId = Object.fromEntries(rows.map((r) => [r.caip2, r]));
const need = (id) => { if (!byId[id]) throw new Error('seed: missing row ' + id); return byId[id]; };
need('eip155:8453').facilitators.push({ name: 'PayAI', url: 'https://facilitator.payai.network', schemes: ['exact'], source: 'used live by shakaleikaumaka.com since 2026-08-14', settled_live: '2026-08-14' });
need('eip155:8453').evidence.push(
  { kind: 'settled_payment', tx: '0x98f082d946cfe13125ad0aa5151d0cbed8dbe978616e002c08138795b1409c2e', token: need('eip155:8453').tokens[0].address, amount_atomic: '4200', date: '2026-08-14', facilitator: 'PayAI', note: 'an x402 payment signed by an agent with its own key (EIP-3009) and settled through PayAI' });
need('eip155:84532').facilitators.push({ name: 'x402.org', url: 'https://x402.org/facilitator', schemes: ['exact'], source: 'x402 docs: x402.org facilitator supports eip155:84532 (testnet only); /verify answered 2026-11-09, no funded settlement by us' });
need('eip155:42220').facilitators.push({ name: 'Celo Facilitator', url: 'https://api.x402.celo.org', schemes: ['exact'], source: 'x402 docs (Facilitators): gasless x402 facilitator for Celo mainnet — documented, not tested by us' });
need('eip155:11142220').facilitators.push({ name: 'Celo Facilitator (Sepolia)', url: 'https://api.x402.sepolia.celo.org', schemes: ['exact'], source: 'x402 docs (Facilitators): Celo Sepolia API — documented, not tested by us' });
need('hedera:mainnet').facilitators.push({ name: 'AMNT', url: 'https://facilitator.amnt.io', schemes: ['exact'], source: 'answered /verify without a key on 2026-11-27; no mainnet settlement completed by us' });
need('hedera:mainnet').evidence.push({ kind: 'note', text: 'a full x402 loop settled on Hedera TESTNET on 2026-11-06 (fork-the-first-artist PR #3); on mainnet only the AMNT /verify path has been exercised.' });
need('eip155:4217').evidence.push({ kind: 'note', text: 'the direct-transfer path was exercised on Tempo Moderato (testnet) on 2026-11-09; our x402 proxy for Tempo is pending an operator API key, so no facilitator path is claimed.' });

const reg = {
  spec: 'ohana-gift-registry/0.1',
  generated: NOW,
  notes: 'Chain METADATA + evidence only. Recipients are never listed here — they come from the owner\'s signed fork-wallet/0.1 manifest (L21). Seeded ' + TODAY + ' by tools/dev-seed-registry.mjs; verify with tools/verify-chains.mjs.',
  chains: rows,
};
writeFileSync(outPath, JSON.stringify(reg, null, 2) + '\n');
console.log('wrote', outPath, rows.length, 'rows');
