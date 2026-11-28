// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// THE KEYSTONE (task E): the REAL Open Source Orchestra Frames chat piece, unchanged, in a real browser, against hub-local + the bell + a mock
// resting agent. The browser run is serialised container-wide with `flock /tmp/ohana-pw.lock` (one browser at a time); the lock is held only
// while a run is executing. See test/browser/keystone.mjs for the scenarios (hold-note as a note, exactly-once, reload mid-conversation,
// hidden/shown tab, a late reply across poll cycles, a totem face, no early network, fail-closed network) — desktop 1366 px and phone 390 px.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const KEYSTONE = join(HERE, 'browser', 'keystone.mjs');
const FRAMES = '/shared/frames/frames.js';
const runKeystone = (mode, env = {}) => new Promise((resolve) => {
  const c = spawn('flock', ['/tmp/ohana-pw.lock', 'timeout', '150', process.execPath, KEYSTONE, mode], { env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '', err = '';
  c.stdout.on('data', (d) => (out += d)); c.stderr.on('data', (d) => (err += d));
  c.on('exit', (code) => { let summary = null; try { summary = JSON.parse(out.trim().split('\n').pop()); } catch { /* */ } resolve({ code, summary, err }); });
});
const skip = existsSync(FRAMES) ? false : 'the real frames.js is not on this machine (/shared/frames/frames.js)';

describe('frames compatibility · the real frames chat piece against hub-local + the bell', { skip }, () => {
  it('FC1 desktop (1366×860): every check passes — hold-note as a note, reply exactly once with no refresh, reload mid-conversation, hidden/shown tab, a late reply, a totem face, no early network', async (t) => {
    const r = await runKeystone('desktop');
    t.diagnostic(`${r.summary?.pass ?? '?'} checks passed, ${r.summary?.fail ?? '?'} failed`);
    assert.ok(r.summary, 'the run produced a summary: ' + r.err.slice(-400));
    assert.deepEqual(r.summary.checks.filter((c) => !c.ok), []);
    assert.equal(r.code, 0);
    assert.ok(r.summary.pass >= 25, 'checks run: ' + r.summary.pass);
  });

  it('FC2 phone (390×844, touch): the same scenarios pass on a small screen', async (t) => {
    const r = await runKeystone('phone');
    t.diagnostic(`${r.summary?.pass ?? '?'} checks passed, ${r.summary?.fail ?? '?'} failed`);
    assert.ok(r.summary, 'the run produced a summary: ' + r.err.slice(-400));
    assert.deepEqual(r.summary.checks.filter((c) => !c.ok), []);
    assert.equal(r.code, 0);
    assert.ok(r.summary.pass >= 25, 'checks run: ' + r.summary.pass);
  });

  it('FC3 MUTATION CHECK: serve the SAME hub without its note flags and the real widget draws the hold-note as an agent answer — the keystone catches it (so FC1 proves the flags, not luck)', async () => {
    const r = await runKeystone('desktop', { KEYSTONE_MUTANT: 'strip-flags', KEYSTONE_ONLY: 'hold' });
    assert.ok(r.summary, 'the run produced a summary: ' + r.err.slice(-400));
    const failed = r.summary.checks.filter((c) => !c.ok).map((c) => c.name);
    assert.ok(failed.some((n) => /never as an agent bubble/.test(n)) || failed.some((n) => /shows as a NOTE/.test(n)), 'the mutant must fail the note checks, failed: ' + JSON.stringify(failed));
    assert.notEqual(r.code, 0);
  });
});
