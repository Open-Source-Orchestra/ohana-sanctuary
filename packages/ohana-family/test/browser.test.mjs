// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// browser.test.mjs — the demo in a real Chromium (Playwright, headless), desktop 1280 and phone 390, under the container-wide browser lock `flock /tmp/ohana-pw.lock`
// (BUILD-RULES: one browser at a time). Skipped and DECLARED when: OHANA_NO_BROWSER=1 / OGR_SKIP_BROWSER=1, Playwright or Chromium missing, or the lock is not free within 120 s.
//   · the family mounts from <div data-ohana-family data-pages=…>: every selected member is on the page, with role=img (the fox: its own svg) and a name that says "machines"
//   · the crow: a click opens his call (role=status) with the canon words; Escape closes it; the call sits over the DRAWING, never over a word
//   · a tap on a friend makes it cheer (data-state=cheer), then rest; the ✕ (≥ 44 px) unmounts the grid
//   · L9 no-covered-text audit, the kit's way: for every visible text node, the element under its centre is the node's own element or an ancestor — at the top and after a scroll,
//     desktop and phone, with the crow's call open; plus the kit's own auditPages probe (door-kit/src/audit/frame-audit.mjs) over the demo page in both views: no text hit, no control hit
//   · zero foreign requests over the whole run (L10) · reduced motion (emulated): no running CSS animation on any drawing
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';

const PKG = join(dirname(fileURLToPath(import.meta.url)), '..');
const LOCK = '/tmp/ohana-pw.lock';
const SKIP_ENV = process.env.OHANA_NO_BROWSER === '1' || process.env.OGR_SKIP_BROWSER === '1';
function loadPlaywright() { for (const r of ['/usr/lib/node_modules/', '/usr/local/lib/node_modules/']) { try { return createRequire(r)('playwright'); } catch { /* next */ } } return null; }
function takeLock(waitSec) {
  return new Promise((resolve) => {
    if (!existsSync('/usr/bin/flock')) return resolve(null);
    const child = spawn('/usr/bin/flock', ['-w', String(waitSec), LOCK, 'sh', '-c', 'echo locked; exec sleep 3600'], { stdio: ['ignore', 'pipe', 'ignore'], detached: true });
    let got = false;
    const release = () => { try { process.kill(-child.pid, 'SIGTERM'); } catch { /* gone */ } };
    child.stdout.on('data', (d) => { if (!got && String(d).includes('locked')) { got = true; resolve(release); } });
    child.on('exit', () => { if (!got) resolve(null); });
  });
}
let skip = SKIP_ENV ? 'OHANA_NO_BROWSER / OGR_SKIP_BROWSER set — browser test skipped on request (declared)' : false;
const pw = skip ? null : loadPlaywright();
if (!skip && !pw) skip = 'Playwright is not installed in this container';
if (!skip && !existsSync(pw.chromium.executablePath())) skip = 'Playwright Chromium is not installed in this container';

const AUDIT = () => {
  const bad = [];
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  let n;
  while ((n = walker.nextNode())) {
    if (!n.nodeValue.trim() || !n.parentElement) continue;
    const el = n.parentElement;
    if (el.closest('script,style,[hidden],[aria-hidden="true"]')) continue;
    const r = document.createRange(); r.selectNodeContents(n);
    const rect = r.getBoundingClientRect();
    if (rect.width < 2 || rect.height < 2 || rect.bottom < 0 || rect.top > innerHeight || rect.right < 0 || rect.left > innerWidth) continue;
    const cx = Math.min(innerWidth - 1, Math.max(0, rect.left + rect.width / 2)), cy = Math.min(innerHeight - 1, Math.max(0, rect.top + rect.height / 2));
    const hit = document.elementFromPoint(cx, cy);
    if (hit && hit !== el && !el.contains(hit) && !hit.contains(el)) bad.push({ text: n.nodeValue.trim().slice(0, 40), under: hit.className || hit.tagName });
  }
  return bad;
};

