// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// The ask rail (spec/bell-0.1.md §6): "agents that pay". A hub asks THIS object three things:
//   requirements(resourceUrl, error?)  → the 402 body + PAYMENT-REQUIRED header value (accepts[] come from the door's own config)
//   authorize({paymentHeader, question, agent, resourceUrl, ip?, precheck?})  → decide: refuse (status+body) | replay | accepted {paid, commit, abandon}
//   commit(session, seq) / abandon()  → the hub enqueued the paid line / could not
// ORDER OF THINGS (PAʻA HUB-1, contract X): cheap local checks → facilitator /verify → facilitator /settle → the hub ENQUEUES the paid line.
// A line exists only for a payment that has SETTLED; `paid.settled` says so on the line. A hub that cannot settle (verify-only, the default)
// delivers nothing — it answers 402 "payment not settled" and does not even ask the facilitator (HUB-9). Idempotency is keyed on the
// AUTHORIZATION (network|asset|from|nonce, lower-cased), never on the bytes of the payload, and is held until the authorization expires.
// The facilitator is INJECTED ({verify(), settle?()}, x402 shapes). There is no URL here and no fetch: this module cannot reach a network.
// The hub holds no funds and never settles on its own authority; live settlement is a separate, explicit, off-by-default switch.
//
// Interface note: when packages/gift-rail's ask402.mjs lands, an adapter exposing these methods can replace this module in hub-local
// (see test/ask-gift-rail.integration.test.mjs): gift-rail's pay() verifies AND settles before it answers, so the order above already holds.
import { b64json, clean, cut, makeRoom, sha256hex, toB64 } from './util.mjs';

const num = (v, d, lo, hi) => { const n = Number(v); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; };
const MAX_RECEIPTS = 10000; // unexpired receipts held; a rail that is full refuses new payments (429) — it never forgets one that could still be replayed
const MAX_IP_KEYS = 5000; // address prefixes tracked for the verify limit
const HEX_ADDR = /^0x[0-9a-fA-F]{40}$/, HEX32 = /^0x[0-9a-fA-F]{64}$/, HEX_SIG = /^0x[0-9a-fA-F]{130}$/, UINT = /^(0|[1-9][0-9]{0,77})$/;

/**
 * The CHEAP checks a payment must pass before the facilitator is asked anything (PAʻA HUB-3): shapes, payee, price, window. Everything here the
 * hub knows from its own configuration and the payload alone, so a junk header costs one regex and never a /verify call. → an error text or null.
 * What only the chain knows (signature validity, balance, whether the nonce is spent) stays the facilitator's call.
 */
function localCheck(pay, reqs, t) {
  const sig = pay.payload.signature, au = pay.payload.authorization;
  if (!au || typeof au !== 'object' || Array.isArray(au)) return 'the authorization is missing';
  if (typeof sig !== 'string' || !HEX_SIG.test(sig)) return 'the signature is not 65 bytes of hex';
  if (typeof au.from !== 'string' || !HEX_ADDR.test(au.from) || typeof au.to !== 'string' || !HEX_ADDR.test(au.to)) return 'the payer or payee is not an address';
  for (const k of ['value', 'validAfter', 'validBefore']) if (typeof au[k] !== 'string' || !UINT.test(au[k])) return k + ' is not a number';
  if (typeof au.nonce !== 'string' || !HEX32.test(au.nonce)) return 'the nonce is not 32 bytes of hex';
  if (au.to.toLowerCase() !== reqs.payTo.toLowerCase()) return 'wrong recipient';
  if (BigInt(au.value) < BigInt(reqs.amount)) return 'amount too low';
  const vb = Number(au.validBefore) * 1000;
  if (!(vb > t)) return 'authorization expired';
  if (!(vb <= t + (reqs.maxTimeoutSeconds + 60) * 1000)) return 'authorization valid for too long'; // also bounds how long a receipt must be remembered
  return null;
}

/** Keep only well-formed accepts[] entries (strings only, digits for the amount). No entry ⇒ the rail is off. */
export function validateAccepts(list) {
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const e of list.slice(0, 16)) {
    if (!e || typeof e !== 'object') continue;
    const amount = String(e.amount ?? e.maxAmountRequired ?? '');
    if (typeof e.scheme !== 'string' || typeof e.network !== 'string' || typeof e.payTo !== 'string' || typeof e.asset !== 'string' || !/^[0-9]{1,40}$/.test(amount)) continue;
    const x = { scheme: cut(e.scheme, 16), network: cut(e.network, 64), amount, asset: cut(e.asset, 128), payTo: cut(e.payTo, 128), maxTimeoutSeconds: num(e.maxTimeoutSeconds, 60, 5, 600) };
    if (e.extra && typeof e.extra === 'object' && JSON.stringify(e.extra).length <= 1024) x.extra = e.extra;
    out.push(x);
  }
  return out;
}

