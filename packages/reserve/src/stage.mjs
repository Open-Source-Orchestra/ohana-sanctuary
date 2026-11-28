// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// Staging a snapshot. A woken agent may hold only PART of its memory (core, or core + one door's pack). Capsules are full
// snapshots (no deltas in v0.1), so a rest from a partly hydrated sandbox must CARRY FORWARD every group that was not
// restored — otherwise resting after a "project" wake would silently drop the owner's other memory. The stage is:
//     staging/src  =  the live sandbox (authoritative for the groups it holds)
//                  ⊕  the previous capsule's files for every group the sandbox did NOT hold (add-only, never overwrites).
import { join } from 'node:path';
import { ReserveError, sha256Hex } from './util.mjs';
import { copyTree, listTree, readFileSafe, writeFileSafe } from './sandbox.mjs';

const TMP_RE = /\.tmp-\d+-[0-9a-f]{8}$/;
export const RESTORE_REPORT = 'restore-report.json';

/** Which capsule group a path belongs to (mirrors capsule spec §7.2: core/**, project-packs/<name>/**, else rest). */
export function groupOfPath(p) {
  if (p.startsWith('core/')) return 'core';
  if (p.startsWith('project-packs/')) {
    const parts = p.split('/');
    if (parts.length >= 3 && parts[1]) return `project:${parts[1]}`;
  }
  return 'rest';
}

/** The groups a live sandbox holds, from its recorded hydration scope. */
export function hydratedGroups(sandbox) {
  const set = new Set(['core']);
  if (sandbox.hydrate === 'full') { set.add('rest'); set.add('*projects'); return set; }
  for (const p of sandbox.projects ?? []) set.add(p.startsWith('project:') ? p : `project:${p}`);
  return set;
}
export const holdsGroup = (set, g) => set.has(g) || (g.startsWith('project:') && set.has('*projects'));

export async function stageSandbox({ sandboxDir, src, headDir = null, hydrated }) {
  const { copied } = await copyTree(sandboxDir, src, { include: (p) => p !== RESTORE_REPORT && !TMP_RE.test(p) });
  let carried = 0;
  if (headDir) {
    for (const f of await listTree(headDir)) {
      if (f.path === RESTORE_REPORT) continue;
      if (holdsGroup(hydrated, groupOfPath(f.path))) continue; // the sandbox is authoritative for groups it holds (a deleted file stays deleted)
      const have = await readFileSafe(src, f.path, { maxBytes: 2 ** 31 - 1 });
      const data = await readFileSafe(headDir, f.path, { maxBytes: 2 ** 31 - 1 });
      if (have) {
        if (!have.equals(data)) throw new ReserveError('merge_conflict', 'a file written outside the restored scope collides with an unrestored file of the same path; refusing to guess which wins');
        continue;
      }
      await writeFileSafe(src, f.path, data, { mode: f.mode & 0o100 ? 0o700 : 0o600 });
      carried += 1;
    }
  }
  return { copied: copied.length, carried };
}

/** Compare a restored tree with the staged source for exactly the paths the capsule included. Returns {ok, missing, changed, extra}. */
export async function compareTrees({ restoredDir, srcDir, includedPaths }) {
  const got = new Map((await listTree(restoredDir)).filter((f) => f.path !== RESTORE_REPORT).map((f) => [f.path, f.sha256]));
  const want = new Map();
  for (const p of includedPaths) {
    const buf = await readFileSafe(srcDir, p, { maxBytes: 2 ** 31 - 1 });
    if (buf) want.set(p, sha256Hex(buf));
  }
  const missing = [];
  const changed = [];
  for (const [p, h] of want) { if (!got.has(p)) missing.push(p); else if (got.get(p) !== h) changed.push(p); }
  const extra = [...got.keys()].filter((p) => !want.has(p));
  return { ok: missing.length === 0 && changed.length === 0 && extra.length === 0, missing, changed, extra };
}

export const stagePath = (root, ...parts) => join(root, ...parts);
