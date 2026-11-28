// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// Shared helpers of the browser suite: Playwright loading, a traffic recorder, axe, and an INDEPENDENT "words under a button" probe
// (the idea of the frames audit — elementsFromPoint over a grid — re-written here; it does not share a line with tv.js).
import { createRequire } from 'node:module';
import { existsSync } from 'node:fs';
import assert from 'node:assert/strict';

export async function loadPlaywright() {
  try { return await import('playwright'); } catch { /* next */ }
  for (const r of ['/usr/lib/node_modules/', '/usr/local/lib/node_modules/']) { try { return createRequire(r)('playwright'); } catch { /* next */ } }
  throw new Error('playwright not found');
}
export function axePath() {
  const c = [process.env.AXE_PATH, '/workspace/.cache/pw/node_modules/axe-core/axe.min.js', '/shared/build-library/test/vendor/axe.min.js', '/usr/lib/node_modules/axe-core/axe.min.js'].filter(Boolean);
  try { c.push(createRequire('/usr/lib/node_modules/').resolve('axe-core/axe.min.js')); } catch { /* not installed */ }
  return c.find((p) => existsSync(p)) || null;
}

export const results = [];
export const skipped = [];
export async function check(name, fn) {
  const t0 = Date.now();
  try { await fn(); results.push({ name, ok: true, ms: Date.now() - t0 }); }
  catch (e) { results.push({ name, ok: false, ms: Date.now() - t0, detail: String(e && e.stack ? e.message + (e.actual !== undefined ? `\n actual: ${JSON.stringify(e.actual)?.slice(0, 300)}\n expected: ${JSON.stringify(e.expected)?.slice(0, 300)}` : '') : e).slice(0, 900) }); }
}
export const skip = (name, why) => skipped.push({ name, why });

/** records every request of a page, plus console errors and page errors */
export class Recorder {
  constructor(page) {
    this.requests = []; this.errors = []; this.responses = []; this.csp = [];
    page.on('request', (r) => this.requests.push({ url: r.url(), type: r.resourceType(), method: r.method(), range: r.headers().range || null, frame: r.frame() === page.mainFrame() }));
    page.on('pageerror', (e) => this.errors.push(`pageerror: ${e.message}`));
    page.on('console', (m) => { const t = m.text(); if (/Content Security Policy|Refused to/.test(t)) this.csp.push(t); else if (m.type() === 'error') this.errors.push(`console.error: ${t}`); });
    page.on('response', async (r) => { try { const u = r.url(); if (/\.(?:vtt|json|txt)(?:\?|$)/.test(u)) this.responses.push({ url: u, status: r.status(), body: (await r.text()).slice(0, 200000) }); } catch { /* body gone */ } });
  }
  mark() { return this.requests.length; }
  since(m) { return this.requests.slice(m); }
  paths(from = 0) { return this.requests.slice(from).map((r) => new URL(r.url).pathname); }
}

export async function open(browser, url, { viewport = { width: 1280, height: 800 }, reducedMotion = 'no-preference', mobile = false, init = null, permissions = [] } = {}) {
  const ctx = await browser.newContext({ viewport, reducedMotion, isMobile: mobile, hasTouch: mobile, deviceScaleFactor: 1, permissions, serviceWorkers: 'block' });
  if (init) await ctx.addInitScript(init);
  const page = await ctx.newPage();
  const rec = new Recorder(page);
  await page.goto(url, { waitUntil: 'load' });
  await page.waitForTimeout(700);
  return { ctx, page, rec, close: () => ctx.close() };
}

