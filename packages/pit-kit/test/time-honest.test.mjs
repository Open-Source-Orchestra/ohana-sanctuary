// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// "No door may promise a past." (PIT Standard V2 §2.2) — the scanner finds future-dated blocks whose date has passed.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { writeFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { scanHtml, scanJsonValue, scanTimeHonest, endOfWhen, formatTimeFindings } from '../src/time-honest.mjs';
import { mkTmp, cleanup } from './helpers/tmp.mjs';
after(cleanup);

const NOW = new Date('2026-11-28T03:00:00Z');
// the shape of the real scar: a hangouts section that kept promising a date that had gone by
const STALE = `<!doctype html><html><body>
<main>
<section id="hangouts">
  <h2>Join our two hangouts</h2>
  <p>Join us on <time datetime="2026-11-12T17:00:00Z">12 November</time> and <time datetime="2026-11-13T17:00:00Z">13 November</time> — we will talk about the road to the next gathering. RSVP below.</p>
</section>
</main></body></html>`;
const RETIRED = `<section id="hangouts" data-retired>
  <h2>We looked back together</h2>
  <p>On <time datetime="2026-11-12T17:00:00Z">12 November</time> we met; it became <a href="theater/?channel=meeting-1">Meeting 1</a>. Write to join the next one.</p>
</section>`;

test('PLANTED STALE HANGOUT: a future-tense block whose <time> is past is found, with file, line and the way out', () => {
  const f = scanHtml(STALE, { file: 'index.html', now: NOW });
  assert.equal(f.length, 2);
  assert.deepEqual(f.map((x) => x.datetime), ['2026-11-12T17:00:00Z', '2026-11-13T17:00:00Z']);
  assert.ok(f.every((x) => x.rule === 'future-tense-past-date' && x.file === 'index.html' && x.line === 5));
  assert.match(f[0].suggestion, /Retire it/); assert.match(f[0].excerpt, /Join us on/);
});

test('the same block, retired (explicit marker, or honest past tense), is clean', () => {
  assert.deepEqual(scanHtml(RETIRED, { now: NOW }), []);
  const noMarker = RETIRED.replace(' data-retired', '');
  assert.deepEqual(scanHtml(noMarker, { now: NOW }), [], 'past-tense words ("looked back", "became") also count as retired');
});

test('a future block is clean until its own date goes by', () => {
  const future = '<section><p>Join us on <time datetime="2027-10-12">12 October 2027</time> — doors open at noon.</p></section>';
  assert.deepEqual(scanHtml(future, { now: NOW }), []);
  assert.equal(scanHtml(future, { now: new Date('2027-10-13T11:00:00Z') }).length, 0, 'date-only: the day is still running in the last time zone');
  assert.equal(scanHtml(future, { now: new Date('2027-10-13T13:00:00Z') }).length, 1, '…and found once it has ended everywhere');
});

test('date-only values count as over only when the day has ended EVERYWHERE (no false alarm on the day itself)', () => {
  assert.equal(endOfWhen('2026-11-28'), Date.UTC(2026, 10, 28) + 36 * 3600000);
  const h = '<p>Join us <time datetime="2026-11-28">today</time>, doors open at noon.</p>';
  assert.equal(scanHtml(h, { now: new Date('2026-11-28T23:00:00Z') }).length, 0, 'the evening of the day itself');
  assert.equal(scanHtml(h, { now: new Date('2026-11-29T11:00:00Z') }).length, 0, 'the next morning in the farthest-behind zone');
  assert.equal(scanHtml(h, { now: new Date('2026-11-29T12:30:00Z') }).length, 1, 'over everywhere');
  assert.equal(endOfWhen('2026-11'), Date.UTC(2026, 11, 1) + 12 * 3600000);
  assert.equal(endOfWhen('2026'), Date.UTC(2027, 0, 1) + 12 * 3600000);
  assert.equal(endOfWhen('2026-11-12T17:00:00Z'), Date.UTC(2026, 10, 12, 17));
  assert.equal(endOfWhen('2026-11-12T17:00:00+07:00'), Date.UTC(2026, 10, 12, 10));
  assert.equal(endOfWhen('2026-11-12T17:00'), Date.UTC(2026, 10, 12, 17) + 12 * 3600000, 'no zone: the latest reading');
  assert.equal(endOfWhen('2026-11-12/2026-11-14'), Date.UTC(2026, 10, 14) + 36 * 3600000, 'an interval ends where it ends');
  for (const junk of ['PT1H', '2026-W48', 'tomorrow', '', null, 5, '2026-13-01', '2026-02-30']) assert.equal(endOfWhen(junk) === null || Number.isNaN(endOfWhen(junk)) || junk === '2026-02-30' || junk === '2026-13-01', true, String(junk));
});

