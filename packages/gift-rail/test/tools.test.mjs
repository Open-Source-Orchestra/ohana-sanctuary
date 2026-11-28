// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// tools/gift-sign.mjs (the owner signs OFFLINE; the kit never holds a key) and tools/registry-counts.mjs (numbers computed, not typed).
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { main as signMain, refuseSecrets } from '../tools/gift-sign.mjs';
import { statusRow, tapTotals, updateStatusFile, ROW_PREFIX } from '../tools/registry-counts.mjs';
import { loadRegistry } from '../src/registry-node.mjs';
import { statusCounts } from '../src/registry.mjs';
import { owner } from './helpers/synthetic.mjs';

const SIGN = new URL('../tools/gift-sign.mjs', import.meta.url).pathname;
const COUNTS = new URL('../tools/registry-counts.mjs', import.meta.url).pathname;
const run = (file, args) => spawnSync(process.execPath, [file, ...args], { encoding: 'utf8' });
const sink = () => { let s = ''; return { write(x) { s += x; }, get text() { return s; } }; };

test('statement → (the owner signs offline) → assemble → verify: the whole fork-wallet flow works and writes only a verified file', () => {
  const o = owner();
  const flags = ['--artist', 'Example Artist', '--origin', 'https://example.org', '--evm', o.address, '--signed-at', '2026-11-28T10:00:00+07:00'];
  const st = run(SIGN, ['statement', ...flags]);
  assert.equal(st.status, 0, st.stderr);
  const statement = st.stdout.replace(/\n$/, '');
  assert.equal(statement.split('\n').length, 5);
  const sig = o.personalSign(statement);                 // what the owner's wallet would return (synthetic key here)
  const dir = mkdtempSync(join(tmpdir(), 'ogr-sign-'));
  try {
    const out = join(dir, 'artist.json');
    const asm = run(SIGN, ['assemble', ...flags, '--signature', sig, '--wallet', 'hedera=0.0.424242', '--out', out]);
    assert.equal(asm.status, 0, asm.stderr);
    const m = JSON.parse(readFileSync(out, 'utf8'));
    assert.deepEqual([m.protocol, m.scheme, m.origin], ['fork-wallet/0.1', 'eip191', 'https://example.org']);
    assert.equal(m.wallets.evm, o.address);
    assert.equal(m.wallets.hedera, '0.0.424242');
    assert.equal(m.statement, statement);
    const ok = run(SIGN, ['verify', out, '--origin', 'https://example.org']);
    assert.equal(ok.status, 0, ok.stderr);
    assert.match(ok.stdout, /verified ✓/);
    const wrongSite = run(SIGN, ['verify', out, '--origin', 'https://elsewhere.example']);
    assert.equal(wrongSite.status, 1);
    assert.match(wrongSite.stderr, /origin_mismatch/);
    // a statement signed for another origin must not assemble — and nothing is written
    const bad = run(SIGN, ['assemble', ...flags.map((f) => (f === 'https://example.org' ? 'https://other.example' : f)), '--signature', sig, '--out', join(dir, 'nope.json')]);
    assert.equal(bad.status, 1);
    assert.match(bad.stderr, /Nothing was written/);
    assert.throws(() => readFileSync(join(dir, 'nope.json')), /ENOENT/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('LAW L1/L2: the tool has no way to take a key — every key-like option or value is refused (exit 3) and never echoed', () => {
  const secretHex = '0x' + 'ab'.repeat(32);
  const phrase = 'abandon ability able about above absent absorb abstract absurd abuse access accident';
  const cases = [['statement', '--private-key', secretHex], ['statement', '--key=' + secretHex], ['statement', '--mnemonic', phrase], ['statement', '--seed', 'anything'], ['statement', '--passphrase', 'hunter2'],
    ['assemble', '--signature', secretHex], ['statement', '--artist', phrase], ['verify', 'artist.json', '--origin', secretHex], ['statement', '--wif', 'x'], ['statement', '--keystore', 'x.json']];
  for (const args of cases) {
    const r = run(SIGN, args);
    assert.equal(r.status, 3, args.join(' '));
    assert.match(r.stderr, /REFUSED \(law\)/);
    assert.ok(!(r.stdout + r.stderr).includes('ab'.repeat(32)) && !/abandon/.test(r.stdout + r.stderr), 'the secret is never echoed');
  }
  assert.equal(refuseSecrets(['--artist', 'Example Artist', '--origin', 'https://example.org', '--signature', '0x' + 'ab'.repeat(65)]), null, 'a 65-byte public signature is fine');
  assert.equal(refuseSecrets(['--artist', 'A Person With A Long Name Indeed']), null);
});

test('L2 (found by tests/laws/keys-not-in-argv): a token or an API key is refused like any other secret — by BOTH tools, as --x=V and --x V, and never echoed', () => {
  const MANIFESTS = new URL('../tools/gift-manifests.mjs', import.meta.url).pathname;
  const value = 'zz-not-a-real-credential-9f3a';
  for (const [file, lead] of [[SIGN, ['statement']], [MANIFESTS, []]]) {
    for (const flag of ['--token', '--access-token', '--api-key', '--apikey', '--auth-token', '--credentials', '--passphrase', '--secret', '--key']) {
      for (const args of [[...lead, flag + '=' + value], [...lead, flag, value], [flag + '=' + value, ...lead], [flag, value, ...lead]]) {
        const r = run(file, args);
        assert.equal(r.status, 3, file.split('/').pop() + ' ' + args.join(' '));
        assert.match(r.stderr, /REFUSED \(law\)/);
        assert.ok(!(r.stdout + r.stderr).includes(value), 'the value is never echoed');
      }
    }
  }
  assert.equal(refuseSecrets(['--artist', 'Tokenizer', '--origin', 'https://example.org']), null, 'a value that merely contains the word is no secret flag');
});

test('usage errors are exit 2 with a plain sentence, never a stack', () => {
  for (const args of [[], ['frobnicate'], ['statement'], ['assemble', '--artist', 'x', '--origin', 'https://example.org', '--evm', owner().address], ['verify']]) {
    const r = run(SIGN, args);
    assert.equal(r.status, 2, args.join(' '));
    assert.ok(!/at .*\.mjs:\d+/.test(r.stderr), 'no stack trace');
  }
  const s = sink();
  assert.equal(signMain(['statement', '--artist', 'x', '--origin', 'http://example.org', '--evm', owner().address], { stdout: s, stderr: s }), 2, 'http origins (non-local) are refused');
  assert.equal(signMain(['statement', '--artist', 'x', '--origin', 'https://example.org', '--evm', owner().address.toLowerCase()], { stdout: s, stderr: s }), 2, 'non-checksummed address is refused');
});

test('registry-counts: the numbers are computed from the file, add up, and the STATUS row carries them verbatim', () => {
  const reg = loadRegistry();
  const c = statusCounts(reg);
  const row = statusRow(reg);
  assert.ok(row.startsWith(ROW_PREFIX));
  for (const s of ['live', 'verified-direct', 'listed', 'hand']) assert.match(row, new RegExp('`' + s + '` ' + c.all[s] + ' '), s);
  assert.match(row, new RegExp(`${c.total} chains \\(${c.mainnetTotal} mainnet · ${c.testnetTotal} test networks\\)`));
  const cli = run(COUNTS, ['--json']);
  assert.deepEqual(JSON.parse(cli.stdout), JSON.parse(JSON.stringify(c)));
  assert.equal(cli.status, 0);
});

test('registry-counts --update-status rewrites ONLY the gift-rail row of a STATUS file (TAP totals from a real run are parsed, not typed)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ogr-status-'));
  try {
    const f = join(dir, 'STATUS.md');
    const before = ['# STATUS', '| Part | State | Evidence |', '|---|---|---|', '| capsule-core (Node) | not started | — |', ROW_PREFIX + ' | not started | — |', '| something else | x | y |', ''].join('\n');
    writeFileSync(f, before);
    updateStatusFile(f, loadRegistry(), { tap: tapTotals('# tests 12\n# pass 11\n# fail 1\n') });
    const after = readFileSync(f, 'utf8').split('\n');
    const b = before.split('\n');
    assert.equal(after.length, b.length);
    assert.deepEqual(after.filter((l, i) => l !== b[i]).length, 1, 'exactly one line changed');
    assert.ok(after[4].startsWith(ROW_PREFIX) && /tests 12 · pass 11 · fail 1/.test(after[4]));
    assert.deepEqual([after[3], after[5]], [b[3], b[5]], 'neighbouring rows untouched');
    writeFileSync(f, '# STATUS\n| nothing |\n');
    assert.throws(() => updateStatusFile(f, loadRegistry(), {}), /not found/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
  assert.deepEqual(tapTotals('x'), { tests: null, pass: null, fail: null });
});

test('gift-manifests: writes x402-bless.json + rails.json ONLY for a manifest that verifies for that origin, and only the owner\'s own address appears', () => {
  const MANI = new URL('../tools/gift-manifests.mjs', import.meta.url).pathname;
  const dir = mkdtempSync(join(tmpdir(), 'ogr-gm-'));
  try {
    const o = owner();
    const flags = ['--artist', 'Example Artist', '--origin', 'https://example.org', '--evm', o.address, '--signed-at', '2026-11-28T10:00:00+07:00'];
    const statement = run(SIGN, ['statement', ...flags]).stdout.replace(/\n$/, '');
    const art = join(dir, 'artist.json');
    assert.equal(run(SIGN, ['assemble', ...flags, '--signature', o.personalSign(statement), '--out', art]).status, 0);
    const out = join(dir, 'public');
    const ok = run(MANI, ['--manifest', art, '--origin', 'https://example.org', '--out', out]);
    assert.equal(ok.status, 0, ok.stderr);
    const bless = JSON.parse(readFileSync(join(out, 'x402-bless.json'), 'utf8'));
    const rails = JSON.parse(readFileSync(join(out, 'rails.json'), 'utf8'));
    assert.ok(bless.accepts.length >= 1 && bless.accepts.every((a) => a.payTo === o.address));
    assert.deepEqual(rails.x402, bless.accepts.map((a) => a.network));
    const again = run(MANI, ['--manifest', art, '--origin', 'https://example.org', '--out', out]);
    assert.equal(readFileSync(join(out, 'x402-bless.json'), 'utf8'), JSON.stringify(bless, null, 2) + '\n', 'idempotent: byte-identical on a second run');
    assert.equal(again.status, 0);
    const wrong = run(MANI, ['--manifest', art, '--origin', 'https://elsewhere.example', '--out', join(dir, 'nope')]);
    assert.equal(wrong.status, 1);
    assert.match(wrong.stderr, /Nothing was generated/);
    assert.throws(() => readFileSync(join(dir, 'nope', 'x402-bless.json')), /ENOENT/);
    assert.equal(run(MANI, ['--origin', 'https://example.org']).status, 2);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
