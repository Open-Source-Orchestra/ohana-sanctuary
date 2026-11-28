// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// The browser half of the door-kit tests (run by test/browser.test.mjs under `flock /tmp/ohana-pw.lock`, one browser at a time per container).
// usage: node test/browser/run.mjs <spec.json>   → prints one JSON document on stdout
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer, auditPages, loadPlaywright } from '../../src/audit/frame-audit.mjs';

const PKG = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const spec = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const out = {};
const vend = (rel) => readFileSync(join(PKG, 'vendor', 'frames', rel));
const langStub = () => ({ headers: { 'content-type': 'text/javascript' }, body: '/* ʻŌlelo bridge stubbed: the tests run offline */' });
// the frames CDN, answered from the vendored copy WITH the headers the real one sends (dist/_headers: Access-Control-Allow-Origin: *)
const cdnStub = (u) => {
  const map = { '/frames.js': ['frames.js', 'text/javascript'], '/frames/minimal.json': ['frames/minimal.json', 'application/json'], '/frames/universe.json': ['frames/universe.json', 'application/json'], '/schema/frame-0.1.json': ['schema/frame-0.1.json', 'application/json'] };
  if (process.env.OHANA_BREAK === 'cdn-parent') delete map['/frames/minimal.json'];   // mutation check: the CDN cannot serve the base dataset
  const m = map[u.pathname];
  return m ? { headers: { 'content-type': m[1] }, body: vend(m[0]) } : { status: 404, headers: { 'content-type': 'text/plain' }, body: 'not found' };
};

// what to look at in every page view, inside the page
const inPage = async (page) => page.evaluate(() => {
  const root = document.getElementById('oso-frames');
  const q = (s) => root ? root.querySelectorAll(s).length : 0;
  const d = window.OSOFrames && window.OSOFrames.data;
  return {
    creditX: q('.osof-credit-x'), name: d && d.name, id: d && d.id, accent: d && d.accent, ver: window.OSOFrames && window.OSOFrames.version,
    kinds: root ? [...root.querySelectorAll('[data-osof-kind]')].map((e) => e.getAttribute('data-osof-kind') + '#' + (e.getAttribute('data-osof-id') || '')) : [],
    slotKinds: d ? Object.fromEntries(Object.entries(d.slots).map(([k, v]) => [k, v.map((i) => i.kind + '#' + i.id)])) : null,
    giftTrue: d ? Object.values(d.slots).flat().filter((i) => i.gift === true).length : -1,
    gift: d ? d.gift : null, credit: d ? d.credit : null, hasCeremony: !!(d && d.ceremony),
    lang: [...document.scripts].filter((s) => /lang\.js/.test(s.src)).length,
    frameScripts: [...document.scripts].filter((s) => s.hasAttribute('data-frame')).length,
  };
});

for (const site of spec.sites || []) {
  const srv = await startServer(site.root, { base: site.base || '/', ...(site.ports ? { ports: site.ports } : {}) });
  try {
    const stubs = { 'lang.opensourceorchestra.org': langStub };
    if (site.cdn) stubs['frames.opensourceorchestra.org'] = cdnStub;
    const r = await auditPages({ url: srv.url, base: site.base || '/', pages: site.pages, stubs, settleMs: site.settleMs || 3500, extraChecks: async (page, v, pg) => {
      const info = await inPage(page);
      if (site.giftCheck) {
        // the gift page: nothing connects until the visitor taps; the tap opens the card, which verifies the owner's signature IN THE PAGE
        const before = await page.evaluate(() => performance.getEntriesByType('resource').map((e) => new URL(e.name).pathname).filter((p) => /rail-core|artist\.json|chains\.json/.test(p)));
        await page.click('#give');
        await page.waitForTimeout(1500);
        const card = await page.evaluate(() => { const h = document.querySelector('[data-ogr-host]'); const c = h && h.shadowRoot && h.shadowRoot.querySelector('.card'); return c ? c.textContent.replace(/\s+/g, ' ').slice(0, 2000) : null; });
        await page.keyboard.press('Escape'); await page.waitForTimeout(400);
        const closed = await page.evaluate(() => { const h = document.querySelector('[data-ogr-host]'); return !h || !h.shadowRoot || !h.shadowRoot.querySelector('.card'); });
        return { ...info, giftBefore: before, giftCard: card, giftClosed: closed };
      }
      // "one ✕ hides all": press it, everything of the frame goes, one dot stays; press the dot, the frame is back
      const hid = await page.evaluate(async () => {
        const root = document.getElementById('oso-frames');
        const x = root.querySelector('.osof-credit-x');
        if (!x) return { clicked: false };
        x.click();
        await new Promise((r) => setTimeout(r, 400));
        const off = root.hasAttribute('data-osof-off');
        const dots = document.querySelectorAll('#oso-frames .osof-dot').length;
        const shown = [...root.querySelectorAll('.osof-slot > .osof-item')].filter((e) => { const r = e.getBoundingClientRect(); const cs = getComputedStyle(e); return r.width > 2 && cs.display !== 'none' && cs.visibility !== 'hidden'; }).length;
        const dot = root.querySelector('.osof-dot'); if (dot) dot.click();
        await new Promise((r) => setTimeout(r, 400));
        return { clicked: true, off, dots, shown, backOn: !root.hasAttribute('data-osof-off') };
      });
      return { ...info, hide: hid };
    } });
    out[site.name] = r;
  } finally { await srv.close(); }
}

// patcher parity with a real HTML parser: the kit's idea of "the real </body>" must be the browser's
if (spec.awkward && spec.awkward.length) {
  const { chromium } = await loadPlaywright();
  const browser = await chromium.launch();
  out.awkward = [];
  try {
    for (const a of spec.awkward) {
      const ctx = await browser.newContext();
      await ctx.route('**/*', (r) => r.abort());
      const page = await ctx.newPage();
      await page.setContent(a.html, { waitUntil: 'domcontentloaded' });
      out.awkward.push({ name: a.name, ...(await page.evaluate(() => {
        const s = [...document.querySelectorAll('script[data-frame]')];
        return { scripts: s.length, inBody: s.length === 1 && !!s[0].closest('body'), text: document.body ? document.body.innerText.replace(/\s+/g, ' ').trim().slice(0, 120) : '', markers: [...document.body.childNodes, ...document.head.childNodes].filter((n) => n.nodeType === 8 && /ohana:frame/.test(n.data)).length };
      })) });
      await ctx.close();
    }
  } finally { await browser.close(); }
}
process.stdout.write(JSON.stringify(out));
