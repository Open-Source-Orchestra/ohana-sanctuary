// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// The secret-lookalike scanner. Since the hardening wave its RULES are capsule-core's own: src/kit/scan-core.mjs is GENERATED from packages/capsule-core/src/scan.mjs by
// tools/port-scanner.mjs (the hand port the kit used to carry repeated every hole of the original and missed every fix: kv/env/mnemonic/recovery-key rules, and the old
// "a bare 64-hex is a key" rule that blocked the Reserve's own hashes). Held here by: the shared corpus (spec/vectors/secrets.json, version 2), the generator's own check, a
// differential run against capsule-core (the corpus, in its byte encodings, plus seeded concatenations and character-level mutations), "never echoes the text", a mutation check
// that proves the corpus test can fail, and the kit's own walkers.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { REPO, PKG, frag } from './helpers.mjs';
import { scanText, scanValues, scanFiles, looksLikePrivateKeyOrSeed, looksLikeSecretText, RULE_IDS, EXTRA_RULE_IDS } from '../src/kit/secrets.mjs';
import { portScanner, ANCHORS, shapeOf, SOURCE, TARGET } from '../tools/port-scanner.mjs';

const CORPUS = join(REPO, 'spec', 'vectors', 'secrets.json');
const assemble = (parts) => parts.map((p) => (typeof p === 'string' ? p : p.repeat.repeat(p.times))).join('');
const corpus = existsSync(CORPUS) ? JSON.parse(readFileSync(CORPUS, 'utf8')) : null;
const haveCore = existsSync(SOURCE);
const coreScan = haveCore ? (await import('../../capsule-core/src/scan.mjs')).scanForSecrets : null;

/** The BYTES of a corpus case, as spec/vectors/README §2 says (the kit itself reads text; capsule-core reads these bytes). */
function bytesOf(c) {
  const text = assemble(c.parts);
  switch (c.encoding) {
    case 'utf16le': return Buffer.from(text, 'utf16le');
    case 'utf16be': { const b = Buffer.from(text, 'utf16le'); b.swap16(); return b; }
    case 'utf16le-bom': return Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text, 'utf16le')]);
    case 'latin1': return Buffer.from(text, 'latin1');
    default: return Buffer.from(text, 'utf8');
  }
}

/**
 * The TEXT the kit reads for a case: what the CLI reads from the case's bytes (`buffer.toString('utf8')`) — the byte encodings themselves (UTF-16, Latin-1 readings) are the byte readers' concern.
 * A UTF-16 case is its decoded text (the kit never reads a file with a NUL in it: the CLI lists it as binary).
 */
const textOf = (c) => (c.encoding === 'latin1' ? Buffer.from(assemble(c.parts), 'latin1').toString('utf8') : assemble(c.parts));

/** Run a scanner against the corpus; returns the list of failures (empty = conformant). */
function runCorpus(scan) {
  const failures = [];
  for (const c of corpus.cases) {
    const f = scan(textOf(c));
    if (c.expect === 'positive') {
      const hit = f.find((x) => x.rule === c.rule && (!c.line || x.line === c.line));
      if (!hit && c.required !== false) failures.push('miss ' + c.id);
    } else if (f.length) failures.push('false positive ' + c.id);
  }
  return failures;
}

test('corpus: every case of spec/vectors/secrets.json (version 2) passes — positives caught on the right line, benign look-alikes silent, every rule of the spec fired at least once', { skip: !corpus }, () => {
  assert.equal(corpus.version, 2, 'the kit is written against corpus version 2');
  assert.deepEqual(runCorpus(scanText), []);
  assert.ok(corpus.cases.length >= 120, 'the corpus is the hardened one (' + corpus.cases.length + ' cases)');
  assert.ok(corpus.cases.some((c) => /bom/.test(c.id)), 'and it carries the byte-order-mark cases (a leading U+FEFF is not text)');
  // optional extras (bearer) are implemented too
  const extras = corpus.cases.filter((c) => c.required === false && c.expect === 'positive');
  assert.ok(extras.length >= 1);
  for (const c of extras) assert.ok(scanText(textOf(c)).some((x) => x.rule === c.rule), 'extra ' + c.id);
  for (const rule of RULE_IDS) assert.ok(corpus.cases.some((c) => c.expect === 'positive' && c.rule === rule), 'the corpus exercises ' + rule);
  for (const rule of ['kv-secret-field', 'recovery-key']) assert.ok(RULE_IDS.includes(rule), rule + ' is normative now');
});

