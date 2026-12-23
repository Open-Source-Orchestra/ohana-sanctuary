// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// The Reserve anchors its OWN receipts (lane hiero, 23 Dec 2026): the policy `anchor: { enabled, network, topic, every: receipt | rest | daily }` in the registry,
// the anchorer injected (never stored), every attempt a line in the agent's anchor LEDGER beside the chain (sanctuary/reserve/anchors/<slug>.jsonl), the tick retrying
// what is owed and reading verdicts back keyless. THE LAWS: no receipt is ever issued because of an anchor · an anchor failure never blocks a wake (or a rest, a drill).
// Everything here runs against the REAL Reserve with a FAKE anchorer — nothing leaves the machine; the real adapter's seams are tested in packages/hcs-anchor/test.
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { appendFile, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeWorld, closeWorld, wakeA, START } from './helpers/world.mjs';
import { cleanupAfterAll } from './helpers/tmp.mjs';
import {
  createReserve, createFsStorage, createLocalRuntime, loadKeys, readRegistrySync,
  ANCHOR_EVERY, ANCHOR_RETRIES_PER_TICK, REST_ANCHORED_TYPES, DEFAULT_ANCHOR_POLICY, anchorPolicyProblems, normalizeAnchorPolicy, shouldAnchorOnCommit, reduceAnchorLedger, owedAnchors, summarizeAnchors, anchorDayOf,
} from '../src/index.mjs';
import { validateRegistry } from '../src/registry.mjs';
import { scanForSecrets } from '../src/capsule-bridge.mjs';

cleanupAfterAll();
const worlds = [];
after(async () => { for (const w of worlds) await closeWorld(w); });
const CLI = join(dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'reserve.mjs');
const cli = (args, opts = {}) => spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8', timeout: 60000, ...opts });
const registryOf = async (w) => JSON.parse(await readFile(join(w.dir, 'sanctuary', 'reserve', 'registry.json'), 'utf8'));
const ledgerPath = (w) => join(w.dir, 'sanctuary', 'reserve', 'anchors', 'aria.jsonl');
const receiptsPath = (w) => join(w.dir, 'sanctuary', 'reserve', 'receipts', 'aria.jsonl');
const ledgerLines = async (w) => (await readFile(ledgerPath(w), 'utf8').catch(() => '')).split('\n').filter(Boolean).map((l) => JSON.parse(l));
const logOf = async (w) => (await readFile(join(w.dir, 'sanctuary', 'reserve', 'log', 'reserve.log.jsonl'), 'utf8').catch(() => '')).split('\n').filter(Boolean).map((l) => JSON.parse(l));
const DAY = 24 * 3600 * 1000;

/** a fake anchorer: `down` makes anchor() throw; `verdicts` is what verify() answers (by receipt id), or a thrower; every call is counted */
function fakeAnchorer({ down = false, withVerify = true, verdicts = {}, verifyThrows = false } = {}) {
  const a = {
    name: 'fake', network: 'testnet', topic: '0.0.777', down, calls: [], verifies: [], n: 0, verdicts, verifyThrows,
    async anchor(receipt) {
      a.calls.push(receipt.id);
      if (a.down) throw Object.assign(new Error('topic unreachable; the key is 0xSECRETLIKE'), { code: 'mirror_unreachable' });
      a.n += 1;
      return { network: 'testnet', topic: '0.0.777', sequence: a.n, consensus_timestamp: `17000000${a.n}.000000001` };
    },
  };
  if (withVerify) a.verify = async (receipt) => {
    a.verifies.push(receipt.id);
    if (a.verifyThrows) throw Object.assign(new Error('mirror 503'), { code: 'mirror_unreachable' });
    const v = a.verdicts[receipt.id] ?? 'NOT_FOUND';
    return v === 'ANCHORED' ? { network: 'testnet', topic: '0.0.777', verdict: 'ANCHORED', sequence: 41, consensus_timestamp: '1700000041.000000001' } : { network: 'testnet', topic: '0.0.777', verdict: v, sequence: null, consensus_timestamp: null };
  };
  return a;
}
const rec = (type, id = 'a'.repeat(64)) => ({ type, id, seq: 1 });

