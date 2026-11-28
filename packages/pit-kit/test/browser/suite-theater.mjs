// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// Browser suite · the THEATER page (law L8 consent · L9 nothing covers words · L10 nothing connects until a tap).
import assert from 'node:assert/strict';
import { check, skip, open, axe, onlyStatic, visible } from './lib.mjs';
import { PORTS } from './env.mjs';

const STATIC = ['/theater/', '/theater/css/theater.css', '/theater/js/theater.js', '/theater/js/karaoke.js', '/theater/js/guard.js'];
const tab = (id) => `#dial [data-id="${id}"]`;
const stripInert = (page) => page.evaluate(() => { const c = document.documentElement.cloneNode(true); c.querySelectorAll('script[type="application/json"],noscript').forEach((n) => n.remove()); return c.innerHTML + '\n' + document.body.innerText; });
const playNow = async (page, ms = 1500) => { await page.click('#play'); await page.waitForFunction(() => { const a = document.getElementById('audio'); return a && a.currentTime > 0.05 && !a.paused; }, null, { timeout: 8000 }); await page.waitForTimeout(ms); };
const seekPaused = async (page, t) => { await page.evaluate((x) => { const a = document.getElementById('audio'); a.pause(); a.currentTime = x; }, t); await page.waitForFunction((x) => Math.abs(document.getElementById('audio').currentTime - x) < 0.05 && !document.getElementById('audio').seeking, t, { timeout: 5000 }); await page.waitForTimeout(150); };
const nowLine = (page) => page.evaluate(() => { const li = document.querySelector('#lines li.is-now'); return li ? Number(li.dataset.i) : -1; });
const nowWord = (page) => page.evaluate(() => { const w = document.querySelector('#lines .w.is-now'); return w ? w.textContent : null; });

