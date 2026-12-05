// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// Shared test helpers for tests/e2e and tests/laws (not a test file: the runner only picks up *.test.mjs).
// Paths, temp folders (under /workspace/tmp — the root disk is small), waiting, and the "browser or not" switch.
import { mkdtempSync, mkdirSync, rmSync, existsSync, readdirSync, lstatSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';

export const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const PKG = (name) => join(REPO, 'packages', name);
export const OHANA_BIN = join(REPO, 'packages', 'door-kit', 'bin', 'ohana.mjs');
export const RESERVE_BIN = join(REPO, 'packages', 'reserve', 'bin', 'reserve.mjs');
export const ANCHOR_BIN = join(REPO, 'packages', 'hcs-anchor', 'bin', 'ohana-anchor.mjs');
export const BELL_BIN = join(REPO, 'packages', 'bell', 'bin', 'bell.mjs');
export const CAPSULE_BIN = join(REPO, 'packages', 'capsule-core', 'bin', 'capsule.mjs');
export const OHCAP_BIN = join(REPO, 'packages', 'capsule-py', 'bin', 'ohcap');
export const PITKIT_BIN = join(REPO, 'packages', 'pit-kit', 'bin', 'pit-kit.mjs');
export const ENS_BIN = join(REPO, 'packages', 'ens-names', 'bin', 'ohana-ens.mjs');
export const STARTER_PACK = join(REPO, 'templates', 'agent-pack-starter');
export const STARTER_SITE = join(REPO, 'templates', 'site-starter');
export const TODAY = '2026-11-28';
export const PW_LOCK = '/tmp/ohana-pw.lock';

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Race a promise against a timeout WITHOUT leaving the timer behind (a stray 30 s timer keeps a finished test process alive for 30 s). → the promise's value, or `onTimeout`. */
export async function withTimeout(promise, ms, onTimeout = null) {
  let t;
  try { return await Promise.race([promise, new Promise((r) => { t = setTimeout(() => r(onTimeout), ms); })]); } finally { clearTimeout(t); }
}

/** True when the browser parts must be skipped (declared, never silent): OHANA_NO_BROWSER=1, or no Chromium in this container. */
export function browserSkipReason() {
  if (process.env.OHANA_NO_BROWSER === '1') return 'OHANA_NO_BROWSER=1 — the browser parts are skipped on request';
  try {
    const { chromium } = loadPlaywright();
    if (!existsSync(chromium.executablePath())) return 'Playwright Chromium is not installed in this container';
  } catch (e) { return 'Playwright is not installed in this container'; }
  if (!existsSync('/usr/bin/flock')) return 'flock is not available (the container-wide browser lock cannot be taken)';
  return false;
}

export function loadPlaywright() {
  for (const r of ['/usr/lib/node_modules/', '/usr/local/lib/node_modules/']) { try { return createRequire(r)('playwright'); } catch (e) { /* next */ } }
  throw new Error('playwright is not installed here');
}

/** A fresh temp dir under /workspace/tmp, removed when the test (or suite) ends. `t` is a node:test context (or null: the caller cleans up). */
export function tmp(t, prefix = 'ohana-it-') {
  const base = existsSync('/workspace/tmp') ? '/workspace/tmp' : tmpdir();
  mkdirSync(base, { recursive: true });
  const dir = mkdtempSync(join(base, prefix));
  if (t && typeof t.after === 'function') t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/** Poll `fn` until it returns something truthy (returned), or throw after `ms` with a message that says what was awaited. */
export async function until(fn, ms, what, step = 50) {
  const end = Date.now() + ms;
  let last;
  while (Date.now() < end) {
    try { const v = await fn(); if (v) return v; } catch (e) { last = e; }
    await sleep(step);
  }
  throw new Error('timed out after ' + ms + ' ms waiting for ' + what + (last ? ' (last error: ' + String(last.message || last).slice(0, 160) + ')' : ''));
}

/** sha256 over every file (sorted relative path + bytes): "a second run is byte-identical". `skip` = predicate on a relative path. */
export function dirHash(dir, skip = () => false) {
  const h = createHash('sha256');
  const walk = (d, rel) => {
    for (const name of readdirSync(d).sort()) {
      const abs = join(d, name); const p = rel ? rel + '/' + name : name;
      if (skip(p)) continue;
      const st = lstatSync(abs);
      if (st.isDirectory()) walk(abs, p);
      else { h.update(p + '\0'); h.update(readFileSync(abs)); h.update('\0'); }
    }
  };
  walk(dir, '');
  return h.digest('hex');
}

/** Every file under `dir` (relative, forward slashes, sorted); symlinks are listed, never followed. `skip(relDir)` prunes a folder. */
export function listFiles(dir, skip = () => false) {
  const out = [];
  const walk = (d, rel) => {
    for (const name of readdirSync(d).sort()) {
      const abs = join(d, name); const p = rel ? rel + '/' + name : name;
      const st = lstatSync(abs);
      if (st.isDirectory() && !st.isSymbolicLink()) { if (!skip(p)) walk(abs, p); } else out.push(p);
    }
  };
  walk(dir, '');
  return out;
}

/** Assemble a fake secret from fragments so no secret-lookalike is typed into a file of this repository. */
export const frag = (...parts) => parts.join('');

export { freePort, releasePort } from '../../tools/lib/ports.mjs';
