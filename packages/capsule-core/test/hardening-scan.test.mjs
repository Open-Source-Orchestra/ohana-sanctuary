// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// Regression tests for PAʻA's capsule findings CAP-2 (deny list + the kit's own key formats), CAP-3 (scanner false negatives) and
// CAP-4 (one big file must not abort the capsule) — hardening wave X. Each FAILS on the code PAʻA reviewed (9ee7a2f).
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, writeFile, open, readdir } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { gzipSync } from 'node:zlib';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cc, core, tmp, cleanup, newKeys, recipientsFor, openerFor, AGENT } from './helpers/fixtures.mjs';
import { scanForSecrets, isBuiltinDenied, DEFAULT_MAX_FILE_BYTES } from '../src/index.mjs';
import { planSource } from '../src/plan.mjs';

after(cleanup);
const here = dirname(fileURLToPath(import.meta.url));
const b64 = () => randomBytes(32).toString('base64url');
const fakeTok = (n, alphabet = 'A1b2C3d4E5f6G7h8') => Array.from({ length: n }, (_, i) => alphabet[(i * 7 + 3) % alphabet.length]).join('');

async function build(files, policy = { allow: ['core/**', 'memory/**'] }, extra = {}) {
  const root = await tmp('hs-');
  const src = join(root, 'src');
  for (const [p, c] of Object.entries(files)) { await mkdir(dirname(join(src, p)), { recursive: true }); await writeFile(join(src, p), c); }
  const k = newKeys();
  return { root, src, k, args: { srcDir: src, outDir: join(root, 'out'), agent: AGENT, policy, recipients: recipientsFor(k), ownerSecretKey: k.owner.secretKey, refKey: k.refKey, ...extra } };
}

// ───────────────────────── CAP-2 ─────────────────────────

test('CAP-2: key and credential look-alikes under another case, a directory name or a key-file suffix never enter a capsule (PAʻA repro cap-deny-case, Node half)', async () => {
  const ref = `${b64()}\n`;
  const tree = {
    'core/SOUL.md': 'synthetic agent\n',
    'memory/ref.key': ref, // control: was already denied
    'memory/REF.KEY': `${b64()}\n`,
    'memory/ref.key.bak': `${b64()}\n`,
    'memory/.Env': `DB_PASS=${randomBytes(12).toString('hex')}\n`,
    'memory/Credentials.json': `{"refresh_token_hint":"none","key":"${b64()}"}\n`,
    'memory/.SSH/authorized_keys.txt': 'ssh-ed25519 AAAA-synthetic-public\n',
    'memory/Vault/raw-key.txt': `${randomBytes(32).toString('hex')}\n`,
    'memory/notes.md': `raw key for the capsule: ${randomBytes(32).toString('hex')}\nref key: ${b64()}\n`,
    'memory/credentials/payments.txt': `ENCRYPTION_KEY=${randomBytes(16).toString('hex')}\n`,
    'memory/.env.d/prod': `SESSION_KEY=${randomBytes(16).toString('hex')}\n`,
    'memory/Secrets/token.txt': 'harmless text in a directory named like a secret store\n',
    'memory/fine.md': 'an ordinary note\n',
  };
  const w = await build(tree, undefined, { onSecret: 'exclude' });
  const made = await core.createCapsule(w.args);
  assert.deepEqual(made.report.included.map((f) => f.path).sort(), ['core/SOUL.md', 'memory/fine.md']);
  const why = new Map(made.report.blocked.map((b) => [b.path, b.reason]));
  for (const p of ['memory/ref.key', 'memory/REF.KEY', 'memory/ref.key.bak', 'memory/.Env', 'memory/Credentials.json']) assert.equal(why.get(p), 'deny:builtin', p);
  for (const d of ['memory/.SSH/', 'memory/Vault/', 'memory/credentials/', 'memory/.env.d/', 'memory/Secrets/']) assert.equal(why.get(d), 'deny:builtin', d);
  assert.equal(why.get('memory/notes.md'), 'secret:hex-private-key', 'a 64-hex after the label "raw key for the capsule" is a key, with or without 0x');
  // and the default (`fail`) refuses the notes file instead of silently dropping it
  const strict = await build({ 'core/SOUL.md': 'x\n', 'memory/notes.md': tree['memory/notes.md'] });
  await assert.rejects(core.createCapsule(strict.args), (e) => e.class === 'secrets-found' && e.findings.some((f) => f.rule === 'hex-private-key' && f.path === 'memory/notes.md'));
});

