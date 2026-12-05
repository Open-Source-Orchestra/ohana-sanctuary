// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// "Simulate before you sign" — the built gift transaction is RUN on Base's real state (eth_simulateV1, read-only: the simulated block is thrown away)
// before any wallet is asked, and a pure judge decides from the logs and balances whether it does exactly what the preview promised:
//   · the router call succeeds (status 0x1) on every source;
//   · exactly ONE USDC Transfer into the router (the swap's output T) and exactly THREE out of it — artist, steward, even gift, in that order —
//     with the amounts the router's own arithmetic predicts (split.mjs: routerSplit(T)), T ≥ the transaction's amountOutMin, no other USDC Transfer;
//   · the router's USDC and WETH balances are the same after as before (nothing left in Uniswap's router), each payee's USDC balance rises by its line;
//   · the giver's ETH goes to the router and nothing else leaves the giver (traceTransfers' ETH pseudo-logs), and the deadline is in the future but
//     not far (block timestamp < deadline ≤ block timestamp + maxDeadlineAheadS).
// The browser card (rail.js, swap.firstGift) runs this from the GIVER's own account (no state override: a giver without the ETH fails the gate and the
// wallet is never opened); the Node proof (tools/swap-simulate.mjs) runs it from a throwaway address with a state-override balance.
// Pure: no network here (quote.mjs `simulateOnSources` carries the payload to the RPCs). Sources:
//   eth_simulateV1 params/result: https://docs.base.org/base-chain/api-reference/ethereum-json-rpc-api/eth_simulateV1  (blockStateCalls · stateOverrides ·
//     traceTransfers "ETH transfer events are included as logs" · validation · result[i].calls[j].{status, gasUsed, returnData, logs, error})
//   the ETH pseudo-log address of traceTransfers: viem's simulateCalls docs (`traceTransfers`, log address 0xeeee…eeee) — cached at
//     https://viem.sh/docs/actions/public/simulateCalls  ; ERC-20 balanceOf / Transfer: https://eips.ethereum.org/EIPS/eip-20
import { BASE } from './addresses.mjs';
import { SWAP_SIG, encodeCall, selectorOf } from './abi.mjs';
import { routerSplit, splitProblems } from './split.mjs';
import { isAddress, sameAddress, toChecksumAddress } from '../address.mjs';
import { keccak256 } from '../keccak.mjs';
import { bytesToHex, utf8 } from '../bytes.mjs';
import { formatAtomic } from '../amounts.mjs';

export const ERC20_SIG = Object.freeze({ balanceOf: 'balanceOf(address)', Transfer: 'Transfer(address,address,uint256)' });
export const TRANSFER_TOPIC = bytesToHex(keccak256(utf8(ERC20_SIG.Transfer)));
/** traceTransfers reports native ETH moves as ERC-20-shaped Transfer logs from this pseudo-address */
export const ETH_PSEUDO = '0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE';
export const MAX_DEADLINE_AHEAD_S = 3600;
const SLOTS = ['routerUsdc', 'routerWeth', 'artist', 'steward', 'even'];

const hex = (n) => '0x' + BigInt(n).toString(16);
const watched = (tx) => [[BASE.usdc, BASE.universalRouter], [BASE.weth, BASE.universalRouter], [BASE.usdc, tx.payees.artist], [BASE.usdc, tx.payees.steward], [BASE.usdc, tx.payees.even]];

/**
 * The eth_simulateV1 params for a built gift (build.mjs) sent `from` an address: five balance reads, the router call, the same five reads.
 * `balanceWei` (optional) = a state-override ETH balance for a throwaway `from` (the Node proof); without it the giver's REAL balance is used (the browser gate).
 */
export function simulationParams({ tx, from, balanceWei = null, block = 'latest' } = {}) {
  if (!tx || !tx.payees || typeof tx.data !== 'string') throw new TypeError('simulationParams: a built gift transaction is required');
  if (!isAddress(from)) throw new TypeError('simulationParams: `from` must be an address');
  if (!(block === 'latest' || /^0x[0-9a-f]{1,16}$/.test(block))) throw new TypeError('simulationParams: block must be "latest" or a hex block number');
  const reads = watched(tx).map(([token, who]) => ({ from, to: token, data: encodeCall(ERC20_SIG.balanceOf, ['address'], [who]) }));
  const call = { from, to: tx.to, data: tx.data, value: hex(tx.value) };
  const blockCall = { calls: [...reads, call, ...reads.map((r) => ({ ...r }))] };
  if (balanceWei !== null && balanceWei !== undefined) blockCall.stateOverrides = { [from]: { balance: hex(balanceWei) } };
  return [{ blockStateCalls: [blockCall], validation: false, traceTransfers: true }, block];
}

