// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
//
// Consent engine — PIT Standard V2 §2.4 (law L8: consent before people).
//
//   private → notes_only → consent_confirmed_media_not_attached → published_with_consent      revoked (from any state)
//
// * Five states, a fixed transition table, and `canPublish(item)` — the ONE question every generator and page asks.
// * `revoked` is terminal: a later change of heart is a NEW item with a new record, never a quiet un-revoke.
// * Revocation keeps the *fact* (who, when, that it happened) and never the media.
// * Everything here is pure: no clock, no disk. Callers pass `at` (an ISO time) so results are reproducible.
import { isDate, isDateTime } from './schema.mjs';

export const CONSENT_STATES = Object.freeze(['private', 'notes_only', 'consent_confirmed_media_not_attached', 'published_with_consent', 'revoked']);
export const PUBLISHED = 'published_with_consent';

/** from → allowed targets. `published → consent_confirmed…` is "media taken offline, the yes still stands". */
export const TRANSITIONS = Object.freeze({
  private: Object.freeze(['notes_only', 'consent_confirmed_media_not_attached', 'published_with_consent', 'revoked']),
  notes_only: Object.freeze(['consent_confirmed_media_not_attached', 'published_with_consent', 'revoked']),
  consent_confirmed_media_not_attached: Object.freeze(['published_with_consent', 'revoked']),
  published_with_consent: Object.freeze(['consent_confirmed_media_not_attached', 'revoked']),
  revoked: Object.freeze([])
});

export class ConsentError extends Error {
  constructor(message, code) { super(message); this.name = 'ConsentError'; this.code = code; }
}

export const isState = (s) => typeof s === 'string' && CONSENT_STATES.includes(s);
export const canTransition = (from, to) => isState(from) && isState(to) && TRANSITIONS[from].includes(to);

/** States whose existence (a title, notes) may appear on a public surface. `private` never does. */
export const isPublicState = (s) => isState(s) && s !== 'private';
/** States that may carry media pointers. Only one. */
export const mayCarryMedia = (s) => s === PUBLISHED;

const isTime = (s) => typeof s === 'string' && (isDateTime(s) || isDate(s));
const nonEmpty = (s, max = 200) => typeof s === 'string' && s.trim().length > 0 && s.length <= max;

/**
 * Why (not) publishable — the single source of truth for `canPublish`.
 * `item` is any object carrying { state, consent:{confirmedBy, confirmedAt}, history? } (a ledger entry or a joined item).
 */
export function explainPublish(item) {
  const reasons = [];
  if (item === null || typeof item !== 'object' || Array.isArray(item)) return { ok: false, reasons: ['not an item'] };
  if (item.state !== PUBLISHED) reasons.push(`state is ${JSON.stringify(item.state)}, not "${PUBLISHED}"`);
  const c = item.consent;
  if (c === null || typeof c !== 'object' || Array.isArray(c)) reasons.push('no consent record');
  else {
    if (!nonEmpty(c.confirmedBy)) reasons.push('consent.confirmedBy (who said yes) is missing');
    if (!isTime(c.confirmedAt)) reasons.push('consent.confirmedAt (when) is missing or not an ISO date');
  }
  if (Array.isArray(item.history) && item.history.length) {
    const last = item.history[item.history.length - 1];
    if (!last || last.state !== item.state) reasons.push('history does not end in the current state');
    if (item.history.some((h) => h && h.state === 'revoked')) reasons.push('history contains a revocation (revoked is terminal)');
  }
  return { ok: reasons.length === 0, reasons };
}
/** The one question: may this item's media be published? Never throws; garbage ⇒ false. */
export function canPublish(item) { try { return explainPublish(item).ok; } catch { return false; } }

/** A ledger entry: the consent record of one item. `confirmation` = { confirmedBy, confirmedAt, line?, home? }. */
export function newEntry(id, { state = 'private', at, by, note, confirmation } = {}) {
  if (!isState(state)) throw new ConsentError(`unknown consent state: ${JSON.stringify(state)}`, 'unknown_state');
  const base = { id, state: 'private', consent: {}, history: [] };
  const opened = step(base, 'private', { at, by, note });
  if (state === 'private') return opened;
  return transition(opened, state, { at, by, note, confirmation });
}

function step(entry, to, { at, by, note }) {
  if (!isTime(at)) throw new ConsentError('a transition needs an ISO time (`at`)', 'missing_time');
  const rec = { state: to, at };
  if (by !== undefined && by !== null && by !== '') { if (!nonEmpty(by, 120)) throw new ConsentError('`by` must be a short text', 'bad_by'); rec.by = String(by); }
  if (note !== undefined && note !== null && note !== '') { if (!nonEmpty(note, 400)) throw new ConsentError('`note` must be a short text', 'bad_note'); rec.note = String(note); }
  return { ...entry, state: to, history: [...entry.history, rec] };
}

