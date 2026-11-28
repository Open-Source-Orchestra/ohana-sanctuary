// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
//
// items — add an item, move it along the consent table, revoke it. The shared engine under addChannel / addTrack.
//
//   private ──▶ lives ONLY in the private store (.pit-private/drafts.json): nothing public, not even a title; no media is copied.
//   public states ──▶ catalog + ledger (public). Media is copied into the served tree ONLY while the state is
//   published_with_consent; leaving that state (unattach, revoke) deletes the files, then the records.
import { readFile, stat, open } from 'node:fs/promises';
import { basename, extname, resolve } from 'node:path';
import { Plan, hashFile, sha256Hex, isSafeRel } from './fsx.mjs';
import { CONSENT_STATES, ConsentError, PUBLISHED, canTransition, newEntry, scrub, transition } from './consent.mjs';
import { KIND_SURFACE, PitError, assertId, assertValid, isoNow, joinItems, loadState, nextNumber, normEntry, normItem, orderKeys, slugify, surfaceOf } from './model.mjs';
import { planAll } from './build.mjs';
import { scanText } from './scan.mjs';
import { parseVtt, parseWords } from '../../../templates/theater/js/karaoke.js';
import { wavSeconds } from './sample-media.mjs';

const PUBLIC_FIELDS = ['title', 'subtitle', 'lede', 'recordedAt', 'dateLabel', 'durationSeconds', 'speakers', 'speakersNote', 'artist', 'credit', 'license', 'links', 'hall'];
const MEDIA_FIELDS = ['media', 'captions', 'transcript', 'poster', 'lyrics', 'chords'];
export const DEFAULT_MAX_BYTES = 512 * 1024 * 1024;
const MAX_TEXT_BYTES = 256 * 1024;

