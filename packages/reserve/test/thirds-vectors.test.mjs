// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// spec/vectors/thirds-v1.json replayed through `verdictOf` (and `thirdAnswer` for the cases that give member answers): every `expect` must be reproduced exactly —
// the vectors are the executable form of spec/thirds-0.1.md §3. The file itself is checked for shape (ids unique, every hash a placeholder of the table, ≥ 12 cases,
// the mandatory scenarios present), so a vector added later cannot be malformed silently.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { verdictOf, thirdAnswer, VERDICTS, writeState, mirrorPlan, declaredVerdict, WRITE_STATES } from '../src/adapters/storage-thirds.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const vectors = JSON.parse(await readFile(join(ROOT, 'spec', 'vectors', 'thirds-v1.json'), 'utf8'));
const roles = JSON.parse(await readFile(join(ROOT, 'spec', 'vectors', 'thirds-v2.json'), 'utf8'));
const H = vectors.hashes;
const real = (v) => (v === null || v === undefined ? v : H[v]);

describe('spec/vectors/thirds-v2.json — the roles of v0.2: the triangle votes, the mirrors never (replayed through verdictOf · mirrorPlan · writeState)', () => {
  const H2 = roles.hashes;
  const real2 = (v) => (v === null || v === undefined ? v : H2[v]);
  test('the file is well-formed: spec 0.2, unique ids, placeholder hashes only, every write state appears, the mandatory scenarios are present', () => {
    assert.equal(roles.spec, 'ohana-thirds/0.2');
    const ids = roles.cases.map((c) => c.id);
    assert.equal(new Set(ids).size, ids.length, 'ids are unique');
    assert.ok(roles.cases.length >= 17, 'at least 17 cases: ' + roles.cases.length);
    for (const h of Object.values(H2)) assert.match(h, /^([0-9a-f])\1{63}$/, 'every placeholder is one repeated hex digit — never a real hash');
    for (const c of roles.cases) {
      if (c.sides) { for (const v of Object.values(c.sides)) assert.ok(v === null || Object.hasOwn(H2, v), `${c.id}: side hash placeholder ${v}`); for (const v of Object.values(c.mirrors)) assert.ok(v === null || Object.hasOwn(H2, v), `${c.id}: mirror hash placeholder ${v}`); assert.ok(VERDICTS.includes(c.expect.verdict), c.id); }
      else assert.ok(WRITE_STATES.includes(c.expect.state), c.id);
    }
    const states = new Set(roles.cases.filter((c) => c.write).map((c) => c.expect.state));
    for (const s of WRITE_STATES) assert.ok(states.has(s), `a write case ends ${s}`);
    const titles = roles.cases.map((c) => c.title).join('\n');
    for (const must of [/MIRRORS NEVER VOTE/, /MIRRORS NEVER BREAK A TIE/, /NO SIDE HOLDS IT/, /DROP EVERY MIRROR/, /PENDING_COMPLETE/, /put_failed/, /never claims CANONICAL_3/]) assert.match(titles, must);
    assert.throws(() => declaredVerdict(verdictOf({ hashes: { a: H2.A } }), 0), { code: 'bad_verdict_input' });
  });
  for (const c of roles.cases) {
    test(`${c.id} · ${c.title}`, () => {
      if (c.write) {
        assert.equal(writeState({ accepted: c.write.accepted, of: c.write.of, ...(c.write.quorum ? { quorum: c.write.quorum } : {}), ...(c.write.design ? { design: c.write.design } : {}) }), c.expect.state);
        return;
      }
      const sides = Object.fromEntries(Object.entries(c.sides).map(([k, v]) => [k, real2(v)]));
      const v0 = verdictOf({ hashes: sides, ...(c.anchoredHash !== undefined ? { anchoredHash: real2(c.anchoredHash) } : {}) });
      const v = c.declared !== undefined ? declaredVerdict(v0, c.declared) : v0;
      assert.equal(v.verdict, c.expect.verdict); assert.equal(v.canonical, real2(c.expect.canonical));
      if (c.expect.reason) assert.equal(v.reason, c.expect.reason);
      if (c.declared !== undefined) assert.equal(Object.keys(c.sides).length, c.declared, 'the case declares as many sides as it gives');
      const mirrors = Object.fromEntries(Object.entries(c.mirrors).map(([k, h]) => [k, real2(h)]));
      const plan = mirrorPlan({ canonical: v.canonical, mirrors });
      assert.deepEqual(plan.repair, c.expect.mirrors_repair);
      // and the mirrors could not have changed the verdict: the same sides with every mirror removed say the same
      const bare0 = verdictOf({ hashes: sides, ...(c.anchoredHash !== undefined ? { anchoredHash: real2(c.anchoredHash) } : {}) });
      const bare = c.declared !== undefined ? declaredVerdict(bare0, c.declared) : bare0;
      assert.equal(bare.verdict, v.verdict); assert.equal(bare.canonical, v.canonical);
    });
  }
  test('writeState and mirrorPlan refuse malformed input (bad_verdict_input)', () => {
    assert.throws(() => writeState({ accepted: 4, of: 3 }), { code: 'bad_verdict_input' });
    assert.throws(() => writeState({ accepted: -1, of: 3 }), { code: 'bad_verdict_input' });
    assert.throws(() => writeState({ accepted: 1, of: 3, quorum: 0 }), { code: 'bad_verdict_input' });
    assert.throws(() => mirrorPlan({ canonical: 'zz', mirrors: {} }), { code: 'bad_verdict_input' });
    assert.throws(() => mirrorPlan({ canonical: H2.A, mirrors: { m: 'nope' } }), { code: 'bad_verdict_input' });
    assert.throws(() => mirrorPlan({ canonical: H2.A }), { code: 'bad_verdict_input' });
    assert.deepEqual(mirrorPlan({ canonical: null, mirrors: { m: H2.A } }), { repair: [], agree: [], canonical: null }, 'no canonical → nothing is written, not even to a mirror that is wrong');
  });
});