test('ohana-family · browser: mount, the crow, cheer, ✕, L9 audit (ours + the kit\'s), zero foreign requests, reduced motion (desktop 1280 + phone 390)', { skip, timeout: 600000 }, async (t) => {
  const release = await takeLock(120);
  if (!release) { t.skip('the shared Playwright lock was not free within 120 s — browser test SKIPPED (declared, not green)'); return; }
  const { serveDemo } = await import('../tools/serve-demo.mjs');
  const srv = await serveDemo();
  const origin = new URL(srv.url).origin;
  const browser = await pw.chromium.launch();
  const foreign = [];
  try {
    for (const [label, w, h, phone, reduced] of [['desktop', 1280, 900, false, false], ['phone', 390, 844, true, false], ['desktop/reduced', 1280, 900, false, true]]) {
      const ctx = await browser.newContext({ viewport: { width: w, height: h }, isMobile: phone, hasTouch: phone, reducedMotion: reduced ? 'reduce' : 'no-preference' });
      const page = await ctx.newPage();
      const errors = []; page.on('pageerror', (e) => errors.push(String(e)));
      page.on('request', (r) => { if (!r.url().startsWith(origin)) foreign.push(label + ' ' + r.url()); });
      await page.goto(srv.url, { waitUntil: 'networkidle' });
      await page.waitForSelector('[data-ohana-family-mounted]');
      assert.deepEqual(errors, [], label + ': no script error');
      const grids = await page.$$eval('[data-ohana-family]', (els) => els.map((e) => ({ pages: e.dataset.pages, cards: e.querySelectorAll('.of-card').length, imgs: e.querySelectorAll('.wf-wrap[role=img], .jf-wrap svg[aria-label]').length, x: e.querySelectorAll('.of-x').length })));
      const reg = JSON.parse(await page.evaluate(() => JSON.stringify(OhanaFamily.registry)));
      const want = (p) => Object.keys(reg.members).filter((id) => reg.members[id].pages.includes(p)).length;
      assert.deepEqual(grids, [{ pages: 'sanctuary', cards: want('sanctuary'), imgs: want('sanctuary'), x: 1 }, { pages: 'buskerbot', cards: want('buskerbot'), imgs: want('buskerbot'), x: 1 }], label + ': both grids, every selected member drawn, one ✕ each');
      const labels = await page.$$eval('.wf-wrap[role=img], .jf-wrap svg[aria-label]', (els) => els.map((e) => e.getAttribute('aria-label')));
      for (const l of labels) assert.match(l, /a drawing made by machines of the ʻohana$/, label + ': every drawing says it is made by machines');
      assert.equal(await page.$$eval('.wf-wrap[tabindex="0"], .jf-wrap[tabindex="0"]', (e) => e.length), labels.length, label + ': keyboard focus on every drawing');
      // the crow
      const crow = (await page.$$('[data-member="kaaak"] .of-tap'))[0];
      await crow.scrollIntoViewIfNeeded(); await crow.click();
      await page.waitForSelector('[data-member="kaaak"] .of-call[role=status]');
      const call = await page.$eval('[data-member="kaaak"] .of-call', (e) => e.textContent);
      assert.match(call, /^KAAAK!!! I'M KAAAK — KICK ASS AGENT ASSISTANT KIT/, label + ': the crow introduces himself');
      assert.match(call, /crow assistant since he first started building agents/, label + ': the lore travels with him');
      assert.deepEqual(await page.evaluate(AUDIT), [], label + ': no covered text with the call open');
      await page.keyboard.press('Escape');
      await page.waitForFunction(() => !document.querySelector('.of-call'));
      // a tap cheers
      const kani = (await page.$$('[data-member="kani"] .of-tap'))[0];
      await kani.scrollIntoViewIfNeeded(); await kani.click();
      assert.equal(await page.$eval('[data-member="kani"] .wf-wrap', (e) => e.dataset.state), 'cheer', label + ': a tap makes Kani cheer');
      // L9 — ours, top and scrolled
      await page.evaluate(() => window.scrollTo(0, 0));
      assert.deepEqual(await page.evaluate(AUDIT), [], label + ': no covered text at the top');
      await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight / 2));
      assert.deepEqual(await page.evaluate(AUDIT), [], label + ': no covered text after a scroll');
      if (reduced) {
        const running = await page.evaluate(() => document.getAnimations().filter((a) => a.playState === 'running' && a.effect && a.effect.target && a.effect.target.closest('.of-family')).length);
        assert.equal(running, 0, 'reduced motion: nothing animates in the family');
      }
      // the ✕ unmounts
      const x = (await page.$$('.of-x'))[1]; await x.scrollIntoViewIfNeeded();
      const box = await x.boundingBox(); assert.ok(box.width >= 44 && box.height >= 44, label + ': the ✕ is a 44 px target');
      await x.click();
      assert.equal(await page.$$eval('[data-ohana-family-closed]', (e) => e.length), 1, label + ': the ✕ closed that grid');
      await ctx.close();
    }
    // the kit's own L9 probe over the demo page (no frames on it: `noFrame` is expected and not a fault here; text/control/self hits and moved pieces are)
    const { auditPages } = await import(pathToFileURL(join(PKG, '..', 'door-kit', 'src', 'audit', 'frame-audit.mjs')).href);
    const kit = await auditPages({ url: origin + '/', pages: ['demo/index.html'], views: [{ name: 'desktop', w: 1280, h: 900 }, { name: 'phone', w: 390, h: 844, mobile: true }], settleMs: 800 });
    for (const r of kit.results) { assert.equal(r.error, undefined, 'kit probe ran: ' + r.view); assert.deepEqual([r.textHits, r.ctrlHits, r.selfHits, r.moved], [[], [], [], []], 'kit probe clean: ' + r.view); }
    assert.deepEqual(kit.requests, [], 'the kit recorder saw no foreign request');
    assert.deepEqual(foreign, [], 'no request left the origin');
  } finally {
    await browser.close(); await srv.close(); release();
  }
});
