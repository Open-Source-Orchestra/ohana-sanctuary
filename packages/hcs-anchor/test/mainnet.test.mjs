// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// Mainnet day, offline: the keyless preflight (account by EVM address → not created / hollow / ECDSA / other key; the network's exchange rate; HIP-1261 fee math),
// the required --max-fee of every mainnet write, and the payer resolved + checked on the mirror BEFORE anything is signed — against a loopback mirror that fails
// closed (helpers/mirror-accounts.mjs). Then the REAL @hiero-ledger/sdk builds and signs (never sends) the exact TopicCreate our code sends, so the bytes prove:
// the payer is the resolved account number, the signature map carries the FULL 33-byte compressed key (what completes a hollow account), the fee cap is ours,
// the submit key is the operator's and there is no admin key. Keys here are synthetic (randomBytes, generated in this process, never written, never a real account's).
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import { createECDH, randomBytes } from 'node:crypto';
import { AnchorError, buildAnchor, sha256Hex } from '../src/envelope.mjs';
import { DEFAULT_MEMO, createTopic, submitAnchor, resolveMaxFee } from '../src/anchor.mjs';
import { FEES_TINYCENTS, topicCreateTinycents, PREFLIGHT_EXIT, hbarOf, lookupAccount, parseMaxFee, preflight, readExchangeRate, submitTinycents, tinybarsAt, usdOf } from '../src/mainnet.mjs';
import { keccak256Hex } from '../../gift-rail/src/keccak.mjs';
import { RATE, accountBody, startAccountsMirror } from './helpers/mirror-accounts.mjs';
import { createHcsAnchors } from '../src/adapter.mjs';

const code = (c) => (e) => e instanceof AnchorError && e.code === c;
const servers = [];
after(async () => { for (const s of servers) await s.close(); });
const mirror = async (accounts, opts) => { const m = await startAccountsMirror(accounts, opts); servers.push(m); return m; };
const MAINNET = { network: 'mainnet', iMeanMainnet: true, env: { OHANA_MAINNET: '1' } };

/** A synthetic ECDSA key and what it derives to — computed INDEPENDENTLY of the SDK (node's secp256k1 + the gift-rail keccak). */
function synthKey() {
  const raw = randomBytes(32);
  const e = createECDH('secp256k1'); e.setPrivateKey(raw);
  const uncompressed = e.getPublicKey(null, 'uncompressed');
  return { hex: raw.toString('hex'), compressed: e.getPublicKey(null, 'compressed').toString('hex'), evm: `0x${keccak256Hex(uncompressed.subarray(1)).replace(/^0x/, '').slice(-40)}` };
}

/** A fake SDK with the documented surface (PrivateKey.type / publicKey.toEvmAddress / toStringRaw, Hbar.fromTinybars, setMaxTransactionFee); every call is recorded. */
function fakeSdk(k) {
  const calls = { clients: [], txs: [] };
  const priv = { type: 'secp256k1', publicKey: { toEvmAddress: () => k.evm.slice(2), toStringRaw: () => k.compressed } };
  class Tx {
    constructor(kind) { this.kind = kind; this.set = {}; calls.txs.push(this); }
    setTopicMemo(m) { this.set.memo = m; return this; }
    setSubmitKey(x) { this.set.submitKey = x; return this; }
    setTopicId(t) { this.set.topicId = String(t); return this; }
    setMessage(b) { this.set.message = Buffer.from(b); return this; }
    setMaxTransactionFee(h) { this.set.maxFee = h; return this; }
    async execute(client) {
      this.set.payer = client.operator.id; this.executed = true; const kind = this.kind;
      return { transactionId: { toString: () => [client.operator.id, '1796500000.000000001'].join('@') }, async getReceipt() { return kind === 'create' ? { status: 'SUCCESS', topicId: { toString: () => '0.0.4242' } } : { status: 'SUCCESS', topicSequenceNumber: 1n, topicRunningHash: new Uint8Array([7]) }; } };
    }
  }
  return {
    calls,
    Client: { forName: (n) => { const c = { network: n, operator: null, setOperator(id, key) { c.operator = { id: String(id), key }; return c; }, close() {} }; calls.clients.push(c); return c; } },
    AccountId: { fromString: (s) => ({ toString: () => s }) },
    TopicId: { fromString: (s) => ({ toString: () => s }) },
    Hbar: { fromTinybars: (s) => ({ tinybars: String(s) }) },
    PrivateKey: { fromStringECDSA: () => priv, fromStringED25519: () => ({ type: 'ED25519', publicKey: { toStringRaw: () => 'ed' } }), fromStringDer: () => priv },
    TopicCreateTransaction: class extends Tx { constructor() { super('create'); } },
    TopicMessageSubmitTransaction: class extends Tx { constructor() { super('submit'); } },
  };
}
const NO_SDK = new Proxy({}, { get(_, p) { throw new Error(`the SDK must not be touched here (${String(p)})`); } });
const opOf = (k, extra = {}) => ({ accountId: null, privateKey: k.hex, keyType: 'ecdsa', evmAddress: null, ...extra });

