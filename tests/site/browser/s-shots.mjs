// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// QA screenshots of each section, desktop and phone (saved to site/qa/ when OSK_QA_WRITE=1; otherwise taken and checked in a temp dir). Each file is under 1 MB:
// PNG, or JPEG when a PNG would be larger. A person must LOOK at them — the suite only proves they exist, are not blank, and are small enough to commit.
import { writeFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

export async function run(S) {
  const { scenario, assert, QA_DIR } = S;
  const saved = [];
  async function shoot(page, name, target, { maxH = 2400 } = {}) {
    await page.waitForTimeout(350);
    const box = await page.evaluate((sel) => { const e = typeof sel === 'string' ? document.querySelector(sel) : null; if (!e) return null; const r = e.getBoundingClientRect(); return { x: 0, y: Math.round(r.top + scrollY), w: document.documentElement.clientWidth, h: Math.round(r.height) }; }, target);
    assert(box && box.h > 40, `${name}: ${target} has a box`);
    const clip = { x: 0, y: box.y, width: box.w, height: Math.min(box.h, maxH) };
    let buf = await page.screenshot({ fullPage: true, clip, type: 'png' });
    let ext = 'png';
    if (buf.length > 900_000) { buf = await page.screenshot({ fullPage: true, clip, type: 'jpeg', quality: 80 }); ext = 'jpg'; }
    assert(buf.length > 4000, `${name}: not blank (${buf.length} bytes)`);
    assert(buf.length < 1_000_000, `${name}: under 1 MB (${buf.length})`);
    const file = join(QA_DIR, `${name}.${ext}`);
    writeFileSync(file, buf);
    saved.push({ file, bytes: statSync(file).size });
  }
  const loadAll = (page) => page.evaluate(async () => { await Promise.all(window.__osk.sections.map((n) => window.__osk.load(n))); });
  const wf = async (page, what, fn, arg) => { try { await page.waitForFunction(fn, arg, { timeout: 20000 }); } catch (e) { throw new Error(`screenshots stuck at: ${what}`); } };

  for (const vp of ['desktop', 'phone']) {
    await scenario(`SHOTS ${vp}: every section is photographed (under 1 MB each) after its demo has been used`, { vp }, async ({ page }) => {
      await loadAll(page);
      await page.waitForSelector('#oso-frames[data-osof-ready]', { state: 'attached', timeout: 15000 });
      await page.waitForFunction(() => document.querySelectorAll('#consent-theater li').length > 0 && document.querySelector('#rail-table table'));
      await page.waitForTimeout(1200);
      await page.evaluate(() => window.scrollTo(0, 0));
      await shoot(page, `${vp}-01-hero`, 'header.hero');
      await shoot(page, `${vp}-02-blackout`, '#blackout');
      await shoot(page, `${vp}-03-kit`, '#kit', { maxH: 2800 });
      // the wizard: Full, the synthetic demo owner, a file open
      await page.locator('input[name=level][value="2"]').check({ force: true });
      await page.locator('#w-demo-owner').click();
      await wf(page, 'the demo owner is signed', () => /Signature verified ✓/.test(document.querySelector('#w-sign-m').textContent));
      await page.evaluate(() => window.__osk.wizard.selectFile('x402-bless.json'));
      await shoot(page, `${vp}-04-wizard-form`, '#wiz-form', { maxH: 2600 });
      await shoot(page, `${vp}-05-wizard-files`, '.wiz-out', { maxH: 2200 });
      // the simulator, step by step
      await page.locator('[data-testid="next-2"]').scrollIntoViewIfNeeded();
      await shoot(page, `${vp}-06-sim-1-meet`, '#simulator', { maxH: 2800 });
      await page.locator('[data-testid="next-2"]').click(); await page.locator('[data-testid="teach-go"]').click(); await page.locator('[data-testid="teach-secret"]').click();
      await wf(page, 'Aria refused the secret', () => /credentials are not memory/.test(document.querySelector('[data-testid="teach-out"]').textContent));
      await shoot(page, `${vp}-07-sim-2-teach`, '#simulator', { maxH: 2800 });
      await page.locator('[data-testid="next-3"]').click(); await page.locator('[data-testid="rk-saved"]').check(); await page.locator('[data-testid="seal-go"]').click();
      await page.waitForSelector('[data-testid="blocked-note"]');
      await shoot(page, `${vp}-08-sim-3-blocked`, '#simulator', { maxH: 2800 });
      await page.locator('[data-testid="seal-exclude"]').click();
      await page.waitForSelector('[data-testid="sealed"]');
      await wf(page, 'the owner view opened', () => !/Opening…/.test(document.querySelector('[data-testid="sealed"]').textContent));
      await page.locator('[data-testid="replicate-go"]').click();
      await page.waitForSelector('[data-testid="replicate-result"]');
      await page.locator('[data-testid="owner-view"]').check();
      await shoot(page, `${vp}-09-sim-3-sealed`, '#simulator', { maxH: 3600 });
      await page.locator('[data-testid="next-4"]').click(); await page.locator('[data-testid="approve-reclaim"]').click();
      await wf(page, 'Aria is resting', () => /Aria is resting/.test(document.querySelector('#sim-stage').textContent));
      await page.locator('[data-testid="next-5"]').click(); await page.locator('[data-testid="delete-copy-1"]').click();
      await page.locator('#sim-ask').fill('What is the house tea?'); await page.locator('[data-testid="ask-send"]').click();
      await wf(page, 'Aria answered', () => /synthetic sencha/.test(document.querySelector('[data-testid="chat-log"]').textContent));
      await shoot(page, `${vp}-10-sim-5-wake`, '#simulator', { maxH: 3600 });
      await page.locator('[data-testid="next-6"]').click(); await page.locator('[data-testid="rest-again"]').click();
      await page.waitForSelector('[data-testid="chain"] .receipt:nth-child(3)', { timeout: 20000 });
      await shoot(page, `${vp}-11-sim-6-receipts`, '#simulator', { maxH: 3600 });
      await page.locator('[data-testid="next-7"]').click(); await page.locator('[data-testid="break-flip-chunk"]').click();
      await page.waitForSelector('[data-testid="break-result"]');
      await shoot(page, `${vp}-12-sim-7-break`, '#simulator', { maxH: 3000 });
      await page.locator('[data-testid="next-8"]').click();
      await shoot(page, `${vp}-13-sim-8-home`, '#simulator', { maxH: 3000 });
      await shoot(page, `${vp}-14-gift`, '#gift', { maxH: 2800 });
      await page.locator('#rail-open').click();
      await page.waitForFunction(() => document.querySelector('[data-ogr-host]'));
      await page.waitForTimeout(400);
      const buf = await page.screenshot({ type: 'png' });
      const f = join(QA_DIR, `${vp}-15-gift-card.png`);
      writeFileSync(f, buf);
      saved.push({ file: f, bytes: buf.length });
      assert(buf.length < 1_000_000 && buf.length > 4000, 'the card shot is a sane size');
      await page.keyboard.press('Escape');
      await shoot(page, `${vp}-16-pit`, '#pit', { maxH: 2400 });
      await shoot(page, `${vp}-17-open`, '#open');
      await shoot(page, `${vp}-18-builders`, '#builders', { maxH: 2400 });
      await shoot(page, `${vp}-19-footer`, '.site-foot');
    });
  }
  await scenario('SHOTS: every screenshot exists, is not blank, and is under 1 MB', async () => {
    assert(saved.length >= 36, `${saved.length} screenshots taken`);
    for (const s of saved) assert(s.bytes < 1_000_000 && s.bytes > 4000, `${s.file}: ${s.bytes} bytes`);
    return 'skip-invariants';
  });
}
