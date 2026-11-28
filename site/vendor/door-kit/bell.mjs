// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// bell/bell.config.json (spec/bell-0.1.md §3), generated from ohana.config.json. The bell's own strict parser (packages/bell) is the judge:
// `ohana doctor` runs it over this file. PURE: no node:, no fs, no process.
//
// Kit-owned fields (rewritten from ohana.config.json on every run): spec · reserve · hubs[main].{url, key_file, door, default, faces}.
// Owner-tuned fields are KEPT when the file already has them: poll · limits · stop_file · cursor_dir · user_agent · beacon · strings · max_* ·
// typing_refresh_ms · tick_ms · hubs[main].{wake, soft_ack_ms, idle_rest_s}. Paths are relative to the config's own folder (bell's rule).
// A KEY is never a value here: `key_file` names a 0600 file (bell/.hub-key), created by `ohana hub dev`, never printed.
import { hostOf } from './config.mjs';
import { normalizeRel, dirname, relative } from './path.mjs';
import { jsonText } from './agents.mjs';

export const BELL_SPEC = 'ohana-bell/0.1';
const isObj = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
const KEPT_TOP = ['poll', 'limits', 'stop_file', 'cursor_dir', 'user_agent', 'beacon', 'strings', 'max_parallel', 'max_message_age_s', 'typing_refresh_ms', 'tick_ms'];

/** → { text, note }  (`text` is null, with a note, when the door cannot have a bell yet) */
export function buildBellConfig(config, existingText) {
  if (!config.agents.length) return { text: null, note: 'bell/bell.config.json not written: no agent yet (add one with `ohana agent new <slug>`)' };
  if (!config.chat.hub) return { text: null, note: 'bell/bell.config.json not written: chat.hub is not set (a deployed https hub, or http://127.0.0.1:<port> for `ohana hub dev`)' };
  const def = config.agents.find((a) => a.default) || config.agents[0];
  const path = normalizeRel(config.chat.bell) || 'bell/bell.config.json';
  const dir = dirname(path);
  let prev = null;
  try { prev = existingText ? JSON.parse(existingText) : null; } catch (e) { prev = null; }
  const prevHub = prev && Array.isArray(prev.hubs) ? prev.hubs.find((h) => isObj(h) && h.id === 'main') : null;
  const faces = {};
  for (const a of config.agents) faces[a.face] = a.slug;
  const hub = {
    id: 'main',
    url: config.chat.hub,
    key_file: '.hub-key',
    door: hostOf(config.site.origin),
    default: def.slug,
    faces,
    wake: isObj(prevHub && prevHub.wake) ? prevHub.wake : { hydrate: 'project', budget: { max_turns: 6, max_ms: 60000, max_cost_cents: 50 } },
    soft_ack_ms: Number.isInteger(prevHub && prevHub.soft_ack_ms) ? prevHub.soft_ack_ms : 90000,
    idle_rest_s: Number.isInteger(prevHub && prevHub.idle_rest_s) ? prevHub.idle_rest_s : config.sanctuary.rest.idle_s,
  };
  const out = {
    spec: BELL_SPEC,
    reserve: relative(dir, normalizeRel(config.sanctuary.dir) + '/reserve'),
    hubs: [hub],
    poll: isObj(prev && prev.poll) ? prev.poll : { wait_s: 20, backoff_ms: [1000, 2000, 5000, 15000] },
    limits: isObj(prev && prev.limits) ? prev.limits : { wakes_per_hour: 30, messages_per_session_per_min: 15 },
    stop_file: typeof (prev && prev.stop_file) === 'string' ? prev.stop_file : 'STOP',
    cursor_dir: typeof (prev && prev.cursor_dir) === 'string' ? prev.cursor_dir : '.cursors',
  };
  if (prev) for (const k of KEPT_TOP) if (k in prev && !(k in out)) out[k] = prev[k];
  return { text: jsonText(out), note: null };
}
