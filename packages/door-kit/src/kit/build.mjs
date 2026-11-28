// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// buildKit — the one pure function behind `ohana init`, `ohana door add` and the browser wizard.
//
//   buildKit(config, { frames?, level?, existing?, assets?, today?, chains?, lanes? })
//     → { ok, files: Map<path, string|Uint8Array>, notes[], warnings[], errors[], report }
//   (opts.surfaces / opts.packs / opts.bell override what `level` implies: surfaces = llms.txt, ohana.json, .gitignore block; packs = create missing agent packs; bell = bell/bell.config.json)
//
//   level 0 = the frame only (config · dataset · tag in every page · NOTICE)
//   level 1 = + agent surfaces (llms.txt · .well-known/ohana.json) + .gitignore block        (the default)
//   level 2 = + agent packs for configured agents; sibling lanes (gift · pit · theater · radio · bell · hub · sanctuary) plug in via opts.lanes
//
// `existing` is the project as it is now (Map<path, text>): HTML pages are PATCHED between markers, everything else the kit owns is
// replaced wholesale (JSON) or refreshed between markers (llms.txt, .gitignore). `files` holds only what the kit wrote or patched;
// the caller decides what is a change by comparing with disk. Idempotent: buildKit(config, {existing: overlay(existing, files)}) = same files.
// PURE: no node:, no fs, no process, no clock (opts.today is injected).
import { FRAMES_VENDOR_DIR } from './constants.mjs';
import { validateConfig, webPath, hostOf } from './config.mjs';
import { buildDataset, buildFrameTag, framePaths } from './dataset.mjs';
import { validateDataset } from './frames-merge.mjs';
import { l21Dataset, l21Lane, l21Files, payablePaths } from './l21.mjs';
import { patchHtmlDetailed, readMarkerBlock } from './html.mjs';
import { CSP_PIECE, cspBlock, classifyCspBlock } from './csp.mjs';
import { patchTextBlock } from './textblock.mjs';
import { deriveFacts } from './facts.mjs';
import { buildBellConfig } from './bell.mjs';
import { buildLlmsBlock, buildOhanaJson, buildNotice, gitignoreLines } from './surfaces.mjs';
import { newAgentPack, jsonText, isDate } from './agents.mjs';
import { checkRel, normalizeRel, isWithin } from './path.mjs';

const isObj = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
const PAGE_RE = /\.html?$/i;
const IGNORED_DIRS = ['node_modules', 'vendor', 'sanctuary'];

/** Is this project path a page the kit should wear the frame on? */
export function isPagePath(config, path) {
  if (!PAGE_RE.test(path)) return false;
  const sd = normalizeRel(config.site.dir) || '';
  if (!isWithin(sd, path)) return false;
  const rel = sd ? path.slice(sd.length + 1) : path;
  const segs = rel.split('/');
  if (segs.slice(0, -1).some((s) => s.startsWith('.') && s !== '.well-known')) return false;
  if (segs.slice(0, -1).some((s) => IGNORED_DIRS.includes(s))) return false;
  for (const ig of config.site.ignore || []) { const n = normalizeRel(ig); if (n !== null && (rel === n || rel.startsWith(n + '/'))) return false; }
  return true;
}

/**
 * The Content-Security-Policy block of one page that wears the frame. `frame.csp`: "pit" (default) — only a page that CARRIES the placeholder block (the theater and radio templates);
 * "all" — also a block in the <head> of every other page; "off" — nothing. A block that holds a policy neither pit-kit nor this module wrote is the owner's and is left as it is.
 * → { html, status: 'none' | 'set' | 'unchanged' | 'owner' | 'unmanaged' | 'no-head', note? }
 */
