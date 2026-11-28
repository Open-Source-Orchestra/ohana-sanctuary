// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// Every sentence the bell speaks on its own (hold-note, soft-ack, refusals) — fixed text, never built from visitor words (so a visitor
// cannot make the bell say anything). The owner may translate them in bell.config.json "strings". {name} is the only placeholder.
import { clean } from './util.mjs';

export const DEFAULT_STRINGS = Object.freeze({
  waking: '🛕 {name} is waking — one moment',
  working: '🛕 still on it — one more moment…',
  rate: '🛕 That is a lot of messages at once — please wait a minute, then try again.',
  wakes: '🛕 The desk has had many wake-ups this hour — please try again a little later. Your message is saved.',
  budget: '🛕 That was more than this desk can answer in one sitting. Please try something shorter or simpler.',
  capacity: '🛕 This desk has answered as much as it may for now — for everyone, not just you. Your message is saved; please try again a little later.',
  timeout: '🛕 This took longer than the desk is allowed to think. Your message is saved; please try again in a moment.',
  paused: '🛕 {name} is paused for care right now. Your message is saved.',
  unrouted: '🛕 No agent is attached to this door right now. Your message is saved.',
  quiet: '🛕 {name} is resting for quiet hours — please try again later. Your message is saved.',
  retired: '🛕 {name} has retired and no longer answers here.',
  busy: '🛕 {name} is settling down for a rest — please try again in a moment.',
  error: '🛕 Something went wrong on the desk side. Your message is saved; please try again in a moment.',
});

export function mergeStrings(over = {}) {
  const out = { ...DEFAULT_STRINGS };
  for (const [k, v] of Object.entries(over || {})) {
    if (!Object.hasOwn(DEFAULT_STRINGS, k)) throw new Error(`unknown string "${k}"`);
    const c = clean(v, 300);
    if (!c) throw new Error(`string "${k}" must not be empty`);
    out[k] = c;
  }
  return out;
}

/** {name} → the agent's display name (from the Reserve's public view, never from the visitor) */
export const say = (strings, key, name = 'The agent') => strings[key].replaceAll('{name}', clean(name, 60) || 'The agent');
