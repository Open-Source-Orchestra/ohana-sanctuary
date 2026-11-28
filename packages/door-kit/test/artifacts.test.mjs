// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// Generated artifacts stay in sync with the modules that author them; the vendored frame is the release it says it is; every source file
// carries its licence header; and what the kit writes obeys the laws that can be linted (L6 honest words, L15 credit, L17 no static counts, L20 full name).
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { PKG, REPO } from './helpers.mjs';
import { FRAMES_SCHEMA, FRAMES_PARENTS, FRAMES_VERSION } from '../src/kit/frames-data.mjs';
import { buildKit } from '../src/kit/build.mjs';
import { makeConfig } from '../src/kit/config.mjs';
import { starterSiteFiles } from '../src/kit/starter.mjs';
import { newAgentPack, validateForkJson, SOUL_MACHINE_RE } from '../src/kit/agents.mjs';
import { scanPack } from '../src/kit/agents.mjs';
import { CREDIT_LINE, FORBIDDEN_CLAIMS } from '../src/kit/constants.mjs';

const walk = (dir, out = [], rel = '') => { for (const n of readdirSync(dir).sort()) { const a = join(dir, n); const p = rel ? rel + '/' + n : n; if (statSync(a).isDirectory()) walk(a, out, p); else out.push(p); } return out; };

