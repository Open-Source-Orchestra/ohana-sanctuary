// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// The Reserve anchors its own receipts (lane `hiero`, 23 Dec 2026; Shaka's bless 11:35 BKK). The PURE rules live here; the Reserve (reserve.mjs #anchor · #retryAnchors) does the I/O.
//
//   THE POLICY (registry `anchor`, optional):  { enabled, network, topic, every }
//     enabled  true | false        — false: nothing is anchored even with an anchorer wired; true without an anchorer: every eligible receipt is recorded `failed · no_anchorer`
//                                    (honest: the owner asked for witnesses and none can be called) and the tick retries once one is wired
//     network  testnet | previewnet | mainnet — must match the anchorer's; a mismatch is `failed · anchor_network_mismatch`, never a submit on the wrong network
//     topic    0.0.<n> | null      — the topic the anchorer must write into (null: whatever the anchorer was built with)
//     every    receipt | rest | daily
//              receipt  every committed receipt (the default when an anchorer is wired and no policy is stored — the behaviour since event week)
//              rest     the receipts that put memory to rest or end it: rested · retired · forgotten (+ forget_pending · forget_cancelled, the two that change who may wake it);
//                       woke · drill · failover · rest_failed · quarantined · cleared ride along — the chain is hash-linked, so the next rest anchor covers them
//              daily    at most one anchor per agent per UTC day (the Reserve's clock, never a caller's): the day's earliest eligible commit, else the tick anchors the head
//     timeout_ms  (optional, 1 000 … 600 000; default ANCHOR_TIMEOUT_MS = 20 000) — the deadline of ONE anchorer call (submit or keyless verify): a hung SDK or mirror
//                 becomes `failed · anchor_timeout` (retried by the tick) instead of a rest() that never returns (PAʻA L4-2, 23 Dec 2026)
//     THE OPERATOR IS NEVER IN THE REGISTRY: it is injected (`createReserve({ anchors })`, or `reserve --anchor-operator-file` which builds the hcs adapter) — law L2.
//
//   THE LEDGER (sanctuary/reserve/anchors/<slug>.jsonl, append-only, BESIDE the receipt chain — a receipt's bytes and hash never change because of an anchor):
//     one line per attempt or verdict: { ts, receipt_seq, receipt_id, type, state: pending | anchored | failed, network, topic, sequence, consensus_timestamp, verdict, error, terminal, by }
//     the CURRENT state of a receipt is its LAST line (`reduceAnchorLedger`); `pending` is only ever the newest line of a receipt while a submit is in flight — a `pending`
//     found by the tick is a crash leftover and is settled by a keyless verify first (the bytes may have landed); it is resubmitted ONLY on an exact NOT_FOUND (the whole topic read)
//     once it is older than PENDING_GRACE_MS (a mirror lags consensus by seconds; a lagging NOT_FOUND must never buy a duplicate line — PAʻA L4-4). Any other answer leaves it pending, said in the log.
//     `failed · terminal: true` (the envelope refused the receipt's shape: bad_kind · bad_sha256 · too_long · bad_receipt — the same bytes tomorrow fail the same way) is TERMINAL:
//     never owed, never retried, counted as `failed_terminal` in the summary (PAʻA L4-1: three un-anchorable types were retried for ever and starved every later anchor).
//     `anchored_at` = the ts of the FIRST anchored line of a receipt (a keyless verify written today for yesterday's anchor is still yesterday's anchor — PAʻA L4-5).
//
//   THE QUEUE (`owedAnchors`): what the tick owes, BOUNDED (ANCHOR_RETRIES_PER_TICK per agent per tick) and FAIR — failed first, then crash-left pendings, then anchored records whose
//     keyless re-read is due; inside a class the least-tried first, then the oldest (so one record that keeps failing never eats every slot — PAʻA L4-3); terminal failures are skipped.
//     A RE-READ IS DUE for an anchored record with no verdict yet, or with NOT_FOUND / NOT_FOUND_IN_WINDOW (the mirror may simply lag — found by the live run of 23 Dec 2026, when the first
//     NOT_FOUND ended the re-reads for ever while the docs said "re-read next tick"): the first RE_READ_FREE re-reads at once, then a backoff doubling from RE_READ_BACKOFF_MS up to a day
//     (`reReadBackoffMs`), never given up — the ledger says `anchored · NOT_FOUND · verifies n` for a human. AMBIGUOUS and MIRRORS_DISAGREE are final: a re-read cannot change them.
//
//   THE LAWS (tested in packages/reserve/test/anchor-policy.test.mjs, mutation twins in test/mutation.test.mjs):
//     · no receipt is ever issued because of an anchor — the anchor path never commits; a retry leaves receipts.jsonl byte-identical
//     · an anchor failure never blocks a rest, a wake, a drill, a forget — anchoring is evidence, not a gate (the hcs-anchor twin since 5 Dec 2026); a HUNG anchorer neither (the deadline)
//     · only an error CODE is ever recorded, never a message (an adapter's text could carry what it was given)
//     · every receipt type the Reserve can issue is anchorable (RECEIPT_TYPES through the real envelope — the hcs-anchor hook test), and the rest set is a subset of them (asserted below, at load)
import { ReserveError, isInt, isPlainObject } from './util.mjs';
import { RECEIPT_TYPES } from './receipts.mjs';

