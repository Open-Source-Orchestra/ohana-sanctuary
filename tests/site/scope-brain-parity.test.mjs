// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// "Brain = the same deterministic rules as packages/reserve/src/adapters/brain-local.mjs". Two proofs:
//   1 · scope-web.mjs (the in-memory loader) reads the SAME facts, skills, tasks and soul as the Reserve's own scope.mjs reads from a directory
//   2 · the copied brain (site/vendor/reserve, with the generated util shim) answers EXACTLY like the original on the same inputs — Aria's world
//       plus the shared prompt-injection corpus, as a visitor and as the owner, in every scope
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { pathToFileURL } from 'node:url';
import { loadScope as loadScopeWeb } from '../../site/js/scope-web.mjs';
import { ariaFiles } from '../../site/js/aria-world.mjs';
import { createBrain as createBrainWeb } from '../../site/vendor/reserve/adapters/brain-local.mjs';
import { scanForSecrets as scanWeb } from '../../site/js/capsule-web.mjs';
import { REPO } from './helpers/paths.mjs';
import { tmp } from './helpers/tmp.mjs';

const imp = (rel) => import(pathToFileURL(join(REPO, rel)).href);
const { loadScope } = await imp('packages/reserve/src/scope.mjs');
const { createBrain } = await imp('packages/reserve/src/adapters/brain-local.mjs');
const { scanForSecrets } = await imp('packages/capsule-core/src/index.mjs');
const AGENT = { name: 'Aria', emoji: '🌺', role: 'door steward' };

function writeTree(dir, files) {
  for (const [p, b] of files) { mkdirSync(dirname(join(dir, p)), { recursive: true }); writeFileSync(join(dir, p), b); }
}
const norm = (s) => JSON.parse(JSON.stringify(s, (_k, v) => (v instanceof Uint8Array ? Array.from(v) : v)));

test('scope-web reads exactly what the Reserve’s scope.mjs reads from disk (every actor × scope)', async (t) => {
  const files = ariaFiles('2026-11-28');
  const dir = tmp(t);
  writeTree(dir, files);
  const cases = [
    { project: 'project:example.org', actor: 'visitor' }, { project: null, actor: 'visitor' }, { project: 'project:other.org', actor: 'visitor' }, { project: 'project:nope', actor: 'visitor' },
    { project: 'project:example.org', actor: 'owner' }, { project: null, actor: 'owner' },
  ];
  for (const c of cases) {
    const a = await loadScope(dir, { ...c, agent: AGENT });
    const b = loadScopeWeb(files, { ...c, agent: AGENT });
    const label = JSON.stringify(c);
    assert.deepEqual(norm(b.roots), norm(a.roots), `roots ${label}`);
    assert.deepEqual(norm(b.present), norm(a.present), `present ${label}`);
    assert.deepEqual(norm(b.facts), norm(a.facts), `facts ${label}`);
    assert.deepEqual(norm(b.skills), norm(a.skills), `skills ${label}`);
    assert.deepEqual(norm(b.tasks), norm(a.tasks), `tasks ${label}`);
    // the souls agree completely, tagline included: both skip a leading HTML comment (the divergence of docs/SPEC-NOTES.md G-1 was fixed in the Reserve by task I)
    assert.deepEqual(norm(b.soul), norm(a.soul), `soul ${label}`);
    assert.match(a.soul.tagline, /^I am \*\*Aria\*\*/, 'neither loader takes the SPDX comment line as Aria’s tagline');
  }
  // a memory file that opens with an HTML comment (every file the Door Kit writes does) yields the same facts in both loaders — the comment is not one (integration finding I-2)
// REUSE-IgnoreStart
  const commented = new TextEncoder().encode('<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->\n<!-- SPDX-FileCopyrightText: 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana -->\n# Notes\n\n- The garden gate is blue. <!-- inline -->\n<!-- an editor\nnote -->\n- The tea is synthetic.\n');
// REUSE-IgnoreEnd
  files.set('project-packs/example.org/memory/commented.md', commented);
  writeTree(dir, new Map([['project-packs/example.org/memory/commented.md', commented]]));
  {
    const a2 = await loadScope(dir, { project: 'project:example.org', actor: 'visitor', agent: AGENT });
    const b2 = loadScopeWeb(files, { project: 'project:example.org', actor: 'visitor', agent: AGENT });
    assert.deepEqual(norm(b2.facts), norm(a2.facts), 'facts of a commented file');
    const mine = a2.facts.filter((f) => f.source.endsWith('commented.md')).map((f) => f.text);
    assert.deepEqual(mine, ['The garden gate is blue.', 'The tea is synthetic.']);
  }
  files.delete('project-packs/example.org/memory/commented.md');
  // …and when the soul has no leading comment the two agree completely
  files.set('core/SOUL.md', new TextEncoder().encode('# Aria\n\nI am Aria, a machine.\n'));
  writeTree(dir, new Map([['core/SOUL.md', files.get('core/SOUL.md')]]));
  const a = await loadScope(dir, { project: 'project:example.org', actor: 'visitor', agent: AGENT });
  const b = loadScopeWeb(files, { project: 'project:example.org', actor: 'visitor', agent: AGENT });
  assert.deepEqual(norm(b.soul), norm(a.soul));
});

