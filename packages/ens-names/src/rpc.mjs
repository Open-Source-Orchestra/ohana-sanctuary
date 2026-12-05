// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// JSON-RPC transports: a LIVE one (read-only `eth_call` / `eth_blockNumber` / `eth_chainId` over fetch, polite User-Agent, hard timeout — the allowlist is the
// whole method set: nothing here can send a transaction), a FIXTURE one that replays recorded answers and FAILS CLOSED on anything not recorded, and a
// RECORDING wrapper that writes what the live one saw (block number included) so that a test can replay it offline. Pattern after
// packages/gift-rail/tools/verify-chains.mjs (the kit's other read-only RPC client).
export const USER_AGENT = 'Mozilla/5.0 (compatible; ohana-sanctuary-ens-names/0.1; read-only eth_call; Open Source Orchestra; https://opensourceorchestra.org)';
export const REQUEST_TIMEOUT_MS = 12000;
/** ≥ 1 request/s per RPC (the gift rail's verifier keeps the same pace: packages/gift-rail/tools/verify-chains.mjs MIN_GAP_MS). */
export const MIN_GAP_MS = 1100;
export const FIXTURE_SPEC = 'ohana-ens-rpc-fixture/0.1';
export const READ_ONLY_METHODS = Object.freeze(['eth_call', 'eth_blockNumber', 'eth_chainId']);
/**
 * The WIDEST set a caller may opt into (`liveTransport({ allow })`, used by tools/simulate-write.mjs only): still read-only and keyless — balances, fees, gas
 * estimates and `eth_simulateV1` (a sequence run in one virtual block; nothing is committed). No method that sends, signs or touches an account is ever allowed.
 */
export const SIMULATION_READ_METHODS = Object.freeze([...READ_ONLY_METHODS, 'eth_getBalance', 'eth_getCode', 'eth_gasPrice', 'eth_feeHistory', 'eth_estimateGas', 'eth_simulateV1']);

export class RpcError extends Error {
  constructor(message, { url, method, code, data } = {}) { super(message); this.name = 'RpcError'; this.url = url; this.method = method; this.code = code; this.data = data; }
}

const key = (method, params) => method + '|' + JSON.stringify(params);

/** The live transport: `(url, method, params) → result` (throws RpcError on a JSON-RPC error — `data` keeps the revert bytes — or on transport trouble). */
export function liveTransport({ fetchImpl = globalThis.fetch, timeoutMs = REQUEST_TIMEOUT_MS, userAgent = USER_AGENT, gapMs = MIN_GAP_MS, allow = READ_ONLY_METHODS } = {}) {
  for (const m of allow) if (!SIMULATION_READ_METHODS.includes(m)) throw new RpcError('ens-names: refused to allow ' + String(m).slice(0, 40) + ' — only read-only methods exist here', { method: m });
  const allowed = Object.freeze([...allow]);
  const lastAt = new Map();                                    // per-URL pacing: public endpoints rate-limit bursts (drpc answered "error 15" to four quick calls, 5 Dec 2026)
  return async function call(url, method, params) {
    if (!allowed.includes(method)) throw new RpcError('ens-names: method not on the read-only allowlist: ' + method, { url, method });
    if (!/^https:\/\//.test(url)) throw new RpcError('ens-names: an RPC must be https://', { url, method });
    const wait = (lastAt.get(url) || 0) + gapMs - Date.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    lastAt.set(url, Date.now());
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), timeoutMs);
    try {
      const res = await fetchImpl(url, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json', 'user-agent': userAgent }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), signal: ctl.signal });
      const text = await res.text();
      let j; try { j = JSON.parse(text); } catch { throw new RpcError('ens-names: ' + url + ' answered HTTP ' + res.status + ' with something that is not JSON', { url, method }); }
      if (j && j.error) throw new RpcError('ens-names: ' + url + ' error ' + (j.error.code ?? '?') + ': ' + String(j.error.message || '').slice(0, 200), { url, method, code: j.error.code, data: typeof j.error.data === 'string' ? j.error.data : (j.error.data && typeof j.error.data.data === 'string' ? j.error.data.data : undefined) });
      if (!j || !('result' in j)) throw new RpcError('ens-names: ' + url + ' answered without a result', { url, method });
      return j.result;
    } catch (e) {
      if (e instanceof RpcError) throw e;
      throw new RpcError('ens-names: ' + url + ' unreachable (' + (e && e.name === 'AbortError' ? 'timeout' : String((e && e.message) || e).split('\n')[0].slice(0, 120)) + ')', { url, method });
    } finally { clearTimeout(timer); }
  };
}

/**
 * Replays `fixture.responses[url][method|params]` = `{ result }` or `{ error: { code, message, data } }`. Anything not recorded throws (fail closed):
 * a mock that invents an answer would hide exactly the bug a fixture exists to catch.
 */
export function fixtureTransport(fixture) {
  if (!fixture || fixture.spec !== FIXTURE_SPEC || typeof fixture.responses !== 'object') throw new TypeError('ens-names: not an ' + FIXTURE_SPEC + ' fixture');
  return async function call(url, method, params) {
    const byUrl = fixture.responses[url];
    const rec = byUrl && byUrl[key(method, params)];
    if (!rec) throw new RpcError('ens-names: fixture has no answer for ' + method + ' at ' + url + ' (fail closed)', { url, method, code: 'unrecorded' });
    if (rec.error) throw new RpcError('ens-names: ' + url + ' error ' + rec.error.code + ': ' + rec.error.message, { url, method, code: rec.error.code, data: rec.error.data });
    return rec.result;
  };
}

/** Wraps a transport and records every answer into `store` (a fixture object, created when empty). Errors are recorded too (their code, message and revert data). */
export function recordingTransport(inner, store) {
  if (!store.spec) { store.spec = FIXTURE_SPEC; store.responses = {}; }
  return async function call(url, method, params) {
    const k = key(method, params);
    store.responses[url] = store.responses[url] || {};
    try { const result = await inner(url, method, params); store.responses[url][k] = { result }; return result; }
    catch (e) { if (e instanceof RpcError && e.code !== undefined) store.responses[url][k] = { error: { code: e.code, message: String(e.message).replace(/^ens-names: \S+ error -?\w+: /, ''), data: e.data } }; throw e; }
  };
}

/** `eth_call` of `data` at `to`, latest block. */
export const ethCall = (transport, url, to, data) => transport(url, 'eth_call', [{ to, data }, 'latest']);
