// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// Test fixtures: an empty initialised site, tiny synthetic media, and a whole-tree reader.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { initPit, initTheater, initRadio, sineWav, walk } from '../../src/index.mjs';
import { mkTmp } from './tmp.mjs';

export const NOW = '2026-11-28T03:00:00.000Z';
export const later = (min) => new Date(Date.parse(NOW) + min * 60000).toISOString();
export const YES = { confirmedBy: 'Everyone in the room, on the recording', confirmedAt: '2026-11-27', line: 'Everyone said yes out loud at the start.' };
export const wav = (seconds = 2, f = 440) => sineWav({ seconds, notes: [{ f, at: 0, dur: seconds - 0.1 }] });
export const media = (name = 'x.wav', seconds = 2, f = 440) => ({ data: wav(seconds, f), name });
export const vtt = (text = 'Hello there.') => Buffer.from(`WEBVTT\n\n1\n00:00:00.000 --> 00:00:01.500\n${text}\n`);

/** an initialised site with an empty theater and radio */
export async function emptySite({ theater = true, radio = true, name = 'Test pit', contact = 'takedown@example.invalid', url = 'http://127.0.0.1:18420/' } = {}) {
  const root = await mkTmp('site');
  await initPit(root, { name, url, contact, now: NOW });
  if (theater) await initTheater(root, { now: NOW });
  if (radio) await initRadio(root, { now: NOW });
  return root;
}
/** every served (non-dot) text file of a site: { rel → text } */
export async function servedTexts(root) {
  const out = new Map();
  for (const rel of await walk(root)) if (/\.(?:json|html?|ya?ml|vtt|txt|md|js|mjs|css)$/i.test(rel)) out.set(rel, await readFile(join(root, rel), 'utf8'));
  return out;
}
export const servedFiles = (root) => walk(root);
