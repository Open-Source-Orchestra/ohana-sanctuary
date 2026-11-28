#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
//
// verify-chains — re-derive every registry row's evidence from PUBLIC RPCs, read-only (gift-0.1 §4).
//
//   node tools/verify-chains.mjs [--registry file] [--only caip2,caip2] [--offline fixtures.json | --record fixtures.json]
//                                [--out evidence.md] [--json results.json] [--write [--promote]] [--no-testnets]
//
// What it checks, per EVM row: eth_chainId equals the registry's · the latest block is fresh · every token has code,
// symbol(), name(), decimals(), totalSupply()>0 matching the registry · DOMAIN_SEPARATOR() equals the EIP-712 domain computed
// from (name, version, chainId, token) — the proof that the x402 signature domain is the token's real one · authorizationState()
// answers (EIP-3009 present) · and, for `live` rows, that the cited settlement tx really is an EIP-3009 transfer
// (status 1, a Transfer log of the stated amount and an AuthorizationUsed log, both emitted by the token — facilitators
// such as PayAI batch the call through Multicall3, so the tx's own `to` is not the token and is deliberately not checked).
//
// LAWS: this is the ONLY place in the kit that talks to the network (plus the browser card, after a tap, and the opt-in HTTP
// facilitator client). Methods are an explicit read-only allowlist; eth_call targets only listed tokens with fixed
// zero-argument selectors; ≤ 1 request/s per RPC registrable domain; a polite User-Agent; hard timeouts. --offline replays
// recorded fixtures and FAILS CLOSED on any request that was not recorded. No key, no transaction, no signature — ever.
import { readFileSync, writeFileSync, renameSync, unlinkSync, existsSync } from 'node:fs';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { keccak256Hex } from '../src/keccak.mjs';
import { domainSeparator } from '../src/eip712.mjs';
import { bytesToHex } from '../src/bytes.mjs';
import { decodeBool, decodeString, decodeUint, selector, SIG, authorizationStateCalldata } from '../src/evm.mjs';
import { deriveMaxStatus, isEvmish, statusRank, isNonPublicHost } from '../src/registry.mjs';
import { validateRegistryFull, readRegistryRaw, REGISTRY_PATH } from '../src/registry-node.mjs';

export const VERSION = '0.1';
export const USER_AGENT = 'ohana-sanctuary-gift-verifier/0.1 (read-only JSON-RPC checks; Open Source Orchestra; https://opensourceorchestra.org)';
export const MIN_GAP_MS = 1000;
export const MAX_BLOCK_AGE_S = 300;
export const REQUEST_TIMEOUT_MS = 12000;

const ZERO_ADDRESS = '0x' + '00'.repeat(20);
const ZERO_WORD = '0x' + '00'.repeat(32);
const lc = (s) => String(s).toLowerCase();

// ---------------------------------------------------------------------------------------------------------------------
// the read-only allowlist
// ---------------------------------------------------------------------------------------------------------------------
export class ReadOnlyViolation extends Error {
  constructor(message) { super(message); this.name = 'ReadOnlyViolation'; }
}
export const READ_ONLY_METHODS = Object.freeze(['eth_chainId', 'eth_blockNumber', 'eth_getBlockByNumber', 'eth_getCode', 'eth_call', 'eth_getTransactionReceipt']);
const CALL_DATA = new Set([SIG.name, SIG.symbol, SIG.decimals, SIG.totalSupply, SIG.version, SIG.domainSeparator].map((s) => selector(s)));
export const AUTH_STATE_PROBE = authorizationStateCalldata(ZERO_ADDRESS, ZERO_WORD);

