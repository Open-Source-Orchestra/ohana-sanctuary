// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
//
// guard.js — the consent guard of the page (law L8). The generator already refuses to write a media pointer for an item
// that is not published_with_consent; this file is the SECOND lock: whatever data reaches the page — hand-edited,
// stale, hostile — the page keeps a media URL only for an item whose record says published_with_consent, and it
// keeps nothing else about an item whose state it does not know. Pure functions; no DOM, no network (readText only reads a body it is handed).
// Cross-checked against pit-kit's consent.mjs by a test, so the two locks can never drift apart.

export const PUBLISHED = 'published_with_consent';
export const STATES = ['private', 'notes_only', 'consent_confirmed_media_not_attached', PUBLISHED, 'revoked'];
export const LABELS = {
  notes_only: { glyph: '✎', short: 'Notes only', long: 'Public-safe notes exist. There is no recording here.' },
  consent_confirmed_media_not_attached: { glyph: '◐', short: 'Consent confirmed · not hosted yet', long: 'Everyone has said yes. The recording is not hosted here yet, so it cannot be played.' },
  published_with_consent: { glyph: '✓', short: 'Published with consent', long: 'Published with the consent of everyone in it.' },
  revoked: { glyph: '✕', short: 'Taken down on request', long: 'Taken down at someone’s request. The ledger keeps the fact of the takedown, never the recording.' },
  incomplete: { glyph: '?', short: 'Consent record incomplete', long: 'The record of consent for this recording is incomplete in the data this page received, so it will not play.' }
};
export const ID_RE = /^[a-z0-9](?:[a-z0-9-]{0,60}[a-z0-9])?$/;
const ISO = /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2}))?$/;
const nonEmpty = (s, max = 200) => typeof s === 'string' && s.trim().length > 0 && s.length <= max;

/** The one yes/no for consent in the page: published + who said yes + when. (Same rule as pit-kit's canPublish.) */
export function consentComplete(consent) {
  return !!consent && typeof consent === 'object' && consent.status === PUBLISHED && nonEmpty(consent.confirmedBy) && typeof consent.confirmedAt === 'string' && ISO.test(consent.confirmedAt) && !Number.isNaN(Date.parse(consent.confirmedAt));
}

/**
 * A URL the page may touch: same-origin relative paths, or an absolute https URL whose origin the owner listed.
 * Never javascript:, data:, blob:, file:, protocol-relative, or credentials. `base` is the page URL.
 * Returns the absolute URL string or null.
 */
export function allowedUrl(url, base, origins = []) {
  if (typeof url !== 'string' || !url || url.length > 2048 || /[\s\u0000-\u001f]/.test(url)) return null;
  let u, b;
  try { b = new URL(base); u = new URL(url, b); } catch { return null; }
  if (u.username || u.password) return null;
  if (url.startsWith('//')) return null;
  if (u.origin === b.origin && (u.protocol === 'https:' || u.protocol === 'http:')) return u.href;
  if (u.protocol === 'https:' && origins.includes(u.origin)) return u.href;
  return null;
}

const pickFile = (f, base, origins) => {
  if (!f || typeof f !== 'object') return null;
  const url = allowedUrl(f.url, base, origins);
  if (!url) return null;
  const type = typeof f.type === 'string' && /^(?:audio|video)\/[a-z0-9.+-]+$/.test(f.type) ? f.type : '';
  return { url, type };
};

/** What the page may play for a channel (null = nothing). Requires the full consent record AND an allowed URL. */
export function mediaOf(channel, base, origins = {}) {
  if (!channel || !consentComplete(channel.consent) || !channel.media) return null;
  const v = pickFile(channel.media.video, base, origins.video || []);
  const a = pickFile(channel.media.audio, base, origins.audio || []);
  const f = v || a;
  if (!f) return null;
  const opt = (u, o) => (typeof u === 'string' ? allowedUrl(u, base, o) : null);
  return { kind: v ? 'video' : 'audio', url: f.url, type: f.type, captions: opt(channel.media.captions, [...(origins.video || []), ...(origins.audio || [])]), transcript: opt(channel.media.transcript, [...(origins.video || []), ...(origins.audio || [])]), poster: v ? opt(channel.media.poster, origins.video || []) : null };
}
export const canPlay = (channel, base, origins) => mediaOf(channel, base, origins) !== null;

const text = (v, max) => (typeof v === 'string' ? v.slice(0, max) : undefined);

/**
 * Read the raw channel data into what the page may use. Fail closed:
 *  - a channel whose state is `private`, unknown, or missing is dropped entirely (not even a title);
 *  - a `revoked` channel keeps only its id, number and the fact;
 *  - `media` survives only for a channel that passes mediaOf().
 */
