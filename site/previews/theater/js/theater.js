// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
//
// The theater page. Halls · channels · a player · a karaoke transcript · deep links `?channel=<id>&t=<seconds>` ·
// a consent badge on every item. Vanilla ES2020, no dependencies, no external requests.
//
// The laws of this file (the tests record the traffic and check each one):
//   • After the page, its stylesheet and its three scripts have loaded, NOTHING else is requested until a tap
//     (the channel list is inline in the page; no transcript, caption, poster, or media is fetched before you act).
//   • A tap on a channel loads its transcript (text). Pressing Play is what asks for the recording itself.
//   • A media URL exists in this page only for a channel whose record says published_with_consent (guard.js);
//     every other state is shown in words, and the page does not even hold a URL for it.
//   • One recording at a time; other players on the page are paused politely.
// Architecture distilled from the reference theater (oso-dao-meet · js/theater.js, GPL-3.0-or-later); see SOURCES.md.
import { parseVtt, parseWords, attachWords, cuesFromWords, findCue, findWord, clock, parseDeepLink } from './karaoke.js';
import { normalize, labelFor, allowedUrl, readText } from './guard.js';

// what the page reads of a transcript: the kit itself refuses a larger file (pit-kit keeps captions and word timing under 256 kB),
// so a bigger one did not come from the kit — a hostile or mis-merged file, or a stream that never ends — and is not read at all
const MAX_VTT_BYTES = 256 * 1024;
const MAX_WORDS_BYTES = 256 * 1024;

const $ = (id) => document.getElementById(id);
const reduced = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : { matches: false };

function h(tag, attrs, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === false || v === null || v === undefined) continue;
    if (k === 'class') e.className = v; else if (k === 'text') e.textContent = v; else e.setAttribute(k, v === true ? '' : String(v));
  }
  for (const c of kids.flat(Infinity)) if (c !== null && c !== undefined && c !== false) e.append(c.nodeType ? c : document.createTextNode(String(c)));
  return e;
}

const S = {
  doc: null, halls: [], channels: [], origins: { audio: [], video: [] }, hall: null, id: null, attachedId: null,
  cues: [], hasWords: false, cueIndex: -2, cueKey: null, wordIndex: -2, transcripts: new Map(), pendingSeek: null, scrubbing: false, raf: 0, followHoldUntil: 0, loading: null
};
const cur = () => S.channels.find((c) => c.id === S.id) || null;
const mediaEl = (kind) => (kind === 'video' ? $('video') : $('audio'));
const activeEl = () => { const c = cur(); return c && c.media ? mediaEl(c.media.kind) : null; };
const say = (msg) => { $('status').textContent = msg; };
const cardLine = (text) => { const p = document.querySelector('#card .card-line'); if (p) p.textContent = text; };

function safeHref(s, fallback = '#takedown') {
  if (typeof s !== 'string' || !s) return fallback;
  if (/^mailto:[^\s]+$/.test(s)) return s;
  return allowedUrl(s, document.baseURI, []) || (/^https:\/\/[^\s/]+(?:\/\S*)?$/.test(s) ? s : fallback);
}

function fatal(msg) {
  $('card').replaceChildren(h('span', { class: 'glyph', 'aria-hidden': 'true' }, '⚠'), h('h2', {}, 'The theater is closed'), h('p', {}, msg));
  $('now').hidden = true; $('controls').hidden = true;
}