describe('the pure rules (anchors.mjs)', () => {
  test('a policy is { enabled, network, topic, every }; anything else is named', () => {
    assert.deepEqual(anchorPolicyProblems({ enabled: true, network: 'testnet', topic: '0.0.1', every: 'receipt' }), []);
    assert.deepEqual(anchorPolicyProblems({ enabled: false, network: null, topic: null, every: 'daily' }), []);
    assert.match(anchorPolicyProblems({ enabled: 'yes', network: null, topic: null, every: 'rest' })[0], /enabled/);
    assert.match(anchorPolicyProblems({ enabled: true, network: 'devnet', topic: null, every: 'rest' })[0], /network/);
    assert.match(anchorPolicyProblems({ enabled: true, network: null, topic: 'topic-1', every: 'rest' })[0], /topic/);
    assert.match(anchorPolicyProblems({ enabled: true, network: null, topic: null, every: 'hourly' })[0], /every/);
    assert.match(anchorPolicyProblems({ enabled: true, network: null, topic: null, every: 'rest', operator: '/x' })[0], /operator/);
    assert.match(anchorPolicyProblems('x')[0], /object/);
    assert.deepEqual([...ANCHOR_EVERY], ['receipt', 'rest', 'daily']);
    assert.deepEqual(normalizeAnchorPolicy({ every: 'rest' }), { ...DEFAULT_ANCHOR_POLICY, every: 'rest' });
    assert.throws(() => normalizeAnchorPolicy({ every: 'weekly' }), { code: 'bad_options' });
    assert.throws(() => normalizeAnchorPolicy(null), { code: 'bad_options' });
  });
  test('every: receipt anchors all · rest anchors the rest set only · daily anchors once per UTC day of the Reserve clock (a failed one does not use the day up)', () => {
    const records = [];
    for (const t of ['rested', 'woke', 'drill', 'forgotten', 'forget_pending', 'forget_cancelled', 'retired', 'rest_failed', 'failover', 'quarantined', 'cleared']) {
      assert.equal(shouldAnchorOnCommit({ policy: { enabled: true, every: 'receipt' }, receipt: rec(t), records, nowMs: START }).anchor, true, t);
      assert.equal(shouldAnchorOnCommit({ policy: { enabled: true, every: 'rest' }, receipt: rec(t), records, nowMs: START }).anchor, REST_ANCHORED_TYPES.includes(t), t);
      assert.equal(shouldAnchorOnCommit({ policy: { enabled: false, every: 'receipt' }, receipt: rec(t), records, nowMs: START }).anchor, false, t);
    }
    assert.deepEqual([...REST_ANCHORED_TYPES], ['rested', 'retired', 'forgotten', 'forget_pending', 'forget_cancelled']);
    const daily = { enabled: true, every: 'daily' };
    assert.equal(shouldAnchorOnCommit({ policy: daily, receipt: rec('woke'), records: [], nowMs: START }).anchor, true);
    const landed = [{ state: 'anchored', ts: new Date(START).toISOString() }];
    assert.equal(shouldAnchorOnCommit({ policy: daily, receipt: rec('woke'), records: landed, nowMs: START + 3600_000 }).anchor, false);
    assert.equal(shouldAnchorOnCommit({ policy: daily, receipt: rec('woke'), records: landed, nowMs: START + DAY }).anchor, true, 'the next UTC day');
    assert.equal(shouldAnchorOnCommit({ policy: daily, receipt: rec('woke'), records: [{ state: 'failed', ts: new Date(START).toISOString() }], nowMs: START + 60_000 }).anchor, true, 'a failure does not use the day up');
    assert.equal(anchorDayOf(START), '2026-11-28');
  });
  test('the ledger reduces to the LAST line per receipt; attempts count pendings; a failed line after an anchored one wins; junk lines are skipped', () => {
    const id = 'b'.repeat(64);
    const lines = [
      { ts: '2026-12-23T04:00:00Z', receipt_seq: 1, receipt_id: id, type: 'rested', state: 'pending', network: 'testnet', topic: '0.0.1' },
      { ts: '2026-12-23T04:00:01Z', receipt_seq: 1, receipt_id: id, state: 'failed', error: 'mirror_unreachable' },
      { ts: '2026-12-23T04:10:00Z', receipt_seq: 1, receipt_id: id, state: 'pending', by: 'tick' },
      { ts: '2026-12-23T04:10:02Z', receipt_seq: 1, receipt_id: id, state: 'anchored', sequence: 7, consensus_timestamp: '1700.000000001', verdict: null },
      { ts: '2026-12-23T05:00:00Z', receipt_seq: 1, receipt_id: id, state: 'anchored', sequence: 7, consensus_timestamp: '1700.000000001', verdict: 'ANCHORED' },
      { nonsense: true }, 'string', null, { receipt_seq: 0, receipt_id: id, state: 'anchored' }, { receipt_seq: 2, receipt_id: 'c'.repeat(64), state: 'maybe' },
    ];
    const r = reduceAnchorLedger(lines);
    assert.equal(r.length, 1);
    assert.deepEqual(r[0], { receipt_seq: 1, receipt_id: id, type: 'rested', state: 'anchored', network: 'testnet', topic: '0.0.1', sequence: 7, consensus_timestamp: '1700.000000001', verdict: 'ANCHORED', error: null, attempts: 2, ts: '2026-12-23T05:00:00Z', by: 'tick' });
    assert.deepEqual(owedAnchors(r), []);
    assert.deepEqual(owedAnchors(reduceAnchorLedger(lines.slice(0, 4))).map((x) => x.verdict), [null], 'anchored without a verdict is owed a verify');
    assert.deepEqual(owedAnchors(reduceAnchorLedger(lines.slice(0, 4)), { verifyAnchored: false }), [], '…unless the anchorer cannot verify');
    assert.deepEqual(owedAnchors(reduceAnchorLedger(lines.slice(0, 2))).map((x) => x.state), ['failed']);
    assert.deepEqual(owedAnchors(reduceAnchorLedger(lines.slice(0, 3))).map((x) => x.state), ['pending'], 'a pending that is the last line = a crash leftover');
    assert.deepEqual(summarizeAnchors(r), { total: 1, anchored: 1, verified: 1, failed: 0, pending: 0 });
  });
  test('the registry refuses a malformed anchor block and never holds an operator', async () => {
    const w = await makeWorld(); worlds.push(w);
    const data = await registryOf(w);
    assert.throws(() => validateRegistry({ ...data, anchor: { enabled: true, network: 'testnet', topic: null, every: 'weekly' } }), { code: 'bad_registry' });
    assert.throws(() => validateRegistry({ ...data, anchor: { enabled: true, network: 'testnet', topic: null, every: 'rest', operator_file: '/x' } }), { code: 'bad_registry' });
    assert.throws(() => validateRegistry({ ...data, anchor: 'on' }), { code: 'bad_registry' });
    assert.ok(validateRegistry({ ...data, anchor: { enabled: true, network: 'testnet', topic: '0.0.1', every: 'rest' } }));
  });
});