test('corpus mutation check: weakening the scanner makes the corpus test fail (the test can fail)', { skip: !corpus }, () => {
  const dropJwt = (t) => scanText(t).filter((f) => f.rule !== 'jwt');
  const dropKv = (t) => scanText(t).filter((f) => f.rule !== 'kv-secret-field');
  const noLines = (t) => scanText(t).map((f) => ({ rule: f.rule, line: 1 }));
  const everything = (t) => (t.length ? [{ rule: 'jwt', line: 1 }] : []);
  const nothing = () => [];
  assert.ok(runCorpus(dropJwt).includes('miss jwt'));
  assert.ok(runCorpus(dropKv).some((f) => f.startsWith('miss kv-')), 'the hardened rules are in the corpus');
  assert.ok(runCorpus(noLines).length > 0, 'line numbers matter');
  assert.ok(runCorpus(everything).some((f) => f.startsWith('false positive')));
  assert.ok(runCorpus(nothing).length >= 60, 'a scanner that finds nothing misses every required positive');
});

test('a bare 64-hex is not a key — it is a SHA-256 far more often (the Reserve\'s own session_ref, text_sha256, prev, root) — but a LABELLED one is, and the kit\'s own raw recovery key is, anywhere', () => {
  const h = 'a1b2c3d4'.repeat(8);
  for (const benign of [h, '0x' + h, 'session_ref: ' + h, '"text_sha256": "' + h + '"', 'prev=' + h, h + '  notes.txt', 'commit ' + h, 'tx hash: 0x' + h]) assert.deepEqual(scanText(benign + '\n'), [], benign.slice(0, 24));
  for (const key of ['private_key = 0x' + h, 'the seed ' + h, 'passphrase: ' + h, '{"seed": "' + h + '"}', 'priv ' + h, 'mnemonic: 0x' + h]) assert.ok(scanText(key + '\n').some((f) => f.rule === 'hex-private-key'), key.slice(0, 20));
  assert.deepEqual(scanText('my key is\n' + h + '\n'), [], 'the label must be on the SAME line as the hex');
  const rk = 'RK1-' + Array.from({ length: 14 }, (_, i) => 'ABCDEFGHJKMNPQRSTVWXYZ0123'.slice(i, i + 4)).join('-');
  assert.deepEqual(scanText('keep this safe: ' + rk.toLowerCase() + ' — written by hand').map((f) => f.rule), ['recovery-key']);
  assert.deepEqual(scanText(rk.replace(/-/g, '\n')).map((f) => f.rule), ['recovery-key'], 'across wrapped lines');
});

