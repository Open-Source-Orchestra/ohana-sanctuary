// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// The swap lane (src/swap): any token gifted on Base becomes USDC through Uniswap and lands wallet → wallet with the 96.3 / 3.69 / 0.01 split — the kit
// quotes and builds, the giver's wallet signs. Everything here runs OFFLINE: recorded quote fixtures replayed by a source that refuses anything not recorded,
// a golden calldata vector decoded by an INDEPENDENT decoder written in this file, exact integer split arithmetic, two-source disagreement refusals, and a
// mutation twin for each rule (a broken copy of the module → the same check goes red). The live quote lives behind OHANA_LIVE=1 (tools/swap-quote.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdtempSync, rmSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as swap from '../src/swap/index.mjs';
import { recordedSource } from '../tools/swap-quote.mjs';
import { toChecksumAddress } from '../src/address.mjs';
import { selector } from '../src/evm.mjs';

const PKG = fileURLToPath(new URL('../', import.meta.url));
const REC = JSON.parse(readFileSync(join(PKG, 'test/fixtures/swap-quote-recorded.json'), 'utf8'));
const GOLD = JSON.parse(readFileSync(join(PKG, 'test/fixtures/swap-golden.json'), 'utf8'));
const PAYEES = Object.freeze({ artist: toChecksumAddress('0x' + '11'.repeat(20)), steward: toChecksumAddress('0x' + '22'.repeat(20)), even: toChecksumAddress('0x' + '33'.repeat(20)) });
const sources = () => REC.sources.map((n) => recordedSource(n, REC.log));

// ───────────────────────────────────────── an INDEPENDENT ABI decoder (written here, not shared with the product code) ─────────────────────────────────────────
const strip = (h) => String(h).replace(/^0x/, '').toLowerCase();
const wordAt = (hex, i) => BigInt('0x' + hex.slice(i * 64, i * 64 + 64));
const addrAt = (hex, i) => { const w = hex.slice(i * 64, i * 64 + 64); assert.equal(w.slice(0, 24), '0'.repeat(24), 'an address word is zero-padded'); return '0x' + w.slice(24); };
/** decode `bytes` at byte offset `off` (in the hex body) → hex string */
const bytesAt = (hex, off) => { const len = Number(BigInt('0x' + hex.slice(off * 2, off * 2 + 64))); return hex.slice(off * 2 + 64, off * 2 + 64 + len * 2); };
/** decode execute(bytes commands, bytes[] inputs, uint256 deadline) calldata → { commands: [byte], inputs: [hex], deadline } */
function decodeExecute(data) {
  const hex = strip(data);
  assert.equal('0x' + hex.slice(0, 8), selector('execute(bytes,bytes[],uint256)'), 'the selector is execute(bytes,bytes[],uint256)');
  const body = hex.slice(8);
  const offC = Number(wordAt(body, 0)); const offI = Number(wordAt(body, 1)); const deadline = wordAt(body, 2);
  const commands = bytesAt(body, offC).match(/.{2}/g).map((b) => parseInt(b, 16));
  const n = Number(BigInt('0x' + body.slice(offI * 2, offI * 2 + 64)));
  const inputs = [];
  for (let k = 0; k < n; k++) { const rel = Number(BigInt('0x' + body.slice(offI * 2 + 64 + k * 64, offI * 2 + 128 + k * 64))); inputs.push(bytesAt(body, offI + 32 + rel)); }
  return { commands, inputs, deadline };
}
const decWrap = (h) => ({ recipient: addrAt(h, 0), amount: wordAt(h, 1) });
const decPay = (h) => ({ token: addrAt(h, 0), recipient: addrAt(h, 1), amount: wordAt(h, 2) });
function decV3ExactIn(h) {
  const off = Number(wordAt(h, 3)); assert.equal(off, 0xa0, 'the path offset follows the five head words');
  const path = bytesAt(h, off);
  return { recipient: addrAt(h, 0), amountIn: wordAt(h, 1), amountOutMin: wordAt(h, 2), payerIsUser: wordAt(h, 4) === 1n, path, tokenIn: '0x' + path.slice(0, 40), fee: parseInt(path.slice(40, 46), 16), tokenOut: '0x' + path.slice(46, 86) };
}
const lc = (a) => String(a).toLowerCase();

