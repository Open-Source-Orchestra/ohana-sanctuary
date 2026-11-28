// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// x402 wire helpers for the `exact` EVM scheme (EIP-3009 transferWithAuthorization): build and parse PaymentRequirements /
// PaymentPayload in both wire versions (v2 = CAIP-2 `network` + `accepted`; v1 = legacy short network names, the shape that
// settled on Base through PayAI). Shared by the browser card, the mock facilitator and the ask rail. Pure; browser + Node.
import { isAddress, toChecksumAddress } from './address.mjs';
import { bytesToHex } from './bytes.mjs';

const HEX32 = /^0x[0-9a-fA-F]{64}$/;
const HEX_SIG = /^0x[0-9a-fA-F]{130}$/;
const UINT = /^(0|[1-9]\d{0,77})$/;
const PAYMENT_ID = /^[a-zA-Z0-9_-]{16,128}$/;
export const PAYMENT_IDENTIFIER = 'payment-identifier';

/** v1 short network name → CAIP-2, derived from the registry's facilitator entries (nothing hard-coded). */
export function v1AliasMap(registry) {
  const map = {};
  for (const row of registry.chains) for (const f of row.facilitators) if (f.v1_network) map[f.v1_network] = row.caip2;
  return map;
}

/** newest wire version a facilitator entry supports (default 2) */
export function pickVersion(facilitator) {
  const v = facilitator && facilitator.versions;
  return Array.isArray(v) && v.length ? Math.max(...v) : 2;
}

/** fresh EIP-3009 authorization (value/time fields are decimal strings, as the wire format and wallets expect). */
export function makeAuthorization({ from, to, amount, nowSec, timeoutSec = 300, nonce }) {
  if (!isAddress(from) || !isAddress(to)) throw new TypeError('makeAuthorization: from/to must be addresses');
  if (!HEX32.test(nonce)) throw new TypeError('makeAuthorization: nonce must be 32 random bytes (0x + 64 hex)');
  return {
    from: toChecksumAddress(from),
    to: toChecksumAddress(to),
    value: BigInt(amount).toString(),
    validAfter: '0',
    validBefore: String(Math.floor(nowSec) + timeoutSec),
    nonce: nonce.toLowerCase(),
  };
}

/** wire PaymentRequirements for one accepts[] entry. v1 needs the facilitator's short network name. */
export function toWireRequirements(entry, { version = 2, v1Network } = {}) {
  if (version === 1) {
    if (!v1Network) throw new TypeError('v1 requirements need the facilitator\'s v1 network name');
    return { scheme: entry.scheme, network: v1Network, maxAmountRequired: entry.amount, resource: entry.resource, description: entry.description, mimeType: entry.mimeType || 'application/json', payTo: entry.payTo, maxTimeoutSeconds: entry.maxTimeoutSeconds, asset: entry.asset, extra: entry.extra };
  }
  return { scheme: entry.scheme, network: entry.network, amount: entry.amount, asset: entry.asset, payTo: entry.payTo, maxTimeoutSeconds: entry.maxTimeoutSeconds, extra: entry.extra };
}

/** wire PaymentPayload (what goes in PAYMENT-SIGNATURE / X-PAYMENT and in the facilitator's paymentPayload). */
export function toWirePayload({ version = 2, entry, authorization, signature, v1Network, paymentId, resource }) {
  const payload = { signature, authorization };
  if (version === 1) return { x402Version: 1, scheme: 'exact', network: v1Network, payload };
  const out = { x402Version: 2, ...(resource ? { resource } : {}), accepted: toWireRequirements(entry, { version: 2 }), payload };
  if (paymentId) out.extensions = { [PAYMENT_IDENTIFIER]: { info: { id: paymentId } } };
  return out;
}

const fail = (reason) => ({ ok: false, reason });

/**
 * Parse + validate a PaymentPayload against the requirements it claims to satisfy. Strict: any malformed field is a refusal.
 * @returns {{ok:true, version, network, scheme, asset, payTo, amount, authorization, signature, paymentId}|{ok:false, reason}}
 */
