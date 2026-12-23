// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// THE RESERVE ANCHORS ITS OWN RECEIPT ON A REAL NETWORK (lane hiero, 23 Dec 2026) — only with OHANA_LIVE=1 AND OHANA_ANCHOR_OPERATOR_FILE=<absolute 0600 path> AND
// OHANA_ANCHOR_TOPIC=0.0.<n> (skipped and declared otherwise). TESTNET ONLY: the adapter is built with the default network and refuses mainnet without the two human flags
// (laws L16/L19); the operator file is read by readOperator (never argv, never an environment variable that holds the key — the variable here holds a PATH, law L2).
// A real Reserve (packages/reserve, its synthetic world "Aria" — nothing here is a real agent's memory) with the REAL hcs adapter on @hiero-ledger/sdk: rest → the Reserve
// submits the ohatag line itself → the entry says anchored with the network's sequence → tick → the keyless read-back writes the mirror's verdict beside the chain.
// With OHANA_RECORD=1 the facts (topic, sequence, consensus timestamp, transaction, verdict, times) are saved under verify/receipts/ — evidence, never typed by hand.
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeWorld, closeWorld } from '../../reserve/test/helpers/world.mjs';
import { cleanupAfterAll } from '../../reserve/test/helpers/tmp.mjs';
import { createHcsAnchors } from '../src/adapter.mjs';
import { loadSdkInfo } from '../src/anchor.mjs';
import { receiptAnchor } from '../src/envelope.mjs';
import { verifyAnchor, mirrorMessageUrl, hashscanTopicUrl } from '../src/readback.mjs';