// ───────────────────────────────────────── mutation twins: a broken copy of a module, imported from a throw-away folder ─────────────────────────────────────────
/** copy `src/swap/<file>` with one edit (must apply) and its relative imports rewritten to the real files → the mutant module */
async function mutant(file, from, to) {
  const src = readFileSync(join(PKG, 'src/swap', file), 'utf8');
  assert.ok(src.includes(from), `the mutation target exists in ${file}: ${from}`);
  const dir = mkdtempSync(join(existsSync('/workspace/tmp') ? '/workspace/tmp' : '/tmp', 'ohana-swap-mutant-'));
  const rewritten = src.replace(from, to).replace(/from '\.\.\/([^']+)'/g, (_, p) => `from '${pathToFileURL(join(PKG, 'src', p)).href}'`).replace(/from '\.\/([^']+)'/g, (_, p) => `from '${pathToFileURL(join(PKG, 'src/swap', p)).href}'`);
  const out = join(dir, file); writeFileSync(out, rewritten);
  try { return await import(pathToFileURL(out).href + '?m=' + Date.now()); } finally { setTimeout(() => rmSync(dir, { recursive: true, force: true }), 0); }
}

// ───────────────────────────────────────── addresses ─────────────────────────────────────────
test('swap · every contract address is EIP-55 checksummed, public, and cited to its publisher\'s URL in the line above it', () => {
  assert.deepEqual(swap.addressesProblems(), []);
  const src = readFileSync(join(PKG, 'src/swap/addresses.mjs'), 'utf8').split('\n');
  let seen = 0;
  src.forEach((line, i) => {
    const m = /'(0x[0-9a-fA-F]{40})'/.exec(line); if (!m || /^\s*\/\//.test(line)) return;
    seen++;
    const above = src.slice(Math.max(0, i - 4), i).join('\n');
    assert.match(above, /https:\/\/(?:developers\.uniswap\.org|github\.com\/Uniswap|developers\.circle\.com)\//, `line ${i + 1} (${m[1]}) cites its source`);
  });
  assert.ok(seen >= 6, 'the file holds the quoter, router, Permit2, WETH, USDC and the two flags: ' + seen);
  assert.equal(swap.BASE.universalRouter.toLowerCase(), '0x6ff5693b99212da76ad316178a184ab56d299b43', 'UniversalRouterV2 on Base (deploy-addresses/base.json)');
  assert.equal(swap.selectorOf(swap.SWAP_SIG.execute), '0x3593564c'); assert.equal(swap.selectorOf(swap.SWAP_SIG.quoteExactInputSingle), '0xc6a5026a');
  assert.deepEqual([swap.COMMAND.WRAP_ETH, swap.COMMAND.V3_SWAP_EXACT_IN, swap.COMMAND.PAY_PORTION, swap.COMMAND.SWEEP, swap.COMMAND.PERMIT2_PERMIT], [0x0b, 0x00, 0x06, 0x04, 0x0a], 'Commands.sol at tag 2.0.0');
});

// ───────────────────────────────────────── quote: recorded fixtures, agreement, refusals ─────────────────────────────────────────
test('swap · the recorded live quote replays offline through two sources that agree; the block number is the response\'s own; the recording refuses anything it did not see', async () => {
  const q = await swap.quoteExactInputSingle({ amountIn: BigInt(REC.amountIn), fee: REC.fee, sources: sources() });
  assert.equal(q.amountOut, BigInt(REC.amountOut)); assert.equal(q.block, BigInt(REC.block)); assert.deepEqual(q.sources, REC.sources);
  assert.equal(q.tokenIn, swap.BASE.weth); assert.equal(q.tokenOut, swap.BASE.usdc);
  assert.ok(q.amountOut > 0n && q.gasEstimate > 0n);
  const calls = REC.log.filter((e) => e.method === 'eth_call');
  assert.equal(calls.length, 2, 'one eth_call per source'); assert.ok(calls.every((e) => e.params[1] === q.blockHex && lc(e.params[0].to) === lc(swap.BASE.quoterV2)), 'both asked the quoter at the same explicit block');
  assert.ok(new Set(REC.log.map((e) => e.method)).isSubsetOf(new Set(swap.READ_ONLY_METHODS)), 'only read-only methods were ever sent');
  await assert.rejects(swap.quoteExactInputSingle({ amountIn: BigInt(REC.amountIn) + 1n, fee: REC.fee, sources: sources() }), /recording has no answer/, 'another amount: not recorded ⇒ refused (fail closed)');
  await assert.rejects(swap.quoteExactInputSingle({ amountIn: BigInt(REC.amountIn), fee: 3000, sources: sources() }), /recording has no answer/);
});

test('swap · two sources that DISAGREE refuse the quote (different return data, or different blocks); one source is too few; a non-Base chain is refused; a failing source refuses', async () => {
  const [a, b] = sources();
  const liar = { name: 'liar', request: async (m, p) => { const r = await b.request(m, p); return m === 'eth_call' ? r.replace(/.$/, (c) => (c === '0' ? '1' : '0')) : r; } };
  await assert.rejects(swap.quoteExactInputSingle({ amountIn: BigInt(REC.amountIn), fee: REC.fee, sources: [a, liar] }), (e) => e.code === 'quotes_disagree');
  await assert.rejects(swap.quoteExactInputSingle({ amountIn: BigInt(REC.amountIn), fee: REC.fee, sources: [a] }), (e) => e.code === 'too_few_sources');
  const otherChain = { name: 'eth', request: async (m, p) => (m === 'eth_chainId' ? '0x1' : b.request(m, p)) };
  await assert.rejects(swap.quoteExactInputSingle({ amountIn: BigInt(REC.amountIn), fee: REC.fee, sources: [a, otherChain] }), (e) => e.code === 'wrong_chain');
  const broken = { name: 'down', request: async () => { throw new swap.QuoteRefused('network', 'socket hang up'); } };
  await assert.rejects(swap.quoteExactInputSingle({ amountIn: BigInt(REC.amountIn), fee: REC.fee, sources: [a, broken] }), (e) => e.code === 'network');
  // the pure judge
  const ok = { name: 'x', block: 5n, returnData: REC.log.find((e) => e.method === 'eth_call').result };
  assert.equal(swap.agree([ok, { ...ok, name: 'y' }]).amountOut, BigInt(REC.amountOut));
  assert.throws(() => swap.agree([ok, { ...ok, name: 'y', block: 6n }]), (e) => e.code === 'blocks_differ');
  assert.throws(() => swap.agree([ok, { ...ok, name: 'y', returnData: '0x' + '00'.repeat(128) }]), (e) => e.code === 'quotes_disagree');
  assert.throws(() => swap.agree([ok]), (e) => e.code === 'too_few_sources');
  assert.throws(() => swap.agree([{ ...ok, returnData: '0x' + '00'.repeat(128) }, { ...ok, name: 'y', returnData: '0x' + '00'.repeat(128) }]), (e) => e.code === 'empty_quote', 'two sources agreeing on NOTHING is still no quote');
});

test('swap · MUTATION: a copy of quote.mjs with the disagreement check removed ACCEPTS the liar — the same test goes red', async () => {
  const m = await mutant('quote.mjs', "if (String(b.returnData).toLowerCase() !== String(a.returnData).toLowerCase()) throw", 'if (false) throw');
  const ok = { name: 'x', block: 5n, returnData: REC.log.find((e) => e.method === 'eth_call').result };
  const other = { ...ok, name: 'y', returnData: ok.returnData.replace(/.$/, (c) => (c === '0' ? '1' : '0')) };
  assert.throws(() => swap.agree([ok, other]), (e) => e.code === 'quotes_disagree', 'the real judge refuses');
  assert.doesNotThrow(() => m.agree([ok, other]), 'the mutant does not — the check above is the one that bites');
});

test('swap · a source never sends anything but eth_chainId / eth_blockNumber / eth_call; rpcSource refuses http, credentials and private hosts before any request', async () => {
  const s = swap.rpcSource('https://mainnet.base.org', { fetchImpl: async () => { throw new Error('must not be reached'); } });
  await assert.rejects(s.request('eth_sendTransaction', [{}]), (e) => e.code === 'not_read_only');
  await assert.rejects(s.request('eth_sendRawTransaction', ['0x']), (e) => e.code === 'not_read_only');
  for (const bad of ['http://mainnet.base.org', 'https://127.0.0.1:8545', 'https://10.0.0.2', 'https://localhost', 'not a url']) assert.throws(() => swap.rpcSource(bad), TypeError, bad);
  const withCredentials = new URL('https://mainnet.base.org'); withCredentials.username = 'someone'; withCredentials.password = 'something';   // built here, never typed as a URL literal (law L18)
  assert.throws(() => swap.rpcSource(withCredentials.href), TypeError, 'credentials in the URL are refused');
  const p = swap.providerSource({ request: async ({ method }) => method }, 'wallet');
  assert.equal(await p.request('eth_chainId', []), 'eth_chainId');
  assert.throws(() => p.request('eth_sendTransaction', [{}]), (e) => e.code === 'not_read_only');
  let sent = null;
  const ua = swap.rpcSource('https://mainnet.base.org', { fetchImpl: async (url, init) => { sent = { url, init }; return { ok: true, json: async () => ({ jsonrpc: '2.0', id: 1, result: '0x2105' }) }; } });
  assert.equal(await ua.request('eth_chainId', []), '0x2105');
  assert.match(sent.init.headers['user-agent'], /^Mozilla\/5\.0 .* ohana-sanctuary-gift-swap\/0\.1 \(read-only quotes; Open Source Orchestra/, 'a browser-like User-Agent with our honest suffix (the 3 Dec scar)');
});

// ───────────────────────────────────────── split arithmetic ─────────────────────────────────────────
test('swap · the split sums EXACTLY to the output for every amount; artist = floor(T·9630/10000); steward and even gift within one part in ten million (+2 units) of 3.69 % and 0.01 %; the dust goes to the even gift', () => {
  const cases = [0n, 1n, 2n, 3n, 9999n, 10000n, 10001n, 123456n, 10n ** 6n, 13884552n, 10n ** 9n, 10n ** 12n, 10n ** 18n, (1n << 128n) - 1n, (1n << 255n)];
  let seed = 0x9e3779b9n;
  for (let i = 0; i < 5000; i++) { seed = (seed * 6364136223846793005n + 1442695040888963407n) & ((1n << 64n) - 1n); cases.push(seed >> BigInt(i % 40)); }
  for (const T of cases) {
    const s = swap.routerSplit(T);
    assert.equal(s.artist + s.steward + s.even, T, 'sum ' + T);
    assert.equal(s.artist, (T * 9630n) / 10000n, 'artist ' + T);
    assert.deepEqual(swap.splitProblems(T, s), [], 'T=' + T);
    // the dust rule: whatever the two floors leave is in the even gift, never in the router and never in the artist's or steward's line
    const rest = T - s.artist; assert.equal(s.even, rest - (rest * 9973n) / 10000n);
  }
  assert.deepEqual(swap.routerSplit(10n ** 6n), { artist: 963000n, steward: 36900n, even: 100n }, 'one USDC: exactly 96.3 ¢ · 3.69 ¢ · 0.01 ¢');
  assert.equal(swap.SPLIT.artistBips, 9630n); assert.equal(swap.SPLIT.stewardBipsOfRest, 9973n); assert.deepEqual(swap.NOMINAL, { artist: 9630n, steward: 369n, even: 1n });
  assert.throws(() => swap.routerSplit(-1n), RangeError);
});

test('swap · MUTATION: the spec\'s literal "PAY_PORTION 369" (369 bips of the REMAINDER) pays the steward 0.137 % instead of 3.69 % — the independent check catches it; so does a split that leaves a unit behind or pads a line', () => {
  const wrong = swap.routerSplit(10n ** 9n, { artistBips: 9630n, stewardBipsOfRest: 369n });
  assert.equal(wrong.steward, 1365300n, '0.1365 % — a 27× under-payment the arithmetic would have hidden');
  assert.ok(swap.splitProblems(10n ** 9n, wrong).some((p) => /steward .* off 3\.69 %/.test(p)));
  const s = swap.routerSplit(10n ** 9n);
  assert.ok(swap.splitProblems(10n ** 9n, { ...s, even: s.even - 1n }).some((p) => /sum to/.test(p)), 'a unit left in the router');
  assert.ok(swap.splitProblems(10n ** 9n, { ...s, artist: s.artist + 1n, even: s.even - 1n }).some((p) => /artist .* is not floor/.test(p)), 'a padded artist line');
  assert.ok(swap.splitProblems(10n ** 9n, { ...s, steward: s.steward + 1000n, even: s.even - 1000n }).some((p) => /steward .* off/.test(p)));
});

// ───────────────────────────────────────── the builder: golden calldata, decoded independently ─────────────────────────────────────────
const goldenQuote = () => ({ amountOut: BigInt(GOLD.quoteAmountOut), amountIn: BigInt(GOLD.amountIn), tokenIn: swap.BASE.weth, tokenOut: swap.BASE.usdc, block: BigInt(GOLD.block) });
const goldenBuild = (over = {}) => swap.buildNativeGiftSwap({ amountIn: BigInt(GOLD.amountIn), quote: goldenQuote(), payees: GOLD.payees, nowSec: GOLD.nowSec, deadlineSec: GOLD.deadlineSec, slippageBips: BigInt(GOLD.slippageBips), ...over });

test('swap · the golden vector: the builder reproduces the frozen calldata byte for byte, and an independent decoder reads back WRAP_ETH · V3_SWAP_EXACT_IN · PAY_PORTION 9630 · PAY_PORTION 9973 · SWEEP to the three configured payees', () => {
  const tx = goldenBuild();
  assert.equal(tx.data, GOLD.data, 'frozen calldata'); assert.equal(tx.to, GOLD.to); assert.equal(tx.valueHex, GOLD.valueHex); assert.equal(tx.deadline.toString(), GOLD.deadline);
  assert.equal(tx.to, swap.BASE.universalRouter); assert.equal(tx.chainId, 8453); assert.ok(!('from' in tx), 'no `from`: the wallet adds its own');
  const d = decodeExecute(tx.data);
  assert.deepEqual(d.commands, [0x0b, 0x00, 0x06, 0x06, 0x04]); assert.equal(d.inputs.length, 5); assert.equal(d.deadline, BigInt(GOLD.nowSec + GOLD.deadlineSec));
  assert.ok(d.commands.every((c) => (c & 0x80) === 0), 'no command may revert silently: every step must succeed or nothing moves');
  const wrap = decWrap(d.inputs[0]); assert.equal(wrap.recipient, lc(swap.ROUTER_FLAG.ADDRESS_THIS)); assert.equal(wrap.amount, BigInt(GOLD.amountIn)); assert.equal(wrap.amount, tx.value, 'the wrap amount IS msg.value');
  const sw = decV3ExactIn(d.inputs[1]);
  assert.equal(sw.recipient, lc(swap.ROUTER_FLAG.ADDRESS_THIS), 'the USDC stays in the router for the payout steps'); assert.equal(sw.amountIn, BigInt(GOLD.amountIn)); assert.equal(sw.payerIsUser, false, 'the router pays with the WETH it just wrapped');
  assert.equal(sw.tokenIn, lc(swap.BASE.weth)); assert.equal(sw.tokenOut, lc(swap.BASE.usdc)); assert.equal(sw.fee, 500); assert.equal(sw.path.length, 86, '20 + 3 + 20 bytes');
  assert.equal(sw.amountOutMin, BigInt(GOLD.amountOutMin)); assert.equal(sw.amountOutMin, (BigInt(GOLD.quoteAmountOut) * 9950n) / 10000n, '0.5 % below the quote');
  const p1 = decPay(d.inputs[2]); assert.deepEqual(p1, { token: lc(swap.BASE.usdc), recipient: lc(GOLD.payees.artist), amount: 9630n });
  const p2 = decPay(d.inputs[3]); assert.deepEqual(p2, { token: lc(swap.BASE.usdc), recipient: lc(GOLD.payees.steward), amount: 9973n });
  const sweep = decPay(d.inputs[4]); assert.deepEqual(sweep, { token: lc(swap.BASE.usdc), recipient: lc(GOLD.payees.even), amount: 0n });
  // the predicted lines are the router's arithmetic on the quote and on the minimum
  assert.deepEqual(Object.fromEntries(Object.entries(tx.split.atQuote).map(([k, v]) => [k, v.toString()])), GOLD.splitAtQuote);
  assert.deepEqual(Object.fromEntries(Object.entries(tx.split.atMin).map(([k, v]) => [k, v.toString()])), GOLD.splitAtMin);
  assert.equal(tx.split.atMin.artist + tx.split.atMin.steward + tx.split.atMin.even, tx.amountOutMin);
  // the preview says what the wallet will say — the payees, the minimums, the router, the selector — and carries no network data
  const text = tx.preview.join('\n');
  for (const a of Object.values(GOLD.payees)) assert.ok(text.includes(a), 'preview names ' + a);
  assert.match(text, /0x3593564c/); assert.match(text, /Universal Router 0x6fF5693b99212Da76ad316178A184AB56D299b43/); assert.match(text, /refuses to settle below 13\.815129 USDC/); assert.match(text, /holds no key; your wallet signs/);
});

test('swap · the builder refuses: missing / unchecksummed / duplicate payees, a zero or flag or router payee, no quote, a quote for another amount or pair, zero amount, silly slippage — payees have NO default (law L21)', () => {
  assert.throws(() => goldenBuild({ payees: undefined }), /payees missing/);
  assert.throws(() => goldenBuild({ payees: { ...GOLD.payees, artist: toChecksumAddress('0x' + 'ab'.repeat(20)).toLowerCase() } }), /not a checksummed/, 'a lower-cased address with letters carries no checksum');
  assert.throws(() => goldenBuild({ payees: { ...GOLD.payees, artist: toChecksumAddress('0x' + 'ab'.repeat(20)).replace(/[a-f]/, (c) => c.toUpperCase()) } }), /not a checksummed/, 'a wrong-case digit fails the checksum');
  assert.throws(() => goldenBuild({ payees: { ...GOLD.payees, even: GOLD.payees.artist } }), /three different/);
  for (const bad of ['0x' + '00'.repeat(20), swap.ROUTER_FLAG.MSG_SENDER, swap.ROUTER_FLAG.ADDRESS_THIS, swap.BASE.universalRouter]) assert.throws(() => goldenBuild({ payees: { ...GOLD.payees, steward: toChecksumAddress(bad) } }), /zero, a router flag or the router/);
  assert.throws(() => goldenBuild({ quote: null }), /agreed quote/);
  assert.throws(() => goldenBuild({ quote: { ...goldenQuote(), amountIn: 1n } }), /another amount/);
  assert.throws(() => goldenBuild({ quote: { ...goldenQuote(), tokenOut: swap.BASE.weth } }), /not WETH → USDC/);
  assert.throws(() => goldenBuild({ amountIn: 0n, quote: { ...goldenQuote(), amountIn: 0n } }), /above zero/);
  assert.throws(() => goldenBuild({ slippageBips: 1001n }), /slippage/);
  assert.deepEqual(swap.payeesProblems(GOLD.payees), []);
  const src = readFileSync(join(PKG, 'src/swap/build.mjs'), 'utf8') + readFileSync(join(PKG, 'src/swap/addresses.mjs'), 'utf8');
  assert.ok(!/0x2596/i.test(src) && !/osoartist|shakalei/i.test(src), 'no originator wallet or name anywhere in the lane');
});

test('swap · MUTATION: a copy of build.mjs that pays the steward 369 bips (the spec\'s literal number) decodes to a steward line of 0.137 % — the golden test is red on it', async () => {
  const m = await mutant('build.mjs', 'SPLIT.stewardBipsOfRest]', '369n]');
  const tx = m.buildNativeGiftSwap({ amountIn: BigInt(GOLD.amountIn), quote: goldenQuote(), payees: GOLD.payees, nowSec: GOLD.nowSec, deadlineSec: GOLD.deadlineSec, slippageBips: BigInt(GOLD.slippageBips) });
  assert.notEqual(tx.data, GOLD.data);
  const d = decodeExecute(tx.data); assert.equal(decPay(d.inputs[3]).amount, 369n, 'the decoder sees the wrong bips');
  const m2 = await mutant('build.mjs', 'COMMAND.SWEEP]', 'COMMAND.SWEEP | 0x80]');
  const d2 = decodeExecute(m2.buildNativeGiftSwap({ amountIn: BigInt(GOLD.amountIn), quote: goldenQuote(), payees: GOLD.payees, nowSec: GOLD.nowSec, deadlineSec: GOLD.deadlineSec, slippageBips: BigInt(GOLD.slippageBips) }).data);
  assert.ok(d2.commands.some((c) => c & 0x80), 'an allow-revert sweep would strand the even gift in the router — the decoder sees the bit');
});

// ───────────────────────────────────────── the ledger row and the envelope ─────────────────────────────────────────
test('swap · the ledger row is canonical JSON hashed with SHA-256; the envelope is ONE ASCII line ≤ 128 bytes `ohatag/0.1 gift sha256:<64 hex>`; a row whose split does not sum, or whose payees are bad, is refused', () => {
  const T = BigInt(REC.amountOut);
  const r = swap.ledgerRow({ tx: '0x' + 'ab'.repeat(32), tokenIn: 'ETH', amountIn: BigInt(REC.amountIn), usdcOut: T, splits: swap.routerSplit(T), payees: PAYEES, block: BigInt(REC.block) });
  assert.match(r.envelope, /^ohatag\/0\.1 gift sha256:[0-9a-f]{64}$/); assert.ok(Buffer.byteLength(r.envelope) <= 128); assert.deepEqual(swap.parseEnvelope(r.envelope), { kind: 'gift', hash: r.hash });
  assert.equal(r.canonical, swap.canonical(r.row), 'what was hashed is the canonical form'); assert.ok(r.canonical.indexOf('"amountIn"') < r.canonical.indexOf('"block"') && r.canonical.indexOf('"block"') < r.canonical.indexOf('"chainId"'), 'keys sorted');
  const again = swap.ledgerRow({ tx: '0x' + 'ab'.repeat(32), tokenIn: 'ETH', amountIn: BigInt(REC.amountIn), usdcOut: T, splits: swap.routerSplit(T), payees: { even: PAYEES.even, steward: PAYEES.steward, artist: PAYEES.artist }, block: BigInt(REC.block) });
  assert.equal(again.hash, r.hash, 'key order of the input does not change the hash');
  assert.notEqual(swap.ledgerRow({ tx: '0x' + 'ab'.repeat(32), tokenIn: 'ETH', amountIn: BigInt(REC.amountIn), usdcOut: T, splits: swap.routerSplit(T), payees: PAYEES, block: BigInt(REC.block) + 1n }).hash, r.hash, 'another block, another hash');
  const s = swap.routerSplit(T);
  assert.throws(() => swap.ledgerRow({ tx: '0x' + 'ab'.repeat(32), tokenIn: 'ETH', amountIn: 1n, usdcOut: T, splits: { ...s, even: s.even + 1n }, payees: PAYEES, block: 1n }), /sum to/);
  assert.throws(() => swap.ledgerRow({ tx: '0xab', tokenIn: 'ETH', amountIn: 1n, usdcOut: T, splits: s, payees: PAYEES, block: 1n }), /32-byte hash/);
  assert.throws(() => swap.ledgerRow({ tx: '0x' + 'ab'.repeat(32), tokenIn: 'ETH', amountIn: 1n, usdcOut: T, splits: s, payees: { ...PAYEES, even: PAYEES.artist }, block: 1n }), /three different/);
  assert.equal(swap.parseEnvelope('ohatag/0.1 rested sha256:' + 'a'.repeat(64)), null, 'another kind is not a gift envelope');
});

// ───────────────────────────────────────── pickWallet: EIP-6963, every wallet equal ─────────────────────────────────────────
/** a fake window: an EventTarget with wallets that announce on request (the EIP's reference flow) */
function fakeWindow(wallets, { legacy = null } = {}) {
  const w = new EventTarget();
  if (legacy) w.ethereum = legacy;
  for (const d of wallets) { const announce = () => w.dispatchEvent(new CustomEvent('eip6963:announceProvider', { detail: Object.freeze(d) })); w.addEventListener('eip6963:requestProvider', announce); }
  return w;
}
const prov = (tag) => ({ tag, request: async () => tag });
const info = (name, rdns, uuid) => ({ info: { uuid, name, icon: 'data:image/svg+xml,<svg/>', rdns }, provider: prov(rdns) });

test('swap · pickWallet lists EVERY announced wallet equally — alphabetical by the wallet\'s own name, no default, unknown wallets kept, window.ethereum only as the fail-over and never twice; one wallet is picked at once, several need a choice', async () => {
  const zed = info('Zed Wallet', 'io.zed', 'u1'); const aloha = info('aloha purse', 'org.aloha', 'u2'); const mid = info('Mid', 'com.mid', 'u3'); const nameless = { info: { uuid: 'u4', rdns: 'xyz.unknown', icon: 'x' }, provider: prov('xyz.unknown') };
  const legacy = prov('legacy');
  const list = await swap.discoverWallets({ windowRef: fakeWindow([zed, aloha, mid, nameless], { legacy }), timeoutMs: 5 });
  assert.deepEqual(list.map((w) => w.name), ['aloha purse', 'Mid', 'xyz.unknown', 'Zed Wallet', 'The wallet installed in this browser'], 'alphabetical, case-insensitive; the nameless one shows its rdns; the fail-over last');
  assert.deepEqual(list.map((w) => w.legacy), [false, false, false, false, true]); assert.equal(list[2].icon, null, 'a non-data icon is dropped');
  // the same object announced AND at window.ethereum is ONE wallet; a repeated uuid is imitation and is dropped
  const dup = await swap.discoverWallets({ windowRef: fakeWindow([zed, { info: { ...zed.info, name: 'Zed again' }, provider: prov('other') }], { legacy: zed.provider }), timeoutMs: 5 });
  assert.deepEqual(dup.map((w) => w.name), ['Zed Wallet']);
  // pick: none → null; one → it; several without a chooser → null + the plain list; with a chooser → the chosen one (and a chooser returning junk → null)
  assert.deepEqual(await swap.pickWallet({ windowRef: fakeWindow([]), timeoutMs: 5 }), { provider: null, rdns: null, name: null, wallets: [] });
  const one = await swap.pickWallet({ windowRef: fakeWindow([mid]), timeoutMs: 5 }); assert.equal(one.rdns, 'com.mid'); assert.equal(one.provider, mid.provider);
  const only = await swap.pickWallet({ windowRef: fakeWindow([], { legacy }), timeoutMs: 5 }); assert.equal(only.rdns, swap.LEGACY_RDNS); assert.equal(only.provider, legacy);
  const many = await swap.pickWallet({ windowRef: fakeWindow([zed, aloha]), timeoutMs: 5 }); assert.equal(many.provider, null); assert.deepEqual(many.wallets.map((w) => w.rdns), ['org.aloha', 'io.zed']);
  const chosen = await swap.pickWallet({ windowRef: fakeWindow([zed, aloha]), timeoutMs: 5, choose: (ws) => ws.find((w) => w.rdns === 'io.zed') }); assert.equal(chosen.provider, zed.provider); assert.equal(chosen.name, 'Zed Wallet');
  const junk = await swap.pickWallet({ windowRef: fakeWindow([zed, aloha]), timeoutMs: 5, choose: () => ({ provider: prov('planted'), rdns: 'io.zed' }) }); assert.equal(junk.provider, null, 'a chooser cannot plant a provider that was not announced');
  // no brand name anywhere in the module or the card's copy: the only wallet names shown are the ones wallets announce
  const src = readFileSync(join(PKG, 'src/swap/pick-wallet.mjs'), 'utf8') + readFileSync(join(PKG, 'src/rail.js'), 'utf8');
  assert.ok(!/metamask|coinbase wallet|rabby|phantom|trust wallet|rainbow/i.test(src.replace(/\/\/.*$/gm, '')), 'no wallet brand in code or copy');
});