test('CAP-2: isBuiltinDenied() — one case-insensitive check for every consumer; ordinary names stay allowed', () => {
  for (const p of ['.env', '.ENV', 'a/.Env.local', 'x/REF.KEY', 'x/ref.key.bak', 'x/server.PEM', 'x/server.pem.old', 'id_rsa', 'x/ID_RSA.pub', '.SSH/config', 'a/.GIT/config', 'node_modules/x/y.js',
    'db.SQLITE-WAL', 'a/Vault/k', 'credentials', 'Credentials.json', 'a/credentials/x', 'a/Credentials-backup/x', '.netrc', 'w.KEYSTORE', 'a/secrets/x', 'a/SECRETS/x', 'a/.env.d/x', 'a/.ENVRC/x']) {
    assert.equal(isBuiltinDenied(p), true, p);
  }
  for (const p of ['core/SOUL.md', 'memory/notes.md', 'memory/environment.md', 'memory/keyboard.md', 'memory/monkey.md', 'memory/secret-garden.md', 'skills/haiku/SKILL.md', 'a/vaulted/x', 'a/my-credentials-notes.md']) {
    assert.equal(isBuiltinDenied(p), false, p);
  }
  assert.equal(isBuiltinDenied('memory/É.KEY'), true, 'folded after NFC: a decomposed name is judged like its composed form');
});

// ───────────────────────── CAP-3 ─────────────────────────

const words12 = 'abandon ability able about above absent absorb abstract absurd abuse access accident';
const filler = Array.from({ length: 400 }, (_, i) => `"k${i}":"value-${i}-plain-text"`).join(',');
const PAA_CASES = [
  ['minified JSON > 8 KiB, "api_key" field at the end', `{${filler},"api_key":"${fakeTok(40)}"}`, 'kv-secret-field'],
  ['minified JSON > 8 KiB, "client_secret" field', `{${filler},"client_secret":"${fakeTok(32)}"}`, 'kv-secret-field'],
  ['JSON "access_token" with a 200-char value', `{"access_token": "${fakeTok(200)}"}`, 'kv-secret-field'],
  ['mnemonic + newline + lowercase prose', `seed phrase: ${words12}\nthen we went out for lunch\n`, 'mnemonic-12-24'],
  ['mnemonic as numbered list', `recovery phrase:\n${words12.split(' ').map((w, i) => `${i + 1}. ${w}`).join('\n')}\n`, 'mnemonic-12-24'],
  ['mnemonic as JSON array', `{"mnemonic": ${JSON.stringify(words12.split(' '))}}`, 'mnemonic-12-24'],
  ['mnemonic split by blank lines', `mnemonic:\n\n${words12.split(' ').slice(0, 6).join(' ')}\n\n${words12.split(' ').slice(6).join(' ')}\n`, 'mnemonic-12-24'],
  ['env DB_PASS=…', `DB_PASS=${fakeTok(20)}\n`, 'env-secret-assignment'],
  ['env ENCRYPTION_KEY=…', `ENCRYPTION_KEY=${fakeTok(32)}\n`, 'env-secret-assignment'],
  ['env MYSQL_PWD=…', `MYSQL_PWD=${fakeTok(16)}\n`, 'env-secret-assignment'],
  ['YAML "signing_key: …"', `signing_key: ${fakeTok(44)}\n`, 'kv-secret-field'],
  ['AWS key id in UTF-16LE without BOM', Buffer.from(`aws_key_id AKIA${'Q'.repeat(16)}\n`, 'utf16le'), 'aws-access-key'],
  ['PEM key with CRLF inside a JSON string', `{"private_key":"-----BEGIN ${'PRIVATE'} KEY-----\\r\\n${fakeTok(64)}\\r\\n-----END PRIVATE KEY-----\\r\\n"}`, 'pem-private-key'],
  ['URL password with a non-ASCII letter (UTF-8 à = bytes C3 A0, and A0 is whitespace to \\s in Latin-1)', ['https://user:p', 'àssword1@example.com/x\n'].join(''), 'url-basic-auth'],
];
for (const [name, data, rule] of PAA_CASES) {
  test(`CAP-3: PAʻA's false negative is caught — ${name}`, () => {
    const hits = scanForSecrets(typeof data === 'string' ? Buffer.from(data, 'utf8') : data);
    assert.ok(hits.some((h) => h.rule === rule), `${rule} did not fire (got ${JSON.stringify(hits)})`);
  });
}

