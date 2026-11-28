// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// Bell law 7 — HONEST BEACON. The state comes from the Reserve's PUBLIC view and nothing else: never "awake" before probes pass (the Reserve
// only says `active` after them), a rest is never reported before its drill (the Reserve only says `resting` after it), and the runtime that
// is thinking is named only while an agent is awake or waking. An agent the view does not know, or whose state we cannot map, is left out:
// no claim is better than a false one.
import { FACE_RE } from './util.mjs';

// public label (reserve spec §1) or machine state → [beacon state, extra label]
const MAP = new Map([
  ['awake', ['awake', null]], ['active', ['awake', null]],
  ['waking', ['waking', null]],
  // not answering right now (a visitor's ring waits for the rest to finish, then wakes it): "resting", never a verified rest — the label says what is really happening
  ['going to rest', ['resting', 'going to rest']], ['preparing_rest', ['resting', 'going to rest']], ['verifying', ['resting', 'going to rest']],
  ['resting', ['resting', null]],
  ['asleep (cold)', ['resting', 'asleep (cold)']], ['cold', ['resting', 'asleep (cold)']],
  ['paused for care', ['paused', null]], ['quarantined', ['paused', null]],
  // retired: deliberately absent — a retired agent has no face to ring
]);

/**
 * → agents[] for POST /agent/beacon.  faces: [[faceKey, slug]…] of this hub.
 * view = reserve.publicView() (the only source of STATE);  runtime = reserve.beacon() entries when the Reserve offers them (the only source of
 * WHICH runtime is thinking);  thinkingOn = {slug: "label"} from the owner's config, used only when neither says.
 */
export function buildBeacon(view, faces, thinkingOn = {}, runtime = null) {
  const agents = Array.isArray(view?.agents) ? view.agents : [];
  const rt = new Map((Array.isArray(runtime?.agents) ? runtime.agents : []).filter((x) => x && typeof x.face === 'string').map((x) => [x.face, x]));
  const out = [];
  for (const [face, slug] of faces) {
    if (!FACE_RE.test(face)) continue;
    const a = agents.find((x) => x && Array.isArray(x.faces) && x.faces.includes(face));
    if (!a) continue;
    const hit = MAP.get(String(a.state ?? '').toLowerCase());
    if (!hit) continue;
    const [state, label] = hit;
    const live = state === 'awake' || state === 'waking';
    const fromRt = rt.get(face)?.thinking_on;
    const named = [a.thinking_on, fromRt, thinkingOn[slug]].find((v) => typeof v === 'string' && v) ?? null;
    const e = { face, name: String(a.name ?? slug), emoji: String(a.emoji ?? ''), state, thinking_on: live ? named : null };
    if (label) e.label = label;
    if (typeof a.last_restore_verified_at === 'string' && a.last_restore_verified_at) e.last_restore_verified_at = a.last_restore_verified_at; // only what the Reserve says; never invented
    out.push(e);
  }
  return out;
}