// ── boot ────────────────────────────────────────────────────────────────────────────────────────────────────
function boot() {
  const el = $('pit-theater-data');
  let raw = null;
  try { raw = el ? JSON.parse(el.textContent) : null; } catch { raw = null; }
  if (!raw) return fatal('The channel list could not be read, so nothing is shown.');
  const norm = normalize(raw, { base: document.baseURI });
  S.doc = norm; S.halls = norm.halls; S.channels = norm.channels; S.origins = norm.origins;
  for (const d of norm.dropped) console.warn(`theater: a channel was left out (${d.why})`);
  $('brand-name').textContent = norm.theater;
  const td = safeHref(norm.protocol.takedown);
  $('takedown-link').href = td; $('takedown-top').href = td;
  const lg = allowedUrl(norm.ledger || '', document.baseURI, []); if (lg) $('ledger-link').href = lg;
  const link = parseDeepLink(location.search);
  let start = link.channel && S.channels.some((c) => c.id === link.channel) ? link.channel : null;
  if (!start) {
    const hall = link.hall && S.halls.some((x) => x.id === link.hall) ? link.hall : S.halls[0].id;
    const inHall = S.channels.filter((c) => c.hall === hall);
    start = (inHall.find((c) => c.media) || inHall[0] || S.channels.find((c) => c.media) || S.channels[0] || {}).id || null;
  }
  wire();
  if (!start) { renderHalls(); renderDial(); $('card').replaceChildren(h('span', { class: 'glyph', 'aria-hidden': 'true' }, '📺'), h('h2', {}, 'No channels yet'), h('p', {}, 'Add a recording with everyone’s yes, and it appears here.')); $('now').hidden = true; return; }
  select(start, { tap: false, seek: link.channel === start ? link.t : null });
}

// ── rendering ───────────────────────────────────────────────────────────────────────────────────────────────
function renderHalls() {
  const nav = $('halls');
  nav.hidden = S.halls.length < 2;
  nav.setAttribute('role', 'tablist');
  nav.replaceChildren(...S.halls.map((x) => h('button', { type: 'button', role: 'tab', 'data-hall': x.id, 'aria-selected': String(x.id === S.hall), title: x.blurb || null }, x.title)));
}

const badge = (ch) => { const l = labelFor(ch); return h('span', { class: 'badge', 'data-state': ch.consent.status === 'published_with_consent' && !ch.media ? 'incomplete' : ch.consent.status }, h('span', { 'aria-hidden': 'true' }, l.glyph), ' ', l.short); };

function renderDial() {
  const list = S.channels.filter((c) => c.hall === S.hall);
  const nav = $('dial');
  nav.replaceChildren(...list.map((c) => {
    const revoked = c.consent.status === 'revoked';
    const l = labelFor(c);
    return h('button', { type: 'button', role: 'tab', id: `tab-${c.id}`, 'data-id': c.id, class: revoked ? 'is-revoked' : null, 'aria-selected': String(c.id === S.id), 'aria-controls': 'screen', tabindex: c.id === S.id ? '0' : '-1' },
      h('span', { class: 'n', 'aria-hidden': 'true' }, String(c.number)),
      h('span', { class: 't' }, h('strong', {}, revoked ? 'Taken down on request' : c.title), h('small', {}, `${l.glyph} ${l.short}${c.durationLabel && c.media ? ' · ' + c.durationLabel : ''}`)));
  }));
}

function renderNow(ch) {
  const now = $('now'); now.hidden = false;
  const idx = S.channels.filter((c) => c.hall === ch.hall).findIndex((c) => c.id === ch.id) + 1;
  const total = S.channels.filter((c) => c.hall === ch.hall).length;
  const hall = S.halls.find((x) => x.id === ch.hall);
  const l = labelFor(ch);
  const revoked = ch.consent.status === 'revoked';
  const kids = [h('p', { class: 'kicker' }, `Channel ${ch.number} · ${idx} of ${total}${S.halls.length > 1 && hall ? ' · ' + hall.title : ''}`)];
  if (revoked) {
    kids.push(h('h2', {}, 'This recording was taken down'), h('p', { class: 'sub' }, l.long));
    if (ch.consent.revokedAt) kids.push(h('p', { class: 'meta' }, `Taken down ${ch.consent.revokedAt.slice(0, 10)}`));
  } else {
    kids.push(h('h2', { id: 'now-title' }, ch.title));
    if (ch.subtitle) kids.push(h('p', { class: 'sub' }, ch.subtitle));
    const meta = [ch.dateLabel || (ch.recordedAt ? ch.recordedAt.slice(0, 10) : ''), ch.media && ch.durationLabel ? ch.durationLabel : ''].filter(Boolean);
    if (meta.length) kids.push(h('p', { class: 'meta' }, meta.map((m) => h('span', {}, m))));
    if (ch.lede) kids.push(h('p', {}, ch.lede));
    if (ch.speakers && ch.speakers.length) kids.push(h('p', { class: 'speakers' }, h('strong', {}, 'Who spoke: '), ch.speakers.join(', '), ch.speakersNote ? h('small', {}, ` (${ch.speakersNote})`) : null));
  }
  kids.push(h('div', { class: 'consent' }, badge(ch), h('p', { class: 'line' }, ch.consent.line || l.long)));
  if (ch.links && ch.links.length) kids.push(h('ul', { class: 'links' }, ch.links.map((x) => h('li', {}, h('a', { href: x.url, rel: 'noopener', target: '_blank' }, `${x.label} ↗`)))));
  now.replaceChildren(...kids);
}