export function createAskRail({ accepts, facilitator = null, perHour = 60, settle = false, description = "One question for this door's agent", now = () => Date.now(), maxVerifyPerMin = 60, maxVerifyPerIpPerMin = 10 } = {}) {
  const list = validateAccepts(accepts);
  const canSettle = !!settle && !!facilitator && typeof facilitator.settle === 'function';
  const receipts = new Map(); // receipt_hash (= sha256 of network|asset|from|nonce) → {ts, until, qh, session, seq, state: 'settled' | 'delivered'}
  const inflight = new Set(); // authorizations being verified/settled/enqueued right now: a concurrent twin must not buy a second line
  let tries = []; // verify attempts of the whole hub (last minute)
  const ipTries = new Map(); // address prefix → verify attempts (last minute)
  let lastPrune = 0;
  const counters = { verify: 0, settle: 0 };

  const requirements = (resourceUrl, error) => {
    const body = { x402Version: 2, error: error || 'PAYMENT-SIGNATURE header is required', resource: { url: resourceUrl, description, mimeType: 'application/json' }, accepts: list };
    return { body, header: toB64(body) };
  };
  const refuse402 = (resourceUrl, error, extra) => { const r = requirements(resourceUrl, error); return { ok: false, status: 402, body: { ...r.body, ...(extra || {}) }, header: r.header }; };
  const prune = (t) => {
    if (t - lastPrune < 1000) return;
    lastPrune = t;
    for (const [k, v] of receipts) if (v.until < t) receipts.delete(k);
  };

  async function authorize({ paymentHeader, question, agent = null, resourceUrl, ip = '', precheck = null }) {
    if (!list.length) return { ok: false, status: 404, body: { error: 'the ask rail is not enabled on this hub' } };
    if (!paymentHeader) return refuse402(resourceUrl);
    if (String(paymentHeader).length > 8192) return { ok: false, status: 400, body: { error: 'payment header too large' } };
    const pay = b64json(paymentHeader);
    if (!pay || typeof pay.payload !== 'object' || pay.payload === null) return { ok: false, status: 400, body: { error: 'invalid payment header' } };
    // HUB-8: the hub's requirements are x402 v2, so only a v2 payment can answer them — a "v1" claim is refused by name, never translated
    if (pay.x402Version !== undefined && Number(pay.x402Version) !== 2) return refuse402(resourceUrl, 'unsupported x402 version: this hub speaks v2');
    const scheme = String(pay.accepted?.scheme ?? pay.scheme ?? '');
    const network = String(pay.accepted?.network ?? pay.network ?? '');
    // HUB-8: match on scheme + network + ASSET (+ payTo when the payer names it), so two tokens on one network can both be offered
    const named = pay.accepted && typeof pay.accepted === 'object' ? pay.accepted : {};
    const same = list.filter((x) => x.scheme === scheme && x.network === network);
    let reqs = null;
    if (typeof named.asset === 'string' && named.asset) reqs = same.find((x) => x.asset.toLowerCase() === named.asset.toLowerCase() && (typeof named.payTo !== 'string' || x.payTo.toLowerCase() === named.payTo.toLowerCase())) || null;
    else if (same.length === 1) reqs = same[0];
    else if (same.length > 1) return refuse402(resourceUrl, 'name the asset you are paying in (accepted.asset): this door takes more than one on that network');
    if (!reqs) return refuse402(resourceUrl, 'no accepted payment method matches this payment');
    if (!facilitator || typeof facilitator.verify !== 'function') return { ok: false, status: 503, body: { error: 'no facilitator is configured on this hub' } };
    // HUB-9: a hub that cannot settle must not deliver a "paid" answer. It does not even ask the facilitator.
    if (!canSettle) return refuse402(resourceUrl, 'payment not settled: this hub verifies payments but does not settle them, so it cannot deliver a paid answer', { settled: false });
    const t = now();
    const bad = localCheck(pay, reqs, t); // HUB-3: junk dies here — not counted, no facilitator call
    if (bad) return refuse402(resourceUrl, 'payment not valid: ' + bad);
    const au = pay.payload.authorization;
    prune(t);
    // HUB-1: the unit of idempotency is the AUTHORIZATION (what the chain can spend once), not the bytes it was sent in
    const receipt_hash = sha256hex([reqs.network, reqs.asset, au.from, au.nonce].join('|').toLowerCase());
    const qh = sha256hex(question + '\n' + (agent || '')).slice(0, 16);
    const prior = receipts.get(receipt_hash);
    if (prior) {
      if (prior.qh !== qh) return { ok: false, status: 409, body: { error: 'this payment was already used for another question' } };
      if (prior.state === 'delivered') return { ok: true, replay: true, body: { ok: true, duplicate: true, session: prior.session, seq: prior.seq, pending: true, poll: { session: prior.session, after: prior.seq - 1 }, payment: { receipt_hash, network, amount: reqs.amount, settled: true } } };
    }
    if (inflight.has(receipt_hash)) return { ok: false, status: 409, body: { error: 'this payment is already being processed' } };
    if (!prior) {
      let lastHour = 0;
      for (const r of receipts.values()) if (t - r.ts < 3600000) lastHour++;
      if (lastHour >= perHour || receipts.size >= MAX_RECEIPTS) return { ok: false, status: 429, body: { error: 'the ask rail is busy — try again later' } };
    }
    inflight.add(receipt_hash); // single flight, held until the hub has enqueued (commit) or could not (abandon)
    let keep = false;
    try {
      if (precheck) precheck(); // the hub's own refusals (rate) come BEFORE any money moves
      if (!prior) {
        // verify attempts: per address prefix FIRST, then hub-wide; only attempts that passed every cheap check above are counted (HUB-3)
        const k = ip || 'unknown';
        makeRoom(ipTries, MAX_IP_KEYS, t, 60000);
        const mine = (ipTries.get(k) || []).filter((x) => t - x < 60000);
        if (mine.length >= maxVerifyPerIpPerMin) { ipTries.set(k, mine); return { ok: false, status: 429, body: { error: 'too many payment attempts from this address — try again in a minute' } }; }
        tries = tries.filter((x) => t - x < 60000);
        if (tries.length >= maxVerifyPerMin) return { ok: false, status: 429, body: { error: 'too many payment attempts — try again in a minute' } };
        mine.push(t); ipTries.set(k, mine); tries.push(t);
        const wire = { x402Version: 2, paymentPayload: pay, paymentRequirements: reqs };
        let ver;
        try { counters.verify++; ver = await facilitator.verify(wire); }
        catch { return { ok: false, status: 503, body: { error: 'the facilitator could not be reached' } }; }
        if (!ver || ver.isValid !== true) return refuse402(resourceUrl, 'payment not valid: ' + clean(ver?.invalidReason || 'unknown reason', 80));
        let st;
        try { counters.settle++; st = await facilitator.settle(wire); }
        catch { return { ok: false, status: 503, body: { error: 'the facilitator could not be reached to settle — nothing was delivered' } }; }
        if (!st || st.success !== true) return refuse402(resourceUrl, 'payment could not be settled: ' + clean(st?.errorReason || 'unknown reason', 80));
        // settled: from here on the money has moved, so the receipt is kept even if the hub then fails to enqueue (the retry delivers, free of charge)
        receipts.set(receipt_hash, { ts: t, until: Math.max(Number(au.validBefore) * 1000 + 60000, t + 3600000), qh, session: null, seq: 0, state: 'settled' });
      }
      keep = true;
    } finally { if (!keep) inflight.delete(receipt_hash); }
    const paid = { rail: 'x402', network, amount: reqs.amount, receipt_hash, settled: true };
    return {
      ok: true,
      paid,
      requirement: reqs,
      /** the hub enqueued the paid line */
      commit(session, seq) {
        const r = receipts.get(receipt_hash);
        if (r) { r.session = session; r.seq = seq; r.state = 'delivered'; }
        inflight.delete(receipt_hash);
      },
      /** the hub could not enqueue (after the money moved): the receipt stays, a retry of the same payment + question is delivered without charging again */
      abandon() { inflight.delete(receipt_hash); },
    };
  }

  return {
    enabled: list.length > 0,
    accepts: list,
    settleEnabled: canSettle,
    counters,
    requirements,
    authorize,
    snapshot: () => [...receipts.entries()],
    restore(entries) {
      for (const [k, v] of entries || []) {
        if (typeof k !== 'string' || !/^[0-9a-f]{64}$/.test(k) || !v || typeof v !== 'object') continue;
        const ts = Number(v.ts) || 0;
        receipts.set(k, { ts, until: Number(v.until) || ts + 3600000, qh: String(v.qh ?? ''), session: v.session ?? null, seq: Number(v.seq) || 0, state: v.state === 'settled' ? 'settled' : 'delivered' });
      }
    },
  };
}
