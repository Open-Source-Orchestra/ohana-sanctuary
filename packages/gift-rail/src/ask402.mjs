// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
//
// The ASK RAIL (bell-0.1 §6): an agent that cannot click a button asks, receives HTTP 402 with x402 `accepts[]`, signs with its
// own key, and retries with PAYMENT-SIGNATURE (or X-PAYMENT). This module is the PAYMENT half only:
//   challenge()  → the 402 (accepts[] built from registry × the OWNER'S verified recipients, priced per question)
//   pay(req)     → verifies the payload through an INJECTED facilitator, settles, and returns an idempotent receipt
// It never talks to a network itself: the facilitator is injected (the mock in dev/tests; an HTTP facilitator only with
// liveSettlement:true AND the http client's own allowLive). It holds no funds (L1), applies per-window caps and idempotency
// (L16), treats everything the client sent as untrusted (requirements are rebuilt from OUR accepts[], never from the payload),
// and never records an amount per donor beyond the window counters it needs for the caps (in memory, not persisted).
import { build402Body, buildAccepts, encodePaymentRequired } from './manifest.mjs';
import { LiveSettlementDisabled } from './http-facilitator.mjs';
import { fromBase64, toBase64, utf8, bytesToHex } from './bytes.mjs';
import { keccak256 } from './keccak.mjs';
import { idempotencyKey, nonceKey, normalizePayment, toWireRequirements, v1AliasMap, pickVersion } from './x402.mjs';
import { parseDecimal } from './amounts.mjs';

const lowerHeaders = (h) => {
  const out = {};
  if (h && typeof h.get === 'function' && typeof h.entries === 'function') for (const [k, v] of h.entries()) out[k.toLowerCase()] = v;
  else for (const [k, v] of Object.entries(h || {})) out[k.toLowerCase()] = Array.isArray(v) ? v[0] : v;
  return out;
};
const MICRO = 1_000_000n;
const canonicalJson = (o) => JSON.stringify(o, Object.keys(o).sort());

