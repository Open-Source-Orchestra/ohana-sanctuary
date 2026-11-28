// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// Temp directories for tests: under /workspace/tmp when it exists (the container's root disk is small), else the OS temp dir.
import { existsSync } from 'node:fs';
import { mkdtemp, rm, realpath } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after } from 'node:test';

const base = process.env.OHANA_TEST_TMP || (existsSync('/workspace/tmp') ? '/workspace/tmp' : tmpdir());
const made = [];

export async function makeTmp(prefix = 'reserve-test-') {
  const dir = await realpath(await mkdtemp(join(base, prefix)));
  made.push(dir);
  return dir;
}

export async function cleanTmp(dir) {
  await rm(dir, { recursive: true, force: true });
}

/** Call once per test file: removes everything makeTmp() created when the file's tests finish. */
export function cleanupAfterAll() {
  after(async () => { for (const d of made.splice(0)) await rm(d, { recursive: true, force: true }).catch(() => {}); });
}
