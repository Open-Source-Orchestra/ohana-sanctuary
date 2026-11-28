// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// Runs test/browser/run.mjs (Playwright Chromium, headless, loopback ports 18430–18439) under `flock /tmp/ohana-pw.lock` —
// ONE browser at a time across the whole container — and turns each browser scenario into a node:test subtest.
// Needs: playwright (global) and axe-core (AXE_CORE=/path/axe.min.js, or one of the known container paths); without them the
// suite FAILS (a safety test that silently skips is not a test). Set OGR_SKIP_BROWSER=1 only for a machine with no browser.
import test from 'node:test';
import assert from 'node:assert/strict';
import { runBrowser } from './helpers/browser-runner.mjs';

if (process.env.OGR_SKIP_BROWSER === '1') {
  test('browser suite skipped by OGR_SKIP_BROWSER=1 (declared, never silent)', { skip: 'OGR_SKIP_BROWSER=1' }, () => {});
} else {
  const run = runBrowser();
  const line = run.results ? 'ok' : null;
  test('the browser suite ran to completion (no crash, results reported)', () => {
    assert.ok(line, `no results line from the browser runner (exit ${run.status}); stderr tail: ${run.stderr.slice(-1200)}`);
  });
  const results = run.results || [];
  test('the browser suite is not vacuous', () => { assert.ok(results.length >= 40, `only ${results.length} browser scenarios ran`); });
  const required = [/NO NETWORK/, /x402 EIP-3009/, /direct ERC-20/, /NOT in the registry/, /TOKEN MISMATCH/, /WRONG CHAIN/, /USER REJECT/, /REPLAY/, /L21/, /AXE/, /390 px/, /closes with Esc/, /FOCUS TRAP/, /KEYBOARD-ONLY/];
  test('every required browser property from the conformance list is covered by a scenario', () => {
    for (const re of required) assert.ok(results.some((x) => re.test(x.name)), `missing scenario for ${re}`);
  });
  for (const x of results) test(`browser · ${x.name}`, () => { assert.ok(x.ok, String(x.detail)); });

}
