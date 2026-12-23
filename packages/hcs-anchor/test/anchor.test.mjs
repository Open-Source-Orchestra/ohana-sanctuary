// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// The write half without a network: the mainnet gate (laws L16/L19), dry runs, and a FAKE SDK that records exactly what would be sent — so the calls are proven
// against the documented API shape (TopicCreateTransaction / TopicMessageSubmitTransaction / getReceipt) while nothing is paid. The real @hiero-ledger/sdk is only
// imported to prove it loads when installed (declared as skipped when it is not). Keys here are synthetic hex, generated in code.
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';
import { buildAnchor, sha256Hex, AnchorError } from '../src/envelope.mjs';
import { DEFAULT_NETWORK, DEFAULT_MEMO, MAX_MEMO_BYTES, SDK_PACKAGE, SDK_LEGACY_PACKAGE, SDK_MISSING, assertWriteAllowed, createTopic, submitAnchor, loadSdk, loadSdkInfo, makeClient } from '../src/anchor.mjs';
import { createHcsAnchors } from '../src/adapter.mjs';
import { startMirror } from './helpers/mirror.mjs';

const PKG = join(dirname(fileURLToPath(import.meta.url)), '..');
const SHA_A = sha256Hex('a rest receipt');
const code = (c) => (e) => e instanceof AnchorError && e.code === c;
const operator = () => ({ accountId: '0.0.4242', privateKey: randomBytes(32).toString('hex'), keyType: 'ecdsa' }); // synthetic: generated here, never a real key
const servers = [];
after(async () => { for (const s of servers) await s.close(); });

/** A fake SDK with the documented surface; every call is recorded. */
function fakeSdk({ topicId = '0.0.777', sequence = 42n, fail = null } = {}) {
  const calls = [];
  class Tx {
    constructor(kind) { this.kind = kind; this.set = {}; calls.push(this); }
    setTopicMemo(m) { this.set.memo = m; return this; }
    setSubmitKey(k) { this.set.submitKey = k; return this; }
    setAdminKey(k) { this.set.adminKey = k; return this; }
    setTopicId(t) { this.set.topicId = String(t); return this; }
    setMessage(b) { this.set.message = Buffer.from(b); return this; }
    async execute(client) {
      this.set.client = client;
      if (fail) throw Object.assign(new Error(fail), { status: fail });
      const kind = this.kind;
      // the SDK's transaction id form (account id, an at-sign, seconds.nanos), joined so the source holds no address-like literal
      return { transactionId: { toString: () => ['0.0.4242', '1700000000.000000001'].join('@') }, async getReceipt() { return kind === 'create' ? { status: 'SUCCESS', topicId: { toString: () => topicId } } : { status: 'SUCCESS', topicSequenceNumber: sequence, topicRunningHash: new Uint8Array([1, 2, 3]) }; } };
    }
  }
  const sdk = {
    calls,
    Client: { forName: (n) => { const c = { network: n, operator: null, closed: false, setOperator(id, key) { c.operator = { id: String(id), key }; return c; }, close() { c.closed = true; } }; calls.push({ kind: 'client', client: c }); return c; } },
    AccountId: { fromString: (s) => ({ toString: () => s }) },
    TopicId: { fromString: (s) => ({ toString: () => s }) },
    PrivateKey: {
      fromStringECDSA: (h) => ({ type: 'ecdsa', h, publicKey: { type: 'pub' } }),
      fromStringED25519: (h) => ({ type: 'ed25519', h, publicKey: { type: 'pub' } }),
      fromStringDer: (h) => ({ type: 'der', h, publicKey: { type: 'pub' } }),
    },
    TopicCreateTransaction: class extends Tx { constructor() { super('create'); } },
    TopicMessageSubmitTransaction: class extends Tx { constructor() { super('submit'); } },
  };
  return sdk;
}
const NO_SDK = new Proxy({}, { get(_, p) { throw new Error(`the SDK must not be touched here (${String(p)})`); } });