function renderStage(ch) {
  const stage = $('stage'); const card = $('card');
  stage.classList.remove('is-playing', 'has-video'); stage.dataset.kind = ch.media ? ch.media.kind : 'none';
  const l = labelFor(ch);
  $('video').hidden = true; $('audio').hidden = true;
  $('controls').hidden = !ch.media;
  if (ch.media) {
    $('play').textContent = '▶ Play'; $('play').setAttribute('aria-label', `Play ${ch.title}`);
    $('seek').value = '0'; $('seek').disabled = true;
    $('time').textContent = `0:00 / ${ch.durationLabel || '—'}`;
    card.replaceChildren(h('span', { class: 'glyph', 'aria-hidden': 'true' }, ch.media.kind === 'video' ? '🎬' : '🎧'), h('h2', {}, ch.title),
      h('p', { class: 'card-line' }, S.pendingSeek !== null ? `Cued at ${clock(S.pendingSeek)}. Press Play to start there. Nothing loads until you do.` : 'Press Play. Nothing loads until you do.'),
      h('div', { class: 'eq', 'aria-hidden': 'true' }, h('i'), h('i'), h('i'), h('i'), h('i')));
  } else {
    card.replaceChildren(h('span', { class: 'glyph', 'aria-hidden': 'true' }, l.glyph), h('h2', {}, l.short), h('p', {}, l.long), h('p', {}, h('a', { href: $('takedown-link').getAttribute('href') }, 'Takedown comes before questions.')));
  }
}

function renderKaraoke(ch) {
  const box = $('karaoke');
  const has = !!(ch.media && (ch.media.captions || ch.media.transcript));
  box.hidden = !has; $('lines').replaceChildren(); S.cues = []; S.cueIndex = -2; S.cueKey = null; S.wordIndex = -2;
  if (!has) return;
  const cached = S.transcripts.get(ch.id);
  if (cached) { applyTranscript(ch, cached); return; }
  $('k-note').textContent = 'The transcript loads when you press Play, or when you choose it here. Tap a line to jump to it.';
  $('k-load').hidden = false;
}

function renderLines() {
  const ol = $('lines');
  ol.replaceChildren(...S.cues.map((c, i) => h('li', { 'data-i': String(i) },
    h('button', { type: 'button', 'data-seek': String(c.start) },
      h('time', {}, clock(c.start)), c.speaker ? h('b', {}, c.speaker) : null,
      h('span', { class: 'txt' }, c.words && c.words.length ? c.words.map((w, k) => [k ? ' ' : '', h('span', { class: 'w' }, w.w)]) : c.text)))));
}

function applyTranscript(ch, t) {
  if (S.id !== ch.id) return;
  S.cues = t.cues; S.hasWords = t.hasWords; S.cueIndex = -2; S.cueKey = null; S.wordIndex = -2;
  $('k-load').hidden = true;
  $('k-note').textContent = t.cues.length ? `${t.cues.length} lines${t.hasWords ? ' · the lit word follows the sound' : ''} · tap a line to jump to it` : t.tooBig ? `This transcript is larger than the ${Math.round(MAX_VTT_BYTES / 1024)} kB this page reads, so it is not shown.` : 'No transcript is available for this channel.';
  renderLines();
  const e = activeEl(); sync(e && S.attachedId === ch.id ? e.currentTime : (S.pendingSeek ?? 0));
}

// ── selecting a channel ─────────────────────────────────────────────────────────────────────────────────────
function select(id, { tap = false, seek = null } = {}) {
  const ch = S.channels.find((c) => c.id === id);
  if (!ch) return;
  stopMedia();
  S.id = id; S.hall = ch.hall; S.pendingSeek = Number.isFinite(seek) ? seek : null;
  renderHalls(); renderDial(); renderNow(ch); renderStage(ch); renderKaraoke(ch);
  if (tap && ch.media) loadTranscript(ch);
  updateUrl();
  say(ch.media ? `Channel ${ch.number} is selected. Press Play to start; nothing loads until you do.` : `Channel ${ch.number}: ${labelFor(ch).short}. ${labelFor(ch).long}`);
}