describe('the policy on a Reserve', () => {
  test('default (nothing stored): an anchorer wired = every receipt (the event-week behaviour); setAnchorPolicy stores, merges, logs, issues no receipt', async () => {
    const a = fakeAnchorer();
    const w = await makeWorld({ anchors: a }); worlds.push(w);
    assert.deepEqual(w.reserve.anchorPolicy, { enabled: true, network: 'testnet', topic: '0.0.777', every: 'receipt' });
    assert.deepEqual(w.reserve.anchorer, { name: 'fake', network: 'testnet', topic: '0.0.777', can_verify: true });
    assert.equal((await registryOf(w)).anchor, undefined);
    const before = (await w.reserve.receipts('aria')).length;
    const p = await w.reserve.setAnchorPolicy({ every: 'rest' });
    assert.deepEqual(p, { enabled: true, network: 'testnet', topic: '0.0.777', every: 'rest' });
    assert.deepEqual((await registryOf(w)).anchor, p);
    assert.deepEqual(w.reserve.anchorPolicy, p);
    assert.equal((await w.reserve.receipts('aria')).length, before, 'a policy change issues no receipt');
    assert.ok((await logOf(w)).some((l) => l.event === 'anchor_policy' && l.every === 'rest'));
    await assert.rejects(w.reserve.setAnchorPolicy({ every: 'weekly' }), { code: 'bad_options' });
    await assert.rejects(w.reserve.setAnchorPolicy({ network: 'mainnet' }), { code: 'bad_config' }, 'the wired anchorer writes on testnet');
    await assert.rejects(w.reserve.setAnchorPolicy({ topic: '0.0.1' }), { code: 'bad_config' }, 'the wired anchorer writes into 0.0.777');
    assert.deepEqual(await w.reserve.setAnchorPolicy({ enabled: false, network: 'mainnet' }), { enabled: false, network: 'mainnet', topic: '0.0.777', every: 'rest' }, 'disabled, the mismatch is only stored');
  });
  test('without an anchorer: no policy = nothing happens (baseline); enabled = failed · no_anchorer, honestly, retried by the tick once one is wired', async () => {
    const w = await makeWorld(); worlds.push(w);
    await w.reserve.rest('aria');
    assert.equal((await registryOf(w)).agents.aria.anchor, undefined);
    assert.deepEqual(await ledgerLines(w), []);
    assert.equal(w.reserve.anchorer, null);
    await w.reserve.setAnchorPolicy({ enabled: true, network: 'testnet', topic: '0.0.777', every: 'receipt' });
    await w.reserve.wake(wakeA(w));
    const e = (await registryOf(w)).agents.aria;
    assert.equal(e.anchor.state, 'failed'); assert.equal(e.anchor.error, 'no_anchorer'); assert.equal(e.anchor.receipt_id, e.receipt_head.id);
    const st = await w.reserve.anchorStatus('aria');
    assert.deepEqual(st.summary, { total: 1, anchored: 0, verified: 0, failed: 1, pending: 0 });
    assert.equal(st.records[0].error, 'no_anchorer'); assert.equal(st.records[0].type, 'woke');
    // a second Reserve on the same directory, now with an anchorer: the tick pays the debt
    await w.reserve.close();
    const { ownerKeys, refKey } = await loadKeys(w.dir);
    const a = fakeAnchorer();
    const r2 = createReserve({ dir: w.dir, ownerKeys, refKey, runtimes: { local: createLocalRuntime({ sandboxRoot: w.sandboxRoot, scan: scanForSecrets, clock: w.clock }) }, storage: w.storageRoots.map((root) => createFsStorage({ root })), clock: w.clock, anchors: a });
    const nReceipts = (await r2.receipts('aria')).length;
    await r2.tick();
    assert.deepEqual(a.calls, [e.receipt_head.id]);
    const e2 = r2.get('aria');
    assert.equal(e2.anchor.state, 'anchored'); assert.equal(e2.anchor.sequence, 1); assert.equal(e2.anchor.receipt_id, e.receipt_head.id);
    assert.equal((await r2.receipts('aria')).length, nReceipts, 'no receipt is ever issued because of an anchor');
    const st2 = await r2.anchorStatus('aria');
    assert.equal(st2.records[0].state, 'anchored'); assert.equal(st2.records[0].by, 'tick'); assert.equal(st2.records[0].attempts, 2);
    await r2.close();
    w.reserve = { close: async () => {} };
  });
  test('enabled: false with an anchorer wired → nothing is handed over, anchor none', async () => {
    const a = fakeAnchorer();
    const w = await makeWorld({ anchors: a }); worlds.push(w);
    await w.reserve.setAnchorPolicy({ enabled: false });
    await w.reserve.rest('aria');
    await w.reserve.tick();
    assert.deepEqual(a.calls, []);
    assert.equal((await registryOf(w)).agents.aria.anchor, undefined);
    assert.equal(w.reserve.publicView().agents[0].anchor, 'none');
  });
});