// ───────────── INTEGRATION BREAK (28 Nov, architect's decision): a bare 64-hex is not a secret ─────────────
// The first scanner of this wave flagged ANY bare 64-hex value (`raw-key-token`). The Reserve's own proposal records and ledger lines are full of SHA-256 values
// (session_ref, text_sha256, hash, prev, root, capsule_id), so after the first visitor proposal `rest` failed forever with `capsule:secrets-found`.

const hex64 = () => randomBytes(32).toString('hex');
const recoveryKey = () => `RK1-${Array.from({ length: 14 }, () => Array.from({ length: 4 }, () => '0123456789ABCDEFGHJKMNPQRSTVWXYZ'[randomBytes(1)[0] % 32]).join('')).join('-')}`;

test("INTEGRATION: the Reserve's own proposal and ledger lines (SHA-256 values everywhere) never block a capsule", async () => {
  const proposals = [
    { id: 'p-1', session_ref: hex64(), text_sha256: hex64(), from: 'visitor', text: 'the tea is now matcha', status: 'pending', t: '2026-11-28T08:36:02Z' },
    { id: 'p-2', session_ref: hex64(), text_sha256: hex64(), from: 'visitor', text: 'a second visitor', status: 'decided', decision: 'accepted' },
  ].map((o) => JSON.stringify(o)).join('\n') + '\n';
  const ledger = [
    { seq: 1, type: 'proposal_received', ref: hex64(), hash: hex64(), prev: '0'.repeat(64), root: hex64(), capsule_id: hex64() },
    { seq: 2, type: 'rested', capsule_id: hex64(), prev: hex64(), tx: `0x${hex64()}`, txHash: `0x${hex64()}` },
  ].map((o) => JSON.stringify(o)).join('\n') + '\n';
  const tree = {
    'core/SOUL.md': 'synthetic agent\n',
    'memory/proposals.jsonl': proposals,
    'memory/ledger.jsonl': ledger,
    'memory/SHA256SUMS': `${hex64()}  core/SOUL.md\n`,
    'memory/provenance.md': `built from commit ${randomBytes(20).toString('hex')}\nroot ${hex64()}\nbafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi\n`,
    'memory/chain.md': `0x${hex64()}\n\n${hex64()}\n`,
  };
  const w = await build(tree); // the DEFAULT onSecret: a finding would reject
  const made = await core.createCapsule(w.args);
  assert.deepEqual(made.report.included.map((f) => f.path).sort(), Object.keys(tree).sort(), 'every one of them goes into the capsule');
  assert.deepEqual(made.report.blocked, []);
  for (const [path, text] of Object.entries(tree)) assert.deepEqual(scanForSecrets(text), [], path);
});

