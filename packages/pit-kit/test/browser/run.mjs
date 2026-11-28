// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// The browser suite runner. ONE Chromium, one run at a time across the whole container: run it as
//   flock /tmp/ohana-pw.lock node test/browser/run.mjs [--only theater|radio|tv|frame]
// (test/browser.test.mjs does exactly that). Prints a JSON report between markers; exit 1 when a check failed.
import { loadPlaywright, results, skipped } from './lib.mjs';
import { build } from './env.mjs';
import { theaterSuite } from './suite-theater.mjs';
import { radioSuite } from './suite-radio.mjs';
import { tvSuite } from './suite-tv.mjs';
import { frameSuite } from './suite-frame.mjs';
import { cleanup } from '../helpers/tmp.mjs';

const only = process.argv.includes('--only') ? process.argv[process.argv.indexOf('--only') + 1] : null;
const t0 = Date.now();
let env, browser;
try {
  const { chromium } = await loadPlaywright();
  env = await build();
  browser = await chromium.launch({ args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  if (!only || only === 'theater') await theaterSuite(env, browser);
  if (!only || only === 'radio') await radioSuite(env, browser);
  if (!only || only === 'tv') await tvSuite(env, browser);
  if (!only || only === 'frame') await frameSuite(env, browser);
} catch (e) {
  results.push({ name: 'the browser suite itself', ok: false, ms: 0, detail: String(e && e.stack || e).slice(0, 1500) });
} finally {
  try { if (browser) await browser.close(); } catch { /* closing */ }
  try { if (env) await env.close(); } catch { /* closing */ }
  await cleanup();
}
const failed = results.filter((r) => !r.ok);
process.stdout.write(`\n__PIT_BROWSER_REPORT__${JSON.stringify({ passed: results.length - failed.length, failed: failed.length, skipped, ms: Date.now() - t0, results })}__END__\n`);
if (!process.argv.includes('--quiet')) for (const r of results) console.error(`${r.ok ? '✔' : '✖'} ${r.name} (${r.ms} ms)${r.ok ? '' : '\n    ' + r.detail.replace(/\n/g, '\n    ')}`);
process.exit(failed.length ? 1 : 0);
