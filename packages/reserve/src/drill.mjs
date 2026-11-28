// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// The clean-host restore drill: restore the latest capsule into a fresh temp directory (a different path than the sandbox),
// compare it with what was snapshotted, and run every probe. A drill that passes is the ONLY thing that may set
// `last_restore_verified_at` (law L6). The temp directory holds plaintext, so it is removed before this function returns.
import { mkdir, realpath } from 'node:fs/promises';
import { join, relative, isAbsolute, sep } from 'node:path';
import { objectBase, restoreFromCopies, verifyCopy } from './copies.mjs';
import { independentVerified } from './places.mjs';
import { mkTemp } from './fsutil.mjs';
import { runProbes } from './probes.mjs';
import { removeTree } from './sandbox.mjs';
import { compareTrees } from './stage.mjs';

const inside = (root, p) => { const r = relative(root, p); return r === '' || (!r.startsWith('..' + sep) && r !== '..' && !isAbsolute(r)); };

/**
 * @returns {{ ok:boolean, copies:object[], drill:object, report:object|null, reasons:string[], attempts:object[] }}
 * `verified` (optional) = copies already verified by the caller (the rest algorithm), index-aligned with `adapters`.
 */
export async function runDrill({ capsule, adapters, agentRef, head, expectedOwnerPub, openers, tmpRoot, sandboxRoot, probes, compare = null, verified = null, minCopies = 1, previousDir = null }) {
  const t0 = Date.now();
  const reasons = [];
  await mkdir(tmpRoot, { recursive: true, mode: 0o700 });
  const tmp = await realpath(await mkTemp(tmpRoot, 'ohana-drill-'));
  const base = objectBase(agentRef, head.seq, head.capsule_id);
  let report = null;
  let attempts = [];
  let probeResults = [];
  let copies = verified;
  try {
    const rootReal = await realpath(sandboxRoot).catch(() => sandboxRoot);
    if (inside(rootReal, tmp)) reasons.push('clean_host_not_clean');

    // 1 · every copy: re-read from its adapter and deep-verify (unless the caller already did)
    if (!copies) {
      copies = [];
      for (let i = 0; i < adapters.length; i++) {
        const a = adapters[i];
        const files = await listFilesForCopy(a, base);
        const v = files.length === 0
          ? { ok: false, class: 'missing', detail: 'no objects' }
          : await verifyCopy({ capsule, adapter: a, base, rels: files, tmpDir: join(tmp, `copy-${i}`), expectedOwnerPub, openers, previousDir });
        copies.push(v.ok
          ? { adapter: a.name, ok: true, uri: a.uri(`${base}/capsule.json`), verified_sha256: v.verified_sha256 }
          : { adapter: a.name, ok: false, uri: a.uri(`${base}/capsule.json`), class: v.class, detail: v.detail });
      }
    }
    const copiesOk = await independentVerified(adapters, copies); // INDEPENDENT places, not adapters (RES-4)
    if (copiesOk < minCopies) reasons.push('copies_insufficient');

    // 2 · restore everything from the copies that verified, into a clean directory
    const good = adapters.filter((_, i) => copies[i]?.ok);
    const dest = join(tmp, 'restored');
    let restored = { ok: false };
    if (good.length) {
      restored = await restoreFromCopies({ capsule, adapters: good, agentRef, head, destDir: dest, hydrate: 'full', expectedOwnerPub, openers });
      attempts = restored.attempts;
      report = restored.report ?? null;
    } else reasons.push('no_verified_copy');
    if (good.length && !restored.ok && restored.kind === 'probes') {
      // the files authenticated but the agent is not healthy: that is a probe failure, not a decryption failure
      reasons.push('probes_failed');
      probeResults = (restored.report?.probes ?? []).map((p) => ({ id: p.id, ok: p.ok }));
      report = restored.report ?? null;
    } else if (good.length && !restored.ok) reasons.push(`restore_failed:${restored.kind ?? 'other'}`);

    // 3 · probes (capsule-core's own run, plus an independent pass over the declared probes) and the byte-for-byte comparison
    if (restored.ok) {
      const mine = await runProbes(dest, probes);
      const theirs = new Map(report.probes.map((p) => [p.id, p.ok]));
      probeResults = mine.map((p) => ({ id: p.id, ok: p.ok && theirs.get(p.id) === true }));
      if (probeResults.length === 0 || probeResults.some((p) => !p.ok)) reasons.push('probes_failed');
      if (compare) {
        const cmp = await compareTrees({ restoredDir: dest, srcDir: compare.dir, includedPaths: compare.paths });
        if (!cmp.ok) reasons.push('restored_files_differ');
      }
    }
  } finally {
    await removeTree(tmp).catch(() => {});
  }
  const ok = reasons.length === 0;
  return {
    ok,
    copies: copies ?? [],
    drill: {
      kind: 'restore', ok, clean_host: 'tmpdir', files_total: report?.files_total ?? 0, files_restored: report?.files_restored ?? 0,
      probes: probeResults, ms: Math.max(0, Date.now() - t0),
    },
    report,
    reasons,
    attempts,
  };
}

async function listFilesForCopy(adapter, base) {
  try {
    const listed = await adapter.list(base);
    return listed.map((p) => p.slice(base.length + 1));
  } catch { return []; }
}
