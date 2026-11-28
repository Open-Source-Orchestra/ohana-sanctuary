// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// The browser half of test/csp-browser.test.mjs (run under `flock /tmp/ohana-pw.lock`, one browser at a time per container).
// usage: node test/browser/csp.mjs <spec.json>   → one JSON document on stdout: { <site name>: { results: [...] } }
// For every page of every site, on a 1440 px desktop and a 390 px phone: the real frame is loaded, the page settles, the words-only walk (the frame's 🌺) is opened and closed, and every
// `securitypolicyviolation` event the browser raised since the first byte is reported (plus the console's own "Refused to …" errors). Everything is served from 127.0.0.1; the frames host
// and the language bridge are answered by stubs (the tests run offline).
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer, auditPages } from '../../src/audit/frame-audit.mjs';

const PKG = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const spec = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const vend = (rel) => readFileSync(join(PKG, 'vendor', 'frames', rel));
const langStub = () => ({ headers: { 'content-type': 'text/javascript' }, body: '/* the language bridge is stubbed: the tests run offline */' });
const cdnStub = (u) => {
  const map = { '/frames.js': ['frames.js', 'text/javascript'], '/frames/minimal.json': ['frames/minimal.json', 'application/json'], '/frames/universe.json': ['frames/universe.json', 'application/json'], '/schema/frame-0.1.json': ['schema/frame-0.1.json', 'application/json'] };
  const m = map[u.pathname];
  return m ? { headers: { 'content-type': m[1] }, body: vend(m[0]) } : { status: 404, headers: { 'content-type': 'text/plain' }, body: 'not found' };
};

const out = {};
for (const site of spec.sites || []) {
  const srv = await startServer(site.root);
  try {
    const stubs = { 'lang.opensourceorchestra.org': langStub };
    if (site.cdn) stubs['frames.opensourceorchestra.org'] = cdnStub;
    out[site.name] = await auditPages({ url: srv.url, pages: site.pages, stubs, settleMs: site.settleMs || 2500, extraChecks: async (page) => {
      const info = await page.evaluate(() => {
        const meta = document.querySelector('meta[http-equiv="Content-Security-Policy"]');
        const root = document.getElementById('oso-frames');
        return { policy: meta ? meta.getAttribute('content') : null, kinds: root ? [...root.querySelectorAll('[data-osof-kind]')].map((e) => e.getAttribute('data-osof-kind')) : [], styles: document.querySelectorAll('style').length };
      });
      // the frame draws and lazily injects more when a card opens: open the words-only walk, then close it
      let opened = false;
      try {
        const tour = await page.$('#oso-frames [data-osof-kind="tour"] button, #oso-frames [data-osof-kind="tour"]');
        if (tour) { await tour.click({ timeout: 3000 }); await page.waitForTimeout(900); opened = true; await page.keyboard.press('Escape'); await page.waitForTimeout(400); }
      } catch (e) { opened = false; }
      return { ...info, opened, after: await page.evaluate(() => (window.__cspViolations || []).length) };
    } });
  } finally { await srv.close(); }
}
process.stdout.write(JSON.stringify(out));
