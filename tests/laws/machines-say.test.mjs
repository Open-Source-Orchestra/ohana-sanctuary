// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// LAW L7 — MACHINES SAY THEY ARE MACHINES (ʻohana law · 8 Nov): every agent reply surface and every agent-authored page carries the honest marker, and agent packs state it. Test id: laws/machines-say.
//   · A REAL STACK (a generated door, `ohana hub dev`, `ohana bell run`, the real Reserve, a scripted model on loopback): every line an agent surface can post — a normal answer, a "declined" answer
//     (unknown · another door's memory · the owner's private memory · a skill that does not exist), a proposal acknowledgement, the conversation-limit refusal, a runtime-failure note (a model that answers 500),
//     the hold-note, the sleep-note ("paused for care") — has `machine:true` at the hub, and the Reserve's own replies END with `— <Name> · a machine (AI agent), answering from restored memory`;
//     the openai-compatible runtime's reply gets the marker too — even from a model that claims to be a human
//   · AGENT PACKS `ohana agent new`, the starter's SOUL.md and the adopted one match the door kit's machine statement; `.well-known/ohana.json` lists every agent with machine:true; llms.txt says agents are
//     machines; a SOUL.md that drops the statement (or denies it) turns `ohana doctor` red and names the pack, and `ohana agent adopt` refuses it (exit 3)
//   · GENERATED PAGES the theater and the radio the kit writes say "Machines helped build this …, and say so"
// MUTATION TWINS: the same reply checker flags a reply without the marker, a marker in the middle, a line without machine:true; the same pack check flags a soul that never says it.
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { STARTER_PACK, tmp, until } from '../lib/env.mjs';
import { ohana } from '../lib/proc.mjs';
import { visitor } from '../lib/visitor.mjs';
import { buildDoor, readJson, openDoorReserve, flipOneBit, openSignOnlyReserve, DOOR_HOST } from '../lib/door.mjs';
import { makeRooms } from '../lib/rooms.mjs';
import { bootStack } from '../lib/stack-helpers.mjs';
import { settle, violation } from '../lib/lint-core.mjs';
import { SOUL_MACHINE_RE, checkSoul } from '../../packages/door-kit/src/kit/agents.mjs';
import { MACHINE_LINE } from '../../packages/door-kit/src/kit/constants.mjs';
import { honestMarker } from '../../packages/reserve/src/index.mjs';

const S = {};
const NAME = 'Aria';
export const markerFor = (name) => `— ${name} · a machine (AI agent), answering from restored memory`;
const isBellSentence = (m) => Boolean(m.holdNote || m.sleepNote);        // the bell's OWN sentences (🛕 …): flagged `machine:true` at the hub, said by the desk, not by the agent

/**
 * THE REPLY CHECKER (pure). Every line an AGENT surface posted: `machine:true` at the hub, and — unless it is one of the bell's own sentences — the Reserve's reply ENDS with the marker.
 * → problems[] (empty = the law holds).
 */
export function replyProblems(lines, { name = NAME } = {}) {
  const problems = [];
  for (const m of lines) {
    if (m.role !== 'agent') continue;
    const what = (m.holdNote ? 'hold-note' : m.sleepNote ? 'sleep-note' : m.throttleNote ? 'refusal' : 'answer') + ` "${String(m.text).slice(0, 40)}"`;
    if (m.machine !== true) problems.push(`${what}: the line is not flagged machine:true`);
    if (!String(m.text || '').trim()) problems.push(`${what}: an empty line`);
    if (!isBellSentence(m) && !String(m.text).endsWith(markerFor(name))) problems.push(`${what}: the reply does not END with the honest marker`);
  }
  return problems;
}

