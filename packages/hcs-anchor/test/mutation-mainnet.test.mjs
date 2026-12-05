// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// Mutation twins for the mainnet-day rules: break ONE enforcing line in a throwaway copy of src and prove the matching property then FAILS.
// Covers: --max-fee required on mainnet · a hollow account only accepts the key of its own EVM address · fees round UP · a portal 404 is not "not created" ·
// the balance must cover the cap · the ceiling on --max-fee.
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import { cp, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createECDH, randomBytes } from 'node:crypto';
import { keccak256Hex } from '../../gift-rail/src/keccak.mjs';
import { RATE, accountBody, startAccountsMirror } from './helpers/mirror-accounts.mjs';

const PKG = join(dirname(fileURLToPath(import.meta.url)), '..');
const scratch = mkdtempSync(join(tmpdir(), 'hcs-mainnet-mutants-'));
const servers = [];
after(async () => { for (const s of servers) await s.close(); await rm(scratch, { recursive: true, force: true }); });
let n = 0;
async function load(file = null, from = null, to = null) {
  const root = join(scratch, `m${++n}`);
  await mkdir(root, { recursive: true });
  await cp(join(PKG, 'src'), join(root, 'src'), { recursive: true });
  if (file) {
    const p = join(root, 'src', file);
    const src = await readFile(p, 'utf8');
    assert.equal(src.split(from).length - 1, 1, `mutation target must occur exactly once in ${file}: ${from.slice(0, 80)}`);
    await writeFile(p, src.replace(from, () => to));
  }
  return import(pathToFileURL(join(root, 'src', 'index.mjs')).href);
}
const mirror = async (accounts, opts) => { const m = await startAccountsMirror(accounts, opts); servers.push(m); return m; };
const MAINNET = { network: 'mainnet', iMeanMainnet: true, env: { OHANA_MAINNET: '1' } };
function synthKey() { const raw = randomBytes(32); const e = createECDH('secp256k1'); e.setPrivateKey(raw); return { hex: raw.toString('hex'), compressed: e.getPublicKey(null, 'compressed').toString('hex'), evm: `0x${keccak256Hex(e.getPublicKey(null, 'uncompressed').subarray(1)).replace(/^0x/, '').slice(-40)}` }; }
function fakeSdk(k) {
  const txs = [];
  class Tx { constructor() { txs.push(this); } setTopicMemo() { return this; } setSubmitKey() { return this; } setMaxTransactionFee() { return this; } async execute(c) { return { transactionId: { toString: () => c.id }, async getReceipt() { return { status: 'SUCCESS', topicId: { toString: () => '0.0.4242' } }; } }; } }
  return { txs, Client: { forName: () => { const c = { setOperator(id) { c.id = String(id); return c; }, close() {} }; return c; } }, AccountId: { fromString: (s) => s }, Hbar: { fromTinybars: (s) => s },
    PrivateKey: { fromStringECDSA: () => ({ type: 'secp256k1', publicKey: { toEvmAddress: () => k.evm.slice(2), toStringRaw: () => k.compressed } }) }, TopicCreateTransaction: Tx };
}
const opOf = (k) => ({ accountId: null, privateKey: k.hex, keyType: 'ecdsa', evmAddress: null });

// Each property returns true when the rule HOLDS for the module `M`.
const PROPS = {
  async maxFeeRequired(M) { try { await M.createTopic({ ...MAINNET, operator: opOf(synthKey()), sdk: fakeSdk(synthKey()), mirrorBase: 'http://127.0.0.1:9' }); return false; } catch (e) { return e.code === 'max_fee_required'; } },
  async hollowNeedsItsOwnKey(M) {
    const k = synthKey(); const other = synthKey();
    const m = await mirror([accountBody({ account: '0.0.9001', evm: other.evm, key: null, balance: 900_000_000 })]);
    try { await M.createTopic({ ...MAINNET, operator: { ...opOf(k), accountId: '0.0.9001' }, sdk: fakeSdk(k), maxFee: '0.67', mirrorBase: m.base }); return false; } catch (e) { return e.code === 'key_mismatch'; }
  },
  async feesRoundUp(M) { return M.tinybarsAt(M.FEES_TINYCENTS.ConsensusCreateTopic, RATE.current_rate) === 22086107n; },
  async portal404IsNotAnAnswer(M) { const m = await mirror([], { mode: 'portal404' }); try { await M.lookupAccount(`0x${'ab'.repeat(20)}`, { base: m.base }); return false; } catch (e) { return e.code === 'mirror_http'; } },
  async balanceCoversCap(M) {
    const k = synthKey();
    const m = await mirror([accountBody({ account: '0.0.9002', evm: k.evm, key: null, balance: 1_000 })]);
    try { await M.createTopic({ ...MAINNET, operator: opOf(k), sdk: fakeSdk(k), maxFee: '0.67', mirrorBase: m.base }); return false; } catch (e) { return e.code === 'insufficient_balance'; }
  },
  async capCeiling(M) { try { M.parseMaxFee('50'); return false; } catch (e) { return e.code === 'bad_max_fee'; } },
};
const TWINS = [
  ['maxFeeRequired', 'anchor.mjs', "if (network === 'mainnet') throw new AnchorError('max_fee_required'", "if (false) throw new AnchorError('max_fee_required'"],
  ['hollowNeedsItsOwnKey', 'anchor.mjs', "acct.state === 'HOLLOW' ? ecdsa && acct.evm_address === evm", "acct.state === 'HOLLOW' ? ecdsa"],
  ['feesRoundUp', 'mainnet.mjs', 'return (num + den - 1n) / den;', 'return num / den;'],
  ['portal404IsNotAnAnswer', 'mainnet.mjs', "if (said === 'Not found') return null;", 'return null;'],
  ['balanceCoversCap', 'anchor.mjs', 'if (maxFeeTinybars !== null && acct.balance_tinybars < maxFeeTinybars) throw', 'if (false) throw'],
  ['capCeiling', 'mainnet.mjs', 'if (tinybars > MAX_FEE_CEILING_TINYBARS) throw', 'if (false) throw'],
];

describe('mainnet-day mutation twins: each rule holds on the real source and FAILS when its one line is broken', () => {
  for (const [prop, file, from, to] of TWINS) {
    test(`${prop}: holds as written, breaks with ${file} mutated`, async () => {
      assert.equal(await PROPS[prop](await load()), true, `${prop} must hold on the unmutated source`);
      assert.equal(await PROPS[prop](await load(file, from, to)), false, `${prop} must FAIL once "${from.slice(0, 60)}…" is broken`);
    });
  }
});
