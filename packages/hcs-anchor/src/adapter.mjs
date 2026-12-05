// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// The Reserve's `anchors` adapter: `createReserve({ …, anchors: createHcsAnchors({ network, topic, operatorFile }) })`.
// After every receipt commit the Reserve calls `anchor(receipt)` → { network, topic, sequence, consensus_timestamp } and records the outcome in the agent's entry
// (public view: anchor none | pending | anchored | failed). A failure never blocks a receipt — anchoring is evidence, not a gate (packages/reserve/src/reserve.mjs #anchor).
// The operator file is read lazily, at the initial anchor call, not when the adapter is built, so a Reserve without a key file on disk still starts (and reports `failed`, honestly).
import { receiptAnchor } from './envelope.mjs';
import { assertTopic, hashscanTopicUrl } from './readback.mjs';
import { readOperator } from './operator.mjs';
import { DEFAULT_NETWORK, assertWriteAllowed, resolveMaxFee, submitAnchor } from './anchor.mjs';
import { hbarOf } from './mainnet.mjs';

/**
 * @param {object} o
 * @param {string} [o.network='testnet']   testnet | previewnet | mainnet (mainnet also needs iMeanMainnet: true AND OHANA_MAINNET=1)
 * @param {string} o.topic                 the topic created once with `ohana-anchor topic-create`
 * @param {string} [o.operatorFile]        absolute path of the 0600 operator file (ACCOUNT_ID= / PRIVATE_KEY=)
 * @param {number} [o.operatorFd]          or an inherited file descriptor
 * @param {string} [o.maxFee]            the fee cap of EACH anchor in HBAR (e.g. '0.02'); REQUIRED on mainnet — refused at construction without it, so a misconfigured
 *                                         Reserve says so when it starts, not at its next receipt (`ohana-anchor preflight` prints the cap)
 * @param {string} [o.mirrorBase]          a mirror base URL for the payer check (tests; default: the network's public mirror)
 * @param {Function} [o.submit]            TEST SEAM: async ({ network, topic, bytes }) → { sequence, consensus_timestamp?, transaction_id? } instead of the network
 */
export function createHcsAnchors({ network = DEFAULT_NETWORK, topic, operatorFile, operatorFd, iMeanMainnet = false, env, sdk, submit, readBack, fetchImpl, maxFee = null, mirrorBase = null } = {}) {
  assertWriteAllowed({ network, iMeanMainnet, env });
  assertTopic(topic);
  const cap = resolveMaxFee({ network, maxFee });
  let operator = null;
  const getOperator = () => (operator ??= readOperator({ file: operatorFile, fd: operatorFd }));
  return Object.freeze({
    name: 'hcs',
    network,
    topic,
    describe() { return { adapter: 'hcs', network, topic, ...(cap === null ? {} : { max_fee_hbar: hbarOf(cap) }), hashscan: hashscanTopicUrl(network, topic) }; }, // the cap appears only when set: the testnet shape is unchanged
    async anchor(receipt) {
      const bytes = receiptAnchor(receipt);
      const r = submit
        ? await submit({ network, topic, bytes })
        : await submitAnchor({ network, topic, bytes, operator: getOperator(), iMeanMainnet, env, sdk, readBack, fetchImpl, maxFee: cap, mirrorBase });
      return { network, topic, sequence: r.sequence, consensus_timestamp: r.consensus_timestamp ?? null, transaction_id: r.transaction_id ?? null, bytes_ascii: bytes.toString('ascii') };
    },
  });
}