describe('every: rest · daily', () => {
  test('rest: the rested receipt is anchored, the woke and drill receipts ride along (not handed over), the next rest anchors again — the chain links them', async () => {
    const a = fakeAnchorer();
    const w = await makeWorld({ anchors: a }); worlds.push(w);
    await w.reserve.setAnchorPolicy({ every: 'rest' });
    await w.reserve.rest('aria');
    const r1 = await w.reserve.receipts('aria');
    assert.deepEqual(a.calls, [r1.at(-1).id]);
    await w.reserve.wake(wakeA(w));
    await w.reserve.drill('aria');
    assert.equal(a.calls.length, 1, 'woke and drill ride along');
    const pub = w.reserve.publicView().agents[0];
    assert.equal(pub.anchor, 'anchored'); assert.equal(pub.anchor_ref.receipt_id, r1.at(-1).id, 'the public view names the LAST anchored receipt, honestly not the head');
    await w.reserve.tick();
    assert.equal(a.calls.length, 1, 'nothing owed: a ride-along is not a debt');
    await w.reserve.rest('aria');
    const r2 = await w.reserve.receipts('aria');
    assert.deepEqual(a.calls, [r1.at(-1).id, r2.at(-1).id]);
    assert.equal(r2.at(-1).prev, r2.at(-2).id, 'the second anchor covers the ride-alongs through prev');
  });
  test('daily: a UTC day\'s earliest commit anchors, the rest of the day rides along, the next day the tick anchors the head (and a commit that day anchors itself)', async () => {
    const a = fakeAnchorer();
    const w = await makeWorld({ anchors: a }); worlds.push(w);
    await w.reserve.setAnchorPolicy({ every: 'daily' });
    await w.reserve.rest('aria');
    assert.equal(a.calls.length, 1);
    w.clock.advance(3600_000);
    await w.reserve.wake(wakeA(w));
    await w.reserve.drill('aria');
    assert.equal(a.calls.length, 1, 'same UTC day: ride along');
    await w.reserve.tick();
    assert.equal(a.calls.length, 1, 'the tick does not anchor a head when today\'s anchor landed');
    w.clock.advance(DAY);
    const head = w.reserve.get('aria').receipt_head.id; // the drill receipt — the tick below also RESTS the idle agent, and that new `rested` rides along (today's anchor landed)
    await w.reserve.tick();
    assert.equal(a.calls.length, 2); assert.equal(a.calls.at(-1), head, 'the next day: the head, by the tick — before the tick\'s own rest');
    assert.notEqual(w.reserve.get('aria').receipt_head.id, head, 'the tick\'s own work (resting the idle agent) moved the head after the anchor duty — and that receipt rode along: today\'s anchor had landed');
    const st = await w.reserve.anchorStatus('aria');
    assert.equal(st.records.find((r) => r.receipt_id === head).by, 'tick');
    await w.reserve.tick();
    assert.equal(a.calls.length, 2, 'idempotent');
    w.clock.advance(DAY);
    await w.reserve.drill('aria');
    assert.equal(a.calls.length, 3, 'a commit on a fresh day anchors itself');
  });
});