export const ANCHOR_EVERY = Object.freeze(['receipt', 'rest', 'daily']);
export const ANCHOR_NETWORKS = Object.freeze(['testnet', 'previewnet', 'mainnet']);
export const ANCHOR_STATES = Object.freeze(['pending', 'anchored', 'failed']);
/** `every: 'rest'` — the receipts that put memory to rest, end it, or change who may wake it */
export const REST_ANCHORED_TYPES = Object.freeze(['rested', 'retired', 'forgotten', 'forget_pending', 'forget_cancelled']);
for (const t of REST_ANCHORED_TYPES) if (!RECEIPT_TYPES.includes(t)) throw new Error(`anchors.mjs: "${t}" in REST_ANCHORED_TYPES is not a receipt type (receipts.mjs RECEIPT_TYPES is the one source of truth)`);
/** how many owed anchors (failed · crash-left pending · unverified) one agent gets per tick — bounded so a flapping mirror never turns a tick into a storm */
export const ANCHOR_RETRIES_PER_TICK = 3;
/** the deadline of ONE anchorer call (submit or keyless verify) when the policy names none — and its bounds */
export const ANCHOR_TIMEOUT_MS = 20_000;
export const ANCHOR_TIMEOUT_MIN_MS = 1_000;
export const ANCHOR_TIMEOUT_MAX_MS = 600_000;
/** a crash-left `pending` is resubmitted only when the mirror says NOT_FOUND AND the pending line is at least this old (mirrors lag consensus by seconds, not minutes) */
export const PENDING_GRACE_MS = 120_000;
/** the keyless verdicts an anchorer may answer — anything else is `bad_verdict` (an honest failure, never written as a verdict) */
export const ANCHOR_VERDICTS = Object.freeze(['ANCHORED', 'AMBIGUOUS', 'NOT_FOUND', 'NOT_FOUND_IN_WINDOW', 'MIRRORS_DISAGREE']);
/** the verdicts a later re-read may change (a lagging or bounded mirror) — AMBIGUOUS and MIRRORS_DISAGREE are final */
export const RE_READ_VERDICTS = Object.freeze(['NOT_FOUND', 'NOT_FOUND_IN_WINDOW']);
export const RE_READ_FREE = 3;             // this many re-reads happen at once (the mirror lags seconds)
export const RE_READ_BACKOFF_MS = 60_000;  // then 1 · 2 · 4 · 8 … minutes
export const RE_READ_BACKOFF_MAX_MS = 86_400_000;
/** how long after its last verdict line an anchored record with a re-readable verdict waits before the next keyless read (n = verdict lines so far) */
export const reReadBackoffMs = (n) => (n <= RE_READ_FREE ? 0 : Math.min(RE_READ_BACKOFF_MS * 2 ** (n - RE_READ_FREE - 1), RE_READ_BACKOFF_MAX_MS));
export const TOPIC_RE = /^\d+\.\d+\.\d+$/;
/** the shape of a consensus timestamp (`<seconds>.<nanos>`) and of a 64-hex receipt id, as the public view and the ledger accept them */
export const CONSENSUS_TS_RE = /^\d{1,12}\.\d{1,9}$/;
export const RECEIPT_ID_RE = /^[0-9a-f]{64}$/;
export const ANCHOR_LEDGER_SPEC = 'ohana-anchor-ledger/0.1';

export const DEFAULT_ANCHOR_POLICY = Object.freeze({ enabled: true, network: null, topic: null, every: 'receipt' });