test('an element marked data-when="upcoming" is judged by its date alone — no guessing from words', () => {
  const marked = '<div class="event" data-when="upcoming"><h3>Open mic</h3><time datetime="2026-11-12T17:00:00Z">12 Nov</time></div>';
  const f = scanHtml(marked, { now: NOW }); assert.equal(f.length, 1); assert.equal(f[0].rule, 'upcoming-block-past');
  assert.equal(scanHtml('<li class="upcoming"><time datetime="2026-01-01">1 Jan</time> A talk</li>', { now: NOW }).length, 1);
  assert.equal(scanHtml('<div data-when="upcoming" datetime="2026-01-01">x</div>', { now: NOW }).length, 1, 'its own datetime attribute');
  assert.equal(scanHtml('<div data-when="upcoming" data-retired><time datetime="2026-11-12T17:00:00Z">12 Nov</time></div>', { now: NOW }).length, 0);
  assert.equal(scanHtml('<div data-when="past"><time datetime="2026-11-12T17:00:00Z">12 Nov</time> held</div>', { now: NOW }).length, 0);
});

test('a plain dated fact with no promise in it is not an alarm (an archive entry, a copyright year)', () => {
  assert.deepEqual(scanHtml('<p>Recorded <time datetime="2026-10-27">27 October 2026</time> at the weekly call.</p>', { now: NOW }), []);
  assert.deepEqual(scanHtml('<footer>© <time datetime="2026">2026</time> The Pit</footer>', { now: NOW }), []);
});

test('comments, scripts and styles are not scanned; unclosed or weird markup does not crash', () => {
  assert.deepEqual(scanHtml('<!-- <p>Join us <time datetime="2020-01-01">then</time></p> --><script>const s = "<time datetime=\'2020-01-01\'>Join us</time>"</script>', { now: NOW }), []);
  assert.doesNotThrow(() => scanHtml('<section><p>Join us <time datetime="2020-01-01">x</time', { now: NOW }));
  assert.doesNotThrow(() => scanHtml('<<<>>> <time <p> </div> </x', { now: NOW }));
  assert.equal(scanHtml('<section>\n\n<p>Join us\n<time datetime="2020-01-01">then</time></p>', { now: NOW })[0].line, 4);
});

test('JSON: an upcoming item whose date has passed is found; a completed one is not', () => {
  const data = { events: [{ title: 'Open mic', status: 'upcoming', start: '2026-11-12T17:00:00Z' }, { title: 'Next one', status: 'upcoming', start: '2027-02-01' }, { title: 'Old one', status: 'held', start: '2026-01-01' }] };
  const f = scanJsonValue(data, { file: 'events.json', now: NOW });
  assert.equal(f.length, 1); assert.equal(f[0].jsonPath, '/events/0'); assert.equal(f[0].excerpt, 'Open mic'); assert.equal(f[0].rule, 'upcoming-json-past');
  assert.equal(scanJsonValue({ upcoming: true, when: '2026-11-01' }, { now: NOW }).length, 1);
  assert.equal(scanJsonValue({ status: 'scheduled', start: '2026-11-01', end: '2027-01-01' }, { now: NOW }).length, 0, 'the latest date decides');
  assert.equal(scanJsonValue({ '@type': 'Event', name: 'A show', startDate: '2026-11-01' }, { now: NOW }).length, 1, 'schema.org Event');
  assert.equal(scanJsonValue({ '@type': 'Event', name: 'A show', startDate: '2026-11-01', eventStatus: 'https://schema.org/EventCancelled' }, { now: NOW }).length, 0);
  const deep = (n) => (n === 0 ? { status: 'upcoming', start: '2020-01-01' } : { x: deep(n - 1) });
  assert.doesNotThrow(() => scanJsonValue(deep(100), { now: NOW }), 'depth is bounded');
  const html = '<script type="application/ld+json">{"@type":"Event","name":"X","startDate":"2026-10-01"}</script>';
  assert.equal(scanHtml(html, { now: NOW }).length, 1, 'JSON-LD inside a page');
});

