// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// Bell law 1 — ONE CONSUMER PER QUEUE. One lock file per hub (O_EXCL, pid + process start identity + token). A live holder is never
// displaced, however old its lock. A holder that is verifiably gone (same host: no such pid, or the pid now belongs to a different
// process) is replaced at once. An unreadable or foreign-host lock is replaced only after `staleMs` without a heartbeat.
// The holder re-checks its own token on every heartbeat and on every state write; a bell that lost its lock stops (it does not keep polling).
import { constants as C, closeSync, openSync, readFileSync, renameSync, statSync, unlinkSync, utimesSync, writeSync } from 'node:fs';
import { hostname } from 'node:os';
import { randomBytes } from 'node:crypto';
import { BellError } from './util.mjs';

export const LOCK_STALE_MS = 5 * 60 * 1000;

/** Linux: field 22 of /proc/<pid>/stat — identifies a process beyond its pid (null where /proc is unavailable). */
export function procStart(pid) {
  try {
    const raw = readFileSync(`/proc/${pid}/stat`, 'utf8');
    return raw.slice(raw.lastIndexOf(')') + 2).split(' ')[19] ?? null;
  } catch { return null; }
}
export function pidAlive(pid) { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } }

function readLock(path) {
  try {
    const j = JSON.parse(readFileSync(path, 'utf8'));
    return j && typeof j === 'object' ? j : null;
  } catch { return null; }
}
function holderGone(info) {
  if (!info || info.host !== hostname() || !Number.isInteger(info.pid)) return false; // cannot prove anything → not "gone"
  if (!pidAlive(info.pid)) return true;
  const now = procStart(info.pid);
  return !!(info.start && now && info.start !== now); // the pid was reused by a different process
}

/**
 * Take the lock or throw BellError E_BELL_LOCKED. Returns { token, heartbeat(), owns(), release() }.
 * `staleMs` may be lowered in tests; `clock` is only used for the foreign-lock age rule.
 */
export function acquireLock(path, { staleMs = LOCK_STALE_MS, clock = () => Date.now() } = {}) {
  const token = randomBytes(12).toString('hex');
  const record = JSON.stringify({ pid: process.pid, start: procStart(process.pid), host: hostname(), token, created: new Date(clock()).toISOString() });
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const fd = openSync(path, C.O_WRONLY | C.O_CREAT | C.O_EXCL, 0o600);
      try { writeSync(fd, record); } finally { closeSync(fd); }
      break;
    } catch (e) {
      if (e.code !== 'EEXIST') throw new BellError('E_LOCK_IO', `cannot create the lock file (${e.code || 'error'})`);
      const info = readLock(path);
      let stale = holderGone(info);
      if (!stale && (!info || info.host !== hostname())) { // unreadable or foreign: only a long silence frees it
        try { stale = clock() - statSync(path).mtimeMs > staleMs; } catch { stale = false; }
      }
      if (!stale) throw new BellError('E_BELL_LOCKED', 'another bell already consumes this hub (one consumer per queue); refusing to start');
      try { renameSync(path, `${path}.stale.${token}`); unlinkSync(`${path}.stale.${token}`); } catch { /* lost the race: loop and look again */ }
      if (attempt === 2) throw new BellError('E_BELL_LOCKED', 'could not take over a stale lock; refusing to start');
    }
  }
  const owns = () => { const i = readLock(path); return !!i && i.token === token; };
  return {
    token,
    owns,
    heartbeat() { if (!owns()) throw new BellError('E_LOST_LOCK', 'the lock file no longer belongs to this bell; stopping'); try { const t = new Date(); utimesSync(path, t, t); } catch { /* best effort */ } },
    release() { if (owns()) { try { unlinkSync(path); } catch { /* already gone */ } } },
  };
}