const word = (t) => (typeof t === 'string' && /^0x[0-9a-fA-F]{64}$/.test(t) ? t : null);
const topicAddr = (t) => (word(t) && /^0x0{24}/.test(t) ? toChecksumAddress('0x' + t.slice(26)) : null);
const transfersOf = (logs, token) => (Array.isArray(logs) ? logs : [])
  .filter((l) => l && sameAddress(l.address, token) && Array.isArray(l.topics) && String(l.topics[0]).toLowerCase() === TRANSFER_TOPIC)
  .map((l) => ({ from: topicAddr(l.topics[1]), to: topicAddr(l.topics[2]), amount: /^0x[0-9a-fA-F]{1,64}$/.test(l.data || '') ? BigInt(l.data) : null }));

/**
 * The pure judge of ONE simulation result (the `result` of eth_simulateV1 for simulationParams). → { ok, problems[], block, timestamp, gasUsed,
 * usdcOut, split: { artist, steward, even }, deltas, ethFromGiver }. `ok` is true only when `problems` is empty.
 */
export function judgeSimulation({ result, tx, from, maxDeadlineAheadS = MAX_DEADLINE_AHEAD_S } = {}) {
  const problems = [];
  const v = { ok: false, problems, block: null, timestamp: null, gasUsed: null, usdcOut: null, split: null, deltas: null, ethFromGiver: null };
  if (!tx || !tx.payees) { problems.push('no built transaction to judge'); return v; }
  if (!sameAddress(tx.to, BASE.universalRouter)) problems.push('the transaction is not addressed to Uniswap\'s Universal Router');
  if (typeof tx.data !== 'string' || !tx.data.toLowerCase().startsWith(selectorOf(SWAP_SIG.execute))) problems.push('the transaction is not execute(bytes,bytes[],uint256)');
  const blk = Array.isArray(result) && result.length === 1 ? result[0] : null;
  const calls = blk && Array.isArray(blk.calls) ? blk.calls : null;
  if (!calls || calls.length !== 11) { problems.push('the simulation did not answer the eleven calls that were asked'); return v; }
  try { v.block = BigInt(blk.number); v.timestamp = BigInt(blk.timestamp); } catch { problems.push('the simulated block has no number/timestamp'); return v; }
  const bal = (c, i) => { if (!c || c.status !== '0x1' || !word(c.returnData)) { problems.push(`balance read ${i} failed`); return 0n; } return BigInt(c.returnData); };
  const before = calls.slice(0, 5).map(bal); const after = calls.slice(6).map(bal);
  const exec = calls[5];
  try { v.gasUsed = BigInt(exec.gasUsed); } catch { v.gasUsed = null; }
  if (!exec || exec.status !== '0x1') { problems.push('the router call reverts: ' + String((exec && exec.error && (exec.error.message || exec.error)) || 'status ' + (exec && exec.status)).slice(0, 200)); return v; }
  const router = BASE.universalRouter;
  const usdc = transfersOf(exec.logs, BASE.usdc);
  if (usdc.some((t) => !t.from || !t.to || t.amount === null)) problems.push('a USDC Transfer log could not be read');
  const into = usdc.filter((t) => sameAddress(t.to, router) && !sameAddress(t.from, router));
  const out = usdc.filter((t) => sameAddress(t.from, router));
  const stray = usdc.filter((t) => !sameAddress(t.to, router) && !sameAddress(t.from, router));
  if (into.length !== 1) problems.push(`expected ONE USDC transfer into the router (the swap), saw ${into.length}`);
  if (out.length !== 3) problems.push(`expected THREE USDC transfers out of the router (artist, steward, even), saw ${out.length}`);
  if (stray.length) problems.push(`${stray.length} USDC transfer(s) that do not pass through the router`);
  if (problems.length) return v;
  const T = into[0].amount; v.usdcOut = T;
  const keys = ['artist', 'steward', 'even'];
  keys.forEach((k, i) => { if (!sameAddress(out[i].to, tx.payees[k])) problems.push(`transfer ${i + 1} goes to ${out[i].to}, not to the ${k} ${tx.payees[k]}`); });
  const split = { artist: out[0].amount, steward: out[1].amount, even: out[2].amount }; v.split = split;
  const predicted = routerSplit(T);
  for (const k of keys) if (split[k] !== predicted[k]) problems.push(`${k} received ${split[k]}, the router's arithmetic predicts ${predicted[k]}`);
  for (const p of splitProblems(T, split)) problems.push(p);
  if (T < BigInt(tx.amountOutMin)) problems.push(`the swap paid ${T} USDC units, under the transaction's minimum ${tx.amountOutMin}`);
  const d = Object.fromEntries(SLOTS.map((k, i) => [k, after[i] - before[i]])); v.deltas = d;
  if (d.routerUsdc !== 0n) problems.push(`the router's USDC balance changed by ${d.routerUsdc} (something was left behind or taken)`);
  if (d.routerWeth !== 0n) problems.push(`the router's WETH balance changed by ${d.routerWeth}`);
  for (const k of keys) if (d[k] !== split[k]) problems.push(`the ${k}'s USDC balance rose by ${d[k]}, the transfer said ${split[k]}`);
  const eth = transfersOf(exec.logs, ETH_PSEUDO);
  const fromGiver = eth.filter((t) => sameAddress(t.from, from));
  v.ethFromGiver = fromGiver.reduce((s, t) => s + (t.amount || 0n), 0n);
  if (fromGiver.length !== 1 || !sameAddress(fromGiver[0].to, router) || fromGiver[0].amount !== BigInt(tx.value)) problems.push(`the giver's ETH should go once, ${tx.value} wei, to the router — the trace shows ${fromGiver.length} move(s) totalling ${v.ethFromGiver}`);
  const dl = BigInt(tx.deadline);
  if (!(dl > v.timestamp && dl - v.timestamp <= BigInt(maxDeadlineAheadS))) problems.push(`the deadline ${dl} is not within (${v.timestamp}, ${v.timestamp + BigInt(maxDeadlineAheadS)}]`);
  v.ok = problems.length === 0;
  return v;
}

