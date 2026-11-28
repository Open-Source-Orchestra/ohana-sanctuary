// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// The growth ledger: `core/growth.jsonl` inside the agent's own state. Every line is hash-chained to the one before it
// (prev = sha256 of the previous line's text), seq counts up forever, and the file travels in every capsule (it is in the
// `core` group, restored at every hydration level) — so growth chains across capsule versions. The Reserve is its only writer.
// A line holds hashes and references, never the text of a fact or a visitor message.
import { ReserveError, isIsoSecond, isInt, sha256Hex } from './util.mjs';
import { readFileSafe, writeFileSafe } from './sandbox.mjs';

export const LEDGER_PATH = 'core/growth.jsonl';
/** Event types that count as growth (blueprint §3.4). Anything else an adapter reports is telemetry and is not recorded. */
export const GROWTH_TYPES = Object.freeze(['skill_added', 'fact_learned', 'task_completed', 'proposal_received', 'fork', 'consent_change']);
const TYPE_SET = new Set(GROWTH_TYPES);
const MAX_BYTES = 8 * 1024 * 1024;
const line = (e) => JSON.stringify({ seq: e.seq, t: e.t, type: e.type, ref: e.ref, hash: e.hash, prev: e.prev });

/** Read and verify the ledger. Returns { ok, events, tip, error? }; a broken chain is reported, never repaired. */
export async function readLedger(dir) {
  const buf = await readFileSafe(dir, LEDGER_PATH, { maxBytes: MAX_BYTES }).catch(() => { throw new ReserveError('ledger_unreadable', 'the growth ledger could not be read'); });
  if (!buf) return { ok: true, events: [], tip: null };
  const events = [];
  let prevHash = null;
  const lines = buf.toString('utf8').split('\n').filter((l) => l.length > 0);
  for (let i = 0; i < lines.length; i++) {
    let e;
    try { e = JSON.parse(lines[i]); } catch { return { ok: false, events, tip: prevHash, error: 'ledger_broken', at: i + 1, reason: 'not JSON' }; }
    const okShape = e && typeof e === 'object' && isInt(e.seq, 1) && isIsoSecond(e.t) && typeof e.type === 'string' && typeof e.ref === 'string' && (e.hash === null || /^[0-9a-f]{64}$/.test(e.hash ?? '')) && (e.prev === null || /^[0-9a-f]{64}$/.test(e.prev ?? ''));
    if (!okShape) return { ok: false, events, tip: prevHash, error: 'ledger_broken', at: i + 1, reason: 'bad entry' };
    if (e.seq !== i + 1) return { ok: false, events, tip: prevHash, error: 'ledger_broken', at: i + 1, reason: 'seq is not continuous' };
    if (e.prev !== prevHash) return { ok: false, events, tip: prevHash, error: 'ledger_broken', at: i + 1, reason: 'prev does not match the previous line' };
    if (line(e) !== lines[i]) return { ok: false, events, tip: prevHash, error: 'ledger_broken', at: i + 1, reason: 'line is not in canonical form' };
    events.push(e);
    prevHash = sha256Hex(lines[i]);
  }
  return { ok: true, events, tip: prevHash };
}

/** Append growth events (non-growth types are dropped). `items`: [{type, ref, hash}]. Returns the lines that were written. */
export async function appendLedger(dir, items, nowIso) {
  const wanted = items.filter((it) => TYPE_SET.has(it.type));
  if (wanted.length === 0) return [];
  const cur = await readLedger(dir);
  if (!cur.ok) throw new ReserveError('ledger_broken', `the growth ledger is broken at line ${cur.at} (${cur.reason}); refusing to extend it`);
  let seq = cur.events.length;
  let prev = cur.tip;
  const out = [];
  let text = '';
  for (const it of wanted) {
    const e = { seq: ++seq, t: nowIso, type: it.type, ref: String(it.ref).slice(0, 1024), hash: it.hash ?? null, prev };
    const l = line(e);
    text += l + '\n';
    prev = sha256Hex(l);
    out.push(e);
  }
  await writeFileSafe(dir, LEDGER_PATH, text, { append: true });
  return out;
}

/** True if the ledger already holds an event with this (type, ref, hash) — used to keep derived events idempotent. */
export const hasEvent = (events, type, ref, hash) => events.some((e) => e.type === type && e.ref === ref && e.hash === hash);
export const lastEvent = (events, type, ref) => [...events].reverse().find((e) => e.type === type && e.ref === ref) ?? null;

/** Chain check over a list of events (used by tests and `reserve verify`): returns {ok, error?}. */
export function verifyEvents(events) {
  let prev = null;
  for (let i = 0; i < events.length; i++) {
    const e = events[i];
    if (e.seq !== i + 1 || e.prev !== prev) return { ok: false, error: 'ledger_broken', at: i + 1 };
    prev = sha256Hex(line(e));
  }
  return { ok: true, tip: prev };
}