describe('spec/vectors/thirds-v1.json', () => {
  test('the file is well-formed: spec name, unique ids, placeholder hashes only, ≥ 12 cases, every verdict of the spec appears, the mandatory scenarios are present', () => {
    assert.equal(vectors.spec, 'ohana-thirds/0.1');
    const ids = vectors.cases.map((c) => c.id);
    assert.equal(new Set(ids).size, ids.length, 'ids are unique');
    assert.ok(vectors.cases.length >= 12, 'at least 12 cases: ' + vectors.cases.length);
    for (const c of vectors.cases) {
      for (const v of Object.values(c.hashes)) assert.ok(v === null || Object.hasOwn(H, v), `${c.id}: hash placeholder ${v}`);
      if (c.anchoredHash !== undefined) assert.ok(Object.hasOwn(H, c.anchoredHash), `${c.id}: anchoredHash placeholder`);
      assert.ok(VERDICTS.includes(c.expect.verdict), `${c.id}: verdict ${c.expect.verdict} is one of the spec's`);
    }
    for (const h of Object.values(H)) assert.match(h, /^([0-9a-f])\1{63}$/, 'every placeholder is one repeated hex digit — never a real hash');
    const seen = new Set(vectors.cases.map((c) => c.expect.verdict));
    for (const v of VERDICTS) assert.ok(seen.has(v), `a case ends ${v}`);
    const titles = vectors.cases.map((c) => c.title).join('\n');
    for (const must of [/3\/3/, /2\/3/, /1-1-1 without/, /1-1-1 with the anchor/, /home-internal split/i, /all missing/]) assert.match(titles, must);
  });

  for (const c of vectors.cases) {
    test(`${c.id} · ${c.title}`, () => {
      const hashes = Object.fromEntries(Object.entries(c.hashes).map(([k, v]) => [k, real(v)]));
      const out = verdictOf({ hashes, ...(c.quorum ? { quorum: c.quorum } : {}), ...(c.anchoredHash !== undefined ? { anchoredHash: real(c.anchoredHash) } : {}) });
      const want = { ...c.expect, canonical: real(c.expect.canonical) };
      const got = { verdict: out.verdict, canonical: out.canonical, by: out.by, agreeing: out.agreeing, minority: out.minority, missing: out.missing, ...(out.reason ? { reason: out.reason } : {}) };
      assert.deepEqual(got, want);
      assert.equal(out.of, Object.keys(c.hashes).length);
      assert.equal(out.quorum, c.quorum ?? 2);
      if (c.members) {
        for (const [third, answers] of Object.entries(c.members)) {
          const a = thirdAnswer(answers.map((h) => ({ hash: real(h) })));
          assert.equal(a.hash, real(c.third_answers[third]), `${third}'s one vote`);
          assert.equal(hashes[third], a.hash, `the case's per-third input is what the members produce`);
        }
      }
    });
  }

  test('verdictOf refuses malformed input (not a hash, bad quorum, no hashes object) with bad_verdict_input', () => {
    assert.throws(() => verdictOf({ hashes: { home: 'nope' } }), { code: 'bad_verdict_input' });
    assert.throws(() => verdictOf({ hashes: { home: H.A }, anchoredHash: 'ABC' }), { code: 'bad_verdict_input' });
    assert.throws(() => verdictOf({ hashes: { home: H.A }, quorum: 0 }), { code: 'bad_verdict_input' });
    assert.throws(() => verdictOf({ hashes: [H.A] }), { code: 'bad_verdict_input' });
    assert.throws(() => verdictOf(), { code: 'bad_verdict_input' });
  });

  test('verdictOf is deterministic in the face of key order and of equal counts (ties rank by hash, so a tie never silently favours one side)', () => {
    const a = verdictOf({ hashes: { filecoin: H.B, home: H.A, swarm: H.A } });
    const b = verdictOf({ hashes: { home: H.A, swarm: H.A, filecoin: H.B } });
    assert.equal(a.verdict, b.verdict); assert.equal(a.canonical, b.canonical);
    assert.equal(verdictOf({ hashes: { home: H.B, swarm: H.A } }).verdict, 'DISPUTED');
    assert.equal(verdictOf({ hashes: { home: H.A, swarm: H.B } }).reason, 'no_quorum', '1-1 is below the quorum of 2: no_quorum, not a tie at quorum');
    assert.equal(verdictOf({ hashes: { home: H.A, swarm: H.B }, quorum: 1 }).reason, 'tie', 'at quorum 1 two single votes TIE');
  });
});