// ── media sniffing ───────────────────────────────────────────────────────────────────────────────────────────
const EXT = { '.wav': ['wav', 'audio/wav'], '.mp3': ['mp3', 'audio/mpeg'], '.ogg': ['ogg', 'audio/ogg'], '.oga': ['ogg', 'audio/ogg'], '.opus': ['ogg', 'audio/ogg'], '.flac': ['flac', 'audio/flac'], '.m4a': ['mp4', 'audio/mp4'], '.mp4': ['mp4', 'video/mp4'], '.m4v': ['mp4', 'video/mp4'], '.ogv': ['ogg', 'video/ogg'], '.webm': ['webm', 'webm'] };
const IMG = { '.png': ['png', 'image/png'], '.jpg': ['jpg', 'image/jpeg'], '.jpeg': ['jpg', 'image/jpeg'], '.webp': ['webp', 'image/webp'] };
function sniff(head) {
  if (head.length >= 12 && head.toString('ascii', 0, 4) === 'RIFF' && head.toString('ascii', 8, 12) === 'WAVE') return 'wav';
  if (head.length >= 12 && head.toString('ascii', 0, 4) === 'RIFF' && head.toString('ascii', 8, 12) === 'WEBP') return 'webp';
  if (head.toString('ascii', 0, 3) === 'ID3' || (head.length > 1 && head[0] === 0xff && (head[1] & 0xe0) === 0xe0)) return 'mp3';
  if (head.toString('ascii', 0, 4) === 'OggS') return 'ogg';
  if (head.toString('ascii', 0, 4) === 'fLaC') return 'flac';
  if (head.length >= 8 && head.toString('ascii', 4, 8) === 'ftyp') return 'mp4';
  if (head.length >= 4 && head[0] === 0x1a && head[1] === 0x45 && head[2] === 0xdf && head[3] === 0xa3) return 'webm';
  if (head.length >= 4 && head[0] === 0x89 && head.toString('ascii', 1, 4) === 'PNG') return 'png';
  if (head.length >= 3 && head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return 'jpg';
  return null;
}

async function readHeadBytes(path, n) { const fh = await open(path, 'r'); try { const b = Buffer.alloc(n); const { bytesRead } = await fh.read(b, 0, n, 0); return b.subarray(0, bytesRead); } finally { await fh.close(); } }
const readHead = (path) => readHeadBytes(path, 16);

/** a media source → { name, size, head, src (path) | data (Buffer) }, or { remote } for a pre-hosted pointer */
async function openSource(spec, label, maxBytes) {
  if (spec === null || spec === undefined) return null;
  if (typeof spec === 'string' || (typeof spec === 'object' && typeof spec.path === 'string')) {
    const path = resolve(typeof spec === 'string' ? spec : spec.path);
    let st; try { st = await stat(path); } catch { throw new PitError(`${label}: cannot read ${basename(path)}`, 'media'); }
    if (!st.isFile()) throw new PitError(`${label}: ${basename(path)} is not a regular file`, 'media');
    if (st.size > maxBytes) throw new PitError(`${label}: ${basename(path)} is ${st.size} bytes, above the limit of ${maxBytes}`, 'media');
    return { name: basename(path), size: st.size, head: await readHead(path), src: path };
  }
  if (typeof spec === 'object' && Buffer.isBuffer(spec.data) && typeof spec.name === 'string') {
    if (spec.data.length > maxBytes) throw new PitError(`${label}: ${spec.name} is above the size limit`, 'media');
    return { name: spec.name, size: spec.data.length, head: spec.data.subarray(0, 16), data: spec.data };
  }
  if (typeof spec === 'object' && typeof spec.url === 'string') return { remote: spec };
  throw new PitError(`${label}: give a file path, { data, name }, or { url, sha256, type }`, 'media');
}

async function textOf(src, label) {
  if (src.data) return src.data.toString('utf8');
  if (src.size > MAX_TEXT_BYTES) throw new PitError(`${label}: ${src.name} is larger than ${MAX_TEXT_BYTES} bytes`, 'media');
  return readFile(src.src, 'utf8');
}

function guardText(text, label, ctx) {
  if (text.includes('\0')) throw new PitError(`${label}: contains a NUL byte`, 'media');
  const finds = scanText(text, { file: label, allowEmails: [ctx.state.scaffold.consent.contact] });
  const secrets = finds.filter((f) => f.kind === 'secret');
  if (secrets.length) throw new PitError(`${label}: refused — it contains something that looks like a secret (${secrets.map((f) => `${f.rule} at line ${f.line}`).join(', ')}). Nothing was written.`, 'refused');
  const pii = finds.filter((f) => f.kind === 'pii');
  if (pii.length && !ctx.opts.allowPii) throw new PitError(`${label}: refused — it contains personal data lookalikes (${[...new Set(pii.map((f) => f.rule))].join(', ')} at line ${pii[0].line}). Remove them, or pass allowPii when everyone concerned agreed to publish them.`, 'refused');
}

/** copy or write the main media into the surface folder; returns the catalog `file` record */
async function stageMedia(ctx, item, spec) {
  const { plan, state } = ctx; const dir = state.scaffold.dirs[surfaceOf(item)];
  const src = await openSource(spec, 'media', ctx.opts.maxBytes ?? DEFAULT_MAX_BYTES);
  if (src.remote) {
    const r = src.remote;
    const f = { url: r.url, type: r.type, bytes: r.bytes, sha256: r.sha256, mirror: r.mirror ?? undefined, host: r.host, note: r.note };
    if (!/^[0-9a-f]{64}$/.test(f.sha256 || '')) throw new PitError('a pre-hosted media pointer needs its sha256', 'media');
    if (!/^(?:audio|video)\/[a-z0-9.+-]+$/.test(f.type || '')) throw new PitError('a pre-hosted media pointer needs its MIME type (audio/… or video/…)', 'media');
    if (f.type.startsWith('audio/') !== (item.kind !== 'video')) throw new PitError(`a ${item.kind} item needs ${item.kind === 'video' ? 'video' : 'audio'} media`, 'media');
    let origin = null; try { origin = new URL(r.url).origin; } catch { /* the schema check below names the problem */ }
    const surface = surfaceOf(item); const listed = state.scaffold[surface].mediaOrigins || [];
    if (origin && origin !== 'null' && !listed.includes(origin) && /^https:/.test(r.url)) throw new PitError(`${origin} is not one of this ${surface}'s media origins — list it beforehand (init${surface === 'theater' ? 'Theater' : 'Radio'} with mediaOrigins: ["${origin}"]); the page and its Content-Security-Policy only load from origins you named`, 'usage');
    return JSON.parse(JSON.stringify(f));
  }
  const ext = extname(src.name).toLowerCase();
  const known = EXT[ext];
  if (!known) throw new PitError(`media: ${ext || 'a file without extension'} is not a supported audio/video type (${Object.keys(EXT).join(' ')})`, 'media');
  const family = sniff(src.head);
  if (family !== known[0]) throw new PitError(`media: ${src.name} does not look like a real ${ext} file`, 'media');
  const type = known[1] === 'webm' ? (item.kind === 'video' ? 'video/webm' : 'audio/webm') : known[1];
  if (type.startsWith('video/') && item.kind !== 'video') throw new PitError(`media: ${src.name} is video; add it as a video item`, 'media');
  if (type.startsWith('audio/') && item.kind === 'video') throw new PitError(`media: ${src.name} is audio; add it as an audio item`, 'media');
  const rel = `${dir}/media/${item.id}${ext}`;
  let sha, bytes;
  if (src.data) { sha = sha256Hex(src.data); bytes = src.data.length; plan.write(rel, src.data); }
  else { ({ sha256: sha, bytes } = await hashFile(src.src)); plan.copy(rel, src.src); }
  const file = { url: rel, type, bytes, sha256: sha };
  if (ext === '.wav') { const dur = src.data ? wavSeconds(src.data) : wavSeconds(await readHeadBytes(src.src, 65536), src.size); if (dur !== null && item.durationSeconds === undefined) item.durationSeconds = dur; } // the header is enough: a long recording is never loaded into memory
  return file;
}

async function stageText(ctx, item, spec, label, rel) {
  const src = await openSource(spec, label, MAX_TEXT_BYTES);
  if (!src || src.remote) throw new PitError(`${label}: give a text file`, 'media');
  const text = await textOf(src, label);
  return { text, src, rel };
}

async function stageSidecars(ctx, item, spec, media) {
  const { plan, state } = ctx; const dir = state.scaffold.dirs[surfaceOf(item)];
  const surface = surfaceOf(item);
  if (spec.captions !== undefined) {
    if (surface !== 'theater') throw new PitError('captions belong to a theater item', 'media');
    const t = await stageText(ctx, item, spec.captions, 'captions', `${dir}/data/transcripts/${item.id}.vtt`);
    if (!parseVtt(t.text).length) throw new PitError('captions: this is not WebVTT with at least one cue', 'media');
    guardText(t.text, 'captions', ctx);
    plan.write(t.rel, t.text); media.captions = t.rel;
  }
  if (spec.transcript !== undefined) {
    if (surface !== 'theater') throw new PitError('word timing belongs to a theater item', 'media');
    const t = await stageText(ctx, item, spec.transcript, 'transcript', `${dir}/data/transcripts/${item.id}.words.json`);
    let words; try { words = parseWords(JSON.parse(t.text)); } catch { words = []; }
    if (!words.length) throw new PitError('transcript: this is not word-timing JSON ({ "words": [{ "w", "s", "e" }] })', 'media');
    guardText(t.text, 'transcript', ctx);
    plan.write(t.rel, t.text); media.transcript = t.rel;
  }
  if (spec.poster !== undefined) {
    if (item.kind !== 'video') throw new PitError('a poster belongs to a video item', 'media');
    const src = await openSource(spec.poster, 'poster', 8 * 1024 * 1024);
    const ext = extname(src.name).toLowerCase(); const known = IMG[ext];
    if (!known || sniff(src.head) !== known[0]) throw new PitError('poster: use a real .png, .jpg or .webp', 'media');
    const rel = `${dir}/media/${item.id}.poster${ext}`;
    if (src.data) plan.write(rel, src.data); else plan.copy(rel, src.src);
    media.poster = rel;
  }
  for (const k of ['lyrics', 'chords']) {
    if (spec[k] === undefined) continue;
    if (surface !== 'radio') throw new PitError(`${k} belong to a radio track`, 'media');
    const t = await stageText(ctx, item, spec[k], k, `${dir}/media/${item.id}.${k}.txt`);
    guardText(t.text, k, ctx);
    plan.write(t.rel, t.text); media[k] = t.rel;
  }
}

/** every file an item's media pointers refer to inside the site (so they can be deleted on takedown) */
export function localMediaPaths(item) {
  const out = [];
  const m = item.media || {};
  for (const f of [m.audio?.url, m.video?.url, m.poster, m.captions, m.transcript, m.lyrics, m.chords]) if (typeof f === 'string' && !/^https?:/.test(f) && isSafeRel(f)) out.push(f);
  return out;
}

// ── state plumbing ───────────────────────────────────────────────────────────────────────────────────────────
const clone = (x) => JSON.parse(JSON.stringify(x));
/** canonical JSON (keys sorted at every level, undefined dropped) for comparisons */
const canon = (x) => JSON.stringify(x, (k, v) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.keys(v).sort().filter((key) => v[key] !== undefined).map((key) => [key, v[key]])) : v));
function cloneState(s) { return { ...s, scaffold: clone(s.scaffold), ledger: clone(s.ledger), catalog: clone(s.catalog), drafts: clone(s.drafts) }; }

