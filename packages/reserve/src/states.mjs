// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// The lifecycle state machine of ohana-reserve/0.1 §1. Anything not in TRANSITIONS is an error (and is logged by the caller).
import { ReserveError } from './util.mjs';

export const STATES = Object.freeze(['active', 'preparing_rest', 'verifying', 'resting', 'waking', 'cold', 'retired', 'quarantined']);

/** What a door may say. Honest labels only: a rest is "going to rest" until the drill passes; a wake is "waking" until probes pass. */
export const PUBLIC_LABEL = Object.freeze({
  active: 'awake',
  preparing_rest: 'going to rest',
  verifying: 'going to rest',
  resting: 'resting',
  waking: 'waking',
  cold: 'asleep (cold)',
  retired: 'retired',
  quarantined: 'paused for care',
});

/** Short beacon words for hub chips (spec §7): awake · waking · resting · paused for care. */
export const BEACON_WORD = Object.freeze({
  active: 'awake',
  preparing_rest: 'resting',
  verifying: 'resting',
  resting: 'resting',
  waking: 'waking',
  cold: 'resting',
  retired: 'retired',
  quarantined: 'paused',
});

export const TRANSITIONS = Object.freeze({
  // active → waking is used only by failover(): the runtime under an awake agent is being replaced
  active: ['preparing_rest', 'waking', 'quarantined'],
  preparing_rest: ['verifying', 'active', 'quarantined'],
  verifying: ['resting', 'active', 'quarantined'],
  // waking → resting|cold is the refusal path (wrong key, capsule unavailable): the state the agent came from
  resting: ['waking', 'cold', 'retired', 'quarantined'],
  waking: ['active', 'resting', 'cold', 'quarantined'],
  cold: ['waking', 'retired', 'quarantined'],
  retired: [],
  quarantined: ['resting', 'active'],
});

export const isState = (s) => STATES.includes(s);
export const canTransition = (from, to) => Boolean(TRANSITIONS[from]?.includes(to));

export function assertTransition(from, to) {
  if (!isState(from) || !isState(to)) throw new ReserveError('illegal_transition', `unknown state in ${from} → ${to}`, { from, to });
  if (!canTransition(from, to)) throw new ReserveError('illegal_transition', `${from} → ${to} is not an allowed transition`, { from, to });
}

/** States in which the agent is not at rest and no new rest may start. */
export const BUSY_STATES = Object.freeze(['preparing_rest', 'verifying', 'waking']);
