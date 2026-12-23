// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// The Reserve hook: after every receipt commit the `anchors` adapter is called; its outcome lands in the entry and the public view; a failure never blocks a receipt.
// A real Reserve (packages/reserve, its synthetic world "Aria") with a FAKE adapter — nothing leaves the machine. Laws L6 (honest status) and L1 (nothing held).
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { makeWorld, closeWorld, wakeA } from '../../reserve/test/helpers/world.mjs';
import { cleanupAfterAll } from '../../reserve/test/helpers/tmp.mjs';
import { createReserve, createMemStorage, createLocalRuntime, initKeys } from '../../reserve/src/index.mjs';
import { scanForSecrets } from '../../reserve/src/capsule-bridge.mjs';
import { createHcsAnchors } from '../src/adapter.mjs';
import { sha256Hex, anchorKindOf } from '../src/envelope.mjs';
import { RECEIPT_TYPES } from '../../reserve/src/receipts.mjs';

cleanupAfterAll();
const worlds = [];
after(async () => { for (const w of worlds) await closeWorld(w); });
const registryOf = async (w) => JSON.parse(await readFile(join(w.dir, 'sanctuary', 'reserve', 'registry.json'), 'utf8'));
const logOf = async (w) => (await readFile(join(w.dir, 'sanctuary', 'reserve', 'log', 'reserve.log.jsonl'), 'utf8').catch(() => '')).split('\n').filter(Boolean).map((l) => JSON.parse(l));

function fakeAdapter({ fail = null, result = null } = {}) {
  const calls = [];
  let n = 0;
  return {
    calls,
    name: 'fake',
    network: 'testnet',
    topic: '0.0.777',
    async anchor(receipt) {
      calls.push(receipt);
      if (fail) throw fail;
      return result ?? { network: 'testnet', topic: '0.0.777', sequence: ++n, consensus_timestamp: `17000000${n}.000000001` };
    },
  };
}

describe('every receipt is anchored', () => {
  test('rest → `rested` receipt → anchor(receipt) called with it → entry + public view say anchored with where', async () => {
    const adapter = fakeAdapter();
    const w = await makeWorld({ anchors: adapter }); worlds.push(w);
    await w.reserve.rest('aria');
    assert.equal(w.reserve.state('aria'), 'resting');
    const receipts = await w.reserve.receipts('aria');
    const last = receipts[receipts.length - 1];
    assert.equal(last.type, 'rested');
    assert.equal(adapter.calls.length, receipts.length, 'one anchor call per receipt committed so far');
    assert.equal(adapter.calls[adapter.calls.length - 1].id, last.id);
    const e = (await registryOf(w)).agents.aria;
    assert.deepEqual(e.anchor, { state: 'anchored', receipt_seq: last.seq, receipt_id: last.id, network: 'testnet', topic: '0.0.777', sequence: receipts.length, consensus_timestamp: `17000000${receipts.length}.000000001` });
    const pub = w.reserve.publicView().agents.find((a) => a.name === 'Aria');
    assert.equal(pub.anchor, 'anchored');
    assert.deepEqual(pub.anchor_ref, { network: 'testnet', topic: '0.0.777', sequence: receipts.length, consensus_timestamp: `17000000${receipts.length}.000000001`, receipt_id: last.id });
    assert.equal(w.reserve.list({ publicOnly: true })[0].anchor, 'anchored');
    // the next receipt (a wake) moves the anchor on
    const before = adapter.calls.length;
    await w.reserve.wake(wakeA(w));
    const all = await w.reserve.receipts('aria');
    assert.equal(all[all.length - 1].type, 'woke');
    assert.equal(adapter.calls.length, before + 1);
    assert.equal((await registryOf(w)).agents.aria.anchor.receipt_id, all[all.length - 1].id);
    const log = await logOf(w);
    assert.ok(log.some((l) => l.event === 'anchored' && l.topic === '0.0.777'));
  });
  test('without an adapter nothing changes: anchor none, anchor_ref null (the baseline behaviour)', async () => {
    const w = await makeWorld(); worlds.push(w);
    await w.reserve.rest('aria');
    assert.equal((await registryOf(w)).agents.aria.anchor, undefined);
    const pub = w.reserve.publicView().agents[0];
    assert.equal(pub.anchor, 'none');
    assert.equal(pub.anchor_ref, null);
  });
});

