// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// FACTS: what the sibling lanes (gift rail · PIT · theater · radio) have already written into the project, read back from the files
// themselves. A piece of the frame, a line of llms.txt or a section of ohana.json appears only when its facts exist — so a second run,
// the doctor and the browser wizard all see exactly the same project, with no state kept anywhere else (law L17: nothing is claimed
// that the files do not show). PURE: no node:, no fs, no process. Explicit `opts.facts` of buildKit win over derived ones.
import { webPath } from './config.mjs';
import { urlOf } from './surfaces.mjs';
import { normalizeRel } from './path.mjs';
import { l21Lane } from './l21.mjs';

const isHttps = (u) => typeof u === 'string' && /^https:\/\//.test(u);
const parse = (t) => { try { return JSON.parse(t); } catch (e) { return null; } };
const clip = (s, n) => (typeof s === 'string' ? s.slice(0, n) : undefined);

// ── law L8, the second lock (PAʻA DOOR-3): the dataset names a track only if the radio PAGE itself would play it ─────────────────────
// The frame's radio piece plays every track the dataset hands it and checks nothing of its own, so the page's rule (templates/radio/js/
// guard.js: consentComplete + allowedUrl + mediaOrigins) runs HERE, before a track can reach it: a yes with a name and a real date, an id
// that is clean and not repeated, a source that is this door's own or an https origin the owner listed in radio.json — and, when the
// pit's consent ledger is part of the project, the same yes on the ledger. This file is pure (no clock, no URL object), so the rule is
// written with plain strings and every doubt means "leave the track out": test/facts-consent.test.mjs holds it to a strict SUBSET of
// what the page accepts (and to everything pit-kit itself writes).
const TRACK_ID = /^[a-z0-9](?:[a-z0-9-]{0,60}[a-z0-9])?$/;
const ISO_AT = /^(\d{4})-(\d{2})-(\d{2})(?:T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,9})?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d))?$/;
const DAYS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
const realDate = (s) => {
  const m = typeof s === 'string' ? ISO_AT.exec(s) : null;
  if (!m) return false;
  const y = +m[1], mo = +m[2], d = +m[3];
  return mo >= 1 && mo <= 12 && d >= 1 && d <= (mo === 2 && ((y % 4 === 0 && y % 100 !== 0) || y % 400 === 0) ? 29 : DAYS[mo - 1]);
};
const named = (s) => typeof s === 'string' && s.trim().length > 0 && s.length <= 200;
/** a recorded yes: published, said by someone named, on a real date */
const hasYes = (c) => !!c && typeof c === 'object' && c.status === 'published_with_consent' && named(c.confirmedBy) && realDate(c.confirmedAt);
const BLANK = /[\s\x00-\x1f]/;
const LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
/** the origin of an absolute https URL in canonical form (lower-case name, no default port, a name rather than a number, no punycode, no userinfo), else null */
function httpsOrigin(u) {
  const m = /^https:\/\/([a-z0-9.-]+)(?::([1-9]\d{0,4}))?(?:[/?#]|$)/.exec(u);
  if (!m || (m[2] && (+m[2] > 65535 || m[2] === '443'))) return null;
  const labels = m[1].split('.');
  if (labels.length < 2 || !labels.every((l) => LABEL.test(l) && !l.startsWith('xn--')) || !/^[a-z]/.test(labels[labels.length - 1])) return null;
  return 'https://' + m[1] + (m[2] ? ':' + m[2] : '');
}
/** may the page play this source? a path inside this door, or an https URL on an origin the owner listed — never a scheme, a "//", a backslash, userinfo */
function sourceOk(src, origins) {
  if (typeof src !== 'string' || !src || src.length > 2048 || BLANK.test(src) || src.includes('\\') || src.startsWith('//')) return false;
  if (/^[^/?#]*:/.test(src)) { const o = httpsOrigin(src); return o !== null && origins.has(o); } // has a scheme: only https on a listed origin
  return true; // a relative path resolves inside the page's own origin
}

/** → { giftHref?, x402Url?, walletManifest?, rails?, pit?, theater?, radio? } */
export function deriveFacts(config, existing) {
  const W = (p) => webPath(config, p);
  const has = (p) => existing.has(p);
  const base = config.site.base;
  const f = {};

  if (has(W('gift/index.html')) && has(W('gift/chains.json'))) f.giftHref = urlOf(config, 'gift/');
  // DOOR-4: a payment file this door INHERITED (it pays someone else, or was signed for another origin) is never a fact about THIS door; buildKit refuses it outright
  const foreign = new Set(l21Lane(config, existing).map((e) => e.path));
  if (has(W('x402-bless.json')) && !foreign.has(W('x402-bless.json'))) f.x402Url = urlOf(config, 'x402-bless.json');
  const wm = normalizeRel(config.owner.wallet_manifest);
  if (wm !== null && has(W(wm)) && !foreign.has(W(wm))) f.walletManifest = true;
  const oj = existing.get(W('.well-known/ohana.json'));
  const prev = typeof oj === 'string' ? parse(oj) : null;
  if (prev && prev.rails && Array.isArray(prev.rails.x402) && Array.isArray(prev.rails.direct) && Array.isArray(prev.rails.hand) && f.x402Url) f.rails = { x402: prev.rails.x402, direct: prev.rails.direct, hand: prev.rails.hand };

  if (config.sanctuary.enabled && has(W('.well-known/ohana-reserve.json'))) f.reserve = { public_view: urlOf(config, '.well-known/ohana-reserve.json') };
  if (config.pit.enabled) {
    const d = normalizeRel(config.pit.dir);
    if (d && has(W(d + '/pit.json'))) {
      f.pit = { manifest: urlOf(config, d + '/pit.json') };
      if (has(W(d + '/index.html'))) f.pit.href = base + d + '/';
    }
  }
  if (config.theater.enabled) {
    const d = normalizeRel(config.theater.dir);
    if (d && has(W(d + '/index.html')) && has(W(d + '/data/channels.json'))) f.theater = { href: base + d + '/', channels: base + d + '/data/channels.json', url: urlOf(config, d + '/'), channelsUrl: urlOf(config, d + '/data/channels.json') };
  }
  if (config.radio.enabled) {
    const d = normalizeRel(config.radio.dir);
    const rj = d ? parse(existing.get(W(d + '/radio.json'))) : null;
    if (d && rj && has(W(d + '/index.html')) && Array.isArray(rj.tracks)) {
      const tracks = [];
      const origins = new Set((Array.isArray(rj.mediaOrigins) ? rj.mediaOrigins : []).filter((o) => typeof o === 'string' && /^https:\/\/[A-Za-z0-9.-]+(?::\d+)?$/.test(o)));
      // the pit's consent ledger, when this project has one: the same yes must stand on it (a hand-edited, merged or stale radio.json is the case this exists for)
      const pitDir = normalizeRel(config.pit.dir);
      const ledgerText = pitDir ? existing.get(W(pitDir + '/consent-ledger.json')) : undefined;
      let ledger = null; // null = no ledger in this project: the record in radio.json stands alone, as it does on the page
      if (ledgerText !== undefined) { const l = parse(ledgerText); ledger = new Map(); for (const e of l && Array.isArray(l.entries) ? l.entries : []) if (e && typeof e.id === 'string' && !ledger.has(e.id)) ledger.set(e.id, e); } // unreadable ⇒ empty ⇒ no track passes
      const seen = new Set();
      const omitted = []; // a track WITH a recorded yes that the dataset still leaves out, and why — so the owner is told the true reason, not "no consented tracks yet" (INTEGRATION-ISSUES I-7)
      for (const t of rj.tracks) {
        // only what the owner published WITH CONSENT may reach a public dataset (law L8); everything else is left out, not hidden
        if (!t || typeof t !== 'object' || typeof t.id !== 'string' || !TRACK_ID.test(t.id) || seen.has(t.id)) continue; // the page drops a repeated id: so does the dataset (and the first one holds the id even if it is left out)
        seen.add(t.id);
        if (!hasYes(t.consent)) continue;
        const left = (why) => { if (omitted.length < 20) omitted.push({ id: t.id, why }); };
        if (typeof t.src !== 'string' || !t.title) { left('no title or source'); continue; }
        if (!t.license) { left('no licence'); continue; }
        if (!sourceOk(t.src, origins)) { left('its source is neither in the radio folder nor on a declared media origin'); continue; }
        if (ledger) { const e = ledger.get(t.id); if (!e || e.state !== 'published_with_consent' || !e.consent || e.consent.confirmedBy !== t.consent.confirmedBy || e.consent.confirmedAt !== t.consent.confirmedAt) { left('the pit ledger does not hold the same yes'); continue; } }
        if (!t.artist && !t.credit) { left('no artist or credit'); continue; }
        const o = { title: clip(t.title, 120), src: isHttps(t.src) ? t.src : base + d + '/' + t.src.replace(/^\/+/, ''), license: clip(t.license, 200) };
        if (t.artist) o.artist = clip(t.artist, 120);
        if (t.credit) o.credit = clip(t.credit, 200);
        tracks.push(o);
        if (tracks.length >= 60) break;
      }
      f.radio = { tracks, omitted, url: urlOf(config, d + '/'), manifestUrl: urlOf(config, d + '/radio.json') };
    }
  }
  return f;
}
