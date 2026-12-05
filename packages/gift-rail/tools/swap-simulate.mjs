#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// "Proven safe before anyone signs": a USD-sized ETH gift on Base is quoted (two public RPCs that must agree), built (unsigned Universal Router calldata),
// and SIMULATED on Base's real state on BOTH RPCs (eth_simulateV1, a throwaway `from` with a state-override balance) — then judged by src/swap/simulate.mjs:
// three USDC transfers to the three payees exactly as the router's arithmetic predicts, nothing left in the router, the deadline sane. Keyless; nothing is
// signed or sent; the simulated blocks are thrown away by the RPCs.
// Usage:  OHANA_LIVE=1 node tools/swap-simulate.mjs --usd 1,10 --artist 0x… --steward 0x… --even 0x… [--record <fixture.json>] [--evidence <file.md>]
//         node tools/swap-simulate.mjs --offline test/fixtures/swap-simulate-recorded.json   (replays the recording; fails closed on anything not recorded)
// The payees are ARGUMENTS (law L21: no wallet of anyone is a default here). Without OHANA_LIVE=1 and without --offline: a dry run, exit 2.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BASE, BASE_PUBLIC_RPCS } from '../src/swap/addresses.mjs';
import { quoteExactInputSingle, quoteExactOutputSingle, simulateOnSources, rpcSource } from '../src/swap/quote.mjs';
import { buildNativeGiftSwap, payeesProblems } from '../src/swap/build.mjs';
import { simulationParams, judgeAll, TRANSFER_TOPIC } from '../src/swap/simulate.mjs';
import { toChecksumAddress } from '../src/address.mjs';
import { keccak256 } from '../src/keccak.mjs';
import { bytesToHex } from '../src/bytes.mjs';
import { parseDecimal, formatAtomic } from '../src/amounts.mjs';

const PKG = resolve(dirname(fileURLToPath(import.meta.url)), '..');
/** a throwaway giver nobody holds a key for (derived from a public phrase) — it only ever exists inside a simulated block, with an overridden balance */
export const THROWAWAY_FROM = toChecksumAddress('0x' + bytesToHex(keccak256('ohana-sanctuary · throwaway giver for read-only simulations')).slice(26));
export const LAG_BLOCKS = 15;           // 3 s of Base below the lower head (see quote.mjs commonBlock)
export const EXTRA_WEI = 10n ** 16n;    // the override gives the throwaway the gift + 0.01 ETH (validation is off, so no gas is charged)

/** a recording source: answers only what was recorded, byte for byte and IN ORDER (each recorded answer is used once — the head moves between
 *  two eth_blockNumber calls); anything else is refused (fail closed) */
export function recordedSource(name, log) {
  const used = new Set();
  return { name, async request(method, params) {
    const i = log.findIndex((e, k) => !used.has(k) && e.source === name && e.method === method && JSON.stringify(e.params) === JSON.stringify(params));
    if (i < 0) throw new Error(`recording has no answer for ${name} ${method}`);
    used.add(i); return log[i].result;
  } };
}
const taping = (src, log) => ({ name: src.name, async request(method, params) { const result = await src.request(method, params); log.push({ source: src.name, method, params, result }); return result; } });

/** one USD-sized gift end to end → { usd, sizing, quote, tx, all } (throws QuoteRefused / RangeError on any refusal) */
export async function proveGift({ usd, payees, sources, nowSec, fee = 500, from = THROWAWAY_FROM }) {
  const usdcOut = parseDecimal(String(usd), BASE.usdcDecimals);
  const sizing = await quoteExactOutputSingle({ amountOut: usdcOut, fee, sources, lagBlocks: LAG_BLOCKS });
  const quote = await quoteExactInputSingle({ amountIn: sizing.amountIn, fee, sources, lagBlocks: LAG_BLOCKS });
  const tx = buildNativeGiftSwap({ amountIn: sizing.amountIn, quote, payees, nowSec, fee });
  const params = simulationParams({ tx, from, balanceWei: tx.value + EXTRA_WEI });
  const runs = await simulateOnSources({ params, sources });
  const all = judgeAll({ runs, tx, from });
  return { usd: String(usd), sizing, quote, tx, params, runs, all };
}

const argv = process.argv.slice(2);
const opt = (name, dflt) => { const i = argv.indexOf('--' + name); return i >= 0 ? argv[i + 1] : dflt; };

