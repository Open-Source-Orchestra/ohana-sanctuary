// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// Mutation harness (after packages/gift-rail/test/helpers/mutate.mjs): load a COPY of a source file with one deliberate weakening applied, so
// a test proves the suite would catch it. Each patch must match EXACTLY once — a refactor that moves the guarded line fails loudly.
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const PKG = new URL('../../', import.meta.url);

export async function loadMutant(relPath, patches) {
  const srcUrl = new URL(relPath, PKG);
  let out = readFileSync(srcUrl, 'utf8');
  for (const [search, replace] of patches) {
    const n = out.split(search).length - 1;
    if (n !== 1) throw new Error(`mutation patch must match exactly once (matched ${n}×): ${JSON.stringify(search)}`);
    out = out.replace(search, () => replace);
  }
  out = out.replace(/(from\s+['"])(\.{1,2}\/[^'"]+)(['"])/g, (_m, a, spec, c) => a + new URL(spec, srcUrl).href + c);
  const dir = mkdtempSync(join(tmpdir(), 'wf-mutant-'));
  const file = join(dir, 'mutant.mjs');
  try {
    writeFileSync(file, out);
    return await import(pathToFileURL(file).href + '?m=' + Math.random().toString(36).slice(2));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
