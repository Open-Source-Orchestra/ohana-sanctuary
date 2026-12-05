// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// The ohatag/0.1 envelope: the shared vectors (spec/vectors/ohatag-v1.json, run by Python too), the receipt envelope, and a live cross-language check
// against the Python verifier's own `encode` command. Every digest here is synthetic.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { VERSION, MAX_ANCHOR_BYTES, KIND_RE, AnchorError, buildAnchor, parseAnchor, receiptAnchor, sha256Hex } from '../src/envelope.mjs';

const PKG = join(dirname(fileURLToPath(import.meta.url)), '..');
const VECTORS = JSON.parse(readFileSync(join(PKG, 'spec', 'vectors', 'ohatag-v1.json'), 'utf8'));

describe('shared vectors (the same file the Python side runs)', () => {
  test('the file describes this envelope', () => {
    assert.equal(VECTORS.spec, VERSION);
    assert.equal(VECTORS.max_bytes, MAX_ANCHOR_BYTES);
    assert.equal(VECTORS.kind_regex, KIND_RE.source);
    assert.ok(VECTORS.valid.length > 0 && VECTORS.invalid.length > 0 && VECTORS.parse.length > 0);
  });
  test('every valid case is byte-exact', () => {
    for (const v of VECTORS.valid) {
      const raw = buildAnchor(v.sha256_in, v.kind);
      assert.equal(raw.toString('ascii'), v.bytes_ascii, v.note);
      assert.equal(raw.toString('base64'), v.bytes_base64, v.note);
      assert.equal(raw.length, v.length, v.note);
      assert.ok(raw.length <= MAX_ANCHOR_BYTES);
      assert.deepEqual(parseAnchor(raw), { kind: v.kind, sha256: v.sha256_in.toLowerCase() }, v.note);
    }
  });
  test('every invalid case is refused with an AnchorError (never a best effort)', () => {
    for (const v of VECTORS.invalid) {
      assert.throws(() => buildAnchor(v.sha256_in, v.kind), (e) => e instanceof AnchorError && ['bad_sha256', 'bad_kind'].includes(e.code), v.why);
    }
  });
  test('every parse case agrees', () => {
    for (const v of VECTORS.parse) assert.deepEqual(parseAnchor(Buffer.from(v.raw_base64, 'base64')), v.expect, v.why);
  });
  test('a newline inside the kind is refused (the hole the vectors found in the Python side on 5 Dec 2026)', () => {
    assert.throws(() => buildAnchor('a'.repeat(64), 'rested\n'), /kind/);
    assert.equal(parseAnchor(`ohatag/0.1 rested\n sha256:${'a'.repeat(64)}`), null);
  });
});

describe('the receipt envelope', () => {
  const receipt = { spec: 'ohana-receipt/0.1', type: 'rested', id: sha256Hex('a synthetic receipt body'), seq: 1, sig: 'not-checked-here' };
  test('kind = the receipt type, digest = the receipt id: the anchored string and the signed chain show the same 64 hex characters', () => {
    const raw = receiptAnchor(receipt);
    assert.equal(raw.toString('ascii'), `ohatag/0.1 rested sha256:${receipt.id}`);
    assert.deepEqual(parseAnchor(raw), { kind: 'rested', sha256: receipt.id });
  });
  test('a receipt with a bad id or type is refused; a non-object is refused', () => {
    assert.throws(() => receiptAnchor({ ...receipt, id: 'short' }), (e) => e.code === 'bad_sha256');
    assert.throws(() => receiptAnchor({ ...receipt, type: 'Rested' }), (e) => e.code === 'bad_kind');
    assert.throws(() => receiptAnchor(null), (e) => e.code === 'bad_receipt');
    assert.throws(() => receiptAnchor('ohatag/0.1 rested sha256:' + receipt.id), (e) => e.code === 'bad_receipt');
  });
  test('non-ASCII bytes never parse; the input may be a string, a Buffer or a Uint8Array', () => {
    const line = `ohatag/0.1 woke sha256:${'0'.repeat(64)}`;
    assert.deepEqual(parseAnchor(line), parseAnchor(Buffer.from(line)));
    assert.deepEqual(parseAnchor(new Uint8Array(Buffer.from(line))), { kind: 'woke', sha256: '0'.repeat(64) });
    assert.equal(parseAnchor(Buffer.concat([Buffer.from(line), Buffer.from([0xff])])), null);
    assert.equal(parseAnchor(`ohatag/0.1 wōke sha256:${'0'.repeat(64)}`), null);
  });
});

describe('cross-language: the Python verifier encodes the same bytes', () => {
  test('python3 verify/hcs_anchor.py encode --file … --kind … == buildAnchor(sha256Hex(bytes), kind)', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ohatag-x-'));
    try {
      const file = join(dir, 'synthetic-receipt.json');
      const bytes = Buffer.from('{"synthetic":"a made-up receipt for the cross-language check"}\n');
      writeFileSync(file, bytes);
      const r = spawnSync('python3', ['-I', join(PKG, 'verify', 'hcs_anchor.py'), 'encode', '--file', file, '--kind', 'rested'], { encoding: 'utf8' });
      assert.equal(r.status, 0, r.stderr);
      assert.equal(r.stdout.trim(), buildAnchor(sha256Hex(bytes), 'rested').toString('ascii'));
      const bad = spawnSync('python3', ['-I', join(PKG, 'verify', 'hcs_anchor.py'), 'encode', '--file', file, '--kind', 'BAD KIND'], { encoding: 'utf8' });
      assert.equal(bad.status, 30);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});
