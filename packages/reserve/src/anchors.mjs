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
//     THE OPERATOR IS NEVER IN THE REGISTRY: it is injected (`createReserve({ anchors })`, or `reserve --anchor-operator-file` which builds the hcs adapter) — law L2.
//
//   THE LEDGER (sanctuary/reserve/anchors/<slug>.jsonl, append-only, BESIDE the receipt chain — a receipt's bytes and hash never change because of an anchor):
//     one line per attempt or verdict: { ts, receipt_seq, receipt_id, type, state: pending | anchored | failed, network, topic, sequence, consensus_timestamp, verdict, error, by }
//     the CURRENT state of a receipt is its LAST line (`reduceAnchorLedger`); `pending` is only ever the newest line of a receipt while a submit is in flight — a `pending`
//     found by the tick is a crash leftover and is settled by a keyless verify first (the bytes may have landed), then a resubmit.
//
//   THE LAWS (tested in packages/reserve/test/anchor-policy.test.mjs, mutation twins in test/mutation.test.mjs):
//     · no receipt is ever issued because of an anchor — the anchor path never commits; a retry leaves receipts.jsonl byte-identical
//     · an anchor failure never blocks a rest, a wake, a drill, a forget — anchoring is evidence, not a gate (the hcs-anchor twin since 5 Dec 2026)
//     · only an error CODE is ever recorded, never a message (an adapter's text could carry what it was given)
import { ReserveError, isInt, isPlainObject } from './util.mjs';

export const ANCHOR_EVERY = Object.freeze(['receipt', 'rest', 'daily']);
export const ANCHOR_NETWORKS = Object.freeze(['testnet', 'previewnet', 'mainnet']);
export const ANCHOR_STATES = Object.freeze(['pending', 'anchored', 'failed']);
/** `every: 'rest'` — the receipts that put memory to rest, end it, or change who may wake it */
export const REST_ANCHORED_TYPES = Object.freeze(['rested', 'retired', 'forgotten', 'forget_pending', 'forget_cancelled']);
/** how many owed anchors (failed · crash-left pending · unverified) one agent gets per tick — bounded so a flapping mirror never turns a tick into a storm */
export const ANCHOR_RETRIES_PER_TICK = 3;
export const TOPIC_RE = /^\d+\.\d+\.\d+$/;
export const ANCHOR_LEDGER_SPEC = 'ohana-anchor-ledger/0.1';

export const DEFAULT_ANCHOR_POLICY = Object.freeze({ enabled: true, network: null, topic: null, every: 'receipt' });

/** Validate a stored policy (registry `anchor`). Throws bad_registry-style messages through `bad`. */
export function anchorPolicyProblems(p) {
  if (!isPlainObject(p)) return ['anchor policy is not an object'];
  const out = [];
  for (const k of Object.keys(p)) if (!['enabled', 'network', 'topic', 'every'].includes(k)) out.push(`anchor.${k} is not a field of the policy`);
  if (typeof p.enabled !== 'boolean') out.push('anchor.enabled must be true or false');
  if (!(p.network === null || ANCHOR_NETWORKS.includes(p.network))) out.push(`anchor.network must be one of ${ANCHOR_NETWORKS.join(' | ')} or null`);
  if (!(p.topic === null || (typeof p.topic === 'string' && TOPIC_RE.test(p.topic)))) out.push('anchor.topic must look like 0.0.1234 or be null');
  if (!ANCHOR_EVERY.includes(p.every)) out.push(`anchor.every must be one of ${ANCHOR_EVERY.join(' | ')}`);
  return out;
}

/** The policy an owner hands to setAnchorPolicy: partial, merged over the current one; refused when malformed. */
export function normalizeAnchorPolicy(patch, current = DEFAULT_ANCHOR_POLICY) {
  if (!isPlainObject(patch)) throw new ReserveError('bad_options', 'setAnchorPolicy takes { enabled?, network?, topic?, every? }');
  const merged = { ...current, ...patch };
  const problems = anchorPolicyProblems(merged);
  if (problems.length) throw new ReserveError('bad_options', problems[0]);
  return { enabled: merged.enabled, network: merged.network, topic: merged.topic, every: merged.every };
}

