// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// Scratch folders for the tests: under /workspace/tmp when it exists (the root disk is small), else the OS temp dir.
import { mkdtemp, rm, mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const BASE = join(process.env.PIT_TMP || (existsSync('/workspace/tmp') ? '/workspace/tmp' : tmpdir()), 'pit-kit-tests');
const made = [];
export async function mkTmp(prefix = 't') {
  await mkdir(BASE, { recursive: true });
  const d = await mkdtemp(join(BASE, `${prefix}-`));
  made.push(d);
  return d;
}
export async function cleanup() { for (const d of made.splice(0)) await rm(d, { recursive: true, force: true }); }
process.on('exit', () => { /* sync removal is not possible here; tests call cleanup() in after() */ });