test('INTEGRATION: a 64-hex is a key only by its LABEL (with or without 0x); the benign labels win; the prefixed recovery key is found anywhere', () => {
  const h = hex64();
  const fires = (rule, text, why) => assert.ok(scanForSecrets(text).some((f) => f.rule === rule), `${why ?? text.slice(0, 30)}: ${rule} did not fire`);
  const quiet = (text, why) => assert.deepEqual(scanForSecrets(text), [], why ?? text.slice(0, 30));
  for (const t of [`private_key: ${h}`, `secret = ${h}`, `{"seed": "${h}"}`, `passphrase=0x${h}`, `signing key 0x${h}`, `mnemonic ${h}`, `PRIV: ${h}`, `"privateKey":"${h}"`]) fires('hex-private-key', t);
  for (const t of [`session_ref: ${h}`, `{"session_ref":"${h}","text_sha256":"${h}"}`, `hash ${h}`, `prev=${h}`, `root: "${h}"`, `capsule_id ${h}`, `sha256 ${h}`, `${h}  file.txt`, `tx 0x${h}`, `commit ${h}`,
    `secret hash ${h}`, `key id: ${h}`, `public key ${h}`, h, `0x${h}`, `x${h}`, `${h}0`, `${h.slice(1)}`]) quiet(t);
  fires('recovery-key', `my recovery key: ${recoveryKey()}`);
  fires('recovery-key', recoveryKey().toLowerCase(), 'lower case');
  fires('recovery-key', `{"note":"${recoveryKey()}"}`, 'inside JSON');
  const rk = recoveryKey().split('-');
  fires('recovery-key', `${rk.slice(0, 8).join('-')}\n${rk.slice(8).join('-')}`, 'wrapped over two lines (a line break is a separator)');
  fires('recovery-key', `${rk.slice(0, 8).join('-')}-\n${rk.slice(8).join('-')}`, 'wrapped after a dash');
  fires('recovery-key', rk.join(' '), 'written with blanks');
  quiet(`RK2-${rk.slice(1).join('-')}`, 'another prefix');
  quiet(`RK1-${rk.slice(1, 14).join('-')}`, 'one group short');
});

test('CAP-3: documented limits — a base64-encoded token and a gzip-compressed PEM are NOT recognised (the scanner reads bytes; see docs/SECURITY-NOTES.md)', () => {
  assert.deepEqual(scanForSecrets(Buffer.from(`token ghp_${fakeTok(36)}`).toString('base64')), []);
  assert.deepEqual(scanForSecrets(gzipSync(`-----BEGIN ${'PRIVATE'} KEY-----\n${fakeTok(64)}\n-----END ${'PRIVATE'} KEY-----\n`)), []);
});

test('CAP-3: line numbers are right for every mix of LF, CRLF and CR, for every rule, however the rules interleave', () => {
  let seed = 7;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  const AWS = ['AK', 'IA', 'FAKE0000', 'FAKE0000'].join('');
  const GH = ['gh', 'p_', 'a1B2'.repeat(9)].join('');
  for (let trial = 0; trial < 60; trial++) {
    const parts = [];
    const expected = [];
    let line = 1;
    for (let i = 0; i < 40; i++) {
      const r = rnd();
      if (r < 0.2) { parts.push(`key ${AWS}`); expected.push(['aws-access-key', line]); }
      else if (r < 0.35) { parts.push(`tok ${GH}`); expected.push(['github-token', line]); }
      else if (r < 0.5) { parts.push(`DB_PASS=Zq9fake${i}`); expected.push(['env-secret-assignment', line]); }
      else parts.push(`plain text ${i}`);
      const br = rnd() < 0.34 ? '\n' : rnd() < 0.5 ? '\r\n' : '\r';
      parts.push(br);
      line++;
    }
    const got = scanForSecrets(parts.join('')).map((h) => [h.rule, h.line]).sort();
    assert.deepEqual(got, [...new Set(expected.map((e) => e.join(':')))].map((e) => { const [r, l] = e.split(':'); return [r, Number(l)]; }).sort(), `trial ${trial}`);
  }
});

