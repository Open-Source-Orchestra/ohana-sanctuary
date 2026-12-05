#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// AFTER a giver's wallet sent a swap-gift: read its receipt from TWO public Base RPCs (keyless: eth_chainId + eth_getTransactionReceipt only), require that
// both return the same receipt, and judge it with src/swap/simulate.mjs `judgeReceipt`: status 1, sent to Uniswap's Universal Router, one USDC transfer into the router and
// three out of it to the configured artist · steward · even gift, exactly as the router's arithmetic predicts. Nothing is signed or sent.
// Usage:  OHANA_LIVE=1 node tools/swap-receipt.mjs <0x tx hash> --artist 0x… --steward 0x… --even 0x…      (the payees are ARGUMENTS — law L21)
// eth_getTransactionReceipt: https://docs.base.org/base-chain/api-reference/ethereum-json-rpc-api/eth_getTransactionReceipt
import { BASE, BASE_PUBLIC_RPCS } from '../src/swap/addresses.mjs';
import { USER_AGENT } from '../src/swap/quote.mjs';
import { payeesProblems } from '../src/swap/build.mjs';
import { judgeReceipt } from '../src/swap/simulate.mjs';
import { formatAtomic } from '../src/amounts.mjs';

export const RECEIPT_METHODS = Object.freeze(['eth_chainId', 'eth_getTransactionReceipt']);
export async function readOnly(url, method, params, fetchImpl = globalThis.fetch) {
  if (!RECEIPT_METHODS.includes(method)) throw new Error('refused: this tool only reads');
  const res = await fetchImpl(url, { method: 'POST', headers: { 'content-type': 'application/json', 'user-agent': USER_AGENT }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
  if (!res.ok) throw new Error(`${new URL(url).hostname}: HTTP ${res.status}`);
  const j = await res.json(); if (!j || j.error || !('result' in j)) throw new Error(`${new URL(url).hostname}: ${String((j && j.error && j.error.message) || 'no result').slice(0, 160)}`);
  return j.result;
}
/** → { ok, problems, receipts } — both RPCs must be Base and return the same status, block, `to` and logs */
export async function checkReceipt({ tx, payees, urls = BASE_PUBLIC_RPCS, fetchImpl } = {}) {
  if (!/^0x[0-9a-fA-F]{64}$/.test(String(tx))) throw new Error('a 0x-prefixed 32-byte transaction hash is required');
  const pp = payeesProblems(payees); if (pp.length) throw new Error(pp.join('; '));
  const receipts = [];
  for (const u of urls) {
    if (BigInt(await readOnly(u, 'eth_chainId', [], fetchImpl)) !== BigInt(BASE.chainId)) throw new Error(`${u} is not Base`);
    receipts.push(await readOnly(u, 'eth_getTransactionReceipt', [tx], fetchImpl));
  }
  if (receipts.some((r) => !r)) return { ok: false, problems: ['a source does not know this transaction (not mined yet, or another chain)'], receipts };
  const key = (r) => JSON.stringify([r.status, r.blockNumber, String(r.to).toLowerCase(), (r.logs || []).map((l) => [String(l.address).toLowerCase(), l.topics, l.data])]);
  if (new Set(receipts.map(key)).size !== 1) return { ok: false, problems: ['the two sources returned different receipts'], receipts };
  const v = judgeReceipt({ receipt: receipts[0], payees });
  return { ...v, receipts };
}

const argv = process.argv.slice(2);
const opt = (n) => { const i = argv.indexOf('--' + n); return i >= 0 ? argv[i + 1] : ''; };
if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split('/').pop())) {
  const tx = argv[0];
  if (process.env.OHANA_LIVE !== '1') { process.stdout.write(`dry run (set OHANA_LIVE=1): would read the receipt of ${tx || '<tx>'} from ${BASE_PUBLIC_RPCS.join(' and ')}\n`); process.exitCode = 2; }
  else checkReceipt({ tx, payees: { artist: opt('artist'), steward: opt('steward'), even: opt('even') } }).then((v) => {
    const u = (n) => formatAtomic(n, BASE.usdcDecimals) + ' USDC';
    process.stdout.write(`${v.ok ? 'PASS' : 'FAIL'} tx ${tx} · block ${v.block} · read ${new Date().toISOString()} from ${BASE_PUBLIC_RPCS.join(' and ')}\n`);
    if (v.split) process.stdout.write(`  USDC out of the swap ${u(v.usdcOut)} → artist ${u(v.split.artist)} · steward ${u(v.split.steward)} · even gift ${u(v.split.even)}\n`);
    if (!v.ok) { process.stdout.write('  ' + v.problems.join('\n  ') + '\n'); process.exitCode = 1; }
  }).catch((e) => { process.stderr.write('refused: ' + String(e.message || e).slice(0, 300) + '\n'); process.exitCode = 1; });
}
