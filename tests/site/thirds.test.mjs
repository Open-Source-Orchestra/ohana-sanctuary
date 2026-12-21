// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// 🔺 Memory in thirds on the preview page (21 Dec 2026), offline: the section is in index.html and wired into app.js; the demo and the replay run the REAL
// verdictOf — the vendored copy is byte-identical to the adapter's own module — and every vector of spec/vectors/thirds-v1.json agrees; the provider chips are the
// rows of providers.json, their status READ from status.json; every count the page shows is computed here (L17); the words pass the honest-strings law (L6).
// Mutation twins: a weakened verdictOf makes the replay disagree; a typed count would never match a vectors file with another number of cases.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { verdictOf, VERDICTS } from '../../site/vendor/reserve/adapters/thirds-verdict.mjs';
import { SPEC, PROVIDERS_SPEC, THIRDS, COPY_STATES, WORDS, CLASS_WORDS, NO_STATUS, nextState, namesOf, providersView, renderProviders, cloudStatusOf, thirdsStatusOf, demoHashes, demoVerdict, renderDemo, replayVectors, renderReplay, testsLine } from '../../site/js/thirds.mjs';
import { HONEST_RE } from '../lib/lint-honest.mjs';
import { mutant } from './helpers/mutant.mjs';
import { SITE, REPO } from './helpers/paths.mjs';

const html = readFileSync(join(SITE, 'index.html'), 'utf8');
const app = readFileSync(join(SITE, 'js/app.js'), 'utf8');
const vectors = JSON.parse(readFileSync(join(SITE, 'data/vectors/thirds-v1.json'), 'utf8'));
const providersText = readFileSync(join(SITE, 'data/providers.json'), 'utf8');
const status = JSON.parse(readFileSync(join(SITE, 'data/status.json'), 'utf8'));
const H = vectors.hashes;

// ── a tiny `h`: { tag, attrs, kids } trees; text and queries over them ──
const h = (tag, attrs, ...kids) => ({ tag, attrs: attrs || {}, kids: kids.flat(Infinity).filter((k) => k !== null && k !== undefined && k !== false) });
const textOf = (n) => (typeof n === 'string' ? n : `${n.attrs.text ?? ''}${n.kids.map(textOf).join('')}`);
const all = (nodes, pred, acc = []) => { for (const n of [].concat(nodes)) { if (typeof n === 'string') continue; if (pred(n)) acc.push(n); all(n.kids, pred, acc); } return acc; };
const cls = (c) => (n) => String(n.attrs.class || '').split(' ').includes(c);
const tid = (t) => (n) => n.attrs['data-testid'] === t;

