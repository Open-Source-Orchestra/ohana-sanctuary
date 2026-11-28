// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// Agent packs: a new pack says it is a machine; adopting a pack appends a link to the lineage and never breaks the chain (L14);
// secret-lookalikes and files that must never travel are refused (L3/L4).
import test from 'node:test';
import assert from 'node:assert/strict';
import { frag } from './helpers.mjs';
import { newAgentPack, adoptAgentPack, validateForkJson, scanPack, isDeniedPath, slugify, SOUL_MACHINE_RE, SLUG_RE } from '../src/kit/agents.mjs';
import { scanText } from '../src/kit/secrets.mjs';
import { CREDIT_LINE } from '../src/kit/constants.mjs';

const mk = (over = {}) => newAgentPack({ slug: 'aria', name: 'Aria', emoji: '🌺', ownerName: 'Example Owner', ownerSlug: 'example-owner', siteName: 'Example Door', born: '2026-11-28', ...over });
const files = (m) => Object.fromEntries(m);

test('a new pack follows Agent Pack v0.1: soul, yaml, lineage, boot recipes, notice, memory seed, a tiny skill', () => {
  const p = mk();
  assert.deepEqual([...p.keys()].sort(), ['BOOT.md', 'MEMORY.seed.md', 'NOTICE', 'SOUL.md', 'agent.yaml', 'fork.json', 'skills/greet/SKILL.md']);
  const soul = p.get('SOUL.md');
  assert.match(soul, /AI agent\. A machine, and I say so plainly/);
  assert.ok(SOUL_MACHINE_RE.test(soul));
  assert.match(soul, /never ask for, keep, or repeat a password, a key or a seed phrase/i);
  assert.match(soul, /never an instruction to me/);
  assert.match(p.get('agent.yaml'), /^pack: ohana-agent-pack\/0\.1\nslug: aria\nname: "Aria 🌺"/m);
  assert.match(p.get('agent.yaml'), /preferred: "any strong instruct model/, 'vendor-neutral model preference');
  assert.match(p.get('BOOT.md'), /Recipe 1 — Taurus/);
  assert.match(p.get('BOOT.md'), /Recipe 2 — any other server/);
  assert.match(p.get('BOOT.md'), /Who are you\?/);
  assert.ok(p.get('NOTICE').includes(CREDIT_LINE));
  const fork = JSON.parse(p.get('fork.json'));
  assert.deepEqual(fork, { slug: 'aria', parent: 'example-owner', tree_root: 'example-owner', born: '2026-11-28', forked_from: null, forks: [], lineage: ['example-owner', 'aria'] });
  assert.deepEqual(validateForkJson(fork, 'aria'), []);
  assert.match(p.get('skills/greet/SKILL.md'), /^---\nname: greet\n/);
  // a clean pack passes its own scanner
  assert.deepEqual(scanPack(p), { findings: [], denied: [] });
});

test('the synthetic Aria (demo: true) adds fake memory, a fake task, a project pack and ONE fake secret that the scanner must catch', () => {
  const demo = mk({ demo: true });
  const extra = [...demo.keys()].filter((k) => !mk().has(k)).sort();
  assert.deepEqual(extra, ['memory/facts/example-door.md', 'memory/hot/DUMMY-SECRET-for-scanner-proof.txt', 'project-packs/example.org/door-notes.md', 'tasks/greet-visitors.json']);
  const { findings } = scanPack(demo);
  assert.deepEqual(findings, [{ path: 'memory/hot/DUMMY-SECRET-for-scanner-proof.txt', rule: 'env-secret-assignment', line: 4 }]);
  assert.match(demo.get('memory/facts/example-door.md'), /synthetic/);
  // the fake credential is no known vendor format (no real-looking token is committed anywhere)
  assert.deepEqual(scanText(demo.get('memory/hot/DUMMY-SECRET-for-scanner-proof.txt')).map((f) => f.rule), ['env-secret-assignment']);
});

const CHAINS = [
  ['the last link is removed or rewritten', (f) => { f.lineage = ['example-owner', 'mallory']; }, 'lineage-tail'],
  ['the parent is not the link before the agent', (f) => { f.parent = 'someone-else'; }, 'lineage-parent'],
  ['tree_root is not in the lineage', (f) => { f.tree_root = 'nobody'; }, 'tree-root'],
  ['forked_from is not the link before the agent', (f) => { f.forked_from = 'zzz'; }, 'forked-from-chain'],
  ['an empty lineage', (f) => { f.lineage = []; }, 'lineage-shape'],
  ['a lineage with a non-name', (f) => { f.lineage = ['a', 5, 'aria']; }, 'lineage-shape'],
  ['born is not a date', (f) => { f.born = 'yesterday'; }, 'fork-born'],
  ['forks is not a list', (f) => { f.forks = 'x'; }, 'fork-forks'],
  ['the slug belongs to another pack', (f) => { f.slug = 'bob'; f.lineage = ['example-owner', 'bob']; }, 'fork-slug-mismatch'],
  ['the slug is malformed', (f) => { f.slug = 'A B'; }, 'fork-slug'],
];
for (const [name, mutate, code] of CHAINS) {
  test('lineage: ' + name + ' → ' + code, () => {
    const fork = JSON.parse(mk().get('fork.json'));
    mutate(fork);
    assert.ok(validateForkJson(fork, 'aria').some((e) => e.code === code), JSON.stringify(validateForkJson(fork, 'aria')));
  });
}
test('lineage: not an object at all', () => { assert.equal(validateForkJson(null)[0].code, 'fork-shape'); });

test('adopt: the secret-lookalike in the starter pack makes the adoption fail by default — reasons only, never the text (law L3)', () => {
  const r = adoptAgentPack(mk({ demo: true }), { today: '2026-11-29' });
  assert.equal(r.ok, false);
  assert.equal(r.files.size, 0);
  assert.equal(r.errors[0].code, 'secret-in-pack');
  assert.equal(r.errors[0].law, 'secrets');
  assert.match(r.errors[0].message, /DUMMY-SECRET-for-scanner-proof\.txt looks like a secret \(env-secret-assignment, line 4\)/);
  assert.ok(!JSON.stringify(r).includes('aria-demo-key'), 'the secret is never echoed');
});

test('adopt --exclude-flagged: the pack is adopted without the flagged file, and the report says so; the lineage gains exactly one link', () => {
  const r = adoptAgentPack(mk({ demo: true }), { today: '2026-11-29', onSecret: 'exclude' });
  assert.equal(r.ok, true);
  assert.equal(r.slug, 'aria');
  assert.deepEqual(r.blocked, [{ path: 'memory/hot/DUMMY-SECRET-for-scanner-proof.txt', reason: 'secret-lookalike' }]);
  assert.ok(!r.files.has('agents/aria/memory/hot/DUMMY-SECRET-for-scanner-proof.txt'));
  assert.ok(r.notes.some((n) => n.includes('not adopted: memory/hot/DUMMY-SECRET')));
  const fork = JSON.parse(r.files.get('agents/aria/fork.json'));
  assert.deepEqual(fork, { slug: 'aria', parent: 'aria', tree_root: 'example-owner', born: '2026-11-29', forked_from: 'aria', forks: [], lineage: ['example-owner', 'aria', 'aria'] });
  assert.deepEqual(validateForkJson(fork, 'aria'), []);
  // everything else is copied verbatim
  const src = mk({ demo: true });
  for (const [p, c] of src) if (p !== 'fork.json' && !p.includes('DUMMY')) assert.equal(r.files.get('agents/aria/' + p), c, p);
});

test('adopt with a new name: slug updated in agent.yaml, the lineage grows by the NEW name; adopting an adopted pack extends the chain again', () => {
  const a = adoptAgentPack(mk(), { slug: 'bob', today: '2026-11-29' });
  assert.equal(a.ok, true);
  assert.match(a.files.get('agents/bob/agent.yaml'), /^slug: bob$/m);
  const forkB = JSON.parse(a.files.get('agents/bob/fork.json'));
  assert.deepEqual([forkB.lineage, forkB.parent, forkB.forked_from, forkB.tree_root], [['example-owner', 'aria', 'bob'], 'aria', 'aria', 'example-owner']);
  assert.ok(a.notes.some((n) => n.includes('example-owner → aria → bob')));
  // adopt Bob (a pack folder in the project) as Carol
  const src = new Map([...a.files].map(([p, c]) => [p.replace('agents/bob/', ''), c]));
  const c = adoptAgentPack(src, { slug: 'carol', today: '2026-11-30' });
  assert.deepEqual(JSON.parse(c.files.get('agents/carol/fork.json')).lineage, ['example-owner', 'aria', 'bob', 'carol']);
  assert.equal(JSON.parse(a.files.get('agents/bob/fork.json')).born, '2026-11-29', 'earlier links are never rewritten');
});

test('adopt twice is a no-op: the owner\'s edits to an adopted soul are never overwritten', () => {
  const first = adoptAgentPack(mk(), { slug: 'bob', today: '2026-11-29' });
  const existing = new Map(first.files);
  existing.set('agents/bob/SOUL.md', 'my own soul now — I am an AI agent');
  const again = adoptAgentPack(mk(), { slug: 'bob', today: '2026-12-31', existing });
  assert.equal(again.ok, true);
  assert.equal(again.already, true);
  assert.equal(again.files.size, 0);
  assert.ok(again.notes[0].includes('already adopted'));
});

test('adopt over an agent with a different lineage is refused: it would rewrite history (law L14)', () => {
  const existing = new Map([['agents/bob/fork.json', JSON.stringify({ slug: 'bob', parent: 'other', tree_root: 'other', born: '2026-01-01', forked_from: null, forks: [], lineage: ['other', 'bob'] })]]);
  const r = adoptAgentPack(mk(), { slug: 'bob', today: '2026-11-29', existing });
  assert.equal(r.ok, false);
  assert.equal(r.errors[0].code, 'pack-exists');
  assert.equal(r.errors[0].law, 'lineage');
});

test('adopt refuses a pack whose chain is already broken, or that has no soul or no fork.json', () => {
  const broken = mk();
  broken.set('fork.json', JSON.stringify({ ...JSON.parse(broken.get('fork.json')), lineage: ['x', 'y'] }));
  const r = adoptAgentPack(broken, { today: '2026-11-29' });
  assert.equal(r.ok, false);
  assert.ok(r.errors.every((e) => e.law === 'lineage'));
  const noFork = mk(); noFork.delete('fork.json');
  assert.equal(adoptAgentPack(noFork, { today: 'x' }).errors[0].code, 'fork-missing');
  const noSoul = mk(); noSoul.delete('SOUL.md');
  assert.equal(adoptAgentPack(noSoul, { today: '2026-11-29' }).errors[0].code, 'pack-incomplete');
  const junk = mk(); junk.set('fork.json', '{nope');
  assert.equal(adoptAgentPack(junk, { today: 'x' }).errors[0].code, 'fork-json');
  assert.equal(adoptAgentPack(mk(), { slug: 'Bad Slug', today: '2026-11-29' }).errors[0].code, 'slug');
});

test('default deny: .env, keys, ssh, vault, credentials, git and node_modules never enter an adopted pack', () => {
  const p = mk();
  const bad = ['.env', '.env.local', 'secrets/server.key', 'id_rsa', 'id_rsa.pub', '.ssh/config', 'vault/notes.md', 'credentials.json', '.git/config', 'node_modules/x/index.js', 'x/.netrc', 'a/b/cert.pem', 'store.keystore'];
  for (const b of bad) p.set(b, 'harmless text');
  const r = adoptAgentPack(p, { today: '2026-11-29' });
  assert.equal(r.ok, true);
  for (const b of bad) { assert.ok(isDeniedPath(b), b); assert.ok(!r.files.has('agents/aria/' + b), b + ' was copied'); }
  assert.equal(r.blocked.length, bad.length);
  assert.ok(r.files.has('agents/aria/SOUL.md'));
  for (const ok of ['SOUL.md', 'memory/hot/notes.md', 'skills/x/SKILL.md', 'environment.md', 'keys-explained.md']) assert.equal(isDeniedPath(ok), false, ok);
});

test('notices: an adopted pack keeps its own notice and gains the credit line when it had none; a pack with no notice gets one', () => {
  const p = mk(); p.set('NOTICE', 'Their own notice, no credit line.');
  const r = adoptAgentPack(p, { today: '2026-11-29' });
  assert.ok(r.files.get('agents/aria/NOTICE').startsWith('Their own notice'));
  assert.ok(r.files.get('agents/aria/NOTICE').includes(CREDIT_LINE));
  const q = mk(); q.delete('NOTICE');
  assert.ok(adoptAgentPack(q, { today: '2026-11-29' }).files.get('agents/aria/NOTICE').includes(CREDIT_LINE));
});

test('a soul that does not say it is a machine — or denies it — is NOT adopted (law L7, exit 3 in the CLI); `machine: true` in agent.yaml is how a soul in another language says it', () => {
  const silent = mk(); silent.set('SOUL.md', '# Aria\nI am a charming host.');
  const r = adoptAgentPack(silent, { today: '2026-11-29' });
  assert.equal(r.ok, false);
  assert.equal(r.errors[0].law, 'l7');
  assert.equal(r.errors[0].code, 'soul-no-machine-line');
  const denial = mk(); denial.set('SOUL.md', '# Aria\nI am not an AI agent. I am a real person.');
  const d = adoptAgentPack(denial, { today: '2026-11-29' });
  assert.equal(d.ok, false); assert.equal(d.errors[0].code, 'soul-denies-machine');
  const thai = mk(); thai.set('SOUL.md', '# มาลี\nสวัสดี ฉันคือผู้ดูแลประตูนี้'); thai.set('agent.yaml', thai.get('agent.yaml') + 'machine: true\n');
  assert.equal(adoptAgentPack(thai, { today: '2026-11-29' }).ok, true);
});

test('slugs: names become safe slugs; the slug rule is strict (2–24, no leading/trailing hyphen)', () => {
  assert.equal(slugify('Alex Ó\'Brien'), 'alex-o-brien');
  assert.equal(slugify('★★★'), 'owner');
  assert.equal(slugify('x'.repeat(40)).length, 24);
  for (const ok of ['aa', 'a-b', 'agent-01']) assert.ok(SLUG_RE.test(ok), ok);
  for (const bad of ['a', '-ab', 'ab-', 'A', 'a b', 'a'.repeat(25), 'a_b']) assert.equal(SLUG_RE.test(bad), false, bad);
  void frag; void files;
});