/** Validate a stored policy (registry `anchor`). Throws bad_registry-style messages through `bad`. */
export function anchorPolicyProblems(p) {
  if (!isPlainObject(p)) return ['anchor policy is not an object'];
  const out = [];
  for (const k of Object.keys(p)) if (!['enabled', 'network', 'topic', 'every', 'timeout_ms'].includes(k)) out.push(`anchor.${k} is not a field of the policy`);
  if (typeof p.enabled !== 'boolean') out.push('anchor.enabled must be true or false');
  if (!(p.network === null || ANCHOR_NETWORKS.includes(p.network))) out.push(`anchor.network must be one of ${ANCHOR_NETWORKS.join(' | ')} or null`);
  if (!(p.topic === null || (typeof p.topic === 'string' && TOPIC_RE.test(p.topic)))) out.push('anchor.topic must look like 0.0.1234 or be null');
  if (!ANCHOR_EVERY.includes(p.every)) out.push(`anchor.every must be one of ${ANCHOR_EVERY.join(' | ')}`);
  if (p.timeout_ms !== undefined && !isInt(p.timeout_ms, ANCHOR_TIMEOUT_MIN_MS, ANCHOR_TIMEOUT_MAX_MS)) out.push(`anchor.timeout_ms must be an integer between ${ANCHOR_TIMEOUT_MIN_MS} and ${ANCHOR_TIMEOUT_MAX_MS} (milliseconds), or left out (${ANCHOR_TIMEOUT_MS})`);
  return out;
}

/** The policy an owner hands to setAnchorPolicy: partial, merged over the current one; refused when malformed. `timeout_ms` is kept only when set (null drops it back to the default). */
export function normalizeAnchorPolicy(patch, current = DEFAULT_ANCHOR_POLICY) {
  if (!isPlainObject(patch)) throw new ReserveError('bad_options', 'setAnchorPolicy takes { enabled?, network?, topic?, every?, timeout_ms? }');
  const merged = { ...current, ...patch };
  if (merged.timeout_ms === null) delete merged.timeout_ms;
  const problems = anchorPolicyProblems(merged);
  if (problems.length) throw new ReserveError('bad_options', problems[0]);
  return { enabled: merged.enabled, network: merged.network, topic: merged.topic, every: merged.every, ...(merged.timeout_ms === undefined ? {} : { timeout_ms: merged.timeout_ms }) };
}

/** The deadline a policy means for one anchorer call */
export const anchorTimeoutOf = (policy) => (isInt(policy?.timeout_ms, ANCHOR_TIMEOUT_MIN_MS, ANCHOR_TIMEOUT_MAX_MS) ? policy.timeout_ms : ANCHOR_TIMEOUT_MS);

/** The UTC day of a clock reading — `daily` counts by it (the Reserve's own clock) */
export const anchorDayOf = (ms) => new Date(ms).toISOString().slice(0, 10);

/**
 * Has today's daily anchor landed (or is one in flight)? Counts an anchored record by the day of its FIRST anchored line (`anchored_at`), never by a later verdict line
 * (PAʻA L4-5: a keyless verify written today for yesterday's anchor used today up); a `pending` written today is in flight today (two per day were possible).
 */
export function dailyLanded(records, nowMs) {
  const today = anchorDayOf(nowMs);
  const dayOf = (ts) => { const ms = Date.parse(ts ?? ''); return Number.isFinite(ms) ? anchorDayOf(ms) : null; };
  return records.some((r) => (r.state === 'anchored' && dayOf(r.anchored_at ?? r.ts) === today) || (r.state === 'pending' && dayOf(r.ts) === today));
}

/**
 * Does THIS committed receipt get an anchor now? → { anchor: boolean, why }
 * `records` = the reduced ledger of the agent (reduceAnchorLedger); `nowMs` = the Reserve's clock.
 */
export function shouldAnchorOnCommit({ policy, receipt, records, nowMs }) {
  if (!policy.enabled) return { anchor: false, why: 'disabled' };
  if (policy.every === 'receipt') return { anchor: true, why: 'every receipt' };
  if (policy.every === 'rest') return REST_ANCHORED_TYPES.includes(receipt.type) ? { anchor: true, why: 'a rest receipt' } : { anchor: false, why: `every: rest — a ${receipt.type} rides along until the next rest anchor` };
  // daily: one landed anchor per UTC day (by the day it first landed, or a pending in flight); a failed one does not use up the day
  return dailyLanded(records, nowMs) ? { anchor: false, why: 'every: daily — today\'s anchor already landed; the tick anchors the head tomorrow' } : { anchor: true, why: 'no anchor has landed today' };
}