/** Throw unless this exact request is one of the few read-only questions the verifier is allowed to ask. */
export function assertReadOnly(method, params, scope = {}) {
  if (!READ_ONLY_METHODS.includes(method)) throw new ReadOnlyViolation(`method ${method} is not on the read-only allowlist`);
  const tokens = scope.tokens || new Set();
  const txs = scope.txs || new Set();
  if (method === 'eth_chainId' || method === 'eth_blockNumber') { if (params.length !== 0) throw new ReadOnlyViolation(method + ' takes no params'); return; }
  if (method === 'eth_getBlockByNumber') {
    if (params.length !== 2 || params[0] !== 'latest' || params[1] !== false) throw new ReadOnlyViolation('eth_getBlockByNumber is allowed only as ("latest", false)');
    return;
  }
  if (method === 'eth_getCode') {
    if (params.length !== 2 || params[1] !== 'latest' || !tokens.has(lc(params[0]))) throw new ReadOnlyViolation('eth_getCode is allowed only for a registry token at "latest"');
    return;
  }
  if (method === 'eth_getTransactionReceipt') {
    if (params.length !== 1 || !txs.has(lc(params[0]))) throw new ReadOnlyViolation('eth_getTransactionReceipt is allowed only for a registry evidence tx');
    return;
  }
  // eth_call
  const [call, tag] = params;
  if (params.length !== 2 || tag !== 'latest' || !call || typeof call !== 'object') throw new ReadOnlyViolation('eth_call needs ({to,data}, "latest")');
  const keys = Object.keys(call).sort().join(',');
  if (keys !== 'data,to') throw new ReadOnlyViolation('eth_call may carry only {to, data} (no from/value/gas/state overrides)');
  if (!tokens.has(lc(call.to))) throw new ReadOnlyViolation('eth_call target is not a registry token');
  if (!(CALL_DATA.has(call.data) || call.data === AUTH_STATE_PROBE)) throw new ReadOnlyViolation('eth_call data is not one of the allowed zero-argument views');
}

// ---------------------------------------------------------------------------------------------------------------------
// transports: live (rate-limited), replay (offline, fail-closed), recording
// ---------------------------------------------------------------------------------------------------------------------
export const rpcKey = (method, params) => `${method}|${JSON.stringify(params)}`;
export function registrableDomain(hostname) {
  const parts = hostname.split('.');
  return parts.length <= 2 ? hostname : parts.slice(-2).join('.');
}

export function normalizeForFixture(method, result) {
  if (result === null || result === undefined) return result;
  if (method === 'eth_getBlockByNumber') return { number: result.number, timestamp: result.timestamp };
  if (method === 'eth_getTransactionReceipt') {
    return {
      status: result.status, to: result.to, blockNumber: result.blockNumber,
      logs: (result.logs || []).map((l) => ({ address: l.address, topics: (l.topics || []).slice(0, 1), data: l.data })),
      _redacted: 'only topic0 of each log is kept: the other topics carry wallet addresses, and the registry never records wallets (L21)',
    };
  }
  return result;
}

/**
 * Why this RPC URL may not be used (or null). The registry is data a contributor can edit ("adding a chain = one PR"): the verifier must never POST
 * to http://, to credentials in a URL, or to a loopback / private / link-local / reserved host (PAʻA GIFT-6: SSRF-style probing of the maintainer's
 * own network). There is deliberately no switch to relax this. A DNS name that RESOLVES to a private address is not caught (no resolution, no pinning).
 */
export function rpcUrlProblem(url) {
  let u;
  try { u = new URL(String(url)); } catch { return 'not a URL'; }
  if (u.protocol !== 'https:') return 'only https RPC URLs are allowed';
  if (u.username || u.password) return 'credentials in the URL';
  if (isNonPublicHost(u.href)) return 'the host is loopback, private, link-local or reserved';
  return null;
}

