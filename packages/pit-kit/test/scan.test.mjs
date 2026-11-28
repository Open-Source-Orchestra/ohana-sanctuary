// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// The secret/PII scanner: every rule fires on a planted lookalike (built in code — the lookalikes are not typed into this file),
// stays quiet on what the generator legitimately writes, and never prints the value it found.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { scanText, scanFiles, formatFindings, SCAN_RULES } from '../src/index.mjs';
import { mkTmp, cleanup } from './helpers/tmp.mjs';
after(cleanup);

// obviously fake, assembled at run time so no scanner ever sees a whole one in this file
const rep = (c, n) => c.repeat(n);
const FAKE = {
  'private-key-block': `-----BEGIN ${'RSA '}PRIVATE KEY-----`,
  'aws-access-key': 'AK' + 'IA' + rep('A', 16),
  'github-token': 'gh' + 'p_' + rep('x', 36),
  'api-key-sk': 's' + 'k-' + rep('a', 24),
  'slack-token': 'xo' + 'xb-' + rep('1', 12) + '-abcdef',
  jwt: 'ey' + 'J' + rep('a', 12) + '.' + rep('b', 12) + '.' + rep('c', 8),
  'bearer-token': 'Bea' + 'rer ' + rep('Z', 30),
  'telegram-bot-token': '1234567890:' + rep('A', 35),
  'eth-private-key': '0' + 'x' + rep('ab', 32),
  'hex-secret-64': rep('cd', 32),
  'secret-assignment': 'pass' + 'word = hunter2hunter2',
  email: 'someone.real' + '@' + 'private-mail.net',
  'phone-number': '+66 81 234 5678',
  'absolute-local-path': '/home/' + 'alex/Recordings/dinner.mp3',
  'ipv4-address': '10.20.30.40'
};

test('every rule fires on its planted lookalike — and the rule list has nothing untested', () => {
  assert.deepEqual(Object.keys(FAKE).sort(), SCAN_RULES.map((r) => r.id).sort(), 'a rule without a planted example is a rule nobody tests');
  for (const [rule, sample] of Object.entries(FAKE)) {
    const f = scanText(`prefix ${sample} suffix`);
    assert.ok(f.some((x) => x.rule === rule), `${rule} should fire on its sample, got ${JSON.stringify(f.map((x) => x.rule))}`);
  }
});

test('findings are REDACTED: where and what, never the value', () => {
  for (const [rule, sample] of Object.entries(FAKE)) {
    const txt = formatFindings(scanText(`x ${sample} y`, { file: 'f.json' }));
    assert.ok(txt.includes('f.json:1:'), rule);
    assert.equal(txt.includes(sample), false, `${rule} leaked its value into the report`);
  }
  assert.match(formatFindings(scanText('mail me: ' + FAKE.email)), /s\*\*\*@private-mail\.net/);
  assert.match(formatFindings(scanText(FAKE['absolute-local-path'])), /\/home\/…/);
});

test('what the generator legitimately writes is NOT an alarm', () => {
  const ok = [
    '"sha256": "' + rep('ab', 32) + '"', 'sha256: ' + rep('12', 32), '"integrity": "sha256-' + rep('A', 20) + '"', '"hash": "' + rep('ef', 32) + '"',
    'contact: takedown@example.invalid', 'mailto:someone@example.org?subject=remove', 'a@localhost',
    'http://127.0.0.1:18420/theater/', 'media/welcome-tone.wav', 'https://opensourceorchestra.org', '203.0.113.7', '127.0.0.1',
    'the password is whatever you choose', 'token bucket', 'word timing {"w":"hello","s":0.1,"e":0.4}', 'mnemonic: <your words here>'
  ];
  for (const line of ok) assert.deepEqual(scanText(line), [], line);
  assert.deepEqual(scanText(FAKE.email, { allowEmails: [FAKE.email.toUpperCase()] }), [], 'the configured takedown contact is allowed, case-insensitively');
});

test('a hash in a hash context is fine, the same 64 hex characters elsewhere is not', () => {
  const h = rep('9f', 32);
  assert.deepEqual(scanText(`{"sha256":"${h}"}`), []);
  assert.deepEqual(scanText(`{"sha256": "${h}", "x": 1}`), []);
  assert.equal(scanText(`{"key":"${h}"}`).length, 1);
  assert.equal(scanText(`${h}`).length, 1);
});

test('line and column are right; long lines and many hits do not hang', () => {
  const f = scanText(`a\nb ${FAKE['aws-access-key']}\nc`);
  assert.deepEqual([f[0].line, f[0].col], [2, 3]);
  const big = ('x '.repeat(50000)) + FAKE.email; assert.doesNotThrow(() => scanText(big));
  assert.equal(scanText((FAKE.email + ' ').repeat(2000)).length, 2000);
  const far = JSON.stringify({ pad: 'x'.repeat(200000), k: FAKE['github-token'] }); // one very long line (inline JSON in a page)
  assert.equal(scanText(far).length, 1, 'a secret far along a long line is still found');
  assert.equal(scanText('x'.repeat(9 * 1024 * 1024))[0].rule, 'too-large-to-scan', 'too big to look at is never "clean"');
});

test('scanFiles: reports per file, and an unreadable file is a finding (fail closed)', async () => {
  const d = await mkTmp('scan');
  await writeFile(join(d, 'clean.json'), '{"ok":true}'); await writeFile(join(d, 'dirty.json'), `{"k":"${FAKE['github-token']}"}`);
  const r = await scanFiles(d, ['clean.json', 'dirty.json', 'missing.json']);
  assert.deepEqual(r.map((x) => [x.file, x.rule]), [['dirty.json', 'github-token'], ['missing.json', 'unreadable']]);
});