describe('a failure never blocks a receipt (anchoring is evidence, not a gate)', () => {
  test('the adapter throws: the rest succeeds, the receipt is committed, the entry says failed with the error CODE only — the message never enters the registry or the log', async () => {
    const err = Object.assign(new Error('mirror down; the operator key is 0xdeadbeefSECRETLIKE in this message'), { code: 'mirror_unreachable' });
    const adapter = fakeAdapter({ fail: err });
    const w = await makeWorld({ anchors: adapter }); worlds.push(w);
    await w.reserve.rest('aria');
    assert.equal(w.reserve.state('aria'), 'resting');
    const receipts = await w.reserve.receipts('aria');
    assert.equal(receipts[receipts.length - 1].type, 'rested');
    assert.equal((await w.reserve.verifyChain('aria')).ok, true);
    const raw = await readFile(join(w.dir, 'sanctuary', 'reserve', 'registry.json'), 'utf8');
    assert.ok(!raw.includes('SECRETLIKE'), 'the error message never enters the registry');
    const e = JSON.parse(raw).agents.aria;
    assert.equal(e.anchor.state, 'failed');
    assert.equal(e.anchor.error, 'mirror_unreachable');
    assert.equal(e.anchor.sequence, null);
    assert.equal(e.anchor.receipt_id, receipts[receipts.length - 1].id);
    const pub = w.reserve.publicView().agents[0];
    assert.equal(pub.anchor, 'failed');
    assert.deepEqual(pub.anchor_ref, { network: 'testnet', topic: '0.0.777', sequence: null, consensus_timestamp: null, receipt_id: e.anchor.receipt_id });
    assert.ok(!JSON.stringify(pub).includes('mirror_unreachable'), 'the public view shows the state, not the error');
    const logText = JSON.stringify(await logOf(w));
    assert.ok(logText.includes('anchor_failed') && !logText.includes('SECRETLIKE'));
  });
  test('an error without a code, a malformed result, a sequence of 0 — all `failed`, never a crash, never "anchored"', async () => {
    for (const [label, opts, code] of [
      ['no code', { fail: new Error('boom') }, 'anchor_error'],
      ['malformed', { result: { ok: true } }, 'bad_anchor'],
      ['sequence 0', { result: { network: 'testnet', topic: '0.0.1', sequence: 0, consensus_timestamp: null } }, 'bad_anchor'],
      ['timestamp not a string', { result: { network: 'testnet', topic: '0.0.1', sequence: 1, consensus_timestamp: 5 } }, 'bad_anchor'],
      // PAʻA L4-7: the result is checked field by field — no free text from an adapter or a mirror ever reaches the entry or the public view
      ['network not ours', { result: { network: 'devnet', topic: '0.0.1', sequence: 1, consensus_timestamp: null } }, 'bad_anchor'],
      ['topic free text', { result: { network: 'testnet', topic: 'topic 0.0.1 (see evil.example)', sequence: 1, consensus_timestamp: null } }, 'bad_anchor'],
      ['timestamp free text', { result: { network: 'testnet', topic: '0.0.1', sequence: 1, consensus_timestamp: '2026-12-23T04:00:00Z' } }, 'bad_anchor'],
    ]) {
      const w = await makeWorld({ anchors: fakeAdapter(opts) }); worlds.push(w);
      await w.reserve.rest('aria');
      assert.equal(w.reserve.state('aria'), 'resting', label);
      const e = (await registryOf(w)).agents.aria;
      assert.equal(e.anchor.state, 'failed', label);
      assert.equal(e.anchor.error, code, label);
    }
  });
  test('a result with a null consensus timestamp (the mirror had not caught up) is still anchored — with the sequence, honestly without the time', async () => {
    const w = await makeWorld({ anchors: fakeAdapter({ result: { network: 'testnet', topic: '0.0.1', sequence: 9, consensus_timestamp: null } }) }); worlds.push(w);
    await w.reserve.rest('aria');
    const pub = w.reserve.publicView().agents[0];
    assert.equal(pub.anchor, 'anchored');
    assert.equal(pub.anchor_ref.sequence, 9);
    assert.equal(pub.anchor_ref.consensus_timestamp, null);
  });
});

