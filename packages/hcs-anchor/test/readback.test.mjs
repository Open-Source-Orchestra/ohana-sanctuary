// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// The keyless read-back against a loopback mirror that speaks the real REST shape and fails closed. Offline. Also replays a recorded page of a busy public
// mainnet topic (test/fixtures, with the response's own consensus timestamps). Every digest here is synthetic.
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildAnchor, sha256Hex, AnchorError } from '../src/envelope.mjs';
import { MIRRORS, EXIT, USER_AGENT, hashscanTopicUrl, mirrorMessageUrl, mirrorGet, topicMessages, verifyAnchor, verdictExit, compareChain } from '../src/readback.mjs';
import { startMirror, page, mirrorMessage } from './helpers/mirror.mjs';

const PKG = join(dirname(fileURLToPath(import.meta.url)), '..');
const SHA_A = sha256Hex('a rest receipt');
const SHA_B = sha256Hex('a wake receipt');
const servers = [];
const serve = async (pages, opts) => { const s = await startMirror(pages, opts); servers.push(s); return s; };
after(async () => { for (const s of servers) await s.close(); });
const code = (c) => (e) => e instanceof AnchorError && e.code === c;

describe('URLs a judge clicks (no network)', () => {
  test('HashScan topic page and the raw mirror message URL; bad inputs refused', () => {
    assert.equal(hashscanTopicUrl('testnet', '0.0.1234'), 'https://hashscan.io/testnet/topic/0.0.1234');
    assert.equal(hashscanTopicUrl('mainnet', '0.0.368908'), 'https://hashscan.io/mainnet/topic/0.0.368908');
    assert.equal(mirrorMessageUrl('testnet', '0.0.1234', 7), `${MIRRORS.testnet}/api/v1/topics/0.0.1234/messages/7`);
    assert.throws(() => hashscanTopicUrl('devnet', '0.0.1'), code('bad_network'));
    assert.throws(() => hashscanTopicUrl('testnet', '1234'), code('bad_topic'));
    assert.throws(() => mirrorMessageUrl('testnet', '0.0.1', 0), code('bad_sequence'));
  });
});

