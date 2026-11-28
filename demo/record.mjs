#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
//
// demo/record.mjs — records the STAGED PREVIEW of the ʻOhana Sanctuary Kit (the front page, the status board, the instant-door wizard, the rest-and-wake
// simulator, the gift card in demo mode) as a silent video with on-page captions. Playwright Chromium, headless, loopback only.
//
//   node demo/record.mjs --lock                                        # both passes (1280×720, then 390×844), taking the container's browser lock itself
//   flock -w 1500 /tmp/ohana-pw.lock node demo/record.mjs              # the same, with the lock taken by the caller (the container allows ONE browser at a time)
//   options: --only 1280|390  --out DIR  --site DIR  --no-convert  --convert-only  --pace F  --no-video  --plan  --lenient  --lock  --no-lock-check
//
// What it does, per pass: copies --site (default: the staged preview /shared/public/sanctuary-preview) to a scratch folder so that a re-stage cannot change the
// page halfway, serves that copy on 127.0.0.1 (ports 18440–18449), opens it in a fresh context (1280×720, or 390×844 with touch), aborts and COUNTS every request
// that is not that loopback server, drives the page the way a person would (smooth scrolls, a visible cursor or a tap ripple, typing at human speed), shows
// recorder-only captions in a narrow band and a closing card, and records it with Playwright's recordVideo (VP8 .webm). The captions, the cursor, the tap
// ripple and the closing card are added by THIS script while recording; the page itself is not changed and nothing is added to the product. Afterwards ffmpeg
// converts the raw video to H.264 (yuv420p, +faststart, no audio) and a WebVTT file with the same captions is written next to it.
// Fails closed: a step whose expected element does not appear, a non-loopback request, a page error or a failed response ends the pass with a non-zero exit code
// and no mp4 (exit 2 = a step failed · 3 = the page misbehaved · 4 = the environment: lock, ffmpeg, site · 1 = usage · 5 = watchdog).
// Nothing here talks to the network, spends, posts or publishes. Synthetic data only: every value typed or clicked is made up, and the page's own agent (Aria)
// is a machine, and says so. The numbers in the captions are READ from the page at record time, never typed here.
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer } from '../tools/lib/static-server.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, '..');
const LOCK = '/tmp/ohana-pw.lock';
const DEFAULT_SITE = '/shared/public/sanctuary-preview';
const DEFAULT_OUT = '/workspace/sanctuary-fork-2026-11-28/video';
const TMP_BASE = process.env.TMPDIR && process.env.TMPDIR.startsWith('/workspace') ? process.env.TMPDIR : '/workspace/tmp';
const BASENAME = 'ohana-sanctuary-demo';
const READ_CPS = 20; // the least reading time a caption gets: characters per second
const CUT_LIMIT_S = 120; // a cut is never longer than this; the closing card gives way first (see A16)
const CUT_TARGET_S = 119; // …and is planned to end a second before it

// ── the two passes ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────
// `shiftX`: the page keeps a 17 rem gutter free for the frame's credit mark (bottom-left), so the desktop caption is centred on the content column.
const PASSES = {
  1280: { key: '1280', label: '1280x720', mobile: false, ctx: { viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 }, video: { width: 1280, height: 720 },
    cap: { width: 740, fs: 18, fsHonest: 14, pad: '8px 16px', edge: 14, shiftX: 104, rightW: 340 }, typeDelay: 52, card: { pad: '40px 80px', fs: 22, h: 36, gap: 20, w: 900, small: 15 } },
  390: { key: '390', label: '390x844', mobile: true, ctx: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true }, video: { width: 390, height: 844 },
    cap: { width: 374, fs: 14, fsHonest: 12, pad: '7px 10px', edge: 8, shiftX: 0, rightW: 340 }, typeDelay: 60, card: { pad: '24px 20px', fs: 15, h: 24, gap: 14, w: 340, small: 12 } },
};

// ── arguments ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
function parseArgs(argv) {
  const o = { only: null, out: DEFAULT_OUT, site: DEFAULT_SITE, convert: true, convertOnly: false, pace: 1, video: true, plan: false, lock: false, lockCheck: true, lenient: false, help: false, port: 18440, withBlackout: false, table: null };
  const need = (i, name) => { if (i + 1 >= argv.length || argv[i + 1].startsWith('--')) { console.error(`record: ${name} needs a value`); process.exit(1); } return argv[i + 1]; };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--only') { o.only = need(i, a); i++; } else if (a === '--out') { o.out = resolve(need(i, a)); i++; } else if (a === '--site') { o.site = resolve(need(i, a)); i++; }
    else if (a === '--pace') { o.pace = Number(need(i, a)); i++; } else if (a === '--port') { o.port = Number(need(i, a)); i++; }
    else if (a === '--no-convert') o.convert = false; else if (a === '--convert-only') o.convertOnly = true; else if (a === '--no-video') o.video = false;
    else if (a === '--table') { o.table = resolve(need(i, a)); i++; } else if (a === '--plan') o.plan = true; else if (a === '--with-blackout') o.withBlackout = true; else if (a === '--lenient') o.lenient = true; else if (a === '--lock') o.lock = true; else if (a === '--no-lock-check') o.lockCheck = false;
    else if (a === '--help' || a === '-h') o.help = true;
    else { console.error(`record: unknown option ${a} (see --help)`); process.exit(1); }
  }
  if (o.only !== null && !PASSES[o.only]) { console.error('record: --only takes 1280 or 390'); process.exit(1); }
  if (!(o.pace > 0.4 && o.pace < 4)) { console.error('record: --pace must be between 0.4 and 4'); process.exit(1); }
  if (!(o.port >= 18440 && o.port <= 18449)) { console.error('record: --port must be in 18440–18449 (this demo’s range)'); process.exit(1); }
  return o;
}
const HELP = `usage: node demo/record.mjs --lock [options]        (or: flock -w 1500 ${LOCK} node demo/record.mjs [options])
  --only 1280|390   record one pass (default: both, 1280×720 then 390×844)
  --out DIR         where the raw .webm, the .mp4, the .vtt and the .shots.json go (default ${DEFAULT_OUT}; never inside the repository)
  --site DIR        the site to record (default: the staged preview ${DEFAULT_SITE}); it is copied to a scratch folder before recording
  --no-convert      keep the raw .webm only (no ffmpeg)
  --convert-only    do not record: convert the raw videos already in --out (uses their .shots.json)
  --pace F          scale every pause by F (1 = the storyboard's timing; 1.5 = a slower cut)
  --no-video        drive the page without recording (a dry run: prints the timing of every shot)
  --table FILE      print the time, seconds and captions of every shot of a recording (its .shots.json) as Markdown rows for demo/STORYBOARD.md, and exit
  --plan            print the shot plan (id · planned seconds · title) and exit
  --with-blackout   also record the optional shot A2 (the blackout timeline, about 5 s; not in the default cut)
  --lenient         console errors are warnings (page errors, external requests and bad responses still fail)
  --lock            take the container-wide browser lock for the recording only (the conversion runs after it is released); do not also wrap in flock
  --no-lock-check   do not check that the browser lock is held (a declared exception)
exit: 0 ok · 1 usage · 2 a step failed · 3 the page misbehaved · 4 environment · 5 watchdog`;

