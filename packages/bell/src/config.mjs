// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// bell.config.json (spec/bell-0.1.md §3), validated STRICTLY: unknown keys, out-of-range numbers, a non-https hub, a "full" hydration
// request, or anything that looks like a secret ⇒ refuse with E_CONFIG. Keys are never config values — only `key_file` paths.
// Relative paths resolve against the config file's own directory.
import { readFileSync, statSync } from 'node:fs';
import { dirname, isAbsolute, resolve } from 'node:path';
import { BellError, FACE_RE, HUB_ID_RE, SLUG_RE, isSafeHubUrl } from './util.mjs';
import { CAP_FIELDS, CAP_LIMITS, CEILINGS, DEFAULT_CAPS } from './limits.mjs';
import { mergeStrings } from './strings.mjs';

export const SPEC = 'ohana-bell/0.1';
export const DEFAULT_USER_AGENT = 'ohana-bell/0.1 (+https://github.com/Open-Source-Orchestra/ohana-sanctuary)';
const SECRET_NAME = /(^|[_-])(key|secret|token|password|passphrase|seed|mnemonic|credential)s?$/i;
const TOP = new Set(['spec', 'reserve', 'hubs', 'poll', 'limits', 'stop_file', 'cursor_dir', 'user_agent', 'beacon', 'strings', 'max_parallel', 'max_message_age_s', 'typing_refresh_ms', 'tick_ms']);
const HUB = new Set(['id', 'url', 'key_file', 'door', 'default', 'faces', 'wake', 'soft_ack_ms', 'idle_rest_s']);

const bad = (msg) => { throw new BellError('E_CONFIG', 'bell.config: ' + msg); };
const int = (v, name, lo, hi, d) => {
  if (v === undefined) { if (d === undefined) bad(`${name} is required`); return d; }
  if (!Number.isInteger(v) || v < lo || v > hi) bad(`${name} must be an integer ${lo}–${hi}`);
  return v;
};
const only = (obj, allowed, where) => { for (const k of Object.keys(obj)) if (!allowed.has(k)) bad(`unknown key "${k}" in ${where}`); };

/** a key-shaped VALUE anywhere in the config is refused: 40+ hex/base64 characters in a row (paths, URLs and the UA are exempt by name) */
const PATHY = new Set(['key_file', 'stop_file', 'cursor_dir', 'reserve', 'url', 'user_agent']);
function scanSecrets(v, path = '', name = '') {
  if (typeof v === 'string') {
    if (!PATHY.has(name) && /[A-Za-z0-9+/_-]{40,}={0,2}/.test(v)) bad(`${path || 'a value'} looks like a secret; keys belong in a 0600 key file`);
  } else if (Array.isArray(v)) v.forEach((x, i) => scanSecrets(x, `${path}[${i}]`, name));
  else if (v && typeof v === 'object') {
    for (const [k, x] of Object.entries(v)) {
      if (typeof x === 'string' && x !== '' && SECRET_NAME.test(k) && k !== 'key_file') bad(`"${path}${path ? '.' : ''}${k}" is a secret-looking field; keys belong in a 0600 key file referenced by key_file`);
      scanSecrets(x, `${path}${path ? '.' : ''}${k}`, k);
    }
  }
}

/** limits.hub_caps / limits.agent_caps (PAʻA HUB-4): { hour:{max_asks,max_turns,max_ms,max_cost_cents}, day:{…} }; a part not named keeps its (finite) default; the day is never below the hour */
function parseCaps(raw, defaults, where) {
  if (raw === undefined) return structuredClone(defaults);
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) bad(`${where} must be an object { hour, day }`);
  only(raw, new Set(['hour', 'day']), where);
  const out = {};
  for (const w of ['hour', 'day']) {
    const c = raw[w] ?? {};
    if (!c || typeof c !== 'object' || Array.isArray(c)) bad(`${where}.${w} must be an object`);
    only(c, new Set(CAP_FIELDS), `${where}.${w}`);
    out[w] = {};
    for (const k of CAP_FIELDS) out[w][k] = int(c[k], `${where}.${w}.${k}`, 0, CAP_LIMITS[k], defaults[w][k]);
  }
  for (const k of CAP_FIELDS) if (out.hour[k] > out.day[k]) bad(`${where}: hour.${k} (${out.hour[k]}) is above day.${k} (${out.day[k]}) — an hour cannot hold more than its day`);
  return { hour: Object.freeze(out.hour), day: Object.freeze(out.day) };
}