describe('fee math — integers only, rounded UP, at the worse of the two published rates', () => {
  test('$0.01 at 135832 cents / 30000 HBAR = 22086107 tinybars (22086106.4 rounded up); a topic with its submit key = $0.02; a 128-byte message = $0.00018904', () => {
    assert.equal(tinybarsAt(FEES_TINYCENTS.ConsensusCreateTopic, RATE.current_rate), 22086107n);
    assert.equal(usdOf(topicCreateTinycents(1)), '$0.02', 'the live estimator charges the submit key (KEYS, 0 included)');
    assert.equal(usdOf(submitTinycents(128)), '$0.00018904');
    assert.equal(usdOf(submitTinycents(89)), '$0.00017', 'an envelope of up to 100 bytes pays the base fee only');
    assert.equal(hbarOf(22086107n), '0.22086107');
    assert.equal(hbarOf(100000000n), '1');
  });
  test('--max-fee: a plain HBAR decimal (≤ 8 places), > 0, ≤ 10 HBAR — anything else is refused, never rounded', () => {
    assert.equal(parseMaxFee('0.5'), 50_000_000n);
    assert.equal(parseMaxFee('10'), 1_000_000_000n);
    assert.equal(parseMaxFee('0.00000001'), 1n);
    for (const bad of ['0', '0.0', '10.00000001', '1e3', '0.123456789', '-1', '', ' 1', '0x10', '1,5', '99999']) assert.throws(() => parseMaxFee(bad), code('bad_max_fee'), bad);
  });
  test('a mainnet write without a cap is refused; testnet keeps the SDK default when none is given', () => {
    assert.throws(() => resolveMaxFee({ network: 'mainnet' }), code('max_fee_required'));
    assert.equal(resolveMaxFee({ network: 'testnet' }), null);
    assert.equal(resolveMaxFee({ network: 'mainnet', maxFee: '0.67' }), 67_000_000n);
  });
});

