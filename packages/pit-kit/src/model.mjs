// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
//
// model — the state of one pit on disk, and the rules for reading and writing it.
//
//   public sources (kit-managed, public by design):  pit/scaffold.json · pit/consent-ledger.json · pit/data/catalog.json
//   private store  (git-ignored, never served):      .pit-private/drafts.json     — items still in the `private` state
//   derived        (regenerate, never hand-edit):    pit/pit.json · pit/pit.yaml · pit/data/search-index.json ·
//                                                    theater/data/channels.json · radio/radio.json · the data blocks inside the pages
//
// "Nothing public, not even a title" (PIT V2 §2.4): a `private` item exists ONLY in the private store.
import { readFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { validate, formatErrors, assertSupported, isDate, isDateTime } from './schema.mjs';
import { CONSENT_STATES, checkHistory } from './consent.mjs';
import { replaceMarkerBlock, markerBlock } from './fsx.mjs';

export const KIT_CREDIT = 'Built on ʻOhana Sanctuary by Open Source Orchestra: Shaka Lei Kaumaka & the AI ʻohana (https://opensourceorchestra.org)';
export const GENERATOR = 'ohana-pit-kit/0.1';
export const PRIVATE_DIR = '.pit-private';
export const DEFAULT_DIRS = Object.freeze({ pit: 'pit', theater: 'theater', radio: 'radio' });
export const ID_RE = /^[a-z0-9](?:[a-z0-9-]{0,60}[a-z0-9])?$/;
export const KIND_SURFACE = Object.freeze({ audio: 'theater', video: 'theater', track: 'radio' });

export class PitError extends Error {
  /** code: usage · not_initialised · exists · schema · unknown_item · bad_id · conflict · refused · media */
  constructor(message, code = 'error') { super(message); this.name = 'PitError'; this.code = code; }
}

// ── schemas ──────────────────────────────────────────────────────────────────────────────────────────────────
const readSchema = (f) => JSON.parse(readFileSync(new URL(`../schema/${f}`, import.meta.url), 'utf8'));
export const SCHEMAS = Object.freeze({
  manifest: readSchema('pit-manifest-0.2.json'),
  ledger: readSchema('pit-ledger-0.2.json'),
  catalog: readSchema('pit-catalog-0.2.json'),
  scaffold: readSchema('pit-scaffold-0.2.json'),
  channels: readSchema('theater-channels-0.1.json'),
  radio: readSchema('radio-0.1.json')
});
for (const [k, s] of Object.entries(SCHEMAS)) assertSupported(s, k); // an unsupported keyword is a build error, not a silent pass

export function validateDoc(kind, doc) {
  const s = SCHEMAS[kind];
  if (!s) throw new PitError(`unknown schema: ${kind}`, 'usage');
  return validate(s, doc);
}
export function assertValid(kind, doc, label = kind) {
  const r = validateDoc(kind, doc);
  if (!r.ok) throw new PitError(`${label} is not valid ${kind}:\n${formatErrors(r.errors)}`, 'schema');
  return doc;
}

// ── small helpers ────────────────────────────────────────────────────────────────────────────────────────────
export function isoNow(now) {
  const d = now === undefined || now === null ? new Date() : new Date(now);
  if (Number.isNaN(d.getTime())) throw new PitError(`not a valid time: ${String(now)}`, 'usage');
  return d.toISOString();
}
/** Put known keys up front in a fixed order (so files are byte-stable); unknown keys follow alphabetically. */
export function orderKeys(obj, order) {
  const out = {};
  for (const k of order) if (obj[k] !== undefined) out[k] = obj[k];
  for (const k of Object.keys(obj).sort()) if (!(k in out) && obj[k] !== undefined) out[k] = obj[k];
  return out;
}
export function slugify(text, max = 40) {
  let s = String(text || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, max).replace(/-+$/g, '');
  if (s.length < 2) s = (s + '-item').replace(/^-+/, '');
  return s;
}
export function assertId(id) {
  if (typeof id !== 'string' || !ID_RE.test(id)) throw new PitError(`bad id ${JSON.stringify(String(id).slice(0, 80))}: use lowercase letters, digits and dashes (2–62 characters)`, 'bad_id');
  return id;
}
export const isWhen = (s) => typeof s === 'string' && (isDateTime(s) || isDate(s));
export function durationLabel(seconds) {
  const t = Math.max(0, Math.round(Number(seconds) || 0)); const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), s = t % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`;
}
export function hhmmss(seconds) {
  const t = Math.max(0, Math.round(Number(seconds) || 0)); const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), s = t % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

// ── layout ───────────────────────────────────────────────────────────────────────────────────────────────────
export function layout(dirs = DEFAULT_DIRS) {
  const { pit, theater, radio } = dirs;
  return Object.freeze({
    dirs: { pit, theater, radio },
    scaffold: `${pit}/scaffold.json`,
    ledger: `${pit}/consent-ledger.json`,
    catalog: `${pit}/data/catalog.json`,
    manifest: `${pit}/pit.json`,
    yaml: `${pit}/pit.yaml`,
    search: `${pit}/data/search-index.json`,
    channels: `${theater}/data/channels.json`,
    theaterIndex: `${theater}/index.html`,
    theaterMedia: `${theater}/media`,
    theaterTranscripts: `${theater}/data/transcripts`,
    radio: `${radio}/radio.json`,
    radioIndex: `${radio}/index.html`,
    radioMedia: `${radio}/media`,
    drafts: `${PRIVATE_DIR}/drafts.json`,
    gitignore: '.gitignore'
  });
}

const SCAFFOLD_ORDER = ['spec', 'created', 'pit', 'license', 'consent', 'dirs', 'theater', 'radio', 'room', 'looked_back', 'errata', 'road', 'live', 'built_by', 'hub', 'registry', 'llm'];
const PIT_ORDER = ['name', 'slug', 'registry_number', 'url', 'repository', 'forked_from', 'generation', 'event', 'location', 'dates', 'tagline', 'status'];
const ITEM_ORDER = ['id', 'number', 'kind', 'hall', 'title', 'subtitle', 'lede', 'recordedAt', 'dateLabel', 'durationSeconds', 'speakers', 'speakersNote', 'artist', 'credit', 'license', 'links', 'media'];
const FILE_ORDER = ['url', 'type', 'bytes', 'sha256', 'mirror', 'host', 'note'];
const MEDIA_ORDER = ['audio', 'video', 'poster', 'captions', 'transcript', 'lyrics', 'chords'];
const ENTRY_ORDER = ['id', 'state', 'consent', 'history'];
const CONSENT_ORDER = ['confirmedBy', 'confirmedAt', 'line', 'home', 'revokedAt'];

export function normScaffold(s) {
  const out = orderKeys(s, SCAFFOLD_ORDER);
  out.pit = orderKeys(s.pit, PIT_ORDER);
  return out;
}
export function normItem(it) {
  const out = orderKeys(it, ITEM_ORDER);
  if (out.media) {
    const m = orderKeys(out.media, MEDIA_ORDER);
    for (const k of ['audio', 'video']) if (m[k]) m[k] = orderKeys(m[k], FILE_ORDER);
    out.media = m;
  }
  return out;
}
export function normEntry(e) {
  const out = orderKeys(e, ENTRY_ORDER);
  out.consent = orderKeys(e.consent || {}, CONSENT_ORDER);
  return out;
}

// ── state ────────────────────────────────────────────────────────────────────────────────────────────────────
async function readJsonIfExists(root, rel) {
  let txt;
  try { txt = await readFile(join(root, rel), 'utf8'); } catch (e) { if (e.code === 'ENOENT') return undefined; throw e; }
  try { return JSON.parse(txt); } catch (e) { throw new PitError(`${rel} is not valid JSON: ${e.message}`, 'schema'); }
}
async function readTextIfExists(root, rel) {
  try { return await readFile(join(root, rel), 'utf8'); } catch (e) { if (e.code === 'ENOENT') return null; throw e; }
}

export const emptyDrafts = () => ({ spec: 'pit-drafts/0.2', items: [] });
const DRAFT_KEYS = new Set([...ITEM_ORDER, 'source', 'notes', 'createdAt', 'confirmedBy', 'confirmedAt', 'line', 'home']);

export function checkDrafts(d) {
  if (!d || d.spec !== 'pit-drafts/0.2' || !Array.isArray(d.items)) throw new PitError('the private drafts file is not pit-drafts/0.2', 'schema');
  const seen = new Set();
  for (const it of d.items) {
    assertId(it?.id);
    if (seen.has(it.id)) throw new PitError(`duplicate draft id ${it.id}`, 'schema');
    seen.add(it.id);
    if (!(it.kind in KIND_SURFACE)) throw new PitError(`draft ${it.id}: unknown kind`, 'schema');
    for (const k of Object.keys(it)) if (!DRAFT_KEYS.has(k)) throw new PitError(`draft ${it.id}: unknown field ${k}`, 'schema');
  }
  return d;
}

/** Load and validate everything. Throws PitError('not_initialised') when there is no scaffold. */
export async function loadState(root, { pitDir = DEFAULT_DIRS.pit } = {}) {
  const abs = resolve(root);
  const scaffold = await readJsonIfExists(abs, `${pitDir}/scaffold.json`);
  if (scaffold === undefined) throw new PitError(`no ${pitDir}/scaffold.json in ${abs} — initialise the pit (initPit) before using it`, 'not_initialised');
  assertValid('scaffold', scaffold, `${pitDir}/scaffold.json`);
  if (scaffold.dirs.pit !== pitDir) throw new PitError(`scaffold.dirs.pit (${scaffold.dirs.pit}) does not match its folder (${pitDir})`, 'schema');
  const files = layout(scaffold.dirs);
  const ledger = await readJsonIfExists(abs, files.ledger);
  const catalog = await readJsonIfExists(abs, files.catalog);
  if (ledger === undefined || catalog === undefined) throw new PitError('the ledger or the catalog is missing — the pit is half-initialised', 'not_initialised');
  assertValid('ledger', ledger, files.ledger);
  assertValid('catalog', catalog, files.catalog);
  const draftsRaw = await readJsonIfExists(abs, files.drafts);
  const drafts = draftsRaw === undefined ? emptyDrafts() : checkDrafts(draftsRaw);
  // referential integrity: one ledger entry per catalog item, ids unique across every store
  const ids = new Set(); const dupe = (id, where) => { if (ids.has(id)) throw new PitError(`id "${id}" appears twice (${where})`, 'schema'); ids.add(id); };
  for (const it of catalog.items) dupe(it.id, files.catalog);
  const entryIds = new Set();
  for (const e of ledger.entries) { if (entryIds.has(e.id)) throw new PitError(`ledger lists "${e.id}" twice`, 'schema'); entryIds.add(e.id); }
  for (const it of catalog.items) if (!entryIds.has(it.id)) throw new PitError(`catalog item "${it.id}" has no ledger entry (consent record)`, 'schema');
  for (const e of ledger.entries) if (!catalog.items.some((c) => c.id === e.id)) throw new PitError(`ledger entry "${e.id}" has no catalog item`, 'schema');
  for (const d of drafts.items) dupe(d.id, files.drafts);
  const gitignore = await readTextIfExists(abs, files.gitignore);
  return { root: abs, scaffold, ledger, catalog, drafts, draftsExisted: draftsRaw !== undefined, files, gitignore };
}

export function newScaffold(opts, now) {
  const slug = opts.slug || slugify(opts.name, 40);
  const dirs = { ...DEFAULT_DIRS, ...(opts.dirs || {}) };
  const sc = {
    spec: 'pit-scaffold/0.2',
    created: now,
    pit: {
      name: opts.name, slug, registry_number: null, url: opts.url, repository: opts.repository ?? null, forked_from: opts.forked_from ?? null, generation: null,
      event: opts.event ?? null, location: opts.location ?? null, dates: opts.dates ?? null, tagline: opts.tagline ?? null, status: opts.status || 'live'
    },
    license: opts.license || 'Words CC-BY-SA-4.0 · code GPL-3.0-or-later · performers keep the rights to their performances',
    consent: { contact: opts.contact, takedown: opts.takedown || `mailto:${opts.contact}?subject=remove`, policy_url: opts.policy_url ?? null, sla: opts.sla ?? null },
    dirs,
    theater: { enabled: false, name: opts.theaterName || `${opts.name} · theater`, halls: opts.halls || [{ id: 'main', title: 'Main hall', blurb: 'The main room of the theater.' }], mediaOrigins: opts.theaterMediaOrigins || [] },
    radio: { enabled: false, name: opts.radioName || `${opts.name} · radio`, mediaOrigins: opts.radioMediaOrigins || [], live: opts.radioLive || null },
    built_by: { kit: KIT_CREDIT, note: 'Machines helped build this kit; people make the music.' }
  };
  for (const k of ['room', 'looked_back', 'errata', 'road', 'live', 'hub', 'registry', 'llm']) if (opts[k] !== undefined) sc[k] = opts[k];
  return normScaffold(sc);
}

export const emptyLedger = (scaffold) => ({ spec: 'pit-consent-ledger/0.2', pit: scaffold.pit.slug, takedown: scaffold.consent.takedown, entries: [] });
export const emptyCatalog = () => ({ spec: 'pit-catalog/0.2', items: [] });

/** catalog items joined with their ledger entries: { …item, state, consent, history } */
export function joinItems(state) {
  const by = new Map(state.ledger.entries.map((e) => [e.id, e]));
  return state.catalog.items.map((it) => { const e = by.get(it.id); return { ...it, state: e.state, consent: e.consent, history: e.history }; });
}
/** channel numbers count within a surface: the theater's 1, 2, 3 … and the radio's own 1, 2, 3 … */
export function nextNumber(state, kind) {
  const surface = KIND_SURFACE[kind];
  let n = 0; for (const it of state.catalog.items) if (KIND_SURFACE[it.kind] === surface) n = Math.max(n, it.number); return n + 1;
}
export const surfaceOf = (item) => KIND_SURFACE[item.kind];

export const GITIGNORE_BLOCK = `${PRIVATE_DIR}/\n*.tmp-*`;
/** the .gitignore text with our block replaced or appended (never touches the owner's own lines) */
export function mergeGitignore(existing) {
  const block = markerBlock('pit-private', GITIGNORE_BLOCK, 'hash');
  if (existing === null || existing === undefined || existing === '') return block + '\n';
  const r = replaceMarkerBlock(existing, 'pit-private', GITIGNORE_BLOCK, 'hash');
  if (r.found) return r.text;
  return existing.replace(/\n*$/, '\n') + '\n' + block + '\n';
}

/** Write the source files of `state` into a plan (derived files are the builder's job). */
export function sourcesToPlan(state, plan) {
  const f = state.files;
  const json = (v) => JSON.stringify(v, null, 2) + '\n';
  plan.write(f.scaffold, json(normScaffold(state.scaffold)));
  plan.write(f.ledger, json({ spec: state.ledger.spec, pit: state.ledger.pit, takedown: state.ledger.takedown, entries: state.ledger.entries.map(normEntry) }));
  plan.write(f.catalog, json({ spec: state.catalog.spec, items: state.catalog.items.map(normItem) }));
  if (state.drafts.items.length) plan.write(f.drafts, json({ spec: state.drafts.spec, items: state.drafts.items.map((d) => orderKeys(d, [...ITEM_ORDER, 'source', 'notes', 'createdAt'])) }), { mode: 0o600 });
  else if (state.draftsExisted) plan.write(f.drafts, json(emptyDrafts()), { mode: 0o600 });
  plan.write(f.gitignore, mergeGitignore(state.gitignore));
  return plan;
}

export function checkLedgerHistories(state) {
  const problems = [];
  for (const e of state.ledger.entries) { const r = checkHistory(e); if (!r.ok) problems.push(`${e.id}: ${r.errors.join('; ')}`); }
  return problems;
}
export { CONSENT_STATES };
