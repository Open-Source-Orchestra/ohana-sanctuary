// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
//
// A MOCK x402 facilitator for `exact` / EIP-3009 — verify + settle against an in-memory ledger. It is what hub-local, the
// demo and every test use instead of a real facilitator: NO network, NO real funds, NO key (L16 no spend by default).
// It is deliberately strict and FAILS CLOSED: any malformed or unexpected input is a refusal, never a pass, and nothing in
// here can throw out to the caller. Refusals it implements (x402-style reason strings; the mock is not normative):
//   invalid_x402_version · invalid_scheme · invalid_network (wrong chain) · invalid_exact_evm_asset_unsupported (token mismatch)
//   invalid_exact_evm_payload_authorization_value · …_recipient_mismatch · …_valid_after · …_valid_before (expired)
//   invalid_exact_evm_payload_signature · invalid_exact_evm_nonce_already_used (replay) · invalid_exact_evm_insufficient_balance
// Signatures are verified by recovering the signer from the EIP-712 digest built from the REGISTRY's token domain (never from
// anything the payer claims) with FiatToken-style strict low-s.
import { bytesToHex, utf8, concat } from './bytes.mjs';
import { keccak256 } from './keccak.mjs';
import { recoverAddress } from './secp256k1.mjs';
import { eip3009Digest } from './eip712.mjs';
import { toChecksumAddress } from './address.mjs';
import { isEvmish, verifiedTokens } from './registry.mjs';
import { normalizePayment, v1AliasMap, nonceKey } from './x402.mjs';

export const MOCK_TX_PREFIX = '0x6d6f636b'; // ASCII "mock": a mock transaction hash can never be mistaken for a real one