function applyCsp(config, existing, html) {
  const mode = config.frame.csp || 'pit';
  if (mode === 'off') return { html, status: 'none' };
  const inner = readMarkerBlock(html, CSP_PIECE);
  const { block } = cspBlock(config, existing);
  if (inner !== null) {
    const cls = classifyCspBlock(inner);
    if (cls.kind === 'foreign') return { html, status: 'owner', note: '%PAGE%: the Content-Security-Policy between its ohana:csp markers is not one the kit wrote — left as it is (`ohana doctor` says what the frame needs from it)' };
    const r = patchHtmlDetailed(html, { piece: CSP_PIECE, block });
    if (r.status === 'refused') return { html, status: 'none', note: '%PAGE%: its Content-Security-Policy block could not be refreshed safely (' + r.reason + ')' };
    return { html: r.html, status: r.status === 'unchanged' ? 'unchanged' : 'set' };
  }
  if (mode !== 'all') return { html, status: 'none' };
  const r = patchHtmlDetailed(html, { piece: CSP_PIECE, block, where: 'head' });
  if (r.status === 'patched') return { html: r.html, status: 'set' };
  if (r.status === 'unmanaged') return { html, status: 'unmanaged', note: '%PAGE%: it already carries a Content-Security-Policy of its own — the kit never adds a second one (two policies intersect)' };
  if (r.status === 'skipped-no-head') return { html, status: 'no-head', note: '%PAGE%: no <head> tag to put the Content-Security-Policy in — left as it is' };
  return { html, status: 'none' };
}

function sameJson(a, b) { try { return JSON.stringify(JSON.parse(a)) === JSON.stringify(b); } catch (e) { return false; } }

