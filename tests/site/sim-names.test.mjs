// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// Lane sim-name-fix (5 Dec 2026): with a character of the family loaded, the rest-and-wake simulator names THAT character everywhere a visitor reads —
// the page's own copy, the runtime's sandbox label, the section's lede, the log, the downloads — and it never rewrites words it did not write (a visitor's
// or the owner's typed line, the agent's own answer). Aria stays the default world, and the planted demo secret stays exactly as it is.
// Offline: Node, real WebCrypto. The browser half is the "SIM with a character" scenario in tests/site/browser/s-sim.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Sim, DEMO_SECRET_LINE } from '../../site/js/sim-core.mjs';
import { ARIA, characterFrom, ariaFiles, SUGGESTIONS } from '../../site/js/aria-world.mjs';
import { swapFor, ledeFor, LEDE_HEAD } from '../../site/js/simulator.js';
import { mutant } from './helpers/mutant.mjs';
import { SITE } from './helpers/paths.mjs';

const fam = JSON.parse(readFileSync(join(SITE, 'data/family.json'), 'utf8')).members;
const html = readFileSync(join(SITE, 'index.html'), 'utf8');
const simSrc = readFileSync(join(SITE, 'js/simulator.js'), 'utf8');
const T0 = Date.parse('2026-12-05T10:00:00Z');
const clock = () => { let t = T0; return () => (t += 1000); };
const dec = (b) => new TextDecoder().decode(b);
const kujo = () => characterFrom('kujo', fam.kujo, fam.kujo.lesson);
const NAMES_ARIA = /\baria\b/i;                      // any case: the sandbox label is shown in capitals ("SANDBOX / ARIA" was the leak)
const SECRET_FILE = 'memory/hot/DUMMY-SECRET-for-scanner-proof.txt';

