// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
//
// samples — one call that builds the whole synthetic demo site (PIT + theater + radio) into a folder.
// Used by the templates' refresh tool, by the tests, and by demos (law L18: synthetic until blessed).
import { initPit } from './pit.mjs';
import { initTheater } from './theater.mjs';
import { initRadio } from './radio.mjs';

export const SAMPLE_SITE = Object.freeze({
  name: 'Sample pit (synthetic)',
  url: 'http://127.0.0.1:18420/',
  contact: 'takedown@example.invalid',
  now: '2026-11-28T00:00:00.000Z'
});

/** buildSampleSite(root, { theater = true, radio = true, now?, url? }) → { pit, theater, radio } results */
export async function buildSampleSite(root, { theater = true, radio = true, now = SAMPLE_SITE.now, url = SAMPLE_SITE.url, name = SAMPLE_SITE.name, contact = SAMPLE_SITE.contact, ...rest } = {}) {
  const out = {};
  out.pit = await initPit(root, { name, url, contact, now, ...rest });
  if (theater) out.theater = await initTheater(root, { sample: true, now });
  if (radio) out.radio = await initRadio(root, { sample: true, now });
  return out;
}