/**
 * Move an entry along the table. Returns a NEW entry (the input is never mutated). Throws ConsentError:
 *   illegal_transition · missing_confirmation · missing_time · unknown_state
 */
export function transition(entry, to, { at, by, note, confirmation } = {}) {
  if (!isState(to)) throw new ConsentError(`unknown consent state: ${JSON.stringify(to)}`, 'unknown_state');
  if (!entry || !isState(entry.state)) throw new ConsentError('the entry has no valid current state', 'unknown_state');
  if (!canTransition(entry.state, to)) throw new ConsentError(`illegal transition ${entry.state} → ${to}${entry.state === 'revoked' ? ' (revoked is terminal: a new yes is a new item)' : ''}`, 'illegal_transition');
  let consent = entry.consent;
  if (to === 'consent_confirmed_media_not_attached' || to === PUBLISHED) {
    const merged = { ...(entry.consent || {}), ...(confirmation || {}) };
    if (!nonEmpty(merged.confirmedBy) || !isTime(merged.confirmedAt)) throw new ConsentError(`${to} needs the yes on record: confirmation { confirmedBy, confirmedAt }`, 'missing_confirmation');
    consent = { confirmedBy: String(merged.confirmedBy), confirmedAt: String(merged.confirmedAt) };
    if (nonEmpty(merged.line, 600)) consent.line = String(merged.line);
    if (nonEmpty(merged.home, 400)) consent.home = String(merged.home);
  }
  if (to === 'revoked') {
    // the fact stays; the yes (names, wording) does not need to
    consent = { revokedAt: at };
    if (!nonEmpty(by, 120)) throw new ConsentError('a revocation records who asked (`by`: a given name, a role, or "owner")', 'missing_by');
  }
  const next = step({ ...entry, consent }, to, { at, by, note });
  return next;
}

/** Strip names from a revoked entry on request (`scrub`): history keeps states and times only. */
export function scrub(entry) {
  if (!entry || entry.state !== 'revoked') throw new ConsentError('only a revoked entry can be scrubbed', 'illegal_scrub');
  return { ...entry, consent: { revokedAt: entry.consent?.revokedAt }, history: entry.history.map((h) => ({ state: h.state, at: h.at })) };
}

/** Replay a stored history against the table: catches hand-edited ledgers (a published item with no yes, a skipped lock…). */
export function checkHistory(entry) {
  const errors = [];
  if (!entry || typeof entry !== 'object') return { ok: false, errors: ['entry is not an object'] };
  const h = entry.history;
  if (!Array.isArray(h) || h.length === 0) return { ok: false, errors: ['history is empty'] };
  if (h[0].state !== 'private') errors.push('history must begin with "private"');
  for (let i = 1; i < h.length; i++) {
    if (!canTransition(h[i - 1].state, h[i].state)) errors.push(`illegal step ${h[i - 1].state} → ${h[i].state} at history[${i}]`);
    if (!isTime(h[i].at) || (isTime(h[i - 1].at) && Date.parse(h[i].at) < Date.parse(h[i - 1].at))) errors.push(`history[${i}].at is missing or goes back in time`);
  }
  if (h[h.length - 1].state !== entry.state) errors.push('history does not end in the current state');
  if ((entry.state === PUBLISHED || entry.state === 'consent_confirmed_media_not_attached') && !explainConfirmation(entry.consent)) errors.push(`${entry.state} without a complete yes on record`);
  return { ok: errors.length === 0, errors };
}
const explainConfirmation = (c) => !!c && typeof c === 'object' && nonEmpty(c.confirmedBy) && isTime(c.confirmedAt);

/** Honest, human labels. Never colour alone: every state has words and a glyph. */
export const LABELS = Object.freeze({
  private: { glyph: '🔒', short: 'Private', long: 'This recording is private. Nothing about it is shown here.' },
  notes_only: { glyph: '✎', short: 'Notes only', long: 'Public-safe notes exist. There is no recording here.' },
  consent_confirmed_media_not_attached: { glyph: '◐', short: 'Consent confirmed · not hosted yet', long: 'Everyone has said yes. The recording is not hosted here yet, so it cannot be played.' },
  published_with_consent: { glyph: '✓', short: 'Published with consent', long: 'Published with the consent of everyone in it.' },
  revoked: { glyph: '✕', short: 'Taken down on request', long: 'Taken down at someone’s request. The ledger keeps the fact of the takedown, never the recording.' }
});
export const labelFor = (state) => LABELS[state] || { glyph: '?', short: 'State unknown', long: 'The state of this item is not recognised, so nothing is shown.' };