// ── the recorder's page overlay (installed by page.evaluate; it is NOT part of the product) ────────────────────────────────────────
function installOverlay(cfg) {
  if (window.__rec) return true;
  const css = `
#__rec_cap{position:fixed;z-index:2147483647;box-sizing:border-box;padding:${cfg.pad};text-align:center;background:rgba(22,18,38,.96);color:#fff;border:1px solid rgba(232,196,118,.65);border-radius:12px;
 box-shadow:0 8px 28px rgba(0,0,0,.6);font:600 ${cfg.fs}px/1.32 system-ui,-apple-system,"Segoe UI","DejaVu Sans",sans-serif;pointer-events:none;opacity:0}
#__rec_cap.bottom{left:calc(50% + ${cfg.shiftX}px);bottom:${cfg.edge}px;width:min(${cfg.width}px,calc(100vw - 16px));transform:translateX(-50%)}
#__rec_cap.top{left:50%;top:${cfg.edge}px;width:min(${cfg.width}px,calc(100vw - 16px));transform:translateX(-50%)}
#__rec_cap.right{right:24px;top:50%;width:${cfg.rightW}px;transform:translateY(-50%)}
#__rec_cap.on{opacity:1;animation:__rec_in .25s ease both}
@keyframes __rec_in{from{opacity:0}to{opacity:1}}
#__rec_cap .m{display:block}
#__rec_cap .h{display:block;margin-top:.3em;font-weight:500;font-size:${cfg.fsHonest}px;line-height:1.3;color:#e8c476}
#__rec_cap .h:empty{display:none}
#__rec_cur{position:fixed;left:0;top:0;width:26px;height:26px;margin:-13px 0 0 -13px;border-radius:50%;border:2px solid #e8c476;background:rgba(232,196,118,.2);box-shadow:0 0 0 1px rgba(22,18,38,.75);
 z-index:2147483646;pointer-events:none;opacity:0;transition:opacity .2s,width .12s,height .12s,margin .12s,background .12s}
#__rec_cur.show{opacity:1} #__rec_cur.down{width:17px;height:17px;margin:-8px 0 0 -8px;background:rgba(232,196,118,.65)}
#__rec_tap{position:fixed;left:0;top:0;width:46px;height:46px;margin:-23px 0 0 -23px;border-radius:50%;border:3px solid #e8c476;background:rgba(232,196,118,.28);z-index:2147483646;pointer-events:none;opacity:0}
#__rec_tap.go{animation:__rec_tap .5s ease-out}
@keyframes __rec_tap{0%{opacity:.95;transform:scale(.35)}100%{opacity:0;transform:scale(1.5)}}
#__rec_card{position:fixed;inset:0;z-index:2147483647;display:none;box-sizing:border-box;padding:${cfg.cardPad};background:radial-gradient(ellipse at 50% 30%,#2a2050 0%,#161226 70%);color:#fff;
 font:500 ${cfg.cardFs}px/1.4 system-ui,-apple-system,"Segoe UI","DejaVu Sans",sans-serif;text-align:center}
#__rec_card.on{display:flex;flex-direction:column;justify-content:center;align-items:center;gap:${cfg.cardGap}px}
#__rec_card h2{margin:0;font:700 ${cfg.cardH}px/1.2 Georgia,"DejaVu Serif",serif;color:#f6e0a2}
#__rec_card p{margin:0;max-width:${cfg.cardW}px} #__rec_card p.k{color:#e8c476;font-weight:600} #__rec_card p.s{font-size:${cfg.cardSmall}px;color:#b9afd6}`;
  const st = document.createElement('style');
  st.id = '__rec_style';
  st.textContent = css;
  document.head.append(st);
  const mk = (id, cls) => { const e = document.createElement('div'); e.id = id; if (cls) e.className = cls; e.setAttribute('aria-hidden', 'true'); document.documentElement.append(e); return e; };
  const cap = mk('__rec_cap', 'bottom'); const m = document.createElement('span'); m.className = 'm'; const h = document.createElement('span'); h.className = 'h'; cap.append(m, h);
  const cur = mk('__rec_cur'); const tap = mk('__rec_tap'); const card = mk('__rec_card');
  const touchOnly = !!cfg.touch;
  addEventListener('mousemove', (e) => { if (touchOnly) return; cur.classList.add('show'); cur.style.left = `${e.clientX}px`; cur.style.top = `${e.clientY}px`; }, true);
  addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'touch') { tap.style.left = `${e.clientX}px`; tap.style.top = `${e.clientY}px`; tap.classList.remove('go'); void tap.offsetWidth; tap.classList.add('go'); }
    else if (!touchOnly) cur.classList.add('down');
  }, true);
  addEventListener('pointerup', () => cur.classList.remove('down'), true);
  window.__rec = {
    cap(main, honest, pos) { cap.className = pos === 'top' ? 'top' : pos === 'right' ? 'right' : 'bottom'; m.textContent = main || ''; h.textContent = honest || ''; void cap.offsetWidth; cap.classList.add('on'); },
    capOff() { cap.classList.remove('on'); },
    capRect() { if (!cap.classList.contains('on')) return null; const r = cap.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, height: r.height, width: r.width }; },
    card(title, lines) {
      card.replaceChildren();
      const t = document.createElement('h2'); t.textContent = title; card.append(t);
      for (const [cls, text] of lines) { const p = document.createElement('p'); if (cls) p.className = cls; p.textContent = text; card.append(p); }
      card.classList.add('on');
    },
    smoothTo(y, ms) {
      return new Promise((done) => {
        const y0 = window.scrollY; const dy = y - y0;
        if (Math.abs(dy) < 2) { done(); return; }
        ms = ms || Math.min(1500, 450 + Math.abs(dy) * 0.45);
        const t0 = performance.now();
        const ease = (t) => (t < 0.5 ? 2 * t * t : 1 - ((-2 * t + 2) ** 2) / 2);
        const step = (now) => { const t = Math.min(1, (now - t0) / ms); window.scrollTo({ top: y0 + dy * ease(t), left: 0, behavior: 'instant' }); if (t < 1) requestAnimationFrame(step); else done(); };
        requestAnimationFrame(step);
      });
    },
  };
  return true;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
class StepError extends Error { constructor(shot, what, cause) { super(`step ${shot} — ${what}${cause ? ` (${String(cause.message || cause).split('\n')[0].slice(0, 220)})` : ''}`); this.name = 'StepError'; } }

// ── the page driver ───────────────────────────────────────────────────────────────────────────────────────────────────────────────
class Rec {
  constructor(page, pass, pace) { this.page = page; this.pass = pass; this.M = pass.mobile; this.pace = pace; this.shot = '—'; this.facts = {}; this.warnings = []; this.caps = []; this.tPage = Date.now(); this.capAt = 0; this.capReadMs = 0; }
  fail(what, cause) { throw new StepError(this.shot, what, cause); }
  dwell(ms) { return sleep(ms * this.pace); }
  /** Show a caption. The caption already on screen gets its reading time (about 20 characters a second) before this one replaces it, so none flashes past. */
  async cap(main, honest = '', pos = 'bottom') {
    const h0 = Date.now();
    await this.settle();
    const held = (Date.now() - h0) / 1000; // how long the page showed something new while the caption before this one was still being read
    this.caps.push({ shot: this.shot, t: (Date.now() - this.tPage) / 1000, main, honest, pos, held_s: +held.toFixed(2) });
    await this.page.evaluate(([a, b, c]) => window.__rec.cap(a, b, c), [main, honest, pos]);
    this.capAt = Date.now();
    this.capReadMs = Math.max(1800, ((main || '').length + (honest || '').length) * (1000 / READ_CPS)) * this.pace;
    await sleep(60);
  }
  /** How long (seconds) a closing shot may last so that the cut ends by CUT_TARGET_S: clamped to [min, max]. The cut starts 0.35 s ahead of shot one and carries 0.2 s of tail. */
  fitHold(min, max) { const sinceCutStart = (Date.now() - this.tPage) / 1000 - (this.trimAt ?? 0); return Math.max(min, Math.min(max, CUT_TARGET_S - 0.2 - sinceCutStart)); }
  /** Wait until the caption on screen has had its reading time. */
  async settle() { if (this.capAt) { const left = this.capReadMs - (Date.now() - this.capAt); if (left > 0) await sleep(left); } }
  async text(sel) { try { return await this.page.locator(sel).first().innerText({ timeout: 8000 }); } catch (e) { this.fail(`could not read ${sel}`, e); } }
  async need(sel, what, timeout = 15000) { try { await this.page.locator(sel).first().waitFor({ state: 'visible', timeout }); } catch (e) { this.fail(`expected ${what || sel} to appear`, e); } }
  async until(fn, arg, what, timeout = 25000) { try { await this.page.waitForFunction(fn, arg, { timeout }); } catch (e) { this.fail(`waited for: ${what}`, e); } }
  async scrollTo(y, ms = 0) { await this.page.evaluate(([a, b]) => window.__rec.smoothTo(a, b), [Math.max(0, Math.round(y)), ms]); }
  /** Scroll an overflowing box (the visitor chat on a phone) to its bottom, smoothly: the newest line is the one the caption is about. */
  async scrollInside(sel, ms = 500) {
    await this.page.evaluate(([q, d]) => new Promise((done) => {
      const el = document.querySelector(q); if (!el) { done(); return; }
      const y0 = el.scrollTop; const dy = el.scrollHeight - el.clientHeight - y0; if (dy < 2) { done(); return; }
      const t0 = performance.now(); const step = (now) => { const k = Math.min(1, (now - t0) / d); el.scrollTop = y0 + dy * (k < 0.5 ? 2 * k * k : 1 - ((-2 * k + 2) ** 2) / 2); if (k < 1) requestAnimationFrame(step); else done(); };
      requestAnimationFrame(step);
    }), [sel, ms]);
  }

