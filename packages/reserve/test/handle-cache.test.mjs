// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// REGRESSION (integration finding I-6, task I, 28 Nov 2026 — docs/INTEGRATION-ISSUES.md).
// The owner's `ohana failover` / `ohana sanctuary wake` run in ANOTHER process than the bell that is answering visitors. A Reserve caches the live runtime handle per agent;
// it used to trust that cache even after the registry said the agent now lives on another runtime (or in a newer sandbox generation), so the bell's next ask went to a runtime
// that no longer held her — "I could not think that through just now" — and, for a same-kind runtime, would have read an OLD generation's memory.
// Two Reserve instances over one directory stand for the two processes. The cache is checked against the registry on every ask.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { createReserve, createLocalRuntime, createOpenAIRuntime } from '../src/index.mjs';
import { scanForSecrets } from '../src/capsule-bridge.mjs';
import { makeWorld, closeWorld, wakeA, sha } from './helpers/world.mjs';
import { cleanupAfterAll } from './helpers/tmp.mjs';

cleanupAfterAll();

/** a second Reserve over the SAME directory, keys, copies and sandbox root — "another process" (the owner's CLI) */
function secondProcess(w, extra = {}) {
  return createReserve({
    dir: w.dir, ownerKeys: w.ownerKeys, refKey: w.refKey, storage: w.storage, clock: w.clock, tmpDir: w.tmpDir,
    runtimes: {
      local: createLocalRuntime({ sandboxRoot: w.sandboxRoot, scan: scanForSecrets, clock: w.clock }),
      ...(w.mock ? { openai: createOpenAIRuntime({ sandboxRoot: w.sandboxRoot, baseUrl: w.mock.url, model: 'mock-model', auth: 'none', allowUnpriced: true, clock: w.clock, publicLabel: 'a mock open model' }) } : {}),
    },
    ...extra,
  });
}
const ASK = (w) => ({ text: 'when does the garden door open?', context: { door: 'a.example', face: 'aria', session_ref: sha('visitor-1') } });

describe('I-6 · a runtime handle cached by one process is checked against the registry', () => {
  test('after ANOTHER process failed the agent over to a second runtime, the next ask is answered by THAT runtime (not "stale_handle" → "could not think")', async () => {
    const w = await makeWorld({ openai: true, openaiOptions: { allowUnpriced: true } });
    try {
      await w.reserve.rest('aria');
      await w.reserve.wake(wakeA(w));                                   // the bell's process: awake on `local`, handle cached
      const first = await w.reserve.ask('aria', ASK(w));
      assert.match(first.text, /nine in the morning/, 'answered by the local brain');
      assert.equal(w.mock.requests.length, 0);

      const owner = secondProcess(w);                                   // the owner's CLI: rest first (graceful), then fail over to the second runtime
      assert.equal((await owner.rest('aria')).type, 'rested');
      const fo = await owner.failover('aria', { toRuntime: 'openai', hydrate: 'project', project: 'project:a.example' });
      assert.equal(fo.receipt.type, 'failover');
      await owner.close();

      const r = await w.reserve.ask('aria', ASK(w));                    // the bell's process asks again — its cached handle belongs to the old runtime
      assert.equal(r.refused, null, 'not a runtime_error: ' + r.text);
      assert.match(r.text, /a mock answer from the mock model/, 'the second runtime answered');
      assert.equal(w.mock.requests.length, 1, 'exactly one model call, made by the runtime the registry names');
      assert.match(w.mock.requests[0].body.messages[0].content, /nine in the morning/, 'it was handed the restored memory of this door');
    } finally { await closeWorld(w); }
  });

  test('after ANOTHER process rested and re-woke the agent (a newer sandbox generation, same runtime kind), the next ask reads the NEW generation, not the old one', async () => {
    const w = await makeWorld({});
    try {
      await w.reserve.rest('aria');
      await w.reserve.wake(wakeA(w));
      const gen1 = w.reserve.get('aria').sandbox.gen;
      assert.match((await w.reserve.ask('aria', ASK(w))).text, /nine in the morning/);

      const owner = secondProcess(w);
      assert.equal((await owner.rest('aria')).type, 'rested');
      await owner.wake(wakeA(w, { session: 'visitor-2' }));
      // the owner (in her own process) teaches a fact: it lands in the NEW generation's sandbox
      await owner.ask('aria', { text: 'remember that the lantern is green', context: { actor: 'owner', door: 'a.example', project: 'project:a.example' } });
      const gen2 = owner.get('aria').sandbox.gen;
      assert.notEqual(gen2, gen1, 'a wake restores into a NEW generation');
      await owner.close();

      const r = await w.reserve.ask('aria', { text: 'is the lantern green?', context: { door: 'a.example', face: 'aria', session_ref: sha('visitor-3') } });
      assert.match(r.text, /the lantern is green/, 'the bell\'s process follows the registry to the generation that holds the new fact: ' + r.text);
    } finally { await closeWorld(w); }
  });

  test('the common case is untouched: a handle that still matches the registry is reused (one start per wake, not one per ask)', async () => {
    const w = await makeWorld({});
    try {
      await w.reserve.rest('aria');
      await w.reserve.wake(wakeA(w));
      let starts = 0;
      const rt = w.runtimes.local; const start = rt.start.bind(rt);
      rt.start = async (a) => { starts++; return start(a); };
      for (let i = 0; i < 3; i++) assert.match((await w.reserve.ask('aria', { text: 'when does the garden door open?', context: { door: 'a.example', session_ref: sha('s' + i) } })).text, /nine in the morning/);
      assert.equal(starts, 0, 'no new runtime start while nothing moved');
    } finally { await closeWorld(w); }
  });
});