export function createLiveTransport({ fetchImpl = globalThis.fetch, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), now = () => Date.now(), minGapMs = MIN_GAP_MS, timeoutMs = REQUEST_TIMEOUT_MS } = {}) {
  const tails = new Map();      // registrable domain → promise chain (serialises requests per domain)
  const lastEnd = new Map();    // registrable domain → ms epoch the previous request finished
  const stats = { requests: 0, byDomain: {} };
  async function once(url, method, params) {
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), timeoutMs);
    try {
      const res = await fetchImpl(url, {
        method: 'POST', signal: ac.signal,
        headers: { 'content-type': 'application/json', accept: 'application/json', 'user-agent': USER_AGENT },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
      });
      if (!res.ok) return { ok: false, kind: 'http', message: `HTTP ${res.status}` };
      let j;
      try { j = await res.json(); } catch { return { ok: false, kind: 'http', message: 'response is not JSON' }; }
      if (j && j.error) return { ok: false, kind: /revert|execution/i.test(String(j.error.message || '')) || j.error.code === 3 ? 'revert' : 'rpc_error', message: String(j.error.message || 'rpc error').slice(0, 160), error: j.error };
      if (!j || !('result' in j)) return { ok: false, kind: 'rpc_error', message: 'no result' };
      return { ok: true, result: j.result };
    } catch (e) {
      return { ok: false, kind: e && e.name === 'AbortError' ? 'timeout' : 'network', message: String((e && e.message) || e).slice(0, 160) };
    } finally {
      clearTimeout(timer);
    }
  }
  return {
    stats,
    now,
    async request(url, method, params, scope) {
      assertReadOnly(method, params, scope);
      const problem = rpcUrlProblem(url);
      if (problem) return { ok: false, kind: 'refused', message: `refused to contact ${String(url).slice(0, 60)}: ${problem}` };   // nothing is sent
      const host = new URL(url).hostname;
      const dom = registrableDomain(host);
      const prev = tails.get(dom) || Promise.resolve();
      const mine = prev.then(async () => {
        const gap = (lastEnd.get(dom) || 0) + minGapMs - now();
        if (gap > 0) await sleep(gap);
        stats.requests++;
        stats.byDomain[dom] = (stats.byDomain[dom] || 0) + 1;
        const out = await once(url, method, params);
        lastEnd.set(dom, now());
        return out;
      });
      tails.set(dom, mine.catch(() => {}));
      return mine;
    },
  };
}

export function createReplayTransport(fixture) {
  if (!fixture || fixture.spec !== 'ohana-gift-rpc-fixture/0.1' || !fixture.responses) throw new Error('not an ohana-gift-rpc-fixture/0.1 file');
  const recordedAt = Date.parse(fixture.recorded_at);
  if (!Number.isFinite(recordedAt)) throw new Error('fixture has no valid recorded_at');
  const stats = { requests: 0 };
  return {
    stats,
    now: () => recordedAt,
    async request(url, method, params, scope) {
      assertReadOnly(method, params, scope);
      stats.requests++;
      const hit = fixture.responses[url] && fixture.responses[url][rpcKey(method, params)];
      if (!hit) return { ok: false, kind: 'unrecorded', message: `offline: no recorded response for ${method} at ${url} (fail closed)` };
      return hit.error ? { ok: false, kind: hit.error.kind || 'rpc_error', message: hit.error.message || 'recorded error' } : { ok: true, result: hit.result };
    },
  };
}

