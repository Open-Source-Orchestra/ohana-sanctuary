// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// Test helper: a FAKE Datafund Provenance Gateway + a fake independent Swarm reader + a fake Base JSON-RPC, all on loopback (127.0.0.1, port 0).
// It FAILS CLOSED like the real gateway (shapes recorded 5 Dec 2026 from the live 402 and the gateway's MIT source at f35ed5f): an unpaid POST answers 402
// (x402 v1 JSON body + the v2 `payment-required` header); a paid one is checked with the KIT'S OWN code — normalizePayment, then the EIP-3009 digest under the
// pinned USDC-on-Base domain and ecrecover (strict low-s) must give back `from` — and refuses a wrong payTo / asset / amount / network / signer, an authorization
// that is not valid yet or expires in under 120 s or lives longer than the offer allows, and a replayed nonce. Nothing here settles anything: "settlement" is
// a line in memory and its transaction id is a sha256 of the nonce. Synthetic keys only; no socket leaves this machine.
// The two fake RPCs (a, b) read that in-memory "chain": eth_getTransactionReceipt (status, USDC Transfer log), eth_call authorizationState — and can be told
// to disagree, so the tool's "settled only when Base itself proves it, twice" (PAʻA round 2, X1) is judged against lies of every shape.
import { createServer } from 'node:http';
import { createHash, randomBytes } from 'node:crypto';
import { normalizePayment } from '../../src/x402.mjs';
import { eip3009Digest } from '../../src/eip712.mjs';
import { recoverAddress } from '../../src/secp256k1.mjs';
import { selector } from '../../src/evm.mjs';
import { keccak256Hex } from '../../src/keccak.mjs';

export const LIVE = Object.freeze({
  asset: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913',
  payTo: '0xCa0fbF30fedb87dCC991AaD16f0168aD0dd959a1',
  chainId: 8453,
  extra: Object.freeze({ name: 'USD Coin', version: '2' }),
  maxTimeoutSeconds: 300,
  minRemaining: 120,
});
/** prices as the live gateway quoted them on 5 Dec 2026 (depth · hours → USDC units); anything else gets a made-up price */
export const PRICES = { '18:720': '917462', '17:25': '15893', upload: '10000' };

const sha = (b) => createHash('sha256').update(b).digest('hex');
const lc = (s) => String(s).toLowerCase();
const json = (res, status, body, headers = {}) => { res.writeHead(status, { 'content-type': 'application/json', date: new Date().toUTCString(), ...headers }); res.end(JSON.stringify(body)); };
const readBody = (req) => new Promise((ok, bad) => { const parts = []; req.on('data', (c) => parts.push(c)); req.on('end', () => ok(Buffer.concat(parts))); req.on('error', bad); });
const listen = (srv) => new Promise((ok) => srv.listen(0, '127.0.0.1', () => ok(`http://127.0.0.1:${srv.address().port}`)));

/**
 * makeFakeWorld({ now }) → { gateway, reader, rpc, state, close() }   (urls are origins)
 * state.mode: '' | 'evil-payto' | 'evil-asset' | 'evil-network' | 'evil-domain' | 'evil-amount' | 'evil-timeout' | 'evil-resource' | 'v2-mismatch'
 *             | 'budget429' | 'cost400' | 'unknown502' | 'noproof' | 'tamper' (reader) | 'redirect' (every gateway answer is a 307 to another host)
 *             | 'made-up-tx' | 'other-payee' | 'wrong-amount' | 'status0' | 'rpc-disagree' | 'nonce-unused' (lies about the settlement) — set by the test
 * state.requests: every request seen [{ method, path, paid }]; state.settlements; state.chainUsed (nonces "used on chain"); state.noVerify (mutation twin of the fake);
 * state.maxTimeout: the maxTimeoutSeconds the 402 offers (default 300, as live; the tool accepts up to 600)
 */
