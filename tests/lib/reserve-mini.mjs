// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// A minimal Reserve world built from ANY implementation module (the real packages/reserve/src, or a throw-away mutant copy of it): the mutation twins of the law tests run the very same
// property over both. Uses the Reserve package's own synthetic pack and clock (packages/reserve/test/helpers/world.mjs). Not a test file.
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { makeTmp } from '../../packages/reserve/test/helpers/tmp.mjs';
import { testClock, writePack, standardProbes } from '../../packages/reserve/test/helpers/world.mjs';
import { scanForSecrets } from '../../packages/reserve/src/capsule-bridge.mjs';

/**
 * → { impl, dir, clock, reserve, sandboxRoot, roots, gen(n) }   one synthetic agent "aria", awake in generation 1.
 * opts: { copies = 2, policy, capsule, pack: { lineage, … } }
 */
export async function miniWorld(impl, { copies = 2, policy, capsule, pack } = {}) {
  const dir = await makeTmp('l-mini-world-');
  const clock = testClock();
  const { ownerKeys, refKey } = await impl.initKeys(dir);
  const roots = Array.from({ length: copies }, (_, i) => join(dir, 'copies', String.fromCharCode(97 + i)));
  const storage = roots.map((root, i) => impl.createFsStorage({ root, name: `fs-${i}` }));
  const sandboxRoot = join(dir, 'sanctuary', 'sandboxes');
  const rt = impl.createLocalRuntime({ sandboxRoot, scan: scanForSecrets, clock });
  const tmpDir = join(dir, 'tmp');
  mkdirSync(tmpDir, { recursive: true });
  const reserve = impl.createReserve({ dir, ownerKeys, refKey, runtimes: { local: rt }, storage, clock, tmpDir, capsule });
  const packDir = join(dir, 'pack');
  await writePack(packDir, pack);
  await reserve.register({ slug: 'aria', name: 'Aria', emoji: '🌺', role: 'door steward', srcDir: packDir, faces: ['aria'], doors: ['a.example', 'b.example'], probes: await standardProbes(packDir), policy });
  return { impl, dir, clock, reserve, sandboxRoot, roots, tmpDir, gen: (n = 1) => join(sandboxRoot, 'aria', `g${String(n).padStart(4, '0')}`) };
}
