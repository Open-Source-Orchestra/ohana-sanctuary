// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// Law L8 — consent before people: the five states, the transition table, canPublish, and what revocation keeps.
import test from 'node:test';
import assert from 'node:assert/strict';
import { CONSENT_STATES, TRANSITIONS, ConsentError, canTransition, canPublish, explainPublish, newEntry, transition, scrub, checkHistory, labelFor, LABELS, isPublicState, mayCarryMedia } from '../src/consent.mjs';

const AT = '2026-11-28T03:00:00.000Z';
const YES = { confirmedBy: 'Everyone in the room, on the recording', confirmedAt: '2026-11-27', line: 'Everyone said yes out loud.' };

test('the five states, in the order the standard names them', () => {
  assert.deepEqual([...CONSENT_STATES], ['private', 'notes_only', 'consent_confirmed_media_not_attached', 'published_with_consent', 'revoked']);
});

test('TRANSITION TABLE — all 25 pairs, written out (anything not listed is refused)', () => {
  const allowed = new Set([
    'private>notes_only', 'private>consent_confirmed_media_not_attached', 'private>published_with_consent', 'private>revoked',
    'notes_only>consent_confirmed_media_not_attached', 'notes_only>published_with_consent', 'notes_only>revoked',
    'consent_confirmed_media_not_attached>published_with_consent', 'consent_confirmed_media_not_attached>revoked',
    'published_with_consent>consent_confirmed_media_not_attached', 'published_with_consent>revoked'
  ]);
  let n = 0;
  for (const a of CONSENT_STATES) for (const b of CONSENT_STATES) { n++; assert.equal(canTransition(a, b), allowed.has(`${a}>${b}`), `${a} → ${b}`); assert.equal(TRANSITIONS[a].includes(b), allowed.has(`${a}>${b}`)); }
  assert.equal(n, 25);
  assert.equal(allowed.size, 11);
  assert.equal(canTransition('private', 'private'), false, 'a state does not transition to itself');
  for (const s of CONSENT_STATES) assert.equal(canTransition(s, 'private'), false, `nothing goes back to private (${s})`);
  assert.equal(canTransition('nonsense', 'revoked'), false); assert.equal(canTransition('private', 'nonsense'), false); assert.equal(canTransition(undefined, null), false);
});

test('REVOKED IS TERMINAL: a later yes is a new item, never a quiet un-revoke', () => {
  assert.deepEqual(TRANSITIONS.revoked, []);
  const e = transition(newEntry('x', { at: AT }), 'revoked', { at: AT, by: 'owner' });
  for (const s of CONSENT_STATES) assert.throws(() => transition(e, s, { at: AT, by: 'owner', confirmation: YES }), (err) => err instanceof ConsentError && /illegal|unknown/.test(err.code) || err.code === 'illegal_transition');
});

test('canPublish — only a complete yes on a published item', () => {
  const good = { state: 'published_with_consent', consent: { ...YES }, history: [{ state: 'private', at: AT }, { state: 'published_with_consent', at: AT }] };
  assert.equal(canPublish(good), true);
  assert.equal(canPublish({ state: 'published_with_consent', consent: { confirmedBy: 'A', confirmedAt: '2026-11-27T10:00:00Z' } }), true, 'history is optional');
  for (const state of CONSENT_STATES.filter((s) => s !== 'published_with_consent')) assert.equal(canPublish({ ...good, state, history: undefined }), false, state);
  assert.equal(canPublish({ ...good, consent: undefined }), false);
  assert.equal(canPublish({ ...good, consent: null }), false);
  assert.equal(canPublish({ ...good, consent: { confirmedBy: '', confirmedAt: '2026-11-27' } }), false, 'a named yes');
  assert.equal(canPublish({ ...good, consent: { confirmedBy: '   ', confirmedAt: '2026-11-27' } }), false);
  assert.equal(canPublish({ ...good, consent: { confirmedBy: 'A' } }), false, 'a dated yes');
  assert.equal(canPublish({ ...good, consent: { confirmedBy: 'A', confirmedAt: 'last tuesday' } }), false);
  assert.equal(canPublish({ ...good, history: [{ state: 'published_with_consent', at: AT }, { state: 'revoked', at: AT }] }), false, 'history that contains a revocation');
  assert.equal(canPublish({ ...good, history: [{ state: 'private', at: AT }] }), false, 'history that does not end in the current state');
  for (const junk of [null, undefined, 0, 'published_with_consent', [], () => 1, { state: { toString: () => 'published_with_consent' } }]) assert.equal(canPublish(junk), false);
  assert.equal(canPublish(new Proxy({}, { get() { throw new Error('boom'); } })), false, 'never throws');
  const why = explainPublish({ state: 'notes_only', consent: {} });
  assert.equal(why.ok, false); assert.ok(why.reasons.length >= 2);
});

test('only published_with_consent may carry media; `private` is never public', () => {
  for (const s of CONSENT_STATES) assert.equal(mayCarryMedia(s), s === 'published_with_consent');
  for (const s of CONSENT_STATES) assert.equal(isPublicState(s), s !== 'private');
  assert.equal(isPublicState('whatever'), false);
});