export async function makeFakeWorld({ now = () => Math.floor(Date.now() / 1000) } = {}) {
  const state = { mode: '', requests: [], settlements: [], chainUsed: new Set(), chain: new Map(), seen: new Set(), stamps: new Set(), store: new Map(), refusals: [], noVerify: false, readerHits: 0, block: 23_000_000, maxTimeout: LIVE.maxTimeoutSeconds };
  let gatewayOrigin = '';

  function offer(path, amount) {
    const m = state.mode;
    return {
      scheme: 'exact',
      network: m === 'evil-network' ? 'base-sepolia' : 'base',
      maxAmountRequired: m === 'evil-amount' ? '5000000' : amount,
      resource: (m === 'evil-resource' ? 'https://elsewhere.example' : gatewayOrigin) + path,
      description: path.startsWith('/api/v1/stamps') ? 'Postage stamp purchase' : 'Upload bandwidth',
      mimeType: 'application/json',
      payTo: m === 'evil-payto' ? '0x000000000000000000000000000000000000dEaD' : LIVE.payTo,
      maxTimeoutSeconds: m === 'evil-timeout' ? 3600 : state.maxTimeout, // state.maxTimeout: the offer's window (300 live on 5 Dec; a test may say 600)
      asset: m === 'evil-asset' ? '0x036CbD53842c5426634e7929541eC2318f3dCF7e' : LIVE.asset,
      extra: m === 'evil-domain' ? { name: 'USDC', version: '2' } : { ...LIVE.extra },
    };
  }
  function challenge(res, path, amount) {
    const o = offer(path, amount);
    const v2 = { x402Version: 2, resource: { url: o.resource, description: o.description, mimeType: o.mimeType }, accepts: [{ scheme: 'exact', network: 'eip155:8453', asset: o.asset, amount: state.mode === 'v2-mismatch' ? '1' : o.maxAmountRequired, payTo: o.payTo, maxTimeoutSeconds: o.maxTimeoutSeconds, extra: o.extra }] };
    json(res, 402, { x402Version: 1, error: 'X-PAYMENT header is required', accepts: [o], freeTier: { enabled: true, header: 'X-Payment-Mode', value: 'free', rateLimit: '3/min' } },
      { 'payment-required': Buffer.from(JSON.stringify(v2)).toString('base64') });
  }
  /** the real checks, in the gateway's order; → null (accepted) or [status, body] */
  function judge(header, path, amount) {
    let p;
    try { p = JSON.parse(Buffer.from(String(header), 'base64').toString('utf8')); } catch { return [400, { code: 'PAYMENT_HEADER_INVALID', message: 'not base64 JSON. Nothing was charged.' }]; }
    if (!p || p.x402Version !== 1) return [402, { code: 'X402_VERSION_UNSUPPORTED', message: 'v1 X-PAYMENT only. Nothing was charged.' }];
    const req = { ...offer('', amount), network: 'base', payTo: LIVE.payTo, asset: LIVE.asset, maxAmountRequired: amount, extra: { ...LIVE.extra } };
    const n = normalizePayment(p, req, { aliases: { base: 'eip155:8453' } });
    if (!n.ok) return [402, { code: 'PAYMENT_INVALID', error: n.reason }];
    if (lc(n.authorization.to) !== lc(LIVE.payTo)) return [402, { code: 'PAYMENT_INVALID', error: 'invalid_exact_evm_payload_recipient_mismatch' }];
    if (n.authorization.value !== BigInt(amount)) return [402, { code: 'PAYMENT_INVALID', error: 'invalid_exact_evm_payload_authorization_value' }];
    if (!state.noVerify) {
      const a = p.payload.authorization;
      let who = null;
      try { who = recoverAddress(eip3009Digest({ domain: { name: LIVE.extra.name, version: LIVE.extra.version, chainId: LIVE.chainId, verifyingContract: LIVE.asset }, message: a }), p.payload.signature, { strictLowS: true }); } catch { who = null; }
      if (!who || lc(who) !== lc(a.from)) return [402, { code: 'PAYMENT_INVALID', error: 'invalid_exact_evm_payload_signature' }];
    }
    const t = now();
    if (n.authorization.validAfter >= BigInt(t)) return [402, { code: 'PAYMENT_AUTHORIZATION_NOT_YET_VALID', message: 'Nothing was charged.' }];
    if (n.authorization.validBefore - BigInt(t) < BigInt(LIVE.minRemaining)) return [402, { code: 'PAYMENT_AUTHORIZATION_EXPIRES_TOO_SOON', message: 'Nothing was charged.' }];
    if (n.authorization.validBefore > BigInt(t + state.maxTimeout + 5)) return [402, { code: 'PAYMENT_INVALID', error: 'authorization lives longer than maxTimeoutSeconds' }];
    const key = `${lc(n.authorization.from)}:${n.authorization.nonce}`;
    if (state.seen.has(key) || state.chainUsed.has(n.authorization.nonce)) return [402, { code: 'PAYMENT_INVALID', error: 'invalid_exact_evm_nonce_already_used' }];
    state.seen.add(key);
    return { n };
  }
  function settle(res, n, status, body) {
    const m = state.mode;
    if (m !== 'nonce-unused') state.chainUsed.add(n.authorization.nonce);
    const tx = '0x' + sha('fake-settle:' + n.authorization.nonce);
    state.settlements.push({ from: n.authorization.from, to: n.authorization.to, value: n.authorization.value, nonce: n.authorization.nonce, tx });
    state.block += 1;
    state.chain.set(tx, { from: n.authorization.from, to: m === 'other-payee' ? '0x000000000000000000000000000000000000dEaD' : n.authorization.to,
      value: m === 'wrong-amount' ? n.authorization.value - 1n : n.authorization.value, status: m === 'status0' ? '0x0' : '0x1', block: state.block });
    const told = m === 'made-up-tx' ? '0x' + randomBytes(32).toString('hex') : tx;
    const proof = Buffer.from(JSON.stringify({ success: true, errorReason: null, transaction: told, network: 'base', payer: n.authorization.from })).toString('base64');
    json(res, status, body, state.mode === 'noproof' ? {} : { 'X-PAYMENT-RESPONSE': proof });
  }
  async function paid(req, res, path, amount, work) {
    const v = judge(req.headers['x-payment'], path, amount);
    if (Array.isArray(v)) { state.refusals.push(v[1]); return json(res, v[0], { detail: v[1], ...v[1] }); }
    if (state.mode === 'budget429') return json(res, 429, { code: 'DAILY_SPEND_BUDGET_EXHAUSTED', message: 'Nothing was charged.', remaining_bzz: 0.02, daily_budget_bzz: 0.5, resets_at: '2026-12-07T00:00:00Z' });
    if (state.mode === 'cost400') return json(res, 400, { code: 'STAMP_COST_EXCEEDS_LIMIT', message: 'Nothing was charged.', cost_bzz: 12.5, limit_bzz: 5.0 });
    if (state.mode === 'unknown502') { state.chainUsed.add(v.n.authorization.nonce); const b = { code: 'PAYMENT_SETTLEMENT_UNKNOWN', message: 'Do not pay again from this response.', nonce: v.n.authorization.nonce, x402_status: 'settlement_unknown' }; return json(res, 502, { detail: b, ...b }, { 'X-Payment-Mode': 'failed', 'X-Payment-Status': 'settlement_unknown' }); }
    const [status, body] = work();
    return settle(res, v.n, status, body);
  }

  let readerOrigin = '';
  const gw = createServer(async (req, res) => {
    const u = new URL(req.url, 'http://127.0.0.1');
    const raw = await readBody(req);
    state.requests.push({ method: req.method, path: u.pathname, paid: Boolean(req.headers['x-payment']) });
    if (state.mode === 'redirect') { res.writeHead(307, { location: readerOrigin + u.pathname + u.search }); return res.end(); }
    if (req.method === 'GET' && u.pathname === '/api/v1/pricing') {
      return json(res, 200, { x402_enabled: true, currency: 'USDC', network: 'base', asset: LIVE.asset, pay_to: LIVE.payTo, min_price_usd: 0.01, free_tier: { enabled: true },
        quotes: { stamp_purchase: { price_usd: 0.015893, amount: '15893', description: 'Postage stamp purchase (depth 17, 25h)' }, data_upload: { price_usd: 0.01, amount: '10000', description: 'Upload bandwidth' } } });
    }
    let m;
    if (req.method === 'GET' && (m = /^\/api\/v1\/stamps\/([0-9a-f]{64})\/check$/.exec(u.pathname))) {
      return state.stamps.has(m[1]) ? json(res, 200, { stamp_id: m[1], can_upload: true, errors: [], warnings: [], status: { usable: true, propagationStatus: 'ready' } }) : json(res, 404, { code: 'NOT_FOUND', can_upload: false });
    }
    if (req.method === 'POST' && u.pathname === '/api/v1/stamps/') {
      let b; try { b = JSON.parse(raw.toString('utf8')); } catch { return json(res, 422, { code: 'VALIDATION_ERROR' }); }
      const amount = PRICES[`${b.depth}:${b.duration_hours}`] || String(1000 * b.depth + b.duration_hours);
      if (!req.headers['x-payment']) return challenge(res, u.pathname, amount);
      return paid(req, res, u.pathname, amount, () => { const id = randomBytes(32).toString('hex'); state.stamps.add(id); return [201, { batchID: id, message: 'Postage stamp purchased', expires_at: new Date((now() + b.duration_hours * 3600) * 1000).toISOString() }]; });
    }
    if (req.method === 'POST' && u.pathname === '/api/v1/data/') {
      const ct = String(req.headers['content-type'] || '');
      if (!ct.startsWith('multipart/form-data')) return json(res, 422, { code: 'VALIDATION_ERROR', message: 'multipart field `file` required' });
      let file;
      try { const fd = await new Request('http://127.0.0.1' + req.url, { method: 'POST', headers: { 'content-type': ct }, body: raw }).formData(); file = fd.get('file'); } catch { file = null; }
      if (!file || typeof file.arrayBuffer !== 'function') return json(res, 422, { code: 'VALIDATION_ERROR', message: 'multipart field `file` required' });
      if (!state.stamps.has(String(u.searchParams.get('stamp_id')))) return json(res, 404, { code: 'STAMP_NOT_FOUND' });
      if (!req.headers['x-payment']) return challenge(res, u.pathname, PRICES.upload);
      const bytes = Buffer.from(await file.arrayBuffer());
      return paid(req, res, u.pathname, PRICES.upload, () => { const ref = sha(Buffer.concat([Buffer.from('fake-bzz:'), bytes])); state.store.set(ref, bytes); return [200, { reference: ref, expires_at: null }]; });
    }
    json(res, 404, { code: 'NOT_FOUND' });
  });

  const reader = createServer((req, res) => {
    state.readerHits += 1;
    const m = /^\/bzz\/([0-9a-f]{64})\/$/.exec(new URL(req.url, 'http://127.0.0.1').pathname);
    const b = m && state.store.get(m[1]);
    if (!b) { res.writeHead(404); return res.end('not found'); }
    res.writeHead(200, { 'content-type': 'application/octet-stream', date: new Date().toUTCString() });
    res.end(state.mode === 'tamper' ? Buffer.concat([b, Buffer.from('!')]) : b);
  });

  const AUTH_STATE = selector('authorizationState(address,bytes32)');
  const TRANSFER = keccak256Hex(new TextEncoder().encode('Transfer(address,address,uint256)'));
  const w32 = (a) => '0x' + String(a).slice(2).toLowerCase().padStart(64, '0');
  const makeRpc = (role) => createServer(async (req, res) => {
    let b; try { b = JSON.parse((await readBody(req)).toString('utf8')); } catch { return json(res, 400, { error: 'bad json' }); }
    const reply = (result) => json(res, 200, { jsonrpc: '2.0', id: b.id, result });
    if (b.method === 'eth_blockNumber') return reply('0x' + state.block.toString(16));
    if (b.method === 'eth_getTransactionReceipt') {
      const tx = String(b.params && b.params[0]).toLowerCase();
      const c = state.chain.get(tx);
      if (!c) return reply(null);
      const blockHash = '0x' + sha(`block ${c.block}` + (state.mode === 'rpc-disagree' && role === 'b' ? ' (a fork only b sees)' : ''));
      return reply({ transactionHash: tx, status: c.status, blockNumber: '0x' + c.block.toString(16), blockHash,
        logs: [{ address: LIVE.asset.toLowerCase(), topics: [TRANSFER, w32(c.from), w32(c.to)], data: '0x' + c.value.toString(16).padStart(64, '0') }] });
    }
    if (b.method === 'eth_call') {
      const c = b.params && b.params[0];
      if (!c || lc(c.to) !== lc(LIVE.asset) || typeof c.data !== 'string' || !c.data.startsWith(AUTH_STATE) || c.data.length !== 2 + 8 + 128) return json(res, 200, { jsonrpc: '2.0', id: b.id, error: { code: -32000, message: 'execution reverted' } });
      const nonce = '0x' + c.data.slice(2 + 8 + 64);
      return reply('0x' + (state.chainUsed.has(nonce) ? '1' : '0').padStart(64, '0'));
    }
    return json(res, 200, { jsonrpc: '2.0', id: b.id, error: { code: -32601, message: 'method not found' } });
  });

  const rpcA = makeRpc('a');
  const rpcB = makeRpc('b');
  gatewayOrigin = await listen(gw);
  readerOrigin = await listen(reader);
  const rpcAOrigin = await listen(rpcA);
  const rpcBOrigin = await listen(rpcB);
  const close = () => Promise.all([gw, reader, rpcA, rpcB].map((s) => new Promise((ok) => { s.closeAllConnections?.(); s.close(() => ok()); })));
  return { gateway: gatewayOrigin, reader: readerOrigin, rpc: rpcAOrigin, rpc2: rpcBOrigin, rpcs: `${rpcAOrigin},${rpcBOrigin}`, state, close };
}
