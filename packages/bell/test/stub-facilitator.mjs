// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// A local STUB facilitator with the x402 facilitator interface ({verify, settle}) — used until/besides packages/gift-rail's mock-facilitator.
// It models a REAL one honestly (PAʻA's HUB-1 repro): verify = recipient, amount, network, expiry, signature (hex is case-insensitive, as for any
// EVM signature), "nonce not used yet", balance; settle = consume the nonce ONCE and move the (mock) balance. Fail-closed: every unknown shape
// is invalid. It counts every call and has NO network access: it is plain JS, and every address and key here is synthetic.
import { createHash } from 'node:crypto';
import { toB64 } from '../src/util.mjs';

export const TEST_PAYTO = '0x' + '11'.repeat(20); // an obviously synthetic address, never a real wallet
export const TEST_ASSET = '0x' + '22'.repeat(20);
export const TEST_ASSET_2 = '0x' + '33'.repeat(20); // a second token on the same network
export const TEST_NETWORK = 'eip155:8453';
const FROM = '0x' + 'aa'.repeat(20);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** The accepts[] a hub is configured with in tests (price: 50000 base units; a payment's validity window may be ≤ maxTimeoutSeconds + 60). */
export const testAccepts = (over = {}) => [{ scheme: 'exact', network: TEST_NETWORK, amount: '50000', asset: TEST_ASSET, payTo: TEST_PAYTO, maxTimeoutSeconds: 60, ...over }];

/** the deterministic "signature" of an authorization: 65 bytes of hex (130 chars), a function of what it authorizes */
export const sigFor = (a) => '0x' + createHash('sha256').update(`${a.from}|${a.to}|${a.value}|${a.nonce}`.toLowerCase()).digest('hex').repeat(3).slice(0, 130);

/** the on-chain replay unit of an EIP-3009 authorization — what the hub keys idempotency on — and the receipt hash derived from it */
export const nonceKeyOf = (pay, { network = TEST_NETWORK, asset = TEST_ASSET } = {}) => [network, asset, pay.authorization.from, pay.authorization.nonce].join('|').toLowerCase();
export const receiptHashOf = (pay, opts) => createHash('sha256').update(nonceKeyOf(pay, opts)).digest('hex');

export function createStubFacilitator({ now = () => Date.now(), zeroBalance = new Set(), balance = null, latencyMs = 0, settleFails = false } = {}) {
  const calls = { verify: 0, settle: 0, settled: 0, versions: [] };
  const faults = { settleFails, verifyThrows: false, settleThrows: false };
  const used = new Set(); // from|nonce, consumed by settle
  let bal = balance === null ? null : BigInt(balance);
  const seen = []; // every requirements object a verify/settle was asked about (HUB-8: what did the facilitator actually receive?)
  return {
    calls, seen, zeroBalance, used, faults,
    async verify({ x402Version, paymentPayload, paymentRequirements: req }) {
      calls.verify++; calls.versions.push(x402Version); seen.push(req);
      if (latencyMs) await sleep(latencyMs);
      if (faults.verifyThrows) throw new Error('facilitator unreachable (mock)');
      const p = paymentPayload?.payload, a = p?.authorization;
      if (!req || !p || !a) return { isValid: false, invalidReason: 'malformed payload' };
      if ((paymentPayload.accepted?.network ?? paymentPayload.network) !== req.network) return { isValid: false, invalidReason: 'wrong network' };
      if (String(a.to).toLowerCase() !== String(req.payTo).toLowerCase()) return { isValid: false, invalidReason: 'wrong recipient' };
      if (!/^[0-9]+$/.test(String(a.value)) || BigInt(a.value) < BigInt(req.amount)) return { isValid: false, invalidReason: 'amount too low' };
      if (Number(a.validBefore) * 1000 < now()) return { isValid: false, invalidReason: 'authorization expired' };
      if (String(p.signature).toLowerCase() !== sigFor(a)) return { isValid: false, invalidReason: 'bad signature' };
      if (used.has((a.from + '|' + a.nonce).toLowerCase())) return { isValid: false, invalidReason: 'nonce already used' };
      if (zeroBalance.has(a.from)) return { isValid: false, invalidReason: 'insufficient balance' };
      if (bal !== null && bal < BigInt(a.value)) return { isValid: false, invalidReason: 'insufficient balance' };
      return { isValid: true, payer: a.from };
    },
    async settle({ x402Version, paymentPayload, paymentRequirements: req }) {
      calls.settle++; calls.versions.push(x402Version); seen.push(req);
      if (latencyMs) await sleep(latencyMs);
      if (faults.settleThrows) throw new Error('facilitator unreachable (mock)');
      const a = paymentPayload?.payload?.authorization;
      if (!a || !a.nonce) return { success: false, errorReason: 'missing nonce' };
      const k = (a.from + '|' + a.nonce).toLowerCase();
      if (faults.settleFails) return { success: false, errorReason: 'settlement failed' };
      if (used.has(k)) return { success: false, errorReason: 'nonce already used' };
      if (bal !== null && bal < BigInt(a.value)) return { success: false, errorReason: 'insufficient balance' };
      if (bal !== null) bal -= BigInt(a.value);
      used.add(k);
      calls.settled++;
      return { success: true, transaction: 'mock-tx-' + String(a.nonce).slice(2, 10), network: paymentPayload.accepted?.network ?? paymentPayload.network };
    },
  };
}

let counter = 0;
/**
 * Build a payment the way an x402 v2 client would: a signed EIP-3009 authorization wrapped for PAYMENT-SIGNATURE (synthetic: it signs nothing).
 * `variant` re-encodes the SAME authorization three ways that change the payload's bytes but not what it authorizes (PAʻA HUB-1):
 *   1 = the signature in upper-case hex · 2 = an extra payload field · 3 = an extra authorization field.
 * `header` is the chosen variant (default 0 = plain); `reencode(v)` returns another header for the same authorization.
 */
export function makePayment({ network = TEST_NETWORK, asset, amount = '50000', payTo = TEST_PAYTO, from = FROM, nonce, validBefore, validAfter = '0', version = 2, variant = 0 } = {}) {
  counter++;
  const n = nonce || '0x' + (String(counter).padStart(8, '0') + Math.random().toString(16).slice(2).padEnd(56, '0')).slice(0, 64);
  const authorization = { from, to: payTo, value: String(amount), validAfter: String(validAfter), validBefore: String(validBefore ?? Math.floor(Date.now() / 1000) + 60), nonce: n };
  const signature = sigFor(authorization);
  const encode = (v) => {
    const payload = { signature: v === 1 ? '0x' + signature.slice(2).toUpperCase() : signature, authorization: { ...authorization } };
    if (v === 2) payload.note = 'padding';
    if (v === 3) payload.authorization.extra = 1;
    const accepted = { scheme: 'exact', network };
    if (asset) accepted.asset = asset;
    return toB64({ ...(version === null ? {} : { x402Version: version }), accepted, payload });
  };
  return { header: encode(variant), nonce: n, signature, authorization, reencode: encode };
}

/** The same stub, shaped as a Cloudflare service binding (what the Worker template calls through env.FACILITATOR). */
export function asServiceBinding(f) {
  return {
    async fetch(url, init) {
      const path = new URL(url).pathname;
      const body = JSON.parse(init.body);
      const fn = path === '/verify' ? f.verify : path === '/settle' ? f.settle : null;
      if (!fn) return new Response('{}', { status: 404 });
      try { return new Response(JSON.stringify(await fn(body)), { headers: { 'content-type': 'application/json' } }); }
      catch { return new Response('{}', { status: 502 }); }
    },
  };
}
