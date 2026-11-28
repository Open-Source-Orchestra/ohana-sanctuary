// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
//
// pit — install PIT (pit-manifest/0.2) into a site, regenerate it, and prove it:
//   initPit   writes pit/scaffold.json · consent-ledger.json · data/catalog.json · pit.json · pit.yaml · data/search-index.json
//   buildPit  regenerates every derived file (a re-run changes nothing)
//   checkPit  everything checkable offline: schemas · consent history · no media without consent · hashes · orphans ·
//             drift · markers · private-store leaks · secret/PII lookalikes · time-honest sections
import { readdir, readFile, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { Plan, hashFile, walk, countMarkers } from './fsx.mjs';
import { canPublish } from './consent.mjs';
import { DEFAULT_DIRS, PitError, assertValid, checkLedgerHistories, emptyCatalog, emptyDrafts, emptyLedger, isoNow, joinItems, layout, loadState, newScaffold } from './model.mjs';
import { planAll } from './build.mjs';
import { validateManifest } from './manifest.mjs';
import { scanFiles } from './scan.mjs';
import { scanTimeHonest } from './time-honest.mjs';

const canon = (x) => JSON.stringify(x, (k, v) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.keys(v).sort().map((key) => [key, v[key]])) : v));

/**
 * initPit(root, { name, url, contact, … }) — `contact` is YOUR takedown address: the kit presets none (law L21: a fork is its own).
 *   name · url (the base URL where the site root is served, with a trailing slash) · contact · takedown? · slug? · license? · event? · location? · …
 * Re-running with the same identity changes nothing; a different identity is refused ("a pit already lives here").
 */
