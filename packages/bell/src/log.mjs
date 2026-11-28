// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// Structured, PII-free logging (bell law 10): a log line may carry a session_ref (sha256), a seq, a duration, a state, a status code —
// never visitor text, never a key, never model output. The guard is STRUCTURAL: only allow-listed field names survive, and only short
// token-shaped values (anything else becomes "[redacted]"). Errors are logged by `code` only, never by message.

const ALLOWED = new Set([
  'hub', 'seq', 'session_ref', 'agent', 'face', 'state', 'prev_state', 'ms', 'status', 'code', 'count', 'reason', 'attempt', 'retry_ms',
  'pid', 'port', 'loopback', 'stopped', 'kind', 'n', 'id', 'age_s', 'paid', 'door', 'mode', 'dropped', 'cap',
]);
const VALUE_RE = /^[A-Za-z0-9_.:@/+-]{0,80}$/; // a token, not a sentence
const EV_RE = /^[a-z0-9_.-]{1,40}$/;

/** Reduce arbitrary fields to what is safe to write. Pure. */
export function sanitizeLog(ev, fields = {}) {
  const o = { ev: EV_RE.test(String(ev)) ? String(ev) : 'event' };
  let dropped = 0;
  for (const [k, v] of Object.entries(fields || {})) {
    if (!ALLOWED.has(k)) { dropped++; continue; }
    if (typeof v === 'number') o[k] = Number.isFinite(v) ? v : null;
    else if (typeof v === 'boolean' || v === null) o[k] = v;
    else if (typeof v === 'string' && VALUE_RE.test(v)) o[k] = v;
    else o[k] = '[redacted]';
  }
  if (dropped) o.dropped = dropped;
  return o;
}

/** An error's stable code, or a generic word — never its message (messages can carry URLs, paths or text). */
export const errCode = (e) => {
  const c = e && (e.code || e.name);
  return typeof c === 'string' && /^[A-Za-z0-9_.:-]{1,48}$/.test(c) ? c : 'error';
};

/** JSON-lines to stderr (or any sink). */
export function createLogger({ sink = (line) => process.stderr.write(line + '\n'), now = () => Date.now() } = {}) {
  return (obj) => sink(JSON.stringify({ ts: new Date(now()).toISOString(), ...obj }));
}