test('the rules ARE capsule-core\'s: src/kit/scan-core.mjs is exactly what tools/port-scanner.mjs generates from capsule-core\'s scan.mjs (--check is green) and names the source hash', { skip: !haveCore }, () => {
  const r = spawnSync(process.execPath, [join(PKG, 'tools/port-scanner.mjs'), '--check'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const core = readFileSync(SOURCE, 'utf8');
  const onDisk = readFileSync(TARGET, 'utf8');
  assert.equal(portScanner(core), onDisk);
  assert.ok(onDisk.includes('(sha256 ' + createHash('sha256').update(core).digest('hex') + ')'), 'the header names the hash of the scanner it was generated from');
  assert.match(onDisk, /GENERATED by tools\/port-scanner\.mjs/);
  // the check can fail: a hand-edited copy is not what the tool generates
  assert.notEqual(portScanner(core), onDisk.replace('const MAX_PER_RULE = 1000;', 'const MAX_PER_RULE = 999;'));
  assert.notEqual(portScanner(core), onDisk.replace("'kv-secret-field', 'recovery-key',", ''));
});

test('the generator fails LOUDLY when capsule-core\'s scanner changes shape (each anchor, removed or doubled, is named) and when the platform sneaks into the pure module', { skip: !haveCore }, () => {
  const core = readFileSync(SOURCE, 'utf8');
  const A = ANCHORS[shapeOf(core)];
  const anchors = Object.entries(A).filter(([k]) => k !== 'lead').map(([, v]) => v);
  assert.ok(anchors.length >= 5);
  for (const a of anchors) {
    assert.equal(core.split(a).length - 1, 1, 'the anchor is in capsule-core once: ' + a.slice(0, 40));
    assert.throws(() => portScanner(core.replace(a, '')), /port-scanner: the anchor/, 'removed: ' + a.slice(0, 40));
    assert.throws(() => portScanner(core.replace(a, a + a)), /port-scanner: the anchor/, 'doubled: ' + a.slice(0, 40));
  }
  assert.throws(() => portScanner('// something else\n' + core), /no longer starts with its two licence lines/);
  for (const sneaky of ["const b = Buffer.from('x');", 'const d = new TextDecoder();', 'const p = process.env.HOME;', "import fs from 'node:fs';"]) assert.throws(() => portScanner(core.replace('const MAX_PER_RULE = 1000;', sneaky + '\nconst MAX_PER_RULE = 1000;')), /still in the ported scanner/, sneaky);
  // the real output is pure (the same words the purity test bans, comments aside)
  const code = portScanner(core).replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[\s;,{}()])\/\/.*$/gm, '$1');
  for (const bad of [/\bBuffer\b/, /\bTextDecoder\b/, /\bprocess\b/, /node:/, /\basBuffer\b/, /\bisAscii\b/, /\bdecodeForScan\b/, /\breadingsForScan\b/, /path === undefined/, /\bexport function scanForSecrets\b/]) assert.ok(!bad.test(code), String(bad));
  assert.match(code, /export function scanText\(input\)/);
});

test('differential: the kit scanner and capsule-core agree EXACTLY on text (a string is its own reading there), and on every corpus case in its byte encoding the kit finds nothing the byte reader does not (skips if capsule-core is absent)', { skip: !haveCore || !corpus }, () => {
  const key = (f) => f.rule + ':' + f.line;
  const exact = (text, label) => assert.deepEqual(scanText(text).map(key), coreScan(text).map(key), label || JSON.stringify(text.slice(0, 60)));
  for (const c of corpus.cases) {
    exact(textOf(c), c.id);
    // the byte reader reads more (UTF-16 both ways, Latin-1 as well as UTF-8): what the kit finds in the text, the byte reader finds in the bytes
    const theirs = new Set(coreScan(bytesOf(c)).map(key));
    for (const k of scanText(textOf(c)).map(key)) assert.ok(theirs.has(k), c.id + ': the kit found ' + k + ' which the byte reader did not');
  }
  // seeded pseudo-random concatenations of corpus fragments with noise
  let seed = 1234567;
  const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
  const texts = corpus.cases.filter((c) => !c.encoding).map((c) => assemble(c.parts));
  for (let i = 0; i < 150; i++) {
    const n = 1 + Math.floor(rnd() * 4);
    let s = '';
    for (let k = 0; k < n; k++) s += texts[Math.floor(rnd() * texts.length)] + (rnd() < 0.5 ? '\n' : ' ');
    exact(s);
  }
  // character-level mutations (delete / duplicate / replace / swap with a neighbour) of positives: the verdicts move together or not at all
  const noise = [' ', '\n', '\r\n', '=', ':', '"', '_', '-', '0', 'a', 'Z', '\t'];
  for (let i = 0; i < 400; i++) {
    const t = texts[Math.floor(rnd() * texts.length)];
    if (t.length < 3) continue;
    const at = Math.floor(rnd() * t.length); const op = Math.floor(rnd() * 4);
    const m = op === 0 ? t.slice(0, at) + t.slice(at + 1) : op === 1 ? t.slice(0, at) + t[at] + t.slice(at) : op === 2 ? t.slice(0, at) + noise[Math.floor(rnd() * noise.length)] + t.slice(at + 1) : t.slice(0, at) + t[at + 1] + t[at] + t.slice(at + 2);
    if (/[\ud800-\udfff]/.test(m)) continue;   // a lone half of a surrogate pair is not UTF-8 text
    exact(m);
  }
});

