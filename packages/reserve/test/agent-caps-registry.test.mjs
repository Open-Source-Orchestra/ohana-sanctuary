// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// RES-5b — found by the law test tests/laws/session-is-not-identity (L24), fixed here by the integration lead. The agent-wide caps (RES-5) live in the registry, which is the OWNER'S FILE and — until a command-line
// knob exists — the only place an owner can set them. `validateRegistry` never looked inside `policy.wake.agent_caps`, and `agentCaps(pol)` returned whatever was stored: a hand-edited `max_turns: "abc"` switched
// that cap OFF (125 rotating visitors, 125 answers), a half-written block left the keys it did not name undefined (a comparison with `undefined` is never true: also off), and `false`, a string or a null hour made every
// ask() throw a bare TypeError. A block that is not a block is a refusal now, naming the field and never its value; a half-written one is completed from the defaults.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { validateRegistry, emptyRegistry } from '../src/registry.mjs';
import { agentCaps, agentCapsAreValid, DEFAULT_AGENT_CAPS, normalizePolicy } from '../src/policy.mjs';

const OWNER = 'A'.repeat(43);
const entry = (caps) => {
  const policy = JSON.parse(JSON.stringify(normalizePolicy({})));
  if (caps === undefined) delete policy.wake.agent_caps; else policy.wake.agent_caps = caps;
  return { slug: 'aria', name: 'N', emoji: '', role: '', agent_ref: 'A'.repeat(22), state: 'active', state_since: '2026-11-28T04:00:00Z', faces: [], doors: [], lineage: ['aria'], head: null, storage: [],
    runtime: { adapter: 'local', handle: null }, last_restore_verified_at: null, policy, counter: 0 };
};
const registryWith = (caps) => { const r = emptyRegistry(OWNER); r.agents.aria = entry(caps); return r; };

describe('RES-5b · a stored agent_caps block is read through the normaliser that wrote it', () => {
  test('a valid block, a partial block and no block (an entry from before RES-5) are all accepted', () => {
    for (const caps of [undefined, { hour: { max_turns: 5 } }, { day: { max_cost_cents: 0 } }, { hour: { max_turns: 1, max_ms: 1000, max_cost_cents: 1 }, day: { max_turns: 2, max_ms: 2000, max_cost_cents: 2 } }, JSON.parse(JSON.stringify(DEFAULT_AGENT_CAPS))]) {
      assert.doesNotThrow(() => validateRegistry(JSON.parse(JSON.stringify(registryWith(caps)))), JSON.stringify(caps));
    }
  });

  test('a block that is not a block is a refusal when the registry is READ — naming the field and never the value', () => {
    const junk = [
      { hour: { max_turns: 'abc' } }, { hour: { max_turns: -1 } }, { hour: { max_turns: 1.5 } }, { hour: { max_turns: null } }, { hour: { max_ms: Infinity } }, { hour: { max_turns: 1e12 } },
      { hour: null }, { day: 'unlimited' }, { hour: [] }, 'unlimited', false, true, 0, null, [], { hour: { max_turns: 1, banana: 1 } }, { week: { max_turns: 1 } },
    ];
    for (const caps of junk) {
      let err = null;
      try { validateRegistry(JSON.parse(JSON.stringify(registryWith(caps)))); } catch (e) { err = e; }
      assert.ok(err, 'refused: ' + JSON.stringify(caps));
      assert.equal(err.code, 'bad_registry', JSON.stringify(caps));
      assert.match(err.message, /aria\.policy\.wake\.agent_caps/, 'it names the field');
      assert.ok(!/abc|unlimited|banana/.test(err.message), 'and never the value');
    }
  });

  test('a half-written block is completed from the defaults, not left with holes (an undefined cap is never exceeded)', () => {
    const c = agentCaps({ agent_caps: { hour: { max_turns: 5 } } });
    assert.equal(c.hour.max_turns, 5);
    assert.equal(c.hour.max_ms, DEFAULT_AGENT_CAPS.hour.max_ms);
    assert.equal(c.hour.max_cost_cents, DEFAULT_AGENT_CAPS.hour.max_cost_cents);
    assert.deepEqual(c.day, DEFAULT_AGENT_CAPS.day);
    for (const w of ['hour', 'day']) for (const k of ['max_turns', 'max_ms', 'max_cost_cents']) assert.ok(Number.isInteger(c[w][k]) && c[w][k] >= 0, `${w}.${k} is a whole number`);
  });

  test('no block at all means the DEFAULTS — never "no cap" — and a junk block read at use time throws a ReserveError, not a bare TypeError', () => {
    assert.deepEqual(agentCaps({}), DEFAULT_AGENT_CAPS);
    assert.deepEqual(agentCaps(undefined), DEFAULT_AGENT_CAPS);
    for (const caps of [{ hour: null }, 'abc', false, { hour: { max_turns: 'abc' } }]) {
      let err = null;
      try { agentCaps({ agent_caps: caps }); } catch (e) { err = e; }
      assert.ok(err && err.code === 'bad_policy', 'a ReserveError: ' + JSON.stringify(caps) + ' → ' + (err && (err.code || err.name)));
    }
  });

  test('agentCapsAreValid agrees with the normaliser on every shape above', () => {
    assert.equal(agentCapsAreValid({ hour: { max_turns: 5 } }), true);
    assert.equal(agentCapsAreValid(JSON.parse(JSON.stringify(DEFAULT_AGENT_CAPS))), true);
    for (const caps of [{ hour: { max_turns: 'abc' } }, false, 'x', null, [], { hour: null }]) assert.equal(agentCapsAreValid(caps), false, JSON.stringify(caps));
  });
});
