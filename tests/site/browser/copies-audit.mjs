// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// 🌊 The library's network copies in a real browser (lane library-copies, 5–6 Dec 2026) — a manual proof runner, not part of `npm test`:
//   TMPDIR=/workspace/tmp flock /tmp/ohana-pw.lock node tests/site/browser/copies-audit.mjs --out DIR [--copies FILE.json] [--tag NAME]
// It serves a throw-away COPY of site/ on loopback (door-kit's server, 18410–18419) with data/copies.json = FILE (default: the 3-copy synthetic fixture of
// tests/lib/copies-fixtures.mjs, merged by tools/copies-from-index.mjs) and runs the frames' own STAY-IN-PLACE audit (door-kit frame-audit: no covered text,
// nothing moved, no overlap — law L9) at 1280 and 390 px, on the page and on the projector's ?stage=1; at the strip it probes again, takes screenshots,
// checks the links and that the page asked no gateway, mirror or explorer for anything (L10), and that the glow rests under reduced motion.
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { parseArgs } from 'node:util';
import { SITE } from '../helpers/paths.mjs';
import { auditPages, startServer } from '../../../packages/door-kit/src/audit/frame-audit.mjs';
import { PROBE } from '../../../packages/door-kit/src/audit/probe.mjs';
import { writeFixtures } from '../../lib/copies-fixtures.mjs';
import { buildCopies, withStaticBlock } from '../../../tools/copies-from-index.mjs';

