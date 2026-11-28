// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// DOOR-3 (PAʻA review, law L8 — the second lock): the frame's radio piece plays every track the DATASET hands it and checks nothing of its
// own, so the dataset may only ever name a track the radio PAGE itself would play: a yes with a name and a real date, a clean id, a source
// that is this door's own or an https origin the owner listed — and, when the pit's consent ledger is in the project, the same yes on the
// ledger. deriveFacts is pure (no clock, no URL object), so its rule is written in plain strings; this file holds it to a strict SUBSET of
// templates/radio/js/guard.js on a hostile corpus, and to everything pit-kit itself writes.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, lstatSync } from 'node:fs';
import { join } from 'node:path';
import { deriveFacts } from '../src/kit/facts.mjs';
import { buildKit } from '../src/kit/build.mjs';
import { makeConfig } from '../src/kit/config.mjs';
import { starterSiteFiles } from '../src/kit/starter.mjs';
import { normalize, consentComplete } from '../../../templates/radio/js/guard.js';
import { tmp, REPO } from './helpers.mjs';

const ORIGIN = 'https://alex.example.org';
const PAGE = ORIGIN + '/radio/';
const config = makeConfig({ site: { name: 'Alex Door', origin: ORIGIN }, owner: { name: 'Alex' } });
const YES = { status: 'published_with_consent', confirmedBy: 'Everyone on the recording', confirmedAt: '2026-11-27', line: 'yes' };
const track = (over = {}) => ({ id: 'song-one', title: 'Song one', artist: 'Alex', license: 'CC-BY-SA-4.0', src: 'media/song-one.wav', consent: { ...YES }, ...over });
const site = (doc, { ledger, extra = [] } = {}) => new Map([...starterSiteFiles({ name: 'Alex Door' }), ['radio/index.html', '<!doctype html><html><body></body></html>'], ['radio/radio.json', typeof doc === 'string' ? doc : JSON.stringify(doc)], ...(ledger === undefined ? [] : [['pit/consent-ledger.json', typeof ledger === 'string' ? ledger : JSON.stringify(ledger)]]), ...extra]);
const doc = (tracks, over = {}) => ({ schema: 'ohana-radio/0.1', name: 'Radio', mediaOrigins: [], tracks, ...over });
const titles = (existing) => (deriveFacts(config, existing).radio?.tracks || []).map((t) => t.title);
const ledgerOf = (...entries) => ({ spec: 'pit-consent-ledger/0.2', pit: 'alex', entries });
const entry = (id, over = {}) => ({ id, state: 'published_with_consent', consent: { confirmedBy: YES.confirmedBy, confirmedAt: YES.confirmedAt, line: 'yes' }, history: [], ...over });

test('DOOR-3 · PAʻA’s repro: a track with no recorded yes, and one with a yes that has no real date, never reach the dataset (the radio piece of the frame is left out, in words)', () => {
  const cfg = { spec: 'ohana-door/0.1', site: { name: 'D', origin: 'https://d.example' }, owner: { name: 'O' } };
  const radioJson = { schema: 'ohana-radio/0.1', tracks: [
    { id: 'no-yes', title: 'Recorded at the party', artist: 'Someone', license: 'CC-BY-4.0', src: 'media/party.mp3', consent: { status: 'published_with_consent' } },
    { id: 'remote', title: 'Remote', artist: 'X', license: 'CC-BY-4.0', src: 'https://cdn.elsewhere.example/x.mp3', consent: { status: 'published_with_consent', confirmedBy: 'X', confirmedAt: 'not-a-date' } }] };
  const b = buildKit(cfg, { level: 1, existing: new Map([['radio/index.html', '<!doctype html><html><body></body></html>'], ['radio/radio.json', JSON.stringify(radioJson)]]) });
  const ds = JSON.parse(b.files.get('frames/doors/d.example.json'));
  const radio = ds.slots['bottom-right'].find((x) => x.kind === 'radio');
  assert.equal(radio, undefined, radio ? `${radio.tracks.length} track(s) without a recorded yes reached the public dataset` : '');
  assert.ok(b.notes.some((n) => /radio/.test(n) && /no consented tracks/.test(n)), 'the owner is told why: ' + JSON.stringify(b.notes));
  assert.equal(normalize(radioJson, { base: 'https://d.example/radio/' }).tracks.filter((t) => t.src).length, 0, 'and the page itself would play neither');
});

