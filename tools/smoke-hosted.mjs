#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
//
// tools/smoke-hosted.mjs <url> — "verify on the LIVE surface": open the STAGED preview exactly as a visitor's phone would (real https, the host's real headers,
// real MIME types, a secure context), on a 390 px screen and on a desktop, and check that the page loads, the frame is worn, every demo starts, WebCrypto works,
// and nothing goes anywhere except that one origin. This is the only script in the repository that touches the network, and only the URL you give it.
// Run it under the shared browser lock:   flock /tmp/ohana-pw.lock node tools/smoke-hosted.mjs https://…/
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const url = (process.argv[2] || '').replace(/\/?$/, '/');
const shotDir = process.env.SMOKE_SHOTS || '';
if (!/^https:\/\/[a-z0-9.-]+\.taur\.link\/$/.test(url)) { console.error('usage: smoke-hosted.mjs https://<slug>-<tag>-<route>.taur.link/'); process.exit(2); }
const { chromium } = createRequire('/usr/lib/node_modules/x.js')('playwright');
const origin = url.slice(0, -1);
const out = [];
const rec = (name, ok, detail) => { out.push({ name, ok, detail }); console.log(`${ok ? 'OK  ' : 'FAIL'} ${name}${ok ? '' : ' — ' + detail}`); };
const browser = await chromium.launch();
for (const [vp, opts] of [['phone 390', { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }], ['desktop 1440', { viewport: { width: 1440, height: 900 } }]]) {
  const ctx = await browser.newContext({ ...opts, serviceWorkers: 'block' });
  const external = [];
  const errors = [];
  const bad = [];
  await ctx.route('**/*', (route) => { const u = route.request().url(); if (u.startsWith(origin) || u.startsWith('data:') || u.startsWith('blob:')) return route.continue(); external.push(u); return route.abort(); });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(String(e.message).slice(0, 200)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text().slice(0, 200)); });
  page.on('response', (r) => { if (r.url().startsWith(origin) && r.status() >= 400) bad.push(`${r.status()} ${r.url().slice(origin.length)}`); });
  try {
    const res = await page.goto(url, { waitUntil: 'load', timeout: 45000 });
    await page.waitForFunction(() => document.documentElement.getAttribute('data-osk') === 'ready', null, { timeout: 30000 });
    const h = res.headers();
    rec(`${vp}: loads over https, noindex, nosniff`, res.status() === 200 && /noindex/.test(await page.locator('meta[name=robots]').getAttribute('content')) && h['x-content-type-options'] === 'nosniff', JSON.stringify({ status: res.status(), h: h['x-content-type-options'] }));
    await page.waitForSelector('#oso-frames[data-osof-ready]', { state: 'attached', timeout: 20000 });
    rec(`${vp}: the frame is worn (real frames.js, the site's own dataset)`, await page.evaluate(() => /Sanctuary Kit/.test(window.OSOFrames.data.name) && document.querySelectorAll('#oso-frames .osof-credit-x').length === 1), 'frame');
    if (shotDir) { mkdirSync(shotDir, { recursive: true }); writeFileSync(join(shotDir, `hosted-${vp.split(' ')[0]}-first.png`), await page.screenshot({ type: 'png' })); } // what a visitor sees first
    const secure = await page.evaluate(() => ({ s: window.isSecureContext, subtle: !!(crypto && crypto.subtle) }));
    rec(`${vp}: a secure context with WebCrypto`, secure.s && secure.subtle, JSON.stringify(secure));
    await page.evaluate(async () => { await Promise.all(window.__osk.sections.map((n) => window.__osk.load(n))); });
    await page.waitForFunction(() => document.querySelector('#wiz-form') && document.querySelectorAll('#sim-root .steps li').length === 8 && document.querySelector('#rail-table table') && document.querySelectorAll('#kit-diagram .part').length > 4, null, { timeout: 30000 });
    rec(`${vp}: every demo module loaded (wizard, simulator, rail, kit, previews)`, true, '');
    await page.waitForFunction(() => window.__wizard && window.__wizard.tag, null, { timeout: 15000 });
    rec(`${vp}: the wizard produced the tag and files`, await page.evaluate(() => /<script src=.*data-frame=/.test(window.__wizard.tag) && Object.keys(window.__wizard.files).length >= 3), 'wizard');
    // the simulator, with real crypto, over the real host: teach → seal (blocked) → exclude → copies → empty → ring
    await page.locator('[data-testid="next-2"]').click(); await page.locator('[data-testid="next-3"]').click();
    await page.locator('[data-testid="rk-saved"]').check(); await page.locator('[data-testid="seal-go"]').click();
    await page.waitForSelector('[data-testid="blocked-note"]', { timeout: 20000 });
    await page.locator('[data-testid="seal-exclude"]').click(); await page.waitForSelector('[data-testid="sealed"]', { timeout: 20000 });
    await page.locator('[data-testid="replicate-go"]').click(); await page.waitForSelector('[data-testid="replicate-result"]', { timeout: 20000 });
    await page.locator('[data-testid="next-4"]').click(); await page.locator('[data-testid="approve-reclaim"]').click();
    await page.waitForFunction(() => /Aria is resting/.test(document.querySelector('#sim-stage').textContent), null, { timeout: 20000 });
    await page.locator('[data-testid="next-5"]').click(); await page.locator('#sim-ask').fill('What is the house tea?'); await page.locator('[data-testid="ask-send"]').click();
    await page.waitForFunction(() => /synthetic sencha/.test(document.querySelector('[data-testid="chat-log"]').textContent), null, { timeout: 30000 });
    rec(`${vp}: the simulator rests and wakes Aria with real encryption`, true, '');
    if (shotDir) { mkdirSync(shotDir, { recursive: true }); writeFileSync(join(shotDir, `hosted-${vp.split(' ')[0]}.png`), await page.screenshot({ type: 'png' })); }
    // the previews on the real host: the host forbids framing a page by its address (frame-ancestors), so each template is handed to its frame as a document —
    // both must run (not just load) and each plays its synthetic tone after a tap, over the host's real MIME types
    await page.locator('#pit').scrollIntoViewIfNeeded();
    const th = page.frameLocator('#previews iframe[title="Theater template preview"]');
    const ra = page.frameLocator('#previews iframe[title="Radio template preview"]');
    await th.locator('#play').waitFor({ state: 'visible', timeout: 20000 });
    await ra.locator('#play').waitFor({ state: 'visible', timeout: 20000 });
    if (shotDir) writeFileSync(join(shotDir, `hosted-${vp.split(' ')[0]}-previews.png`), await page.screenshot({ type: 'png' }));
    await th.locator('#play').click();
    await page.waitForFunction(() => { const f = document.querySelector('#previews iframe[title="Theater template preview"]'); const a = f && f.contentDocument && f.contentDocument.getElementById('audio'); return !!a && !a.paused && a.currentTime > 0.05; }, null, { timeout: 20000 });
    await th.locator('#play').click();
    await ra.locator('#play').click();
    await page.waitForFunction(() => { const f = document.querySelector('#previews iframe[title="Radio template preview"]'); const t = f && f.contentDocument && f.contentDocument.getElementById('time'); return !!t && !/^0:00 \//.test(t.textContent); }, null, { timeout: 20000 });
    await ra.locator('#play').click();
    rec(`${vp}: the theater and the radio run inside their frames and each plays its synthetic tone after a tap`, true, '');
  } catch (e) { rec(`${vp}: smoke`, false, String(e.message).slice(0, 300)); }
  rec(`${vp}: only this origin was contacted, no console error, no 4xx/5xx`, external.length === 0 && errors.length === 0 && bad.length === 0, JSON.stringify({ external: external.slice(0, 3), errors: errors.slice(0, 3), bad: bad.slice(0, 3) }));
  await ctx.close();
}
await browser.close();
process.exit(out.every((r) => r.ok) ? 0 : 1);
