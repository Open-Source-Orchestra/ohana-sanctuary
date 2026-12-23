// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// The WRITE half: create a topic once, then submit one ohatag/0.1 line per signed receipt. The only file of this package that touches the Hedera SDK
// (Apache-2.0, the one allowed dependency; loaded lazily so everything else — envelope, read-back, dry-run, the Reserve adapter's tests — works without it).
//
// THE SDK PACKAGE (lane `hiero`, 23 Dec 2026): `@hiero-ledger/sdk`, pinned in package.json. Hedera's own documentation (https://docs.hedera.com/llms.txt, "Agent
// Instructions", read 2026-12-23 04:40Z) says, word for word: "For JavaScript, import from `@hiero-ledger/sdk`, not `@hashgraph/sdk`; new SDK releases ship as
// `@hiero-ledger/sdk`. The Java SDK keeps the `com.hedera.hashgraph:sdk` Maven coordinates. Verify the exact import against the docs." The npm registry agrees
// (read the same minute): `@hashgraph/sdk` stopped at 2.81.0 on 2026-03-13 and carries no npm `deprecated` flag; `@hiero-ledger/sdk` is at 2.91.0 (published
// 2026-11-09). Both names are the same codebase — github.com/hiero-ledger/hiero-sdk-js, whose README says "The project has been transferred from the
// https://github.com/hashgraph org … We are working actively on migrating the namespace fully to hiero." — so the call shape below is unchanged; the surface this
// file uses (`Client.forName` · `setOperator` · `PrivateKey.fromString{Der,ECDSA,ED25519}` · `TopicCreateTransaction` · `TopicMessageSubmitTransaction` ·
// `getReceipt` · `Hbar.fromTinybars` · `AccountId`/`TopicId.fromString`) was probed on 2.91.0 before this line was written. An installed `@hashgraph/sdk` is still
// accepted as a LEGACY fallback (a fork that already has it keeps working); the owner's script may also inject the module (`sdk:`), as before.
//
// SDK calls, verified against the Hedera docs on disk and the hedera-skills `hedera-consensus-service` skill (never from memory):
//   Client.forName(network).setOperator(AccountId.fromString(id), PrivateKey.fromString…(key))     https://docs.hedera.com/hedera/sdks-and-apis/sdks/client
//   new TopicCreateTransaction().setTopicMemo(memo).setSubmitKey(key).execute(client) → response.getReceipt(client).topicId
//                                                                                                     https://docs.hedera.com/hedera/sdks-and-apis/sdks/consensus-service/create-a-topic
//   new TopicMessageSubmitTransaction().setTopicId(topic).setMessage(bytes).execute(client) → receipt.topicSequenceNumber · receipt.topicRunningHash
//                                                                                                     https://docs.hedera.com/hedera/sdks-and-apis/sdks/consensus-service/submit-a-message
//   the consensus timestamp is NOT in the receipt: it is read back from the public mirror node (the network's clock, never ours)
//                                                                                                     https://docs.hedera.com/api-reference/topics/get-topic-message-by-id-and-sequence-number
//   the fee cap: tx.setMaxTransactionFee(Hbar.fromTinybars(n)) — "set `maxTransactionFee` to cap your costs" https://docs.hedera.com/networks/fees ; the SDK's own default
//   caps are 25 HBAR for TopicCreateTransaction and 2 HBAR otherwise (@hiero-ledger/sdk 2.91.0 lib/topic/TopicCreateTransaction.js, lib/transaction/Transaction.js — the same lines as @hashgraph/sdk 2.81.0), so a
//   mainnet write here REQUIRES an explicit --max-fee, refused above 10 HBAR (src/mainnet.mjs parseMaxFee).
//   the payer: an operator account must be the account NUMBER (the 0.0.<evm> alias form is valid only in transfers and account queries,
//   https://docs.hedera.com/learn/core-concepts/accounts/auto-account-creation); on mainnet (and whenever ACCOUNT_ID is left out) it is resolved and CHECKED on the public
//   mirror before anything is signed: the key must be the account's key, or — for a HOLLOW account — must derive to its EVM address. A hollow account is completed by
//   a transaction it pays and its ECDSA key signs ("Build any transaction, set the hollow account as the fee payer, and sign with the ECDSA key",
//   https://docs.hedera.com/evm/development/accounts); the SDK puts the FULL compressed public key in the signature map (PublicKey._toProtobufSignature →
//   pubKeyPrefix = toBytesRaw(), https://github.com/hiero-ledger/hiero-sdk-js/blob/main/src/PublicKey.js), which is what lets the network match key and alias.
// Networks: testnet by DEFAULT. Mainnet is refused unless `--network mainnet --i-mean-mainnet` AND the environment says OHANA_MAINNET=1 (law L19: no spend without a specific bless;
// law L16: no mainnet spend by default). Nothing here ever holds funds: the operator pays the network's fee for its own message (law L1).
import { createRequire } from 'node:module';
import { AnchorError, parseAnchor } from './envelope.mjs';
import { NETWORKS, assertTopic, hashscanTopicUrl, mirrorGet, mirrorMessageUrl } from './readback.mjs';
import { MAX_FEE_CEILING_TINYBARS, hbarOf, lookupAccount, parseMaxFee } from './mainnet.mjs';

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