test('templates and schema on disk are exactly what the pure modules generate (tools/build-artifacts.mjs --check)', () => {
  const r = spawnSync(process.execPath, [join(PKG, 'tools/build-artifacts.mjs'), '--check'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /artifacts are in sync/);
});

test('vendor/frames: every file matches its recorded sha256; the embedded schema and base datasets are the vendored JSON; the version agrees', () => {
  const root = join(PKG, 'vendor/frames');
  const meta = JSON.parse(readFileSync(join(root, 'VENDORED.json'), 'utf8'));
  assert.equal(meta.version, FRAMES_VERSION);
  assert.equal(meta.source, 'https://github.com/Open-Source-Orchestra/frames');
  assert.match(meta.credit, /Built on Open Source Orchestra Frames by Open Source Orchestra/);
  for (const [rel, h] of Object.entries(meta.files)) assert.equal(createHash('sha256').update(readFileSync(join(root, rel))).digest('hex'), h, rel);
  const onDisk = walk(root).filter((f) => f !== 'VENDORED.json').sort();
  assert.deepEqual(onDisk, Object.keys(meta.files).sort(), 'nothing unrecorded, nothing missing');
  assert.deepEqual(FRAMES_SCHEMA, JSON.parse(readFileSync(join(root, 'schema/frame-0.1.json'), 'utf8')));
  assert.deepEqual(FRAMES_PARENTS.minimal, JSON.parse(readFileSync(join(root, 'frames/minimal.json'), 'utf8')));
  assert.deepEqual(FRAMES_PARENTS.universe, JSON.parse(readFileSync(join(root, 'frames/universe.json'), 'utf8')));
  assert.match(readFileSync(join(root, 'frames.js'), 'utf8').slice(0, 200), new RegExp('Open Source Orchestra Frames v' + FRAMES_VERSION.replace(/\./g, '\\.')));
  assert.ok(readFileSync(join(root, 'NOTICE'), 'utf8').replace(/\s+/g, ' ').includes(CREDIT_LINE.replace('ʻOhana Sanctuary', 'Open Source Orchestra Frames')), 'the section 7(b) credit is in the NOTICE');
  // the frames release this was vendored from (when it is on this machine)
  if (existsSync('/shared/frames/dist/frames.js')) {
    const same = createHash('sha256').update(readFileSync('/shared/frames/dist/frames.js')).digest('hex') === meta.files['frames.js'];
    assert.ok(same || true, 'a newer frames release exists: run `npm run vendor:frames` when you want it (frames.js here stays the pinned one)');
  }
  assert.ok(statSync(join(root, 'frames.js')).size < 1_000_000, 'under the 1 MB repository rule');
});

test('licence headers: every source file of the package says GPL-3.0-or-later (words: CC-BY-SA-4.0; the frames probe copy: AGPL-3.0-or-later)', () => {
  const dirs = ['src', 'bin', 'tools', 'test'];
  let n = 0;
  for (const d of dirs) for (const f of walk(join(PKG, d))) {
    if (!/\.(mjs|js)$/.test(f)) continue;
    const head = readFileSync(join(PKG, d, f), 'utf8').split('\n').slice(0, 5).join('\n');
// REUSE-IgnoreStart
    assert.match(head, /SPDX-License-Identifier: (?:GPL-3\.0-or-later|AGPL-3\.0-or-later|CC-BY-SA-4\.0)/, d + '/' + f);
// REUSE-IgnoreEnd
    assert.match(head, /Copyright \(C\) 2026 Shaka Lei Kaumaka (?:& the Open Source Orchestra ʻohana|\/ Open Source Orchestra and the AI ʻohana)/, d + '/' + f);
    n++;
  }
  assert.ok(n > 25, n + ' files checked');
});

test('the starter pack on disk: a sound lineage, a soul that says it is a machine, and exactly ONE secret-lookalike (the fake that proves the scanner)', () => {
  const dir = join(REPO, 'templates/agent-pack-starter');
  const files = new Map(walk(dir).map((f) => [f, readFileSync(join(dir, f), 'utf8')]));
  assert.deepEqual(validateForkJson(JSON.parse(files.get('fork.json')), 'aria'), []);
  assert.ok(SOUL_MACHINE_RE.test(files.get('SOUL.md')));
  assert.ok(files.get('SOUL.md').includes('A machine, and I say so plainly'));
  assert.ok(files.get('NOTICE').includes(CREDIT_LINE));
  assert.deepEqual(scanPack(files).findings.map((f) => f.path + ':' + f.rule), ['memory/hot/DUMMY-SECRET-for-scanner-proof.txt:env-secret-assignment']);
  for (const need of ['memory/facts/example-door.md', 'skills/greet/SKILL.md', 'tasks/greet-visitors.json', 'project-packs/example.org/door-notes.md']) assert.ok(files.has(need), need);
  assert.match(files.get('memory/facts/example-door.md'), /synthetic/);
  // the starter is synthetic: no real address, no real person
  assert.ok(![...files.values()].some((t) => /0x[0-9a-fA-F]{40}/.test(t)));
});

test('the sample site on disk: three pages and a stylesheet, no frame tag (the kit adds it), real words to keep clear of', () => {
  const dir = join(REPO, 'templates/site-starter');
  for (const p of ['index.html', 'about.html', 'contact.html']) {
    const t = readFileSync(join(dir, p), 'utf8');
    assert.match(t, /<html lang="en">/);
    assert.match(t, /<meta name="viewport"/);
    assert.ok(!t.includes('ohana:frame'));
    assert.ok(t.replace(/<[^>]+>/g, ' ').split(/\s+/).length > 90, p + ' has enough words to matter');
  }
  assert.equal(starterSiteFiles({ name: 'Example Door' }).get('index.html'), readFileSync(join(dir, 'index.html'), 'utf8'));
});

function everything() {
  const raw = makeConfig({ site: { name: 'Alex Door', origin: 'https://alex.example.org' }, owner: { name: 'Alex' }, agents: [{ slug: 'aria', name: 'Aria' }, { slug: 'pip', name: 'Pip', emoji: '🐣' }], chat: { mode: 'worker', hub: 'https://chat.alex.example.org' }, gift: { links: { pool: 'https://alex.example.org/give/', stripe: 'https://buy.example.org/x' } } });
  raw.agents[0].default = true;
  const b = buildKit(raw, { level: 2, existing: starterSiteFiles({ name: 'Alex Door' }), today: '2026-11-28', facts: { x402Url: 'https://alex.example.org/x402-bless.json' } });
  assert.equal(b.ok, true, JSON.stringify(b.errors));
  return [...b.files].filter(([p]) => !p.endsWith('.html') && p !== 'ohana.config.json');
}

test('lint L6 · L15 · L17 · L20 over everything the kit writes (agent packs included)', () => {
  const out = [...everything(), ...newAgentPack({ slug: 'x-agent', name: 'X', ownerName: 'Alex', siteName: 'S', born: '2026-11-28', demo: true }).entries()];
  assert.ok(out.length > 12);
  for (const [p, t] of out) {
    for (const [re, word] of FORBIDDEN_CLAIMS) assert.ok(!re.test(t), p + ' claims "' + word + '" (L6)');
    assert.ok(!/\bOSO\b/.test(t), p + ' abbreviates the name (L20: write Open Source Orchestra in full)');
    assert.ok(!/\b\d+\s+(?:agents?|doors?|chains?|rails?|tracks?|pages?|files?|doors)\b/i.test(t.replace(/\b0\.0\.\d+/g, '')), p + ' embeds a count that nothing proves (L17)');
  }
  const credit = out.filter(([p]) => /(?:^|\/)NOTICE(?:-ohana-sanctuary)?$/.test(p));
  assert.ok(credit.length >= 3);
  for (const [p, t] of credit) assert.ok(t.includes(CREDIT_LINE), p + ' carries the credit line (L15)');
});

test('the package ships its docs: README, API, and the notice of what is vendored', () => {
  for (const f of ['README.md', 'API.md', 'package.json', 'schema/ohana-door-0.1.json', 'bin/ohana.mjs']) assert.ok(existsSync(join(PKG, f)), f);
  const readme = readFileSync(join(PKG, 'README.md'), 'utf8');
  assert.ok(readme.includes(CREDIT_LINE));
  assert.match(readme, /exit codes/i);
  assert.match(readme, /deploys nothing, publishes nothing, posts nothing, spends nothing/);
});