async function withPit(root, opts, fn) {
  const state = await loadState(root, { pitDir: opts.pitDir });
  const at = isoNow(opts.now);
  const plan = new Plan(state.root);
  const ctx = { state: cloneState(state), original: state, plan, at, opts, warnings: [] };
  const info = await fn(ctx);
  assertValid('catalog', ctx.state.catalog, 'catalog');
  assertValid('ledger', ctx.state.ledger, 'ledger');
  await planAll(ctx.state, plan);
  const res = await plan.apply({ dryRun: !!(opts.dryRun || opts.check) });
  return { ...info, ...res, warnings: ctx.warnings };
}

const findCatalog = (st, id) => st.catalog.items.findIndex((i) => i.id === id);
const findEntry = (st, id) => st.ledger.entries.findIndex((e) => e.id === id);
const findDraft = (st, id) => st.drafts.items.findIndex((d) => d.id === id);

function confirmationOf(spec) {
  const c = { ...(spec.confirmation || {}) };
  for (const k of ['confirmedBy', 'confirmedAt', 'line', 'home']) if (spec[k] !== undefined && c[k] === undefined) c[k] = spec[k];
  return Object.keys(c).length ? c : undefined;
}
function pickPublic(spec) { const o = {}; for (const k of PUBLIC_FIELDS) if (spec[k] !== undefined) o[k] = spec[k]; return o; }