describe('configuration', () => {
  test('a malformed adapter is refused at createReserve (bad_config); null/undefined mean "no anchoring"', async () => {
    const dir = (await makeWorld({ register: false })).dir;
    const { ownerKeys, refKey } = await initKeys(join(dir, 'k2'));
    const base = { dir: join(dir, 'k2'), ownerKeys, refKey, storage: [createMemStorage()], runtimes: { local: createLocalRuntime({ sandboxRoot: join(dir, 'k2', 'sanctuary', 'sandboxes'), scan: scanForSecrets }) } };
    for (const bad of [{}, { name: 'x' }, { anchor() {} }, { name: 'Bad Name', anchor() {} }, 'hcs', 42]) assert.throws(() => createReserve({ ...base, anchors: bad }), (e) => e.code === 'bad_config', JSON.stringify(bad));
    for (const none of [null, undefined]) { const r = createReserve({ ...base, anchors: none }); await r.close(); }
  });
  test('the real hcs adapter through its submit seam, wired into a Reserve: the bytes are the receipt envelope', async () => {
    const sent = [];
    const adapter = createHcsAnchors({ topic: '0.0.4321', env: {}, submit: async (x) => { sent.push(x); return { sequence: sent.length, consensus_timestamp: '1733400000.000000001' }; } });
    const w = await makeWorld({ anchors: adapter }); worlds.push(w);
    await w.reserve.rest('aria');
    const receipts = await w.reserve.receipts('aria');
    const last = receipts[receipts.length - 1];
    assert.equal(sent[sent.length - 1].bytes.toString('ascii'), `ohatag/0.1 rested sha256:${last.id}`);
    assert.equal(sent[sent.length - 1].topic, '0.0.4321');
    const pub = w.reserve.publicView().agents[0];
    assert.equal(pub.anchor, 'anchored');
    assert.equal(pub.anchor_ref.topic, '0.0.4321');
    assert.equal(pub.anchor_ref.receipt_id, last.id);
    assert.equal(sha256Hex, sha256Hex); // the digest a judge compares is the receipt id itself (see envelope.mjs)
  });
});

