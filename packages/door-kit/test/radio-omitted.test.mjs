// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// INTEGRATION-ISSUES I-7 — found by the keystone end-to-end test: a track published WITH a recorded yes but without a licence was left out of the frame's 📻 piece (correctly: the dataset names only what
// the radio page itself would play) and `ohana radio add` then said "piece "radio" not emitted: no consented tracks yet" — false, and it sends the owner looking for the wrong thing. The note names the real reason now.
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildKit } from '../src/kit/index.mjs';

const cfg = { spec: 'ohana-door/0.1', site: { name: 'D', origin: 'https://d.example' }, owner: { name: 'O' } };
const YES = { status: 'published_with_consent', confirmedBy: 'Everyone on the recording', confirmedAt: '2026-11-27' };
const page = '<!doctype html><html><body></body></html>';
const kit = (tracks) => buildKit(cfg, { level: 1, existing: new Map([['radio/index.html', page], ['radio/radio.json', JSON.stringify({ schema: 'ohana-radio/0.1', name: 'Radio', mediaOrigins: [], tracks })]]) });
const radioNote = (b) => b.notes.find((n) => /radio/.test(n) && /not emitted/.test(n)) || '';
const piece = (b) => JSON.parse(b.files.get('frames/doors/d.example.json')).slots['bottom-right'].find((x) => x.kind === 'radio');
const t = (over = {}) => ({ id: 'song', title: 'Song', artist: 'O', license: 'CC-BY-SA-4.0', src: 'media/song.wav', consent: { ...YES }, ...over });

test('I-7 · a track with a yes but no licence is left out AND the note says so (and how to fix it)', () => {
  const b = kit([t({ license: undefined })]);
  assert.equal(piece(b), undefined, 'not published without a licence');
  const n = radioNote(b);
  assert.match(n, /1 track\(s\) with a recorded yes are left out/);
  assert.match(n, /no licence/);
  assert.match(n, /--license <SPDX>/);
  assert.ok(!/no consented tracks yet/.test(n), 'it is not "no consented tracks yet": there IS one');
});

test('I-7 · every reason is named, once each: no artist or credit, no title or source, a source that is nowhere the page would play from', () => {
  const b = kit([t({ id: 'a', artist: undefined }), t({ id: 'b', title: '' }), t({ id: 'c', src: 'https://cdn.elsewhere.example/x.mp3' }), t({ id: 'd', artist: undefined })]);
  const n = radioNote(b);
  assert.match(n, /4 track\(s\) with a recorded yes are left out/);
  for (const why of ['no artist or credit', 'no title or source', 'neither in the radio folder nor on a declared media origin']) assert.equal(n.split(why).length - 1, 1, why);
});

test('I-7 · the old sentence stays where it is true: no tracks at all, or only tracks without a recorded yes', () => {
  assert.match(radioNote(kit([])), /no consented tracks yet/);
  assert.match(radioNote(kit([t({ consent: { status: 'published_with_consent' } }), t({ id: 'x', consent: { ...YES, status: 'revoked' } })])), /no consented tracks yet/);
});

test('I-7 · a complete track is published and there is nothing to say', () => {
  const b = kit([t()]);
  assert.equal(piece(b).tracks.length, 1);
  assert.equal(radioNote(b), '');
});