/**
 * AFTER the giver's wallet sent it: the pure judge of a real receipt (eth_getTransactionReceipt's result) of a gift to `payees` → { ok, problems, usdcOut, split, block }.
 * The same transfer rules as a rehearsal (one USDC transfer into the router, three out of it in the order artist · steward · even gift, exactly routerSplit,
 * nothing else); a receipt carries no balances and no ETH trace, so those two checks belong to the rehearsal only.
 */
export function judgeReceipt({ receipt, payees } = {}) {
  const problems = []; const v = { ok: false, problems, usdcOut: null, split: null, block: null };
  if (!receipt || typeof receipt !== 'object') { problems.push('no receipt'); return v; }
  if (receipt.status !== '0x1') problems.push('the transaction failed on chain (status ' + receipt.status + ')');
  if (!sameAddress(receipt.to, BASE.universalRouter)) problems.push('the transaction was not sent to Uniswap\'s Universal Router');
  try { v.block = BigInt(receipt.blockNumber); } catch { problems.push('the receipt has no block number'); }
  const router = BASE.universalRouter;
  const usdc = transfersOf(receipt.logs, BASE.usdc);
  const into = usdc.filter((t) => sameAddress(t.to, router) && !sameAddress(t.from, router));
  const out = usdc.filter((t) => sameAddress(t.from, router));
  const stray = usdc.filter((t) => !sameAddress(t.to, router) && !sameAddress(t.from, router));
  if (into.length !== 1 || out.length !== 3 || stray.length) { problems.push(`expected 1 USDC transfer in and 3 out of the router, saw ${into.length} in, ${out.length} out, ${stray.length} elsewhere`); return v; }
  const T = into[0].amount; v.usdcOut = T;
  const keys = ['artist', 'steward', 'even'];
  keys.forEach((k, i) => { if (!payees || !sameAddress(out[i].to, payees[k])) problems.push(`transfer ${i + 1} went to ${out[i].to}, not to the configured ${k}`); });
  v.split = { artist: out[0].amount, steward: out[1].amount, even: out[2].amount };
  const predicted = routerSplit(T);
  for (const k of keys) if (v.split[k] !== predicted[k]) problems.push(`${k} received ${v.split[k]}, the router's arithmetic predicts ${predicted[k]}`);
  for (const p of splitProblems(T, v.split)) problems.push(p);
  v.ok = problems.length === 0;
  return v;
}

/** every source's verdict must pass, and there must be at least `minSources` of them → { ok, verdicts, problems } */
export function judgeAll({ runs, tx, from, minSources = 2, maxDeadlineAheadS } = {}) {
  const list = Array.isArray(runs) ? runs : [];
  const verdicts = list.map((r) => ({ name: r.name, ...judgeSimulation({ result: r.result, tx, from, maxDeadlineAheadS }) }));
  const problems = [];
  if (verdicts.length < minSources) problems.push(`a simulation needs at least ${minSources} sources, ${verdicts.length} answered`);
  for (const x of verdicts) for (const p of x.problems) problems.push(`${x.name}: ${p}`);
  return { ok: problems.length === 0 && verdicts.every((x) => x.ok), verdicts, problems };
}

/** the simulation, in plain words, shown BEFORE the wallet opens (no network data but numbers and addresses this module validated) */
export function simulationLines(all) {
  const u = (n) => formatAtomic(n, BASE.usdcDecimals) + ' USDC';
  if (!all || !all.ok) return ['The simulation on Base did not pass, so your wallet will not be opened. Nothing was sent.'];
  const lines = all.verdicts.map((x) => `Simulated on Base block ${x.block} via ${x.name}: the router call succeeds; artist +${u(x.split.artist)} · steward +${u(x.split.steward)} · even gift +${u(x.split.even)}; Uniswap's router keeps 0 USDC and 0 WETH.`);
  lines.push('A simulation is a rehearsal on the chain\'s current state, not a promise: the price can move before your wallet sends; the minimum above still holds or the transaction reverts and only the network fee is spent.');
  return lines;
}