async function main() {
  const offline = opt('offline', null);
  let rec = null; let sources; const log = [];
  if (offline) rec = JSON.parse(readFileSync(resolve(PKG, offline), 'utf8'));
  const usds = rec ? rec.usd : String(opt('usd', '1,10')).split(',').map((s) => s.trim()).filter(Boolean);
  const payees = rec ? rec.payees : { artist: opt('artist', ''), steward: opt('steward', ''), even: opt('even', '') };
  const pp = payeesProblems(payees);
  if (pp.length) { process.stderr.write('refused: ' + pp.join('; ') + '\n'); process.exitCode = 2; return; }
  if (rec) sources = rec.sources.map((n) => recordedSource(n, rec.log));
  else if (process.env.OHANA_LIVE === '1') sources = BASE_PUBLIC_RPCS.map((u) => taping(rpcSource(u), log));
  else { process.stdout.write(`dry run (set OHANA_LIVE=1): would quote ${usds.map((u) => '$' + u).join(' and ')} of ETH → USDC and eth_simulateV1 the gift on ${BASE_PUBLIC_RPCS.join(' and ')} from ${THROWAWAY_FROM}\n`); process.exitCode = 2; return; }
  const u = (n) => formatAtomic(n, BASE.usdcDecimals);
  const out = []; const lines = []; let bad = 0;
  for (const usd of usds) {
    const nowSec = rec ? rec.nowSec[usd] : Math.floor(Date.now() / 1000);
    const r = await proveGift({ usd, payees, sources, nowSec });
    const at = new Date().toISOString();
    lines.push(`$${usd} gift · ${formatAtomic(r.tx.value, 18)} ETH (sized by an exact-output quote at block ${r.sizing.block}) · exact-input quote at block ${r.quote.block}: ${u(r.quote.amountOut)} USDC · minimum ${u(r.tx.amountOutMin)} · deadline ${r.tx.deadline}`);
    for (const v of r.all.verdicts) lines.push(`  ${v.ok ? 'PASS' : 'FAIL'} ${v.name} · simulated block ${v.block} (ts ${v.timestamp}) · gas ${v.gasUsed} · USDC out ${v.usdcOut === null ? '-' : u(v.usdcOut)} → artist ${v.split ? u(v.split.artist) : '-'} · steward ${v.split ? u(v.split.steward) : '-'} · even ${v.split ? u(v.split.even) : '-'} · router ΔUSDC ${v.deltas ? v.deltas.routerUsdc : '-'} ΔWETH ${v.deltas ? v.deltas.routerWeth : '-'}${v.ok ? '' : ' · ' + v.problems.join(' | ')}`);
    if (!r.all.ok) bad++;
    out.push({ usd, at, nowSec, ethWei: r.tx.value.toString(), sizingBlock: r.sizing.block.toString(), quoteBlock: r.quote.block.toString(), quoteUsdcOut: r.quote.amountOut.toString(), amountOutMin: r.tx.amountOutMin.toString(), deadline: r.tx.deadline.toString(), data: r.tx.data,
      verdicts: r.all.verdicts.map((v) => ({ rpc: v.name, ok: v.ok, block: String(v.block), timestamp: String(v.timestamp), gasUsed: String(v.gasUsed), usdcOut: String(v.usdcOut), artist: v.split && String(v.split.artist), steward: v.split && String(v.split.steward), even: v.split && String(v.split.even), routerUsdcDelta: v.deltas && String(v.deltas.routerUsdc), routerWethDelta: v.deltas && String(v.deltas.routerWeth), ethFromGiver: String(v.ethFromGiver), problems: v.problems })) });
  }
  process.stdout.write(lines.join('\n') + '\n');
  const record = opt('record', null);
  if (record && !rec) {
    const f = resolve(PKG, record); mkdirSync(dirname(f), { recursive: true });
    writeFileSync(f, JSON.stringify({ note: 'recorded by tools/swap-simulate.mjs with OHANA_LIVE=1 — keyless reads and eth_simulateV1 only; nothing signed or sent', recorded_at: new Date().toISOString(), from: THROWAWAY_FROM, transferTopic: TRANSFER_TOPIC, usd: usds, payees, nowSec: Object.fromEntries(out.map((o) => [o.usd, o.nowSec])), sources: sources.map((s) => s.name), results: out, log }, null, 1) + '\n');
    process.stdout.write(`recorded → ${record}\n`);
  }
  const ev = opt('evidence', null);
  if (ev && !rec) {
    const f = resolve(PKG, ev); mkdirSync(dirname(f), { recursive: true });
    const md = ['<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->', '<!-- Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana -->', '# EVIDENCE — the ETH → USDC split gift, simulated on Base mainnet state', '',
      `Run by \`tools/swap-simulate.mjs\` (a machine ran it) at ${new Date().toISOString()} with \`OHANA_LIVE=1\`: keyless JSON-RPC reads (eth_chainId · eth_blockNumber · eth_call · eth_simulateV1) on ${sources.map((s) => s.name).join(' and ')}. **No transaction was signed or sent; no key exists in this run;** the simulated blocks are discarded by the RPCs. The giver is a throwaway address \`${THROWAWAY_FROM}\` with a state-override balance.`, '',
      `Payees (arguments, law L21): artist \`${payees.artist}\` · steward \`${payees.steward}\` · even gift \`${payees.even}\`.`, '', '```', ...lines, '```', '',
      'Each line was judged by `src/swap/simulate.mjs` (`judgeAll`): router call status 1; one USDC transfer into the router and three out of it, in the order artist · steward · even gift, equal to the router\'s own arithmetic (`routerSplit`) and within the 96.3 / 3.69 / 0.01 tolerance (`splitProblems`); the output at or above the transaction\'s minimum; the router\'s USDC and WETH balances unchanged; each payee\'s balance up by its line; the throwaway giver\'s ETH sent once to the router; the deadline within the hour after the simulated block. Replay offline: `node tools/swap-simulate.mjs --offline test/fixtures/swap-simulate-recorded.json`.', ''];
    writeFileSync(f, md.join('\n'));
    process.stdout.write(`evidence → ${ev}\n`);
  }
  if (bad) process.exitCode = 1;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main().catch((e) => { process.stderr.write(`refused: ${e && e.code ? e.code + ' — ' : ''}${String((e && e.message) || e).slice(0, 300)}\n`); process.exitCode = 1; });
