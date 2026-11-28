// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// The browser tests. ONE Chromium at a time across the whole container (BUILD-RULES): the suite runs as a child under
//   flock /tmp/ohana-pw.lock
// and every check it makes is reported here as its own test, with the real result. No Playwright / Chromium ⇒ the tests are
// SKIPPED and say so — unless OHANA_REQUIRE_BROWSER=1, which turns a missing browser into a failure.
// Waiting for the lock (other builders use the same browser slot) is NOT counted against the suite's own time limit.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const RUN = fileURLToPath(new URL('./browser/run.mjs', import.meta.url));
const LOCK = '/tmp/ohana-pw.lock';
const requireBrowser = process.env.OHANA_REQUIRE_BROWSER === '1';
const hasFlock = spawnSync('flock', ['--version'], { encoding: 'utf8' }).status === 0;
const RUN_LIMIT_MS = 6 * 60 * 1000; const LOCK_WAIT_MS = 45 * 60 * 1000;

function runSuite() {
  return new Promise((resolve) => {
    // `sh -c 'echo; exec node …'` under flock: the first line tells us the lock is ours, and only then does the suite's own clock start
    const argv = hasFlock ? ['flock', LOCK, 'sh', '-c', 'echo __LOCKED__; exec "$0" "$@"', process.execPath, RUN, '--quiet'] : [process.execPath, RUN, '--quiet'];
    if (!hasFlock) console.error('# warning: `flock` is not installed — running the browser suite without the container-wide lock');
    const child = spawn(argv[0], argv.slice(1), { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = ''; let err = ''; let runTimer = null; let timedOut = null;
    const lockTimer = setTimeout(() => { timedOut = `waited ${LOCK_WAIT_MS / 60000} minutes for the browser lock`; child.kill('SIGKILL'); }, LOCK_WAIT_MS);
    const started = () => { clearTimeout(lockTimer); if (!runTimer) runTimer = setTimeout(() => { timedOut = `the suite ran longer than ${RUN_LIMIT_MS / 60000} minutes`; child.kill('SIGKILL'); }, RUN_LIMIT_MS); };
    if (!hasFlock) started();
    child.stdout.on('data', (d) => { out += d; if (out.includes('__LOCKED__')) started(); });
    child.stderr.on('data', (d) => { err += d; });
    child.on('close', () => { clearTimeout(lockTimer); clearTimeout(runTimer); resolve({ out, err, timedOut }); });
  });
}

const r = await runSuite();
const m = /__PIT_BROWSER_REPORT__(.*?)__END__/s.exec(r.out || '');
let report = null; try { report = m ? JSON.parse(m[1]) : null; } catch { report = null; }
const missing = !report || (report.results.length === 1 && /playwright not found|Executable doesn't exist|browserType\.launch/.test(report.results[0].detail || ''));

if (r.timedOut) {
  test('browser suite finished in time', () => assert.fail(`${r.timedOut}\n${(r.err || '').slice(-800)}`));
} else if (missing && !requireBrowser) {
  test('browser suite', { skip: `no usable Playwright/Chromium here (${(r.err || '').split('\n')[0].slice(0, 120) || 'no report'}); set OHANA_REQUIRE_BROWSER=1 to make this a failure` }, () => {});
} else if (!report) {
  test('browser suite ran', () => assert.fail(`the browser suite produced no report\n${(r.err || '').slice(-1500)}`));
} else {
  for (const c of report.results) test(c.name, () => assert.ok(c.ok, c.detail));
  for (const s of report.skipped) test(s.name, { skip: s.why }, () => {});
  test(`browser suite totals: ${report.passed} passed, ${report.failed} failed, ${report.skipped.length} skipped (${Math.round(report.ms / 1000)} s)`, () => assert.equal(report.failed, 0));
}
