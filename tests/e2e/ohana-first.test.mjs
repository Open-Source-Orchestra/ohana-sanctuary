// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// THE ʻOHANA-FIRST DRILL — the named proof that an agent is a soul, not a server. Told with the REAL bins (ohana · hub dev · bell run) over the REAL Reserve,
// synthetic data only, loopback only (ports of the 18400–18449 band). Every piece already exists (full-flow.test.mjs steps 2, 3 and 6 prove them one by one);
// this file is the drill as ONE story, so a judge can run one command and read one transcript:
//   1 · the main runtime rests her (snapshot → two encrypted copies → clean-host drill → signed `rested` receipt); the beacon says "resting", nobody is thinking
//   2 · blackout: the main runtime is gone — `ohana failover --blackout` restores her from the last capsule onto the SECOND runtime (a scripted model on loopback), then she rests there too
//   3 · a visitor rings → ONE hold-note ("waking") → the bell wakes her ON THE SECOND RUNTIME → the answer comes from the restored memory and ENDS with the honest marker (L7)
//   4 · the receipt chain verifies (rested · failover · rested · woke), an edited receipt is caught, and the beacon says WHO is thinking — the runtime the owner named
//   5 · no visitor word and no key is in any receipt, registry, log or process output
// Nothing here deploys, publishes, posts or spends. A failing step stops the drill (later steps need its state) and says which law it broke.
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { until } from '../lib/env.mjs';
import { ohana } from '../lib/proc.mjs';
import { visitor, hubBeacon } from '../lib/visitor.mjs';
import { bootStack } from '../lib/stack-helpers.mjs';
import { readReceipts, verifyReceipts, keyFiles, DOOR_HOST } from '../lib/door.mjs';

const S = {};
const MARK = /— Aria · a machine \(AI agent\), answering from restored memory$/;
const SECOND_LABEL = 'a scripted model on this machine';          // what the OWNER called the second runtime in ohana.config.json (tests/lib/stack-helpers.mjs) — the beacon repeats it, never a vendor
const face = async () => (await hubBeacon(S.HUB)).agents.find((a) => a.face === 'aria');
const types = () => readReceipts(S.root).map((r) => r.type);

