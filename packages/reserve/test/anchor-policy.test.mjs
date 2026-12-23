// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// The Reserve anchors its OWN receipts (lane hiero, 23 Dec 2026): the policy `anchor: { enabled, network, topic, every: receipt | rest | daily }` in the registry,
// the anchorer injected (never stored), every attempt a line in the agent's anchor LEDGER beside the chain (sanctuary/reserve/anchors/<slug>.jsonl), the tick retrying
// what is owed and reading verdicts back keyless. THE LAWS: no receipt is ever issued because of an anchor · an anchor failure never blocks a wake (or a rest, a drill).
// Everything here runs against the REAL Reserve with a FAKE anchorer — nothing leaves the machine; the real adapter's seams are tested in packages/hcs-anchor/test.
// After PAʻA's review of 23 Dec 2026 the fake goes through the REAL envelope builder (hcs-anchor receiptAnchor) on every anchor and verify, so a receipt type the envelope
// refuses can never hide behind a fake again (L4-1); the deadline (L4-2), the terminal class, the fair bounded queue (L4-3), the pending grace (L4-4), the day accounting (L4-5),
// the result shape (L4-7) and the SDK line (L4-9) have their tests below.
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
import { RECEIPT_TYPES } from '../src/receipts.mjs';
import { ANCHOR_TIMEOUT_MS, ANCHOR_TIMEOUT_MIN_MS, ANCHOR_TIMEOUT_MAX_MS, PENDING_GRACE_MS, RE_READ_FREE, anchorTimeoutOf, dailyLanded, reReadDue, reReadBackoffMs } from '../src/anchors.mjs';
import { receiptAnchor, anchorKindOf, parseAnchor, KIND_RE } from '../../hcs-anchor/src/envelope.mjs';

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

const NEVER = () => new Promise(() => {}); // a promise that never settles: the hung SDK
/**
 * a fake anchorer that goes through the REAL envelope builder (receiptAnchor — the exact rule the hcs adapter applies): `down` makes anchor() throw a transient code;
 * `terminalFor` (receipt types) makes it throw the envelope's terminal class; `hang` makes anchor() never settle; `verifyHang` the same for verify(); `verdicts` is what
 * verify() answers (by receipt id); `verifyThrows` a thrower; `sdk` is attached to every result (what the real adapter says once). Every call is counted; every submitted line is kept.
 */
