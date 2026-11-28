// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// Helpers of the browser suite: Playwright + axe discovery, and the per-scenario page recorder (the "traffic recorder" of law L10).
import { createRequire } from 'node:module';
import { existsSync } from 'node:fs';

export function loadPlaywright() {
  const dirs = [process.env.PLAYWRIGHT_DIR, ...(process.env.NODE_PATH || '').split(':'), '/usr/lib/node_modules'].filter(Boolean);
  for (const d of dirs) { try { return createRequire(d.replace(/\/?$/, '/') + 'x.js')('playwright'); } catch { /* next */ } }
  throw new Error('playwright is not installed in this container');
}

export function findAxe() {
  const c = [process.env.AXE_CORE, '/workspace/.cache/pw/node_modules/axe-core/axe.min.js', '/workspace/infinite-garden-audit/node_modules/axe-core/axe.min.js', '/workspace/hash-cafe-test-tools/node_modules/axe-core/axe.min.js'].filter(Boolean);
  return c.find((p) => existsSync(p)) || null;
}

export const VIEWPORTS = {
  desktop: { viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 },
  phone: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true },
};

/**
 * Open a page in a fresh context with a RECORDER: every request is logged; anything that is not the local server is refused and counted as EXTERNAL;
 * console errors, page errors, failed requests and non-2xx local answers are collected. `check()` throws if any of them is not empty.
 */
export async function openPage(browser, origin, { vp = 'desktop', reduced = false, path = '/', allow = [] } = {}) {
  const ctx = await browser.newContext({ ...VIEWPORTS[vp], reducedMotion: reduced ? 'reduce' : 'no-preference', acceptDownloads: true, serviceWorkers: 'block' });
  const rec = { requests: [], external: [], errors: [], bad: [], nonGet: [] };
  await ctx.route('**/*', (route) => {
    const r = route.request();
    const u = r.url();
    if (u.startsWith(origin) || u.startsWith('data:') || u.startsWith('blob:')) {
      rec.requests.push(`${r.method()} ${u.slice(origin.length) || '/'}`);
      if (r.method() !== 'GET' && r.method() !== 'HEAD') rec.nonGet.push(`${r.method()} ${u}`);
      return route.continue();
    }
    rec.external.push(`${r.method()} ${u}`);
    return route.abort();
  });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => rec.errors.push('pageerror: ' + String(e && e.message).slice(0, 300)));
  page.on('console', (m) => { if (m.type() === 'error') rec.errors.push('console.error: ' + m.text().slice(0, 300)); });
  page.on('response', (res) => { const u = res.url(); if (u.startsWith(origin) && res.status() >= 400) rec.bad.push(`${res.status()} ${u.slice(origin.length)}`); });
  page.on('requestfailed', (r) => { if (r.url().startsWith(origin) && !/ERR_ABORTED/.test((r.failure() || {}).errorText || '')) rec.bad.push(`failed ${r.url().slice(origin.length)} ${(r.failure() || {}).errorText || ''}`); });
  await page.goto(origin + path, { waitUntil: 'load' });
  await page.waitForFunction(() => document.documentElement.getAttribute('data-osk') === 'ready', null, { timeout: 20000 });
  const check = (what = '', { errors = false } = {}) => {
    const problems = [];
    if (rec.external.length) problems.push(`EXTERNAL requests: ${rec.external.slice(0, 4).join(', ')}`);
    if (rec.nonGet.length) problems.push(`non-GET requests: ${rec.nonGet.slice(0, 3).join(', ')}`);
    if (!errors && rec.errors.length) problems.push(`console/page errors: ${rec.errors.slice(0, 3).join(' | ')}`);
    const bad = rec.bad.filter((b) => !allow.some((a) => b.includes(a)));
    if (bad.length) problems.push(`bad responses: ${bad.slice(0, 4).join(', ')}`);
    if (problems.length) throw new Error(`${what}${problems.join(' ; ')}`);
  };
  return { ctx, page, rec, check, close: () => ctx.close() };
}

/** axe-core on the current page; returns {serious:[…], other:[…]} */
export async function runAxe(page, axePath, { exclude = [] } = {}) {
  if (!axePath) throw new Error('axe-core is not installed in this container (set AXE_CORE=/path/axe.min.js)');
  // the page's Content-Security-Policy refuses an inline <script> (what addScriptTag({path}) makes): serve axe from a same-origin URL instead
  const origin = new URL(page.url()).origin;
  await page.route(`${origin}/__axe.js`, (route) => route.fulfill({ path: axePath, contentType: 'application/javascript' }));
  await page.addScriptTag({ url: `${origin}/__axe.js` });
  return page.evaluate(async (ex) => {
    const ctx = ex.length ? { exclude: ex.map((s) => [s]) } : document;
    // iframes:false — the template previews are our own vendored pages (audited by their own suite); axe would wait up to a minute for a frame that does not run axe and make this scenario depend on timing
    const r = await window.axe.run(ctx, { iframes: false, resultTypes: ['violations'], runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'] } });
    const f = (v) => ({ id: v.id, impact: v.impact, help: v.help, nodes: v.nodes.slice(0, 4).map((n) => `${n.target.join(' ')} :: ${(n.failureSummary || '').split('\n').slice(1, 3).join(' ').slice(0, 160)}`) });
    return { serious: r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map(f), other: r.violations.filter((v) => v.impact !== 'serious' && v.impact !== 'critical').map(f) };
  }, exclude);
}

/** press Tab until `sel` matches the focused element (keyboard-only reachability); returns the number of presses */
export async function tabTo(page, sel, max = 400) {
  for (let i = 0; i < max; i++) {
    const hit = await page.evaluate((s) => { const a = document.activeElement; return !!(a && a.matches && a.matches(s)); }, sel);
    if (hit) return i;
    await page.keyboard.press('Tab');
  }
  throw new Error(`keyboard: could not reach ${sel} with Tab in ${max} presses`);
}
