// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// The REAL gift card (vendor/gift-rail/rail.js) in demo mode: nothing before the tap, a native gift on a chain that is NOT in the registry through the fake
// wallet, the registry's x402 route settled by the in-process MOCK, a card that closes on Esc — and the recorder sees no network at all.
export async function run(S) {
  const { scenario, assert } = S;
  const openCard = async (page) => {
    await page.evaluate(() => window.__osk.load('rail'));
    await page.waitForSelector('#rail-open[aria-haspopup="dialog"]');
  };
  const card = (page) => page.locator('[data-ogr-host]');
  const waitState = (page, st) => page.waitForFunction((s) => { const h = document.querySelector('[data-ogr-host]'); const c = h && h.shadowRoot.querySelector('.card'); return c && c.getAttribute('data-state') === s; }, st, { timeout: 15000 });

  await scenario('RAIL demo: nothing happens before the tap (L10) — no wallet call, no card code fetched, no request', async ({ page, rec }) => {
    await openCard(page);
    await page.waitForTimeout(500);
    assert((await page.evaluate(() => window.__rail.calls().length)) === 0, 'the fake wallet was not touched before the tap');
    assert(!rec.requests.some((r) => /rail-core\.mjs/.test(r)), 'the card’s core is fetched only at the first tap: ' + rec.requests.filter((r) => /rail/.test(r)).join());
    assert((await card(page).count()) === 0, 'no card on the page until asked');
    await page.locator('#rail-open').click();
    await waitState(page, 'intro');
    assert(rec.requests.some((r) => /rail-core\.mjs/.test(r)), 'after the tap the core is loaded');
    assert((await page.evaluate(() => window.__rail.calls().length)) === 0, 'even after opening, the wallet is not asked anything until “Give with my wallet”');
  });

  await scenario('RAIL demo: a NATIVE gift on a chain that is NOT in the registry works through the fake wallet — labelled "demo, no real funds", no price invented, zero network', async ({ page, rec }) => {
    await openCard(page);
    await page.locator('#rail-open').click();
    await waitState(page, 'intro');
    const t = await page.evaluate(() => document.querySelector('[data-ogr-host]').shadowRoot.querySelector('.card').innerText);
    assert(/Demo — no real funds/.test(t), 'the demo banner: ' + t.slice(0, 120));
    const owner = await page.evaluate(() => window.__rail.owner);
    assert((await page.locator('[data-testid="recipient"]').innerText()) === owner, 'the recipient is the synthetic owner, signed for this page');
    await page.locator('[data-testid="give"]').click();
    await waitState(page, 'form');
    const opts = await page.locator('[data-testid="chain"] option').evaluateAll((o) => o.map((x) => x.value));
    assert(opts.includes('__current__') && (await page.locator('[data-testid="chain"]').inputValue()) === '__current__', 'the "chain my wallet is on" entry is chosen: ' + opts.slice(0, 4));
    const routes = await page.locator('input[name=ogr-route]').evaluateAll((i) => i.map((x) => x.value));
    assert(routes.join() === 'native', 'only the native route on an unlisted chain: ' + routes);
    const form = await page.evaluate(() => document.querySelector('[data-ogr-host]').shadowRoot.querySelector('.card').innerText);
    assert(/No price source is configured/.test(form) && !/\$\d/.test(form), 'no invented price');
    await page.locator('[data-testid="custom"]').fill('0.001');
    await page.locator('[data-testid="send"]').click();
    await waitState(page, 'done');
    const last = await page.evaluate(() => window.__railLast);
    assert(last && last.network === 'eip155:7000' && last.route === 'native' && last.amount === '0.001', 'gift:sent ' + JSON.stringify(last));
    const sent = await page.evaluate(() => window.__rail.wallet().sent.map((s) => ({ to: s.tx.to, value: s.tx.value, chainId: s.chainId, data: s.tx.data })));
    assert(sent.length === 1 && sent[0].to.toLowerCase() === owner.toLowerCase() && sent[0].value === '0x' + (10n ** 15n).toString(16) && sent[0].chainId === 7000 && !sent[0].data, 'one native transfer to the owner: ' + JSON.stringify(sent));
    assert(!(await page.evaluate(() => window.__rail.calls())).includes('wallet_switchEthereumChain'), 'it never switched the visitor’s chain');
    assert(/Nothing real moved/.test(await page.locator('#rail-log').innerText()), 'the page says nothing real moved');
    assert(/Demo — no real funds/.test(await page.evaluate(() => document.querySelector('[data-ogr-host]').shadowRoot.querySelector('.card').innerText)), 'the card still says “Demo — no real funds” when it is done');
    assert(rec.external.length === 0, 'no network');
  });

  await scenario('RAIL demo on Base (registry status "live"): the x402 gas-free route settles through the IN-PROCESS mock facilitator — still zero network', async ({ page, rec }) => {
    await openCard(page);
    await page.locator('#rail-chain').selectOption('8453');
    await page.locator('#rail-open').click();
    await waitState(page, 'intro');
    await page.locator('[data-testid="give"]').click();
    await waitState(page, 'form');
    const routes = await page.locator('input[name=ogr-route]').evaluateAll((i) => i.map((x) => x.value));
    assert(routes[0] === 'x402' && routes.includes('erc20') && routes.includes('native'), 'Base offers x402, direct USDC and native: ' + routes);
    await page.locator('[data-testid="send"]').click();
    await waitState(page, 'done');
    const last = await page.evaluate(() => window.__railLast);
    assert(last.route === 'x402' && last.network === 'eip155:8453' && last.demo === true, 'x402 through the mock, flagged demo: ' + JSON.stringify(last));
    assert(rec.external.length === 0, 'the facilitator never left the page');
    assert((await page.evaluate(() => window.__rail.wallet().signed.length)) === 1, 'one EIP-712 signature was asked of the fake wallet');
  });

  await scenario('RAIL demo: the card is a dialog the visitor asked for — Esc closes it, focus returns to the button, the page behind was inert', async ({ page }) => {
    await openCard(page);
    await page.locator('#rail-open').click();
    await waitState(page, 'intro');
    assert(await page.evaluate(() => document.querySelector('main').inert === true || [...document.body.children].some((c) => c.inert)), 'the page behind is inert while the card is open');
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.querySelector('[data-ogr-host]'));
    assert(await page.evaluate(() => document.activeElement && document.activeElement.id === 'rail-open'), 'focus returns to the trigger');
    assert(await page.evaluate(() => ![...document.body.children].some((c) => c.inert)), 'the page is live again');
  });
}