export function normalizePayment(paymentPayload, paymentRequirements, { aliases = {} } = {}) {
  try {
    if (!paymentPayload || typeof paymentPayload !== 'object' || !paymentRequirements || typeof paymentRequirements !== 'object') return fail('invalid_payload_malformed');
    const version = paymentPayload.x402Version;
    if (version !== 1 && version !== 2) return fail('invalid_x402_version');
    const net = (n) => (version === 1 ? aliases[n] : n);
    let payloadNetwork;
    let payloadScheme;
    if (version === 2) {
      if (!paymentPayload.accepted || typeof paymentPayload.accepted !== 'object') return fail('invalid_payload_malformed');
      payloadNetwork = paymentPayload.accepted.network;
      payloadScheme = paymentPayload.accepted.scheme;
    } else {
      payloadNetwork = net(paymentPayload.network);
      payloadScheme = paymentPayload.scheme;
    }
    const reqNetwork = net(paymentRequirements.network);
    if (payloadScheme !== 'exact' || paymentRequirements.scheme !== 'exact') return fail('invalid_scheme');
    if (typeof payloadNetwork !== 'string' || typeof reqNetwork !== 'string' || !/^eip155:[1-9]\d*$/.test(reqNetwork)) return fail('invalid_network');
    if (payloadNetwork !== reqNetwork) return fail('invalid_network');
    const inner = paymentPayload.payload;
    if (!inner || typeof inner !== 'object' || !inner.authorization || typeof inner.authorization !== 'object') return fail('invalid_payload_malformed');
    const a = inner.authorization;
    if (!HEX_SIG.test(inner.signature || '')) return fail('invalid_exact_evm_payload_signature');
    if (!isAddress(a.from) || !isAddress(a.to)) return fail('invalid_payload_malformed');
    for (const k of ['value', 'validAfter', 'validBefore']) if (typeof a[k] !== 'string' || !UINT.test(a[k])) return fail('invalid_payload_malformed');
    if (!HEX32.test(a.nonce || '')) return fail('invalid_payload_malformed');
    const reqAmountText = version === 1 ? paymentRequirements.maxAmountRequired : paymentRequirements.amount;
    if (typeof reqAmountText !== 'string' || !UINT.test(reqAmountText)) return fail('invalid_payload_malformed');
    if (!isAddress(paymentRequirements.asset) || !isAddress(paymentRequirements.payTo)) return fail('invalid_payload_malformed');
    if (version === 2) {
      const acc = paymentPayload.accepted;
      if (String(acc.asset).toLowerCase() !== paymentRequirements.asset.toLowerCase()) return fail('invalid_exact_evm_asset_mismatch');
      if (String(acc.payTo).toLowerCase() !== paymentRequirements.payTo.toLowerCase()) return fail('invalid_exact_evm_payload_recipient_mismatch');
      if (String(acc.amount) !== reqAmountText) return fail('invalid_exact_evm_payload_authorization_value');
    }
    let paymentId = null;
    const ext = paymentPayload.extensions && paymentPayload.extensions[PAYMENT_IDENTIFIER];
    if (ext && ext.info && ext.info.id !== undefined) {
      if (typeof ext.info.id !== 'string' || !PAYMENT_ID.test(ext.info.id)) return fail('invalid_payment_identifier');
      paymentId = ext.info.id;
    }
    return {
      ok: true, version, network: reqNetwork, scheme: 'exact',
      asset: toChecksumAddress(paymentRequirements.asset), payTo: toChecksumAddress(paymentRequirements.payTo), amount: BigInt(reqAmountText),
      authorization: { from: toChecksumAddress(a.from), to: toChecksumAddress(a.to), value: BigInt(a.value), validAfter: BigInt(a.validAfter), validBefore: BigInt(a.validBefore), nonce: a.nonce.toLowerCase() },
      signature: inner.signature, extra: paymentRequirements.extra || null, paymentId,
    };
  } catch {
    return fail('invalid_payload_malformed');
  }
}

/** "idempotency key" the ask rail dedupes on: the client's payment-identifier when valid, else derived from the authorization. */
export function idempotencyKey(n) {
  return n.paymentId ? `id:${n.paymentId}` : `auth:${n.network}:${n.asset.toLowerCase()}:${n.authorization.from.toLowerCase()}:${n.authorization.nonce}`;
}

/** "nonce tuple" — the on-chain replay unit of EIP-3009 (per token, per authorizer) */
export function nonceKey(n) {
  return `${n.network}:${n.asset.toLowerCase()}:${n.authorization.from.toLowerCase()}:${n.authorization.nonce}`;
}

export { bytesToHex };