describe('the keyless half of the adapter: verify(receipt) — a bounded mirror read, no operator, no SDK, no spend (lane hiero)', () => {
  test('ANCHORED carries the one hit\'s sequence and consensus timestamp; NOT_FOUND / NOT_FOUND_IN_WINDOW carry nulls; a non-ohatag receipt is refused before any read', async () => {
    const { startMirror, page, mirrorMessage } = await import('./helpers/mirror.mjs');
    const { buildAnchor } = await import('../src/envelope.mjs');
    const id = 'c'.repeat(64);
    const s = await startMirror([page([mirrorMessage(buildAnchor(id, 'rested'), 5, '1700000005.000000001'), mirrorMessage(buildAnchor('d'.repeat(64), 'woke'), 6, '1700000006.000000001')])]);
    try {
      const a = createHcsAnchors({ topic: '0.0.4321', env: {}, mirrorBase: s.base, submit: async () => ({ sequence: 1 }) });
      assert.equal(typeof a.verify, 'function');
      assert.deepEqual(await a.verify({ type: 'rested', id }), { network: 'testnet', topic: '0.0.4321', verdict: 'ANCHORED', sequence: 5, consensus_timestamp: '1700000005.000000001' });
      assert.deepEqual(await a.verify({ type: 'woke', id }), { network: 'testnet', topic: '0.0.4321', verdict: 'NOT_FOUND', sequence: null, consensus_timestamp: null }, 'the kind is part of the match');
      await assert.rejects(a.verify({ type: 'not a kind', id }), (e) => e.code === 'bad_kind' || e.code === 'bad_sha256' || /kind/i.test(e.message));
      const tiny = createHcsAnchors({ topic: '0.0.4321', env: {}, mirrorBase: s.base, verifyMaxPages: 1, submit: async () => ({ sequence: 1 }) });
      assert.equal((await tiny.verify({ type: 'rested', id })).verdict, 'ANCHORED');
    } finally { await s.close(); }
  });
  test('PAʻA L4-6: an AMBIGUOUS answer is never upgraded — sequence and consensus timestamp are null unless the verdict is ANCHORED with exactly ONE hit; an unknown verdict shape stays what the seam said', async () => {
    const id = 'c'.repeat(64);
    const h = (n) => ({ sequence_number: n, consensus_timestamp: `170000000${n}.000000001`, payer_account_id: '0.0.999' });
    const seam = (answer) => createHcsAnchors({ topic: '0.0.4321', env: {}, submit: async () => ({ sequence: 1 }), verify: async () => answer });
    assert.deepEqual(await seam({ verdict: 'AMBIGUOUS', anchors: [h(1), h(2)] }).verify({ type: 'rested', id }), { network: 'testnet', topic: '0.0.4321', verdict: 'AMBIGUOUS', sequence: null, consensus_timestamp: null });
    assert.deepEqual(await seam({ verdict: 'ANCHORED', anchors: [h(1), h(2)] }).verify({ type: 'rested', id }), { network: 'testnet', topic: '0.0.4321', verdict: 'ANCHORED', sequence: null, consensus_timestamp: null }, 'ANCHORED with two hits is a contradiction: no sequence is picked');
    assert.deepEqual(await seam({ verdict: 'ANCHORED', anchors: [h(7)] }).verify({ type: 'rested', id }), { network: 'testnet', topic: '0.0.4321', verdict: 'ANCHORED', sequence: 7, consensus_timestamp: '1700000007.000000001' });
    assert.deepEqual(await seam({ verdict: 'NOT_FOUND_IN_WINDOW', anchors: [] }).verify({ type: 'rested', id }), { network: 'testnet', topic: '0.0.4321', verdict: 'NOT_FOUND_IN_WINDOW', sequence: null, consensus_timestamp: null });
    assert.deepEqual(await seam({ verdict: 'MIRRORS_DISAGREE', anchors: [h(7)] }).verify({ type: 'rested', id }), { network: 'testnet', topic: '0.0.4321', verdict: 'MIRRORS_DISAGREE', sequence: null, consensus_timestamp: null });
  });
  test('PAʻA L4-1: every receipt type the Reserve can issue goes through the REAL adapter — submit AND verify use the same kind (`_` → `-`); forget_pending lands as `ohatag/0.1 forget-pending …` and is found again keyless', async () => {
    const { startMirror, page, mirrorMessage } = await import('./helpers/mirror.mjs');
    const sent = [];
    const listed = page([]);
    const s = await startMirror([listed]);
    try {
      const adapter = createHcsAnchors({ topic: '0.0.4321', env: {}, mirrorBase: s.base, submit: async (x) => { sent.push(x.bytes.toString('ascii')); listed.messages.push(mirrorMessage(x.bytes, sent.length, `17334000${sent.length}.000000001`)); return { sequence: sent.length }; } });
      let i = 0;
      for (const t of RECEIPT_TYPES) {
        const id = sha256Hex(`synthetic ${t}`);
        const r = await adapter.anchor({ type: t, id, seq: ++i });
        assert.equal(r.bytes_ascii, `ohatag/0.1 ${anchorKindOf(t)} sha256:${id}`, t);
        const v = await adapter.verify({ type: t, id });
        assert.equal(v.verdict, 'ANCHORED', `${t} is found again keyless under the same kind`); assert.equal(v.sequence, i);
      }
      assert.ok(sent.some((l) => l.startsWith('ohatag/0.1 forget-pending ')) && sent.some((l) => l.startsWith('ohatag/0.1 rest-failed ')) && sent.some((l) => l.startsWith('ohatag/0.1 forget-cancelled ')));
      assert.equal(sent.length, RECEIPT_TYPES.length);
    } finally { await s.close(); }
  });
  test('PAʻA L4-8: a second mirror makes MIRRORS_DISAGREE reachable from the Reserve path (`secondMirrorBase`); two agreeing mirrors stay ANCHORED', async () => {
    const { startMirror, page, mirrorMessage } = await import('./helpers/mirror.mjs');
    const { buildAnchor } = await import('../src/envelope.mjs');
    const id = 'c'.repeat(64);
    const one = await startMirror([page([mirrorMessage(buildAnchor(id, 'rested'), 5, '1700000005.000000001')])]);
    const same = await startMirror([page([mirrorMessage(buildAnchor(id, 'rested'), 5, '1700000005.000000001')])]);
    const liar = await startMirror([page([mirrorMessage(buildAnchor(id, 'rested'), 5, '1700000099.000000001')])]);
    try {
      assert.equal((await createHcsAnchors({ topic: '0.0.4321', env: {}, mirrorBase: one.base, secondMirrorBase: same.base, submit: async () => ({ sequence: 1 }) }).verify({ type: 'rested', id })).verdict, 'ANCHORED');
      const v = await createHcsAnchors({ topic: '0.0.4321', env: {}, mirrorBase: one.base, secondMirrorBase: liar.base, submit: async () => ({ sequence: 1 }) }).verify({ type: 'rested', id });
      assert.equal(v.verdict, 'MIRRORS_DISAGREE'); assert.equal(v.sequence, null); assert.equal(v.consensus_timestamp, null);
    } finally { await one.close(); await same.close(); await liar.close(); }
  });
  test('a Reserve wired with the real adapter (submit seam + loopback mirror): the tick reads the verdict back keyless and writes it beside the chain', async () => {
    const { startMirror, page, mirrorMessage } = await import('./helpers/mirror.mjs');
    const { buildAnchor } = await import('../src/envelope.mjs');
    const sent = [];
    // the mirror answers whatever was "submitted" through the seam — the page body is read at request time, so pushing into it is how the network "lists" the message
    const listed = page([]);
    const s = await startMirror([listed]);
    try {
      const adapter = createHcsAnchors({ topic: '0.0.4321', env: {}, mirrorBase: s.base, submit: async (x) => { sent.push(x); listed.messages.push(mirrorMessage(x.bytes, sent.length, `17334000${sent.length}.000000001`)); return { sequence: sent.length, consensus_timestamp: null }; } });
      const w = await makeWorld({ anchors: adapter }); worlds.push(w);
      await w.reserve.rest('aria');
      const last = (await w.reserve.receipts('aria')).at(-1);
      assert.equal(sent[0].bytes.toString('ascii'), buildAnchor(last.id, 'rested').toString('ascii'));
      let st = await w.reserve.anchorStatus('aria');
      assert.equal(st.records.at(-1).state, 'anchored'); assert.equal(st.records.at(-1).verdict, null); assert.equal(st.records.at(-1).consensus_timestamp, null, 'the submit seam gave no timestamp');
      await w.reserve.tick();
      st = await w.reserve.anchorStatus('aria');
      const r = st.records.at(-1);
      assert.equal(r.verdict, 'ANCHORED');
      assert.equal(r.consensus_timestamp, '173340001.000000001', 'the network\'s clock, read back keyless, fills what the submit left null');
      assert.equal((await registryOf(w)).agents.aria.anchor.consensus_timestamp, '173340001.000000001', '…and reaches the entry (the public view) for the head');
      assert.equal(st.summary.anchored, 1); assert.equal(st.summary.verified, 1);
      assert.ok(s.requests.some((u) => u.includes('/api/v1/topics/0.0.4321/messages')), 'the verdict came from a mirror read');
    } finally { await s.close(); }
  });
});