test('CAP-3 (perf): every rule stays linear on hostile inputs — dense labels, dense keywords, one huge line, newline floods', () => {
  const t0 = Date.now();
  const MB = 1024 * 1024;
  const inputs = [
    Buffer.from('seed '.repeat((4 * MB) / 5)), Buffer.from('seed seed\n'.repeat((4 * MB) / 10)), Buffer.from('password:'.repeat((4 * MB) / 9)), Buffer.from('{"password":"x",'.repeat((4 * MB) / 16)),
    Buffer.from('API_KEY=\n'.repeat((4 * MB) / 9)), Buffer.alloc(8 * MB, 10), Buffer.alloc(4 * MB, 'a'), Buffer.from(`${'A1b2C3d4'.repeat(5)}E5f\n`.repeat((4 * MB) / 44)),
  ];
  for (const b of inputs) scanForSecrets(b);
  assert.ok(Date.now() - t0 < 20000, `took ${Date.now() - t0} ms`);
});

// ───────── lane B's differential (SPEC-NOTES X-B5): the scan reads EVERY plausible way and reports what ANY reading shows ─────────
// The first reader of this wave chose ONE reading from the head of the file: `FF FE` in front of ASCII text made it decode the whole file as UTF-16 and see nothing.

const frag = (...parts) => parts.join('');
const awsText = (leadingBreaks = 0) => `${'\n'.repeat(leadingBreaks)}aws key id: ${frag('AK', 'IA', 'FAKE0000', 'FAKE0000')}\n`;
const ghText = `token ${frag('gh', 'p_')}${'a1B2'.repeat(9)}\n`;
const envText = `${frag('DB_', 'PASS=')}${frag('FAKE', '0000FAKE')}\n`;
const kvText = `{"note":"x","${frag('api_', 'key')}":"${frag('A1b2C3d4', 'E5f6G7h8')}"}\n`;
const mnemonicText = `seed phrase: ${'moon sun '.repeat(6)}\n`;
const pemText = `notes\n${frag('-----BEGIN ', 'RSA PRIVATE', ' KEY-----')}\n`;
const BOMS = { le: Buffer.from([0xff, 0xfe]), be: Buffer.from([0xfe, 0xff]), utf8: Buffer.from([0xef, 0xbb, 0xbf]) };
const u16 = (text, { be = false, bom = false } = {}) => {
  const b = Buffer.from(text, 'utf16le');
  if (be) b.swap16();
  return bom ? Buffer.concat([be ? BOMS.be : BOMS.le, b]) : b;
};
const seen = (bytes) => scanForSecrets(bytes).map((f) => `${f.rule}@${f.line}`);

const BYPASS = [
  ['FF FE (a UTF-16LE BOM) in front of ASCII text', Buffer.concat([BOMS.le, Buffer.from(awsText())]), 'aws-access-key@1'],
  ['FE FF (a UTF-16BE BOM) in front of ASCII text', Buffer.concat([BOMS.be, Buffer.from(ghText)]), 'github-token@1'],
  ['FF FE in front of an ASCII first line NAME=value', Buffer.concat([BOMS.le, Buffer.from(envText)]), 'env-secret-assignment@1'],
  ['4200 "a"+NUL pairs (a UTF-16LE look in the first 8 KiB), then ASCII text', Buffer.concat([Buffer.from('a\0'.repeat(4200)), Buffer.from(awsText(1))]), 'aws-access-key@2'],
  ['a UTF-8 BOM in front of a first line NAME=value', Buffer.concat([BOMS.utf8, Buffer.from(envText)]), 'env-secret-assignment@1'],
  ['a UTF-8 BOM, a first line NAME=value, then a byte that is not UTF-8 (read as Latin-1)', Buffer.concat([BOMS.utf8, Buffer.from(envText), Buffer.from([0xff])]), 'env-secret-assignment@1'],
  ['a string that starts with U+FEFF', `﻿${envText}`, 'env-secret-assignment@1'],
];
for (const [name, bytes, want] of BYPASS) {
  test(`READINGS: ${name} hides nothing`, () => {
    assert.ok(seen(bytes).includes(want), `${want} not found (got ${JSON.stringify(seen(bytes))})`);
  });
}

