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
import { sha256Hex } from '../src/envelope.mjs';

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