export function createRecordingTransport(inner) {
  const responses = {};
  return {
    stats: inner.stats,
    now: inner.now,
    responses,
    async request(url, method, params, scope) {
      const out = await inner.request(url, method, params, scope);
      (responses[url] ||= {})[rpcKey(method, params)] = out.ok ? { result: normalizeForFixture(method, out.result) } : { error: { kind: out.kind, message: out.message } };
      return out;
    },
    fixture(extra = {}) {
      return { spec: 'ohana-gift-rpc-fixture/0.1', recorded_at: new Date(inner.now()).toISOString().replace(/\.\d+Z$/, 'Z'), verifier: VERSION, note: 'Recorded read-only JSON-RPC answers, normalised: block = {number,timestamp}; receipt logs keep only topic0 (wallet addresses are never recorded — L21).', ...extra, responses };
    },
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// verification
// ---------------------------------------------------------------------------------------------------------------------
const TRANSFER_TOPIC = keccak256Hex('Transfer(address,address,uint256)');
const AUTH_USED_TOPIC = keccak256Hex('AuthorizationUsed(address,bytes32)');
const isoNow = (ms) => new Date(ms).toISOString().replace(/\.\d+Z$/, 'Z');

function scopeFor(row) {
  return {
    tokens: new Set((row.tokens || []).map((t) => lc(t.address))),
    txs: new Set((row.evidence || []).filter((e) => e.kind === 'settled_payment').map((e) => lc(e.tx))),
  };
}

/** call across the row's RPC list: prefer the sticky working endpoint; move on only for transport failures (not reverts). */
function makeCaller(row, transport, scope) {
  let idx = 0;
  const failures = [];
  const caller = async (method, params) => {
    let last = null;
    for (let tries = 0; tries < row.rpc.length; tries++) {
      const i = (idx + tries) % row.rpc.length;
      const out = await transport.request(row.rpc[i], method, params, scope);
      last = out;
      if (out.ok || out.kind === 'revert') { idx = i; return { ...out, rpc: row.rpc[i] }; }
      failures.push({ url: row.rpc[i], method, reason: out.message });
    }
    return { ...last, rpc: row.rpc[idx] };
  };
  caller.failures = failures;
  caller.current = () => row.rpc[idx];
  caller.advance = () => { idx = (idx + 1) % row.rpc.length; };
  return caller;
}

const hexInt = (h) => Number(BigInt(h));

async function verifyToken(row, token, call, ctx) {
  const failures = [];
  const checks = {};
  let domain = null;
  const rd = async (sig) => call('eth_call', [{ to: token.address, data: selector(sig) }, 'latest']);
  const code = await call('eth_getCode', [token.address, 'latest']);
  if (!code.ok || typeof code.result !== 'string') failures.push('code: ' + (code.message || 'unreadable'));
  const codeBytes = code.ok && /^0x([0-9a-fA-F]{2})*$/.test(code.result) ? (code.result.length - 2) / 2 : 0;
  if (code.ok && codeBytes === 0) failures.push('no contract code at the token address');
  checks.code_bytes = codeBytes;
  if (codeBytes > 0) {
    const [sym, nam, dec, sup] = [await rd(SIG.symbol), await rd(SIG.name), await rd(SIG.decimals), await rd(SIG.totalSupply)];
    try { checks.symbol = decodeString(sym.result); } catch { failures.push('symbol() unreadable'); }
    try { checks.name = decodeString(nam.result); } catch { failures.push('name() unreadable'); }
    try { checks.decimals = Number(decodeUint(dec.result)); } catch { failures.push('decimals() unreadable'); }
    let supply = 0n;
    try { supply = decodeUint(sup.result); } catch { failures.push('totalSupply() unreadable'); }
    checks.total_supply = supply.toString();
    if (checks.symbol !== undefined && checks.symbol !== token.symbol) failures.push(`symbol() is "${checks.symbol}", registry says "${token.symbol}"`);
    if (checks.decimals !== undefined && checks.decimals !== token.decimals) failures.push(`decimals() is ${checks.decimals}, registry says ${token.decimals}`);
    if (supply <= 0n) failures.push('totalSupply() is zero');
    // EIP-712 domain: does DOMAIN_SEPARATOR() equal the domain we would ask a wallet to sign?
    let domainState = 'unavailable';
    const ds = await rd(SIG.domainSeparator);
    let version = null;
    const ver = await rd(SIG.version);
    if (ver.ok) { try { version = decodeString(ver.result); } catch { /* absent */ } }
    if (ds.ok && /^0x[0-9a-fA-F]{64}$/.test(ds.result)) {
      const candidates = [];
      const push = (name, v, from) => { if (name != null && v != null && !candidates.some((c) => c.name === name && c.version === v)) candidates.push({ name, version: v, from }); };
      if (token.eip712) push(token.eip712.name, token.eip712.version, 'registry');
      push(checks.name, version, 'onchain name()/version()');
      push(checks.name, '2', 'onchain name(), version 2');
      push('USD Coin', '2', 'USD Coin v2');
      push('USDC', '2', 'USDC v2');
      domainState = 'mismatch';
      for (const c of candidates) {
        const sep = bytesToHex(domainSeparator({ name: c.name, version: c.version, chainId: row.chain_id, verifyingContract: token.address }));
        if (sep === lc(ds.result)) { domain = { name: c.name, version: c.version, from: c.from }; domainState = 'ok'; break; }
      }
    }
    checks.domain_separator = domainState;
    let auth = 'unavailable';
    const as = await call('eth_call', [{ to: token.address, data: AUTH_STATE_PROBE }, 'latest']);
    if (as.ok) { try { decodeBool(as.result); auth = 'ok'; } catch { auth = 'absent'; } } else if (as.kind === 'revert') auth = 'absent';
    checks.eip3009 = auth;
  }
  return { address: token.address, symbol: token.symbol, ok: failures.length === 0, failures, checks, domain };
}

async function verifyEvidenceTx(row, ev, call, nowMs) {
  const failures = [];
  const r = await call('eth_getTransactionReceipt', [ev.tx]);
  if (!r.ok || !r.result) return { tx: ev.tx, ok: false, failures: ['receipt: ' + (r.message || 'not found')], checked: null };
  const rc = r.result;
  if (rc.status !== '0x1') failures.push('transaction did not succeed (status ' + rc.status + ')');
  const logs = rc.logs || [];
  const transfer = logs.find((l) => lc(l.address) === lc(ev.token) && l.topics && l.topics[0] === TRANSFER_TOPIC && /^0x[0-9a-fA-F]+$/.test(l.data || '') && BigInt(l.data) === BigInt(ev.amount_atomic));
  if (!transfer) failures.push(`no Transfer log of exactly ${ev.amount_atomic} atomic units emitted by the token`);
  const authUsed = logs.some((l) => lc(l.address) === lc(ev.token) && l.topics && l.topics[0] === AUTH_USED_TOPIC);
  if (!authUsed) failures.push('no AuthorizationUsed log — this was not an EIP-3009 authorization settlement');
  const ok = failures.length === 0;
  return { tx: ev.tx, ok, failures, checked: ok ? { ok: true, at: isoNow(nowMs), block: hexInt(rc.blockNumber), status: rc.status, transfer_amount_atomic: String(BigInt(ev.amount_atomic)), authorization_used: true } : null };
}

/** verify one registry row. Never throws for chain trouble (returns ok:false + reasons); ReadOnlyViolation does propagate. */
export async function verifyRow(row, transport) {
  const base = { caip2: row.caip2, name: row.name, family: row.family, testnet: row.testnet, ok: false, skipped: false, failures: [], tokens: [], evidence: [], rpc_used: null, block: null, chain_id: null };
  if (!isEvmish(row)) return { ...base, ok: true, skipped: true, note: 'non-EVM row: no onchain check is performed; its status rests on docs/notes only' };
  const scope = scopeFor(row);
  const call = makeCaller(row, transport, scope);
  const nowMs = transport.now();
  const cid = await call('eth_chainId', []);
  if (!cid.ok) return { ...base, failures: ['eth_chainId: ' + cid.message + (call.failures.length ? ` (${call.failures.length} RPC attempt(s) failed)` : '')], rpc_failures: call.failures };
  const gotId = hexInt(cid.result);
  if (gotId !== row.chain_id) return { ...base, rpc_used: cid.rpc, chain_id: gotId, failures: [`RPC answers chain id ${gotId}, registry says ${row.chain_id}`] };
  const blk = await call('eth_getBlockByNumber', ['latest', false]);
  if (!blk.ok || !blk.result) return { ...base, rpc_used: cid.rpc, chain_id: gotId, failures: ['latest block: ' + (blk.message || 'empty')] };
  const ageS = Math.max(0, Math.round(nowMs / 1000 - hexInt(blk.result.timestamp)));
  const block = { number: hexInt(blk.result.number), age_s: ageS };
  const failures = [];
  if (ageS > MAX_BLOCK_AGE_S) failures.push(`latest block is ${ageS}s old (> ${MAX_BLOCK_AGE_S}s): halted or closed chains are removed, doubt ⇒ out`);
  const tokens = [];
  for (const t of row.tokens) {
    const tv = await verifyToken(row, t, call, { nowMs });
    tv.checks.rpc = call.current();
    tv.checks.chain_id = gotId;
    tv.checks.block_age_s = ageS;
    tokens.push(tv);
  }
  const evidence = [];
  for (const e of row.evidence.filter((x) => x.kind === 'settled_payment')) evidence.push(await verifyEvidenceTx(row, e, call, nowMs));
  const rowOk = failures.length === 0 && tokens.every((t) => t.ok) && evidence.every((e) => e.ok);
  return { ...base, ok: rowOk, rpc_used: call.current(), chain_id: gotId, block, failures, tokens, evidence, rpc_failures: call.failures };
}

/** verify many rows (rows of different RPC domains run concurrently; each domain is serialised by the transport). */
export async function verifyRegistry(reg, transport, { only, includeTestnets = true, concurrency = 6 } = {}) {
  const rows = reg.chains.filter((c) => (!only || only.includes(c.caip2)) && (includeTestnets || !c.testnet));
  const results = new Array(rows.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(concurrency, rows.length) }, async () => {
    while (next < rows.length) { const i = next++; results[i] = await verifyRow(rows[i], transport); }
  }));
  return results;
}

