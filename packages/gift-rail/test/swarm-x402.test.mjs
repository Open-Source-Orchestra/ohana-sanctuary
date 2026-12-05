// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// tools/swarm-x402.mjs — the steward pays rent for its own memory (a Swarm stamp + one upload over x402, USDC on Base), judged OFFLINE against a fake
// gateway on loopback that fails closed (helpers/fake-swarm-gateway.mjs). Synthetic payer keys made in code; a fetch that refuses every non-loopback host;
// every safety rule has a mutation twin (a throw-away copy with ONE line broken must turn the same scenario around).
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, rmSync, existsSync, chmodSync, symlinkSync, statSync } from 'node:fs';
import { createHash, randomBytes } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { keccak256 } from '../src/keccak.mjs';
import { bytesToHex, bigIntToBytes, utf8, hexToBytes } from '../src/bytes.mjs';
import { recoverAddress, mulBase, HALF_N, N } from '../src/secp256k1.mjs';
import { makeAuthorization, toWirePayload } from '../src/x402.mjs';
import { buildTransferWithAuthorizationTypedData } from '../src/eip712.mjs';
import { makeFakeWorld, LIVE } from './helpers/fake-swarm-gateway.mjs';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const TOOL = join(REPO, 'tools/swarm-x402.mjs');
const tool = await import(pathToFileURL(TOOL).href);
const { createPayer, rfc6979, signDigestWith } = await import(pathToFileURL(join(REPO, 'tools/lib/payer-signer.mjs')).href);

const T0 = Date.UTC(2026, 11, 6, 3, 0, 0); // a fixed clock: 6 Dec 2026 03:00Z
const PAST_COOL = (5 * 60 + 61) * 1000;     // past a default cooldown: the later of 5 min and validBefore (T+300 s) + 60 s = T+360 s, plus 1 s
const keyFor = (seed) => bytesToHex(keccak256(utf8('swarm-x402 test · synthetic · nobody owns this key · ' + seed)));
const LOOP = /^http:\/\/127\.0\.0\.1:\d+(?:\/|$)/;

/** a fresh world per scenario: fake gateway + reader + rpc, a temp dir with a synthetic 0600 key, a fixed clock, a fetch that refuses the outside world */
async function world(seed = 'payer') {
  const clock = { ms: T0 };
  const w = await makeFakeWorld({ now: () => Math.floor(clock.ms / 1000) });
  const dir = mkdtempSync(join(tmpdir(), 'ohana-swarm-x402-'));
  const keyFile = join(dir, 'payer.key');
  const keyHex = keyFor(seed);
  writeFileSync(keyFile, keyHex + '\n', { mode: 0o600 });
  chmodSync(keyFile, 0o600);
  const outside = [];
  const fetchGuard = (url, init) => { if (!LOOP.test(String(url))) { outside.push(String(url)); return Promise.reject(new Error('the test refuses the network')); } return fetch(url, init); };
  const env = { OHANA_MAINNET: '1', OHANA_X402_KEY_FILE: keyFile };
  const run = async (argv, { mod = tool, envOver } = {}) => {
    const lines = [];
    const code = await mod.main({ argv, env: envOver ?? env, fetch: fetchGuard, out: (s) => lines.push(s), now: () => new Date(clock.ms), sleep: async () => {} });
    return { code, text: lines.join('\n') };
  };
  const ledgerPath = join(dir, tool.LEDGER_NAME);
  const ledger = () => (existsSync(ledgerPath) ? readFileSync(ledgerPath, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);
  const stampArgs = (extra = []) => ['stamp', '--depth', '18', '--hours', '720', '--max-usd', '1', '--i-mean-mainnet', '--gateway', w.gateway, '--rpc', w.rpcs, ...extra];
  const done = async () => { await w.close(); rmSync(dir, { recursive: true, force: true }); assert.deepEqual(outside, [], 'nothing left this machine'); };
  return { w, clock, dir, keyFile, keyHex, env, run, ledger, ledgerPath, stampArgs, done, payerAddress: createPayer(keyHex).address };
}

/** a throw-away copy of a module with ONE line broken, its relative imports pointed back at the repo */
async function twin(srcPath, from, to) {
  const text = readFileSync(srcPath, 'utf8');
  assert.equal(text.split(from).length, 2, `mutation anchor must appear exactly once: ${from}`);
  const base = pathToFileURL(dirname(srcPath)).href + '/';
  const fixed = text.replace(from, to).replace(/from '(\.\.?\/[^']+)'/g, (_, rel) => `from '${new URL(rel, base).href}'`);
  const d = mkdtempSync(join(tmpdir(), 'ohana-swarm-x402-twin-'));
  const p = join(d, 'twin.mjs');
  writeFileSync(p, fixed);
  try { return await import(pathToFileURL(p).href); } finally { rmSync(d, { recursive: true, force: true }); }
}

