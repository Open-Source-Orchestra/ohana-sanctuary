// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// A bare sandbox + local runtime, no Reserve: for testing the brain and runtimes directly.
import { join } from 'node:path';
import { readFile } from 'node:fs/promises';
import { createLocalRuntime } from '../../src/index.mjs';
import { scanForSecrets } from '../../src/capsule-bridge.mjs';
import { copyTree } from '../../src/sandbox.mjs';
import { makeTmp } from './tmp.mjs';
import { testClock, writePack } from './world.mjs';

export async function makeBench({ runtimeOptions = {}, packOptions, hydrateAll = true } = {}) {
  const root = await makeTmp('bench-');
  const clock = testClock();
  const sandboxRoot = join(root, 'sandboxes');
  const rt = createLocalRuntime({ sandboxRoot, scan: scanForSecrets, clock, ...runtimeOptions });
  const pack = join(root, 'pack');
  await writePack(pack, packOptions);
  const dir = join(sandboxRoot, 'aria', 'g0001');
  await rt.provision({ slug: 'aria', dir });
  await copyTree(pack, dir);
  const agent = { slug: 'aria', name: 'Aria', emoji: '🌺', role: 'door steward' };
  const handle = await rt.start({ slug: 'aria', dir, hydrate: hydrateAll ? 'full' : 'project', project: null, agent });
  const visitorCtx = { actor: 'visitor', door: 'a.example', face: 'aria', project: 'project:a.example', session_ref: 'a'.repeat(64), known_projects: ['project:a.example', 'project:b.example'] };
  const ask = (text, ctx = {}) => rt.ask(handle, { text, context: { ...visitorCtx, ...ctx }, budget: { max_turns: 1, max_ms: 5000, max_cost_cents: 0 } });
  const read = async (p) => { try { return await readFile(join(dir, p), 'utf8'); } catch { return null; } };
  return { root, sandboxRoot, rt, dir, handle, ask, read, agent, clock, pack, visitorCtx };
}