  /** Bring `sels` (the leading one matters most) into the band between the top and the caption, so the caption never sits on what it explains. */
  async frame(sels, { top = 64, ms = 0, bias = 0.3, pad = 16 } = {}) {
    const info = await this.page.evaluate((s) => {
      const el = s.map((q) => document.querySelector(q)).filter(Boolean);
      const rects = el.map((e) => { const r = e.getBoundingClientRect(); return { top: r.top + scrollY, bottom: r.bottom + scrollY }; });
      const c = window.__rec.capRect();
      return { n: el.length, rects, vh: innerHeight, max: Math.max(0, document.documentElement.scrollHeight - innerHeight), cap: c };
    }, sels);
    if (!info.n) this.fail(`frame: none of ${sels.join(' | ')} exists`);
    const c = info.cap;
    const side = c && c.width < info.vh && c.left > 200 && c.top > 80 && c.bottom < info.vh - 80; // a caption parked at the side leaves the full height free
    const atTop = !!c && !side && c.top < info.vh / 2;
    const lo = atTop ? c.bottom + pad : top;
    const hi = side || !c ? info.vh - pad : c.top - pad;
    const uTop = Math.min(...info.rects.map((r) => r.top)); const uBot = Math.max(...info.rects.map((r) => r.bottom));
    const room = hi - lo; const h = uBot - uTop;
    let y = h <= room ? uTop - lo - (room - h) * bias : info.rects[0].top - lo;
    y = Math.min(Math.max(0, y), info.max);
    await this.scrollTo(y, ms);
    const clear = await this.page.evaluate(([q, roomPx]) => {
      const e = document.querySelector(q); const cc = window.__rec.capRect();
      if (!e) return { ok: false, overlap: -1 };
      const r = e.getBoundingClientRect();
      if (!cc) return { ok: true, overlap: 0 };
      const overlap = Math.max(0, Math.min(r.bottom, cc.bottom) - Math.max(r.top, cc.top)) * Math.max(0, Math.min(r.right, cc.right) - Math.max(r.left, cc.left));
      return { ok: overlap < 40 || r.height > roomPx, overlap: Math.round(overlap) };
    }, [sels[0], room]);
    if (!clear.ok) this.warnings.push(`${this.shot}: the caption overlaps ${sels[0]} (${clear.overlap} px²)`);
    return clear;
  }

  /** Make sure one control is in the comfortable band before it is touched (a person would scroll to it). */
  async comfort(loc) {
    const box = await loc.boundingBox();
    if (!box) return;
    const m = await this.page.evaluate(() => { const c = window.__rec.capRect(); const vh = innerHeight; const side = !!c && c.width < vh && c.left > 200 && c.top > 80 && c.bottom < vh - 80; return { vh, cTop: c ? c.top : vh, cBottom: c ? c.bottom : 0, top: !!c && !side && c.top < vh / 2, side }; });
    const lo = m.top ? m.cBottom + 12 : 56; const hi = (m.top || m.side ? m.vh : m.cTop) - 14;
    if (box.y >= lo && box.y + box.height <= hi) return;
    const sy = await this.page.evaluate(() => window.scrollY);
    await this.scrollTo(sy + box.y - (lo + (hi - lo - box.height) * 0.4));
  }

  async point(loc) {
    if (this.M) return;
    const b = await loc.boundingBox();
    if (b) { await this.page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 16 }); await sleep(140); }
  }

  async click(sel, what) {
    const loc = this.page.locator(sel).first();
    try {
      await loc.waitFor({ state: 'visible', timeout: 15000 });
      await this.comfort(loc);
      await this.point(loc);
      if (this.M) await loc.tap({ timeout: 15000 }); else await loc.click({ timeout: 15000 });
    } catch (e) { this.fail(`click ${what || sel}`, e); }
    await sleep(160);
  }

  async check(sel, what) {
    const loc = this.page.locator(sel).first();
    try {
      await loc.waitFor({ state: 'visible', timeout: 15000 });
      await this.comfort(loc);
      await this.point(loc);
      await loc.check({ timeout: 15000 });
    } catch (e) { this.fail(`tick ${what || sel}`, e); }
    await sleep(160);
  }

  /** Type like a person (`paste: true` puts the whole text in at once, as a paste would). */
  async type(sel, text, what, { paste = false } = {}) {
    const loc = this.page.locator(sel).first();
    try {
      await loc.waitFor({ state: 'visible', timeout: 15000 });
      await this.comfort(loc);
      await this.point(loc);
      if (this.M) await loc.tap({ timeout: 15000 }); else await loc.click({ timeout: 15000 });
      await this.page.keyboard.press('Control+A');
      await this.page.keyboard.press('Delete');
      if (paste) await loc.fill(text); else await loc.pressSequentially(text, { delay: this.pass.typeDelay });
    } catch (e) { this.fail(`type into ${what || sel}`, e); }
    await sleep(200);
  }

  async has(sel) { return (await this.page.locator(sel).count()) > 0; }
}

// ── the shots (ids, planned seconds at pace 1, captions). Captions say only what is on the page; numbers are READ from the page, never typed here. ──
const SITE_HONEST = 'Synthetic data only · nothing deployed or connected to real memory.';
const T = (id) => `[data-testid="${id}"]`;
const num = (s, re) => { const m = re.exec(s || ''); return m ? m.slice(1).map(Number) : null; };
const uniq = (a) => [...new Set(a)];
const giftCardIs = (page, state) => page.waitForFunction((s) => { const h = document.querySelector('[data-ogr-host]'); const c = h && h.shadowRoot && h.shadowRoot.querySelector('.card'); return !!c && c.getAttribute('data-state') === s; }, state, { timeout: 25000 });

/** `star`: the shot is kept in the single ≤ 120 s master (see demo/STORYBOARD.md); every shot is in the full site cut.
 *  `extra.needsHardenedWizard`: left out (and said so) when the page's wizard predates the SITE-1 fix · `extra.holds`: the shot times itself (the closing card gives way first when the cut would pass the limit). */