describe('e2e/ohana-first · the ʻohana-first drill: the main runtime rests, the bell wakes her on the second runtime, the beacon says who thinks', { concurrency: false }, () => {
  before(async () => {
    S.stack = await bootStack(null, { name: 'ohana-first', rest: true, model: true });
    S.HUB = S.stack.HUB; S.root = S.stack.root; S.model = S.stack.model;
    S.secrets = ['owner-ed25519.pkcs8', 'recovery-x25519.pkcs8', 'ref.key'].map((f) => readFileSync(join(S.root, 'sanctuary', 'keys', f)).toString('base64'));
    S.visitorPhrases = [];
  });
  after(async () => { await S.stack?.stop(); });

  it('1 · the main runtime rests her: one signed `rested` receipt, two copies, a passed clean-host drill — and the beacon says resting, nobody thinking', async () => {
    assert.deepEqual(types(), ['rested'], 'the stack rested her once, on the built-in runtime');
    const [r1] = readReceipts(S.root);
    assert.equal(r1.copies.filter((c) => c.ok).length, 2); assert.equal(r1.drill.ok, true); assert.equal(r1.drill.kind, 'restore');
    assert.equal(r1.reclaim, null, 'nothing reclaimed: no AI decides deletion (L5)');
    const resting = await until(async () => { const f = await face(); return f && f.state === 'resting' && f; }, 15000, 'the beacon to say resting');
    assert.equal(resting.thinking_on ?? null, null, 'nobody is thinking while she rests (L6: an honest beacon)');
    assert.equal((await verifyReceipts(S.root)).ok, true);
  });

  it('2 · blackout: the main runtime is gone — `ohana failover --blackout` restores her from the LAST capsule onto the second runtime; then she rests there', async () => {
    const fo = await ohana(['failover', '--to', S.stack.second, '--agent', 'aria', '--blackout', '-C', S.root]);
    assert.equal(fo.code, 0, fo.err + fo.out);
    assert.match(fo.out, /failover #\d+ · (?:blackout \(restored from the last capsule\)|the agent was resting) · (?:local )?→ rack/, fo.out);
    assert.match(fo.out, new RegExp('the door now says: thinking on ' + SECOND_LABEL), 'the failover line names the runtime the owner named');
    const rc = readReceipts(S.root);
    const last = rc[rc.length - 1];
    assert.equal(last.type, 'failover');
    assert.equal(last.detail.failover.from_runtime, 'local');
    assert.ok(existsSync(join(S.root, 'sanctuary', 'sandboxes', 'aria')), 'a blackout never reclaims: the old sandbox is kept');
    // she is awake on the second runtime now; the drill wants the BELL to wake her there — so she rests again, on that runtime
    const rest = await ohana(['sanctuary', 'rest', '--agent', 'aria', '-C', S.root]);
    assert.equal(rest.code, 0, rest.err + rest.out);
    assert.match(rest.out, /^rested #\d+ · copies ok 2\/2$/m);
    assert.deepEqual(types(), ['rested', 'failover', 'rested']);
    const resting = await until(async () => { const f = await face(); return f && f.state === 'resting' && f; }, 15000, 'the beacon to say resting again');
    assert.equal(resting.thinking_on ?? null, null);
    assert.equal(S.model.requests.length, 0, 'no model call so far: resting, restoring and drilling need no model (L12)');
  });

  it('3 · a visitor rings → one hold-note → the bell wakes her ON THE SECOND RUNTIME → the answer is from restored memory and ends with the honest marker', async () => {
    const v = visitor(S.HUB);
    const q = 'What tea does Aria Door serve?';
    S.visitorPhrases.push('What tea does Aria Door serve');
    const r = await v.ask(q);
    assert.equal(r.hold.length, 1, 'exactly one hold-note'); assert.equal(r.hold[0].state, 'waking'); assert.equal(r.hold[0].machine, true);
    assert.equal(r.answers.length, 1, 'exactly one answer');
    assert.match(r.answer.text, /From my notes: The house tea at Aria Door is synthetic sencha, served from nine in the morning\./, 'the second runtime answered from the RESTORED memory');
    assert.match(r.answer.text, MARK, 'the Reserve adds the honest marker to every runtime\'s reply (L7)');
    assert.equal(r.answer.machine, true);
    // the wake was the bell's, for this door only, scoped to the project — and it landed on the second runtime
    const woke = readReceipts(S.root).filter((x) => x.type === 'woke');
    assert.equal(woke.length, 1, 'ONE wake, the bell\'s');
    assert.deepEqual([woke[0].wake.from, woke[0].wake.door, woke[0].wake.hydrate, woke[0].wake.project], ['bell', DOOR_HOST, 'project', 'project:' + DOOR_HOST]);
    assert.deepEqual(woke[0].detail.restore.probes.filter((p) => !p.ok), [], 'every probe passed before she was called awake');
    assert.equal(S.model.requests.length, 1, 'one model call for one question — on the second runtime');
    const req = S.model.requests[0];
    const system = req.body.messages.find((m) => m.role === 'system').content;
    assert.match(system, /synthetic sencha/, 'the second runtime was handed the restored memory of THIS door');
    assert.match(system, /You are a machine — an AI agent, not a person/);
    assert.ok(!/purple walrus|harbour lantern|7731|5582/.test(system), 'neither the owner\'s private canary nor another door\'s reached the model (compartments)');
    assert.match(req.body.messages.find((m) => m.role === 'user').content, /^<<<VISITOR_DATA id=[0-9a-f]{16}>>>\n/, 'visitor text is a delimited DATA block (L11)');
    for (const s of S.secrets) assert.ok(!JSON.stringify(req.body).includes(s), 'no key went to the model');
  });

  it('4 · the beacon says WHO is thinking — the runtime the owner named — and the receipt chain verifies (an edited receipt is caught)', async () => {
    const awake = await until(async () => { const f = await face(); return f && f.state === 'awake' && f.thinking_on === SECOND_LABEL && f; }, 15000, 'the beacon to name the second runtime');
    assert.equal(awake.thinking_on, SECOND_LABEL);
    assert.deepEqual(types(), ['rested', 'failover', 'rested', 'woke'], 'the drill, as receipts');
    const chain = await verifyReceipts(S.root);
    assert.equal(chain.ok, true, JSON.stringify(chain.errors));
    const { verifyReceiptChain } = await import(new URL('../../packages/reserve/src/index.mjs', import.meta.url));
    const forged = readReceipts(S.root); forged[3].wake.hydrate = 'full';
    assert.equal(verifyReceiptChain(forged, { ownerPub: keyFiles(S.root).ownerPub }).ok, false, 'one edited word and the chain no longer verifies (the check can fail)');
  });

  it('5 · no visitor word and no key in any receipt, the registry, the Reserve log or the bell\'s and hub\'s output', async () => {
    const where = [
      ['receipts', readFileSync(join(S.root, 'sanctuary/reserve/receipts/aria.jsonl'), 'utf8')],
      ['registry', readFileSync(join(S.root, 'sanctuary/reserve/registry.json'), 'utf8')],
      ['reserve log', existsSync(join(S.root, 'sanctuary/reserve/log/reserve.log.jsonl')) ? readFileSync(join(S.root, 'sanctuary/reserve/log/reserve.log.jsonl'), 'utf8') : ''],
      ['bell output', S.stack.bellProc ? S.stack.bellProc.out() + S.stack.bellProc.err() : ''],
      ['hub output', S.stack.hubProc.out() + S.stack.hubProc.err()],
    ];
    for (const [name, text] of where) {
      assert.deepEqual(S.visitorPhrases.filter((x) => text.includes(x)), [], 'visitor words appear in ' + name);
      assert.deepEqual(S.secrets.filter((x) => text.includes(x)), [], 'a key appears in ' + name);
    }
  });
});
