// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// The swap route's FIRST-GIFT flag (mainnet day, 6 Dec 2026): "simulate before you sign". Offline — the recorded LIVE simulation of a $1 and a $10 ETH gift
// on Base (test/fixtures/swap-simulate-recorded.json, recorded by tools/swap-simulate.mjs with OHANA_LIVE=1, keyless) is replayed through the very code the
// card runs; every rule of the judge is shown to refuse a tampered rehearsal, and each rule has a mutation twin (a broken copy of the module → red).
// Plus: the flag's config fails closed, dollars never become floats, the kill switch opens only for {"open": true}, a stale call is never sent, the card
// asks the wallet only after a passing rehearsal (static order check of src/rail.js + its twin), and no wallet SDK is named anywhere in the card or the lane.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { proveGift, recordedSource, THROWAWAY_FROM } from '../tools/swap-simulate.mjs';
import { judgeSimulation, judgeAll, simulationParams, simulationLines, TRANSFER_TOPIC } from '../src/swap/simulate.mjs';
import { firstGiftConfig, usdToUsdcAtomic, switchIsOpen, stillFresh, simRefusalReason, FIRST_GIFT_DEFAULTS } from '../src/swap/first-gift.mjs';
import { quoteExactOutputSingle, READ_ONLY_METHODS } from '../src/swap/quote.mjs';
import { BASE } from '../src/swap/addresses.mjs';
import { routerSplit } from '../src/swap/split.mjs';
import { loadMutant } from './helpers/mutate.mjs';

const REC = JSON.parse(readFileSync(new URL('./fixtures/swap-simulate-recorded.json', import.meta.url), 'utf8'));
const replay = () => REC.sources.map((n) => recordedSource(n, REC.log));
const clone = (x) => JSON.parse(JSON.stringify(x));
const topic = (a) => '0x' + a.slice(2).toLowerCase().padStart(64, '0');

/** replay both recorded gifts → [{ usd, tx, runs, all }] (cached) */
let cached = null;
async function gifts() {
  if (cached) return cached;
  const sources = replay(); const out = [];
  for (const usd of REC.usd) out.push(await proveGift({ usd, payees: REC.payees, sources, nowSec: REC.nowSec[usd] }));
  cached = out; return out;
}
/** the router call of one recorded run, and a tamper helper on a deep copy */
const execOf = (result) => result[0].calls[5];
async function tamperedVerdict(fn, { usdIndex = 1, runIndex = 0, txEdit } = {}) {
  const g = (await gifts())[usdIndex];
  const result = clone(g.runs[runIndex].result);
  fn(result, g.tx);
  const tx = txEdit ? txEdit({ ...g.tx }) : g.tx;
  return judgeSimulation({ result, tx, from: THROWAWAY_FROM });
}

test('the recorded LIVE rehearsals replay offline: $1 and $10 PASS on both RPCs — three USDC transfers 96.3 / 3.69 / 0.01, router keeps 0', async () => {
  const gs = await gifts();
  assert.deepEqual(gs.map((g) => g.usd), ['1', '10']);
  for (const g of gs) {
    assert.equal(g.all.ok, true, g.all.problems.join(' | '));
    assert.deepEqual(g.all.verdicts.map((v) => v.name), ['mainnet.base.org', 'base-rpc.publicnode.com']);
    for (const v of g.all.verdicts) {
      assert.deepEqual(v.split, routerSplit(v.usdcOut));
      assert.ok(v.usdcOut >= g.tx.amountOutMin);
      assert.equal(v.deltas.routerUsdc, 0n); assert.equal(v.deltas.routerWeth, 0n);
      assert.equal(v.ethFromGiver, g.tx.value);
      const rec = REC.results.find((r) => r.usd === g.usd).verdicts.find((r) => r.rpc === v.name);
      assert.equal(String(v.block), rec.block, 'the replay judges the very block that was recorded');
    }
    // the dollar sizing: the exact-output quote bought exactly $usd, and the gift was built for that ETH
    assert.equal(g.sizing.amountOut, BigInt(g.usd) * 1_000_000n);
    assert.equal(g.tx.value, g.sizing.amountIn);
  }
  assert.equal(TRANSFER_TOPIC, '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef');
});