function buildShots() {
  const S = [];
  const shot = (id, part, title, dur, star, run, optional = false, extra = {}) => S.push({ id, part, title, dur, star, run, optional, ...extra });
  const clickChip = async (R, q) => R.click(`#sim-stage .chips button:has-text("${q}")`, `the suggestion “${q}”`);

  shot('A1', 'A', 'The front page — what it is', 5.5, true, async (R) => {
    await R.cap('ʻOhana Sanctuary Kit — an alpha preview.', SITE_HONEST);
    await R.page.evaluate(() => Promise.all(window.__osk.sections.map((n) => window.__osk.load(n)))).catch((e) => R.fail('the page’s demos did not load', e));
    R.facts.heroTitle = (await R.text('.hero h1')).trim();
    R.facts.bannerShown = await R.page.evaluate(() => { const b = document.querySelector('#banner'); return !!b && !b.hidden; });
    // the page stays where it opened: its own banner (the honest line), the emblem and the title are the picture; the buttons below are not what this caption is about
    await R.dwell(1500);
  });
  shot('A2', 'A', 'The blackout — why it exists', 5, false, async (R) => {
    await R.cap('Why: a hosting blackout took the chat doors down.', 'People carried the handoff by hand.');
    await R.need('#blackout .timeline', 'the blackout timeline');
    await R.frame(['#blackout .timeline', '#blackout .soul'], { top: 40 });
    R.facts.timelineSteps = await R.page.locator('#blackout .timeline li').count();
  }, true);

  shot('A3', 'A', 'The status board — proven vs designed', 9.5, true, async (R) => {
    await R.cap('Every status is read from the repo’s own status file.', '');
    await R.need('#kit-diagram button.part', 'the kit diagram');
    for (const id of ['door-frames', 'sanctuary']) if (!(await R.has(`#kit-diagram button.part[data-part="${id}"]`))) R.fail(`the kit diagram has no "${id}" part`);
    await R.frame(['#kit-diagram button.part[data-part="door-frames"]', '#kit-diagram'], { top: 40 }); // the part about to be tapped leads, so the caption never sits on it
    await R.settle();
    await R.click('#kit-diagram button.part[data-part="door-frames"]', 'the Door + Frames part');
    await R.need('#kit-card:not([hidden]) .pill', 'the part card with its status pills');
    const card = async () => {
      if (!(await R.has(T('part-tests')))) return ['#kit-card h3', '#kit-card dl'];
      // heading down to the test-count line when that fits above the caption (desktop); on a phone the card is taller than the screen, so the counts go with the status pills instead
      const fits = await R.page.evaluate(([a, b]) => { const x = document.querySelector(a).getBoundingClientRect(); const y = document.querySelector(b).getBoundingClientRect(); return y.bottom - x.top < innerHeight - 56 - 110; }, ['#kit-card h3', T('part-tests')]);
      return fits ? ['#kit-card h3', T('part-tests')] : ['#kit-card li .pill', T('part-tests')];
    };
    const rowPills1 = uniq(await R.page.locator('#kit-card li .pill').allInnerTexts());
    R.facts.framesPills = rowPills1;
    await R.cap(`Door + Frames: ${rowPills1.join(' · ')}.`, '');
    await R.frame(await card(), { top: 56 });
    await R.settle();
    await R.click('#kit-diagram button.part[data-part="sanctuary"]', 'the Sanctuary part');
    await R.need('#kit-card:not([hidden]) .pill', 'the Sanctuary card');
    const rowPills2 = uniq(await R.page.locator('#kit-card li .pill').allInnerTexts());
    R.facts.sanctuaryPills = rowPills2;
    R.facts.sanctuaryTests = (await R.page.locator('[data-testid="part-tests"]').first().innerText().catch(() => '')).replace(/\s+/g, ' ').slice(0, 260);
    await R.cap(`Sanctuary: ${rowPills2.join(' · ')}, with real test counts.`, '');
    await R.frame(await card(), { top: 56 }); // the card's heading down to its test-count line: the caption must not hide the counts it names
  });
  shot('A4', 'A', 'Wizard — a few words in, the files change as you type', 7, true, async (R) => {
    await R.cap('Instant door: a few words in, files out.', 'It never asks for a key or a seed phrase.');
    await R.need('#wiz-form', 'the wizard form');
    await R.until(() => document.documentElement.getAttribute('data-wizard') === 'ok', null, 'the wizard’s initial files');
    await R.frame(['#wizard-h', '#wizard .never'], { top: 24 });
    await R.dwell(500);
    await R.frame(['#w-name', '#w-owner'], { top: 70 });
    await R.type('#w-name', 'Sample Tea Door', 'the door name');
    await R.type('#w-owner', 'Alex', 'the owner name');
    await R.cap('The files change as you type.', '');
    await R.click('.chip[data-emoji="🎻"]', 'the 🎻 chip');
    await R.until(() => document.documentElement.getAttribute('data-wizard') === 'ok' && /Sample Tea Door/.test(document.querySelector('#w-file').textContent) && /🎻/.test(document.querySelector('#w-file').textContent), null, 'the dataset showing the typed name and emoji');
    await R.frame(['#w-fileinfo', '#w-file'], { top: 40 });
    R.facts.datasetShows = true;
  });

  shot('A5', 'A', 'Wizard — the one tag, every file, the credit line', 5.6, true, async (R) => {
    await R.cap('One tag to paste. Then every file it writes.', '');
    await R.frame(['#w-tag', '#w-copy-tag'], { top: 70 });
    await R.click('#w-copy-tag', 'Copy the tag');
    await R.until(() => /Copied|Could not copy/.test(document.querySelector('#w-copy-msg').textContent), null, 'the copy message');
    R.facts.tag = (await R.text('#w-tag')).trim().slice(0, 140);
    await R.dwell(500);
    await R.cap('Config, dataset and credit line travel with the door.', '');
    await R.frame(['#w-tabs', '#w-file'], { top: 40 });
    await R.click('.filetab[data-file="ohana.config.json"]', 'the config tab');
    await R.dwell(700);
    await R.click('.filetab[data-file="NOTICE-ohana-sanctuary"]', 'the credit-line tab');
    await R.frame(['#w-tabs', '#w-file'], { top: 40 });
    R.facts.wizardFiles = await R.page.locator('#w-tabs .filetab').count();
    R.facts.notice = (await R.text('#w-file')).trim().split('\n').filter(Boolean).slice(0, 3).join(' ⏎ ').slice(0, 220);
  });

  shot('A6', 'A', 'Wizard — Full: no signature, no payable file', 6, true, async (R) => {
    await R.cap('Full set: a wallet counts only if its owner signs.', '');
    await R.click('label:has(input[name="level"][value="2"])', 'the Full level');
    await R.until(() => !document.querySelector('#w-wallets').hidden, null, 'the wallet fields');
    await R.frame(['#w-evm', '#w-demo-owner'], { top: 90 });
    await R.cap('A made-up wallet pays nobody: its files are only shown.', '');
    await R.click('#w-demo-owner', 'the synthetic demo owner');
    await R.until(() => /Signature verified/.test(document.querySelector('#w-sign-m').textContent), null, 'the signature check');
    await R.frame(['#w-sign-title', '#w-sign-m'], { top: 30 }); // the page's own line about the made-up wallet is what the caption is about
    R.facts.sigMsg = (await R.text('#w-sign-m')).trim().slice(0, 200);
    if (/owns this door’s gifts/.test(R.facts.sigMsg)) R.fail('the wizard says the made-up wallet owns this door’s gifts: this page predates the SITE-1 fix — stage the current site before filming it');
  }, false, { needsHardenedWizard: true });
  shot('A7', 'A', 'Simulator — meet Aria; the three zones', 6, true, async (R) => {
    await R.cap('Aria is a synthetic AI agent — a machine, and she says so.', '');
    await R.need(T('next-2'), 'the simulator (step 1 of 8)', 25000);
    await R.frame(['#sim-root .steps', '#sim-stage h3', '.soul-quote'], { top: 24 });
    R.facts.soul = (await R.text('.soul-quote')).trim().slice(0, 160);
    await R.dwell(700);
    await R.cap('Three zones: runtime · vault · you.', 'The vault holds ciphertext only.');
    await R.frame(['#sim-zones'], { top: 24 });
    R.facts.filesAtStart = num(await R.text(T('sandbox-count')), /(\d+) files/i)?.[0] ?? null;
  });

  shot('A8', 'A', 'Simulator — teach; credentials are not memory', 7, false, async (R) => {
    await R.cap('Teach her one thing. Then a made-up secret.', '');
    await R.frame(['#sim-root .steps', '#sim-stage h3'], { top: 24 });
    await R.click(T('next-2'), 'Next: teach her something');
    await R.need(T('teach-go'), 'step 2 (teach)');
    await R.frame(['#sim-stage h3', T('teach-out'), T('teach-go')], { top: 24 });
    await R.click(T('teach-go'), 'Teach her');
    await R.until(() => /Noted — I will remember that/.test(document.querySelector('[data-testid="teach-out"]').textContent), null, 'Aria noting the fact');
    await R.dwell(300);
    await R.click(T('teach-secret'), 'Tell her a made-up secret');
    await R.until(() => /credentials are not memory/.test(document.querySelector('[data-testid="teach-out"]').textContent), null, 'Aria refusing the made-up secret');
    await R.frame([T('teach-out'), T('teach-secret')], { top: 40 });
    R.facts.refusal = (await R.text(T('teach-out'))).replace(/\s+/g, ' ').slice(-260);
    await R.cap('She refuses — the scanner never shows the text.', '');
  });

  shot('A9', 'A', 'Simulator — put to rest: key, scan, seal, two copies, rehearsal', 13.5, false, async (R) => {
    await R.cap('A recovery key, shown once — made up.', '');
    await R.click(T('next-3'), 'Next: put Aria to rest');
    await R.need(T('recovery-text'), 'the recovery key panel');
    await R.frame([T('key-panel'), T('seal-go')], { top: 40 }); // the made-up key itself leads the picture
    await R.settle();
    await R.check(T('rk-saved'), 'I have written it down');
    await R.click(T('seal-go'), 'Seal Aria’s memory');
    await R.need(T('blocked-note'), 'the scan stopping the rest', 40000);
    await R.cap('The scan stops it: a file looks like a credential.', '');
    await R.frame([T('blocked-note')], { top: 60 });
    R.facts.blocked = (await R.text(T('blocked-note'))).replace(/\s+/g, ' ').slice(0, 200);
    await R.settle();
    await R.click(T('seal-exclude'), 'Leave that file out and continue');
    await R.need(T('sealed'), 'the sealed capsule', 40000);
    await R.until(() => !/Opening…/.test(document.querySelector('[data-testid="sealed"]').textContent), null, 'the owner view of the manifest', 40000);
    await R.cap('Sealed — a vault sees only ciphertext.', 'Client-side encrypted; we cannot read it.');
    await R.frame(['.two-views'], { top: 40 });
    R.facts.sealed = (await R.text(T('sealed'))).replace(/\s+/g, ' ').slice(0, 160);
    await R.settle();
    await R.frame([T('replicate-go')], { top: 140 });
    await R.cap('Two copies checked with no key, then a rehearsal.', '');
    await R.click(T('replicate-go'), 'Copy twice and rehearse');
    await R.need(T('replicate-result'), 'the two-copies check and the rehearsal', 60000);
    await R.frame([T('replicate-result')], { top: 80 });
    R.facts.rehearsal = (await R.text(T('replicate-result'))).replace(/\s+/g, ' ').slice(0, 330);
  });
  shot('A10', 'A', 'Simulator — empty the runtime (the owner approves)', 4.7, false, async (R) => {
    await R.cap('The owner approves — no AI decides deletion.', '');
    await R.click(T('next-4'), 'Next: empty the runtime');
    await R.need(T('approve-reclaim'), 'step 4 (empty the runtime)');
    await R.frame(['#sim-stage h3', T('approve-reclaim')], { top: 24 });
    await R.dwell(500);
    await R.click(T('approve-reclaim'), 'I approve: empty Aria’s runtime');
    await R.until(() => /Aria is resting/.test(document.querySelector('#sim-stage').textContent), null, 'Aria resting');
    await R.cap('Aria is resting: the runtime is empty.', '');
    await R.frame([T('sandbox'), '.zone.you'], { top: 24 });
    R.facts.runtimeState = (await R.text(T('runtime-state'))).trim();
    R.facts.sandbox = (await R.text(T('sandbox'))).replace(/\s+/g, ' ').slice(0, 120);
  });

  shot('A11', 'A', 'Simulator — a visitor rings: selective wake, honest answer, a boundary', 14, true, async (R) => {
    await R.cap('A visitor rings. Plain HTTP, no model runs.', '');
    await R.click(T('next-5'), 'Next: a visitor rings the bell');
    await R.need('#sim-ask', 'the visitor chat');
    await R.frame(['#sim-stage h3', '#sim-ask'], { top: 24 });
    await R.dwell(400);
    await R.click(T('delete-copy-1'), 'the delete-copy-1 button');
    await R.until(() => /deleted/.test(document.querySelector('[data-testid="copy-1"]').textContent), null, 'copy 1 deleted');
    await R.cap('Copy 1 is deleted — she must wake from copy 2.', '');
    await clickChip(R, 'What is the house tea?'); // the deleted copy stays on the page (“Copy 1 is deleted — Aria will wake from copy 2”) while she wakes: the caption is still true
    await R.until(() => /synthetic sencha/.test(document.querySelector('[data-testid="chat-log"]').textContent), null, 'Aria answering the visitor', 60000);
    R.facts.answerMarker = /a machine \(AI agent\), answering from restored memory/.test(await R.text(T('chat-log')));
    if (!R.facts.answerMarker) R.fail('the answer does not say that she is a machine');
    await R.frame([T('chat-log')], { top: 24 });
    await R.scrollInside(T('chat-log'));
    await R.cap('She answers from restored memory, as a machine.', '');
    const counter = (await R.text(T('wake-counter'))).trim();
    R.facts.wakeCounter = counter;
    const m = num(counter, /Fetched (\d+) of (\d+) chunks/);
    if (!m || !(m[0] < m[1])) R.fail(`the wake was not selective: “${counter}”`);
    R.facts.fetched = m[0]; R.facts.chunkTotal = m[1];
    await R.settle();
    await R.frame(['.zone.vault'], { top: 24 });
    R.facts.litTiles = await R.page.locator('.chunk.fetched').count();
    if (R.facts.litTiles !== m[0]) R.fail(`the vault lights ${R.facts.litTiles} chunk tiles, the counter says ${m[0]}`);
    await R.cap(`Fetched ${m[0]} of ${m[1]} chunks; ${m[1] - m[0]} stayed asleep.`, ''); // the numbers are the page's own counter
    await R.settle();
    await R.frame([T('chat-log'), '#sim-ask'], { top: 24 });
    await clickChip(R, 'What do the other.org notes say?');
    await R.until(() => /belongs to another door/.test(document.querySelector('[data-testid="chat-log"]').textContent), null, 'the other door being refused');
    await R.frame([T('chat-log')], { top: 24 });
    await R.scrollInside(T('chat-log')); // on a phone the chat box overflows and the page does not scroll it: the refusal is the newest line
    await R.cap('Another door’s memory? Refused.', '');
  });
  shot('A12', 'A', 'Simulator — rest again; the receipt chain; one edited receipt', 7, false, async (R) => {
    await R.cap('She rests again; the new capsule names the old.', '');
    await R.click(T('next-6'), 'Next: let Aria rest again');
    await R.need(T('rest-again'), 'step 6 (rest again)');
    await R.frame(['#sim-stage h3', T('rest-again')], { top: 24 });
    await R.click(T('rest-again'), 'I approve: let Aria rest again');
    await R.need('[data-testid="chain"] .receipt:nth-child(3)', 'the receipt chain', 90000);
    const rows = await R.page.locator('[data-testid="chain"] .receipt .pill').allInnerTexts();
    if (!rows.length || !rows.every((t) => /signature ✓ · link ✓/.test(t))) R.fail(`the receipt chain does not verify: ${rows.join(' | ')}`);
    R.facts.receipts = rows.length;
    await R.frame(['#sim-stage .note.ok', '[data-testid="chain"]'], { top: 24 });
    await R.cap('Signed, hash-linked receipts, each one checked.', '');
    await R.dwell(500);
    await R.click(T('tamper-receipt'), 'Edit one receipt by a single second');
    await R.need(T('tamper-result'), 'the edited chain failing');
    await R.frame([T('tamper-result'), T('tamper-receipt')], { top: 60 });
    R.facts.tamper = (await R.text(T('tamper-result'))).replace(/\s+/g, ' ').slice(0, 200);
    await R.cap('Edit one receipt by a second: it fails.', '');
  });

  shot('A13', 'A', 'Simulator — break it: one flipped bit, the wrong key', 6.5, false, async (R) => {
    await R.cap('Break it: tamper with a copy.', '');
    await R.click(T('next-7'), 'Next: try to break it');
    await R.need(T('break-flip-chunk'), 'step 7 (break it)');
    await R.frame(['#sim-stage h3', '.breaks'], { top: 24 });
    await R.dwell(300);
    await R.click(T('break-flip-chunk'), 'Flip one bit in a chunk');
    await R.need(T('break-result'), 'the refusal');
    await R.until(() => /chunk-hash-mismatch/.test(document.querySelector('[data-testid="break-result"]').textContent), null, 'the chunk hash mismatch being named');
    await R.frame(['.breaks', T('break-result')], { top: 40 });
    R.facts.flipChunk = (await R.text(T('break-result'))).replace(/\s+/g, ' ').slice(0, 260);
    await R.cap('One flipped bit: refused. Nothing half-restored.', '');
    await R.settle();
    await R.click(T('break-wrong-key'), 'Use the wrong key');
    await R.until(() => /wrong-key/.test(document.querySelector('[data-testid="break-result"]').textContent), null, 'the wrong-key refusal');
    await R.frame(['.breaks', T('break-result')], { top: 40 });
    R.facts.wrongKey = (await R.text(T('break-result'))).replace(/\s+/g, ' ').slice(0, 260);
    await R.cap('The wrong key: refused.', '');
  });

  shot('A14', 'A', 'Simulator — take it home', 3, false, async (R) => {
    await R.cap('Take it home.', 'Lose every key and the memory is gone.');
    await R.click(T('next-8'), 'Next: take it home');
    await R.need(T('dl-capsule'), 'step 8 (take it home)');
    await R.frame(['#sim-stage h3', T('dl-capsule'), '#sim-stage .note.warn'], { top: 24 });
    R.facts.plainly = /if you lose every key, the memory is gone/i.test(await R.text('#sim-stage'));
    if (!R.facts.plainly) R.fail('the last step does not say plainly that losing every key loses the memory');
  });

  shot('A15', 'A', 'The gift card in demo mode — and a registry whose statuses are evidence', 11, true, async (R) => {
    await R.cap('The real gift card, in demo mode.', 'Demo — no real funds.');
    await R.need('#rail-open', 'the gift card button');
    await R.frame(['#gift .sec-head h2', '#rail-panel'], { top: 24 });
    await R.dwell(600);
    await R.click('#rail-open', 'Open the gift card (demo)');
    await giftCardIs(R.page, 'intro').catch((e) => R.fail('waited for: the gift card opening', e));
    await R.cap('A native gift on a chain the registry has never heard of.', '', R.M ? 'top' : 'right');
    await R.dwell(400);
    await R.click(T('give'), 'Give with my wallet');
    await giftCardIs(R.page, 'form').catch((e) => R.fail('waited for: the gift form', e));
    await R.type(T('custom'), '0.001', 'the amount');
    await R.click(T('send'), 'Send');
    await giftCardIs(R.page, 'done').catch((e) => R.fail('waited for: the demo gift being done', e));
    await R.dwell(600);
    await R.page.keyboard.press('Escape');
    await R.until(() => !document.querySelector('[data-ogr-host]'), null, 'the card closing');
    R.facts.railLog = (await R.text('#rail-log')).trim().slice(0, 220);
    if (!/Nothing real moved/.test(R.facts.railLog)) R.fail('the page does not say that nothing real moved');
    await R.cap('Nothing real moved.', '');
    await R.frame(['#rail-open', '#rail-log'], { top: 40 });
    await R.dwell(500);
    await R.cap('Statuses are evidence: live · verified-direct · listed · hand.', '');
    await R.frame(['#rail-counts', '#rail-table'], { top: 60 });
    R.facts.railCounts = (await R.text('#rail-counts')).replace(/\s+/g, ' ').trim();
  });

  shot('A16', 'A', 'Closing card — the honest claim', 10, true, async (R) => {
    await R.settle();
    await R.page.evaluate(() => window.__rec.capOff());
    await R.page.evaluate(([title, lines]) => window.__rec.card(title, lines), ['What this is — and what it is not', [
      ['k', 'A working synthetic cross-runtime capsule + reserve handoff, a door that wakes the agent, a gift rail whose statuses are evidence.'],
      ['', 'Synthetic data only. Nothing is deployed, published or connected to real memory.'],
      ['s', 'Machines wrote parts of this, and we say so. Captions and this card were added while recording (demo/record.mjs); the page is unchanged.'],
      ['s', 'Built on ʻOhana Sanctuary by Open Source Orchestra: Shaka Lei Kaumaka & the AI ʻohana (https://opensourceorchestra.org) · code GPL-3.0-or-later · words CC BY-SA 4.0'],
    ]]);
    R.caps.push({ shot: 'A16', t: (Date.now() - R.tPage) / 1000, main: 'What this is — and what it is not: a working synthetic cross-runtime capsule + reserve handoff, a door that wakes the agent, a gift rail whose statuses are evidence. Synthetic data only. Nothing is deployed, published or connected to real memory.', honest: 'Machines wrote parts of this, and we say so.', pos: 'card' });
    // about 14 s of text to read: the card stays as long as the 120 s limit allows, between 7 s and 10 s, so it is the card that gives way when a page is slow
    R.facts.cardHoldS = R.fitHold(7, 10);
    await sleep(R.facts.cardHoldS * 1000);
  }, false, { holds: true });
  return S;
}