describe('against a loopback mirror', () => {
  test('ANCHORED: the documented path is asked, with our honest User-Agent; exit 0', async () => {
    const s = await serve([page([mirrorMessage(buildAnchor(SHA_A, 'rested'), 42, '1000.000000001')])]);
    const r = await verifyAnchor({ sha256: SHA_A, topic: '0.0.1234', kind: 'rested', base: s.base });
    assert.equal(r.verdict, 'ANCHORED');
    assert.equal(r.anchors[0].sequence_number, 42);
    assert.equal(r.anchors[0].consensus_timestamp, '1000.000000001');
    assert.equal(r.expected_bytes_ascii, `ohatag/0.1 rested sha256:${SHA_A}`);
    assert.equal(verdictExit(r), EXIT.ANCHORED);
    assert.equal(s.seenUa, USER_AGENT);
    assert.match(s.requests[0], /^\/api\/v1\/topics\/0\.0\.1234\/messages\?limit=100&order=desc$/);
  });
  test('an UPPERCASE digest asks for the same anchor', async () => {
    const s = await serve([page([mirrorMessage(buildAnchor(SHA_A, 'rested'), 1, '1')])]);
    assert.equal((await verifyAnchor({ sha256: SHA_A.toUpperCase(), topic: '0.0.1234', base: s.base })).verdict, 'ANCHORED');
  });
  test('kind must match when given; without a kind any kind matches', async () => {
    const s = await serve([page([mirrorMessage(buildAnchor(SHA_A, 'bless'), 7, '1')])]);
    assert.equal((await verifyAnchor({ sha256: SHA_A, topic: '0.0.1234', kind: 'rested', base: s.base })).verdict, 'NOT_FOUND');
    assert.equal((await verifyAnchor({ sha256: SHA_A, topic: '0.0.1234', kind: 'bless', base: s.base })).verdict, 'ANCHORED');
    assert.equal((await verifyAnchor({ sha256: SHA_A, topic: '0.0.1234', base: s.base })).verdict, 'ANCHORED');
  });
  test('NOT_FOUND over a fully read topic; noise and undecodable rows are skipped, never fatal; exit 10', async () => {
    const s = await serve([page([
      mirrorMessage(buildAnchor(SHA_B, 'rested'), 1, '1'),
      mirrorMessage(Buffer.from('a human wrote this in HashScan'), 2, '2'),
      { sequence_number: 3, consensus_timestamp: '3', message: 'not base64!!' },
      { sequence_number: 4, consensus_timestamp: '4' },
      'not even an object',
    ])]);
    const r = await verifyAnchor({ sha256: SHA_A, topic: '0.0.1234', base: s.base });
    assert.equal(r.verdict, 'NOT_FOUND');
    assert.equal(r.scan_window.truncated, false);
    assert.equal(r.scan_window.newest_seq, 2);
    assert.equal(r.scanned_messages, 2);
    assert.equal(verdictExit(r), EXIT.NOT_FOUND);
  });
  test('a bounded scan never claims the whole topic: NOT_FOUND_IN_WINDOW, with the window printed', async () => {
    const pages = [page([mirrorMessage(buildAnchor(SHA_B, 'bless'), 3, '3')], '/api/v1/topics/0.0.1234/messages?page=2'), page([mirrorMessage(buildAnchor(SHA_B, 'bless'), 2, '2')])];
    const s = await serve(pages);
    assert.equal((await verifyAnchor({ sha256: SHA_A, topic: '0.0.1234', base: s.base })).verdict, 'NOT_FOUND'); // both pages read
    const r = await verifyAnchor({ sha256: SHA_A, topic: '0.0.1234', base: s.base, maxPages: 1 });
    assert.equal(r.verdict, 'NOT_FOUND_IN_WINDOW');
    assert.equal(r.scan_window.truncated, true);
    assert.deepEqual([r.scan_window.oldest_seq, r.scan_window.newest_seq], [3, 3]);
    assert.equal(verdictExit(r), EXIT.NOT_FOUND);
  });
  test('two anchors for one digest are AMBIGUOUS; exit 20', async () => {
    const body = buildAnchor(SHA_A, 'ledger');
    const s = await serve([page([mirrorMessage(body, 5, '1'), mirrorMessage(body, 9, '2')])]);
    const r = await verifyAnchor({ sha256: SHA_A, topic: '0.0.1234', base: s.base });
    assert.equal(r.verdict, 'AMBIGUOUS');
    assert.equal(r.anchors.length, 2);
    assert.equal(verdictExit(r), EXIT.AMBIGUOUS);
  });
  test('paging is followed through links.next', async () => {
    const s = await serve([page([mirrorMessage(buildAnchor(SHA_B, 'bless'), 2, '2')], '/api/v1/topics/0.0.1234/messages?page=2'), page([mirrorMessage(buildAnchor(SHA_A, 'bless'), 1, '1')])]);
    const r = await verifyAnchor({ sha256: SHA_A, topic: '0.0.1234', base: s.base });
    assert.equal(r.verdict, 'ANCHORED');
    assert.equal(r.scanned_messages, 2);
    assert.equal(s.requests.length, 2);
  });
  test('fail closed: 403, non-JSON, HTML, a wrong shape, an unreachable host, a 404 — every one is an honest failure (throws), never a verdict', async () => {
    const ok = [mirrorMessage(buildAnchor(SHA_A, 'rested'), 1, '1')];
    await assert.rejects(verifyAnchor({ sha256: SHA_A, topic: '0.0.1234', base: (await serve([page(ok)], { mode: 'forbidden' })).base }), code('mirror_http'));
    await assert.rejects(verifyAnchor({ sha256: SHA_A, topic: '0.0.1234', base: (await serve([page(ok)], { mode: 'garbage' })).base }), code('mirror_bad_json'));
    await assert.rejects(verifyAnchor({ sha256: SHA_A, topic: '0.0.1234', base: (await serve([page(ok)], { mode: 'html' })).base }), code('mirror_bad_json'));
    await assert.rejects(verifyAnchor({ sha256: SHA_A, topic: '0.0.1234', base: (await serve([{ messages: 'nope' }])).base }), code('mirror_bad_shape'));
    await assert.rejects(verifyAnchor({ sha256: SHA_A, topic: '0.0.1234', base: (await serve([[1, 2, 3]])).base }), code('mirror_bad_shape'));
    await assert.rejects(verifyAnchor({ sha256: SHA_A, topic: '0.0.1234', base: 'http://127.0.0.1:1' }), code('mirror_unreachable'));
    await assert.rejects(verifyAnchor({ sha256: SHA_A, topic: '0.0.9999', base: (await serve([page(ok)], { topic: '0.0.1234' })).base }), code('mirror_http'));
    for (const e of [verifyAnchor({ sha256: SHA_A, topic: '0.0.1234', base: (await serve([page(ok)], { mode: 'forbidden' })).base }).catch((x) => x)]) assert.equal(verdictExit(await e), EXIT.ERROR);
  });
  test('bad inputs are refused before any request', async () => {
    const s = await serve([page([])]);
    for (const bad of ['', '1234', '0.0', 'a.b.c', '0.0.1234/messages']) await assert.rejects(topicMessages(bad, { base: s.base }), code('bad_topic'));
    await assert.rejects(verifyAnchor({ sha256: 'zz', topic: '0.0.1234', base: s.base }), code('bad_sha256'));
    await assert.rejects(verifyAnchor({ sha256: SHA_A, topic: '0.0.1234', kind: 'Bad Kind', base: s.base }), code('bad_kind'));
    await assert.rejects(topicMessages('0.0.1234', { base: s.base, maxPages: 0 }), code('bad_window'));
    await assert.rejects(mirrorGet('/x', { network: 'devnet' }), code('bad_network'));
    assert.equal(s.requests.length, 0);
  });
  test('a second mirror must agree: agree → ANCHORED; a lie of 8 999 seconds → MIRRORS_DISAGREE (exit 30); a second mirror that is down is reported, not hidden', async () => {
    const body = buildAnchor(SHA_A, 'rested');
    const a = await serve([page([mirrorMessage(body, 42, '1000.000000001')])]);
    const b = await serve([page([mirrorMessage(body, 42, '1000.000000001')])]);
    const c = await serve([page([mirrorMessage(body, 42, '9999.999999999')])]);
    let r = await verifyAnchor({ sha256: SHA_A, topic: '0.0.1234', base: a.base, secondBase: b.base });
    assert.equal(r.verdict, 'ANCHORED');
    assert.equal(r.second_mirror.agree, true);
    r = await verifyAnchor({ sha256: SHA_A, topic: '0.0.1234', base: a.base, secondBase: c.base });
    assert.equal(r.verdict, 'MIRRORS_DISAGREE');
    assert.equal(verdictExit(r), EXIT.ERROR);
    r = await verifyAnchor({ sha256: SHA_A, topic: '0.0.1234', base: a.base, secondBase: 'http://127.0.0.1:1' });
    assert.equal(r.verdict, 'ANCHORED');
    assert.match(r.second_mirror.error, /mirror_unreachable/);
  });
  test('compareChain: one bounded read, every receipt id looked up by id AND type', async () => {
    const r1 = { seq: 1, type: 'rested', id: SHA_A };
    const r2 = { seq: 2, type: 'woke', id: SHA_B };
    const s = await serve([page([mirrorMessage(buildAnchor(SHA_A, 'rested'), 10, '1'), mirrorMessage(buildAnchor(SHA_B, 'rested'), 11, '2')])]);
    const r = await compareChain([r1, r2], { topic: '0.0.1234', base: s.base });
    assert.equal(r.receipts[0].verdict, 'ANCHORED');
    assert.equal(r.receipts[0].anchor.sequence_number, 10);
    assert.equal(r.receipts[1].verdict, 'NOT_FOUND', 'the woke receipt was anchored under the wrong kind');
    assert.deepEqual([r.anchored, r.not_found, r.window_truncated], [1, 1, false]);
    assert.equal(s.requests.length, 1);
    await assert.rejects(compareChain('nope', { topic: '0.0.1234', base: s.base }), code('bad_chain'));
  });
});

describe('a recorded page of a busy public mainnet topic (not ours), replayed from test/fixtures', () => {
  test('the response\'s own fields come through; a digest nobody anchored is NOT_FOUND_IN_WINDOW because the page has a next link', async () => {
    const fx = JSON.parse(readFileSync(join(PKG, 'test', 'fixtures', 'mirror-mainnet-0.0.368908-page.json'), 'utf8'));
    assert.equal(fx.topic, '0.0.368908');
    assert.ok(fx.response.links.next.includes('timestamp=lt:'), 'a real mirror pages by consensus timestamp');
    const s = await serve([fx.response]);
    const m = await topicMessages('0.0.368908', { base: s.base, maxPages: 1 });
    assert.equal(m.messages.length, fx.response.messages.length);
    assert.equal(m.truncated, true);
    assert.equal(m.newest_seq, fx.response.messages[0].sequence_number);
    assert.match(m.messages[0].consensus_timestamp, /^\d+\.\d{9}$/);
    const r = await verifyAnchor({ sha256: '0'.repeat(64), topic: '0.0.368908', base: s.base, maxPages: 1 });
    assert.equal(r.verdict, 'NOT_FOUND_IN_WINDOW');
    assert.equal(r.scanned_messages, fx.response.messages.length);
  });
});
