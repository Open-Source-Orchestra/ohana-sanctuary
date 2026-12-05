// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// The WRITE half: create a topic once, then submit one ohatag/0.1 line per signed receipt. The only file of this package that touches @hashgraph/sdk
// (Apache-2.0, the one allowed dependency; loaded lazily so everything else — envelope, read-back, dry-run, the Reserve adapter's tests — works without it).
//
// SDK calls, verified against the Hedera docs on disk and the hedera-skills `hedera-consensus-service` skill (never from memory):
//   Client.forName(network).setOperator(AccountId.fromString(id), PrivateKey.fromString…(key))     https://docs.hedera.com/hedera/sdks-and-apis/sdks/client
//   new TopicCreateTransaction().setTopicMemo(memo).setSubmitKey(key).execute(client) → response.getReceipt(client).topicId
//                                                                                                     https://docs.hedera.com/hedera/sdks-and-apis/sdks/consensus-service/create-a-topic
//   new TopicMessageSubmitTransaction().setTopicId(topic).setMessage(bytes).execute(client) → receipt.topicSequenceNumber · receipt.topicRunningHash
//                                                                                                     https://docs.hedera.com/hedera/sdks-and-apis/sdks/consensus-service/submit-a-message
//   the consensus timestamp is NOT in the receipt: it is read back from the public mirror node (the network's clock, never ours)
//                                                                                                     https://docs.hedera.com/api-reference/topics/get-topic-message-by-id-and-sequence-number
// Networks: testnet by DEFAULT. Mainnet is refused unless `--network mainnet --i-mean-mainnet` AND the environment says OHANA_MAINNET=1 (law L19: no spend without a specific bless;
// law L16: no mainnet spend by default). Nothing here ever holds funds: the operator pays the network's fee for its own message (law L1).
import { AnchorError, parseAnchor } from './envelope.mjs';
import { NETWORKS, assertTopic, hashscanTopicUrl, mirrorGet, mirrorMessageUrl } from './readback.mjs';

export const DEFAULT_NETWORK = 'testnet';
// A topic memo is at most 100 bytes (the same cap as a transaction memo; https://docs.hedera.com/hedera/sdks-and-apis/sdks/consensus-service/create-a-topic).
export const MAX_MEMO_BYTES = 100;
export const DEFAULT_MEMO = 'ohatag/0.1 receipt anchors - Ohana Sanctuary (Open Source Orchestra)';
export const MAINNET_REFUSED = 'mainnet is refused: a mainnet write needs `--network mainnet --i-mean-mainnet` AND OHANA_MAINNET=1 in the environment (laws L16/L19: no mainnet spend without a specific bless); testnet is the default';

/** The gate every write passes. `env` is injectable so a test proves the refusal without touching the real environment. */
export function assertWriteAllowed({ network, iMeanMainnet = false, env = process.env } = {}) {
  if (!NETWORKS.includes(network)) throw new AnchorError('bad_network', `network must be one of ${NETWORKS.join(' | ')}`);
  if (network === 'mainnet' && (iMeanMainnet !== true || env?.OHANA_MAINNET !== '1')) throw new AnchorError('mainnet_refused', MAINNET_REFUSED);
  return true;
}

/** Load the SDK (or take an injected one — tests pass a fake that records what would be sent). */
export async function loadSdk(sdk) {
  if (sdk) return sdk;
  try { return await import('@hashgraph/sdk'); } catch {
    throw new AnchorError('sdk_missing', 'the write half needs @hashgraph/sdk: run `npm install` inside packages/hcs-anchor (the envelope, the read-back, dry-run and every test work without it)');
  }
}

function privateKeyOf(S, operator) {
  switch (operator.keyType) {
    case 'der': return S.PrivateKey.fromStringDer(operator.privateKey);
    case 'ed25519': return S.PrivateKey.fromStringED25519(operator.privateKey);
    case 'ecdsa': return S.PrivateKey.fromStringECDSA(operator.privateKey);
    default: throw new AnchorError('bad_operator_file', 'unknown key type');
  }
}

function assertOperator(operator) {
  if (!operator || typeof operator.accountId !== 'string' || typeof operator.privateKey !== 'string' || typeof operator.keyType !== 'string') throw new AnchorError('no_operator', 'a write needs the operator from readOperator({ file | fd })');
}

