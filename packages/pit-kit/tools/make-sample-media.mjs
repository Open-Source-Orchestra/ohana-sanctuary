#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
//
// make-sample-media — write the SYNTHETIC sample content of the theater and the radio into a folder (law L18: synthetic until blessed).
//   usage: node tools/make-sample-media.mjs <outDir> [--list]
// Pure JavaScript, no ffmpeg: sine-wave melodies as 8 kHz / 8-bit / mono WAV (every file ≤ 60 KB), WebVTT captions, word-timing JSON,
// sample lyrics and chords. Deterministic: the same call writes the same bytes. Nobody is recorded; every sample says so.
// (The templates ship exactly these files; `tools/refresh-templates.mjs` regenerates them from the same source.)
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { THEATER_SAMPLES, RADIO_SAMPLES, sampleFiles } from '../src/sample-media.mjs';

const args = process.argv.slice(2);
const out = args.find((a) => !a.startsWith('--'));
const FILES = [['wav', 'wav'], ['vtt', 'vtt'], ['words', 'words.json'], ['lyrics', 'lyrics.txt'], ['chords', 'chords.txt']];
if (!out && !args.includes('--list')) { console.error('usage: node tools/make-sample-media.mjs <outDir> [--list]'); process.exit(2); }
let n = 0, bytes = 0;
for (const [surface, list] of [['theater', THEATER_SAMPLES], ['radio', RADIO_SAMPLES]]) {
  for (const s of list) {
    const files = sampleFiles(s);
    for (const [k, ext] of FILES) {
      if (!files[k]) continue;
      const data = Buffer.isBuffer(files[k]) ? files[k] : Buffer.from(files[k]);
      n++; bytes += data.length;
      if (args.includes('--list')) console.log(`${surface}/${s.id}.${ext}\t${data.length} bytes`);
      else { await mkdir(join(out, surface), { recursive: true }); await writeFile(join(out, surface, `${s.id}.${ext}`), data); }
    }
  }
}
console.log(`${args.includes('--list') ? 'would write' : 'wrote'} ${n} synthetic files (${bytes} bytes) — sine waves; nobody was recorded`);
