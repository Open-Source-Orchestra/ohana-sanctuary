// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// onboard-browser.test.mjs — the onboarding door in a real Chromium (Playwright, headless), desktop 1280 and phone 390, under the container-wide browser lock
// `flock /tmp/ohana-pw.lock`. Skipped and DECLARED when OHANA_NO_BROWSER=1 / OGR_SKIP_BROWSER=1, Playwright or Chromium missing, or the lock is not free within 120 s.
// A fake EIP-6963 announcer (one wallet, io.rabby) is injected before the page loads — so the "real extension" is NOT what this proves. What it proves:
//   · the grid renders every friend of friends.json, none pre-selected; the shuffle note is on the page; the announced wallet's friend wears the badge and
//     NO provider.request happened (L10)
//   · pick Kai → the program with Kai mounted beside the lessons; Kai's own lesson (gas) comes first; all lessons are readable; a right answer → cheer;
//     the scam test → shield and the verdict; the Name step offers Coinbase Wallet's universal link on the phone and the honest "nothing announced" words on desktop
//   · the ✕ closes the program and shows the grid again (still no wallet call)
//   · pick Lāpaki (announced) → "Connect Rabby Wallet"; the page says what the wallet will say BEFORE it asks; the greeting shows the shortened address only;
//     exactly one wallet call, eth_requestAccounts; the friend cheers
//   · ?friend=kujo deep-links the fox's program (his tagline, his art, the lit steward card); ?friend=nope leaves the grid
//   · L9: no fixed/sticky element of ours; for every visible text node the element under its centre is its own element or an ancestor (top + after a scroll)
//   · reduced motion (emulated, phone): no running animation on any friend · no request leaves the origin across the whole run
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const PKG = join(dirname(fileURLToPath(import.meta.url)), '..');
const LOCK = '/tmp/ohana-pw.lock';
const SKIP_ENV = process.env.OHANA_NO_BROWSER === '1' || process.env.OGR_SKIP_BROWSER === '1';
const manifest = JSON.parse(readFileSync(join(PKG, 'friends.json'), 'utf8'));
const lessons = JSON.parse(readFileSync(join(PKG, 'src', 'lessons.json'), 'utf8'));
const IDS = Object.keys(manifest.friends);

function loadPlaywright() {
  for (const r of ['/usr/lib/node_modules/', '/usr/local/lib/node_modules/']) { try { return createRequire(r)('playwright'); } catch { /* next */ } }
  return null;
}
function takeLock(waitSec) {
  return new Promise((resolve) => {
    if (!existsSync('/usr/bin/flock')) return resolve(null);
    const child = spawn('/usr/bin/flock', ['-w', String(waitSec), LOCK, 'sh', '-c', 'echo locked; exec sleep 3600'], { stdio: ['ignore', 'pipe', 'ignore'], detached: true });
    let got = false;
    const release = () => { try { process.kill(-child.pid, 'SIGTERM'); } catch { /* already gone */ } };
    child.stdout.on('data', (d) => { if (!got && String(d).includes('locked')) { got = true; resolve(release); } });
    child.on('exit', () => { if (!got) resolve(null); });
  });
}

