#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// A read-only live quote on Base through two public RPCs that must agree — behind OHANA_LIVE=1, keyless, eth_blockNumber/eth_chainId/eth_call only.
// Usage:  OHANA_LIVE=1 node tools/swap-quote.mjs [--eth 0.01] [--fee 500] [--record test/fixtures/swap-quote-recorded.json] [--evidence registry/EVIDENCE-swap.md]
//         node tools/swap-quote.mjs --offline test/fixtures/swap-quote-recorded.json      (replays the recording; fails closed on anything not recorded)
// Without OHANA_LIVE=1 and without --offline it prints what it WOULD ask and exits 2: nothing leaves this machine by accident.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { BASE, BASE_PUBLIC_RPCS } from '../src/swap/addresses.mjs';
import { quoteExactInputSingle, rpcSource, quoteCalldata, USER_AGENT } from '../src/swap/quote.mjs';
import { routerSplit } from '../src/swap/split.mjs';
import { parseDecimal, formatAtomic } from '../src/amounts.mjs';

const PKG = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
const opt = (name, dflt) => { const i = argv.indexOf('--' + name); return i >= 0 ? argv[i + 1] : dflt; };
const eth = opt('eth', '0.01');
const fee = Number(opt('fee', '500'));
const amountIn = parseDecimal(eth, 18);
const offline = opt('offline', null);
const record = opt('record', null);
const evidence = opt('evidence', null);

/** a recording source: answers only what was recorded, byte for byte; anything else is refused (fail closed) */
export function recordedSource(name, log) {
  return { name, async request(method, params) {
    const hit = log.find((e) => e.source === name && e.method === method && JSON.stringify(e.params) === JSON.stringify(params));
    if (!hit) throw new Error(`recording has no answer for ${name} ${method} ${JSON.stringify(params)}`);
    return hit.result;
  } };
}
/** wrap a live source so every exchange is kept */
const taping = (src, log) => ({ name: src.name, async request(method, params) { const result = await src.request(method, params); log.push({ source: src.name, method, params, result }); return result; } });

async function main() {
  let sources; const log = [];
  if (offline) {
    const rec = JSON.parse(readFileSync(resolve(PKG, offline), 'utf8'));
    sources = rec.sources.map((n) => recordedSource(n, rec.log));
  } else if (process.env.OHANA_LIVE === '1') {
    sources = BASE_PUBLIC_RPCS.map((u) => taping(rpcSource(u), log));
  } else {
    process.stdout.write(`dry run (set OHANA_LIVE=1 to ask the chain): would POST eth_chainId, eth_blockNumber and eth_call to ${BASE_PUBLIC_RPCS.join(' and ')}\n  to: ${BASE.quoterV2}\n  data: ${quoteCalldata({ tokenIn: BASE.weth, tokenOut: BASE.usdc, amountIn, fee })}\n  user-agent: ${USER_AGENT}\n`);
    process.exitCode = 2; return;
  }
  const q = await quoteExactInputSingle({ amountIn, fee, sources });
  const split = routerSplit(q.amountOut);
  const usdc = (n) => formatAtomic(n, BASE.usdcDecimals);
  const when = new Date().toISOString();
  const lines = [
    `quote ${eth} ETH → USDC on Base · pool fee ${fee / 10_000} % · QuoterV2 ${BASE.quoterV2}`,
    `block ${q.block} (${q.blockHex}) · sources agree: ${q.sources.join(' = ')}`,
    `amountOut ${q.amountOut} = ${usdc(q.amountOut)} USDC · ticks crossed ${q.initializedTicksCrossed} · gas estimate ${q.gasEstimate}`,
    `router split at the quote: artist ${usdc(split.artist)} · steward ${usdc(split.steward)} · even gift ${usdc(split.even)} (sum ${usdc(split.artist + split.steward + split.even)})`,
  ];
  process.stdout.write(lines.join('\n') + '\n');
  if (record && !offline) {
    const out = resolve(PKG, record); mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, JSON.stringify({ recorded_at: when, chain: 'eip155:8453', quoter: BASE.quoterV2, eth, fee, amountIn: amountIn.toString(), block: q.block.toString(), amountOut: q.amountOut.toString(), sources: q.sources, log }, null, 1) + '\n');
    process.stdout.write(`recorded → ${record}\n`);
  }
  if (evidence && !offline) {
    const out = resolve(PKG, evidence);
    const md = ['<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->', '<!-- Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana -->', '# EVIDENCE — swap lane (read-only live quote)', '',
      `Run by \`tools/swap-quote.mjs\` at ${when} with \`OHANA_LIVE=1\`: keyless JSON-RPC reads (eth_chainId · eth_blockNumber · eth_call), two public RPCs that had to agree byte for byte at the same block. No transaction, no key, no wallet.`, '',
      '| what | value |', '|---|---|',
      `| chain | Base · eip155:8453 |`, `| QuoterV2 | \`${BASE.quoterV2}\` |`, `| pool | WETH \`${BASE.weth}\` → USDC \`${BASE.usdc}\` · fee ${fee} (${fee / 10_000} %) |`,
      `| amount in | ${eth} ETH (${amountIn} wei) |`, `| block (from the response) | ${q.block} (\`${q.blockHex}\`) |`, `| sources that agreed | ${q.sources.join(' · ')} |`,
      `| amount out | ${q.amountOut} = ${usdc(q.amountOut)} USDC |`, `| ticks crossed · gas estimate | ${q.initializedTicksCrossed} · ${q.gasEstimate} |`,
      `| router split at the quote | artist ${usdc(split.artist)} · steward ${usdc(split.steward)} · even gift ${usdc(split.even)} USDC |`, '',
      'The quote is a snapshot of one block; the recorded exchange is `test/fixtures/swap-quote-recorded.json` and the offline tests replay it. A quote is not a settlement: nothing was swapped, nothing was sent.', ''].join('\n');
    writeFileSync(out, md);
    process.stdout.write(`evidence → ${evidence}\n`);
  }
}
// run only as a command (the tests import `recordedSource` from here without running anything)
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main().catch((e) => { process.stderr.write(`refused: ${e.code || e.name}: ${e.message}\n`); process.exitCode = 1; });
