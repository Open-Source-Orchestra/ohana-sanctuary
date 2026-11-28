// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// The door's frame dataset (frames/doors/<host>.json, schema osoframes/0.1) and the one <script> tag that loads the frame.
// PURE: no node:, no fs, no process.
//
// DESIGN (docs/SPEC-NOTES.md, finding F-1 and F-2):
//  * The dataset `extends` the neutral `minimal` base (by absolute CDN URL, or by a relative path to the vendored copy) — NOT the
//    universe: the universe carries the originator's payment rails, whose keys a child cannot remove, and a ceremony in the
//    originator's twin voice, which a child cannot override.
//  * EVERY slot is a full list, so nothing a base dataset may add later can appear on a forker's door.
//  * No door ever carries `gift: true` (the frames gift card, v0.1.8–v0.1.11, is hard-wired to the ʻohana wallet — law L21 FORKS PAY THEMSELVES).
//    The 🌊 door, when the owner has a gift page, is a PLAIN LINK to the owner's own page.
//  * `chat`/`totem` items are emitted only with an explicit https hub of the owner (a frames chat item without a hub falls back to
//    the ʻohana's hub!), never with a loopback address (a visitor's browser would knock on the visitor's own machine).
import { FRAMES_CDN, FRAMES_SCHEMA_URL, FRAMES_PARENT } from './constants.mjs';
import { hostOf, frameIdFor } from './config.mjs';
import { dirname, normalizeRel, relative } from './path.mjs';
import { frameTag } from './html.mjs';

const isHttps = (u) => typeof u === 'string' && /^https:\/\//.test(u);
const slugOf = (s, max) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, max).replace(/-+$/g, '');

/** Where things live for this config and frames mode. All "Rel" values are web-root-relative; URLs start with site.base. */
export function framePaths(config, modeOverride) {
  const mode = modeOverride || config.frame.host;
  const base = config.site.base || '/';
  const datasetRel = normalizeRel(config.frame.dataset);
  let src; let parentUrl; let integrity;
  if (mode === 'vendored') {
    src = base + 'vendor/frames/frames.js';
    parentUrl = relative(dirname(datasetRel), 'vendor/frames/frames/' + FRAMES_PARENT + '.json');
  } else if (mode === 'cdn') {
    // DOOR-6: a pinned door loads a VERSIONED path (the CDN deploys the unversioned one in place, so no hash could ever hold for it) with its SRI hash
    const pin = config.frame.pin;
    const root = pin ? FRAMES_CDN + '/v' + pin.version : FRAMES_CDN;
    src = root + '/frames.js';
    parentUrl = root + '/frames/' + FRAMES_PARENT + '.json';
    if (pin) integrity = pin.integrity;
  } else {
    const h = String(mode).replace(/\/+$/, '');
    src = h + '/frames.js';
    parentUrl = h + '/frames/' + FRAMES_PARENT + '.json';
  }
  return { mode, base, datasetRel, datasetUrl: base + datasetRel, src, parentUrl, ...(integrity ? { integrity } : {}) };
}

/** The single line the kit puts before </body> on every page. */
export function buildFrameTag(config, modeOverride) {
  const p = framePaths(config, modeOverride);
  return frameTag({ src: p.src, dataset: p.datasetUrl, integrity: p.integrity });
}

