// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// Law L2: the operator key comes by 0600 file or by fd — never argv, never logs. Every key here is synthetic (random bytes generated in code).
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, closeSync, mkdirSync, mkdtempSync, openSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { AnchorError } from '../src/envelope.mjs';
import { readOperator, makeScrubber, assertArgvHygiene } from '../src/operator.mjs';

const dir = mkdtempSync(join(tmpdir(), 'ohana-operator-'));
after(() => rmSync(dir, { recursive: true, force: true }));
const code = (c) => (e) => e instanceof AnchorError && e.code === c;
let n = 0;
const file = (text, mode = 0o600) => { const p = join(dir, `op-${++n}.env`); writeFileSync(p, text, { mode }); chmodSync(p, mode); return p; };
const HEX = randomBytes(32).toString('hex');
const DER = '302e020100300506032b657004220420' + HEX; // the shape of a DER-wrapped Ed25519 key (synthetic bytes)

describe('reading the operator', () => {
  test('KEY=value, comments, quotes, 0x, lower/upper hex; ECDSA by default; DER auto-detected; KEY_TYPE honoured', () => {
    const op = readOperator({ file: file(`# the ʻohana's SYNTHETIC test operator\nACCOUNT_ID=0.0.4242\nPRIVATE_KEY="0x${HEX.toUpperCase()}"\n`) });
    assert.equal(op.accountId, '0.0.4242');
    assert.equal(op.privateKey, HEX);
    assert.equal(op.keyType, 'ecdsa');
    assert.equal(typeof op.scrub, 'function');
    assert.equal(readOperator({ file: file(`ACCOUNT_ID=0.0.1\nPRIVATE_KEY=${DER}\n`) }).keyType, 'der');
    assert.equal(readOperator({ file: file(`ACCOUNT_ID=0.0.1\nPRIVATE_KEY=${HEX}\nKEY_TYPE=ed25519\n`) }).keyType, 'ed25519');
    assert.equal(readOperator({ file: file(`account_id = 0.0.1\nprivate_key = ${HEX}\nkey_type = ECDSA\n`) }).keyType, 'ecdsa');
  });
  test('JSON with the same fields', () => {
    const op = readOperator({ file: file(JSON.stringify({ account_id: '0.0.77', private_key: HEX, key_type: 'ecdsa' })) });
    assert.deepEqual([op.accountId, op.privateKey, op.keyType], ['0.0.77', HEX, 'ecdsa']);
  });
  test('by fd (an inherited descriptor, e.g. 3<file or stdin)', () => {
    const p = file(`ACCOUNT_ID=0.0.9\nPRIVATE_KEY=${HEX}\n`);
    const fd = openSync(p, 'r');
    try { assert.equal(readOperator({ fd }).accountId, '0.0.9'); } finally { closeSync(fd); }
    assert.throws(() => readOperator({ fd: 9999 }), code('bad_operator_source'));
    assert.throws(() => readOperator({ fd: -1 }), code('bad_operator_source'));
    assert.throws(() => readOperator({ fd: '3' }), code('bad_operator_source'));
  });
  test('exactly one source; absolute path; a missing file', () => {
    assert.throws(() => readOperator({}), code('bad_operator_source'));
    assert.throws(() => readOperator({ file: '/x', fd: 3 }), code('bad_operator_source'));
    assert.throws(() => readOperator({ file: 'relative.env' }), code('bad_operator_source'));
    assert.throws(() => readOperator({ file: join(dir, 'missing.env') }), code('bad_operator_source'));
  });
  test('loose permissions are refused: 0644, 0640, 0660, 0604 — and the key is not in the error', () => {
    for (const mode of [0o644, 0o640, 0o660, 0o604, 0o777]) {
      const p = file(`ACCOUNT_ID=0.0.1\nPRIVATE_KEY=${HEX}\n`, mode);
      assert.throws(() => readOperator({ file: p }), (e) => e.code === 'key_perms' && !e.message.includes(HEX), mode.toString(8));
    }
    assert.equal(readOperator({ file: file(`ACCOUNT_ID=0.0.1\nPRIVATE_KEY=${HEX}\n`, 0o400) }).accountId, '0.0.1', '0400 is stricter than 0600 and fine');
    const fd = openSync(file(`ACCOUNT_ID=0.0.1\nPRIVATE_KEY=${HEX}\n`, 0o644), 'r');
    try { assert.throws(() => readOperator({ fd }), code('key_perms'), 'a loose file is refused through an fd too'); } finally { closeSync(fd); }
  });
  test('a symlink and a directory are refused', () => {
    const real = file(`ACCOUNT_ID=0.0.1\nPRIVATE_KEY=${HEX}\n`);
    const link = join(dir, 'link.env');
    symlinkSync(real, link);
    assert.throws(() => readOperator({ file: link }), code('key_perms'));
    const d = join(dir, 'a-dir'); mkdirSync(d, { mode: 0o700 });
    assert.throws(() => readOperator({ file: d }), code('key_perms'));
  });
  test('a malformed body is refused with a reason that never echoes the value', () => {
    const cases = [
      ['', 'empty'], ['ACCOUNT_ID=0.0.1\n', 'no key'], [`PRIVATE_KEY=${HEX}\nKEY_TYPE=ed25519\n`, 'no account for an Ed25519 key (only ECDSA resolves by its EVM address)'], [`PRIVATE_KEY=${HEX}\nEVM_ADDRESS=0x1234\n`, 'a short EVM address'], [`ACCOUNT_ID=1234\nPRIVATE_KEY=${HEX}\n`, 'bad account'],
      [`ACCOUNT_ID=0.0.1\nPRIVATE_KEY=zz${HEX.slice(2)}\n`, 'not hex'], [`ACCOUNT_ID=0.0.1\nPRIVATE_KEY=${HEX.slice(0, 62)}\n`, '31 bytes'], [`ACCOUNT_ID=0.0.1\nPRIVATE_KEY=${HEX}\nKEY_TYPE=rsa\n`, 'bad type'],
      [`ACCOUNT_ID=0.0.1\nPRIVATE_KEY=${HEX}\nKEY_TYPE=der\n`, 'der that is not der'], [`ACCOUNT_ID=0.0.1\nPRIVATE_KEY=${HEX}\nPRIVATE_KEY=${HEX}\n`, 'duplicate'], [`ACCOUNT_ID=0.0.1\nPRIVATE_KEY=${HEX}\nEXTRA=1\n`, 'unknown field'],
      ['{"account_id":"0.0.1"}', 'json without key'], ['{not json', 'bad json'], ['[]', 'json array'], ['ACCOUNT_ID 0.0.1', 'no ='],
    ];
    for (const [text, why] of cases) assert.throws(() => readOperator({ file: file(text) }), (e) => e.code === 'bad_operator_file' && !e.message.includes(HEX), why);
  });
});

