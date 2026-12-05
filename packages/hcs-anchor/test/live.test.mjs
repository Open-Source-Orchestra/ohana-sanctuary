// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// Live, keyless READS of public mirror nodes — only with OHANA_LIVE=1 (skipped and declared otherwise). Nothing is written, nothing is paid, no key exists here.
//   · mainnet: a busy public topic (0.0.368908, not ours) answers with messages and consensus timestamps; a digest nobody anchored is NOT_FOUND_IN_WINDOW (the topic is far
//     bigger than the window) — the verdict must match `truncated`.
//   · testnet: the ʻohana's own funded testnet account 0.0.11345895 (a public account id on a test network; its key lives only in the steward's vault) has transactions.
//   · if OHANA_ANCHOR_TOPIC is set (the topic sysadmin creates with the operator file), its messages are read and every ohatag line in it must parse.
// With OHANA_RECORD=1 the responses are saved under test/fixtures/live/ with their own consensus timestamps (evidence, never typed by hand).
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseAnchor } from '../src/envelope.mjs';
import { mirrorGet, topicMessages, verifyAnchor } from '../src/readback.mjs';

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
  test('testnet: the ʻohana anchor topic (OHANA_ANCHOR_TOPIC) carries only ohatag lines', { skip: skip || (process.env.OHANA_ANCHOR_TOPIC ? false : 'OHANA_ANCHOR_TOPIC not set (no topic of ours exists until sysadmin runs topic-create)') }, async () => {
    const topic = process.env.OHANA_ANCHOR_TOPIC;
    const r = await topicMessages(topic, { network: 'testnet' });
    assert.ok(r.messages.length > 0, 'the topic has at least one message');
    for (const m of r.messages) assert.ok(parseAnchor(m.raw), `message ${m.sequence_number} is an ohatag line`);
    record(`testnet-${topic}-messages.json`, { network: 'testnet', topic, truncated: r.truncated, messages: r.messages.map(({ raw, ...m }) => ({ ...m, ascii: raw.toString('ascii') })) });
  });
});