/** the id of a new item: the one the caller gave, or the slug of the title. Never a silent "-2": the same id is the same item. */
function deriveId(wanted, explicit) {
  if (explicit) { assertId(wanted); return wanted; }
  return assertId(wanted);
}

function checkSurfaceEnabled(st, kind) {
  const surface = KIND_SURFACE[kind];
  if (!st.scaffold[surface]?.enabled) throw new PitError(`the ${surface} is not set up in this pit — set it up (init${surface === 'theater' ? 'Theater' : 'Radio'}) before adding to it`, 'not_initialised');
}
function checkHall(st, item) {
  if (surfaceOf(item) !== 'theater') { delete item.hall; return; }
  const halls = st.scaffold.theater.halls.map((h) => h.id);
  if (item.hall === undefined) item.hall = halls[0];
  else if (!halls.includes(item.hall)) throw new PitError(`unknown hall "${item.hall}" (this theater has: ${halls.join(', ')})`, 'usage');
}

// ── add ──────────────────────────────────────────────────────────────────────────────────────────────────────
/**
 * addItem(root, spec, opts) — spec: { kind: 'audio'|'video'|'track', title, id?, state?: <consent state, default 'private'>,
 *   media?, captions?, transcript?, poster?, lyrics?, chords?, confirmation?: { confirmedBy, confirmedAt, line?, home? }, by?, …public fields }
 * Idempotent: the same call twice changes nothing; the same id with different content is a conflict.
 */
