// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// The library (lane library, 5 Dec 2026): the first section of the page, two shelves, the family hook, and the simulator running the SAME
// rest-and-wake story with another synthetic character (Sim.create({ character })) — real cryptography in Node, as in the browser. Offline.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { Sim } from '../../site/js/sim-core.mjs';
import { ARIA, characterFrom, ariaFiles, probesFor } from '../../site/js/aria-world.mjs';
import { membersOf, shelfOf } from '../../site/js/library-registry.mjs';
import { mutant } from './helpers/mutant.mjs';
import { SITE, REPO } from './helpers/paths.mjs';

const html = readFileSync(join(SITE, 'index.html'), 'utf8');
const css = readFileSync(join(SITE, 'css/site.css'), 'utf8');
const lib = readFileSync(join(SITE, 'js/library.js'), 'utf8');
const manifest = JSON.parse(readFileSync(join(SITE, 'data/friends.json'), 'utf8'));
const T0 = Date.parse('2026-12-05T10:00:00Z');
const clock = () => { let t = T0; return () => (t += 1000); };
const dec = (b) => new TextDecoder().decode(b);
const honu = () => characterFrom('honu', manifest.friends.honu, 'A hardware wallet keeps the key out of the browser.');

test('the library is the first section of the page, holds the two shelves and the family hook, and says what it is (L7, L18) — before any script runs', () => {
  const main = html.slice(html.indexOf('<main id="main">'));
  const first = /<section[^>]*id="([a-z-]+)"/.exec(main);
  assert.equal(first && first[1], 'library', 'the library comes first in <main>');
  assert.match(html, /<h2 id="library-h">The library — where memory lives on<\/h2>/);
  assert.match(html, /<div class="lib-shelves" data-ohana-shelves>/, 'the shelves have their own hook (library-family lane, 5 Dec 2026)');
  assert.doesNotMatch(main.slice(0, main.indexOf('</section>')), /data-ohana-family[\s>]/, 'the grid script mounts into every [data-ohana-family] — the shelves must not carry that attribute (the two would collide)');
  // the family grid lives in its own section right below the library, mounted by family.js (a deferred classic script placed before the page module)
  const fam = /<section class="sec family" id="family"[\s\S]*?<\/section>/.exec(main);
  assert.ok(fam, 'the family section exists');
  assert.match(fam[0], /<div data-ohana-family data-pages="sanctuary"[^>]*>/, 'the grid snippet, for the sanctuary door');
  assert.match(fam[0], /The family — who lives here/);
  assert.match(fam[0], /machines of the ʻohana/, 'L7 in the static words');
  assert.ok(main.indexOf('id="library"') < main.indexOf('id="family"') && /id="family"/.test(main.slice(main.indexOf('</section>'), main.indexOf('</section>') + 2000)), 'the family section is the one right after the library');
  const scripts = [...html.matchAll(/<script[^>]*src="([^"]+)"[^>]*>/g)].map((m) => m[1]);
  assert.ok(scripts.indexOf('vendor/ohana-family/family.js') > -1 && scripts.indexOf('vendor/ohana-family/family.js') < scripts.indexOf('js/app.js'), 'family.js (defer) before the page module, in the deferred order');
  assert.match(html, /<link rel="stylesheet" href="vendor\/ohana-family\/family.css">/);
  assert.match(lib, /\$\('\[data-ohana-shelves\]'\)/, 'library.js hooks the shelves');
  assert.ok(/REGISTRY = 'data\/family.json'/.test(lib) && /mountMember\(/.test(lib) && /F\.speak\(caption, id, \{ inline: true, owner: e\.btn \}\)/.test(lib), 'reads the family registry, draws each member by the family\'s own per-member mount, and the crow speaks through the family\'s one voice');
  assert.doesNotMatch(lib, /KICK ASS/, 'no second copy of the crow\'s words in the page');
  assert.match(html, /<ul class="caps" id="shelf-public" aria-label="Public shelf → Swarm">/);
  assert.match(html, /<ul class="caps" id="shelf-private" aria-label="Private shelf → encrypted">/);
  assert.match(html, /drawings made by machines of the ʻohana/);
  assert.match(html, /Nothing leaves this page/);
  assert.match(html, /<button type="button" class="btn quiet sm" id="lib-stage" aria-pressed="false">⚙ Stage mode<\/button>/);
  assert.match(html, /<li><a href="#library">The library<\/a><\/li>/, 'the jump list starts with the library');
  const section = main.slice(0, main.indexOf('</section>'));
  assert.doesNotMatch(section, /<script|\son[a-z]+=/, 'no script and no inline handler inside the section');
  for (const cls of ['lib-scene', 'lib-floor']) {
    const scene = new RegExp(`<svg class="${cls}"[\\s\\S]*?<\\/svg>`).exec(html);
    assert.ok(scene && /aria-hidden="true"/.test(scene[0]) && !/<text/.test(scene[0]), `${cls}: decorative, no text (nothing of it can be covered or move text — L9)`);
  }
});

test('the family is vendored byte for byte and listed in the manifest; the page fetches only its own data files', () => {
  for (const [rel, src] of [['vendor/wallet-friends/src/friends.mjs', 'packages/wallet-friends/src/friends.mjs'], ['vendor/wallet-friends/src/art.mjs', 'packages/wallet-friends/src/art.mjs'], ['vendor/wallet-friends/art/kujo/fox.js', 'packages/wallet-friends/art/kujo/fox.js'], ['data/friends.json', 'packages/wallet-friends/friends.json'], ['data/lessons.json', 'packages/wallet-friends/src/lessons.json'],
    ['vendor/ohana-family/family.js', 'packages/ohana-family/family.js'], ['vendor/ohana-family/family.css', 'packages/ohana-family/family.css'], ['data/family.json', 'packages/ohana-family/family.json']]) {
    assert.ok(existsSync(join(SITE, rel)), rel);
    assert.equal(readFileSync(join(SITE, rel), 'utf8'), readFileSync(join(REPO, src), 'utf8'), `${rel} = ${src}`);
  }
  assert.ok(Object.keys(manifest.friends).length > 1);
  assert.deepEqual([...lib.matchAll(/fetch\(([^)]*)\)/g)].map((m) => m[1]), ['COPIES', 'REGISTRY', "'data/lessons.json'"], 'the only fetches are this site\'s own data (COPIES = data/copies.json, the 🌊 network copies — library-copies lane, 6 Dec 2026)');
  assert.match(lib, /export const REGISTRY = 'data\/family\.json';/, 'the shelves read the ʻohana family registry');
  assert.doesNotMatch(lib, /requestAnimationFrame|Math\.random/, 'no frame loop, no randomness');
  assert.match(lib, /addEventListener\('scroll', onScroll, \{ passive: true \}\)/, 'the parallax is a passive scroll listener, transform only');
  assert.match(lib, /setInterval\(tourStep, TOUR_MS\)/);
  assert.doesNotMatch(lib.replace(/\/\/[^\n]*/g, ''), /\.seal\(|reclaim\(|wake\(/, 'the library never seals, empties or wakes anything by itself — a human taps the steps (L10)');
});

test('stage mode and every motion are CSS: transform/opacity keyframes only, and prefers-reduced-motion stops all of it', () => {
  const block = css.slice(css.indexOf('/* ── the library'));
  const frames = [...block.matchAll(/@keyframes [a-z-]+\{([^}]*\}[^@]*?)\}\s*(?=@keyframes|\n|$)/g)];
  assert.ok(frames.length >= 7, 'keyframes found: ' + frames.length);
  for (const f of block.matchAll(/@keyframes ([a-z-]+)\{([\s\S]*?)\}\s*\n/g)) {
    const props = [...f[2].matchAll(/([a-z-]+):/g)].map((m) => m[1]);
    assert.ok(props.every((p) => p === 'transform' || p === 'opacity'), `${f[1]} animates ${props.join(',')}`);
  }
  assert.match(block, /html\[data-stage\] \.cap-art\{width:112px;height:112px\}/, 'bigger characters on stage');
  assert.match(block, /@media \(prefers-reduced-motion:reduce\)\{\n  \.lib-bulb,\.lib-mote,\.lib-page,\.lib-plant,\.lib-crow,\.lib-surf,html\[data-stage\] \.lib-night\{animation:none!important\}/);
  assert.doesNotMatch(block, /var\(\s*--/, 'literal colours only (the site rule)');
});

test('characterFrom: a friend of the family becomes a synthetic agent of the same story — same door, same owner, its own name, lesson and soul', async () => {
  const c = honu();
  assert.equal(c.slug, 'honu'); assert.equal(c.name, 'Honu'); assert.equal(c.door, ARIA.door); assert.equal(c.project, ARIA.project);
  const files = ariaFiles('2026-12-05', c);
  const soul = dec(files.get('core/SOUL.md'));
  assert.match(soul, /Honu/); assert.doesNotMatch(soul, /\bAria\b/);
  assert.match(soul, /machine|AI agent/i, 'the soul says what it is (L7)');
  const notes = dec(files.get('project-packs/example.org/memory/door-notes.md'));
  assert.match(notes, /Honu teaches: A hardware wallet keeps the key out of the browser\./);
  assert.match(notes, /Honu, in one line: /);
  assert.deepEqual(probesFor(c).map((p) => p.needle || p.equals), ['Honu', 'honu', 'Honu teaches', 'welcome', 'waiting']);
  // the default is unchanged: Aria's files and probes are what they were
  assert.match(dec(ariaFiles('2026-11-28').get('project-packs/example.org/memory/door-notes.md')), /synthetic sencha/);
  assert.equal(probesFor().find((p) => p.id === 'remembered-fact').needle, 'synthetic sencha');
});

test('the whole story with a character: teach, seal (real AES-256-GCM/Ed25519), copy, drill, empty, wake on a bell, answer AS ITSELF — a machine', async () => {
  const s = await Sim.create({ now: clock(), today: '2026-12-05', character: honu() });
  assert.deepEqual(s.agentInfo(), { name: 'Honu', emoji: '🐢', role: manifest.friends.honu.kind });
  assert.equal((await s.teach('Visitors on Fridays get a free cup of tea.')).ok, true);
  const sealed = await s.seal({ onSecret: 'exclude' });
  assert.equal(sealed.ok, true);
  assert.equal(typeof sealed.header.agent_ref, 'string', 'the header names the agent only by a keyed reference — never by name');
  await s.replicate(); await s.drill();
  assert.ok((await s.reclaim({ approved: true })).seq >= 1, 'the reclaim writes a signed receipt');
  assert.equal(s.sandbox, null, 'the runtime went dark');
  const w = await s.wake('Who are you?');
  assert.equal(w.ok, true);
  assert.ok(w.fetched.length < w.chunkTotal, 'selective fetch still holds for another character');
  assert.equal(w.request.agent, 'honu'); assert.equal(w.request.door, ARIA.door);
  const a = await s.ask('Who are you?');
  assert.match(a.text, /Honu/); assert.match(a.text, /machine/i); assert.doesNotMatch(a.text, /\bAria\b/);
  assert.match(a.marker || a.text, /— Honu · a machine \(AI agent\)/);
  assert.ok(w.probes.length >= 5 && w.probes.every((p) => p.ok), 'every probe passes for this character: ' + JSON.stringify(w.probes));
  // the default character is still Aria
  const d = await Sim.create({ now: clock(), today: '2026-12-05' });
  assert.equal(d.agentInfo().name, 'Aria');
});

test('MUTANT: a simulator that ignored the character (always Aria) is caught by the story test', async (t) => {
  const m = await mutant(t, 'js/sim-core.mjs', [['this.agent = character && typeof character === \'object\' && character.slug && character.name ? character : ARIA;', 'this.agent = ARIA;']]);
  const s = await m.Sim.create({ now: clock(), today: '2026-12-05', character: honu() });
  assert.equal(s.agentInfo().name, 'Aria', 'the mutant answers as Aria — the real test (name Honu) would be red');
});

test('library-registry: the wallet friends and the family lane\'s registry (members · pages · lesson · art) read the same way; capsules alternate the shelves', () => {
  const lessons = JSON.parse(readFileSync(join(SITE, 'data/lessons.json'), 'utf8'));
  const wf = membersOf(manifest, { lessons });
  assert.equal(wf.length, Object.keys(manifest.friends).length);
  assert.equal(wf[0].id, 'kujo'); assert.equal(wf[0].artId, 'kujo');
  assert.ok(wf.every((m) => m.lesson && m.name && m.artId === m.id), JSON.stringify(wf.map((m) => [m.id, m.lesson.slice(0, 20)])));
  // the ohana-family shape (packages/ohana-family/family.json of the family lane): members carry their own lesson, pages and art reference
  const fam = { schema: 'ohana-family/0.1', members: {
    kujo: { name: 'KuJo', kind: 'a fox with an ukulele', emoji: '🦊', personality: 'Sings while he explains.', lesson: 'Your wallet is a keyring: it holds proof, not coins.', pages: ['buskerbot', 'sanctuary'], art: 'wallet-friends:kujo' },
    nalu: { name: 'Nalu', kind: 'a surfer', emoji: '🏄', personality: 'Patient.', lesson: 'Wait for the set.', pages: ['sanctuary'], art: 'ohana-family:nalu' },
    elsewhere: { name: 'Elsewhere', kind: 'x', emoji: '·', personality: '', lesson: 'not on this door', pages: ['support'], art: 'ohana-family:x' },
  } };
  const fm = membersOf(fam, { page: 'sanctuary' });
  assert.deepEqual(fm.map((m) => [m.id, m.artId, m.lesson, m.mount]), [['kujo', 'kujo', 'Your wallet is a keyring: it holds proof, not coins.', 'ohana-family'], ['nalu', 'nalu', 'Wait for the set.', 'ohana-family']], 'only the members of this door; every member with an art reference is mountable by its id (family.js mountMember)');
  assert.equal(membersOf({ members: { x: { name: 'X', pages: ['sanctuary'] } } })[0].artId, null, 'a member without art shows its emoji');
  // the real registry: every member of the sanctuary door, each with art, the crow alone with a call
  const real = JSON.parse(readFileSync(join(SITE, 'data/family.json'), 'utf8'));
  const all = membersOf(real, { page: 'sanctuary' });
  assert.equal(all.length, Object.keys(real.members).filter((id) => real.members[id].pages.includes('sanctuary')).length);
  assert.ok(all.every((m) => m.artId === m.id && m.lesson && m.kind), 'every member on the shelves is drawn and carries a lesson');
  assert.deepEqual(all.filter((m) => m.call).map((m) => m.id), ['kaaak']);
  assert.deepEqual([0, 1, 2, 3].map(shelfOf), ['public', 'private', 'public', 'private']);
  assert.throws(() => membersOf({ schema: 'x' }), /neither members nor friends/);
  assert.throws(() => membersOf(fam, { page: 'nowhere' }), /no member for this door/);
});