export async function initPit(root, opts = {}) {
  for (const k of ['name', 'url', 'contact']) if (typeof opts[k] !== 'string' || !opts[k].trim()) throw new PitError(`initPit needs { name, url, contact } — "${k}" is missing (the contact is the takedown address of YOUR pit; the kit presets none)`, 'usage');
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(opts.contact)) throw new PitError('contact must be an email address — the takedown address of YOUR pit (to point at a web page instead, pass it as `takedown`)', 'usage');
  if (!/^(?:https:\/\/[^\s/]+(?:\/[^\s?#]*)?|http:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?(?:\/[^\s?#]*)?)\/$/.test(opts.url)) throw new PitError('url must be the base address of the site — https, with a trailing slash, e.g. https://example.org/ (plain http only for 127.0.0.1)', 'usage');
  const abs = resolve(root);
  const dirs = { ...DEFAULT_DIRS, ...(opts.dirs || {}) };
  let existing = null;
  try { existing = await loadState(abs, { pitDir: dirs.pit }); } catch (e) { if (e.code !== 'not_initialised') throw e; }
  const plan = new Plan(abs);
  let state;
  if (existing) {
    const cand = newScaffold(opts, existing.scaffold.created);
    const id = (s) => canon({ n: s.pit.name, u: s.pit.url, slug: s.pit.slug, c: s.consent.contact, t: s.consent.takedown, d: s.dirs });
    if (id(cand) !== id(existing.scaffold)) throw new PitError('a pit already lives here with different settings — edit pit/scaffold.json deliberately, or choose another folder', 'exists');
    state = existing;
  } else {
    const scaffold = newScaffold(opts, isoNow(opts.now));
    assertValid('scaffold', scaffold, 'the pit settings');
    let gitignore = null; try { gitignore = await readFile(join(abs, '.gitignore'), 'utf8'); } catch (e) { if (e.code !== 'ENOENT') throw e; }
    state = { root: abs, scaffold, ledger: emptyLedger(scaffold), catalog: emptyCatalog(), drafts: emptyDrafts(), draftsExisted: false, files: layout(scaffold.dirs), gitignore };
  }
  await planAll(state, plan);
  const res = await plan.apply({ dryRun: !!(opts.dryRun || opts.check) });
  return { ...res, created: res.created, pit: state.scaffold.pit.slug };
}

/** buildPit(root, { dryRun, check }) — regenerate every derived file from the sources; --check ⇒ exit 1 when `pending` */
export async function buildPit(root, opts = {}) {
  const state = await loadState(root, { pitDir: opts.pitDir });
  const plan = new Plan(state.root);
  await planAll(state, plan);
  return plan.apply({ dryRun: !!(opts.dryRun || opts.check) });
}

const TEXT_EXT = /\.(?:json|html?|ya?ml|vtt|txt|md|js|mjs|css|xml|svg)$/i;

/** checkPit(root, { now, pitDir, timeHonest = true, timeHonestRoot }) → { ok, errors[], warnings[], counts, drift[], timeHonest } */
export async function checkPit(root, opts = {}) {
  const errors = []; const warnings = [];
  const E = (code, message, file) => errors.push(file ? { code, file, message } : { code, message });
  const W = (code, message, file) => warnings.push(file ? { code, file, message } : { code, message });
  const finish = (extra = {}) => ({ ok: errors.length === 0, errors, warnings, ...extra });
  const abs = resolve(root);
  let state;
  try { state = await loadState(abs, { pitDir: opts.pitDir }); } catch (e) { E(e.code === 'not_initialised' ? 'not_initialised' : 'schema', e.message); return finish(); }
  const f = state.files; const sc = state.scaffold;
  for (const p of checkLedgerHistories(state)) E('ledger_history', p, f.ledger);

  // the manifest on disk (if any) must itself be valid — drift is judged separately below
  try { const m = JSON.parse(await readFile(join(abs, f.manifest), 'utf8')); const v = validateManifest(m); for (const e of v.errors.slice(0, 10)) E('manifest', `${e.path} — ${e.message}`, f.manifest); } catch (e) { E('manifest', `${f.manifest} is missing or not JSON (${e.code || e.message})`, f.manifest); }

  const items = joinItems(state);
  const referenced = new Set();
  for (const it of items) {
    const pub = canPublish(it);
    if (it.state === 'published_with_consent') {
      if (!pub) E('consent_incomplete', `"${it.id}" is published_with_consent but its consent record is incomplete`, f.ledger);
      const file = it.media?.video || it.media?.audio;
      if (!file) { E('published_without_media', `"${it.id}" is published_with_consent but has no media pointer`, f.catalog); continue; }
      for (const rel of [file.url, it.media.captions, it.media.transcript, it.media.poster, it.media.lyrics, it.media.chords, it.media.audio && it.media.video ? it.media.audio.url : null]) if (rel && !/^https?:/.test(rel)) referenced.add(rel);
      if (!/^https?:/.test(file.url)) {
        try { const st = await stat(join(abs, file.url)); const h = await hashFile(join(abs, file.url)); if (h.sha256 !== file.sha256 || (file.bytes !== undefined && st.size !== file.bytes)) E('media_hash_mismatch', `${file.url} does not match the hash recorded for "${it.id}" — the file changed after consent`, file.url); }
        catch { E('media_missing', `${file.url} (media of "${it.id}") is missing`, file.url); }
      }
      for (const rel of [it.media.captions, it.media.transcript, it.media.poster, it.media.lyrics, it.media.chords]) if (rel && !/^https?:/.test(rel)) { try { await stat(join(abs, rel)); } catch { E('media_missing', `${rel} (of "${it.id}") is missing`, rel); } }
    } else if (it.media && Object.keys(it.media).length) E('media_without_consent', `"${it.id}" is ${it.state} but still carries media pointers`, f.catalog);
    else if (it.state === 'revoked') { const extra = Object.keys(it).filter((k) => !['id', 'number', 'kind', 'hall', 'state', 'consent', 'history'].includes(k)); if (extra.length) E('tombstone_not_bare', `"${it.id}" is revoked but still carries ${extra.join(', ')} — the fact stays, the details do not`, f.catalog); }
  }

  // served media folders: anything not referenced by a published item may expose a recording without consent
  const surfaceDirs = [];
  if (sc.theater.enabled) surfaceDirs.push(f.theaterMedia, f.theaterTranscripts);
  if (sc.radio.enabled) surfaceDirs.push(f.radioMedia);
  for (const d of surfaceDirs) {
    let names = []; try { names = await readdir(join(abs, d)); } catch { continue; }
    for (const n of names.sort()) { const rel = `${d}/${n}`; if (n.startsWith('.') || referenced.has(rel)) continue; const stem = n.split('.')[0]; const known = items.find((i) => i.id === stem); E('orphan_media', `${rel} is served but no published item refers to it${known ? ` ("${known.id}" is ${known.state})` : ''} — it could expose a recording without consent`, rel); }
  }

  // derived files must be what the generator would write now (sources are re-read from disk; pages are never invented)
  const drift = [];
  try {
    const plan = new Plan(abs); await planAll(state, plan);
    const res = await plan.apply({ dryRun: true });
    for (const c of res.changes) if (c.action === 'created' || c.action === 'updated') { drift.push(c.path); E('drift', `${c.path} is ${c.action === 'created' ? 'missing' : 'out of date'} — run build (regenerate, never hand-edit)`, c.path); }
  } catch (e) { E('drift', `could not rebuild to compare: ${e.message}`); }

  // pages and their marker blocks
  const pages = [];
  if (sc.theater.enabled) pages.push([f.theaterIndex, ['csp', 'theater-head', 'theater-data']]);
  if (sc.radio.enabled) pages.push([f.radioIndex, ['csp', 'radio-head', 'radio-data']]);
  for (const [rel, names] of pages) {
    let html; try { html = await readFile(join(abs, rel), 'utf8'); } catch { E('page_missing', `${rel} is missing`, rel); continue; }
    for (const n of names) { const c = countMarkers(html, n); if (c.starts !== 1 || c.ends !== 1) E('markers', `${rel}: the "${n}" marker block must appear exactly once (found ${c.starts} start, ${c.ends} end)`, rel); }
    if (!/<meta\s[^>]*http-equiv=["']Content-Security-Policy["']/i.test(html.replace(/<!--[\s\S]*?-->/g, ''))) E('csp_missing', `${rel} has no Content-Security-Policy meta`, rel); // the tag itself — the words in a comment are not a policy
    if (!/opensourceorchestra\.org/.test(html)) E('credit_missing', `${rel} lost its credit line (law L15)`, rel);
  }

  // the private store must never reach a served file; everything served is scanned for secret/PII lookalikes
  const served = (await walk(abs, { skipDirs: ['node_modules', '.git'] })).filter((r) => TEXT_EXT.test(r));
  const contents = new Map();
  for (const rel of served) { try { const st = await stat(join(abs, rel)); if (st.size <= 2 * 1024 * 1024) contents.set(rel, await readFile(join(abs, rel), 'utf8')); } catch { /* unreadable: skip */ } }
  for (const d of state.drafts.items) {
    const needles = [d.title, d.source].filter((x) => typeof x === 'string' && x.length >= 4);
    const idRe = new RegExp(`(?<![A-Za-z0-9-])${d.id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![A-Za-z0-9-])`);
    for (const [rel, txt] of contents) { if (needles.some((n) => txt.includes(n)) || idRe.test(txt)) E('private_leak', `${rel} mentions the private draft "${d.id}" — private means nothing public, not even a title`, rel); }
  }
  const scanRels = [...contents.keys()].filter((r) => r.startsWith(`${sc.dirs.pit}/`) || r.startsWith(`${sc.dirs.theater}/`) || r.startsWith(`${sc.dirs.radio}/`));
  for (const x of await scanFiles(abs, scanRels, { allowEmails: [sc.consent.contact] })) E(x.kind === 'secret' ? 'secret_lookalike' : 'pii_lookalike', `${x.file}:${x.line} ${x.rule} ${x.excerpt}`, x.file);

  let timeHonest = null;
  if (opts.timeHonest !== false) {
    timeHonest = await scanTimeHonest(resolve(opts.timeHonestRoot || abs), { now: opts.now ? new Date(opts.now) : new Date() });
    for (const t of timeHonest.findings) E('time_honest', `${t.file}${t.line ? ':' + t.line : ''} — a block dated ${t.datetime} still reads as upcoming (“${t.excerpt}”). ${t.suggestion}`, t.file);
  }
  const counts = { items: items.length, published: items.filter((i) => canPublish(i)).length, drafts: state.drafts.items.length, revoked: items.filter((i) => i.state === 'revoked').length };
  return finish({ counts, drift, timeHonest });
}