test('a finding is { rule, line } and nothing else: the matched text is never returned', () => {
  const secret = frag('AK', 'IA', 'ABCDEFGHIJKLMNOP');
  const f = scanText('line one\nkey ' + secret + ' here\n');
  assert.deepEqual(f, [{ rule: 'aws-access-key', line: 2 }]);
  assert.ok(!JSON.stringify(f).includes('ABCDEFGH'));
  for (const rule of [...RULE_IDS, ...EXTRA_RULE_IDS]) assert.match(rule, /^[a-z0-9-]+$/);
  assert.deepEqual(scanText(undefined), []); assert.deepEqual(scanText(42), []); assert.deepEqual(scanText(null), []);
});

test('values: every string of a JSON value is scanned with its JSON pointer; secret-looking FIELD NAMES are flagged, pointers to files are not', () => {
  const pw = frag('hunter', '2', 'fakeX9');
  const f = scanValues({ site: { description: 'visit https://ex.org/' }, list: [{ note: 'ok' }, { api_key: pw }], bell: { key_file: 'bell/.hub-key', token_file: 'bell/.tok' }, password: '<your-password>' });
  assert.deepEqual(f, [{ path: '/list/1/api_key', rule: 'secret-field-name' }]);
  const aws = frag('AK', 'IA', 'ABCDEFGHIJKLMNOP');
  assert.deepEqual(scanValues({ a: ['x', { b: 'id ' + aws }] }), [{ path: '/a/1/b', rule: 'aws-access-key' }]);
  assert.deepEqual(scanValues({ ok: true, n: 3, s: 'plain words' }), []);
  // the walker's own layer on top of the rules: a recovery key in a JSON string, a labelled key in a value
  const rk = 'RK1-' + Array.from({ length: 14 }, () => 'ABCD').join('-');
  assert.deepEqual(scanValues({ note: 'my key is ' + rk }), [{ path: '/note', rule: 'recovery-key' }]);
});

test('files: a Map of texts is scanned with path and line; non-text values are skipped', () => {
  const files = new Map([['a.txt', 'fine\n'], ['b.env', 'MY_API_KEY=' + frag('abc', 'def', '123456') + '\n'], ['c.bin', new Uint8Array([1, 2, 3])]]);
  assert.deepEqual(scanFiles(files), [{ path: 'b.env', rule: 'env-secret-assignment', line: 1 }]);
  // the hardened env rule: a password under a PASS / PWD / credential word, and a session/signing key
  const hard = new Map([['x.env', 'DB_PASS=' + frag('s3cr', 'et9X', 'pw!') + '\nSIGNING_KEY=' + frag('abc', 'DEF', '12345678') + '\n']]);
  assert.deepEqual(scanFiles(hard).map((f) => f.rule + ':' + f.line), ['env-secret-assignment:1', 'env-secret-assignment:2']);
});

test('private-key / seed lookalikes typed where a public address belongs — and pasted into a free-text field — are the KIT\'s own heuristics (a bare 64-hex IS a key there: no hash belongs in a name)', () => {
  assert.equal(looksLikePrivateKeyOrSeed('0x' + 'ab'.repeat(32)), true);
  assert.equal(looksLikePrivateKeyOrSeed('ab'.repeat(32)), true);
  assert.equal(looksLikePrivateKeyOrSeed(('abandon ability able about above absent absorb abstract absurd abuse access accident')), true);
  assert.equal(looksLikePrivateKeyOrSeed('0x25965899f4600b3AA5362ee4f34be95E5E62c934'), false);
  assert.equal(looksLikePrivateKeyOrSeed('alex.eth'), false);
  assert.equal(looksLikePrivateKeyOrSeed(42), false);
  assert.equal(looksLikeSecretText('Alex ' + 'ab'.repeat(32)), true);
  assert.deepEqual(scanText('0x' + 'ab'.repeat(32)), [], 'the rule scanner leaves a bare hex alone: that is why the free-text check exists');
});
