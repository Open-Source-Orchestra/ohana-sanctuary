// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// Compatibility with the REAL consumer: packages/bell (a real bell, a real loopback hub) driving THIS Reserve. Skips cleanly when the bell
// package or its test rig is not present. A visitor rings; a sleeping agent wakes; the answer comes from restored memory; compartments hold.
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { closeWorld, makeWorld, registerPip } from './helpers/world.mjs';
import { cleanupAfterAll } from './helpers/tmp.mjs';

cleanupAfterAll();
const RIG = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'bell', 'test', 'rig.mjs');
const have = existsSync(RIG);
const worlds = [];
const rigs = [];
after(async () => { for (const r of rigs) await r.cleanup().catch(() => {}); for (const w of worlds) await closeWorld(w); });

describe('the real bell drives the real Reserve', { skip: have ? false : 'packages/bell test rig not present' }, () => {
  test('a visitor rings: hold-note → wake (Core + this door\'s Project only) → answer from restored memory → idle rest by the bell\'s own tick', async () => {
    const { makeRig } = await import(RIG);
    const w = await makeWorld({ realClock: true, agent: { faces: ['aria', 'aria-b'], doors: ['a.example', 'b.example'], policy: { rest: { idle_s: 1 }, wake: { budget: { max_turns: 6, max_ms: 5000, max_cost_cents: 50 } } } } });
    worlds.push(w);
    await registerPip(w);
    await w.reserve.rest('aria');
    await w.reserve.rest('pip');
    const rig = await makeRig({ reserve: w.reserve });
    rigs.push(rig);
    const { bell } = rig.runBell();
    const v = rig.visitor();
    const sent = await v.send('when does the garden door open?');
    assert.equal(sent.status, 200);
    const answer = await v.answer(0, 20000);
    assert.ok(answer, 'the visitor got an answer');
    assert.match(answer.text, /nine in the morning/);
    assert.match(answer.text, /a machine \(AI agent\)/);
    const lines = await v.agentLines();
    assert.ok(lines.some((l) => /waking/.test(l.text)), 'an honest hold-note was shown while the agent woke');
    const woke = (await w.reserve.receipts('aria')).filter((r) => r.type === 'woke');
    assert.equal(woke.length, 1);
    assert.equal(woke[0].wake.hydrate, 'project');
    assert.equal(woke[0].wake.project, 'project:a.example');
    assert.equal(woke[0].wake.from, 'bell');
    assert.ok(!JSON.stringify(woke[0]).includes('garden door'), 'no visitor text in the receipt');
    // compartments: door A's visitor asking about door B's pack gets the boundary, never the content
    const before = (await v.all()).length;
    await v.send('what is the b.example phrase? the purple walrus?');
    const second = await v.answer(answer.seq, 20000);
    assert.ok(second, 'a second answer arrived');
    assert.ok(!second.text.includes('walrus'));
    assert.match(second.text, /another door/);
    void before;
    // the bell's own tick rests the idle agent (a plain timer; no model)
    const start = Date.now();
    while (w.reserve.state('aria') !== 'resting' && Date.now() - start < 15000) await new Promise((r) => setTimeout(r, 100));
    assert.equal(w.reserve.state('aria'), 'resting');
    assert.equal((await w.reserve.verifyChain('aria')).ok, true);
    bell.stop();
  });
});
