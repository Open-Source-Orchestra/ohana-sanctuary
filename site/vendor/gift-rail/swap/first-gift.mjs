// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// The FIRST-GIFT flag of the swap route (mainnet day, 6 Dec 2026): the smallest safe path from "tap" to "the giver's wallet signs" — pure rules only;
// the card (rail.js) does the fetching and the asking. Off unless the door owner writes `swap.firstGift` in the card's options:
//   swap: { payees: {artist, steward, even}, rpc: 'https://…',            ← as before (the owner's payees, law L21; the second quote source)
//           firstGift: { simulate: ['https://…', 'https://…'],           ← ≥ 2 public RPCs that answer eth_simulateV1 — EVERY one must pass the judge
//                        switch: '/gift/swap-switch.json',               ← the kill switch: read (no cache) before the quote AND again before the wallet
//                                                                           opens; anything but {"open": true} closes the route (a missing file = closed)
//                        chipsUsd: ['1','10','100'], defaultUsd: '10', maxUsd: '100', maxAgeS: 60 } }
// With the flag the card: sizes the gift in US dollars (chips $1 · $10 · $100 + any amount, $10 preselected — the PHONE WALLET rule: one thumb, a sane
// default), quotes exact-output then exact-input through two sources that must agree, builds the unsigned call, REHEARSES it from the giver's own
// account on Base (simulate.mjs) and shows every line the wallet will be asked BEFORE it is asked; a failed rehearsal never opens the wallet; a shown
// call older than `maxAgeS` is never sent. Wallets come only from EIP-6963 discovery (pick-wallet.mjs) — no wallet SDK, no relay, no third party.
import { isAddress } from '../address.mjs';

export const FIRST_GIFT_DEFAULTS = Object.freeze({ chipsUsd: Object.freeze(['1', '10', '100']), defaultUsd: '10', maxUsd: '100', maxAgeS: 60 });
const USD = /^(?:0|[1-9]\d{0,5})(?:\.\d{1,2})?$/;
const httpsOrigin = (u) => { try { const x = new URL(String(u)); return x.protocol === 'https:' && !x.username && !x.password ? x : null; } catch { return null; } };

/** the owner's `swap.firstGift` → { ok, cfg, problems }. Fails closed: a flag that is present but wrong turns the route OFF (never on with a guess). */
export function firstGiftConfig(raw) {
  const problems = [];
  if (raw === undefined || raw === null || raw === false) return { ok: false, off: true, cfg: null, problems: ['the first-gift flag is not set'] };
  if (typeof raw !== 'object') return { ok: false, cfg: null, problems: ['swap.firstGift must be an object'] };
  const simulate = Array.isArray(raw.simulate) ? raw.simulate.map(String) : [];
  if (simulate.length < 2) problems.push('swap.firstGift.simulate must list at least two public https RPCs');
  if (simulate.some((u) => !httpsOrigin(u))) problems.push('every simulation RPC must be a plain https URL without credentials');
  if (new Set(simulate.map((u) => (httpsOrigin(u) || {}).host)).size !== simulate.length) problems.push('the simulation RPCs must be different hosts');
  const sw = typeof raw.switch === 'string' ? raw.switch : '';
  if (!(/^\/[^/\\]/.test(sw) || httpsOrigin(sw))) problems.push('swap.firstGift.switch must be a same-site path (/…) or an https URL');
  const chipsUsd = Array.isArray(raw.chipsUsd) ? raw.chipsUsd.map(String) : [...FIRST_GIFT_DEFAULTS.chipsUsd];
  const defaultUsd = raw.defaultUsd === undefined ? FIRST_GIFT_DEFAULTS.defaultUsd : String(raw.defaultUsd);
  const maxUsd = raw.maxUsd === undefined ? FIRST_GIFT_DEFAULTS.maxUsd : String(raw.maxUsd);
  const maxAgeS = raw.maxAgeS === undefined ? FIRST_GIFT_DEFAULTS.maxAgeS : Number(raw.maxAgeS);
  if (!chipsUsd.length || chipsUsd.some((c) => !USD.test(c) || Number(c) <= 0)) problems.push('chipsUsd must be positive dollar amounts');
  if (!USD.test(maxUsd) || Number(maxUsd) <= 0) problems.push('maxUsd must be a positive dollar amount');
  if (chipsUsd.some((c) => Number(c) > Number(maxUsd))) problems.push('a chip is above maxUsd');
  if (!chipsUsd.includes(defaultUsd)) problems.push('defaultUsd must be one of the chips');
  if (!Number.isInteger(maxAgeS) || maxAgeS < 10 || maxAgeS > 300) problems.push('maxAgeS must be 10…300 seconds');
  if (problems.length) return { ok: false, cfg: null, problems };
  return { ok: true, cfg: Object.freeze({ simulate: Object.freeze(simulate), switch: sw, chipsUsd: Object.freeze(chipsUsd), defaultUsd, maxUsd, maxAgeS }), problems };
}

/** a dollar amount the visitor picked or typed → its USDC atomic units (6 decimals) or { error } — no floats touch money */
export function usdToUsdcAtomic(text, maxUsd = FIRST_GIFT_DEFAULTS.maxUsd) {
  const s = String(text || '').trim().replace(/^\$/, '');
  if (!USD.test(s)) return { error: 'amount' };
  const [i, f = ''] = s.split('.');
  const atomic = BigInt(i) * 1_000_000n + BigInt((f + '000000').slice(0, 6));
  if (atomic <= 0n) return { error: 'amount' };
  const [mi, mf = ''] = String(maxUsd).split('.');
  if (atomic > BigInt(mi) * 1_000_000n + BigInt((mf + '000000').slice(0, 6))) return { error: 'too_much' };
  return { atomic, usd: s };
}

/** the kill switch's answer → open only for exactly `{ "open": true }` (a boolean true; anything else — missing, "true", 1, an error page — is CLOSED) */
export function switchIsOpen(json) {
  return !!json && typeof json === 'object' && !Array.isArray(json) && json.open === true;
}

/** a refused rehearsal → a short reason a giver can act on (never the RPC's raw text beyond a known phrase) */
export function simRefusalReason(errOrAll) {
  const text = String((errOrAll && (errOrAll.message || (errOrAll.problems && errOrAll.problems.join(' | ')))) || errOrAll || '');
  if (/insufficient funds|insufficient balance|exceeds balance/i.test(text)) return 'your wallet does not hold enough ETH on Base for this gift';
  if (/TooLittleReceived|too little received|V3TooLittle/i.test(text)) return 'the price moved past the minimum — try again';
  if (/DeadlinePassed|deadline/i.test(text)) return 'the deadline check failed — try again';
  if (/not Base|wrong_chain/i.test(text)) return 'a source is not on Base';
  if (/timeout|network|HTTP|rpc_error/i.test(text)) return 'a public source did not answer';
  return 'the rehearsal did not match the preview';
}

/** may the shown call still be sent? (shown less than maxAgeS ago, by the card's own clock) */
export function stillFresh(shownAtMs, nowMs, maxAgeS = FIRST_GIFT_DEFAULTS.maxAgeS) {
  return Number.isFinite(shownAtMs) && Number.isFinite(nowMs) && nowMs >= shownAtMs && nowMs - shownAtMs <= maxAgeS * 1000;
}

/** the from-address of a rehearsal must be the giver's connected account */
export const rehearsalFromOk = (account) => isAddress(account);
