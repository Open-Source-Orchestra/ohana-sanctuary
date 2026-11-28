// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
//
// Projections: what a PUBLIC page may know about an item.
//   catalog + consent ledger ──▶ channels.json (theater) · radio.json (radio) · the inline data blocks inside the pages.
// One rule runs through all of it: a media pointer is written ONLY when canPublish(item). A non-published item is listed
// (unless it is `private`, which never reaches this file) with its state, in words — and with no URL of any kind.
import { canPublish, labelFor } from './consent.mjs';
import { joinItems, surfaceOf, orderKeys, durationLabel, PitError } from './model.mjs';
import { lastTouched } from './manifest.mjs';

const CHANNEL_ORDER = ['id', 'number', 'hall', 'kind', 'title', 'subtitle', 'lede', 'recordedAt', 'dateLabel', 'durationSeconds', 'durationLabel', 'speakers', 'speakersNote', 'links', 'consent', 'media'];
const TRACK_ORDER = ['id', 'number', 'title', 'artist', 'credit', 'license', 'recordedAt', 'durationSeconds', 'lede', 'src', 'type', 'bytes', 'sha256', 'mirror', 'lyrics', 'chords', 'links', 'consent'];
const CONSENT_PUBLIC_ORDER = ['status', 'line', 'confirmedBy', 'confirmedAt', 'home', 'revokedAt'];