// ---------------------------------------------------------------------------------------------------------------------
// writing the evidence back into the registry
// ---------------------------------------------------------------------------------------------------------------------
/**
 * Apply verifier results to a registry (returns a NEW object). Passing tokens get verified_at/checks/name/eip712/methods;
 * failing tokens lose verified_at/checks (so the validator then flags any status that depended on them). `promote` raises
 * a row's status to what its evidence now supports; without it a status only ever goes DOWN here.
 */
export function applyToRegistry(reg, results, { at, promote = false } = {}) {
  const out = JSON.parse(JSON.stringify(reg));
  out.generated = at;
  const byId = new Map(results.map((r) => [r.caip2, r]));
  for (const row of out.chains) {
    const r = byId.get(row.caip2);
    if (!r || r.skipped) continue;
    for (const tv of r.tokens) {
      const t = row.tokens.find((x) => x.address === tv.address);
      if (!t) continue;
      if (tv.ok) {
        t.verified_at = at;
        t.name = tv.checks.name;
        t.checks = { rpc: tv.checks.rpc, chain_id: tv.checks.chain_id, code_bytes: tv.checks.code_bytes, symbol: tv.checks.symbol, name: tv.checks.name, decimals: tv.checks.decimals, total_supply: tv.checks.total_supply, block_age_s: tv.checks.block_age_s, domain_separator: tv.checks.domain_separator, eip3009: tv.checks.eip3009 };
        const eip3009 = tv.checks.domain_separator === 'ok' && tv.checks.eip3009 === 'ok' && tv.domain;
        t.methods = eip3009 ? ['eip3009', 'erc20'] : ['erc20'];
        t.eip712 = eip3009 ? { name: tv.domain.name, version: tv.domain.version } : null;
      } else {
        t.verified_at = null; t.checks = null; t.methods = ['erc20']; t.eip712 = null;
      }
    }
    // machine-checked settlement evidence
    for (const ev of r.evidence) {
      const e = row.evidence.find((x) => x.kind === 'settled_payment' && x.tx === ev.tx);
      if (e) e.checked = ev.checked ? { ...ev.checked, at } : null;
    }
    row.evidence = row.evidence.filter((e) => e.kind !== 'onchain_check');
    if (r.ok && row.tokens.some((t) => t.verified_at)) row.evidence.push({ kind: 'onchain_check', at, verifier: `tools/verify-chains.mjs ${VERSION}`, note: 'chain id, fresh block, token code/symbol/name/decimals/supply, EIP-712 domain separator and EIP-3009 probe all matched via public read-only RPC' });
    // a facilitator may claim `settled_live` only while its settlement evidence still checks out
    for (const f of row.facilitators) {
      if (f.settled_live && !row.evidence.some((e) => e.kind === 'settled_payment' && e.facilitator === f.name && e.checked && e.checked.ok)) delete f.settled_live;
    }
    const max = deriveMaxStatus(row);
    if (statusRank(row.status) > statusRank(max)) row.status = max;      // never above the evidence
    else if (promote && r.ok) row.status = max;                          // only when asked, only for rows that passed
  }
  return out;
}