test('READINGS: a secret written in UTF-16 (LE or BE, with or without a BOM) is found, for every kind of rule, on the right line', () => {
  const families = [
    ['aws-access-key', awsText(2), 3], ['github-token', ghText, 1], ['env-secret-assignment', `# a\r\n${envText}`, 2], ['kv-secret-field', kvText, 1], ['mnemonic-12-24', mnemonicText, 1], ['pem-private-key', pemText, 2],
  ];
  for (const [rule, text, line] of families) {
    for (const be of [false, true]) {
      for (const bom of [false, true]) assert.ok(seen(u16(text, { be, bom })).includes(`${rule}@${line}`), `${rule} in UTF-16${be ? 'BE' : 'LE'}${bom ? ' + BOM' : ''}: ${JSON.stringify(seen(u16(text, { be, bom })))}`);
    }
  }
});

test('READINGS: more ways of reading must not make ordinary bytes suspicious (UTF-16 text, BOMs, a stray NUL, binary noise, SHA-256 lines)', () => {
  const plain = 'ordinary notes about the tea and the garden\nnothing secret in here, only words and numbers 12345\n';
  const sha = `{"session_ref":"${'0f1e2d3c'.repeat(8)}","text_sha256":"${'9a8b7c6d'.repeat(8)}"}\n`;
  const noise = Buffer.alloc(1024 * 1024);
  let x = 0x9e3779b9;
  for (let i = 0; i < noise.length; i++) { x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0; noise[i] = x & 0xff; } // a fixed xorshift stream: the same bytes on every run
  for (const [name, bytes] of [
    ['UTF-16LE text', u16(plain)], ['UTF-16BE text + BOM', u16(plain, { be: true, bom: true })], ['UTF-16LE SHA-256 JSON', u16(sha)], ['a UTF-16 BOM in front of plain ASCII', Buffer.concat([BOMS.le, Buffer.from(plain)])],
    ['a UTF-8 BOM in front of plain text', Buffer.concat([BOMS.utf8, Buffer.from(plain)])], ['plain text with one stray NUL', Buffer.from(`${plain}\0${plain}`)], ['1 MiB of binary noise', noise], ['SHA-256 JSON (UTF-8)', Buffer.from(sha)],
  ]) assert.deepEqual(seen(bytes), [], name);
});

test('READINGS: the same finding seen by several readings is reported once, and a finding keeps the line of the reading that shows it', () => {
  assert.deepEqual(scanForSecrets(Buffer.concat([BOMS.le, Buffer.from(awsText())])), [{ rule: 'aws-access-key', line: 1 }]);
  assert.deepEqual(scanForSecrets(Buffer.concat([BOMS.le, Buffer.from(awsText())]), { path: 'memory/n.md' }), [{ rule: 'aws-access-key', line: 1, path: 'memory/n.md' }]);
  assert.deepEqual(scanForSecrets(u16(`a\r\nb\rc\n${awsText()}`)), [{ rule: 'aws-access-key', line: 4 }], 'CRLF, CR and LF are one line break each in the UTF-16 reading');
});