test('DOOR-3 · mixed: the honest track stays, every other kind of "published" is left out', () => {
  const t = (id, over) => track({ id, title: 'T ' + id, ...over });
  const existing = site(doc([
    t('honest'),
    t('no-yes', { consent: { status: 'published_with_consent' } }),
    t('no-name', { consent: { ...YES, confirmedBy: '   ' } }),
    t('no-date', { consent: { ...YES, confirmedAt: undefined } }),
    t('bad-date', { consent: { ...YES, confirmedAt: '2026-02-30' } }),
    t('month-13', { consent: { ...YES, confirmedAt: '2026-13-01' } }),
    t('held', { consent: { ...YES, status: 'consent_confirmed_media_not_attached' } }),
    t('revoked', { consent: { ...YES, status: 'revoked' } }),
    t('remote-unlisted', { src: 'https://cdn.elsewhere.example/x.mp3' }),
    t('scheme', { src: 'javascript:alert(1)' }),
    t('protocol-relative', { src: '//evil.example/x.mp3' }),
    t('Bad_ID'), t('honest'),
  ]));
  assert.deepEqual(titles(existing), ['T honest'], 'one honest track; the second "honest" id is a repeat and the page drops it too');
});

test('DOOR-3 · what pit-kit itself writes passes: the sample radio, a remote track on a listed origin, local media with a ledger — and a held track does not', async (t) => {
  const pitSrc = join(REPO, 'packages/pit-kit/src/index.mjs');
  if (!existsSync(pitSrc)) return t.skip('pit-kit is not built');
  const kit = await import(pitSrc);
  const dir = tmp(t, 'facts-consent-');
  await kit.initPit(dir, { name: 'Alex pit', slug: 'alex', url: ORIGIN + '/', contact: 'takedown@alex.example.org', now: '2026-11-28T00:00:00.000Z' });
  await kit.initRadio(dir, { sample: true, now: '2026-11-28T00:00:00.000Z', mediaOrigins: ['https://cdn.alex.example.org'] });
  await kit.addTrack(dir, { url: 'https://cdn.alex.example.org/live/remote-song.mp3', type: 'audio/mpeg', sha256: 'ab'.repeat(32), bytes: 1234 }, { id: 'remote-song', title: 'A remote song', artist: 'Alex', credit: 'Alex', license: 'CC-BY-SA-4.0', consent: 'published_with_consent', confirmation: { confirmedBy: 'Alex, the only voice', confirmedAt: '2026-11-28T09:30:00+07:00' }, now: '2026-11-28T00:00:00.000Z' });
  const files = new Map();
  const walk = (d, rel) => { for (const name of readdirSync(d).sort()) { const abs = join(d, name); const p = rel ? rel + '/' + name : name; if (lstatSync(abs).isDirectory()) walk(abs, p); else if (/\.(json|html|txt|md|css|js)$/.test(name)) files.set(p, readFileSync(abs, 'utf8')); } };
  walk(dir, '');
  assert.ok(files.has('radio/radio.json') && files.has('pit/consent-ledger.json'), 'a real project: radio.json and the ledger');
  const rj = JSON.parse(files.get('radio/radio.json'));
  const published = rj.tracks.filter((x) => x.consent.status === 'published_with_consent').map((x) => x.title);
  assert.ok(published.length === 3 && rj.tracks.length > 3, 'the project has three published tracks and a held one: ' + JSON.stringify(rj.tracks.map((x) => [x.id, x.consent.status])));
  const facts = deriveFacts(config, files);
  assert.deepEqual(facts.radio.tracks.map((x) => x.title).sort(), published.sort(), 'exactly the published tracks');
  assert.ok(facts.radio.tracks.some((x) => x.src === 'https://cdn.alex.example.org/live/remote-song.mp3'), 'the remote track on the listed origin');
  assert.ok(facts.radio.tracks.filter((x) => x.src.startsWith('/radio/media/')).length === 2, 'the two local tracks');
  // the page agrees on every one of them
  assert.equal(normalize(rj, { base: PAGE }).tracks.filter((x) => x.src).length, 3);
  // …and the ledger is what makes the difference when the record in radio.json is edited by hand
  const edited = JSON.parse(files.get('radio/radio.json')); Object.assign(edited.tracks.find((x) => x.id === 'held-demo'), { consent: { ...YES, line: 'forged' }, src: 'media/sunrise-tone.wav', license: 'CC-BY-SA-4.0', credit: 'forged' });
  files.set('radio/radio.json', JSON.stringify(edited));
  assert.ok(!deriveFacts(config, files).radio.tracks.some((x) => /waiting for its yes/.test(x.title)), 'a track forged to "published" in radio.json is not on the ledger, so it is not on the dataset');
  assert.equal(normalize(edited, { base: PAGE }).tracks.filter((x) => x.src).length >= 4, true, '(the page, which has no ledger, would have played it — the reason this lock exists)');
});

