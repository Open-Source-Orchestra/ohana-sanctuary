// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// Integration (lane I finding, 28 Nov): a visitor's proposal must never make an agent unable to rest. The REAL capsule-core scans the sandbox on every rest, and its
// `raw-key-token` rule reads a bare 64-hex JSON value next to a "…ref" label as a key; the proposal record used to carry `session_ref` and `text_sha256` as bare 64-hex.
//   · the record now stores both as self-describing `sha256:<hex>` strings, whatever the scanner's tuning;
//   · the brain scans the EXACT line it asks the runtime to write (the visitor's words in their JSON context, not the words alone), so a visitor cannot plant a string
//     that passes in isolation and trips the capsule scanner later — that would be a denial of rest by a stranger;
//   · a genuinely secret-looking line in the agent's OWN memory still stops the rest, with a clear receipt (the net still catches fish).
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { closeWorld, makeWorld, sha, wakeA, wrapEngine } from './helpers/world.mjs';
import { cleanupAfterAll } from './helpers/tmp.mjs';
import { createBrain } from '../src/adapters/brain-local.mjs';
import { CapsuleError, scanForSecrets } from '../src/capsule-bridge.mjs';

cleanupAfterAll();
const worlds = [];
const world = async (o = {}) => { const w = await makeWorld({ plainKeys: true, ...o }); worlds.push(w); return w; };
after(async () => { for (const w of worlds) await closeWorld(w); });

const INBOX = 'project-packs/a.example/inbox/proposals.jsonl';
const gen = (w, n) => join(w.sandboxRoot, 'aria', `g${String(n).padStart(4, '0')}`);
const ctx = (s) => ({ door: 'a.example', face: 'aria', session_ref: sha(s), project: 'project:a.example' });
const bare64 = /(?<![0-9A-Za-z:])[0-9a-f]{64}(?![0-9A-Za-z])/;

/** An engine whose scanner is tuned WIDE (what lane I met): any bare 64-hex JSON value under a key that ends in "ref" or is a digest field reads as a key. */
const WIDE = /"(?:[A-Za-z_]*ref|text_sha256)"\s*:\s*"[0-9a-f]{64}"/;
const filesOf = (dir, rel = '') => readdirSync(join(dir, rel)).flatMap((n) => (statSync(join(dir, rel, n)).isDirectory() ? filesOf(dir, join(rel, n)) : [join(rel, n)]));
const wideEngine = () => wrapEngine({
  createCapsule: (opts, real) => {
    for (const f of filesOf(opts.srcDir)) {
      if (WIDE.test(readFileSync(join(opts.srcDir, f), 'utf8'))) throw new CapsuleError('secrets-found', 'a key-looking value', { findings: [{ path: f, rule: 'raw-key-token', line: 1 }] });
    }
    return real(opts);
  },
});

