// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// Receipts (spec §3): signed, hash-linked per agent; verifyChain detects gaps, forks, reordering, edited fields, wrong signers.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, verify as nodeVerify } from 'node:crypto';
import { buildReceipt, verifyReceipt, verifyReceiptChain, RECEIPT_SPEC } from '../src/receipts.mjs';
import { canonicalize, generateOwnerKeys, ed25519PublicKeyObject, b64u, signDetached } from '../../capsule-core/src/index.mjs';

const owner = generateOwnerKeys();
const other = generateOwnerKeys();
const signer = { secretKey: owner.secretKey, signer: owner.publicKey };
const REF = 'AbCdEfGhIjKlMnOpQrStUv';
const clone = (x) => JSON.parse(JSON.stringify(x));

function chain(n = 5, key = signer, ref = REF) {
  const out = [];
  for (let i = 1; i <= n; i++) {
    out.push(buildReceipt({
      type: i === 1 ? 'rested' : i % 2 ? 'woke' : 'drill', agent_ref: ref, seq: i, ts: `2026-11-28T04:00:${String(i).padStart(2, '0')}Z`, prev: out[i - 2]?.id ?? null,
      capsule_id: 'c'.repeat(64), capsule_seq: i, copies: [{ adapter: 'fs', ok: true, uri: 'fs:abc/x', verified_sha256: 'd'.repeat(64) }], drill: { ok: true, ms: 12 },
    }, key));
  }
  return out;
}
const check = (c, extra = {}) => verifyReceiptChain(c, { ownerPub: owner.publicKey, agentRef: REF, ...extra });
const codes = (r) => r.errors.map((e) => e.code);

describe('one receipt', () => {
  test('id and signature follow the spec byte for byte (re-derived here without the module under test)', () => {
    const [r] = chain(1);
    const { id, sig, ...body } = r;
    assert.equal(r.spec, RECEIPT_SPEC);
    assert.equal(id, createHash('sha256').update(canonicalize(body)).digest('hex'));
    const msg = Buffer.concat([Buffer.from('ohana-receipt/0.1/sig\n'), canonicalize({ ...body, id })]);
    assert.equal(nodeVerify(null, msg, ed25519PublicKeyObject(owner.publicKey), Buffer.from(b64u.decode(sig))), true);
    assert.deepEqual(verifyReceipt(r, { ownerPub: owner.publicKey }), { ok: true, trusted: true, sig_alg: 'ed25519', errors: [] });
  });

  test('every field the spec lists is present, and unknown fields are refused', () => {
    const [r] = chain(1);
    assert.deepEqual(Object.keys(r).sort(), ['agent_ref', 'capsule_id', 'capsule_seq', 'copies', 'detail', 'drill', 'id', 'prev', 'reclaim', 'seq', 'sig', 'signer', 'spec', 'ts', 'type', 'wake'].sort());
    const x = { ...r, note: 'extra' };
    assert.ok(codes(verifyReceipt(x, { ownerPub: owner.publicKey })).includes('unknown_field'));
  });

  test('building refuses malformed receipts instead of signing them', () => {
    const base = { type: 'rested', agent_ref: REF, seq: 1, ts: '2026-11-28T04:00:00Z' };
    assert.throws(() => buildReceipt({ ...base, type: 'bogus' }, signer), { code: 'bad_receipt' });
    assert.throws(() => buildReceipt({ ...base, seq: 0 }, signer), { code: 'bad_receipt' });
    assert.throws(() => buildReceipt({ ...base, ts: 'today' }, signer), { code: 'bad_receipt' });
    assert.throws(() => buildReceipt({ ...base, agent_ref: 'short' }, signer), { code: 'bad_receipt' });
    assert.throws(() => buildReceipt({ ...base, drill: { ms: 1.5 } }, signer), { code: 'bad_receipt' }, 'floats are not canonical JSON');
    assert.throws(() => buildReceipt({ ...base, drill: 'text' }, signer), { code: 'bad_receipt' });
  });
});