/** axe-core, served same-origin by the test server (the pages' CSP forbids inline script) — serious/critical only */
export async function axe(page, { include = null, tags = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'] } = {}) {
  if (!(await page.evaluate(() => !!window.axe))) await page.addScriptTag({ url: '/__axe.js' });
  const r = await page.evaluate(async ({ include, tags }) => { const res = await window.axe.run(include ? { include: [[include]] } : document, { runOnly: { type: 'tag', values: tags } }); return res.violations.map((v) => ({ id: v.id, impact: v.impact, help: v.help, nodes: v.nodes.slice(0, 3).map((n) => n.target.join(' ') + ' :: ' + (n.failureSummary || '').split('\n')[1]) })); }, { include, tags });
  return { all: r, bad: r.filter((v) => v.impact === 'serious' || v.impact === 'critical') };
}

/** words (or page controls) under a rectangle, judged from the outside */
export const PROBE = `(rect, ignoreSel) => {
  const vw = innerWidth, vh = innerHeight; const hits = { text: [], control: [] };
  const mine = (a) => !!a.closest(ignoreSel);
  const own = (a) => { let n = 0; for (const c of a.childNodes) if (c.nodeType === 3) n += (c.nodeValue || '').replace(/\\s+/g, ' ').trim().length; return n; };
  for (let i = 0; i < 5; i++) for (let j = 0; j < 5; j++) {
    const x = rect.left + 1 + ((rect.width - 2) * i) / 4, y = rect.top + 1 + ((rect.height - 2) * j) / 4;
    if (x < 0 || y < 0 || x >= vw || y >= vh) continue;
    for (const el of document.elementsFromPoint(x, y)) {
      if (el === document.body || el === document.documentElement || mine(el)) continue;
      for (let a = el; a && a !== document.body && a !== document.documentElement; a = a.parentElement) {
        if (mine(a)) break;
        const cs = getComputedStyle(a);
        if (cs.visibility === 'hidden' || +cs.opacity < 0.05) break;
        if (own(a) > 2 || (/^(P|LI|H1|H2|H3|BLOCKQUOTE|A|SPAN|B|STRONG|EM|LABEL|FIGCAPTION)$/.test(a.tagName) && (a.innerText || '').trim().length > 2)) { const b = a.getBoundingClientRect(); if (b.width * b.height > 150) { hits.text.push(a.tagName + ':' + (a.innerText || '').trim().slice(0, 30)); break; } }
        if ((cs.position === 'fixed' || cs.position === 'sticky') && cs.pointerEvents !== 'none') { const b = a.getBoundingClientRect(); if (b.width * b.height < vw * vh * 0.35) { hits.control.push(a.tagName + '#' + a.id); break; } }
      }
    }
  }
  return hits;
}`;
export const probe = (page, rect, ignoreSel) => page.evaluate(`(${PROBE})(${JSON.stringify(rect)}, ${JSON.stringify(ignoreSel)})`);
export const rectOf = (page, sel) => page.evaluate((s) => { const e = document.querySelector(s); if (!e) return null; const r = e.getBoundingClientRect(); return { left: Math.round(r.left * 10) / 10, top: Math.round(r.top * 10) / 10, width: Math.round(r.width * 10) / 10, height: Math.round(r.height * 10) / 10, right: Math.round(r.right * 10) / 10, bottom: Math.round(r.bottom * 10) / 10 }; }, sel);

export const STATIC_TYPES = new Set(['document', 'stylesheet', 'script']);
/** the page has asked for nothing but its own document, stylesheet and scripts */
export function onlyStatic(rec, allowedPaths) {
  const bad = rec.requests.filter((r) => !STATIC_TYPES.has(r.type));
  assert.deepEqual(bad.map((r) => `${r.type} ${r.url}`), [], 'no fetch, media, image, font or other request before a tap');
  assert.deepEqual([...new Set(rec.paths())].sort(), [...allowedPaths].sort(), 'exactly the page and its own assets');
  const origins = new Set(rec.requests.map((r) => new URL(r.url).origin)); assert.equal(origins.size, 1, `one origin only (${[...origins]})`);
}
export const visible = (page, sel) => page.evaluate((s) => { const e = document.querySelector(s); if (!e) return false; const cs = getComputedStyle(e); const r = e.getBoundingClientRect(); return cs.display !== 'none' && cs.visibility !== 'hidden' && r.width > 0 && r.height > 0 && !e.closest('[hidden]'); }, sel);
