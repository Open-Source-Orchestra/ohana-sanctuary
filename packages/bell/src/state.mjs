// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// Bell law 9 — CURSOR SAFETY. Restart never replays history and never skips a visitor.
//
// The persisted cursor is a LOW-WATERMARK: the highest hub seq such that every visitor line up to it is DONE (answered, deliberately
// refused, or dropped as stale). Lines above it that finished out of order are remembered in `done`. A line is marked done only after its
// reply was posted — so a crash mid-flight replays exactly the unfinished lines (the hub makes the replay harmless: replies carry
// reply_to and are idempotent there). No visitor text is ever written here: only seqs, timestamps and hashed session pins.
//
// STALE HUB: a hub that was reset or swapped under this cursor (its seq is BELOW ours) → resume from 0, but skip anything older than the
// newest line we had already handled (floor_ts) — the agent-side twin of the hub's STALE-CURSOR LAW.
import { chmodSync, closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, writeSync } from 'node:fs';
import { join } from 'node:path';
import { BellError } from './util.mjs';

const SPEC = 'ohana-bell-state/0.1';
const MAX_PINS = 5000;

export function openHubState({ dir, hubId, owner }) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  try { chmodSync(dir, 0o700); } catch { /* not ours to chmod (shared parent); the files are 0600 anyway */ }
  const file = join(dir, `${hubId}.state.json`);
  let cursor = 0, lastTs = 0, floorTs = 0;
  let doneAbove = new Set();
  const pins = new Map();
  if (existsSync(file)) {
    let j;
    try { j = JSON.parse(readFileSync(file, 'utf8')); } catch { throw new BellError('E_BAD_STATE', 'the bell state file is not valid JSON — refusing to start (it is never silently reset)'); }
    if (!j || j.spec !== SPEC || j.hub !== hubId || !Number.isInteger(j.cursor) || j.cursor < 0) throw new BellError('E_BAD_STATE', 'the bell state file has an unexpected shape — refusing to start');
    cursor = j.cursor; lastTs = Number(j.last_ts) || 0; floorTs = Number(j.floor_ts) || 0;
    doneAbove = new Set((Array.isArray(j.done) ? j.done : []).filter((x) => Number.isInteger(x) && x > cursor));
    for (const [k, v] of Object.entries(j.pins || {})) if (/^[0-9a-f]{64}$/.test(k) && typeof v === 'string') pins.set(k, v);
  }
  // runtime bookkeeping for THIS run: the lines received and not yet passed by the watermark, in seq order
  const order = [];
  const status = new Map(); // seq → 'pending' | 'done'

  // The FIRST save claims the file (we hold the hub's lock, so the previous owner is finished or gone); every later save first checks that
  // nobody took it over since — a bell that lost its place must stop, not keep writing.
  let claimed = false;
  const ownedByUs = () => {
    if (!existsSync(file)) return true;
    try { return JSON.parse(readFileSync(file, 'utf8')).owner === owner; } catch { return false; }
  };
  function save() {
    if (claimed && !ownedByUs()) throw new BellError('E_LOST_LOCK', 'the state file belongs to another bell; stopping');
    const body = JSON.stringify({ spec: SPEC, hub: hubId, owner, cursor, done: [...doneAbove].sort((a, b) => a - b), last_ts: lastTs, floor_ts: floorTs, pins: Object.fromEntries(pins), updated: new Date().toISOString() });
    const tmp = file + '.tmp';
    const fd = openSync(tmp, 'w', 0o600);
    try { writeSync(fd, body); fsyncSync(fd); } finally { closeSync(fd); }
    chmodSync(tmp, 0o600);
    renameSync(tmp, file);
    claimed = true;
  }
  const advance = () => {
    while (order.length && status.get(order[0]) === 'done') {
      const s = order.shift();
      status.delete(s);
      cursor = Math.max(cursor, s);
      doneAbove.delete(s);
    }
  };
  save(); // claims the file for this owner

  return {
    file,
    /** where the first poll starts */
    get after() { return cursor; },
    get cursor() { return cursor; },
    get floorTs() { return floorTs; },
    get pendingCount() { return order.filter((s) => status.get(s) === 'pending').length; },
    /** a line arrived from the hub; returns 'new' or 'already-done' (finished before a restart) */
    receive(seq) {
      if (status.has(seq)) return 'duplicate';
      order.push(seq);
      if (doneAbove.has(seq)) { status.set(seq, 'done'); advance(); save(); return 'already-done'; }
      status.set(seq, 'pending');
      return 'new';
    },
    /** the line is finished (reply posted / refusal posted / dropped): persist, advance the watermark */
    done(seq, ts = 0) {
      if (status.get(seq) !== 'pending') return;
      status.set(seq, 'done');
      if (ts > lastTs) lastTs = ts;
      if (order[0] !== seq) doneAbove.add(seq);
      advance();
      save();
    },
    /** the hub's seq is below ours: it was reset or swapped. Resume from 0, skipping lines no newer than the last one we handled. */
    resetForStaleHub() {
      cursor = 0; doneAbove.clear(); order.length = 0; status.clear();
      floorTs = lastTs;
      save();
    },
    pinned(sessionRef) { return pins.get(sessionRef) ?? null; },
    pin(sessionRef, slug) {
      if (pins.get(sessionRef) === slug) return;
      pins.set(sessionRef, slug);
      if (pins.size > MAX_PINS) pins.delete(pins.keys().next().value);
      save();
    },
  };
}