test('READINGS: the readings themselves — a BOM is dropped, UTF-8 else Latin-1, Latin-1 too when the text is not ASCII, UTF-16LE and BE when a NUL is there (spec §9, README §2)', async () => {
  const { readingsForScan } = await import('../src/scan.mjs');
  const all = (input) => [...readingsForScan(input)];
  assert.deepEqual(all(Buffer.from('plain ascii')), ['plain ascii']);
  assert.deepEqual(all(Buffer.from('café')), ['café', 'cafÃ©']);
  assert.deepEqual(all(Buffer.from([0x61, 0xff, 0x62])), ['aÿb'], 'not UTF-8: Latin-1 only');
  assert.deepEqual(all(Buffer.concat([BOMS.utf8, Buffer.from('x')])), ['x'], 'a UTF-8 BOM is not text');
  assert.deepEqual(all(Buffer.concat([BOMS.le, Buffer.from('x')])), ['x'], 'neither is a UTF-16 BOM, in the byte reading');
  const le = all(Buffer.concat([BOMS.le, Buffer.from('hi', 'utf16le')]));
  assert.equal(le.length, 3);
  assert.deepEqual([le[0], le[1], le[2]], ['h\0i\0', 'hi', '\u6800\u6900'], 'bytes (BOM dropped) as UTF-8, then UTF-16LE, then UTF-16BE');
  assert.deepEqual(all(Buffer.from([0x68, 0x00, 0x69])), ['h\0i', 'h', '栀'], 'an odd trailing byte is dropped from the UTF-16 readings');
  assert.deepEqual(all('﻿text'), ['text'], 'a string is its own and only reading');
  assert.deepEqual(all(Buffer.alloc(0)), ['']);
});

test('READINGS (perf): a label followed by something that is not a word costs a step, not the whole window (16 MiB of `seed!` took 13 s)', () => {
  const MB = 1024 * 1024;
  const t0 = Date.now();
  for (const unit of ['seed!', 'seed \0', 'seed phrase!']) scanForSecrets(Buffer.from(unit.repeat(Math.ceil((4 * MB) / unit.length))));
  assert.ok(Date.now() - t0 < 4000, `took ${Date.now() - t0} ms`);
});

test('READINGS (end to end): a capsule is refused for FF FE + a key and for a UTF-8 BOM + a first-line secret; UTF-16 text and a BOM in front of plain text go in', async () => {
  const plain = 'ordinary notes about the tea\n';
  const w = await build({
    'core/SOUL.md': 'synthetic agent\n',
    'memory/bom-in-front.txt': Buffer.concat([BOMS.le, Buffer.from(awsText())]),
    'memory/utf8-bom-env.txt': Buffer.concat([BOMS.utf8, Buffer.from(envText)]),
    'memory/utf16-ordinary.txt': u16(plain, { bom: true }),
    'memory/bom-plain.txt': Buffer.concat([BOMS.le, Buffer.from(plain)]),
  }, undefined, { onSecret: 'exclude' });
  const made = await core.createCapsule(w.args);
  const why = new Map(made.report.blocked.map((b) => [b.path, b.reason]));
  assert.equal(why.get('memory/bom-in-front.txt'), 'secret:aws-access-key');
  assert.equal(why.get('memory/utf8-bom-env.txt'), 'secret:env-secret-assignment');
  assert.deepEqual(made.report.included.map((f) => f.path).sort(), ['core/SOUL.md', 'memory/bom-plain.txt', 'memory/utf16-ordinary.txt']);
});

// ───────────────────────── CAP-4 ─────────────────────────

const sparse = async (p, size) => { const fh = await open(p, 'w'); await fh.truncate(size); await fh.close(); };

test('CAP-4: one allowed file above the size limit is blocked as `too-large`; it never aborts the capsule (PAʻA repro cap-bigfile: a 512 MiB+ sparse file)', async () => {
  const w = await build({ 'core/SOUL.md': 'I am Aria, a machine.\n', 'memory/notes.md': 'ordinary note\n' });
  await sparse(join(w.src, 'memory/big.log'), 512 * 1024 * 1024 + 1024); // sparse: no disk is used
  const made = await cc.createCapsule(w.args);
  assert.deepEqual(made.report.included.map((f) => f.path).sort(), ['core/SOUL.md', 'memory/notes.md']);
  assert.deepEqual(made.report.blocked.filter((b) => b.path === 'memory/big.log'), [{ path: 'memory/big.log', reason: 'too-large', action: 'excluded' }]);
  const r = await cc.restoreCapsule({ dir: made.dir, destDir: join(w.root, 'r'), recipient: openerFor(w.k), hydrate: 'full', expectedOwnerPub: w.k.owner.publicKey });
  assert.equal(r.ok, true, JSON.stringify(r.report.failures));
  assert.deepEqual(r.report.excluded_at_export.filter((x) => x.path === 'memory/big.log'), [{ path: 'memory/big.log', reason: 'too-large' }]);
  assert.equal(DEFAULT_MAX_FILE_BYTES, 256 * 1024 * 1024);
});

