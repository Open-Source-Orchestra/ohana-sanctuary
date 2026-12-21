// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// The page itself: every section, both viewports, the kit diagram and its statuses, the banner, the rendered docs, the template previews, the registry table.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const SECTIONS = ['blackout', 'kit', 'wizard', 'simulator', 'gift', 'pit', 'open', 'builders'];

export async function run(S) {
  const { scenario, assert, SITE } = S;
  const status = JSON.parse(readFileSync(join(SITE, 'data/status.json'), 'utf8'));
  const parts = JSON.parse(readFileSync(join(SITE, 'data/parts.json'), 'utf8'));
  const chains = JSON.parse(readFileSync(join(SITE, 'data/chains.json'), 'utf8'));

  for (const vp of ['desktop', 'phone']) {
    await scenario(`PAGE ${vp}: every section is there, the frame is worn, zero external requests, zero console errors, nothing overflows sideways`, { vp }, async ({ page }) => {
      assert((await page.locator('h1').count()) === 1 && /Fork the ʻohana\./.test(await page.locator('h1').innerText()), 'one h1: "Fork the ʻohana."');
      assert((await page.locator('html').getAttribute('lang')) === 'en', 'lang');
      assert(/Alpha preview · synthetic data only · nothing deployed or connected to real memory/.test(await page.locator('#banner').innerText()), 'the one honest banner');
      for (const id of SECTIONS) assert((await page.locator(`#${id}`).count()) === 1, `section #${id}`);
      await page.evaluate(() => Promise.all(window.__osk.sections.map((n) => window.__osk.load(n))));
      await page.waitForFunction(() => document.querySelectorAll('#kit-diagram .part').length >= 5 && document.querySelector('#wiz-form') && document.querySelectorAll('#sim-root .steps li').length === 8 && document.querySelector('#rail-table table') && document.querySelectorAll('#consent-theater li').length > 0, null, { timeout: 15000 });
      // the frame: the real vendored frames.js, wearing the dataset the kit generated for THIS site, with exactly one ✕
      await page.waitForSelector('#oso-frames[data-osof-ready]', { state: 'attached', timeout: 15000 });
      const fr = await page.evaluate(() => ({ name: window.OSOFrames.data.name, ver: window.OSOFrames.version, x: document.querySelectorAll('#oso-frames .osof-credit-x').length, giftTrue: Object.values(window.OSOFrames.data.slots).flat().filter((i) => i.gift === true).length, ceremony: !!window.OSOFrames.data.ceremony, kinds: [...document.querySelectorAll('#oso-frames [data-osof-kind]')].map((e) => e.getAttribute('data-osof-kind')) }));
      assert(fr.name === 'ʻOhana Sanctuary Kit — alpha preview', 'the frame wears the site’s own dataset: ' + fr.name);
      assert(fr.x === 1, `exactly ONE ✕ that hides everything (found ${fr.x})`);
      assert(fr.giftTrue === 0 && !fr.ceremony, 'no gift:true door and nobody’s ceremony voice (law L21)');
      assert(fr.kinds.includes('tour') && fr.kinds.includes('door'), 'the walk and the doors are there: ' + fr.kinds.join());
      const sw = await page.evaluate(() => ({ s: document.documentElement.scrollWidth, c: document.documentElement.clientWidth }));
      assert(sw.s <= sw.c + 1, `no horizontal overflow: scrollWidth ${sw.s} > clientWidth ${sw.c}`);
      const offenders = await page.evaluate(() => {
        const W = document.documentElement.clientWidth;
        const scroller = (el) => { for (let a = el.parentElement; a && a !== document.body; a = a.parentElement) { const o = getComputedStyle(a).overflowX; if (o === 'auto' || o === 'scroll' || o === 'hidden') return true; } return false; };
        const out = [];
        for (const el of document.querySelectorAll('body *')) {
          if (el.closest('#oso-frames, [data-ogr-host]') || scroller(el)) continue;
          const r = el.getBoundingClientRect();
          if (r.width > 0 && r.height > 0 && (r.right > W + 1 || r.left < -1) && getComputedStyle(el).position !== 'fixed') out.push(`${el.tagName.toLowerCase()}${el.id ? '#' + el.id : ''}.${String(el.className).slice(0, 30)} right=${Math.round(r.right)}`);
        }
        return out.slice(0, 6);
      });
      assert(offenders.length === 0, `elements spill past the ${vp} viewport: ${offenders.join(' | ')}`);
      // every control is big enough to hit on a phone (≥ 44 px) — the page's own buttons and inputs
      const small = await page.evaluate(() => [...document.querySelectorAll('main button, main input:not([type=checkbox]):not([type=radio]), main select, main summary, .jump a')].filter((e) => { const r = e.getBoundingClientRect(); const cs = getComputedStyle(e); return r.width > 0 && cs.visibility !== 'hidden' && cs.display !== 'none' && !e.closest('[hidden]') && r.height < 43.5 && !e.closest('.filetabs'); }).map((e) => `${e.tagName.toLowerCase()}#${e.id || ''}.${String(e.className).slice(0, 20)} h=${Math.round(e.getBoundingClientRect().height)}`).slice(0, 8));
      assert(small.length === 0, `touch targets under 44px: ${small.join(' | ')}`);
    });
  }

  await scenario('KIT: every part opens a card — its status, evidence and test counts are read from data/status.json (re-derived here independently), its spec link resolves', async ({ page }) => {
    await page.waitForSelector('#kit-diagram .part');
    const buttons = await page.locator('#kit-diagram .part').evaluateAll((els) => els.map((e) => e.dataset.part));
    assert(buttons.length === parts.parts.length && parts.parts.every((p) => buttons.includes(p.id)), `all parts are in the diagram: ${buttons.join()}`);
    for (const p of parts.parts) {
      await page.locator(`#kit-diagram .part[data-part="${p.id}"]`).click();
      const card = page.locator('#kit-card');
      assert(await card.isVisible(), `${p.id}: the card opens`);
      assert((await page.locator(`#kit-diagram .part[data-part="${p.id}"]`).getAttribute('aria-expanded')) === 'true', `${p.id}: aria-expanded`);
      assert((await card.locator('h3').innerText()).includes(p.name), `${p.id}: the card names the part`);
      const want = status.rows.filter((r) => p.rows.some((m) => r.part.toLowerCase().includes(m.toLowerCase())));
      const got = await card.locator('dd li').evaluateAll((lis) => lis.map((li) => ({ pill: li.querySelector('.pill').textContent, ev: li.querySelector('details p').textContent })));
      assert(got.length === want.length, `${p.id}: ${got.length} status lines on the card, ${want.length} in docs/STATUS.md`);
      want.forEach((r, i) => { assert(got[i].pill === r.state_label, `${p.id}: "${got[i].pill}" ≠ the status file's "${r.state_label}"`); assert(got[i].ev === (r.evidence || 'no evidence recorded'), `${p.id}: evidence text`); });
      if (status.tests && p.tests.length) {
        const line = await card.locator('[data-testid="part-tests"]').innerText().catch(() => '');
        for (const t of p.tests) { const row = status.tests.rows.find((x) => x.label === t || x.label.startsWith(t + ' ')); if (row) assert(line.includes(`${row.label} ${row.pass ?? '?'} pass / ${row.fail} fail`), `${p.id}: test counts for ${row.label} should read "${row.pass} pass / ${row.fail} fail" but the card says: ${line.slice(0, 160)}`); }
      }
      const href = await card.locator('dd a').first().getAttribute('href');
      const res = await fetch(new URL(href, S.origin + '/').href);
      assert(res.status === 200 && /<h1/.test(await res.text()), `${p.id}: spec link ${href} resolves to a rendered page`);
    }
    // a second click on the open part closes it
    await page.locator('#kit-diagram .part[data-part="sanctuary"]').click();
    await page.locator('#kit-diagram .part[data-part="sanctuary"]').click();
    assert(await page.locator('#kit-card').isHidden(), 'a second tap closes the card');
    // the test-run summary under the diagram says what status.json says
    if (status.tests) {
      const sum = await page.locator('#kit-tests summary').first().innerText();
      assert(sum.includes(`${status.tests.pass} pass / ${status.tests.fail} fail`), `the test summary line: ${sum}`);
    }
    // every line of docs/STATUS.md is shown somewhere (nothing hidden)
    const shown = await page.evaluate(() => document.querySelector('#kit-tests').textContent);
    const matched = new Set();
    for (const p of parts.parts) for (const r of status.rows) if (p.rows.some((m) => r.part.toLowerCase().includes(m.toLowerCase()))) matched.add(r.part);
    for (const r of status.rows) if (!matched.has(r.part)) assert(shown.includes(r.part), `unmatched status line is listed: ${r.part}`);
  });

  await scenario('BANNER: the tiny ✕ hides the honest notice and the choice is remembered on this device', async ({ page }) => {
    assert(await page.locator('#banner').isVisible(), 'visible at first');
    await page.locator('#banner-x').click();
    assert(await page.locator('#banner').isHidden(), 'hidden after ✕');
    await page.evaluate(() => Promise.allSettled(window.__osk.sections.map((n) => window.__osk.load(n))));   // let every lazy section's fetches settle: a reload with one in flight logs 'Failed to fetch' (a test race, not a page error — seen 21 Dec 2026)
    await page.reload({ waitUntil: 'load' });
    await page.waitForFunction(() => document.documentElement.getAttribute('data-osk') === 'ready');
    assert(await page.locator('#banner').isHidden(), 'still hidden after a reload (remembered)');
    assert(/Alpha preview · synthetic data only/.test(await page.locator('.site-foot').innerText()), 'the footer keeps saying it');
  });

  await scenario('CSP (SITE-10): the page’s policy is ENFORCED — an inline script and eval are refused, and the only console noise is those two refusals', { allowErrors: true }, async ({ page, rec }) => {
    const csp = await page.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute('content');
    assert(/script-src 'self'(;|$)/.test(csp) && !/unsafe-eval|unsafe-inline.*script|script-src[^;]*unsafe/.test(csp), 'the policy: ' + csp);
    // (page.evaluate itself is run by the DevTools protocol, which is allowed to eval whatever the page's policy says — so the page's OWN eval is a string timer)
    const r = await page.evaluate(() => new Promise((res) => {
      const seen = [];
      document.addEventListener('securitypolicyviolation', (e) => seen.push(`${e.violatedDirective}:${e.blockedURI}`));
      const s = document.createElement('script'); s.textContent = 'window.__inlineRan = 1'; document.body.append(s);
      setTimeout('window.__evalRan = 1', 0); // eslint-disable-line no-implied-eval
      setTimeout(() => res({ seen, inline: !!window.__inlineRan, evalRan: !!window.__evalRan }), 500);
    }));
    assert(!r.inline && !r.evalRan, 'neither an inline script nor a string timer (eval) ran: ' + JSON.stringify(r));
    assert(r.seen.length >= 2 && r.seen.every((d) => /^script-src/.test(d)) && r.seen.some((d) => /:eval$/.test(d)), 'both refusals were reported as script-src violations (one of them eval): ' + r.seen.join());
    assert(rec.errors.length >= 1 && rec.errors.every((e) => /Content Security Policy|content-security-policy/i.test(e)), 'the only console errors are the two refusals: ' + rec.errors.join(' | ').slice(0, 300));
    // and the page itself is fine under it: the sections are there and the demos are wired
    assert(await page.evaluate(() => document.documentElement.getAttribute('data-osk') === 'ready' && !!document.querySelector('#kit-diagram')), 'the page works under its own policy');
  });

  await scenario('DOCS: the blueprint and every spec are rendered pages — headings, a table of contents, a way back, no dead internal links', async ({ page }) => {
    const urls = ['blueprint/', 'spec/capsule-0.1/', 'spec/capsule-0.2/', 'spec/pq/', 'spec/reserve-0.1/', 'spec/thirds-0.1/', 'spec/thirds-0.2/', 'spec/bell-0.1/', 'spec/door-0.1/', 'spec/gift-0.1/', 'spec/laws/'];
    const seen = new Set();
    for (const u of urls) {
      await page.goto(`${S.origin}/${u}`, { waitUntil: 'load' });
      assert((await page.locator('h1').count()) >= 1, `${u}: h1`);
      assert((await page.locator('main').innerText()).length > 800, `${u}: has text`);
      assert((await page.locator('a.back').getAttribute('href')).endsWith('#top'), `${u}: back link`);
      const hrefs = await page.locator('main a[href]').evaluateAll((as) => as.map((a) => a.getAttribute('href')).filter((h) => !h.startsWith('http') && !h.startsWith('mailto:')));
      for (const h of hrefs) {
        const full = new URL(h, `${S.origin}/${u}`);
        if (full.hash && full.pathname === `/${u}`) { assert((await page.locator(`[id="${decodeURIComponent(full.hash.slice(1))}"]`).count()) >= 1, `${u}: anchor ${h}`); continue; }
        const key = full.pathname;
        if (seen.has(key)) continue;
        seen.add(key);
        assert((await fetch(full.href)).status === 200, `${u}: dead internal link ${h}`);
      }
    }
    await page.goto(`${S.origin}/spec/capsule-0.1/`);
    await page.locator('a.back').click();
    await page.waitForFunction(() => location.pathname === '/');
    assert(await page.locator('h1').innerText().then((t) => /Fork the ʻohana/.test(t)), 'the way back lands on the front page');
  });

  await scenario('PREVIEWS: the theater and the radio load in iframes, each shows its consent state, and no media is fetched before anyone presses play', async ({ page, rec }) => {
    await page.evaluate(() => window.__osk.load('previews'));
    await page.locator('#pit').scrollIntoViewIfNeeded();
    await page.waitForFunction(() => document.querySelectorAll('#consent-theater li').length > 0 && document.querySelectorAll('#consent-radio li').length > 0);
    await page.waitForFunction(() => [...document.querySelectorAll('#previews iframe')].every((f) => f.getAttribute('srcdoc') && f.contentDocument && f.contentDocument.readyState === 'complete' && f.contentDocument.title), null, { timeout: 15000 });
    assert(await page.evaluate(() => [...document.querySelectorAll('#previews iframe')].every((f) => !f.hasAttribute('src'))), 'the previews are handed their document (srcdoc), never framed by URL — the host forbids that');
    const states = await page.locator('#consent-theater [data-consent], #consent-radio [data-consent]').evaluateAll((els) => els.map((e) => e.dataset.consent));
    assert(states.includes('published_with_consent'), 'a published_with_consent badge is visible: ' + states.join());
    assert(states.every((s) => ['private', 'notes_only', 'consent_confirmed_media_not_attached', 'published_with_consent', 'revoked'].includes(s)), 'only known consent states: ' + states.join());
    const titles = await page.locator('#previews iframe').evaluateAll((fs) => fs.map((f) => f.contentDocument.title));
    assert(titles.length === 2 && titles.every(Boolean), 'both previews rendered: ' + titles.join(' | '));
    await page.waitForTimeout(800);
    assert(!rec.requests.some((r) => /\.(wav|mp3|ogg|mp4|webm)\b/i.test(r)), `no media is fetched before play (L10): ${rec.requests.filter((r) => /\.(wav|mp3|ogg|mp4|webm)\b/i.test(r)).join()}`);

    // each template really RUNS in its frame. A page handed over as a document has no address of its own (about:srcdoc); a template that read location.href
    // would fail closed and say "Consent record incomplete" — a frame that loaded but shows that is not a working preview (found by looking at the screenshot).
    const theater = page.frameLocator('#previews iframe[title="Theater template preview"]');
    const radio = page.frameLocator('#previews iframe[title="Radio template preview"]');
    await theater.locator('#play').waitFor({ state: 'visible', timeout: 10000 });
    await radio.locator('#play').waitFor({ state: 'visible', timeout: 10000 });
    const tCard = await theater.locator('#card').innerText();
    const rTitle = await radio.locator('#title').innerText();
    assert(/Welcome tone/.test(tCard) && !/incomplete|closed/i.test(tCard), `the theater's first channel is playable, not refused: “${tCard.replace(/\s+/g, ' ').slice(0, 120)}”`);
    assert(/Sunrise tone/.test(rTitle) && await radio.locator('#play').isEnabled(), `the radio's first track is playable: “${rTitle}”`);
    assert(/published with consent/i.test(await radio.locator('#badge').innerText()), 'the radio shows the track’s consent state');
    assert(await theater.locator('#takedown-top').getAttribute('href') !== '#takedown', 'the theater resolved its takedown address against its own folder');
    assert(!rec.requests.some((r) => /\.(wav|mp3|ogg|mp4|webm)\b/i.test(r)), 'looking at a template fetched no media yet');

    // the tap is the only thing that connects (L10): theater first, then the radio; each really plays its synthetic tone, and we pause it again
    await theater.locator('#play').click();
    await page.waitForFunction(() => { const f = document.querySelector('#previews iframe[title="Theater template preview"]'); const a = f && f.contentDocument && f.contentDocument.getElementById('audio'); return !!a && !a.paused && a.currentTime > 0.05; }, null, { timeout: 12000 });
    await theater.locator('#play').click();
    await radio.locator('#play').click();
    await page.waitForFunction(() => { const f = document.querySelector('#previews iframe[title="Radio template preview"]'); const t = f && f.contentDocument && f.contentDocument.getElementById('time'); return !!t && !/^0:00 \//.test(t.textContent); }, null, { timeout: 12000 });
    await radio.locator('#play').click();
    const media = rec.requests.filter((r) => /\.(wav|mp3|ogg|mp4|webm)\b/i.test(r));
    assert(media.some((r) => /\/previews\/theater\/media\/welcome-tone\.wav/.test(r)) && media.some((r) => /\/previews\/radio\/media\/sunrise-tone\.wav/.test(r)), 'after the taps, each template fetched its own synthetic tone from this site: ' + media.join());
  });

  await scenario('REGISTRY table: rows, counts and filters are computed from data/chains.json (nothing typed)', async ({ page }) => {
    await page.evaluate(() => window.__osk.load('rail'));
    await page.waitForSelector('#rail-table[data-rows]');
    const main = chains.chains.filter((c) => !c.testnet);
    assert(Number(await page.locator('#rail-table').getAttribute('data-rows')) === main.length, `mainnet rows: ${main.length}`);
    const byStatus = {};
    for (const c of main) byStatus[c.status] = (byStatus[c.status] || 0) + 1;
    const counts = await page.locator('#rail-counts li').evaluateAll((lis) => lis.map((l) => l.textContent.replace(/\s+/g, ' ').trim()));
    for (const [s, n] of Object.entries(byStatus)) assert(counts.some((t) => t.startsWith(s) && t.endsWith(String(n))), `count for ${s} = ${n}: ${counts.join(' | ')}`);
    await page.locator('#rail-testnets').check();
    assert(Number(await page.locator('#rail-table').getAttribute('data-rows')) === chains.chains.length, 'with test networks: all rows');
    await page.locator('#rail-testnets').uncheck();
    await page.locator('#rail-filter').fill('base');
    const rows = await page.locator('#rail-table tbody tr').evaluateAll((trs) => trs.map((t) => t.dataset.caip2));
    assert(rows.length >= 1 && rows.every((r) => main.find((c) => c.caip2 === r && /base/i.test(`${c.name} ${c.family} ${c.status} ${c.caip2} ${c.kind || ''}`))), 'the filter narrows to matching rows: ' + rows.join());
    const live = await page.locator('#rail-table tbody tr[data-caip2="eip155:8453"] .status-badge').innerText().catch(() => '');
    const base = chains.chains.find((c) => c.caip2 === 'eip155:8453');
    assert(live === base.status, `Base shows the registry's own status "${base.status}", not a typed one: ${live}`);
  });
}
