// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// The CLI, as a judge or Shaka would run it: dry runs print the exact bytes with no network; a key in argv, a loose key file or mainnet without the flags exit 3;
// verify/compare run against a loopback mirror. Signed receipts for `compare` are built with the Reserve's own code and throwaway keys generated here.
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';
import { buildAnchor, sha256Hex } from '../src/envelope.mjs';
import { startMirror, page, mirrorMessage } from './helpers/mirror.mjs';
import { buildReceipt, receiptLine } from '../../reserve/src/receipts.mjs';
import { ownerKeysFrom } from '../../reserve/src/keys.mjs';
import { generateOwnerKeys } from '../../capsule-core/src/index.mjs';

const BIN = join(dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'ohana-anchor.mjs');
const dir = mkdtempSync(join(tmpdir(), 'ohana-anchor-cli-'));
const servers = [];
after(async () => { rmSync(dir, { recursive: true, force: true }); for (const s of servers) await s.close(); });
const SHA_A = sha256Hex('a rest receipt');
const HEX = randomBytes(32).toString('hex'); // synthetic operator key, generated here
const run = (args, env = {}) => { const r = spawnSync(process.execPath, [BIN, ...args], { encoding: 'utf8', env: { PATH: process.env.PATH, HOME: process.env.HOME, ...env } }); return { code: r.status, out: r.stdout, err: r.stderr }; };
// the loopback mirror lives in THIS process: a child that talks to it must be spawned asynchronously (spawnSync would block the server's event loop)
const runAsync = (args, env = {}) => new Promise((done) => { const c = spawn(process.execPath, [BIN, ...args], { env: { PATH: process.env.PATH, HOME: process.env.HOME, ...env }, stdio: ['ignore', 'pipe', 'pipe'] }); let out = ''; let err = ''; c.stdout.on('data', (d) => { out += d; }); c.stderr.on('data', (d) => { err += d; }); c.on('close', (code) => done({ code, out, err })); });
const file = (name, text, mode = 0o600) => { const p = join(dir, name); writeFileSync(p, text, { mode }); chmodSync(p, mode); return p; };

describe('dry-run: the exact bytes, no network, no key', () => {
  test('--sha256 --kind; --receipt (last line of a jsonl); --json carries the HashScan URL', () => {
    let r = run(['dry-run', '--sha256', SHA_A.toUpperCase(), '--kind', 'rested']);
    assert.equal(r.code, 0, r.err);
    assert.equal(r.out, `ohatag/0.1 rested sha256:${SHA_A}\n`);
    const rec = file('receipts.jsonl', `${JSON.stringify({ type: 'rested', id: sha256Hex('older') })}\n${JSON.stringify({ type: 'woke', id: SHA_A })}\n`);
    r = run(['dry-run', '--receipt', rec, '--topic', '0.0.1234', '--json']);
    assert.equal(r.code, 0, r.err);
    const j = JSON.parse(r.out);
    assert.equal(j.bytes_ascii, `ohatag/0.1 woke sha256:${SHA_A}`);
    assert.equal(j.bytes_length, 87); // 'ohatag/0.1 woke sha256:' + 64 hex
    assert.equal(j.hashscan, 'https://hashscan.io/testnet/topic/0.0.1234');
    assert.equal(j.network, 'testnet');
    const bytes = file('capsule.bin', 'an encrypted capsule');
    r = run(['dry-run', '--file', bytes, '--kind', 'capsule']);
    assert.equal(r.out.trim(), buildAnchor(sha256Hex('an encrypted capsule'), 'capsule').toString('ascii'));
  });
  test('usage errors exit 2: no command, unknown command, unknown flag, two sources, --kind with --receipt, missing --kind', () => {
    for (const args of [[], ['publish'], ['dry-run', '--sha256', SHA_A, '--kind', 'rested', '--bogus', '1'], ['dry-run', '--sha256', SHA_A, '--file', '/x', '--kind', 'a'], ['dry-run', '--receipt', '/x', '--kind', 'a'], ['dry-run', '--sha256', SHA_A], ['anchor', '--sha256', SHA_A, '--kind', 'a', '--dry-run'], ['topic-create'], ['verify', '--sha256', SHA_A]]) {
      const r = run(args);
      assert.equal(r.code, 2, `${args.join(' ')} → ${r.err}`);
    }
  });
  test('a bad kind or digest is a failure (1), never a best effort', () => {
    assert.equal(run(['dry-run', '--sha256', SHA_A, '--kind', 'Rested']).code, 1);
    assert.equal(run(['dry-run', '--sha256', 'abc', '--kind', 'rested']).code, 1);
  });
});

