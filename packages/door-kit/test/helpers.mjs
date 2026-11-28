// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// Shared test helpers (not a test file: the runner only picks up *.test.mjs).
import { mkdtempSync, rmSync, readdirSync, readFileSync, lstatSync, mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { main } from '../src/cli/main.mjs';

export const PKG = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const REPO = resolve(PKG, '..', '..');
export const BIN = join(PKG, 'bin', 'ohana.mjs');

/** A fresh temp dir under /workspace/tmp (the root disk is small); removed when the test ends. */
export function tmp(t, prefix = 'door-kit-') {
  const base = existsSync('/workspace/tmp') ? '/workspace/tmp' : tmpdir();
  const dir = mkdtempSync(join(base, prefix));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/** sha256 over every file (sorted relative path + bytes) — "a second run is byte-identical". */
export function dirHash(dir) {
  const h = createHash('sha256');
  const walk = (d, rel) => {
    for (const name of readdirSync(d).sort()) {
      const abs = join(d, name); const p = rel ? rel + '/' + name : name;
      const st = lstatSync(abs);
      if (st.isDirectory()) walk(abs, p);
      else { h.update(p + '\0'); h.update(readFileSync(abs)); h.update('\0'); }
    }
  };
  walk(dir, '');
  return h.digest('hex');
}

/** Run the CLI in-process with captured output. */
export async function cli(args, { cwd = process.cwd(), env = {}, isTTY = false } = {}) {
  const out = []; const err = [];
  const code = await main(args, { stdout: { write: (s) => out.push(s) }, stderr: { write: (s) => err.push(s) }, cwd, env: { OHANA_TODAY: '2026-11-28', ...env }, isTTY });
  return { code, out: out.join(''), err: err.join('') };
}

/** Run the real bin in a child process. */
export function spawnCli(args, { cwd = process.cwd(), env = {} } = {}) {
  const r = spawnSync(process.execPath, [BIN, ...args], { cwd, encoding: 'utf8', env: { ...process.env, OHANA_TODAY: '2026-11-28', NO_COLOR: '', ...env } });
  return { code: r.status, out: r.stdout, err: r.stderr, signal: r.signal };
}

export const ALEX = ['--yes', '--name', 'Alex Door', '--origin', 'https://alex.example.org', '--owner', 'Alex'];

export function read(dir, rel) { return readFileSync(join(dir, rel), 'utf8'); }
export function write(dir, rel, content) { const p = join(dir, rel); mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, content); }
export function listFiles(dir) {
  const out = [];
  const walk = (d, rel) => { for (const name of readdirSync(d).sort()) { const abs = join(d, name); const p = rel ? rel + '/' + name : name; if (lstatSync(abs).isDirectory()) walk(abs, p); else out.push(p); } };
  walk(dir, '');
  return out;
}

/** Assemble a fake secret from fragments so that no real-looking secret is typed into a file of this repository. */
export const frag = (...parts) => parts.join('');

/**
 * Run a browser script under the container's browser lock (`flock /tmp/ohana-pw.lock`: one browser at a time). OHANA_PW_WAIT = seconds to wait for the lock (default 1200);
 * OHANA_PW_HELD=1 says the CALLER already holds the lock (one `flock` around a whole browser suite, `node tests/run-all.mjs door-kit` included): then the script runs directly.
 */
export function runLocked(script, args, opts = {}) {
  const wait = Number(process.env.OHANA_PW_WAIT || 1200);
  const base = { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: (wait + 200) * 1000, ...opts };
  if (process.env.OHANA_PW_HELD === '1') return spawnSync(process.execPath, [script, ...args], base);
  return spawnSync('flock', ['-w', String(wait), '/tmp/ohana-pw.lock', process.execPath, script, ...args], base);
}
