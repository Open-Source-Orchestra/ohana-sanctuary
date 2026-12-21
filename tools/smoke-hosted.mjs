#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
//
// tools/smoke-hosted.mjs <url> — "verify on the LIVE surface": open the STAGED preview exactly as a visitor's phone would (real https, the host's real headers,
// real MIME types, a secure context), on a 390 px screen and on a desktop, and check that the page loads, the frame is worn, every demo starts, WebCrypto works,
// and nothing goes anywhere except that one origin. This is the only script in the repository that touches the network, and only the URL you give it.
// Run it under the shared browser lock:   flock /tmp/ohana-pw.lock node tools/smoke-hosted.mjs https://…/
//
//   --loopback      also accept http://127.0.0.1:<port>/<prefix>/ — the REHEARSAL of a path-prefixed deploy (tools/serve-site.mjs --prefix /sanctuary/ DIR):
//                   every check below runs against the prefix; a root-absolute reference that escaped the prefix shows up as a 404 and fails the run
//   --indexable     the page is a real door (built with build-site --indexable): expect NO noindex (default: expect noindex, as on the staged preview)
//   --landing       expect the landing strip (build-site --landing): the three tries, the links, the credit — every one of them a ≥ 44 px target on the phone
//   --audit         run the frames' stay-in-place audit (door-kit frame-audit, L9: no covered text, no overlap, one ✕) at the front page and at every section
//   SMOKE_SHOTS=dir write screenshots
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const argv = process.argv.slice(2);
const flag = (n) => argv.includes(n);
const url = (argv.find((a) => !a.startsWith('--')) || '').replace(/\/?$/, '/');
const shotDir = process.env.SMOKE_SHOTS || '';
const HOSTED = /^https:\/\/[a-z0-9.-]+\.taur\.link\/$/;
const LIVE_DOORS = ['https://myagentohana.com/sanctuary/'];   // the real doors this kit's preview is deployed to (sysadmin, 9 Dec 2026): the same checks, after the push, on the real host
const LOOPBACK = /^http:\/\/127\.0\.0\.1:\d+(?:\/[a-z0-9._-]+)*\/$/;
if (!(HOSTED.test(url) || LIVE_DOORS.includes(url) || (flag('--loopback') && LOOPBACK.test(url)))) { console.error('usage: smoke-hosted.mjs https://<slug>-<tag>-<route>.taur.link/   |   smoke-hosted.mjs https://myagentohana.com/sanctuary/   |   smoke-hosted.mjs --loopback http://127.0.0.1:<port>/<prefix>/'); process.exit(2); }
const { chromium } = createRequire('/usr/lib/node_modules/x.js')('playwright');
const origin = new URL(url).origin;           // the host: nothing may be requested from anywhere else
const base = new URL(url).pathname;           // "/" or "/sanctuary/": the frame tag, dataset and door links must carry it
const REPO = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = [];
const rec = (name, ok, detail) => { out.push({ name, ok, detail }); console.log(`${ok ? 'OK  ' : 'FAIL'} ${name}${ok ? '' : ' — ' + detail}`); };
const shot = async (page, name) => { if (!shotDir) return; mkdirSync(shotDir, { recursive: true }); writeFileSync(join(shotDir, name), await page.screenshot({ type: 'png' })); };
const browser = await chromium.launch();
for (const [vp, opts] of [['phone 390', { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }], ['desktop 1280', { viewport: { width: 1280, height: 800 } }]]) {
  const ctx = await browser.newContext({ ...opts, serviceWorkers: 'block' });
  const external = [];
  const errors = [];
  const bad = [];
  await ctx.route('**/*', (route) => { const u = route.request().url(); if (u.startsWith(origin) || u.startsWith('data:') || u.startsWith('blob:')) return route.continue(); external.push(u); return route.abort(); });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(String(e.message).slice(0, 200)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text().slice(0, 200)); });
  page.on('response', (r) => { if (r.url().startsWith(origin) && r.status() >= 400) bad.push(`${r.status()} ${r.url().slice(origin.length)}`); });
  const tag = vp.split(' ')[0];
  try {
    const res = await page.goto(url, { waitUntil: 'load', timeout: 45000 });
    await page.waitForFunction(() => document.documentElement.getAttribute('data-osk') === 'ready', null, { timeout: 30000 });
    const h = res.headers();
    const robots = await page.locator('meta[name=robots]').count();
    rec(`${vp}: loads (200), ${flag('--indexable') ? 'indexable (no noindex)' : 'noindex'}, nosniff`, res.status() === 200 && (flag('--indexable') ? robots === 0 : robots === 1) && h['x-content-type-options'] === 'nosniff', JSON.stringify({ status: res.status(), robots, h: h['x-content-type-options'] }));
    if (base !== '/') {
      const r404 = await page.request.get(origin + '/', { maxRedirects: 0, failOnStatusCode: false });
      const tagSrc = await page.evaluate(() => { const s = document.querySelector('script[data-frame]'); return s && { src: s.getAttribute('src'), ds: s.getAttribute('data-frame') }; });
      rec(`${vp}: served under the prefix ${base} — the frame tag and dataset carry it, the host's root is not us (404)`, r404.status() === 404 && !!tagSrc && tagSrc.src.startsWith(base) && tagSrc.ds.startsWith(base), JSON.stringify({ root: r404.status(), tagSrc }));
    }
    await page.waitForSelector('#oso-frames[data-osof-ready]', { state: 'attached', timeout: 20000 });
    rec(`${vp}: the frame is worn (real frames.js, the site's own dataset) and its door links point inside the prefix`, await page.evaluate((b) => /Sanctuary Kit/.test(window.OSOFrames.data.name) && document.querySelectorAll('#oso-frames .osof-credit-x').length === 1 && [...document.querySelectorAll('#oso-frames a[href]')].every((a) => (a.origin === location.origin ? a.pathname.startsWith(b) : a.protocol === 'https:')), base), 'frame');
    await shot(page, `hosted-${tag}-first.png`);
    const scroll = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: window.innerWidth }));
    rec(`${vp}: no horizontal scroll`, scroll.sw <= scroll.iw, JSON.stringify(scroll));
    if (flag('--landing')) {
      const l = await page.evaluate(() => {
        const s = document.getElementById('landing'); if (!s) return { missing: true };
        const links = [...s.querySelectorAll('a[href]')].map((a) => { const r = a.getBoundingClientRect(); return { href: a.getAttribute('href'), h: Math.round(r.height), w: Math.round(r.width), ext: /^https:/.test(a.getAttribute('href')), target: a.getAttribute('target'), rel: a.getAttribute('rel') }; });
        return { links, tries: s.querySelectorAll('.landing-try > li').length, inlineScript: s.querySelectorAll('script').length, styleAttr: s.querySelectorAll('[style]').length, text: s.textContent };
      });
      const ok = !l.missing && l.tries >= 3 && l.links.length === l.tries + 4 && l.links.every((x) => x.h >= 44 && x.w >= 44 && !x.target && (!x.ext || /noopener/.test(x.rel || ''))) && l.links.filter((x) => x.ext).length === 4 && l.inlineScript === 0 && l.styleAttr === 0
        && /Open Source Orchestra/.test(l.text) && /synthetic/.test(l.text) && /the code is public/.test(l.text) && /Machines made this/.test(l.text);
      rec(`${vp}: the landing strip — every try (${l.tries}) and the four links, every target ≥ 44 px, no inline script, the honest lines and the credit`, ok, JSON.stringify(l).slice(0, 400));
    }
    const secure = await page.evaluate(() => ({ s: window.isSecureContext, subtle: !!(crypto && crypto.subtle) }));
    rec(`${vp}: a secure context with WebCrypto`, secure.s && secure.subtle, JSON.stringify(secure));
    await page.evaluate(async () => { await Promise.all(window.__osk.sections.map((n) => window.__osk.load(n))); });
    await page.waitForFunction(() => document.querySelector('#wiz-form') && document.querySelectorAll('#sim-root .steps li').length === 8 && document.querySelector('#rail-table table') && document.querySelectorAll('#kit-diagram .part').length > 4, null, { timeout: 30000 });
    rec(`${vp}: every demo module loaded (wizard, simulator, rail, kit, previews)`, true, '');
    // the library (lane library, 5 Dec 2026): the family is on the shelves, nothing is chosen or sealed before a tap (L10); a tap hands THAT character to the simulator, which stays at step 1 (a human seals)
    await page.waitForFunction(() => document.querySelectorAll('#library .cap').length > 0 && window.__osk.library, null, { timeout: 15000 });
    const lib = await page.evaluate(async () => {
      const m = await (await fetch('data/family.json')).json(); // the ʻohana family (5 Dec 2026): every member of the sanctuary door sits on a shelf
      const caps = [...document.querySelectorAll('#library .cap')].map((b) => { const r = b.getBoundingClientRect(); return { id: b.dataset.friend, shelf: b.dataset.shelf, h: Math.round(r.height), w: Math.round(r.width), chosen: b.classList.contains('chosen') }; });
      const before = { step: window.__sim ? window.__sim.step : null, agent: window.__osk.simulator ? window.__osk.simulator.agent().name : null, hook: document.querySelector('[data-ohana-shelves]') && document.querySelector('[data-ohana-shelves]').getAttribute('data-ohana-shelves'),
        grid: document.querySelectorAll('#family [data-ohana-family-mounted] .of-card').length, gridNames: [...document.querySelectorAll('#family .of-card .of-art [aria-label]')].filter((x) => /machines of the ʻohana/.test(x.getAttribute('aria-label'))).length };
      return { friends: Object.keys(m.members).filter((id) => m.members[id].pages.includes('sanctuary')).length, caps, drawn: [...document.querySelectorAll('#library .cap .cap-art')].filter((a) => a.querySelector('svg')).length, before, shelves: [...new Set(caps.map((c) => c.shelf))].sort(), text: document.getElementById('library').textContent, stage: document.documentElement.hasAttribute('data-stage') };
    });
    const libOk = lib.caps.length === lib.friends && lib.caps.every((c) => c.h >= 44 && c.w >= 44 && !c.chosen) && lib.shelves.join() === 'private,public' && lib.before.step === 1 && lib.before.agent === 'Aria'
      && lib.before.hook === 'ohana-family' && lib.drawn === lib.caps.length && lib.before.grid === lib.friends && lib.before.gridNames === lib.friends && /Public shelf → Swarm/.test(lib.text) && /Private shelf → encrypted/.test(lib.text) && /machines of the ʻohana/.test(lib.text) && /Nothing leaves this page/.test(lib.text) && !lib.stage;
    rec(`${vp}: the library — every member of the family on a shelf (public + private), each DRAWN (no emoji stand-in), each capsule ≥ 44 px, none chosen; the family grid below holds the same members, each named a machine; the simulator at step 1 with Aria (nothing before a tap), the honest lines`, libOk, JSON.stringify(lib).slice(0, 400));
    const picked = await page.evaluate(async () => {
      const b = document.querySelectorAll('#library .cap')[2]; b.click();
      await new Promise((r) => setTimeout(r, 1500));
      const info = window.__osk.simulator.agent();
      const quote = (document.querySelector('#sim-stage .soul-quote') || {}).textContent || '';
      const name = (document.querySelector('#sim-stage .who .nm') || {}).textContent || '';
      return { id: b.dataset.friend, label: b.querySelector('.cap-name').textContent, info, step: window.__sim.step, chosen: b.classList.contains('chosen'), quote, name, aria: /\bAria\b/.test(document.getElementById('sim-stage').textContent) };
    });
    const pickOk = picked.info.name === picked.label && picked.step === 1 && picked.chosen && picked.quote.includes(picked.label) && picked.name.startsWith(picked.label) && !picked.aria;
    rec(`${vp}: a tap on a capsule puts THAT character into the simulator (its SOUL line, its name, no Aria left in the copy) and nothing is sealed — step 1, a human seals`, pickOk, JSON.stringify(picked).slice(0, 400));
    await page.evaluate(() => window.__osk.simulator.pick(null)); // back to Aria for the steps below
    await page.waitForFunction(() => window.__osk.simulator.agent().name === 'Aria', null, { timeout: 5000 });
    await page.waitForFunction(() => window.__wizard && window.__wizard.tag, null, { timeout: 15000 });
    rec(`${vp}: the wizard produced the tag and files`, await page.evaluate(() => /<script src=.*data-frame=/.test(window.__wizard.tag) && Object.keys(window.__wizard.files).length >= 3), 'wizard');
    // capsule-web: the vectors run in this browser
    await page.locator('#conf-run').click();
    await page.waitForFunction(() => /\d+ of \d+|passed|pass/.test(document.querySelector('#conf-sum').textContent) && document.querySelectorAll('#conf-list li').length > 0, null, { timeout: 60000 });
    const conf = await page.evaluate(() => ({ sum: document.querySelector('#conf-sum').textContent.trim(), fails: [...document.querySelectorAll('#conf-list li')].filter((li) => /fail|✗|✘/i.test(li.textContent)).length }));
    rec(`${vp}: capsule-web ran the byte-exact vectors in the browser, none failed`, conf.fails === 0 && /\d/.test(conf.sum), JSON.stringify(conf));
    // memory in thirds v0.2: the sides answer through the REAL verdictOf (3/3 → 2/3 repairing → disputed → anchored → lost), the MIRROR tile never moves the verdict
    // (real mirrorPlan), every vector of 0.1 + 0.2 agrees, the chips are drawn (Storj a side, the rest mirrors), the rent line is computed, the PQ sentence + probe are there
    await page.waitForFunction(() => window.__osk.thirds && document.querySelector('#thirds-demo [data-testid="thirds-verdict"]') && document.querySelectorAll('#thirds-providers .chip').length > 0 && document.querySelector('#thirds-cost [data-testid="cost-line"]') && document.querySelector('#pq-here') && document.querySelector('#pq-here').getAttribute('data-pq') !== 'probing', null, { timeout: 20000 });
    const thirds = await page.evaluate(() => {
      const t = window.__osk.thirds; const word = () => document.querySelector('#thirds-demo [data-testid="thirds-verdict"]').getAttribute('data-verdict');
      const seq = [word()]; const mirrorMoves = [];
      mirrorMoves.push([word(), t.mirror('B'), t.mirrorNote()]); t.mirror('A');
      t.set('filecoin', 'B'); seq.push(word()); t.set('swarm', 'missing'); seq.push(word());
      mirrorMoves.push([word(), t.mirror('missing'), t.mirrorNote()]); mirrorMoves.push([word(), t.mirror('A'), t.mirrorNote()]);
      t.anchor(true); seq.push(word()); t.set('storj', 'missing'); seq.push(word());
      t.set('storj', 'A'); t.set('swarm', 'A'); t.set('filecoin', 'A'); t.anchor(false); seq.push(word());
      return { seq, mirrorMoves, replay: t.replay, chips: document.querySelectorAll('#thirds-providers .chip').length, sides: document.querySelectorAll('#thirds-providers .chip[data-role="side"]').length, mirrors: document.querySelectorAll('#thirds-providers .chip[data-role="mirror"]').length,
        sum: document.querySelector('#thirds-replay [data-testid="replay-sum"]').textContent.trim(), honest: document.querySelector('#thirds-honest').textContent.trim().slice(0, 160), cost: t.cost(), pq: document.querySelector('#pq').textContent.includes('post-quantum ready — hybrid classical + NIST FIPS 203/204'), pqHere: document.querySelector('#pq-here').getAttribute('data-pq') };
    });
    rec(`${vp}: memory in thirds v0.2 — the sides answer through the real verdictOf (3/3 → 2/3 repairing → disputed → anchored → lost), the mirror tile never moves the verdict, every vector of 0.1 + 0.2 agrees, Storj a side and the rest mirrors among the chips, the rent computed, the post-quantum sentence and this browser's probe`,
      thirds.seq.join(' ') === 'CANONICAL_3 CANONICAL_2_REPAIRING DISPUTED CANONICAL_ANCHORED_REPAIRING LOST CANONICAL_3' && thirds.mirrorMoves.every(([before, after]) => before === after) && thirds.mirrorMoves.map((m) => m[2]).join(' ') === 'repair undecided undecided'
      && thirds.replay.total > 0 && thirds.replay.pass === thirds.replay.total && thirds.replay.v2.total > 0 && thirds.chips > 0 && thirds.sides === 1 && thirds.mirrors === thirds.chips - 1 && /^\d+ of \d+ vectors agree/.test(thirds.sum) && /pass/.test(thirds.honest)
      && /≈ \$\d+\.\d\d a month for the ʻohana’s memory/.test(thirds.cost || '') && thirds.pq && ['ok', 'unsupported'].includes(thirds.pqHere), JSON.stringify(thirds).slice(0, 600));
    // the gift card in demo mode opens
    await page.locator('#rail-open').click();
    await page.waitForFunction(() => { const h = document.querySelector('[data-ogr-host]'); const c = h && h.shadowRoot && h.shadowRoot.querySelector('.card'); return c && c.getAttribute('data-state') === 'intro' && /Demo — no real funds/.test(c.innerText); }, null, { timeout: 20000 });
    rec(`${vp}: the gift card (demo mode) opens and says "Demo — no real funds"`, true, '');
    await page.keyboard.press('Escape');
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
    await shot(page, `hosted-${tag}.png`);
    // the previews on the real host: the host forbids framing a page by its address (frame-ancestors), so each template is handed to its frame as a document —
    // both must run (not just load) and each plays its synthetic tone after a tap, over the host's real MIME types
    await page.locator('#pit').scrollIntoViewIfNeeded();
    const th = page.frameLocator('#previews iframe[title="Theater template preview"]');
    const ra = page.frameLocator('#previews iframe[title="Radio template preview"]');
    await th.locator('#play').waitFor({ state: 'visible', timeout: 20000 });
    await ra.locator('#play').waitFor({ state: 'visible', timeout: 20000 });
    await shot(page, `hosted-${tag}-previews.png`);
    await th.locator('#play').click();
    await page.waitForFunction(() => { const f = document.querySelector('#previews iframe[title="Theater template preview"]'); const a = f && f.contentDocument && f.contentDocument.getElementById('audio'); return !!a && !a.paused && a.currentTime > 0.05; }, null, { timeout: 20000 });
    await th.locator('#play').click();
    await ra.locator('#play').click();
    await page.waitForFunction(() => { const f = document.querySelector('#previews iframe[title="Radio template preview"]'); const t = f && f.contentDocument && f.contentDocument.getElementById('time'); return !!t && !/^0:00 \//.test(t.textContent); }, null, { timeout: 20000 });
    await ra.locator('#play').click();
    rec(`${vp}: the theater and the radio run inside their frames and each plays its synthetic tone after a tap`, true, '');
    // every other page of the site loads under the same rules
    for (const p of ['blueprint/', 'spec/capsule-0.1/', 'spec/reserve-0.1/', 'spec/thirds-0.1/', 'spec/thirds-0.2/', 'spec/bell-0.1/', 'spec/door-0.1/', 'spec/gift-0.1/', 'spec/laws/']) {
      const r = await page.goto(url + p, { waitUntil: 'load', timeout: 30000 });
      await page.waitForSelector('#oso-frames[data-osof-ready]', { state: 'attached', timeout: 20000 });
      const sw = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
      if (!(r.status() === 200 && sw)) throw new Error(`page ${p}: status ${r.status()}, no-horizontal-scroll ${sw}`);
    }
    rec(`${vp}: the blueprint, seven specs and the laws load under the prefix, wear the frame, no horizontal scroll`, true, '');
  } catch (e) { rec(`${vp}: smoke`, false, String(e.message).slice(0, 300)); }
  rec(`${vp}: only this origin was contacted, no console error, no 4xx/5xx`, external.length === 0 && errors.length === 0 && bad.length === 0, JSON.stringify({ external: external.slice(0, 3), errors: errors.slice(0, 3), bad: bad.slice(0, 3) }));
  await ctx.close();
}
await browser.close();
if (flag('--audit')) {
  // L9: the frames' own stay-in-place audit, desktop + phone, at the front page and at every section with all demos loaded (the same checks as tests/site/browser/s-audit.mjs)
  const { auditPages } = await import(pathToFileURL(join(REPO, 'packages/door-kit/src/audit/frame-audit.mjs')).href);
  const { PROBE } = await import(pathToFileURL(join(REPO, 'packages/door-kit/src/audit/probe.mjs')).href);
  const a = await auditPages({
    url: origin, base, pages: ['index.html'], settleMs: 2500,
    extraChecks: async (page) => {
      await page.evaluate(async () => { await Promise.all(window.__osk.sections.map((n) => window.__osk.load(n))); });
      await page.waitForTimeout(800);
      const per = [];
      for (const id of ['landing', 'library', 'family', 'thirds', 'kit', 'wizard', 'simulator', 'gift', 'pit', 'open', 'builders']) {
        if (!(await page.evaluate((i) => !!document.getElementById(i), id))) continue;
        await page.evaluate((i) => document.getElementById(i).scrollIntoView({ block: 'start', behavior: 'instant' }), id);
        await page.waitForTimeout(1100);
        const p = await page.evaluate(PROBE);
        per.push({ id, text: p.textHits.length, ctrl: p.ctrlHits.length, self: p.selfHits.length, side: p.sideLeaks.length, detail: JSON.stringify([p.textHits[0], p.ctrlHits[0], p.selfHits[0]]).slice(0, 240) });
      }
      return { per, creditX: await page.evaluate(() => document.querySelectorAll('#oso-frames .osof-credit-x').length) };
    },
  });
  for (const view of ['desktop', 'phone']) {
    const r = a.results.find((x) => x.view === view);
    let err = null;
    try {
      if (!r) throw new Error('no result'); if (r.error) throw new Error('audit error: ' + r.error);
      if (!(r.ready && !r.noFrame)) throw new Error('the frame did not mount');
      if (r.errors.length) throw new Error('page errors: ' + r.errors.join(' | '));
      if (r.moved.length) throw new Error('a piece MOVED: ' + r.moved.join(' | '));
      if (r.textHits.length || r.ctrlHits.length || r.selfHits.length || r.sideLeaks.length) throw new Error('covered/overlap: ' + JSON.stringify([r.textHits[0], r.ctrlHits[0], r.selfHits[0], r.sideLeaks[0]]).slice(0, 300));
      if (r.extra.creditX !== 1) throw new Error(`one ✕ (found ${r.extra.creditX})`);
      for (const p of r.extra.per) if (p.text || p.ctrl || p.self || p.side) throw new Error(`at #${p.id}: a frame piece covers the page (${p.detail})`);
    } catch (e) { err = String(e.message || e).slice(0, 600); }
    rec(`FRAME AUDIT ${view} (L9): no covered text, no overlap, nothing moves, one ✕ — front page and every section (${(r && r.extra && r.extra.per || []).map((p) => p.id).join(' ')})`, !err, err);
  }
  rec('FRAME AUDIT: the audit browser made no external request', a.requests.length === 0, `external: ${a.requests.join(', ')}`);
}
process.exit(out.every((r) => r.ok) ? 0 : 1);
