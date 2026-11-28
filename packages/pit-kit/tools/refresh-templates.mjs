// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
//
// refresh-templates — regenerate the SYNTHETIC sample content that the templates ship with.
//   The page code (index.html outside its data blocks, css, js, tv.js, NOTICE, SOURCES.md) is hand-written source.
//   Everything else the templates carry — the inline channel/track data, data/channels.json, radio.json, the sine-wave
//   media, the transcripts, the lyrics — is DERIVED from src/sample-media.mjs by the same code paths a forker uses.
//   usage: node tools/refresh-templates.mjs [--check]     (--check exits 1 when the committed templates are stale)
import { mkdtemp, rm, readFile, writeFile, mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { buildSampleSite } from '../src/samples.mjs';
import { walk, sha256Hex } from '../src/fsx.mjs';
import { TEMPLATES_DIR, loadTemplateMeta } from '../src/template.mjs';

const check = process.argv.includes('--check');
const tmpBase = join(process.env.PIT_TMP || (existsSync('/workspace/tmp') ? '/workspace/tmp' : tmpdir()), 'pit-kit-refresh');
await mkdir(tmpBase, { recursive: true });
const site = await mkdtemp(join(tmpBase, 'sample-'));
let stale = 0;
try {
  await buildSampleSite(site);
  for (const [name, dir] of [['theater', 'theater'], ['radio', 'radio']]) {
    const { meta } = await loadTemplateMeta(TEMPLATES_DIR, name);
    const codeOnly = new Set(meta.code.filter((c) => c !== 'index.html'));
    for (const rel of await walk(join(site, dir))) {
      if (codeOnly.has(rel)) continue; // hand-written source: never copied back
      const from = join(site, dir, rel); const to = join(TEMPLATES_DIR, name, rel);
      const next = await readFile(from);
      let cur = null; try { cur = await readFile(to); } catch { /* new file */ }
      if (cur && sha256Hex(cur) === sha256Hex(next)) continue;
      stale++;
      if (check) { console.error(`stale: templates/${name}/${rel}`); continue; }
      await mkdir(dirname(to), { recursive: true }); await writeFile(to, next); console.log(`wrote templates/${name}/${rel}`);
    }
  }
} finally { await rm(site, { recursive: true, force: true }); await rm(tmpBase, { recursive: true, force: true }).catch(() => {}); }
if (check && stale) { console.error(`${stale} template file(s) are stale — run: node packages/pit-kit/tools/refresh-templates.mjs`); process.exit(1); }
console.log(check ? 'templates are current' : `done (${stale} file(s) written)`);
