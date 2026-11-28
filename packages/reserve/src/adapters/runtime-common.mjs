// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// Pieces every runtime adapter shares: sandbox provisioning/reclaim guards, opaque handles, the honest-machine marker.
import { randomBytes } from 'node:crypto';
import { mkdir, readdir } from 'node:fs/promises';
import { isAbsolute, resolve } from 'node:path';
import { ReserveError } from '../util.mjs';
import { assertInside, dirSize, readFileSafe, reclaimSandbox } from '../sandbox.mjs';

/** The interface every runtime adapter implements (README). `handoff` is optional. */
export const RUNTIME_METHODS = ['provision', 'start', 'ask', 'stop', 'reclaim', 'health'];
export function assertRuntimeAdapter(a) {
  if (!a || typeof a.name !== 'string') throw new ReserveError('bad_adapter', 'runtime adapter needs a name');
  for (const m of RUNTIME_METHODS) if (typeof a[m] !== 'function') throw new ReserveError('bad_adapter', `runtime adapter "${a.name}" lacks ${m}()`);
  return a;
}

/** The marker (law L7): every agent reply says it comes from a machine. The Reserve appends it to every runtime's text. */
export const honestMarker = (name) => `— ${name || 'this agent'} · a machine (AI agent), answering from restored memory`;

/** An opaque handle. JSON/inspect output never shows the sandbox path. */
export function makeHandle(fields) {
  const h = { ...fields };
  Object.defineProperty(h, 'dir', { value: fields.dir, enumerable: false });
  Object.defineProperty(h, 'toJSON', { value: () => ({ id: fields.id, runtime: fields.runtime, slug: fields.slug, hydrate: fields.hydrate ?? null }), enumerable: false });
  return h;
}

export function createSandboxOps({ sandboxRoot }) {
  if (typeof sandboxRoot !== 'string' || !isAbsolute(sandboxRoot)) throw new ReserveError('bad_adapter', 'runtime adapters need an absolute sandboxRoot');
  const root = resolve(sandboxRoot);
  return {
    root,
    async provision({ slug, dir }) {
      const d = await assertInside(root, dir);
      await mkdir(root, { recursive: true, mode: 0o700 });
      await mkdir(d, { recursive: true, mode: 0o700 });
      const entries = await readdir(d);
      if (entries.length) throw new ReserveError('sandbox_occupied', `sandbox for ${slug} is not empty; wakes restore into a clean directory`);
      return { dir: d };
    },
    async reclaim({ slug, dir, approval }) {
      if (!approval || approval.approved_by !== 'owner') throw new ReserveError('reclaim_not_approved', 'reclaim needs an explicit owner approval');
      await assertInside(root, dir);
      const r = await reclaimSandbox({ root, dir });
      return { bytes: r.bytes, files: r.files, slug };
    },
    async measure(dir) { await assertInside(root, dir, { allowEqual: false }); return dirSize(dir); },
    async soulPresent(dir) { return Boolean(await readFileSafe(dir, 'core/SOUL.md').catch(() => null)); },
  };
}

export const newHandleId = () => randomBytes(6).toString('hex');
