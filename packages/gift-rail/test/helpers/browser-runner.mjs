// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// Runs the Playwright runner under `flock /tmp/ohana-pw.lock` (one browser at a time, container-wide) and parses its results line.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';

export const RUNNER = new URL('../browser/run.mjs', import.meta.url).pathname;
export const tmp = process.env.TMPDIR || '/workspace/tmp';
try { if (!existsSync(tmp)) mkdirSync(tmp, { recursive: true }); } catch { /* ignore */ }
// OGR_LOCK_HELD=1: the caller already holds /tmp/ohana-pw.lock for the whole run (`flock /tmp/ohana-pw.lock env OGR_LOCK_HELD=1 node --test …`), so several
// browser runs share ONE acquisition — a nested flock on the same file would wait for its own parent forever. Never set it without holding the lock.
const lock = existsSync('/usr/bin/flock') && process.env.OGR_LOCK_HELD !== '1' ? ['/usr/bin/flock', '/tmp/ohana-pw.lock'] : [];

export function runBrowser(extraEnv = {}, timeout = 600_000) {
  const cmd = lock.length ? lock[0] : process.execPath;
  const args = lock.length ? [lock[1], process.execPath, RUNNER] : [RUNNER];
  const out = spawnSync(cmd, args, { encoding: 'utf8', timeout, maxBuffer: 64 * 1024 * 1024, env: { ...process.env, TMPDIR: tmp, ...extraEnv } });
  const lines = (out.stdout || '').split('\n');
  const res = lines.find((l) => l.startsWith('OGR-RESULTS:'));
  return { status: out.status, err: lines.find((l) => l.startsWith('OGR-MUTANT-ERROR:')), results: res ? JSON.parse(res.slice('OGR-RESULTS:'.length)) : null, stderr: out.stderr || '' };
}
