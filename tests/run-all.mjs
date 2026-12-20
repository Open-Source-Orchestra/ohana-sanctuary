// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// Root test runner — `npm test`. One row per package (packages/*/test/*.test.mjs, plus a pytest row for each Python package: capsule-py, steward-permissions, even-gift) and one row per cross-package group:
//   laws    tests/laws/*.test.mjs      the laws of docs/LAWS.md (the hardening contracts included), one file each
//   e2e     tests/e2e/*.test.mjs       the keystone story with the real bins, the quickstart, the demo, the unseeded door
//   site    tests/site/*.test.mjs      the preview site, the wizard, the simulator, capsule-web
// usage:  node tests/run-all.mjs [group …] [--no-browser]        groups: package folder names, `laws`, `e2e`, `site` (default: all)
//   --no-browser  (or OHANA_NO_BROWSER=1) leaves out every test file that needs a browser — declared in the output, never silent: package files that mention Playwright, the container-wide
//                 browser lock or a Chromium are not run, and tests/e2e + tests/laws skip their own browser parts (they read OHANA_NO_BROWSER); tests/site gets OSK_SKIP_BROWSER, gift-rail OGR_SKIP_BROWSER.
// The slow cross-package groups (they wait for the shared browser lock, for an idle window, for ports) start FIRST and run beside the packages; the table at the end has every row and the total.
// Prerequisites for the Python rows (capsule-py, steward-permissions, even-gift, hcs-anchor's verify/ and laws L3/L4/L22): Python >= 3.10 with
//   python3 -m pip install cryptography pytest
// The runner probes `python3 -c "import cryptography, pytest"` first and prints ONE clear line when it fails, so those reds are never silent or mistaken for bugs.
// Exit code 0 only if every row passed.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
const noBrowser = argv.includes('--no-browser') || process.env.OHANA_NO_BROWSER === '1';
const only = argv.filter((a) => !a.startsWith('-'));
const want = (name) => only.length === 0 || only.includes(name);
const T0 = Date.now();
const env = { ...process.env, NODE_NO_WARNINGS: '1', ...(noBrowser ? { OHANA_NO_BROWSER: '1', OSK_SKIP_BROWSER: '1', OGR_SKIP_BROWSER: '1' } : {}) };
const BROWSERY = /ohana-pw\.lock|playwright|chromium|loadPlaywright/i;
// the Python packages: each gets a pytest row (`python3 -I -m pytest -q tests`, offline), beside any Node tests it has
const PYTEST = new Set(['capsule-py', 'steward-permissions', 'even-gift']);