describe('the ledger lives beside the chain', () => {
  test('every attempt is a line; the receipts file is byte-identical through anchoring, failing and retrying; the chain verifies; the error message never lands anywhere', async () => {
    const a = fakeAnchorer({ down: true });
    const w = await makeWorld({ anchors: a }); worlds.push(w);
    await w.reserve.rest('aria');
    const receiptsBytes = await readFile(receiptsPath(w));
    const lines = await ledgerLines(w);
    assert.deepEqual(lines.map((l) => l.state), ['pending', 'failed'].concat(lines.length > 2 ? lines.slice(2).map((l) => l.state) : []).slice(0, lines.length));
    assert.equal(lines.at(-1).state, 'failed'); assert.equal(lines.at(-1).error, 'mirror_unreachable'); assert.equal(lines.at(-1).by, 'commit');
    assert.ok(!JSON.stringify(lines).includes('SECRETLIKE') && !JSON.stringify(await logOf(w)).includes('SECRETLIKE') && !(await readFile(join(w.dir, 'sanctuary', 'reserve', 'registry.json'), 'utf8')).includes('SECRETLIKE'));
    for (const l of lines) assert.ok(['ts', 'receipt_seq', 'receipt_id', 'type', 'state', 'network', 'topic', 'by'].every((k) => k in l), Object.keys(l).join());
    a.down = false;
    const n = (await w.reserve.receipts('aria')).length;
    await w.reserve.tick();
    assert.equal((await w.reserve.receipts('aria')).length, n, 'no receipt is ever issued because of an anchor');
    assert.ok((await readFile(receiptsPath(w))).equals(receiptsBytes), 'the receipts file is byte-identical: anchor state lives beside the chain');
    assert.equal((await w.reserve.verifyChain('aria')).ok, true);
    const after = await ledgerLines(w);
    assert.deepEqual(after.slice(-2).map((l) => [l.state, l.by]), [['pending', 'tick'], ['anchored', 'tick']]);
    assert.equal(after.at(-1).sequence, 1);
    const e = (await registryOf(w)).agents.aria;
    assert.deepEqual(e.anchor, { state: 'anchored', receipt_seq: e.receipt_head.seq, receipt_id: e.receipt_head.id, network: 'testnet', topic: '0.0.777', sequence: 1, consensus_timestamp: '170000001.000000001' });
    assert.ok(!(await readFile(receiptsPath(w), 'utf8')).includes('"state"'), 'no anchor state inside a receipt line');
  });
  test('the ledger holds EVERY receipt\'s record, not only the head\'s: an old failure is retried and the entry (the head\'s mirror) is left to the head', async () => {
    const a = fakeAnchorer();
    const w = await makeWorld({ anchors: a }); worlds.push(w);
    await w.reserve.rest('aria');
    a.down = true;
    await w.reserve.wake(wakeA(w));             // #2 woke → failed
    a.down = false;
    await w.reserve.drill('aria');              // #3 drill → anchored (the head)
    let st = await w.reserve.anchorStatus('aria');
    assert.deepEqual(st.records.map((r) => r.state), ['anchored', 'failed', 'anchored']);
    const headAnchor = (await registryOf(w)).agents.aria.anchor;
    assert.equal(headAnchor.receipt_seq, 3);
    await w.reserve.tick();
    st = await w.reserve.anchorStatus('aria');
    assert.deepEqual(st.records.map((r) => r.state), ['anchored', 'anchored', 'anchored']);
    assert.equal(st.records[1].by, 'tick');
    assert.deepEqual((await registryOf(w)).agents.aria.anchor, headAnchor, 'retrying #2 never rewrites what the entry says about the head');
    assert.deepEqual(st.summary, { total: 3, anchored: 3, verified: 0, failed: 0, pending: 0 });
    assert.equal(st.spec, 'ohana-anchor-ledger/0.1');
  });
  test(`the tick is bounded: at most ${ANCHOR_RETRIES_PER_TICK} owed anchors per agent per tick, oldest first`, async () => {
    const a = fakeAnchorer({ down: true, withVerify: false });
    const w = await makeWorld({ anchors: a }); worlds.push(w);
    await w.reserve.rest('aria');
    for (let i = 0; i < 4; i++) { await w.reserve.wake(wakeA(w, { session: `s${i}` })); await w.reserve.rest('aria'); }
    let st = await w.reserve.anchorStatus('aria');
    assert.equal(st.summary.failed, 9);
    a.down = false;
    await w.reserve.tick();
    st = await w.reserve.anchorStatus('aria');
    assert.equal(st.summary.anchored, ANCHOR_RETRIES_PER_TICK);
    assert.deepEqual(st.records.slice(0, ANCHOR_RETRIES_PER_TICK).map((r) => r.state), Array(ANCHOR_RETRIES_PER_TICK).fill('anchored'), 'oldest first');
    for (let i = 0; i < 3; i++) await w.reserve.tick();
    assert.equal((await w.reserve.anchorStatus('aria')).summary.failed, 0);
  });
});