/** The UTC day of a clock reading — `daily` counts by it (the Reserve's own clock) */
export const anchorDayOf = (ms) => new Date(ms).toISOString().slice(0, 10);

/**
 * Does THIS committed receipt get an anchor now? → { anchor: boolean, why }
 * `records` = the reduced ledger of the agent (reduceAnchorLedger); `nowMs` = the Reserve's clock.
 */
export function shouldAnchorOnCommit({ policy, receipt, records, nowMs }) {
  if (!policy.enabled) return { anchor: false, why: 'disabled' };
  if (policy.every === 'receipt') return { anchor: true, why: 'every receipt' };
  if (policy.every === 'rest') return REST_ANCHORED_TYPES.includes(receipt.type) ? { anchor: true, why: 'a rest receipt' } : { anchor: false, why: `every: rest — a ${receipt.type} rides along until the next rest anchor` };
  // daily: one landed anchor per UTC day; a failed one does not use up the day
  const today = anchorDayOf(nowMs);
  const landedToday = records.some((r) => r.state === 'anchored' && anchorDayOf(Date.parse(r.ts)) === today);
  return landedToday ? { anchor: false, why: 'every: daily — today\'s anchor already landed; the tick anchors the head tomorrow' } : { anchor: true, why: 'no anchor has landed today' };
}

/**
 * Fold the ledger lines into the current record of every receipt that was ever handed to the anchorer: the LAST line of a receipt is its state;
 * `attempts` counts its pending lines; `verdict` is the last keyless verdict seen. Sorted by receipt_seq.
 */
export function reduceAnchorLedger(lines) {
  const by = new Map();
  for (const l of lines) {
    if (!isPlainObject(l) || typeof l.receipt_id !== 'string' || !isInt(l.receipt_seq, 1) || !ANCHOR_STATES.includes(l.state)) continue;
    const prev = by.get(l.receipt_id);
    const rec = {
      receipt_seq: l.receipt_seq, receipt_id: l.receipt_id, type: typeof l.type === 'string' ? l.type : prev?.type ?? null,
      state: l.state, network: l.network ?? prev?.network ?? null, topic: l.topic ?? prev?.topic ?? null,
      sequence: isInt(l.sequence, 1) ? l.sequence : (l.state === 'anchored' ? prev?.sequence ?? null : null),
      consensus_timestamp: typeof l.consensus_timestamp === 'string' ? l.consensus_timestamp : (l.state === 'anchored' ? prev?.consensus_timestamp ?? null : null),
      verdict: typeof l.verdict === 'string' ? l.verdict : (l.state === 'anchored' ? prev?.verdict ?? null : null),
      error: l.state === 'failed' && typeof l.error === 'string' ? l.error : null,
      attempts: (prev?.attempts ?? 0) + (l.state === 'pending' ? 1 : 0),
      ts: typeof l.ts === 'string' ? l.ts : prev?.ts ?? null,
      by: typeof l.by === 'string' ? l.by : prev?.by ?? null,
    };
    by.set(l.receipt_id, rec);
  }
  return [...by.values()].sort((a, b) => a.receipt_seq - b.receipt_seq);
}

/** The receipts the tick owes work to, oldest first: failed (resubmit) · pending (crash leftover: verify, then resubmit) · anchored without a verdict (verify) */
export function owedAnchors(records, { verifyAnchored = true } = {}) {
  return records.filter((r) => r.state === 'failed' || r.state === 'pending' || (verifyAnchored && r.state === 'anchored' && r.verdict === null));
}

/** The summary a status line shows */
export function summarizeAnchors(records) {
  const n = (s) => records.filter((r) => r.state === s).length;
  return { total: records.length, anchored: n('anchored'), verified: records.filter((r) => r.state === 'anchored' && r.verdict === 'ANCHORED').length, failed: n('failed'), pending: n('pending') };
}
