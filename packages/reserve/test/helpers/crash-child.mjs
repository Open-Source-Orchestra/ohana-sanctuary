// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// A child process for the restart-safety tests: runs one Reserve operation and SIGKILLs ITSELF at a named failpoint ("name" or "name#n").
// usage: node crash-child.mjs <config.json>
import { readFileSync } from 'node:fs';
const cfg = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const { createReserve, createFsStorage, createLocalRuntime, loadKeys } = await import('../../src/index.mjs');
const { scanForSecrets, realCapsule } = await import('../../src/capsule-bridge.mjs');
const { seam } = await import('../../src/safefs.mjs');
const counts = new Map();
const die = () => { process.kill(process.pid, 'SIGKILL'); Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10000); };
// killAfterHook + killUnlinkN: die on the Nth file removal that happens AFTER the named failpoint (e.g. in the middle of an approved reclaim's removal)
let armed = false;
let unlinks = 0;
if (cfg.killAfterHook) seam.beforeUnlink = () => { if (armed && ++unlinks === cfg.killUnlinkN) die(); };
// killInRestoreInto: die right after a restore into a directory whose path contains this text (the plaintext of a drill sits in tmpDir at that moment)
const capsule = cfg.killInRestoreInto
  ? { ...realCapsule, restoreCapsule: async (opts) => { const r = await realCapsule.restoreCapsule(opts); if (String(opts.destDir).includes(cfg.killInRestoreInto)) die(); return r; } }
  : undefined;
const hooks = {
  at: (name) => {
    if (cfg.killAfterHook && name === cfg.killAfterHook) armed = true;
    const n = (counts.get(name) ?? 0) + 1;
    counts.set(name, n);
    if (cfg.killAt === name || cfg.killAt === `${name}#${n}`) {
      process.kill(process.pid, 'SIGKILL');
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10000); // never run another step
    }
  },
};
const { ownerKeys, refKey } = await loadKeys(cfg.dir);
const clock = () => cfg.now;
const reserve = createReserve({
  dir: cfg.dir, ownerKeys, refKey, clock, tmpDir: cfg.tmpDir, hooks, capsule,
  storage: cfg.storageRoots.map((root, i) => createFsStorage({ root, name: `fs-${i}` })),
  runtimes: { local: createLocalRuntime({ sandboxRoot: cfg.sandboxRoot, scan: scanForSecrets, clock }) },
});
if (cfg.op === 'rest') await reserve.rest('aria', cfg.approve ? { approveReclaim: { scope: 'synthetic-sandbox' } } : {});
else if (cfg.op === 'drill') await reserve.drill('aria');
else if (cfg.op === 'wake') await reserve.wake(reserve.makeWakeRequest(cfg.req));
else if (cfg.op === 'wake-print') { const r = await reserve.wake(reserve.makeWakeRequest(cfg.req)); process.stdout.write(`RESULT ${JSON.stringify({ already: Boolean(r.already_active), receipt: r.receipt?.id ?? null })}\n`); }
process.stdout.write('DONE\n');
