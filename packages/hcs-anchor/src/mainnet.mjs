// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// Mainnet, prepared KEYLESS: who the operator account is (looked up on the public mirror by its EVM address or its account id), what each write will cost in HBAR
// at the network's own exchange rate, and in which order tomorrow's writes happen. Nothing here signs, pays or writes; every function is a mirror-node GET.
//
// Facts this file relies on, each read from the Hedera docs (never from memory):
//   · auto account creation — HBAR sent to an EVM address that has no account yet creates a HOLLOW account (an account number + the EVM address as alias, NO key);
//     "The payer of the transfer covers both the token transfer fee and the account creation fee."
//       https://docs.hedera.com/learn/core-concepts/accounts/auto-account-creation
//   · completing it — "Build any transaction, set the hollow account as the fee payer, and sign with the ECDSA key that corresponds to the EVM address."
//     (so our TopicCreate, paid by the hollow account and signed by its key, is the transaction that completes it)
//       https://docs.hedera.com/evm/development/accounts  ·  HIP-583 https://hips.hedera.com/hip/hip-583
//   · the alias form 0.0.<evmAddress> is accepted ONLY by TransferTransaction / AccountInfoQuery / AccountBalanceQuery — a payer must be the account NUMBER, which is
//     why the number is resolved from the mirror first. https://docs.hedera.com/learn/core-concepts/accounts/auto-account-creation
//   · account lookup — GET /api/v1/accounts/{idOrAliasOrEvmAddress} (a hollow account answers with `key: null`; an unknown address answers 404 "Not found",
//     both measured on mainnet 5 Dec 2026) https://docs.hedera.com/api-reference/accounts/get-account-by-alias-id-or-evm-address
//   · exchange rate — GET /api/v1/network/exchangerate → { current_rate: { cent_equivalent, hbar_equivalent, expiration_time }, next_rate, timestamp }
//       https://docs.hedera.com/api-reference/network/get-the-network-exchange-rate-to-estimate-costs
//   · fees — HIP-1261 "simple fees": node + network (9 × node) + service, each a base plus extras, defined in USD (tinycents: 1 USD = 10^10) and charged in HBAR at
//     the live exchange rate. https://docs.hedera.com/networks/fees · https://docs.hedera.com/learn/core-concepts/fee-model (read 5 Dec 2026; "All fees are subject to change")
//     The docs' table says ConsensusCreateTopic $0.01 and ConsensusSubmitMessage $0.0008; the LIVE schedule, asked through the mirror's own estimator
//     (POST /api/v1/network/fees?mode=intrinsic with OUR unsigned transactions, 5 Dec 2026 18:39:18Z, recorded in test/fixtures/live/mainnet-fee-estimate.json), prices:
//       TopicCreate with one submit key = node 100000 + network 900000 + service 99000000 + KEYS 1 × 100000000 (included 0) = 200000000 tinycents = $0.02
//       TopicMessageSubmit (≤ 100 bytes) = node 100000 + network 900000 + service 700000 = 1700000 tinycents = $0.00017, + $0.00000068 per byte above 100
//     and the fees CHARGED to the last 25 successful mainnet submits (mirror /api/v1/transactions, same evening) run $0.00017 … $0.0008 by size. We plan with the
//     live components below and cap every write at three times them; the docs' figures stay the published reference.
//   · HashScan — https://hashscan.io/mainnet/account/<id> · https://hashscan.io/mainnet/transaction/<consensus timestamp> · https://hashscan.io/mainnet/topic/<id>
//       https://docs.hedera.com/learn/core-concepts/mirror-nodes · https://docs.hedera.com/learn/core-concepts/transactions/index
import { AnchorError, MAX_ANCHOR_BYTES } from './envelope.mjs';
import { MIRRORS, USER_AGENT, assertNetwork } from './readback.mjs';
import { ACCOUNT_RE, EVM_RE } from './operator.mjs';

export { EVM_RE };
const TS_RE = /^\d+\.\d{9}$/;
const HEX_RE = /^[0-9a-fA-F]+$/;
export const TINYCENTS_PER_USD = 10_000_000_000n;
export const TINYBARS_PER_HBAR = 100_000_000n;