export async function addItem(root, spec, opts = {}) {
  if (!spec || typeof spec !== 'object') throw new PitError('addItem needs a spec object', 'usage');
  if (!(spec.kind in KIND_SURFACE)) throw new PitError(`kind must be one of ${Object.keys(KIND_SURFACE).join(', ')}`, 'usage');
  const wanted = spec.state ?? spec.consent ?? 'private';
  if (!CONSENT_STATES.includes(wanted)) throw new ConsentError(`unknown consent state: ${JSON.stringify(wanted)}`, 'unknown_state');
  if (typeof spec.title !== 'string' || !spec.title.trim()) throw new PitError('a title is required (a private item keeps it in the private store only)', 'usage');
  return withPit(root, opts, async (ctx) => {
    const { state } = ctx;
    checkSurfaceEnabled(state, spec.kind);
    const explicit = typeof spec.id === 'string';
    const id = deriveId(explicit ? spec.id : slugify(spec.title), explicit);
    const exists = findCatalog(state, id) >= 0 || findDraft(state, id) >= 0;
    const item = { id, kind: spec.kind, ...pickPublic(spec) };
    checkHall(state, item);
    const by = spec.by ?? opts.by;
    // media is staged only for the one state that may carry it
    const hasMedia = MEDIA_FIELDS.some((k) => spec[k] !== undefined);
    if (hasMedia && wanted !== PUBLISHED && wanted !== 'private') throw new ConsentError(`a ${wanted} item cannot carry media: only ${PUBLISHED} items have media pointers`, 'media_not_allowed');
    if (wanted === 'private') return addDraft(ctx, item, spec, exists, by);
    if (wanted === 'revoked') {
      if (exists) throw new PitError(`"${id}" already exists`, 'conflict');
      const entry = newEntry(id, { state: 'revoked', at: ctx.at, by, note: spec.note });
      const n = nextNumber(state, spec.kind);
      state.catalog.items.push({ id, number: n, kind: spec.kind, ...(item.hall ? { hall: item.hall } : {}) });
      state.ledger.entries.push(entry);
      return { id, kind: spec.kind, state: 'revoked', status: 'created' };
    }
    const confirmation = confirmationOf(spec);
    let entry = newEntry(id, { state: 'private', at: ctx.at, by });
    entry = transition(entry, wanted, { at: ctx.at, by, note: spec.note, confirmation });
    const ci = findCatalog(state, id), ei = findEntry(state, id);
    if (exists && (ci < 0 || ei < 0)) throw new PitError(`"${id}" exists as a private draft; move it with setConsent`, 'conflict');
    item.number = exists ? state.catalog.items[ci].number : nextNumber(state, item.kind);
    if (wanted === PUBLISHED) {
      if (spec.media === undefined) throw new PitError('publishing needs the media (a file path, { data, name }, or a pre-hosted { url, sha256, type })', 'media');
      const media = {};
      media[item.kind === 'video' ? 'video' : 'audio'] = await stageMedia(ctx, item, spec.media);
      await stageSidecars(ctx, item, spec, media);
      item.media = media;
    }
    if (exists) {
      const same = canon(normItem(item)) === canon(normItem(state.catalog.items[ci])) && state.ledger.entries[ei].state === entry.state && canon(state.ledger.entries[ei].consent) === canon(normEntry(entry).consent);
      if (!same) throw new PitError(`"${id}" already exists with different content — change it with setConsent / updateItem, or choose another id`, 'conflict');
      return { id, kind: item.kind, state: entry.state, status: 'unchanged' };
    }
    state.catalog.items.push(item);
    state.ledger.entries.push(entry);
    return { id, kind: item.kind, state: entry.state, status: 'created' };
  });
}

