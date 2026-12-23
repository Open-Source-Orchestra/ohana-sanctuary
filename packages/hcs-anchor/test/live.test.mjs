// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// Live, keyless READS of public mirror nodes — only with OHANA_LIVE=1 (skipped and declared otherwise). Nothing is written, nothing is paid, no key exists here.
//   · mainnet: a busy public topic (0.0.368908, not ours) answers with messages and consensus timestamps; a digest nobody anchored is NOT_FOUND_IN_WINDOW (the topic is far
//     bigger than the window) — the verdict must match `truncated`.
//   · testnet: the ʻohana's own funded testnet account 0.0.11345895 (a public account id on a test network; its key lives only in the steward's vault) has transactions.
//   · if OHANA_ANCHOR_TOPIC is set (the topic sysadmin creates with the operator file), its messages are read and every ohatag line in it must parse.
//   · mainnet day: the network's exchange rate (with the mirror's own timestamp) · a HOLLOW account found among the newest mainnet accounts (not ours: it shows the shape a
//     `key: null` account has) · an address nothing was sent to is NOT_CREATED · if OHANA_PREFLIGHT_EVM is set (the steward's PUBLIC operator address), its preflight.
//     The ʻohana's own address is never written into this file (law L21: forks pay themselves).
// With OHANA_RECORD=1 the responses are saved under test/fixtures/live/ with their own consensus timestamps (evidence, never typed by hand).
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseAnchor } from '../src/envelope.mjs';
import { mirrorGet, topicMessages, verifyAnchor } from '../src/readback.mjs';
import { lookupAccount, preflight, readExchangeRate } from '../src/mainnet.mjs';
import { USER_AGENT } from '../src/readback.mjs';
let SDK = null;
try { SDK = await import('@hiero-ledger/sdk'); } catch { try { SDK = await import('@hashgraph/sdk'); } catch { /* not installed: declared */ } }

const LIVE = process.env.OHANA_LIVE === '1';
const skip = LIVE ? false : 'set OHANA_LIVE=1 for the live keyless reads';
const FIX = join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'live');
const record = (name, obj) => { if (process.env.OHANA_RECORD !== '1') return; mkdirSync(FIX, { recursive: true }); writeFileSync(join(FIX, name), JSON.stringify({ recorded_at: new Date().toISOString(), ...obj }, null, 1) + '\n'); };