describe('chains', () => {
  test('a clean chain verifies and reports its head', () => {
    const c = chain(5);
    const r = check(c);
    assert.equal(r.ok, true);
    assert.equal(r.count, 5);
    assert.deepEqual(r.head, { seq: 5, id: c[4].id });
    assert.equal(check(c, { head: { seq: 5, id: c[4].id } }).ok, true);
    assert.equal(check([]).ok, true);
  });

  // each case mutates a valid chain; the real verifier must catch it with the expected code
  const resign = (r, key = signer) => buildReceipt({ ...r }, key);
  const cases = {
    'an edited field': { code: 'id_mismatch', mutate: (c) => { c[2].drill.ms = 999; } },
    'an edited field with a recomputed id but the old signature': { code: 'bad_signature', mutate: (c) => { const { sig, id, ...b } = c[2]; b.drill = { ok: true, ms: 1 }; const nid = createHash('sha256').update(canonicalize(b)).digest('hex'); c[2] = { ...b, id: nid, sig }; } },
    'a receipt re-signed by another key that still claims the owner as signer': { code: 'bad_signature', mutate: (c) => { const { sig: _s, ...rest } = c[1]; c[1] = { ...rest, sig: signDetached(other.secretKey, Buffer.concat([Buffer.from('ohana-receipt/0.1/sig\n'), canonicalize(rest)])) }; } },
    'a receipt signed and claimed by a different key': { code: 'signer_mismatch', mutate: (c) => { c[4] = resign({ ...c[4] }, { secretKey: other.secretKey, signer: other.publicKey }); } },
    'a missing middle receipt (gap)': { code: 'gap', mutate: (c) => { c.splice(2, 1); } },
    'a missing first receipt': { code: 'gap', mutate: (c) => { c.shift(); } },
    'two receipts swapped (reordering)': { code: 'reordered', mutate: (c) => { [c[1], c[2]] = [c[2], c[1]]; } },
    'a duplicated receipt': { code: 'duplicate', mutate: (c) => { c.splice(2, 0, clone(c[1])); } },
    'a fork: two valid receipts claiming the same seq': { code: 'fork', mutate: (c) => { c.splice(2, 0, resign({ ...c[1], drill: { ok: true, ms: 77 }, id: undefined, sig: undefined })); } },
    'a receipt of another agent slipped in': { code: 'wrong_agent', mutate: (c) => { c[4] = buildReceipt({ ...c[4], agent_ref: 'ZZZZZZZZZZZZZZZZZZZZZZ' }, signer); } },
    'a broken prev link': { code: 'broken_link', mutate: (c) => { c[3] = buildReceipt({ ...c[3], prev: 'e'.repeat(64) }, signer); } },
    'a chain that does not start at seq 1': { code: 'gap', mutate: (c) => { c.splice(0, 2); } },
  };
  for (const [name, { code, mutate }] of Object.entries(cases)) {
    test(`detects ${name}`, () => {
      const c = chain(5);
      mutate(c);
      const r = check(c);
      assert.equal(r.ok, false, name);
      assert.ok(codes(r).includes(code), `${name}: wanted ${code}, got ${codes(r)}`);
    });
  }

  test('detects a truncated tail when the registry\'s head is known; notes a chain that is ahead of the registry', () => {
    const c = chain(5);
    const head = { seq: 5, id: c[4].id };
    assert.ok(codes(check(c.slice(0, 4), { head })).includes('truncated'));
    assert.ok(codes(check([], { head })).includes('truncated'));
    assert.ok(codes(check(c, { head: { seq: 5, id: 'f'.repeat(64) } })).includes('head_mismatch'));
    const ahead = check(c, { head: { seq: 4, id: c[3].id } });
    assert.equal(ahead.ok, true);
    assert.ok(ahead.warnings.some((w) => w.code === 'ahead_of_registry'));
  });

  test('a clock that stepped back is a warning, not a forgery', () => {
    const c = chain(3);
    c[2] = buildReceipt({ ...c[2], ts: '2026-11-28T03:00:00Z' }, signer);
    const r = check(c);
    assert.equal(r.ok, true);
    assert.ok(r.warnings.some((w) => w.code === 'time_reversed'));
  });

  test('MUTATION CHECK: a naive verifier that only follows seq/prev links would miss every signature and edit case — this corpus is sensitive', () => {
    const naive = (c) => { for (let i = 0; i < c.length; i++) { if (c[i].seq !== i + 1) return false; if (i && c[i].prev !== c[i - 1].id) return false; } return true; };
    const slipped = ['an edited field', 'a receipt re-signed by another key that still claims the owner as signer', 'a receipt signed and claimed by a different key', 'a receipt of another agent slipped in'];
    for (const name of slipped) {
      const c = chain(5);
      cases[name].mutate(c);
      assert.equal(check(c).ok, false, `real verifier catches: ${name}`);
      assert.equal(naive(c), true, `naive verifier would have missed: ${name}`);
    }
  });
});