/** USD fees of the live schedule, in tinycents (integers: no floating point anywhere near money). Source: https://docs.hedera.com/networks/fees (5 Dec 2026). */
export const FEES_TINYCENTS = Object.freeze({
  ConsensusCreateTopic: 100_000_000n, // $0.01 — node + network + service base, no key (docs table; live estimator: 100000 + 900000 + 99000000)
  TopicKeyExtra: 100_000_000n, // $0.01 per key on a topic create, 0 included (live estimator, 5 Dec 2026) — our topic has ONE: the submit key
  ConsensusSubmitMessage: 1_700_000n, // $0.00017 — node + network + service base of a message of ≤ 100 bytes (live estimator; the docs table lists $0.0008)
  CryptoTransfer: 1_000_000n, // $0.0001 (docs table)
  CryptoCreate: 500_000_000n, // $0.05 (docs table) — the auto-created account's fee, charged to whoever SENDS the opening HBAR (not to us)
  SubmitMessageBytesExtra: 6_800n, // $0.00000068 per byte above the 100 included (docs extras table)
  SignatureExtra: 100_000n, // $0.00001 per signature above the 1 included (docs extras table)
});
/** One TopicCreate with `keys` keys (submit and/or admin). Ours has the submit key only. */
export const topicCreateTinycents = (keys = 1) => FEES_TINYCENTS.ConsensusCreateTopic + BigInt(keys) * FEES_TINYCENTS.TopicKeyExtra;
export const SUBMIT_BYTES_INCLUDED = 100;
/** The recommended `--max-fee` is this many times the computed fee (the exchange rate moves every hour; the cap is a ceiling, the network charges the real fee). */
export const MAX_FEE_MARGIN = 3n;
/** No single write of this package ever needs more than this; a bigger `--max-fee` is a typo and is refused. */
export const MAX_FEE_CEILING_TINYBARS = 10n * TINYBARS_PER_HBAR;

export function hbarOf(tinybars) {
  const t = BigInt(tinybars);
  const sign = t < 0n ? '-' : '';
  const a = t < 0n ? -t : t;
  const frac = (a % TINYBARS_PER_HBAR).toString().padStart(8, '0').replace(/0+$/, '');
  return `${sign}${a / TINYBARS_PER_HBAR}${frac ? `.${frac}` : ''}`;
}
export function usdOf(tinycents) {
  const t = BigInt(tinycents);
  const frac = (t % TINYCENTS_PER_USD).toString().padStart(10, '0').replace(/0+$/, '');
  return `$${t / TINYCENTS_PER_USD}${frac ? `.${frac}` : ''}`;
}

/** `--max-fee <HBAR>` → tinybars. A decimal with at most 8 places, > 0, ≤ the ceiling. Refused otherwise (never rounded silently). */
export function parseMaxFee(value) {
  if (typeof value !== 'string' || !/^\d{1,4}(?:\.\d{1,8})?$/.test(value)) throw new AnchorError('bad_max_fee', '--max-fee is an HBAR amount like 0.5 (at most 8 decimals)');
  const [whole, frac = ''] = value.split('.');
  const tinybars = BigInt(whole) * TINYBARS_PER_HBAR + BigInt(frac.padEnd(8, '0'));
  if (tinybars <= 0n) throw new AnchorError('bad_max_fee', '--max-fee must be more than 0');
  if (tinybars > MAX_FEE_CEILING_TINYBARS) throw new AnchorError('bad_max_fee', `--max-fee above ${hbarOf(MAX_FEE_CEILING_TINYBARS)} HBAR is refused (one topic write costs cents; a larger cap is a typo)`);
  return tinybars;
}

