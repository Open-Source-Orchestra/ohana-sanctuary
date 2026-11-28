// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// Mutation harness: copy the browser modules to a temp directory, weaken ONE safety rule with a string patch, and import the weakened copy.
// A test that cannot fail is not a test — each safety property in tests/site has a mutant that must turn its test red.
import { cpSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { tmp } from './tmp.mjs';
import { SITE } from './paths.mjs';

let n = 0;
/** @param {[string,string][]} patches [search, replace] — each `search` must occur exactly once in the target file */
export async function mutant(t, file, patches, { copy = ['js', 'vendor/door-kit', 'vendor/reserve'], entry = file } = {}) {
  const dir = tmp(t, 'mutant-');
  for (const c of copy) cpSync(join(SITE, c), join(dir, c), { recursive: true });
  const p = join(dir, file);
  let src = readFileSync(p, 'utf8');
  for (const [search, replace] of patches) {
    const count = src.split(search).length - 1;
    if (count !== 1) throw new Error(`mutant: patch must match exactly once (matched ${count}): ${search.slice(0, 80)}`);
    src = src.replace(search, () => replace);
  }
  writeFileSync(p, src);
  return import(pathToFileURL(join(dir, entry)).href + `?m=${++n}`);
}