describe('keyless verdicts and crash leftovers', () => {
  test('an anchored record without a verdict is verified by the tick (keyless): ANCHORED is written beside it; a verify failure is logged and changes nothing', async () => {
    const a = fakeAnchorer();
    const w = await makeWorld({ anchors: a }); worlds.push(w);
    await w.reserve.rest('aria');
    const id = (await w.reserve.receipts('aria')).at(-1).id;
    a.verifyThrows = true;
    await w.reserve.tick();
    assert.deepEqual(a.verifies, [id]);
    assert.equal((await w.reserve.anchorStatus('aria')).records.at(-1).verdict, null);
    assert.ok((await logOf(w)).some((l) => l.event === 'anchor_verify_failed' && l.error === 'mirror_unreachable'));
    a.verifyThrows = false; a.verdicts[id] = 'ANCHORED';
    await w.reserve.tick();
    const r = (await w.reserve.anchorStatus('aria')).records.at(-1);
    assert.equal(r.verdict, 'ANCHORED'); assert.equal(r.state, 'anchored'); assert.equal(r.sequence, 41, 'the mirror\'s sequence is written beside the verdict: it is the network\'s own word, read keyless, and outranks what the submit path recorded');
    assert.equal((await w.reserve.anchorStatus('aria')).summary.verified, 1);
    await w.reserve.tick();
    assert.equal(a.verifies.length, 2, 'a verified record is not re-read');
  });
  test('the mirror says NOT_FOUND for a record the submit called anchored: recorded as what it is (anchored · NOT_FOUND), re-read next tick, never a receipt', async () => {
    const a = fakeAnchorer();
    const w = await makeWorld({ anchors: a }); worlds.push(w);
    await w.reserve.rest('aria');
    const n = (await w.reserve.receipts('aria')).length;
    await w.reserve.tick();
    const r = (await w.reserve.anchorStatus('aria')).records.at(-1);
    assert.equal(r.state, 'anchored'); assert.equal(r.verdict, 'NOT_FOUND');
    assert.equal((await w.reserve.receipts('aria')).length, n);
    assert.equal(w.reserve.publicView().agents[0].anchor, 'anchored');
  });
  test('a `pending` left by a crash is settled by a keyless verify FIRST: ANCHORED → no second submit; anything else → resubmitted', async () => {
    const a = fakeAnchorer({ withVerify: true });
    const w = await makeWorld({ anchors: a }); worlds.push(w);
    await w.reserve.rest('aria');
    const head = (await w.reserve.receipts('aria')).at(-1);
    // simulate the crash: a submit that never came back (the entry says pending, the ledger's last line is pending)
    await appendFile(ledgerPath(w), JSON.stringify({ ts: '2026-11-28T05:00:00Z', receipt_seq: head.seq, receipt_id: head.id, type: head.type, state: 'pending', network: 'testnet', topic: '0.0.777', by: 'commit' }) + '\n');
    const callsBefore = a.calls.length;
    a.verdicts[head.id] = 'ANCHORED';
    await w.reserve.tick();
    assert.equal(a.calls.length, callsBefore, 'the bytes had landed: no second submit');
    let r = (await w.reserve.anchorStatus('aria')).records.at(-1);
    assert.equal(r.state, 'anchored'); assert.equal(r.verdict, 'ANCHORED'); assert.equal(r.sequence, 41, 'the network\'s sequence from the mirror');
    // and the other way: a pending whose bytes never landed
    await appendFile(ledgerPath(w), JSON.stringify({ ts: '2026-11-28T06:00:00Z', receipt_seq: head.seq, receipt_id: head.id, type: head.type, state: 'pending', network: 'testnet', topic: '0.0.777', by: 'commit' }) + '\n');
    a.verdicts[head.id] = 'NOT_FOUND';
    await w.reserve.tick();
    assert.equal(a.calls.length, callsBefore + 1, 'resubmitted');
    r = (await w.reserve.anchorStatus('aria')).records.at(-1);
    assert.equal(r.state, 'anchored'); assert.equal(r.by, 'tick');
  });
  test('a torn last ledger line (a crash mid-append) is skipped; a ledger line for a receipt the chain does not hold is said (anchor_orphan), never "fixed"', async () => {
    const a = fakeAnchorer();
    const w = await makeWorld({ anchors: a }); worlds.push(w);
    await w.reserve.rest('aria');
    await appendFile(ledgerPath(w), JSON.stringify({ ts: '2026-11-28T05:00:00Z', receipt_seq: 9, receipt_id: 'f'.repeat(64), type: 'rested', state: 'failed', error: 'x', by: 'commit' }) + '\n{"ts":"2026-11-28T05:');
    const n = (await w.reserve.receipts('aria')).length;
    await w.reserve.tick();
    assert.ok((await logOf(w)).some((l) => l.event === 'anchor_orphan' && l.seq === 9));
    assert.equal((await w.reserve.receipts('aria')).length, n);
    assert.equal((await w.reserve.anchorStatus('aria')).records.length, 2);
  });
});