describe('the mainnet gate — testnet by default, mainnet refused without BOTH explicit signals', () => {
  test('testnet and previewnet pass; mainnet needs iMeanMainnet AND OHANA_MAINNET=1; a made-up network is refused', () => {
    assert.equal(DEFAULT_NETWORK, 'testnet');
    assert.equal(assertWriteAllowed({ network: 'testnet', env: {} }), true);
    assert.equal(assertWriteAllowed({ network: 'previewnet', env: {} }), true);
    assert.throws(() => assertWriteAllowed({ network: 'mainnet', env: {} }), code('mainnet_refused'));
    assert.throws(() => assertWriteAllowed({ network: 'mainnet', iMeanMainnet: true, env: {} }), code('mainnet_refused'));
    assert.throws(() => assertWriteAllowed({ network: 'mainnet', iMeanMainnet: true, env: { OHANA_MAINNET: 'yes' } }), code('mainnet_refused'));
    assert.throws(() => assertWriteAllowed({ network: 'mainnet', iMeanMainnet: 'true', env: { OHANA_MAINNET: '1' } }), code('mainnet_refused'), 'the flag must be the boolean true, not a string');
    assert.throws(() => assertWriteAllowed({ network: 'mainnet', env: { OHANA_MAINNET: '1' } }), code('mainnet_refused'));
    assert.equal(assertWriteAllowed({ network: 'mainnet', iMeanMainnet: true, env: { OHANA_MAINNET: '1' } }), true);
    assert.throws(() => assertWriteAllowed({ network: 'devnet', env: {} }), code('bad_network'));
    assert.throws(() => assertWriteAllowed({ env: {} }), code('bad_network'));
  });
  test('the real environment of this test run does not open mainnet (OHANA_MAINNET is not set here)', () => {
    assert.notEqual(process.env.OHANA_MAINNET, '1', 'this test suite must never run with OHANA_MAINNET=1');
    assert.throws(() => assertWriteAllowed({ network: 'mainnet', iMeanMainnet: true }), code('mainnet_refused'));
  });
  test('a mainnet write is refused BEFORE the SDK is loaded or any call is recorded, even with a valid operator', async () => {
    const sdk = fakeSdk();
    await assert.rejects(createTopic({ network: 'mainnet', operator: operator(), sdk, env: {} }), code('mainnet_refused'));
    await assert.rejects(submitAnchor({ network: 'mainnet', topic: '0.0.1', bytes: buildAnchor(SHA_A, 'rested'), operator: operator(), sdk, env: {} }), code('mainnet_refused'));
    await assert.rejects(createTopic({ network: 'mainnet', operator: operator(), sdk: NO_SDK, env: {}, iMeanMainnet: true }), code('mainnet_refused'));
    assert.equal(sdk.calls.length, 0);
    assert.throws(() => createHcsAnchors({ network: 'mainnet', topic: '0.0.1', env: {} }), code('mainnet_refused'));
  });
});