export function normalize(doc, { base, origins } = {}) {
  const out = { theater: text(doc?.theater, 300) || 'Theater', halls: [], channels: [], dropped: [], protocol: {}, origins: { audio: [], video: [] }, ledger: undefined };
  const og = (xs) => (Array.isArray(xs) ? xs.filter((o) => typeof o === 'string' && /^https:\/\/[A-Za-z0-9.-]+(?::\d+)?$/.test(o)) : []);
  out.origins = { audio: og(origins?.audio ?? doc?.mediaOrigins?.audio), video: og(origins?.video ?? doc?.mediaOrigins?.video) };
  if (doc?.protocol && typeof doc.protocol === 'object') out.protocol = { name: text(doc.protocol.name, 200), takedown: text(doc.protocol.takedown, 2000), growing: text(doc.protocol.growing, 600) };
  out.ledger = text(doc?.ledger, 400);
  for (const h of Array.isArray(doc?.halls) ? doc.halls : []) if (h && ID_RE.test(h.id) && nonEmpty(h.title, 120)) out.halls.push({ id: h.id, title: h.title, blurb: text(h.blurb, 300) });
  if (!out.halls.length) out.halls.push({ id: 'main', title: 'Main hall' });
  const hallIds = new Set(out.halls.map((h) => h.id));
  const seen = new Set();
  for (const ch of Array.isArray(doc?.channels) ? doc.channels : []) {
    const id = ch?.id;
    const st = ch?.consent?.status;
    if (!ID_RE.test(id) || seen.has(id)) { out.dropped.push({ id: String(id).slice(0, 40), why: 'id' }); continue; }
    if (!STATES.includes(st) || st === 'private') { out.dropped.push({ id, why: 'state' }); continue; }
    seen.add(id);
    const hall = hallIds.has(ch.hall) ? ch.hall : out.halls[0].id;
    const c = { id, number: Number.isInteger(ch.number) && ch.number > 0 ? ch.number : out.channels.length + 1, hall, kind: ch.kind === 'video' ? 'video' : 'audio' };
    const consent = { status: st, line: text(ch.consent.line, 600) };
    if (st === 'revoked') { consent.revokedAt = text(ch.consent.revokedAt, 40); c.consent = consent; out.channels.push(c); continue; }
    if (nonEmpty(ch.consent.confirmedBy)) consent.confirmedBy = ch.consent.confirmedBy;
    if (typeof ch.consent.confirmedAt === 'string') consent.confirmedAt = ch.consent.confirmedAt.slice(0, 40);
    c.consent = consent;
    for (const [k, max] of [['title', 200], ['subtitle', 300], ['lede', 1200], ['recordedAt', 40], ['dateLabel', 120], ['speakersNote', 300], ['durationLabel', 20]]) { const v = text(ch[k], max); if (v) c[k] = v; }
    if (Number.isFinite(ch.durationSeconds) && ch.durationSeconds >= 0) c.durationSeconds = ch.durationSeconds;
    if (Array.isArray(ch.speakers)) c.speakers = ch.speakers.filter((s) => typeof s === 'string' && s).slice(0, 60).map((s) => s.slice(0, 120));
    if (Array.isArray(ch.links)) c.links = ch.links.filter((l) => l && typeof l.label === 'string' && /^https:\/\/[^\s/]+(?:\/\S*)?$/.test(l.url || '')).slice(0, 12).map((l) => ({ label: l.label.slice(0, 120), url: l.url }));
    if (st === PUBLISHED) {
      const m = mediaOf(ch, base, out.origins);
      if (m) c.media = m; else c.incomplete = true; // published on paper but not provable here: show it honestly, never play it
    }
    out.channels.push(c);
  }
  out.channels.sort((a, b) => a.number - b.number);
  return out;
}

/** the label set for a normalised channel */
export function labelFor(channel) {
  if (channel.consent.status === PUBLISHED && !channel.media) return LABELS.incomplete;
  return LABELS[channel.consent.status] || LABELS.incomplete;
}

/**
 * Read a fetched body as text — but never more than `max` bytes. A caption, transcript, lyric or manifest is a few kilobytes; one that
 * is not (hostile, mis-merged, or a stream that never ends) must not be able to exhaust or freeze the tab. The declared length is
 * checked up front, then the bytes are counted as they arrive and the stream is cancelled at the cap. With `truncate: true` the opening
 * `max` bytes are returned instead of refusing. Refusing throws Error('too large').
 */
export async function readText(response, max, { truncate = false } = {}) {
  const declared = Number(response.headers && response.headers.get('content-length'));
  if (!truncate && Number.isFinite(declared) && declared > max) { try { await response.body.cancel(); } catch { /* closing */ } throw new Error('too large'); }
  const body = response.body;
  if (!body || typeof body.getReader !== 'function') { const t = await response.text(); if (t.length <= max) return t; if (truncate) return t.slice(0, max); throw new Error('too large'); }
  const reader = body.getReader(); const dec = new TextDecoder(); let n = 0, out = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (n + value.byteLength > max) {
      try { await reader.cancel(); } catch { /* closing */ }
      if (!truncate) throw new Error('too large');
      return out + dec.decode(value.subarray(0, max - n));
    }
    n += value.byteLength; out += dec.decode(value, { stream: true });
  }
  return out + dec.decode();
}