// the fake announcer: one wallet (Rabby), answering the page's request; its provider counts every call
const FAKE_ANNOUNCER = `
  window.__calls = [];
  const provider = { request: async (a) => { window.__calls.push(a.method); if (a.method === 'eth_requestAccounts') return ['0x${'ab'.repeat(20)}']; throw new Error('not here'); } };
  const detail = Object.freeze({ info: { uuid: 'fake-rabby-1', name: 'Rabby Wallet', rdns: 'io.rabby', icon: 'data:image/svg+xml,' }, provider });
  const announce = () => window.dispatchEvent(new CustomEvent('eip6963:announceProvider', { detail }));
  window.addEventListener('eip6963:requestProvider', announce);
  announce();
`;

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
    const er = el.getBoundingClientRect();
    if (er.width < 2 || er.height < 2) continue;                       // a screen-reader-only element (1 × 1 px, clipped): its words are not on the screen, so nothing can cover them
    const r = document.createRange(); r.selectNodeContents(n);
    const rect = r.getBoundingClientRect();
    if (rect.width < 2 || rect.height < 2 || rect.bottom < 0 || rect.top > innerHeight || rect.right < 0 || rect.left > innerWidth) continue;
    const cx = Math.min(innerWidth - 1, Math.max(0, rect.left + rect.width / 2)), cy = Math.min(innerHeight - 1, Math.max(0, rect.top + rect.height / 2));
    const hit = document.elementFromPoint(cx, cy);
    if (hit && hit !== el && !el.contains(hit) && !hit.contains(el)) bad.push({ text: n.nodeValue.trim().slice(0, 40), under: hit.className || hit.tagName });
  }
  return bad;
};
const FIXED = () => [...document.querySelectorAll('body *')].filter((e) => ['fixed', 'sticky'].includes(getComputedStyle(e).position)).map((e) => e.className || e.tagName);
const STATE = (sel) => { const e = document.querySelector(sel); return e ? (e.dataset.state || (e.querySelector('svg') && e.querySelector('svg').dataset.state) || '') : ''; };

