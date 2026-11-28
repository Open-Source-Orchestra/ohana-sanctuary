// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// The browser half of the `ohana dev` test (run by test/dev-browser.test.mjs under `flock /tmp/ohana-pw.lock`, one browser at a time per container).
// usage: node test/browser/dev.mjs <project-dir> <tmp-dir>   → one JSON document on stdout
//   1 · `ohana dev --no-visitor` is started as a CHILD PROCESS (the real bin); the real frame (vendored, v0.1.x) is loaded from the preview on 127.0.0.1:18410–18419
//   2 · the stay-in-place audit (copied from the frames' own probes: no covered text, no overlap, nothing moved) runs desktop + 390 px WITH the chat and the totem on the page
//   3 · a visitor types in the REAL chat drawer: hold-note as a NOTE → the answer from the restored agent, exactly once, saying it is a machine
//   4 · Ctrl-C (SIGTERM) → exit 0, nothing of the throwaway Reserve left behind
// Network is fail-closed: the browser may reach only 127.0.0.1 (the preview and the hub); the ʻŌlelo bridge is a stub; every other host is aborted and counted.
import { spawn } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { auditPages, loadPlaywright } from '../../src/audit/frame-audit.mjs';

const PKG = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const [projectDir, tmpDir] = process.argv.slice(2);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const out = { checks: [] };
const langStub = () => ({ headers: { 'content-type': 'text/javascript' }, body: '/* stub */' });

const child = spawn(process.execPath, [join(PKG, 'bin/ohana.mjs'), 'dev', '--no-visitor', '--json', '-C', projectDir], { env: { ...process.env, TMPDIR: tmpDir, OHANA_TODAY: '2026-11-28' }, stdio: ['ignore', 'pipe', 'pipe'] });
let buf = ''; let errBuf = ''; let up = null; let ready = false;
child.stdout.on('data', (d) => { buf += d; for (const l of buf.split('\n')) { try { const j = JSON.parse(l); if (j.event === 'up') up = j; if (j.event === 'ready') ready = true; } catch (e) { /* partial line */ } } });
child.stderr.on('data', (d) => { errBuf += d; });
const exited = new Promise((res) => child.on('exit', (code, sig) => res({ code, sig })));

try {
  const end = Date.now() + 60000;
  while (!ready && Date.now() < end) { await sleep(100); if (child.exitCode !== null) break; }
  if (!ready) throw new Error('ohana dev did not come up: ' + errBuf.slice(-400) + buf.slice(-400));
  out.door = up.door; out.hub = up.hub;

  // ── 2 · the audit, with the chat and the totem on the page ──
  const audit = await auditPages({ url: up.door, pages: ['index.html', 'about.html', ...(process.env.OHANA_DEV_ROOMS === '1' ? ['theater/index.html'] : [])], stubs: { 'lang.opensourceorchestra.org': langStub }, settleMs: 2500, extraChecks: async (page) => page.evaluate(() => {
    const d = window.OSOFrames && window.OSOFrames.data;
    return { kinds: d ? Object.values(d.slots).flat().map((i) => i.kind) : [], chatHub: d ? (Object.values(d.slots).flat().find((i) => i.kind === 'chat') || {}).hub : null, totemHub: d ? (Object.values(d.slots).flat().find((i) => i.kind === 'totem') || {}).hub : null, overlay: !!window.__framesOverlay };
  }) });
  out.audit = { ok: audit.ok, flagged: audit.flagged.map((r) => ({ page: r.page, view: r.view, moved: r.moved, textHits: r.textHits, ctrlHits: r.ctrlHits, selfHits: r.selfHits, sideLeaks: r.sideLeaks, noFrame: r.noFrame, error: r.error })), views: audit.results.map((r) => ({ page: r.page, view: r.view, ready: r.ready, items: r.items, extra: r.extra, ver: r.ver, csp: r.csp, cspConsole: r.cspConsole })), requests: [...new Set(audit.requests)] };

  // ── 3 · a visitor talks to the agent through the real chat drawer ──
  const { chromium } = await loadPlaywright();
  const browser = await chromium.launch();
  try {
    const ctx = await browser.newContext({ viewport: { width: 1366, height: 860 } });
    const leaks = [];
    await ctx.route('**/*', (route) => {
      const u = new URL(route.request().url());
      if (u.hostname === '127.0.0.1') return route.continue();
      if (u.host === 'lang.opensourceorchestra.org') return route.fulfill({ status: 200, headers: { 'content-type': 'text/javascript', 'access-control-allow-origin': '*' }, body: '/* stub */' });
      leaks.push(u.host); return route.abort();
    });
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e).slice(0, 160)));
    await page.goto(up.door, { waitUntil: 'load' });
    await page.waitForSelector('#oso-frames[data-osof-ready]', { state: 'attached', timeout: 15000 });
    await page.waitForTimeout(1500);
    const pill = page.locator('.osof-chatwrap .osof-fab').first();
    if (!(await pill.isVisible().catch(() => false))) { const mini = page.locator('.osof-fab-mini').first(); if (await mini.isVisible().catch(() => false)) await mini.click(); }
    await pill.click();
    await page.waitForSelector('.osof-chat:not([hidden])', { timeout: 6000 });
    const ta = page.locator('.osof-chat-in').first();
    await ta.fill('Hello — who are you, and are you a person or a machine?');
    await ta.press('Enter');
    const count = (sel, re) => page.$$eval(sel, (els, src) => els.filter((e) => !src || new RegExp(src, 'i').test(e.textContent || '')).length, re ? re.source : '');
    const wait = async (fn, ms) => { const e = Date.now() + ms; while (Date.now() < e) { try { const v = await fn(); if (v) return v; } catch (e2) { /* retry */ } await sleep(100); } return false; };
    const note = await wait(() => count('.osof-chat-log:not([hidden]) .osof-note-desk', /waking/i), 12000);
    // the greeting bubble also says "a machine": the ANSWER is the bubble that carries the Reserve's honest marker
    const answered = await wait(async () => (await count('.osof-chat-log:not([hidden]) .osof-msg-a', /answering from restored memory/i)) >= 1, 30000);
    await page.waitForTimeout(1500);   // a second poll cycle: the answer must not repeat
    out.chat = {
      holdNoteAsNote: !!note,
      answerBubbles: await count('.osof-chat-log:not([hidden]) .osof-msg-a', /answering from restored memory/i),
      greetingBubbles: await count('.osof-chat-log:not([hidden]) .osof-msg-a', /Hello! I am Aria, an AI agent — a machine/i),
      holdNoteAsAnswer: await count('.osof-chat-log:not([hidden]) .osof-msg-a', /waking/i),
      visitorBubbles: await count('.osof-chat-log:not([hidden]) .osof-msg-v', /who are you/i),
      answered: !!answered, errors, leaks: [...new Set(leaks)],
    };
    await ctx.close();
  } finally { await browser.close(); }
} catch (e) {
  out.error = String((e && e.message) || e).slice(0, 500);
} finally {
  child.kill('SIGTERM');
  const r = await Promise.race([exited, sleep(15000).then(() => ({ code: 'hung' }))]);
  if (r.code === 'hung') child.kill('SIGKILL');
  out.exit = r;
  try { out.tmpLeft = readdirSync(tmpDir); } catch (e) { out.tmpLeft = null; }
  out.stderrTail = errBuf.slice(-300);
}
process.stdout.write(JSON.stringify(out));
