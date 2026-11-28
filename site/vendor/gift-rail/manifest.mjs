// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// Machine-readable outputs generated from (registry × the OWNER'S verified recipients):
//   x402-bless.json                 accepts[] for every network with status ≥ listed AND a facilitator
//   .well-known/ohana.json → rails  { x402:[caip2…], direct:[caip2…], hand:[caip2…] }
//   the 402 body of the ask rail    same accepts[], priced per question
// L21 "forks pay themselves": the recipient comes ONLY from `recipients` (resolveRecipients(verifyOwnerManifest(...))).
// There is no default wallet, no fallback and no environment lookup here; without a verified owner the generators THROW.
import { chainsWhere, isEvmish, statusRank, verifiedTokens } from './registry.mjs';
import { payableAddress, proposedAddress } from './wallets.mjs';
import { usdToAtomic } from './amounts.mjs';
import { toBase64 } from './bytes.mjs';

export const X402_VERSION = 2;
export const DEFAULT_TIMEOUT_S = 300;

export class NoVerifiedRecipient extends Error {
  constructor(message = 'no owner-signed recipient: the wallet manifest is missing or failed verification — nothing is generated (L21)') { super(message); this.name = 'NoVerifiedRecipient'; }
}

function requireRecipients(recipients) {
  if (!recipients || recipients.verified !== true || !recipients.evm || !recipients.evm.address) throw new NoVerifiedRecipient();
  return recipients;
}

/** the routes a registry ROW offers, independent of any owner. (A route needs the owner's signed address to be used.) */
export function rowRoutes(row) {
  const out = { x402: [], direct: [], native: false };
  if (!isEvmish(row)) return out;
  const tokens = verifiedTokens(row);
  for (const f of row.facilitators) {
    if (!f.schemes.includes('exact')) continue;
    for (const t of tokens) if (t.methods.includes('eip3009') && t.eip712) out.x402.push({ token: t, facilitator: f, tested: Boolean(f.settled_live) });
  }
  if (statusRank(row.status) >= statusRank('verified-direct')) for (const t of tokens) if (t.methods.includes('erc20')) out.direct.push(t);
  out.native = Boolean(row.native && row.native.gift && statusRank(row.status) >= statusRank('listed'));
  return out;
}

const byStatusThenName = (a, b) => statusRank(b.status) - statusRank(a.status) || a.name.localeCompare(b.name) || a.caip2.localeCompare(b.caip2);

/**
 * accepts[] entries (x402 v2 field names + the v1 `maxAmountRequired` alias, so older agents still read them).
 * Only rows with a payable (owner-signed) recipient, status ≥ listed and a facilitator contribute.
 */
export function buildAccepts(registry, recipients, { amountUsd = '0.01', resource = {}, includeTestnets = false, facilitators = {} } = {}) {
  requireRecipients(recipients);
  const entries = [];
  const rows = chainsWhere(registry, { minStatus: 'listed', testnets: includeTestnets ? 'include' : 'exclude' }).sort(byStatusThenName);
  for (const row of rows) {
    const payTo = payableAddress(recipients, row.family);
    if (!payTo) continue;                         // unsigned/proposed recipient ⇒ hand rail only, never an accepts[] entry
    const routes = rowRoutes(row);
    const overrides = facilitators[row.caip2];
    const combos = overrides
      ? verifiedTokens(row).filter((t) => t.methods.includes('eip3009') && t.eip712).flatMap((t) => overrides.map((f) => ({ token: t, facilitator: { name: f.name, url: f.url }, tested: false })))
      : routes.x402;
    for (const { token, facilitator, tested } of combos) {
      const atomic = usdToAtomic(amountUsd, token.decimals).toString();
      entries.push({
        scheme: 'exact',
        network: row.caip2,
        amount: atomic,
        maxAmountRequired: atomic,
        asset: token.address,
        payTo,
        maxTimeoutSeconds: DEFAULT_TIMEOUT_S,
        extra: { name: token.eip712.name, version: token.eip712.version },
        resource: resource.url,
        description: resource.description,
        mimeType: resource.mimeType || 'application/json',
        facilitator: facilitator.url,
        status: row.status,
        tested,
        label: `${row.name} · ${token.symbol}`,
      });
    }
  }
  return entries.map((e) => Object.fromEntries(Object.entries(e).filter(([, v]) => v !== undefined)));
}

/** the door's x402-bless.json */
export function buildX402Bless(registry, recipients, opts = {}) {
  requireRecipients(recipients);
  const accepts = buildAccepts(registry, recipients, opts);
  return {
    x402Version: X402_VERSION,
    note: opts.note || 'Gift rail. Each accepts[] entry says how sure we are: status "live" = a facilitator-verified payment completed here; anything else is protocol-level or documented, not proven by us; tested:false means a facilitator is documented but we never settled through it. Funds move wallet to wallet; nobody holds a balance.',
    accepts,
    generated_from: { registry: registry.spec, registry_generated: registry.generated, recipient_proof: 'fork-wallet/0.1 (eip191)', origin: recipients.evm.origin },
    ...(opts.blessedBy ? { blessedBy: opts.blessedBy } : {}),
  };
}

