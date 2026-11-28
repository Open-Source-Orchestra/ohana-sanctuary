// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// Law L8 end to end: a recording walks the consent table, and at every step the SERVED TREE tells exactly as much as consent allows.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile, stat, copyFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { initTheater, addChannel, addTrack, setChannelConsent, revokeChannel, setTrackConsent, updateChannel, discardDraft, listChannels, listTracks, checkPit, ConsentError, PitError, searchIndex, canPublish, loadState, scanFiles, walk, treeHash } from '../src/index.mjs';
import { emptySite, servedTexts, servedFiles, media, vtt, YES, NOW, later, wav } from './helpers/site.mjs';
import { cleanup } from './helpers/tmp.mjs';
after(cleanup);

const exists = (p) => stat(p).then(() => true, () => false);
const json = async (root, rel) => JSON.parse(await readFile(join(root, rel), 'utf8'));
const mentions = async (root, needle) => { const hits = []; for (const [rel, txt] of await servedTexts(root)) if (txt.includes(needle)) hits.push(rel); return hits; };

test('PRIVATE = NOTHING PUBLIC, NOT EVEN A TITLE: a private item lives only in the private store', async () => {
  const root = await emptySite();
  const src = join(root, '..', 'dinner-with-mom-2026.wav'); await writeFile(src, wav(2));
  const r = await addChannel(root, src, { id: 'dinner-xq7', title: 'Dinner with Zorblax the Elder', lede: 'He talks about his surgery.', consent: 'private', now: NOW });
  assert.equal(r.status, 'created'); assert.equal(r.state, 'private');
  for (const needle of ['Zorblax', 'dinner-xq7', 'surgery', 'dinner-with-mom-2026', src]) assert.deepEqual(await mentions(root, needle), [], `"${needle}" leaked into a served file`);
  assert.ok(!(await exists(join(root, 'theater/media/dinner-xq7.wav'))), 'no media copied for a private item');
  assert.deepEqual((await servedFiles(root)).filter((f) => /media\//.test(f)), []);
  const drafts = await json(root, '.pit-private/drafts.json');
  assert.equal(drafts.items.length, 1); assert.equal(drafts.items[0].title, 'Dinner with Zorblax the Elder'); assert.equal(drafts.items[0].source, src);
  assert.equal((await stat(join(root, '.pit-private/drafts.json'))).mode & 0o777, 0o600);
  assert.match(await readFile(join(root, '.gitignore'), 'utf8'), /ohana:pit-private:start[\s\S]*\.pit-private\/[\s\S]*ohana:pit-private:end/);
  const ledger = await json(root, 'pit/consent-ledger.json'); assert.deepEqual(ledger.entries, []);
  const ch = await json(root, 'theater/data/channels.json'); assert.deepEqual(ch.channels, []);
  assert.equal((await json(root, 'pit/pit.json')).sessions.length, 0);
  assert.deepEqual((await listChannels(root)).map((x) => [x.id, x.state, x.draft]), [['dinner-xq7', 'private', true]], 'the owner can still see it');
  assert.equal((await checkPit(root, { now: NOW })).ok, true);
  // idempotent: adding it again changes nothing; a different title under the same id is a conflict
  const again = await addChannel(root, src, { id: 'dinner-xq7', title: 'Dinner with Zorblax the Elder', lede: 'He talks about his surgery.', consent: 'private', now: later(5) });
  assert.equal(again.status, 'unchanged'); assert.equal(again.pending, false);
  await assert.rejects(addChannel(root, src, { id: 'dinner-xq7', title: 'Something else', consent: 'private', now: NOW }), (e) => e instanceof PitError && e.code === 'conflict');
});

test('THE WHOLE LADDER: private → notes_only → consent_confirmed → published → (unattach) → published → revoked', async () => {
  const root = await emptySite();
  const id = 'ladder-ab1';
  await addChannel(root, undefined, { id, title: 'Weekly call zq', consent: 'private', now: NOW });
  // 1 notes_only: the title becomes public-safe, still no media
  let r = await setChannelConsent(root, id, 'notes_only', { now: later(1), by: 'owner', lede: 'Themes: tuning, rest, borrowed capos.' });
  assert.equal(r.state, 'notes_only'); assert.equal(r.from, 'private');
  assert.deepEqual(await mentions(root, 'Weekly call zq'), ['pit/data/catalog.json', 'pit/data/search-index.json', 'pit/pit.json', 'pit/pit.yaml', 'theater/data/channels.json', 'theater/index.html'], 'the title is public-safe from notes_only upward — in the derived files, never in the ledger');
  assert.equal((await json(root, '.pit-private/drafts.json')).items.length, 0, 'the draft moved out of the private store');
  assert.deepEqual((await json(root, 'theater/data/channels.json')).channels[0].consent.status, 'notes_only');
  assert.equal('media' in (await json(root, 'theater/data/channels.json')).channels[0], false);
  // 2 consent confirmed: the yes is on record, still nothing to play
  r = await setChannelConsent(root, id, 'consent_confirmed_media_not_attached', { now: later(2), confirmation: YES });
  assert.equal(r.state, 'consent_confirmed_media_not_attached');
  const l1 = (await json(root, 'pit/consent-ledger.json')).entries[0]; assert.deepEqual(l1.consent, YES);
  // 3 published: now (and only now) the media is copied, hashed, and pointed to
  const file = { data: wav(3, 523), name: 'Weekly Call ZQ.WAV' };
  r = await setChannelConsent(root, id, 'published_with_consent', { now: later(3), media: file, captions: { data: vtt('We met and tuned.'), name: 'c.vtt' } });
  assert.equal(r.state, 'published_with_consent'); assert.ok(r.created.includes(`theater/media/${id}.wav`));
  const cat = (await json(root, 'pit/data/catalog.json')).items[0];
  assert.equal(cat.media.audio.url, `theater/media/${id}.wav`); assert.match(cat.media.audio.sha256, /^[0-9a-f]{64}$/); assert.equal(cat.media.audio.bytes, 24044); assert.equal(cat.durationSeconds, 3);
  assert.equal(cat.media.audio.type, 'audio/wav'); assert.equal(cat.media.captions, `theater/data/transcripts/${id}.vtt`);
  const ch = (await json(root, 'theater/data/channels.json')).channels[0]; assert.equal(ch.media.audio.url, `media/${id}.wav`, 'seen from inside the theater folder');
  assert.deepEqual((await searchIndexOf(root, 'tuned')).map((x) => x.type), ['cue'], 'the words spoken are searchable once published');
  assert.equal((await checkPit(root, { now: NOW })).ok, true);
  // 4 unattach: the yes still stands, the files go first, the pointers with them
  r = await setChannelConsent(root, id, 'consent_confirmed_media_not_attached', { now: later(4), note: 'moving hosts' });
  assert.deepEqual(r.removed.sort(), [`theater/data/transcripts/${id}.vtt`, `theater/media/${id}.wav`]);
  assert.ok(!(await exists(join(root, `theater/media/${id}.wav`))));
  assert.equal('media' in (await json(root, 'pit/data/catalog.json')).items[0], false);
  assert.deepEqual(await searchIndexOf(root, 'tuned'), [], 'the spoken words leave the index with the media');
  assert.equal((await searchIndexOf(root, 'Weekly call zq')).length, 1, 'the public-safe title stays findable');
  // 5 published again, then revoked
  await setChannelConsent(root, id, 'published_with_consent', { now: later(5), media: file });
  r = await revokeChannel(root, id, { by: 'a speaker', note: 'please remove', now: later(6) });
  assert.equal(r.state, 'revoked'); assert.ok(r.removed.includes(`theater/media/${id}.wav`));
  assert.ok(!(await exists(join(root, `theater/media/${id}.wav`))));
  assert.deepEqual(await json(root, 'pit/data/catalog.json').then((c) => c.items[0]), { id, number: 1, kind: 'audio', hall: 'main' }, 'the tombstone is bare');
  for (const needle of ['Weekly call zq', 'borrowed capos', 'Everyone in the room', 'Weekly Call ZQ']) assert.deepEqual(await mentions(root, needle), [], `"${needle}" must be gone from every served file after a takedown`);
  const led = (await json(root, 'pit/consent-ledger.json')).entries[0];
  assert.equal(led.state, 'revoked'); assert.deepEqual(led.consent, { revokedAt: later(6) }); assert.deepEqual(led.history.map((h) => h.state), ['private', 'notes_only', 'consent_confirmed_media_not_attached', 'published_with_consent', 'consent_confirmed_media_not_attached', 'published_with_consent', 'revoked']);
  const m = await json(root, 'pit/pit.json'); assert.deepEqual(m.sessions[0], { id, status: 'revoked', note: 'Taken down on request. The ledger keeps the fact of the takedown, never the recording.' });
  assert.equal((await checkPit(root, { now: NOW })).ok, true);
  // revoked is terminal — by every door
  await assert.rejects(setChannelConsent(root, id, 'published_with_consent', { now: later(7), confirmation: YES, media: file }), (e) => e instanceof ConsentError && e.code === 'illegal_transition');
  await assert.rejects(setChannelConsent(root, id, 'notes_only', { now: later(7) }), ConsentError);
  await assert.rejects(addChannel(root, file, { id, title: 'Weekly call zq', consent: 'published_with_consent', confirmation: YES, now: later(8) }), (e) => e.code === 'conflict');
  await assert.rejects(updateChannel(root, id, { title: 'new name' }, { now: later(8) }), (e) => e.code === 'illegal_update');
});
const searchIndexOf = async (root, q) => searchIndex(await json(root, 'pit/data/search-index.json'), q);

test('revocation can scrub the names out of the history on request', async () => {
  const root = await emptySite();
  await addChannel(root, media('a.wav'), { id: 'scrub-me', title: 'Scrub me', consent: 'published_with_consent', confirmation: YES, by: 'Alice the organiser', now: NOW });
  assert.deepEqual(await mentions(root, 'Alice the organiser'), ['pit/consent-ledger.json']);
  await revokeChannel(root, 'scrub-me', { by: 'Bob', scrub: true, now: later(1) });
  assert.deepEqual(await mentions(root, 'Alice the organiser'), []); assert.deepEqual(await mentions(root, 'Bob'), []);
  assert.deepEqual((await json(root, 'pit/consent-ledger.json')).entries[0].history.map((h) => Object.keys(h).sort()), [['at', 'state'], ['at', 'state'], ['at', 'state']]);
});

test('MEDIA ONLY WITH CONSENT: every other state refuses media, loudly, and writes nothing', async () => {
  const root = await emptySite(); const before = await treeHash(root);
  for (const consent of ['notes_only', 'consent_confirmed_media_not_attached']) {
    await assert.rejects(addChannel(root, media(), { id: 'nope', title: 'Nope', consent, confirmation: YES, now: NOW }), (e) => e instanceof ConsentError && e.code === 'media_not_allowed', consent);
  }
  await assert.rejects(addChannel(root, media(), { id: 'nope', title: 'Nope', consent: 'revoked', by: 'x', now: NOW }), (e) => e.code === 'media_not_allowed');
  await assert.rejects(addChannel(root, undefined, { id: 'nope', title: 'Nope', consent: 'private', captions: { data: vtt(), name: 'c.vtt' }, now: NOW }), (e) => e.code === 'media_not_allowed', 'sidecars of a private item');
  await assert.rejects(addChannel(root, media(), { id: 'nope', title: 'Nope', consent: 'published_with_consent', now: NOW }), (e) => e.code === 'missing_confirmation', 'a published item needs the yes on record');
  await assert.rejects(addChannel(root, media(), { id: 'nope', title: 'Nope', consent: 'published_with_consent', confirmation: { confirmedBy: 'A' }, now: NOW }), (e) => e.code === 'missing_confirmation');
  await assert.rejects(addChannel(root, undefined, { id: 'nope', title: 'Nope', consent: 'published_with_consent', confirmation: YES, now: NOW }), (e) => e instanceof PitError && /needs the media/.test(e.message));
  await assert.rejects(addChannel(root, media(), { id: 'nope', title: 'Nope', consent: 'banana', now: NOW }), (e) => e.code === 'unknown_state');
  await assert.rejects(setChannelConsent(root, 'ghost', 'notes_only', { now: NOW }), (e) => e.code === 'unknown_item');
  assert.equal(await treeHash(root), before, 'a refused request leaves not one byte behind');
});

test('hostile media is refused: lies about type, wrong kind, too big, not a file, remote without a hash', async () => {
  const root = await emptySite(); const before = await treeHash(root, { includeDot: true });
  let n = 0;
  const pub = (m, extra = {}) => addChannel(root, m, { id: `bad-${++n}`, title: 'Bad', consent: 'published_with_consent', confirmation: YES, now: NOW, ...extra });
  await assert.rejects(pub({ data: Buffer.from('<html>this is not audio</html>'), name: 'x.wav' }), (e) => e.code === 'media' && /does not look like a real/.test(e.message));
  await assert.rejects(pub({ data: wav(1), name: 'x.mp3' }), (e) => e.code === 'media', 'a wav pretending to be an mp3');
  await assert.rejects(pub({ data: wav(1), name: 'x.exe' }), (e) => e.code === 'media' && /not a supported/.test(e.message));
  await assert.rejects(pub({ data: wav(1), name: 'noext' }), (e) => e.code === 'media');
  await assert.rejects(pub({ data: wav(1), name: 'x.wav' }, { kind: 'video' }), (e) => e.code === 'media' && /is audio/.test(e.message));
  await assert.rejects(pub({ data: wav(3), name: 'x.wav' }, { maxBytes: 1000 }), (e) => e.code === 'media' && /above the size limit/.test(e.message));
  await assert.rejects(pub(join(root, 'theater')), (e) => e.code === 'media' && /not a regular file/.test(e.message));
  await assert.rejects(pub(join(root, 'does-not-exist.wav')), (e) => e.code === 'media');
  const remote = { url: 'https://media.example.org/a.mp3', type: 'audio/mpeg' };
  await assert.rejects(pub(remote), (e) => e.code === 'media' && /sha256/.test(e.message));
  await assert.rejects(pub({ ...remote, sha256: 'ab'.repeat(32), type: 'video/mp4' }), (e) => e.code === 'media' && /needs audio/.test(e.message));
  await assert.rejects(pub({ ...remote, sha256: 'ab'.repeat(32) }), (e) => e.code === 'usage' && /not one of this theater's media origins/.test(e.message), 'an origin nobody listed');
  await assert.rejects(pub({ ...remote, sha256: 'ab'.repeat(32), url: 'javascript:alert(1)' }), (e) => e.code === 'schema');
  await assert.rejects(pub({ ...remote, sha256: 'ab'.repeat(32), url: 'http://evil.example/a.mp3' }), (e) => e.code === 'schema');
  await assert.rejects(addChannel(root, media(), { id: '../escape', title: 'x', consent: 'private', now: NOW }), (e) => e.code === 'bad_id');
  await assert.rejects(addChannel(root, media(), { id: 'Upper', title: 'x', consent: 'private', now: NOW }), (e) => e.code === 'bad_id');
  await assert.rejects(addChannel(root, media(), { id: 'hall-x', title: 'x', hall: 'nowhere', consent: 'private', now: NOW }), (e) => /unknown hall/.test(e.message));
  assert.equal(await treeHash(root, { includeDot: true }), before, 'every refusal left not one byte behind');
  // the same id on the other surface is a conflict, never a silent second item
  await addChannel(root, media('d.wav'), { id: 'dupe', title: 'Dupe', consent: 'published_with_consent', confirmation: YES, now: NOW });
  await assert.rejects(addTrack(root, media('t.wav'), { id: 'dupe', title: 'Dupe', consent: 'published_with_consent', confirmation: YES, now: NOW }), (e) => e.code === 'conflict');
});

test('a pre-hosted recording is a pointer, not a payload: https + sha256, nothing copied', async () => {
  const root = await emptySite(); const h = 'cd'.repeat(32);
  const spec = { id: 'remote-one', title: 'Hosted elsewhere', consent: 'published_with_consent', confirmation: YES, now: NOW };
  const ptr = { url: 'https://media.example.org/a.mp3', sha256: h, type: 'audio/mpeg', bytes: 1234, mirror: 'https://archive.example.org/item/a' };
  await assert.rejects(addChannel(root, ptr, spec), (e) => e.code === 'usage', 'the origin must be listed first');
  await initTheater(root, { mediaOrigins: ['https://media.example.org'], now: NOW });
  const r = await addChannel(root, ptr, spec);
  assert.equal(r.status, 'created'); assert.deepEqual(r.created.filter((p) => p.includes('/media/')), []);
  const cat = (await json(root, 'pit/data/catalog.json')).items[0];
  assert.deepEqual(cat.media.audio, { url: 'https://media.example.org/a.mp3', type: 'audio/mpeg', bytes: 1234, sha256: h, mirror: 'https://archive.example.org/item/a' });
  const m = await json(root, 'pit/pit.json'); assert.equal(m.films[0].mirror, 'https://archive.example.org/item/a'); assert.equal(m.films[0].sha256, h);
  const page = await readFile(join(root, 'theater/index.html'), 'utf8'); assert.match(page, /media-src[^"]*https:\/\/media\.example\.org/, 'only after the owner listed the origin does the CSP allow it');
});

test('SIDECARS: captions must be WebVTT, word timing must be word timing, and neither may carry a secret or personal data', async () => {
  const root = await emptySite(); const base = { id: 'side', title: 'Side', consent: 'published_with_consent', confirmation: YES, now: NOW };
  const m = () => media('s.wav');
  await assert.rejects(addChannel(root, m(), { ...base, captions: { data: Buffer.from('just some text'), name: 'c.vtt' } }), (e) => /not WebVTT/.test(e.message));
  await assert.rejects(addChannel(root, m(), { ...base, transcript: { data: Buffer.from('{"words":"nope"}'), name: 'w.json' } }), (e) => /word-timing JSON/.test(e.message));
  await assert.rejects(addChannel(root, m(), { ...base, transcript: { data: Buffer.from('not json'), name: 'w.json' } }), (e) => /word-timing JSON/.test(e.message));
  const key = 'gh' + 'p_' + 'x'.repeat(36);
  await assert.rejects(addChannel(root, m(), { ...base, captions: { data: vtt(`call me ${key}`), name: 'c.vtt' } }), (e) => e.code === 'refused' && /secret/.test(e.message) && !e.message.includes(key));
  await assert.rejects(addChannel(root, m(), { ...base, captions: { data: vtt('write to someone.real' + '@' + 'private-mail.net'), name: 'c.vtt' } }), (e) => e.code === 'refused' && /personal data/.test(e.message));
  await assert.rejects(addChannel(root, m(), { ...base, captions: { data: vtt('ring +66 81 234 5678'), name: 'c.vtt' } }), (e) => e.code === 'refused');
  const ok = await addChannel(root, m(), { ...base, captions: { data: vtt('write to someone.real' + '@' + 'private-mail.net'), name: 'c.vtt' }, allowPii: true });
  assert.equal(ok.status, 'created', 'allowPii is the owner’s explicit, informed choice');
  await assert.rejects(addChannel(root, m(), { ...base, id: 'side2', lyrics: 'x' }), (e) => /belong to a radio track/.test(e.message));
  await assert.rejects(addChannel(root, m(), { ...base, id: 'side3', poster: media('p.png') }), (e) => /video item/.test(e.message));
});

test('RADIO: the same ladder with tracks, lyrics and chords; a held track has no source anywhere', async () => {
  const root = await emptySite();
  await addTrack(root, media('song.wav', 3, 330), { id: 'song-1', title: 'Song one', artist: 'A. Player', credit: 'Words and music: A. Player', license: 'CC-BY-SA-4.0', consent: 'published_with_consent', confirmation: YES, lyrics: { data: Buffer.from('la la la\n'), name: 'l.txt' }, chords: { data: Buffer.from('C G Am F\n'), name: 'c.txt' }, now: NOW });
  await addTrack(root, undefined, { id: 'song-2', title: 'Song two', consent: 'consent_confirmed_media_not_attached', confirmation: YES, now: later(1) });
  await addTrack(root, undefined, { id: 'song-3', title: 'Song three', consent: 'private', now: later(2) });
  const radio = await json(root, 'radio/radio.json');
  assert.deepEqual(radio.tracks.map((t) => [t.id, t.number, !!t.src, t.consent.status]), [['song-1', 1, true, 'published_with_consent'], ['song-2', 2, false, 'consent_confirmed_media_not_attached']]);
  assert.equal(radio.tracks[0].src, 'media/song-1.wav'); assert.equal(radio.tracks[0].lyrics, 'media/song-1.lyrics.txt'); assert.equal(radio.tracks[0].chords, 'media/song-1.chords.txt');
  assert.deepEqual(await mentions(root, 'Song three'), [], 'private');
  assert.deepEqual((await listTracks(root)).map((t) => [t.id, t.state]), [['song-1', 'published_with_consent'], ['song-2', 'consent_confirmed_media_not_attached'], ['song-3', 'private']]);
  await assert.rejects(addTrack(root, media('s.wav'), { id: 'song-4', title: 'x', consent: 'published_with_consent', confirmation: YES, lyrics: { data: Buffer.from('my pass' + 'word = ' + 'a'.repeat(30)), name: 'l.txt' }, now: NOW }), (e) => e.code === 'refused');
  await assert.rejects(addTrack(root, media('s.wav'), { id: 'song-5', title: 'x', kind: 'audio', consent: 'private', now: NOW }), (e) => /a radio item is a track/.test(e.message));
  await assert.rejects(addChannel(root, media('s.wav'), { id: 'song-6', title: 'x', kind: 'track', consent: 'private', now: NOW }), (e) => /use addTrack/.test(e.message));
  await revokeChannel(root, 'song-1', { by: 'A. Player', now: later(3) }).catch(() => {}); // the theater wrapper works on any id
  assert.ok(!(await exists(join(root, 'radio/media/song-1.wav'))) && !(await exists(join(root, 'radio/media/song-1.lyrics.txt'))));
  assert.equal((await checkPit(root, { now: NOW })).ok, true);
  await setTrackConsent(root, 'song-3', 'notes_only', { now: later(4) });
});

test('A PRIVATE DRAFT THAT WAS PUBLISHED DIRECTLY uses the file it remembered; discarding a draft leaves nothing', async () => {
  const root = await emptySite(); const src = join(root, '..', 'remembered.wav'); await writeFile(src, wav(2, 600));
  await addChannel(root, src, { id: 'direct', title: 'Direct', consent: 'private', now: NOW });
  const r = await setChannelConsent(root, 'direct', 'published_with_consent', { now: later(1), confirmation: YES });
  assert.equal(r.status, 'updated'); assert.ok(r.created.includes('theater/media/direct.wav'));
  assert.equal((await json(root, 'pit/data/catalog.json')).items[0].durationSeconds, 2, 'the length comes from the WAV header of the file on disk (read from its first bytes, never loaded whole)');
  await addChannel(root, undefined, { id: 'tmp-draft', title: 'Temporary thought', consent: 'private', now: later(2) });
  const d = await discardDraft(root, 'tmp-draft', { now: later(3) }); assert.equal(d.status, 'removed');
  assert.deepEqual(await mentions(root, 'Temporary thought'), []); assert.deepEqual((await json(root, '.pit-private/drafts.json')).items, []);
  await assert.rejects(discardDraft(root, 'direct', { now: NOW }), (e) => e.code === 'unknown_item', 'only private drafts can be discarded; a public item is revoked, never deleted');
});

test('updateChannel fixes a typo in public text and nothing else', async () => {
  const root = await emptySite();
  await addChannel(root, undefined, { id: 'typo', title: 'Welcom to the pit', consent: 'notes_only', now: NOW });
  await updateChannel(root, 'typo', { title: 'Welcome to the pit' }, { now: later(1) });
  assert.equal((await json(root, 'pit/data/catalog.json')).items[0].title, 'Welcome to the pit');
  await assert.rejects(updateChannel(root, 'typo', { media: {} }, { now: later(2) }), (e) => /can change/.test(e.message));
  await assert.rejects(updateChannel(root, 'typo', { hall: 'nowhere' }, { now: later(2) }), (e) => /unknown hall/.test(e.message));
  assert.equal((await checkPit(root, { now: NOW })).ok, true);
});

test('MUTATION CHECKS — plant each leak by hand and watch the check name it', async () => {
  const root = await emptySite();
  await addChannel(root, media('a.wav'), { id: 'live-one', title: 'Live one', consent: 'published_with_consent', confirmation: YES, now: NOW });
  await addChannel(root, undefined, { id: 'quiet-one', title: 'Quiet one', consent: 'notes_only', now: later(1) });
  await addChannel(root, undefined, { id: 'secret-one', title: 'Mysterious private title', consent: 'private', now: later(2) });
  assert.equal((await checkPit(root, { now: NOW })).ok, true, 'clean baseline');
  const codes = async () => [...new Set((await checkPit(root, { now: NOW })).errors.map((e) => e.code))].sort();
  const snapshot = async (rel) => readFile(join(root, rel));
  const put = (rel, data) => writeFile(join(root, rel), data);

  // 1 an orphan media file in the served folder (a recording copied there by hand, before consent)
  await copyFile(join(root, 'theater/media/live-one.wav'), join(root, 'theater/media/quiet-one.wav'));
  assert.deepEqual(await codes(), ['orphan_media']); assert.match((await checkPit(root, { now: NOW })).errors[0].message, /"quiet-one" is notes_only/);
  await rm(join(root, 'theater/media/quiet-one.wav'));
  // 2 the media changed after consent
  const good = await snapshot('theater/media/live-one.wav'); await put('theater/media/live-one.wav', Buffer.concat([good, Buffer.from([1])]));
  assert.deepEqual(await codes(), ['media_hash_mismatch']); await put('theater/media/live-one.wav', good);
  // 3 the media vanished
  await rm(join(root, 'theater/media/live-one.wav'));
  assert.ok((await codes()).includes('media_missing')); await put('theater/media/live-one.wav', good);
  // 4 a private title written into a served file
  const pj = await snapshot('pit/pit.json'); await put('theater/NOTES.txt', 'remember: Mysterious private title is the one we must not publish');
  assert.ok((await codes()).includes('private_leak')); await rm(join(root, 'theater/NOTES.txt'));
  // 5 a media pointer for an item that is not published
  const cat = JSON.parse(await readFile(join(root, 'pit/data/catalog.json'), 'utf8')); const q = cat.items.find((i) => i.id === 'quiet-one'); q.media = { audio: { url: 'theater/media/quiet-one.wav', type: 'audio/wav', sha256: 'ab'.repeat(32) } };
  const catOrig = await snapshot('pit/data/catalog.json'); await put('pit/data/catalog.json', JSON.stringify(cat, null, 2) + '\n');
  assert.ok((await codes()).includes('media_without_consent')); await put('pit/data/catalog.json', catOrig);
  // 6 a derived file edited by hand
  await put('pit/pit.json', pj.toString().replace('Live one', 'Hand edited')); assert.ok((await codes()).includes('drift')); await put('pit/pit.json', pj);
  // 7 a marker block deleted from a page
  const page = await snapshot('theater/index.html'); await put('theater/index.html', page.toString().replace('<!-- ohana:theater-data:start v0.1 -->', ''));
  assert.ok((await codes()).includes('markers')); await put('theater/index.html', page);
  // 8 the ledger edited to skip a step
  const led = JSON.parse(await readFile(join(root, 'pit/consent-ledger.json'), 'utf8')); led.entries[0].history = [led.entries[0].history[1]]; const ledOrig = await snapshot('pit/consent-ledger.json');
  await put('pit/consent-ledger.json', JSON.stringify(led, null, 2) + '\n'); assert.ok((await codes()).includes('ledger_history')); await put('pit/consent-ledger.json', ledOrig);
  // 9 a secret lookalike and a personal address pasted into a served page
  await put('theater/about.txt', 'key: ' + 'gh' + 'p_' + 'y'.repeat(36) + ' and someone.real' + '@' + 'private-mail.net'); const c9 = await codes(); assert.ok(c9.includes('secret_lookalike') && c9.includes('pii_lookalike'));
  await rm(join(root, 'theater/about.txt'));
  // 10 a stale hangout on the door's own page
  await put('index.html', '<section><p>Join us <time datetime="2026-11-12T17:00:00Z">12 November</time> — we will play.</p></section>'); assert.ok((await codes()).includes('time_honest'));
  assert.equal((await checkPit(root, { now: NOW, timeHonest: false })).ok, true, 'and it can be switched off for a pit without a door page');
  await rm(join(root, 'index.html'));
  assert.deepEqual(await codes(), [], 'everything restored: green again');
});

test('canPublish agrees with what the generator wrote for every item of a mixed pit', async () => {
  const root = await emptySite();
  await addChannel(root, media('a.wav'), { id: 'a-pub', title: 'A', consent: 'published_with_consent', confirmation: YES, now: NOW });
  await addChannel(root, undefined, { id: 'b-notes', title: 'B', consent: 'notes_only', now: NOW });
  await addChannel(root, undefined, { id: 'c-conf', title: 'C', consent: 'consent_confirmed_media_not_attached', confirmation: YES, now: NOW });
  await addChannel(root, undefined, { id: 'd-rev', title: 'D', consent: 'revoked', by: 'owner', now: NOW });
  const st = await loadState(root);
  const ch = await json(root, 'theater/data/channels.json');
  for (const c of ch.channels) { const e = st.ledger.entries.find((x) => x.id === c.id); assert.equal('media' in c, canPublish(e), c.id); }
  assert.deepEqual(ch.channels.map((c) => 'media' in c), [true, false, false, false]);
  const files = await scanFiles(root, (await walk(root)).filter((r) => /\.(json|html|yaml)$/.test(r) && !r.startsWith('theater/js')), { allowEmails: ['takedown@example.invalid'] });
  assert.deepEqual(files, [], 'no secret or personal-data lookalikes in anything generated');
});
