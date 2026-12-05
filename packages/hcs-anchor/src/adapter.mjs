// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// The Reserve's `anchors` adapter: `createReserve({ …, anchors: createHcsAnchors({ network, topic, operatorFile }) })`.
// After every receipt commit the Reserve calls `anchor(receipt)` → { network, topic, sequence, consensus_timestamp } and records the outcome in the agent's entry
// (public view: anchor none | pending | anchored | failed). A failure never blocks a receipt — anchoring is evidence, not a gate (packages/reserve/src/reserve.mjs #anchor).
// The operator file is read lazily, at the initial anchor call, not when the adapter is built, so a Reserve without a key file on disk still starts (and reports `failed`, honestly).
import { receiptAnchor } from './envelope.mjs';
import { assertTopic, hashscanTopicUrl } from './readback.mjs';
import { readOperator } from './operator.mjs';
import { DEFAULT_NETWORK, assertWriteAllowed, submitAnchor } from './anchor.mjs';

/**
 * @param {object} o
 * @param {string} [o.network='testnet']   testnet | previewnet | mainnet (mainnet also needs iMeanMainnet: true AND OHANA_MAINNET=1)
 * @param {string} o.topic                 the topic created once with `ohana-anchor topic-create`
 * @param {string} [o.operatorFile]        absolute path of the 0600 operator file (ACCOUNT_ID= / PRIVATE_KEY=)
 * @param {number} [o.operatorFd]          or an inherited file descriptor
 * @param {Function} [o.submit]            TEST SEAM: async ({ network, topic, bytes }) → { sequence, consensus_timestamp?, transaction_id? } instead of the network
 */
export function createHcsAnchors({ network = DEFAULT_NETWORK, topic, operatorFile, operatorFd, iMeanMainnet = false, env, sdk, submit, readBack, fetchImpl } = {}) {
  assertWriteAllowed({ network, iMeanMainnet, env });
  assertTopic(topic);
  let operator = null;
  const getOperator = () => (operator ??= readOperator({ file: operatorFile, fd: operatorFd }));
  return Object.freeze({
    name: 'hcs',
    network,
    topic,
    describe() { return { adapter: 'hcs', network, topic, hashscan: hashscanTopicUrl(network, topic) }; },
    async anchor(receipt) {
      const bytes = receiptAnchor(receipt);
      const r = submit
        ? await submit({ network, topic, bytes })
        : await submitAnchor({ network, topic, bytes, operator: getOperator(), iMeanMainnet, env, sdk, readBack, fetchImpl });
      return { network, topic, sequence: r.sequence, consensus_timestamp: r.consensus_timestamp ?? null, transaction_id: r.transaction_id ?? null, bytes_ascii: bytes.toString('ascii') };
    },
  });
}
