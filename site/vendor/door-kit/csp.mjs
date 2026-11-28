// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// The Content-Security-Policy of the pages the kit manages (hardening wave, integration issue I-11).
//
// THE PROBLEM. templates/theater and templates/radio ship a strict stand-alone policy (`style-src 'self'`, `connect-src 'self'`, …) inside a marker block
//   <!-- ohana:csp:start v0.1 --> <meta http-equiv="Content-Security-Policy" content="…"> <!-- ohana:csp:end -->
// and `ohana door add` then puts the frame on those same pages: the frame injects <style> elements, may load its script from the frames host and talks to the door's hub, so
// the browser reported a violation on every framed room page. The Door Kit owns the fix: it WRITES THE POLICY THE FRAME CAN RUN UNDER, from the door's own configuration, into
// that block (pit-kit leaves a block alone once it holds anything but its own stand-alone policy — `isOwnCsp`).
//
// THE POLICY (one for every page the kit manages; nothing is guessed, every origin below comes from the configuration or from the page data the owner already published):
//   default-src 'none'
//   script-src  'self' <frames origin: only for a CDN / own-host frame> <the language bridge's origin: only while the `globe` piece is wanted>
//   style-src   'self' 'unsafe-inline'      ← STYLES only: the frame injects <style> elements and sets style attributes. A style cannot run code (no expression(), no behaviours
//                                              in any browser we support) — the cost is that injected CSS could hide or restyle a page, never that it can act. Scripts stay strict.
//   img-src     'self' data: blob: <media origins>
//   media-src   'self' blob: <media origins>
//   connect-src 'self' <the hub's origin: chat.mode "worker"> <frames origin>
//   font-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'
// NO 'unsafe-eval', NO inline script, NO wildcard, NO scheme-only source. <media origins> are the https origins the pit's own data lists (theater/data/channels.json,
// radio/radio.json incl. the live layer's allowOrigins) — the very list the page's guard and pit-kit's own policy use; a door with none lists none.
//
// WHO WRITES WHAT. `frame.csp`: "pit" (default) — refresh the block on every page that CARRIES the placeholder block; "all" — also put a block in the <head> of every other page that wears
// the frame (`--csp`: an owner's page may have inline scripts this policy blocks, so it is a choice); "off" — touch nothing. A block that holds a policy neither pit-kit nor this module
// wrote is the OWNER's: it is left as it is and the doctor says what it lacks. test/csp.test.mjs + the browser test hold the generated policy to zero `securitypolicyviolation`
// events with the real vendored frame on desktop and a 390 px phone.
// PURE: no node:, no fs, no process.
import { LANG_ORIGIN } from './constants.mjs';
import { framePaths } from './dataset.mjs';
import { webPath } from './config.mjs';
import { normalizeRel } from './path.mjs';

export const CSP_PIECE = 'csp';

const escAttr = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
const unescAttr = (s) => String(s).replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
const parse = (t) => { try { return JSON.parse(t); } catch (e) { return null; } };