describe('keyless preflight against a fail-closed loopback mirror', () => {
  test('an address nothing was sent to → NOT_CREATED (exit 11): fund first (his hands, the SENDER pays creation), then topic-create, then the anchors', async () => {
    const m = await mirror([]);
    const r = await preflight({ network: 'mainnet', evmAddress: `0x${'ab'.repeat(20)}`, anchors: 2, base: m.base });
    assert.equal(r.verdict, 'NOT_CREATED'); assert.equal(PREFLIGHT_EXIT[r.verdict], 11);
    assert.deepEqual(r.steps.map((s) => s.step), ['fund', 'topic-create', 'anchor']);
    assert.equal(r.steps[0].sender_fee.usd, '$0.0501');
    assert.equal(r.steps[1].fee.tinybars, '44172213'); assert.equal(r.steps[1].completes_hollow_account, true); assert.equal(r.steps[1].max_fee_hbar, '1.33');
    assert.equal(r.steps[2].fee_each.tinybars, '417516'); assert.equal(r.steps[2].max_fee_hbar, '0.02');
    assert.equal(r.total.tinybars, String(44172213n + 2n * 417516n));
    assert.equal(r.exchange_rate.mirror_timestamp, RATE.timestamp);
    assert.ok(m.requests.every((q) => q.startsWith('GET ')), 'only GETs: nothing is ever written');
  });
  test('a HOLLOW account with enough HBAR → READY; the topic-create completes it; too little → UNDERFUNDED (exit 12)', async () => {
    const evm = `0x${'cd'.repeat(20)}`;
    const m = await mirror([accountBody({ account: '0.0.5001', evm, key: null, balance: 100_000_000 }), accountBody({ account: '0.0.5002', evm: `0x${'ce'.repeat(20)}`, key: null, balance: 1000 })]);
    const r = await preflight({ evmAddress: evm, anchors: 3, base: m.base });
    assert.equal(r.verdict, 'READY'); assert.equal(r.account.state, 'HOLLOW'); assert.equal(r.account.id, '0.0.5001'); assert.equal(r.steps[0].step, 'topic-create'); assert.equal(r.steps[0].completes_hollow_account, true);
    assert.equal(r.account.hashscan, 'https://hashscan.io/mainnet/account/0.0.5001');
    const u = await preflight({ evmAddress: `0x${'ce'.repeat(20)}`, base: m.base });
    assert.equal(u.verdict, 'UNDERFUNDED'); assert.equal(PREFLIGHT_EXIT[u.verdict], 12);
  });
  test('ECDSA account → READY, no completion; an Ed25519 or deleted account → REFUSED (exit 13); an existing topic skips topic-create', async () => {
    const m = await mirror([
      accountBody({ account: '0.0.6001', evm: `0x${'11'.repeat(20)}`, key: { _type: 'ECDSA_SECP256K1', key: `02${'aa'.repeat(32)}` }, balance: 500_000_000 }),
      accountBody({ account: '0.0.6002', evm: `0x${'0'.repeat(34)}${'177'.padStart(6, '0')}`, key: { _type: 'ED25519', key: 'bb'.repeat(32) }, balance: 500_000_000 }),
      accountBody({ account: '0.0.6003', evm: `0x${'33'.repeat(20)}`, key: null, balance: 500_000_000, deleted: true }),
    ]);
    const e = await preflight({ account: '0.0.6001', topic: '0.0.4242', anchors: 1, base: m.base });
    assert.equal(e.verdict, 'READY'); assert.deepEqual(e.steps.map((s) => s.step), ['anchor']);
    assert.equal((await preflight({ account: '0.0.6002', base: m.base })).verdict, 'REFUSED');
    assert.equal((await preflight({ account: '0.0.6003', base: m.base })).verdict, 'REFUSED');
  });
  test('fails closed: an unknown ACCOUNT ID is an error (not "not created"), a portal 404 is not an answer, a garbage rate and a lying mirror throw', async () => {
    const ok = await mirror([]);
    await assert.rejects(preflight({ account: '0.0.999999', base: ok.base }), code('account_not_found'));
    const portal = await mirror([], { mode: 'portal404' });
    await assert.rejects(lookupAccount(`0x${'ab'.repeat(20)}`, { base: portal.base }), code('mirror_http'));
    const garbage = await mirror([], { mode: 'garbage-rate' });
    await assert.rejects(readExchangeRate({ base: garbage.base }), code('mirror_bad_shape'));
    const liar = await mirror([accountBody({ account: '0.0.7001', evm: `0x${'77'.repeat(20)}` })], { mode: 'liar' });
    await assert.rejects(lookupAccount(`0x${'77'.repeat(20)}`, { base: liar.base }), code('mirror_bad_shape'));
    await assert.rejects(preflight({ evmAddress: '0x1234', base: ok.base }), code('bad_account'));
    await assert.rejects(preflight({ evmAddress: `0x${'ab'.repeat(20)}`, account: '0.0.1', base: ok.base }), code('bad_account'));
  });
});

