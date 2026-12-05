// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// The door kit's doctor reads a door's published Reserve public view and refuses anything private. The anchor fields are public facts of a public topic: the doctor
// must accept them when well-formed and refuse them when they carry anything else. (The rule lives in packages/door-kit/src/kit/doctor.mjs; this twin lives with the hook that made it necessary.)
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { checkReservePublicView } from '../../door-kit/src/kit/doctor.mjs';

const view = (agent) => ({ spec: 'ohana-reserve/0.1', generated: '2026-12-05T01:00:00Z', agents: [{ name: 'Aria', emoji: '🌺', role: 'door steward', state: 'resting', last_restore_verified_at: null, lineage_root: 'shaka', faces: ['aria'], ...agent }] });
const ref = (over = {}) => ({ network: 'testnet', topic: '0.0.1234', sequence: 7, consensus_timestamp: '1733400000.000000001', receipt_id: '0123456789abcdef'.repeat(4), ...over });
const codes = (v) => checkReservePublicView(v).map((p) => p.code);

describe('the doctor and the anchor fields of the public view', () => {
  test('a view without the fields (a Reserve with no anchors adapter, or an older one) is fine', () => assert.deepEqual(codes(view({})), []));
  test('none / pending / anchored / failed with a well-formed anchor_ref pass', () => {
    assert.deepEqual(codes(view({ anchor: 'none', anchor_ref: null })), []);
    assert.deepEqual(codes(view({ anchor: 'pending', anchor_ref: ref({ sequence: null, consensus_timestamp: null }) })), []);
    assert.deepEqual(codes(view({ anchor: 'anchored', anchor_ref: ref() })), []);
    assert.deepEqual(codes(view({ anchor: 'anchored', anchor_ref: ref({ consensus_timestamp: null }) })), [], 'the mirror had not caught up: an honest null');
    assert.deepEqual(codes(view({ anchor: 'failed', anchor_ref: ref({ sequence: null, consensus_timestamp: null }) })), []);
  });
  test('anything else is refused: an unknown state, a ref for "none", an extra field (an error message, a path), a bad topic, a bad digest, a stranger network', () => {
    assert.ok(codes(view({ anchor: 'maybe', anchor_ref: null })).includes('shape'));
    assert.ok(codes(view({ anchor: 'none', anchor_ref: ref() })).includes('shape'));
    assert.ok(codes(view({ anchor: 'anchored', anchor_ref: null })).includes('shape'));
    assert.ok(codes(view({ anchor: 'failed', anchor_ref: ref({ error: 'mirror_unreachable' }) })).includes('private-field'));
    assert.ok(codes(view({ anchor: 'anchored', anchor_ref: ref({ operator_file: '/home/x/operator.env' }) })).includes('private-field'));
    assert.ok(codes(view({ anchor: 'anchored', anchor_ref: ref({ topic: 'topic-1234' }) })).includes('shape'));
    assert.ok(codes(view({ anchor: 'anchored', anchor_ref: ref({ receipt_id: 'ABC' }) })).includes('shape'));
    assert.ok(codes(view({ anchor: 'anchored', anchor_ref: ref({ network: 'devnet' }) })).includes('shape'));
    assert.ok(codes(view({ anchor: 'anchored', anchor_ref: ref({ sequence: 0 }) })).includes('shape'));
    assert.ok(codes(view({ anchor: 'anchored', anchor_ref: ref({ consensus_timestamp: 'yesterday' }) })).includes('shape'));
    assert.ok(codes(view({ anchor_ref: ref() })).includes('shape'), 'anchor_ref without anchor');
    assert.ok(codes(view({ anchor: 'anchored', anchor_ref: ref(), secret_thing: 'x' })).includes('private-field'), 'the other private fields are still refused');
  });
});