function addDraft(ctx, item, spec, exists, by) {
  const { state } = ctx;
  for (const k of ['captions', 'transcript', 'poster', 'lyrics', 'chords']) if (spec[k] !== undefined) throw new ConsentError(`a private item cannot carry ${k}: nothing is staged until it is published_with_consent`, 'media_not_allowed');
  const draft = { ...item, createdAt: ctx.at };
  if (typeof spec.media === 'string') draft.source = resolve(spec.media);
  else if (spec.media && typeof spec.media.path === 'string') draft.source = resolve(spec.media.path);
  else if (spec.media !== undefined) ctx.warnings.push('a private draft remembers a file path only; in-memory media is not kept');
  if (spec.note) draft.notes = String(spec.note).slice(0, 400);
  const di = findDraft(state, item.id);
  if (exists) {
    if (di < 0) throw new PitError(`"${item.id}" is already public`, 'conflict');
    const bare = (d) => canon({ ...d, createdAt: undefined });
    if (bare(state.drafts.items[di]) !== bare(draft)) throw new PitError(`"${item.id}" is already a private draft with different content`, 'conflict');
    return { id: item.id, kind: item.kind, state: 'private', status: 'unchanged' };
  }
  state.drafts.items.push(draft);
  return { id: item.id, kind: item.kind, state: 'private', status: 'created' };
}

// ── transitions ──────────────────────────────────────────────────────────────────────────────────────────────
/**
 * setConsent(root, id, to, spec, opts) — move an item along the table.
 *   to = notes_only | consent_confirmed_media_not_attached | published_with_consent | revoked
 *   spec: { by, note, confirmation | confirmedBy/confirmedAt/line/home, media?, captions?, …, scrub? }
 */
export async function setConsent(root, id, to, spec = {}, opts = {}) {
  assertId(id);
  if (!CONSENT_STATES.includes(to)) throw new ConsentError(`unknown consent state: ${JSON.stringify(to)}`, 'unknown_state');
  return withPit(root, opts, async (ctx) => {
    const { state } = ctx; const by = spec.by ?? opts.by; const confirmation = confirmationOf(spec);
    const di = findDraft(state, id);
    let ci = findCatalog(state, id), ei = findEntry(state, id);
    if (di < 0 && ci < 0) throw new PitError(`no item "${id}"`, 'unknown_item');
    let item, entry, from;
    if (di >= 0) {
      const d = state.drafts.items[di];
      from = 'private';
      if (to === 'private') return { id, state: 'private', from, status: 'unchanged' };
      item = { id, kind: d.kind, ...pickPublic(d) };
      entry = newEntry(id, { state: 'private', at: d.createdAt || ctx.at });
      if (spec.media === undefined && d.source && to === PUBLISHED) spec = { ...spec, media: d.source };
      state.drafts.items.splice(di, 1);
      item.number = nextNumber(state, item.kind);
    } else {
      item = state.catalog.items[ci]; entry = state.ledger.entries[ei]; from = entry.state;
      if (to === from) return { id, kind: item.kind, state: to, from, status: 'unchanged' };
    }
    checkSurfaceEnabled(state, item.kind);
    if (!canTransition(entry.state, to)) throw new ConsentError(`illegal transition ${entry.state} → ${to}${entry.state === 'revoked' ? ' (revoked is terminal: a new yes is a new item)' : ''}`, 'illegal_transition');
    const hasMedia = MEDIA_FIELDS.some((k) => spec[k] !== undefined);
    if (hasMedia && to !== PUBLISHED) throw new ConsentError(`a ${to} item cannot carry media: only ${PUBLISHED} items have media pointers`, 'media_not_allowed');
    let next = transition(entry, to, { at: ctx.at, by, note: spec.note, confirmation });
    // metadata fixes allowed on the way (never on a tombstone)
    if (to !== 'revoked') Object.assign(item, pickPublic(spec));
    checkHall(state, item);
    // leaving published ⇒ delete the files (the plan puts removals ahead of everything else)
    if (from === PUBLISHED && to !== PUBLISHED) for (const rel of localMediaPaths(item)) ctx.plan.remove(rel);
    if (from === PUBLISHED && to !== PUBLISHED) delete item.media;
    if (to === PUBLISHED) {
      if (spec.media === undefined) throw new PitError('publishing needs the media (a file path, { data, name }, or a pre-hosted { url, sha256, type })', 'media');
      const media = {};
      media[item.kind === 'video' ? 'video' : 'audio'] = await stageMedia(ctx, item, spec.media);
      await stageSidecars(ctx, item, spec, media);
      item.media = media;
    }
    if (to === 'revoked') {
      const keep = { id, number: item.number, kind: item.kind, ...(item.hall ? { hall: item.hall } : {}) };
      for (const k of Object.keys(item)) delete item[k];
      Object.assign(item, keep);
      if (spec.scrub) next = scrub(next);
    }
    if (di >= 0) state.catalog.items.push(item);
    if (di >= 0) state.ledger.entries.push(next); else state.ledger.entries[ei] = next;
    return { id, kind: item.kind, state: to, from, status: 'updated' };
  });
}