/** @param registry  the chain registry (defines which networks/tokens/EIP-712 domains exist) */
export function createMockFacilitator({ registry, now = () => Date.now(), skewSeconds = 6 } = {}) {
  if (!registry || !Array.isArray(registry.chains)) throw new TypeError('createMockFacilitator needs the registry');
  const aliases = v1AliasMap(registry);
  const support = new Map(); // caip2 → { row, tokens: Map(addrLc → {token, domain}) }
  for (const row of registry.chains) {
    if (!isEvmish(row)) continue;
    const tokens = new Map();
    for (const t of verifiedTokens(row)) {
      if (t.methods.includes('eip3009') && t.eip712) tokens.set(t.address.toLowerCase(), { token: t, domain: { name: t.eip712.name, version: t.eip712.version, chainId: row.chain_id, verifyingContract: t.address } });
    }
    if (tokens.size) support.set(row.caip2, { row, tokens });
  }
  const balances = new Map();   // `${caip2}:${assetLc}:${addrLc}` → bigint
  const used = new Set();       // nonceKey
  const settled = [];
  const balKey = (net, asset, who) => `${net}:${String(asset).toLowerCase()}:${String(who).toLowerCase()}`;
  let txCounter = 0;

  function check(paymentPayload, paymentRequirements) {
    const n = normalizePayment(paymentPayload, paymentRequirements, { aliases });
    if (!n.ok) return { ok: false, reason: n.reason, payer: undefined };
    const payer = n.authorization.from;
    const bad = (reason) => ({ ok: false, reason, payer });
    const sup = support.get(n.network);
    if (!sup) return bad('invalid_network');
    const tk = sup.tokens.get(n.asset.toLowerCase());
    if (!tk) return bad('invalid_exact_evm_asset_unsupported');
    if (!n.extra || n.extra.name !== tk.domain.name || n.extra.version !== tk.domain.version) return bad('invalid_exact_evm_extra_mismatch');
    const a = n.authorization;
    if (n.amount <= 0n || a.value !== n.amount) return bad('invalid_exact_evm_payload_authorization_value');
    if (a.to.toLowerCase() !== n.payTo.toLowerCase()) return bad('invalid_exact_evm_payload_recipient_mismatch');
    const nowSec = BigInt(Math.floor(now() / 1000));
    if (a.validAfter > nowSec) return bad('invalid_exact_evm_payload_authorization_valid_after');
    if (a.validBefore < nowSec + BigInt(skewSeconds)) return bad('invalid_exact_evm_payload_authorization_valid_before');
    let signer;
    try {
      const digest = eip3009Digest({ domain: tk.domain, message: { from: a.from, to: a.to, value: a.value.toString(), validAfter: a.validAfter.toString(), validBefore: a.validBefore.toString(), nonce: a.nonce } });
      signer = toChecksumAddress(recoverAddress(digest, n.signature, { strictLowS: true }));
    } catch { return bad('invalid_exact_evm_payload_signature'); }
    if (signer !== a.from) return bad('invalid_exact_evm_payload_signature');
    if (used.has(nonceKey(n))) return bad('invalid_exact_evm_nonce_already_used');
    if ((balances.get(balKey(n.network, n.asset, a.from)) ?? 0n) < n.amount) return bad('invalid_exact_evm_insufficient_balance');
    return { ok: true, n, payer };
  }

  const facilitator = {
    isMock: true,
    /** GET /supported */
    async supported() {
      const kinds = [];
      for (const [net] of support) kinds.push({ x402Version: 2, scheme: 'exact', network: net });
      for (const [alias, net] of Object.entries(aliases)) if (support.has(net)) kinds.push({ x402Version: 1, scheme: 'exact', network: alias });
      return { kinds, extensions: [], signers: {}, mock: true };
    },
    /** POST /verify → { isValid, invalidReason?, payer? }  (never throws) */
    async verify(paymentPayload, paymentRequirements) {
      try {
        const r = check(paymentPayload, paymentRequirements);
        return r.ok ? { isValid: true, payer: r.payer } : { isValid: false, invalidReason: r.reason, ...(r.payer ? { payer: r.payer } : {}) };
      } catch { return { isValid: false, invalidReason: 'invalid_payload_malformed' }; }
    },
    /** POST /settle → { success, payer, transaction, network } | { success:false, errorReason } (never throws) */
    async settle(paymentPayload, paymentRequirements) {
      try {
        const r = check(paymentPayload, paymentRequirements);
        if (!r.ok) return { success: false, errorReason: r.reason, transaction: '', network: String(paymentRequirements && paymentRequirements.network), ...(r.payer ? { payer: r.payer } : {}) };
        const { n } = r;
        used.add(nonceKey(n));
        const from = balKey(n.network, n.asset, n.authorization.from);
        const to = balKey(n.network, n.asset, n.payTo);
        balances.set(from, (balances.get(from) ?? 0n) - n.amount);
        balances.set(to, (balances.get(to) ?? 0n) + n.amount);
        txCounter++;
        const tx = bytesToHex(concat(Uint8Array.of(0x6d, 0x6f, 0x63, 0x6b), keccak256(utf8(`mock-settlement:${txCounter}:${nonceKey(n)}`)).subarray(0, 28)));
        settled.push({ tx, network: n.network, asset: n.asset, payer: n.authorization.from, payTo: n.payTo, amount: n.amount, at: now() });
        return { success: true, payer: n.authorization.from, transaction: tx, network: paymentRequirements.network, mock: true };
      } catch { return { success: false, errorReason: 'invalid_payload_malformed', transaction: '', network: '' }; }
    },
    // ---- the fake ledger (tests and demos fund payers here; there is no other way to get a balance) ----
    fund(caip2, asset, who, atomic) { balances.set(balKey(caip2, asset, who), BigInt(atomic)); },
    balanceOf(caip2, asset, who) { return balances.get(balKey(caip2, asset, who)) ?? 0n; },
    /** mark a nonce as already spent (e.g. "settled earlier") — for replay tests */
    spend(caip2, asset, from, nonce) { used.add(`${caip2}:${String(asset).toLowerCase()}:${String(from).toLowerCase()}:${String(nonce).toLowerCase()}`); },
    settlements() { return settled.map((s) => ({ ...s })); },
    isNonceUsed(caip2, asset, from, nonce) { return used.has(`${caip2}:${String(asset).toLowerCase()}:${String(from).toLowerCase()}:${String(nonce).toLowerCase()}`); },
  };
  return facilitator;
}

/**
 * A `fetch`-shaped adapter over a facilitator object: lets the browser card (or any HTTP client) talk to the mock with
 * zero network. Routes: GET {base}/supported · POST {base}/verify · POST {base}/settle. Anything else → 404.
 */
export function createFacilitatorFetch(facilitator, base) {
  const b = String(base).replace(/\/$/, '');
  const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  return async function mockFetch(url, init = {}) {
    const u = String(url);
    const method = (init.method || 'GET').toUpperCase();
    if (!u.startsWith(b + '/')) return json(404, { error: 'unknown host' });
    const path = u.slice(b.length);
    if (method === 'GET' && path === '/supported') return json(200, await facilitator.supported());
    if (method === 'POST' && (path === '/verify' || path === '/settle')) {
      let body;
      try { body = JSON.parse(init.body); } catch { return json(400, { error: 'bad json' }); }
      const out = path === '/verify' ? await facilitator.verify(body.paymentPayload, body.paymentRequirements) : await facilitator.settle(body.paymentPayload, body.paymentRequirements);
      return json(200, out);
    }
    return json(404, { error: 'not found' });
  };
}
