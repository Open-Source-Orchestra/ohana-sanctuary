// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// Browser suite · the RADIO page: nothing loads before a tap · one <audio> · only consented tracks play · the live layer stays invisible off air.
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { check, open, axe, onlyStatic, visible } from './lib.mjs';
import { PORTS } from './env.mjs';

const STATIC = ['/radio/', '/radio/css/radio.css', '/radio/js/guard.js', '/radio/js/radio.js'];
const audios = (page) => page.evaluate(() => document.querySelectorAll('audio').length);
const playNow = async (page, ms = 800) => { await page.click('#play'); await page.waitForFunction(() => { const a = document.querySelector('audio'); return a && a.currentTime > 0.05 && !a.paused; }, null, { timeout: 8000 }); await page.waitForTimeout(ms); };
const stripInert = (page) => page.evaluate(() => { const c = document.documentElement.cloneNode(true); c.querySelectorAll('script[type="application/json"],noscript').forEach((n) => n.remove()); return c.innerHTML + '\n' + document.body.innerText; });
// counts what THE PAGE'S OWN SCRIPTS call (the test harness itself polls with requestAnimationFrame)
const COUNTERS = () => { window.__calls = { setInterval: 0, raf: 0 }; const mine = () => /\/js\/(?:radio|live|guard)\.js/.test(new Error().stack || ''); const si = window.setInterval; window.setInterval = function () { if (mine()) window.__calls.setInterval++; return si.apply(this, arguments); }; const raf = window.requestAnimationFrame; window.requestAnimationFrame = function () { if (mine()) window.__calls.raf++; return raf.apply(this, arguments); }; };