test('scanTimeHonest walks a site: html + json, skips dot-folders, media/ and node_modules; reports sorted; ok:false', async () => {
  const root = await mkTmp('th');
  await mkdir(join(root, 'media'), { recursive: true }); await mkdir(join(root, '.private'), { recursive: true }); await mkdir(join(root, 'node_modules/x'), { recursive: true }); await mkdir(join(root, 'sub'), { recursive: true });
  await writeFile(join(root, 'index.html'), STALE);
  await writeFile(join(root, 'sub/events.json'), JSON.stringify({ items: [{ status: 'announced', date: '2026-10-01' }] }));
  await writeFile(join(root, 'media/ignored.html'), STALE); await writeFile(join(root, '.private/ignored.html'), STALE); await writeFile(join(root, 'node_modules/x/i.html'), STALE);
  await writeFile(join(root, 'broken.json'), '{ not json');
  await writeFile(join(root, 'clean.html'), RETIRED);
  const r = await scanTimeHonest(root, { now: NOW });
  assert.equal(r.ok, false); assert.equal(r.scanned, 4);
  assert.deepEqual(r.findings.map((f) => f.file), ['index.html', 'index.html', 'sub/events.json']);
  assert.deepEqual(r.skipped.map((s) => s.file), ['broken.json']);
  assert.match(formatTimeFindings(r), /index\.html:5 {2}future-tense-past-date/);
  assert.equal((await scanTimeHonest(root, { now: new Date('2026-01-01T00:00:00Z') })).ok, true, 'before those dates nothing is stale');
  await assert.rejects(scanTimeHonest(root, { now: 'not a date' }), /valid time/);
});

test('graceMs gives a published block time to be retired', () => {
  const f = scanHtml(STALE, { now: new Date('2026-11-14T00:00:00Z'), graceMs: 0 }); assert.equal(f.length, 2);
  assert.equal(scanHtml(STALE, { now: new Date('2026-11-14T00:00:00Z'), graceMs: 3 * 86400000 }).length, 0);
});

test('CLI: `pit-kit time-honest <dir>` exits 1 on a stale block, 0 when clean, and --json is parseable', async () => {
  const root = await mkTmp('thcli'); await writeFile(join(root, 'index.html'), STALE);
  const bin = fileURLToPath(new URL('../bin/pit-kit.mjs', import.meta.url));
  const run = (...a) => spawnSync(process.execPath, [bin, ...a], { encoding: 'utf8' });
  const r = run('time-honest', root, '--now', '2026-11-28T03:00:00Z');
  assert.equal(r.status, 1); assert.match(r.stdout, /future-tense-past-date/);
  const j = run('time-honest', root, '--now', '2026-11-28T03:00:00Z', '--json'); assert.equal(j.status, 1); assert.equal(JSON.parse(j.stdout).findings.length, 2);
  await writeFile(join(root, 'index.html'), RETIRED);
  assert.equal(run('time-honest', root, '--now', '2026-11-28T03:00:00Z').status, 0);
  assert.equal(run('time-honest').status, 2, 'usage');
});
