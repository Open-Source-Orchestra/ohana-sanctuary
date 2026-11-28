// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// Browser suite · the 📺 button (tv.js): it never covers words, stays where it stands, carries a tiny ✕, never autoplays, asks for
// nothing before a tap, closes on Esc, stills under reduced motion. Judged by an independent probe (lib.mjs · PROBE).
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { check, open, axe, onlyStatic, probe, rectOf, visible } from './lib.mjs';
import { PORTS } from './env.mjs';

const ROOT = '#ohana-tv';
const state = (page) => page.getAttribute(ROOT, 'data-state');
const settle = async (page, want, ms = 4000) => { await page.waitForFunction((w) => { const r = document.getElementById('ohana-tv'); return r && r.dataset.state === w; }, want, { timeout: ms }); await page.waitForTimeout(150); };
const COUNT_AUDIO = () => { window.__media = { ctor: 0, play: 0 }; const A = window.Audio; window.Audio = function () { window.__media.ctor++; return new A(...arguments); }; window.Audio.prototype = A.prototype; const p = HTMLMediaElement.prototype.play; HTMLMediaElement.prototype.play = function () { window.__media.play++; return p.apply(this, arguments); }; };
const dotRect = (r) => ({ left: r.left + r.width / 2 - 12, top: r.top + r.height / 2 - 12, width: 24, height: 24 });
const PAGES = ['host-clear', 'host-text', 'host-ctrl', 'host-scroll', 'host-media'];
/** the TV's state, once it has stopped changing (the probe runs a moment after the script mounts) */
const stable = async (page, ms = 5000) => { const t0 = Date.now(); let last = null, n = 0; while (Date.now() - t0 < ms) { const s = await page.evaluate(() => { const r = document.getElementById('ohana-tv'); return r ? r.dataset.state : null; }); if (s && s === last) { if (++n >= 4) return s; } else { last = s; n = 0; } await page.waitForTimeout(120); } throw new Error(`the TV state never settled (last: ${last})`); };

