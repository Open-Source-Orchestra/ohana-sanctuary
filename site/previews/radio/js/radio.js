// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka / Open Source Orchestra and the AI ʻohana — LIVE PIT, the original player (pit-live · player.html).
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana — modifications: adapted for the ʻOhana Sanctuary Kit, 2026-11-28.
// Additional term under AGPL-3.0 §7(b): keep "Built on LIVE PIT by Open Source Orchestra: Shaka Lei Kaumaka & the AI ʻohana
// (https://opensourceorchestra.org)" and the kit credit line visible in every copy and fork (see NOTICE).
//
// The radio page. Adapted from the listening room of LIVE PIT (pit-live · player.html, AGPL-3.0-or-later) and its frames radio dock.
// Laws of this file — the browser tests record the traffic and check each one:
//   • BEFORE A TAP the page asks for nothing but itself: no audio, no words, no live manifest, not even a <audio> element exists;
//   • a tap on Play creates ONE <audio> element (ever), asks for the track, and — only if a live manifest is configured —
//     loads live.js and reads that manifest once (no timer). Off air, the live layer stays invisible;
//   • only published_with_consent tracks carry a source (guard.js); every other state is listed in words, with no URL;
//   • one voice at a time: starting here pauses every other player on the page, and another player starting pauses this one;
//   • reduced motion (or ✦ Pause motion) stills the mandala; the sound never needs it.
import { normalize, labelFor, allowedUrl, readText, PUBLISHED } from './guard.js';