cleanupAfterAll();
const worlds = [];
after(async () => { for (const w of worlds) await closeWorld(w); });
const FILE = process.env.OHANA_ANCHOR_OPERATOR_FILE ?? null;
const TOPIC = process.env.OHANA_ANCHOR_TOPIC ?? null;
const LIVE = process.env.OHANA_LIVE === '1' && FILE && TOPIC;
const skip = LIVE ? false : 'set OHANA_LIVE=1 OHANA_ANCHOR_OPERATOR_FILE=<0600 file> OHANA_ANCHOR_TOPIC=0.0.<n> for the live testnet round trip';
const OUT = join(dirname(fileURLToPath(import.meta.url)), '..', 'verify', 'receipts');
const RECORD_NAME = process.env.OHANA_RECORD_NAME ?? 'live-reserve-anchor-2026-12-23.json'; // a later run names its own file (OHANA_RECORD_NAME) so an earlier receipt is never overwritten
const record = (name, obj) => { if (process.env.OHANA_RECORD !== '1') return; mkdirSync(OUT, { recursive: true }); writeFileSync(join(OUT, name), JSON.stringify(obj, null, 1) + '\n'); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

describe('LIVE testnet: the Reserve anchors by itself, then reads the verdict back keyless', () => {
  test('rest → anchored (sequence from the network) → tick → ANCHORED from the public mirror → the ledger beside the chain holds both', { skip, timeout: 180_000 }, async () => {
    const t0 = new Date().toISOString();
    const sdk = await loadSdkInfo();
    assert.equal(sdk.legacy, false, 'the round trip runs on @hiero-ledger/sdk, not the legacy name');
    const adapter = createHcsAnchors({ topic: TOPIC, operatorFile: FILE, readBack: { attempts: 1 } }); // network: the default — testnet; mainnet would be refused here. readBack 1 = the Reserve CLI's shape: the tick fills the timestamp keyless (PAʻA L4-2)
    assert.equal(adapter.network, 'testnet');
    const w = await makeWorld({ anchors: adapter, realClock: true }); worlds.push(w);
    await w.reserve.setAnchorPolicy({ timeout_ms: 60_000 }); // the deadline of one SDK call on a real network (the default 20 s holds too; generous here so a slow testnet never fails the proof for the wrong reason)
    const tRest = Date.now();
    await w.reserve.rest('aria');
    const restMs = Date.now() - tRest;
    const receipt = (await w.reserve.receipts('aria')).at(-1);
    assert.equal(receipt.type, 'rested');
    const e = w.reserve.get('aria');
    assert.equal(e.anchor.state, 'anchored', JSON.stringify(e.anchor));
    assert.equal(e.anchor.topic, TOPIC); assert.equal(e.anchor.network, 'testnet'); assert.equal(e.anchor.receipt_id, receipt.id);
    assert.ok(Number.isInteger(e.anchor.sequence) && e.anchor.sequence >= 1);
    const tAnchored = new Date().toISOString();
    // the keyless half: the Reserve's own tick, then an independent read with the plain verifier
    let st = await w.reserve.anchorStatus('aria');
    assert.equal(st.records.at(-1).state, 'anchored'); assert.equal(st.records.at(-1).by, 'commit');
    let verdict = null;
    for (let i = 0; i < 14 && verdict !== 'ANCHORED'; i++) { if (i) await sleep(5000); await w.reserve.tick(); st = await w.reserve.anchorStatus('aria'); verdict = st.records.at(-1).verdict; } // the mirror lags consensus by seconds; the Reserve re-reads a NOT_FOUND (three at once, then a backoff) — up to ~70 s here
    assert.equal(verdict, 'ANCHORED', JSON.stringify(st.records.at(-1)));
    const rec = st.records.at(-1);
    assert.equal(rec.sequence, e.anchor.sequence, 'the mirror lists the same sequence the network receipt gave');
    assert.match(rec.consensus_timestamp, /^\d+\.\d{9}$/, 'the network\'s clock, from the mirror');
    const independent = await verifyAnchor({ sha256: receipt.id, kind: receipt.type, topic: TOPIC, network: 'testnet', maxPages: 3 });
    assert.equal(independent.verdict, 'ANCHORED');
    assert.equal(Number(independent.anchors[0].sequence_number), rec.sequence);
    const pub = w.reserve.publicView().agents[0];
    assert.equal(pub.anchor, 'anchored'); assert.equal(pub.anchor_ref.sequence, rec.sequence);
    assert.equal((await w.reserve.receipts('aria')).length, 1, 'no receipt was issued because of the anchor');
    const log = (await readFile(join(w.dir, 'sanctuary', 'reserve', 'log', 'reserve.log.jsonl'), 'utf8')).split('\n').filter(Boolean).map((l) => JSON.parse(l));
    const sdkLine = log.find((l) => l.event === 'anchor_sdk') ?? null;
    assert.ok(sdkLine, 'the Reserve logged which SDK package answered (PAʻA L4-9)'); assert.equal(sdkLine.package, '@hiero-ledger/sdk'); assert.equal(sdkLine.legacy, false);
    record(RECORD_NAME, {
      recorded_at: new Date().toISOString(), what: 'a receipt anchored by a running Reserve BY ITSELF (not the CLI; every anchor on this topic before 23 Dec 2026 was made by the CLI): a synthetic agent (Aria) rested; the Reserve submitted the ohatag line through the hcs adapter on @hiero-ledger/sdk, then its tick read the verdict back keyless from the public mirror',
      network: 'testnet', topic: TOPIC, hashscan: hashscanTopicUrl('testnet', TOPIC), sdk: { package: sdk.package, version: sdk.version, legacy: sdk.legacy }, anchor_sdk_log_line: sdkLine ? { package: sdkLine.package, version: sdkLine.version, legacy: sdkLine.legacy } : null,
      path: { policy_timeout_ms: w.reserve.anchorPolicy.timeout_ms ?? null, read_back_attempts: 1, rest_ms: restMs, note: 'the fixed path of PAʻA L4-1/L4-2 (23 Dec 2026): deadline on the anchorer call, the kind on the wire = anchorKindOf(type), the tick\'s duty under the anchor lock, readBack 1 so the tick fills the consensus time keyless' },
      receipt: { type: receipt.type, seq: receipt.seq, id: receipt.id, spec: receipt.spec, ts: receipt.ts, synthetic: true },
      anchor_bytes_ascii: receiptAnchor(receipt).toString('ascii'),
      entry_anchor: e.anchor, ledger_record: rec, mirror_url: mirrorMessageUrl('testnet', TOPIC, rec.sequence),
      independent_keyless_verify: { verdict: independent.verdict, scanned_messages: independent.scanned_messages, scan_window: independent.scan_window, anchors: independent.anchors },
      times: { started: t0, anchored: tAnchored, verified: new Date().toISOString() }, re_reads: { verifies: rec.verifies, note: 'how many keyless verdict lines the ledger holds for this receipt (a NOT_FOUND from a lagging mirror is re-read, never final)' },
      honest_note: independent.honest_note,
    });
  });
});
