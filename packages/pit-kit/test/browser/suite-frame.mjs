// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// Browser suite · integration issue I-11 (decided 28 Nov, option b): the theater and radio pages carry their Content-Security-Policy in ONE managed
// marker block; the Door Kit rewrites it for a page that wears the frame. Here the REAL frame (the copy vendored inside the Door Kit) runs on the
// room pages that the Door Kit itself framed, under the policy it writes — and the browser is asked, by `securitypolicyviolation` events and by its
// console, whether anything was stopped. Desktop and a 390 px phone. A control run on the stand-alone placeholder policy proves the listener works.
import assert from 'node:assert/strict';
import { check, skip, open } from './lib.mjs';

const WATCH = () => { window.__v = []; document.addEventListener('securitypolicyviolation', (e) => window.__v.push(`${e.violatedDirective} ${e.blockedURI} ${String(e.sourceFile || '').split('/').pop()}:${e.lineNumber || ''}`), true); };
const VIEWS = [['desktop 1280 px', { width: 1280, height: 800 }, false], ['phone 390 px', { width: 390, height: 844 }, true]];
const tab = (id) => `#dial [data-id="${id}"]`;

export async function frameSuite(env, browser) {
  const f = env.framed;
  if (!f || !f.ok || !env.servers.framed) { skip('frame · the room pages under the Door Kit’s policy with the real vendored frame', f ? f.reason : 'the framed site was not built'); return; }
  const base = env.servers.framed.url;
  const mounted = (page) => page.waitForFunction(() => document.querySelectorAll('#oso-frames [data-osof-piece]').length >= 2, null, { timeout: 8000 });
  const press = (page, sel) => page.evaluate((s) => { const e = document.querySelector(s); if (e) e.click(); return !!e; }, sel);

  const OWN = {
    theater: async (page) => { await page.click(tab('welcome-tone')); await page.waitForSelector('#lines li', { timeout: 6000 }); }, // a transcript is fetched: connect-src 'self'
    radio: async (page) => { await page.click('#words-btn'); await page.waitForFunction(() => /Sample words/.test(document.getElementById('lyrics').textContent), null, { timeout: 6000 }); } // words and chords are fetched
  };
  for (const [name, path] of [['theater', '/theater/'], ['radio', '/radio/']]) {
    await check(`frame · ${name} page: the policy the Door Kit writes (${f.kitPolicySource === 'door-kit' ? 'written by buildKit' : 'the decided shape, stood in for by the test: lane F’s generator does not write the block yet'}) + the REAL vendored frame ⇒ ZERO Content-Security-Policy violations on desktop and on a 390 px phone, after the page and the frame are used`, async () => {
      assert.equal(f.noBlock, false, `${name}/index.html ships no ohana:csp block: the Door Kit has nothing to rewrite (I-11, option b)`);
      for (const [label, viewport, mobile] of VIEWS) {
        const t = await open(browser, base + path, { viewport, mobile, init: WATCH });
        try {
          await mounted(t.page);
          await OWN[name](t.page); // the page itself still works under the frame's policy
          for (const sel of ['[data-osof-piece="theater"]', '.osof-rd-play']) await press(t.page, sel); // …and so do the frame's own pieces, pressed the way a visitor does
          await t.page.waitForTimeout(1200);
          const pieces = await t.page.$$eval('#oso-frames [data-osof-piece]', (e) => e.map((x) => x.getAttribute('data-osof-piece')));
          assert.ok(pieces.includes('theater') && pieces.includes('radio'), `${label}: the frame mounted its pieces (${pieces})`);
          assert.deepEqual(await t.page.evaluate(() => window.__v), [], `${label}: securitypolicyviolation events`);
          assert.deepEqual(t.rec.csp, [], `${label}: the console says a policy stopped something`);
          assert.deepEqual(t.rec.errors, [], `${label}: page errors`);
        } finally { await t.close(); }
      }
    });
  }

  await check('frame · CONTROL: the same frame on the same page under the stand-alone PLACEHOLDER policy is stopped (the frame’s inline <style>, style-src) — so the check above can fail, and I-11 is real', async () => {
    const t = await open(browser, base + '/theater/placeholder.html', { init: WATCH });
    try {
      await mounted(t.page); await t.page.waitForTimeout(800);
      const v = await t.page.evaluate(() => window.__v);
      assert.ok(v.some((x) => /^style-src/.test(x)), 'the browser reports the frame’s inline style as stopped: ' + JSON.stringify(v.slice(0, 3)));
      assert.ok(t.rec.csp.length > 0, 'and says so in the console');
    } finally { await t.close(); }
  });
}