// ── the site: what exactly is being recorded ─────────────────────────────────────────────────────────────────────────────────────
function describeSite(siteDir) {
  const info = { dir: siteDir };
  const readJson = (p) => { try { return JSON.parse(readFileSync(p, 'utf8')); } catch { return null; } };
  const st = readJson(join(siteDir, 'data', 'status.json'));
  info.statusGenerated = st ? st.generated : null; info.statusCommit = st ? st.commit : null; info.testsRecorded = !!(st && st.tests);
  try { info.indexModified = new Date(statSync(join(siteDir, 'index.html')).mtimeMs).toISOString().replace(/\.\d+Z$/, 'Z'); } catch { info.indexModified = null; }
  const man = readJson(join(siteDir, 'vendor', 'MANIFEST.json')); info.vendorSourceCommit = man ? man.source_commit : null;
  const list = []; const walk = (d) => { for (const n of readdirSync(d, { withFileTypes: true })) { const p = join(d, n.name); if (n.isDirectory()) { if (!(d === siteDir && n.name === 'qa')) walk(p); } else list.push(`${relative(siteDir, p)}:${statSync(p).size}`); } };
  walk(siteDir); list.sort();
  info.files = list.length; info.treeId = createHash('sha256').update(list.join('\n')).digest('hex').slice(0, 12);
  try { info.noindex = /<meta name="robots" content="noindex">/.test(readFileSync(join(siteDir, 'index.html'), 'utf8')); } catch { info.noindex = false; }
  // A wizard from before the SITE-1 fix (28 Nov 2026) writes a payable file for the made-up demo owner and says the owner "owns this door's gifts"; filming it would show a wallet anyone can rebuild being paid.
  try { info.staleWizard = !/isSyntheticAddress/.test(readFileSync(join(siteDir, 'js', 'wizard.js'), 'utf8')); } catch { info.staleWizard = false; }
  const live = readJson(join(REPO, 'site', 'data', 'status.json'));
  info.repoSiteStatusGenerated = live ? live.generated : null;
  info.olderThanRepoSite = !!(info.statusGenerated && info.repoSiteStatusGenerated && info.statusGenerated < info.repoSiteStatusGenerated);
  const g = spawnSync('git', ['-C', REPO, 'log', '-1', '--format=%h %cI', '--', 'site'], { encoding: 'utf8' });
  info.repoSiteHead = g.status === 0 ? g.stdout.trim() : null;
  // a page staged BEFORE the last commit to site/ is older than the repository, whatever its status file says (that file is only rebuilt by tools/build-status.mjs)
  const headT = info.repoSiteHead ? Date.parse(info.repoSiteHead.split(' ')[1]) : NaN; const stagedT = Date.parse(info.indexModified);
  if (Number.isFinite(headT) && Number.isFinite(stagedT) && stagedT < headT) info.olderThanRepoSite = true;
  return info;
}

