// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// The browser suite's world: a synthetic site, the templates served in place, a second origin that must never be touched,
// a site with a live station, and the hostile variants of the pages. Ports 18420–18423 (theater/radio range), loopback only.
import { readFile, writeFile, cp, mkdir, copyFile } from 'node:fs/promises';
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { buildSampleSite, initTheater, initRadio, addChannel, inlineJsonForTests } from './kit.mjs';
import { start } from '../../tools/serve.mjs';
import { buildFramedSite } from './framed-site.mjs';
import { axePath } from './lib.mjs';
import { mkTmp } from '../helpers/tmp.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
export const REPO = join(HERE, '..', '..', '..', '..');
export const NOW = '2026-11-28T00:00:00.000Z';
export const PORTS = { main: 18420, templates: 18421, other: 18422, live: 18423, video: 18424, framed: 18425 };

const axeRoute = (p) => (req, res) => { if (!p) { res.writeHead(404); res.end('no axe'); return true; } res.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-store' }); res.end(readFileSync(p)); return true; };

async function rewriteData(site, rel, dataId, mutate, out) {
  const html = await readFile(join(site, rel), 'utf8');
  const re = new RegExp(`(<script type="application/json" id="${dataId}">)([\\s\\S]*?)(</script>)`);
  const m = re.exec(html); const doc = JSON.parse(m[2]); mutate(doc);
  await writeFile(join(site, out), html.replace(re, (_, a, _b, c) => a + inlineJsonForTests(doc) + c));
}

export async function build() {
  const axe = axePath();
  // ── the main site ───────────────────────────────────────────────────────────────────────────────────────
  const main = await mkTmp('bmain');
  await buildSampleSite(main);
  await mkdir(join(main, 'host'), { recursive: true });
  await cp(join(HERE, '..', 'fixtures'), join(main, 'host'), { recursive: true });
  await writeFile(join(main, 'theater/host-in-theater.html'), '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>inside the theater folder</title></head><body><main><h1>A page inside the theater folder</h1><p>The theater needs no door to itself.</p></main><script src="tv.js" async></script></body></html>\n');
  // a recording that exists on disk but that no record admits to: the hostile pages try to reach it
  const own = await readFile(join(main, 'theater/media/welcome-tone.wav'));
  for (const f of ['theater/media/secret-own.wav', 'theater/media/pending-own.wav', 'radio/media/held-own.wav']) await writeFile(join(main, f), own);
  const yes = { status: 'published_with_consent', confirmedBy: 'A name', confirmedAt: '2026-11-27', line: 'yes' };
  const OTHER = `http://127.0.0.1:${PORTS.other}/secret.wav`;
  await rewriteData(main, 'theater/index.html', 'pit-theater-data', (d) => {
    const mk = (id, n, consent, extra = {}) => ({ id, number: n, hall: 'main', kind: 'audio', title: `Hostile ${id}`, consent, ...extra });
    const f = (url) => ({ audio: { url, type: 'audio/wav', sha256: 'ab'.repeat(32) }, captions: 'data/transcripts/welcome-tone.vtt' });
    d.channels.push(
      mk('h-notes', 6, { status: 'notes_only', line: 'notes' }, { media: f(OTHER) }),
      mk('h-private', 7, { status: 'private', line: 'private' }, { title: 'Hidden private title XYZ', media: f('media/secret-own.wav') }),
      mk('h-noyes', 8, { status: 'published_with_consent', line: 'trust me' }, { media: f('media/secret-own.wav') }),
      mk('h-pending', 9, { status: 'consent_confirmed_media_not_attached', confirmedBy: 'A name', confirmedAt: '2026-11-27', line: 'yes' }, { media: f('media/pending-own.wav') }),
      mk('h-evil-js', 10, { ...yes }, { media: f('javascript:alert(1)') }),
      mk('h-evil-origin', 11, { ...yes }, { media: f(OTHER) }),
      mk('h-revoked', 12, { status: 'revoked', line: 'gone', revokedAt: '2026-11-28' }, { media: f('media/secret-own.wav') }));
  }, 'theater/hostile.html');
  await rewriteData(main, 'radio/index.html', 'pit-radio-data', (d) => {
    const mk = (id, n, consent, src, extra = {}) => ({ id, number: n, title: `Hostile ${id}`, consent, src, ...extra });
    d.tracks.push(
      mk('r-held', 4, { status: 'consent_confirmed_media_not_attached', confirmedBy: 'A name', confirmedAt: '2026-11-27', line: 'yes' }, 'media/held-own.wav', { lyrics: 'media/sunrise-tone.lyrics.txt' }),
      mk('r-private', 5, { status: 'private', line: 'p' }, 'media/held-own.wav', { title: 'Hidden private title XYZ' }),
      mk('r-noyes', 6, { status: 'published_with_consent', line: 'trust me' }, OTHER),
      mk('r-evil', 7, { ...yes }, 'javascript:alert(1)'),
      mk('r-origin', 8, { ...yes }, OTHER));
  }, 'radio/hostile.html');
  // X-hardening (DOOR-5): a caption file of hostile shapes (inside the 256 kB the kit accepts), a transcript that never ends, a file over the
  // page's cap, and the radio words of a stream that never ends. Each is a variant page of the main site; the pages that tests count are untouched.
  const bomb = ['WEBVTT', '', '00:00.000 --> 00:02.000', '<'.repeat(100000), '', '00:02.000 --> 00:04.000', 'a'.repeat(100000), '', '00:04.000 --> 00:06.000', '<v' + '.a'.repeat(30) + '!', '', '00:06.000 --> 00:08.000', 'a real line of the talk', ''].join('\n');
  await writeFile(join(main, 'theater/data/transcripts/bomb.vtt'), bomb);
  await writeFile(join(main, 'theater/data/transcripts/huge.vtt'), 'WEBVTT\n\n' + Array.from({ length: 9000 }, (_, i) => `00:${String(Math.floor(i / 60) % 60).padStart(2, '0')}:${String(i % 60).padStart(2, '0')}.000 --> 00:59:59.000\nline number ${i} of an over-long transcript\n`).join('\n'));
  await rewriteData(main, 'theater/index.html', 'pit-theater-data', (d) => {
    const ch = (id) => d.channels.find((c) => c.id === id);
    ch('welcome-tone').media.captions = 'data/transcripts/bomb.vtt'; delete ch('welcome-tone').media.transcript;
    ch('second-tone').media.captions = '/__hostile/endless-captions';
    d.channels.push({ id: 'h-huge', number: 13, hall: 'main', kind: 'audio', title: 'A transcript over the cap', consent: { ...yes }, media: { audio: { url: 'media/welcome-tone.wav', type: 'audio/wav', sha256: 'ab'.repeat(32) }, captions: 'data/transcripts/huge.vtt' } });
  }, 'theater/bomb.html');
  await rewriteData(main, 'radio/index.html', 'pit-radio-data', (d) => { d.tracks.find((t) => t.id === 'sunrise-tone').lyrics = '/__hostile/endless-lyrics'; }, 'radio/endless.html');
  // video: a tiny WebM made by ffmpeg when it can (generated here, never committed), in a site of its own
  let video = null; let vsite = null;
  const webm = join(main, '..', 'tiny.webm');
  const ff = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=purple:s=160x120:d=3:r=10', '-f', 'lavfi', '-i', 'sine=frequency=330:duration=3', '-c:v', 'libvpx', '-b:v', '40k', '-g', '10', '-c:a', 'libopus', '-b:a', '16k', '-shortest', webm], { encoding: 'utf8', timeout: 60000 });
  if (ff.status === 0 && existsSync(webm)) {
    vsite = await mkTmp('bvideo');
    await buildSampleSite(vsite, { radio: false });
    await addChannel(vsite, webm, { id: 'tiny-film', title: 'A tiny film', consent: 'published_with_consent', confirmation: { confirmedBy: 'The synthetic sample (nobody was recorded)', confirmedAt: '2026-11-28' }, now: NOW });
    video = 'tiny-film';
  }
  // ── the live site: a station that can be switched on and off by rewriting radio/live.json; two halls ──
  const live = await mkTmp('blive');
  await buildSampleSite(live, { radio: false });
  await initTheater(live, { halls: ['main', 'second'], now: NOW });
  await addChannel(live, undefined, { id: 'second-hall-note', title: 'A note in the second hall', hall: 'second', consent: 'notes_only', now: NOW });
  await initRadio(live, { sample: true, live: { manifest: 'live.json', allowOrigins: [] }, now: NOW });
  await mkdir(join(live, 'radio/live'), { recursive: true });
  await copyFile(join(live, 'radio/media/evening-tone.wav'), join(live, 'radio/live/stream.wav'));
  await writeFile(join(live, 'radio/live.json'), JSON.stringify({ on_air: false }));
  // ── the servers ─────────────────────────────────────────────────────────────────────────────────────────
  const otherDir = await mkTmp('bother'); await writeFile(join(otherDir, 'secret.wav'), own);
  // X-hardening (I-11): the room pages WEARING THE REAL FRAME (built by the Door Kit), under the policy the kit writes for such a page — and under the placeholder
  const framed = await mkTmp('bframed');
  const framedInfo = await buildFramedSite(framed, `http://127.0.0.1:${PORTS.framed}`);
  // the hostile routes: bodies that never end (chunked, no length), counted, so a test can say "the page hung up" — and two lists of hostile records
  const hostile = {};
  const endless = (name, chunk, { head = '', type = 'text/plain; charset=utf-8' } = {}) => (req, res) => {
    const st = (hostile[name] = { sent: 0, closed: false }); let alive = true;
    res.on('close', () => { alive = false; st.closed = true; });
    res.writeHead(200, { 'content-type': type, 'cache-control': 'no-store' });
    const pump = () => { while (alive) { const ok = res.write(chunk); st.sent += chunk.length; if (!ok) { res.once('drain', pump); return; } } };
    if (head) { res.write(head); st.sent += head.length; }
    pump(); return true;
  };
  const json = (body) => (req, res) => { res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }); res.end(JSON.stringify(body)); return true; };
  const okYes = { status: 'published_with_consent', confirmedBy: 'A name', confirmedAt: '2026-11-27' };
  const routes = {
    '/__axe.js': axeRoute(axe),
    '/__hostile/endless-captions': endless('captions', 'line of a caption that never ends\n'.repeat(120), { head: 'WEBVTT\n\n00:00.000 --> 00:01.000\nhello\n\n', type: 'text/vtt; charset=utf-8' }),
    '/__hostile/endless-lyrics': endless('lyrics', 'la la la la\n'.repeat(340)),
    '/__hostile/endless-list': endless('list', ' '.repeat(4096), { head: '{"channels":[', type: 'application/json; charset=utf-8' }),
    // statuses that are keys of EVERY object, a status that is not a string, and an honest one — then tracks with a yes that is not a real date
    '/__hostile/channels': json({ channels: ['toString', 'constructor', '__proto__', 'hasOwnProperty', 'valueOf', 'isPrototypeOf'].map((st, i) => ({ id: `evil-${i}`, number: i + 1, title: `Evil ${st}`, consent: { status: st } }))
      .concat([{ id: 'evil-array', number: 7, title: 'Evil array', consent: { status: ['notes_only'] } }, { id: 'evil-object', number: 8, title: 'Evil object', consent: { status: { notes_only: 1 } } }, { id: 'honest-one', number: 9, title: 'Honest one', consent: { status: 'notes_only' } }]) }),
    '/__hostile/tracks': json({ tracks: [{ id: 'bad-date', title: 'Bad date', src: '/radio/media/sunrise-tone.wav', consent: { ...okYes, confirmedAt: '2026-13-45' } }, { id: 'zero-month', title: 'Zero month', src: '/radio/media/sunrise-tone.wav', consent: { ...okYes, confirmedAt: '2026-00-10' } },
      { id: 'honest-song', title: 'Honest song', src: '/radio/media/sunrise-tone.wav', consent: { ...okYes } }] })
  };
  const s = {
    main: await start({ root: main, port: PORTS.main, record: true, routes }),
    templates: await start({ root: join(REPO, 'templates'), port: PORTS.templates, record: true, routes }),
    other: await start({ root: otherDir, port: PORTS.other, record: true }),
    live: await start({ root: live, port: PORTS.live, record: true, routes }),
    ...(vsite ? { video: await start({ root: vsite, port: PORTS.video, record: true, routes }) } : {}),
    ...(framedInfo.ok ? { framed: await start({ root: framed, port: PORTS.framed, record: true, routes }) } : {})
  };
  return { axe, hostile, framed: framedInfo, paths: { main, live, otherDir, vsite, framed }, servers: s, video, close: async () => { for (const x of Object.values(s)) await x.close(); } };
}
