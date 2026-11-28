// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// The PRE-HARDENING algorithms, kept ONLY so the race tests can prove they are able to fail: check a directory, then re-open it by name.
// (finding RES-1: this is the shape of the bug). Never imported by src/.
import { lstat, readdir, rmdir, unlink } from 'node:fs/promises';
import { join } from 'node:path';

export async function legacyRemoveTree(dir) {
  const rec = async (abs) => {
    let ents;
    try { ents = await readdir(abs, { withFileTypes: true }); } catch (e) { if (e.code === 'ENOENT') return; throw e; }
    for (const d of ents) {
      const p = join(abs, d.name);
      if (d.isDirectory() && !d.isSymbolicLink()) { await rec(p); continue; }
      await unlink(p).catch((e) => { if (e.code !== 'ENOENT') throw e; });
    }
    await rmdir(abs).catch((e) => { if (e.code !== 'ENOENT') throw e; });
  };
  const st = await lstat(dir).catch((e) => { if (e.code === 'ENOENT') return null; throw e; });
  if (!st) return;
  if (st.isSymbolicLink() || !st.isDirectory()) { await unlink(dir); return; }
  await rec(dir);
}