/** The SDK this package pins (package.json) and the name it shipped under before the Hiero transfer, accepted as a fallback when it is what a fork has installed. */
export const SDK_PACKAGE = '@hiero-ledger/sdk';
export const SDK_LEGACY_PACKAGE = '@hashgraph/sdk';
export const SDK_MISSING = `the write half needs ${SDK_PACKAGE}: run \`npm install\` inside packages/hcs-anchor (the envelope, the read-back, dry-run and every test work without it)`;

/**
 * Load the SDK (or take an injected one — tests pass a fake that records what would be sent). `@hiero-ledger/sdk` first (the name Hedera's docs direct new code to);
 * an installed `@hashgraph/sdk` is the legacy fallback — the same codebase under its pre-transfer name — so a fork that has it keeps working. `loadSdkInfo` says which one answered.
 */
/** The installed version of an SDK package (its package.json), or null — so a ledger/log line can name what answered (PAʻA L4-9); never throws. */
export function installedVersion(pkg) {
  try { return String(createRequire(import.meta.url)(`${pkg}/package.json`).version ?? null); } catch { return null; }
}

export async function loadSdk(sdk) {
  return (await loadSdkInfo(sdk)).sdk;
}
export async function loadSdkInfo(sdk) {
  if (sdk) return { sdk, package: null, version: null, legacy: false, injected: true };
  try { return { sdk: await import(SDK_PACKAGE), package: SDK_PACKAGE, version: installedVersion(SDK_PACKAGE), legacy: false, injected: false }; } catch { /* not installed under the Hiero name */ }
  try { return { sdk: await import(SDK_LEGACY_PACKAGE), package: SDK_LEGACY_PACKAGE, version: installedVersion(SDK_LEGACY_PACKAGE), legacy: true, injected: false }; } catch { /* not installed under the old name either */ }
  throw new AnchorError('sdk_missing', SDK_MISSING);
}

function privateKeyOf(S, operator) {
  switch (operator.keyType) {
    case 'der': return S.PrivateKey.fromStringDer(operator.privateKey);
    case 'ed25519': return S.PrivateKey.fromStringED25519(operator.privateKey);
    case 'ecdsa': return S.PrivateKey.fromStringECDSA(operator.privateKey);
    default: throw new AnchorError('bad_operator_file', 'unknown key type');
  }
}

function assertOperator(operator, network) {
  if (!operator || !(typeof operator.accountId === 'string' || operator.accountId === null) || typeof operator.privateKey !== 'string' || typeof operator.keyType !== 'string') throw new AnchorError('no_operator', 'a write needs the operator from readOperator({ file | fd })');
  if (operator.network && operator.network !== network) throw new AnchorError('network_mismatch', `the operator file says NETWORK=${operator.network}; this write is on ${network} — refused`);
}

/** The fee cap of one write, in tinybars (or null = the SDK default, testnet/previewnet only). A MAINNET write without a cap is refused (laws L16/L19). */
export function resolveMaxFee({ network, maxFee = null }) {
  if (maxFee === null || maxFee === undefined) {
    if (network === 'mainnet') throw new AnchorError('max_fee_required', 'a mainnet write needs --max-fee <HBAR>: the ceiling this one transaction may cost (`ohana-anchor preflight` prints the recommended cap)');
    return null;
  }
  if (typeof maxFee === 'bigint') {
    if (maxFee <= 0n || maxFee > MAX_FEE_CEILING_TINYBARS) throw new AnchorError('bad_max_fee', `the fee cap must be more than 0 and at most ${hbarOf(MAX_FEE_CEILING_TINYBARS)} HBAR`);
    return maxFee;
  }
  return parseMaxFee(String(maxFee));
}

const evmOf = (key) => `0x${String(key.publicKey.toEvmAddress()).replace(/^0x/i, '').toLowerCase()}`;
const isEcdsa = (key) => String(key?.type ?? '').toLowerCase() === 'secp256k1';

/**
 * WHO pays, checked on the public mirror before anything is signed (keyless GET). Skipped only on testnet/previewnet when the file names its ACCOUNT_ID.
 * → { accountId, resolved, state, completes_hollow_account, balance_tinybars }
 */