/** revoke: delete the media, keep the fact (who, when). Terminal. */
export function revokeItem(root, id, spec = {}, opts = {}) { return setConsent(root, id, 'revoked', spec, opts); }

/** fix a typo in public text (title, lede, …) without touching consent or media */
export async function updateItem(root, id, patch, opts = {}) {
  assertId(id);
  return withPit(root, opts, async (ctx) => {
    const { state } = ctx;
    const di = findDraft(state, id); const ci = findCatalog(state, id);
    if (di < 0 && ci < 0) throw new PitError(`no item "${id}"`, 'unknown_item');
    for (const k of Object.keys(patch)) if (!PUBLIC_FIELDS.includes(k)) throw new PitError(`updateItem can change ${PUBLIC_FIELDS.join(', ')} — not "${k}"`, 'usage');
    const target = di >= 0 ? state.drafts.items[di] : state.catalog.items[ci];
    if (di < 0 && state.ledger.entries[findEntry(state, id)].state === 'revoked') throw new ConsentError('a revoked item is a tombstone: nothing can be added back to it', 'illegal_update');
    Object.assign(target, patch);
    if (di < 0) checkHall(state, target);
    return { id, kind: target.kind, status: 'updated' };
  });
}

/** throw a private draft away (the owner's own decision; nothing public ever existed) */
export async function discardDraft(root, id, opts = {}) {
  assertId(id);
  return withPit(root, opts, async (ctx) => {
    const di = findDraft(ctx.state, id);
    if (di < 0) throw new PitError(`no private draft "${id}"`, 'unknown_item');
    ctx.state.drafts.items.splice(di, 1);
    return { id, status: 'removed' };
  });
}

/** the owner's view: public items joined with their consent, plus private drafts (flagged) */
export async function listItems(root, opts = {}) {
  const state = await loadState(root, { pitDir: opts.pitDir });
  const out = joinItems(state).map((i) => ({ id: i.id, number: i.number, kind: i.kind, title: i.title, state: i.state, draft: false }));
  for (const d of state.drafts.items) out.push({ id: d.id, number: null, kind: d.kind, title: d.title, state: 'private', draft: true });
  return out.sort((a, b) => (a.number ?? 1e9) - (b.number ?? 1e9) || a.id.localeCompare(b.id));
}