/** a site-relative path ("theater/media/x.wav") as seen from inside `dir` ("media/x.wav"); https pointers stay as they are */
export function relFrom(dir, p) {
  if (typeof p !== 'string') return undefined;
  if (/^https?:\/\//.test(p)) return p;
  if (p.startsWith(dir + '/')) return p.slice(dir.length + 1);
  throw new PitError(`pointer "${p}" lives outside ${dir}/ — keep media of a surface inside its own folder`, 'conflict');
}
const stripFile = (dir, f) => {
  const o = { url: relFrom(dir, f.url), type: f.type, bytes: f.bytes, sha256: f.sha256, mirror: f.mirror ?? undefined, host: f.host, note: f.note };
  return orderKeys(o, ['url', 'type', 'bytes', 'sha256', 'mirror', 'host', 'note']);
};
function publicConsent(item) {
  const c = { status: item.state };
  if (item.state === 'revoked') { c.line = labelFor('revoked').long; c.revokedAt = item.consent?.revokedAt; }
  else { c.line = item.consent?.line || labelFor(item.state).long; if (item.consent?.confirmedBy) c.confirmedBy = item.consent.confirmedBy; if (item.consent?.confirmedAt) c.confirmedAt = item.consent.confirmedAt; if (item.consent?.home) c.home = item.consent.home; }
  return orderKeys(c, CONSENT_PUBLIC_ORDER);
}

export function projectChannels(state) {
  const sc = state.scaffold; const dir = sc.dirs.theater; const halls = sc.theater.halls;
  const items = joinItems(state).filter((i) => surfaceOf(i) === 'theater').sort((a, b) => a.number - b.number);
  const channels = items.map((it) => {
    const published = canPublish(it);
    const c = { id: it.id, number: it.number, hall: it.hall || halls[0].id, kind: it.kind, consent: publicConsent(it) };
    if (it.state !== 'revoked') {
      for (const k of ['title', 'subtitle', 'lede', 'recordedAt', 'dateLabel', 'speakers', 'speakersNote', 'links']) if (it[k] !== undefined) c[k] = it[k];
      if (published && Number.isFinite(it.durationSeconds)) { c.durationSeconds = it.durationSeconds; c.durationLabel = durationLabel(it.durationSeconds); }
    }
    if (published && it.media) {
      const m = {};
      if (it.media.audio) m.audio = stripFile(dir, it.media.audio);
      if (it.media.video) m.video = stripFile(dir, it.media.video);
      for (const k of ['poster', 'captions', 'transcript']) if (it.media[k]) m[k] = relFrom(dir, it.media[k]);
      c.media = orderKeys(m, ['audio', 'video', 'poster', 'captions', 'transcript']);
    }
    return orderKeys(c, CHANNEL_ORDER);
  });
  const origins = sc.theater.mediaOrigins || [];
  const doc = {
    schema: 'ohana-theater-channels/0.1',
    updated: lastTouched(state),
    theater: sc.theater.name,
    ledger: `../${sc.dirs.pit}/consent-ledger.json`,
    protocol: { name: 'PIT Standard V2 · pit-manifest/0.2', takedown: sc.consent.takedown, growing: 'Every recording appears here only after everyone in it has said yes. Takedown comes before questions.' },
    mediaOrigins: { video: [...origins], audio: [...origins] },
    halls: halls.map((h) => orderKeys(h, ['id', 'title', 'blurb'])),
    channels
  };
  return orderKeys(doc, ['schema', 'updated', 'theater', 'ledger', 'protocol', 'mediaOrigins', 'halls', 'channels']);
}

export function projectRadio(state) {
  const sc = state.scaffold; const dir = sc.dirs.radio;
  const items = joinItems(state).filter((i) => surfaceOf(i) === 'radio').sort((a, b) => a.number - b.number);
  const tracks = items.map((it) => {
    const published = canPublish(it);
    const t = { id: it.id, number: it.number, consent: publicConsent(it) };
    if (it.state !== 'revoked') {
      for (const k of ['title', 'artist', 'credit', 'license', 'recordedAt', 'lede', 'links']) if (it[k] !== undefined) t[k] = it[k];
      if (published && Number.isFinite(it.durationSeconds)) t.durationSeconds = it.durationSeconds;
    }
    if (published && it.media?.audio) {
      const f = stripFile(dir, it.media.audio);
      t.src = f.url; t.type = f.type; if (f.bytes !== undefined) t.bytes = f.bytes; t.sha256 = f.sha256; if (f.mirror) t.mirror = f.mirror;
      if (it.media.lyrics) t.lyrics = relFrom(dir, it.media.lyrics);
      if (it.media.chords) t.chords = relFrom(dir, it.media.chords);
    }
    return orderKeys(t, TRACK_ORDER);
  });
  const doc = {
    schema: 'ohana-radio/0.1', updated: lastTouched(state), name: sc.radio.name,
    ledger: `../${sc.dirs.pit}/consent-ledger.json`, takedown: sc.consent.takedown,
    mediaOrigins: [...(sc.radio.mediaOrigins || [])],
    live: sc.radio.live ? orderKeys({ manifest: sc.radio.live.manifest, allowOrigins: sc.radio.live.allowOrigins || [] }, ['manifest', 'allowOrigins']) : null,
    tracks
  };
  return orderKeys(doc, ['schema', 'updated', 'name', 'ledger', 'takedown', 'mediaOrigins', 'live', 'tracks']);
}

// ── page blocks ──────────────────────────────────────────────────────────────────────────────────────────────
export const escHtml = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
/** JSON that is safe inside <script type="application/json">: `<` can never open a tag or a comment */
export const inlineJson = (v) => JSON.stringify(v).replace(/</g, '\\u003c');

/** Content-Security-Policy as a <meta>: the page can only talk to itself and to the origins the owner listed. */
export function cspMeta({ origins = [], media = [] }) {
  const list = (xs) => (xs.length ? ' ' + [...new Set(xs)].sort().join(' ') : '');
  const policy = [
    "default-src 'none'",
    "script-src 'self'",
    "style-src 'self'",
    `img-src 'self' data:${list(origins)}`,
    `media-src 'self' blob:${list(media)}`,
    `connect-src 'self'${list([...origins, ...media])}`,
    "font-src 'none'", "object-src 'none'", "frame-src 'none'", "base-uri 'none'", "form-action 'none'"
  ].join('; ');
  return `<meta http-equiv="Content-Security-Policy" content="${escHtml(policy)}">`;
}

const BADGE = (state) => { const l = labelFor(state); return `${l.glyph} ${l.short}`; };

/**
 * Is this block text EXACTLY what this kit writes into a `csp` block for some list of media origins? Then the kit may rewrite it when the list changes.
 * Anything else — the Door Kit's policy for a page that wears the frame, or one the owner wrote — is not ours to touch.
 */
export function isOwnCsp(inner) {
  const m = /^\s*<meta http-equiv="Content-Security-Policy" content="([^"]*)">\s*$/.exec(String(inner ?? ''));
  if (!m) return false;
  const policy = m[1].replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
  const media = /(?:^|; )media-src 'self' blob:([^;]*)(?:;|$)/.exec(policy);
  if (!media) return false;
  const list = media[1].trim() ? media[1].trim().split(/\s+/) : [];
  return cspMeta({ origins: [], media: list }) === m[0].trim();
}

