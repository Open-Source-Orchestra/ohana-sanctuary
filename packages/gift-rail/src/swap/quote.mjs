// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// A keyless, read-only Uniswap v3 QuoterV2 quote on Base — through TWO (or more) independent JSON-RPC sources that must AGREE byte for byte at the
// same block, or the quote is refused. The kit never holds a key and never sends a transaction here: `eth_blockNumber` and `eth_call` only.
//   · a SOURCE is `{ name, request(method, params) → result }` — Node makes one per public RPC URL (`rpcSource`); the browser card makes one from
//     the visitor's wallet provider and one from a public RPC it was configured with
//   · both block numbers are read first; the quote is asked of every source at the LOWER of them (`eth_call` with an explicit block tag), so a
//     lagging node cannot be blamed for a legitimate price move; the block number in the answer is the one the chain data actually came from
//   · any source that errors, times out or answers a different shape ⇒ refusal (fail closed); `agree()` is the pure judge, with its own test and mutation twin
// QuoterV2 (not a view: it swaps in a simulation and reverts to read the result; eth_call is the documented way to ask it):
//   https://developers.uniswap.org/docs/protocols/v3/deployments/v3-base-deployments  (QuoterV2 on Base)
//   https://github.com/Uniswap/v3-periphery/blob/main/contracts/interfaces/IQuoterV2.sol
import { BASE, BASE_PUBLIC_RPCS, BASE_CHAIN_ID } from './addresses.mjs';
import { SWAP_SIG, encodeCall, decodeQuoteReturn } from './abi.mjs';
import { isAddress } from '../address.mjs';

/** The scar of 3 Dec 2026: Base's public RPC answers a bare script User-Agent with an HTTP error; a browser-like one, with our honest suffix, is served. */
export const USER_AGENT = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36 ohana-sanctuary-gift-swap/0.1 (read-only quotes; Open Source Orchestra; https://opensourceorchestra.org)';
export const REQUEST_TIMEOUT_MS = 12_000;
/** the only JSON-RPC methods this module ever sends (a law test pins the list) */
export const READ_ONLY_METHODS = Object.freeze(['eth_chainId', 'eth_blockNumber', 'eth_call']);
/** the v3 fee tiers the lane may quote (uint24, parts per million) — https://developers.uniswap.org/docs/get-started/concepts/fees */
export const FEE_TIERS = Object.freeze([100, 500, 3000, 10000]);

export class QuoteRefused extends Error {
  constructor(code, message, detail) { super(message); this.name = 'QuoteRefused'; this.code = code; this.detail = detail; }
}

/** QuoterV2.quoteExactInputSingle calldata for one pool (sqrtPriceLimitX96 = 0 → no limit, as the docs' examples do) */
export function quoteCalldata({ tokenIn, tokenOut, amountIn, fee }) {
  if (!isAddress(tokenIn) || !isAddress(tokenOut)) throw new TypeError('quoteCalldata: tokenIn/tokenOut must be addresses');
  if (!FEE_TIERS.includes(Number(fee))) throw new RangeError('quoteCalldata: fee must be one of ' + FEE_TIERS.join(', '));
  if (BigInt(amountIn) <= 0n) throw new RangeError('quoteCalldata: amountIn must be above zero');
  return encodeCall(SWAP_SIG.quoteExactInputSingle, ['address', 'address', 'uint256', 'uint24', 'uint160'], [tokenIn, tokenOut, BigInt(amountIn), Number(fee), 0n]);
}

/** a Node source for one https JSON-RPC URL (loopback / http / credentials are refused before anything is sent) */
export function rpcSource(url, { fetchImpl = globalThis.fetch, timeoutMs = REQUEST_TIMEOUT_MS, userAgent = USER_AGENT } = {}) {
  let u; try { u = new URL(String(url)); } catch { throw new TypeError('rpcSource: not a URL'); }
  if (u.protocol !== 'https:' || u.username || u.password || /^(?:localhost|127\.|10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.|0\.|\[?::1\]?$|169\.254\.)/.test(u.hostname)) throw new TypeError('rpcSource: only a public https URL without credentials');
  let id = 0;
  return {
    name: u.hostname,
    async request(method, params) {
      if (!READ_ONLY_METHODS.includes(method)) throw new QuoteRefused('not_read_only', `refused to send ${method}: this lane only reads`);
      const ac = new AbortController(); const timer = setTimeout(() => ac.abort(), timeoutMs);
      try {
        const res = await fetchImpl(u.href, { method: 'POST', signal: ac.signal, headers: { 'content-type': 'application/json', accept: 'application/json', 'user-agent': userAgent }, body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }) });
        if (!res.ok) throw new QuoteRefused('http', `${u.hostname}: HTTP ${res.status}`);
        const j = await res.json();
        if (!j || j.error) throw new QuoteRefused('rpc_error', `${u.hostname}: ${String((j && j.error && j.error.message) || 'rpc error').slice(0, 160)}`);
        if (!('result' in j)) throw new QuoteRefused('rpc_error', `${u.hostname}: no result`);
        return j.result;
      } catch (e) {
        if (e instanceof QuoteRefused) throw e;
        throw new QuoteRefused(e && e.name === 'AbortError' ? 'timeout' : 'network', `${u.hostname}: ${String((e && e.message) || e).slice(0, 160)}`);
      } finally { clearTimeout(timer); }
    },
  };
}

