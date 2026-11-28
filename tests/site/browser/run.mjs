// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// The browser half of the site's tests — Playwright Chromium, headless, ONE launch, loopback only (ports 18440–18449). Run through
// tests/site/browser.test.mjs under `flock /tmp/ohana-pw.lock` (one browser at a time across the whole container).
// Every scenario runs in a fresh context with a RECORDER: zero external requests, zero console errors, GET only, no 404 — asserted for ALL of them.
// Prints one line `OSK-RESULTS:<json>` with [{name, ok, detail, ms}].
// env: OSK_ONLY=<regex> run only matching scenarios · OSK_QA_WRITE=1 write the QA screenshots into site/qa/ · OSK_MUTANT=<json> serve a weakened copy of a site file
import { mkdirSync, readFileSync, writeFileSync, cpSync, rmSync, mkdtempSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer, HOSTED_HEADERS } from '../../../tools/lib/static-server.mjs';
import { loadPlaywright, findAxe, openPage } from './lib.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..', '..', '..');
const SITE_REAL = join(REPO, 'site');
const only = process.env.OSK_ONLY ? new RegExp(process.env.OSK_ONLY, 'i') : null;
const results = [];
const record = (name, ok, detail, ms) => results.push({ name, ok: !!ok, detail: ok ? undefined : detail, ms });

// Mutation mode: serve a COPY of site/ with weakened rules (OSK_MUTANT = one {file, patches} or an array of them; each rule in a different file), so the wrapper
// test can prove that the scenario guarding each rule goes red — all in ONE browser launch.
let SITE = SITE_REAL;
let tmpCopy = null;
if (process.env.OSK_MUTANT) {
  const list = [].concat(JSON.parse(process.env.OSK_MUTANT));
  tmpCopy = mkdtempSync(join(process.env.TMPDIR || '/workspace/tmp', 'osk-mutant-'));
  cpSync(SITE_REAL, tmpCopy, { recursive: true, filter: (s) => !/\/site\/qa(\/|$)/.test(s) });
  for (const { file, patches } of list) {
    let src = readFileSync(join(tmpCopy, file), 'utf8');
    for (const [search, replace] of patches) {
      const n = src.split(search).length - 1;
      if (n !== 1) { console.log('OSK-MUTANT-ERROR:patch matched ' + n + ' times in ' + file + ': ' + search.slice(0, 80)); rmSync(tmpCopy, { recursive: true, force: true }); process.exit(0); }
      src = src.replace(search, () => replace);
    }
    writeFileSync(join(tmpCopy, file), src);
  }
  SITE = tmpCopy;
}

// the local server speaks like the real host (taur.link): nosniff, a frame-ancestors policy that forbids framing OUR OWN pages, COOP, no referrer
const srv = await startServer(SITE, { port: 18440, headers: HOSTED_HEADERS });
const { chromium } = loadPlaywright();
const axePath = findAxe();
const QA_DIR = process.env.OSK_QA_WRITE === '1' ? join(SITE_REAL, 'qa') : mkdtempSync(join(process.env.TMPDIR || '/workspace/tmp', 'osk-qa-'));
mkdirSync(QA_DIR, { recursive: true });

const assert = (cond, msg) => { if (!cond) throw new Error(msg); };
let browser = await chromium.launch();
// a global watchdog: whatever happens, the run ends and says so (a hung browser must never hold the shared lock for ever)
const WATCHDOG_MS = Number(process.env.OSK_TIMEOUT_MS || 20 * 60 * 1000);
setTimeout(() => { record('RUN WATCHDOG: the browser run exceeded its time limit', false, `no result after ${WATCHDOG_MS / 1000}s`, WATCHDOG_MS); console.log('OSK-RESULTS:' + JSON.stringify(results)); process.exit(3); }, WATCHDOG_MS).unref();

/** one scenario: fresh context + recorder; `fn({page, rec, check, ctx})`; the traffic/console invariants are asserted afterwards, always */
async function scenario(name, opts, fn) {
  if (typeof opts === 'function') { fn = opts; opts = {}; }
  if (only && !only.test(name)) return;
  const t0 = Date.now();
  let pg = null;
  try {
    pg = await openPage(browser, srv.url, opts);
    // a scenario can never hang the whole run: its own watchdog (default 150 s; the screenshot tour asks for more)
    let timer;
    const dog = new Promise((_, no) => { timer = setTimeout(() => no(new Error(`scenario timed out after ${(opts.timeout || 150000) / 1000}s`)), opts.timeout || 150000); });
    let r;
    try { r = await Promise.race([fn(pg), dog]); } finally { clearTimeout(timer); }
    if (r !== 'skip-invariants') pg.check(`${name}: `, { errors: !!opts.allowErrors });
    record(name, true, undefined, Date.now() - t0);
  } catch (e) {
    const msg = String((e && e.message) || e).split('\n').slice(0, 5).join(' ⏎ ').slice(0, 900);
    record(name, false, msg + (pg && pg.rec.errors.length ? ` | page errors: ${pg.rec.errors.slice(0, 2).join(' ; ').slice(0, 300)}` : ''), Date.now() - t0);
  } finally {
    if (pg) await pg.close().catch(() => {});
  }
}

const S = { browser, origin: srv.url, scenario, assert, axePath, QA_DIR, REPO, SITE, only, record, chromium };
const modules = ['s-page', 's-wizard', 's-capsule', 's-sim', 's-rail', 's-axe', 's-shots'];
for (const m of modules) {
  try { await (await import(`./${m}.mjs`)).run(S); } catch (e) { record(`SUITE ${m} crashed`, false, String((e && e.stack) || e).slice(0, 900), 0); }
}
await Promise.race([browser.close(), new Promise((r) => setTimeout(r, 20000))]);

// the frames audit (its own browser — so only after ours is closed): desktop + phone, no covered text, nothing moved, one ✕
try { await (await import('./s-audit.mjs')).run(S); } catch (e) { record('SUITE s-audit crashed', false, String((e && e.stack) || e).slice(0, 900), 0); }

await Promise.race([srv.close(), new Promise((r) => setTimeout(r, 5000))]);
if (tmpCopy) rmSync(tmpCopy, { recursive: true, force: true });
if (process.env.OSK_QA_WRITE !== '1') rmSync(QA_DIR, { recursive: true, force: true });
console.log('OSK-RESULTS:' + JSON.stringify(results));
process.exit(0);