const $ = (id) => document.getElementById(id);
const mq = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : { matches: false };
const clock = (s) => { const t = Math.max(0, Math.floor(Number(s) || 0)); return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`; };
function h(tag, attrs, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) { if (v === false || v === null || v === undefined) continue; if (k === 'class') e.className = v; else e.setAttribute(k, v === true ? '' : String(v)); }
  for (const c of kids.flat(Infinity)) if (c !== null && c !== undefined && c !== false) e.append(c.nodeType ? c : document.createTextNode(String(c)));
  return e;
}

const S = { doc: null, tracks: [], i: -1, audio: null, mode: 'track', live: null, liveAsked: false, pendingSeek: null, calm: mq.matches, raf: 0, scrubbing: false, wordsFor: null, viz: null };
const playable = () => S.tracks.filter((t) => t.src);
const cur = () => S.tracks[S.i] || null;
const say = (m) => { $('status').textContent = m; };

function boot() {
  let raw = null;
  try { const el = $('pit-radio-data'); raw = el ? JSON.parse(el.textContent) : null; } catch { raw = null; }
  if (!raw) { $('title').textContent = 'The radio is closed'; say('The track list could not be read, so nothing is shown.'); $('play').disabled = true; return; }
  const doc = normalize(raw, { base: document.baseURI });
  S.doc = doc; S.tracks = doc.tracks;
  for (const d of doc.dropped) console.warn(`radio: a track was left out (${d.why})`);
  $('brand').textContent = doc.name; $('kicker').textContent = doc.name;
  const td = /^mailto:\S+$/.test(doc.takedown || '') ? doc.takedown : allowedUrl(doc.takedown || '', document.baseURI, []) || (/^https:\/\/\S+$/.test(doc.takedown || '') ? doc.takedown : '#takedown');
  $('takedown-link').href = td; $('takedown-top').href = td;
  const lg = allowedUrl(doc.ledger || '', document.baseURI, []); if (lg) $('ledger-link').href = lg;
  setCalm(S.calm, false);
  renderTracks();
  const q = new URLSearchParams(location.search);
  const wanted = /^[a-z0-9][a-z0-9-]{0,60}$/.test(q.get('track') || '') ? S.tracks.findIndex((t) => t.id === q.get('track') && t.src) : -1;
  const start = wanted >= 0 ? wanted : S.tracks.findIndex((t) => t.src);
  if (wanted >= 0 && q.has('t')) { const t = Number(q.get('t')); if (Number.isFinite(t) && t >= 0 && t < 360000) S.pendingSeek = t; }
  if (start < 0) { show(S.tracks.findIndex((t) => t.consent.status !== 'revoked')); $('play').disabled = true; $('play').setAttribute('aria-label', 'Nothing is playable yet'); say('Nothing here is published with consent yet, so there is nothing to play.'); }
  else show(start);
  wire(); drawMandala(false);
}

function renderTracks() {
  $('tracks').replaceChildren(...S.tracks.map((t, i) => {
    const l = labelFor(t); const revoked = t.consent.status === 'revoked';
    const label = h('span', { class: 't' }, h('strong', {}, revoked ? 'Taken down on request' : t.title || `Track ${t.number}`), h('small', {}, `${t.artist && !revoked ? t.artist + ' · ' : ''}${l.glyph} ${l.short}${t.durationSeconds && t.src ? ' · ' + clock(t.durationSeconds) : ''}`));
    if (t.src) return h('li', {}, h('button', { type: 'button', class: 'trk', 'data-i': String(i), 'aria-current': String(i === S.i) }, h('span', { class: 'n', 'aria-hidden': 'true' }, String(t.number)), label));
    return h('li', { class: 'held' }, h('div', { class: 'trk', 'data-held': t.consent.status }, h('span', { class: 'n', 'aria-hidden': 'true' }, String(t.number)), label));
  }));
}

function show(i) {
  const t = S.tracks[i]; if (!t) return;
  S.i = i;
  const l = labelFor(t);
  $('title').textContent = t.consent.status === 'revoked' ? 'This track was taken down' : t.title || `Track ${t.number}`;
  $('artist').textContent = t.consent.status === 'revoked' ? '' : t.artist || '';
  $('credit').textContent = [t.credit, t.license].filter(Boolean).join(' · ');
  const b = $('badge'); b.dataset.state = t.consent.status === PUBLISHED && !t.src ? 'incomplete' : t.consent.status; b.replaceChildren(h('span', { 'aria-hidden': 'true' }, l.glyph), ' ', l.short);
  $('consent-line').textContent = t.consent.line || l.long;
  $('lede').textContent = t.lede || '';
  $('words-btn').hidden = !(t.lyrics || t.chords); closeWords();
  for (const b2 of $('tracks').querySelectorAll('.trk[data-i]')) b2.setAttribute('aria-current', String(Number(b2.dataset.i) === i));
  $('time').textContent = `0:00 / ${t.durationSeconds ? clock(t.durationSeconds) : '—'}`; $('seek').value = '0'; $('seek').disabled = true;
  if (S.audio && S.mode === 'track') { S.audio.pause(); S.audio.removeAttribute('src'); try { S.audio.load(); } catch { /* nothing */ } }
  $('play').textContent = '▶'; $('play').setAttribute('aria-label', t.src ? `Play ${t.title}` : 'Nothing is playable yet');
  try { const u = new URL(document.baseURI); u.search = ''; if (t.src) u.searchParams.set('track', t.id); history.replaceState(history.state, '', u); } catch { /* sandboxed frame */ }
}

// ── the one <audio> ─────────────────────────────────────────────────────────────────────────────────────────
function ensureAudio() {
  if (S.audio) return S.audio;
  const a = document.createElement('audio'); a.preload = 'none'; a.setAttribute('aria-hidden', 'true'); a.volume = Number($('vol').value);
  $('player').append(a); S.audio = a;
  a.addEventListener('play', () => { hush(a); $('play').textContent = '❚❚'; const t = cur(); $('play').setAttribute('aria-label', S.mode === 'live' ? 'Pause the live stream' : `Pause ${t ? t.title : ''}`); $('stage-box').classList.add('is-playing'); say(S.mode === 'live' ? 'Listening live.' : `Now playing: ${t ? t.title : ''}`); mediaSession(); kick(); });
  a.addEventListener('pause', () => { $('play').textContent = '▶'; const t = cur(); $('play').setAttribute('aria-label', S.mode === 'live' ? 'Listen to the live stream' : `Play ${t ? t.title : ''}`); $('stage-box').classList.remove('is-playing'); drawMandala(false); });
  a.addEventListener('ended', () => { if (S.mode === 'live') { backToTracks(); return; } step(1, true); });
  a.addEventListener('timeupdate', () => paint());
  a.addEventListener('loadedmetadata', () => { if (S.pendingSeek !== null) { try { a.currentTime = Math.min(S.pendingSeek, Math.max(0, a.duration - 0.5)); } catch { /* retry later */ } S.pendingSeek = null; } $('seek').disabled = S.mode === 'live' || !Number.isFinite(a.duration); paint(); });
  a.addEventListener('error', () => { if (!a.getAttribute('src')) return; say(S.mode === 'live' ? 'The live stream could not be played.' : 'This track could not be played right now.'); });
  document.addEventListener('play', (ev) => { const m = ev.target; if (S.audio && m !== S.audio && m && (m.tagName === 'AUDIO' || m.tagName === 'VIDEO') && !S.audio.paused) S.audio.pause(); }, true);
  const AC = window.AudioContext || window.webkitAudioContext;
  // the mandala listens only when every possible source is on your own origin; a cross-origin source without CORS would turn into silence
  if (AC && !S.doc.origins.length && !(S.doc.live && S.doc.live.allowOrigins.length)) {
    try { const ctx = new AC(); const an = ctx.createAnalyser(); an.fftSize = 1024; an.smoothingTimeConstant = 0.8; const src = ctx.createMediaElementSource(a); src.connect(an); an.connect(ctx.destination); S.viz = { ctx, an, fd: new Uint8Array(an.frequencyBinCount) }; } catch { S.viz = null; }
  }
  return a;
}
function hush(self) { for (const m of document.querySelectorAll('audio,video')) if (m !== self && !m.paused) { try { m.pause(); } catch { /* ignore */ } } }

async function onPlay() {
  const t = cur(); const a = ensureAudio();
  if (S.viz && S.viz.ctx.state !== 'running') S.viz.ctx.resume().catch(() => {});
  askLive();
  if (!a.paused) { a.pause(); return; }
  if (S.mode === 'live' && S.live) { if (!a.getAttribute('src')) a.src = S.live.bust(); }
  else { if (!t || !t.src) return; if (a.getAttribute('src') !== t.src) a.setAttribute('src', t.src); }
  try { await a.play(); } catch (e) { if (e && e.name !== 'AbortError') say('This could not start. Try again.'); }
}
function step(d, keepPlaying) {
  const ps = S.tracks.map((t, i) => (t.src ? i : -1)).filter((i) => i >= 0); if (!ps.length) return;
  if (S.mode === 'live') backToTracks(true);
  const at = ps.indexOf(S.i); const next = ps[(at + d + ps.length) % ps.length];
  const was = keepPlaying || (S.audio && !S.audio.paused);
  show(next);
  if (was && !(keepPlaying && ps.length === 1)) onPlay();
}
function paint() {
  const a = S.audio; if (!a) return;
  const dur = S.mode === 'live' ? 0 : (Number.isFinite(a.duration) ? a.duration : (cur() && cur().durationSeconds) || 0);
  $('time').textContent = S.mode === 'live' ? `${clock(a.currentTime)} · live` : `${clock(a.currentTime)} / ${dur ? clock(dur) : '—'}`;
  if (!S.scrubbing && dur) $('seek').value = String(Math.round((a.currentTime / dur) * 1000));
  $('seek').setAttribute('aria-valuetext', `${clock(a.currentTime)} of ${dur ? clock(dur) : 'unknown'}`);
}
function mediaSession() {
  if (!('mediaSession' in navigator) || !window.MediaMetadata) return;
  const t = cur(); try {
    navigator.mediaSession.metadata = new window.MediaMetadata({ title: S.mode === 'live' ? (S.live && S.live.title) || 'Live' : t ? t.title : '', artist: t ? t.artist || '' : '', album: S.doc.name });
    navigator.mediaSession.setActionHandler('play', () => { if (S.audio && S.audio.paused) onPlay(); });
    navigator.mediaSession.setActionHandler('pause', () => { if (S.audio && !S.audio.paused) S.audio.pause(); });
    navigator.mediaSession.setActionHandler('nexttrack', () => step(1));
    navigator.mediaSession.setActionHandler('previoustrack', () => step(-1));
  } catch { /* unsupported action */ }
}

// ── the live layer: loaded after a tap, read once, invisible off air ────────────────────────────────
async function askLive() {
  if (S.liveAsked || !S.doc.live) return;
  S.liveAsked = true;
  try {
    const mod = await import('./live.js');
    const r = await mod.checkLive(S.doc.live, document.baseURI);
    if (!r.onAir) return;
    S.live = { url: r.url, title: r.title, bust: () => mod.bust(r.url) };
    $('live-title').textContent = [r.title, r.nowPlaying].filter(Boolean).join(' · ') || 'On air';
    $('live').hidden = false;
    $('live-btn').textContent = 'Listen live';
    say('The station is on air. You can listen live.');
  } catch { /* an unreachable layer stays invisible */ }
}
function listenLive() {
  if (!S.live) return;
  const a = ensureAudio(); S.mode = 'live'; a.pause(); a.setAttribute('src', S.live.bust()); $('seek').disabled = true;
  $('title').textContent = S.live.title || 'Live'; $('live-btn').textContent = 'Back to the tracks';
  a.play().catch(() => say('The live stream could not start.'));
}
function backToTracks(silent) {
  S.mode = 'track'; if (S.audio) { S.audio.pause(); S.audio.removeAttribute('src'); }
  $('live-btn').textContent = 'Listen live'; show(S.i >= 0 ? S.i : 0); if (!silent) say('Back to the tracks.');
}

// ── words and chords (only on a tap) ────────────────────────────────────────────────────────────────────────
function closeWords() { const w = $('words'); if (w) { w.hidden = true; $('words-btn').setAttribute('aria-expanded', 'false'); $('words-btn').textContent = 'Show words and chords'; } }
async function toggleWords() {
  const t = cur(); const w = $('words');
  if (!w.hidden) { closeWords(); return; }
  w.hidden = false; $('words-btn').setAttribute('aria-expanded', 'true'); $('words-btn').textContent = 'Hide words and chords';
  if (S.wordsFor === t.id) return;
  $('lyrics').textContent = 'Loading the words…'; $('lyrics').hidden = false; $('chords').hidden = true; // honest while the (text) files arrive
  const get = async (u) => { if (!u) return ''; const r = await fetch(u, { credentials: 'omit', cache: 'no-cache' }); if (!r.ok) throw new Error(String(r.status)); return readText(r, 65536, { truncate: true }); }; // the opening 64 kB, however long the file is
  try { const [l, c] = await Promise.all([get(t.lyrics), get(t.chords)]); $('lyrics').textContent = l; $('chords').textContent = c; $('lyrics').hidden = !l; $('chords').hidden = !c; S.wordsFor = t.id; }
  catch { $('lyrics').textContent = 'The words could not be loaded.'; $('lyrics').hidden = false; $('chords').hidden = true; }
}

// ── the mandala: drawn only from the sound you hear; silence draws stillness ────────────────────────────────
function setCalm(on, remember) { S.calm = !!on; document.documentElement.classList.toggle('calm', S.calm); $('calm').setAttribute('aria-pressed', String(S.calm)); if (S.calm && S.raf) { cancelAnimationFrame(S.raf); S.raf = 0; } drawMandala(false); if (!S.calm) kick(); }
function kick() { if (S.calm || S.raf || !S.audio || S.audio.paused || !S.viz || document.hidden) return; S.raf = requestAnimationFrame(loop); }
function loop() { S.raf = 0; const a = S.audio; if (!a || a.paused || S.calm) return; drawMandala(true); S.raf = requestAnimationFrame(loop); }
let bands = new Float32Array(12), rot = 0;
function drawMandala(active) {
  const cv = $('viz'); const g = cv.getContext('2d'); if (!g) return;
  if (active && S.viz) { S.viz.an.getByteFrequencyData(S.viz.fd); const n = S.viz.fd.length; for (let b = 0; b < 12; b++) { const lo = Math.floor((n * b) / 12 / 2) + 1, hi = Math.max(lo + 1, Math.floor((n * (b + 1)) / 12 / 2)); let s = 0; for (let k = lo; k < hi; k++) s += S.viz.fd[k]; bands[b] = Math.pow(s / (hi - lo) / 255, 1.25); } rot += 0.004; } else bands.fill(0);
  const w = cv.width, hh = cv.height, R = Math.min(w, hh) / 2 * 0.95;
  g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, w, hh); g.translate(w / 2, hh / 2);
  const halo = g.createRadialGradient(0, 0, R * 0.08, 0, 0, R); halo.addColorStop(0, `rgba(246,218,160,${active ? 0.3 : 0.12})`); halo.addColorStop(1, 'rgba(246,218,160,0)'); g.fillStyle = halo; g.beginPath(); g.arc(0, 0, R, 0, 6.2832); g.fill();
  g.lineWidth = Math.max(1, R * 0.007); g.strokeStyle = 'rgba(247,238,220,0.4)'; for (const f of [0.985, 0.9, 0.57, 0.31]) { g.beginPath(); g.arc(0, 0, R * f, 0, 6.2832); g.stroke(); }
  g.rotate(rot);
  for (let i = 0; i < 12; i++) { const u = i <= 6 ? i : 12 - i; const v = (bands[Math.min(11, u * 2)] + bands[Math.min(11, u * 2 + 1)]) / 2; const r0 = R * 0.31, r1 = R * (0.47 + 0.42 * v), wd = R * (0.1 + 0.03 * v); g.save(); g.rotate(i * 0.5236 - 1.5708); const gr = g.createLinearGradient(r0, 0, r1, 0); gr.addColorStop(0, `rgba(246,218,160,${0.22 + 0.5 * v})`); gr.addColorStop(1, `rgba(255,179,230,${0.08 + 0.55 * v})`); g.fillStyle = gr; g.strokeStyle = `rgba(255,246,230,${0.45 + 0.5 * v})`; g.beginPath(); g.moveTo(r0, 0); g.quadraticCurveTo((r0 + r1) / 2, wd, r1, 0); g.quadraticCurveTo((r0 + r1) / 2, -wd, r0, 0); g.fill(); g.stroke(); g.restore(); }
  for (let i = 0; i < 48; i++) { let b = i % 12; b = b <= 6 ? b : 12 - b; const v = bands[Math.min(11, 5 + b)]; const a = i * 0.1309, rr = R * (0.66 + 0.24 * v); g.fillStyle = i % 2 ? `rgba(159,240,255,${0.3 + 0.6 * v})` : `rgba(247,238,220,${0.35 + 0.6 * v})`; g.beginPath(); g.arc(Math.cos(a) * rr, Math.sin(a) * rr, R * (0.011 + 0.026 * v), 0, 6.2832); g.fill(); }
  g.rotate(-rot); const dh = R * (0.2 + 0.07 * (bands[0] * 0.6 + bands[1] * 0.4)), dw = R * 0.12; g.lineWidth = Math.max(1.2, R * 0.012); g.strokeStyle = 'rgba(246,218,160,0.9)'; g.fillStyle = 'rgba(109,27,53,0.55)'; g.beginPath(); g.moveTo(0, -dh); g.lineTo(dw, 0); g.lineTo(0, dh); g.lineTo(-dw, 0); g.closePath(); g.fill(); g.stroke();
  $('viznote').textContent = active ? 'drawn live from the sound you hear' : S.calm ? 'motion paused' : 'the mandala waits for sound';
}

// ── events ──────────────────────────────────────────────────────────────────────────────────────────────────
function wire() {
  $('play').addEventListener('click', onPlay);
  $('prev').addEventListener('click', () => step(-1));
  $('next').addEventListener('click', () => step(1));
  $('tracks').addEventListener('click', (ev) => {
    const b = ev.target.closest('.trk[data-i]'); if (!b) return;
    if (S.mode === 'live') backToTracks(true);
    const i = Number(b.dataset.i);
    if (i !== S.i) show(i);
    onPlay();
  });
  $('words-btn').addEventListener('click', toggleWords);
  $('calm').addEventListener('click', () => setCalm(!S.calm, true));
  $('live-btn').addEventListener('click', () => { if (S.mode === 'live') backToTracks(); else listenLive(); });
  const seek = $('seek');
  seek.addEventListener('pointerdown', () => { S.scrubbing = true; }); seek.addEventListener('keydown', () => { S.scrubbing = true; });
  seek.addEventListener('input', () => { const a = S.audio; if (a && Number.isFinite(a.duration)) $('time').textContent = `${clock((Number(seek.value) / 1000) * a.duration)} / ${clock(a.duration)}`; });
  seek.addEventListener('change', () => { const a = S.audio; if (a && Number.isFinite(a.duration)) a.currentTime = (Number(seek.value) / 1000) * a.duration; S.scrubbing = false; });
  $('vol').addEventListener('input', () => { if (S.audio) S.audio.volume = Number($('vol').value); });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) kick(); });
}

boot();
