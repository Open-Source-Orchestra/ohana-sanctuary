// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// Child processes for the integration tests: the REAL bins (never an in-process shortcut), short ones captured whole, long ones
// (a loopback hub, the bell) with a readiness line and a clean stop. Nothing here passes a secret in argv.
import { spawn } from 'node:child_process';
import { OHANA_BIN, TODAY, until, withTimeout } from './env.mjs';

export const baseEnv = (extra = {}) => ({ ...process.env, OHANA_TODAY: TODAY, NO_COLOR: '1', NODE_NO_WARNINGS: '1', ...extra });

/** Run a command to completion. → { code, signal, out, err, ms } (never throws on a non-zero exit; throws on a timeout). */
export function run(cmd, args, { cwd, env = {}, input, timeoutMs = 120000, group = false } = {}) {
  return new Promise((resolve, reject) => {
    const t0 = Date.now();
    // `group`: the child leads its own process group, so a script that backgrounds jobs can end them all (`kill 0`), and a timeout here kills the whole group
    const child = spawn(cmd, args, { cwd, env: baseEnv(env), stdio: ['pipe', 'pipe', 'pipe'], detached: group });
    let out = ''; let err = '';
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { err += d; });
    const timer = setTimeout(() => { try { if (group) process.kill(-child.pid, 'SIGKILL'); else child.kill('SIGKILL'); } catch { /* gone */ } reject(new Error('timed out after ' + timeoutMs + ' ms: ' + cmd + ' ' + args.slice(0, 3).join(' '))); }, timeoutMs);
    child.on('error', (e) => { clearTimeout(timer); reject(e); });
    child.on('close', (code, signal) => { clearTimeout(timer); resolve({ code, signal, out, err, ms: Date.now() - t0 }); });
    if (input !== undefined) child.stdin.end(input); else child.stdin.end();
  });
}

/** The real `ohana` bin. */
export const ohana = (args, opts = {}) => run(process.execPath, [OHANA_BIN, ...args], opts);
/** Any node script. */
export const node = (script, args = [], opts = {}) => run(process.execPath, [script, ...args], opts);

/**
 * A long-lived child with a readiness line. → { child, out(), err(), ready, stop(signal?), exited }
 * `ready` is a RegExp tested against stdout+stderr as they grow; `startLong` resolves when it matched (or rejects on exit/timeout).
 */
export async function startLong(cmd, args, { cwd, env = {}, ready, timeoutMs = 30000, label = cmd } = {}) {
  const child = spawn(cmd, args, { cwd, env: baseEnv(env), stdio: ['ignore', 'pipe', 'pipe'] });
  let out = ''; let err = '';
  let exit = null;
  const exited = new Promise((res) => child.on('close', (code, signal) => { exit = { code, signal }; res(exit); }));
  child.stdout.on('data', (d) => { out += d; });
  child.stderr.on('data', (d) => { err += d; });
  const handle = {
    child,
    out: () => out,
    err: () => err,
    exited,
    exit: () => exit,
    async stop(signal = 'SIGTERM', graceMs = 15000) {
      if (exit) return exit;
      child.kill(signal);
      const r = await withTimeout(exited, graceMs);
      if (r) return r;
      child.kill('SIGKILL');
      return exited;
    },
  };
  if (ready) {
    try {
      await until(() => { if (exit) throw new Error(label + ' exited (' + JSON.stringify(exit) + ') before it was ready: ' + (out + err).slice(-400)); return ready.test(out + err); }, timeoutMs, label + ' to be ready', 40);
    } catch (e) { await handle.stop('SIGKILL', 1000); throw e; }
  }
  return handle;
}