export async function resolvePayer({ network, operator, key, maxFeeTinybars = null, mirrorBase = null, fetchImpl }) {
  if (operator.accountId !== null && network !== 'mainnet') return { accountId: operator.accountId, resolved: false, state: null, completes_hollow_account: false, balance_tinybars: null };
  const ecdsa = isEcdsa(key);
  if (operator.accountId === null && !ecdsa) throw new AnchorError('bad_operator_file', 'ACCOUNT_ID can be left out only for an ECDSA secp256k1 key (it is resolved by the EVM address the key derives to)');
  const evm = ecdsa ? evmOf(key) : null;
  if (operator.evmAddress && operator.evmAddress !== evm) throw new AnchorError('key_mismatch', 'the PRIVATE_KEY does not derive to the EVM_ADDRESS written in the operator file');
  const acct = await lookupAccount(operator.accountId ?? evm, { network, base: mirrorBase, fetchImpl });
  if (acct.state === 'NOT_CREATED') throw new AnchorError('account_not_created', `no account exists for ${evm} on ${network} yet: send HBAR to that address first (\`ohana-anchor preflight --network ${network} --evm-address ${evm}\` prints the plan)`);
  if (acct.state === 'DELETED') throw new AnchorError('account_deleted', `account ${acct.account} is deleted on ${network}`);
  const ours = String(key.publicKey.toStringRaw()).replace(/^0x/i, '').toLowerCase();
  const matches = acct.state === 'HOLLOW' ? ecdsa && acct.evm_address === evm
    : acct.state === 'ECDSA' ? ecdsa && acct.public_key === ours
      : !ecdsa && acct.key_type === 'ED25519' && acct.public_key === ours;
  if (!matches) throw new AnchorError('key_mismatch', acct.state === 'HOLLOW' ? `account ${acct.account} is hollow: only the ECDSA key of ${acct.evm_address} can pay for (and so complete) it, and this key derives elsewhere` : `the key of account ${acct.account} on ${network} (${acct.key_type}) is not the operator file's key`);
  if (maxFeeTinybars !== null && acct.balance_tinybars < maxFeeTinybars) throw new AnchorError('insufficient_balance', `account ${acct.account} holds ${hbarOf(acct.balance_tinybars)} HBAR, less than the ${hbarOf(maxFeeTinybars)} HBAR fee cap: nothing was sent`);
  return { accountId: acct.account, resolved: true, state: acct.state, completes_hollow_account: acct.state === 'HOLLOW', balance_tinybars: acct.balance_tinybars };
}