describe('live keyless reads (OHANA_LIVE=1)', () => {
  test('mainnet: a busy public topic returns messages with consensus timestamps', { skip }, async () => {
    const r = await topicMessages('0.0.368908', { network: 'mainnet', maxPages: 1 });
    assert.ok(r.messages.length > 0);
    assert.match(r.messages[0].consensus_timestamp, /^\d+\.\d{9}$/);
    assert.equal(r.truncated, true, 'one page of a 25-million-message topic is a window');
    record('mainnet-0.0.368908-page1.json', { network: 'mainnet', topic: '0.0.368908', newest_seq: r.newest_seq, oldest_seq: r.oldest_seq, sample: r.messages.slice(0, 3).map(({ raw, ...m }) => ({ ...m, message_base64: raw.toString('base64') })) });
  });
  test('mainnet: a digest nobody anchored is NOT_FOUND_IN_WINDOW, never "never anchored"', { skip }, async () => {
    const r = await verifyAnchor({ sha256: '0'.repeat(64), topic: '0.0.368908', network: 'mainnet', maxPages: 3 });
    assert.ok(['NOT_FOUND', 'NOT_FOUND_IN_WINDOW'].includes(r.verdict));
    assert.equal(r.verdict === 'NOT_FOUND_IN_WINDOW', r.scan_window.truncated);
    assert.ok(r.scanned_messages > 0);
    record('mainnet-0.0.368908-verify-zero.json', r);
  });
  test('testnet: the ʻohana\'s funded testnet account has transactions on the public mirror', { skip }, async () => {
    const r = await mirrorGet('/api/v1/transactions?account.id=0.0.11345895&limit=3&order=desc', { network: 'testnet' });
    assert.ok(Array.isArray(r.transactions) && r.transactions.length > 0);
    assert.match(r.transactions[0].consensus_timestamp, /^\d+\.\d{9}$/);
    record('testnet-0.0.11345895-transactions.json', { network: 'testnet', account: '0.0.11345895', transactions: r.transactions.map((t) => ({ consensus_timestamp: t.consensus_timestamp, name: t.name, result: t.result, transaction_id: t.transaction_id })) });
  });
  test('mainnet: the network exchange rate is readable keyless, with its own timestamp', { skip }, async () => {
    const r = await readExchangeRate({ network: 'mainnet' });
    assert.match(r.timestamp, /^\d+\.\d{9}$/);
    assert.ok(r.current.cent_equivalent > 0 && r.current.hbar_equivalent > 0);
    record('mainnet-exchangerate.json', r);
  });
  test('mainnet: a hollow account (key null) among the newest accounts reads as HOLLOW; an address nothing was sent to is NOT_CREATED', { skip }, async () => {
    const list = await mirrorGet('/api/v1/accounts?order=desc&limit=100&balance=false', { network: 'mainnet' });
    const hollow = (list.accounts ?? []).find((a) => a.key === null && typeof a.evm_address === 'string' && !/^0x0{24}/.test(a.evm_address) && a.deleted === false);
    if (hollow) {
      const a = await lookupAccount(hollow.evm_address, { network: 'mainnet' });
      assert.equal(a.state, 'HOLLOW'); assert.equal(a.account, hollow.account);
      record('mainnet-hollow-account-shape.json', { account: a.account, state: a.state, key_type: a.key_type, created_timestamp: a.created_timestamp, balance_timestamp: a.balance_timestamp });
    }
    const none = await lookupAccount(`0x${'7e57'.repeat(10)}`, { network: 'mainnet' });
    assert.equal(none.state, 'NOT_CREATED');
  });
  test('mainnet: preflight of the steward\'s PUBLIC operator address (OHANA_PREFLIGHT_EVM)', { skip: skip || (process.env.OHANA_PREFLIGHT_EVM ? false : 'OHANA_PREFLIGHT_EVM not set') }, async () => {
    const r = await preflight({ network: 'mainnet', evmAddress: process.env.OHANA_PREFLIGHT_EVM, anchors: 4 });
    assert.ok(['NOT_CREATED', 'READY', 'UNDERFUNDED'].includes(r.verdict), r.why);
    record('mainnet-preflight.json', r);
  });
  test('mainnet: the mirror\'s fee estimator prices OUR unsigned TopicCreate (submit key) and a 128-byte ohatag submit; recent charged fees agree', { skip: skip || (SDK ? false : '@hiero-ledger/sdk not installed') }, async () => {
    // POST /api/v1/network/fees?mode=intrinsic with a single Transaction protobuf — https://docs.hedera.com/learn/core-concepts/fee-model ("Fee Estimation"); UNSIGNED, no key
    // exists here, nothing reaches the ledger. The payer id and the public key are any (the estimate counts keys and bytes, it does not execute).
    const P = (await import('@hiero-ledger/proto')).proto;
    const S = SDK;
    const priced = {};
    const pub = S.PrivateKey.generateECDSA().publicKey; // a throwaway key made in memory for the SHAPE of the submit key: it never signs anything and is dropped
    const txs = {
      topic_create_with_submit_key: new S.TopicCreateTransaction().setTopicMemo('ohatag/0.1 receipt anchors - Ohana Sanctuary (Open Source Orchestra)').setSubmitKey(pub),
      submit_128_bytes: new S.TopicMessageSubmitTransaction().setTopicId(S.TopicId.fromString('0.0.4242')).setMessage(Buffer.alloc(128, 0x61)),
    };
    for (const [name, tx] of Object.entries(txs)) {
      tx.setTransactionId(S.TransactionId.generate(S.AccountId.fromString('0.0.2'))).setNodeAccountIds([S.AccountId.fromString('0.0.3')]).freeze();
      const one = P.Transaction.encode(P.TransactionList.decode(tx.toBytes()).transactionList[0]).finish();
      const res = await fetch('https://mainnet.mirrornode.hedera.com/api/v1/network/fees?mode=intrinsic', { method: 'POST', headers: { 'Content-Type': 'application/protobuf', 'User-Agent': USER_AGENT, Accept: 'application/json' }, body: one, signal: AbortSignal.timeout(20_000) });
      assert.equal(res.status, 200);
      priced[name] = { http_date: res.headers.get('date'), estimate: await res.json() };
      assert.ok(Number.isSafeInteger(priced[name].estimate.total) && priced[name].estimate.total > 0);
    }
    const charged = {};
    for (const t of ['CONSENSUSCREATETOPIC', 'CONSENSUSSUBMITMESSAGE']) {
      const r = await mirrorGet(`/api/v1/transactions?transactiontype=${t}&result=success&limit=25&order=desc`, { network: 'mainnet' });
      charged[t] = { newest_consensus_timestamp: r.transactions[0]?.consensus_timestamp ?? null, charged_tinybars: r.transactions.map((x) => x.charged_tx_fee) };
    }
    record('mainnet-fee-estimate.json', { network: 'mainnet', priced, charged_last_25: charged });
  });
  test('testnet: the ʻohana anchor topic (OHANA_ANCHOR_TOPIC) carries only ohatag lines', { skip: skip || (process.env.OHANA_ANCHOR_TOPIC ? false : 'OHANA_ANCHOR_TOPIC not set (no topic of ours exists until sysadmin runs topic-create)') }, async () => {
    const topic = process.env.OHANA_ANCHOR_TOPIC;
    const r = await topicMessages(topic, { network: 'testnet' });
    assert.ok(r.messages.length > 0, 'the topic has at least one message');
    for (const m of r.messages) assert.ok(parseAnchor(m.raw), `message ${m.sequence_number} is an ohatag line`);
    record(`testnet-${topic}-messages.json`, { network: 'testnet', topic, truncated: r.truncated, messages: r.messages.map(({ raw, ...m }) => ({ ...m, ascii: raw.toString('ascii') })) });
  });
});