describe('dry runs touch no network and need no SDK and no key', () => {
  test('topic-create dry run: the plan (memo, submit key, no admin key)', async () => {
    const r = await createTopic({ dryRun: true, sdk: NO_SDK, env: {} });
    assert.equal(r.dry_run, true);
    assert.equal(r.network, 'testnet');
    assert.equal(r.memo, DEFAULT_MEMO);
    assert.ok(Buffer.byteLength(DEFAULT_MEMO) <= MAX_MEMO_BYTES);
    assert.equal(r.admin_key, null);
    assert.match(r.submit_key, /operator/);
    assert.equal(r.operator_account, null);
    await assert.rejects(createTopic({ dryRun: true, memo: 'x'.repeat(MAX_MEMO_BYTES + 1), sdk: NO_SDK, env: {} }), code('bad_memo'));
  });
  test('anchor dry run: the exact bytes, their length, the HashScan URL; only an exact ohatag line is ever submitted', async () => {
    const bytes = buildAnchor(SHA_A, 'rested');
    const r = await submitAnchor({ dryRun: true, topic: '0.0.1234', bytes, sdk: NO_SDK, env: {} });
    assert.equal(r.dry_run, true);
    assert.equal(r.bytes_ascii, `ohatag/0.1 rested sha256:${SHA_A}`);
    assert.equal(r.bytes_base64, bytes.toString('base64'));
    assert.equal(r.bytes_length, 89); // 'ohatag/0.1 rested sha256:' + 64 hex
    assert.equal(r.hashscan, 'https://hashscan.io/testnet/topic/0.0.1234');
    for (const junk of [Buffer.from('hello'), Buffer.from(`${bytes.toString('ascii')}\n`), Buffer.from(`${bytes.toString('ascii')} extra`), 'a string', null]) {
      await assert.rejects(submitAnchor({ dryRun: true, topic: '0.0.1234', bytes: junk, sdk: NO_SDK, env: {} }), code('bad_envelope'), String(junk));
    }
    await assert.rejects(submitAnchor({ dryRun: true, topic: 'nope', bytes, sdk: NO_SDK, env: {} }), code('bad_topic'));
  });
  test('a real write without an operator is refused before the SDK is loaded', async () => {
    await assert.rejects(createTopic({ sdk: NO_SDK, env: {} }), code('no_operator'));
    await assert.rejects(submitAnchor({ topic: '0.0.1', bytes: buildAnchor(SHA_A, 'rested'), sdk: NO_SDK, env: {} }), code('no_operator'));
  });
});

describe('the writes, against a fake SDK that records what would be sent', () => {
  test('topic-create: Client.forName(testnet).setOperator(id, key) → TopicCreateTransaction memo + submit key → receipt.topicId; the client is closed', async () => {
    const sdk = fakeSdk({ topicId: '0.0.5555' });
    const op = operator();
    const r = await createTopic({ operator: op, sdk, env: {} });
    assert.equal(r.topic, '0.0.5555');
    assert.equal(r.status, 'SUCCESS');
    assert.equal(r.hashscan, 'https://hashscan.io/testnet/topic/0.0.5555');
    assert.match(r.transaction_id, /^0\.0\.4242[@]1700000000/);
    const client = sdk.calls.find((c) => c.kind === 'client').client;
    assert.equal(client.network, 'testnet');
    assert.equal(client.operator.id, '0.0.4242');
    assert.equal(client.operator.key.type, 'ecdsa');
    assert.equal(client.closed, true);
    const tx = sdk.calls.find((c) => c.kind === 'create');
    assert.equal(tx.set.memo, DEFAULT_MEMO);
    assert.equal(tx.set.submitKey.type, 'ecdsa');
    assert.equal(tx.set.adminKey, undefined, 'no admin key: nobody can alter or delete the topic');
    const r2 = await createTopic({ operator: { ...op, keyType: 'der', privateKey: '30' + 'ab'.repeat(40) }, sdk: fakeSdk(), env: {}, submitKey: false, memo: 'open topic' });
    assert.equal(r2.submit_key, null);
  });
  test('anchor: TopicMessageSubmitTransaction gets EXACTLY the envelope bytes; sequence + running hash from the receipt; consensus timestamp from the mirror', async () => {
    const sdk = fakeSdk({ sequence: 42n });
    const bytes = buildAnchor(SHA_A, 'rested');
    const mirror = await startMirror([]); servers.push(mirror);
    // a mirror that knows this one message
    const fetchImpl = async (url, init) => { if (String(url).endsWith('/api/v1/topics/0.0.1234/messages/42')) return new Response(JSON.stringify({ sequence_number: 42, consensus_timestamp: '1733360000.123456789', message: bytes.toString('base64') }), { status: 200, headers: { 'Content-Type': 'application/json' } }); return fetch(url, init); };
    const r = await submitAnchor({ topic: '0.0.1234', bytes, operator: operator(), sdk, env: {}, readBack: { attempts: 2, delayMs: 1 }, fetchImpl });
    assert.equal(r.sequence, 42);
    assert.equal(r.consensus_timestamp, '1733360000.123456789');
    assert.equal(r.hashscan_transaction, 'https://hashscan.io/testnet/transaction/1733360000.123456789', 'the HashScan link of the message is built from the network\'s own consensus timestamp');
    assert.equal(r.running_hash, '010203');
    assert.equal(r.mirror_url, 'https://testnet.mirrornode.hedera.com/api/v1/topics/0.0.1234/messages/42');
    const tx = sdk.calls.find((c) => c.kind === 'submit');
    assert.equal(tx.set.topicId, '0.0.1234');
    assert.deepEqual(tx.set.message, bytes);
    assert.equal(tx.set.client.closed, true);
  });
  test('when the mirror has not caught up the timestamp is null — never invented; a network failure surfaces as the SDK\'s error and the client is still closed', async () => {
    const sdk = fakeSdk({ sequence: 7n });
    const r = await submitAnchor({ topic: '0.0.1234', bytes: buildAnchor(SHA_A, 'woke'), operator: operator(), sdk, env: {}, readBack: { attempts: 1, delayMs: 1 }, fetchImpl: async () => new Response('{}', { status: 404 }) });
    assert.equal(r.sequence, 7);
    assert.equal(r.consensus_timestamp, null);
    const failing = fakeSdk({ fail: 'INSUFFICIENT_PAYER_BALANCE' });
    await assert.rejects(submitAnchor({ topic: '0.0.1234', bytes: buildAnchor(SHA_A, 'woke'), operator: operator(), sdk: failing, env: {}, readBack: { attempts: 0 } }), /INSUFFICIENT_PAYER_BALANCE/);
    assert.equal(failing.calls.find((c) => c.kind === 'client').client.closed, true);
  });
  test('makeClient picks the parser the key type names', async () => {
    for (const [keyType, privateKey, want] of [['ecdsa', 'ab'.repeat(32), 'ecdsa'], ['ed25519', 'cd'.repeat(32), 'ed25519'], ['der', '30' + 'ef'.repeat(40), 'der']]) {
      const sdk = fakeSdk();
      const c = await makeClient({ network: 'testnet', operator: { accountId: '0.0.1', privateKey, keyType }, sdk, env: {} });
      assert.equal(c.client.operator.key.type, want);
      c.close();
    }
    await assert.rejects(makeClient({ network: 'testnet', operator: { accountId: '0.0.1', privateKey: 'ab'.repeat(32), keyType: 'rsa' }, sdk: fakeSdk(), env: {} }), code('bad_operator_file'));
  });
});