describe('a mainnet write: capped, and its payer resolved + checked on the mirror before anything is signed', () => {
  test('no --max-fee → refused BEFORE the SDK loads or the mirror is asked', async () => {
    const m = await mirror([]);
    await assert.rejects(createTopic({ ...MAINNET, operator: opOf(synthKey()), sdk: NO_SDK, mirrorBase: m.base }), code('max_fee_required'));
    await assert.rejects(submitAnchor({ ...MAINNET, topic: '0.0.4242', bytes: buildAnchor(sha256Hex('r'), 'rested'), operator: opOf(synthKey()), sdk: NO_SDK, mirrorBase: m.base }), code('max_fee_required'));
    assert.equal(m.requests.length, 0);
  });
  test('ACCOUNT_ID left out + a HOLLOW account at the key\'s EVM address → the operator is the resolved NUMBER, the cap is set, the result says it completed the account', async () => {
    const k = synthKey();
    const m = await mirror([accountBody({ account: '0.0.8001', evm: k.evm, key: null, balance: 150_000_000 })]);
    const sdk = fakeSdk(k);
    const r = await createTopic({ ...MAINNET, operator: opOf(k), sdk, maxFee: '0.67', mirrorBase: m.base });
    assert.equal(sdk.calls.clients[0].network, 'mainnet');
    assert.equal(sdk.calls.clients[0].operator.id, '0.0.8001');
    assert.deepEqual(sdk.calls.txs[0].set.maxFee, { tinybars: '67000000' });
    assert.equal(r.operator_account, '0.0.8001'); assert.equal(r.completes_hollow_account, true); assert.equal(r.max_fee_hbar, '0.67');
    assert.equal(r.hashscan, 'https://hashscan.io/mainnet/topic/0.0.4242');
    const a = await submitAnchor({ ...MAINNET, topic: '0.0.4242', bytes: buildAnchor(sha256Hex('a receipt'), 'rested'), operator: opOf(k), sdk, maxFee: '0.06', mirrorBase: m.base, readBack: { attempts: 0 } });
    assert.equal(a.sequence, 1); assert.deepEqual(sdk.calls.txs[1].set.maxFee, { tinybars: '6000000' });
  });
  test('refused before any transaction exists: not created yet · another key on the account · a hollow account of another address · EVM_ADDRESS that is not the key\'s · balance below the cap', async () => {
    const k = synthKey(); const other = synthKey();
    const m = await mirror([
      accountBody({ account: '0.0.8101', evm: k.evm, key: { _type: 'ECDSA_SECP256K1', key: other.compressed }, balance: 900_000_000 }),
      accountBody({ account: '0.0.8102', evm: other.evm, key: null, balance: 900_000_000 }),
    ]);
    const k2 = synthKey();
    const lowM = await mirror([accountBody({ account: '0.0.8103', evm: k2.evm, key: null, balance: 1_000_000 })]);
    const fresh = synthKey();
    const cases = [ // [the key, the operator file, the mirror, the refusal]
      [fresh, opOf(fresh), m.base, 'account_not_created'],
      [k, opOf(k), m.base, 'key_mismatch'],
      [k, opOf(k, { accountId: '0.0.8102' }), m.base, 'key_mismatch'],
      [k, opOf(k, { evmAddress: other.evm }), m.base, 'key_mismatch'],
      [k2, opOf(k2), lowM.base, 'insufficient_balance'],
    ];
    for (const [key, operator, base, want] of cases) {
      const sdk = fakeSdk(key);
      await assert.rejects(createTopic({ ...MAINNET, operator, sdk, maxFee: '0.67', mirrorBase: base }), code(want), want);
      assert.equal(sdk.calls.txs.length, 0, `${want}: no transaction was even built`);
    }
  });
  test('NETWORK=mainnet in the operator file + a testnet write → refused before the SDK loads (and the other way round)', async () => {
    const k = synthKey();
    await assert.rejects(createTopic({ network: 'testnet', env: {}, operator: opOf(k, { accountId: '0.0.1', network: 'mainnet' }), sdk: NO_SDK }), code('network_mismatch'));
    await assert.rejects(createTopic({ ...MAINNET, maxFee: '0.67', operator: opOf(k, { network: 'testnet' }), sdk: NO_SDK }), code('network_mismatch'));
  });
  test('a matching complete ECDSA account passes; testnet with ACCOUNT_ID never asks the mirror (the 5 Dec path is unchanged)', async () => {
    const k = synthKey();
    const m = await mirror([accountBody({ account: '0.0.8201', evm: k.evm, key: { _type: 'ECDSA_SECP256K1', key: k.compressed }, balance: 900_000_000 })]);
    const r = await createTopic({ ...MAINNET, operator: opOf(k, { accountId: '0.0.8201' }), sdk: fakeSdk(k), maxFee: '0.67', mirrorBase: m.base });
    assert.equal(r.completes_hollow_account, false);
    const before = m.requests.length;
    await createTopic({ network: 'testnet', operator: opOf(k, { accountId: '0.0.8201' }), sdk: fakeSdk(k), env: {}, mirrorBase: m.base });
    assert.equal(m.requests.length, before);
  });
});