const { values: v } = parseArgs({ options: { out: { type: 'string' }, copies: { type: 'string' }, tag: { type: 'string' } }, strict: true });
const prefix = v.tag ? `library-copies-${v.tag.replace(/[^a-z0-9-]/g, '')}` : 'library-copies';
if (!v.out) { console.error('usage: copies-audit.mjs --out DIR [--copies FILE.json]'); process.exit(2); }
mkdirSync(v.out, { recursive: true });
const work = mkdtempSync(join(tmpdir(), 'copies-audit-')); // run with TMPDIR=/workspace/tmp (BUILD-RULES: temp files off the root disk)
const root = join(work, 'site');
cpSync(SITE, root, { recursive: true });
let copiesText;
if (v.copies) copiesText = readFileSync(v.copies, 'utf8');
else {
  const fx = writeFixtures(mkdtempSync(join(work, 'fx-')));
  const file = (p) => ({ name: p.split('/').pop(), buf: readFileSync(p), json: JSON.parse(readFileSync(p, 'utf8')) });
  copiesText = buildCopies({ swarm: [file(fx.swarmBundle), file(fx.swarmCapsule)], filecoin: [file(fx.filecoinCapsule)], anchors: [file(fx.anchorMainnet), file(fx.verifyTestnet)], capsuleLayer: 'synthetic' }).text;
}
writeFileSync(join(root, 'data', 'copies.json'), copiesText);
writeFileSync(join(root, 'index.html'), withStaticBlock(readFileSync(join(root, 'index.html'), 'utf8'), JSON.parse(copiesText))); // as `copies-from-index --html` does
const want = JSON.parse(copiesText).copies.length;
const srv = await startServer(root);
const VIEWS = [{ name: 'desktop-1280', w: 1280, h: 800 }, { name: 'phone-390', w: 390, h: 844, mobile: true }];
const shots = [];
try {
  const out = await auditPages({ url: srv.url, pages: ['index.html', 'index.html?stage=1'], views: VIEWS, settleMs: 2500, extraChecks: async (page, view, pg) => {
    const stage = pg.includes('stage=1');
    const tag = `${view.name}${stage ? '-stage' : ''}`;
    await page.waitForSelector('#lib-copies[data-copies]', { timeout: 10000 });
    await page.evaluate(() => document.getElementById('lib-copies').scrollIntoView({ block: 'start' }));
    await page.waitForTimeout(1200);
    const p = await page.evaluate(PROBE);
    const info = await page.evaluate(() => {
      const s = document.getElementById('lib-copies');
      return { items: s.querySelectorAll('.copy').length, links: [...s.querySelectorAll('a')].map((a) => a.href), buttons: s.querySelectorAll('button.copy-btn').length,
        stageAttr: document.documentElement.hasAttribute('data-stage'), titlePx: getComputedStyle(s.querySelector('.copies-title')).fontSize,
        overflowX: document.documentElement.scrollWidth > innerWidth + 1, text: (s.querySelector('.copies-empty, .copies-line')?.innerText || '').slice(0, 200),
        tourStop: (() => { const L = window.__osk && window.__osk.library; if (!L) return null; const t = L.tour(); return { at: t.indexOf('copies'), shelves: L.friends().length, stops: t.filter((k) => k === 'copies').length }; })() };
    });
    const shot = join(v.out, `${prefix}-${tag}.png`); await page.screenshot({ path: shot }); shots.push(shot);
    const strip = join(v.out, `${prefix}-${tag}-strip.png`); await page.locator('#lib-copies').screenshot({ path: strip }); shots.push(strip);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const glow = await page.evaluate(() => getComputedStyle(document.getElementById('lib-copies'), '::before').animationName);
    return { tag, at_strip: { text: p.textHits.length, ctrl: p.ctrlHits.length, self: p.selfHits.length, side: p.sideLeaks.length, detail: JSON.stringify([p.textHits[0], p.ctrlHits[0], p.selfHits[0]]).slice(0, 200) }, ...info, reducedGlow: glow };
  } });
  const external = out.requests.filter((r) => /ethswarm|hashscan|mirrornode|filecoin|hedera/i.test(r));
  const rows = out.results.map((r) => ({ page: r.page, view: r.view, ready: r.ready, flag: !!r.flag, moved: r.moved?.length ?? null, textHits: r.textHits?.length ?? null, hits: JSON.stringify((r.textHits || []).slice(0, 3)).slice(0, 600), ctrlHits: r.ctrlHits?.length ?? null, selfHits: r.selfHits?.length ?? null, sideLeaks: r.sideLeaks?.length ?? null, folded: r.folded, errors: r.errors, error: r.error ?? null, extra: r.extra }));
  const fails = [];
  for (const r of rows) {
    if (!r.ready || r.flag || r.error) fails.push(`${r.view} ${r.page}: audit ${r.error || 'flagged'}`);
    const e = r.extra || {};
    if (e.items !== want) fails.push(`${r.view} ${r.page}: ${e.items} copies drawn, ${want} expected`);
    if (e.at_strip && (e.at_strip.text || e.at_strip.ctrl || e.at_strip.self || e.at_strip.side)) fails.push(`${r.view} ${r.page}: a piece of the frame on words at the strip ${e.at_strip.detail}`);
    if (e.overflowX) fails.push(`${r.view} ${r.page}: the page scrolls sideways`);
    if (r.page.includes('stage=1') !== !!e.stageAttr) fails.push(`${r.view} ${r.page}: stage mode ${e.stageAttr ? 'on' : 'off'}`);
    const ts = e.tourStop || {};
    if (want > 0 && !(ts.stops === 1 && ts.at === ts.shelves)) fails.push(`${r.view} ${r.page}: the tour does not stop on the strip right after the shelves (${JSON.stringify(ts)})`);
    if (want === 0 && ts.stops !== 0) fails.push(`${r.view} ${r.page}: an empty list became a tour stop`);
    if (want === 0 && !/No network copy yet — the shelf is synthetic/.test(e.text)) fails.push(`${r.view} ${r.page}: the empty list does not say so`);
    if (e.reducedGlow !== 'none') fails.push(`${r.view} ${r.page}: the glow keeps moving under reduced motion (${e.reducedGlow})`);
    if (r.errors?.length) fails.push(`${r.view} ${r.page}: page errors ${r.errors.join(' | ')}`);
  }
  if (external.length) fails.push(`requests to a gateway/mirror/explorer on load: ${external.join(', ')}`);
  console.log(JSON.stringify({ when: new Date().toISOString(), copies: want, views: VIEWS.map((x) => `${x.w}x${x.h}`), external_requests: out.requests, rows, shots, ok: fails.length === 0, fails }, null, 1));
  process.exitCode = fails.length ? 1 : 0;
} finally {
  await srv.close();
  rmSync(work, { recursive: true, force: true });
}
