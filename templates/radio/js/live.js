// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka / Open Source Orchestra and the AI ʻohana — LIVE PIT, the original player (pit-live · player.html).
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana — modifications: adapted for the ʻOhana Sanctuary Kit, 2026-11-28.
// Additional term under AGPL-3.0 §7(b): keep "Built on LIVE PIT by Open Source Orchestra: Shaka Lei Kaumaka & the AI ʻohana
// (https://opensourceorchestra.org)" visible in every copy and fork (see NOTICE).
//
// live.js — the optional live layer of the radio. It is loaded ONLY after a tap on Play, and only when the radio data
// names a live manifest (`live.manifest`). It reads that manifest ONCE per page view — no timer, no polling — and the page shows
// nothing at all unless the station is on air with an audio source this page may play: off air, the layer is invisible.
// The decision rule is the one of the LIVE PIT protocol (v0.2 §2): on_air true ⇒ on · false ⇒ off · "auto" ⇒ the manifest's own `live`.
// Adapted from the receiver of pit-live (player.html · AGPL-3.0-or-later); see SOURCES.md.
import { allowedUrl, readText } from './guard.js';

// a live manifest is a handful of fields; anything bigger is not one, and is refused before it is parsed
const MAX_MANIFEST_BYTES = 64 * 1024;

const str = (v, n) => (typeof v === 'string' ? v.slice(0, n) : '');

/** decide(manifest, live, base) → { onAir, … }. Only an `audio` source on an allowed origin can ever be played. */
export function decide(m, live, base) {
  if (!m || typeof m !== 'object' || Array.isArray(m)) return { onAir: false, reason: 'bad-manifest' };
  const on = m.on_air === true ? true : m.on_air === false ? false : !!m.live;
  if (!on) return { onAir: false, reason: 'off-air' };
  const origins = (live && live.allowOrigins) || [];
  const sources = Array.isArray(m.sources) ? m.sources : [];
  for (const s of sources) {
    if (!s || s.type !== 'audio') continue;
    const url = allowedUrl(s.url, base, origins);
    if (url) return { onAir: true, url, title: str(m.title, 140), nowPlaying: str(m.now_playing, 200), venue: str(m.venue, 160), label: str(s.label, 100) };
  }
  return { onAir: false, reason: 'no-playable-source' };
}

/** checkLive(live, base) → Promise<{ onAir, … }> — one request, a 6-second limit, never throws */
export async function checkLive(live, base, { timeoutMs = 6000 } = {}) {
  const url = live && allowedUrl(live.manifest, base, live.allowOrigins || []);
  if (!url) return { onAir: false, reason: 'manifest-not-allowed' };
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const r = await fetch(url, { cache: 'no-store', credentials: 'omit', signal: ctl.signal });
    if (!r.ok) return { onAir: false, reason: `http-${r.status}` };
    return decide(JSON.parse(await readText(r, MAX_MANIFEST_BYTES)), live, base);
  } catch (e) { return { onAir: false, reason: e && e.message === 'too large' ? 'too-large' : 'unreachable' }; } finally { clearTimeout(timer); }
}

/** a stale cache must never serve yesterday's stream */
export const bust = (url) => url + (url.includes('?') ? '&' : '?') + 't=' + Date.now();