describe('a visitor proposal and the next rest (real capsule-core)', () => {
  test('register → wake → a visitor proposal is recorded → the idle rest SUCCEEDS and carries the proposal forward — and it is still not memory', async () => {
    const w = await world();
    await w.reserve.rest('aria');                                  // resting, as a registered agent between visits
    await w.reserve.wake(wakeA(w));                                // a door wakes it (project hydration)
    const note = 'remember that the gate hinge squeaks in the morning';
    const a = await w.reserve.ask('aria', { text: note, context: ctx('visitor-1') });
    assert.match(a.text, /passed your note/);
    const live = join(gen(w, 2), INBOX);
    const line = (await readFile(live, 'utf8')).trim();
    assert.ok(!bare64.test(line), 'the record carries no bare 64-hex value (the scanner must never have to guess what one is)');
    const rec = JSON.parse(line);
    assert.equal(rec.session_ref, `sha256:${sha('visitor-1')}`);
    assert.match(rec.text_sha256, /^sha256:[0-9a-f]{64}$/);

    w.clock.advance(11 * 60_000);                                   // idle past policy.rest.idle_s (600 s): the timer rests it
    const [r] = await w.reserve.tick();
    assert.equal(r.type, 'rested', JSON.stringify(r.detail));       // (it used to be rest_failed · capsule:secrets-found, for ever)
    assert.equal(w.reserve.state('aria'), 'resting');
    assert.equal(r.detail.blocked.count, 0, 'nothing was excluded');

    // carried forward: wake again at project level and the proposal is in the inbox, byte for byte
    await w.reserve.wake(wakeA(w, { session: 'visitor-2' }));
    const restored = join(gen(w, 3), INBOX);
    assert.equal((await readFile(restored, 'utf8')).trim(), line, 'the proposal came back byte for byte');
    // …and it is still only a proposal: not a fact, not in the learned memory, not something the agent says it knows
    assert.deepEqual(await readdir(join(gen(w, 3), 'project-packs/a.example/memory')).catch(() => []), ['hours.md']);
    const q = await w.reserve.ask('aria', { text: 'does the gate hinge squeak in the morning?', context: ctx('visitor-2') });
    assert.ok(!/hinge squeaks/i.test(q.text), `the agent must not repeat a proposal as a fact: ${q.text}`);
    assert.equal((await w.reserve.verifyChain('aria')).ok, true);
  });

  test('and it does not depend on how the scanner is tuned: with a scanner that reads any bare 64-hex JSON value as a key, the proposal still rests (sha256:<hex> is not a bare value)', async () => {
    const w = await world({ capsule: wideEngine() });
    await w.reserve.rest('aria');
    await w.reserve.wake(wakeA(w));
    assert.match((await w.reserve.ask('aria', { text: 'remember that the gate hinge squeaks', context: ctx('visitor-w') })).text, /passed your note/);
    w.clock.advance(11 * 60_000);
    const [r] = await w.reserve.tick();
    assert.equal(r.type, 'rested', JSON.stringify(r.detail));
    // and the wide scanner really is wide: the OLD record shape (bare digests) is stopped by it
    const bare = JSON.stringify({ id: 'a1b2c3d4e5f6', from: 'visitor', session_ref: sha('x'), t: '2026-11-28T04:00:00Z', text_sha256: sha('y'), text: 'hi', redacted: null, status: 'pending' });
    assert.ok(WIDE.test(bare) && !WIDE.test(JSON.stringify({ session_ref: `sha256:${sha('x')}`, text_sha256: `sha256:${sha('y')}` })), 'the simulated scanner would have stopped the old record');
  });

  test('the same agent can rest and wake again and again with proposals piling up (three rounds, three visitors)', async () => {
    const w = await world();
    await w.reserve.rest('aria');
    for (let i = 1; i <= 3; i++) {
      await w.reserve.wake(wakeA(w, { session: `round-${i}` }));
      const a = await w.reserve.ask('aria', { text: `remember that note number ${i} is worth keeping`, context: ctx(`v-${i}`) });
      assert.match(a.text, /passed your note/, `round ${i}`);
      w.clock.advance(11 * 60_000);
      const [r] = await w.reserve.tick();
      assert.equal(r.type, 'rested', `round ${i}: ${JSON.stringify(r.detail)}`);
    }
    await w.reserve.wake(wakeA(w, { session: 'last' }));
    const lines = (await readFile(join(gen(w, 5), INBOX), 'utf8')).trim().split('\n');
    assert.equal(lines.length, 3, 'all three proposals survived three rests');
  });

  test('a visitor cannot plant a credential in a note: it is kept as a hash and a rule name, never as text — and the rest still works', async () => {
    const w = await world();
    await w.reserve.rest('aria');
    await w.reserve.wake(wakeA(w));
    const fake = `sk-${'ant'}-${'q7Z'.repeat(14)}`;
    const hex = '0f3a'.repeat(16);
    const planted = [`remember that my token is ${fake}`, `remember that the signing key for the gate is ${hex}`, `remember -----BEGIN ${'PRIVATE'} KEY----- MIIEvQIBADANBgkqhkiG9w0BAQEFAASC`];
    for (const [i, text] of planted.entries()) {
      const a = await w.reserve.ask('aria', { text, context: ctx(`plant-${i}`) });
      assert.equal(a.refused, null);
      assert.match(a.text, /passed your note|cannot keep|can't keep/i, `${i}: ${a.text}`);
    }
    const body = await readFile(join(gen(w, 2), INBOX), 'utf8');
    assert.ok(!body.includes('q7Zq7Z') && !body.includes(hex) && !body.includes('MIIEvQ'), 'none of the planted secrets was written');
    for (const l of body.trim().split('\n')) assert.equal(JSON.parse(l).text, null);
    w.clock.advance(11 * 60_000);
    const [r] = await w.reserve.tick();
    assert.equal(r.type, 'rested', `a stranger's note must never stop the rest: ${JSON.stringify(r.detail)}`);
  });

  test('the net still catches fish: a genuinely secret-looking line in the agent\'s OWN memory stops the rest, with a clear receipt (path, rule, line — never the secret)', async () => {
    const w = await world();
    await w.reserve.rest('aria');
    await w.reserve.wake(wakeA(w, { from: { kind: 'owner', id: 'cli' }, door: null, face: null, project: null, hydrate: 'full' }));
    const secret = `${'0f3a'.repeat(16)}`;                         // 64 hex, digits and letters, labelled as what it is
    await writeFile(join(gen(w, 2), 'memory', 'notes.md'), `- note to self\nsigning_key: ${secret}\n`);
    w.clock.advance(11 * 60_000);
    const [r] = await w.reserve.tick();
    assert.equal(r.type, 'rest_failed');
    assert.ok(r.detail.reasons.includes('capsule:secrets-found'), JSON.stringify(r.detail));
    assert.equal(r.detail.findings[0].path, 'memory/notes.md');
    assert.ok(r.detail.findings[0].rule && Number.isInteger(r.detail.findings[0].line));
    assert.ok(!JSON.stringify(r).includes(secret), 'the secret is in no receipt');
    assert.equal(w.reserve.state('aria'), 'active', 'and the agent keeps serving from its live sandbox');
    // the owner takes the line out; the next rest goes through
    await writeFile(join(gen(w, 2), 'memory', 'notes.md'), '- note to self\n');
    w.clock.advance(60 * 60_000);
    const [ok] = await w.reserve.tick();
    assert.equal(ok.type, 'rested', JSON.stringify(ok.detail));
  });
});

describe('the proposal record (brain-local)', () => {
  const brain = createBrain({ scan: scanForSecrets });
  const ask = (message, context = {}) => brain.answer({ soul: { name: 'Aria' }, facts: [], skills: [], tasks: [], message, context: { actor: 'visitor', project: 'project:a.example', known_projects: ['project:a.example'], now_iso: '2026-11-28T04:00:00Z', session_ref: sha('s'), ...context } });

  test('stores both hashes as sha256:<hex> strings — never a bare 64-hex value — and nothing else new', () => {
    const out = ask('remember that the tea house serves jasmine');
    const eff = out.effects[0];
    assert.equal(eff.op, 'append_jsonl');
    const line = JSON.stringify(eff.record);
    assert.ok(!bare64.test(line), line);
    assert.equal(eff.record.session_ref, `sha256:${sha('s')}`);
    assert.match(eff.record.text_sha256, /^sha256:[0-9a-f]{64}$/);
    assert.equal(eff.record.id.length, 12);
    assert.deepEqual(Object.keys(eff.record).sort(), ['from', 'id', 'redacted', 'session_ref', 'status', 't', 'text', 'text_sha256']);
  });

  test('the EXACT line is scanned, not the words alone: a note that is clean alone but flagged inside its record is redacted to a hash (and one that is flagged even then is not kept)', () => {
    // two scanners that are context-sensitive the way a tuned rule is: they look at the record line, which the words alone never resemble
    const inContext = createBrain({ scan: (t) => (/"text":"remember-me/.test(String(t)) ? [{ rule: 'mock-context', line: 1 }] : []) });
    const out = inContext.answer({ soul: { name: 'Aria' }, message: 'remember that remember-me', context: { actor: 'visitor', project: 'project:a.example', known_projects: ['project:a.example'], now_iso: '2026-11-28T04:00:00Z', session_ref: sha('s') } });
    // (the words alone are "remember-me": the scan of the words found nothing; the scan of the line did)
    assert.equal(out.effects[0].record.text, null, 'the words were dropped');
    assert.equal(out.effects[0].record.redacted, 'mock-context');
    assert.match(out.effects[0].record.text_sha256, /^sha256:[0-9a-f]{64}$/, 'but the note is still recorded, as a hash');
    const always = createBrain({ scan: (t) => (/"status":"pending"/.test(String(t)) ? [{ rule: 'mock-always', line: 1 }] : []) });
    const dropped = always.answer({ soul: { name: 'Aria' }, message: 'remember that tea is free', context: { actor: 'visitor', project: 'project:a.example', known_projects: ['project:a.example'], now_iso: '2026-11-28T04:00:00Z', session_ref: sha('s') } });
    assert.deepEqual(dropped.effects, [], 'no file operation');
    assert.deepEqual(dropped.events, [], 'no growth event');
    assert.equal(dropped.refused, 'unsafe_note');
  });

  test('a session_ref that is not a sha-256 digest is stored as given (or null), never rewritten', () => {
    assert.equal(ask('remember that x is y', { session_ref: 'not-a-digest' }).effects[0].record.session_ref, 'not-a-digest');
    assert.equal(ask('remember that x is y', { session_ref: null }).effects[0].record.session_ref, null);
  });
});