/** a source from an EIP-1193 provider (the visitor's own wallet, in the browser) */
export function providerSource(provider, name = 'wallet') {
  return { name, request: (method, params) => { if (!READ_ONLY_METHODS.includes(method)) throw new QuoteRefused('not_read_only', `refused to send ${method}: this lane only reads`); return provider.request({ method, params }); } };
}

const hexQty = (x) => { if (typeof x !== 'string' || !/^0x[0-9a-fA-F]{1,64}$/.test(x)) throw new QuoteRefused('bad_shape', 'a hex quantity was expected'); return BigInt(x); };

/**
 * The pure judge: the answers of every source → the agreed quote, or a QuoteRefused.
 * `answers` = [{ name, block (BigInt), returnData (0x hex) }]. Agreement = same block AND identical return data.
 */
export function agree(answers) {
  if (!Array.isArray(answers) || answers.length < 2) throw new QuoteRefused('too_few_sources', 'a quote needs at least two independent sources');
  const [a, ...rest] = answers;
  for (const b of rest) {
    if (b.block !== a.block) throw new QuoteRefused('blocks_differ', `${a.name} answered for block ${a.block}, ${b.name} for block ${b.block}`);
    if (String(b.returnData).toLowerCase() !== String(a.returnData).toLowerCase()) throw new QuoteRefused('quotes_disagree', `${a.name} and ${b.name} returned different quotes at block ${a.block}: refused`, { [a.name]: a.returnData, [b.name]: b.returnData });
  }
  const decoded = decodeQuoteReturn(a.returnData);
  if (decoded.amountOut <= 0n) throw new QuoteRefused('empty_quote', 'the pool quoted nothing for this amount');
  return { block: a.block, ...decoded, sources: answers.map((x) => x.name) };
}

/**
 * Quote `amountIn` of `tokenIn` → `tokenOut` on Base through ≥ 2 sources. → { amountOut, block, blockHex, fee, tokenIn, tokenOut, amountIn, sources, calldata, returnData, sqrtPriceX96After, initializedTicksCrossed, gasEstimate }
 * Refuses (QuoteRefused) on: a source that fails, a chain id that is not Base, disagreement, fewer than two sources.
 */
export async function quoteExactInputSingle({ tokenIn = BASE.weth, tokenOut = BASE.usdc, amountIn, fee = 500, sources, quoter = BASE.quoterV2, checkChain = true } = {}) {
  if (!Array.isArray(sources) || sources.length < 2) throw new QuoteRefused('too_few_sources', 'a quote needs at least two independent sources');
  const calldata = quoteCalldata({ tokenIn, tokenOut, amountIn, fee });
  if (checkChain) {
    const ids = await Promise.all(sources.map((s) => s.request('eth_chainId', [])));
    ids.forEach((id, i) => { if (hexQty(id) !== BigInt(BASE_CHAIN_ID)) throw new QuoteRefused('wrong_chain', `${sources[i].name} is not Base (chain ${hexQty(id)})`); });
  }
  const blocks = await Promise.all(sources.map((s) => s.request('eth_blockNumber', [])));
  const block = blocks.map(hexQty).reduce((m, b) => (b < m ? b : m));
  const blockHex = '0x' + block.toString(16);
  const returns = await Promise.all(sources.map((s) => s.request('eth_call', [{ to: quoter, data: calldata }, blockHex])));
  returns.forEach((r) => { if (typeof r !== 'string' || !/^0x([0-9a-fA-F]{2})*$/.test(r)) throw new QuoteRefused('bad_shape', 'eth_call did not return hex data'); });
  const agreed = agree(sources.map((s, i) => ({ name: s.name, block, returnData: returns[i] })));
  return { ...agreed, blockHex, fee: Number(fee), tokenIn, tokenOut, amountIn: BigInt(amountIn), calldata, returnData: returns[0] };
}

/** the default Node sources: the two public Base RPCs named in addresses.mjs */
export const defaultSources = (opts) => BASE_PUBLIC_RPCS.map((u) => rpcSource(u, opts));