function sitePath(base, p) {
  if (/^https:\/\//.test(p)) return p;
  return base + String(p).replace(/^\/+/, '');
}

const tipOf = (s) => String(s).slice(0, 200);

/** The chat piece for the default agent, wired to `hub`. */
function chatItem(config, host, defAgent, hub) {
  return { kind: 'chat', id: 'chat', label: 'Talk to ' + defAgent.name, name: defAgent.name, emoji: defAgent.emoji, hub, storage: slugOf(host, 32) || 'door', face: defAgent.face, greeting: ('Hello! I am ' + defAgent.name + ', an AI agent — a machine, and I say so. I answer for ' + config.site.name + '. Replies can take a moment.').slice(0, 560), tip: tipOf('A live line to ' + defAgent.name + ', an AI agent of this door. Replies take a moment.') };
}

/** The totem: one face per agent, wired to `hub`. */
function totemItem(config, agents, hub) {
  return { kind: 'totem', id: 'totem', label: config.site.name + ' agents', hub, route: 'prefix', faces: agents.slice(0, 12).map((a) => ({ k: a.face, n: a.name, e: a.emoji, c: a.color })), tip: 'Tap a face to talk. They are AI agents, and they say so.' };
}

const LOOPBACK_HUB = /^http:\/\/(?:127\.0\.0\.1|localhost)(?::\d{1,5})?\/?$/;

/**
 * `ohana dev` ONLY: the chat and the totem pointed at a LOOPBACK hub, as an overlay dataset that the dev server hands to the frame
 * (`window.__framesOverlay`, merged by piece id). It is never written to a file and never part of the door's dataset: a loopback address in
 * a published page would send every visitor's browser to the visitor's own machine. → { slots } | null (nothing to show: no agent, or the
 * pieces are not wanted). Anything but http://127.0.0.1:<port> / http://localhost:<port> is refused.
 */
export function devOverlay(config, hubUrl) {
  if (typeof hubUrl !== 'string' || !LOOPBACK_HUB.test(hubUrl)) throw new Error('devOverlay takes a loopback hub address only (http://127.0.0.1:<port>)');
  const hub = hubUrl.replace(/\/+$/, '');
  const wants = new Set(config.frame.pieces);
  const agents = config.agents;
  const defAgent = agents.find((a) => a.default) || agents[0] || null;
  if (!defAgent) return null;
  const slots = {};
  if (wants.has('chat')) slots['bottom-right'] = [chatItem(config, hostOf(config.site.origin), defAgent, hub)];
  if (wants.has('totem')) slots.right = [totemItem(config, agents, hub)];
  return Object.keys(slots).length ? { slots } : null;
}

/**
 * Build the dataset. ctx: { mode?, facts?: { giftHref?, x402Url?, theater?: {href, channels}, radio?: {tracks[]}, pit?: {href} } }
 * → { dataset, notes[] }   (notes explain every piece that was asked for but not emitted, and why)
 */
export function buildDataset(config, ctx = {}) {
  const notes = [];
  const facts = ctx.facts || {};
  const p = framePaths(config, ctx.mode);
  const host = hostOf(config.site.origin);
  const wants = new Set(config.frame.pieces);
  const agents = config.agents;
  const defAgent = agents.find((a) => a.default) || agents[0] || null;
  const hub = config.chat.mode === 'worker' && isHttps(config.chat.hub) ? config.chat.hub : null;
  const skip = (piece, why) => { if (wants.has(piece)) notes.push('piece "' + piece + '" not emitted: ' + why); };
  const tip = (s) => String(s).slice(0, 200);

  const slots = { 'top-left': [], left: [], 'bottom-left': [], 'bottom-right': [], right: [], 'top-right': [], overlay: [] };

  // top-left: the language globe and the ceremony (a words-only walk: no voice object ⇒ nobody's twin voice is ever played)
  if (wants.has('globe')) slots['top-left'].push({ kind: 'globe', id: 'globe', tip: 'Choose your language. The page and the frame follow you.' });
  if (wants.has('ceremony')) slots['top-left'].push({ kind: 'tour', id: 'ceremony', emoji: '🌺', label: 'A walk around this door', pin: true, tip: 'A short walk around this frame, one button at a time, in words.' });

  // left: theater · home · the owner's first doors · PIT
  if (wants.has('theater')) {
    if (facts.theater) slots.left.push({ kind: 'theater', id: 'theater', label: 'Theater', href: facts.theater.href, channels: facts.theater.channels });
    else skip('theater', 'no theater yet (needs the pit-kit theater template: run `ohana theater init`)');
  }
  slots.left.push({ kind: 'door', id: 'home', emoji: '🏠', label: 'Home', href: p.base, tip: tip('Back to the front door of ' + config.site.name + '.'), anim: 'bob' });
  const used = new Set(['home']);
  (config.frame.doors || []).forEach((d, i) => {
    let id = slugOf(d.label, 40) || 'door-' + (i + 1);
    if (used.has(id)) id = id + '-' + (i + 1);
    used.add(id);
    const it = { kind: 'door', id, emoji: d.emoji || '🚪', label: d.label, href: sitePath(p.base, d.href) };
    if (d.tip) it.tip = d.tip;
    it.anim = d.anim || 'none';
    slots.left.push(it);
  });
  if (config.pit.enabled && facts.pit && facts.pit.href) slots.left.push({ kind: 'door', id: 'pit', emoji: '📡', label: 'PIT', href: facts.pit.href, tip: 'The public information trail of this door: what, where, when — consent first.', anim: 'none' });

  // bottom-right: chat (the default agent) · radio
  if (wants.has('chat')) {
    if (!defAgent) skip('chat', 'no agent yet (add one with `ohana agent new <slug>`)');
    else if (!hub) skip('chat', 'chat.mode is "local": the chat line needs the https address of your deployed hub (a loopback address would send visitors\' browsers to their own machines)');
    else slots['bottom-right'].push(chatItem(config, host, defAgent, hub));
  }
  if (wants.has('radio')) {
    if (facts.radio && facts.radio.tracks && facts.radio.tracks.length) slots['bottom-right'].push({ kind: 'radio', id: 'radio', label: 'Radio', tracks: facts.radio.tracks, tip: 'Songs shared with the artists\' consent. Nothing plays until you press play.' });
    else if (facts.radio && facts.radio.omitted && facts.radio.omitted.length) {
      const why = [...new Set(facts.radio.omitted.map((o) => o.why))].join('; ');
      skip('radio', `${facts.radio.omitted.length} track(s) with a recorded yes are left out of the frame's radio — ${why} (a track reaches the frame with its licence and an artist or a credit: \`ohana radio add … --license <SPDX> --artist <name>\`)`);
    } else skip('radio', 'no consented tracks yet (needs the pit-kit radio template: run `ohana radio init`)');
  }

  // right: the totem — one face per agent
  if (wants.has('totem')) {
    if (!agents.length) skip('totem', 'no agent yet');
    else if (!hub) skip('totem', 'needs the https address of your deployed hub (chat.mode "worker")');
    else slots.right.push(totemItem(config, agents, hub));
  }

  // top-right: 🌊 a PLAIN LINK to the owner's own gift page (never gift:true — see the header)
  const rails = {};
  const links = config.gift.links || {};
  for (const k of ['stripe', 'paypal', 'venmo']) if (isHttps(links[k])) rails[k] = links[k];
  const pool = isHttps(links.pool) ? links.pool : (facts.giftHref || null);
  if (pool) rails.pool = pool;
  const x402 = isHttps(links.x402) ? links.x402 : (facts.x402Url || null);
  if (x402) rails.x402 = x402;
  if (wants.has('gift')) {
    if (pool) slots['top-right'].push({ kind: 'door', id: 'gift', emoji: '🌊', label: 'Give', href: pool, pin: true, tip: tip('Ways to give to ' + config.owner.name + ' — straight to their own wallet or page.'), anim: 'sway' });
    else skip('gift', 'no gift page of yours yet (set gift.links.pool, or generate one with `ohana gift config`); the frame\'s own gift card is never used on a fork — it is hard-wired to the originator\'s wallet');
  }

  // overlay: the gratitude line (only for rails that exist) · the owner's own signature
  if (wants.has('thanks')) {
    if (rails.x402 || rails.stripe || rails.paypal || rails.venmo) slots.overlay.push({ kind: 'thanks', id: 'thanks', seconds: 3, tip: 'A three-second thank-you for every gift, with the rails you chose.' });
    else skip('thanks', 'no gift rails of yours yet');
  }
  if (wants.has('signature')) {
    const sig = config.frame.signature;
    if (!sig) notes.push('piece "signature" not emitted: set frame.signature {src, by} to YOUR own signature file (a signature is a person\'s own mark)');
    else {
      const rel = normalizeRel(sig.src);
      slots.overlay.push({ kind: 'signature', id: 'signature', src: relative(dirname(p.datasetRel), rel), at: 'bottom-right', by: sig.by, duration: 2800, delay: 1200, width: 210 });
    }
  }

  const dataset = {
    $schema: FRAMES_SCHEMA_URL,
    frame: 'osoframes/0.1',
    extends: p.parentUrl,
    host,
    id: frameIdFor(host),
    name: config.site.name,
    emoji: config.site.emoji,
    accent: config.site.accent,
  };
  if (config.site.description) dataset.description = config.site.description;
  dataset.credit = { add: [config.owner.name] };
  dataset.license = { data: 'CC-BY-SA-4.0' };
  if (Object.keys(rails).length) {
    dataset.gift = {};
    for (const k of ['x402', 'stripe', 'paypal', 'venmo', 'pool']) if (rails[k]) dataset.gift[k] = rails[k];
  }
  dataset.slots = slots;
  return { dataset, notes, paths: p };
}