describe('the Reserve adapter', () => {
  test('createHcsAnchors: name, describe(), and anchor(receipt) through the submit seam → { network, topic, sequence, consensus_timestamp }', async () => {
    const sent = [];
    const a = createHcsAnchors({ topic: '0.0.1234', env: {}, submit: async (x) => { sent.push(x); return { sequence: 3, consensus_timestamp: '1.000000002', transaction_id: 't' }; } });
    assert.equal(a.name, 'hcs');
    assert.deepEqual(a.describe(), { adapter: 'hcs', network: 'testnet', topic: '0.0.1234', hashscan: 'https://hashscan.io/testnet/topic/0.0.1234' });
    const receipt = { type: 'rested', id: SHA_A };
    const r = await a.anchor(receipt);
    assert.deepEqual(r, { network: 'testnet', topic: '0.0.1234', sequence: 3, consensus_timestamp: '1.000000002', transaction_id: 't', bytes_ascii: `ohatag/0.1 rested sha256:${SHA_A}` });
    assert.equal(sent[0].bytes.toString('ascii'), r.bytes_ascii);
    await assert.rejects(a.anchor({ type: 'rested', id: 'junk' }), code('bad_sha256'));
    assert.throws(() => createHcsAnchors({ topic: 'junk', env: {} }), code('bad_topic'));
  });
  test('without the seam the operator file is read lazily at the initial anchor — a missing file is a refusal then, not at construction', async () => {
    const a = createHcsAnchors({ topic: '0.0.1234', env: {}, operatorFile: '/nonexistent/operator.env', sdk: NO_SDK });
    await assert.rejects(a.anchor({ type: 'rested', id: SHA_A }), code('bad_operator_source'));
  });
});

