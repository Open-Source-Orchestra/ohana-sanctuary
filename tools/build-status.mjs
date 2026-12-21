#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
//
// tools/build-status.mjs — writes site/data/status.json. Law L17 ("never a number we cannot prove"): every status, count and test result the
// preview site shows is READ here, never typed there:
//   · the rows of docs/STATUS.md (what is proven, designed, not started — with the evidence column)
//   · the last REAL test run (`node tests/run-all.mjs`, the same thing `npm test` runs), kept in site/data/tests.json with its time and commit
//   · the gift registry's own computed counts (status, family, test networks) and whether the registry validates
//
//   node tools/build-status.mjs                 rebuild status.json from STATUS.md + the cached test run + the registry
//   node tools/build-status.mjs --run-tests     run the whole suite first (slow: minutes), cache the result, then rebuild
//   node tools/build-status.mjs --tests-from F  take the runner's printed table from file F (a run you already did) instead
//                      [--tests-note "…"]       say, in the file, how that table was put together (shown next to the numbers on the page)
//                      [--tests-at ISO --tests-commit SHA]   when and at which commit it was run (default: now / HEAD)
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SITE = join(REPO, 'site');
const args = process.argv.slice(2);
const flag = (n) => args.includes(n);
const opt = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : null; };
const git = (...a) => { const r = spawnSync('git', ['-C', REPO, ...a], { encoding: 'utf8' }); return r.status === 0 ? r.stdout.trim() : null; };