test('CAP-4: the size limit is exact (a file of exactly maxFileBytes is included, one byte more is blocked)', async () => {
  const w = await build({ 'core/SOUL.md': 'x\n', 'memory/exact.txt': 'a'.repeat(1000), 'memory/over.txt': 'a'.repeat(1001) });
  const plan = await planSource({ srcDir: w.src, policy: { allow: ['core/**', 'memory/**'] }, maxFileBytes: 1000 });
  assert.deepEqual(plan.files.map((f) => f.path).sort(), ['core/SOUL.md', 'memory/exact.txt']);
  assert.deepEqual(plan.blocked, [{ path: 'memory/over.txt', reason: 'too-large', action: 'excluded' }]);
});

test('CAP-4: a scanner that fails on one file blocks THAT file (`unreadable:scan`) — reported, never included, never aborting the rest', async () => {
  const w = await build({ 'core/SOUL.md': 'I am Aria.\n', 'memory/poison.txt': 'poison', 'memory/ok.txt': 'fine' });
  const scanner = (buf) => { if (buf.toString().includes('poison')) throw new RangeError('Cannot create a string longer than 0x1fffffe8 characters'); return scanForSecrets(buf); };
  const plan = await planSource({ srcDir: w.src, policy: { allow: ['core/**', 'memory/**'] }, scanner });
  assert.deepEqual(plan.files.map((f) => f.path).sort(), ['core/SOUL.md', 'memory/ok.txt']);
  assert.deepEqual(plan.blocked, [{ path: 'memory/poison.txt', reason: 'unreadable:scan', action: 'excluded' }]);
  assert.deepEqual(plan.findings, []);
});

test('CAP-4: a newline-dense file is scanned inside a 128 MB heap (the line table of the old design needed ~8 bytes per line) and its line numbers are right', () => {
  const code = `
    import { scanForSecrets } from ${JSON.stringify(join(here, '../src/scan.mjs'))};
    const N = 40 * 1024 * 1024;
    const b = Buffer.alloc(N, 10);
    Buffer.from(['AK', 'IA', 'FAKE0000', 'FAKE0000'].join('')).copy(b, N - 20);
    const r = scanForSecrets(b);
    console.log(JSON.stringify(r));
  `;
  const r = spawnSync(process.execPath, ['--max-old-space-size=128', '--input-type=module', '-e', code], { encoding: 'utf8', timeout: 120000 });
  assert.equal(r.status, 0, `child failed (status ${r.status}, signal ${r.signal}): ${r.stderr.slice(0, 300)}`);
  assert.deepEqual(JSON.parse(r.stdout), [{ rule: 'aws-access-key', line: 40 * 1024 * 1024 - 20 + 1 }]);
});

test('CAP-4: a file read is bounded by the size it reported (a file that grows while being read cannot make the planner allocate more)', async () => {
  const { readRegularFile } = await import('../src/plan.mjs');
  const w = await build({ 'core/SOUL.md': 'x\n', 'memory/a.txt': 'abcdef' });
  const r = await readRegularFile(join(w.src, 'memory/a.txt'), 10);
  assert.equal(r.buf.toString(), 'abcdef');
  assert.deepEqual(await readRegularFile(join(w.src, 'memory/a.txt'), 5), { problem: 'too-large' });
  const dirs = await readdir(w.src);
  assert.ok(dirs.includes('memory'));
});
