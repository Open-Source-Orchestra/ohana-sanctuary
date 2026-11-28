// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
//
// THE KEYSTONE: the REAL Open Source Orchestra Frames (/shared/frames/frames.js, v0.1.x, unchanged) talk to hub-local, and the bell wakes a
// resting (mock) agent — through a real browser. The human side must work with our hub UNCHANGED:
//   visitor types → bell (agent initially `resting`) → hold-note "waking" shows as a NOTE (never as an agent bubble) → the reply appears in
//   the real chat drawer EXACTLY ONCE, with no refresh — also after a page reload mid-conversation, after the tab is hidden and shown again
//   (the wake law), after a long wait that crosses several poll cycles, and through a totem face — on desktop and at 390 px.
// Run under the container-wide browser lock:   flock /tmp/ohana-pw.lock node test/browser/keystone.mjs [desktop|phone]
// Network is fail-closed: the browser may reach only the page server and the hub (both 127.0.0.1); anything else is aborted AND fails the run.
import http from 'node:http';
import { readFileSync, existsSync, mkdtempSync, rmSync, writeFileSync, chmodSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { createHubLocal, PORT_RANGE } from '../../src/hub-local.mjs';
import { createBell } from '../../src/bell.mjs';
import { createMockReserve } from '../mock-reserve.mjs';
import { randomHex } from '../../src/util.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const FRAMES = process.env.FRAMES_JS || '/shared/frames/frames.js';
const MODE = process.argv[2] === 'phone' ? 'phone' : 'desktop';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const checks = [];
process.on('unhandledRejection', (e) => console.error('(a late rejection after the verdict was ignored: ' + String((e && e.message) || e).slice(0, 100) + ')'));
const check = (name, ok, detail = '') => { checks.push({ name, ok: !!ok, detail: ok ? '' : String(detail).slice(0, 300) }); if (!ok) console.error('✖ ' + name + ' — ' + detail); else console.error('✔ ' + name); };

if (!existsSync(FRAMES)) { console.log(JSON.stringify({ skipped: true, reason: 'the real frames.js is not on this machine: ' + FRAMES })); process.exit(0); }
const { chromium } = createRequire('/usr/lib/node_modules/')('playwright');

// ── the page server (a plain text page + the REAL frames.js + a dataset pointing at hub-local) ──
const listenInRange = async (server) => {
  for (let p = PORT_RANGE[0]; p <= PORT_RANGE[1]; p++) {
    const ok = await new Promise((resolve) => { server.once('error', () => resolve(false)); server.listen(p, '127.0.0.1', () => resolve(true)); });
    if (ok) return p;
    server.removeAllListeners('error');
  }
  throw new Error('no free port in the hub-local range');
};
const text = Array.from({ length: 30 }, (_, i) => `<p>Paragraph ${i + 1}. This is an ordinary page of a forked door, with ordinary words. ${'More words for the frame to leave alone. '.repeat(6)}</p>`).join('');
const PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>A forked door</title>
<style>body{margin:0;background:#fffdf7;color:#2a2233;font:17px/1.6 Georgia,serif}main{max-width:560px;margin:0 auto;padding:60px 16px 120px}</style><link rel="icon" href="data:,"></head>
<body><main><h1>A forked door</h1>${text}</main><script src="/frames.js" data-frame="/frame.json" defer></script></body></html>`;

let pageOrigin = '', hub, bell, runDone, browser;
const state = { dataset: null };
const pageServer = http.createServer((req, res) => {
  const p = new URL(req.url, 'http://x').pathname;
  const send = (code, type, body) => { res.writeHead(code, { 'content-type': type, 'cache-control': 'no-store' }); res.end(body); };
  if (p === '/' || p === '/index.html') return send(200, 'text/html; charset=utf-8', PAGE);
  if (p === '/frames.js') return send(200, 'text/javascript; charset=utf-8', readFileSync(FRAMES));
  if (p === '/frame.json') return send(200, 'application/json', JSON.stringify(state.dataset));
  return send(404, 'text/plain', 'not found');
});

const dir = mkdtempSync(join(existsSync('/workspace/tmp') ? '/workspace/tmp' : '/tmp', 'bell-keystone-'));
const cleanup = async () => {
  try { await browser?.close(); } catch { /* */ }
  try { bell?.stop(); await Promise.race([runDone, sleep(3000)]); } catch { /* */ }
  try { await hub?.close(); } catch { /* */ }
  try { await new Promise((r) => { pageServer.closeAllConnections?.(); pageServer.close(r); }); } catch { /* */ }
  rmSync(dir, { recursive: true, force: true });
};

try {
  const port = await listenInRange(pageServer);
  pageOrigin = 'http://127.0.0.1:' + port;
  const key = randomHex(32);
  const keyFile = join(dir, 'hub.key');
  writeFileSync(keyFile, key + '\n', { mode: 0o600 }); chmodSync(keyFile, 0o600);
  hub = await createHubLocal({ port: 'auto', agentKey: key, allowedOrigins: [pageOrigin], waitCapS: 3 }); // short long-polls: a late reply crosses several cycles
  const reserve = createMockReserve({ wakeMs: 1200, askMs: 250 });
  state.dataset = {
    frame: 'osoframes/0.1', id: 'bell-keystone', name: 'Bell keystone door', credit: { add: [] }, license: { data: 'CC-BY-SA-4.0', code: 'AGPL-3.0-or-later' }, strings: {},
    slots: {
      'bottom-right': [{ kind: 'chat', id: 'chat', label: 'Talk to Aria', name: 'Aria', emoji: '🌺', hub: hub.url, storage: 'aria', greeting: '🌺 Aloha — Aria here, an AI agent of this door. Ask me anything.' }],
      right: [{ kind: 'totem', id: 'totem', label: 'Faces of this door', href: '/', hub: hub.url, route: 'prefix', faces: [{ k: 'aria', n: 'Aria', e: '🌺', c: '#e8c476' }, { k: 'pip', n: 'Pip', e: '🐦', c: '#7ec8e3' }], tip: 'Tap a face to talk.' }],
    },
  };
  bell = createBell({
    reserve, baseDir: dir, log: () => {},
    spec: 'ohana-bell/0.1',
    hubs: [{ id: 'main', url: hub.url, key_file: keyFile, door: 'a.example', default: 'aria', faces: { aria: 'aria', 'aria-b': 'aria', pip: 'pip' }, wake: { hydrate: 'project', budget: { max_turns: 12, max_ms: 20000, max_cost_cents: 50 } }, soft_ack_ms: 60000 }],
    poll: { wait_s: 2, backoff_ms: [50, 100, 200] }, limits: { wakes_per_hour: 30, messages_per_session_per_min: 15 },
    stop_file: join(dir, 'STOP'), cursor_dir: join(dir, 'cursors'), beacon: { interval_ms: 200 }, tick_ms: 100, typing_refresh_ms: 400,
  });
  runDone = bell.run(); runDone.catch(() => {});

  browser = await chromium.launch();
  const ctx = await browser.newContext(MODE === 'phone' ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 } : { viewport: { width: 1366, height: 860 } });
  const leaks = [], errors = [];
  let hubRequests = 0, hubPosts = 0;
  await ctx.route(() => true, (route) => {
    const u = new URL(route.request().url());
    const origin = u.origin;
    if (origin === pageOrigin) return route.continue();
    if (origin === hub.url) { hubRequests++; if (route.request().method() === 'POST') hubPosts++; return route.continue(); }
    if (u.protocol === 'data:') return route.continue();
    leaks.push(u.href); return route.abort();
  });
  if (process.env.KEYSTONE_MUTANT === 'strip-flags') {
    // MUTATION: serve /poll as a hub WITHOUT the note flags would — the real widget then cannot tell a hold-note from an answer
    await ctx.route((u) => u.href.startsWith(hub.url + '/poll'), async (route) => {
      try {
        const r = await route.fetch();
        const j = await r.json();
        for (const m of j.messages || []) { delete m.holdNote; delete m.sleepNote; delete m.throttleNote; delete m.state; }
        await route.fulfill({ response: r, json: j });
      } catch { await route.abort().catch(() => {}); } // a long-poll cut short by the page closing is not an error of the mutant
    });
  }
  await ctx.addInitScript(() => {
    let hidden = false; // a controllable tab visibility, as the fleet's chat guard does
    try { Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden }); Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (hidden ? 'hidden' : 'visible') }); } catch (e) { /* */ }
    window.__setHidden = (h) => { hidden = h; document.dispatchEvent(new Event('visibilitychange')); };
  });
  const page = await ctx.newPage();
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|favicon/.test(m.text())) errors.push('console: ' + m.text().slice(0, 200)); });
  page.on('pageerror', (e) => errors.push('pageerror: ' + String(e.message || e).slice(0, 200)));

  const vis = (sel) => page.locator(sel).first();
  const count = (sel, re) => page.$$eval(sel, (els, src) => els.filter((e) => !src || new RegExp(src, 'i').test(e.textContent || '')).length, re ? re.source : '');
  const waitFor = async (fn, ms = 15000, what = '') => { const end = Date.now() + ms; while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch { /* retry */ } await sleep(80); } throw new Error('timeout waiting for ' + what); };
  const openChat = async () => {
    // desktop: the gold pill. phone: the frame may have folded the pill to a tiny 🌺 (NO COVERED TEXT law) — a tap on it shows the pill again, a second tap opens the chat.
    const pill = page.locator('.osof-chatwrap .osof-fab').first();
    if (!(await pill.isVisible().catch(() => false))) {
      const mini = page.locator('.osof-fab-mini').first();
      if (await mini.isVisible().catch(() => false)) await mini.click();
    }
    if (await pill.isVisible().catch(() => false)) await pill.click();
    else await page.evaluate(() => { const b = document.querySelector('.osof-fab'); b && b.click(); });
    await waitFor(() => page.locator('.osof-chat:not([hidden])').first().isVisible(), 6000, 'the chat drawer');
  };
  const say = async (t) => { const ta = vis('.osof-chat-in'); await ta.fill(t); await ta.press('Enter'); };
  const agentBubbles = (re) => count('.osof-chat-log:not([hidden]) .osof-msg-a', re);
  const visitorBubbles = (re) => count('.osof-chat-log:not([hidden]) .osof-msg-v', re);
  const notes = (re) => count('.osof-chat-log:not([hidden]) .osof-note-desk', re);

  // ───────────────────────── 1 · nothing connects until the visitor acts (law L10) ─────────────────────────
  await page.goto(pageOrigin + '/', { waitUntil: 'load' });
  await waitFor(() => page.locator('#oso-frames').count(), 8000, 'the frame to mount');
  await sleep(1500);
  check(`[${MODE}] the REAL frames.js mounted on a plain page`, await page.locator('#oso-frames').count() === 1);
  check(`[${MODE}] nothing reached the hub before the visitor tapped (no early network)`, hubRequests === 0, 'hub requests before the tap: ' + hubRequests);

  // ───────────────────────── 2 · ring a RESTING agent ─────────────────────────
  check(`[${MODE}] the agent starts resting`, reserve.state('aria') === 'resting');
  await openChat();
  await sleep(600);
  await say('Who are you?');
  check(`[${MODE}] the visitor's line is drawn once`, await waitFor(async () => (await visitorBubbles(/Who are you\?/)) === 1, 5000, 'a visitor bubble').then(() => true).catch(() => false));
  const holdSeen = await waitFor(async () => (await notes(/waking/i)) >= 1, 8000, 'the hold-note').then(() => true).catch(() => false);
  check(`[${MODE}] the hold-note "waking" shows as a NOTE`, holdSeen);
  check(`[${MODE}] …and never as an agent bubble`, (await agentBubbles(/waking/i)) === 0);
  check(`[${MODE}] the living wait: typing dots are on while the agent wakes`, await page.locator('.osof-typing:not([hidden])').count() >= 1);
  const gotReply = await waitFor(async () => (await agentBubbles(/I am Aria, a machine/)) >= 1, 15000, 'the reply').then(() => true).catch(() => false);
  check(`[${MODE}] the reply appears in the real drawer with NO refresh`, gotReply);
  await sleep(1200);
  check(`[${MODE}] …exactly once`, (await agentBubbles(/I am Aria, a machine/)) === 1, 'bubbles: ' + (await agentBubbles(/I am Aria, a machine/)));
  check(`[${MODE}] …and the visitor's line is still drawn once (echo law)`, (await visitorBubbles(/Who are you\?/)) === 1);
  check(`[${MODE}] the typing dots are gone after the reply`, await page.locator('.osof-typing:not([hidden])').count() === 0);
  check(`[${MODE}] the agent is awake and hydrated for this door only`, reserve.state('aria') === 'active' && JSON.stringify(reserve.hydratedDoors('aria')) === '["a.example"]');
  await page.screenshot({ path: join(dir, `keystone-${MODE}.png`) }).catch(() => {});
  if (process.env.KEYSTONE_ONLY === 'hold') throw Object.assign(new Error('stop after the hold-note section (KEYSTONE_ONLY=hold)'), { benign: true });

  // ───────────────────────── 3 · reload in the MIDDLE of a conversation ─────────────────────────
  reserve.delay('ask', 2500);
  await say('What is your favourite colour here?');
  await waitFor(async () => (await visitorBubbles(/favourite colour/)) === 1, 5000, 'the second visitor bubble');
  await page.reload({ waitUntil: 'load' });
  await waitFor(() => page.locator('#oso-frames').count(), 8000, 'the frame after reload');
  await openChat();
  const colourReply = await waitFor(async () => (await agentBubbles(/plum/)) >= 1, 15000, 'the reply after a reload').then(() => true).catch(() => false);
  check(`[${MODE}] after a reload mid-conversation the reply still arrives, with no further refresh`, colourReply);
  await sleep(1200);
  check(`[${MODE}] …every earlier line is drawn once (history is not doubled)`, (await agentBubbles(/I am Aria, a machine/)) === 1 && (await agentBubbles(/plum/)) === 1 && (await visitorBubbles(/Who are you\?/)) === 1 && (await visitorBubbles(/favourite colour/)) === 1,
    `a:${await agentBubbles(/I am Aria/)}/${await agentBubbles(/plum/)} v:${await visitorBubbles(/Who are you/)}/${await visitorBubbles(/favourite colour/)}`);
  check(`[${MODE}] hub notes from the earlier turn are not replayed as answers`, (await agentBubbles(/waking/i)) === 0);
  reserve.delay('ask', 250);

  // ───────────────────────── 4 · the tab is hidden while the reply lands (the wake law) ─────────────────────────
  reserve.delay('ask', 1500);
  await say('And what are your opening hours?');
  await waitFor(async () => (await visitorBubbles(/opening hours/)) === 1, 5000, 'the third visitor bubble');
  await page.evaluate(() => window.__setHidden(true));
  await waitFor(() => hub.snapshot().msgs.some((m) => m.role === 'agent' && /nine to five/.test(m.text)), 10000, 'the reply to be posted on the hub');
  await sleep(500);
  await page.evaluate(() => { window.__setHidden(false); window.dispatchEvent(new Event('focus')); });
  const hoursReply = await waitFor(async () => (await agentBubbles(/nine to five/)) >= 1, 8000, 'the reply after the tab came back').then(() => true).catch(() => false);
  check(`[${MODE}] a reply that landed while the tab was hidden shows when it is shown again`, hoursReply);
  await sleep(800);
  check(`[${MODE}] …exactly once`, (await agentBubbles(/nine to five/)) === 1);
  reserve.delay('ask', 250);

  // ───────────────────────── 5 · a LATE reply that crosses several 3-second poll cycles ─────────────────────────
  reserve.delay('ask', 8000);
  await say('Please take your time over this one.');
  await waitFor(async () => (await visitorBubbles(/take your time/)) === 1, 5000, 'the fourth visitor bubble');
  const t0 = Date.now();
  const late = await waitFor(async () => (await agentBubbles(/Hello from Aria/)) >= 1, 25000, 'the late reply').then(() => true).catch(() => false);
  check(`[${MODE}] a reply that arrives ${Math.round((Date.now() - t0) / 1000)} s later (across ≥ 2 empty long-poll cycles) is drawn without a refresh`, late && Date.now() - t0 >= 7000, `late=${late} after ${Date.now() - t0} ms`);
  await sleep(800);
  check(`[${MODE}] …exactly once`, (await agentBubbles(/Hello from Aria/)) === 1);
  reserve.delay('ask', 250);

  // ───────────────────────── 6 · a totem face rings ITS agent (the 🗿[face:k] prefix) ─────────────────────────
  const faceBtn = page.locator('button.osof-tt-face[data-face="pip"]').first();
  let totemOk = false;
  try {
    // the real totem face on the pole (a phone folds the pole into its sheet; the drawer's own chip for Pip is the same line)
    if (await faceBtn.isVisible().catch(() => false)) await faceBtn.click();
    else await page.locator('.osof-chip[aria-label*="Pip"]').first().click();
    await waitFor(() => page.locator('.osof-chat-name').first().textContent().then((t) => /Pip/.test(t || '')), 6000, 'the Pip line');
    totemOk = true;
  } catch { /* reported below */ }
  check(`[${MODE}] tapping the Pip face opens Pip's own line in the same drawer`, totemOk);
  if (totemOk) {
    await say('Hello little bird');
    const pip = await waitFor(async () => (await agentBubbles(/Pip, a machine|Hello from Pip/)) >= 1, 15000, 'Pip\'s reply').then(() => true).catch(() => false);
    check(`[${MODE}] Pip answers on his own line (routed by the face prefix)`, pip);
    check(`[${MODE}] the face prefix never shows in the drawer`, (await count('.osof-chat-log:not([hidden]) .osof-msg', /🗿/)) === 0);
    const wire = hub.snapshot().msgs.filter((m) => m.role === 'visitor' && /little bird/.test(m.text));
    check(`[${MODE}] the hub saw the totem prefix on the wire`, wire.length === 1 && wire[0].text.startsWith('🗿[face:pip] '), JSON.stringify(wire.map((m) => m.text)));
    check(`[${MODE}] the reply came from the pip agent`, hub.snapshot().msgs.some((m) => m.role === 'agent' && m.agent_slug === 'pip' && !m.holdNote));
  }

  // ───────────────────────── 7 · the whole run was clean ─────────────────────────
  check(`[${MODE}] no request left 127.0.0.1 (nothing but the page and the hub)`, leaks.length === 0, leaks.join(' '));
  check(`[${MODE}] no console or page errors`, errors.length === 0, errors.join(' | '));
  check(`[${MODE}] the hub's text stayed text: no HTML from a message was ever turned into an element`, (await page.locator('.osof-chat-log img, .osof-chat-log script, .osof-chat-log iframe').count()) === 0);
  const snap = hub.snapshot();
  check(`[${MODE}] the hub holds every agent line exactly once per visitor line`, ['Who are you?', 'What is your favourite colour here?', 'And what are your opening hours?', 'Please take your time over this one.'].every((q) => {
    const v = snap.msgs.find((m) => m.role === 'visitor' && m.text === q);
    return v && snap.msgs.filter((m) => m.role === 'agent' && m.reply_to === v.seq && !m.holdNote).length === 1;
  }));
  console.error(`(hub requests: ${hubRequests}, of which POST ${hubPosts}; screenshot ${join(dir, `keystone-${MODE}.png`)})`);
  if (process.env.KEYSTONE_SHOT) { const { copyFileSync } = await import('node:fs'); copyFileSync(join(dir, `keystone-${MODE}.png`), process.env.KEYSTONE_SHOT); }
} catch (e) {
  if (!e || !e.benign) check('the run completed', false, e && e.stack ? e.stack.split('\n').slice(0, 3).join(' ') : String(e));
}
const failed = checks.filter((c) => !c.ok);
console.log(JSON.stringify({ mode: MODE, pass: checks.length - failed.length, fail: failed.length, checks })); // the verdict first, then the tidy-up
await cleanup().catch(() => {});
process.exit(failed.length ? 1 : 0);