/**
 * Validate `next` FIRST, then write through a temp file and rename it into place (PAʻA GIFT-6: an invalid registry must never be left on disk, and a
 * crash mid-write must never leave a torn one). Returns {ok, errors}; when !ok the target is untouched.
 */
export function writeRegistryAtomic(path, next) {
  const v = validateRegistryFull(next);
  if (!v.ok) return v;
  const tmp = `${path}.tmp-${process.pid}-${Date.now()}`;
  try { writeFileSync(tmp, JSON.stringify(next, null, 2) + '\n'); renameSync(tmp, path); } finally { if (existsSync(tmp)) { try { unlinkSync(tmp); } catch { /* best effort */ } } }
  return v;
}

// ---------------------------------------------------------------------------------------------------------------------
// rendering
// ---------------------------------------------------------------------------------------------------------------------
function human(n, decimals) {
  const s = BigInt(n).toString().padStart(decimals + 1, '0');
  const whole = s.slice(0, s.length - decimals) || '0';
  const frac = decimals ? s.slice(s.length - decimals, s.length - decimals + 2) : '';
  return whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',') + (frac ? '.' + frac : '');
}

export function renderMarkdown(results, { at, requests, registryPath = 'registry/chains.json' }) {
  const mark = (ok) => (ok ? '✅' : '❌');
  const evmRows = results.filter((r) => !r.skipped);
  const lines = [
// REUSE-IgnoreStart
    '<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->',
// REUSE-IgnoreEnd
    '<!-- Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana -->',
    `# Gift-rail chain verification — ${at}`,
    '',
    `Verifier \`tools/verify-chains.mjs ${VERSION}\` · read-only JSON-RPC (${READ_ONLY_METHODS.join(', ')}) · ≤ 1 request/s per RPC domain · ${requests} requests · polite User-Agent · registry \`${registryPath}\`.`,
    `Rows checked: ${evmRows.length} EVM · ${results.length - evmRows.length} non-EVM rows skipped (no onchain check is performed for them). Passed: ${evmRows.filter((r) => r.ok).length} · failed: ${evmRows.filter((r) => !r.ok).length}.`,
    '',
    '| Chain | chainId | RPC used | eth_chainId | block age s | symbol | name | decimals | totalSupply | code bytes | domain separator | EIP-3009 | result |',
    '|---|---|---|---|---|---|---|---|---|---|---|---|---|',
  ];
  for (const r of evmRows) {
    if (r.tokens.length === 0) {
      lines.push(`| ${r.name} | ${r.chain_id ?? '—'} | ${r.rpc_used ?? '—'} | ${r.chain_id ?? '—'} | ${r.block ? r.block.age_s : '—'} | — | — | — | — | — | — | — | ${mark(r.ok)}${r.failures.length ? ' ' + r.failures.join('; ') : ' (no token: native gift only)'} |`);
      continue;
    }
    for (const t of r.tokens) {
      const c = t.checks;
      lines.push(`| ${r.name} | ${r.chain_id} | ${r.rpc_used} | ${r.chain_id} | ${r.block ? r.block.age_s : '—'} | ${c.symbol ?? '—'} | ${c.name ?? '—'} | ${c.decimals ?? '—'} | ${c.total_supply && c.decimals !== undefined ? human(c.total_supply, c.decimals) : '—'} | ${c.code_bytes ?? '—'} | ${c.domain_separator ?? '—'} | ${c.eip3009 ?? '—'} | ${mark(t.ok && r.ok)}${[...r.failures, ...t.failures].length ? ' ' + [...r.failures, ...t.failures].join('; ') : ''} |`);
    }
  }
  const evs = evmRows.flatMap((r) => r.evidence.map((e) => ({ r, e })));
  if (evs.length) {
    lines.push('', '## Settlement evidence (rows claiming `live`)', '', '| Chain | tx | block | result |', '|---|---|---|---|');
    for (const { r, e } of evs) lines.push(`| ${r.name} | \`${e.tx}\` | ${e.checked ? e.checked.block : '—'} | ${mark(e.ok)}${e.failures.length ? ' ' + e.failures.join('; ') : ' status 1 · Transfer log of the stated amount · AuthorizationUsed (both emitted by the token)'} |`);
  }
  const bad = results.filter((r) => !r.ok);
  if (bad.length) {
    lines.push('', '## Failures (remove or demote — doubt ⇒ out)', '');
    for (const r of bad) lines.push(`- **${r.name}** (\`${r.caip2}\`): ${[...r.failures, ...r.tokens.flatMap((t) => t.failures.map((f) => `${t.symbol}: ${f}`))].join('; ') || 'see JSON'}${r.rpc_failures && r.rpc_failures.length ? ` — RPC attempts: ${r.rpc_failures.map((f) => `${new URL(f.url).hostname} ${f.reason}`).join(', ')}` : ''}`);
  }
  const skipped = results.filter((r) => r.skipped);
  if (skipped.length) lines.push('', '## Not verified onchain (non-EVM)', '', ...skipped.map((r) => `- ${r.name} (\`${r.caip2}\`): ${r.note}`));
  return lines.join('\n') + '\n';
}