describe('THE LAWS', () => {
  test('an anchor failure never blocks a WAKE (nor a rest, a drill): the operation succeeds, its receipt is committed, the failure is written down — only its code', async () => {
    const a = fakeAnchorer({ down: true });
    const w = await makeWorld({ anchors: a }); worlds.push(w);
    await w.reserve.rest('aria');
    assert.equal(w.reserve.state('aria'), 'resting');
    const r = await w.reserve.wake(wakeA(w));
    assert.equal(w.reserve.state('aria'), 'active');
    assert.equal(r.receipt.type, 'woke');
    const e = (await registryOf(w)).agents.aria;
    assert.equal(e.anchor.state, 'failed'); assert.equal(e.anchor.error, 'mirror_unreachable'); assert.equal(e.anchor.receipt_id, r.receipt.id);
    const d = await w.reserve.drill('aria');
    assert.equal(d.type, 'drill'); assert.equal(d.drill.ok, true);
    assert.deepEqual((await w.reserve.anchorStatus('aria')).records.map((x) => x.state), ['failed', 'failed', 'failed']);
    assert.equal((await w.reserve.verifyChain('aria')).ok, true);
  });
  test('no receipt is ever issued because of an anchor: a tick that retries, verifies and anchors a daily head adds ledger lines and log lines, never a receipt line', async () => {
    const a = fakeAnchorer({ down: true });
    const w = await makeWorld({ anchors: a }); worlds.push(w);
    await w.reserve.setAnchorPolicy({ every: 'daily' });
    await w.reserve.rest('aria');
    const receiptsBefore = await readFile(receiptsPath(w));
    const types = (await w.reserve.receipts('aria')).map((r) => r.type);
    a.down = false;
    for (let i = 0; i < 3; i++) { w.clock.advance(DAY); const got = await w.reserve.tick(); assert.deepEqual(got, [], 'the tick returned no receipt'); }
    assert.ok((await readFile(receiptsPath(w))).equals(receiptsBefore));
    assert.deepEqual((await w.reserve.receipts('aria')).map((r) => r.type), types);
    assert.ok((await ledgerLines(w)).length >= 4);
  });
});