export async function theaterSuite(env, browser) {
  const base = env.servers.main.url; const rec0 = env.servers.main.requests;

  await check('theater · ZERO requests before the first tap: the page and its own assets, nothing else', async () => {
    const t = await open(browser, base + '/theater/');
    try {
      onlyStatic(t.rec, STATIC);
      assert.equal(await t.page.evaluate(() => document.querySelectorAll('audio[src],video[src],source[src],track[src]').length), 0, 'no media element has a source yet');
      assert.deepEqual(t.rec.errors, []); assert.deepEqual(t.rec.csp, []);
      assert.equal(await t.page.evaluate(() => document.querySelectorAll('#dial [role=tab]').length), 5);
      assert.equal(await t.page.evaluate(() => document.getElementById('lines').children.length), 0, 'no transcript before a tap');
    } finally { await t.close(); }
  });

  await check('theater · every channel wears a badge in words; nothing offers a link to a recording before a tap', async () => {
    const t = await open(browser, base + '/theater/');
    try {
      const rows = await t.page.$$eval('#dial [role=tab]', (els) => els.map((e) => [e.dataset.id, e.innerText.replace(/\s+/g, ' ')]));
      const want = { 'welcome-tone': 'Published with consent', 'second-tone': 'Published with consent', 'notes-demo': 'Notes only', 'pending-demo': 'Consent confirmed · not hosted yet', 'takedown-demo': 'Taken down on request' };
      for (const [id, text] of rows) assert.ok(text.includes(want[id]), `${id}: ${text}`);
      const html = await stripInert(t.page);
      for (const needle of ['.wav', '.vtt', 'words.json', '/media/', 'notes-demo.wav', 'pending-demo.wav', 'takedown-demo.wav']) assert.ok(!html.includes(needle), `the live page mentions ${needle}`);
      assert.equal(await t.page.evaluate(() => [...document.querySelectorAll('a[href]')].filter((a) => /\.(wav|mp3|ogg|mp4|webm|vtt)/i.test(a.getAttribute('href'))).length), 0);
      const ns = await t.page.evaluate(() => document.querySelector('noscript').textContent); // what a visitor WITHOUT JavaScript is shown
      for (const id of ['notes-demo', 'pending-demo', 'takedown-demo']) assert.ok(!ns.includes(id), `${id} is not in the no-JavaScript fallback`);
      assert.ok(ns.includes('welcome-tone.wav'), 'the published recordings are there, as plain audio with controls and preload="none"');
    } finally { await t.close(); }
  });

  await check('theater · a tap on a channel loads its transcript (text) — still no recording; Play is what asks for the recording (a 206 byte range)', async () => {
    const t = await open(browser, base + '/theater/');
    try {
      let m = t.rec.mark();
      await t.page.click(tab('welcome-tone')); await t.page.waitForSelector('#lines li');
      assert.deepEqual(t.rec.paths(m).sort(), ['/theater/data/transcripts/welcome-tone.vtt', '/theater/data/transcripts/welcome-tone.words.json'], 'the transcript and word timing, nothing else');
      assert.equal(await t.page.evaluate(() => document.getElementById('lines').children.length), 3);
      m = t.rec.mark(); await playNow(t.page, 600);
      const media = t.rec.since(m).filter((r) => r.url.endsWith('.wav')); assert.ok(media.length >= 1 && media.every((r) => r.range && r.range.startsWith('bytes=')), JSON.stringify(media));
      assert.match(await t.page.textContent('#status'), /Playing: Welcome tone/); assert.equal(await t.page.textContent('#play'), '❚❚ Pause');
      assert.equal(await t.page.evaluate(() => document.querySelectorAll('audio').length), 1);
      await t.page.click('#play'); await t.page.waitForFunction(() => document.getElementById('audio').paused && document.getElementById('play').textContent === '▶ Play');
      assert.deepEqual(t.rec.errors, []);
    } finally { await t.close(); }
  });

  await check('theater · KARAOKE: the lit line and the lit word are the right ones at t (words from the real timing file)', async () => {
    const t = await open(browser, base + '/theater/');
    try {
      await t.page.click(tab('welcome-tone')); await t.page.waitForSelector('#lines li'); await playNow(t.page, 100);
      const words = (await (await fetch(base + '/theater/data/transcripts/welcome-tone.words.json')).json()).words;
      for (const [at, line] of [[0.2, 0], [1.99, 0], [3.1, 1], [3.9, 1], [4.2, 2], [5.7, 2]]) {
        await seekPaused(t.page, at);
        assert.equal(await nowLine(t.page), line, `line at ${at}`);
        const cueLo = [0, 2, 4][line]; const cueHi = [2, 4, 6][line];
        const exp = words.filter((w) => w.s >= cueLo - 0.05 && w.s <= cueHi && w.s <= at).pop();
        assert.equal(await nowWord(t.page), exp ? exp.w : null, `word at ${at}`);
      }
      await seekPaused(t.page, 3.1);
      const past = await t.page.$$eval('#lines li', (els) => els.map((e) => e.classList.contains('is-past'))); assert.deepEqual(past, [true, false, false], 'earlier lines are marked past');
      const sung = await t.page.$$eval('#lines li[data-i="1"] .w', (els) => els.map((e) => e.classList.contains('is-sung') || e.classList.contains('is-now'))); assert.ok(sung.filter(Boolean).length >= 2 && !sung[sung.length - 1], 'the words up to now are lit, the rest are not');
      // a channel with captions but no word timing lights whole lines
      await t.page.click(tab('second-tone')); await t.page.waitForFunction(() => document.querySelectorAll('#lines li').length === 3); await playNow(t.page, 100);
      await seekPaused(t.page, 2.0); assert.equal(await nowLine(t.page), 1); assert.equal(await t.page.evaluate(() => document.querySelectorAll('#lines .w').length), 0, 'no words, no word spans');
      await seekPaused(t.page, 4.9); assert.equal(await nowLine(t.page), 2);
      assert.deepEqual(t.rec.errors, []);
    } finally { await t.close(); }
  });

  await check('theater · tap-to-seek: a tap on a transcript line jumps there and plays', async () => {
    const t = await open(browser, base + '/theater/');
    try {
      await t.page.click(tab('welcome-tone')); await t.page.waitForSelector('#lines li');
      await t.page.click('#lines li[data-i="2"] button');
      await t.page.waitForFunction(() => { const a = document.getElementById('audio'); return a.currentTime >= 3.9 && !a.paused; }, null, { timeout: 8000 });
      assert.equal(await nowLine(t.page), 2);
      const ct = await t.page.evaluate(() => document.getElementById('audio').currentTime); assert.ok(ct >= 3.9 && ct < 5.9, String(ct));
    } finally { await t.close(); }
  });

  await check('theater · DEEP LINK ?channel=X&t=3 cues the channel with zero requests, then Play seeks there and lights the right line', async () => {
    const t = await open(browser, base + '/theater/?channel=second-tone&t=3');
    try {
      onlyStatic(t.rec, ['/theater/', '/theater/css/theater.css', '/theater/js/theater.js', '/theater/js/karaoke.js', '/theater/js/guard.js']);
      assert.equal(await t.page.getAttribute(tab('second-tone'), 'aria-selected'), 'true'); assert.match(await t.page.textContent('#card'), /Cued at 0:03/);
      await t.page.click('#play');
      await t.page.waitForFunction(() => { const a = document.getElementById('audio'); return a.readyState >= 2 && a.currentTime >= 2.95; }, null, { timeout: 8000 });
      await t.page.waitForFunction(() => document.querySelector('#lines li.is-now'), null, { timeout: 5000 });
      assert.equal(await nowLine(t.page), 1, 'the line spanning 1.8–3.4 s');
      assert.match(new URL(t.page.url()).search, /channel=second-tone/);
    } finally { await t.close(); }
    const far = await open(browser, base + '/theater/?channel=second-tone&t=9999');
    try { await far.page.click('#play'); await far.page.waitForFunction(() => document.getElementById('audio').readyState >= 1, null, { timeout: 8000 }); await far.page.waitForTimeout(300); const ct = await far.page.evaluate(() => document.getElementById('audio').currentTime); assert.ok(ct <= 5.01, `clamped to the recording (${ct})`); } finally { await far.close(); }
    const bad = await open(browser, base + '/theater/?channel=..%2Fetc&t=-4&hall=%3Cscript%3E');
    try { assert.equal(await bad.page.getAttribute(tab('welcome-tone'), 'aria-selected'), 'true', 'hostile parameters are ignored'); assert.deepEqual(bad.rec.errors, []); } finally { await bad.close(); }
  });

  await check('theater · NOT CONSENTED = NOT REACHABLE: notes, "not hosted yet" and "taken down" show their state, offer no player, request nothing, and no file exists to guess', async () => {
    const t = await open(browser, base + '/theater/');
    try {
      for (const [id, words] of [['notes-demo', 'Notes only'], ['pending-demo', 'Consent confirmed'], ['takedown-demo', 'Taken down on request']]) {
        const m = t.rec.mark();
        await t.page.click(tab(id)); await t.page.waitForTimeout(250);
        assert.equal(await visible(t.page, '#controls'), false, `${id}: no controls`); assert.equal(await visible(t.page, '#play'), false);
        assert.match(await t.page.textContent('#card'), new RegExp(words), id);
        assert.deepEqual(t.rec.since(m), [], `${id}: not one request`);
        await t.page.click('#stage'); await t.page.keyboard.press('Enter'); await t.page.keyboard.press('Space');
        assert.equal(await t.page.evaluate(() => { const b = document.getElementById('play'); b.click(); return document.querySelectorAll('audio[src],video[src]').length; }), 0, `${id}: even a scripted click on the hidden button plays nothing`);
        assert.deepEqual(t.rec.since(m), [], `${id}: still nothing requested`);
        assert.ok(!(await stripInert(t.page)).match(/\.wav|\.mp3|\/media\//), `${id}: no media path anywhere in the live page`);
      }
      const guessed = await t.page.evaluate(async () => { const out = {}; for (const f of ['notes-demo', 'pending-demo', 'takedown-demo', 'welcome-tone']) { const r = await fetch(`/theater/media/${f}.wav`, { method: 'HEAD' }); out[f] = r.status; } return out; });
      assert.deepEqual(guessed, { 'notes-demo': 404, 'pending-demo': 404, 'takedown-demo': 404, 'welcome-tone': 200 }, 'a guessed URL finds nothing for any item that is not published');
      const bodies = t.rec.responses.map((r) => r.body).join('\n'); for (const f of ['notes-demo', 'pending-demo', 'takedown-demo']) assert.ok(!bodies.includes(`${f}.wav`), `${f} is in no data the page fetched`);
    } finally { await t.close(); }
  });

  await check('theater · HOSTILE DATA: a hand-edited channel list that tries to smuggle media (other origin, private, no yes, javascript:, revoked) gets nothing played or requested', async () => {
    env.servers.other.requests.length = 0;
    const t = await open(browser, base + '/theater/hostile.html');
    try {
      assert.equal(await t.page.evaluate(() => document.querySelectorAll('#dial [role=tab]').length), 11, 'private is dropped entirely; the others stay, in words');
      const hostile = ['h-notes', 'h-noyes', 'h-pending', 'h-evil-js', 'h-evil-origin', 'h-revoked'];
      for (const id of hostile) {
        await t.page.click(tab(id)); await t.page.waitForTimeout(150);
        assert.equal(await visible(t.page, '#controls'), false, `${id} has no player`);
        await t.page.evaluate(() => document.getElementById('play').click()); await t.page.keyboard.press('Space');
      }
      for (const id of ['h-pending', 'h-evil-origin']) { await t.page.goto(`${base}/theater/hostile.html?channel=${id}&t=5`); await t.page.waitForTimeout(300); assert.equal(await visible(t.page, '#controls'), false); await t.page.evaluate(() => document.getElementById('play').click()); }
      await t.page.waitForTimeout(400);
      const bad = t.rec.requests.filter((r) => /secret|pending-own|:18422|javascript/.test(r.url)); assert.deepEqual(bad.map((r) => r.url), [], 'not one request for any smuggled URL');
      assert.equal(env.servers.other.requests.length, 0, 'the other origin saw nothing');
      const live = await stripInert(t.page); for (const needle of ['secret.wav', 'secret-own', 'pending-own', 'javascript:', 'Hidden private title XYZ']) assert.ok(!live.includes(needle), `the live page contains ${needle}`);
      assert.equal(await t.page.evaluate(() => document.querySelectorAll('audio[src],video[src]').length), 0);
      assert.match(await t.page.evaluate(() => document.querySelector('#dial [data-id="h-noyes"]').innerText), /Consent record incomplete/);
      assert.deepEqual(t.rec.errors, []);
    } finally { await t.close(); }
  });

  await check('theater · the page cannot talk to another origin at all (Content-Security-Policy), and one that tries is refused before it leaves', async () => {
    env.servers.other.requests.length = 0;
    const t = await open(browser, base + '/theater/');
    try {
      const r = await t.page.evaluate(async (u) => { const out = {}; try { await fetch(u, { mode: 'no-cors' }); out.fetch = 'allowed'; } catch (e) { out.fetch = e.name; } const img = new Image(); out.img = await new Promise((res) => { img.onload = () => res('loaded'); img.onerror = () => res('blocked'); img.src = u; }); try { const a = new Audio(u); await a.play(); out.audio = 'played'; } catch (e) { out.audio = e.name; } return out; }, `http://127.0.0.1:${PORTS.other}/secret.wav`);
      assert.deepEqual(r, { fetch: 'TypeError', img: 'blocked', audio: r.audio }); assert.notEqual(r.audio, 'played');
      assert.ok(t.rec.csp.length >= 2, 'the browser logged its refusals'); assert.equal(env.servers.other.requests.length, 0, 'nothing reached the other origin');
    } finally { await t.close(); }
  });

  await check('theater · keyboard: arrows move between channels, Home/End jump, Space and Enter drive Play; only one recording at a time', async () => {
    const t = await open(browser, base + '/theater/');
    try {
      await t.page.focus(tab('welcome-tone'));
      await t.page.keyboard.press('ArrowDown'); assert.equal(await t.page.getAttribute(tab('second-tone'), 'aria-selected'), 'true'); assert.equal(await t.page.evaluate(() => document.activeElement.dataset.id), 'second-tone');
      await t.page.keyboard.press('End'); assert.equal(await t.page.getAttribute(tab('takedown-demo'), 'aria-selected'), 'true');
      await t.page.keyboard.press('Home'); assert.equal(await t.page.getAttribute(tab('welcome-tone'), 'aria-selected'), 'true');
      await t.page.keyboard.press('ArrowUp'); assert.equal(await t.page.getAttribute(tab('takedown-demo'), 'aria-selected'), 'true', 'wraps');
      await t.page.keyboard.press('Home');
      await t.page.focus('#play'); await t.page.keyboard.press('Enter'); await t.page.waitForFunction(() => !document.getElementById('audio').paused, null, { timeout: 8000 });
      await t.page.keyboard.press('Space'); await t.page.waitForFunction(() => document.getElementById('audio').paused);
      // one voice at a time: another player on the page steps in, ours steps back — and the other way round
      await t.page.evaluate(() => { const a = document.createElement('audio'); a.id = 'other'; a.src = '/theater/media/second-tone.wav'; document.body.append(a); });
      await playNow(t.page, 200); // let our own 'play' event land before the other player starts (two taps never share a millisecond)
      await t.page.evaluate(() => document.getElementById('other').play()); await t.page.waitForFunction(() => document.getElementById('audio').paused && !document.getElementById('other').paused, null, { timeout: 5000 });
      await t.page.click('#play'); await t.page.waitForFunction(() => !document.getElementById('audio').paused && document.getElementById('other').paused, null, { timeout: 5000 });
      await t.page.waitForTimeout(250);
      // switching channels stops the recording and drops its source
      await t.page.click(tab('second-tone')); assert.equal(await t.page.evaluate(() => document.getElementById('audio').getAttribute('src')), null); assert.equal(await t.page.evaluate(() => document.getElementById('audio').paused), true);
    } finally { await t.close(); }
  });

  await check('theater · Share copies a link that reopens this channel at this moment', async () => {
    const t = await open(browser, base + '/theater/', { permissions: ['clipboard-read', 'clipboard-write'] });
    try {
      await t.page.click(tab('second-tone')); await t.page.waitForSelector('#lines li'); await playNow(t.page, 200); await seekPaused(t.page, 3.2);
      await t.page.click('#share'); await t.page.waitForTimeout(300);
      const st = await t.page.textContent('#status'); assert.match(st, /Link copied|Copy this address/);
      const url = new URL(t.page.url()); assert.equal(url.searchParams.get('channel'), 'second-tone'); assert.equal(url.searchParams.get('t'), '3');
    } finally { await t.close(); }
  });

  await check('theater · 390 px phone: no sideways scroll, every control on screen and big enough, the transcript readable', async () => {
    const t = await open(browser, base + '/theater/', { viewport: { width: 390, height: 844 }, mobile: true });
    try {
      await t.page.click(tab('welcome-tone')); await t.page.waitForSelector('#lines li');
      const m = await t.page.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: innerWidth, small: [...document.querySelectorAll('button,a[href],input,select,[role=tab]')].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && (r.height < 24 || r.width < 24) && getComputedStyle(e).display !== 'inline'; }).map((e) => e.id || e.tagName), off: [...document.querySelectorAll('button,a[href],input,select,[role=tab]')].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && (r.right > innerWidth + 1 || r.left < -1); }).map((e) => e.id || e.className), play: document.getElementById('play').getBoundingClientRect().toJSON() }));
      assert.ok(m.sw <= m.iw + 1, `sideways scroll: ${m.sw} > ${m.iw}`); assert.deepEqual(m.off, [], 'nothing hangs off the screen'); assert.deepEqual(m.small, [], 'tap targets of at least 24 px'); assert.ok(m.play.width >= 100 && m.play.height >= 44);
      assert.ok(await visible(t.page, '#karaoke')); await playNow(t.page, 300); assert.equal(await nowLine(t.page) >= 0, true);
      assert.ok((await t.page.evaluate(() => document.documentElement.scrollWidth)) <= 391);
    } finally { await t.close(); }
  });

  await check('theater · reduced motion stills every animation (the equalizer included)', async () => {
    const t = await open(browser, base + '/theater/', { reducedMotion: 'reduce' });
    try {
      await t.page.click(tab('welcome-tone')); await playNow(t.page, 600);
      assert.equal(await t.page.evaluate(() => document.getAnimations().length), 0, 'no CSS animation or transition is running');
      assert.equal(await t.page.evaluate(() => getComputedStyle(document.querySelector('.eq i')).animationName), 'none');
    } finally { await t.close(); }
    const m = await open(browser, base + '/theater/');
    try { await m.page.click(tab('welcome-tone')); await playNow(m.page, 400); assert.ok(await m.page.evaluate(() => document.getAnimations().length) > 0, 'control: with motion allowed the equalizer does animate'); } finally { await m.close(); }
  });

  await check('theater · axe: 0 serious or critical violations (idle, playing with a transcript, notes only, taken down, phone)', async () => {
    if (!env.axe) throw new Error('axe-core was not found (set AXE_PATH)');
    for (const [label, vp, mobile, act] of [['idle desktop', { width: 1280, height: 800 }, false, null], ['playing + transcript', { width: 1280, height: 800 }, false, async (p) => { await p.click(tab('welcome-tone')); await p.waitForSelector('#lines li'); await playNow(p, 300); }], ['notes only', { width: 1280, height: 800 }, false, (p) => p.click(tab('notes-demo'))], ['taken down', { width: 1280, height: 800 }, false, (p) => p.click(tab('takedown-demo'))], ['phone', { width: 390, height: 844 }, true, async (p) => { await p.click(tab('second-tone')); await p.waitForSelector('#lines li'); }]]) {
      const t = await open(browser, base + '/theater/', { viewport: vp, mobile });
      try { if (act) await act(t.page); await t.page.waitForTimeout(200); const r = await axe(t.page); assert.deepEqual(r.bad, [], `${label}: ${JSON.stringify(r.bad)}`); } finally { await t.close(); }
    }
  });

  if (env.video) {
    await check('theater · VIDEO channel: the film element appears only on Play, ranges are requested, time advances, the audio element stays empty', async () => {
      const v = env.servers.video; const t = await open(browser, v.url + '/theater/');
      try {
        const id = env.video; await t.page.click(tab(id)); await t.page.waitForTimeout(200);
        assert.equal(await visible(t.page, '#video'), false, 'hidden until Play'); assert.equal(await t.page.evaluate(() => document.getElementById('video').getAttribute('src')), null);
        const m = t.rec.mark(); await t.page.click('#play');
        await t.page.waitForFunction(() => { const x = document.getElementById('video'); return x.currentTime > 0.3 && !x.paused; }, null, { timeout: 10000 });
        assert.ok(t.rec.since(m).some((r) => r.url.endsWith('.webm') && r.range), 'a ranged request for the film'); assert.equal(await visible(t.page, '#video'), true);
        assert.equal(await t.page.evaluate(() => document.getElementById('audio').getAttribute('src')), null);
        const r = await axe(t.page); assert.deepEqual(r.bad, []);
      } finally { await t.close(); }
    });
  } else skip('theater · video channel', 'ffmpeg with libvpx/libopus is not available to make a tiny WebM');

  await check('the TEMPLATE, served exactly where it lives (templates/theater), loads with zero requests and plays', async () => {
    const t = await open(browser, env.servers.templates.url + '/theater/');
    try {
      onlyStatic(t.rec, STATIC);
      await t.page.click(tab('welcome-tone')); await t.page.waitForSelector('#lines li'); await playNow(t.page, 300);
      assert.equal(await nowLine(t.page) >= 0, true); assert.deepEqual(t.rec.errors, []);
    } finally { await t.close(); }
  });

  await check('theater · two halls: hall tabs filter the channels; ?hall= deep link; a hall change is a tap (still no recording requested)', async () => {
    const lv = env.servers.live; const t = await open(browser, lv.url + '/theater/');
    try {
      assert.equal(await visible(t.page, '#halls'), true); assert.deepEqual(await t.page.$$eval('#halls [role=tab]', (e) => e.map((x) => x.textContent)), ['Main', 'Second']);
      assert.equal(await t.page.evaluate(() => document.querySelectorAll('#dial [role=tab]').length), 5, 'only the main hall’s channels');
      const m = t.rec.mark(); await t.page.click('#halls [data-hall="second"]'); await t.page.waitForTimeout(200);
      assert.deepEqual(await t.page.$$eval('#dial [role=tab]', (e) => e.map((x) => x.dataset.id)), ['second-hall-note']); assert.equal(await t.page.getAttribute('#halls [data-hall="second"]', 'aria-selected'), 'true');
      assert.deepEqual(t.rec.since(m), []); assert.match(new URL(t.page.url()).search, /hall=second/);
    } finally { await t.close(); }
    const d = await open(browser, lv.url + '/theater/?hall=second'); try { assert.deepEqual(await d.page.$$eval('#dial [role=tab]', (e) => e.map((x) => x.dataset.id)), ['second-hall-note']); } finally { await d.close(); }
  });
  // ── X-hardening · DOOR-5 ─────────────────────────────────────────────────────────────────────────────────────────
  await check('theater · DOOR-5: a hostile caption file (100 kB of unclosed "<", a run of 100 kB, an ambiguous voice tag) does not freeze the page — the honest line appears at once and the main thread never stops', async () => {
    const t = await open(browser, base + '/theater/bomb.html');
    try {
      await t.page.evaluate(() => { window.__gap = 0; let last = performance.now(); setInterval(() => { const n = performance.now(); window.__gap = Math.max(window.__gap, n - last); last = n; }, 20); });
      await t.page.click(tab('welcome-tone'));
      await t.page.waitForFunction(() => [...document.querySelectorAll('#lines li')].some((li) => /a real line of the talk/.test(li.textContent)), null, { timeout: 5000 });
      const gap = await t.page.evaluate(() => window.__gap); assert.ok(gap < 2500, `the longest stand-still of the page was ${Math.round(gap)} ms (the old code stood still for 7 s and more)`);
      assert.equal(await t.page.evaluate(() => document.querySelectorAll('#lines li').length), 4, 'four cues, none of them lost');
      assert.deepEqual(t.rec.errors, []);
    } finally { await t.close(); }
  });

  await check('theater · DOOR-5: a transcript is read only up to the 256 kB the kit itself accepts — one that never ends, and one that declares more, are refused in words, and the page hangs up', async () => {
    const t = await open(browser, base + '/theater/bomb.html');
    try {
      await t.page.click(tab('second-tone'));
      await t.page.waitForFunction(() => /larger than the 256 kB/.test(document.getElementById('k-note').textContent), null, { timeout: 6000 });
      await t.page.waitForFunction(() => document.querySelectorAll('#lines li').length === 0);
      const st = env.hostile.captions; assert.ok(st, 'the endless route was asked');
      await t.page.waitForTimeout(400); const wrote = st.sent; await t.page.waitForTimeout(300);
      assert.equal(st.closed, true, 'the page closed the connection'); assert.equal(st.sent, wrote, 'and the server stopped writing (what it had already written sits in socket buffers, not in the page)');
      assert.equal(await visible(t.page, '#k-load'), false, 'no "try again" for a file that will be too large again');
      await t.page.click(tab('h-huge'));
      await t.page.waitForFunction(() => /larger than the 256 kB/.test(document.getElementById('k-note').textContent) && !document.querySelector('#lines li'), null, { timeout: 5000 });
      assert.deepEqual(t.rec.errors, []);
    } finally { await t.close(); }
  });
  void rec0;
}