export async function radioSuite(env, browser) {
  const base = env.servers.main.url; const live = env.servers.live; const liveDir = env.paths.live;

  await check('radio · ZERO requests before the first tap, and not even an <audio> element exists', async () => {
    const t = await open(browser, base + '/radio/', { init: COUNTERS });
    try {
      onlyStatic(t.rec, STATIC); assert.equal(await audios(t.page), 0); assert.deepEqual(t.rec.errors, []); assert.deepEqual(t.rec.csp, []);
      assert.equal(await t.page.evaluate(() => document.querySelectorAll('audio[src],video[src],source[src]').length), 0);
      assert.equal((await t.page.evaluate(() => window.__calls)).setInterval, 0, 'no timer, no polling');
      assert.match(await t.page.textContent('#status'), /Nothing plays until you press play/);
    } finally { await t.close(); }
  });

  await check('radio · a tap on Play makes the ONE <audio>, asks for the track (a byte range) and plays; the mandala listens to the sound', async () => {
    const t = await open(browser, base + '/radio/');
    try {
      const m = t.rec.mark(); await playNow(t.page, 500);
      assert.equal(await audios(t.page), 1);
      const reqs = t.rec.since(m); assert.deepEqual(reqs.filter((r) => r.type !== 'media').map((r) => r.url), [], 'nothing but the recording after a tap (no live layer configured)'); assert.ok(reqs.some((r) => r.url.endsWith('/radio/media/sunrise-tone.wav') && /^bytes=/.test(r.range)));
      assert.match(await t.page.textContent('#status'), /Now playing: Sunrise tone/); assert.equal(await t.page.textContent('#play'), '❚❚');
      assert.match(await t.page.textContent('#viznote'), /drawn live/, 'the analyser is attached to real sound');
      await t.page.click('#play'); await t.page.waitForFunction(() => document.querySelector('audio').paused && document.getElementById('play').textContent === '▶');
      assert.equal(await audios(t.page), 1); assert.deepEqual(t.rec.errors, []);
    } finally { await t.close(); }
  });

  await check('radio · ONLY CONSENTED TRACKS PLAY: a held track is listed in words, has no button, no source, and asks for nothing', async () => {
    const t = await open(browser, base + '/radio/');
    try {
      assert.equal(await t.page.evaluate(() => document.querySelectorAll('#tracks li').length), 3); assert.equal(await t.page.evaluate(() => document.querySelectorAll('#tracks button.trk').length), 2);
      const held = await t.page.$('#tracks .held .trk'); assert.ok(held); assert.match(await held.innerText(), /Consent confirmed · not hosted yet/);
      assert.equal(await t.page.evaluate(() => document.querySelector('#tracks .held').querySelectorAll('button,a,[tabindex]').length), 0);
      const m = t.rec.mark(); await held.click(); await t.page.keyboard.press('Enter'); await t.page.waitForTimeout(200); assert.deepEqual(t.rec.since(m), []); assert.equal(await audios(t.page), 0);
      const data = await (await fetch(base + '/radio/radio.json')).json(); const h = data.tracks.find((x) => x.id === 'held-demo'); assert.ok(h && !('src' in h) && !('lyrics' in h), 'the data file holds no pointer for it');
      const live = await stripInert(t.page); assert.ok(!live.includes('held-demo.wav') && !live.includes('held-demo.'), 'no path of the held track in the page');
      const guess = await t.page.evaluate(async () => (await fetch('/radio/media/held-demo.wav', { method: 'HEAD' })).status); assert.equal(guess, 404);
    } finally { await t.close(); }
  });

  await check('radio · one <audio> for ever: next, previous and a click on a track reuse it; another player on the page steps in and ours steps back', async () => {
    const t = await open(browser, base + '/radio/');
    try {
      await playNow(t.page, 200);
      await t.page.click('#next'); await t.page.waitForFunction(() => document.querySelector('audio').getAttribute('src').endsWith('evening-tone.wav') && !document.querySelector('audio').paused);
      assert.equal(await audios(t.page), 1); assert.equal(await t.page.textContent('#title'), 'Evening tone');
      await t.page.click('#next'); await t.page.waitForFunction(() => document.querySelector('audio').getAttribute('src').endsWith('sunrise-tone.wav')); assert.equal(await t.page.textContent('#title'), 'Sunrise tone', 'wraps around the playable tracks, skipping the held one');
      await t.page.click('#prev'); await t.page.waitForFunction(() => document.querySelector('audio').getAttribute('src').endsWith('evening-tone.wav'));
      await t.page.click('#tracks button.trk[data-i="0"]'); await t.page.waitForFunction(() => document.querySelector('audio').getAttribute('src').endsWith('sunrise-tone.wav') && !document.querySelector('audio').paused);
      assert.equal(await audios(t.page), 1);
      await t.page.waitForTimeout(300);
      await t.page.evaluate(() => { const o = document.createElement('audio'); o.id = 'other'; o.src = '/radio/media/evening-tone.wav'; document.body.append(o); });
      await t.page.evaluate(() => document.getElementById('other').play()); await t.page.waitForFunction(() => document.querySelector('audio:not(#other)').paused && !document.getElementById('other').paused, null, { timeout: 5000 });
      await t.page.waitForTimeout(300); await t.page.click('#play'); await t.page.waitForFunction(() => !document.querySelector('audio:not(#other)').paused && document.getElementById('other').paused, null, { timeout: 5000 });
    } finally { await t.close(); }
  });

  await check('radio · words and chords load only on a tap, and only for a published track', async () => {
    const t = await open(browser, base + '/radio/');
    try {
      assert.equal(await visible(t.page, '#words-btn'), true); let m = t.rec.mark(); await t.page.waitForTimeout(300); assert.deepEqual(t.rec.since(m), []);
      await t.page.click('#words-btn'); await t.page.waitForFunction(() => /Sample words/.test(document.getElementById('lyrics').textContent) && document.getElementById('chords').textContent.length > 0, null, { timeout: 8000 });
      assert.deepEqual(t.rec.paths(m).sort(), ['/radio/media/sunrise-tone.chords.txt', '/radio/media/sunrise-tone.lyrics.txt']);
      assert.match(await t.page.textContent('#lyrics'), /Sample words, not a song/); assert.match(await t.page.textContent('#chords'), /C {6}G/); assert.equal(await t.page.getAttribute('#words-btn', 'aria-expanded'), 'true');
      await t.page.click('#words-btn'); assert.equal(await visible(t.page, '#words'), false);
      await t.page.click('#tracks button.trk[data-i="1"]'); await t.page.waitForTimeout(300); assert.equal(await visible(t.page, '#words-btn'), false, 'a track without words offers none');
    } finally { await t.close(); }
  });

  await check('radio · LIVE layer, off air: nothing loads before a tap; after it the manifest is read ONCE and the layer stays invisible', async () => {
    await writeFile(join(liveDir, 'radio/live.json'), JSON.stringify({ on_air: false, title: 'Closed' }));
    const t = await open(browser, live.url + '/radio/', { init: COUNTERS });
    try {
      assert.deepEqual([...new Set(t.rec.paths())].sort(), STATIC, 'no live.js, no live.json before a tap'); assert.equal(await visible(t.page, '#live'), false);
      await playNow(t.page, 1200);
      const p = t.rec.paths(); assert.equal(p.filter((x) => x === '/radio/live.json').length, 1, 'read once'); assert.equal(p.filter((x) => x === '/radio/js/live.js').length, 1);
      assert.equal(await visible(t.page, '#live'), false, 'invisible off air'); assert.equal(await t.page.evaluate(() => document.getElementById('live').hidden), true);
      await t.page.waitForTimeout(1500); assert.equal(t.rec.paths().filter((x) => x === '/radio/live.json').length, 1, 'no polling'); assert.equal((await t.page.evaluate(() => window.__calls)).setInterval, 0);
      assert.deepEqual(t.rec.errors, []);
    } finally { await t.close(); }
    for (const body of [{ on_air: 'auto', live: false }, { on_air: true, sources: [{ type: 'hls', url: 'live/x.m3u8' }] }, { on_air: true, sources: [{ type: 'audio', url: `http://127.0.0.1:${PORTS.other}/secret.wav` }] }, 'not json', { on_air: true, sources: [{ type: 'audio', url: 'javascript:alert(1)' }] }]) {
      env.servers.other.requests.length = 0;
      await writeFile(join(liveDir, 'radio/live.json'), typeof body === 'string' ? body : JSON.stringify(body));
      const u = await open(browser, live.url + '/radio/'); try { await playNow(u.page, 700); assert.equal(await visible(u.page, '#live'), false, JSON.stringify(body)); assert.equal(env.servers.other.requests.length, 0); } finally { await u.close(); }
    }
  });

  await check('radio · LIVE layer, on air: a chip and "Listen live" appear after the tap; the stream plays through the same single <audio>; back to the tracks works', async () => {
    await writeFile(join(liveDir, 'radio/live.json'), JSON.stringify({ on_air: true, title: 'Test station', now_playing: 'sine waves', sources: [{ type: 'hls', url: 'x.m3u8' }, { type: 'audio', url: 'live/stream.wav', label: 'main mix' }] }));
    const t = await open(browser, live.url + '/radio/');
    try {
      assert.equal(await visible(t.page, '#live'), false, 'hidden before the tap');
      await playNow(t.page, 300); await t.page.waitForSelector('#live:not([hidden])', { timeout: 5000 });
      assert.match(await t.page.textContent('#live-title'), /Test station · sine waves/); assert.equal(await t.page.textContent('#live-btn'), 'Listen live');
      const n0 = live.requests.length; await t.page.click('#live-btn');
      await t.page.waitForFunction(() => { const a = document.querySelector('audio'); return /live\/stream\.wav\?t=\d+/.test(a.getAttribute('src')) && !a.paused && a.currentTime > 0.05; }, null, { timeout: 8000 });
      assert.ok(live.requests.slice(n0).some((r) => /^\/radio\/live\/stream\.wav\?t=\d+$/.test(r.url) && r.status === 206 && /^bytes=/.test(r.range)), 'the stream is asked for with a byte range: ' + JSON.stringify(live.requests.slice(n0))); assert.equal(await audios(t.page), 1); assert.equal(await t.page.textContent('#live-btn'), 'Back to the tracks');
      assert.match(await t.page.textContent('#title'), /Test station/);
      await t.page.click('#live-btn'); await t.page.waitForFunction(() => document.getElementById('live-btn').textContent === 'Listen live');
      assert.equal(await t.page.textContent('#title'), 'Sunrise tone'); assert.equal(await audios(t.page), 1);
      assert.deepEqual(t.rec.errors, []);
    } finally { await t.close(); }
    await writeFile(join(liveDir, 'radio/live.json'), JSON.stringify({ on_air: false }));
  });

  await check('radio · HOSTILE DATA: held, private, "no yes" and javascript: tracks never get a source, a request, or a place in the page', async () => {
    env.servers.other.requests.length = 0;
    const t = await open(browser, base + '/radio/hostile.html');
    try {
      assert.equal(await t.page.evaluate(() => document.querySelectorAll('#tracks li').length), 7, 'private dropped; the rest listed in words'); assert.equal(await t.page.evaluate(() => document.querySelectorAll('#tracks button.trk').length), 2, 'still only the two honest tracks');
      for (const sel of ['[data-held="consent_confirmed_media_not_attached"]', '[data-held="published_with_consent"]']) for (const el of await t.page.$$(`#tracks ${sel}`)) { await el.click(); await t.page.keyboard.press('Enter'); }
      await t.page.goto(base + '/radio/hostile.html?track=r-held&t=3'); await t.page.waitForTimeout(300); assert.equal(await t.page.textContent('#title'), 'Sunrise tone', 'a deep link to a held track is ignored');
      await playNow(t.page, 300);
      assert.deepEqual(t.rec.requests.filter((r) => /held-own|secret|:18422|javascript/.test(r.url)).map((r) => r.url), [], 'not one request for a smuggled URL');
      assert.equal(env.servers.other.requests.length, 0); const live2 = await stripInert(t.page); for (const needle of ['held-own', 'secret.wav', 'javascript:', 'Hidden private title XYZ']) assert.ok(!live2.includes(needle), needle);
      assert.deepEqual(t.rec.errors, []);
    } finally { await t.close(); }
  });

  await check('radio · the page cannot talk to another origin (Content-Security-Policy)', async () => {
    env.servers.other.requests.length = 0; const t = await open(browser, base + '/radio/');
    try {
      const r = await t.page.evaluate(async (u) => { try { await fetch(u, { mode: 'no-cors' }); return 'allowed'; } catch (e) { return e.name; } }, `http://127.0.0.1:${PORTS.other}/secret.wav`);
      assert.equal(r, 'TypeError'); assert.ok(t.rec.csp.length >= 1); assert.equal(env.servers.other.requests.length, 0);
    } finally { await t.close(); }
  });

  await check('radio · motion: the mandala moves only with real sound; "Pause motion" and reduced motion still it (no animation frames at all)', async () => {
    const t = await open(browser, base + '/radio/', { init: COUNTERS });
    try {
      await playNow(t.page, 200); await t.page.waitForFunction(() => window.__calls.raf > 5, null, { timeout: 8000 }); const a = (await t.page.evaluate(() => window.__calls.raf)); assert.ok(a > 5, `animation frames while sound plays: ${a}`);
      await t.page.click('#calm'); assert.equal(await t.page.getAttribute('#calm', 'aria-pressed'), 'true'); assert.equal(await t.page.evaluate(() => document.documentElement.classList.contains('calm')), true);
      await t.page.waitForTimeout(200); const b = await t.page.evaluate(() => window.__calls.raf); await t.page.waitForTimeout(600); const c = await t.page.evaluate(() => window.__calls.raf); assert.equal(c, b, 'no frames once motion is paused'); assert.match(await t.page.textContent('#viznote'), /motion paused/);
      await t.page.click('#calm'); assert.equal(await t.page.getAttribute('#calm', 'aria-pressed'), 'false');
    } finally { await t.close(); }
    const r = await open(browser, base + '/radio/', { reducedMotion: 'reduce', init: COUNTERS });
    try {
      assert.equal(await r.page.getAttribute('#calm', 'aria-pressed'), 'true', 'starts calm');
      await playNow(r.page, 900); assert.equal((await r.page.evaluate(() => window.__calls)).raf, 0, 'not one animation frame requested'); assert.equal(await r.page.evaluate(() => document.getAnimations().length), 0);
      assert.equal(await r.page.evaluate(() => document.querySelector('audio').paused), false, 'the music does not need the motion');
    } finally { await r.close(); }
  });

  await check('radio · keyboard: Space/Enter drive Play, arrows move the sliders, every track is reachable by Tab', async () => {
    const t = await open(browser, base + '/radio/');
    try {
      await t.page.focus('#play'); await t.page.keyboard.press('Enter'); await t.page.waitForFunction(() => document.querySelector('audio') && !document.querySelector('audio').paused, null, { timeout: 8000 });
      await t.page.keyboard.press('Space'); await t.page.waitForFunction(() => document.querySelector('audio').paused);
      await t.page.focus('#vol'); const v0 = Number(await t.page.inputValue('#vol')); await t.page.keyboard.press('ArrowLeft'); assert.ok(Number(await t.page.inputValue('#vol')) < v0); assert.ok((await t.page.evaluate(() => document.querySelector('audio').volume)) < v0 + 1e-9);
      await t.page.focus('#seek'); await t.page.keyboard.press('ArrowRight');
      const order = []; await t.page.focus('#play'); for (let i = 0; i < 14; i++) { await t.page.keyboard.press('Tab'); order.push(await t.page.evaluate(() => document.activeElement.id || document.activeElement.className || document.activeElement.tagName)); }
      assert.ok(order.filter((x) => x === 'trk').length >= 2, `tracks are reachable by Tab: ${order}`);
    } finally { await t.close(); }
  });

  await check('radio · 390 px phone: no sideways scroll, everything on screen, big controls', async () => {
    const t = await open(browser, base + '/radio/', { viewport: { width: 390, height: 844 }, mobile: true });
    try {
      await playNow(t.page, 300);
      const m = await t.page.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: innerWidth, off: [...document.querySelectorAll('button,a[href],input,canvas')].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && (r.right > innerWidth + 1 || r.left < -1); }).map((e) => e.id || e.className), small: [...document.querySelectorAll('button,a[href],input')].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && (r.height < 24 || r.width < 24) && getComputedStyle(e).display !== 'inline'; }).map((e) => e.id || e.className), play: document.getElementById('play').getBoundingClientRect().width }));
      assert.ok(m.sw <= m.iw + 1, `${m.sw} > ${m.iw}`); assert.deepEqual(m.off, []); assert.deepEqual(m.small, []); assert.ok(m.play >= 56);
    } finally { await t.close(); }
  });

  await check('radio · axe: 0 serious or critical violations (idle, playing with words open, phone, a held track selected)', async () => {
    if (!env.axe) throw new Error('axe-core was not found (set AXE_PATH)');
    for (const [label, vp, mobile, act] of [['idle', { width: 1280, height: 800 }, false, null], ['playing + words', { width: 1280, height: 800 }, false, async (p) => { await playNow(p, 200); await p.click('#words-btn'); await p.waitForFunction(() => /Sample words/.test(document.getElementById('lyrics').textContent)); }], ['phone', { width: 390, height: 844 }, true, null], ['hostile page', { width: 1280, height: 800 }, false, null]]) {
      const t = await open(browser, base + (label === 'hostile page' ? '/radio/hostile.html' : '/radio/'), { viewport: vp, mobile });
      try { if (act) await act(t.page); await t.page.waitForTimeout(200); const r = await axe(t.page); assert.deepEqual(r.bad, [], `${label}: ${JSON.stringify(r.bad)}`); } finally { await t.close(); }
    }
  });

  await check('radio · DOOR-5: the words of a track are read up to 64 kB — a file that never ends shows its opening and the page hangs up', async () => {
    const t = await open(browser, base + '/radio/endless.html');
    try {
      await t.page.click('#words-btn');
      await t.page.waitForFunction(() => document.getElementById('lyrics').textContent.length >= 65536, null, { timeout: 6000 });
      assert.equal(await t.page.evaluate(() => document.getElementById('lyrics').textContent.length), 65536, 'the opening 64 kB, no more');
      assert.match(await t.page.evaluate(() => document.getElementById('lyrics').textContent.slice(0, 24)), /^la la la la/);
      const st = env.hostile.lyrics; assert.ok(st, 'the endless route was asked');
      await t.page.waitForTimeout(400); const wrote = st.sent; await t.page.waitForTimeout(300);
      assert.equal(st.closed, true, 'the page closed the connection'); assert.equal(st.sent, wrote, 'and the server stopped writing');
      assert.deepEqual(t.rec.errors, []);
    } finally { await t.close(); }
  });

  await check('the TEMPLATE, served exactly where it lives (templates/radio), loads with zero requests and plays', async () => {
    const t = await open(browser, env.servers.templates.url + '/radio/');
    try { onlyStatic(t.rec, STATIC); assert.equal(await audios(t.page), 0); await playNow(t.page, 300); assert.equal(await audios(t.page), 1); assert.deepEqual(t.rec.errors, []); } finally { await t.close(); }
  });
}