test('DOOR-3 · the ledger, when the project has one: the same yes must stand there (a stale or merged radio.json cannot publish what the ledger does not)', () => {
  const doc1 = doc([track()]);
  assert.deepEqual(titles(site(doc1)), ['Song one'], 'no ledger in the project: the record in radio.json stands alone, as it does on the page');
  assert.deepEqual(titles(site(doc1, { ledger: ledgerOf(entry('song-one')) })), ['Song one'], 'the ledger agrees');
  for (const [why, ledger] of [
    ['the ledger has no such id', ledgerOf(entry('another-song'))],
    ['the ledger says revoked', ledgerOf(entry('song-one', { state: 'revoked' }))],
    ['the ledger says held', ledgerOf(entry('song-one', { state: 'consent_confirmed_media_not_attached' }))],
    ['the ledger says private', ledgerOf(entry('song-one', { state: 'private' }))],
    ['another person said the yes', ledgerOf(entry('song-one', { consent: { confirmedBy: 'Somebody else', confirmedAt: YES.confirmedAt } }))],
    ['on another day', ledgerOf(entry('song-one', { consent: { confirmedBy: YES.confirmedBy, confirmedAt: '2026-11-01' } }))],
    ['the entry has no consent', ledgerOf({ id: 'song-one', state: 'published_with_consent' })],
    ['the ledger has no entries', { spec: 'pit-consent-ledger/0.2', entries: [] }],
    ['the ledger is not a ledger', { hello: 'world' }],
    ['the ledger is not JSON', 'this is not json {'],
    ['the ledger is empty', ''],
  ]) assert.deepEqual(titles(site(doc1, { ledger })), [], why);
  // two tracks, one corroborated
  assert.deepEqual(titles(site(doc([track(), track({ id: 'song-two', title: 'Song two' })]), { ledger: ledgerOf(entry('song-two')) })), ['Song two']);
  // the first of two entries with one id is the one that counts (a ledger lists an id once; a merged one might list it twice)
  assert.deepEqual(titles(site(doc1, { ledger: ledgerOf(entry('song-one', { state: 'revoked' }), entry('song-one')) })), []);
});