describe('law L2 and the mainnet gate exit 3', () => {
  test('a key in argv is refused before parsing and never echoed', () => {
    for (const bad of [`--operator-key=${HEX}`, `--private-key=${HEX}`, `--key=${HEX}`]) {
      const r = run(['anchor', '--topic', '0.0.1', '--sha256', SHA_A, '--kind', 'rested', bad]);
      assert.equal(r.code, 3, bad);
      assert.match(r.err, /refusing/);
      assert.ok(!r.err.includes(HEX) && !r.out.includes(HEX), 'THE KEY WAS PRINTED');
    }
  });
  test('a loose operator file is refused even for a dry run; a 0600 one is read and its key never printed', () => {
    const loose = file('loose.env', `ACCOUNT_ID=0.0.4242\nPRIVATE_KEY=${HEX}\n`, 0o644);
    let r = run(['anchor', '--dry-run', '--topic', '0.0.1', '--sha256', SHA_A, '--kind', 'rested', '--operator-file', loose]);
    assert.equal(r.code, 3);
    assert.match(r.err, /refus/);
    assert.ok(!r.err.includes(HEX));
    const tight = file('tight.env', `ACCOUNT_ID=0.0.4242\nPRIVATE_KEY=${HEX}\n`, 0o600);
    r = run(['anchor', '--dry-run', '--topic', '0.0.1', '--sha256', SHA_A, '--kind', 'rested', '--operator-file', tight, '--json']);
    assert.equal(r.code, 0, r.err);
    const j = JSON.parse(r.out);
    assert.equal(j.operator_account, '0.0.4242');
    assert.equal(j.dry_run, true);
    assert.ok(!r.out.includes(HEX) && !r.out.includes(Buffer.from(HEX, 'hex').toString('base64')));
    r = run(['topic-create', '--dry-run', '--operator-file', tight]);
    assert.equal(r.code, 0, r.err);
    assert.match(r.out, /DRY RUN .* testnet .* submit key; paid by 0\.0\.4242/);
    assert.equal(run(['topic-create', '--dry-run']).code, 0, 'a dry run needs no operator at all');
  });
  test('mainnet is refused without BOTH --i-mean-mainnet and OHANA_MAINNET=1 (and testnet is the default)', () => {
    const base = ['anchor', '--dry-run', '--topic', '0.0.1', '--sha256', SHA_A, '--kind', 'rested', '--network', 'mainnet'];
    assert.equal(run(base).code, 3);
    assert.equal(run([...base, '--i-mean-mainnet']).code, 3);
    assert.equal(run(base, { OHANA_MAINNET: '1' }).code, 3);
    assert.equal(run(['topic-create', '--dry-run', '--network', 'mainnet', '--i-mean-mainnet']).code, 3);
    const r = run([...base, '--i-mean-mainnet'], { OHANA_MAINNET: '1' });
    assert.equal(r.code, 0, 'with both signals a DRY RUN on mainnet is allowed (still no network)');
    assert.match(r.out, /DRY RUN .* on mainnet/);
    assert.equal(run(['anchor', '--dry-run', '--topic', '0.0.1', '--sha256', SHA_A, '--kind', 'rested', '--network', 'devnet']).code, 1);
  });
});