test('wallet-friends · onboard in a browser: grid, pick → lessons with that friend, shield, ✕, connect the chosen rdns only, deep link, L9, zero foreign requests (desktop 1280 + phone 390)', { skip, timeout: 600000 }, async (t) => {
  const release = await takeLock(120);
  if (!release) { t.skip('the shared Playwright lock was not free within 120 s — browser test SKIPPED (declared, not green)'); return; }
  const { serveDemo } = await import('../tools/serve-demo.mjs');
  const { server, url: demoUrl } = await serveDemo({ port: 18448 });
  const origin = new URL(demoUrl).origin;
  const url = origin + '/wallet-friends/onboard/index.html';
  const browser = await pw.chromium.launch({ headless: true });
  const foreign = [];
  const correctOf = (id) => lessons.lessons.find((l) => l.id === id).quiz.options.find((o) => o.correct).text;
  try {
    for (const [label, viewport, reduced] of [['desktop', { width: 1280, height: 900 }, false], ['phone', { width: 390, height: 844 }, false], ['phone-reduced', { width: 390, height: 844 }, true]]) {
      const phone = viewport.width < 500;
      const ctx = await browser.newContext({ viewport, reducedMotion: reduced ? 'reduce' : 'no-preference', isMobile: phone, hasTouch: phone,
        ...(phone ? { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1' } : {}) });
      await ctx.addInitScript(FAKE_ANNOUNCER);
      const page = await ctx.newPage();
      const errors = [];
      page.on('pageerror', (e) => errors.push(String(e)));
      page.on('request', (r) => { if (!r.url().startsWith(origin)) foreign.push(label + ' ' + r.url()); });
      const tap = (sel) => page.$eval(sel, (el) => el.click());        // a programmatic click: the 390 px emulation's actionability check saw rows move mid-scroll (5 Dec, picker demo)

      await page.goto(url, { waitUntil: 'networkidle' });
      await page.waitForFunction((n) => document.querySelectorAll('#grid .pick').length === n, IDS.length);
      // step 0: every friend, none pre-selected, the shuffle note, the badge on the announced wallet's friend only, no call
      const tiles = await page.$$eval('#grid .pick', (els) => els.map((e) => ({ id: e.dataset.friend, pressed: e.getAttribute('aria-pressed'), badge: !e.querySelector('.badge').hidden, label: e.getAttribute('aria-label'), art: !!e.querySelector('.wf-wrap, .jf-wrap') })));
      assert.deepEqual(tiles.map((x) => x.id).sort(), IDS.slice().sort(), label + ': every friend on the grid');
      assert.ok(tiles.every((x) => x.pressed === null && x.art), label + ': nothing pre-selected, every tile drawn');
      assert.deepEqual(tiles.filter((x) => x.badge).map((x) => x.id), ['lapaki'], label + ': the badge sits on the announced wallet\'s friend only');
      assert.match(await page.$eval('#shuffle-note', (e) => e.textContent), /shuffles every visit/);
      assert.deepEqual(await page.evaluate(() => window.__calls), [], label + ': L10 — the badge cost no wallet call');
      assert.equal(await page.$eval('#program', (e) => e.hidden), true);

      // pick Kai → the program
      await tap('#grid .pick[data-friend="kai"]');
      await page.waitForFunction(() => !document.querySelector('#program').hidden && document.querySelectorAll('#program .wf-lesson').length > 0);
      assert.equal(await page.$eval('#choose', (e) => e.hidden), true, label + ': the grid folds away');
      assert.equal(await page.$eval('#h1', (e) => e.textContent), 'Kai never asks.');
      assert.ok(await page.$('#stage .wf-wrap[data-friend="kai"]'), label + ': Kai is mounted beside the lessons');
      assert.match(await page.$eval('#program .greet', (e) => e.textContent), /Round, calm, a little bit of ocean/, 'the personality is the greeting');
      assert.match(await page.$eval('#program .same', (e) => e.textContent), /The lessons are the same for every friend; only the friend is yours/);
      const titles = await page.$$eval('#program .wf-lesson h3', (els) => els.map((e) => e.textContent));
      assert.equal(titles.length, lessons.lessons.length, label + ': all lessons readable');
      assert.equal(titles[0], lessons.lessons.find((l) => l.id === 'gas').title, 'Kai\'s own lesson (gas) comes first');
      assert.match(await page.$eval('#program', (e) => e.textContent), /Your wallet does not speak ERC-7715 yet — when it does, this step lights up/, label + ': honest steward words for Coinbase Wallet');
      assert.ok(await page.$('#program [data-pack="kai-pack.json"]'), 'Download kai-pack.json');
      assert.equal((await page.$$eval('#program .x', (els) => els.length)), 1, label + ': one ✕, in flow');
      // the quiz: the right answer makes Kai cheer
      await page.$$eval('#program .wf-lesson:first-of-type .wf-opt', (btns, text) => btns.find((b) => b.textContent === text).click(), correctOf('gas'));
      assert.equal(await page.evaluate(STATE, '#stage .wf-wrap'), 'cheer', label + ': a right answer → cheer');
      // the scam test → shield
      await page.fill('#wf-scamwords', 'apple banana cherry');
      await page.$eval('#program .wf-scam .wf-opt', (b) => b.click());
      await page.waitForFunction(() => !document.querySelector('#program .wf-verdict').hidden);
      assert.equal(await page.evaluate(STATE, '#stage .wf-wrap'), 'shield', label + ': the scam test → shield');
      assert.equal(await page.$eval('#wf-scamwords', (e) => e.value), '', 'whatever was typed is dropped');
      // the Name step for Kai: nothing announced for Coinbase → phone: its universal link; desktop: the honest words + copy
      if (phone) {
        const href = await page.$eval('#program .btnrow a.btn', (a) => a.getAttribute('href'));
        assert.match(href, /^https:\/\/go\.cb-w\.com\/dapp\?cb_url=http%3A%2F%2F127\.0\.0\.1/, label + ': Coinbase Wallet\'s universal link carries this page');
      } else {
        assert.match(await page.$eval('#program', (e) => e.textContent), /No Coinbase Wallet \/ Base announced itself in this browser \(EIP-6963\)/);
      }
      assert.deepEqual(await page.evaluate(() => window.__calls), [], label + ': still no wallet call');
      // L9 in the program view
      assert.deepEqual(await page.evaluate(FIXED), [], label + ': nothing fixed or sticky');
      assert.deepEqual(await page.evaluate(AUDIT), [], label + ': no covered text at the top of the program');
      await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight / 2));
      assert.deepEqual(await page.evaluate(AUDIT), [], label + ': no covered text after a scroll');
      if (reduced) {
        const running = await page.evaluate(() => document.getAnimations().filter((a) => a.playState === 'running' && a.effect && a.effect.target && a.effect.target.closest('.wf-wrap, .jf-wrap')).length);
        assert.equal(running, 0, 'reduced motion: nothing animates');
      }
      // ✕ → the grid again
      const x = await page.$('#program .x');
      const box = await x.boundingBox();
      assert.ok(box.width >= 44 && box.height >= 44, label + ': the ✕ is a 44 px target');
      await tap('#program .x');
      await page.waitForFunction(() => document.querySelector('#program').hidden && !document.querySelector('#choose').hidden);
      assert.equal(await page.$$eval('#stage', (els) => els.length), 0, 'the friend is gone with the program');
      assert.equal(await page.evaluate(() => location.search), '', 'the query is cleared');

      // pick Lāpaki — the announced wallet: Connect, with the words said before the ask
      await tap('#grid .pick[data-friend="lapaki"]');
      await page.waitForFunction(() => !document.querySelector('#program').hidden);
      assert.equal(await page.evaluate(() => location.search), '?friend=lapaki', 'the deep link is written as the visitor chooses');
      const btns = await page.$$eval('#program .btnrow button.btn[data-rdns]', (els) => els.map((e) => [e.dataset.rdns, e.textContent]));
      assert.deepEqual(btns, [['io.rabby', 'Connect Rabby Wallet']], label + ': Connect for the chosen rdns only');
      await tap('#program button.btn[data-rdns="io.rabby"]');
      await page.waitForFunction(() => /greets 0xabab…abab/.test(document.querySelector('#program .addr').textContent));
      assert.deepEqual(await page.evaluate(() => window.__calls), ['eth_requestAccounts'], label + ': one call, after the tap');
      assert.match(await page.$eval('#program .addr', (e) => e.textContent), /^Lāpaki greets 0xabab…abab — a greeting, not a login\.$/, 'the shortened public address and nothing else');
      assert.ok(!(await page.$eval('#program', (e) => e.textContent)).includes('ab'.repeat(20)), 'the full address is never printed');
      assert.equal(await page.evaluate(STATE, '#stage .wf-wrap'), 'cheer', label + ': the friend cheers on connect');

      // the deep link: the fox's door
      await page.goto(url + '?friend=kujo', { waitUntil: 'networkidle' });
      await page.waitForFunction(() => !document.querySelector('#program').hidden);
      assert.equal(await page.$eval('#h1', (e) => e.textContent), 'KuJo never asks.');
      assert.match(await page.$eval('#program .tagline', (e) => e.textContent), /koo-jo/);
      assert.ok(await page.$('#stage .jf-wrap'), 'the fox as drawn');
      assert.equal(await page.$eval('#program .wf-lesson h3', (e) => e.textContent), lessons.lessons.find((l) => l.id === 'wallet').title, 'the fox\'s first lesson');
      await page.$eval('#program .step:last-of-type button.btn', (b) => b.click());
      await page.waitForFunction(() => !document.querySelector('#program .permcard').hidden);
      assert.equal(await page.$eval('#program .permcard .honest', (e) => e.dataset.speaks), 'true', 'MetaMask: the steward card is lit');
      assert.match(await page.$eval('#program .permcard', (e) => e.textContent), /not run a live grant/);
      assert.ok(await page.$('#program .permcard.lit'));
      await page.goto(url + '?friend=nope', { waitUntil: 'networkidle' });
      await page.waitForFunction((n) => document.querySelectorAll('#grid .pick').length === n, IDS.length);
      assert.equal(await page.$eval('#program', (e) => e.hidden), true, 'an unknown friend id leaves the grid');
      assert.deepEqual(errors, [], label + ': no page errors');
      await ctx.close();
    }
    assert.deepEqual(foreign, [], 'no request left the origin');
  } finally {
    await browser.close();
    if (typeof server.closeAllConnections === 'function') server.closeAllConnections();
    await new Promise((r) => server.close(r));
    release();
  }
});