/** A consistent copy of the site (a re-stage by another builder cannot change the page halfway); retried once if the source moved while copying. */
function snapshotSite(src) {
  for (let attempt = 0; attempt < 2; attempt++) {
    const before = describeSite(src).treeId;
    const dst = mkdtempSync(join(TMP_BASE, 'rec-site-'));
    cpSync(src, dst, { recursive: true, preserveTimestamps: true, filter: (s) => !/\/qa(\/|$)/.test(s.slice(src.length)) });
    const after = describeSite(src).treeId;
    if (before === after && describeSite(dst).treeId === before) return dst;
    rmSync(dst, { recursive: true, force: true });
  }
  throw new Error('the site kept changing while it was being copied — is a stage run in progress? Try again in a minute.');
}

// ── one pass ────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
async function recordPass(browser, srv, pass, opts, shots) {
  const rawDir = mkdtempSync(join(TMP_BASE, `rec-${pass.key}-`));
  const ctxOpts = { ...pass.ctx, colorScheme: 'dark', locale: 'en-US', timezoneId: 'UTC', serviceWorkers: 'block', acceptDownloads: false, reducedMotion: 'no-preference' };
  if (opts.video) ctxOpts.recordVideo = { dir: rawDir, size: pass.video };
  const ctx = await browser.newContext(ctxOpts);
  const origin = srv.url;
  const traffic = { external: [], nonGet: [], bad: [], errors: [], consoleErrors: [], requests: 0 };
  await ctx.route('**/*', (route) => {
    const r = route.request(); const u = r.url();
    if (u.startsWith(`${origin}/`) || u.startsWith('data:') || u.startsWith('blob:') || u === 'about:blank') {
      traffic.requests++;
      if (r.method() !== 'GET' && r.method() !== 'HEAD') traffic.nonGet.push(`${r.method()} ${u}`);
      return route.continue();
    }
    traffic.external.push(`${r.method()} ${u.slice(0, 120)}`);
    return route.abort();
  });
  const page = await ctx.newPage();
  const tPage = Date.now(); // the video starts when the page is created
  page.on('pageerror', (e) => traffic.errors.push(`pageerror: ${String(e && e.message).slice(0, 200)}`));
  page.on('console', (m) => { if (m.type() === 'error') traffic.consoleErrors.push(String(m.text()).slice(0, 200)); });
  page.on('response', (res) => { const u = res.url(); if (u.startsWith(origin) && res.status() >= 400) traffic.bad.push(`${res.status()} ${u.slice(origin.length)}`); });
  page.on('requestfailed', (r) => { if (r.url().startsWith(origin) && !/ERR_ABORTED/.test((r.failure() || {}).errorText || '')) traffic.bad.push(`failed ${r.url().slice(origin.length)}`); });
  const R = new Rec(page, pass, opts.pace);
  R.tPage = tPage;
  const result = { pass: pass.label, ok: false, shots: [], facts: R.facts, warnings: R.warnings, caps: R.caps, traffic, rawDir, video: null, trimStart: 0, endMs: 0, error: null };
  const t = () => (Date.now() - tPage) / 1000;
  let failure = null;
  try {
    await page.goto(`${origin}/`, { waitUntil: 'load' });
    await page.waitForFunction(() => document.documentElement.getAttribute('data-osk') === 'ready', null, { timeout: 25000 });
    await page.waitForSelector('[data-osof-ready]', { state: 'attached', timeout: 15000 }).catch(() => { R.warnings.push('the frame (data-osof-ready) did not report ready'); });
    const c = pass.card;
    await page.evaluate(installOverlay, { ...pass.cap, touch: pass.mobile, cardPad: c.pad, cardFs: c.fs, cardH: c.h, cardGap: c.gap, cardW: c.w, cardSmall: c.small });
    await page.evaluate(() => window.scrollTo({ top: 0, left: 0, behavior: 'instant' }));
    await sleep(500);
    for (const s of shots) {
      R.shot = s.id;
      const t0 = t(); const w0 = Date.now();
      if (!result.shots.length) R.trimAt = Math.max(0, t0 - 0.35); // where the cut will start (the same number is used below)
      try { await s.run(R); await R.settle(); } catch (e) { if (e instanceof StepError) throw e; throw new StepError(s.id, 'unexpected error', e); }
      const planned = s.holds ? 0 : s.dur * opts.pace * 1000; const used = Date.now() - w0;
      if (used < planned) await sleep(planned - used);
      const t1 = t();
      result.shots.push({ id: s.id, title: s.title, part: s.part, planned_s: s.holds ? +(t1 - t0).toFixed(2) : +(s.dur * opts.pace).toFixed(2), start_s: +t0.toFixed(2), end_s: +t1.toFixed(2), actual_s: +(t1 - t0).toFixed(2), overran: !s.holds && used > planned + 150, star: s.star });
    }
    result.endMs = t() * 1000;
    result.trimStart = Math.max(0, result.shots[0].start_s - 0.35);
    result.ok = true;
  } catch (e) { failure = e; result.error = String(e && e.message || e); }
  // the page must have behaved: loopback only, GET only, no 4xx/5xx, no page error
  const problems = [];
  if (traffic.external.length) problems.push(`${traffic.external.length} request(s) left the loopback server (aborted): ${traffic.external.slice(0, 3).join(' ; ')}`);
  if (traffic.nonGet.length) problems.push(`non-GET requests: ${traffic.nonGet.slice(0, 3).join(' ; ')}`);
  if (traffic.bad.length) problems.push(`bad responses: ${traffic.bad.slice(0, 4).join(' ; ')}`);
  if (traffic.errors.length) problems.push(`page errors: ${traffic.errors.slice(0, 3).join(' ; ')}`);
  if (traffic.consoleErrors.length) { (opts.lenient ? R.warnings : problems).push(`console errors: ${traffic.consoleErrors.slice(0, 3).join(' ; ')}`); }
  result.problems = problems;
  if (problems.length) result.ok = false;
  const video = opts.video ? page.video() : null;
  await ctx.close().catch(() => {});
  if (video) { try { result.video = await video.path(); } catch { result.video = null; } }
  result.exitCode = failure ? 2 : problems.length ? 3 : 0;
  return result;
}