describe('the Reserve hook on mainnet', () => {
  test('createHcsAnchors refuses a mainnet adapter without a fee cap AT CONSTRUCTION; with one, describe() shows it', () => {
    assert.throws(() => createHcsAnchors({ ...MAINNET, topic: '0.0.4242' }), code('max_fee_required'));
    const a = createHcsAnchors({ ...MAINNET, topic: '0.0.4242', maxFee: '0.02', submit: async () => ({ sequence: 1 }) });
    assert.equal(a.describe().max_fee_hbar, '0.02');
    assert.equal(a.describe().hashscan, 'https://hashscan.io/mainnet/topic/0.0.4242');
    assert.ok(!('max_fee_hbar' in createHcsAnchors({ topic: '0.0.4242', env: {} }).describe()), 'testnet keeps the SDK default and the 5 Dec describe() shape when no cap is given');
  });
});

let REAL = null;
try { REAL = await import('@hiero-ledger/sdk'); } catch { try { REAL = await import('@hashgraph/sdk'); } catch { /* not installed: declared below */ } }
let PROTO = null;
try { PROTO = (await import('@hiero-ledger/proto')).proto; } catch { /* comes with the SDK */ }
describe('the REAL @hiero-ledger/sdk builds + signs (never sends) the TopicCreate a hollow account pays', () => {
  test('payer = the resolved number · the signature carries the FULL compressed key · fee cap = ours · submit key = the operator · no admin key · our memo', { skip: REAL && PROTO ? false : '@hiero-ledger/sdk not installed here (npm install inside packages/hcs-anchor)' }, async () => {
    const k = synthKey();
    const m = await mirror([accountBody({ account: '0.0.8301', evm: k.evm, key: null, balance: 150_000_000 })]);
    const sent = [];
    class RecordingTopicCreate extends REAL.TopicCreateTransaction {
      async execute(client) { // everything the SDK does before the wire — freeze with the client's node list + the operator's signature — then STOP
        if (!this.isFrozen()) this.freezeWith(client);
        await this.signWithOperator(client);
        sent.push(Buffer.from(this.toBytes()));
        return { transactionId: this.transactionId, async getReceipt() { return { status: 'SUCCESS', topicId: { toString: () => '0.0.4242' } }; } };
      }
    }
    const sdk = { ...REAL, TopicCreateTransaction: RecordingTopicCreate };
    const r = await createTopic({ ...MAINNET, operator: opOf(k), sdk, maxFee: '0.67', mirrorBase: m.base });
    assert.equal(r.operator_account, '0.0.8301');
    assert.equal(sent.length, 1);
    const list = PROTO.TransactionList.decode(sent[0]).transactionList;
    assert.ok(list.length >= 1);
    for (const t of list) {
      const signed = PROTO.SignedTransaction.decode(t.signedTransactionBytes);
      const body = PROTO.TransactionBody.decode(signed.bodyBytes);
      assert.equal(String(body.transactionID.accountID.accountNum), '8301', 'the payer is the account NUMBER resolved from the mirror (the alias form is not valid for a payer)');
      assert.equal(String(body.transactionFee), '67000000', 'the cap is --max-fee, not the SDK default of 25 HBAR');
      const pairs = signed.sigMap.sigPair;
      assert.equal(pairs.length, 1);
      assert.equal(Buffer.from(pairs[0].pubKeyPrefix).toString('hex'), k.compressed, 'the FULL 33-byte compressed key: the network derives the EVM address from it to complete the hollow account');
      assert.ok(pairs[0].ECDSASecp256k1 && pairs[0].ECDSASecp256k1.length === 64, 'an ECDSA secp256k1 signature (r‖s)');
      const ct = body.consensusCreateTopic;
      assert.equal(Buffer.from(ct.submitKey.ECDSASecp256k1).toString('hex'), k.compressed, 'submit key = the operator key');
      assert.ok(!ct.adminKey, 'no admin key: nobody, the ʻohana included, can alter or delete the topic');
      assert.equal(ct.memo, DEFAULT_MEMO);
    }
  });
});