describe('mainnet day: an ECDSA operator file may leave ACCOUNT_ID out (resolved from the mirror by its EVM address)', () => {
  test('PRIVATE_KEY alone (0x hex, the form an EVM wallet exports) → ecdsa, accountId null; EVM_ADDRESS is kept lower-case', () => {
    const op = readOperator({ file: file(`# mainnet operator\nPRIVATE_KEY=0x${HEX}\nKEY_TYPE=ecdsa\nEVM_ADDRESS=0x${'Ab'.repeat(20)}\n`) });
    assert.equal(op.accountId, null);
    assert.equal(op.keyType, 'ecdsa');
    assert.equal(op.evmAddress, `0x${'ab'.repeat(20)}`);
    assert.equal(op.privateKey, HEX);
    const steward = readOperator({ file: file(`ACCOUNT_ID=\nPRIVATE_KEY=0x${HEX}\nKEY_TYPE=ecdsa\nEVM_ALIAS=0x${'Cd'.repeat(20)}\nNETWORK=mainnet\n`) }); // the vault's schema, 5 Dec 2026
    assert.equal(steward.accountId, null); assert.equal(steward.evmAddress, `0x${'cd'.repeat(20)}`); assert.equal(steward.network, 'mainnet');
    assert.throws(() => readOperator({ file: file(`PRIVATE_KEY=${HEX}\nEVM_ALIAS=0x${'cd'.repeat(20)}\nEVM_ADDRESS=0x${'ce'.repeat(20)}\n`) }), (e) => e.code === 'bad_operator_file' && /disagree/.test(e.message));
    assert.throws(() => readOperator({ file: file(`PRIVATE_KEY=${HEX}\nNETWORK=mainet\n`) }), (e) => e.code === 'bad_operator_file');
    const j = readOperator({ file: file(JSON.stringify({ private_key: HEX, key_type: 'ecdsa' })) });
    assert.equal(j.accountId, null);
    assert.equal(j.evmAddress, null);
  });
});

describe('the scrubber and argv hygiene', () => {
  test('every form of the key becomes [key]: hex, upper, 0x, base64, base64url', () => {
    const scrub = makeScrubber([HEX]);
    const b = Buffer.from(HEX, 'hex');
    for (const form of [HEX, HEX.toUpperCase(), `0x${HEX}`, b.toString('base64'), b.toString('base64url')]) assert.equal(scrub(`error: ${form} leaked`), 'error: [key] leaked', form);
    assert.equal(scrub('nothing here'), 'nothing here');
    assert.equal(makeScrubber(['short'])('short stays'), 'short stays', 'a short string is not treated as a key');
  });
  test('a key in argv is refused whatever the spelling; ordinary flags pass', () => {
    for (const bad of ['--operator-key=abc', '--operator-key', '--private-key=abc', '--key=abc', '--key', '--secret=x', '--passphrase=x', '--mnemonic=x', '--seed=x', '-key=abc', '--PRIVATE-KEY=abc']) {
      assert.throws(() => assertArgvHygiene(['anchor', bad]), (e) => e.code === 'key_in_argv' && !e.message.includes('abc'), bad);
    }
    assert.doesNotThrow(() => assertArgvHygiene(['anchor', '--operator-file', '/tmp/op.env', '--operator-fd', '3', '--topic', '0.0.1', '--kind', 'rested', '--i-mean-mainnet']));
  });
});