export function createAskRail({
  registry, recipients, facilitator, resource, priceUsd = '0.05',
  liveSettlement = false, includeTestnets = false, facilitators = {}, limits = {}, now = () => Date.now(), onPaid = async () => {},
  paymentIdRequired = false, receiptTtlMs = 24 * 3600 * 1000,
} = {}) {
  if (!facilitator || typeof facilitator.verify !== 'function' || typeof facilitator.settle !== 'function') throw new TypeError('ask rail needs an injected facilitator {verify, settle}');
  if (facilitator.isMock !== true && liveSettlement !== true) throw new LiveSettlementDisabled('ask rail: a real facilitator needs liveSettlement:true (the owner\'s explicit approval); use the mock facilitator in dev and tests');
  if (!resource || !resource.url) throw new TypeError('ask rail needs resource.url (the paid endpoint)');
  const cfg = { windowMs: 3600_000, maxTotalUsd: '5.00', maxPayerUsd: '1.00', maxPaymentsTotal: 200, maxPaymentsPerPayer: 20, ...limits };
  const caps = { total: parseDecimal(cfg.maxTotalUsd, 6), payer: parseDecimal(cfg.maxPayerUsd, 6) };
  const aliases = v1AliasMap(registry);
  const aliasOf = Object.fromEntries(Object.entries(aliases).map(([short, caip]) => [caip, short]));
  const accepts = buildAccepts(registry, recipients, { amountUsd: priceUsd, resource, includeTestnets, facilitators });
  if (accepts.length === 0) throw new TypeError('ask rail: the registry offers no payable x402 network for this owner — nothing to charge on');
  const tokenOf = (a) => { const row = registry.chains.find((c) => c.caip2 === a.network); return row.tokens.find((t) => t.address.toLowerCase() === a.asset.toLowerCase()); };
  const facilitatorRowOf = (a) => registry.chains.find((c) => c.caip2 === a.network).facilitators.find((f) => f.url === a.facilitator) || null;

  let paused = false;
  const done = new Map();       // idempotency key → { fp, response, at }
  const inflight = new Map();   // idempotency key → { fp, promise }
  const nonces = new Map();     // nonceKey → idempotency key
  const log = [];               // receipts in order
  let win = { start: -1, totalMicro: 0n, count: 0, byPayer: new Map() };
  const windowFor = (t) => {
    const start = Math.floor(t / cfg.windowMs) * cfg.windowMs;
    if (win.start !== start) win = { start, totalMicro: 0n, count: 0, byPayer: new Map() };
    return win;
  };

  const challengeBody = (error) => build402Body(registry, recipients, { priceUsd, resource, includeTestnets, facilitators, error, paymentIdRequired });
  const respond402 = (error, extra = {}) => {
    const body = { ...challengeBody(error), ...extra };
    return { status: 402, headers: { 'content-type': 'application/json', 'PAYMENT-REQUIRED': encodePaymentRequired(body) }, body };
  };
  const respond = (status, body, headers = {}) => ({ status, headers: { 'content-type': 'application/json', ...headers }, body });

  async function process(h, operation) {
    const t = now();
    if (paused) return respond(503, { error: 'paused', message: 'the ask rail is paused by its owner' });
    const raw = h['payment-signature'] || h['x-payment'];
    if (!raw) return respond402('PAYMENT-SIGNATURE header is required');
    let payload;
    try { payload = JSON.parse(fromBase64(raw)); } catch { return respond(400, { error: 'bad_payment_header', message: 'the payment header is not base64 JSON' }); }
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return respond(400, { error: 'bad_payment_header', message: 'the payment header is not an object' });
    // 1 · which of OUR options does it claim? (the client's own claims are never trusted; requirements are rebuilt from accepts[])
    const claimedNet = payload.x402Version === 1 ? aliases[payload.network] : payload.accepted && payload.accepted.network;
    const claimedAsset = payload.x402Version === 2 && payload.accepted ? String(payload.accepted.asset || '').toLowerCase() : null;
    const candidates = accepts.filter((a) => a.network === claimedNet && (!claimedAsset || a.asset.toLowerCase() === claimedAsset));
    if (candidates.length === 0) return respond402('invalid_network');
    const accept = candidates[0];
    const frow = facilitatorRowOf(accept);
    const version = payload.x402Version === 1 ? 1 : 2;
    if (version === 1 && !aliasOf[accept.network]) return respond402('invalid_x402_version');
    const wireReq = toWireRequirements(accept, { version, v1Network: aliasOf[accept.network] });
    const n = normalizePayment(payload, wireReq, { aliases });
    if (!n.ok) return respond402(n.reason);
    // defence in depth: whatever the facilitator says, a payment that is not EXACTLY our price to OUR recipient is refused here
    if (n.authorization.value !== BigInt(accept.amount)) return respond402('invalid_exact_evm_payload_authorization_value');
    if (n.authorization.to.toLowerCase() !== accept.payTo.toLowerCase()) return respond402('invalid_exact_evm_payload_recipient_mismatch');
    // 2 · idempotency (same key + same request ⇒ the SAME receipt, never a second settlement)
    const key = idempotencyKey(n);
    const fp = bytesToHex(keccak256(utf8(canonicalJson({ network: n.network, asset: n.asset.toLowerCase(), amount: n.amount.toString(), payTo: n.payTo.toLowerCase(), payer: n.authorization.from.toLowerCase(), nonce: n.authorization.nonce, resource: resource.url, operation: operation || '' }))));
    const prior = done.get(key);
    if (prior && t - prior.at > receiptTtlMs) done.delete(key);
    const kept = done.get(key);
    if (kept) return kept.fp === fp ? { ...kept.response, idempotent: true } : respond(409, { error: 'payment_id_conflict', message: 'this payment id was used for a different request' });
    const pending = inflight.get(key);
    if (pending) return pending.fp === fp ? { ...(await pending.promise), idempotent: true } : respond(409, { error: 'payment_id_conflict', message: 'this payment id is in use for a different request' });
    const nk = nonceKey(n);
    if (nonces.has(nk) && nonces.get(nk) !== key) return respond(409, { error: 'nonce_replay', message: 'this authorization was already used under another payment id' });
    // 3 · run it (single flight per key)
    const promise = settleOnce({ n, accept, wireReq, payload, frow, key, fp, nk, version, t });
    inflight.set(key, { fp, promise });
    try { return await promise; } finally { inflight.delete(key); }
  }

  async function settleOnce({ n, accept, wireReq, payload, frow, key, fp, nk, version, t }) {
    const w = windowFor(t);
    const tok = tokenOf(accept);
    const micro = (n.amount * MICRO) / 10n ** BigInt(tok.decimals);
    const payerKey = n.authorization.from.toLowerCase();
    const pp = w.byPayer.get(payerKey) || { micro: 0n, count: 0 };
    const retryAfter = Math.max(1, Math.ceil((w.start + cfg.windowMs - t) / 1000));
    const capHit = (cap) => respond(429, { error: 'cap_exceeded', cap, retry_after_s: retryAfter }, { 'retry-after': String(retryAfter) });
    if (w.totalMicro + micro > caps.total) return capHit('window_total_usd');
    if (w.count + 1 > cfg.maxPaymentsTotal) return capHit('window_total_payments');
    if (pp.micro + micro > caps.payer) return capHit('payer_usd');
    if (pp.count + 1 > cfg.maxPaymentsPerPayer) return capHit('payer_payments');
    // reserve the cap BEFORE any await so concurrent payments cannot jointly exceed it; release on every failure path
    w.totalMicro += micro; w.count += 1; w.byPayer.set(payerKey, { micro: pp.micro + micro, count: pp.count + 1 });
    nonces.set(nk, key);
    const release = () => { const cur = w.byPayer.get(payerKey) || { micro, count: 1 }; w.totalMicro -= micro; w.count -= 1; w.byPayer.set(payerKey, { micro: cur.micro - micro, count: cur.count - 1 }); nonces.delete(nk); };
    let s;
    try {
      const v = await facilitator.verify(payload, wireReq);
      if (!v || v.isValid !== true) { release(); return respond402(String((v && v.invalidReason) || 'verification_failed')); }
      s = await facilitator.settle(payload, wireReq);
    } catch (e) {
      release();
      return respond(503, { error: e instanceof LiveSettlementDisabled ? 'live_settlement_disabled' : 'facilitator_unavailable', message: 'the payment could not be verified or settled; nothing was charged' });
    }
    if (!s || s.success !== true || typeof s.transaction !== 'string' || !s.transaction) { release(); return respond402(String((s && s.errorReason) || 'settlement_failed')); }
    const core = {
      payment_id: n.paymentId || null, network: n.network, asset: n.asset, amount_atomic: n.amount.toString(), amount_usd_micro: micro.toString(),
      payer: n.authorization.from, pay_to: n.payTo, tx: s.transaction, settled_at: new Date(t).toISOString(), resource: resource.url,
      facilitator: frow ? frow.name : 'injected', mock: facilitator.isMock === true,
    };
    const receipt = { ...core, receipt_hash: bytesToHex(keccak256(utf8(canonicalJson(core)))), delivered: true };
    try { await onPaid({ ...receipt }); } catch { receipt.delivered = false; }
    const settlement = { success: true, transaction: s.transaction, network: s.network || accept.network, payer: receipt.payer };
    const response = respond(200, { paid: true, receipt }, version === 1 ? { 'X-PAYMENT-RESPONSE': toBase64(JSON.stringify(settlement)) } : { 'PAYMENT-RESPONSE': toBase64(JSON.stringify(settlement)) });
    done.set(key, { fp, response, at: t });
    log.push(receipt);
    return response;
  }

  return {
    isAskRail: true,
    accepts: () => accepts.map((a) => ({ ...a })),
    challenge: () => respond402('PAYMENT-SIGNATURE header is required'),
    /** req = { headers, operation? } — `operation` is a hash/identifier of the question the payment is for (bound into the idempotency fingerprint) */
    pay: (req = {}) => process(lowerHeaders(req.headers), req.operation),
    receipts: () => log.map((r) => ({ ...r })),
    stats: () => ({ window_start: new Date(win.start < 0 ? 0 : win.start).toISOString(), total_usd_micro: win.totalMicro.toString(), payments: win.count, payers: win.byPayer.size, paused }),
    pause() { paused = true; },
    resume() { paused = false; },
  };
}