/** `.well-known/ohana.json → rails`: { x402, direct, hand } as CAIP-2 lists, plus a per-network `detail`. */
export function buildRails(registry, recipients, { includeTestnets = false, facilitators = {} } = {}) {
  requireRecipients(recipients);
  const rails = { x402: [], direct: [], hand: [], detail: {} };
  const rows = chainsWhere(registry, { minStatus: 'hand', testnets: includeTestnets ? 'include' : 'exclude' }).sort(byStatusThenName);
  for (const row of rows) {
    const payTo = payableAddress(recipients, row.family);
    const proposed = proposedAddress(recipients, row.family);
    const routes = rowRoutes(row);
    const hasX402 = Boolean(payTo) && (facilitators[row.caip2] ? verifiedTokens(row).some((t) => t.methods.includes('eip3009') && t.eip712) : routes.x402.length > 0);
    const hasDirect = Boolean(payTo) && (routes.direct.length > 0 || routes.native);
    const detail = { status: row.status, routes: [] };
    if (hasX402) { rails.x402.push(row.caip2); detail.routes.push('x402'); }
    if (hasDirect) {
      rails.direct.push(row.caip2);
      for (const t of routes.direct) detail.routes.push(`direct:${t.symbol}`);
      if (routes.native) detail.routes.push(`native:${row.native.symbol}`);
    }
    if (!hasX402 && !hasDirect && proposed) { rails.hand.push(row.caip2); detail.routes.push('hand'); detail.recipient = 'operator-proposed (not owner-signed)'; }
    if (detail.routes.length) rails.detail[row.caip2] = detail;
  }
  return rails;
}

/** the 402 response body of the ask rail (bell-0.1 §6): same accepts[], priced per question. */
export function build402Body(registry, recipients, { priceUsd, resource, includeTestnets = false, facilitators = {}, error = 'PAYMENT-SIGNATURE header is required', paymentIdRequired = false } = {}) {
  requireRecipients(recipients);
  if (priceUsd === undefined) throw new TypeError('build402Body: priceUsd is required (price per question)');
  if (!resource || !resource.url) throw new TypeError('build402Body: resource.url is required');
  const accepts = buildAccepts(registry, recipients, { amountUsd: priceUsd, resource, includeTestnets, facilitators });
  return {
    x402Version: X402_VERSION,
    error,
    resource: { url: resource.url, description: resource.description || 'a paid question', mimeType: resource.mimeType || 'application/json' },
    accepts,
    extensions: { 'payment-identifier': { info: { required: Boolean(paymentIdRequired) }, schema: { type: 'object', properties: { id: { type: 'string', minLength: 16, maxLength: 128, pattern: '^[a-zA-Z0-9_-]+$' } } } } },
  };
}

/** value of the PAYMENT-REQUIRED header */
export const encodePaymentRequired = (body) => toBase64(JSON.stringify(body));

/**
 * Conformance helper: is every accepts[] entry backed by the registry? Returns a list of violations (empty ⇒ ⊆ registry).
 * An entry must name a registry network, a VERIFIED eip3009 token of that network with the same EIP-712 domain, and — unless an
 * explicit override is given — one of that row's own facilitators; and must not claim a status higher than the row's.
 */
export function acceptsViolations(accepts, registry, { facilitators = {} } = {}) {
  const bad = [];
  for (const [i, a] of accepts.entries()) {
    const row = registry.chains.find((c) => c.caip2 === a.network);
    const at = `accepts[${i}]`;
    if (!row) { bad.push(`${at}: network ${a.network} is not in the registry`); continue; }
    const tok = verifiedTokens(row).find((t) => t.address.toLowerCase() === String(a.asset).toLowerCase());
    if (!tok) { bad.push(`${at}: asset ${a.asset} is not a verified token of ${row.caip2}`); continue; }
    if (!tok.methods.includes('eip3009') || !tok.eip712) bad.push(`${at}: token ${tok.symbol} is not an EIP-3009 token — x402 exact cannot use it`);
    else if (!a.extra || a.extra.name !== tok.eip712.name || a.extra.version !== tok.eip712.version) bad.push(`${at}: extra {name,version} differs from the registry's EIP-712 domain`);
    const allowedUrls = (facilitators[row.caip2] || row.facilitators).map((f) => f.url);
    if (!allowedUrls.includes(a.facilitator)) bad.push(`${at}: facilitator ${a.facilitator} is not one of ${row.caip2}'s`);
    if (a.status !== row.status) bad.push(`${at}: status ${a.status} differs from the registry's ${row.status}`);
    if (statusRank(a.status) < statusRank('listed')) bad.push(`${at}: status below listed cannot appear in accepts[]`);
  }
  return bad;
}