export async function tvSuite(env, browser) {
  const base = env.servers.main.url; const main = env.servers.main;
  const hostHtml = (attrs) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>host</title><style>body{margin:0;font:16px/1.6 Georgia,serif}main{max-width:560px;margin:0 0 0 24px;padding:24px 0}</style></head><body><main><h1>A host page</h1><p>Hostile lists, honest page.</p></main><script src="/theater/tv.js" ${attrs} async></script></body></html>`;
  await writeFile(join(env.paths.main, 'host/host-hostile-lists.html'), hostHtml('data-channels="/__hostile/channels" data-tracks="/__hostile/tracks"'));
  await writeFile(join(env.paths.main, 'host/host-endless-list.html'), hostHtml('data-channels="/__hostile/endless-list"'));
  await writeFile(join(env.paths.main, 'host/host-foreign.html'), `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>foreign theater</title></head><body><main><h1>Pointing the TV at another origin</h1><p>The button must refuse.</p></main><script src="/theater/tv.js" data-theater="http://127.0.0.1:${PORTS.other}/" async></script></body></html>\n`);

  await check('tv · on clear ground: full size, nothing loads but the page and tv.js, a tiny ✕, no words and no control under it, no audio object exists', async () => {
    const t = await open(browser, `${base}/host/host-clear.html`, { init: COUNT_AUDIO });
    try {
      onlyStatic(t.rec, ['/host/host-clear.html', '/theater/tv.js']);
      assert.equal(await state(t.page), 'full'); assert.equal(await visible(t.page, '.tv-btn'), true);
      const x = await rectOf(t.page, '.tv-x'); assert.ok(x.width >= 20 && x.width <= 26 && x.height >= 20 && x.height <= 26, `a tiny ✕ with a real hit area: ${x.width}×${x.height}`); assert.equal(await visible(t.page, '.tv-x'), true);
      assert.match(await t.page.getAttribute('.tv-x', 'aria-label'), /away/); assert.equal(await t.page.textContent('.tv-x'), '✕');
      const r = await rectOf(t.page, ROOT); assert.deepEqual([r.width, r.height, r.right], [88, 78, 1280]); assert.ok(Math.abs(r.top + r.height / 2 - 400) <= 1);
      assert.deepEqual(await probe(t.page, r, ROOT), { text: [], control: [] }, 'clear ground');
      assert.deepEqual(await t.page.evaluate(() => window.__media), { ctor: 0, play: 0 }, 'no audio object, no play(), before a tap');
      assert.equal(await t.page.evaluate(() => document.querySelectorAll('audio,video').length), 0);
      assert.equal(await t.page.evaluate(() => !!window.__osoTV && !!window.__ohanaTV && typeof window.OhanaTV.open === 'function'), true, 'sets the flag the frames look for (unless: window.__osoTV)');
      assert.deepEqual(t.rec.errors, []); assert.deepEqual(t.rec.csp, []);
    } finally { await t.close(); }
  });

  await check('tv · words under it ⇒ it FOLDS IN PLACE into a tiny dot (same box, same anchor); it is never drawn over the words', async () => {
    const clear = await open(browser, `${base}/host/host-clear.html`); const c = await rectOf(clear.page, ROOT); await clear.close();
    const t = await open(browser, `${base}/host/host-text.html`);
    try {
      await settle(t.page, 'folded'); const r = await rectOf(t.page, ROOT);
      assert.deepEqual(r, c, 'the box did not move or change size: it stays where it stands');
      assert.equal(await visible(t.page, '.tv-btn'), false); assert.equal(await visible(t.page, '.tv-x'), false); assert.equal(await visible(t.page, '.tv-dot'), true);
      const d = await rectOf(t.page, '.tv-dot'); assert.deepEqual([d.width, d.height], [24, 24]); assert.ok(Math.abs(d.left + 12 - (r.left + r.width / 2)) <= 1 && Math.abs(d.top + 12 - (r.top + r.height / 2)) <= 1, 'the dot stands where the TV stood');
      assert.equal((await probe(t.page, dotRect(r), ROOT)).control.length, 0, 'the dot is on no page control');
      // the control experiment: the FULL box really would have covered words here
      assert.ok((await probe(t.page, r, ROOT)).text.length > 0, 'the page has words under the TV’s box, so folding was right');
      // and the box does not steal clicks from the words around it
      assert.equal(await t.page.evaluate((rr) => { const e = document.elementFromPoint(rr.left + 6, rr.top + 6); return !!e && !e.closest('#ohana-tv'); }, r), true);
      assert.match(await t.page.getAttribute('.tv-dot', 'aria-label'), /Bring back/);
    } finally { await t.close(); }
  });

  await check('tv · a page control under it ⇒ the dot would sit on a control ⇒ it is simply not there for this view (and never blocks the control)', async () => {
    const t = await open(browser, `${base}/host/host-ctrl.html`);
    try {
      await settle(t.page, 'gone');
      for (const s of ['.tv-btn', '.tv-x', '.tv-dot']) assert.equal(await visible(t.page, s), false, s);
      assert.equal(await t.page.evaluate(() => { const b = document.getElementById('chat').getBoundingClientRect(); const e = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2); return e && e.id; }), 'chat', 'the page’s own button is on top and clickable');
      await t.page.click('#chat'); assert.deepEqual(t.rec.errors, []);
    } finally { await t.close(); }
  });

  await check('tv · scrolling: full on clear ground, folded when words arrive under it, full again when they pass — the box never moves', async () => {
    const t = await open(browser, `${base}/host/host-scroll.html`);
    try {
      await settle(t.page, 'full'); const r0 = await rectOf(t.page, ROOT); assert.deepEqual(await probe(t.page, r0, ROOT), { text: [], control: [] });
      await t.page.evaluate(() => window.scrollTo(0, 1250)); await settle(t.page, 'folded'); assert.deepEqual(await rectOf(t.page, ROOT), r0);
      await t.page.evaluate(() => window.scrollTo(0, 0)); await settle(t.page, 'full'); assert.deepEqual(await rectOf(t.page, ROOT), r0);
      await t.page.evaluate(() => window.scrollTo(0, 1250)); await settle(t.page, 'folded');
      await t.page.click('.tv-dot'); assert.equal(await state(t.page), 'full', 'a tap on the dot brings it back (the visitor asked)'); assert.equal(await t.page.evaluate(() => document.activeElement.className), 'tv-btn');
      await t.page.waitForTimeout(500); assert.equal(await state(t.page), 'full', 'and it stays until the next scroll, even over words');
      await t.page.evaluate(() => window.scrollBy(0, 40)); await settle(t.page, 'folded');
      assert.deepEqual(t.rec.errors, []);
    } finally { await t.close(); }
  });

  await check('tv · the tiny ✕ puts it away for the visit; a dot remains; a reload keeps it away; a tap on the dot brings it back', async () => {
    const t = await open(browser, `${base}/host/host-clear.html`);
    try {
      await t.page.click('.tv-x'); assert.equal(await state(t.page), 'closed'); assert.equal(await visible(t.page, '.tv-btn'), false); assert.equal(await visible(t.page, '.tv-dot'), true);
      assert.equal(await t.page.evaluate(() => sessionStorage.getItem('ohana-tv:closed')), '1'); assert.equal(await t.page.evaluate(() => localStorage.length + document.cookie.length), 0, 'no cookies, no local storage');
      await t.page.evaluate(() => window.scrollTo(0, 300)); await t.page.waitForTimeout(500); assert.equal(await state(t.page), 'closed', 'a probe never undoes the visitor’s ✕');
      await t.page.reload({ waitUntil: 'load' }); await t.page.waitForTimeout(600); assert.equal(await state(t.page), 'closed');
      await t.page.click('.tv-dot'); assert.equal(await state(t.page), 'full'); assert.equal(await t.page.evaluate(() => sessionStorage.getItem('ohana-tv:closed')), null);
    } finally { await t.close(); }
    const k = await open(browser, `${base}/host/host-clear.html`);
    try { await k.page.focus('.tv-x'); await k.page.keyboard.press('Enter'); assert.equal(await state(k.page), 'closed', 'the ✕ works from the keyboard'); } finally { await k.close(); }
  });

  await check('tv · the first tap opens a dialog and fetches the channel list and the tracks (text) — not one recording; Esc, ✕, and a click outside all close it', async () => {
    const t = await open(browser, `${base}/host/host-clear.html`, { init: COUNT_AUDIO });
    try {
      const n0 = main.requests.length; const m = t.rec.mark();
      await t.page.click('.tv-btn'); await t.page.waitForFunction(() => document.querySelectorAll('.tv-ch a').length >= 4 && !document.querySelector('.tv-music').hidden, null, { timeout: 5000 });
      assert.equal(await visible(t.page, '.tv-panel'), true); assert.equal(await t.page.getAttribute('.tv-panel', 'role'), 'dialog'); assert.equal(await t.page.getAttribute('.tv-btn', 'aria-expanded'), 'true');
      assert.equal(await t.page.evaluate(() => document.activeElement.className), 'tv-close', 'focus moves into the dialog');
      assert.deepEqual(t.rec.paths(m).sort(), ['/radio/radio.json', '/theater/data/channels.json'], 'the lists, nothing else'); assert.ok(main.requests.slice(n0).every((r) => !/\.(wav|mp3|vtt)/.test(r.url)));
      assert.deepEqual(await t.page.$$eval('.tv-ch a', (a) => a.map((x) => x.textContent.replace(/\s+/g, ' ').trim())), ['1Welcome tone · a synthetic sample', '2Second tone · captions without word timing', '3A gathering whose recording stays private · notes only', '4A recording whose yes is on record · not hosted yet'], 'revoked is not listed; non-published are labelled');
      assert.deepEqual(await t.page.$$eval('.tv-ch a', (a) => a.map((x) => x.getAttribute('href'))), ['/theater/?channel=welcome-tone', '/theater/?channel=second-tone', '/theater/?channel=notes-demo', '/theater/?channel=pending-demo'].map((p) => `${base}${p}`));
      assert.equal(await t.page.getAttribute('.tv-enter', 'href'), `${base}/theater/`);
      assert.deepEqual(await t.page.evaluate(() => window.__media), { ctor: 0, play: 0 }, 'opening it plays nothing');
      assert.equal(await t.page.evaluate(() => document.querySelector('.tv-track b').textContent), 'Sunrise tone'); assert.ok(!(await t.page.textContent('.tv-music')).includes('waiting for its yes'), 'a held track is not offered');
      await t.page.keyboard.press('Escape'); assert.equal(await visible(t.page, '.tv-panel'), false); assert.equal(await t.page.getAttribute('.tv-btn', 'aria-expanded'), 'false'); assert.equal(await t.page.evaluate(() => document.activeElement.className), 'tv-btn', 'focus returns to the button');
      await t.page.click('.tv-btn'); await t.page.click('.tv-close'); assert.equal(await visible(t.page, '.tv-panel'), false);
      await t.page.click('.tv-btn'); await t.page.mouse.click(300, 600); assert.equal(await visible(t.page, '.tv-panel'), false, 'a click outside closes');
      const again = t.rec.mark(); await t.page.click('.tv-btn'); await t.page.waitForTimeout(300); assert.deepEqual(t.rec.since(again), [], 'the lists are fetched once');
      assert.deepEqual(t.rec.errors, []);
    } finally { await t.close(); }
  });

  await check('tv · music comes out of the TV only after ▶, only consented tracks, one voice at a time (it steps back for another player and silences it when it starts)', async () => {
    const t = await open(browser, `${base}/host/host-media.html`, { init: COUNT_AUDIO });
    try {
      await t.page.click('.tv-btn'); await t.page.waitForFunction(() => !document.querySelector('.tv-music').hidden);
      const n0 = main.requests.length;
      await t.page.click('.tv-play'); await t.page.waitForFunction(() => window.__media.play >= 1 && document.getElementById('ohana-tv').classList.contains('is-playing'), null, { timeout: 8000 });
      await t.page.waitForTimeout(500);
      assert.ok(main.requests.slice(n0).some((r) => r.url === '/radio/media/sunrise-tone.wav' && /^bytes=/.test(r.range)), JSON.stringify(main.requests.slice(n0)));
      assert.equal(await t.page.getAttribute('.tv-play', 'aria-label'), 'Pause the music'); assert.equal(await t.page.evaluate(() => window.__media.ctor), 1);
      // another player on the page starts: the TV steps back
      await t.page.evaluate(() => document.getElementById('other').play()); await t.page.waitForFunction(() => !document.getElementById('ohana-tv').classList.contains('is-playing') && !document.getElementById('other').paused, null, { timeout: 5000 });
      // the TV starts: the other player is silenced
      await t.page.waitForTimeout(300); await t.page.click('.tv-play'); await t.page.waitForFunction(() => document.getElementById('other').paused && document.getElementById('ohana-tv').classList.contains('is-playing'), null, { timeout: 5000 });
      await t.page.click('.tv-next'); await t.page.waitForFunction(() => document.querySelector('.tv-track b').textContent === 'Evening tone');
      await t.page.waitForTimeout(500); assert.ok(main.requests.slice(n0).some((r) => r.url === '/radio/media/evening-tone.wav'));
      assert.ok(!main.requests.slice(n0).some((r) => /held-demo/.test(r.url)), 'the held track is never requested');
      await t.page.click('.tv-play'); await t.page.waitForFunction(() => !document.getElementById('ohana-tv').classList.contains('is-playing'));
      assert.deepEqual(t.rec.errors, []);
    } finally { await t.close(); }
  });

  await check('tv · reduced motion stills it (the bobbing set, the notes, the shine, the equalizer) — and with motion allowed it does animate', async () => {
    const r = await open(browser, `${base}/host/host-clear.html`, { reducedMotion: 'reduce' });
    try { assert.equal(await r.page.evaluate(() => document.getAnimations().length), 0); await r.page.click('.tv-btn'); await r.page.waitForFunction(() => !document.querySelector('.tv-music').hidden); await r.page.click('.tv-play'); await r.page.waitForFunction(() => document.getElementById('ohana-tv').classList.contains('is-playing')); await r.page.waitForTimeout(400); assert.equal(await r.page.evaluate(() => document.getAnimations().length), 0, 'still while the music plays'); assert.equal(await r.page.evaluate(() => getComputedStyle(document.querySelector('.tv-set')).animationName), 'none'); assert.equal(await visible(r.page, '.tv-note'), false); } finally { await r.close(); }
    const m = await open(browser, `${base}/host/host-clear.html`);
    try { assert.ok(await m.page.evaluate(() => document.getAnimations().filter((a) => a.effect.target.closest('#ohana-tv')).length) > 0, 'control: the set bobs when motion is allowed'); await m.page.waitForFunction(() => document.getAnimations().filter((a) => a.effect.target.closest('#ohana-tv')).length === 0, null, { timeout: 30000, polling: 250 }); /* it comes to rest by itself: a few bobs, once — no endless loop */ } finally { await m.close(); }
  });

  await check('tv · AUDIT: on every host page, desktop and phone — a full TV covers no words and no control; a dot sits on no control; the box is the same everywhere', async () => {
    const boxes = [];
    for (const [name, vp, mobile] of [['desktop', { width: 1280, height: 800 }, false], ['phone', { width: 390, height: 844 }, true]]) {
      for (const p of PAGES) {
        const t = await open(browser, `${base}/host/${p}.html`, { viewport: vp, mobile });
        try {
          const s = await stable(t.page); const r = await rectOf(t.page, ROOT); boxes.push(`${name} ${r.width}x${r.height} ${Math.round(r.right)}`);
          if (s === 'full') assert.deepEqual(await probe(t.page, r, ROOT), { text: [], control: [] }, `${name} ${p}: a full TV covers nothing`);
          else if (s === 'folded' || s === 'closed') { assert.equal((await probe(t.page, dotRect(r), ROOT)).control.length, 0, `${name} ${p}: the dot is on no control`); assert.equal(await visible(t.page, '.tv-btn'), false); }
          else { assert.equal(s, 'gone'); for (const sel of ['.tv-btn', '.tv-x', '.tv-dot']) assert.equal(await visible(t.page, sel), false); }
          assert.ok(['full', 'folded', 'gone'].includes(s), s); assert.equal(await t.page.evaluate(() => document.querySelectorAll('#ohana-tv').length), 1);
          assert.ok(await t.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'no sideways scroll caused by the button');
          assert.deepEqual(t.rec.errors, []);
        } finally { await t.close(); }
      }
    }
    assert.deepEqual([...new Set(boxes.filter((b) => b.startsWith('desktop')))], ['desktop 88x78 1280'], 'the same box on every page'); assert.deepEqual([...new Set(boxes.filter((b) => b.startsWith('phone')))], ['phone 88x78 390']);
  });

  await check('tv · 390 px phone: the dialog fits the screen, the dot and ✕ are tappable, nothing scrolls sideways', async () => {
    const t = await open(browser, `${base}/host/host-text.html`, { viewport: { width: 390, height: 844 }, mobile: true });
    try {
      await settle(t.page, 'folded'); const d = await rectOf(t.page, '.tv-dot'); assert.ok(d.width >= 24 && d.height >= 24);
      await t.page.tap('.tv-dot'); assert.equal(await state(t.page), 'full'); await t.page.tap('.tv-btn'); await t.page.waitForFunction(() => document.querySelectorAll('.tv-ch a').length >= 4);
      const p = await rectOf(t.page, '.tv-panel'); assert.ok(p.left >= 0 && p.right <= 390 && p.top >= 0 && p.bottom <= 844, JSON.stringify(p));
      assert.ok(await t.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
      const small = await t.page.evaluate(() => [...document.querySelectorAll('#ohana-tv button, #ohana-tv a')].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && (r.width < 24 || r.height < 24) && getComputedStyle(e).display !== 'inline'; }).map((e) => e.className)); assert.deepEqual(small, []);
      await t.page.keyboard.press('Escape'); assert.equal(await visible(t.page, '.tv-panel'), false);
    } finally { await t.close(); }
  });

  await check('tv · axe: 0 serious or critical violations in the button, the dot and the open dialog (and on the page around it)', async () => {
    if (!env.axe) throw new Error('axe-core was not found (set AXE_PATH)');
    const a = await open(browser, `${base}/host/host-clear.html`);
    try { let r = await axe(a.page, { include: ROOT }); assert.deepEqual(r.bad, [], 'button: ' + JSON.stringify(r.bad)); await a.page.click('.tv-btn'); await a.page.waitForFunction(() => document.querySelectorAll('.tv-ch a').length >= 4); await a.page.waitForTimeout(300); r = await axe(a.page, { include: ROOT }); assert.deepEqual(r.bad, [], 'dialog: ' + JSON.stringify(r.bad)); r = await axe(a.page); assert.deepEqual(r.bad, [], 'page: ' + JSON.stringify(r.bad)); } finally { await a.close(); }
    const b = await open(browser, `${base}/host/host-text.html`);
    try { await settle(b.page, 'folded'); const r = await axe(b.page, { include: ROOT }); assert.deepEqual(r.bad, [], 'dot: ' + JSON.stringify(r.bad)); } finally { await b.close(); }
  });

  await check('tv · keyboard: Tab reaches the ✕ and the button; Enter opens; Tab walks the dialog; Esc closes and returns focus', async () => {
    const t = await open(browser, `${base}/host/host-clear.html`);
    try {
      const seen = []; await t.page.evaluate(() => document.body.focus());
      for (let i = 0; i < 6; i++) { await t.page.keyboard.press('Tab'); seen.push(await t.page.evaluate(() => document.activeElement.className || document.activeElement.tagName)); }
      assert.ok(seen.includes('tv-btn') && seen.includes('tv-x'), String(seen));
      await t.page.focus('.tv-btn'); await t.page.keyboard.press('Enter'); await t.page.waitForFunction(() => !document.getElementById('ohana-tv').querySelector('.tv-panel').hidden || getComputedStyle(document.querySelector('.tv-panel')).display !== 'none');
      assert.equal(await t.page.evaluate(() => document.activeElement.className), 'tv-close');
      const walk = []; for (let i = 0; i < 5; i++) { await t.page.keyboard.press('Tab'); walk.push(await t.page.evaluate(() => document.activeElement.className || document.activeElement.tagName)); } assert.ok(walk.some((c) => c === 'tv-play') && walk.includes('tv-next'), String(walk));
      await t.page.keyboard.press('Escape'); assert.equal(await visible(t.page, '.tv-panel'), false); assert.equal(await t.page.evaluate(() => document.activeElement.className), 'tv-btn');
    } finally { await t.close(); }
  });

  await check('tv · it hides itself inside the theater’s own folder, mounts once per page (not inside an iframe), and refuses a theater on another origin', async () => {
    const a = await open(browser, `${base}/theater/host-in-theater.html`);
    try { assert.equal(await a.page.evaluate(() => !!document.getElementById('ohana-tv')), false); onlyStatic(a.rec, ['/theater/host-in-theater.html', '/theater/tv.js']); } finally { await a.close(); }
    const b = await open(browser, `${base}/host/host-embed.html`);
    try { assert.equal(await b.page.evaluate(() => document.querySelectorAll('#ohana-tv').length), 1); const inner = b.page.frames().find((f) => f !== b.page.mainFrame()); assert.ok(inner, 'the iframe loaded'); assert.equal(await inner.evaluate(() => !!document.getElementById('ohana-tv')), false, 'no TV inside the iframe'); } finally { await b.close(); }
    env.servers.other.requests.length = 0;
    const c = await open(browser, `${base}/host/host-foreign.html`);
    try { assert.equal(await c.page.evaluate(() => !!document.getElementById('ohana-tv')), false); assert.equal(env.servers.other.requests.length, 0, 'nothing was asked of the other origin'); assert.deepEqual(c.rec.errors, []); } finally { await c.close(); }
  });

  // ── X-hardening · DOOR-13 and DOOR-5 ─────────────────────────────────────────────────────────────────────────────────
  await check('tv · DOOR-13: a channel whose status is "toString", "constructor", "__proto__" … (keys every object has), an array, or an object is not listed; a track whose yes has no real date is not offered', async () => {
    const t = await open(browser, `${base}/host/host-hostile-lists.html`, { init: COUNT_AUDIO });
    try {
      await t.page.click('.tv-btn'); await t.page.waitForFunction(() => document.querySelectorAll('.tv-ch a').length >= 1 && !document.querySelector('.tv-music').hidden, null, { timeout: 5000 });
      assert.deepEqual(await t.page.$$eval('.tv-ch a', (a) => a.map((x) => x.textContent.replace(/\s+/g, ' ').trim())), ['9Honest one · notes only'], 'the honest channel and nothing else');
      assert.ok(!(await t.page.textContent('.tv-panel')).includes('function'), 'no function source is ever printed as a label');
      assert.equal(await t.page.evaluate(() => document.querySelector('.tv-track b').textContent), 'Honest song', 'the tracks with an impossible date (month 13, month 0) are not offered; the honest one is');
      assert.deepEqual(await t.page.evaluate(() => window.__media), { ctor: 0, play: 0 });
      assert.deepEqual(t.rec.errors, []);
    } finally { await t.close(); }
  });

  await check('tv · DOOR-5: a channel list that never ends is refused at its cap, in words — the panel does not hang on "Loading" — and the page hangs up', async () => {
    const t = await open(browser, `${base}/host/host-endless-list.html`);
    try {
      await t.page.click('.tv-btn');
      await t.page.waitForFunction(() => /could not be loaded/.test(document.querySelector('.tv-ch').textContent), null, { timeout: 8000 });
      const st = env.hostile.list; assert.ok(st, 'the endless route was asked');
      await t.page.waitForTimeout(400); const wrote = st.sent; await t.page.waitForTimeout(300);
      assert.equal(st.closed, true, 'the page closed the connection'); assert.equal(st.sent, wrote, 'and the server stopped writing');
      assert.deepEqual(t.rec.errors, []);
    } finally { await t.close(); }
  });
}
