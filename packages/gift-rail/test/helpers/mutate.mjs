// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// Mutation harness: load a COPY of a source file with one deliberate weakening applied, so a test can prove that the
// safety suite really would catch it ("a test that cannot fail is not a test" — BUILD-RULES). Each patch must match
// EXACTLY once, so a refactor that moves the guarded line makes the mutation test fail loudly instead of passing vacuously.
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
  const dir = mkdtempSync(join(tmpdir(), 'ogr-mutant-'));
  const file = join(dir, 'mutant.mjs');
  try {
    writeFileSync(file, out);
    return await import(pathToFileURL(file).href + '?m=' + Math.random().toString(36).slice(2));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * Several mutated modules at once: `{ 'src/x402.mjs': [[search, replace]], 'src/mock-facilitator.mjs': [] }`.
 * Imports between the mutated modules are wired to each other; everything else points at the originals.
 * Returns the namespace of `entry`.
 */
export async function loadMutantGraph(spec, entry) {
  const dir = mkdtempSync(join(tmpdir(), 'ogr-mutants-'));
  const tag = Math.random().toString(36).slice(2);
  const abs = (rel) => new URL(rel, PKG);
  const names = new Map(Object.keys(spec).map((rel) => [abs(rel).href, rel.split('/').pop()]));
  try {
    for (const [rel, patches] of Object.entries(spec)) {
      const srcUrl = abs(rel);
      let out = readFileSync(srcUrl, 'utf8');
      for (const [search, replace] of patches) {
        const n = out.split(search).length - 1;
        if (n !== 1) throw new Error(`mutation patch must match exactly once (matched ${n}×) in ${rel}: ${JSON.stringify(search)}`);
        out = out.replace(search, () => replace);
      }
      out = out.replace(/(from\s+['"])(\.{1,2}\/[^'"]+)(['"])/g, (_m, a, rspec, c) => {
        const target = new URL(rspec, srcUrl).href;
        return a + (names.has(target) ? './' + names.get(target) : target) + c;
      });
      writeFileSync(join(dir, rel.split('/').pop()), out);
    }
    return await import(pathToFileURL(join(dir, entry.split('/').pop())).href + '?m=' + tag);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** run a scenario function that returns an array of {name, ok}; return the names that failed. */
export async function failures(run) {
  const results = await run();
  return results.filter((r) => !r.ok).map((r) => r.name);
}