export function buildKit(configInput, opts = {}) {
  const v = validateConfig(configInput, { chains: opts.chains });
  const empty = (extra) => ({ ok: false, files: new Map(), notes: [], warnings: v.warnings, errors: v.errors, refused: v.refused, report: null, ...extra });
  if (!v.ok) return empty();
  const config = v.config;
  const level = [0, 1, 2].includes(opts.level) ? opts.level : 1;
  const surfacesOn = opts.surfaces !== undefined ? !!opts.surfaces : level >= 1;   // llms.txt · ohana.json · .gitignore block
  const packsOn = opts.packs !== undefined ? !!opts.packs : level >= 2;           // create missing agent packs
  const bellOn = opts.bell !== undefined ? !!opts.bell : level >= 2;              // bell/bell.config.json (kept in step with ohana.config.json while it exists)
  const mode = opts.frames || config.frame.host;
  if (mode !== config.frame.host) config.frame = { ...config.frame, host: mode };
  const existing = opts.existing instanceof Map ? opts.existing : new Map();
  const errors0 = [];
  // the one date the kit writes into files (an agent pack's `born`) is checked HERE, for every caller — the CLI and the browser wizard (SITE-5: a `today` taken from a page URL)
  if (opts.today !== undefined && opts.today !== '' && !isDate(opts.today)) errors0.push({ code: 'bad-date', message: 'the date the kit was given is not a calendar date (YYYY-MM-DD) — nothing was written' });
  const W = (p) => webPath(config, p);
  const files = new Map();
  const notes = [];
  const errors = [...errors0];
  const report = { level, mode, host: hostOf(config.site.origin), pages: {}, datasetPath: null, tag: null, lanes: [] };
  const put = (path, content) => {
    const c = checkRel(path);
    if (!c.ok || c.path === '') { errors.push({ code: 'path-escape', message: 'the kit tried to write outside the project (' + String(path).slice(0, 60) + ')', law: 'path' }); return; }
    files.set(c.path, content);
  };

  // DOOR-4 · LAW L21 at build time: a payment manifest INHERITED from the repo this door was forked from is read first. One that pays an address that
  // is not the owner's, or a wallet manifest signed for another origin, ends the build (law refusal) — before any fact is derived from it.
  for (const e of l21Lane(config, existing)) errors.push({ code: 'l21-' + e.code, message: 'law L21 (forks pay themselves): ' + e.path + ' — ' + e.detail, law: 'l21' });

  // sibling lanes (gift, pit, theater, radio, bell, hub, sanctuary) contribute files and facts; a failing lane fails closed
  // facts: read back from the files the sibling lanes already wrote (pure, idempotent); explicit opts.facts and lane facts win
  let facts = { ...deriveFacts(config, existing), ...(opts.facts || {}) };
  for (const lane of opts.lanes || []) {
    try {
      const r = lane.run({ config, level, mode, existing, today: opts.today, W }) || {};
      for (const [p, c] of r.files || []) put(p, c);
      for (const n of r.notes || []) notes.push(n);
      facts = { ...facts, ...(r.facts || {}) };
      report.lanes.push(lane.id);
    } catch (e) {
      errors.push({ code: 'lane-failed', message: 'lane "' + lane.id + '" failed: ' + String((e && e.message) || e).slice(0, 160) });
    }
  }

  // the configuration itself (kept byte-for-byte when it already says the same)
  const cfgText = existing.get('ohana.config.json');
  put('ohana.config.json', typeof cfgText === 'string' && sameJson(cfgText, config) ? cfgText : jsonText(config));

  // ── the frame ────────────────────────────────────────────────────────────────────────────────────────────────
  const paths = framePaths(config);
  report.datasetPath = W(paths.datasetRel);
  const tag = buildFrameTag(config);
  report.tag = tag;
  if (config.frame.enabled) {
    const { dataset, notes: dn } = buildDataset(config, { facts });
    notes.push(...dn);
    const dErrs = validateDataset(dataset, { host: report.host });
    const lErrs = l21Dataset(dataset, config);
    for (const e of dErrs) errors.push({ code: 'dataset-invalid', message: e.path + ': ' + e.message });
    for (const e of lErrs) errors.push({ code: 'l21-' + e.code, message: 'law L21 (forks pay themselves): ' + e.code + ' — ' + e.detail, law: 'l21' });
    if (!dErrs.length && !lErrs.length) put(W(paths.datasetRel), jsonText(dataset));
  } else {
    notes.push('frame.enabled is false: the frame tag is removed from every page (the dataset file, if any, is left in place)');
  }

  if (mode === 'vendored') {
    const assets = opts.assets;
    if (assets instanceof Map && assets.size) for (const [k, c] of assets) put(W(FRAMES_VENDOR_DIR + '/' + k), c);
    else notes.push('frames.host is "vendored": the vendored copy of the frame (vendor/frames/) must be supplied by the caller — the CLI does it; a browser wizard offers it as an optional download');
  }

  for (const [path, html] of [...existing].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
    if (typeof html !== 'string' || !isPagePath(config, path)) continue;
    const r = patchHtmlDetailed(html, { piece: 'frame', block: tag, remove: !config.frame.enabled });
    report.pages[path] = { status: r.status, reason: r.reason };
    if (r.status === 'patched' || r.status === 'unchanged' || r.status === 'removed') {
      // the Content-Security-Policy the frame can run under, on the pages the kit manages (src/kit/csp.mjs) — only while the frame is on the page
      let out = r.html;
      if (config.frame.enabled && r.status !== 'removed') {
        const c = applyCsp(config, existing, out);
        if (c.note) notes.push(c.note.replace('%PAGE%', path));
        report.pages[path].csp = c.status;
        out = c.html;
      }
      put(path, out);
    }
    else if (r.status === 'refused' && r.reason === 'markers-foreign') notes.push('not patched: ' + path + ' — the block between the kit\'s markers holds more than the frame tag (is it yours? the kit never replaces your text): move it out of the markers, then run again');
    else if (r.status === 'refused') notes.push('not patched: ' + path + ' cannot be parsed safely (' + r.reason + ')');
    else if (r.status === 'skipped-fragment') notes.push('skipped: ' + path + ' is a fragment, not a full page');
    else if (r.status === 'unmanaged') notes.push('left alone: ' + path + ' already carries a frame tag that the kit did not write');
  }

  put('NOTICE-ohana-sanctuary', buildNotice(config, mode, opts.framesVersion));

  // ── level 1: agent surfaces ──────────────────────────────────────────────────────────────────────────────────
  if (surfacesOn) {
    const surf = config.agent_surfaces;
    if (surf.llms_txt) {
      const r = patchTextBlock(existing.get(W('llms.txt')) || '', { piece: 'llms', lines: buildLlmsBlock(config, facts), style: 'html' });
      if (r.status === 'refused') notes.push('llms.txt left alone: its markers are malformed');
      else put(W('llms.txt'), r.text);
    }
    if (surf.ohana_json) put(W('.well-known/ohana.json'), buildOhanaJson(config, facts, mode));
    const g = patchTextBlock(existing.get('.gitignore') || '', { piece: 'gitignore', lines: gitignoreLines(config), style: 'hash' });
    if (g.status === 'refused') notes.push('.gitignore left alone: its markers are malformed'); else put('.gitignore', g.text);
  }

  // ── the bell's configuration (spec §3): generated from ohana.config.json, owner-tuned fields kept ──
  if (bellOn) {
    const bp = normalizeRel(config.chat.bell) || 'bell/bell.config.json';
    const r = buildBellConfig(config, existing.get(bp));
    if (r.text !== null) put(bp, r.text); else notes.push(r.note);
  }

  // ── level 2: agent packs ─────────────────────────────────────────────────────────────────────────────────────
  if (packsOn) {
    for (const a of config.agents) {
      const dir = normalizeRel(a.pack);
      const has = [...existing.keys()].some((k) => k.startsWith(dir + '/'));
      if (has) continue;
      if (!isDate(opts.today)) { if (!opts.today) notes.push('agent "' + a.slug + '" has no pack yet; pass a date to create one (the CLI does)'); continue; }   // a bad date is already an error
      const pack = newAgentPack({ slug: a.slug, name: a.name, emoji: a.emoji, ownerName: config.owner.name, siteName: config.site.name, born: opts.today });
      for (const [p, c] of pack) put(dir + '/' + p, c);
      notes.push('created the agent pack ' + dir + '/ for ' + a.name);
    }
  }

  // DOOR-4 · and what the build is about to hand back, together with the lane files it read, is scanned for the originator's wallet, ENS and rails
  // (the doctor scans the whole project; the build refuses on its own, so `door add` can never write an originator rail into this door's surfaces)
  {
    const view = new Map(existing); for (const [p, c] of files) view.set(p, c);
    const scan = new Map(payablePaths(config).filter((p) => view.has(p)).map((p) => [p, view.get(p)]));
    for (const f of l21Files(scan, config)) errors.push({ code: 'l21-' + f.code, message: 'law L21 (forks pay themselves): ' + f.path + ' carries ' + f.code, law: 'l21' });
  }

  const sorted = new Map([...files].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)));
  if (errors.length) return { ok: false, files: new Map(), notes, warnings: v.warnings, errors, refused: errors.some((e) => e.law), report };
  return { ok: true, files: sorted, notes, warnings: v.warnings, errors: [], refused: false, report };
}

/** Overlay a build result onto a project snapshot (what the project looks like after the files are written). */
export function applyFiles(existing, files) {
  const out = new Map(existing);
  for (const [p, c] of files) out.set(p, c);
  return out;
}

/** Which files would change? → [{ path, kind: 'create'|'update' }] (binary-safe: compares strings and bytes). */
export function pendingChanges(existing, files) {
  const out = [];
  for (const [p, c] of files) {
    const cur = existing.get(p);
    if (cur === undefined) out.push({ path: p, kind: 'create' });
    else if (typeof c === 'string' && typeof cur === 'string' ? c !== cur : !sameBytes(c, cur)) out.push({ path: p, kind: 'update' });
  }
  return out;
}

function sameBytes(a, b) {
  if (typeof a === 'string' || typeof b === 'string' || a.length !== b.length) return a === b;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}
void isObj;