test('DOOR-3 · a repeated id, an id the page would refuse, a missing title or licence: left out (the first holder of an id keeps it even when it was left out)', () => {
  assert.deepEqual(titles(site(doc([track({ consent: { status: 'published_with_consent' } }), track({ title: 'Second owner of the id' })]))), [], 'the page drops the repeat of an id even when the first was incomplete');
  for (const bad of ['', 'Has Capitals', 'a b', '-lead', 'trail-', 'x'.repeat(63), 5, null, undefined]) assert.deepEqual(titles(site(doc([track({ id: bad })]))), [], 'id ' + JSON.stringify(bad));
  assert.deepEqual(titles(site(doc([track({ title: '' })]))), []);
  assert.deepEqual(titles(site(doc([track({ license: '' })]))), []);
  assert.deepEqual(titles(site(doc([track({ artist: undefined, credit: undefined })]))), [], 'who made it is part of the dataset schema');
  assert.deepEqual(titles(site(doc([null, 'x', 5, [], track()]))), ['Song one'], 'junk entries are skipped, the honest one stays');
  assert.deepEqual(titles(site(doc([track({ consent: null }), track({ id: 'two', consent: 'published_with_consent' }), track({ id: 'three', consent: [YES] })]))), []);
});

// ── the rule is a strict SUBSET of what the page accepts ────────────────────────────────────────────────────────────
const NUL = String.fromCharCode(0), ESC = String.fromCharCode(27);
const CONSENTS = [
  YES, { ...YES, confirmedAt: '2026-11-27T10:00:00Z' }, { ...YES, confirmedAt: '2026-11-27T10:00:00.123+07:00' }, { ...YES, confirmedAt: '2026-11-27T10:00:00-23:59' },
  { ...YES, confirmedAt: '2024-02-29' }, { ...YES, confirmedAt: '2026-02-29' }, { ...YES, confirmedAt: '2026-04-31' }, { ...YES, confirmedAt: '2026-13-01' }, { ...YES, confirmedAt: '2026-00-10' },
  { ...YES, confirmedAt: '2026-11-27T24:00:00Z' }, { ...YES, confirmedAt: '2026-11-27T23:60:00Z' }, { ...YES, confirmedAt: '2026-11-27T23:59:60Z' }, { ...YES, confirmedAt: '2026-11-27T10:00:00+24:00' }, { ...YES, confirmedAt: '2026-11-27T10:00:00' },
  { ...YES, confirmedAt: '2026-11-27 ' }, { ...YES, confirmedAt: ' 2026-11-27' }, { ...YES, confirmedAt: 20261127 }, { ...YES, confirmedAt: null }, { ...YES, confirmedAt: 'yesterday' },
  { ...YES, confirmedBy: '' }, { ...YES, confirmedBy: '  \t' }, { ...YES, confirmedBy: 'x'.repeat(200) }, { ...YES, confirmedBy: 'x'.repeat(201) }, { ...YES, confirmedBy: ['A'] }, { ...YES, confirmedBy: 7 },
  { ...YES, status: 'consent_confirmed_media_not_attached' }, { ...YES, status: 'notes_only' }, { ...YES, status: 'private' }, { ...YES, status: 'revoked' }, { ...YES, status: 'Published_With_Consent' }, { status: 'published_with_consent' }, {},
];
const SRCS = [
  'media/a.wav', './media/a.wav', '../media/a.wav', 'media/a.wav?v=2#t=3', 'media/sub dir/a.wav', 'media/%20a.wav', '/media/a.wav', '/radio/media/a.wav', 'a.wav', '.', '..',
  '//evil.example/a.wav', '///evil.example/a.wav', '/\\evil.example/a.wav', '\\\\evil.example\\a.wav', 'media\\a.wav', 'javascript:alert(1)', 'JaVaScRiPt:alert(1)', 'data:audio/wav;base64,AAAA', 'blob:https://x/y', 'file:///etc/passwd', 'ftp://cdn.alex.example.org/a.wav',
  'http://cdn.alex.example.org/a.wav', 'http:a.wav', 'https:a.wav', 'https:/a.wav', 'c:/a.wav', 'a:b', 'media/a:b.wav',
  'https://cdn.alex.example.org/a.wav', 'https://cdn.alex.example.org', 'https://cdn.alex.example.org?x=1', 'https://cdn.alex.example.org#x', 'https://cdn.alex.example.org:8443/a.wav', 'https://cdn.alex.example.org:443/a.wav', 'https://cdn.alex.example.org:0443/a.wav', 'https://cdn.alex.example.org:99999/a.wav',
  'https://CDN.alex.example.org/a.wav', 'HTTPS://cdn.alex.example.org/a.wav', 'https://cdn.alex.example.org./a.wav', 'https://cdn.alex.example.org.evil.example/a.wav', 'https://evil.example/cdn.alex.example.org/a.wav', 'https://cdn.alex.example.org@evil.example/a.wav',
  'https://user@cdn.alex.example.org/a.wav', 'https://user:pw@cdn.alex.example.org/a.wav', 'https://cdn.alex.example.org\\@evil.example/a.wav', 'https://cdn.alex.example.org\\a.wav', 'https:///cdn.alex.example.org/a.wav', 'https://xn--p1ai.example/a.wav', 'https://xn--a.example/a.wav',
  'https://1.2.3.4/a.wav', 'https://01.2.3.4/a.wav', 'https://127.1/a.wav', 'https://[::1]/a.wav', 'https://localhost/a.wav', 'https://a..b/a.wav', 'https://-a.example/a.wav', 'https://a_b.example/a.wav', 'https://alex.example.org/radio/media/a.wav', 'https://alex.example.org:444/a.wav',
  ' media/a.wav', 'media/a.wav ', 'media/a\t.wav', 'media/a\n.wav', 'media/a' + NUL + '.wav', 'media/a' + ESC + '.wav', 'h\tttps://cdn.alex.example.org/a.wav', '', 'm'.repeat(2049), 'media/' + 'm'.repeat(2030) + '.wav', 'https://cdn.alex.example.org/' + 'm'.repeat(2030),
];
const ORIGIN_LISTS = [[], ['https://cdn.alex.example.org'], ['https://cdn.alex.example.org:8443', 'https://cdn.alex.example.org'], ['https://CDN.alex.example.org'], ['https://cdn.alex.example.org:443'], ['https://cdn.alex.example.org/'], ['http://cdn.alex.example.org'], ['https://1.2.3.4', 'https://xn--p1ai.example', 'https://alex.example.org', 'https://localhost'], [5, null, {}, 'https://cdn.alex.example.org']];