describe('swarm-x402 · the payer signer (RFC 6979 on the kit\'s own curve)', () => {
  it('reproduces the widely published RFC 6979 secp256k1 vector byte for byte (key 1, sha256("Satoshi Nakamoto"))', () => {
    const h = new Uint8Array(createHash('sha256').update('Satoshi Nakamoto').digest());
    assert.equal(rfc6979(1n, h).next().value.toString(16), '8f8a276c19f4149656b280621e358cce24f5f52542772691ee69063b74f15d15');
    assert.equal(signDigestWith(1n, h).slice(0, 130), '0x934b1ea10a4b3c1757e2b0c017d0b6143ce3c9a7e6a4a49860d7a6ab210ee3d82442ce9d2b916064108014783e923ec36b49743e2ffa1c4496f01a512aafd9e5');
  });

  it('every signature recovers to the payer with the kit\'s ecrecover, is low-s, deterministic, and differs per digest (40 digests)', () => {
    const p = createPayer(keyFor('signer'));
    const sigs = new Set();
    for (let i = 0; i < 40; i++) {
      const h = keccak256(utf8('digest ' + i));
      const s = p.signDigest(h);
      assert.equal(s, p.signDigest(h), 'deterministic');
      assert.equal(recoverAddress(h, s, { strictLowS: true }).toLowerCase(), p.address.toLowerCase());
      assert.ok(BigInt('0x' + s.slice(66, 130)) <= HALF_N, 'low-s');
      sigs.add(s);
    }
    assert.equal(sigs.size, 40);
    assert.throws(() => createPayer('0x' + '00'.repeat(32)), /out of range/);
    assert.throws(() => createPayer('0x' + N.toString(16)), /out of range/);
    assert.throws(() => createPayer('not a key'), /content is not shown/);
  });

  // a third judge, byte for byte: OpenSSL's own RFC 6979 (deterministic ECDSA, OpenSSL ≥ 3.2) through Python `cryptography` — the same r‖s, low-s normalised
  const JUDGE = [
    'import json, sys',
    'from cryptography.hazmat.primitives.asymmetric import ec',
    'from cryptography.hazmat.primitives.asymmetric.utils import Prehashed, decode_dss_signature',
    'from cryptography.hazmat.primitives import hashes',
    'N = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141',
    'out = []',
    'for v in json.load(sys.stdin):',
    '    k = ec.derive_private_key(int(v["d"], 16), ec.SECP256K1())',
    '    r, s = decode_dss_signature(k.sign(bytes.fromhex(v["h"]), ec.ECDSA(Prehashed(hashes.SHA256()), deterministic_signing=True)))',
    '    out.append("%064x%064x" % (r, N - s if s > N // 2 else s))',
    'print(json.dumps(out))',
  ].join('\n');
  const py = spawnSync('python3', ['-I', '-c', 'from cryptography.hazmat.primitives.asymmetric import ec; import inspect; assert "deterministic_signing" in inspect.signature(ec.ECDSA.__init__).parameters'], { encoding: 'utf8' });
  it('a byte-exact judge: OpenSSL\'s deterministic ECDSA (via Python cryptography) gives the same r‖s for 12 digests under 3 synthetic keys', { skip: py.status === 0 ? false : 'python3 cryptography with deterministic_signing (OpenSSL ≥ 3.2) is not installed here: the byte-exact judge is skipped visibly' }, () => {
    const vec = [];
    for (let k = 0; k < 3; k++) {
      const d = BigInt(keyFor('rfc6979 judge ' + k));
      for (let i = 0; i < 4; i++) { const h = keccak256(utf8(`judge ${k}/${i}`)); vec.push({ d: d.toString(16), h: bytesToHex(h).slice(2), sig: signDigestWith(d, h) }); }
    }
    const r = spawnSync('python3', ['-I', '-c', JUDGE], { input: JSON.stringify(vec), encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(JSON.parse(r.stdout), vec.map((v) => v.sig.slice(2, 130)));
  });

  const openssl = spawnSync('openssl', ['version'], { encoding: 'utf8' });
  it('an independent judge, OpenSSL, verifies the signatures over the raw digests (secp256k1, pkeyutl -verify)', { skip: openssl.status === 0 ? false : 'openssl is not installed here: the second judge is skipped visibly' }, () => {
    const d = mkdtempSync(join(tmpdir(), 'ohana-swarm-x402-ossl-'));
    try {
      const k = keyFor('openssl');
      const p = createPayer(k);
      for (let i = 0; i < 3; i++) {
        const h = keccak256(utf8('openssl ' + i));
        const sig = p.signDigest(h);
        const r = hexToBytes('0x' + sig.slice(2, 66)); const s = hexToBytes('0x' + sig.slice(66, 130));
        const int = (b) => { let x = Buffer.from(b); while (x.length > 1 && x[0] === 0 && !(x[1] & 0x80)) x = x.subarray(1); if (x[0] & 0x80) x = Buffer.concat([Buffer.of(0), x]); return Buffer.concat([Buffer.of(0x02, x.length), x]); };
        const body = Buffer.concat([int(r), int(s)]);
        writeFileSync(join(d, 'sig.der'), Buffer.concat([Buffer.of(0x30, body.length), body]));
        writeFileSync(join(d, 'digest.bin'), Buffer.from(h));
        const pub = derivePubSpki(k);
        writeFileSync(join(d, 'pub.der'), pub);
        const v = spawnSync('openssl', ['pkeyutl', '-verify', '-pubin', '-keyform', 'DER', '-inkey', join(d, 'pub.der'), '-in', join(d, 'digest.bin'), '-sigfile', join(d, 'sig.der')], { encoding: 'utf8' });
        assert.match(v.stdout + v.stderr, /Signature Verified Successfully/, 'openssl verdict');
        // and a flipped digest is refused by the same judge (the judge is not vacuous)
        writeFileSync(join(d, 'digest.bin'), Buffer.from(keccak256(utf8('another digest'))));
        const bad = spawnSync('openssl', ['pkeyutl', '-verify', '-pubin', '-keyform', 'DER', '-inkey', join(d, 'pub.der'), '-in', join(d, 'digest.bin'), '-sigfile', join(d, 'sig.der')], { encoding: 'utf8' });
        assert.doesNotMatch(bad.stdout, /Signature Verified Successfully/);
      }
    } finally { rmSync(d, { recursive: true, force: true }); }
  });
});

/** SPKI DER of a synthetic test key's public point (uncompressed), for the OpenSSL judge: the fixed SPKI prefix of id-ecPublicKey + secp256k1, then 04‖x‖y */
function derivePubSpki(keyHex) {
  const P = mulBase(BigInt(keyHex));
  return Buffer.concat([Buffer.from('3056301006072a8648ce3d020106052b8104000a034200', 'hex'), Buffer.of(4), Buffer.from(bigIntToBytes(P.x, 32)), Buffer.from(bigIntToBytes(P.y, 32))]);
}

describe('swarm-x402 · reads (no key, no signature)', () => {
  it('quote: pricing + the 402 of an unpaid stamp request, every pin ✓, $0.917462 for depth 18 · 720 h; no key read, no ledger', async () => {
    const W = await world();
    try {
      const r = await W.run(['quote', '--depth', '18', '--hours', '720', '--gateway', W.w.gateway], { envOver: {} });
      assert.equal(r.code, 0, r.text);
      assert.match(r.text, /917462 USDC units = \$0\.917462/);
      assert.match(r.text, /✓ payTo is the gateway's pinned address/);
      assert.doesNotMatch(r.text, /✗/);
      assert.match(r.text, /machines of the ʻohana/);
      assert.equal(W.w.state.requests.filter((q) => q.paid).length, 0);
      assert.equal(existsSync(W.ledgerPath), false);
    } finally { await W.done(); }
  });

  it('quote: a 402 that pays anyone else, in another asset, on another network, under another domain, for more than $2, for longer, for another resource, or whose v2 header disagrees → ✗ and exit 3', async () => {
    for (const [mode, re] of [['evil-payto', /✗ payTo/], ['evil-asset', /✗ asset/], ['evil-network', /✗ exactly one "exact" offer on base/], ['evil-domain', /✗ EIP-712 domain/], ['evil-amount', /✗ \$5\.000000 is within the hard cap/], ['evil-timeout', /✗ maxTimeoutSeconds 3600/], ['evil-resource', /✗ the resource is the request we made/], ['v2-mismatch', /✗ the v2 payment-required header/]]) {
      const W = await world();
      try {
        W.w.state.mode = mode;
        const r = await W.run(['quote', '--depth', '18', '--hours', '720', '--gateway', W.w.gateway], { envOver: {} });
        assert.equal(r.code, 3, mode + '\n' + r.text);
        assert.match(r.text, re, mode);
      } finally { await W.done(); }
    }
  });
});

describe('swarm-x402 · paying (synthetic key, loopback fake, nothing real)', () => {
  it('stamp: 402 → one signed EIP-3009 authorization the FAKE verifies by recovering the signer → 201; the receipt names amount, payTo, nonce, tx and batch; the key is never printed', async () => {
    const W = await world();
    try {
      const r = await W.run(W.stampArgs());
      assert.equal(r.code, 0, r.text);
      assert.equal(W.w.state.settlements.length, 1);
      const s = W.w.state.settlements[0];
      assert.equal(s.from.toLowerCase(), W.payerAddress.toLowerCase(), 'the fake recovered our payer');
      assert.equal(s.to.toLowerCase(), LIVE.payTo.toLowerCase());
      assert.equal(s.value, 917462n);
      const rows = W.ledger();
      assert.deepEqual(rows.map((x) => x.status), ['sent', 'settled'], 'the intent is on disk before the paid request, the receipt after');
      assert.equal(rows[1].verified_by.length, 2, 'settled = proven by two RPCs');
      assert.match(rows[1].verified_block, /^\d+$/);
      assert.match(r.text, /proven on Base at block \d+ by both RPCs/);
      const last = rows[1];
      assert.equal(last.amount_atomic, '917462');
      assert.equal(last.pay_to, LIVE.payTo);
      assert.equal(last.tx, s.tx);
      assert.match(last.batch_id, /^[0-9a-f]{64}$/);
      assert.equal(last.nonce, s.nonce);
      assert.ok(Number(last.valid_before) - T0 / 1000 <= 300 && Number(last.valid_before) - T0 / 1000 >= 120);
      assert.match(r.text, /receipt: /);
      assert.match(r.text, /the wallet would say: transferWithAuthorization \$0\.917462 USDC on Base/);
      const keyBody = W.keyHex.slice(2).toLowerCase();
      assert.ok(!r.text.toLowerCase().includes(keyBody) && !readFileSync(W.ledgerPath, 'utf8').toLowerCase().includes(keyBody), 'the key never leaves its file');
      assert.equal(statSync(W.ledgerPath).mode & 0o777, 0o600, 'the ledger is 0600');
    } finally { await W.done(); }
  });

  it('upload: multipart field `file` after a paid stamp → a reference; verify reads it back through ANOTHER gateway byte-exact; a tampered read fails; the paid gateway is refused as the judge', async () => {
    const W = await world();
    try {
      assert.equal((await W.run(W.stampArgs())).code, 0);
      const batch = W.ledger().at(-1).batch_id;
      assert.equal((await W.run(['check', '--stamp', batch, '--gateway', W.w.gateway], { envOver: {} })).code, 0);
      assert.equal((await W.run(['check', '--stamp', 'ab'.repeat(32), '--gateway', W.w.gateway], { envOver: {} })).code, 1);
      const file = join(W.dir, 'capsule.bin');
      const bytes = randomBytes(4096);
      writeFileSync(file, bytes);
      const up = await W.run(['upload', '--stamp', batch, '--file', file, '--max-usd', '0.05', '--i-mean-mainnet', '--gateway', W.w.gateway, '--rpc', W.w.rpcs]);
      assert.equal(up.code, 0, up.text);
      const ref = W.ledger().at(-1).reference;
      assert.match(ref, /^[0-9a-f]{64}$/);
      assert.equal(W.w.state.settlements.length, 2);
      const sha = createHash('sha256').update(bytes).digest('hex');
      const v = await W.run(['verify', '--ref', ref, '--sha256', sha, '--reader', W.w.reader], { envOver: {} });
      assert.equal(v.code, 0, v.text);
      W.w.state.mode = 'tamper';
      assert.equal((await W.run(['verify', '--ref', ref, '--sha256', sha, '--reader', W.w.reader], { envOver: {} })).code, 1);
      assert.equal((await W.run(['verify', '--ref', ref, '--sha256', sha, '--reader', tool.PINS.gateway], { envOver: {} })).code, 3);
    } finally { await W.done(); }
  });

  it('the mainnet double lock: without OHANA_MAINNET=1 or without --i-mean-mainnet nothing is read or sent (exit 3, zero requests, no ledger)', async () => {
    const W = await world();
    try {
      assert.equal((await W.run(W.stampArgs(), { envOver: { OHANA_X402_KEY_FILE: W.keyFile } })).code, 3);
      assert.equal((await W.run(W.stampArgs().filter((a) => a !== '--i-mean-mainnet'))).code, 3);
      assert.equal((await W.run(W.stampArgs(), { envOver: { OHANA_MAINNET: 'yes', OHANA_X402_KEY_FILE: W.keyFile } })).code, 3);
      assert.equal(W.w.state.requests.length, 0);
      assert.equal(existsSync(W.ledgerPath), false);
    } finally { await W.done(); }
  });

  it('law L2: a key in argv is refused and never echoed; a key file readable by others, a link, or a missing env name is refused before the network', async () => {
    const W = await world();
    try {
      const k = W.keyHex;
      for (const argv of [['stamp', k], ['quote', '--depth', k], ['stamp', '--key=' + k], ['stamp', '--private-key', k]]) {
        const r = await W.run(argv);
        assert.equal(r.code, 3, argv.join(' '));
        assert.ok(!r.text.includes(k.slice(2)), 'never echoed');
      }
      chmodSync(W.keyFile, 0o644);
      assert.equal((await W.run(W.stampArgs())).code, 3);
      chmodSync(W.keyFile, 0o600);
      const link = join(W.dir, 'link.key'); symlinkSync(W.keyFile, link);
      assert.equal((await W.run(W.stampArgs(), { envOver: { OHANA_MAINNET: '1', OHANA_X402_KEY_FILE: link } })).code, 3);
      assert.equal((await W.run(W.stampArgs(), { envOver: { OHANA_MAINNET: '1' } })).code, 3);
      assert.equal(W.w.state.requests.length, 0);
    } finally { await W.done(); }
  });

  it('caps in code: above --max-usd, a --max-usd above $2, and a day past $5 are refused with nothing signed; the next UTC day is a new day', async () => {
    const W = await world();
    try {
      const half = await W.run(['stamp', '--depth', '18', '--hours', '720', '--max-usd', '0.5', '--i-mean-mainnet', '--gateway', W.w.gateway, '--rpc', W.w.rpcs]);
      assert.equal(half.code, 3, half.text);
      assert.match(half.text, /✗ \$0\.917462 is within --max-usd \$0\.500000/);
      assert.equal((await W.run(['stamp', '--depth', '18', '--hours', '720', '--max-usd', '3', '--i-mean-mainnet', '--gateway', W.w.gateway, '--rpc', W.w.rpcs])).code, 3);
      assert.equal(W.w.state.requests.filter((q) => q.paid).length, 0);
      for (let i = 0; i < 5; i++) assert.equal((await W.run(W.stampArgs())).code, 0, 'payment ' + (i + 1));
      const sixth = await W.run(W.stampArgs());
      assert.equal(sixth.code, 3, sixth.text);
      assert.match(sixth.text, /would take today past \$5\.000000/);
      assert.equal(W.w.state.settlements.length, 5);
      W.clock.ms += 24 * 3600 * 1000;
      assert.equal((await W.run(W.stampArgs())).code, 0, 'a new UTC day');
    } finally { await W.done(); }
  });

  it('a PAUSE file next to the key stops every command, reads included, before the network', async () => {
    const W = await world();
    try {
      writeFileSync(join(W.dir, 'PAUSE'), 'stop\n');
      assert.equal((await W.run(W.stampArgs())).code, 3);
      assert.equal((await W.run(['quote', '--depth', '18', '--hours', '720', '--gateway', W.w.gateway])).code, 3);
      assert.equal(W.w.state.requests.length, 0);
    } finally { await W.done(); }
  });

  it('every pin, on the paying path: a doctored 402 is refused before a signature exists (no paid request, no ledger line)', async () => {
    for (const mode of ['evil-payto', 'evil-asset', 'evil-network', 'evil-domain', 'evil-amount', 'evil-timeout', 'evil-resource', 'v2-mismatch']) {
      const W = await world();
      try {
        W.w.state.mode = mode;
        const r = await W.run(['stamp', '--depth', '18', '--hours', '720', '--max-usd', '2', '--i-mean-mainnet', '--gateway', W.w.gateway, '--rpc', W.w.rpcs]);
        assert.equal(r.code, 3, mode + '\n' + r.text);
        assert.equal(W.w.state.requests.filter((q) => q.paid).length, 0, mode);
        assert.equal(existsSync(W.ledgerPath), false, mode);
      } finally { await W.done(); }
    }
  });

  it('the gateway\'s own refusals: 429 DAILY_SPEND_BUDGET_EXHAUSTED and 400 STAMP_COST_EXCEEDS_LIMIT → exit 4, "refused", nothing settled, still counted until resolved', async () => {
    for (const [mode, code] of [['budget429', 'DAILY_SPEND_BUDGET_EXHAUSTED'], ['cost400', 'STAMP_COST_EXCEEDS_LIMIT']]) {
      const W = await world();
      try {
        W.w.state.mode = mode;
        const r = await W.run(W.stampArgs());
        assert.equal(r.code, 4, r.text);
        assert.equal(W.w.state.settlements.length, 0);
        const last = W.ledger().at(-1);
        assert.equal(last.status, 'refused'); assert.equal(last.code, code);
        assert.equal(tool.spentOn(W.ledger(), '2026-12-06'), 917462n, 'counted (fail closed) until the chain says otherwise');
        W.clock.ms += 6 * 60 * 1000; // past validBefore
        assert.equal((await W.run(['resolve', '--nonce', last.nonce, '--rpc', W.w.rpcs])).code, 0);
        assert.equal(W.ledger().at(-1).status, 'expired-unused');
        assert.equal(tool.spentOn(W.ledger(), '2026-12-06'), 0n);
      } finally { await W.done(); }
    }
  });

  it('an UNKNOWN outcome (502 PAYMENT_SETTLEMENT_UNKNOWN, or a 2xx without X-PAYMENT-RESPONSE) stops every later payment until resolve reads authorizationState on chain', async () => {
    for (const mode of ['unknown502', 'noproof']) {
      const W = await world();
      try {
        W.w.state.mode = mode;
        const r = await W.run(W.stampArgs());
        assert.equal(r.code, 5, r.text);
        assert.match(r.text, /Do not pay again|outcome UNKNOWN/);
        assert.equal(W.ledger().at(-1).status, 'unknown');
        W.w.state.mode = '';
        const before = W.w.state.requests.length;
        const again = await W.run(W.stampArgs());
        assert.equal(again.code, 5, again.text);
        assert.equal(W.w.state.requests.length, before, 'refused before the network');
        const nonce = W.ledger().at(-1).nonce;
        const res = await W.run(['resolve', '--nonce', nonce, '--rpc', W.w.rpcs]);
        assert.equal(res.code, 0, res.text);
        assert.match(res.text, /USED \(the payment moved\)/);
        assert.match(W.ledger().at(-1).status, /^(?:used-onchain|settled)$/);
        assert.equal((await W.run(W.stampArgs())).code, 0, 'resolved: paying is allowed again');
      } finally { await W.done(); }
    }
  });

  it('resolve: a nonce the chain has NOT used is still spendable until validBefore (exit 5, keep waiting); after it, "expired-unused" releases the day', async () => {
    const W = await world();
    try {
      W.w.state.mode = 'budget429';
      await W.run(W.stampArgs());
      const nonce = W.ledger().at(-1).nonce;
      W.w.state.chainUsed.delete(nonce);
      const early = await W.run(['resolve', '--nonce', nonce, '--rpc', W.w.rpcs]);
      assert.equal(early.code, 5, early.text);
      W.clock.ms += 301 * 1000;
      assert.equal((await W.run(['resolve', '--nonce', nonce, '--rpc', W.w.rpcs])).code, 0);
      assert.equal(W.ledger().at(-1).status, 'expired-unused');
      const l = await W.run(['ledger']);
      assert.match(l.text, /counted \$0\.000000 of \$5\.000000/);
    } finally { await W.done(); }
  });
});

describe('swarm-x402 · X1 "settled" only when Base itself proves it, twice · X2 a 5-minute cooldown per resource (PAʻA round 2)', () => {
  it('the gateway\'s word is not enough: a made-up tx, a Transfer to another payee, a wrong amount, a failed tx, an unused nonce, or two RPCs that disagree → "unverified", exit 5, never printed or stored as settled, and nothing more is paid until resolve', async () => {
    for (const mode of ['made-up-tx', 'other-payee', 'wrong-amount', 'status0', 'nonce-unused', 'rpc-disagree']) {
      const W = await world();
      try {
        W.w.state.mode = mode;
        const r = await W.run(W.stampArgs());
        assert.equal(r.code, 5, mode + '\n' + r.text);
        assert.equal(W.ledger().at(-1).status, 'unverified', mode);
        assert.ok(!W.ledger().some((x) => x.status === 'settled'), mode + ': no settled line');
        assert.doesNotMatch(r.text, /^receipt: |proven on Base/m, mode);
        assert.match(r.text, /Not proven: do not pay again/, mode);
        W.w.state.mode = '';
        W.clock.ms += PAST_COOL;
        const before = W.w.state.requests.length;
        assert.equal((await W.run(W.stampArgs())).code, 5, mode + ': an unverified payment stops the next one');
        assert.equal(W.w.state.requests.length, before, mode + ': before the network');
        const l = await W.run(['ledger']);
        assert.match(l.text, /UNRESOLVED unverified/, mode);
      } finally { await W.done(); }
    }
  });

  it('resolve re-reads the chain: a made-up tx stays unproven ("used-onchain": counted, closed, never "settled"); an honest one that lagged becomes "settled" with its block', async () => {
    const W = await world();
    try {
      W.w.state.mode = 'made-up-tx';
      await W.run(W.stampArgs());
      const n1 = W.ledger().at(-1).nonce;
      const r1 = await W.run(['resolve', '--nonce', n1, '--rpc', W.w.rpcs]);
      assert.equal(r1.code, 0, r1.text);
      assert.equal(W.ledger().at(-1).status, 'used-onchain');
      assert.match(r1.text, /never anchored/);
      W.w.state.mode = 'rpc-disagree';                 // b sees another block: unverified at payment time …
      W.clock.ms += PAST_COOL;
      assert.equal((await W.run(W.stampArgs())).code, 5);
      const n2 = W.ledger().at(-1).nonce;
      W.w.state.mode = '';                             // … the RPCs agree later: resolve proves it
      const r2 = await W.run(['resolve', '--nonce', n2, '--rpc', W.w.rpcs]);
      assert.equal(r2.code, 0, r2.text);
      assert.equal(W.ledger().at(-1).status, 'settled');
      assert.match(W.ledger().at(-1).verified_block, /^\d+$/);
      assert.equal((await W.run(['resolve', '--nonce', n2, '--rpc', `${W.w.rpc},${W.w.rpc}`])).code, 2, 'two RPCs means two different ones');
    } finally { await W.done(); }
  });

  it('a redirect is refused before any payment: the gateway answers 307 to another host → exit 3, nothing signed, no ledger line, the other host never contacted', async () => {
    const W = await world();
    try {
      W.w.state.mode = 'redirect';
      const r = await W.run(W.stampArgs());
      assert.equal(r.code, 3, r.text);
      assert.match(r.text, /a redirect is never followed; nothing was signed/);
      assert.equal(W.w.state.requests.filter((q) => q.paid).length, 0);
      assert.equal(W.w.state.readerHits, 0, 'the redirect target saw nothing');
      assert.equal(existsSync(W.ledgerPath), false);
      assert.notEqual((await W.run(['quote', '--depth', '18', '--hours', '720', '--gateway', W.w.gateway], { envOver: {} })).code, 0, 'a quote does not follow it either');
      assert.equal(W.w.state.readerHits, 0);
    } finally { await W.done(); }
  });

  it('X2: after a refusal the same resource is not signed for again for 5 minutes (no request at all); resolve or the 5 minutes clear it', async () => {
    const W = await world();
    try {
      W.w.state.mode = 'budget429';
      assert.equal((await W.run(W.stampArgs())).code, 4);
      W.w.state.mode = '';
      const before = W.w.state.requests.length;
      const again = await W.run(W.stampArgs());
      assert.equal(again.code, 3, again.text);
      assert.match(again.text, /not signed for again before .* unless resolve --nonce/);
      assert.equal(W.w.state.requests.length, before, 'refused before the network');
      assert.equal(W.ledger().at(-1).cooldown_until, new Date(T0 + 360 * 1000).toISOString(), 'recorded: the later of 5 min and validBefore (300 s) + 60 s');
      W.clock.ms += tool.COOLDOWN_MS + 1000;
      assert.equal((await W.run(W.stampArgs())).code, 3, 'past 5 minutes but the authorization was valid until T+300 s: still cooling until T+360 s');
      W.clock.ms = T0 + 359 * 1000;
      assert.equal((await W.run(W.stampArgs())).code, 3, 'still cooling at T+359 s');
      W.clock.ms = T0 + 361 * 1000;
      assert.equal((await W.run(W.stampArgs())).code, 0, 'the cooldown passed');
      // resolve clears it inside the 5 minutes once the chain has answered: refuse once more …
      W.w.state.mode = 'budget429';
      W.clock.ms += PAST_COOL;
      assert.equal((await W.run(W.stampArgs())).code, 4);
      const n = W.ledger().at(-1).nonce;
      W.w.state.mode = '';
      assert.equal((await W.run(['resolve', '--nonce', n, '--rpc', W.w.rpcs])).code, 5, 'unused and still valid: resolve cannot clear it yet');
      assert.equal((await W.run(W.stampArgs())).code, 3, 'still cooling');
      W.w.state.chainUsed.add(n);                      // … the chain says the "refused" authorization was used after all
      assert.equal((await W.run(['resolve', '--nonce', n, '--rpc', W.w.rpcs])).code, 0);
      assert.equal(W.ledger().at(-1).status, 'used-onchain');
      assert.equal((await W.run(W.stampArgs())).code, 0, 'cleared by resolve, 0 s later');
    } finally { await W.done(); }
  });
});

describe('swarm-x402 · X2 round 3: the cooldown outlives the authorization it guards', () => {
  it('a 600-second offer: refused at T → cooling until T+660 s (validBefore + 60 s, later than 5 min), written in the ledger; resolve clears it early once the chain proves the nonce unused after validBefore', async () => {
    const W = await world();
    try {
      W.w.state.maxTimeout = 600;
      W.w.state.mode = 'budget429';
      assert.equal((await W.run(W.stampArgs())).code, 4);
      const row = W.ledger().at(-1);
      assert.equal(Number(row.valid_before), T0 / 1000 + 600);
      assert.equal(row.cooldown_until, new Date(T0 + 660 * 1000).toISOString());
      W.w.state.mode = '';
      const before = W.w.state.requests.length;
      for (const s of [301, 600, 659]) {
        W.clock.ms = T0 + s * 1000;
        const r = await W.run(W.stampArgs());
        assert.equal(r.code, 3, `T+${s} s: ${r.text}`);
        assert.match(r.text, /later of 5 minutes and its validBefore \+ 60 s/);
      }
      assert.equal(W.w.state.requests.length, before, 'no request while cooling');
      W.clock.ms = T0 + 661 * 1000;
      assert.equal((await W.run(W.stampArgs())).code, 0, 'T+661 s: cooled');
      // early clearing by resolve: refuse again at T2; the nonce is unused and validBefore (T2+600) has passed at T2+601 → expired-unused → paying again at once
      const T2 = W.clock.ms;
      W.w.state.mode = 'budget429';
      assert.equal((await W.run(W.stampArgs())).code, 4);
      const n = W.ledger().at(-1).nonce;
      W.w.state.mode = '';
      W.clock.ms = T2 + 601 * 1000;
      assert.equal((await W.run(W.stampArgs())).code, 3, 'T2+601 s: still cooling (until T2+660 s)');
      assert.equal((await W.run(['resolve', '--nonce', n, '--rpc', W.w.rpcs])).code, 0);
      assert.equal(W.ledger().at(-1).status, 'expired-unused');
      assert.equal((await W.run(W.stampArgs())).code, 0, 'cleared by resolve 59 s before the cooldown would end');
    } finally { await W.done(); }
  });

  it('a ledger line whose cooldown_until is unreadable keeps cooling (fail closed); one without it is computed the same way', () => {
    const base = { endpoint: 'https://g.example/api/v1/stamps/', status: 'refused', nonce: '0x' + '01'.repeat(32), t: new Date(T0).toISOString(), valid_before: String(T0 / 1000 + 600) };
    assert.ok(tool.cooling([{ ...base, cooldown_until: 'not a date' }], base.endpoint, T0 + 10 * 24 * 3600 * 1000), 'unreadable → still cooling');
    assert.ok(tool.cooling([base], base.endpoint, T0 + 659 * 1000));
    assert.equal(tool.cooling([base], base.endpoint, T0 + 661 * 1000), null);
    assert.equal(tool.cooling([{ ...base, status: 'expired-unused' }], base.endpoint, T0 + 1000), null, 'a resolved line does not cool');
  });
});

describe('swarm-x402 · the fake gateway fails closed (it must refuse what the real one refuses)', () => {
  /** craft an X-PAYMENT by hand with the kit's helpers; `tweak` breaks one thing */
  function craft({ key, offer, nowSec, tweak = {} }) {
    const p = createPayer(key);
    const auth = makeAuthorization({ from: tweak.from || p.address, to: tweak.to || offer.payTo, amount: tweak.amount || offer.maxAmountRequired, nowSec: tweak.nowSec ?? nowSec, timeoutSec: tweak.timeoutSec ?? 300, nonce: tweak.nonce || bytesToHex(randomBytes(32)) });
    if (tweak.validAfter) auth.validAfter = tweak.validAfter;
    const domain = { name: 'USD Coin', version: '2', chainId: tweak.chainId || 8453, verifyingContract: LIVE.asset };
    const signer = tweak.signerKey ? createPayer(tweak.signerKey) : p;
    const signature = signer.signTypedData(buildTransferWithAuthorizationTypedData({ domain, message: auth }));
    const payload = toWirePayload({ version: 1, v1Network: tweak.network || 'base', authorization: auth, signature });
    return { header: Buffer.from(JSON.stringify(payload)).toString('base64'), auth };
  }
  const post = (W, header) => fetch(W.w.gateway + '/api/v1/stamps/', { method: 'POST', headers: { 'content-type': 'application/json', ...(header ? { 'x-payment': header } : {}) }, body: JSON.stringify({ depth: 18, duration_hours: 720 }) });

  it('refuses a forged signer, the wrong payee, amount, chain or network, an authorization that expires too soon or is not valid yet, and a replayed nonce; accepts the honest one once', async () => {
    const W = await world();
    try {
      const offer = (await (await post(W)).json()).accepts[0];
      const nowSec = T0 / 1000;
      const key = keyFor('fake-judge');
      const cases = {
        'forged signer': { signerKey: keyFor('someone else') },
        'wrong payee': { to: '0x000000000000000000000000000000000000dEaD' },
        'wrong amount': { amount: '1' },
        'wrong chain in the domain': { chainId: 84532 },
        'wrong network': { network: 'base-sepolia' },
        'expires too soon': { timeoutSec: 60 },
        'lives too long': { timeoutSec: 3600 },
        'not valid yet': { validAfter: String(T0 / 1000 + 60) },
      };
      for (const [name, tweak] of Object.entries(cases)) {
        const res = await post(W, craft({ key, offer, nowSec, tweak }).header);
        assert.equal(res.status, 402, name);
      }
      const honest = craft({ key, offer, nowSec });
      assert.equal((await post(W, honest.header)).status, 201);
      assert.equal((await post(W, honest.header)).status, 402, 'replayed nonce');
      assert.equal(W.w.state.settlements.length, 1);
      const raw = await fetch(W.w.gateway + '/api/v1/data/?stamp_id=' + 'ab'.repeat(32) + '&content_type=text/plain', { method: 'POST', body: 'raw bytes' });
      assert.equal(raw.status, 422, 'a raw body is not a multipart field `file`');
    } finally { await W.done(); }
  });

  it('MUTATION (the fake): with its signature check switched off, the same forged payment is accepted — so the check above is what refuses it', async () => {
    const W = await world();
    try {
      const offer = (await (await post(W)).json()).accepts[0];
      W.w.state.noVerify = true;
      const res = await post(W, craft({ key: keyFor('fake-judge'), offer, nowSec: T0 / 1000, tweak: { signerKey: keyFor('someone else') } }).header);
      assert.equal(res.status, 201);
    } finally { await W.done(); }
  });
});

describe('swarm-x402 · MUTATION twins of the tool (one line broken → the same scenario turns around)', () => {
  const T = (from, to) => twin(TOOL, from, to);

  it('payTo pin removed → a 402 that pays a stranger is paid', async () => {
    const m = await T("c(same(entry.payTo, PINS.payTo) && isAddress(entry.payTo)", 'c(isAddress(entry.payTo)');
    const W = await world();
    try {
      W.w.state.mode = 'evil-payto';
      assert.equal((await W.run(W.stampArgs())).code, 3, 'the real tool refuses');
      const r = await W.run(W.stampArgs(), { mod: m });
      assert.notEqual(r.code, 3, 'the twin signs: ' + r.text);
      assert.equal(W.w.state.requests.filter((q) => q.paid).length, 1);
    } finally { await W.done(); }
  });

  it('per-payment cap removed → a payment above --max-usd is signed', async () => {
    const m = await T('if (capAtomic !== undefined) c(amt <= capAtomic,', 'if (capAtomic !== undefined) c(true,');
    const W = await world();
    try {
      const args = ['stamp', '--depth', '18', '--hours', '720', '--max-usd', '0.5', '--i-mean-mainnet', '--gateway', W.w.gateway, '--rpc', W.w.rpcs];
      assert.equal((await W.run(args)).code, 3);
      assert.equal((await W.run(args, { mod: m })).code, 0);
    } finally { await W.done(); }
  });

  it('daily cap removed → the sixth $0.92 payment of a day is signed', async () => {
    const m = await T('if (spent + j.amount > DAILY_MAX_ATOMIC)', 'if (false)');
    const W = await world();
    try {
      for (let i = 0; i < 5; i++) await W.run(W.stampArgs());
      assert.equal((await W.run(W.stampArgs())).code, 3);
      assert.equal((await W.run(W.stampArgs(), { mod: m })).code, 0);
    } finally { await W.done(); }
  });

  it('unknown-outcome stop removed → a new payment goes out while an earlier one is unresolved', async () => {
    const m = await T('if (open.length) throw', 'if (false) throw');
    const W = await world();
    try {
      W.w.state.mode = 'unknown502';
      await W.run(W.stampArgs());
      W.w.state.mode = '';
      W.clock.ms += PAST_COOL; // past the X2 cooldown: only the unresolved-outcome rule stands in the way now
      assert.equal((await W.run(W.stampArgs())).code, 5);
      assert.equal((await W.run(W.stampArgs(), { mod: m })).code, 0);
    } finally { await W.done(); }
  });

  it('X1 · chain proof bypassed → a made-up transaction is stored and printed as settled', async () => {
    const m = await T('const v = await verifySettlement(ctx, rpcs, { tx, from: payer.address, to: j.entry.payTo, amount: j.amount, nonce });', "const v = { ok: true, block: '0', rpcs };");
    const W = await world();
    try {
      W.w.state.mode = 'made-up-tx';
      assert.equal((await W.run(W.stampArgs())).code, 5, 'the real tool: unverified');
      W.clock.ms += PAST_COOL;
      const n = W.ledger().at(-1).nonce;
      await W.run(['resolve', '--nonce', n, '--rpc', W.w.rpcs]);
      W.clock.ms += PAST_COOL;
      assert.equal((await W.run(W.stampArgs(), { mod: m })).code, 0, 'the twin believes the gateway');
      assert.equal(W.ledger().at(-1).status, 'settled');
    } finally { await W.done(); }
  });

  it('X1 · one RPC instead of two that agree → a fork only one RPC sees is stored as settled', async () => {
    const m = await T('if (a.ok && b.ok && a.block === b.block && a.blockHash === b.blockHash)', 'if (a.ok)');
    const W = await world();
    try {
      W.w.state.mode = 'rpc-disagree';
      assert.equal((await W.run(W.stampArgs())).code, 5);
      W.w.state.mode = '';
      const n = W.ledger().at(-1).nonce;
      await W.run(['resolve', '--nonce', n, '--rpc', W.w.rpcs]);
      W.clock.ms += PAST_COOL;
      W.w.state.mode = 'rpc-disagree';
      assert.equal((await W.run(W.stampArgs(), { mod: m })).code, 0);
    } finally { await W.done(); }
  });

  it('X1 · redirect followed → the other host is contacted', async () => {
    const m = await T("const res = await fetchFn(url, { redirect: 'error', ...init, signal: AbortSignal.timeout(ms) });", 'const res = await fetchFn(url, { ...init, signal: AbortSignal.timeout(ms) });');
    const W = await world();
    try {
      W.w.state.mode = 'redirect';
      await W.run(W.stampArgs());
      assert.equal(W.w.state.readerHits, 0);
      await W.run(W.stampArgs(), { mod: m });
      assert.ok(W.w.state.readerHits > 0, 'the twin followed the redirect to another host');
    } finally { await W.done(); }
  });

  it('X2 · cooldown removed → the same resource is signed for again right after a refusal', async () => {
    const m = await T('const cool = cooling(rows, url, ctx.now().getTime());', 'const cool = null;');
    const W = await world();
    try {
      W.w.state.mode = 'budget429';
      await W.run(W.stampArgs());
      W.w.state.mode = '';
      assert.equal((await W.run(W.stampArgs())).code, 3);
      assert.equal((await W.run(W.stampArgs(), { mod: m })).code, 0);
    } finally { await W.done(); }
  });

  it('X2 round 3 · cooldown back to a fixed 5 minutes → a still-valid authorization\'s resource is signed for again at T+301 s', async () => {
    const m = await T('export const cooldownEnd = (tMs, validBefore) => Math.max(tMs + COOLDOWN_MS, (Number(validBefore) + COOLDOWN_GRACE_S) * 1000);', 'export const cooldownEnd = (tMs, validBefore) => tMs + COOLDOWN_MS;');
    // the same scenario twice, in two fresh worlds: a 600-second offer refused at T, then a new stamp at T+301 s
    const scenario = async (mod) => {
      const W = await world();
      try {
        W.w.state.maxTimeout = 600;
        W.w.state.mode = 'budget429';
        assert.equal((await W.run(W.stampArgs(), { mod })).code, 4);
        W.w.state.mode = '';
        W.clock.ms = T0 + 301 * 1000;
        return (await W.run(W.stampArgs(), { mod })).code;
      } finally { await W.done(); }
    };
    assert.equal(await scenario(tool), 3, 'the real tool: cooling until T+660 s');
    assert.equal(await scenario(m), 0, 'the twin signs while the old authorization is still valid');
  });

  it('mainnet double lock weakened → a payment goes out without OHANA_MAINNET=1', async () => {
    const m = await T("ctx.env.OHANA_MAINNET === '1'", 'true');
    const W = await world();
    try {
      const env = { OHANA_X402_KEY_FILE: W.keyFile };
      assert.equal((await W.run(W.stampArgs(), { envOver: env })).code, 3);
      assert.equal((await W.run(W.stampArgs(), { envOver: env, mod: m })).code, 0);
    } finally { await W.done(); }
  });
});