/** A canonical https origin: lower-case dotted name with a letter TLD (no numbers, no `localhost`, no userinfo, no wildcard, no path), an optional non-default port. */
const ORIGIN_RE = /^https:\/\/(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,62}(?::([1-9][0-9]{0,4}))?$/;
export function isOrigin(s) {
  if (typeof s !== 'string' || s.length > 255) return false;
  const m = ORIGIN_RE.exec(s);
  return !!m && (m[1] === undefined || (Number(m[1]) <= 65535 && m[1] !== '443'));
}
/** The origin of an absolute https URL, or null. */
export function originOf(u) {
  if (typeof u !== 'string') return null;
  const m = /^(https:\/\/[^/?#\s\\@]+)(?:[/?#]|$)/.exec(u);
  const o = m ? m[1].toLowerCase() : null;
  return o && isOrigin(o) ? o : null;
}

const uniq = (xs) => [...new Set(xs)].sort();

/** The https origin the frame is loaded from, or null when it is the page's own (vendored). */
export function frameOrigin(config) {
  if (config.frame.host === 'vendored') return null;
  return originOf(framePaths(config).src);
}

/** Does the dataset ask for the language bridge (a script from another site)? */
export function wantsLangBridge(config) {
  return config.frame.enabled !== false && Array.isArray(config.frame.pieces) && config.frame.pieces.includes('globe');
}

/** The https origin of the door's hub when the chat is a real, published one (chat.mode "worker"); a local hub is never published, so it is never in a page's policy. */
export function hubOrigin(config) {
  return config.chat && config.chat.mode === 'worker' ? originOf(config.chat.hub) : null;
}

/**
 * The https origins the pit's own data lists for recordings: theater/data/channels.json (`mediaOrigins.video` + `.audio`) and radio/radio.json (`mediaOrigins`
 * + the live layer's `allowOrigins`). Read from the project snapshot; anything that is not a canonical origin is ignored (it would be refused by the page's guard too).
 */
export function mediaOriginsOf(config, existing) {
  const out = [];
  if (!(existing instanceof Map)) return out;
  const td = normalizeRel(config.theater && config.theater.dir); const rd = normalizeRel(config.radio && config.radio.dir);
  const th = td ? parse(existing.get(webPath(config, td + '/data/channels.json'))) : null;
  if (th && th.mediaOrigins && typeof th.mediaOrigins === 'object') for (const k of ['video', 'audio']) if (Array.isArray(th.mediaOrigins[k])) out.push(...th.mediaOrigins[k]);
  const rj = rd ? parse(existing.get(webPath(config, rd + '/radio.json'))) : null;
  if (rj) {
    if (Array.isArray(rj.mediaOrigins)) out.push(...rj.mediaOrigins);
    if (rj.live && Array.isArray(rj.live.allowOrigins)) out.push(...rj.live.allowOrigins);
  }
  return uniq(out.filter(isOrigin));
}

/** → [[directive, [sources…]], …] in the fixed order of the policy. */
export function cspDirectives(config, existing) {
  const fo = frameOrigin(config);
  const lang = wantsLangBridge(config) ? LANG_ORIGIN : null;
  const hub = hubOrigin(config);
  const media = mediaOriginsOf(config, existing);
  return [
    ['default-src', ["'none'"]],
    ['script-src', ["'self'", ...uniq([fo, lang].filter(Boolean))]],
    ['style-src', ["'self'", "'unsafe-inline'"]],
    ['img-src', ["'self'", 'data:', 'blob:', ...media]],
    ['media-src', ["'self'", 'blob:', ...media]],
    ['connect-src', ["'self'", ...uniq([hub, fo].filter(Boolean))]],
    ['font-src', ["'self'"]],
    ['object-src', ["'none'"]],
    ['base-uri', ["'none'"]],
    ['form-action', ["'self'"]],
  ];
}

/** The policy as the string a <meta> carries. */
export function buildCspPolicy(config, existing = new Map()) {
  return cspDirectives(config, existing).map(([d, s]) => d + ' ' + s.join(' ')).join('; ');
}

/** The <meta> element for a policy (attribute value HTML-escaped the way the pit-kit templates escape theirs). */
export function cspMetaTag(policy) {
  return '<meta http-equiv="Content-Security-Policy" content="' + escAttr(policy) + '">';
}

/** → { policy, block } — the policy and the one line that goes between the markers. */
export function cspBlock(config, existing = new Map()) {
  const policy = buildCspPolicy(config, existing);
  return { policy, block: cspMetaTag(policy) };
}

// ── reading a block back ──────────────────────────────────────────────────────────────────────────────────────────────────────────
const META_RE = /^\s*<meta\s+http-equiv="Content-Security-Policy"\s+content="([^"]*)"\s*>\s*$/i;

/** "a b; c d" → Map(name → [tokens]) (the first occurrence of a directive wins, as in a browser); null when a directive has no name. */
export function parsePolicy(policy) {
  const out = new Map();
  for (const part of String(policy).split(';')) {
    const t = part.trim();
    if (!t) continue;
    const toks = t.split(/\s+/);
    if (!/^[a-z][a-z0-9-]*$/i.test(toks[0])) return null;
    const name = toks[0].toLowerCase();
    if (!out.has(name)) out.set(name, toks.slice(1));
  }
  return out;
}

const fixed = (toks, head, tailOk) => toks.length >= head.length && head.every((h, i) => toks[i] === h) && toks.slice(head.length).every(tailOk);
const SHAPES = {
  // what templates/theater and templates/radio ship (pit-kit's `cspMeta`): never loosened by a frame on the page, so the frame cannot run under it
  pit: [['default-src', (t) => fixed(t, ["'none'"], () => false)], ['script-src', (t) => fixed(t, ["'self'"], () => false)], ['style-src', (t) => fixed(t, ["'self'"], () => false)], ['img-src', (t) => fixed(t, ["'self'", 'data:'], isOrigin)],
    ['media-src', (t) => fixed(t, ["'self'", 'blob:'], isOrigin)], ['connect-src', (t) => fixed(t, ["'self'"], isOrigin)], ['font-src', (t) => fixed(t, ["'none'"], () => false)], ['object-src', (t) => fixed(t, ["'none'"], () => false)],
    ['frame-src', (t) => fixed(t, ["'none'"], () => false)], ['base-uri', (t) => fixed(t, ["'none'"], () => false)], ['form-action', (t) => fixed(t, ["'none'"], () => false)]],
  // what this module writes (any origins in the origin slots)
  ours: [['default-src', (t) => fixed(t, ["'none'"], () => false)], ['script-src', (t) => fixed(t, ["'self'"], isOrigin)], ['style-src', (t) => fixed(t, ["'self'", "'unsafe-inline'"], () => false)], ['img-src', (t) => fixed(t, ["'self'", 'data:', 'blob:'], isOrigin)],
    ['media-src', (t) => fixed(t, ["'self'", 'blob:'], isOrigin)], ['connect-src', (t) => fixed(t, ["'self'"], isOrigin)], ['font-src', (t) => fixed(t, ["'self'"], () => false)], ['object-src', (t) => fixed(t, ["'none'"], () => false)],
    ['base-uri', (t) => fixed(t, ["'none'"], () => false)], ['form-action', (t) => fixed(t, ["'self'"], () => false)]],
};
const matchesShape = (map, shape) => map.size === shape.length && [...map.keys()].every((k, i) => k === shape[i][0]) && shape.every(([name, ok]) => ok(map.get(name)));