test('the section is on the page and wired: #thirds with its four mounts and the status pill, the nav link, the lazy entry in app.js, the three thirds and both layers named, the honest "not built yet" lines', () => {
  assert.match(html, /<section class="sec thirds" id="thirds" aria-labelledby="thirds-h">/);
  for (const id of ['thirds-demo', 'thirds-providers', 'thirds-replay', 'thirds-honest', 'thirds-status']) assert.match(html, new RegExp(`id="${id}"`), id);
  assert.match(html, /<a href="#thirds">Memory in thirds<\/a>/);
  assert.match(app, /thirds: \{ el: '#thirds-demo', section: '#thirds', load: \(\) => import\('\.\/thirds-demo\.js'\)/);
  const sec = html.slice(html.indexOf('id="thirds"'), html.indexOf('id="kit"'));
  for (const w of ['HOME', 'SWARM', 'FILECOIN', 'one or many databases, still ONE vote', 'Layer A — ACCESS', 'Layer B — TRUTH', 'steward', 'witness', 'two of the three thirds', 'never a vote', 'not built yet', 'nothing is overwritten', 'verdictOf()']) assert.ok(sec.includes(w), `"${w}" in the section`);
  assert.doesNotMatch(sec, /\b\d+\s+(?:tests?|vectors?)\b/, 'no typed count in the section (L17) — the numbers come from data at run time');
  assert.match(html, /<a href="spec\/thirds-0\.1\/">thirds<\/a>/, 'the spec is linked among the rendered specs');
});

test('the vendored verdictOf IS the adapter’s module, byte for byte (never a fork), and the adapter re-exports it', () => {
  const vendored = readFileSync(join(SITE, 'vendor/reserve/adapters/thirds-verdict.mjs'), 'utf8');
  const source = readFileSync(join(REPO, 'packages/reserve/src/adapters/thirds-verdict.mjs'), 'utf8');
  assert.equal(vendored, source);
  assert.doesNotMatch(source, /from\s*['"]node:/, 'pure: no node: import');
  const adapter = readFileSync(join(REPO, 'packages/reserve/src/adapters/storage-thirds.mjs'), 'utf8');
  assert.match(adapter, /import \{ VERDICTS, tally, verdictOf \} from '\.\/thirds-verdict\.mjs';/);
  assert.match(adapter, /export \{ VERDICTS, verdictOf \};/);
  const m = JSON.parse(readFileSync(join(SITE, 'vendor/MANIFEST.json'), 'utf8'));
  const entries = m.files || m;
  assert.equal(entries['vendor/reserve/adapters/thirds-verdict.mjs'].source, 'packages/reserve/src/adapters/thirds-verdict.mjs');
  assert.equal(entries['data/vectors/thirds-v1.json'].source, 'spec/vectors/thirds-v1.json');
  assert.equal(entries['data/providers.json'].source, 'packages/reserve/src/adapters/providers.json');
});

test('every vector of the spec agrees when replayed through the real verdictOf — the count is computed, equals the file’s cases, and every verdict of the spec appears', () => {
  const r = replayVectors(vectors, verdictOf);
  assert.equal(r.refused, null);
  assert.equal(r.total, vectors.cases.length);
  assert.equal(r.pass, r.total, 'disagreeing: ' + r.rows.filter((x) => !x.ok).map((x) => `${x.id} wanted ${x.want} got ${x.got}`).join('; '));
  assert.deepEqual(new Set(r.rows.map((x) => x.want)), new Set(VERDICTS));
  const tree = renderReplay(r, { h });
  const sum = textOf(all(tree, tid('replay-sum'))[0]);
  assert.ok(sum.startsWith(`${r.total} of ${r.total} vectors agree with the spec`), sum);
  assert.match(sum, /computed in this page/);
  assert.equal(all(tree, (n) => n.tag === 'li').length, r.total, 'one line per case');
  assert.equal(all(tree, cls('bad')).length, 0);
  // not a vectors file → refused, nothing counted
  const bad = replayVectors({ spec: 'other/0.1', cases: [] }, verdictOf);
  assert.deepEqual([bad.total, bad.pass, bad.rows.length], [0, 0, 0]);
  assert.match(bad.refused, /not an ohana-thirds\/0\.1 vectors file/);
  assert.match(textOf(renderReplay(bad, { h })[0]), /could not be read/);
});

test('MUTATION TWIN: a verdictOf that calls every quorum CANONICAL_3 makes the replay disagree — and the page would say so, never "all agree"', async (t) => {
  const weak = await mutant(t, 'vendor/reserve/adapters/thirds-verdict.mjs', [["count === thirds.length ? 'CANONICAL_3' : 'CANONICAL_2_REPAIRING'", "'CANONICAL_3'"]]);
  const r = replayVectors(vectors, weak.verdictOf);
  assert.equal(r.total, vectors.cases.length);
  assert.ok(r.pass < r.total, 'the weakened rule disagrees with the spec');
  const sum = textOf(all(renderReplay(r, { h }), tid('replay-sum'))[0]);
  assert.match(sum, new RegExp(`^${r.pass} of ${r.total} vectors agree with the spec — ${r.total - r.pass} DISAGREE`));
  assert.ok(all(renderReplay(r, { h }), cls('bad')).length >= 1);
});

test('the three-shelf demo: A·A·A → CANONICAL_3, A·A·B → CANONICAL_2_REPAIRING, A·—·B → DISPUTED, the anchor knowing A → CANONICAL_ANCHORED_REPAIRING, —·—·B with that anchor → LOST; the tiles cycle A → B → missing → A', () => {
  const v = (state, anchor = false) => demoVerdict({ state, anchor }, H, verdictOf);
  assert.equal(v({ home: 'A', swarm: 'A', filecoin: 'A' }).verdict, 'CANONICAL_3');
  assert.equal(v({ home: 'A', swarm: 'A', filecoin: 'B' }).verdict, 'CANONICAL_2_REPAIRING');
  assert.equal(v({ home: 'A', swarm: 'missing', filecoin: 'B' }).verdict, 'DISPUTED');
  assert.equal(v({ home: 'A', swarm: 'missing', filecoin: 'B' }, true).verdict, 'CANONICAL_ANCHORED_REPAIRING');
  assert.equal(v({ home: 'missing', swarm: 'missing', filecoin: 'B' }, true).verdict, 'LOST');
  assert.equal(v({ home: 'A', swarm: 'A', filecoin: 'B' }, true).verdict, 'CANONICAL_2_REPAIRING', 'the anchor agreeing with the quorum changes nothing');
  assert.equal(v({ home: 'B', swarm: 'B', filecoin: 'A' }, true).verdict, 'DISPUTED', 'the anchor contradicting the quorum → DISPUTED (two kinds of evidence disagree)');
  assert.deepEqual(demoHashes({ home: 'A', swarm: 'missing', filecoin: 'B' }, H), { home: H.A, swarm: null, filecoin: H.B });
  assert.deepEqual(COPY_STATES.map(nextState), ['B', 'missing', 'A']);
  assert.deepEqual(THIRDS.map((t) => t.id), ['home', 'swarm', 'filecoin']);
});

test('the demo renders: three tiles with data-third/data-state and a tap label, the anchor checkbox, the verdict box with data-verdict and the words; the words cover every verdict and pass the honest-strings law', () => {
  const state = { home: 'A', swarm: 'missing', filecoin: 'B' };
  const tree = renderDemo({ state, anchor: true, verdict: demoVerdict({ state, anchor: true }, H, verdictOf) }, { h });
  const tiles = all(tree, cls('third-tile'));
  assert.deepEqual(tiles.map((b) => [b.attrs['data-third'], b.attrs['data-state'], b.attrs.type]), [['home', 'A', 'button'], ['swarm', 'missing', 'button'], ['filecoin', 'B', 'button']]);
  assert.equal(textOf(tiles[1]), '🐝SWARM no copy — tap to change', 'the name is the content: emoji (aria-hidden) · name · state · a visually hidden hint — no aria-label, so what is read is what is seen (axe label-content-name-mismatch)');
  assert.equal(tiles[1].attrs['aria-label'], undefined);
  const box = all(tree, tid('thirds-verdict'))[0];
  assert.equal(box.attrs['data-verdict'], 'CANONICAL_ANCHORED_REPAIRING');
  const t = textOf(box);
  assert.ok(t.includes('CANONICAL_ANCHORED_REPAIRING') && t.includes(WORDS.CANONICAL_ANCHORED_REPAIRING.short) && t.includes(WORDS.CANONICAL_ANCHORED_REPAIRING.long), t);
  assert.match(t, /agreeing: HOME · minority: FILECOIN · missing: SWARM · decided by: anchor/);
  const anchor = all(tree, (n) => n.attrs['data-anchor'] === '1')[0];
  assert.equal(anchor.attrs.type, 'checkbox');
  assert.equal(anchor.attrs.checked, true);
  assert.deepEqual(Object.keys(WORDS).sort(), [...VERDICTS].sort(), 'a word for every verdict of the spec');
  const words = Object.values(WORDS).map((w) => `${w.short} ${w.long}`).join('\n');
  assert.equal(words.match(HONEST_RE), null, 'no "permanent", "guaranteed", "forever", "the first" in the words (L6)');
  assert.match(WORDS.DISPUTED.long, /not built yet/, 'honest: the pause-for-care wiring is the Reserve’s, not built');
  assert.match(WORDS.CANONICAL_2_REPAIRING.long, /not wired yet/, 'honest: the receipt for a repair is not wired');
});

test('the provider chips are the rows of providers.json (checked: spec, kind, display, a known class) with the class words, and their status READ from status.json — a wrong registry is refused, an unknown class is counted and left out', () => {
  const doc = JSON.parse(providersText);
  assert.equal(doc.spec, PROVIDERS_SPEC);
  const view = providersView(providersText);
  assert.equal(view.refused, null);
  assert.equal(view.skipped, 0);
  assert.equal(view.items.length, doc.providers.length);
  assert.deepEqual(view.items.map((p) => p.kind), doc.providers.map((p) => p.kind));
  for (const p of view.items) assert.equal(p.classWords, CLASS_WORDS[p.cls]);
  assert.deepEqual(namesOf('Amazon S3 and S3-compatible stores (MinIO, Cloudflare R2, Backblaze B2, …)'), { label: 'Amazon S3 and S3-compatible stores', also: ['MinIO', 'Cloudflare R2', 'Backblaze B2'] });
  assert.deepEqual(namesOf('Notion (a page the owner shares with an internal integration)'), { label: 'Notion', also: ['a page the owner shares with an internal integration'] });
  const st = cloudStatusOf(status);
  assert.notEqual(st.label, NO_STATUS, 'docs/STATUS.md has the cloud storage row and it is in the table');
  const tree = renderProviders(view, { h, status: st });
  const chips = all(tree, cls('chip'));
  assert.equal(chips.length, doc.providers.length);
  assert.deepEqual(chips.map((c) => c.attrs['data-kind']), doc.providers.map((p) => p.kind));
  for (const c of chips) { const t = textOf(c); assert.ok(t.includes(st.label) && t.includes('never run live · your hands'), t); assert.ok(['private-cloud', 'public-network', 'network-with-operator', 'mirror-git'].includes(c.attrs['data-class'])); }
  assert.match(textOf(chips[0]), /MinIO · Cloudflare R2 · Backblaze B2/);
  assert.equal(all(tree, tid('providers-skipped')).length, 0);
  // no status row → the honest default, never an invented word
  assert.deepEqual(cloudStatusOf(null), { label: NO_STATUS, cls: 'other', text: '' });
  assert.ok(textOf(renderProviders(view, { h })[0]).includes(NO_STATUS));
  // refusals
  assert.match(providersView('{not json').refused, /not JSON/);
  assert.match(providersView({ spec: 'x', providers: [] }).refused, /not an ohana-cloud-providers\/0\.2 registry/);
  assert.match(textOf(renderProviders(providersView({ spec: 'x' }), { h })[0]), /could not be read/);
  const odd = providersView({ spec: PROVIDERS_SPEC, providers: [doc.providers[0], { kind: 'weird', display: 'X', class: 'magic' }, { kind: 'NO CAPS', display: 'Y', class: 'private-cloud' }] });
  assert.deepEqual([odd.items.length, odd.skipped], [1, 2]);
  assert.match(textOf(all(renderProviders(odd, { h, status: st }), tid('providers-skipped'))[0]), /^2 rows of the registry could not be understood and are not shown\./);
});

test('the Layer B pill and the honest line read the status file: the thirds row, the last real run’s numbers and the reserve row; without a run the line says so', () => {
  const ts = thirdsStatusOf(status);
  assert.notEqual(ts.label, NO_STATUS, 'docs/STATUS.md has the thirds row');
  assert.match(ts.text, /CANONICAL_3/);
  const line = textOf(testsLine(status, { h })[0]);
  const t = status.tests;
  assert.ok(line.includes(`${t.pass} pass / ${t.fail} fail`), line);
  assert.ok(line.includes(`commit ${String(t.commit).slice(0, 7)}`), line);
  assert.match(line, /No third-party copy has been written yet/);
  assert.match(line, /github\.com\/Open-Source-Orchestra\/ohana-sanctuary/);
  const a = all(testsLine(status, { h }), (n) => n.tag === 'a')[0];
  assert.equal(a.attrs.href, 'https://github.com/Open-Source-Orchestra/ohana-sanctuary');
  assert.equal(a.attrs.rel, 'noopener noreferrer');
  assert.match(textOf(testsLine({}, { h })[0]), /^No test run is recorded in this build/);
  assert.equal(line.match(HONEST_RE), null);
  assert.equal(SPEC, vectors.spec);
});