describe('the CLI: `reserve anchor`', () => {
  test('show (none stored) · set --enable --every rest --network --topic · a bad value is refused · --agent prints the ledger · the Reserve anchors BY ITSELF through --anchor-operator-file (a missing file = failed · bad_operator_source, honestly, the rest still rests)', async () => {
    const w = await makeWorld(); worlds.push(w);
    const dir = w.dir;
    const storage = w.storageRoots.flatMap((r) => ['--storage', `fs:${r}`]);
    let r = cli(['anchor', '--dir', dir, '--json']);
    assert.equal(r.status, 0, r.stderr); assert.deepEqual(JSON.parse(r.stdout), { policy: null });
    r = cli(['anchor', '--dir', dir, '--enable', '--every', 'rest', '--network', 'testnet', '--topic', '0.0.4242', '--json']);
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(JSON.parse(r.stdout).policy, { enabled: true, network: 'testnet', topic: '0.0.4242', every: 'rest' });
    assert.deepEqual(readRegistrySync(join(dir, 'sanctuary', 'reserve', 'registry.json')).anchor, { enabled: true, network: 'testnet', topic: '0.0.4242', every: 'rest' });
    r = cli(['anchor', '--dir', dir, '--every', 'weekly']);
    assert.equal(r.status, 1); assert.match(r.stderr, /bad_options/);
    r = cli(['anchor', '--dir', dir, '--enable', '--disable']);
    assert.equal(r.status, 2);
    r = cli(['anchor', '--dir', dir]);
    assert.equal(r.status, 0); assert.match(r.stdout, /ENABLED · every rest · network testnet · topic 0\.0\.4242/); assert.match(r.stdout, /operator is never stored/);
    // the Reserve by itself: rest through the CLI with an operator file that is not there → the rest succeeds, the ledger says failed · bad_operator_source
    r = cli(['rest', '--dir', dir, '--agent', 'aria', ...storage, '--anchor-operator-file', 'relative/operator.env']);
    assert.equal(r.status, 2, 'a relative path is a usage error');
    r = cli(['rest', '--dir', dir, '--agent', 'aria', ...storage, '--anchor-operator-file', join(dir, 'no-such-operator.env'), '--json']);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(JSON.parse(r.stdout).type, 'rested');
    r = cli(['anchor', '--dir', dir, '--agent', 'aria', '--json']);
    assert.equal(r.status, 0, r.stderr);
    const st = JSON.parse(r.stdout);
    assert.deepEqual(st.summary, { total: 1, anchored: 0, verified: 0, failed: 1, pending: 0 });
    assert.equal(st.records[0].error, 'bad_operator_source'); assert.equal(st.records[0].type, 'rested'); assert.equal(st.records[0].topic, '0.0.4242');
    r = cli(['anchor', '--dir', dir, '--agent', 'aria']);
    assert.match(r.stdout, /#\d+ rested failed · bad_operator_source/);
    // a 0644 operator file is refused by hcs-anchor's rule (law L2) — the wake still wakes (policy switched to every receipt so the woke receipt is handed over)
    r = cli(['anchor', '--dir', dir, '--every', 'receipt']);
    assert.equal(r.status, 0, r.stderr);
    const loose = join(dir, 'loose.env');
    await writeFile(loose, 'ACCOUNT_ID=0.0.1\nPRIVATE_KEY=' + 'ab'.repeat(32) + '\n', { mode: 0o644 });
    r = cli(['wake', '--dir', dir, '--agent', 'aria', ...storage, '--anchor-operator-file', loose, '--json']);
    assert.equal(r.status, 0, r.stderr);
    r = cli(['anchor', '--dir', dir, '--agent', 'aria', '--json']);
    assert.equal(JSON.parse(r.stdout).records.at(-1).error, 'key_perms');
    // the key itself never appears in the ledger, the log or the registry
    for (const f of ['anchors/aria.jsonl', 'log/reserve.log.jsonl', 'registry.json']) assert.ok(!(await readFile(join(dir, 'sanctuary', 'reserve', f), 'utf8')).includes('ab'.repeat(32)), f);
    // mainnet through the CLI is refused by hcs-anchor's gate at construction (exit 3, a law), before any receipt
    r = cli(['anchor', '--dir', dir, '--network', 'mainnet', '--topic', '0.0.4242', '--json']);
    assert.equal(r.status, 0);
    r = cli(['tick', '--dir', dir, ...storage, '--anchor-operator-file', loose], { env: { ...process.env, OHANA_MAINNET: '' } });
    assert.equal(r.status, 3, r.stderr); assert.match(r.stderr, /mainnet_refused/);
    r = cli(['anchor', '--dir', dir, '--agent', 'ghost']);
    assert.equal(r.status, 1); assert.match(r.stderr, /unknown_agent/);
  });
});