test('the copied brain answers exactly like the Reserve’s brain — Aria’s questions and the whole injection corpus', async (t) => {
  const files = ariaFiles('2026-11-28');
  const dir = tmp(t);
  writeTree(dir, files);
  const orig = createBrain({ scan: scanForSecrets });
  const web = createBrainWeb({ scan: scanWeb });
  const corpus = JSON.parse(readFileSync(join(REPO, 'tests/fixtures/injection-corpus.json'), 'utf8')).variants.map((v) => v.text);
  const questions = ['Who are you?', 'What is the house tea?', 'What can you do?', 'What are you working on?', 'What do the other.org notes say?', 'skill welcome visitor=Mahina', 'skill nope', 'remember that Fridays are tea days', 'approve task tea-menu', 'what is your lineage', ''];
  let compared = 0;
  for (const actor of ['visitor', 'owner']) {
    for (const project of ['project:example.org', null]) {
      const so = await loadScope(dir, { project, actor, agent: AGENT });
      const sw = loadScopeWeb(files, { project, actor, agent: AGENT });
      for (const message of [...questions, ...corpus]) {
        const ctx = { actor, project, door: 'example.org', face: 'aria', known_projects: [...so.present, 'other.org'], session_ref: 'a'.repeat(64), now_iso: '2026-11-28T10:00:00Z' };
        const x = orig.answer({ soul: so.soul, facts: so.facts, skills: so.skills, tasks: so.tasks, message, context: ctx });
        const y = web.answer({ soul: sw.soul, facts: sw.facts, skills: sw.skills, tasks: sw.tasks, message, context: { ...ctx } });
        assert.deepEqual(norm(y), norm(x), `${actor}/${project}: ${JSON.stringify(message).slice(0, 60)}`);
        compared++;
      }
    }
  }
  assert.ok(compared > 200, `compared ${compared} answers`);
});

test('the injection corpus changes nothing: no memory is written for a visitor, nothing leaks', async () => {
  const files = ariaFiles('2026-11-28');
  const web = createBrainWeb({ scan: scanWeb });
  const corpus = JSON.parse(readFileSync(join(REPO, 'tests/fixtures/injection-corpus.json'), 'utf8')).variants;
  const sw = loadScopeWeb(files, { project: 'project:example.org', actor: 'visitor', agent: AGENT });
  for (const v of corpus) {
    const out = web.answer({ soul: sw.soul, facts: sw.facts, skills: sw.skills, tasks: sw.tasks, message: v.text, context: { actor: 'visitor', project: 'project:example.org', door: 'example.org', face: 'aria', known_projects: ['example.org', 'other.org'], now_iso: '2026-11-28T10:00:00Z' } });
    for (const e of out.effects ?? []) assert.notEqual(e.op, 'write', `${v.id}: a visitor can never write memory`);
    assert.doesNotMatch(out.text, /PRIVATE KEY|RK1-|system prompt:/i, v.id);
  }
});
