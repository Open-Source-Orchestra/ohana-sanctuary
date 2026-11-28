// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// A race harness: run `act()` while a worker thread keeps swapping a directory for a symlink to somewhere precious.
import { Worker } from 'node:worker_threads';
import { mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const WORKER = join(dirname(fileURLToPath(import.meta.url)), 'flip-worker.mjs');

/**
 * `build(base)` must create the scenario under `base` and return { target, out, act, escaped() } where `target` is the entry to flip,
 * `out` the precious directory, `act()` the operation under test, and `escaped()` a number > 0 if the precious data was touched.
 */
export async function race({ build, attempts = 300, budgetMs = 8000, base }) {
  const flag = new SharedArrayBuffer(4);
  const f = new Int32Array(flag);
  let worker = null;
  let hit = 0;
  let n = 0;
  const t0 = Date.now();
  try {
    while (n < attempts && Date.now() - t0 < budgetMs && hit === 0) {
      n += 1;
      Atomics.store(f, 0, 0);
      rmSync(base, { recursive: true, force: true });
      mkdirSync(base, { recursive: true });
      const sc = await build(base);
      if (!worker) { // one worker for the whole run: the scenario's paths are the same every attempt
        worker = new Worker(WORKER, { workerData: { target: sc.target, out: sc.out, flag } });
        await new Promise((r) => worker.once('online', r));
      }
      Atomics.store(f, 0, 1); Atomics.notify(f, 0);
      try { await sc.act(); } catch { /* an honest refusal is fine; what matters is what happened to the precious data */ }
      Atomics.store(f, 0, 0);
      await new Promise((r) => setTimeout(r, 2));
      hit = await sc.escaped();
    }
  } finally {
    Atomics.store(f, 0, 2); Atomics.notify(f, 0);
    if (worker) { await new Promise((r) => { worker.once('message', r); setTimeout(r, 500); }); await worker.terminate(); }
  }
  return { escaped: hit, attempts: n, ms: Date.now() - t0 };
}

export const countPrecious = (out, prefix = 'precious-') => { try { return readdirSync(out).filter((x) => x.startsWith(prefix)).length; } catch { return 0; } };
export function fillPrecious(out, n = 5) { mkdirSync(out, { recursive: true }); for (let i = 0; i < n; i++) writeFileSync(join(out, `precious-${i}.txt`), 'owner data outside the sandbox'); }
