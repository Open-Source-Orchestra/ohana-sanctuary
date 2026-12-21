// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// DOGFOOD: the site wears the real vendored frame. The frames' own STAY-IN-PLACE audit (door-kit's copy of tests/audit.mjs, desktop 1440 + phone 390):
// no covered text, no overlap, nothing moved, exactly one ✕ — on the front page, and again at every section with all the demos loaded.
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

export async function run(S) {
  const { REPO, origin, record, only } = S;
  const assert = (c, m) => { if (!c) throw new Error(typeof m === 'function' ? m() : m); };
  if (only && !only.test('FRAME AUDIT')) return;
  const { auditPages } = await import(pathToFileURL(join(REPO, 'packages/door-kit/src/audit/frame-audit.mjs')).href);
  const { PROBE } = await import(pathToFileURL(join(REPO, 'packages/door-kit/src/audit/probe.mjs')).href);
  const t0 = Date.now();
  const out = await auditPages({
    url: origin + '/', base: '/', pages: ['index.html'], settleMs: 2500,
    extraChecks: async (page) => {
      await page.evaluate(async () => { await Promise.all(window.__osk.sections.map((n) => window.__osk.load(n))); });
      await page.waitForTimeout(800);
      const per = [];
      for (const id of ['thirds', 'kit', 'wizard', 'simulator', 'gift', 'pit', 'open', 'builders']) {
        await page.evaluate((i) => document.getElementById(i).scrollIntoView({ block: 'start', behavior: 'instant' }), id);
        await page.waitForTimeout(1100);
        const p = await page.evaluate(PROBE);
        per.push({ id, text: p.textHits.length, ctrl: p.ctrlHits.length, self: p.selfHits.length, side: p.sideLeaks.length, detail: JSON.stringify([p.textHits[0], p.ctrlHits[0], p.selfHits[0]]).slice(0, 240) });
      }
      const creditX = await page.evaluate(() => document.querySelectorAll('#oso-frames .osof-credit-x').length);
      const hide = await page.evaluate(async () => { const root = document.getElementById('oso-frames'); const x = root.querySelector('.osof-credit-x'); x.click(); await new Promise((r) => setTimeout(r, 400)); const off = root.hasAttribute('data-osof-off'); const shown = [...root.querySelectorAll('.osof-slot > .osof-item')].filter((e) => { const r = e.getBoundingClientRect(); const cs = getComputedStyle(e); return r.width > 2 && cs.display !== 'none' && cs.visibility !== 'hidden'; }).length; const dot = root.querySelector('.osof-dot'); if (dot) dot.click(); await new Promise((r) => setTimeout(r, 400)); return { off, shown, back: !root.hasAttribute('data-osof-off') }; });
      return { per, creditX, hide };
    },
  });
  for (const view of ['desktop', 'phone']) {
    const r = out.results.find((x) => x.view === view);
    let err = null;
    try {
      assert(r, 'no result');
      assert(!r.error, 'audit error: ' + r.error);
      assert(r.ready && !r.noFrame, 'the frame mounted');
      assert(r.errors.length === 0, 'page errors: ' + r.errors.join(' | '));
      assert(r.moved.length === 0, 'a piece MOVED: ' + r.moved.join(' | '));
      assert(r.textHits.length === 0, () => 'a piece covers text: ' + JSON.stringify(r.textHits[0]).slice(0, 240));
      assert(r.ctrlHits.length === 0, () => 'a piece sits on a control: ' + JSON.stringify(r.ctrlHits[0]).slice(0, 240));
      assert(r.selfHits.length === 0 && r.sideLeaks.length === 0, 'pieces overlap or a rail leaked: ' + [...r.selfHits, ...r.sideLeaks].join(' | '));
      assert(r.extra.creditX === 1, `one ✕ (found ${r.extra.creditX})`);
      assert(r.extra.hide.off && r.extra.hide.shown === 0 && r.extra.hide.back, 'the ✕ hides everything and the dot brings it back: ' + JSON.stringify(r.extra.hide));
      for (const p of r.extra.per) assert(p.text === 0 && p.ctrl === 0 && p.self === 0 && p.side === 0, `at #${p.id}: a frame piece covers the page (${p.detail})`);
    } catch (e) { err = String(e.message || e).slice(0, 600); }
    record(`FRAME AUDIT ${view}: the site wears the real frame — no covered text, no overlap, nothing moves, ONE ✕ hides all — on the front page and at every section with the demos loaded`, !err, err, Date.now() - t0);
  }
  record('FRAME AUDIT: the audit browser made no external request', out.requests.length === 0, `external: ${out.requests.join(', ')}`, 0);
}