/**
 * Fold the ledger lines into the current record of every receipt that was ever handed to the anchorer: the LAST line of a receipt is its state;
 * `attempts` counts its pending lines; `verdict` is the last keyless verdict seen and `verifies` how many verdict lines it has; `anchored_at` the ts of the first anchored line; `terminal` marks a terminal failure.
 * A line whose receipt_id is not a 64-hex id is junk (skipped). Sorted by receipt_seq.
 */
export function reduceAnchorLedger(lines) {
  const by = new Map();
  for (const l of lines) {
    if (!isPlainObject(l) || typeof l.receipt_id !== 'string' || !RECEIPT_ID_RE.test(l.receipt_id) || !isInt(l.receipt_seq, 1) || !ANCHOR_STATES.includes(l.state)) continue;
    const prev = by.get(l.receipt_id);
    const ts = typeof l.ts === 'string' ? l.ts : prev?.ts ?? null;
    const rec = {
      receipt_seq: l.receipt_seq, receipt_id: l.receipt_id, type: typeof l.type === 'string' ? l.type : prev?.type ?? null,
      state: l.state, network: l.network ?? prev?.network ?? null, topic: l.topic ?? prev?.topic ?? null,
      sequence: isInt(l.sequence, 1) ? l.sequence : (l.state === 'anchored' ? prev?.sequence ?? null : null),
      consensus_timestamp: typeof l.consensus_timestamp === 'string' ? l.consensus_timestamp : (l.state === 'anchored' ? prev?.consensus_timestamp ?? null : null),
      verdict: typeof l.verdict === 'string' ? l.verdict : (l.state === 'anchored' ? prev?.verdict ?? null : null),
      error: l.state === 'failed' && typeof l.error === 'string' ? l.error : null,
      terminal: l.state === 'failed' && l.terminal === true,
      attempts: (prev?.attempts ?? 0) + (l.state === 'pending' ? 1 : 0),
      verifies: l.state === 'anchored' ? (prev?.state === 'anchored' ? prev.verifies ?? 0 : 0) + (typeof l.verdict === 'string' ? 1 : 0) : 0,
      anchored_at: l.state === 'anchored' ? (prev?.state === 'anchored' && prev.anchored_at ? prev.anchored_at : ts) : null,
      ts,
      by: typeof l.by === 'string' ? l.by : prev?.by ?? null,
    };
    by.set(l.receipt_id, rec);
  }
  return [...by.values()].sort((a, b) => a.receipt_seq - b.receipt_seq);
}

const OWED_CLASS = { failed: 0, pending: 1, anchored: 2 };
/** Is a keyless re-read of this anchored record due at `nowMs`? No verdict yet → yes; NOT_FOUND / NOT_FOUND_IN_WINDOW → after the backoff; ANCHORED, AMBIGUOUS, MIRRORS_DISAGREE → never. */
export function reReadDue(record, nowMs) {
  if (record.state !== 'anchored') return false;
  if (record.verdict === null) return true;
  if (!RE_READ_VERDICTS.includes(record.verdict)) return false;
  const last = Date.parse(record.ts ?? '');
  return !Number.isFinite(last) || !Number.isFinite(nowMs) || nowMs - last >= reReadBackoffMs(record.verifies ?? 0);
}
/**
 * The receipts the tick owes work to, in the order it pays them: failed (resubmit) · pending (crash leftover: verify, then maybe resubmit) · anchored whose re-read is due (verify);
 * inside a class the least-tried first, then the oldest. A terminal failure is never owed. The caller takes the first ANCHOR_RETRIES_PER_TICK.
 */
export function owedAnchors(records, { verifyAnchored = true, nowMs = NaN } = {}) {
  return records
    .filter((r) => (r.state === 'failed' && !r.terminal) || r.state === 'pending' || (verifyAnchored && reReadDue(r, nowMs)))
    .sort((a, b) => (OWED_CLASS[a.state] - OWED_CLASS[b.state]) || (a.attempts - b.attempts) || (a.receipt_seq - b.receipt_seq));
}

/** The summary a status line shows (`failed` counts every failure; `failed_terminal` the terminal ones among them) */
export function summarizeAnchors(records) {
  const n = (s) => records.filter((r) => r.state === s).length;
  return { total: records.length, anchored: n('anchored'), verified: records.filter((r) => r.state === 'anchored' && r.verdict === 'ANCHORED').length, failed: n('failed'), failed_terminal: records.filter((r) => r.state === 'failed' && r.terminal).length, pending: n('pending') };
}