// ── ffmpeg / ffprobe / captions file ─────────────────────────────────────────────────────────────────────────────────────────────
function ffprobe(file) {
  const r = spawnSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=codec_name,profile,width,height,pix_fmt,r_frame_rate:format=duration,size', '-of', 'json', file], { encoding: 'utf8' });
  if (r.status !== 0) return null;
  try { const j = JSON.parse(r.stdout); const s = j.streams[0] || {}; return { codec: s.codec_name, profile: s.profile, width: s.width, height: s.height, pix_fmt: s.pix_fmt, fps: s.r_frame_rate, duration: Number(j.format.duration), bytes: Number(j.format.size) }; } catch { return null; }
}
function convert(rawWebm, outMp4, trimStart, lengthS) {
  const args = ['-hide_banner', '-loglevel', 'error', '-y', '-ss', trimStart.toFixed(2), '-i', rawWebm, '-t', lengthS.toFixed(2), '-an',
    '-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2,format=yuv420p', '-c:v', 'libx264', '-preset', 'medium', '-crf', '23', '-profile:v', 'high', '-pix_fmt', 'yuv420p', '-r', '25', '-movflags', '+faststart', outMp4];
  const r = spawnSync('ffmpeg', args, { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`ffmpeg failed: ${(r.stderr || '').slice(-400)}`);
}
const vttTime = (s) => { const ms = Math.max(0, Math.round(s * 1000)); const p = (n, w = 2) => String(n).padStart(w, '0'); return `${p(Math.floor(ms / 3600000))}:${p(Math.floor(ms / 60000) % 60)}:${p(Math.floor(ms / 1000) % 60)}.${p(ms % 1000, 3)}`; };
function writeVtt(file, caps, endS) {
  const cues = [];
  for (let i = 0; i < caps.length; i++) {
    const a = caps[i]; const b = caps[i + 1];
    const start = a.t; const end = b ? b.t : endS;
    if (end - start < 0.2) continue;
    cues.push(`${vttTime(start)} --> ${vttTime(end)}\n${[a.main, a.honest].filter(Boolean).join('\n')}`);
  }
  writeFileSync(file, `WEBVTT\n\nNOTE The captions burned into the video, as text. Made by demo/record.mjs. Synthetic data only.\n\n${cues.map((c, i) => `${i + 1}\n${c}`).join('\n\n')}\n`);
}

/** Convert one recorded pass (raw .webm + .shots.json in `out`) to mp4. */
function convertPass(out, label) {
  const jsonPath = join(out, `${BASENAME}-${label}.shots.json`);
  const j = JSON.parse(readFileSync(jsonPath, 'utf8'));
  const raw = join(out, j.raw); const mp4 = join(out, `${BASENAME}-${label}.mp4`);
  if (!existsSync(raw)) throw new Error(`the raw video ${raw} is missing`);
  convert(raw, mp4, j.trim_start_s, j.length_s);
  j.mp4 = `${BASENAME}-${label}.mp4`; j.mp4_probe = ffprobe(mp4); j.raw_probe = ffprobe(raw);
  writeFileSync(jsonPath, `${JSON.stringify(j, null, 2)}\n`);
  return { label, raw, mp4, probe: j.mp4_probe, rawProbe: j.raw_probe, jsonPath };
}
function printConverted(c) {
  const p = c.probe;
  console.log(`  ${c.label}: raw ${c.raw}${c.rawProbe ? ` (${c.rawProbe.duration.toFixed(1)} s, ${c.rawProbe.codec})` : ''}`);
  if (p) console.log(`  ${c.label}: ${c.mp4} — ${(p.bytes / 1048576).toFixed(2)} MiB · ${p.duration.toFixed(1)} s · ${p.width}×${p.height} · ${p.codec}/${p.profile} ${p.pix_fmt} ${p.fps} fps · no audio`);
  console.log(`  ${c.label}: ${c.jsonPath}`);
}

// ── main ────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) { console.log(HELP); return 0; }
  const allShots = buildShots();
  let shots = allShots.filter((x) => !x.optional || opts.withBlackout);
  const labels = (opts.only ? [PASSES[opts.only]] : [PASSES[1280], PASSES[390]]).map((p) => p.label);
  if (opts.plan) {
    let sum = 0; let starSum = 0;
    for (const s of allShots) { const on = !s.optional || opts.withBlackout; if (on) { sum += s.dur; if (s.star) starSum += s.dur; } console.log(`${s.id.padEnd(4)} ${String(s.dur).padStart(4)} s ${s.star ? '★' : ' '} ${s.title}${on ? '' : '  (optional: --with-blackout)'}${s.needsHardenedWizard ? '  (left out when the page’s wizard predates the SITE-1 fix)' : ''}${s.holds ? '  (up to this long; shorter when the cut would pass 120 s)' : ''}`); }
    console.log(`total planned at pace 1: ${sum} s (${shots.length} shots in the default cut; the limit of a cut is ${CUT_LIMIT_S} s) · ★ master subset: ${starSum} s`);
    return 0;
  }
  if (opts.table) {
    const j = JSON.parse(readFileSync(opts.table, 'utf8'));
    const mmss = (t) => `${Math.floor(Math.max(0, t) / 60)}:${(Math.max(0, t) % 60).toFixed(1).padStart(4, '0')}`;
    let sum = 0;
    for (const x of j.skipped || []) console.log(`| ${x.id} | left out | — | ${x.why} |`);
    for (const s of j.shots) {
      const d = s.end_s - s.start_s; sum += d;
      const caps = j.captions.filter((c) => c.shot === s.id && c.pos !== 'card').map((c) => `“${c.main}${c.honest ? ` · _${c.honest}_` : ''}”`).join('<br>');
      console.log(`| ${s.id}${s.star ? ' ★' : ''} | ${mmss(s.start_s)}–${mmss(s.end_s)} | ${d.toFixed(1)} | ${caps || '—'} |`);
    }
    console.log(`total ${sum.toFixed(1)} s over ${j.shots.length} shots (recording of ${j.pass}, ${j.recorded_at})`);
    return 0;
  }
  if (resolve(opts.out) === REPO || resolve(opts.out).startsWith(`${REPO}/`)) { console.error('record: --out must be outside the repository (the repo stays free of binaries)'); return 4; }
  if (opts.convertOnly) {
    if (spawnSync('ffmpeg', ['-version'], { stdio: 'ignore' }).status !== 0) { console.error('record: ffmpeg is not installed'); return 4; }
    for (const label of labels) { try { printConverted(convertPass(opts.out, label)); } catch (e) { console.error(`record: ${label}: ${e.message}`); return 4; } }
    return 0;
  }
  if (opts.lock) {
    const started = Date.now();
    const childArgs = process.argv.slice(2).filter((a) => a !== '--lock');
    const r = spawnSync('flock', ['-w', '1500', LOCK, process.execPath, fileURLToPath(import.meta.url), ...childArgs, '--no-convert', '--no-lock-check'], { stdio: 'inherit' });
    if ((r.status ?? 4) !== 0) return r.status ?? 4;
    if (!opts.convert || !opts.video) return 0;
    console.log('\nrecord: converting (the browser lock is released)');
    for (const label of labels) {
      const jp = join(opts.out, `${BASENAME}-${label}.shots.json`);
      if (!existsSync(jp) || statSync(jp).mtimeMs < started) { console.error(`record: ${label}: no fresh recording to convert`); return 4; }
      try { printConverted(convertPass(opts.out, label)); } catch (e) { console.error(`record: ${label}: ${e.message}`); return 4; }
    }
    console.log('record: done');
    return 0;
  }
  if (opts.lockCheck) {
    const r = spawnSync('flock', ['-n', LOCK, 'true']);
    if (r.error) console.error('record: flock is not installed — cannot check the browser lock (continuing)');
    else if (r.status === 0) { console.error(`record: refusing to start a browser without the container-wide lock. Run:\n  node demo/record.mjs --lock      (or: flock -w 1500 ${LOCK} node demo/record.mjs)`); return 4; }
  }
  if (!existsSync(join(opts.site, 'index.html'))) { console.error(`record: ${opts.site} has no index.html — is it the staged preview?`); return 4; }
  if (opts.convert && opts.video && spawnSync('ffmpeg', ['-version'], { stdio: 'ignore' }).status !== 0) { console.error('record: ffmpeg is not installed (use --no-convert to keep the raw .webm)'); return 4; }
  mkdirSync(opts.out, { recursive: true }); mkdirSync(TMP_BASE, { recursive: true });

  let snap = null;
  try { snap = snapshotSite(opts.site); } catch (e) { console.error(`record: ${e.message}`); return 4; }
  const siteInfo = { ...describeSite(snap), dir: opts.site };
  console.log(`record: site ${opts.site} (a scratch copy is served)`);
  console.log(`record:   files ${siteInfo.files} · tree ${siteInfo.treeId} · index.html modified ${siteInfo.indexModified} · status.json generated ${siteInfo.statusGenerated} (commit ${siteInfo.statusCommit ? String(siteInfo.statusCommit).slice(0, 7) : '?'}) · test run recorded: ${siteInfo.testsRecorded}`);
  console.log(`record:   repo site/ last commit ${siteInfo.repoSiteHead || '?'} · repo site/data/status.json generated ${siteInfo.repoSiteStatusGenerated}`);
  if (siteInfo.olderThanRepoSite) console.log('record:   NOTE — this copy is OLDER than site/ in the repository; stage again (tools/stage-preview.sh) before the final recording.');
  const skipped = [];
  shots = shots.filter((x) => {
    if (x.needsHardenedWizard && siteInfo.staleWizard) { skipped.push({ id: x.id, why: 'the staged wizard predates the SITE-1 fix: it still writes a payable file for the made-up demo owner (it says the owner "owns this door’s gifts"); stage the current site to film this shot' }); return false; }
    return true;
  });
  for (const x of skipped) console.log(`record:   NOTE — shot ${x.id} is left out: ${x.why}.`);
  if (!siteInfo.noindex) console.log('record:   NOTE — the page has no noindex marker: this is not a staged copy.');

  let playwright = null;
  for (const d of [process.env.PLAYWRIGHT_DIR, ...(process.env.NODE_PATH || '').split(':'), '/usr/lib/node_modules'].filter(Boolean)) { try { playwright = createRequire(`${d.replace(/\/?$/, '/')}x.js`)('playwright'); break; } catch { /* next */ } }
  if (!playwright) { console.error('record: playwright is not installed in this container'); rmSync(snap, { recursive: true, force: true }); return 4; }

  const srv = await startServer(snap, { port: opts.port });
  const passes = (opts.only ? [PASSES[opts.only]] : [PASSES[1280], PASSES[390]]);
  const browser = await playwright.chromium.launch();
  const watchdog = setTimeout(async () => { console.error('record: WATCHDOG — the run exceeded 15 minutes; closing the browser'); await Promise.race([browser.close(), sleep(5000)]); process.exit(5); }, 15 * 60 * 1000);
  watchdog.unref();
  const summary = [];
  let exitCode = 0;
  try {
    for (const pass of passes) {
      console.log(`\nrecord: pass ${pass.label}${opts.video ? '' : ' (dry run, no video)'}`);
      const res = await recordPass(browser, srv, pass, opts, shots);
      for (const s of res.shots) console.log(`  ${s.id.padEnd(4)} planned ${String(s.planned_s).padStart(5)} s · actual ${String(s.actual_s).padStart(5)} s${s.overran ? '  (the actions took longer than planned)' : ''} · ${s.title}`);
      if (res.shots.length) console.log(`  total: planned ${res.shots.reduce((a, s) => a + s.planned_s, 0).toFixed(1)} s · actual ${res.shots.reduce((a, s) => a + s.actual_s, 0).toFixed(1)} s`);
      for (const w of res.warnings) console.log(`  warning: ${w}`);
      if (res.error) console.log(`  FAILED: ${res.error}`);
      for (const p of res.problems) console.log(`  PAGE PROBLEM: ${p}`);
      console.log(`  requests served on loopback: ${res.traffic.requests} · non-loopback attempts (all aborted): ${res.traffic.external.length}`);
      summary.push({ pass, res });
      if (res.exitCode && !exitCode) exitCode = res.exitCode;
      if (res.exitCode) { if (res.video) { const keep = join(opts.out, `FAILED-${BASENAME}-${pass.label}.webm`); try { renameSync(res.video, keep); console.log(`  the raw video of the failed pass is kept at ${keep}`); } catch { /* ignore */ } } break; }
    }
  } finally {
    clearTimeout(watchdog);
    await Promise.race([browser.close(), sleep(15000)]);
    await srv.close();
    rmSync(snap, { recursive: true, force: true });
  }
  // outputs
  const done = [];
  for (const { pass, res } of summary) {
    if (res.exitCode || !opts.video || !res.video) continue;
    const rawName = `${BASENAME}-${pass.label}.raw.webm`;
    renameSync(res.video, join(opts.out, rawName));
    const length = res.endMs / 1000 - res.trimStart + 0.2;
    if (length > CUT_LIMIT_S) { const w = `the ${pass.label} cut is ${length.toFixed(1)} s, longer than the ${CUT_LIMIT_S} s limit — shorten a shot or leave one out`; res.warnings.push(w); console.log(`  WARNING: ${w}`); }
    const shifted = res.shots.map((s) => ({ ...s, start_s: +(s.start_s - res.trimStart).toFixed(2), end_s: +(s.end_s - res.trimStart).toFixed(2) }));
    const caps = res.caps.map((c) => ({ ...c, t: +(c.t - res.trimStart).toFixed(2) }));
    writeFileSync(join(opts.out, `${BASENAME}-${pass.label}.shots.json`), `${JSON.stringify({ spec: 'ohana-demo-shots/0.1', recorded_at: new Date().toISOString(), pace: opts.pace, site: siteInfo, pass: pass.label, raw: rawName, trim_start_s: +res.trimStart.toFixed(2), length_s: +length.toFixed(2),
      shots: shifted, skipped, captions: caps, facts: res.facts, warnings: res.warnings, traffic: { loopback_requests: res.traffic.requests, non_loopback_attempts: res.traffic.external.length } }, null, 2)}\n`);
    const cardStart = (caps.find((c) => c.pos === 'card') || { t: length }).t;
    writeVtt(join(opts.out, `${BASENAME}-${pass.label}.vtt`), caps.filter((c) => c.pos !== 'card'), cardStart);
    done.push(pass.label);
    try { rmSync(res.rawDir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
  for (const { res } of summary) { if (res.rawDir && existsSync(res.rawDir)) { try { rmSync(res.rawDir, { recursive: true, force: true }); } catch { /* ignore */ } } }
  console.log('\nrecord: summary');
  for (const label of done) {
    if (opts.convert) { try { printConverted(convertPass(opts.out, label)); } catch (e) { console.error(`record: ${e.message}`); exitCode = exitCode || 4; } }
    else console.log(`  ${label}: raw video and shots.json written to ${opts.out} (not converted)`);
  }
  console.log(exitCode === 0 ? 'record: done' : `record: FAILED (exit ${exitCode})`);
  return exitCode;
}

try { process.exitCode = await main(); } catch (e) { console.error(`record: ${e && e.stack ? e.stack.split('\n').slice(0, 4).join(' ⏎ ') : e}`); process.exitCode = 4; }
