// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// The browser half of the keystone (step 3): a GENERATED door — made by `ohana init --full`, served from its own web folder, wearing the REAL frame
// (the vendored release, byte for byte) with its chat and totem pointed at the loopback hub by the dev overlay (in the response only) — and a visitor who rings a
// RESTING agent behind it. Run under the container-wide lock:   flock /tmp/ohana-pw.lock node tests/e2e/browser/door.mjs <spec.json>
//   spec = { root, hub, doorUrl, modes: ["desktop", "phone"], restCommand: [argv…] (run before each pass so the agent is RESTING when the visitor rings), questions…, framesVersion, framesSha256, forbiddenOriginator: [needles], audit: bool, shots?: dir }
// Prints ONE JSON document on stdout: { checks: [{ name, ok, detail }], leaks, errors, requests }. The test asserts every check; a failing one names itself.
// Network is fail-closed: the page may reach 127.0.0.1 (the door and the hub) and the stubbed ʻŌlelo bridge — every other host is aborted AND recorded.
import { readFileSync, mkdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, dirname } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..', '..', '..');
const spec = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const dk = (rel) => import(pathToFileURL(join(REPO, 'packages', 'door-kit', 'src', rel)).href);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const checks = [];
let mode = 'desktop';
const check = (name, ok, detail = '') => { checks.push({ name: `[${mode}] ${name}`, ok: !!ok, detail: ok ? '' : String(detail).slice(0, 400) }); };

const [{ loadPlaywright, auditPages }, { validateConfig }, { registryChains }] = await Promise.all([dk('audit/frame-audit.mjs'), dk('kit/config.mjs'), dk('cli/project.mjs')]);
const cfgRaw = JSON.parse(readFileSync(join(spec.root, 'ohana.config.json'), 'utf8'));
const v = validateConfig(cfgRaw, { chains: registryChains() });
if (!v.ok) { process.stdout.write(JSON.stringify({ error: 'the door configuration is not valid' })); process.exit(0); }
const cfg = v.config;
const web = join(spec.root, cfg.site.dir && cfg.site.dir !== '.' ? cfg.site.dir : '');
const doorUrl = spec.doorUrl;                         // the door preview (the dev server with the overlay) runs in the test process: the hub was told its origin

const out = { checks, leaks: [], errors: [], requests: { hub: 0, hubBeforeTap: 0, early: [], other: [] } };
let browser;
const finish = async (code = 0) => {
  try { await browser?.close(); } catch { /* */ }
  process.stdout.write(JSON.stringify(out));
  process.exit(code);
};
process.on('unhandledRejection', (e) => { out.errors.push('unhandled: ' + String((e && e.message) || e).slice(0, 200)); });