describe('the real SDK', () => {
  const pkg = JSON.parse(readFileSync(join(PKG, 'package.json'), 'utf8'));
  const installed = existsSync(join(PKG, 'node_modules', '@hiero-ledger', 'sdk'));
  const legacyInstalled = existsSync(join(PKG, 'node_modules', '@hashgraph', 'sdk'));
  test('the package pins @hiero-ledger/sdk (the name Hedera\'s docs direct new code to) at an exact version, and names no other runtime dependency', () => {
    assert.deepEqual(Object.keys(pkg.dependencies), [SDK_PACKAGE]);
    assert.equal(SDK_PACKAGE, '@hiero-ledger/sdk');
    assert.equal(SDK_LEGACY_PACKAGE, '@hashgraph/sdk');
    assert.match(pkg.dependencies[SDK_PACKAGE], /^\d+\.\d+\.\d+$/, 'pinned exactly, no range');
    assert.equal(pkg.devDependencies, undefined);
    assert.match(pkg.description, /@hiero-ledger\/sdk/);
  });
  test('@hiero-ledger/sdk loads, is the pinned version, and has the documented surface', { skip: installed ? false : 'node_modules/@hiero-ledger/sdk is not installed (run npm install inside packages/hcs-anchor)' }, async () => {
    const info = await loadSdkInfo();
    assert.equal(info.package, SDK_PACKAGE);
    assert.equal(info.legacy, false);
    assert.equal(JSON.parse(readFileSync(join(PKG, 'node_modules', '@hiero-ledger', 'sdk', 'package.json'), 'utf8')).version, pkg.dependencies[SDK_PACKAGE], 'the installed version is the pinned one');
    const S = info.sdk;
    for (const k of ['Client', 'AccountId', 'TopicId', 'PrivateKey', 'Hbar', 'TopicCreateTransaction', 'TopicMessageSubmitTransaction']) assert.equal(typeof S[k], 'function', k);
    for (const k of ['fromStringECDSA', 'fromStringED25519', 'fromStringDer']) assert.equal(typeof S.PrivateKey[k], 'function', k);
    assert.equal(typeof S.Hbar.fromTinybars, 'function');
    const c = S.Client.forName('testnet');
    assert.equal(String(c.ledgerId), 'testnet');
    c.close();
    // a synthetic ECDSA key parses; the SDK's own generator is the source — nothing typed in
    const k = S.PrivateKey.generateECDSA();
    const again = S.PrivateKey.fromStringECDSA(k.toStringRaw());
    assert.equal(again.publicKey.toStringRaw(), k.publicKey.toStringRaw());
    assert.equal(String(k.type).toLowerCase(), 'secp256k1', 'resolvePayer tells ECDSA from Ed25519 by key.type');
    assert.match(String(k.publicKey.toEvmAddress()).replace(/^0x/, ''), /^[0-9a-f]{40}$/i);
  });
  test('loadSdk: resolves to the SDK when it is installed (hiero first; @hashgraph/sdk only as the legacy fallback), otherwise refuses with sdk_missing and says what to do', async () => {
    if (installed) { assert.equal(typeof (await loadSdk()).TopicMessageSubmitTransaction, 'function'); assert.equal((await loadSdkInfo()).legacy, false); }
    else if (legacyInstalled) { assert.equal((await loadSdkInfo()).package, SDK_LEGACY_PACKAGE); assert.equal((await loadSdkInfo()).legacy, true); }
    else await assert.rejects(loadSdk(), (e) => e instanceof AnchorError && e.code === 'sdk_missing' && /npm install/.test(e.message) && e.message.includes(SDK_PACKAGE));
    assert.match(SDK_MISSING, /@hiero-ledger\/sdk/);
    const injected = await loadSdkInfo({ fake: true });
    assert.deepEqual(injected, { sdk: { fake: true }, package: null, version: null, legacy: false, injected: true });
    if (installed) assert.equal((await loadSdkInfo()).version, pkg.dependencies[SDK_PACKAGE], 'loadSdkInfo names the installed version — the Reserve logs it once as anchor_sdk (PAʻA L4-9)');
  });

});