function updateUrl(t) {
  try {
    const u = new URL(document.baseURI); u.search = '';
    if (S.halls.length > 1 && S.hall) u.searchParams.set('hall', S.hall);
    if (S.id) u.searchParams.set('channel', S.id);
    if (Number.isFinite(t) && t > 2) u.searchParams.set('t', String(Math.floor(t)));
    history.replaceState(history.state, '', u);
  } catch { /* a sandboxed frame may refuse; the page works without */ }
}

// ── transcript (karaoke) ────────────────────────────────────────────────────────────────────────────────────
async function loadTranscript(ch) {
  const m = ch.media;
  if (!m || (!m.captions && !m.transcript)) return;
  if (S.transcripts.has(ch.id)) { applyTranscript(ch, S.transcripts.get(ch.id)); return; }
  if (S.loading === ch.id) return;
  S.loading = ch.id; $('k-load').hidden = true; $('k-note').textContent = 'Loading the transcript…';
  let tooBig = false;
  const get = async (u, max, json) => {
    try {
      const r = await fetch(u, { credentials: 'omit', cache: 'no-cache' });
      if (!r.ok) throw new Error(String(r.status));
      const text = await readText(r, max);
      return json ? JSON.parse(text) : text;
    } catch (e) { if (e && e.message === 'too large') tooBig = true; return null; } // one file failing never spoils the other
  };
  try {
    const [vtt, words] = await Promise.all([m.captions ? get(m.captions, MAX_VTT_BYTES, false) : null, m.transcript ? get(m.transcript, MAX_WORDS_BYTES, true) : null]);
    const w = words ? parseWords(words) : [];
    let cues = vtt ? parseVtt(vtt) : [];
    if (!cues.length && w.length) cues = cuesFromWords(w);
    const t = { cues: attachWords(cues, w), hasWords: w.length > 0, tooBig: tooBig && !cues.length };
    S.transcripts.set(ch.id, t);
    S.loading = null;
    applyTranscript(ch, t);
  } catch {
    S.loading = null;
    if (S.id === ch.id) { $('k-note').textContent = 'The transcript could not be loaded.'; $('k-load').hidden = false; }
  }
}

/** a line is "past" (read, every word sung) or "ahead" (nothing lit); the line being sung is handled by sync() */
function setLine(li, past) { li.classList.remove('is-now'); li.classList.toggle('is-past', past); for (const w of li.querySelectorAll('.w')) { w.classList.toggle('is-sung', past); w.classList.remove('is-now'); } }
function sync(t) {
  const items = $('lines').children;
  if (!S.cues.length || !items.length) return;
  const ci = findCue(S.cues, t);                 // the line being sung right now (-1 in a silence between lines)
  const started = findCue(S.cues, t, Infinity);  // the last line that has begun: everything before it is read
  const key = `${ci}|${started}`;
  if (key !== S.cueKey) {
    const prev = S.cueKey === null ? null : S.cueKey.split('|').map(Number);
    const lo = prev ? Math.max(0, Math.min(prev[1], started) - 1) : 0; const hi = prev ? Math.min(items.length - 1, Math.max(prev[1], started) + 1) : items.length - 1;
    for (let i = lo; i <= hi; i++) setLine(items[i], ci >= 0 ? i < ci : i <= started);
    S.cueKey = key; S.cueIndex = ci; S.wordIndex = -2;
    if (ci >= 0 && items[ci]) { items[ci].classList.add('is-now'); follow(items[ci]); }
  }
  if (ci >= 0 && S.cues[ci].words && S.cues[ci].words.length) {
    const wi = findWord(S.cues[ci].words, t);
    if (wi !== S.wordIndex) {
      items[ci].querySelectorAll('.w').forEach((sp, k) => { sp.classList.toggle('is-sung', k < wi); sp.classList.toggle('is-now', k === wi); });
      S.wordIndex = wi;
    }
  }
}
/** keep the lit line in view inside the transcript box — never scroll the page, never fight a reader who is scrolling */
function follow(li) {
  const box = $('lines-wrap');
  if (performance.now() < S.followHoldUntil) return;
  const top = li.offsetTop - box.clientHeight / 2 + li.clientHeight / 2;
  if (typeof box.scrollTo === 'function') box.scrollTo({ top: Math.max(0, top), behavior: reduced.matches ? 'auto' : 'smooth' }); else box.scrollTop = Math.max(0, top);
}