describe('verify and compare against a loopback mirror', () => {
  test('verify: ANCHORED exits 0, NOT_FOUND 10, an unreachable mirror 30', async () => {
    const s = await startMirror([page([mirrorMessage(buildAnchor(SHA_A, 'rested'), 42, '1000.000000001')])]); servers.push(s);
    let r = await runAsync(['verify', '--topic', '0.0.1234', '--sha256', SHA_A, '--kind', 'rested', '--base', s.base]);
    assert.equal(r.code, 0, r.err);
    assert.match(r.out, /^ANCHORED · topic 0\.0\.1234 · testnet .* seq 42 @ 1000\.000000001/);
    r = await runAsync(['verify', '--topic', '0.0.1234', '--sha256', sha256Hex('never anchored'), '--base', s.base, '--json']);
    assert.equal(r.code, 10);
    assert.equal(JSON.parse(r.out).verdict, 'NOT_FOUND');
    r = await runAsync(['verify', '--topic', '0.0.1234', '--sha256', SHA_A, '--base', 'http://127.0.0.1:1']);
    assert.equal(r.code, 30);
    assert.match(r.err, /mirror_unreachable/);
    assert.equal((await runAsync(['verify', '--topic', '0.0.1234', '--sha256', SHA_A, '--base', s.base, '--max-pages', '0'])).code, 2);
  });
  test('compare: the signed chain is verified against the owner key you NAME (law L22), then every id is looked up', async () => {
    const keys = ownerKeysFrom({ ...generateOwnerKeys(), signOnly: true }); // throwaway keys, generated here; sign-only (no recovery key needed to sign receipts)
    const agentRef = randomBytes(16).toString('base64url');
    const r1 = buildReceipt({ type: 'rested', agent_ref: agentRef, seq: 1, ts: '2026-12-05T01:00:00Z', prev: null }, keys.signer());
    const r2 = buildReceipt({ type: 'woke', agent_ref: agentRef, seq: 2, ts: '2026-12-05T01:01:00Z', prev: r1.id, wake: { hydrate: 'project' } }, keys.signer());
    const chain = file('chain.jsonl', `${receiptLine(r1)}\n${receiptLine(r2)}\n`);
    const full = await startMirror([page([mirrorMessage(buildAnchor(r2.id, 'woke'), 2, '2'), mirrorMessage(buildAnchor(r1.id, 'rested'), 1, '1')])]); servers.push(full);
    let r = await runAsync(['compare', '--topic', '0.0.1234', '--receipts', chain, '--owner-pub', keys.publicKey, '--base', full.base]);
    assert.equal(r.code, 0, r.err);
    assert.match(r.out, /^ANCHORED · chain trusted · 2\/2 receipts anchored/);
    const half = await startMirror([page([mirrorMessage(buildAnchor(r1.id, 'rested'), 1, '1')])]); servers.push(half);
    r = await runAsync(['compare', '--topic', '0.0.1234', '--receipts', chain, '--owner-pub', keys.publicKey, '--base', half.base, '--json']);
    assert.equal(r.code, 10);
    const j = JSON.parse(r.out);
    assert.equal(j.verdict, 'NOT_FOUND');
    assert.deepEqual(j.receipts.map((x) => x.verdict), ['ANCHORED', 'NOT_FOUND']);
    r = await runAsync(['compare', '--topic', '0.0.1234', '--receipts', chain, '--allow-untrusted', '--base', full.base]);
    assert.equal(r.code, 0);
    assert.match(r.out, /NOT trusted/);
    assert.equal((await runAsync(['compare', '--topic', '0.0.1234', '--receipts', chain, '--base', full.base])).code, 2, 'no key named and no explicit opt-out');
    const other = ownerKeysFrom({ ...generateOwnerKeys(), signOnly: true });
    r = await runAsync(['compare', '--topic', '0.0.1234', '--receipts', chain, '--owner-pub', other.publicKey, '--base', full.base]);
    assert.equal(r.code, 1);
    assert.match(r.out, /CHAIN INVALID .* signer_mismatch/);
    const tampered = file('tampered.jsonl', `${receiptLine(r1)}\n${receiptLine({ ...r2, ts: '2026-12-05T01:02:00Z' })}\n`);
    r = await runAsync(['compare', '--topic', '0.0.1234', '--receipts', tampered, '--owner-pub', keys.publicKey, '--base', full.base]);
    assert.equal(r.code, 1);
    assert.match(r.out, /CHAIN INVALID/);
  });
});
