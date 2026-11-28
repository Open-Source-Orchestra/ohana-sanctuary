// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// The test rig: a real hub-local on loopback + a key file (0600) + a bell config in a temp dir + a mock Reserve. Everything synthetic.
import { chmodSync, existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createBell } from '../src/bell.mjs';
import { createHubLocal } from '../src/hub-local.mjs';
import { randomHex } from '../src/util.mjs';
import { createMockReserve } from './mock-reserve.mjs';

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const ORIGIN = 'http://door.example.test';
const TMP = existsSync('/workspace/tmp') ? '/workspace/tmp' : '/tmp';

/** poll `fn` until it returns a truthy value (or throw after `ms`) */
export async function until(fn, ms = 8000, step = 25, what = 'condition') {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error('timed out waiting for ' + what);
    await sleep(step);
  }
}

/** a visitor of the hub (no Origin header: like an agent or curl) */
export function visitor(hub, session = 'sess-' + randomHex(6)) {
  const j = async (path, init) => { const r = await fetch(hub.url + path, init); return { status: r.status, json: await r.json() }; };
  const v = {
    session,
    send: (text, extra = {}) => j('/send', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ session, text, ...extra }) }),
    poll: (after = 0, wait = 0) => j(`/poll?session=${encodeURIComponent(session)}&after=${after}${wait ? '&wait=' + wait : ''}`),
    all: async () => (await v.poll(0)).json.messages,
    /** the first real answer (not a note) after `afterSeq`, or null */
    async answer(afterSeq = 0, timeoutMs = 8000) {
      const end = Date.now() + timeoutMs;
      let cur = afterSeq;
      while (Date.now() < end) {
        const p = (await v.poll(cur, 1)).json;
        for (const m of p.messages) { cur = Math.max(cur, m.seq); if (m.role === 'agent' && !m.holdNote && !m.sleepNote && !m.throttleNote) return m; }
      }
      return null;
    },
    /** every non-visitor message so far */
    agentLines: async () => (await v.all()).filter((m) => m.role !== 'visitor'),
  };
  return v;
}

/** capture EVERYTHING the process writes (stdout, stderr, console.*) while a scenario runs */
export function captureOutput() {
  const lines = [];
  const outW = process.stdout.write.bind(process.stdout), errW = process.stderr.write.bind(process.stderr);
  const take = (c) => { lines.push(typeof c === 'string' ? c : Buffer.from(c).toString('utf8')); return true; };
  // node:test writes its own reports through stdout: keep those flowing, record only what a scenario prints
  process.stdout.write = (c, ...a) => { take(c); return outW(c, ...a); };
  process.stderr.write = (c, ...a) => { take(c); return errW(c, ...a); };
  return { lines, restore() { process.stdout.write = outW; process.stderr.write = errW; } };
}

export async function makeRig(opts = {}) {
  const dir = mkdtempSync(join(TMP, 'bell-rig-'));
  const key = opts.key ?? randomHex(32);
  const keyFile = join(dir, 'hub.key');
  writeFileSync(keyFile, key + '\n', { mode: 0o600 });
  chmodSync(keyFile, 0o600);
  const hub = await createHubLocal({ port: 0, agentKey: key, allowedOrigins: [ORIGIN], ...opts.hub });
  const reserve = opts.reserve ?? createMockReserve(opts.mock);
  const logs = [];
  const sink = (o) => logs.push(JSON.stringify(o));
  const hubEntry = (over = {}) => ({
    id: 'main', url: hub.url, key_file: keyFile, door: 'a.example', default: 'aria', faces: { aria: 'aria', 'aria-b': 'aria', pip: 'pip' },
    wake: { hydrate: 'project', budget: { max_turns: 6, max_ms: 5000, max_cost_cents: 50 } }, soft_ack_ms: 60000, ...opts.hubCfg, ...over,
  });
  const rawCfg = (over = {}) => ({
    spec: 'ohana-bell/0.1', hubs: [hubEntry()], poll: { wait_s: 1, backoff_ms: [50, 100, 200] }, limits: { wakes_per_hour: 30, messages_per_session_per_min: 15 },
    stop_file: join(dir, 'STOP'), cursor_dir: join(dir, 'cursors'), beacon: { interval_ms: 100 }, tick_ms: 50, typing_refresh_ms: 200, ...opts.cfg, ...over,
  });
  const bells = [];
  const makeBell = (over = {}, deps = {}) => { const b = createBell({ reserve, ...rawCfg(over), log: sink, baseDir: dir, ...deps }); bells.push(b); return b; };
  /** start run() in the background; returns { bell, done } */
  const runBell = (over = {}, deps = {}) => { const bell = makeBell(over, deps); const done = bell.run(); done.catch(() => {}); return { bell, done }; };
  return {
    dir, key, keyFile, hub, reserve, logs, rawCfg, hubEntry, makeBell, runBell, bells,
    stopFile: join(dir, 'STOP'),
    visitor: (s) => visitor(hub, s),
    async cleanup() {
      for (const b of bells) { try { b.stop(); } catch { /* */ } }
      await sleep(60);
      await hub.close();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}