// ── playing ─────────────────────────────────────────────────────────────────────────────────────────────────
function stopMedia() {
  for (const e of [$('audio'), $('video')]) { try { e.pause(); } catch { /* not playing */ } e.removeAttribute('src'); e.removeAttribute('poster'); try { e.load(); } catch { /* nothing to load */ } e.hidden = true; }
  S.attachedId = null; if (S.raf) { cancelAnimationFrame(S.raf); S.raf = 0; }
}
function attach(ch) {
  const m = ch.media; const e = mediaEl(m.kind);
  stopMedia();
  if (m.kind === 'video') { if (m.poster) e.poster = m.poster; e.hidden = false; $('stage').classList.add('has-video'); }
  e.src = m.url; e.playbackRate = Number($('speed').value) || 1;
  S.attachedId = ch.id;
}
async function onPlay() {
  const ch = cur(); if (!ch || !ch.media) return;
  if (S.attachedId !== ch.id) attach(ch);
  const e = mediaEl(ch.media.kind);
  loadTranscript(ch);
  if (!e.paused) { e.pause(); return; }
  try { await e.play(); } catch (err) { if (err && err.name !== 'AbortError') say('This recording could not start. Try again, or open it from the link below the player.'); }
}
function seekTo(seconds, { play = true } = {}) {
  const ch = cur(); if (!ch || !ch.media) return;
  if (S.attachedId !== ch.id) attach(ch);
  const e = mediaEl(ch.media.kind);
  const go = () => { try { e.currentTime = seconds; } catch { /* metadata not ready */ } sync(seconds); };
  if (e.readyState >= 1) go(); else { S.pendingSeek = seconds; }
  if (play) e.play().catch(() => say(`Cued to ${clock(seconds)}. Press Play to start.`));
}
function onMeta(e) {
  const ch = cur(); if (!ch || S.attachedId !== ch.id) return;
  if (S.pendingSeek !== null) { const dur = e.duration; const t = Number.isFinite(dur) ? Math.min(S.pendingSeek, Math.max(0, dur - 0.5)) : S.pendingSeek; try { e.currentTime = t; } catch { /* retry on canplay */ } S.pendingSeek = null; sync(t); }
  $('seek').disabled = !Number.isFinite(e.duration);
  paintTime(e);
}
function paintTime(e) {
  const d = Number.isFinite(e.duration) ? e.duration : (cur() && cur().durationSeconds) || 0;
  $('time').textContent = `${clock(e.currentTime)} / ${d ? clock(d) : '—'}`;
  if (!S.scrubbing && d) $('seek').value = String(Math.round((e.currentTime / d) * 1000));
  $('seek').setAttribute('aria-valuetext', `${clock(e.currentTime)} of ${d ? clock(d) : 'unknown'}`);
}
function loop() {
  S.raf = 0; const e = activeEl(); if (!e || e.paused || e.ended) return;
  sync(e.currentTime); paintTime(e);
  S.raf = requestAnimationFrame(loop);
}
function hushOthers(self) { for (const m of document.querySelectorAll('audio,video')) if (m !== self && !m.paused) { try { m.pause(); } catch { /* ignore */ } } }

