// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// A free loopback port that no other process of this container was handed a moment ago. The container is shared by several builders running tests at once, so a hard-coded port WILL collide one day, "the first free one"
// collides when everybody scans from the same end, and a port that was free when picked can be taken before the child that was told to use it has bound it. Used by tests/lib/env.mjs and by demo/run-demo.mjs.
import { mkdirSync, writeFileSync, readFileSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { createServer } from 'node:net';

const PORT_DIR = '/tmp/ohana-ports';
const HELD = new Map();   // lock file → when this process handed the port out
const TTL_MS = 5_000;       // a port that was picked and has not been bound yet is held this long (the caller may ask for longer); after that only the bind itself holds it — a port held for the whole life of a process starved the ten-port band
let exitHook = false;
const pidAlive = (pid) => { if (!Number.isInteger(pid) || pid <= 0) return false; try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
/** remove a lock file only if it still names THIS process (after its time is up another process may have taken the port over) */
function dropIfMine(f) { try { if (Number(readFileSync(f, 'utf8').trim().split(' ')[0]) === process.pid) unlinkSync(f); } catch { /* gone */ } }
/** A cross-process reservation: a lock file per port holding the owner's pid. Two test processes of this container can no longer be handed the same port in the moment between "it was free" and "my child bound it". */
function claimPort(p, ttl) {
  try { mkdirSync(PORT_DIR, { recursive: true }); } catch { return true; }       // no /tmp to write: probing alone
  const f = join(PORT_DIR, String(p));
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      writeFileSync(f, `${process.pid} ${Date.now()}\n`, { flag: 'wx' }); HELD.set(f, Date.now());
      if (!exitHook) { exitHook = true; process.on('exit', () => { for (const x of HELD.keys()) dropIfMine(x); }); }
      return true;
    } catch (e) {
      if (e.code !== 'EEXIST') return true;
      if (HELD.has(f) && Date.now() - HELD.get(f) < ttl) return false;           // this process handed it out a moment ago
      if (HELD.has(f)) { HELD.delete(f); try { unlinkSync(f); } catch { /* gone */ } continue; }   // its own, expired: take it back
      let pid = 0; let ts = 0;
      try { [pid, ts] = readFileSync(f, 'utf8').trim().split(' ').map(Number); } catch { /* unreadable: stale */ }
      if (pidAlive(pid) && Date.now() - ts < ttl) return false;                  // somebody alive picked it a moment ago and may not have bound it yet
      try { unlinkSync(f); } catch { /* somebody else stole it first */ }           // a dead holder's leftover: take it over, once
    }
  }
  return false;
}
/** Give a port back before the process ends (a long story that is done with its hub). */
export function releasePort(p) { const f = join(PORT_DIR, String(p)); if (HELD.delete(f)) dropIfMine(f); }

/**
 * A port of [lo, hi] (loopback) that is free right now and that no other test process of this container was handed a moment ago — the container is shared by several builders running tests at once, so a hard-coded
 * port WILL collide one day, and so will "the first free one" when everybody scans from the same end. The scan starts at a random place, a lock file per port reserves it for this process until it exits
 * (a dead process's leftover is taken over), and a bind-and-close probe checks it. `skip` lists ports this run already took. (A tiny window remains for programs that do not use this helper; callers bind at once.)
 */
export async function freePort(lo, hi, skip = [], { ttlMs = TTL_MS } = {}) {
  const span = hi - lo + 1; const start = Math.floor(Math.random() * span);
  for (let k = 0; k < span; k++) {
    const p = lo + ((start + k) % span);
    if (skip.includes(p)) continue;
    if (!claimPort(p, ttlMs)) continue;
    const ok = await new Promise((resolve) => { const srv = createServer(); srv.once('error', () => resolve(false)); srv.listen(p, '127.0.0.1', () => srv.close(() => resolve(true))); });
    if (ok) return p;
    releasePort(p);
  }
  throw new Error(`no free port in ${lo}–${hi}: another test run is using the whole range`);
}
