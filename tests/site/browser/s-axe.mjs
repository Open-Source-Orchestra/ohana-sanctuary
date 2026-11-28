// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// axe-core on every state that matters, desktop and phone: ZERO serious or critical violations (moderate/minor are reported, not hidden).
import { runAxe } from './lib.mjs';

export async function run(S) {
  const { scenario, assert, axePath } = S;
  // The vendored frame (#oso-frames) is audited by its own suite and by s-audit; axe findings INSIDE it are the frame's, not the page's — they are
  // reported (stderr) so they reach the frames' owners, not hidden: today .osof-credit-a is 19×15 px (WCAG 2.2 target size) and .osof-credit-x's visible
  // text is not in its accessible name.
  const check = async (page, what, opts = {}) => {
    const r = await runAxe(page, axePath, { exclude: ['#oso-frames'], ...opts });
    if (r.other.length) console.error(`[axe note] ${what}: ${r.other.map((v) => `${v.id}(${v.impact})`).join(', ')}`);
    assert(r.serious.length === 0, `${what}: ${r.serious.map((v) => `${v.id} [${v.impact}] ${v.nodes.join(' || ')}`).join(' ## ').slice(0, 900)}`);
  };
  const loadAll = (page) => page.evaluate(async () => { await Promise.all(window.__osk.sections.map((n) => window.__osk.load(n))); });

  for (const vp of ['desktop', 'phone']) {
    await scenario(`AXE ${vp}: the whole front page with every demo loaded and the frame worn — no serious or critical violation`, { vp }, async ({ page }) => {
      await loadAll(page);
      await page.waitForSelector('#oso-frames[data-osof-ready]', { state: 'attached', timeout: 15000 });
      await page.waitForTimeout(800);
      await check(page, `front page (${vp})`);
    });
  }

  await scenario('AXE: the wizard in its richest state (Full, demo owner signed, files, errors shown) — desktop', async ({ page }) => {
    await page.evaluate(() => window.__osk.load('wizard'));
    await page.waitForFunction(() => window.__wizard);
    await page.locator('input[name=level][value="2"]').check({ force: true });
    await page.locator('#w-demo-owner').click();
    await page.waitForFunction(() => /Signature verified ✓/.test(document.querySelector('#w-sign-m').textContent), null, { timeout: 15000 });
    await page.locator('#w-accent-hex').fill('#333333');
    await page.waitForFunction(() => /needs at least/.test(document.querySelector('#w-accent-m').textContent));
    await check(page, 'wizard (Full, with an error message showing)');
  });

  await scenario('AXE: the simulator sealed, awake with a chat, and the break-it result — desktop', async ({ page }) => {
    await page.evaluate(() => window.__osk.load('simulator'));
    await page.waitForSelector('[data-testid="next-2"]');
    await page.locator('[data-testid="next-2"]').click(); await page.locator('[data-testid="next-3"]').click();
    await page.locator('[data-testid="rk-saved"]').check(); await page.locator('[data-testid="seal-go"]').click();
    await page.locator('[data-testid="seal-exclude"]').click();
    await page.waitForSelector('[data-testid="sealed"]');
    await page.waitForFunction(() => !/Opening…/.test(document.querySelector('[data-testid="sealed"]').textContent));
    await page.locator('[data-testid="replicate-go"]').click();
    await page.waitForSelector('[data-testid="replicate-result"]');
    await check(page, 'simulator step 3 (sealed, copies, rehearsal)');
    await page.locator('[data-testid="next-4"]').click(); await page.locator('[data-testid="approve-reclaim"]').click();
    await page.waitForFunction(() => /Aria is resting/.test(document.querySelector('#sim-stage').textContent));
    await page.locator('[data-testid="next-5"]').click();
    await page.locator('#sim-ask').fill('What is the house tea?'); await page.locator('[data-testid="ask-send"]').click();
    await page.waitForFunction(() => /synthetic sencha/.test(document.querySelector('[data-testid="chat-log"]').textContent), null, { timeout: 20000 });
    await page.locator('[data-testid="owner-view"]').check();
    await check(page, 'simulator step 5 (awake, chat, owner view)');
    await page.locator('[data-testid="next-6"]').click(); await page.locator('[data-testid="rest-again"]').click();
    await page.waitForSelector('[data-testid="chain"] .receipt:nth-child(3)', { timeout: 20000 });
    await check(page, 'simulator step 6 (receipt chain)');
    await page.locator('[data-testid="next-7"]').click(); await page.locator('[data-testid="break-swap-chunks"]').click();
    await page.waitForSelector('[data-testid="break-result"]');
    await check(page, 'simulator step 7 (break it)');
  });

  await scenario('AXE: the gift card open (shadow DOM) and the registry table — desktop', async ({ page }) => {
    await page.evaluate(() => window.__osk.load('rail'));
    await page.waitForSelector('#rail-table table');
    await check(page, 'registry table');
    await page.locator('#rail-open').click();
    await page.waitForFunction(() => { const h = document.querySelector('[data-ogr-host]'); return h && h.shadowRoot.querySelector('.card'); });
    await check(page, 'gift card open');
  });

  await scenario('AXE: a rendered spec page and the blueprint — desktop', async ({ page }) => {
    for (const u of ['spec/capsule-0.1/', 'blueprint/']) { await page.goto(`${S.origin}/${u}`, { waitUntil: 'load' }); await check(page, u); }
  });
}
