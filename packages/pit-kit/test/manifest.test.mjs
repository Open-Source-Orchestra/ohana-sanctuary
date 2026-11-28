// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// pit-manifest/0.2: the generated manifest is valid, and a pile of hostile or sloppy manifests is refused for the right reason.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { validateManifest, validateDoc, buildSampleSite, toYaml, SCHEMAS } from '../src/index.mjs';
import { mkTmp, cleanup } from './helpers/tmp.mjs';
after(cleanup);

let site, good;
before(async () => { site = await mkTmp('manifest'); await buildSampleSite(site); good = JSON.parse(await readFile(join(site, 'pit/pit.json'), 'utf8')); });
const clone = () => JSON.parse(JSON.stringify(good));
const refused = (m, re) => { const r = validateManifest(m); assert.equal(r.ok, false, 'should be refused'); assert.ok(r.errors.some((e) => re.test(`${e.path} ${e.message}`)), `expected /${re}/ in ${JSON.stringify(r.errors.slice(0, 4))}`); return r; };

test('the generated manifest is valid pit-manifest/0.2, and says what the sample really holds', () => {
  const r = validateManifest(good);
  assert.deepEqual(r.errors, []); assert.equal(r.ok, true); assert.equal(r.version, '0.2');
  assert.equal(good.spec, 'pit-manifest/0.2');
  assert.equal(good.consent.policy, 'consent-first');
  assert.equal(good.sessions.length, good.counts.sessions);
  assert.equal(good.counts.published, good.sessions.filter((s) => s.status === 'published_with_consent').length);
  assert.ok(good.films.length >= 3 && good.films.every((f) => good.sessions.some((s) => s.id === f.id)));
  assert.ok(Date.parse(good.generated) > 0); assert.match(good.generator, /^ohana-pit-kit\//);
});

test('numbers add up — derived by the generator, re-derived by the validator (law L17)', () => {
  const total = good.sessions.filter((s) => s.status === 'published_with_consent').reduce((a, s) => a + s.duration_seconds, 0);
  assert.equal(good.counts.seconds, total); assert.equal(good.counts.hours, Math.round(total / 360) / 10);
  const m = clone(); m.counts.sessions += 1; refused(m, /counts\.sessions is/);
  const m2 = clone(); m2.counts.seconds += 10; refused(m2, /counts\.seconds is/);
  const m3 = clone(); m3.counts.published = 99; refused(m3, /counts\.published/);
  const m4 = clone(); m4.counts.hours = 9; refused(m4, /counts\.hours/);
});

test('schema negatives: required fields, wrong spec, bad types and shapes', () => {
  for (const k of ['spec', 'pit', 'license', 'consent', 'source', 'counts', 'sessions']) { const m = clone(); delete m[k]; assert.equal(validateManifest(m).ok, false, `missing ${k}`); }
  const wrong = clone(); wrong.spec = 'pit-manifest/0.3'; assert.equal(validateManifest(wrong).ok, false);
  const m1 = clone(); m1.pit.slug = 'Bad Slug'; refused(m1, /slug/);
  const m2 = clone(); m2.pit.url = 'https://example.org'; refused(m2, /url/); // trailing slash required
  const m3 = clone(); m3.consent.policy = 'maybe'; refused(m3, /policy/);
  const m4 = clone(); m4.consent.contact = 'not-an-email'; refused(m4, /contact/);
  const m5 = clone(); m5.sessions[0].id = 'Has Spaces'; refused(m5, /sessions\/0\/id/);
  const m6 = clone(); m6.sessions[0].duration = '1:2:3'; refused(m6, /duration/);
  const m7 = clone(); m7.films[0].surprise = true; refused(m7, /unknown property/);
  const m8 = clone(); m8.generated = 'yesterday'; refused(m8, /generated/);
  assert.equal(validateManifest(null).ok, false); assert.equal(validateManifest([]).ok, false); assert.equal(validateManifest('x').ok, false);
});

test('PRIVATE NEVER APPEARS: a manifest cannot list a private item at all', () => {
  const m = clone(); m.sessions[2].status = 'private'; refused(m, /status/);
  const m2 = clone(); m2.films[0].status = 'private'; refused(m2, /status/);
  assert.deepEqual(SCHEMAS.manifest.$defs.state.enum, ['notes_only', 'consent_confirmed_media_not_attached', 'published_with_consent', 'revoked']);
});

test('NO MEDIA WITHOUT CONSENT: a pointer on any item that is not published_with_consent is refused', () => {
  for (const status of ['notes_only', 'consent_confirmed_media_not_attached', 'revoked']) {
    const m = clone(); const f = m.films.find((x) => x.status === 'published_with_consent'); f.status = status; refused(m, /no media pointers allowed/);
    const m2 = clone(); const s = m2.sessions.find((x) => x.status === 'published_with_consent'); s.status = status; refused(m2, /no media pointers allowed|revoked/);
  }
  const m = clone(); const f = m.films.find((x) => x.status === 'notes_only'); f.audio = 'https://example.org/secret.mp3'; refused(m, /no media pointers allowed/);
  const m2 = clone(); const s = m2.sessions.find((x) => x.status === 'consent_confirmed_media_not_attached'); s.transcript = 'https://example.org/t.json'; refused(m2, /no media pointers allowed/);
  const m3 = clone(); const t = m3.sessions.find((x) => x.status === 'revoked'); t.title = 'still named'; refused(m3, /revoked: the fact stays/);
  const m4 = clone(); const p = m4.films.find((x) => x.status === 'published_with_consent'); delete p.sha256; refused(m4, /no hash/);
  const m5 = clone(); const q = m5.films.find((x) => x.status === 'published_with_consent'); delete q.audio; delete q.video; refused(m5, /no video or audio pointer/);
});

test('hostile pointers are refused in every media field', () => {
  for (const evil of ['javascript:alert(1)', 'file:///etc/passwd', '../../etc/passwd', 'data:audio/wav;base64,AAAA', '//evil.example/x.mp3', 'ftp://example.org/x', 'http://evil.example/x.mp3']) {
    const m = clone(); const f = m.films.find((x) => x.status === 'published_with_consent'); f.audio = evil; refused(m, /audio/);
    const m2 = clone(); const s = m2.sessions.find((x) => x.status === 'published_with_consent'); s.media.audio = evil; refused(m2, /media\/audio/);
  }
  const m = clone(); m.films.find((x) => x.status === 'published_with_consent').mirror = 'http://example.org/not-https'; refused(m, /mirror/);
  const m2 = clone(); m2.hub = 'javascript:alert(1)'; refused(m2, /hub/);
});

test('duplicate ids and orphan films are refused', () => {
  const m = clone(); m.sessions.push({ ...m.sessions[0] }); m.counts.sessions += 1; refused(m, /duplicate session id/);
  const m2 = clone(); m2.films.push({ ...m2.films[0] }); refused(m2, /duplicate film id/);
  const m3 = clone(); m3.films.push({ id: 'ghost', status: 'notes_only' }); refused(m3, /has no session/);
});

test('V2 blocks are optional pointers and validated strictly when present (looked_back, errata, road, live, room)', () => {
  const m = clone();
  m.looked_back = [{ was: 'Two hangouts to look back together', dates: ['2026-11-12', '2026-11-13'], became: ['theater/?channel=welcome-tone'], retired: '2026-11-15' }];
  m.errata = [{ date: '2026-11-14', was: 'Event · 11–13 Oct 2027', now: 'Event · 12–14 Oct 2027', source: 'https://example.org/event' }];
  m.road = { next: { event: 'The next room', place: 'Somewhere', dates: '12–14 Oct 2027', source: 'https://example.org/event' }, join: 'https://example.org/join' };
  m.live = { manifest: 'https://example.org/live.json', widget: 'https://example.org/widget.js' };
  m.room = { url: 'https://example.org/room/', frames: 35, chapters: ['before', 'jams'], credit: 'photos by the organisers', takedown: 'mailto:a@example.invalid' };
  assert.deepEqual(validateManifest(m).errors, []);
  const b1 = clone(); b1.looked_back = [{ was: 'x', dates: ['not-a-date'], became: ['a'], retired: '2026-11-15' }]; refused(b1, /looked_back/);
  const b2 = clone(); b2.errata = [{ date: '2026-11-14', was: 'a' }]; refused(b2, /errata/);
  const b3 = clone(); b3.road = { next: { event: 'x', source: 'not a uri' } }; refused(b3, /road/);
  const b4 = clone(); b4.room = { url: 'https://example.org', frames: -1 }; refused(b4, /room/);
});

test('A V1 PIT IS STILL A PIT: a synthetic pit-manifest/0.1 passes the 0.1 shape check', () => {
  const v1 = { spec: 'pit-manifest/0.1', pit: { name: 'The Sample PIT', slug: 'sample', url: 'https://example.org/sample/' }, license: 'CC0-1.0', consent: { policy: 'consent-first', status: 'demo', contact: 'consent@example.invalid' }, source: [{ type: 'folder' }], counts: { sessions: 1, transcripts: 0, hours: 0.1 }, sessions: [{ id: 'abc', title: 'x', media: { audio: 'https://example.org/a.mp3' } }] };
  const r = validateManifest(v1); assert.equal(r.ok, true); assert.equal(r.version, '0.1');
  const bad = { ...v1 }; delete bad.consent; assert.equal(validateManifest(bad).ok, false);
  assert.equal(validateManifest({ ...v1, consent: { policy: 'whatever' } }).ok, false);
});

test('pit.yaml is the same content as pit.json (read back with an independent YAML parser)', async (t) => {
  const py = spawnSync('python3', ['-I', '-c', 'import yaml,json,sys; print(json.dumps(yaml.safe_load(open(sys.argv[1], encoding="utf-8").read())))', join(site, 'pit/pit.yaml')], { encoding: 'utf8' });
  if (py.status !== 0 || !py.stdout) return t.skip(`python3 + PyYAML not available (${(py.stderr || '').split('\n')[0]})`);
  assert.deepEqual(JSON.parse(py.stdout), good);
});

test('toYaml quotes what could be misread (dates, booleans, numbers, colons) and round-trips awkward strings', (t) => {
  const awkward = { a: '2026-11-28', b: 'true', c: '12', d: 'yes', e: 'x: y', f: '# hi', g: '', h: ' pad ', i: 'ʻohana — “quoted”', j: '- dash', k: [null, 1.5, false, [], {}, { z: [1, { y: 2 }] }], 'key with space': 'v' };
  const py = spawnSync('python3', ['-I', '-c', 'import yaml,json,sys; print(json.dumps(yaml.safe_load(sys.stdin.read())))'], { input: toYaml(awkward), encoding: 'utf8' });
  if (py.status !== 0) return t.skip('python3 + PyYAML not available');
  assert.deepEqual(JSON.parse(py.stdout), awkward);
  assert.throws(() => toYaml({ n: Infinity }), TypeError); assert.throws(() => toYaml({ f() {} }), TypeError);
});

test('the other generated documents validate against their schemas too', async () => {
  for (const [kind, file] of [['ledger', 'pit/consent-ledger.json'], ['catalog', 'pit/data/catalog.json'], ['scaffold', 'pit/scaffold.json'], ['channels', 'theater/data/channels.json'], ['radio', 'radio/radio.json']]) {
    const r = validateDoc(kind, JSON.parse(await readFile(join(site, file), 'utf8')));
    assert.deepEqual(r.errors, [], file);
  }
});

test('hand-edited documents are refused: a ledger or channel list that smuggles media or private items', async () => {
  const ledger = JSON.parse(await readFile(join(site, 'pit/consent-ledger.json'), 'utf8'));
  const l1 = JSON.parse(JSON.stringify(ledger)); l1.entries[0].state = 'private'; assert.equal(validateDoc('ledger', l1).ok, false, 'a private entry in the public ledger');
  const l2 = JSON.parse(JSON.stringify(ledger)); l2.entries[0].media = 'x.wav'; assert.equal(validateDoc('ledger', l2).ok, false, 'media in the ledger');
  const l3 = JSON.parse(JSON.stringify(ledger)); l3.entries[0].history[0].note = ''; assert.equal(validateDoc('ledger', l3).ok, false);
  const ch = JSON.parse(await readFile(join(site, 'theater/data/channels.json'), 'utf8'));
  const c1 = JSON.parse(JSON.stringify(ch)); c1.channels[2].consent.status = 'private'; assert.equal(validateDoc('channels', c1).ok, false, 'private channel');
  const c2 = JSON.parse(JSON.stringify(ch)); c2.channels[0].media.audio.url = 'javascript:alert(1)'; assert.equal(validateDoc('channels', c2).ok, false, 'hostile url');
  const c3 = JSON.parse(JSON.stringify(ch)); delete c3.channels[0].media.audio.sha256; assert.equal(validateDoc('channels', c3).ok, false, 'a file without a hash');
  const rd = JSON.parse(await readFile(join(site, 'radio/radio.json'), 'utf8'));
  const r1 = JSON.parse(JSON.stringify(rd)); r1.tracks[0].src = '../../secrets.wav'; assert.equal(validateDoc('radio', r1).ok, false);
  const r2 = JSON.parse(JSON.stringify(rd)); r2.live = { manifest: 'live.json', extra: 1 }; assert.equal(validateDoc('radio', r2).ok, false);
});