test('the rehearsal params: five balance reads, the router call, five reads; the override only when asked (the card asks with the giver\'s REAL balance)', async () => {
  const g = (await gifts())[0];
  const [p, block] = simulationParams({ tx: g.tx, from: THROWAWAY_FROM });
  assert.equal(block, 'latest'); assert.equal(p.validation, false); assert.equal(p.traceTransfers, true);
  const calls = p.blockStateCalls[0].calls;
  assert.equal(calls.length, 11); assert.equal(calls[5].to, BASE.universalRouter); assert.equal(calls[5].data, g.tx.data);
  assert.equal(p.blockStateCalls[0].stateOverrides, undefined, 'no override unless the caller names one');
  const [q] = simulationParams({ tx: g.tx, from: THROWAWAY_FROM, balanceWei: 5n });
  assert.deepEqual(q.blockStateCalls[0].stateOverrides, { [THROWAWAY_FROM]: { balance: '0x5' } });
  assert.throws(() => simulationParams({ tx: g.tx, from: 'not-an-address' }), /from/);
  assert.ok(READ_ONLY_METHODS.includes('eth_simulateV1'));
});

// ── every rule refuses a tampered rehearsal ──────────────────────────────────────────────────────────────────────────────────────
const RULES = {
  revert: [(r) => { execOf(r).status = '0x0'; execOf(r).error = { message: 'execution reverted: V3TooLittleReceived' }; }, /reverts/],
  wrongPayee: [(r) => { const l = execOf(r).logs.find((x) => x.address.toLowerCase() === BASE.usdc.toLowerCase() && x.topics[2] === topic(REC.payees.artist)); l.topics[2] = topic('0x' + '99'.repeat(20)); }, /not to the artist/],
  stewardPlusOne: [(r) => { const ls = execOf(r).logs.filter((x) => x.address.toLowerCase() === BASE.usdc.toLowerCase()); const s = ls.find((x) => x.topics[2] === topic(REC.payees.steward)); const e = ls.find((x) => x.topics[2] === topic(REC.payees.even)); s.data = '0x' + (BigInt(s.data) + 1n).toString(16); e.data = '0x' + (BigInt(e.data) - 1n).toString(16); }, /steward received/],
  routerKeeps: [(r) => { const c = r[0].calls[6]; c.returnData = '0x' + (BigInt(c.returnData) + 1n).toString(16).padStart(64, '0'); }, /router's USDC balance changed/],
  stray: [(r) => { const l = clone(execOf(r).logs.find((x) => x.address.toLowerCase() === BASE.usdc.toLowerCase() && x.topics[2] === topic(REC.payees.even))); l.topics[1] = topic(REC.payees.artist); execOf(r).logs.push(l); }, /do not pass through the router/],
  ethTwice: [(r) => { const l = clone(execOf(r).logs.find((x) => x.address.toLowerCase() === '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee')); execOf(r).logs.push(l); }, /giver's ETH should go once/],
  fewerCalls: [(r) => { r[0].calls.pop(); }, /eleven calls/],
};
for (const [name, [fn, re]] of Object.entries(RULES)) {
  test(`the judge refuses a tampered rehearsal: ${name}`, async () => {
    const v = await tamperedVerdict(fn);
    assert.equal(v.ok, false); assert.match(v.problems.join(' | '), re);
  });
}
test('the judge refuses an output under the minimum, a deadline an hour+ away and a deadline already passed', async () => {
  const under = await tamperedVerdict(() => {}, { txEdit: (t) => ({ ...t, amountOutMin: 10n ** 12n }) });
  assert.match(under.problems.join(' | '), /under the transaction's minimum/);
  const far = await tamperedVerdict(() => {}, { txEdit: (t) => ({ ...t, deadline: t.deadline + 7200n }) });
  assert.match(far.problems.join(' | '), /deadline/);
  const past = await tamperedVerdict(() => {}, { txEdit: (t) => ({ ...t, deadline: 1n }) });
  assert.match(past.problems.join(' | '), /deadline/);
  const notRouter = await tamperedVerdict(() => {}, { txEdit: (t) => ({ ...t, to: BASE.usdc }) });
  assert.match(notRouter.problems.join(' | '), /not addressed to Uniswap/);
});
test('judgeAll: one source is not enough; one failing source fails the whole rehearsal; the lines say so', async () => {
  const g = (await gifts())[1];
  assert.equal(judgeAll({ runs: g.runs.slice(0, 1), tx: g.tx, from: THROWAWAY_FROM }).ok, false);
  const bad = clone(g.runs); execOf(bad[1].result).status = '0x0';
  const all = judgeAll({ runs: bad, tx: g.tx, from: THROWAWAY_FROM });
  assert.equal(all.ok, false); assert.match(all.problems.join(' | '), /^base-rpc\.publicnode\.com: the router call reverts/);
  assert.match(simulationLines(all)[0], /did not pass, so your wallet will not be opened/);
  assert.match(simulationLines(g.all).join('\n'), /Simulated on Base block \d+ via mainnet\.base\.org: the router call succeeds; artist \+9\.\d+ USDC/);
});

// ── mutation twins: a broken copy of simulate.mjs lets the tampered rehearsal through; the real one does not ─────────────────────
const TWINS = {
  routerKeeps: ["if (d.routerUsdc !== 0n) problems.push(", "if (false) problems.push("],
  wrongPayee: ["keys.forEach((k, i) => { if (!sameAddress(out[i].to, tx.payees[k]))", "keys.forEach((k, i) => { if (false && !sameAddress(out[i].to, tx.payees[k]))"],
  revert: ["if (!exec || exec.status !== '0x1') {", "if (!exec) {"],
  stray: ["if (stray.length) problems.push(", "if (false) problems.push("],
};
for (const [rule, patch] of Object.entries(TWINS)) {
  test(`MUTATION twin: simulate.mjs without its "${rule}" rule lets the tampered rehearsal through (so the rule is what refuses it)`, async () => {
    const twin = await loadMutant('src/swap/simulate.mjs', [patch]);
    const g = (await gifts())[1];
    const result = clone(g.runs[0].result); RULES[rule][0](result, g.tx);
    const real = judgeSimulation({ result, tx: g.tx, from: THROWAWAY_FROM });
    const weak = twin.judgeSimulation({ result, tx: g.tx, from: THROWAWAY_FROM });
    assert.equal(real.ok, false);
    assert.doesNotMatch(weak.problems.join(' | '), RULES[rule][1], 'the broken copy no longer names this problem');
  });
}

// ── the flag's rules ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
const GOOD = { simulate: ['https://rpc-a.example', 'https://rpc-b.example'], switch: '/gift/swap-switch.json' };
test('firstGiftConfig: off when absent; a present-but-wrong flag turns the route OFF; chips $1 · $10 · $100 with $10 preselected by default', () => {
  assert.equal(firstGiftConfig(undefined).ok, false); assert.equal(firstGiftConfig(undefined).off, true);
  const ok = firstGiftConfig(GOOD);
  assert.equal(ok.ok, true); assert.deepEqual([...ok.cfg.chipsUsd], ['1', '10', '100']); assert.equal(ok.cfg.defaultUsd, '10'); assert.equal(ok.cfg.maxUsd, '100'); assert.equal(ok.cfg.maxAgeS, 60);
  assert.deepEqual(FIRST_GIFT_DEFAULTS.chipsUsd, ['1', '10', '100']);
  for (const bad of [
    { ...GOOD, simulate: ['https://rpc-a.example'] },
    { ...GOOD, simulate: ['https://rpc-a.example', 'http://rpc-b.example'] },
    { ...GOOD, simulate: ['https://rpc-a.example', 'https://rpc-a.example/x'] },
    { ...GOOD, simulate: ['https://' + ['u', 'p'].join(':') + '@rpc-a.example', 'https://rpc-b.example'] },   // built at run time: a typed credentials-URL is a secret-lookalike (L18)
    { ...GOOD, switch: '' }, { ...GOOD, switch: '//evil.example/x.json' }, { ...GOOD, switch: 'http://x.example/s.json' },
    { ...GOOD, defaultUsd: '5' }, { ...GOOD, chipsUsd: ['1', '1e3'] }, { ...GOOD, maxUsd: '50' }, { ...GOOD, maxAgeS: 3600 }, 'yes', true,
  ]) assert.equal(firstGiftConfig(bad).ok, false, JSON.stringify(bad));
});
test('dollars → USDC atomic units with no float; over the cap refused; junk refused', () => {
  assert.deepEqual(usdToUsdcAtomic('10'), { atomic: 10_000_000n, usd: '10' });
  assert.deepEqual(usdToUsdcAtomic('$1.5'), { atomic: 1_500_000n, usd: '1.5' });
  assert.equal(usdToUsdcAtomic('0.07').atomic, 70_000n);
  assert.equal(usdToUsdcAtomic('100').atomic, 100_000_000n);
  assert.deepEqual(usdToUsdcAtomic('100.01'), { error: 'too_much' });
  for (const junk of ['', '0', '-1', '1e3', '1.234', 'ten', '01', '0x10', ' ']) assert.ok(usdToUsdcAtomic(junk).error, junk);
});
test('the kill switch opens ONLY for {"open": true}; freshness; the refusal reasons a giver can act on', () => {
  assert.equal(switchIsOpen({ open: true }), true);
  for (const closed of [null, undefined, {}, { open: 'true' }, { open: 1 }, [true], { open: false }, 'open']) assert.equal(switchIsOpen(closed), false, JSON.stringify(closed));
  assert.equal(stillFresh(1000, 1000 + 59_000, 60), true);
  assert.equal(stillFresh(1000, 1000 + 61_000, 60), false);
  assert.equal(stillFresh(NaN, 5000, 60), false);
  assert.equal(stillFresh(5000, 1000, 60), false, 'a clock that went backwards is not fresh');
  assert.match(simRefusalReason(new Error('err: insufficient funds for gas * price + value')), /not hold enough ETH/);
  assert.match(simRefusalReason({ problems: ['x: the router call reverts: V3TooLittleReceived'] }), /price moved/);
  assert.equal(simRefusalReason(new Error('<html>some page</html>')), 'the rehearsal did not match the preview', 'raw RPC text is never echoed');
});
test('exact-output sizing replays offline at the LAGGED common block (lower head − 15)', async () => {
  const sources = replay();
  const s = await quoteExactOutputSingle({ amountOut: 1_000_000n, sources, lagBlocks: 15 });
  const r = REC.results.find((x) => x.usd === '1');
  assert.equal(String(s.block), r.sizingBlock); assert.equal(String(s.amountIn), r.ethWei);
  const heads = REC.log.filter((e) => e.method === 'eth_blockNumber').slice(0, 2).map((e) => BigInt(e.result));
  assert.equal(s.block, (heads[0] < heads[1] ? heads[0] : heads[1]) - 15n);
});

// ── the card: the wallet is asked only after a passing rehearsal (static order in src/rail.js) + its twin; no wallet SDK ────────────
const RAIL = readFileSync(new URL('../src/rail.js', import.meta.url), 'utf8');
/** → [] or problems: inside the swap route, the rehearsal and its refusal come before the call is shown, and freshness + the kill switch before the wallet is asked */
export function cardOrderProblems(src) {
  const out = [];
  const at = (s, from = 0) => src.indexOf(s, from);
  const swap = at("} else if (route.id === 'swap') {");
  if (swap < 0) return ['the swap route is missing'];
  const sim = at('core.simulateOnSources(', swap), judge = at('core.judgeAll(', swap), refuse = at("if (!all.ok) throw Object.assign(new Error(T('simRefused'", swap);
  const shown = at('swapTx = built;', swap), tap2 = at('// tap 2 of 2', swap), fresh = at('core.stillFresh(swapShownAt', swap), sw2 = at('!(await switchOpen(fg2))', swap);
  const send = at("rawTx = await rpc('eth_sendTransaction', [{ from: account, to: swapTx.to", swap), sw1 = at('!(await switchOpen(fg))', swap), quote = at("say(T('quoting'))", swap);
  if ([sim, judge, refuse, shown, tap2, fresh, sw2, send, sw1, quote].some((i) => i < 0)) return ['a step of the first-gift gate is missing from the swap route'];
  if (!(sw1 < quote)) out.push('the kill switch is not read before the quote');
  if (!(sim < judge && judge < refuse && refuse < shown)) out.push('the call is shown before the rehearsal passed');
  if (!(shown < tap2 && tap2 < fresh && fresh < send && sw2 < send)) out.push('the wallet can be asked without the freshness and kill-switch checks');
  return out;
}
test('the card asks the wallet only after a passing rehearsal: switch → quote → rehearse → judge → refuse-or-show; tap 2: fresh → switch → send', () => {
  assert.deepEqual(cardOrderProblems(RAIL), []);
  assert.match(RAIL, /fg\.simulate\.map\(\(u\) => core\.rpcSource\(u, \{ fetchImpl: doFetch, userAgent: null \}\)\)/, 'the rehearsal uses the owner\'s simulation RPCs, no custom header');
  assert.match(RAIL, /core\.simulationParams\(\{ tx: built, from: account \}\)/, 'the rehearsal runs from the giver\'s own account with no balance override');
});
test('MUTATION twin of the card order: a rail.js that shows the call without refusing on a failed rehearsal is caught', () => {
  const refuse = "if (!all.ok) throw Object.assign(new Error(T('simRefused', core.simRefusalReason(all))), { refusal: true });";
  assert.equal(RAIL.split(refuse).length - 1, 1);
  assert.notDeepEqual(cardOrderProblems(RAIL.replace(refuse, '')), []);
  const fresh = "if (fg2 && !core.stillFresh(swapShownAt, now(), fg2.maxAgeS))";
  assert.notDeepEqual(cardOrderProblems(RAIL.replace(fresh, 'if (false)')), []);
});
test('WALLET SDK rule: wallets come from EIP-6963 discovery only — no MetaMask SDK, WalletConnect, Reown/AppKit, Web3Modal or Coinbase Wallet SDK in the card or the swap lane', () => {
  const files = ['../src/rail.js', '../src/swap/pick-wallet.mjs', '../src/swap/first-gift.mjs', '../src/swap/simulate.mjs', '../src/swap/quote.mjs', '../src/swap/build.mjs'];
  for (const f of files) {
    const t = readFileSync(new URL(f, import.meta.url), 'utf8');
    assert.doesNotMatch(t, /@metamask\/sdk|metamask-sdk|walletconnect|@reown|appkit|web3modal|coinbase-wallet-sdk|@coinbase\/wallet-sdk/i, f);
  }
  assert.match(RAIL, /eip6963|EIP-6963/);
});

// ── after the send: the receipt judge (tools/swap-receipt.mjs) on a receipt made of the recorded rehearsal's own logs ─────────────────
import { judgeReceipt } from '../src/swap/simulate.mjs';
import { checkReceipt, RECEIPT_METHODS } from '../tools/swap-receipt.mjs';
const receiptOf = (g, i = 0) => ({ status: '0x1', to: BASE.universalRouter, blockNumber: g.runs[i].result[0].number, logs: clone(execOf(g.runs[i].result).logs).filter((l) => l.address.toLowerCase() !== '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee') });
test('the receipt judge passes the rehearsal\'s own transfers and refuses a failed, misdirected or mis-split receipt', async () => {
  const g = (await gifts())[1];
  const ok = judgeReceipt({ receipt: receiptOf(g), payees: REC.payees });
  assert.equal(ok.ok, true, ok.problems.join(' | ')); assert.deepEqual(ok.split, routerSplit(ok.usdcOut));
  assert.equal(judgeReceipt({ receipt: { ...receiptOf(g), status: '0x0' }, payees: REC.payees }).ok, false);
  assert.equal(judgeReceipt({ receipt: { ...receiptOf(g), to: BASE.usdc }, payees: REC.payees }).ok, false);
  assert.match(judgeReceipt({ receipt: receiptOf(g), payees: { ...REC.payees, steward: REC.payees.even, even: REC.payees.steward } }).problems.join(' | '), /not to the configured steward/);
  const r = receiptOf(g); const s = r.logs.find((x) => x.topics[2] === topic(REC.payees.steward)); s.data = '0x' + (BigInt(s.data) + 1n).toString(16);
  assert.equal(judgeReceipt({ receipt: r, payees: REC.payees }).ok, false);
});
test('tools/swap-receipt.mjs reads only (eth_chainId, eth_getTransactionReceipt), needs two sources that agree, and refuses a bad hash before any network', async () => {
  assert.deepEqual([...RECEIPT_METHODS], ['eth_chainId', 'eth_getTransactionReceipt']);
  const g = (await gifts())[1]; const rc = receiptOf(g);
  const fake = (variant) => async (url, init) => { const b = JSON.parse(init.body); const result = b.method === 'eth_chainId' ? '0x2105' : (url.includes('b.example') && variant ? variant(clone(rc)) : rc); return { ok: true, json: async () => ({ jsonrpc: '2.0', id: b.id, result }) }; };
  const urls = ['https://a.example', 'https://b.example'];
  const tx = '0x' + 'ab'.repeat(32);
  assert.equal((await checkReceipt({ tx, payees: REC.payees, urls, fetchImpl: fake() })).ok, true);
  const dis = await checkReceipt({ tx, payees: REC.payees, urls, fetchImpl: fake((r) => { r.logs.pop(); return r; }) });
  assert.equal(dis.ok, false); assert.match(dis.problems[0], /different receipts/);
  await assert.rejects(checkReceipt({ tx: '0x1234', payees: REC.payees, urls, fetchImpl: () => { throw new Error('network touched'); } }), /transaction hash/);
});