const rows = [];
const skippedBrowserFiles = [];
// the Python prerequisite probe (declared in the header): one line, never silent
{
  const probe = spawnSync('python3', ['-I', '-c', 'import cryptography, pytest'], { encoding: 'utf8' });
  if (probe.status !== 0) process.stderr.write('\n⚠  Python prerequisites missing: `python3 -I -c "import cryptography, pytest"` failed. Install them with `python3 -m pip install cryptography pytest`;'
    + ' until then the pytest rows (capsule-py, steward-permissions, even-gift, hcs-anchor) and the laws that drive the Python CLI (L3, L4, L22) will be red for that reason, not for a bug.\n\n');
}
const count = (out, re) => { const m = re.exec(out); return m ? Number(m[1]) : null; };
function summarize(label, r, ms) {
  const out = (r.stdout || '') + (r.stderr || '');
  const pass = count(out, /^# pass (\d+)/m) ?? count(out, /(\d+) passed/);
  const fail = count(out, /^# fail (\d+)/m) ?? count(out, /(\d+) failed/) ?? 0;
  const skipped = count(out, /^# skipped (\d+)/m) ?? count(out, /(\d+) skipped/) ?? 0;
  rows.push({ label, status: r.status === 0 ? 'ok' : 'FAIL', pass, fail, skipped, ms });
  if (r.status !== 0) {
    // name every red test, however deep the TAP nesting — the tail alone can miss the `not ok` lines of a long group (PAʻA review THIRDS-8, 20 Dec 2026)
    const reds = out.split('\n').filter((l) => /^\s*not ok\b/.test(l));
    if (reds.length) process.stderr.write(`\n--- ${label}: ${reds.length} red line(s) ---\n${reds.join('\n')}\n`);
    process.stderr.write(`\n--- ${label} output (tail) ---\n${out.split('\n').slice(-70).join('\n')}\n`);
  }
}
const runSync = (label, cmd, args, cwd) => {
  const t0 = Date.now();
  const r = spawnSync(cmd, args, { cwd, encoding: 'utf8', env, maxBuffer: 256 * 1024 * 1024 });
  summarize(label, r, Date.now() - t0);
};
const runAsync = (label, cmd, args, cwd) => new Promise((done) => {
  const t0 = Date.now();
  const child = spawn(cmd, args, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let stdout = ''; let stderr = '';
  child.stdout.on('data', (d) => { stdout += d; });
  child.stderr.on('data', (d) => { stderr += d; });
  child.on('close', (code) => { summarize(label, { status: code, stdout, stderr }, Date.now() - t0); done(); });
});

const testFiles = (dir, { recurse = false } = {}) => {
  if (!existsSync(dir)) return [];
  const out = [];
  const walk = (d) => { for (const f of readdirSync(d).sort()) { const q = join(d, f); if (statSync(q).isDirectory()) { if (recurse && f !== 'node_modules') walk(q); } else if (f.endsWith('.test.mjs')) out.push(q); } };
  walk(dir);
  return out;
};
const needsBrowser = (file) => { try { return BROWSERY.test(readFileSync(file, 'utf8')); } catch { return false; } };

// ── 1 · the cross-package groups (slow: they wait for the browser lock, an idle window, free ports) start first ──
const groups = [];
for (const [name, dir] of [['laws', join(root, 'tests', 'laws')], ['e2e', join(root, 'tests', 'e2e')], ['site', join(root, 'tests', 'site')]]) {
  if (!want(name)) continue;
  let files = testFiles(dir);
  // tests/site is the preview site's own suite: a file that drives a browser is left out under --no-browser (declared below); laws and e2e skip their own browser parts
  if (noBrowser && name === 'site') { const keep = []; for (const f of files) (needsBrowser(f) ? skippedBrowserFiles : keep).push(f); files = keep; }
  if (files.length) groups.push(runAsync(`tests/${name}`, process.execPath, ['--test', '--test-reporter=tap', ...files], root));
}

// ── 2 · the packages, one after the other ──
const pkgDir = join(root, 'packages');
if (existsSync(pkgDir)) {
  for (const name of readdirSync(pkgDir).sort()) {
    if (!want(name)) continue;
    const p = join(pkgDir, name);
    if (!statSync(p).isDirectory()) continue;
    let files = testFiles(join(p, 'test'));
    if (noBrowser) { const keep = []; for (const f of files) (needsBrowser(f) ? skippedBrowserFiles : keep).push(f); files = keep; }
    // Node 24: a directory argument is treated as a module path — pass explicit files
    if (files.length) runSync(name, process.execPath, ['--test', '--test-reporter=tap', ...files], p);
    if (PYTEST.has(name) && existsSync(join(p, 'tests'))) runSync(name + ' (pytest)', 'python3', ['-I', '-m', 'pytest', '-q', 'tests'], p);
    if (name === 'hcs-anchor' && existsSync(join(p, 'verify', 'tests'))) runSync('hcs-anchor (pytest)', 'python3', ['-I', '-m', 'pytest', '-q', 'verify/tests'], p);
  }
}
await Promise.all(groups);

// ── 3 · the table ──
const order = (l) => (l.startsWith('tests/') ? 1 : 0);
rows.sort((a, b) => order(a.label) - order(b.label) || (a.label < b.label ? -1 : 1));
const sum = (k) => rows.reduce((s, r) => s + (r[k] ?? 0), 0);
console.log('\n' + 'group'.padEnd(26) + 'status'.padEnd(8) + 'pass'.padEnd(7) + 'fail'.padEnd(7) + 'skip'.padEnd(7) + 'seconds');
for (const r of rows) console.log(r.label.padEnd(25) + ' ' + r.status.padEnd(8) + String(r.pass ?? '?').padEnd(7) + String(r.fail).padEnd(7) + String(r.skipped).padEnd(7) + (r.ms / 1000).toFixed(1));
if (!rows.length) console.log('(no tests discovered yet)');
else console.log('-'.repeat(60) + '\n' + 'total'.padEnd(26) + (rows.some((r) => r.status !== 'ok') ? 'FAIL' : 'ok').padEnd(8) + String(sum('pass')).padEnd(7) + String(sum('fail')).padEnd(7) + String(sum('skipped')).padEnd(7) + ((Date.now() - T0) / 1000).toFixed(1));
if (noBrowser) console.log(`\nOHANA_NO_BROWSER=1 — ${skippedBrowserFiles.length} test file(s) that need a browser were NOT run (declared, never silent): ${skippedBrowserFiles.map((f) => f.slice(root.length + 1)).join(', ') || 'none'}; tests/e2e and tests/laws skip their browser parts themselves.`);
process.exit(rows.some((r) => r.status !== 'ok') ? 1 : 0);
