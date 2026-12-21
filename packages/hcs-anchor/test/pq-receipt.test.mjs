// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// A post-quantum (ohana-receipt/0.2, hybrid Ed25519 ‖ ML-DSA-65) receipt anchors EXACTLY like a classical one: the envelope is `ohatag/0.1 <type> sha256:<id>`,
// the id is the sha-256 of the canonical receipt without id and sig — so the upgrade changes nothing on the topic, and a judge compares the same 64 hex characters.
// The envelope is DATA here (nothing verified); the chain is verified by packages/reserve first (law L22): a 0.2 receipt is trusted only when BOTH halves verify.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { receiptAnchor, parseAnchor, buildAnchor, MAX_ANCHOR_BYTES } from '../src/envelope.mjs';
import { buildReceipt, verifyReceipt, RECEIPT_SPEC_02 } from '../../reserve/src/receipts.mjs';
import { canonicalize, generateOwnerKeys, pqAvailable, HYBRID_SIG_ALG } from '../../capsule-core/src/index.mjs';

const REF = 'AbCdEfGhIjKlMnOpQrStUv';
const fields = (seq, prev) => ({ type: seq === 1 ? 'rested' : 'drill', agent_ref: REF, seq, ts: `2026-12-21T08:00:0${seq}Z`, prev, capsule_id: 'c'.repeat(64), capsule_seq: seq, copies: [{ adapter: 'mem', ok: true, uri: 'mem:x', verified_sha256: 'd'.repeat(64) }] });

describe('hcs-anchor × post-quantum receipts', { skip: pqAvailable() ? false : 'this Node has no ML-DSA-65 / ML-KEM-768 (Node ≥ 24.7 on OpenSSL ≥ 3.5)' }, () => {
  const pq = generateOwnerKeys({ pq: true });
  const classical = generateOwnerKeys();

  test('a hybrid-signed receipt is ohana-receipt/0.2, its id is sha-256 of the canonical body, and the envelope is the same ohatag/0.1 line a classical receipt gets', () => {
    const r = buildReceipt(fields(1, null), { secretKey: pq.secretKey, signer: pq.publicKey });
    assert.equal(r.spec, RECEIPT_SPEC_02);
    assert.equal(r.sig_alg, HYBRID_SIG_ALG);
    assert.equal(r.sig.length, 4498);
    const { id, sig, ...body } = r;
    assert.equal(id, createHash('sha256').update(canonicalize(body)).digest('hex'));
    const line = receiptAnchor(r);
    assert.equal(line.toString('ascii'), `ohatag/0.1 rested sha256:${id}`);
    assert.ok(line.length <= MAX_ANCHOR_BYTES);
    assert.deepEqual(parseAnchor(line), { kind: 'rested', sha256: id });
    // the same shape as a classical receipt's envelope — the topic cannot tell the formats apart, and need not
    const c = buildReceipt(fields(1, null), { secretKey: classical.secretKey, signer: classical.publicKey });
    assert.equal(receiptAnchor(c).length, line.length);
    assert.equal(buildAnchor(id, 'rested').toString('ascii'), line.toString('ascii'));
  });

  test('the Reserve verifies it only with BOTH halves (law L26): a flipped ML-DSA half or a flipped Ed25519 half is bad_signature, yet the anchored id is untouched', () => {
    const r = buildReceipt(fields(1, null), { secretKey: pq.secretKey, signer: pq.publicKey });
    assert.deepEqual(verifyReceipt(r, { ownerPub: pq.publicKey }), { ok: true, trusted: true, sig_alg: HYBRID_SIG_ALG, errors: [] });
    const raw = Buffer.from(r.sig, 'base64url');
    for (const [off, half] of [[3, 'ed25519'], [64 + 100, 'ml-dsa-65']]) {
      const bad = Buffer.from(raw); bad[off] ^= 1;
      const v = verifyReceipt({ ...r, sig: bad.toString('base64url') }, { ownerPub: pq.publicKey });
      assert.equal(v.ok, false, half);
      assert.deepEqual(v.errors.map((e) => e.code), ['bad_signature'], half);
      assert.match(v.errors[0].message, half === 'ed25519' ? /ed25519 FAILED, ml-dsa-65 ok/ : /ed25519 ok, ml-dsa-65 FAILED/);
      assert.equal(receiptAnchor({ ...r, sig: bad.toString('base64url') }).toString('ascii'), receiptAnchor(r).toString('ascii'), 'the envelope never depends on the signature');
    }
  });

  test('a classical receipt is still verified and anchored (legacy, said so) — and a chain may step from 0.1 to 0.2, never back', () => {
    const c = buildReceipt(fields(1, null), { secretKey: classical.secretKey, signer: classical.publicKey });
    assert.deepEqual(verifyReceipt(c, { ownerPub: classical.publicKey }), { ok: true, trusted: true, sig_alg: 'ed25519', errors: [] });
    assert.deepEqual(parseAnchor(receiptAnchor(c)), { kind: 'rested', sha256: c.id });
    // an owner who upgraded: the hybrid bundle whose Ed25519 half IS the old key anchors the old receipt as legacy
    const bundle = { ed25519_pub: classical.publicKey, mldsa65_pub: pq.keys.mldsa65_pub };
    const v = verifyReceipt(c, { ownerPub: bundle });
    assert.equal(v.ok, true); assert.equal(v.legacy, true); assert.equal(v.sig_alg, 'ed25519');
  });
});
