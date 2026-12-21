// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// The lifecycle state machine (spec §1): every pair of states is either allowed by the table or refused.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { STATES, TRANSITIONS, PUBLIC_LABEL, BEACON_WORD, canTransition } from '../src/states.mjs';
import { assertTransition } from '../src/states.mjs';

// the spec's diagram, edge by edge, plus the two documented additions (see docs/SPEC-NOTES.md)
const SPEC_EDGES = [
  ['active', 'preparing_rest'], ['preparing_rest', 'verifying'], ['verifying', 'resting'], ['verifying', 'active'], ['resting', 'waking'], ['waking', 'active'],
  ['resting', 'cold'], ['cold', 'waking'], ['resting', 'retired'], ['cold', 'retired'], ['quarantined', 'resting'], ['quarantined', 'active'],
  ...['active', 'preparing_rest', 'verifying', 'resting', 'waking', 'cold'].map((s) => [s, 'quarantined']),
];
const ADDITIONS = [['preparing_rest', 'active'], ['waking', 'resting'], ['waking', 'cold'], ['active', 'waking']];
// memory in thirds v0.2 (21 Dec 2026): forgetting by key destruction — resting|cold → forgetting (3-of-3 signed, cooling) → forgotten (terminal) | back to resting|cold (any holder cancels)
const FORGET_EDGES = [['resting', 'forgetting'], ['cold', 'forgetting'], ['forgetting', 'resting'], ['forgetting', 'cold'], ['forgetting', 'forgotten']];

test('the transition table is exactly the spec diagram plus the documented additions — nothing else is allowed', () => {
  const allowed = new Set([...SPEC_EDGES, ...ADDITIONS, ...FORGET_EDGES].map(([a, b]) => `${a}>${b}`));
  for (const from of STATES) for (const to of STATES) {
    assert.equal(canTransition(from, to), allowed.has(`${from}>${to}`), `${from} → ${to}`);
  }
});

test('an illegal transition throws illegal_transition; retired is terminal', () => {
  assert.throws(() => assertTransition('resting', 'active'), { code: 'illegal_transition' });
  assert.throws(() => assertTransition('active', 'resting'), { code: 'illegal_transition' });
  assert.throws(() => assertTransition('active', 'not-a-state'), { code: 'illegal_transition' });
  assert.deepEqual(TRANSITIONS.retired, []);
  for (const s of STATES) assert.equal(canTransition('retired', s), false);
  assert.deepEqual(TRANSITIONS.forgotten, [], 'forgotten is terminal too: no wake, no rest, no clear');
  for (const s of STATES) assert.equal(canTransition('forgotten', s), false);
  assert.equal(canTransition('retired', 'quarantined'), false);
});

test('a rest never skips the drill: active can only reach resting through preparing_rest and verifying', () => {
  assert.equal(canTransition('active', 'resting'), false);
  assert.equal(canTransition('preparing_rest', 'resting'), false);
  assert.equal(canTransition('waking', 'cold'), true); // the refusal path returns an agent to where it was
});

test('public labels are the honest words of the spec table', () => {
  assert.deepEqual({ ...PUBLIC_LABEL }, {
    active: 'awake', preparing_rest: 'going to rest', verifying: 'going to rest', resting: 'resting', waking: 'waking', cold: 'asleep (cold)', retired: 'retired', quarantined: 'paused for care',
    forgetting: 'being forgotten (cooling)', forgotten: 'forgotten',
  });
  for (const s of STATES) assert.ok(BEACON_WORD[s], `beacon word for ${s}`);
  assert.equal(BEACON_WORD.active, 'awake');
  assert.equal(BEACON_WORD.quarantined, 'paused');
});
