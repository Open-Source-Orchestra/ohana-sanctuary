// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
//
// theater — install the minimal, forkable theater into a pit, and add recordings to it.
//   initTheater(root, opts)   copy the template (never clobbering), enable the theater in the scaffold, write its data blocks
//   addChannel(root, media, opts)   a recording becomes a channel; only published_with_consent channels carry media
//   setChannelConsent / revokeChannel / updateChannel / listChannels
import { extname } from 'node:path';
import { Plan } from './fsx.mjs';
import { PitError, assertId, assertValid, loadState } from './model.mjs';
import { planAll } from './build.mjs';
import { planTemplate } from './template.mjs';
import { addItem, setConsent, revokeItem, updateItem, listItems } from './items.mjs';
import { THEATER_SAMPLES, sampleFiles } from './sample-media.mjs';

export const THEATER_BLOCKS = ['csp', 'theater-head', 'theater-data'];
const RUN_OPTS = ['dryRun', 'check', 'now', 'pitDir', 'allowPii', 'maxBytes', 'templatesDir', 'upgrade', 'by'];
export const splitOpts = (o = {}) => { const run = {}, spec = {}; for (const [k, v] of Object.entries(o)) (RUN_OPTS.includes(k) && k !== 'by' ? run : spec)[k] = v; if (o.by !== undefined) run.by = o.by; return { run, spec }; };
const VIDEO_EXT = new Set(['.mp4', '.m4v', '.ogv', '.webm']);
/** audio or video from the file name (.webm counts as video; pass kind:'audio' to override) */
export function guessKind(media, explicit) {
  if (explicit) return explicit;
  const name = typeof media === 'string' ? media : media?.path || media?.name || media?.url || '';
  return VIDEO_EXT.has(extname(String(name).split('?')[0]).toLowerCase()) ? 'video' : 'audio';
}

function normaliseHalls(halls) {
  const list = halls.map((h) => (typeof h === 'string' ? { id: assertId(h), title: h.charAt(0).toUpperCase() + h.slice(1) } : h));
  return list.map((h) => ({ id: h.id, title: h.title, ...(h.blurb ? { blurb: h.blurb } : {}) }));
}

/**
 * initTheater(root, { name?, halls?, mediaOrigins?, sample?, upgrade?, templatesDir?, dryRun?, check?, now?, pitDir? })
 * `mediaOrigins` = the https origins (besides your own) the page and its Content-Security-Policy may load recordings from.
 * The pit must already exist (initPit). Re-running changes nothing. With `sample`, adds the synthetic demo channels.
 */
export async function initTheater(root, opts = {}) {
  const state = await loadState(root, { pitDir: opts.pitDir });
  const sc = state.scaffold;
  if (opts.name !== undefined) sc.theater.name = String(opts.name);
  if (opts.halls !== undefined) {
    const halls = normaliseHalls(opts.halls);
    const ids = new Set(halls.map((h) => h.id));
    for (const it of state.catalog.items) if (it.hall && !ids.has(it.hall)) throw new PitError(`channel "${it.id}" lives in hall "${it.hall}", which the new list drops`, 'conflict');
    sc.theater.halls = halls;
  }
  if (opts.mediaOrigins !== undefined) sc.theater.mediaOrigins = [...new Set([...(sc.theater.mediaOrigins || []), ...opts.mediaOrigins])].sort();
  sc.theater.enabled = true;
  assertValid('scaffold', sc, 'scaffold');
  const plan = new Plan(state.root);
  const { skipped } = await planTemplate({ plan, root: state.root, name: 'theater', destDir: sc.dirs.theater, templatesDir: opts.templatesDir, blockNames: THEATER_BLOCKS, upgrade: !!opts.upgrade });
  await planAll(state, plan);
  const res = await plan.apply({ dryRun: !!(opts.dryRun || opts.check) });
  let samples = null;
  if (opts.sample && !(opts.dryRun || opts.check)) samples = await installTheaterSamples(root, { now: opts.now, pitDir: opts.pitDir });
  return { ...res, skipped, samples };
}

/** the synthetic demo channels (law L18): two playable, one each of notes only / consent confirmed / taken down */
export async function installTheaterSamples(root, { now = '2026-11-28T00:00:00.000Z', pitDir } = {}) {
  const added = [];
  const have = new Set((await listItems(root, { pitDir })).map((i) => i.id));
  for (const s of THEATER_SAMPLES) {
    if (have.has(s.id)) { added.push({ id: s.id, status: 'unchanged' }); continue; } // re-running is a no-op, even for the sample that was published and then taken down
    const f = sampleFiles(s);
    const base = { kind: s.kind, id: s.id, title: s.title, subtitle: s.subtitle, lede: s.lede, hall: s.hall, recordedAt: s.recordedAt, dateLabel: s.dateLabel, speakers: s.speakers, speakersNote: s.speakersNote };
    const publish = s.state === 'published_with_consent' || s.revokeAfterPublish;
    const spec = { ...base, state: publish ? 'published_with_consent' : s.state, confirmation: s.confirmation };
    if (publish) {
      spec.media = { data: f.wav, name: `${s.id}.wav` };
      if (f.vtt) spec.captions = { data: Buffer.from(f.vtt), name: `${s.id}.vtt` };
      if (f.words) spec.transcript = { data: Buffer.from(f.words), name: `${s.id}.words.json` };
    }
    const r = await addItem(root, spec, { now, pitDir });
    if (s.revokeAfterPublish) await revokeItem(root, s.id, { by: 'owner', note: 'sample takedown' }, { now: new Date(Date.parse(now) + 60000).toISOString(), pitDir });
    added.push({ id: s.id, status: r.status });
  }
  return added;
}

/** addChannel(root, media, { title, consent|state, confirmedBy, confirmedAt, line, captions, transcript, poster, id, hall, … , dryRun, now }) */
export async function addChannel(root, media, o = {}) {
  const { run, spec } = splitOpts(o);
  const state = spec.consent ?? spec.state ?? 'private';
  const kind = guessKind(media, spec.kind);
  if (kind === 'track') throw new PitError('a track belongs to the radio: use addTrack', 'usage');
  delete spec.consent;
  return addItem(root, { ...spec, kind, state, media: media ?? undefined }, run);
}
export const setChannelConsent = (root, id, to, o = {}) => { const { run, spec } = splitOpts(o); return setConsent(root, id, to, spec, run); };
export const revokeChannel = (root, id, o = {}) => { const { run, spec } = splitOpts(o); return revokeItem(root, id, spec, run); };
export const updateChannel = (root, id, patch, o = {}) => updateItem(root, id, patch, splitOpts(o).run);
export async function listChannels(root, o = {}) { return (await listItems(root, o)).filter((i) => i.kind !== 'track'); }
