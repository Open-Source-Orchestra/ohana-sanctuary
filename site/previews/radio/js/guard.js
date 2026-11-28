// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
//
// guard.js — the consent guard of the radio page (law L8). The generator never writes a media pointer for a track that is not
// published_with_consent; this is the SECOND lock: whatever data reaches the page, a source URL survives only for a track whose
// record says published_with_consent with a named yes and a date, and only for an allowed origin. Pure functions; no DOM, no network (readText only reads a body it is handed).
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

export function consentComplete(consent) {
  return !!consent && typeof consent === 'object' && consent.status === PUBLISHED && nonEmpty(consent.confirmedBy) && typeof consent.confirmedAt === 'string' && ISO.test(consent.confirmedAt) && !Number.isNaN(Date.parse(consent.confirmedAt));
}

/** same-origin relative paths, or an absolute https URL whose origin the owner listed; never javascript:, data:, blob:, file:, credentials */
export function allowedUrl(url, base, origins = []) {
  if (typeof url !== 'string' || !url || url.length > 2048 || /[\s\u0000-\u001f]/.test(url) || url.startsWith('//')) return null;
  let u, b;
  try { b = new URL(base); u = new URL(url, b); } catch { return null; }
  if (u.username || u.password) return null;
  if (u.origin === b.origin && (u.protocol === 'https:' || u.protocol === 'http:')) return u.href;
  if (u.protocol === 'https:' && origins.includes(u.origin)) return u.href;
  return null;
}

const text = (v, max) => (typeof v === 'string' ? v.slice(0, max) : undefined);

/** raw radio data → what the page may use. private/unknown ⇒ dropped; revoked ⇒ id + the fact; src only when consent is complete. */
export function normalize(doc, { base } = {}) {
  const origins = (Array.isArray(doc?.mediaOrigins) ? doc.mediaOrigins : []).filter((o) => typeof o === 'string' && /^https:\/\/[A-Za-z0-9.-]+(?::\d+)?$/.test(o));
  const out = { name: text(doc?.name, 120) || 'Radio', takedown: text(doc?.takedown, 2000), ledger: text(doc?.ledger, 400), origins, live: null, tracks: [], dropped: [] };
  const lv = doc?.live;
  if (lv && typeof lv === 'object' && typeof lv.manifest === 'string') out.live = { manifest: lv.manifest, allowOrigins: (Array.isArray(lv.allowOrigins) ? lv.allowOrigins : []).filter((o) => typeof o === 'string' && /^https:\/\/[A-Za-z0-9.-]+(?::\d+)?$/.test(o)) };
  const seen = new Set();
  for (const t of Array.isArray(doc?.tracks) ? doc.tracks : []) {
    const id = t?.id; const st = t?.consent?.status;
    if (!ID_RE.test(id) || seen.has(id)) { out.dropped.push({ id: String(id).slice(0, 40), why: 'id' }); continue; }
    if (!STATES.includes(st) || st === 'private') { out.dropped.push({ id, why: 'state' }); continue; }
    seen.add(id);
    const c = { id, number: Number.isInteger(t.number) && t.number > 0 ? t.number : out.tracks.length + 1, consent: { status: st, line: text(t.consent.line, 600) } };
    if (st === 'revoked') { c.consent.revokedAt = text(t.consent.revokedAt, 40); out.tracks.push(c); continue; }
    if (nonEmpty(t.consent.confirmedBy)) c.consent.confirmedBy = t.consent.confirmedBy;
    if (typeof t.consent.confirmedAt === 'string') c.consent.confirmedAt = t.consent.confirmedAt.slice(0, 40);
    for (const [k, max] of [['title', 200], ['artist', 200], ['credit', 400], ['license', 120], ['lede', 1200], ['recordedAt', 40]]) { const v = text(t[k], max); if (v) c[k] = v; }
    if (Number.isFinite(t.durationSeconds) && t.durationSeconds >= 0) c.durationSeconds = t.durationSeconds;
    if (Array.isArray(t.links)) c.links = t.links.filter((l) => l && typeof l.label === 'string' && /^https:\/\/[^\s/]+(?:\/\S*)?$/.test(l.url || '')).slice(0, 12).map((l) => ({ label: l.label.slice(0, 120), url: l.url }));
    if (st === PUBLISHED) {
      const src = consentComplete(t.consent) ? allowedUrl(t.src, base, origins) : null;
      if (src) {
        c.src = src; c.type = typeof t.type === 'string' && /^audio\/[a-z0-9.+-]+$/.test(t.type) ? t.type : '';
        const lyrics = allowedUrl(t.lyrics, base, origins); if (lyrics) c.lyrics = lyrics;
        const chords = allowedUrl(t.chords, base, origins); if (chords) c.chords = chords;
      } else c.incomplete = true;
    }
    out.tracks.push(c);
  }
  out.tracks.sort((a, b) => a.number - b.number);
  return out;
}
export const labelFor = (t) => (t.consent.status === PUBLISHED && !t.src ? LABELS.incomplete : LABELS[t.consent.status] || LABELS.incomplete);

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
