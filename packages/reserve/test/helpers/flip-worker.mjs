// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// The hostile co-resident writer of the race tests: flips `target` between a real directory and a symlink to `out`, as fast as it can,
// until the main thread says stop. (A leftover process of a runtime that runs agent tools could do exactly this.)
import { workerData, parentPort } from 'node:worker_threads';
import { renameSync, symlinkSync, unlinkSync } from 'node:fs';

const { target, out, flag } = workerData;
const f = new Int32Array(flag);
const real = `${target}.real`;
while (Atomics.load(f, 0) !== 2) {
  if (Atomics.load(f, 0) !== 1) { Atomics.wait(f, 0, 0, 5); continue; }
  try { renameSync(target, real); symlinkSync(out, target); } catch { /* raced */ }
  try { unlinkSync(target); renameSync(real, target); } catch { /* raced */ }
}
parentPort.postMessage('done');
