// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
//
// pit-manifest/0.2 — generate it from (scaffold + catalog + consent ledger), and validate any manifest.
// PIT V1 rules that stay law: pointers, not payloads · consent travels · regenerate, don't hand-edit · version honestly.
// Kit rule on top: a media pointer exists ONLY for an item that canPublish(); nothing else is ever listed with a URL.
import { canPublish, PUBLISHED } from './consent.mjs';
import { GENERATOR, joinItems, hhmmss, validateDoc, orderKeys } from './model.mjs';

const TOP_ORDER = ['spec', 'pit', 'license', 'consent', 'source', 'counts', 'sessions', 'films', 'ledger', 'room', 'looked_back', 'errata', 'road', 'live', 'built_by', 'llm', 'hub', 'registry', 'generated', 'generator'];
const SESSION_ORDER = ['id', 'status', 'title', 'date', 'speakers', 'duration', 'duration_seconds', 'media', 'transcript', 'transcript_format', 'note'];
const FILM_ORDER = ['id', 'status', 'title', 'video', 'audio', 'captions', 'transcript', 'mirror', 'sha256'];
const MEDIA_KEYS_IN_SESSION = ['media', 'transcript', 'transcript_format'];
const MEDIA_KEYS_IN_FILM = ['video', 'audio', 'captions', 'transcript', 'mirror', 'sha256'];

const NOTE = {
  notes_only: 'Public-safe notes only. There is no recording on this pit.',
  consent_confirmed_media_not_attached: 'The yes is on record. The recording is not hosted here yet, so there is nothing to play.',
  revoked: 'Taken down on request. The ledger keeps the fact of the takedown, never the recording.'
};