function fakeAnchorer({ down = false, withVerify = true, verdicts = {}, verifyThrows = false, terminalFor = [], hang = false, verifyHang = false, sdk = undefined } = {}) {
  const a = {
    name: 'fake', network: 'testnet', topic: '0.0.777', down, hang, verifyHang, calls: [], lines: [], verifies: [], n: 0, verdicts, verifyThrows, terminalFor: new Set(terminalFor),
    async anchor(receipt) {
      a.calls.push(receipt.id);
      const bytes = receiptAnchor(receipt); // the real envelope: bad_kind · bad_sha256 · too_long · bad_receipt throw here with terminal: true, exactly as in the hcs adapter
      if (a.terminalFor.has(receipt.type)) throw Object.assign(new Error('kind must match …'), { code: 'bad_kind', terminal: true, name: 'AnchorError' });
      if (a.hang) return NEVER();
      if (a.down) throw Object.assign(new Error('topic unreachable; the key is 0xSECRETLIKE'), { code: 'mirror_unreachable' });
      a.n += 1; a.lines.push(bytes.toString('ascii'));
      return { network: 'testnet', topic: '0.0.777', sequence: a.n, consensus_timestamp: `17000000${a.n}.000000001`, ...(sdk === undefined ? {} : { sdk }) };
    },
  };
  if (withVerify) a.verify = async (receipt) => {
    a.verifies.push(receipt.id);
    receiptAnchor(receipt);
    if (a.verifyHang) return NEVER();
    if (a.verifyThrows) throw Object.assign(new Error('mirror 503'), { code: 'mirror_unreachable' });
    const v = a.verdicts[receipt.id] ?? 'NOT_FOUND';
    return v === 'ANCHORED' ? { network: 'testnet', topic: '0.0.777', verdict: 'ANCHORED', sequence: 41, consensus_timestamp: '1700000041.000000001' } : { network: 'testnet', topic: '0.0.777', verdict: v, sequence: null, consensus_timestamp: null };
  };
  return a;
}
const elapsed = async (fn) => { const t = Date.now(); const v = await fn(); return { ms: Date.now() - t, v }; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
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
    assert.deepEqual(r[0], { receipt_seq: 1, receipt_id: id, type: 'rested', state: 'anchored', network: 'testnet', topic: '0.0.1', sequence: 7, consensus_timestamp: '1700.000000001', verdict: 'ANCHORED', error: null, terminal: false, attempts: 2, verifies: 1, anchored_at: '2026-12-23T04:10:02Z', ts: '2026-12-23T05:00:00Z', by: 'tick' });
    assert.equal(r[0].anchored_at, '2026-12-23T04:10:02Z', 'anchored_at = the FIRST anchored line, not the later verdict line (L4-5)');
    assert.deepEqual(owedAnchors(r), []);
    assert.deepEqual(owedAnchors(reduceAnchorLedger(lines.slice(0, 4))).map((x) => x.verdict), [null], 'anchored without a verdict is owed a verify');
    assert.deepEqual(owedAnchors(reduceAnchorLedger(lines.slice(0, 4)), { verifyAnchored: false }), [], '…unless the anchorer cannot verify');
    assert.deepEqual(owedAnchors(reduceAnchorLedger(lines.slice(0, 2))).map((x) => x.state), ['failed']);
    assert.deepEqual(owedAnchors(reduceAnchorLedger(lines.slice(0, 3))).map((x) => x.state), ['pending'], 'a pending that is the last line = a crash leftover');
    assert.deepEqual(summarizeAnchors(r), { total: 1, anchored: 1, verified: 1, failed: 0, failed_terminal: 0, pending: 0 });
    assert.deepEqual(reduceAnchorLedger([{ ts: 'x', receipt_seq: 1, receipt_id: 'not-a-64-hex-id', state: 'failed', error: 'x' }]), [], 'a receipt_id that is not 64 hex is junk, never a record (L4-3)');
  });
  test('an anchored record is re-read while the mirror says NOT_FOUND / NOT_FOUND_IN_WINDOW — three times at once, then a doubling backoff up to a day, never given up; ANCHORED, AMBIGUOUS, MIRRORS_DISAGREE end the reads (found by the live run of 23 Dec 2026)', () => {
    const id = 'c'.repeat(64);
    const base = { receipt_seq: 1, receipt_id: id, type: 'rested', network: 'testnet', topic: '0.0.1', sequence: 5 };
    const t0 = Date.parse('2026-12-23T05:56:00Z');
    const lines = (verdicts) => [{ ...base, ts: new Date(t0).toISOString(), state: 'anchored', verdict: null }, ...verdicts.map((v, i) => ({ ...base, ts: new Date(t0 + (i + 1) * 1000).toISOString(), state: 'anchored', verdict: v, by: 'tick' }))];
    const at = (verdicts, plusMs) => owedAnchors(reduceAnchorLedger(lines(verdicts)), { nowMs: t0 + verdicts.length * 1000 + plusMs }).length === 1;
    assert.equal(reduceAnchorLedger(lines(['NOT_FOUND', 'NOT_FOUND'])).at(0).verifies, 2);
    assert.equal(at([], 0), true, 'no verdict yet: due');
    assert.equal(at(['NOT_FOUND'], 0), true, 'after the first NOT_FOUND: due at once (the mirror lags seconds)');
    assert.equal(at(['NOT_FOUND', 'NOT_FOUND', 'NOT_FOUND'], 0), true, `the first ${RE_READ_FREE} re-reads are free`);
    assert.equal(at(['NOT_FOUND', 'NOT_FOUND', 'NOT_FOUND', 'NOT_FOUND'], 0), false, 'the fourth waits');
    assert.equal(at(['NOT_FOUND', 'NOT_FOUND', 'NOT_FOUND', 'NOT_FOUND'], 60_000), true, '… one minute');
    assert.equal(at(['NOT_FOUND', 'NOT_FOUND', 'NOT_FOUND', 'NOT_FOUND', 'NOT_FOUND_IN_WINDOW'], 60_000), false);
    assert.equal(at(['NOT_FOUND', 'NOT_FOUND', 'NOT_FOUND', 'NOT_FOUND', 'NOT_FOUND_IN_WINDOW'], 120_000), true, '… then two');
    assert.equal(reReadBackoffMs(0), 0); assert.equal(reReadBackoffMs(RE_READ_FREE), 0); assert.equal(reReadBackoffMs(RE_READ_FREE + 1), 60_000); assert.equal(reReadBackoffMs(RE_READ_FREE + 3), 240_000); assert.equal(reReadBackoffMs(40), 86_400_000, 'capped at a day');
    assert.equal(at(['ANCHORED'], 0), false, 'ANCHORED: done');
    assert.equal(at(['NOT_FOUND', 'AMBIGUOUS'], 86_400_000), false, 'AMBIGUOUS is final');
    assert.equal(at(['MIRRORS_DISAGREE'], 86_400_000), false, 'MIRRORS_DISAGREE is final');
    assert.equal(reReadDue({ state: 'failed', verdict: null }, t0), false);
    assert.equal(reReadDue({ state: 'anchored', verdict: 'NOT_FOUND', verifies: 9, ts: 'garbage' }, t0), true, 'an unreadable ts never blocks a re-read');
  });
  test('the terminal class: a failed line with terminal: true is terminal — never owed, counted apart; a later state clears it (L4-1)', () => {
    const id = 'd'.repeat(64);
    const perm = reduceAnchorLedger([{ ts: '2026-12-23T04:00:00Z', receipt_seq: 2, receipt_id: id, type: 'forget_pending', state: 'pending' }, { ts: '2026-12-23T04:00:01Z', receipt_seq: 2, receipt_id: id, state: 'failed', error: 'bad_kind', terminal: true }]);
    assert.equal(perm[0].terminal, true); assert.equal(perm[0].error, 'bad_kind');
    assert.deepEqual(owedAnchors(perm), [], 'a terminal failure is never owed');
    assert.deepEqual(summarizeAnchors(perm), { total: 1, anchored: 0, verified: 0, failed: 1, failed_terminal: 1, pending: 0 });
    const transient = reduceAnchorLedger([{ ts: 'x', receipt_seq: 2, receipt_id: id, state: 'failed', error: 'mirror_unreachable' }]);
    assert.equal(transient[0].terminal, false); assert.equal(owedAnchors(transient).length, 1);
    const later = reduceAnchorLedger([{ ts: 'x', receipt_seq: 2, receipt_id: id, state: 'failed', error: 'bad_kind', terminal: true }, { ts: 'y', receipt_seq: 2, receipt_id: id, state: 'anchored', sequence: 3 }]);
    assert.equal(later[0].terminal, false);
  });
  test('the owed queue is FAIR and bounded in order: failed → crash-left pending → unverified; least-tried first, then oldest; terminal and verified skipped (L4-3)', () => {
    const mk = (seq, state, attempts, extra = {}) => ({ receipt_seq: seq, receipt_id: String(seq).padStart(64, '0'), state, attempts, verdict: null, terminal: false, ...extra });
    const records = [mk(1, 'anchored', 1), mk(2, 'failed', 5), mk(3, 'pending', 1), mk(4, 'failed', 1), mk(5, 'failed', 1, { terminal: true }), mk(6, 'anchored', 1, { verdict: 'ANCHORED' }), mk(7, 'failed', 2)];
    assert.deepEqual(owedAnchors(records).map((r) => r.receipt_seq), [4, 7, 2, 3, 1], 'failed by attempts (1, 2, 5), then the pending, then the unverified anchored; #5 (terminal) and #6 (verified) never');
    assert.deepEqual(owedAnchors(records, { verifyAnchored: false }).map((r) => r.receipt_seq), [4, 7, 2, 3]);
    assert.deepEqual(owedAnchors(records).slice(0, ANCHOR_RETRIES_PER_TICK).map((r) => r.receipt_seq), [4, 7, 2], 'the record that failed 5 times still gets its turn before the pending — but after the fresher failures');
  });
  test('every receipt type the Reserve can issue is anchorable through the REAL envelope — one source of truth (RECEIPT_TYPES), the kind on the wire maps _ → - (L4-1)', () => {
    const id = 'e'.repeat(64);
    for (const t of RECEIPT_TYPES) {
      const line = receiptAnchor({ type: t, id }).toString('ascii');
      assert.equal(line, `ohatag/0.1 ${anchorKindOf(t)} sha256:${id}`, t);
      assert.ok(KIND_RE.test(anchorKindOf(t)), `${t} → ${anchorKindOf(t)} is a valid kind`);
      assert.deepEqual(parseAnchor(line), { kind: anchorKindOf(t), sha256: id });
    }
    assert.deepEqual(RECEIPT_TYPES.filter((t) => t.includes('_')).map(anchorKindOf), ['rest-failed', 'forget-pending', 'forget-cancelled']);
    for (const t of REST_ANCHORED_TYPES) assert.ok(RECEIPT_TYPES.includes(t), `${t} in the rest set is a receipt type`);
    assert.equal(new Set(RECEIPT_TYPES.map(anchorKindOf)).size, RECEIPT_TYPES.length, 'the mapping keeps every type distinct');
  });
  test('the policy\'s deadline: timeout_ms optional, bounded, null drops it back to the default (L4-2)', () => {
    assert.equal(anchorTimeoutOf({}), ANCHOR_TIMEOUT_MS); assert.equal(anchorTimeoutOf(null), ANCHOR_TIMEOUT_MS); assert.equal(anchorTimeoutOf({ timeout_ms: 5000 }), 5000);
    assert.equal(ANCHOR_TIMEOUT_MS, 20_000); assert.equal(ANCHOR_TIMEOUT_MIN_MS, 1000); assert.equal(ANCHOR_TIMEOUT_MAX_MS, 600_000);
    assert.deepEqual(anchorPolicyProblems({ enabled: true, network: null, topic: null, every: 'rest', timeout_ms: 1000 }), []);
    assert.match(anchorPolicyProblems({ enabled: true, network: null, topic: null, every: 'rest', timeout_ms: 999 })[0], /timeout_ms/);
    assert.match(anchorPolicyProblems({ enabled: true, network: null, topic: null, every: 'rest', timeout_ms: 600_001 })[0], /timeout_ms/);
    assert.match(anchorPolicyProblems({ enabled: true, network: null, topic: null, every: 'rest', timeout_ms: '20000' })[0], /timeout_ms/);
    assert.deepEqual(normalizeAnchorPolicy({ timeout_ms: 2500 }), { ...DEFAULT_ANCHOR_POLICY, timeout_ms: 2500 });
    assert.deepEqual(normalizeAnchorPolicy({ timeout_ms: null }, { ...DEFAULT_ANCHOR_POLICY, timeout_ms: 2500 }), { ...DEFAULT_ANCHOR_POLICY });
    assert.throws(() => normalizeAnchorPolicy({ timeout_ms: 10 }), { code: 'bad_options' });
  });
  test('daily counts a day by the FIRST anchored line (anchored_at) and treats a pending written today as in flight (L4-5)', () => {
    const day1 = '2026-12-22T23:59:50Z'; const day2 = '2026-12-23T00:00:10Z';
    const verifiedToday = [{ state: 'anchored', anchored_at: day1, ts: day2 }];
    assert.equal(dailyLanded(verifiedToday, Date.parse(day2)), false, 'a verify line written today for yesterday\'s anchor does not use today up');
    assert.equal(dailyLanded(verifiedToday, Date.parse(day1)), true);
    assert.equal(dailyLanded([{ state: 'pending', ts: day2 }], Date.parse(day2)), true, 'a pending today is in flight today');
    assert.equal(dailyLanded([{ state: 'failed', ts: day2 }], Date.parse(day2)), false);
    assert.equal(dailyLanded([{ state: 'anchored', anchored_at: 'garbage', ts: day2 }], Date.parse(day2)), false, 'an unparsable day is no day');
    assert.equal(shouldAnchorOnCommit({ policy: { enabled: true, every: 'daily' }, receipt: rec('woke'), records: verifiedToday, nowMs: Date.parse(day2) }).anchor, true);
  });
  test('the registry refuses a malformed anchor block and never holds an operator', async () => {
    const w = await makeWorld(); worlds.push(w);
    const data = await registryOf(w);
    assert.throws(() => validateRegistry({ ...data, anchor: { enabled: true, network: 'testnet', topic: null, every: 'weekly' } }), { code: 'bad_registry' });
    assert.throws(() => validateRegistry({ ...data, anchor: { enabled: true, network: 'testnet', topic: null, every: 'rest', operator_file: '/x' } }), { code: 'bad_registry' });
    assert.throws(() => validateRegistry({ ...data, anchor: 'on' }), { code: 'bad_registry' });
    assert.throws(() => validateRegistry({ ...data, anchor: { enabled: true, network: 'testnet', topic: null, every: 'rest', timeout_ms: 5 } }), { code: 'bad_registry' });
    assert.ok(validateRegistry({ ...data, anchor: { enabled: true, network: 'testnet', topic: '0.0.1', every: 'rest' } }));
    assert.ok(validateRegistry({ ...data, anchor: { enabled: true, network: 'testnet', topic: '0.0.1', every: 'rest', timeout_ms: 20000 } }));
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
    assert.deepEqual(st.summary, { total: 1, anchored: 0, verified: 0, failed: 1, failed_terminal: 0, pending: 0 });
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
    assert.deepEqual(st.summary, { total: 3, anchored: 3, verified: 0, failed: 0, failed_terminal: 0, pending: 0 });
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
  test('the mirror says NOT_FOUND for a record the submit called anchored: recorded as what it is (anchored · NOT_FOUND), RE-READ next tick (the mirror lags), ANCHORED when it catches up — never a receipt', async () => {
    const a = fakeAnchorer();
    const w = await makeWorld({ anchors: a }); worlds.push(w);
    await w.reserve.rest('aria');
    const id = (await w.reserve.receipts('aria')).at(-1).id;
    const n = (await w.reserve.receipts('aria')).length;
    await w.reserve.tick();
    let r = (await w.reserve.anchorStatus('aria')).records.at(-1);
    assert.equal(r.state, 'anchored'); assert.equal(r.verdict, 'NOT_FOUND'); assert.equal(r.verifies, 1);
    await w.reserve.tick();
    assert.equal(a.verifies.length, 2, 're-read next tick');
    a.verdicts[id] = 'ANCHORED';
    await w.reserve.tick();
    r = (await w.reserve.anchorStatus('aria')).records.at(-1);
    assert.equal(r.verdict, 'ANCHORED'); assert.equal(r.sequence, 41, 'the mirror caught up: the network\'s word lands beside the chain');
    await w.reserve.tick();
    assert.equal(a.verifies.length, 3, 'and then no more');
    assert.equal((await w.reserve.receipts('aria')).length, n);
    assert.equal(w.reserve.publicView().agents[0].anchor, 'anchored');
    // a mirror that never finds it: three reads at once, then the backoff holds (the clock does not move here), so the slot is free for others
    const b = fakeAnchorer();
    const w2 = await makeWorld({ anchors: b }); worlds.push(w2);
    await w2.reserve.rest('aria');
    for (let i = 0; i < 6; i++) await w2.reserve.tick();
    assert.equal(b.verifies.length, RE_READ_FREE + 1, 'the first read + three free re-reads, then the backoff');
    w2.clock.advance(60_000);
    await w2.reserve.tick();
    assert.equal(b.verifies.length, RE_READ_FREE + 2, 'a minute later: one more');
    assert.equal((await w2.reserve.anchorStatus('aria')).records.at(-1).verifies, RE_READ_FREE + 2);
  });
  test('a `pending` left by a crash is settled by a keyless verify FIRST: ANCHORED → no second submit; an exact NOT_FOUND on a pending older than the grace → resubmitted (L4-4)', async () => {
    const a = fakeAnchorer({ withVerify: true });
    const w = await makeWorld({ anchors: a }); worlds.push(w);
    await w.reserve.rest('aria');
    const head = (await w.reserve.receipts('aria')).at(-1);
    const old = new Date(START - 3600_000).toISOString().slice(0, 19) + 'Z'; // an hour before the Reserve's clock: well past PENDING_GRACE_MS
    // simulate the crash: a submit that never came back (the entry says pending, the ledger's last line is pending)
    await appendFile(ledgerPath(w), JSON.stringify({ ts: old, receipt_seq: head.seq, receipt_id: head.id, type: head.type, state: 'pending', network: 'testnet', topic: '0.0.777', by: 'commit' }) + '\n');
    const callsBefore = a.calls.length;
    a.verdicts[head.id] = 'ANCHORED';
    await w.reserve.tick();
    assert.equal(a.calls.length, callsBefore, 'the bytes had landed: no second submit');
    let r = (await w.reserve.anchorStatus('aria')).records.at(-1);
    assert.equal(r.state, 'anchored'); assert.equal(r.verdict, 'ANCHORED'); assert.equal(r.sequence, 41, 'the network\'s sequence from the mirror');
    // and the other way: a pending whose bytes never landed — NOT_FOUND (the whole topic read) and old enough
    await appendFile(ledgerPath(w), JSON.stringify({ ts: old, receipt_seq: head.seq, receipt_id: head.id, type: head.type, state: 'pending', network: 'testnet', topic: '0.0.777', by: 'commit' }) + '\n');
    a.verdicts[head.id] = 'NOT_FOUND';
    await w.reserve.tick();
    assert.equal(a.calls.length, callsBefore + 1, 'resubmitted');
    r = (await w.reserve.anchorStatus('aria')).records.at(-1);
    assert.equal(r.state, 'anchored'); assert.equal(r.by, 'tick');
  });
  test('a `pending` is NEVER resubmitted on a lagging mirror: NOT_FOUND inside the grace, NOT_FOUND_IN_WINDOW, AMBIGUOUS or a verify that failed leave it pending, said in the log — no duplicate line, ever (L4-4)', async () => {
    const a = fakeAnchorer({ withVerify: true });
    const w = await makeWorld({ anchors: a }); worlds.push(w);
    await w.reserve.rest('aria');
    const head = (await w.reserve.receipts('aria')).at(-1);
    const callsBefore = a.calls.length;
    const pendingLine = (ts) => JSON.stringify({ ts, receipt_seq: head.seq, receipt_id: head.id, type: head.type, state: 'pending', network: 'testnet', topic: '0.0.777', by: 'commit' }) + '\n';
    const young = new Date(START).toISOString().slice(0, 19) + 'Z';
    const old = new Date(START - PENDING_GRACE_MS - 1000).toISOString().slice(0, 19) + 'Z';
    for (const [ts, verdict, why] of [[young, 'NOT_FOUND', 'the mirror lags consensus by seconds'], [old, 'NOT_FOUND_IN_WINDOW', 'a bounded window is not "not anchored"'], [old, 'AMBIGUOUS', 'two lines already — a third would make it worse'], [old, 'MIRRORS_DISAGREE', 'the mirrors disagree: a human reads it']]) {
      await appendFile(ledgerPath(w), pendingLine(ts));
      a.verdicts[head.id] = verdict;
      await w.reserve.tick();
      assert.equal(a.calls.length, callsBefore, `${verdict}: ${why}`);
      const r = (await w.reserve.anchorStatus('aria')).records.at(-1);
      assert.equal(r.state, 'pending', verdict);
      assert.ok((await logOf(w)).some((l) => l.event === 'anchor_pending_wait' && l.verdict === verdict), `${verdict} said in the log`);
    }
    a.verifyThrows = true;
    await w.reserve.tick();
    assert.equal(a.calls.length, callsBefore, 'a verify that failed is no verdict: no resubmit');
    assert.ok((await logOf(w)).some((l) => l.event === 'anchor_pending_wait' && l.verdict === null));
    assert.equal(w.reserve.publicView().agents[0].anchor, 'anchored', 'the entry still says what the submit path said about the head');
    // without a verify on the anchorer, a pending older than the grace is resubmitted (there is nothing to ask)
    const b = fakeAnchorer({ withVerify: false });
    const w2 = await makeWorld({ anchors: b }); worlds.push(w2);
    await w2.reserve.rest('aria');
    const h2 = (await w2.reserve.receipts('aria')).at(-1);
    await appendFile(ledgerPath(w2), JSON.stringify({ ts: old, receipt_seq: h2.seq, receipt_id: h2.id, type: h2.type, state: 'pending', network: 'testnet', topic: '0.0.777', by: 'commit' }) + '\n');
    const n2 = b.calls.length;
    await w2.reserve.tick();
    assert.equal(b.calls.length, n2 + 1);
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
  test(`orphan lines take no slot: ${ANCHOR_RETRIES_PER_TICK} orphans ahead of one real failure — the real one is still paid this tick (L4-3)`, async () => {
    const a = fakeAnchorer({ down: true, withVerify: false });
    const w = await makeWorld({ anchors: a }); worlds.push(w);
    for (let i = 1; i <= ANCHOR_RETRIES_PER_TICK; i++) await appendFile(ledgerPath(w), JSON.stringify({ ts: '2026-11-28T03:00:00Z', receipt_seq: i, receipt_id: String(i).padStart(64, 'a'), type: 'rested', state: 'failed', error: 'x', by: 'commit' }) + '\n');
    await w.reserve.rest('aria');
    assert.equal((await w.reserve.anchorStatus('aria')).summary.failed, ANCHOR_RETRIES_PER_TICK + 1);
    a.down = false;
    await w.reserve.tick();
    const st = await w.reserve.anchorStatus('aria');
    const real = (await w.reserve.receipts('aria')).at(-1);
    assert.equal(st.records.find((r) => r.receipt_id === real.id).state, 'anchored', 'the real receipt was anchored although three orphans sort before it');
    assert.equal((await logOf(w)).filter((l) => l.event === 'anchor_orphan').length, ANCHOR_RETRIES_PER_TICK);
  });
});

describe('PAʻA 23 Dec 2026 — the terminal class, the deadline, the lock (L4-1 · L4-2)', () => {
  test('L4-1 twin: a receipt the envelope refuses is `failed · terminal`, never owed, never retried — and a LATER transient failure is still paid (no starvation)', async () => {
    const a = fakeAnchorer({ terminalFor: ['woke'] });
    const w = await makeWorld({ anchors: a }); worlds.push(w);
    await w.reserve.rest('aria');                       // #1 rested → anchored
    await w.reserve.wake(wakeA(w));                     // #2 woke → the envelope refuses it: terminal
    const woke = (await w.reserve.receipts('aria')).at(-1);
    let e = (await registryOf(w)).agents.aria;
    assert.equal(e.anchor.state, 'failed'); assert.equal(e.anchor.error, 'bad_kind'); assert.equal(e.anchor.terminal, true); assert.equal(w.reserve.state('aria'), 'active', 'the wake stood');
    a.down = true;
    await w.reserve.drill('aria');                      // #3 drill → transient failure
    a.down = false;
    const callsFor = (id) => a.calls.filter((x) => x === id).length;
    for (let i = 0; i < 10; i++) await w.reserve.tick();
    const st = await w.reserve.anchorStatus('aria');
    assert.deepEqual(st.records.map((r) => [r.type, r.state, r.terminal]), [['rested', 'anchored', false], ['woke', 'failed', true], ['drill', 'anchored', false]]);
    assert.equal(callsFor(woke.id), 1, 'the terminal failure was handed over exactly once — ten ticks never retried it');
    assert.deepEqual(st.summary, { total: 3, anchored: 2, verified: 0, failed: 1, failed_terminal: 1, pending: 0 });
    assert.ok((await logOf(w)).some((l) => l.event === 'anchor_failed' && l.terminal === true && l.error === 'bad_kind'));
    assert.ok(!(await readFile(ledgerPath(w), 'utf8')).includes('kind must match'), 'the message never lands, the code does');
    assert.equal(w.reserve.publicView().agents[0].anchor, 'anchored', 'the public view shows the head (the drill, anchored by the tick) — no new public state was invented for the terminal class');
    assert.ok(a.lines.every((l) => parseAnchor(l) !== null), 'every line the fake "submitted" is an exact ohatag envelope — the fake runs the real builder');
  });
  test('L4-1: the three underscore types reach the wire through the real envelope (the forget tests drive forget_pending · forget_cancelled · forgotten through the same builder)', () => {
    for (const [t, k] of [['rest_failed', 'rest-failed'], ['forget_pending', 'forget-pending'], ['forget_cancelled', 'forget-cancelled']]) {
      assert.equal(receiptAnchor({ type: t, id: 'f'.repeat(64) }).toString('ascii'), `ohatag/0.1 ${k} sha256:${'f'.repeat(64)}`);
    }
    const e = (() => { try { receiptAnchor({ type: 'Rested', id: 'f'.repeat(64) }); } catch (err) { return err; } return null; })();
    assert.equal(e?.code, 'bad_kind'); assert.equal(e?.terminal, true, 'the envelope marks its refusals terminal — the Reserve never retries them');
  });
  test('L4-2: a HUNG anchorer never hangs a rest — the deadline (policy timeout_ms) makes it `failed · anchor_timeout`, retried by the tick; while it hangs the status says pending', async () => {
    const a = fakeAnchorer({ hang: true });
    const w = await makeWorld({ anchors: a }); worlds.push(w);
    await w.reserve.setAnchorPolicy({ timeout_ms: 1000 });
    const resting = w.reserve.rest('aria');
    let st = null;
    for (let i = 0; i < 100 && !(st?.records?.length); i++) { await sleep(50); st = await w.reserve.anchorStatus('aria'); } // the rest itself (capsule, copies, drill) takes a moment under load: wait for the hand-over, then judge the deadline
    const t0 = Date.now();
    assert.equal(st.records.at(-1)?.state, 'pending', 'while the anchorer hangs the ledger says pending — honestly');
    assert.deepEqual(st.summary, { total: 1, anchored: 0, verified: 0, failed: 0, failed_terminal: 0, pending: 1 });
    await resting;
    const ms = Date.now() - t0;
    assert.ok(ms < 2500, `rest() returned ${ms} ms after the hand-over (deadline 1000)`);
    assert.equal(w.reserve.state('aria'), 'resting');
    st = await w.reserve.anchorStatus('aria');
    assert.equal(st.records.at(-1).state, 'failed'); assert.equal(st.records.at(-1).error, 'anchor_timeout'); assert.equal(st.records.at(-1).terminal, false, 'a timeout is transient: owed to the tick');
    assert.equal((await registryOf(w)).agents.aria.anchor.error, 'anchor_timeout');
    a.hang = false;
    await w.reserve.tick();
    assert.equal((await w.reserve.anchorStatus('aria')).records.at(-1).state, 'anchored', 'the tick paid the debt once the anchorer answered');
    // the keyless verify has the same deadline
    a.verifyHang = true;
    await w.reserve.tick();
    assert.ok((await logOf(w)).some((l) => l.event === 'anchor_verify_failed' && l.error === 'anchor_timeout'));
    assert.equal((await w.reserve.anchorStatus('aria')).records.at(-1).verdict, null);
  });
  test('L4-2: the tick\'s anchor duty holds the ANCHOR lock, never the agent\'s — a wake issued while the tick waits on a hung anchorer is not delayed behind it, and two ticks never anchor the same record twice', async () => {
    const a = fakeAnchorer({ down: true, withVerify: false });
    const w = await makeWorld({ anchors: a }); worlds.push(w);
    await w.reserve.setAnchorPolicy({ timeout_ms: 1500 });
    await w.reserve.rest('aria');
    await w.reserve.wake(wakeA(w, { session: 'one' }));
    await w.reserve.rest('aria');                       // three failed records owed → the tick will wait 3 × 1500 ms on the hung anchorer
    assert.equal((await w.reserve.anchorStatus('aria')).summary.failed, 3);
    a.down = false; a.hang = true;
    const ticking = w.reserve.tick();
    await sleep(100);
    const { ms, v } = await elapsed(() => w.reserve.wake(wakeA(w, { session: 'two' }))); // its own anchor hangs 1500 ms too — that is the only wait it may have
    assert.equal(v.receipt.type, 'woke');
    assert.ok(ms < 3000, `the wake took ${ms} ms while the tick's duty was holding its network waits (would be > 4500 behind the agent lock)`);
    const t2 = w.reserve.tick(); // a second tick while the first still runs: the anchor lock makes it skip the duty — no double submit
    await ticking; await t2;
    a.hang = false;
    await w.reserve.tick();
    const st = await w.reserve.anchorStatus('aria');
    assert.ok(st.records.every((r) => r.state === 'anchored' || r.state === 'failed'), JSON.stringify(st.summary));
    const ids = a.calls.filter((id) => a.calls.indexOf(id) !== a.calls.lastIndexOf(id));
    assert.ok(st.records.every((r) => r.attempts <= 3), 'no record was submitted by two ticks at once');
    assert.ok(ids.length <= st.records.length * 3);
  });
  test('L4-7 · L4-9: an anchorer\'s result is checked field by field (an unknown network, a free-text topic or timestamp = failed · bad_anchor, never in the entry); the SDK that answered is logged once', async () => {
    for (const [label, result] of [
      ['network not ours', { network: 'devnet', topic: '0.0.1', sequence: 1, consensus_timestamp: null }],
      ['topic free text', { network: 'testnet', topic: 'see https://evil.example', sequence: 1, consensus_timestamp: null }],
      ['timestamp free text', { network: 'testnet', topic: '0.0.1', sequence: 1, consensus_timestamp: 'yesterday at noon' }],
      ['sequence too big', { network: 'testnet', topic: '0.0.1', sequence: 2 ** 60, consensus_timestamp: null }],
    ]) {
      const bad = { name: 'fake', network: 'testnet', topic: '0.0.1', async anchor(r) { receiptAnchor(r); return result; } };
      const w = await makeWorld({ anchors: bad }); worlds.push(w);
      await w.reserve.rest('aria');
      const e = (await registryOf(w)).agents.aria;
      assert.equal(e.anchor.state, 'failed', label); assert.equal(e.anchor.error, 'bad_anchor', label);
      assert.ok(!JSON.stringify(w.reserve.publicView()).includes('evil') && !JSON.stringify(w.reserve.publicView()).includes('noon'), label);
    }
    const a = fakeAnchorer({ sdk: { package: '@hiero-ledger/sdk', version: '2.91.0', legacy: false } });
    const w = await makeWorld({ anchors: a }); worlds.push(w);
    await w.reserve.rest('aria'); await w.reserve.wake(wakeA(w));
    const sdkLines = (await logOf(w)).filter((l) => l.event === 'anchor_sdk');
    assert.equal(sdkLines.length, 1, 'said once'); assert.equal(sdkLines[0].package, '@hiero-ledger/sdk'); assert.equal(sdkLines[0].version, '2.91.0'); assert.equal(sdkLines[0].legacy, false);
    const noisy = fakeAnchorer({ sdk: { package: 'x'.repeat(200), version: 1, legacy: 'yes' } });
    const w2 = await makeWorld({ anchors: noisy }); worlds.push(w2);
    await w2.reserve.rest('aria');
    assert.equal((await logOf(w2)).filter((l) => l.event === 'anchor_sdk').length, 0, 'a malformed sdk line is not logged — the anchor itself still counts');
    assert.equal(w2.reserve.get('aria').anchor.state, 'anchored');
  });
  test('L4-5 on a Reserve: a verify written today for yesterday\'s anchor does not use today up under every: daily', async () => {
    const a = fakeAnchorer();
    const w = await makeWorld({ anchors: a }); worlds.push(w);
    await w.reserve.setAnchorPolicy({ every: 'daily' });
    w.clock.set(Date.parse('2026-11-28T23:59:50Z'));
    await w.reserve.rest('aria');                        // day 1: anchored, verdict null
    assert.equal(a.calls.length, 1);
    const id = (await w.reserve.receipts('aria')).at(-1).id;
    a.verdicts[id] = 'ANCHORED';
    w.clock.set(Date.parse('2026-11-29T00:00:10Z'));
    await w.reserve.tick();                               // day 2, 00:00:10: the keyless verify writes an anchored line with today's ts
    const rec = (await w.reserve.anchorStatus('aria')).records.at(-1);
    assert.equal(rec.verdict, 'ANCHORED'); assert.equal(rec.anchored_at.slice(0, 10), '2026-11-28', 'anchored_at stays day 1'); assert.equal(rec.ts.slice(0, 10), '2026-11-29');
    w.clock.set(Date.parse('2026-11-29T18:00:00Z'));
    await w.reserve.wake(wakeA(w));
    assert.equal(a.calls.length, 2, 'day 2 gets its own anchor — the verify line did not eat the day');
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
    assert.deepEqual(st.summary, { total: 1, anchored: 0, verified: 0, failed: 1, failed_terminal: 0, pending: 0 });
    assert.equal(st.records[0].error, 'bad_operator_source'); assert.equal(st.records[0].type, 'rested'); assert.equal(st.records[0].topic, '0.0.4242');
    r = cli(['anchor', '--dir', dir, '--agent', 'aria']);
    assert.match(r.stdout, /#\d+ rested failed · bad_operator_source/); assert.match(r.stdout, /0 terminal, never retried/); assert.match(r.stdout, /timeout 20000 ms/);
    // the deadline on the CLI (L4-2): --timeout-ms stores it, `default` drops it, a bad value is refused
    r = cli(['anchor', '--dir', dir, '--timeout-ms', '5000', '--json']);
    assert.equal(r.status, 0, r.stderr); assert.equal(JSON.parse(r.stdout).policy.timeout_ms, 5000);
    r = cli(['anchor', '--dir', dir, '--timeout-ms', '10']);
    assert.equal(r.status, 1); assert.match(r.stderr, /bad_options/);
    r = cli(['anchor', '--dir', dir, '--timeout-ms', 'soon']);
    assert.equal(r.status, 1); assert.match(r.stderr, /bad_options/);
    r = cli(['anchor', '--dir', dir, '--timeout-ms', 'default', '--json']);
    assert.equal(r.status, 0, r.stderr); assert.equal(JSON.parse(r.stdout).policy.timeout_ms, undefined);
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
