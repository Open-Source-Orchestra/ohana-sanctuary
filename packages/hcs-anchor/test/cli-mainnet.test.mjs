// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// The mainnet-day CLI, as sysadmin will type it tomorrow: `preflight` (keyless, against a loopback mirror here) prints the plan and exits with its verdict;
// a mainnet write without --max-fee exits 3 BEFORE anything is read or loaded; the key of the operator file is never printed.
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';
import { sha256Hex } from '../src/envelope.mjs';
import { accountBody, startAccountsMirror } from './helpers/mirror-accounts.mjs';

const BIN = join(dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'ohana-anchor.mjs');
const dir = mkdtempSync(join(tmpdir(), 'ohana-anchor-cli-mainnet-'));
const servers = [];
after(async () => { rmSync(dir, { recursive: true, force: true }); for (const s of servers) await s.close(); });
const run = (args, env = {}) => new Promise((done) => { const c = spawn(process.execPath, [BIN, ...args], { env: { PATH: process.env.PATH, HOME: process.env.HOME, ...env }, stdio: ['ignore', 'pipe', 'pipe'] }); let out = ''; let err = ''; c.stdout.on('data', (d) => { out += d; }); c.stderr.on('data', (d) => { err += d; }); c.on('close', (code) => done({ code, out, err })); });
const HEX = randomBytes(32).toString('hex'); // synthetic, generated here
const opFile = () => { const p = join(dir, 'op.env'); writeFileSync(p, `PRIVATE_KEY=0x${HEX}\nKEY_TYPE=ecdsa\n`, { mode: 0o600 }); chmodSync(p, 0o600); return p; };

describe('ohana-anchor preflight (keyless)', () => {
  test('not created yet → exit 11, the steps in order with HIS HANDS first, the network\'s rate and its timestamp', async () => {
    const m = await startAccountsMirror([]); servers.push(m);
    const r = await run(['preflight', '--evm-address', `0x${'ab'.repeat(20)}`, '--anchors', '2', '--base', m.base]);
    assert.equal(r.code, 11, r.err);
    assert.match(r.out, /^NOT_CREATED · mainnet ·/);
    assert.match(r.out, /1\. fund \(HIS HANDS\): send HBAR to 0xabab/);
    assert.match(r.out, /2\. topic-create: 0\.44172213 HBAR \(\$0\.02\) · --max-fee 1\.33 · this transaction completes the hollow account/);
    assert.match(r.out, /3\. anchor × 2: 0\.00417516 HBAR \(\$0\.00018904\) each · --max-fee 0\.02/);
    assert.match(r.out, /mirror 1796493659\.198129104/);
  });
  test('--json: READY for a funded hollow account (exit 0); both selectors at once is refused', async () => {
    const evm = `0x${'cd'.repeat(20)}`;
    const m = await startAccountsMirror([accountBody({ account: '0.0.5001', evm, key: null, balance: 200_000_000 })]); servers.push(m);
    const r = await run(['preflight', '--evm-address', evm, '--base', m.base, '--json']);
    assert.equal(r.code, 0, r.err);
    const j = JSON.parse(r.out);
    assert.equal(j.verdict, 'READY'); assert.equal(j.account.id, '0.0.5001'); assert.equal(j.account.state, 'HOLLOW');
    const both = await run(['preflight', '--evm-address', evm, '--account', '0.0.5001', '--base', m.base]);
    assert.notEqual(both.code, 0);
  });
});

describe('a mainnet write without --max-fee', () => {
  test('exit 3 (refused by a law) before any mirror read or SDK load; the key is never printed', async () => {
    const m = await startAccountsMirror([]); servers.push(m);
    const args = ['anchor', '--network', 'mainnet', '--i-mean-mainnet', '--topic', '0.0.4242', '--sha256', sha256Hex('r'), '--kind', 'rested', '--operator-file', opFile(), '--base', m.base];
    const r = await run(args, { OHANA_MAINNET: '1' });
    assert.equal(r.code, 3, r.err);
    assert.match(r.err, /max_fee_required/);
    assert.equal(m.requests.length, 0, 'nothing was asked of any mirror');
    assert.ok(!`${r.out}${r.err}`.toLowerCase().includes(HEX));
    const t = await run(['topic-create', '--network', 'mainnet', '--i-mean-mainnet', '--operator-file', opFile(), '--base', m.base], { OHANA_MAINNET: '1' });
    assert.equal(t.code, 3, t.err);
    const big = await run([...args, '--max-fee', '50'], { OHANA_MAINNET: '1' });
    assert.equal(big.code, 1); assert.match(big.err, /bad_max_fee/);
  });
  test('a mainnet DRY RUN still needs both signals and says the cap is required for the real run', async () => {
    const r = await run(['topic-create', '--dry-run', '--network', 'mainnet', '--i-mean-mainnet'], { OHANA_MAINNET: '1' });
    assert.equal(r.code, 0, r.err);
    assert.match(r.out, /fee cap \(required: --max-fee\)/);
    const c = await run(['topic-create', '--dry-run', '--network', 'mainnet', '--i-mean-mainnet', '--max-fee', '0.67'], { OHANA_MAINNET: '1' });
    assert.match(c.out, /fee cap 0\.67/);
  });
});
