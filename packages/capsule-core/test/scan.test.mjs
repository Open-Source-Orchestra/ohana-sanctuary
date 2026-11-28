// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// The secret scanner against the conformance corpus (spec §9, spec/vectors/secrets.json) + its own properties.
import test from 'node:test';
import assert from 'node:assert/strict';
import { scanForSecrets, RULE_IDS, EXTRA_RULE_IDS } from '../src/index.mjs';
import { loadSecretsCorpus } from './helpers/corpus.mjs';

const cases = loadSecretsCorpus();

test('corpus covers every rule id of spec §9, with positives and benign look-alikes', () => {
  const positives = cases.filter((c) => c.expect === 'positive');
  const covered = new Set(positives.map((c) => c.rule));
  for (const id of RULE_IDS) assert.ok(covered.has(id), `no positive case for ${id}`);
  assert.equal(RULE_IDS.length, 16);
  assert.deepEqual([...EXTRA_RULE_IDS], ['bearer-token']);
  assert.ok(cases.filter((c) => c.expect === 'benign').length >= 25);
  // the corpus file never contains a whole secret: no assembled positive text appears verbatim in the JSON
});

for (const c of cases) {
  test(`corpus ${c.expect}: ${c.id}`, () => {
    const found = scanForSecrets(c.bytes);
    if (c.expect === 'positive') {
      const hit = found.filter((f) => f.rule === c.rule);
      assert.ok(hit.length > 0, `rule ${c.rule} did not fire (got ${JSON.stringify(found)})`);
      if (c.line !== undefined) assert.ok(hit.some((f) => f.line === c.line), `expected line ${c.line}, got ${JSON.stringify(hit)}`);
    } else {
      assert.deepEqual(found, [], `false positive: ${JSON.stringify(found)}`);
    }
    // a finding is only ever {rule, line}
    for (const f of found) assert.deepEqual(Object.keys(f).sort(), ['line', 'rule']);
  });
}

test('findings never carry the matched text, with or without a path option', () => {
  for (const c of cases.filter((x) => x.expect === 'positive')) {
    const json = JSON.stringify(scanForSecrets(c.bytes, { path: 'core/notes.md' })); // the BYTES of the case: a BOM or a NUL is only one at byte level
    for (const m of c.text.matchAll(/[A-Za-z0-9_\-+/.=:@]{10,}/g)) assert.ok(!json.includes(m[0]), `${c.id}: finding leaks "${m[0].slice(0, 6)}…"`);
    assert.deepEqual(Object.keys(scanForSecrets(c.bytes, { path: 'p' })[0]).sort(), ['line', 'path', 'rule']);
  }
});

test('input forms: Buffer, latin1 binary blobs, UTF-16 files, CRLF/CR line numbers, empty input', () => {
  const pem = ['-----BEGIN ', 'RSA PRIVATE', ' KEY-----'].join('');
  assert.deepEqual(scanForSecrets(Buffer.from(pem)), [{ rule: 'pem-private-key', line: 1 }]);
  const blob = Buffer.concat([Buffer.from([0, 255, 1, 2, 128]), Buffer.from(pem), Buffer.from([0, 200])]);
  assert.deepEqual(scanForSecrets(blob).map((f) => f.rule), ['pem-private-key']); // secrets inside binary containers
  const utf16le = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(`x\n${pem}`, 'utf16le')]);
  assert.deepEqual(scanForSecrets(utf16le), [{ rule: 'pem-private-key', line: 2 }]);
  const utf16be = Buffer.from(utf16le); utf16be.swap16();
  const be = Buffer.concat([Buffer.from([0xfe, 0xff]), utf16be.subarray(2)]);
  assert.deepEqual(scanForSecrets(be), [{ rule: 'pem-private-key', line: 2 }]);
  assert.deepEqual(scanForSecrets(`a\r\nb\rc\n${pem}`), [{ rule: 'pem-private-key', line: 4 }]);
  assert.deepEqual(scanForSecrets(''), []);
  assert.deepEqual(scanForSecrets(Buffer.alloc(0)), []);
  assert.throws(() => scanForSecrets(42), TypeError);
});

test('results are sorted, de-duplicated per (rule, line), and bounded', () => {
  const k = (n) => ['AK', 'IA', 'FAKE0000', 'FAKE0000'].join('') + n;
  const many = Array.from({ length: 3000 }, () => k('')).join('\n');
  const f = scanForSecrets(many);
  assert.equal(f.length, 1000); // per-rule cap keeps a hostile file from exploding the report
  assert.ok(f.every((x, i) => i === 0 || f[i - 1].line <= x.line));
  assert.equal(scanForSecrets(`${k('')} ${k('')}`).length, 1); // same rule, same line ⇒ one finding
});

test('performance: large and hostile inputs stay linear (no catastrophic backtracking)', () => {
  const t0 = Date.now();
  scanForSecrets(Buffer.alloc(10 * 1024 * 1024, 'a'));
  scanForSecrets('x'.repeat(5_000_000));
  scanForSecrets(`https://${'a'.repeat(100000)}:${'b'.repeat(100000)}`);
  scanForSecrets(`${'seed '.repeat(50000)}`);
  scanForSecrets(`${'-----BEGIN '.repeat(20000)}`);
  scanForSecrets(`${'API_KEY'.repeat(20000)}=${'v'.repeat(20000)}`);
  scanForSecrets(`${'0x'.repeat(100000)}`);
  assert.ok(Date.now() - t0 < 15000, `took ${Date.now() - t0} ms`);
});
