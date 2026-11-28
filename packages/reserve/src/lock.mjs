// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// O_EXCL lockfiles (pid + start time + process start identity). A lock is never taken from a live holder:
//  · same host, holder verifiably gone (no such pid, or the pid now belongs to a different process) → stale at once
//  · unreadable / foreign-host lock → stale only after `staleMs` (default 5 min) and only then is it replaced
//  · holder alive → never stale, however old (age alone steals nothing)
import { constants as C, readFileSync } from 'node:fs';
import { mkdir, open, readFile, stat, unlink } from 'node:fs/promises';
import { hostname } from 'node:os';
import { dirname } from 'node:path';
import { randomBytes } from 'node:crypto';
import { ReserveError, sleep } from './util.mjs';

export const LOCK_STALE_MS = 5 * 60 * 1000;

/** Linux: field 22 of /proc/<pid>/stat (start time in ticks since boot) — identifies a process beyond its pid. */
export function procStart(pid) {
  try {
    const raw = readFileSync(`/proc/${pid}/stat`, 'utf8');
    const after = raw.slice(raw.lastIndexOf(')') + 2).split(' ');
    return after[19] ?? null;
  } catch { return null; }
}

export function pidAlive(pid) {
  try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; }
}

/** Is this lock record verifiably held by nobody? */
export function holderGone(info, { host = hostname() } = {}) {
  if (!info || typeof info.pid !== 'number' || info.host !== host) return false; // cannot verify → not "gone"
  if (!pidAlive(info.pid)) return true;
  if (info.proc_start != null) {
    const now = procStart(info.pid);
    if (now != null && now !== info.proc_start) return true; // pid reused by another process
  }
  return false;
}

async function readInfo(path) {
  try {
    const info = JSON.parse(await readFile(path, 'utf8'));
    return info && typeof info === 'object' ? info : null;
  } catch { return null; }
}

/** One look at a lock file: its bytes, the parsed record, and the identity of the file itself (so "the record I judged stale" can be told from "a fresh one"). */
async function readRecord(path) {
  let fh;
  try { fh = await open(path, 'r'); } catch (e) { if (e.code === 'ENOENT') return null; throw e; }
  try {
    const st = await fh.stat();
    const raw = await fh.readFile('utf8');
    let info = null;
    try { const j = JSON.parse(raw); if (j && typeof j === 'object') info = j; } catch { /* a torn or foreign file */ }
    return { raw, info, ino: st.ino, mtimeMs: st.mtimeMs };
  } finally { await fh.close(); }
}

/** Is this record verifiably held by nobody (or unverifiable and old)? A live holder is never stale, however old. */
function judgeStale(rec, { host, now, staleMs }) {
  if (!rec) return false;
  if (rec.info && holderGone(rec.info, { host })) return true;
  const born = rec.info && Number.isFinite(rec.info.start_ms) ? rec.info.start_ms : rec.mtimeMs;
  const unverifiable = !rec.info || rec.info.host !== host;
  return unverifiable && now() - born > staleMs;
}

const STEAL_GUARD_STALE_MS = 30_000;

/**
 * Replace a stale lock — SERIALISED (finding RES-2). Two processes that both judged the same stale record stale used to rename "whatever is at the
 * path now" away, so the slower one removed the FRESH lock the faster one had just created (two holders). Now stealing takes a short O_EXCL guard
 * (`<lock>.steal`), re-reads the lock under it, and removes it only if it is still the very record that was judged stale (same bytes, same inode).
 * Returns true if the stale record was removed, false if someone else changed or is changing it (the caller simply loops).
 */
async function stealStale(path, observed, { host, now, onSteal }) {
  const guardPath = `${path}.steal`;
  const gtoken = randomBytes(8).toString('hex');
  let gfh;
  try {
    gfh = await open(guardPath, C.O_WRONLY | C.O_CREAT | C.O_EXCL, 0o600);
    await gfh.writeFile(JSON.stringify({ pid: process.pid, host, start_ms: now(), proc_start: procStart(process.pid), token: gtoken }));
    await gfh.close();
  } catch (e) {
    if (gfh) { await gfh.close().catch(() => {}); await unlink(guardPath).catch(() => {}); }
    if (e.code !== 'EEXIST') throw e;
    // another stealer is inside its few-microsecond critical section — unless it died inside it
    const g = await readRecord(guardPath);
    if (judgeStale(g, { host, now, staleMs: STEAL_GUARD_STALE_MS })) await unlink(guardPath).catch(() => {});
    return false;
  }
  try {
    const cur = await readRecord(path);
    if (!cur || cur.raw !== observed.raw || cur.ino !== observed.ino) return false; // replaced (or already gone): not ours to remove
    await unlink(path);
    if (onSteal) onSteal({ previous_pid: observed.info?.pid ?? null });
    return true;
  } finally {
    const g = await readRecord(guardPath);
    if (g?.info?.token === gtoken) await unlink(guardPath).catch(() => {});
  }
}

export async function acquireLock(path, { staleMs = LOCK_STALE_MS, waitMs = 0, retryMs = 15, now = Date.now, host = hostname(), onSteal } = {}) {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  const token = randomBytes(8).toString('hex');
  const record = { pid: process.pid, host, start_ms: now(), proc_start: procStart(process.pid), token };
  const deadline = Date.now() + waitMs;
  for (;;) {
    let fh;
    try {
      fh = await open(path, C.O_WRONLY | C.O_CREAT | C.O_EXCL, 0o600);
      await fh.writeFile(JSON.stringify(record));
      await fh.sync();
      await fh.close();
      return { path, token, release: () => releaseLock(path, token) };
    } catch (e) {
      if (fh) { await fh.close().catch(() => {}); await unlink(path).catch(() => {}); }
      if (e.code !== 'EEXIST') throw e;
    }
    // somebody holds it — is that holder real?
    const seen = await readRecord(path);
    if (!seen) continue; // it vanished between our attempt and our look: try to take it
    if (judgeStale(seen, { host, now, staleMs })) {
      if (await stealStale(path, seen, { host, now, onSteal })) continue;
    }
    if (Date.now() >= deadline) throw new ReserveError('busy', 'another operation holds this lock', { holder_pid: seen?.info?.pid ?? null });
    await sleep(retryMs);
  }
}

export async function releaseLock(path, token) {
  const info = await readInfo(path);
  if (info && info.token !== token) return false; // someone replaced a stale lock of ours: never delete theirs
  try { await unlink(path); return true; } catch (e) { if (e.code === 'ENOENT') return false; throw e; }
}

/** Read-only peek: is the lock currently held by a live (or unverifiable, not-yet-stale) holder? */
export async function lockHeld(path, { staleMs = LOCK_STALE_MS, now = Date.now, host = hostname() } = {}) {
  const info = await readInfo(path);
  let exists = true;
  try { await stat(path); } catch { exists = false; }
  if (!exists) return false;
  if (info && holderGone(info, { host })) return false;
  const unverifiable = !info || info.host !== host;
  if (unverifiable) {
    let born = info && Number.isFinite(info.start_ms) ? info.start_ms : null;
    if (born === null) { try { born = (await stat(path)).mtimeMs; } catch { born = null; } }
    if (born !== null && now() - born > staleMs) return false;
  }
  return true;
}

export async function withLock(path, opts, fn) {
  const lock = await acquireLock(path, opts);
  try { return await fn(lock); } finally { await lock.release().catch(() => {}); }
}