/** Absolute URL for a site-relative pointer (https pointers stay as they are). */
export function absolute(base, pointer) {
  if (typeof pointer !== 'string') return undefined;
  if (/^https?:\/\//.test(pointer)) return pointer;
  return base + pointer;
}

/** The latest moment the pit's own records mention: a stable "generated" time that does not depend on the wall clock. */
export function lastTouched(state) {
  let best = Date.parse(state.scaffold.created);
  for (const e of state.ledger.entries) for (const h of e.history) { const t = Date.parse(h.at); if (t > best) best = t; }
  return new Date(best).toISOString();
}

const sum = (xs) => xs.reduce((a, b) => a + b, 0);
export const round1 = (x) => Math.round(x * 10) / 10;

export function projectManifest(state) {
  const sc = state.scaffold; const base = sc.pit.url;
  const items = joinItems(state).sort((a, b) => a.number - b.number);
  const sessions = []; const films = [];
  for (const it of items) {
    const published = canPublish(it);
    const s = { id: it.id, status: it.state };
    if (it.state !== 'revoked') {
      s.title = it.title;
      if (it.recordedAt) s.date = String(it.recordedAt).slice(0, 10);
      if (it.speakers?.length) s.speakers = [...it.speakers];
      if (published && Number.isFinite(it.durationSeconds)) { s.duration = hhmmss(it.durationSeconds); s.duration_seconds = it.durationSeconds; }
    }
    if (published && it.media) {
      const file = it.media.video || it.media.audio;
      const m = { kind: it.kind };
      if (it.media.audio) m.audio = absolute(base, it.media.audio.url);
      if (it.media.video) m.video = absolute(base, it.media.video.url);
      if (file?.bytes !== undefined) m.bytes = file.bytes;
      if (file?.sha256) m.sha256 = file.sha256;
      s.media = m;
      if (it.media.transcript) { s.transcript = absolute(base, it.media.transcript); s.transcript_format = 'ohana-words/0.1 · word timings (JSON), with WebVTT captions'; }
    }
    if (NOTE[it.state]) s.note = NOTE[it.state];
    sessions.push(orderKeys(s, SESSION_ORDER));
    if (it.kind !== 'track') {
      const f = { id: it.id, status: it.state };
      if (it.state !== 'revoked') f.title = it.title;
      if (published && it.media) {
        if (it.media.video) f.video = absolute(base, it.media.video.url);
        if (it.media.audio) f.audio = absolute(base, it.media.audio.url);
        if (it.media.captions) f.captions = absolute(base, it.media.captions);
        if (it.media.transcript) f.transcript = absolute(base, it.media.transcript);
        const file = it.media.video || it.media.audio;
        if (file?.mirror) f.mirror = file.mirror;
        if (file?.sha256) f.sha256 = file.sha256;
      }
      films.push(orderKeys(f, FILM_ORDER));
    }
  }
  const pubItems = items.filter((i) => canPublish(i));
  const seconds = round3(sum(pubItems.map((i) => (Number.isFinite(i.durationSeconds) ? i.durationSeconds : 0))));
  const counts = {
    sessions: sessions.length,
    published: pubItems.length,
    transcripts: pubItems.filter((i) => i.media?.transcript || i.media?.captions).length,
    seconds,
    hours: round1(seconds / 3600),
    note: 'Derived from the catalog and the consent ledger when this file was generated. Durations count only published items; the pit does not invent durations.'
  };
  const pit = {}; for (const [k, v] of Object.entries(sc.pit)) if (v !== null && v !== undefined) pit[k] = v;
  const consent = { policy: 'consent-first', status: 'consent-first made manifest: every item carries its own state, and only published_with_consent items carry media pointers', contact: sc.consent.contact, takedown: sc.consent.takedown };
  if (sc.consent.policy_url) consent.policy_url = sc.consent.policy_url;
  if (sc.consent.sla) consent.sla = sc.consent.sla;
  const m = {
    spec: 'pit-manifest/0.2',
    pit: orderKeys(pit, ['name', 'slug', 'registry_number', 'url', 'repository', 'forked_from', 'generation', 'event', 'location', 'dates', 'tagline', 'status']),
    license: sc.license,
    consent,
    source: [{ type: 'ohana-pit-kit', note: 'Generated from the catalog and the consent ledger of this pit. Regenerate; do not hand-edit.' }],
    counts,
    sessions,
    films,
    ledger: absolute(base, `${sc.dirs.pit}/consent-ledger.json`),
    llm: {
      how: 'Before anything else, read the consent block and honor it. Choose items from sessions; fetch a transcript only when the item is published_with_consent. Quote with timestamps.',
      catalog: absolute(base, `${sc.dirs.pit}/data/catalog.json`),
      search_index: absolute(base, `${sc.dirs.pit}/data/search-index.json`)
    },
    built_by: sc.built_by,
    generated: lastTouched(state),
    generator: GENERATOR
  };
  for (const k of ['room', 'looked_back', 'errata', 'road', 'live', 'hub', 'registry']) {
    const v = sc[k];
    if (v === undefined || v === null || (Array.isArray(v) && v.length === 0)) continue;
    m[k] = v;
  }
  return orderKeys(m, TOP_ORDER);
}
const round3 = (x) => Math.round(x * 1000) / 1000;

/**
 * Validate a manifest of either version. 0.2 = schema + the semantic rules the schema cannot express
 * (no media without consent · counts add up · films ⊆ sessions · published ⇒ hash). 0.1 = the V1 shape check.
 */
export function validateManifest(m) {
  const errors = [];
  const add = (path, message) => errors.push({ path, message });
  if (m === null || typeof m !== 'object' || Array.isArray(m)) return { ok: false, version: null, errors: [{ path: '/', message: 'a manifest is a JSON object' }] };
  if (m.spec === 'pit-manifest/0.1') {
    for (const k of ['pit', 'license', 'consent', 'source', 'counts', 'sessions']) if (!(k in m)) add(`/${k}`, `missing "${k}" (pit-manifest/0.1)`);
    if (m.consent && typeof m.consent === 'object' && m.consent.policy !== 'consent-first') add('/consent/policy', 'policy must be "consent-first"');
    if (m.sessions !== undefined && !Array.isArray(m.sessions)) add('/sessions', 'sessions must be an array');
    if (m.pit && (typeof m.pit !== 'object' || !m.pit.name || !m.pit.slug)) add('/pit', 'pit needs name and slug');
    return { ok: errors.length === 0, version: '0.1', errors };
  }
  const r = validateDoc('manifest', m);
  for (const e of r.errors) add(e.path, e.message);
  if (!r.ok) return { ok: false, version: m.spec ?? null, errors };
  const sessionIds = new Set(); const filmIds = new Set();
  m.sessions.forEach((s, i) => {
    if (sessionIds.has(s.id)) add(`/sessions/${i}/id`, `duplicate session id "${s.id}"`);
    sessionIds.add(s.id);
    if (s.status !== PUBLISHED) {
      for (const k of MEDIA_KEYS_IN_SESSION) if (k in s) add(`/sessions/${i}/${k}`, `"${s.id}" is ${s.status}: no media pointers allowed unless it is published_with_consent`);
      if (s.status === 'revoked') for (const k of ['title', 'speakers', 'date']) if (k in s) add(`/sessions/${i}/${k}`, `"${s.id}" is revoked: the fact stays, the details do not`);
    } else {
      if (!s.media || !(s.media.audio || s.media.video)) add(`/sessions/${i}/media`, `"${s.id}" is published_with_consent but has no media pointer`);
      else if (!s.media.sha256) add(`/sessions/${i}/media/sha256`, `"${s.id}" is published_with_consent but has no hash`);
    }
  });
  (m.films || []).forEach((f, i) => {
    if (filmIds.has(f.id)) add(`/films/${i}/id`, `duplicate film id "${f.id}"`);
    filmIds.add(f.id);
    if (!sessionIds.has(f.id)) add(`/films/${i}/id`, `film "${f.id}" has no session`);
    if (f.status !== PUBLISHED) { for (const k of MEDIA_KEYS_IN_FILM) if (k in f) add(`/films/${i}/${k}`, `"${f.id}" is ${f.status}: no media pointers allowed unless it is published_with_consent`); }
    else {
      if (!(f.video || f.audio)) add(`/films/${i}`, `"${f.id}" is published_with_consent but has no video or audio pointer`);
      if (!f.sha256) add(`/films/${i}/sha256`, `"${f.id}" is published_with_consent but has no hash (PIT V2 §2.4)`);
    }
  });
  // numbers must add up (law L17: derived, never typed)
  const pubs = m.sessions.filter((s) => s.status === PUBLISHED);
  if (m.counts.sessions !== m.sessions.length) add('/counts/sessions', `counts.sessions is ${m.counts.sessions} but ${m.sessions.length} sessions are listed`);
  if (m.counts.published !== undefined && m.counts.published !== pubs.length) add('/counts/published', `counts.published is ${m.counts.published} but ${pubs.length} sessions are published`);
  const seconds = round3(sum(pubs.map((s) => s.duration_seconds || 0)));
  if (Math.abs(m.counts.seconds - seconds) > 0.0015) add('/counts/seconds', `counts.seconds is ${m.counts.seconds} but the published sessions add up to ${seconds}`);
  if (Math.abs(m.counts.hours - round1(m.counts.seconds / 3600)) > 1e-9) add('/counts/hours', 'counts.hours does not match counts.seconds');
  return { ok: errors.length === 0, version: '0.2', errors };
}