export function theaterBlocks(doc, state) {
  const origins = [...new Set([...(doc.mediaOrigins?.video || []), ...(doc.mediaOrigins?.audio || [])])];
  const csp = cspMeta({ origins: [], media: origins });
  const head = `<title>${escHtml(doc.theater)}</title>\n<meta name="description" content="${escHtml(doc.theater)} — recordings published with the consent of everyone in them. Nothing loads until you press play.">`;
  const list = doc.channels.map((c) => {
    const head = c.consent.status === 'revoked' ? `Channel ${c.number} — ${BADGE('revoked')}` : `<strong>${escHtml(c.title)}</strong> — ${BADGE(c.consent.status)}`;
    let tail = '';
    if (c.consent.status === 'published_with_consent' && c.media) {
      const f = c.media.video || c.media.audio;
      tail = `<br><a href="${escHtml(f.url)}">Open the ${c.media.video ? 'film' : 'recording'}</a><br><${c.media.video ? 'video' : 'audio'} controls preload="none" src="${escHtml(f.url)}"></${c.media.video ? 'video' : 'audio'}>`;
    } else if (c.lede && c.consent.status !== 'revoked') tail = `<br>${escHtml(c.lede)}`;
    return `<li>${head}${tail}</li>`;
  }).join('\n');
  const data = `<script type="application/json" id="pit-theater-data">${inlineJson(doc)}</script>\n<noscript><section class="ns" aria-label="Channels without JavaScript"><h2>Channels</h2><ul>\n${list}\n</ul><p>${escHtml(doc.protocol?.growing || '')} <a href="${escHtml(state.scaffold.consent.takedown)}">Takedown</a></p></section></noscript>`;
  return { csp, head, data };
}

export function radioBlocks(doc, state) {
  const origins = doc.mediaOrigins || [];
  const live = doc.live ? (doc.live.allowOrigins || []) : [];
  const csp = cspMeta({ origins: [], media: [...origins, ...live] });
  const head = `<title>${escHtml(doc.name)}</title>\n<meta name="description" content="${escHtml(doc.name)} — songs published with the consent of everyone in them. Nothing loads until you press play.">`;
  const list = doc.tracks.map((t) => {
    const head = t.consent.status === 'revoked' ? `Track ${t.number} — ${BADGE('revoked')}` : `<strong>${escHtml(t.title)}</strong>${t.artist ? ` · ${escHtml(t.artist)}` : ''} — ${BADGE(t.consent.status)}`;
    const tail = t.src && t.consent.status === 'published_with_consent' ? `<br><a href="${escHtml(t.src)}">Open the track</a><br><audio controls preload="none" src="${escHtml(t.src)}"></audio>` : '';
    return `<li>${head}${tail}</li>`;
  }).join('\n');
  const data = `<script type="application/json" id="pit-radio-data">${inlineJson(doc)}</script>\n<noscript><section class="ns" aria-label="Tracks without JavaScript"><h2>Tracks</h2><ul>\n${list}\n</ul><p><a href="${escHtml(state.scaffold.consent.takedown)}">Takedown</a></p></section></noscript>`;
  return { csp, head, data };
}