/** A client whose operator pays. Always `close()` it. */
export async function makeClient({ network, operator, iMeanMainnet, env, sdk, maxFeeTinybars = null, mirrorBase = null, fetchImpl }) {
  assertWriteAllowed({ network, iMeanMainnet, env });
  assertOperator(operator, network);
  const S = await loadSdk(sdk);
  const key = privateKeyOf(S, operator);
  const payer = await resolvePayer({ network, operator, key, maxFeeTinybars, mirrorBase, fetchImpl });
  const client = S.Client.forName(network).setOperator(S.AccountId.fromString(payer.accountId), key);
  return { client, sdk: S, key, payer, close: () => { try { client.close(); } catch { /* already closed */ } } };
}
const capOf = (S, tinybars) => S.Hbar.fromTinybars(tinybars.toString());

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Create the anchor topic, ONCE (its id is then stored in the Reserve's public state and in the operator's notes).
 * No admin key is set: nobody — the ʻohana included — can alter or delete the topic afterwards. A submit key (the operator's) keeps strangers from writing into it.
 * `dryRun: true` prints the plan and touches no network (no operator needed).
 */
export async function createTopic({ network = DEFAULT_NETWORK, operator = null, memo = DEFAULT_MEMO, submitKey = true, iMeanMainnet = false, env, sdk, dryRun = false, maxFee = null, mirrorBase = null, fetchImpl } = {}) {
  assertWriteAllowed({ network, iMeanMainnet, env });
  if (typeof memo !== 'string' || Buffer.byteLength(memo, 'utf8') > MAX_MEMO_BYTES) throw new AnchorError('bad_memo', `topic memo must be a string of at most ${MAX_MEMO_BYTES} bytes`);
  const cap = dryRun && (maxFee === null || maxFee === undefined) ? null : resolveMaxFee({ network, maxFee });
  const plan = { action: 'topic-create', network, memo, submit_key: submitKey ? 'the operator key (only the operator may write)' : null, admin_key: null, operator_account: operator?.accountId ?? null, max_fee_hbar: cap === null ? null : hbarOf(cap), fee: 'the network fee of one TopicCreateTransaction, paid by the operator account in HBAR' };
  if (dryRun) return { dry_run: true, ...plan };
  const { client, sdk: S, key, payer, close } = await makeClient({ network, operator, iMeanMainnet, env, sdk, maxFeeTinybars: cap, mirrorBase, fetchImpl });
  try {
    const tx = new S.TopicCreateTransaction().setTopicMemo(memo);
    if (submitKey) tx.setSubmitKey(key); // the PrivateKey, as in the hedera-consensus-service skill (`.setSubmitKey(operatorKey)`) and as proven live on testnet 5 Dec 2026
    if (cap !== null) tx.setMaxTransactionFee(capOf(S, cap));
    const response = await tx.execute(client);
    const receipt = await response.getReceipt(client);
    const topic = receipt.topicId.toString();
    return { dry_run: false, ...plan, operator_account: payer.accountId, completes_hollow_account: payer.completes_hollow_account, topic, status: String(receipt.status), transaction_id: String(response.transactionId), hashscan: hashscanTopicUrl(network, topic) };
  } finally { close(); }
}

/**
 * Submit one envelope. `bytes` MUST be an ohatag/0.1 line (anything else is refused: this topic carries anchors only).
 * → { network, topic, sequence, consensus_timestamp (from the mirror; null if the mirror had not caught up), transaction_id, running_hash, hashscan, mirror_url }
 * `dryRun: true` returns the exact bytes and touches no network.
 */
export async function submitAnchor({ network = DEFAULT_NETWORK, topic, bytes, operator = null, iMeanMainnet = false, env, sdk, dryRun = false, readBack = { attempts: 4, delayMs: 2500 }, fetchImpl, maxFee = null, mirrorBase = null } = {}) {
  assertWriteAllowed({ network, iMeanMainnet, env });
  assertTopic(topic);
  if (!Buffer.isBuffer(bytes) || parseAnchor(bytes) === null || bytes.toString('ascii') !== bytes.toString('ascii').trim()) throw new AnchorError('bad_envelope', 'only an exact ohatag/0.1 line is ever submitted (build it with buildAnchor / receiptAnchor)');
  const cap = dryRun && (maxFee === null || maxFee === undefined) ? null : resolveMaxFee({ network, maxFee });
  const plan = { action: 'anchor', network, topic, bytes_ascii: bytes.toString('ascii'), bytes_base64: bytes.toString('base64'), bytes_length: bytes.length, operator_account: operator?.accountId ?? null, max_fee_hbar: cap === null ? null : hbarOf(cap), hashscan: hashscanTopicUrl(network, topic), fee: 'the network fee of one TopicMessageSubmitTransaction, paid by the operator account in HBAR' };
  if (dryRun) return { dry_run: true, ...plan };
  const { client, sdk: S, payer, close } = await makeClient({ network, operator, iMeanMainnet, env, sdk, maxFeeTinybars: cap, mirrorBase, fetchImpl });
  try {
    const tx = new S.TopicMessageSubmitTransaction().setTopicId(S.TopicId.fromString(topic)).setMessage(bytes);
    if (cap !== null) tx.setMaxTransactionFee(capOf(S, cap));
    const response = await tx.execute(client);
    const receipt = await response.getReceipt(client);
    const sequence = Number(String(receipt.topicSequenceNumber));
    if (!Number.isInteger(sequence) || sequence < 1) throw new AnchorError('bad_receipt', 'the network receipt carries no topic sequence number');
    const out = {
      dry_run: false, ...plan, operator_account: payer.accountId, completes_hollow_account: payer.completes_hollow_account, sequence, status: String(receipt.status), transaction_id: String(response.transactionId),
      running_hash: receipt.topicRunningHash ? Buffer.from(receipt.topicRunningHash).toString('hex') : null,
      consensus_timestamp: null, mirror_url: mirrorMessageUrl(network, topic, sequence),
    };
    // the consensus timestamp is the network's: read it from the public mirror, which lags a few seconds behind consensus
    const attempts = Number.isInteger(readBack?.attempts) ? readBack.attempts : 0;
    for (let i = 0; i < attempts; i++) {
      try {
        const m = await mirrorGet(`/api/v1/topics/${topic}/messages/${sequence}`, { network, fetchImpl });
        if (typeof m.consensus_timestamp === 'string') { out.consensus_timestamp = m.consensus_timestamp; out.hashscan_transaction = `https://hashscan.io/${network}/transaction/${m.consensus_timestamp}`; break; } // the pattern of https://docs.hedera.com/learn/core-concepts/transactions/index
      } catch { /* not indexed yet */ }
      if (i < attempts - 1) await sleep(readBack.delayMs ?? 2500);
    }
    return out;
  } finally { close(); }
}