test('DOOR-3 · the dataset is a strict SUBSET of what the radio page plays: 2 000+ hostile combinations of consent × source × listed origins — none gets through that the page refuses, and the resolved address is the page’s', () => {
  let accepted = 0, total = 0; const acceptedSrcs = new Set();
  for (const origins of ORIGIN_LISTS) {
    const tracks = [];
    for (const c of CONSENTS) for (const s of SRCS) tracks.push(track({ id: 't' + tracks.length, title: 'T' + tracks.length, consent: c, src: s }));
    for (let at = 0; at < tracks.length; at += 40) { // the dataset carries at most 60 tracks, so 40 at a time keeps the cap out of the way
      const d = doc(tracks.slice(at, at + 40), { mediaOrigins: origins });
      const facts = deriveFacts(config, site(d)).radio.tracks;
      const page = new Map(normalize(d, { base: PAGE }).tracks.map((p) => [p.id, p]));
      const byTitle = new Map(d.tracks.map((x) => [x.title, x]));
      total += d.tracks.length;
      for (const f of facts) {
        const rec = byTitle.get(f.title); const p = page.get(rec.id);
        assert.ok(p && p.src, `the page refuses ${JSON.stringify(rec.src)} with ${JSON.stringify(rec.consent)} on ${JSON.stringify(origins)}, the dataset must too`);
        // the address is the page's own: an https source as written, a relative one resolved from the radio folder (a leading "/" has always meant "inside the radio folder" in the dataset)
        if (/^https:/.test(rec.src)) assert.equal(new URL(f.src).href, p.src, `the very address the page plays: ${rec.src}`);
        else if (!rec.src.startsWith('/')) assert.equal(new URL(f.src, ORIGIN).href, p.src, `a relative source resolves to the very address the page plays: ${rec.src}`);
        accepted++; acceptedSrcs.add(rec.src);
      }
    }
  }
  assert.ok(total >= 2000, `corpus size ${total}`);
  assert.ok(accepted >= 20 && acceptedSrcs.size >= 8, `the corpus is not vacuous: ${accepted} accepted, ${acceptedSrcs.size} distinct sources`);
  for (const must of ['media/a.wav', './media/a.wav', '../media/a.wav', 'media/a.wav?v=2#t=3', 'media/sub dir/a.wav'.replace(' ', '%20'), 'https://cdn.alex.example.org/a.wav', 'https://cdn.alex.example.org:8443/a.wav']) {
    const d = doc([track({ src: must })], { mediaOrigins: ['https://cdn.alex.example.org', 'https://cdn.alex.example.org:8443'] });
    assert.equal(deriveFacts(config, site(d)).radio.tracks.length, 1, 'a canonical source is kept: ' + must);
  }
});