test('transitions record who and when, append to history, and never mutate the input', () => {
  const e0 = newEntry('welcome', { at: AT, by: 'owner' });
  assert.equal(e0.state, 'private'); assert.equal(e0.history.length, 1);
  const frozen = JSON.stringify(e0);
  const e1 = transition(e0, 'notes_only', { at: '2026-11-28T04:00:00Z', by: 'Aria', note: 'notes are public-safe' });
  assert.equal(JSON.stringify(e0), frozen, 'input untouched');
  assert.equal(e1.state, 'notes_only'); assert.deepEqual(e1.history.map((h) => h.state), ['private', 'notes_only']);
  assert.equal(e1.history[1].by, 'Aria'); assert.equal(e1.history[1].note, 'notes are public-safe');
  const e2 = transition(e1, 'published_with_consent', { at: '2026-11-28T05:00:00Z', confirmation: YES });
  assert.deepEqual(e2.consent, YES);
  assert.equal(canPublish(e2), true);
  assert.equal(checkHistory(e2).ok, true);
});

test('the yes must be on record before consent_confirmed or published (missing_confirmation)', () => {
  const e = newEntry('x', { at: AT });
  for (const to of ['consent_confirmed_media_not_attached', 'published_with_consent']) {
    assert.throws(() => transition(e, to, { at: AT }), (err) => err instanceof ConsentError && err.code === 'missing_confirmation');
    assert.throws(() => transition(e, to, { at: AT, confirmation: { confirmedBy: 'A' } }), (err) => err.code === 'missing_confirmation');
    assert.throws(() => transition(e, to, { at: AT, confirmation: { confirmedAt: '2026-11-27' } }), (err) => err.code === 'missing_confirmation');
    assert.throws(() => transition(e, to, { at: AT, confirmation: { confirmedBy: 'A', confirmedAt: 'nope' } }), (err) => err.code === 'missing_confirmation');
  }
  // a yes recorded earlier carries forward
  const c = transition(e, 'consent_confirmed_media_not_attached', { at: AT, confirmation: YES });
  assert.doesNotThrow(() => transition(c, 'published_with_consent', { at: AT }));
});

test('illegal moves and bad input are refused with a code', () => {
  const e = newEntry('x', { at: AT });
  assert.throws(() => transition(e, 'private', { at: AT }), (err) => err.code === 'illegal_transition');
  assert.throws(() => transition(e, 'banana', { at: AT }), (err) => err.code === 'unknown_state');
  assert.throws(() => transition(e, 'notes_only', {}), (err) => err.code === 'missing_time');
  assert.throws(() => transition(e, 'notes_only', { at: 'yesterday' }), (err) => err.code === 'missing_time');
  assert.throws(() => transition({ state: 'oops' }, 'notes_only', { at: AT }), (err) => err.code === 'unknown_state');
  assert.throws(() => newEntry('x', { state: 'banana', at: AT }), (err) => err.code === 'unknown_state');
});

test('REVOCATION KEEPS THE FACT, NOT THE YES OR THE MEDIA', () => {
  let e = newEntry('x', { at: AT });
  e = transition(e, 'published_with_consent', { at: AT, confirmation: YES });
  assert.throws(() => transition(e, 'revoked', { at: AT }), (err) => err.code === 'missing_by', 'a revocation records who asked');
  const r = transition(e, 'revoked', { at: '2026-11-29T00:00:00Z', by: 'a speaker', note: 'asked to be removed' });
  assert.equal(r.state, 'revoked');
  assert.deepEqual(r.consent, { revokedAt: '2026-11-29T00:00:00Z' }, 'the names and wording of the yes are gone');
  assert.equal(canPublish(r), false);
  assert.deepEqual(r.history.map((h) => h.state), ['private', 'published_with_consent', 'revoked']);
  assert.equal(JSON.stringify(r).includes('Everyone in the room'), false);
  const s = scrub(r);
  assert.deepEqual(s.history, [{ state: 'private', at: AT }, { state: 'published_with_consent', at: AT }, { state: 'revoked', at: '2026-11-29T00:00:00Z' }], 'scrub keeps states and times only');
  assert.throws(() => scrub(e), (err) => err.code === 'illegal_scrub');
  // a no before anything was public is also a fact worth keeping
  const early = transition(newEntry('y', { at: AT }), 'revoked', { at: AT, by: 'a guest' });
  assert.equal(early.state, 'revoked');
});

test('checkHistory catches a hand-edited ledger', () => {
  const good = transition(newEntry('x', { at: AT }), 'published_with_consent', { at: AT, confirmation: YES });
  assert.equal(checkHistory(good).ok, true);
  const skipped = { ...good, history: [{ state: 'private', at: AT }, { state: 'revoked', at: AT }, { state: 'published_with_consent', at: AT }] };
  assert.equal(checkHistory(skipped).ok, false, 'revoked → published');
  assert.equal(checkHistory({ ...good, history: [{ state: 'notes_only', at: AT }, { state: 'published_with_consent', at: AT }] }).ok, false, 'must begin with private');
  assert.equal(checkHistory({ ...good, state: 'notes_only' }).ok, false, 'state and history disagree');
  assert.equal(checkHistory({ ...good, consent: {} }).ok, false, 'published with no yes on record');
  assert.equal(checkHistory({ ...good, history: [{ state: 'private', at: AT }, { state: 'published_with_consent', at: '2026-11-27T00:00:00Z' }] }).ok, false, 'time goes back');
  assert.equal(checkHistory({ id: 'x', state: 'private', history: [] }).ok, false);
  assert.equal(checkHistory(null).ok, false);
});

test('honest labels: every state has words and a glyph, and none overclaims', () => {
  for (const s of CONSENT_STATES.filter((x) => x !== 'private')) { const l = labelFor(s); assert.ok(l.glyph && l.short && l.long, s); assert.ok(l.short.length < 48); }
  assert.equal(labelFor('banana').short, 'State unknown');
  assert.match(LABELS.published_with_consent.long, /consent of everyone/);
  assert.match(LABELS.revoked.long, /never the recording/);
});
