// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// The Reserve's `anchors` adapter: `createReserve({ …, anchors: createHcsAnchors({ network, topic, operatorFile }) })`.
// After every committed receipt the Reserve calls `anchor(receipt)` → { network, topic, sequence, consensus_timestamp } and records the outcome beside its receipt chain
// (public view: anchor none | pending | anchored | failed). A failure never blocks a receipt — anchoring is evidence, not a gate (packages/reserve/src/reserve.mjs #anchor).
// `verify(receipt)` is the KEYLESS half the Reserve's tick uses: a bounded read of the public mirror → the verdict (ANCHORED · AMBIGUOUS · NOT_FOUND · NOT_FOUND_IN_WINDOW ·
// MIRRORS_DISAGREE) — no operator, no SDK, no spend; it is how a `pending` left by a crash is settled without a second submit, and how an `anchored` record gets its mirror verdict.
// The operator file is read lazily, at the initial anchor call, not when the adapter is built, so a Reserve without a key file on disk still starts (and reports `failed`, honestly).
// After PAʻA's review of 23 Dec 2026 (L4-1 · L4-6 · L4-8 · L4-9): the kind on the wire is `anchorKindOf(receipt.type)` for the submit AND the verify (so every receipt type the Reserve
// has anchors — `forget_pending` → `forget-pending`); `verify` names the SDK it would use (`sdk: { package, version, legacy }`) on the first real submit so the Reserve can log it once;
// a `secondMirrorBase` makes MIRRORS_DISAGREE reachable from the Reserve path; the envelope's refusals carry `terminal: true` and the Reserve never retries them.
// DEADLINES live in the Reserve (`anchor.timeout_ms`, default 20 s): this adapter has none of its own beyond the mirror's per-request 20 s.
import { anchorKindOf, receiptAnchor } from './envelope.mjs';
import { assertTopic, hashscanTopicUrl, verifyAnchor } from './readback.mjs';
import { readOperator } from './operator.mjs';
import { DEFAULT_NETWORK, assertWriteAllowed, loadSdkInfo, resolveMaxFee, submitAnchor } from './anchor.mjs';
import { hbarOf } from './mainnet.mjs';

/**
 * @param {object} o
 * @param {string} [o.network='testnet']   testnet | previewnet | mainnet (mainnet also needs iMeanMainnet: true AND OHANA_MAINNET=1)
 * @param {string} o.topic                 the topic created once with `ohana-anchor topic-create`
 * @param {string} [o.operatorFile]        absolute path of the 0600 operator file (ACCOUNT_ID= / PRIVATE_KEY=)
 * @param {number} [o.operatorFd]          or an inherited file descriptor
 * @param {string} [o.maxFee]            the fee cap of EACH anchor in HBAR (e.g. '0.02'); REQUIRED on mainnet — refused at construction without it, so a misconfigured
 *                                         Reserve says so when it starts, not at its next receipt (`ohana-anchor preflight` prints the cap)
 * @param {string} [o.mirrorBase]          a mirror base URL for the payer check AND the keyless verify (tests; default: the network's public mirror)
 * @param {number} [o.verifyMaxPages]      the page cap of one keyless verify (default 20 × 100 messages; a bigger topic answers NOT_FOUND_IN_WINDOW, never "not anchored")
 * @param {Function} [o.submit]            TEST SEAM: async ({ network, topic, bytes }) → { sequence, consensus_timestamp?, transaction_id? } instead of the network
 * @param {Function} [o.verify]            TEST SEAM: async ({ network, topic, sha256, kind }) → { verdict, anchors } instead of the mirror
 * @param {string} [o.secondMirrorBase]    a second, independent mirror for the keyless verify: the two must agree by sequence number, else MIRRORS_DISAGREE (PAʻA L4-8)
 * @param {object} [o.readBack]            { attempts, delayMs } of the post-submit mirror read for the consensus timestamp; the Reserve path passes { attempts: 1 } — its tick fills the time later
 */
export function createHcsAnchors({ network = DEFAULT_NETWORK, topic, operatorFile, operatorFd, iMeanMainnet = false, env, sdk, submit, verify, readBack, fetchImpl, maxFee = null, mirrorBase = null, secondMirrorBase = null, verifyMaxPages = undefined } = {}) {
  assertWriteAllowed({ network, iMeanMainnet, env });
  assertTopic(topic);
  const cap = resolveMaxFee({ network, maxFee });
  let operator = null;
  const getOperator = () => (operator ??= readOperator({ file: operatorFile, fd: operatorFd }));
  let sdkInfo = null; // { package, version, legacy } of whatever answered the first real submit — named once, never assumed (PAʻA L4-9)
  return Object.freeze({
    name: 'hcs',
    network,
    topic,
    describe() { return { adapter: 'hcs', network, topic, ...(cap === null ? {} : { max_fee_hbar: hbarOf(cap) }), hashscan: hashscanTopicUrl(network, topic) }; }, // the cap appears only when set: the testnet shape is unchanged
    async anchor(receipt) {
      const bytes = receiptAnchor(receipt);
      let r;
      if (submit) r = await submit({ network, topic, bytes });
      else {
        if (!sdkInfo) { const i = await loadSdkInfo(sdk); sdkInfo = { package: i.package, version: i.version ?? null, legacy: i.legacy }; }
        r = await submitAnchor({ network, topic, bytes, operator: getOperator(), iMeanMainnet, env, sdk, readBack, fetchImpl, maxFee: cap, mirrorBase });
      }
      return { network, topic, sequence: r.sequence, consensus_timestamp: r.consensus_timestamp ?? null, transaction_id: r.transaction_id ?? null, bytes_ascii: bytes.toString('ascii'), ...(sdkInfo ? { sdk: sdkInfo } : {}) };
    },
    /** keyless: → { network, topic, verdict, sequence, consensus_timestamp } — sequence/timestamp only for the ONE hit of ANCHORED; AMBIGUOUS and every other verdict carry nulls */
    async verify(receipt) {
      receiptAnchor(receipt); // the same shape rule as a submit: only a receipt with a valid kind and a 64-hex id is ever looked up
      const kind = anchorKindOf(receipt.type);
      const r = verify
        ? await verify({ network, topic, sha256: receipt.id, kind })
        : await verifyAnchor({ sha256: receipt.id, kind, topic, network, base: mirrorBase, secondBase: secondMirrorBase, fetchImpl, ...(verifyMaxPages === undefined ? {} : { maxPages: verifyMaxPages }) });
      const hit = r.verdict === 'ANCHORED' && Array.isArray(r.anchors) && r.anchors.length === 1 ? r.anchors[0] : null;
      const seq = hit ? Number(hit.sequence_number ?? hit.sequence) : NaN; // the mirror's field is sequence_number (readback.mjs pick); a seam may say sequence
      return { network, topic, verdict: r.verdict, sequence: Number.isInteger(seq) && seq >= 1 ? seq : null, consensus_timestamp: hit && typeof hit.consensus_timestamp === 'string' ? hit.consensus_timestamp : null };
    },
  });
}