try {
  const { chromium } = await loadPlaywright();
  browser = await chromium.launch();
  const runPass = async () => {
  const phone = mode === 'phone';
  const ctx = await browser.newContext(phone ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 } : { viewport: { width: 1366, height: 860 } });
  let tapped = false;
  out.requests.hubBeforeTap = 0; out.requests.early = []; out.requests.other = [];          // per pass: what the page asked of the hub BEFORE this visitor did anything
  await ctx.route('**/*', (route) => {
    const u = new URL(route.request().url());
    if (u.origin === spec.hub) { out.requests.hub++; if (!tapped) { out.requests.hubBeforeTap++; out.requests.early.push(`${route.request().method()} ${u.pathname}${u.search.replace(/session=[^&]+/, 'session=…')} (${route.request().resourceType()}, view ${mode})`); } return route.continue(); }
    if (u.hostname === '127.0.0.1' || u.protocol === 'data:') return route.continue();
    if (u.host === 'lang.opensourceorchestra.org') { out.requests.other.push(u.host); return route.fulfill({ status: 200, headers: { 'content-type': 'text/javascript', 'access-control-allow-origin': '*' }, body: '/* the ʻŌlelo bridge is not part of this test */' }); }
    out.leaks.push(u.host + u.pathname); return route.abort();
  });
  await ctx.addInitScript(() => {
    let hidden = false;                     // a controllable tab visibility, as the fleet's chat guard does
    try { Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden }); Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (hidden ? 'hidden' : 'visible') }); } catch (e) { /* */ }
    window.__setHidden = (h) => { hidden = h; document.dispatchEvent(new Event('visibilitychange')); };
  });
  const page = await ctx.newPage();
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|favicon/.test(m.text())) out.errors.push('console: ' + m.text().slice(0, 200)); });
  page.on('pageerror', (e) => out.errors.push('pageerror: ' + String((e && e.message) || e).slice(0, 200)));
  const shot = async (name) => { if (spec.shots) { mkdirSync(spec.shots, { recursive: true }); await page.screenshot({ path: join(spec.shots, `${mode}-${name}.png`) }).catch(() => {}); } };

  const waitFor = async (fn, ms = 15000) => { const end = Date.now() + ms; while (Date.now() < end) { try { const x = await fn(); if (x) return x; } catch { /* retry */ } await sleep(80); } return false; };
  const count = (sel, re) => page.$$eval(sel, (els, src) => els.filter((e) => !src || new RegExp(src, 'i').test(e.textContent || '')).length, re ? re.source : '');
  const agentBubbles = (re) => count('.osof-chat-log:not([hidden]) .osof-msg-a', re);
  const visitorBubbles = (re) => count('.osof-chat-log:not([hidden]) .osof-msg-v', re);
  const notes = (re) => count('.osof-chat-log:not([hidden]) .osof-note-desk', re);
  const openChat = async () => {
    tapped = true;                          // opening the chat IS the tap: the chat engine's first read of the hub (the session's history) and its long poll belong to it
    const pill = page.locator('.osof-chatwrap .osof-fab').first();
    if (!(await pill.isVisible().catch(() => false))) { const mini = page.locator('.osof-fab-mini').first(); if (await mini.isVisible().catch(() => false)) await mini.click(); }
    if (await pill.isVisible().catch(() => false)) await pill.click(); else await page.evaluate(() => { const b = document.querySelector('.osof-fab'); b && b.click(); });
    return waitFor(() => page.locator('.osof-chat:not([hidden])').first().isVisible(), 6000);
  };
  const say = async (t) => { const ta = page.locator('.osof-chat-in').first(); await ta.fill(t); tapped = true; await ta.press('Enter'); };
  const re = (src) => new RegExp(src, 'i');

  // ── 1 · the REAL frame wears the GENERATED door; nothing connects before a tap ──
  await page.goto(doorUrl, { waitUntil: 'load' });
  const ready = await waitFor(async () => (await page.locator('#oso-frames[data-osof-ready]').count()) === 1, 15000);
  check('the real frame mounted on the generated door', ready);
  await sleep(1500);
  const info = await page.evaluate(() => ({ version: window.OSOFrames && window.OSOFrames.version, scripts: [...document.scripts].map((s) => s.getAttribute('src') || '').filter(Boolean), data: window.OSOFrames && window.OSOFrames.data ? JSON.stringify(window.OSOFrames.data) : null }));
  check('the frames version is the vendored release', info.version === spec.framesVersion, `${info.version} ≠ ${spec.framesVersion}`);
  check('the page loads the frame from the door\'s own vendored copy (one tag, no CDN)', info.scripts.filter((s) => /frames\.js$/.test(s)).join() === '/vendor/frames/frames.js', info.scripts.join());
  const html = await (await fetch(doorUrl)).text();
  check('the generated tag sits between the kit\'s marker comments, once', (html.match(/<!-- ohana:frame:start/g) || []).length === 1 && (html.match(/<script src="\/vendor\/frames\/frames\.js" data-frame="\/frames\/doors\/[^"]+\.json" defer><\/script>/g) || []).length === 1);
  const sha = async (url) => createHash('sha256').update(Buffer.from(await (await fetch(url)).arrayBuffer())).digest('hex');
  check('frames.js is served byte-for-byte as vendored', (await sha(doorUrl + 'vendor/frames/frames.js')) === spec.framesSha256);
  const merged = info.data || '';
  check('the MERGED dataset the real frame computed holds none of the originator\'s wallet, ENS or rails (L21)', spec.forbiddenOriginator.every((n) => !merged.toLowerCase().includes(n.toLowerCase())), spec.forbiddenOriginator.filter((n) => merged.toLowerCase().includes(n.toLowerCase())).map((n) => n.slice(0, 8)).join());
  check('…and no gift:true door anywhere in it (the frame\'s own gift card is hard-wired to the originator)', !/"gift":\s*true/.test(merged));
  check('the chat and the totem point at the LOCAL hub (dev overlay, in the response only)', merged.includes(JSON.stringify(spec.hub).slice(1, -1)) && /"kind":"chat"/.test(merged) && /"kind":"totem"/.test(merged));
  check('the overlay lives in the response only: the files on disk say nothing of the loopback hub', !readFileSync(join(web, 'index.html'), 'utf8').includes(spec.hub) && !readFileSync(join(web, 'frames', 'doors', cfg.site.origin.replace(/^https?:\/\//, '') + '.json'), 'utf8').includes('127.0.0.1'));
  check('no third-party code was requested at page load — the language bridge is the owner\'s explicit choice and a default door leaves it out (L10)', out.requests.other.length === 0, JSON.stringify(out.requests.other));
  check('nothing reached the hub before the visitor acted (L10)', out.requests.hubBeforeTap === 0, 'hub requests before the tap: ' + out.requests.hubBeforeTap + ' — ' + out.requests.early.slice(0, 4).join(' | '));
  await shot('1-door');

  // ── 2 · ring a RESTING agent through the real chat drawer ──
  check('the chat opens', await openChat());
  await sleep(500);
  check('the greeting says it is a machine', (await agentBubbles(/AI agent — a machine/)) >= 1, 'greeting bubbles: ' + (await agentBubbles(/machine/)));
  await say(spec.question);
  check('the visitor\'s line is drawn once', !!(await waitFor(async () => (await visitorBubbles(re(spec.questionRe))) === 1, 5000)));
  const hold = await waitFor(async () => (await notes(/waking/i)) >= 1, 12000);
  check('the hold-note "waking" shows as a NOTE', !!hold);
  check('…and never as an agent bubble', (await agentBubbles(/waking/i)) === 0);
  const answered = await waitFor(async () => (await agentBubbles(re(spec.answerRe))) >= 1, 30000);
  check('the answer arrives from RESTORED memory, with no refresh', !!answered);
  await sleep(1500);                                                       // a second poll cycle: it must not repeat
  check('…exactly once', (await agentBubbles(re(spec.answerRe))) === 1, 'bubbles: ' + (await agentBubbles(re(spec.answerRe))));
  check('…and it carries the honest marker (L7)', (await agentBubbles(/a machine \(AI agent\), answering from restored memory/)) >= 1);
  check('the visitor\'s line is still drawn once (echo law)', (await visitorBubbles(re(spec.questionRe))) === 1);
  check('the typing dots are gone', (await page.locator('.osof-typing:not([hidden])').count()) === 0);
  await shot('2-answered');

  // ── 3 · reload in the MIDDLE of a conversation ──
  await say(spec.question2);
  await page.reload({ waitUntil: 'load' });
  await waitFor(async () => (await page.locator('#oso-frames[data-osof-ready]').count()) === 1, 15000);
  check('the chat opens again after the reload', await openChat());
  check('after a reload mid-conversation the answer is there, with no further refresh', !!(await waitFor(async () => (await agentBubbles(re(spec.answer2Re))) >= 1, 20000)));
  await sleep(1500);
  check('…and every line is drawn once (history is not doubled)', (await agentBubbles(re(spec.answerRe))) === 1 && (await agentBubbles(re(spec.answer2Re))) === 1 && (await visitorBubbles(re(spec.questionRe))) === 1 && (await visitorBubbles(re(spec.question2Re))) === 1,
    `a:${await agentBubbles(re(spec.answerRe))}/${await agentBubbles(re(spec.answer2Re))} v:${await visitorBubbles(re(spec.questionRe))}/${await visitorBubbles(re(spec.question2Re))}`);
  check('hold-notes of the earlier turn are not replayed as answers', (await agentBubbles(/waking/i)) === 0);

  // ── 4 · the tab is hidden while the answer lands, then shown (the wake law) ──
  await say(spec.question3);
  await waitFor(async () => (await visitorBubbles(re(spec.question3Re))) === 1, 5000);
  await page.evaluate(() => window.__setHidden(true));
  await sleep(2500);                                                       // the bell answers in milliseconds; the hidden tab does not have to see it yet
  await page.evaluate(() => { window.__setHidden(false); window.dispatchEvent(new Event('focus')); });
  check('an answer that landed while the tab was hidden shows when it is shown again', !!(await waitFor(async () => (await agentBubbles(re(spec.answer3Re))) >= 1, 10000)));
  await sleep(1000);
  check('…exactly once', (await agentBubbles(re(spec.answer3Re))) === 1);

  // ── 5 · the totem: a face of the door ──
  const faceBtn = await page.locator('.osof-totem [data-face], .osof-totem .osof-face, .osof-totem button').count();
  check('the totem shows the door\'s agent', faceBtn >= 1, 'no totem face found');
  await shot('3-after');

  if (spec.audit && mode === 'desktop') {
    const a = await auditPages({ url: doorUrl, pages: spec.auditPages, stubs: { 'lang.opensourceorchestra.org': () => ({ headers: { 'content-type': 'text/javascript' }, body: '/* stub */' }) }, settleMs: 2500 });
    check('NO COVERED TEXT, nothing moved, one ✕ — the frames\' own audit, desktop and 390 px, on every generated page with the chat and totem on it (L9)', a.ok, JSON.stringify(a.flagged.map((r) => ({ page: r.page, view: r.view, moved: r.moved, textHits: r.textHits, ctrlHits: r.ctrlHits, selfHits: r.selfHits, noFrame: r.noFrame, error: r.error }))).slice(0, 380));
    out.audit = { pages: spec.auditPages, views: a.results.map((r) => r.view), requests: [...new Set(a.requests)] };
  }
  check('no page error', out.errors.length === 0, out.errors.join(' | '));
  check('nothing left this machine (only the stubbed ʻŌlelo bridge was asked for)', out.leaks.length === 0, out.leaks.join(', '));
  await ctx.close();
  };
  for (const m of spec.modes) {
    mode = m;
    if (spec.restCommand) {                      // the owner's hand: put her to rest, so THIS visitor rings a resting agent (hold-note → wake) — unless the bell's own idle tick already did (the lock can take a while)
      const env = { ...process.env, OHANA_TODAY: '2026-11-28', NO_COLOR: '1' };
      const st = spawnSync(process.execPath, spec.statusCommand, { encoding: 'utf8', env });
      if (/\tactive\t/.test(st.stdout)) {
        const r = spawnSync(process.execPath, spec.restCommand, { encoding: 'utf8', env });
        if (r.status !== 0) throw new Error('could not put the agent to rest before the ' + m + ' pass: ' + (r.stderr || r.stdout || '').slice(0, 300));
      } else if (!/\tresting\t/.test(st.stdout)) throw new Error('the agent is neither active nor resting before the ' + m + ' pass: ' + st.stdout.slice(0, 200));
    }
    await runPass();
  }
} catch (e) {
  out.error = String((e && e.message) || e).slice(0, 400);
}
await finish(0);