/** A client whose operator pays. Always `close()` it. */
export async function makeClient({ network, operator, iMeanMainnet, env, sdk }) {
  assertWriteAllowed({ network, iMeanMainnet, env });
  assertOperator(operator);
  const S = await loadSdk(sdk);
  const key = privateKeyOf(S, operator);
  const client = S.Client.forName(network).setOperator(S.AccountId.fromString(operator.accountId), key);
  return { client, sdk: S, key, close: () => { try { client.close(); } catch { /* already closed */ } } };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Create the anchor topic, ONCE (its id is then stored in the Reserve's public state and in the operator's notes).
 * No admin key is set: nobody — the ʻohana included — can alter or delete the topic afterwards. A submit key (the operator's) keeps strangers from writing into it.
 * `dryRun: true` prints the plan and touches no network (no operator needed).
 */
export async function createTopic({ network = DEFAULT_NETWORK, operator = null, memo = DEFAULT_MEMO, submitKey = true, iMeanMainnet = false, env, sdk, dryRun = false } = {}) {
  assertWriteAllowed({ network, iMeanMainnet, env });
  if (typeof memo !== 'string' || Buffer.byteLength(memo, 'utf8') > MAX_MEMO_BYTES) throw new AnchorError('bad_memo', `topic memo must be a string of at most ${MAX_MEMO_BYTES} bytes`);
  const plan = { action: 'topic-create', network, memo, submit_key: submitKey ? 'the operator key (only the operator may write)' : null, admin_key: null, operator_account: operator?.accountId ?? null, fee: 'the network fee of one TopicCreateTransaction, paid by the operator account in HBAR' };
  if (dryRun) return { dry_run: true, ...plan };
  const { client, sdk: S, key, close } = await makeClient({ network, operator, iMeanMainnet, env, sdk });
  try {
    const tx = new S.TopicCreateTransaction().setTopicMemo(memo);
    if (submitKey) tx.setSubmitKey(key);
    const response = await tx.execute(client);
    const receipt = await response.getReceipt(client);
    const topic = receipt.topicId.toString();
    return { dry_run: false, ...plan, topic, status: String(receipt.status), transaction_id: String(response.transactionId), hashscan: hashscanTopicUrl(network, topic) };
  } finally { close(); }
}

/**
 * Submit one envelope. `bytes` MUST be an ohatag/0.1 line (anything else is refused: this topic carries anchors only).
 * → { network, topic, sequence, consensus_timestamp (from the mirror; null if the mirror had not caught up), transaction_id, running_hash, hashscan, mirror_url }
 * `dryRun: true` returns the exact bytes and touches no network.
 */
export async function submitAnchor({ network = DEFAULT_NETWORK, topic, bytes, operator = null, iMeanMainnet = false, env, sdk, dryRun = false, readBack = { attempts: 4, delayMs: 2500 }, fetchImpl } = {}) {
  assertWriteAllowed({ network, iMeanMainnet, env });
  assertTopic(topic);
  if (!Buffer.isBuffer(bytes) || parseAnchor(bytes) === null || bytes.toString('ascii') !== bytes.toString('ascii').trim()) throw new AnchorError('bad_envelope', 'only an exact ohatag/0.1 line is ever submitted (build it with buildAnchor / receiptAnchor)');
  const plan = { action: 'anchor', network, topic, bytes_ascii: bytes.toString('ascii'), bytes_base64: bytes.toString('base64'), bytes_length: bytes.length, operator_account: operator?.accountId ?? null, hashscan: hashscanTopicUrl(network, topic), fee: 'the network fee of one TopicMessageSubmitTransaction, paid by the operator account in HBAR' };
  if (dryRun) return { dry_run: true, ...plan };
  const { client, sdk: S, close } = await makeClient({ network, operator, iMeanMainnet, env, sdk });
  try {
    const response = await new S.TopicMessageSubmitTransaction().setTopicId(S.TopicId.fromString(topic)).setMessage(bytes).execute(client);
    const receipt = await response.getReceipt(client);
    const sequence = Number(String(receipt.topicSequenceNumber));
    if (!Number.isInteger(sequence) || sequence < 1) throw new AnchorError('bad_receipt', 'the network receipt carries no topic sequence number');
    const out = {
      dry_run: false, ...plan, sequence, status: String(receipt.status), transaction_id: String(response.transactionId),
      running_hash: receipt.topicRunningHash ? Buffer.from(receipt.topicRunningHash).toString('hex') : null,
      consensus_timestamp: null, mirror_url: mirrorMessageUrl(network, topic, sequence),
    };
    // the consensus timestamp is the network's: read it from the public mirror, which lags a few seconds behind consensus
    const attempts = Number.isInteger(readBack?.attempts) ? readBack.attempts : 0;
    for (let i = 0; i < attempts; i++) {
      try {
        const m = await mirrorGet(`/api/v1/topics/${topic}/messages/${sequence}`, { network, fetchImpl });
        if (typeof m.consensus_timestamp === 'string') { out.consensus_timestamp = m.consensus_timestamp; break; }
      } catch { /* not indexed yet */ }
      if (i < attempts - 1) await sleep(readBack.delayMs ?? 2500);
    }
    return out;
  } finally { close(); }
}