/**
 * What is between the markers? → { kind: 'empty' | 'pit' | 'ours' | 'foreign', policy?, directives? }
 *   empty    nothing (or only blanks): ours to fill
 *   pit      EXACTLY the stand-alone policy pit-kit ships: ours to replace once the frame is on the page
 *   ours     a policy this module wrote (any origins): ours to refresh
 *   foreign  anything else — one the owner wrote, or a different shape of element: never touched
 */
export function classifyCspBlock(inner) {
  const text = inner === null || inner === undefined ? '' : String(inner);
  if (text.trim() === '') return { kind: 'empty' };
  const m = META_RE.exec(text);
  if (!m) return { kind: 'foreign' };
  const policy = unescAttr(m[1]);
  const directives = parsePolicy(policy);
  if (!directives) return { kind: 'foreign', policy };
  if (matchesShape(directives, SHAPES.pit)) return { kind: 'pit', policy, directives };
  if (matchesShape(directives, SHAPES.ours)) return { kind: 'ours', policy, directives };
  return { kind: 'foreign', policy, directives };
}

// ── is a policy safe, and can the frame run under it? (the doctor, and the tests) ────────────────────────────────────────────────
/**
 * → [{ code, level: 'fail' | 'warn', message }]. `fail`: the policy is unsafe or the frame cannot run under it. `warn`: worth the owner's look.
 *   unsafe-eval · unsafe-inline-script · wildcard · scheme-source · http-source  → fail (a loosened policy is no policy)
 *   frame-blocked  the frame's own script (or a configured origin: hub, frames host) is not allowed → fail
 *   no-default     `default-src` is not 'none' → warn
 */
export function checkCspPolicy(policy, config) {
  const out = [];
  const add = (code, level, message) => out.push({ code, level, message });
  const d = parsePolicy(policy);
  if (!d) { add('unreadable', 'fail', 'the policy cannot be read'); return out; }
  const all = [...d.entries()];
  const src = (name) => d.get(name) || d.get('default-src') || null;
  for (const [name, toks] of all) {
    for (const t of toks) {
      const l = t.toLowerCase();
      if (l === "'unsafe-eval'" || l === "'wasm-unsafe-eval'" || l === "'unsafe-hashes'") add('unsafe-eval', 'fail', name + ' allows ' + t);
      else if (t === '*' || t.includes('*')) add('wildcard', 'fail', name + ' allows "' + t + '" — a wildcard source');
      else if (/^[a-z][a-z0-9+.-]*:$/i.test(t) && !['data:', 'blob:'].includes(l)) add('scheme-source', 'fail', name + ' allows every address of the scheme ' + t);
      else if (/^http:/i.test(t)) add('http-source', 'fail', name + ' allows a plain-http source (' + t.slice(0, 40) + ')');
    }
  }
  const script = src('script-src') || [];
  if (script.some((t) => t.toLowerCase() === "'unsafe-inline'")) add('unsafe-inline-script', 'fail', 'script-src allows \'unsafe-inline\' — inline script would run');
  if (script.some((t) => ['data:', 'blob:'].includes(t.toLowerCase()))) add('script-from-data', 'fail', 'script-src allows data: or blob: — a script can be made out of text');
  if (d.get('default-src') && !(d.get('default-src').length === 1 && d.get('default-src')[0] === "'none'")) add('no-default', 'warn', "default-src is not 'none' — every kind of fetch that has no directive of its own is allowed");
  if (config && config.frame && config.frame.enabled !== false) {
    const fo = frameOrigin(config);
    if (!script.includes("'self'") && !(fo && script.includes(fo))) add('frame-blocked', 'fail', "script-src allows neither 'self' nor the frame's origin: the frame cannot run");
    if (fo && !script.includes(fo)) add('frame-blocked', 'fail', "script-src lacks the frames host " + fo + ' — the frame cannot load');
    const hub = hubOrigin(config);
    if (hub && !(src('connect-src') || []).includes(hub)) add('frame-blocked', 'fail', 'connect-src lacks the hub ' + hub + ' — the chat cannot reach it');
    if (fo && !(src('connect-src') || []).includes(fo)) add('frame-blocked', 'fail', 'connect-src lacks the frames host ' + fo + ' — the frame cannot read its base dataset');
    if (wantsLangBridge(config) && !script.includes(LANG_ORIGIN)) add('frame-blocked', 'warn', 'script-src lacks ' + LANG_ORIGIN + ' — the globe piece asks for the language bridge (leave "globe" out of frame.pieces for a door with no third-party script)');
    if (!(src('style-src') || []).some((t) => t.toLowerCase() === "'unsafe-inline'")) add('frame-blocked', 'fail', "style-src lacks 'unsafe-inline' — the frame injects <style> elements and cannot draw");
  }
  return out;
}