/** → a normalised, frozen config. `baseDir` anchors relative paths. */
export function parseConfig(raw, { baseDir = process.cwd() } = {}) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) bad('must be a JSON object');
  scanSecrets(raw); // first: a secret-looking field deserves the secret message, not "unknown key"
  only(raw, TOP, 'the top level');
  if (raw.spec !== SPEC) bad(`spec must be "${SPEC}"`);
  const P = (p, name) => { if (typeof p !== 'string' || !p || /\u0000/.test(p)) bad(`${name} must be a path`); return isAbsolute(p) ? p : resolve(baseDir, p); };
  if (!Array.isArray(raw.hubs) || raw.hubs.length < 1 || raw.hubs.length > 16) bad('hubs must be an array of 1–16 hubs');
  const ids = new Set();
  const hubs = raw.hubs.map((h, i) => {
    if (!h || typeof h !== 'object' || Array.isArray(h)) bad(`hubs[${i}] must be an object`);
    only(h, HUB, `hubs[${i}]`);
    if (typeof h.id !== 'string' || !HUB_ID_RE.test(h.id)) bad(`hubs[${i}].id must match ${HUB_ID_RE}`);
    if (ids.has(h.id)) bad(`duplicate hub id "${h.id}"`);
    ids.add(h.id);
    if (!isSafeHubUrl(h.url)) bad(`hubs[${i}].url must be https, or http on a literal loopback address (a key must not cross the network in clear)`);
    if (typeof h.door !== 'string' || !/^[a-z0-9]([a-z0-9.-]{0,251}[a-z0-9])?$/.test(h.door)) bad(`hubs[${i}].door must be a lowercase host name`);
    if (typeof h.default !== 'string' || !SLUG_RE.test(h.default)) bad(`hubs[${i}].default must be an agent slug [a-z0-9-]{2,24}`);
    const faces = h.faces ?? {};
    if (!faces || typeof faces !== 'object' || Array.isArray(faces)) bad(`hubs[${i}].faces must be an object`);
    for (const [k, v] of Object.entries(faces)) {
      if (!FACE_RE.test(k) || k !== k.toLowerCase()) bad(`hubs[${i}].faces key "${k}" must match [a-z0-9_-]{1,24}`);
      if (typeof v !== 'string' || !SLUG_RE.test(v)) bad(`hubs[${i}].faces.${k} must be an agent slug`);
    }
    const w = h.wake ?? {};
    if (typeof w !== 'object' || Array.isArray(w)) bad(`hubs[${i}].wake must be an object`);
    only(w, new Set(['hydrate', 'budget']), `hubs[${i}].wake`);
    const hydrate = w.hydrate ?? 'project';
    if (hydrate !== 'core' && hydrate !== 'project') bad(`hubs[${i}].wake.hydrate must be "core" or "project" — a bell may never ask for "full" (only the owner may)`);
    const b = w.budget ?? { max_turns: 6, max_ms: 60000, max_cost_cents: 50 };
    only(b, new Set(['max_turns', 'max_ms', 'max_cost_cents']), `hubs[${i}].wake.budget`);
    const budget = {
      max_turns: int(b.max_turns, 'wake.budget.max_turns', 1, CEILINGS.max_turns),
      max_ms: int(b.max_ms, 'wake.budget.max_ms', 1, CEILINGS.max_ms),
      max_cost_cents: int(b.max_cost_cents, 'wake.budget.max_cost_cents', 1, CEILINGS.max_cost_cents),
    };
    return Object.freeze({
      id: h.id, url: h.url.replace(/\/+$/, ''), key_file: P(h.key_file, `hubs[${i}].key_file`), door: h.door, default: h.default,
      faces: Object.freeze({ ...faces }), wake: Object.freeze({ hydrate, budget: Object.freeze(budget) }),
      soft_ack_ms: int(h.soft_ack_ms, 'soft_ack_ms', 1, 600000, 90000), idle_rest_s: int(h.idle_rest_s, 'idle_rest_s', 1, 7 * 86400, 600),
    });
  });
  const poll = raw.poll ?? {};
  only(poll, new Set(['mode', 'wait_s', 'backoff_ms']), 'poll');
  const mode = poll.mode ?? 'poll';
  if (mode !== 'poll' && mode !== 'push') bad('poll.mode must be "poll" or "push"');
  const backoff = poll.backoff_ms ?? [1000, 2000, 5000, 15000];
  if (!Array.isArray(backoff) || backoff.length < 1 || backoff.length > 8 || !backoff.every((x) => Number.isInteger(x) && x >= 1 && x <= 300000)) bad('poll.backoff_ms must be 1–8 integers 1–300000');
  const limits = raw.limits ?? {};
  only(limits, new Set(['wakes_per_hour', 'messages_per_session_per_min', 'hub_caps', 'agent_caps']), 'limits');
  const beacon = raw.beacon ?? {};
  only(beacon, new Set(['interval_ms', 'thinking_on']), 'beacon');
  const thinking = beacon.thinking_on ?? {};
  if (typeof thinking !== 'object' || Array.isArray(thinking)) bad('beacon.thinking_on must be an object of slug → label');
  for (const [k, v] of Object.entries(thinking)) if (!SLUG_RE.test(k) || typeof v !== 'string' || v.length > 80) bad(`beacon.thinking_on.${k} must be a short label`);
  const ua = raw.user_agent ?? DEFAULT_USER_AGENT;
  if (typeof ua !== 'string' || ua.length > 200 || /[^\x20-\x7e]/.test(ua)) bad('user_agent must be printable ASCII, ≤ 200 characters');
  let strings;
  try { strings = mergeStrings(raw.strings); } catch (e) { bad(String(e.message)); }
  return Object.freeze({
    spec: SPEC,
    reserve: typeof raw.reserve === 'string' ? raw.reserve : null,
    hubs: Object.freeze(hubs),
    // mode "push" (spec §1 GET /agent/ws) is accepted; this build has no WebSocket client yet, so the bell falls back to polling — exactly what the
    // spec says it does on ANY ws failure — and says so once in its log (ev "mode_fallback").
    poll: Object.freeze({ mode, wait_s: int(poll.wait_s, 'poll.wait_s', 0, 45, 20), backoff_ms: Object.freeze([...backoff]) }),
    limits: Object.freeze({
      wakes_per_hour: int(limits.wakes_per_hour, 'limits.wakes_per_hour', 1, 10000, 30), messages_per_session_per_min: int(limits.messages_per_session_per_min, 'limits.messages_per_session_per_min', 1, 600, 15),
      hub_caps: Object.freeze(parseCaps(limits.hub_caps, DEFAULT_CAPS.hub, 'limits.hub_caps')), agent_caps: Object.freeze(parseCaps(limits.agent_caps, DEFAULT_CAPS.agent, 'limits.agent_caps')),
    }),
    stop_file: P(raw.stop_file ?? 'STOP', 'stop_file'),
    cursor_dir: P(raw.cursor_dir ?? '.cursors', 'cursor_dir'),
    user_agent: ua,
    beacon: Object.freeze({ interval_ms: int(beacon.interval_ms, 'beacon.interval_ms', 20, 3600000, 15000), thinking_on: Object.freeze({ ...thinking }) }),
    strings: Object.freeze(strings),
    max_parallel: int(raw.max_parallel, 'max_parallel', 1, 64, 8),
    max_message_age_s: int(raw.max_message_age_s, 'max_message_age_s', 1, 7 * 86400, 10800), // STALE LAW: nothing is answered more than 3 h late
    typing_refresh_ms: int(raw.typing_refresh_ms, 'typing_refresh_ms', 10, 60000, 8000),
    tick_ms: int(raw.tick_ms, 'tick_ms', 10, 600000, 5000),
  });
}

export function loadConfigFile(path) {
  let st;
  try { st = statSync(path); } catch { throw new BellError('E_CONFIG', 'bell.config: cannot read the config file'); }
  if (!st.isFile() || st.size > 65536) throw new BellError('E_CONFIG', 'bell.config: the config file is not a regular file or is too large');
  let raw;
  try { raw = JSON.parse(readFileSync(path, 'utf8')); } catch { throw new BellError('E_CONFIG', 'bell.config: not valid JSON'); }
  return parseConfig(raw, { baseDir: dirname(resolve(path)) });
}