function wireMedia(e) {
  e.addEventListener('play', () => { hushOthers(e); cardLine(S.cues.length ? 'Now playing. Tap a line of the transcript to jump to it.' : 'Now playing.'); $('stage').classList.add('is-playing'); $('play').textContent = '❚❚ Pause'; const c = cur(); if (c) $('play').setAttribute('aria-label', `Pause ${c.title}`); say(`Playing: ${c ? c.title : ''}`); if (!S.raf) S.raf = requestAnimationFrame(loop); });
  e.addEventListener('pause', () => { if (!e.ended) cardLine('Paused. Press Play to continue.'); $('stage').classList.remove('is-playing'); $('play').textContent = '▶ Play'; const c = cur(); if (c) $('play').setAttribute('aria-label', `Play ${c.title}`); sync(e.currentTime); paintTime(e); if (!e.ended) updateUrl(e.currentTime); });
  e.addEventListener('ended', () => { cardLine('The recording ended. Nothing plays next on its own.'); $('stage').classList.remove('is-playing'); $('play').textContent = '▶ Play again'; say('The recording ended. Nothing plays next on its own.'); });
  e.addEventListener('timeupdate', () => { if (!S.raf) { sync(e.currentTime); paintTime(e); } });
  e.addEventListener('seeked', () => { sync(e.currentTime); paintTime(e); });
  e.addEventListener('loadedmetadata', () => onMeta(e));
  e.addEventListener('durationchange', () => paintTime(e));
  e.addEventListener('error', () => { if (e.getAttribute('src')) say('This recording could not be played right now. The ledger link in the footer lists everything that is published.'); });
}

// ── events ──────────────────────────────────────────────────────────────────────────────────────────────────
function wire() {
  wireMedia($('audio')); wireMedia($('video'));
  $('play').addEventListener('click', onPlay);
  $('k-load').addEventListener('click', () => { const c = cur(); if (c) loadTranscript(c); });
  $('dial').addEventListener('click', (ev) => { const b = ev.target.closest('[data-id]'); if (b) select(b.dataset.id, { tap: true }); });
  $('dial').addEventListener('keydown', (ev) => {
    if (!['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(ev.key)) return;
    const tabs = [...$('dial').querySelectorAll('[data-id]')]; if (!tabs.length) return;
    let i = tabs.findIndex((t) => t.dataset.id === S.id); if (i < 0) i = 0;
    ev.preventDefault();
    i = ev.key === 'Home' ? 0 : ev.key === 'End' ? tabs.length - 1 : (i + (ev.key === 'ArrowDown' || ev.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length;
    select(tabs[i].dataset.id, { tap: true });
    $('dial').querySelector(`[data-id="${tabs[i].dataset.id}"]`).focus();
  });
  $('halls').addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-hall]'); if (!b) return;
    const opening = S.channels.find((c) => c.hall === b.dataset.hall && c.media) || S.channels.find((c) => c.hall === b.dataset.hall);
    if (opening) select(opening.id, { tap: true });
  });
  $('lines').addEventListener('click', (ev) => { const b = ev.target.closest('[data-seek]'); if (b) seekTo(Number(b.dataset.seek)); });
  const wrap = $('lines-wrap');
  for (const evn of ['wheel', 'touchmove', 'pointerdown']) wrap.addEventListener(evn, () => { S.followHoldUntil = performance.now() + 4000; }, { passive: true });
  const seek = $('seek');
  seek.addEventListener('pointerdown', () => { S.scrubbing = true; });
  seek.addEventListener('keydown', () => { S.scrubbing = true; });
  seek.addEventListener('input', () => { const e = activeEl(); if (e && Number.isFinite(e.duration)) { const t = (Number(seek.value) / 1000) * e.duration; $('time').textContent = `${clock(t)} / ${clock(e.duration)}`; sync(t); } });
  seek.addEventListener('change', () => { const e = activeEl(); if (e && Number.isFinite(e.duration)) e.currentTime = (Number(seek.value) / 1000) * e.duration; S.scrubbing = false; });
  $('speed').addEventListener('change', () => { const e = activeEl(); if (e) e.playbackRate = Number($('speed').value) || 1; });
  $('share').addEventListener('click', async () => {
    const e = activeEl(); updateUrl(e && S.attachedId === S.id ? e.currentTime : S.pendingSeek);
    const url = document.baseURI;
    try { await navigator.clipboard.writeText(url); say('Link copied. It opens this channel at this moment.'); } catch { say(`Copy this address: ${url}`); }
  });
  // one voice at a time: if another player on the page starts, this one steps back
  document.addEventListener('play', (ev) => { const e = activeEl(); const m = ev.target; if (e && m !== e && m && (m.tagName === 'AUDIO' || m.tagName === 'VIDEO') && !e.paused) e.pause(); }, true);
  document.addEventListener('visibilitychange', () => { const v = $('video'); if (document.hidden && !v.paused) v.pause(); });
}

boot();