/** The string literals of a source file (single-quoted and template literals; whole-line and block comments skipped) — a reader's view, not a parser. */
function literals(src) {
  const code = src.replace(/^\s*\/\*[\s\S]*?\*\//gm, '').split('\n').filter((l) => !/^\s*\/\//.test(l)).join('\n');
  return [...code.matchAll(/'(?:[^'\\\n]|\\.)*'|`(?:[^`\\]|\\.)*`/g)].map((m) => m[0].slice(1, -1));
}
/** Every literal a visitor could read that would still name Aria after the page's swap for `character` (attribute names, module paths and the lede's own head excepted). */
function copyLeaks(src, swap) {
  return literals(src).filter((s) => NAMES_ARIA.test(s) && !/^aria-[a-z]+$/.test(s) && !/^\.\/aria-world\.mjs$/.test(s) && s !== LEDE_HEAD).map(swap).filter((s) => NAMES_ARIA.test(s));
}
/** The four places a human's or the agent's own words are put on the page: each must be the raw builder H (never the swapping h). */
const RAW_WORDS = ["H('div', { class: 'bubble visitor', text: m.text.includes(DEMO_SECRET_LINE)", "H('span', { text: plainMd(m.text) }),", "H('div', { class: 'bubble visitor', text: m.text })", "H('span', { text: plainMd(m.text) }), h('div', { class: 'mini', text: m.marker })"];
const rawWordsMissing = (src) => RAW_WORDS.filter((s) => !src.includes(s));

/** The whole story for one character, in Node: teach, seal (the planted secret left out), two copies, drill, empty, wake on a bell, every suggested question. */
async function story(character) {
  const s = await Sim.create({ now: clock(), today: '2026-12-05', ...(character ? { character } : {}) });
  assert.equal((await s.teach('Visitors on Fridays get a free cup of tea.')).ok, true);
  assert.equal((await s.teach(DEMO_SECRET_LINE)).ok, false, 'the planted secret is refused (credentials are not memory)');
  assert.equal((await s.seal({ onSecret: 'exclude' })).ok, true);
  await s.replicate(); await s.drill();
  await s.reclaim({ approved: true });
  const w = await s.wake('Who are you?');
  assert.equal(w.ok, true, 'the wake works');
  const answers = [];
  for (const q of SUGGESTIONS) answers.push(await s.ask(q));
  return { s, answers };
}
/** what a visitor can take home or read in the log, minus nothing */
const homeLeaks = (s) => [
  ...s.events.filter((e) => NAMES_ARIA.test(e.text)).map((e) => 'log: ' + e.text),
  ...s.recoveryKeyFile().split('\n').filter((l) => NAMES_ARIA.test(l)).map((l) => 'key file: ' + l),
  ...[s.exportCapsule(), s.exportCapsule(1)].flatMap((z) => z.filter((e) => NAMES_ARIA.test(e.name)).map((e) => 'zip: ' + e.name)),
];

test('the page\'s own copy names the loaded character: no literal of simulator.js still says Aria after the swap — the sandbox label included; Aria\'s world reads as before', () => {
  const lits = literals(simSrc);
  for (const must of ['Meet Aria', 'Runtime — where Aria thinks', 'Put Aria to rest', 'Seal Aria’s memory', 'Say something to Aria…', 'sandbox / ${sim.agent.slug}']) assert.ok(lits.includes(must), 'the reader finds the literal: ' + must);
  assert.deepEqual(copyLeaks(simSrc, swapFor(kujo())), [], 'every visitor-readable literal follows KuJo');
  const sw = swapFor(kujo());
  assert.equal(sw('Meet Aria'), 'Meet KuJo'); assert.equal(sw('Put Aria to rest'), 'Put KuJo to rest'); assert.equal(sw('Runtime — where Aria thinks'), 'Runtime — where KuJo thinks');
  assert.equal(sw('Plain files. Readable only while she is awake. '), 'Plain files. Readable only while it is awake. ', 'a machine is "it" (L7)');
  assert.equal(swapFor({ ...kujo(), name: 'A$&B' })('Meet Aria'), 'Meet A$&B', 'a name is inserted as text, never as a replacement pattern');
  for (const none of [null, undefined, ARIA, {}]) assert.equal(swapFor(none)('Meet Aria — her memory'), 'Meet Aria — her memory', 'the default world keeps Aria and her words: ' + JSON.stringify(none));
});

test('MUTANT: the old lowercase sandbox label, or a swap that forgets the name, is caught by the copy test', async (t) => {
  const old = simSrc.replace('`sandbox / ${sim.agent.slug}`', "'sandbox / aria'");
  assert.notEqual(old, simSrc, 'the mutation applied');
  assert.deepEqual(copyLeaks(old, swapFor(kujo())), ['sandbox / aria'], 'the live bug ("SANDBOX / ARIA" under KuJo) is named');
  const m = await mutant(t, 'js/simulator.js', [['.replace(/\\bAria\\b/g, () => name)', '']]);
  assert.ok(copyLeaks(simSrc, m.swapFor(kujo())).length > 20, 'a swap that keeps "Aria" leaks everywhere');
});

test('the section\'s lede names the loaded character — index.html still opens with the words the page replaces; Aria\'s default lede is untouched', () => {
  const lede = html.match(/<section[^>]*id="simulator"[\s\S]*?<p class="lede">([^<]*)<\/p>/);
  assert.ok(lede, 'the simulator section has its lede');
  assert.ok(lede[1].startsWith(LEDE_HEAD), 'the static lede starts with LEDE_HEAD — keep them in sync: ' + lede[1].slice(0, 80));
  const k = ledeFor(lede[1], kujo());
  assert.ok(k.startsWith('KuJo — the character you tapped in the library — is a synthetic agent.'), k.slice(0, 90));
  assert.doesNotMatch(k, NAMES_ARIA);
  assert.equal(ledeFor(lede[1], null), lede[1]); assert.equal(ledeFor(lede[1], ARIA), lede[1]);
  assert.equal(ledeFor('Some other words.', kujo()), 'Some other words.', 'other words are never rewritten');
  assert.match(simSrc, /followLede\(\);\s*\n/, 'the page applies it at start'); assert.match(simSrc, /sw = swapFor\(who\); followLede\(\);/, 'and on every pick');
});

test('a character\'s world, log and downloads say its own name — never Aria — and the planted demo secret stays exactly as it is', async () => {
  const files = ariaFiles('2026-12-05', kujo());
  for (const [p, b] of files) if (p !== SECRET_FILE) assert.doesNotMatch(dec(b), NAMES_ARIA, 'KuJo\'s file names Aria: ' + p);
  assert.ok(dec(files.get(SECRET_FILE)).includes(DEMO_SECRET_LINE), 'the planted secret (what the scan must catch) is unchanged');
  assert.match(dec(files.get('memory/private/owner-notes.md')), /ask KuJo to summarise the week/);
  assert.match(dec(ariaFiles('2026-12-05', { ...kujo(), personality: '' }).get('project-packs/example.org/memory/door-notes.md')), /- KuJo keeps its notes short\./);
  const { s, answers } = await story(kujo());
  assert.deepEqual(homeLeaks(s), [], 'log, key file and both zips name KuJo');
  assert.match(s.recoveryKeyFile(), /recovery key for the SYNTHETIC agent KuJo \(a demo/);
  assert.ok(s.exportCapsule().every((e) => e.name.startsWith('kujo-capsule-')), 'the capsule folder carries the character\'s slug');
  assert.ok(s.events.some((e) => /^KuJo is awake\./.test(e.text)) && s.events.some((e) => /wake KuJo\.$/.test(e.text)), 'the log names KuJo');
  for (const a of answers) assert.doesNotMatch(a.text + a.marker, NAMES_ARIA, 'KuJo answers as itself');
});

test('the default world is still Aria\'s: log, key file and zip say Aria (nothing renamed for her)', async () => {
  const { s } = await story(null);
  assert.equal(s.agentInfo().name, 'Aria');
  assert.match(s.recoveryKeyFile(), /SYNTHETIC agent Aria \(a demo/);
  assert.ok(s.exportCapsule().every((e) => e.name.startsWith('aria-capsule-')));
  assert.equal(s.events[0].text, 'Aria is awake. Her memory is the files in her runtime — all of them made up.');
  assert.match(dec(ariaFiles('2026-11-28').get('memory/private/owner-notes.md')), /ask Aria to summarise the week/);
});

test('MUTANT: a key file or a zip folder that says Aria under KuJo is caught', async (t) => {
  const m = await mutant(t, 'js/sim-core.mjs', [['SYNTHETIC agent ${this.agent.name}', 'SYNTHETIC agent Aria'], ['`${this.agent.slug}-capsule-', '`aria-capsule-']]);
  const s = await m.Sim.create({ now: clock(), today: '2026-12-05', character: kujo() });
  await s.seal({ onSecret: 'exclude' }); await s.replicate(); await s.drill(); await s.reclaim({ approved: true });
  const leaks = homeLeaks(s);
  assert.ok(leaks.some((l) => l.startsWith('key file: ')) && leaks.some((l) => l.startsWith('zip: aria-capsule-')), 'both mutations are named: ' + leaks.slice(0, 3).join(' | '));
});

test('words the page did not write are shown as they are: the owner\'s and the visitor\'s lines and the agent\'s answer use the raw builder (never the swap)', () => {
  assert.deepEqual(rawWordsMissing(simSrc), [], 'every human/agent line goes through H');
  assert.doesNotMatch(simSrc, /\bh\('div', \{ class: 'bubble visitor'/, 'no visitor bubble through the swapping h');
  // MUTANT twin: the old swapping builder for the visitor's line is caught
  const old = simSrc.replace("H('div', { class: 'bubble visitor', text: m.text })", "h('div', { class: 'bubble visitor', text: m.text })");
  assert.notEqual(old, simSrc); assert.deepEqual(rawWordsMissing(old), ["H('div', { class: 'bubble visitor', text: m.text })"]);
});