// ---------------------------------------------------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------------------------------------------------
export async function main(argv, { stdout = process.stdout, stderr = process.stderr, transport: injected } = {}) {
  const flags = new Set(argv.filter((a) => a.startsWith('--') && !['--registry', '--only', '--offline', '--record', '--out', '--json'].includes(a)));
  const val = (name) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : undefined; };
  const known = new Set(['--registry', '--only', '--offline', '--record', '--out', '--json', '--write', '--promote', '--no-testnets', '--help']);
  for (const a of argv) if (a.startsWith('--') && !known.has(a)) { stderr.write(`unknown option ${a}\n`); return 2; }
  if (flags.has('--help')) { stdout.write('see the header of tools/verify-chains.mjs\n'); return 0; }
  const registryPath = val('--registry') ? resolve(val('--registry')) : fileURLToPath(REGISTRY_PATH);
  const offline = val('--offline');
  const record = val('--record');
  if (offline && record) { stderr.write('--offline and --record are mutually exclusive\n'); return 2; }
  if (flags.has('--promote') && !flags.has('--write')) { stderr.write('--promote only makes sense with --write\n'); return 2; }
  let reg;
  try { reg = readRegistryRaw(registryPath); } catch (e) { stderr.write('cannot read registry: ' + e.message + '\n'); return 2; }
  // GIFT-6 (PAʻA): an INVALID registry (a hand-edited or contributed one) is refused before a single request leaves — its RPC URLs are not to be trusted
  const input = validateRegistryFull(reg);
  if (!input.ok) { stderr.write('REFUSED: the registry is invalid — nothing was requested. ' + input.errors.slice(0, 6).map((e) => `${e.code} @ ${e.path}`).join('; ') + (input.errors.length > 6 ? ` (+${input.errors.length - 6} more)` : '') + '\n'); return 2; }
  const only = val('--only') ? val('--only').split(',') : undefined;
  let transport = injected;
  try {
    if (!transport) transport = offline ? createReplayTransport(JSON.parse(readFileSync(resolve(offline), 'utf8'))) : createLiveTransport();
  } catch (e) { stderr.write('cannot start: ' + e.message + '\n'); return 2; }
  if (record) transport = createRecordingTransport(transport);
  let results;
  try {
    results = await verifyRegistry(reg, transport, { only, includeTestnets: !flags.has('--no-testnets') });
  } catch (e) {
    if (e instanceof ReadOnlyViolation) { stderr.write('REFUSED (read-only law): ' + e.message + '\n'); return 3; }
    throw e;
  }
  const at = isoNow(transport.now());
  const requests = transport.stats.requests;
  const md = renderMarkdown(results, { at, requests, registryPath: registryPath.replace(/^.*\/registry\//, 'registry/') });
  if (val('--out')) writeFileSync(resolve(val('--out')), md); else stdout.write(md);
  if (val('--json')) writeFileSync(resolve(val('--json')), JSON.stringify({ verified_at: at, requests, results }, null, 2) + '\n');
  if (record) writeFileSync(resolve(record), JSON.stringify(transport.fixture(), null, 1) + '\n');
  let code = results.every((r) => r.ok) ? 0 : 1;
  if (flags.has('--write')) {
    if (offline) { stderr.write('refusing to --write a registry from an offline replay (evidence must come from the live chain)\n'); return 2; }
    const next = applyToRegistry(reg, results, { at, promote: flags.has('--promote') });
    const w = writeRegistryAtomic(registryPath, next);
    if (w.ok) stderr.write(`wrote ${registryPath} — registry valid\n`);
    else { stderr.write(`REFUSED to write: the verified registry would be INVALID (a status or token lost its evidence) — ${w.errors.slice(0, 6).map((e) => e.code + ' @ ' + e.path).join('; ')}. The file is untouched; demote or remove those rows and re-run.\n`); code = 1; }
  }
  return code;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).then((c) => { process.exitCode = c; }, (e) => { process.stderr.write('verify-chains: ' + (e && e.message) + '\n'); process.exitCode = 1; });
}
