// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// tools/build-status.mjs — the thing that turns a real test run and docs/STATUS.md into the numbers and statuses the page shows (L17). Its table reader must read
// the runner's CURRENT table (`group status pass fail skip seconds`) and the old one (`package status pass fail ms`), skip the rule and the total line (the total is
// summed from the rows, never copied), and its classifier must read every spelling of "built and tested" the status file uses. 21 Dec 2026: the reader knew only the
// old header, so `--run-tests` threw "printed no table" and site/data/tests.json stayed frozen at 28 Nov — found when the thirds section went to refresh it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseRunnerTable, classify, parseStatus } from '../../tools/build-status.mjs';

const NEW = `
--- tests/laws: 1 red line(s) ---
    not ok 2 - something

group                     status  pass   fail   skip   seconds
bell                      ok      123    0      0      4.2
tests/laws                FAIL    416    2      3      59.9
tests/site                ok      465    0      0      36.2
------------------------------------------------------------
total                     FAIL    1004   2      3      60.1

OHANA_NO_BROWSER=1 — 1 test file(s) that need a browser were NOT run (declared, never silent): tests/site/browser.test.mjs
`;
const OLD = `
package                   status  pass   fail   ms
bell                      ok      10     0      1234
tests/site                FAIL    ?      2      99
`;

test('the current runner table is read: every group row with pass / fail / skip / ms, the rule and the total skipped, the total re-summed from the rows', () => {
  const rows = parseRunnerTable(NEW);
  assert.deepEqual(rows, [
    { label: 'bell', status: 'ok', pass: 123, fail: 0, skipped: 0, ms: 4200 },
    { label: 'tests/laws', status: 'FAIL', pass: 416, fail: 2, skipped: 3, ms: 59900 },
    { label: 'tests/site', status: 'ok', pass: 465, fail: 0, skipped: 0, ms: 36200 },
  ]);
  assert.equal(rows.reduce((a, r) => a + r.pass, 0), 1004, 'the sum of the rows IS the runner’s total — nothing copied');
  assert.ok(!rows.some((r) => r.label === 'total'));
});

test('the old runner table (package … ms) is still read; a `?` pass count becomes null, never 0', () => {
  assert.deepEqual(parseRunnerTable(OLD), [
    { label: 'bell', status: 'ok', pass: 10, fail: 0, ms: 1234 },
    { label: 'tests/site', status: 'FAIL', pass: null, fail: 2, ms: 99 },
  ]);
});

test('no table → no rows (the caller throws, the page keeps the last real run instead of inventing one)', () => {
  assert.deepEqual(parseRunnerTable('# tests 5\n# pass 5\n'), []);
  assert.deepEqual(parseRunnerTable(''), []);
});

test('classify reads every spelling of "built and tested" in docs/STATUS.md — including the cloud row’s "built · tested offline" — and keeps the honest classes apart', () => {
  for (const s of ['**built and tested offline** (x)', 'built, tested', 'built & tested', '**built · tested offline against loopback fakes** and never run live']) assert.deepEqual(classify(s), { class: 'tested', label: 'built and tested' }, s);
  assert.equal(classify('**in production** since x').class, 'production');
  assert.equal(classify('not started').class, 'not-started');
  assert.equal(classify('spec written, unimplemented').class, 'spec');
  assert.equal(classify('built (fake only)').class, 'built');
  assert.equal(classify('designed').class, 'other');
});

test('a blank line inside the table ends it — so docs/STATUS.md must keep its rows contiguous (the cloud row sat behind one on 20 Dec and vanished from the page)', () => {
  const md = '| Part | State | Evidence |\n|---|---|---|\n| a | built and tested | e1 |\n\n| b | built and tested | e2 |\n';
  const { rows } = parseStatus(md);
  assert.deepEqual(rows.map((r) => r.part), ['a'], 'the row after the blank line is NOT in the table — the fix is in the markdown, never in the parser');
  const fixed = parseStatus(md.replace('\n\n', '\n'));
  assert.deepEqual(fixed.rows.map((r) => r.part), ['a', 'b']);
});
