// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// A door whose owner has written NO notes yet: the Door Kit derives the public facts of the door for the agent (address, who keeps it, how to ask for a takedown, "I am a machine"),
// and a visitor can be told them — through the whole stack: init → adopt → register → rest → hub → (nobody watching yet: the honest sleep-note) → bell → wake → answer.
// Regression for integration finding I-3 (the derived facts used to sit where no runtime reads), and the hub's honest "nobody is watching this door's bell" note.
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { rmSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { OHANA_BIN, tmp, sleep, until, withTimeout, freePort } from '../lib/env.mjs';
import { ohana, startLong } from '../lib/proc.mjs';
import { visitor } from '../lib/visitor.mjs';
import { buildDoor, readReceipts, verifyReceipts, DOOR_HOST, DOOR_ORIGIN, OWNER_NAME } from '../lib/door.mjs';

describe('e2e/unseeded-door · what the kit tells a visitor when the owner has written nothing yet', { concurrency: false }, () => {
  const S = { cleanup: [] };
  before(() => { S.base = tmp(null, 'ohana-e2e-unseeded-'); });
  after(async () => { for (const c of S.cleanup.reverse()) { try { await c(); } catch { /* best effort */ } } rmSync(S.base, { recursive: true, force: true }); });

  it('a visitor rings an unwatched door (ONE honest note), the bell comes, and Aria tells the visitor the door\'s own facts — the derived memory/door.md, restored from the capsule', async () => {
    const port = await freePort(18400, 18409);
    const hubUrl = 'http://127.0.0.1:' + port;
    const d = await buildDoor(S.base, { seed: false, hub: hubUrl });
    // the derived facts are in the pack the Reserve will see — under memory/, where a runtime reads them
    const adopt = d.steps.adopt.out;
    assert.match(adopt, new RegExp(`project-packs/${DOOR_HOST.replace(/\./g, '\\.')}/memory/door\\.md \\(derived\\)`), adopt.slice(0, 600));
    for (const [cmd, args] of [['sanctuary init', ['sanctuary', 'init', '-C', d.root]], ['rest', ['sanctuary', 'rest', '--agent', 'aria', '-C', d.root]]]) assert.equal((await ohana(args)).code, 0, cmd);

    S.hub = await startLong(process.execPath, [OHANA_BIN, 'hub', 'dev', '--port', String(port), '-C', d.root], { ready: /listening on/, label: 'ohana hub dev' });
    S.cleanup.push(() => S.hub.stop());
    const v = visitor(hubUrl);
    // nobody has polled this hub yet: the visitor's line gets ONE honest note, and it stays queued
    const { seq } = await v.send('What is the address of Aria Door?');
    const sleepNote = await until(async () => { await v.poll(1); return v.lines.find((m) => m.sleepNote); }, 10000, 'the hub\'s honest sleep-note');
    assert.match(sleepNote.text, /nobody is watching this door's bell/i);
    await v.poll(1); await sleep(500); await v.poll(1);
    assert.equal(v.lines.filter((m) => m.sleepNote).length, 1, 'exactly one note, not a stream of them');
    assert.equal(v.lines.filter((m) => m.role === 'agent' && !m.sleepNote).length, 0, 'and no pretended answer');

    // the bell comes (a plain HTTP poller): it finds the waiting line, wakes Aria for THIS door and answers it
    S.bell = await startLong(process.execPath, [OHANA_BIN, 'bell', 'run', '-C', d.root], { ready: /"ev":"started"/, label: 'ohana bell run' });
    S.cleanup.push(async () => { writeFileSync(join(d.root, 'bell', 'STOP'), ''); await withTimeout(S.bell.exited, 30000); await S.bell.stop('SIGKILL', 1000); });
    const answer = await until(async () => { await v.poll(1); return v.lines.find((m) => m.role === 'agent' && !m.sleepNote && !m.holdNote && m.reply_to === seq); }, 30000, 'Aria\'s answer to the waiting line');
    assert.match(answer.text, new RegExp('Address: ' + DOOR_ORIGIN.replace(/[.]/g, '\\.')), 'the door\'s address, from the derived fact: ' + answer.text);
    assert.match(answer.text, /— Aria · a machine \(AI agent\), answering from restored memory$/);
    assert.ok(!/<!--|SPDX/.test(answer.text), 'no markup shown to a visitor (I-1, I-2)');
    const keeper = await v.ask('Was this door kept by ' + OWNER_NAME + '?');
    assert.match(keeper.answer.text, new RegExp('Kept by: ' + OWNER_NAME), 'who keeps it: ' + keeper.answer.text);
    const more = await v.ask('Where do I write for a takedown?');
    assert.match(more.answer.text, /Takedown first, questions second: write to the owner of this door/);
    const who = await v.ask('Are you a machine?');
    assert.match(who.answer.text, /I am a machine — an AI agent, not a person/);
    assert.ok(!/<!--|SPDX/.test(who.answer.text));
    // one wake from the bell, scoped to this door; the chain verifies
    const woke = readReceipts(d.root).filter((r) => r.type === 'woke');
    assert.equal(woke.length, 1);
    assert.deepEqual([woke[0].wake.from, woke[0].wake.door, woke[0].wake.hydrate, woke[0].wake.project], ['bell', DOOR_HOST, 'project', 'project:' + DOOR_HOST]);
    assert.equal((await verifyReceipts(d.root)).ok, true);
    void readFileSync;
  });
});