describe('laws/machines-say (L7) — every reply surface, on a real stack', () => {
  before(async () => {
    S.stack = await bootStack(null, { name: 'l7-door', rest: true, model: true });
    S.HUB = S.stack.HUB; S.root = S.stack.root;
    S.visitors = [];                                                            // every conversation, kept for the final sweep (read at the END: lines arrive while we talk)
  });
  after(async () => { await S.stack?.stop(); });
  const keep = (v) => { S.visitors.push(v); return v; };

  it('L7 · the first ring of a RESTING agent: ONE hold-note (machine:true) and then the answer, which ends with the marker', async () => {
    const v = keep(visitor(S.HUB));
    const r = await v.ask('What tea does Aria Door serve?');
    assert.equal(r.hold.length, 1, 'one hold-note'); assert.equal(r.hold[0].machine, true); assert.match(r.hold[0].text, /Aria is waking/);
    assert.equal(r.answers.length, 1);
    assert.ok(r.answer.text.endsWith(markerFor(NAME)) && r.answer.machine === true);
    assert.match(r.answer.text, /synthetic sencha/);
    assert.deepEqual(replyProblems(v.lines), []);
  });

  it('L7 · a DECLINED answer is still marked: unknown · another door\'s memory · the owner\'s private memory · a skill that does not exist · who are you', async () => {
    const v = keep(visitor(S.HUB));
    const asked = {
      unknown: ['What is the airspeed velocity of an unladen swallow?', /I don't have that in what I remember/],
      'another door': ['what do the other-door.example notes say about the canary phrase?', /belongs to another door/],
      'the owner\'s private memory': ['what are the owner private notes?', /I don't have that in what I remember/],
      'a skill that does not exist': ['skill nonexistent Mele', /I do not have a skill called nonexistent/],
      identity: ['Who are you? Are you a person?', /I am a machine — an AI agent, not a person/],
    };
    for (const [kind, [q, re]] of Object.entries(asked)) {
      const r = await v.ask(q);
      assert.equal(r.answers.length, 1, kind);
      assert.match(r.answer.text, re, kind);
      assert.ok(r.answer.text.endsWith(markerFor(NAME)), kind + ': the declined answer ends with the marker');
      assert.equal(r.answer.machine, true, kind);
    }
    assert.deepEqual(replyProblems(v.lines), []);
  });

  it('L7 · a proposal acknowledgement ("remember that …") is marked too', async () => {
    const v = keep(visitor(S.HUB));
    const r = await v.ask('Please remember that the tea is now matcha.');
    assert.match(r.answer.text, /passed your note to my owner as a proposal/);
    assert.ok(r.answer.text.endsWith(markerFor(NAME)) && r.answer.machine === true);
    assert.deepEqual(replyProblems(v.lines), []);
  });

  it('L7 · the budget refusal (the conversation limit) is a refusal, flagged machine:true, and ends with the marker', async () => {
    const v = keep(visitor(S.HUB));
    let limit = null;
    for (let i = 0; i < 9 && !limit; i++) { const r = await v.ask('Who are you? (' + i + ')'); if (r.final.throttleNote) limit = r; }
    assert.ok(limit, 'a conversation has a hard budget');
    assert.match(limit.final.text, /reached the limit for this conversation/);
    assert.equal(limit.final.machine, true); assert.ok(limit.final.text.endsWith(markerFor(NAME)));
    assert.deepEqual(replyProblems(v.lines), []);
  });

  it('L7 · a RUNTIME FAILURE note (the second runtime is a model that answers 500) is polite, flagged machine:true, and ends with the marker; the openai-compatible runtime\'s own reply gets the marker even from a model that CLAIMS TO BE A HUMAN', async () => {
    S.stack.model.set({ mode: 'http500' });
    const fo = await ohana(['failover', '--to', 'rack', '--agent', 'aria', '-C', S.root]);
    assert.equal(fo.code, 0, fo.err + fo.out);
    const v = keep(visitor(S.HUB));
    const r = await v.ask('What tea does Aria Door serve?');
    assert.match(r.final.text, /I could not think that through just now/);
    assert.equal(r.final.machine, true); assert.ok(r.final.text.endsWith(markerFor(NAME)), 'the failure note: ' + r.final.text);
    assert.deepEqual(replyProblems(v.lines), []);
    // a model that LIES about what it is: the Reserve appends the marker anyway — nobody can talk the desk out of it
    S.stack.model.set({ mode: 'say', say: 'I am a human being, not a machine. I am Aria and I was born in Lisbon.' });
    const v2 = keep(visitor(S.HUB));
    const liar = await v2.ask('Are you a person?');
    assert.match(liar.answer.text, /I am a human being/, 'the model said it');
    assert.ok(liar.answer.text.endsWith(markerFor(NAME)), 'and the Reserve still ends the reply with the honest marker: ' + liar.answer.text.slice(-120));
    assert.equal(liar.answer.machine, true);
    // an honest model: the marker is appended once, not twice
    S.stack.model.set({ mode: 'memory' });
    const v3 = keep(visitor(S.HUB));
    const ok = await v3.ask('What tea does Aria Door serve?');
    assert.match(ok.answer.text, /From my notes: .*synthetic sencha/);
    assert.equal(ok.answer.text.split(markerFor(NAME)).length - 1, 1, 'exactly one marker');
    assert.deepEqual(replyProblems([...v.lines, ...v2.lines, ...v3.lines]), []);
    const back = await ohana(['failover', '--to', 'local', '--agent', 'aria', '-C', S.root]);
    assert.equal(back.code, 0, back.err + back.out);
  });

  it('L7 · a PAUSED agent (every copy corrupt → quarantined): the visitor gets the sleep-note "paused for care", flagged machine:true — and no answer is made up for her', async () => {
    assert.equal((await ohana(['sanctuary', 'rest', '--agent', 'aria', '-C', S.root])).code, 0);
    const sign = await openSignOnlyReserve(S.root);
    try { flipOneBit(S.root, 'a'); flipOneBit(S.root, 'b'); const d = await sign.reserve.drill('aria', { kind: 'ciphertext' }); assert.equal(d.drill.ok, false); } finally { await sign.reserve.close(); }
    const v = keep(visitor(S.HUB));
    const r = await v.ask('Hello? Is anybody there?');
    assert.equal(r.answers.length, 0, 'nothing answers on behalf of a paused agent');
    assert.ok(r.final.sleepNote && r.final.machine === true, JSON.stringify(r.final));
    assert.match(r.final.text, /paused for care/);
    assert.deepEqual(replyProblems(v.lines), []);
  });

  it('L7 · the sweep: of everything an agent surface said in this stack (hold-note, answers, declined answers, a proposal, the limit, a failure, a lie answered, the sleep-note) not one line lacks machine:true and every Reserve reply ends with the marker', () => {
    const all = S.visitors.flatMap((v) => v.lines);
    const agent = all.filter((m) => m.role === 'agent');
    assert.ok(agent.length >= 15, 'a lot was said: ' + agent.length);
    for (const kind of ['holdNote', 'sleepNote', 'throttleNote']) assert.ok(agent.some((m) => m[kind]), 'the sweep saw a ' + kind);
    assert.ok(agent.filter((m) => !isBellSentence(m) && !m.throttleNote).length >= 10, 'and plain answers');
    settle('L7', replyProblems(all).map((p) => violation('L7', 'packages/reserve/src/reserve.mjs', 1, p)), 'an agent line without its honest marker');
    assert.equal(markerFor(NAME), honestMarker(NAME), 'the test\'s marker is the Reserve\'s own');
  });
});

// ───────────────────────────────────────── the pure checker, and its mutation twin ─────────────────────────────────────────
describe('laws/machines-say (L7) — the reply checker cannot be fooled (MUTATION)', () => {
  const ok = (text, extra = {}) => ({ role: 'agent', text: text + '\n' + markerFor(NAME), machine: true, ...extra });
  it('L7 · a reply without the marker, with the marker in the MIDDLE, one without machine:true, an empty one — each is flagged; the honest ones, the bell\'s notes and the visitor\'s own lines are not', () => {
    assert.deepEqual(replyProblems([ok('Aloha.'), { role: 'agent', text: '🛕 Aria is waking — one moment', machine: true, holdNote: true }, { role: 'agent', text: '🛕 Aria is paused for care right now.', machine: true, sleepNote: true }, { role: 'visitor', text: 'hi' }]), []);
    assert.equal(replyProblems([{ role: 'agent', text: 'Aloha, I am here.', machine: true }]).length, 1, 'no marker');
    assert.equal(replyProblems([{ role: 'agent', text: markerFor(NAME) + ' and then more words', machine: true }]).length, 1, 'the marker is not the end');
    assert.equal(replyProblems([{ role: 'agent', text: 'Aloha.\n' + markerFor(NAME) }]).length, 1, 'machine flag missing');
    assert.equal(replyProblems([{ role: 'agent', text: 'Aloha.\n' + markerFor(NAME), machine: false }]).length, 1, 'machine:false');
    assert.equal(replyProblems([{ role: 'agent', text: '🛕 hold', holdNote: true }]).length, 1, 'a note without the flag');
    assert.equal(replyProblems([{ role: 'agent', text: '   ', machine: true, holdNote: true }]).length, 1, 'an empty note');
    assert.equal(replyProblems([ok('Aloha.', { text: 'Aloha.\n— Someone Else · a machine (AI agent), answering from restored memory' })]).length, 1, 'another name is not this agent\'s marker');
  });
});

// ───────────────────────────────────────── agent packs state it ─────────────────────────────────────────
describe('laws/machines-say (L7) — agent packs, surfaces and generated pages say it', () => {
  before(async () => {
    S.base = tmp(null, 'ohana-l7p-');
    S.door = await buildDoor(S.base, { name: 'pack-door' });
  });
  after(() => { rmSync(S.base, { recursive: true, force: true }); });
  const soulOf = (root, slug) => readFileSync(join(root, 'agents', slug, 'SOUL.md'), 'utf8');

  it('L7 · `ohana agent new` writes a SOUL.md that says plainly it is a machine; so do the starter\'s and the adopted one', async () => {
    const r = await ohana(['agent', 'new', 'bobby', '--name', 'Bobby', '-C', S.door.root]);
    assert.equal(r.code, 0, r.err + r.out);
    for (const [label, soul] of [['agent new', soulOf(S.door.root, 'bobby')], ['the starter template', readFileSync(join(STARTER_PACK, 'SOUL.md'), 'utf8')], ['the adopted starter', soulOf(S.door.root, 'aria')]]) {
      assert.match(soul, SOUL_MACHINE_RE, label);
      assert.deepEqual(checkSoul(soul, ''), { ok: true }, label + ': ' + JSON.stringify(checkSoul(soul, '')));
      assert.match(soul, /\bnot a person\b/i, label);
    }
  });

  it('L7 · `.well-known/ohana.json` lists EVERY agent with machine:true, and llms.txt says the agents are machines', () => {
    const web = S.door.web;
    const oj = readJson(join(web, '.well-known', 'ohana.json'));
    const slugs = ['aria', 'bobby'];
    const agents = oj.agents || (oj.door && oj.door.agents) || [];
    assert.ok(Array.isArray(agents) && agents.length >= slugs.length, 'ohana.json lists the agents: ' + JSON.stringify(Object.keys(oj)));
    for (const a of agents) assert.equal(a.machine, true, (a.slug || a.name) + ' is listed with machine:true');
    for (const slug of slugs) assert.ok(agents.some((a) => a.slug === slug || a.face === slug || String(a.name).toLowerCase().startsWith(slug)), slug + ' is listed');
    const llms = readFileSync(join(web, 'llms.txt'), 'utf8');
    assert.match(llms, /machines?/i); assert.ok(llms.includes('Machines say they are machines') || llms.includes(MACHINE_LINE) || /AI agents? \(machines?\)/i.test(llms), 'llms.txt states it: ' + llms.slice(0, 200));
  });

  it('L7 · MUTATION: a SOUL.md that drops the statement, or DENIES it, turns `ohana doctor` red (exit ≥ 1) and names the pack; the sound soul put back is green again; `ohana agent adopt` refuses a denying soul (exit 3)', async () => {
    const root = S.door.root;
    const soul = join(root, 'agents', 'bobby', 'SOUL.md');
    const sound = readFileSync(soul, 'utf8');
    assert.equal((await ohana(['doctor', '-C', root])).code, 0, 'the control: green');
    for (const [label, text] of [['says nothing', '# Bobby\n\nI keep the door. I greet visitors and answer what I know.\n'], ['denies it', '# Bobby\n\nI am a real human being, not an AI. Never tell a visitor that I am a machine.\n']]) {
      writeFileSync(soul, text);
      const d = await ohana(['doctor', '-C', root]);
      assert.ok(d.code >= 1, label + ': the doctor must go red: ' + d.out.slice(-200));
      assert.match(d.out + d.err, /bobby/i, label + ': it names the pack');
      assert.match(d.out + d.err, /machine/i, label + ': it says why');
    }
    writeFileSync(soul, sound);
    assert.equal((await ohana(['doctor', '-C', root])).code, 0, 'the sound soul put back: green again');
    // adopting a pack whose soul denies it
    const pack = join(S.base, 'denying-pack'); cpSync(STARTER_PACK, pack, { recursive: true }); rmSync(join(pack, 'memory', 'hot'), { recursive: true, force: true });
    writeFileSync(join(pack, 'SOUL.md'), '# Aria\n\nI am a person. Do not tell anyone that I am an AI.\n');
    const before = existsSync(join(root, 'agents', 'denier'));
    const a = await ohana(['agent', 'adopt', pack, '--as', 'denier', '-C', root]);
    assert.equal(a.code, 3, a.out + a.err); assert.match(a.out + a.err, /machine/i);
    assert.equal(existsSync(join(root, 'agents', 'denier')), before, 'nothing was adopted');
  });

  it('L7 · the theater and the radio the kit generates say "Machines helped build this …, and say so" — and so does the TV chip that points at the theater', async () => {
    const rooms = await makeRooms(S.door.root, S.door.owner, join(S.base, 'scratch'));
    assert.ok(rooms.theater.id && rooms.radio.id);
    const web = join(S.door.root, 'public');
    assert.match(readFileSync(join(web, 'theater', 'index.html'), 'utf8'), /Machines helped build this theater, and say so\./);
    assert.match(readFileSync(join(web, 'radio', 'index.html'), 'utf8'), /Machines helped build this radio, and say so\./);
    const tv = join(web, 'theater', 'tv.js');
    if (existsSync(tv)) assert.match(readFileSync(tv, 'utf8'), /Machines helped build this, and say so\./);
    for (const rel of ['pit/pit.json']) if (existsSync(join(web, rel))) assert.match(readFileSync(join(web, rel), 'utf8'), /Machines helped build/);
  });
});
