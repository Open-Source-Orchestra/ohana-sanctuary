// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// Temp directories under /workspace/tmp (the root disk is small), removed after the test.
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
const ROOT = process.env.TMPDIR && process.env.TMPDIR.startsWith('/workspace') ? process.env.TMPDIR : '/workspace/tmp';
export function tmp(t, prefix = 'site-test-') {
  mkdirSync(ROOT, { recursive: true });
  const dir = mkdtempSync(join(ROOT, prefix));
  if (t && typeof t.after === 'function') t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}
