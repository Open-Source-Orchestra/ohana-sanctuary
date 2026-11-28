// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// Child process of the lock race tests. usage: node lock-child.mjs lock <lockPath> <logPath> <startAtMs> [srcDir]
//                                               node lock-child.mjs reg  <registryPath> <lockPath> <startAtMs> [srcDir]
// SRC (env) = the packages/reserve/src directory to test (default: this package's) — the same script can be pointed at an OLD checkout.
import { appendFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const [, , mode, a, b, startAt] = process.argv;
const SRC = process.env.RESERVE_SRC || join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'src');
const imp = (f) => import(pathToFileURL(join(SRC, f)).href);
const wait = async () => { while (Date.now() < Number(startAt)) await new Promise((r) => setTimeout(r, 1)); };

if (mode === 'lock') {
  const { acquireLock } = await imp('lock.mjs');
  await wait();
  const l = await acquireLock(a, { waitMs: 8000, retryMs: 2 });
  appendFileSync(b, `E ${process.pid} ${process.hrtime.bigint()}\n`);
  await new Promise((r) => setTimeout(r, 40));
  appendFileSync(b, `X ${process.pid} ${process.hrtime.bigint()}\n`);
  await l.release();
} else if (mode === 'reg') {
  const { Registry } = await imp('registry.mjs');
  const reg = new Registry({ path: a, lockPath: b });
  await wait();
  await reg.update(async (d) => { const v = d.agents.aria.counter ?? 0; await new Promise((r) => setTimeout(r, 20)); d.agents.aria.counter = v + 1; });
}
process.exit(0);
