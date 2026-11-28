// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
//
// radio — install the radio into a pit, and add tracks to it.
//   Only published_with_consent tracks are playable; every other state is listed honestly and carries no media.
//   Nothing loads before a tap (the page and live.js enforce it; the tests record the traffic).
import { Plan } from './fsx.mjs';
import { PitError, assertValid, loadState } from './model.mjs';
import { planAll } from './build.mjs';
import { planTemplate } from './template.mjs';
import { addItem, setConsent, revokeItem, updateItem, listItems } from './items.mjs';
import { RADIO_SAMPLES, sampleFiles } from './sample-media.mjs';
import { splitOpts } from './theater.mjs';

export const RADIO_BLOCKS = ['csp', 'radio-head', 'radio-data'];

/**
 * initRadio(root, { name?, mediaOrigins?, live?: { manifest, allowOrigins? } | null, sample?, upgrade?, templatesDir?, dryRun?, check?, now?, pitDir? })
 * `live` is optional and off by default: the radio reads a live manifest only after a tap, only when you configured one.
 */
export async function initRadio(root, opts = {}) {
  const state = await loadState(root, { pitDir: opts.pitDir });
  const sc = state.scaffold;
  if (opts.name !== undefined) sc.radio.name = String(opts.name);
  if (opts.live !== undefined) sc.radio.live = opts.live;
  if (opts.mediaOrigins !== undefined) sc.radio.mediaOrigins = [...new Set([...(sc.radio.mediaOrigins || []), ...opts.mediaOrigins])].sort();
  sc.radio.enabled = true;
  assertValid('scaffold', sc, 'scaffold');
  const plan = new Plan(state.root);
  const { skipped } = await planTemplate({ plan, root: state.root, name: 'radio', destDir: sc.dirs.radio, templatesDir: opts.templatesDir, blockNames: RADIO_BLOCKS, upgrade: !!opts.upgrade });
  await planAll(state, plan);
  const res = await plan.apply({ dryRun: !!(opts.dryRun || opts.check) });
  let samples = null;
  if (opts.sample && !(opts.dryRun || opts.check)) samples = await installRadioSamples(root, { now: opts.now, pitDir: opts.pitDir });
  return { ...res, skipped, samples };
}

export async function installRadioSamples(root, { now = '2026-11-28T00:00:00.000Z', pitDir } = {}) {
  const added = [];
  const have = new Set((await listItems(root, { pitDir })).map((i) => i.id));
  for (const s of RADIO_SAMPLES) {
    if (have.has(s.id)) { added.push({ id: s.id, status: 'unchanged' }); continue; }
    const f = sampleFiles(s);
    const spec = { kind: 'track', id: s.id, title: s.title, artist: s.artist, credit: s.credit, license: s.license, lede: s.lede, recordedAt: s.recordedAt, state: s.state, confirmation: s.confirmation };
    if (s.state === 'published_with_consent') {
      spec.media = { data: f.wav, name: `${s.id}.wav` };
      if (f.lyrics) spec.lyrics = { data: Buffer.from(f.lyrics), name: `${s.id}.lyrics.txt` };
      if (f.chords) spec.chords = { data: Buffer.from(f.chords), name: `${s.id}.chords.txt` };
    }
    const r = await addItem(root, spec, { now, pitDir });
    added.push({ id: s.id, status: r.status });
  }
  return added;
}

/** addTrack(root, audio, { title, artist, credit, license, consent|state, confirmedBy, confirmedAt, line, lyrics, chords, id, … , dryRun, now }) */
export async function addTrack(root, audio, o = {}) {
  const { run, spec } = splitOpts(o);
  const state = spec.consent ?? spec.state ?? 'private';
  delete spec.consent;
  if (spec.kind && spec.kind !== 'track') throw new PitError('a radio item is a track; theater items use addChannel', 'usage');
  return addItem(root, { ...spec, kind: 'track', state, media: audio ?? undefined }, run);
}
export const setTrackConsent = (root, id, to, o = {}) => { const { run, spec } = splitOpts(o); return setConsent(root, id, to, spec, run); };
export const revokeTrack = (root, id, o = {}) => { const { run, spec } = splitOpts(o); return revokeItem(root, id, spec, run); };
export const updateTrack = (root, id, patch, o = {}) => updateItem(root, id, patch, splitOpts(o).run);
export async function listTracks(root, o = {}) { return (await listItems(root, o)).filter((i) => i.kind === 'track'); }