test('DOOR-3 · the date of a yes: every real calendar day 1970–2100 passes, in all three shapes; every impossible one is refused — and never one the page refuses', () => {
  const pass = (at) => deriveFacts(config, site(doc([track({ consent: { ...YES, confirmedAt: at } })]))).radio.tracks.length === 1;
  let days = 0;
  for (let t = Date.UTC(1970, 0, 1); t <= Date.UTC(2100, 11, 31); t += 86400000) {
    const d = new Date(t).toISOString().slice(0, 10); days++;
    assert.ok(pass(d), d);
    if (days % 97 === 0) { assert.ok(pass(d + 'T08:15:30Z') && pass(d + 'T08:15:30.5+07:00') && pass(d + 'T23:59:59-11:30'), d + ' with a time'); }
  }
  assert.ok(days > 47000);
  const impossible = ['2026-02-29', '2025-02-29', '2100-02-29', '2026-04-31', '2026-06-31', '2026-09-31', '2026-11-31', '2026-01-32', '2026-00-01', '2026-13-01', '2026-01-00', '2026-1-1', '26-01-01', '2026-01-01T24:00:00Z', '2026-01-01T00:60:00Z', '2026-01-01T00:00:60Z', '2026-01-01T00:00:00+24:00', '2026-01-01T00:00:00+00:60', '2026-01-01T00:00:00', '2026-01-01T00:00Z', '2026-01-01 00:00:00Z', '', ' ', 'now', '2026-01-01Z'];
  for (const bad of impossible) assert.ok(!pass(bad), 'refused: ' + JSON.stringify(bad));
  for (const leap of ['2024-02-29', '2000-02-29', '2400-02-29']) assert.ok(pass(leap), leap);
  // the property: whatever passes here passes the page's own consentComplete
  for (const at of [...impossible, '2024-02-29', '2026-11-27', '2026-11-27T10:00:00Z', '0000-01-01', '9999-12-31', '2026-11-27T10:00:00.123456789Z', '2026-11-27T10:00:00+23:59']) {
    if (pass(at)) assert.equal(consentComplete({ ...YES, confirmedAt: at }), true, 'the page must accept ' + at);
  }
});

test('DOOR-3 · end to end: with a hostile radio.json the generated door dataset validates and carries only the honest track (the same file the doctor and the wizard read)', () => {
  const existing = site(doc([track(), track({ id: 'party', title: 'Party', consent: { status: 'published_with_consent' }, src: 'media/party.mp3' }), track({ id: 'evil', title: 'Evil', src: 'https://evil.example/x.mp3' })], { mediaOrigins: [] }));
  const b = buildKit(makeConfig({ site: { name: 'Alex Door', origin: ORIGIN }, owner: { name: 'Alex' } }), { level: 1, existing, today: '2026-11-28' });
  const ds = JSON.parse(b.files.get('frames/doors/alex.example.org.json'));
  const radio = ds.slots['bottom-right'].find((x) => x.kind === 'radio');
  assert.deepEqual(radio.tracks.map((x) => x.title), ['Song one']);
  assert.equal(radio.tracks[0].src, '/radio/media/song-one.wav');
});