/** One mirror GET where a 404 is an ANSWER ("no such account"), not an error — but only the mirror's own JSON 404. Anything else that is not a 200 fails closed. */
async function mirrorGetOrMissing(path, { network, base = null, fetchImpl = globalThis.fetch, timeoutMs = 20_000 }) {
  if (base === null) assertNetwork(network);
  const root = (base ?? MIRRORS[network]).replace(/\/+$/, '');
  let res;
  try {
    res = await fetchImpl(`${root}${path}`, { headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' }, signal: AbortSignal.timeout(timeoutMs), redirect: 'error' });
  } catch (e) {
    throw new AnchorError('mirror_unreachable', `mirror ${root} unreachable for ${path}: ${e?.name ?? 'error'}`);
  }
  let body = null;
  try { body = await res.json(); } catch { body = undefined; }
  if (res.status === 404) {
    const said = body?._status?.messages?.[0]?.message;
    if (said === 'Not found') return null;
    throw new AnchorError('mirror_http', `mirror ${root} answered 404 without the mirror's own "Not found" body for ${path} (a portal or a proxy is not an answer)`);
  }
  if (res.status !== 200) throw new AnchorError('mirror_http', `mirror ${root} answered HTTP ${res.status} for ${path}`);
  if (body === undefined) throw new AnchorError('mirror_bad_json', `mirror ${root} returned non-JSON for ${path}`);
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new AnchorError('mirror_bad_shape', `mirror ${root} returned a non-object for ${path}`);
  return body;
}

const posInt = (x) => Number.isSafeInteger(x) && x > 0;
function rateOf(r, which) {
  if (!r || typeof r !== 'object' || !posInt(r.cent_equivalent) || !posInt(r.hbar_equivalent) || !Number.isSafeInteger(r.expiration_time)) throw new AnchorError('mirror_bad_shape', `exchange rate: ${which} is not { cent_equivalent, hbar_equivalent, expiration_time }`);
  return { cent_equivalent: r.cent_equivalent, hbar_equivalent: r.hbar_equivalent, expiration_time: r.expiration_time, usd_per_hbar: (r.cent_equivalent / r.hbar_equivalent / 100).toFixed(6) };
}

/** The network's exchange rate (the one fees are charged at), with the mirror's own timestamp. */
export async function readExchangeRate({ network = 'mainnet', base = null, fetchImpl, timeoutMs } = {}) {
  const b = await mirrorGetOrMissing('/api/v1/network/exchangerate', { network, base, fetchImpl, timeoutMs });
  if (b === null) throw new AnchorError('mirror_http', 'the mirror has no exchange rate (404)');
  if (typeof b.timestamp !== 'string' || !TS_RE.test(b.timestamp)) throw new AnchorError('mirror_bad_shape', 'exchange rate: no timestamp');
  return { network, timestamp: b.timestamp, current: rateOf(b.current_rate, 'current_rate'), next: rateOf(b.next_rate, 'next_rate') };
}

/** tinycents → tinybars at one rate, rounded UP (1 tinybar = cent_equivalent / hbar_equivalent tinycents). */
export function tinybarsAt(tinycents, rate) {
  const num = BigInt(tinycents) * BigInt(rate.hbar_equivalent);
  const den = BigInt(rate.cent_equivalent);
  return (num + den - 1n) / den;
}
/** The worse (more HBAR) of the current and the next published rate: the plan must hold across the hourly rate change. */
export const tinybarsWorst = (tinycents, rates) => [rates.current, rates.next].map((r) => tinybarsAt(tinycents, r)).reduce((a, b) => (a > b ? a : b));

/** Fee of one ConsensusSubmitMessage of `bytes` bytes on a topic without custom fees. */
export function submitTinycents(bytes = MAX_ANCHOR_BYTES) {
  if (!Number.isInteger(bytes) || bytes < 1) throw new AnchorError('bad_size', 'message size must be a positive integer');
  return FEES_TINYCENTS.ConsensusSubmitMessage + BigInt(Math.max(0, bytes - SUBMIT_BYTES_INCLUDED)) * FEES_TINYCENTS.SubmitMessageBytesExtra;
}

export const ACCOUNT_STATES = Object.freeze(['NOT_CREATED', 'HOLLOW', 'ECDSA', 'OTHER_KEY', 'DELETED']);

/**
 * Look one account up, keyless. `who` = an EVM address (0x + 40 hex) or an account id (0.0.x).
 * → { state, account, evm_address, key_type, public_key, balance_tinybars, balance_timestamp, memo, created_timestamp }
 *   state NOT_CREATED = the mirror's own 404 for an EVM address (nothing was ever sent to it); a 404 for an account ID is an error (that number does not exist).
 */
export async function lookupAccount(who, { network = 'mainnet', base = null, fetchImpl, timeoutMs } = {}) {
  const isEvm = typeof who === 'string' && EVM_RE.test(who);
  if (!isEvm && !(typeof who === 'string' && ACCOUNT_RE.test(who))) throw new AnchorError('bad_account', 'give an EVM address (0x + 40 hex) or an account id (0.0.x)');
  const query = isEvm ? who.toLowerCase() : who;
  const b = await mirrorGetOrMissing(`/api/v1/accounts/${query}?transactions=false`, { network, base, fetchImpl, timeoutMs });
  if (b === null) {
    if (!isEvm) throw new AnchorError('account_not_found', `account ${who} does not exist on ${network}`);
    return { state: 'NOT_CREATED', network, query, account: null, evm_address: query, key_type: null, public_key: null, balance_tinybars: null, balance_timestamp: null, memo: null, created_timestamp: null };
  }
  if (typeof b.account !== 'string' || !ACCOUNT_RE.test(b.account)) throw new AnchorError('mirror_bad_shape', 'account: no account id');
  if (!isEvm && b.account !== who) throw new AnchorError('mirror_bad_shape', `asked for ${who}, the mirror answered ${b.account}`);
  const evm = typeof b.evm_address === 'string' && EVM_RE.test(b.evm_address) ? b.evm_address.toLowerCase() : null;
  if (isEvm && evm !== query) throw new AnchorError('mirror_bad_shape', `asked for ${query}, the mirror answered an account with EVM address ${evm}`);
  const bal = b.balance;
  if (!bal || typeof bal !== 'object' || !Number.isSafeInteger(bal.balance) || bal.balance < 0) throw new AnchorError('mirror_bad_shape', 'account: no balance');
  const key = b.key;
  if (key !== null && (typeof key !== 'object' || typeof key._type !== 'string' || typeof key.key !== 'string' || !HEX_RE.test(key.key))) throw new AnchorError('mirror_bad_shape', 'account: key is neither null nor { _type, key }');
  const state = b.deleted === true ? 'DELETED' : key === null ? 'HOLLOW' : key._type === 'ECDSA_SECP256K1' ? 'ECDSA' : 'OTHER_KEY';
  return {
    state, network, query, account: b.account, evm_address: evm, key_type: key?._type ?? null, public_key: key ? key.key.toLowerCase() : null,
    balance_tinybars: BigInt(bal.balance), balance_timestamp: typeof bal.timestamp === 'string' ? bal.timestamp : null,
    memo: typeof b.memo === 'string' ? b.memo : null, created_timestamp: typeof b.created_timestamp === 'string' ? b.created_timestamp : null,
  };
}

export const hashscanAccountUrl = (network, account) => { assertNetwork(network); return `https://hashscan.io/${network}/account/${account}`; };

/** Preflight verdicts and their exit codes (the CLI's). */
export const PREFLIGHT_EXIT = Object.freeze({ READY: 0, NOT_CREATED: 11, UNDERFUNDED: 12, REFUSED: 13 });

/**
 * What tomorrow pays, in order, at the network's own rate — keyless. Nothing is signed or sent.
 * `anchors` = how many receipts will be anchored after the topic exists; `topic` = an existing topic (then no topic-create step).
 */
export async function preflight({ network = 'mainnet', evmAddress = null, account = null, anchors = 3, topic = null, base = null, fetchImpl, timeoutMs } = {}) {
  assertNetwork(network);
  if ((evmAddress === null) === (account === null)) throw new AnchorError('bad_account', 'give exactly one of --evm-address 0x… or --account 0.0.x');
  if (!Number.isInteger(anchors) || anchors < 0 || anchors > 10_000) throw new AnchorError('bad_count', '--anchors must be an integer from 0 to 10000');
  if (topic !== null && !ACCOUNT_RE.test(topic)) throw new AnchorError('bad_topic', 'topic must look like 0.0.1234');
  const rates = await readExchangeRate({ network, base, fetchImpl, timeoutMs });
  const acct = await lookupAccount(evmAddress ?? account, { network, base, fetchImpl, timeoutMs });
  const steps = [];
  const fee = (tinycents) => { const tinybars = tinybarsWorst(tinycents, rates); return { usd: usdOf(tinycents), tinybars: tinybars.toString(), hbar: hbarOf(tinybars) }; };
  const cap = (tinycents) => { const t = tinybarsWorst(tinycents, rates) * MAX_FEE_MARGIN; const cent = 1_000_000n; return hbarOf(((t + cent - 1n) / cent) * cent); }; // margin, rounded UP to 0.01 HBAR
  if (acct.state === 'NOT_CREATED') {
    steps.push({ step: 'fund', by: 'the owner, in a wallet that sends HBAR to EVM addresses (HashPack does: https://www.hashpack.app/post/using-evm-addresses-with-hashpack)', to: acct.evm_address, paid_by: 'the SENDING account — it pays the transfer and the account creation (https://docs.hedera.com/learn/core-concepts/accounts/auto-account-creation)', sender_fee: fee(FEES_TINYCENTS.CryptoCreate + FEES_TINYCENTS.CryptoTransfer), result: 'a HOLLOW account: a number and this address as alias, no key yet' });
  }
  let total = 0n;
  if (topic === null) {
    const t = topicCreateTinycents(1);
    total += tinybarsWorst(t, rates);
    steps.push({ step: 'topic-create', paid_by: acct.account ?? `the account ${acct.evm_address} will get`, fee: fee(t), max_fee_hbar: cap(t), completes_hollow_account: acct.state !== 'ECDSA', note: 'submit key = the operator key · no admin key · a hollow account is completed by the transaction it pays and its ECDSA key signs — this one' });
  }
  if (anchors > 0) {
    const one = submitTinycents(MAX_ANCHOR_BYTES);
    total += tinybarsWorst(one, rates) * BigInt(anchors);
    steps.push({ step: 'anchor', count: anchors, paid_by: acct.account ?? `the account ${acct.evm_address} will get`, fee_each: fee(one), max_fee_hbar: cap(one), note: `one ohatag/0.1 line of at most ${MAX_ANCHOR_BYTES} bytes each (${SUBMIT_BYTES_INCLUDED} bytes are included in the base fee)` });
  }
  const balance = acct.balance_tinybars;
  let verdict;
  if (acct.state === 'DELETED' || acct.state === 'OTHER_KEY') verdict = 'REFUSED';
  else if (acct.state === 'NOT_CREATED') verdict = 'NOT_CREATED';
  else verdict = balance >= total ? 'READY' : 'UNDERFUNDED';
  const why = {
    REFUSED: acct.state === 'DELETED' ? 'the account is deleted' : `the account key is ${acct.key_type}, not an ECDSA secp256k1 key (the operator file of this plan is ECDSA)`,
    NOT_CREATED: `nothing has been sent to ${acct.evm_address} yet: the account does not exist until HBAR arrives`,
    UNDERFUNDED: `balance ${hbarOf(balance ?? 0n)} HBAR is below the ${hbarOf(total)} HBAR this plan needs`,
    READY: `balance ${hbarOf(balance ?? 0n)} HBAR covers the ${hbarOf(total)} HBAR this plan needs`,
  }[verdict];
  return {
    verdict, why, network,
    exchange_rate: { mirror_timestamp: rates.timestamp, usd_per_hbar_current: rates.current.usd_per_hbar, usd_per_hbar_next: rates.next.usd_per_hbar, current_expires: rates.current.expiration_time, used: 'the worse of current and next' },
    account: { state: acct.state, id: acct.account, evm_address: acct.evm_address, key_type: acct.key_type, public_key: acct.public_key, balance_hbar: balance === null ? null : hbarOf(balance), balance_timestamp: acct.balance_timestamp, memo: acct.memo, created_timestamp: acct.created_timestamp, hashscan: acct.account ? hashscanAccountUrl(network, acct.account) : null },
    steps,
    total: { tinybars: total.toString(), hbar: hbarOf(total), note: 'what OUR account pays (topic-create + anchors) at the worse of the two published rates; the funding transfer is paid by the sender' },
    fee_source: 'the live HIP-1261 schedule as priced by the mirror estimator on 5 Dec 2026 (topic create with a submit key $0.02 · message $0.00017 + $0.00000068/byte above 100) · https://docs.hedera.com/networks/fees · rate: the mirror /api/v1/network/exchangerate',
  };
}