// ── STATUS.md → rows ────────────────────────────────────────────────────────────────────────────────────────────────────────────────
function splitRow(line) {
  const t = line.trim().replace(/^\|/, '').replace(/\|$/, '');
  const cells = [];
  let cur = '';
  let code = false;
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (c === '`') code = !code;
    if (c === '\\' && t[i + 1] === '|') { cur += '|'; i++; continue; }
    if (c === '|' && !code) { cells.push(cur.trim()); cur = ''; continue; }
    cur += c;
  }
  cells.push(cur.trim());
  return cells;
}
const plain = (s) => String(s).replace(/\*\*/g, '').replace(/`/g, '').replace(/\s+/g, ' ').trim();

export function classify(stateCell) {
  const s = plain(stateCell);
  const l = s.toLowerCase();
  const first = s.split(/[(.;]/)[0].trim();
  if (/in production/.test(l)) return { class: 'production', label: 'in production' };
  if (/built and tested|built, tested|built & tested|built · tested/.test(l)) return { class: 'tested', label: 'built and tested' };
  if (/^existing|^\*?\*?existing/.test(l)) return { class: 'existing', label: 'existing' };
  if (/not started/.test(l)) return { class: 'not-started', label: 'not started' };
  if (/written, unimplemented|spec(?:s)? written/.test(l)) return { class: 'spec', label: 'spec written' };
  if (/\bwip\b|in progress|partial/.test(l)) return { class: 'in-progress', label: 'in progress' };
  if (/built/.test(l)) return { class: 'built', label: first.slice(0, 40) || 'built' };
  return { class: 'other', label: first.slice(0, 40) || '—' };
}

export function parseStatus(md) {
  const lines = md.replace(/\r\n?/g, '\n').split('\n');
  const rows = [];
  let inTable = false;
  let banner = null;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^\|\s*Part\s*\|\s*State\s*\|\s*Evidence[^|]*\|/i.test(line)) { inTable = true; i++; continue; }  // skip the |---| line
    if (inTable) {
      if (!line.trim().startsWith('|')) { inTable = false; continue; }
      const c = splitRow(line);
      if (c.length < 3) continue;
      const cls = classify(c[1]);
      const evidence = plain(c.slice(2).join(' | '));
      // absolute paths inside the maintainers' containers are receipts, not links: the page says so instead of printing them
      rows.push({ part: plain(c[0]), state_text: plain(c[1]), state_class: cls.class, state_label: cls.label, evidence: evidence.replace(/\/(?:workspace|shared)\/[^\s;,)]+/g, 'an internal receipt') });
    }
    if (/^\*\*Nothing in this repository/.test(line)) banner = plain(line);
  }
  return { rows, banner };
}

// ── the real test run ────────────────────────────────────────────────────────────────────────────────────────────────────────────────
export function parseRunnerTable(text) {
  // the runner's table — today `group status pass fail skip seconds` (tests/run-all.mjs since the skip column), before that `package status pass fail ms`; both are read,
  // the dashed rule and the `total` line are not rows (the total is summed here from the rows, never copied — L17). 21 Dec 2026: the old header alone left tests.json
  // frozen at 28 Nov ("the test runner printed no table") — found when the thirds section went to refresh it.
  const rows = [];
  let seen = false;
  let seconds = false;
  for (const line of String(text).split('\n')) {
    if (/^package\s+status\s+pass\s+fail\s+ms\s*$/.test(line)) { seen = true; seconds = false; continue; }
    if (/^group\s+status\s+pass\s+fail\s+skip\s+seconds\s*$/.test(line)) { seen = true; seconds = true; continue; }
    if (!seen) continue;
    if (/^-{10,}\s*$/.test(line)) continue;
    const m = seconds
      ? /^(\S.*?)\s+(ok|FAIL)\s+(\d+|\?)\s+(\d+)\s+(\d+)\s+(\d+(?:\.\d+)?)\s*$/.exec(line)
      : /^(\S.*?)\s+(ok|FAIL)\s+(\d+|\?)\s+(\d+)\s+(\d+)\s*$/.exec(line);
    if (!m) continue;
    const label = m[1].trim();
    if (label === 'total') continue;
    rows.push(seconds
      ? { label, status: m[2], pass: m[3] === '?' ? null : Number(m[3]), fail: Number(m[4]), skipped: Number(m[5]), ms: Math.round(Number(m[6]) * 1000) }
      : { label, status: m[2], pass: m[3] === '?' ? null : Number(m[3]), fail: Number(m[4]), ms: Number(m[5]) });
  }
  return rows;
}

function testsFromRun() {
  const t0 = Date.now();
  const r = spawnSync(process.execPath, ['tests/run-all.mjs'], { cwd: REPO, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, timeout: 45 * 60 * 1000, env: { ...process.env, NODE_NO_WARNINGS: '1' } });
  const out = (r.stdout || '') + (r.stderr || '');
  const rows = parseRunnerTable(out);
  if (!rows.length) throw new Error('build-status: the test runner printed no table (exit ' + r.status + ')\n' + out.slice(-1500));
  return { rows, exit: r.status, ms: Date.now() - t0 };
}

function testsRecord(rows, exit) {
  const pass = rows.reduce((a, r) => a + (r.pass ?? 0), 0);
  const fail = rows.reduce((a, r) => a + r.fail, 0);
  return {
    command: 'node tests/run-all.mjs',
    run_at: opt('--tests-at') || new Date().toISOString().replace(/\.\d+Z$/, 'Z'),
    commit: opt('--tests-commit') || git('rev-parse', 'HEAD'),
    ...(opt('--tests-note') ? { note: opt('--tests-note') } : {}),
    exit: exit ?? (rows.every((r) => r.status === 'ok') ? 0 : 1),
    rows, pass, fail, ok: rows.every((r) => r.status === 'ok') && fail === 0,
  };
}

// ── the gift registry's own counts ─────────────────────────────────────────────────────────────────────────────────────────────────────
async function giftCounts() {
  const p = join(REPO, 'packages/gift-rail/registry/chains.json');
  if (!existsSync(p)) return null;
  const reg = JSON.parse(readFileSync(p, 'utf8'));
  const mod = await import(pathToFileURL(join(REPO, 'packages/gift-rail/src/registry.mjs')).href);
  const v = mod.validateRegistry(reg, { level: 'full' });
  const by_status = {};
  const by_family = {};
  let testnets = 0;
  for (const c of reg.chains) {
    by_status[c.status] = (by_status[c.status] || 0) + 1;
    by_family[c.family] = (by_family[c.family] || 0) + 1;
    if (c.testnet) testnets++;
  }
  return { generated: reg.generated ?? null, valid: v.ok === true, errors: (v.errors || []).slice(0, 5).map((e) => (typeof e === 'string' ? e : e.message || JSON.stringify(e)).slice(0, 200)), total: reg.chains.length, testnets, mainnets: reg.chains.length - testnets, by_status, by_family };
}

async function main() {
  mkdirSync(join(SITE, 'data'), { recursive: true });
  const cache = join(SITE, 'data/tests.json');
  let tests = existsSync(cache) ? JSON.parse(readFileSync(cache, 'utf8')) : null;
  if (flag('--run-tests')) {
    const r = testsFromRun();
    tests = testsRecord(r.rows, r.exit);
    writeFileSync(cache, JSON.stringify(tests, null, 2) + '\n');
  } else if (opt('--tests-from')) {
    const rows = parseRunnerTable(readFileSync(resolve(opt('--tests-from')), 'utf8'));
    if (!rows.length) throw new Error('build-status: no runner table found in ' + opt('--tests-from'));
    tests = testsRecord(rows);
    writeFileSync(cache, JSON.stringify(tests, null, 2) + '\n');
  }
  const { rows, banner } = parseStatus(readFileSync(join(REPO, 'docs/STATUS.md'), 'utf8'));
  if (!rows.length) throw new Error('build-status: docs/STATUS.md has no status table');
  const status = {
    spec: 'ohana-site-status/0.1',
    generated: new Date().toISOString().replace(/\.\d+Z$/, 'Z'),
    commit: git('rev-parse', 'HEAD'),
    source: 'docs/STATUS.md',
    banner,
    rows,
    tests,
    gift: await giftCounts(),
  };
  writeFileSync(join(SITE, 'data/status.json'), JSON.stringify(status, null, 2) + '\n');
  console.log(`build-status: ${rows.length} status rows from docs/STATUS.md · tests ${tests ? `${tests.pass} pass / ${tests.fail} fail (${tests.run_at}, ${String(tests.commit).slice(0, 7)})` : 'none cached yet'} · registry ${status.gift ? `${status.gift.total} rows, valid=${status.gift.valid}` : 'absent'}`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main().catch((e) => { console.error(String(e && e.stack || e)); process.exit(1); });
