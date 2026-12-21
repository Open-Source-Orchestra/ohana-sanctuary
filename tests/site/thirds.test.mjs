// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// 🔺 Memory in thirds v0.2 on the preview page (21 Dec 2026), offline: the section is in index.html and wired into app.js; the demo and the replay run the REAL
// verdictOf and the REAL roles module (both vendored byte for byte from the adapter's own files) — every vector of spec/vectors/thirds-v1.json (the verdict) and
// thirds-v2.json (the roles) agrees; the MIRROR tile never changes a verdict (it goes through mirrorPlan, never verdictOf); the provider chips are the rows of
// providers.json (Storj a side of the triangle, the rest mirrors), their status READ from status.json; the rent line is COMPUTED from data/costs.json (L17);
// the post-quantum block carries exactly the permitted sentence and none of the forbidden words (L26); the words pass the honest-strings law (L6).
// Mutation twins: a weakened verdictOf makes the replay disagree; a roles module that lets a mirror vote makes the v2 replay disagree; a cost file with a typed
// total cannot pass — the page only knows inputs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { verdictOf, VERDICTS } from '../../site/vendor/reserve/adapters/thirds-verdict.mjs';
import { mirrorPlan, writeState, declaredVerdict } from '../../site/vendor/reserve/adapters/thirds-roles.mjs';
import { SPEC, SPEC_V2, PROVIDERS_SPEC, COSTS_SPEC, SIDES, THIRDS, MIRROR, COPY_STATES, WORDS, MIRROR_WORDS, CLASS_WORDS, ROLE_WORDS, TRIANGLE_KINDS, NO_STATUS, nextState, namesOf, roleOf, providersView, renderProviders, cloudStatusOf, thirdsStatusOf, triangleStatusOf, pqStatusOf, demoHashes, demoVerdict, mirrorNote, renderDemo, replayVectors, replayRoles, replayAll, renderReplay, costView, renderCost, usd, testsLine } from '../../site/js/thirds.mjs';
import { HONEST_RE } from '../lib/lint-honest.mjs';
import { PQ_CLAIM_RE, pqClaimProblems } from '../lib/lint-pq.mjs';
import { mutant } from './helpers/mutant.mjs';
import { SITE, REPO } from './helpers/paths.mjs';

const html = readFileSync(join(SITE, 'index.html'), 'utf8');
const app = readFileSync(join(SITE, 'js/app.js'), 'utf8');
const demoSrc = readFileSync(join(SITE, 'js/thirds-demo.js'), 'utf8');
const vectors = JSON.parse(readFileSync(join(SITE, 'data/vectors/thirds-v1.json'), 'utf8'));
const roles = JSON.parse(readFileSync(join(SITE, 'data/vectors/thirds-v2.json'), 'utf8'));
const providersText = readFileSync(join(SITE, 'data/providers.json'), 'utf8');
const costsText = readFileSync(join(SITE, 'data/costs.json'), 'utf8');
const status = JSON.parse(readFileSync(join(SITE, 'data/status.json'), 'utf8'));
const H = vectors.hashes;
const FNS = { verdictOf, mirrorPlan, writeState, declaredVerdict };
const ALL_A = { swarm: 'A', filecoin: 'A', storj: 'A' };

// ── a tiny `h`: { tag, attrs, kids } trees; text and queries over them ──
const h = (tag, attrs, ...kids) => ({ tag, attrs: attrs || {}, kids: kids.flat(Infinity).filter((k) => k !== null && k !== undefined && k !== false) });
const textOf = (n) => (typeof n === 'string' ? n : `${n.attrs.text ?? ''}${n.kids.map(textOf).join('')}`);
const all = (nodes, pred, acc = []) => { for (const n of [].concat(nodes)) { if (typeof n === 'string') continue; if (pred(n)) acc.push(n); all(n.kids, pred, acc); } return acc; };
const cls = (c) => (n) => String(n.attrs.class || '').split(' ').includes(c);
const tid = (t) => (n) => n.attrs['data-testid'] === t;
const section = html.slice(html.indexOf('id="thirds"'), html.indexOf('id="kit"'));
const visible = (s) => s.replace(/<[^>]+>/g, ' ').replace(/&nbsp;|&amp;|&#39;|&quot;/g, ' ');

test('the section is on the page and wired (v0.2): #thirds with its mounts and pills, the nav link, the lazy entry in app.js; the triangle (SWARM · FILECOIN · STORJ, one vote each), YOUR MIRRORS (0 votes), both layers, FORGET by key destruction, the rent, the honest "not built yet" lines; no typed count (L17)', () => {
  assert.match(html, /<section class="sec thirds" id="thirds" aria-labelledby="thirds-h">/);
  for (const id of ['thirds-demo', 'thirds-providers', 'thirds-replay', 'thirds-honest', 'thirds-status', 'thirds-a-status', 'thirds-cost', 'thirds-mirrors', 'thirds-forget', 'thirds-rent', 'pq', 'pq-status', 'pq-here']) assert.equal((html.match(new RegExp(`\\sid="${id}"`, 'g')) || []).length, 1, `#${id} exactly once`);
  assert.match(html, /<a href="#thirds">Memory in thirds<\/a>/);
  assert.match(app, /thirds: \{ el: '#thirds-demo', section: '#thirds', load: \(\) => import\('\.\/thirds-demo\.js'\)/);
  for (const w of ['SWARM', 'FILECOIN', 'STORJ', 'a network with an operator', 'YOUR MIRRORS', '0 votes', 'one vote each', 'repaired from the triangle and never the reverse', 'no verdict changes', 'Layer A — ACCESS', 'Layer B — TRUTH', 'steward', 'witness', 'two of the three sides', 'never a vote', 'Mirrors are never counted', 'FORGET = key destruction', 'all three key-holders', 'thirty days', 'noise to everyone, including us', 'can never be unsaid', 'before the tap', 'Lives as long as it is paid', 'watches the runway', 'not built yet', 'nothing is overwritten', 'verdictOf()', 'mirrorPlan()']) assert.ok(section.includes(w), `"${w}" in the section`);
  assert.doesNotMatch(section, /\bHOME\b/, 'the 0.1 HOME third is gone from the page: the owner’s places are mirrors now');
  assert.doesNotMatch(visible(section), /\b(\d+|one|two|three|four|five|six|seven|eight|nine|ten)\s+(?:tests?|vectors?|networks?|specs?|laws?|files?|rows?)\b/i, 'no typed count in the section (L17) — the numbers come from data at run time');
  assert.doesNotMatch(visible(section), /\$\s?\d/, 'no dollar figure typed into the HTML (L17) — the rent is computed from data/costs.json');
  assert.match(html, /<a href="spec\/thirds-0\.1\/">thirds<\/a>/, 'the 0.1 spec is linked among the rendered specs');
  assert.match(html, /<a href="spec\/thirds-0\.2\/">thirds 0\.2 \(the triangle\)<\/a>/, 'the 0.2 spec is linked among the rendered specs');
  assert.ok(readFileSync(join(SITE, 'spec/thirds-0.2/index.html'), 'utf8').includes('ohana-thirds/0.2'), 'the 0.2 spec is rendered (tools/build-site.mjs DOCS)');
});

test('the vendored verdictOf AND the roles module ARE the adapter’s modules, byte for byte (never a fork); the demo imports them and the manifest names their sources', () => {
  for (const f of ['thirds-verdict.mjs', 'thirds-roles.mjs']) {
    const vendored = readFileSync(join(SITE, 'vendor/reserve/adapters', f), 'utf8');
    const source = readFileSync(join(REPO, 'packages/reserve/src/adapters', f), 'utf8');
    assert.equal(vendored, source, f);
    assert.doesNotMatch(source, /from\s*['"]node:/, `${f} is pure: no node: import`);
  }
  const adapter = readFileSync(join(REPO, 'packages/reserve/src/adapters/storage-thirds.mjs'), 'utf8');
  assert.match(adapter, /import \{ VERDICTS, tally, verdictOf \} from '\.\/thirds-verdict\.mjs';/);
  assert.match(adapter, /export \{ VERDICTS, verdictOf \};/);
  assert.match(adapter, /from '\.\/thirds-roles\.mjs'/, 'the adapter itself uses the roles module');
  assert.match(demoSrc, /import \{ verdictOf \} from '\.\.\/vendor\/reserve\/adapters\/thirds-verdict\.mjs';/);
  assert.match(demoSrc, /import \{ mirrorPlan, writeState, declaredVerdict \} from '\.\.\/vendor\/reserve\/adapters\/thirds-roles\.mjs';/);
  const m = JSON.parse(readFileSync(join(SITE, 'vendor/MANIFEST.json'), 'utf8'));
  const entries = m.files || m;
  assert.equal(entries['vendor/reserve/adapters/thirds-verdict.mjs'].source, 'packages/reserve/src/adapters/thirds-verdict.mjs');
  assert.equal(entries['vendor/reserve/adapters/thirds-roles.mjs'].source, 'packages/reserve/src/adapters/thirds-roles.mjs');
  assert.equal(entries['data/vectors/thirds-v1.json'].source, 'spec/vectors/thirds-v1.json');
  assert.equal(entries['data/vectors/thirds-v2.json'].source, 'spec/vectors/thirds-v2.json');
  assert.equal(entries['data/providers.json'].source, 'packages/reserve/src/adapters/providers.json');
  assert.equal(entries['data/costs.json'], undefined, 'costs.json is a hand-written reading, not a copy');
});

test('every vector of BOTH specs agrees when replayed through the real functions — the counts are computed, equal the files’ cases, every verdict of the spec and every write state appears; a wrong file is refused', () => {
  const r = replayAll({ vectors, roles }, FNS);
  assert.equal(r.refused, null);
  assert.equal(r.v1.total, vectors.cases.length);
  assert.equal(r.v2.total, roles.cases.length);
  assert.equal(r.total, vectors.cases.length + roles.cases.length);
  assert.equal(r.pass, r.total, 'disagreeing: ' + r.rows.filter((x) => !x.ok).map((x) => `${x.id} wanted ${x.want} got ${x.got}`).join('; '));
  assert.deepEqual(new Set(r.v1.rows.map((x) => x.want)), new Set(VERDICTS));
  assert.deepEqual(new Set(r.v2.rows.filter((x) => x.kind === 'write').map((x) => x.want)), new Set(['COMPLETE', 'COMPLETE_OF_DECLARED', 'PENDING_COMPLETE', 'put_failed']));
  assert.ok(r.v2.rows.some((x) => x.kind === 'declared'), 'the content-class cases ran');
  assert.ok(r.v2.rows.some((x) => /MIRRORS NEVER VOTE/.test(x.title) && x.ok), 'r04 — two mirrors holding other bytes change nothing');
  const tree = renderReplay(r, { h });
  const sum = textOf(all(tree, tid('replay-sum'))[0]);
  assert.ok(sum.startsWith(`${r.total} of ${r.total} vectors agree with the spec`), sum);
  assert.match(sum, /computed in this page/);
  assert.ok(sum.includes(`${SPEC}: ${r.v1.pass} of ${r.v1.total}`) && sum.includes(`${SPEC_V2}: ${r.v2.pass} of ${r.v2.total}`), sum);
  assert.equal(all(tree, (n) => n.tag === 'li').length, r.total, 'one line per case');
  assert.equal(all(tree, cls('bad')).length, 0);
  // not a vectors file → refused, nothing counted
  const bad = replayVectors({ spec: 'other/0.1', cases: [] }, verdictOf);
  assert.deepEqual([bad.total, bad.pass, bad.rows.length], [0, 0, 0]);
  assert.match(bad.refused, /not an ohana-thirds\/0\.1 vectors file/);
  assert.match(replayRoles(vectors, FNS).refused, /not an ohana-thirds\/0\.2 vectors file/, 'the 0.1 file is not the roles file');
  const both = replayAll({ vectors: { spec: 'x' }, roles: { spec: 'y' } }, FNS);
  assert.equal(both.total, 0);
  assert.match(textOf(renderReplay(both, { h })[0]), /could not be read/);
  // one file bad → the other still counts, honestly
  const half = replayAll({ vectors, roles: { spec: 'y' } }, FNS);
  assert.equal(half.total, vectors.cases.length);
  assert.equal(half.refused, null);
});

test('MUTATION TWIN: a verdictOf that calls every quorum CANONICAL_3 makes the replay disagree — and the page would say so, never "all agree"', async (t) => {
  const weak = await mutant(t, 'vendor/reserve/adapters/thirds-verdict.mjs', [["count === thirds.length ? 'CANONICAL_3' : 'CANONICAL_2_REPAIRING'", "'CANONICAL_3'"]]);
  const r = replayAll({ vectors, roles }, { ...FNS, verdictOf: weak.verdictOf });
  assert.ok(r.pass < r.total, 'the weakened rule disagrees with the spec');
  assert.ok(r.v1.pass < r.v1.total && r.v2.pass < r.v2.total, 'both files catch it');
  const sum = textOf(all(renderReplay(r, { h }), tid('replay-sum'))[0]);
  assert.match(sum, new RegExp(`^${r.pass} of ${r.total} vectors agree with the spec — ${r.total - r.pass} DISAGREE`));
  assert.ok(all(renderReplay(r, { h }), cls('bad')).length >= 1);
});

test('MUTATION TWIN: a roles module whose mirrorPlan never repairs (a mirror left as it is = a mirror trusted) makes the v2 replay disagree', async (t) => {
  const weak = await mutant(t, 'vendor/reserve/adapters/thirds-roles.mjs', [['return { repair: names.filter((n) => mirrors[n] !== canonical), agree: names.filter((n) => mirrors[n] === canonical), canonical };', 'return { repair: [], agree: names, canonical };']]);
  const r = replayRoles(roles, { ...FNS, mirrorPlan: weak.mirrorPlan });
  assert.ok(r.pass < r.total, 'r02/r03/r04/r06 want the mirror rewritten FROM the triangle');
  assert.ok(r.rows.filter((x) => !x.ok).every((x) => x.kind !== 'write'), 'the write cases are untouched by it');
});

test('the demo over the SIDES ALONE: A·A·A → CANONICAL_3, A·B·A → CANONICAL_2_REPAIRING, —·B·A → DISPUTED, the anchor knowing A → CANONICAL_ANCHORED_REPAIRING, —·B·— with that anchor → LOST; the tiles cycle A → B → missing → A; the ids are the triangle’s', () => {
  const v = (state, anchor = false) => demoVerdict({ state, anchor }, H, verdictOf);
  assert.equal(v(ALL_A).verdict, 'CANONICAL_3');
  assert.equal(v({ swarm: 'A', filecoin: 'B', storj: 'A' }).verdict, 'CANONICAL_2_REPAIRING');
  assert.equal(v({ swarm: 'missing', filecoin: 'B', storj: 'A' }).verdict, 'DISPUTED');
  assert.equal(v({ swarm: 'missing', filecoin: 'B', storj: 'A' }, true).verdict, 'CANONICAL_ANCHORED_REPAIRING');
  assert.equal(v({ swarm: 'missing', filecoin: 'B', storj: 'missing' }, true).verdict, 'LOST');
  assert.equal(v({ swarm: 'A', filecoin: 'B', storj: 'A' }, true).verdict, 'CANONICAL_2_REPAIRING', 'the anchor agreeing with the quorum changes nothing');
  assert.equal(v({ swarm: 'B', filecoin: 'B', storj: 'A' }, true).verdict, 'DISPUTED', 'the anchor contradicting the quorum → DISPUTED (two kinds of evidence disagree)');
  assert.deepEqual(demoHashes({ swarm: 'A', filecoin: 'missing', storj: 'B' }, H), { swarm: H.A, filecoin: null, storj: H.B });
  assert.deepEqual(COPY_STATES.map(nextState), ['B', 'missing', 'A']);
  assert.deepEqual(SIDES.map((t) => t.id), ['swarm', 'filecoin', 'storj']);
  assert.equal(THIRDS, SIDES);
  assert.equal(MIRROR.votes, 0);
});

test('THE MIRROR NEVER VOTES: for every state of the three sides, with and without the anchor, every state of the mirror gives the very same verdict — the mirror’s hash never reaches verdictOf (demoHashes has no mirror key); mirrorNote is the real mirrorPlan’s answer', () => {
  let cases = 0;
  for (const a of COPY_STATES) for (const b of COPY_STATES) for (const c of COPY_STATES) for (const anchor of [false, true]) {
    const state = { swarm: a, filecoin: b, storj: c };
    const v = demoVerdict({ state, anchor }, H, verdictOf);
    assert.ok(!('mirror' in demoHashes({ ...state, mirror: 'B' }, H)), 'the mirror is not a side');
    for (const m of COPY_STATES) {
      const again = demoVerdict({ state: { ...state, mirror: m }, anchor }, H, verdictOf);
      assert.equal(again.verdict, v.verdict); assert.equal(again.canonical, v.canonical);
      const note = mirrorNote({ mirror: m, verdict: v }, H, mirrorPlan);
      const expected = v.canonical === null ? 'undecided' : (m !== 'missing' && H[m] === v.canonical) ? 'agrees' : 'repair';
      assert.equal(note.kind, expected, `${a}·${b}·${c} anchor=${anchor} mirror=${m}`);
      assert.equal(note.words, MIRROR_WORDS[expected]);
      cases += 1;
    }
  }
  assert.equal(cases, 27 * 2 * 3);
  // r04 of the spec, by hand: two sides A, the third missing, the mirror B → A canonical, the mirror is rewritten
  const v = demoVerdict({ state: { swarm: 'A', filecoin: 'A', storj: 'missing' }, anchor: false }, H, verdictOf);
  assert.equal(v.verdict, 'CANONICAL_2_REPAIRING');
  assert.equal(mirrorNote({ mirror: 'B', verdict: v }, H, mirrorPlan).kind, 'repair');
  // r07: no side holds it, the mirror does → LOST, nothing written to the mirror either
  const lost = demoVerdict({ state: { swarm: 'missing', filecoin: 'missing', storj: 'missing' }, anchor: false }, H, verdictOf);
  assert.equal(lost.verdict, 'LOST');
  assert.equal(mirrorNote({ mirror: 'A', verdict: lost }, H, mirrorPlan).kind, 'undecided');
});

test('the demo renders: three side tiles (data-third, data-state, "1 vote") and one mirror tile (data-mirror, "0 votes", its note from mirrorPlan), the anchor checkbox, the verdict box with data-verdict and the words ("the mirror: not counted"); the words cover every verdict and pass the honest-strings law', () => {
  const state = { swarm: 'A', filecoin: 'missing', storj: 'B' };
  const verdict = demoVerdict({ state, anchor: true }, H, verdictOf);
  const note = mirrorNote({ mirror: 'B', verdict }, H, mirrorPlan);
  const tree = renderDemo({ state, mirror: 'B', anchor: true, verdict, note }, { h });
  const tiles = all(tree, (n) => n.attrs['data-third']);
  assert.deepEqual(tiles.map((b) => [b.attrs['data-third'], b.attrs['data-state'], b.attrs.type]), [['swarm', 'A', 'button'], ['filecoin', 'missing', 'button'], ['storj', 'B', 'button']]);
  assert.equal(textOf(tiles[1]), '🪙FILECOIN no copy · 1 vote — tap to change', 'the name is the content: emoji (aria-hidden) · name · state · votes · a visually hidden hint — no aria-label (axe label-content-name-mismatch)');
  assert.equal(tiles[1].attrs['aria-label'], undefined);
  const mt = all(tree, (n) => n.attrs['data-mirror'])[0];
  assert.equal(mt.attrs['data-state'], 'B');
  assert.equal(mt.attrs['data-note'], 'repair');
  assert.match(textOf(mt), /YOUR MIRROR bytes B · 0 votes — tap to change; the verdict never moves$/);
  assert.match(textOf(all(tree, tid('mirror-note'))[0]), /^the mirror: differs from the triangle/);
  const box = all(tree, tid('thirds-verdict'))[0];
  assert.equal(box.attrs['data-verdict'], 'CANONICAL_ANCHORED_REPAIRING');
  const t = textOf(box);
  assert.ok(t.includes('CANONICAL_ANCHORED_REPAIRING') && t.includes(WORDS.CANONICAL_ANCHORED_REPAIRING.short) && t.includes(WORDS.CANONICAL_ANCHORED_REPAIRING.long), t);
  assert.match(t, /agreeing: SWARM · minority: STORJ · missing: FILECOIN · decided by: anchor.*· the mirror: not counted$/);
  const anchor = all(tree, (n) => n.attrs['data-anchor'] === '1')[0];
  assert.equal(anchor.attrs.type, 'checkbox');
  assert.equal(anchor.attrs.checked, true);
  assert.deepEqual(Object.keys(WORDS).sort(), [...VERDICTS].sort(), 'a word for every verdict of the spec');
  const words = [...Object.values(WORDS).map((w) => `${w.short} ${w.long}`), ...Object.values(MIRROR_WORDS), ...Object.values(CLASS_WORDS), ...Object.values(ROLE_WORDS)].join('\n');
  assert.equal(words.match(HONEST_RE), null, 'no "permanent", "guaranteed", "forever", "the first" in the words (L6)');
  assert.equal(pqClaimProblems(words).length, 0);
  assert.match(WORDS.DISPUTED.long, /not built yet/, 'honest: the pause-for-care wiring is the Reserve’s, not built');
  assert.match(WORDS.CANONICAL_2_REPAIRING.long, /not wired yet/, 'honest: the receipt for a repair is not wired');
  assert.match(WORDS.LOST.long, /working copy, not memory of record/);
});

test('the provider chips are the rows of providers.json with a ROLE: Storj (network-with-operator) is the one side, every other row a mirror ("mirror · 0 votes"); the side comes first; statuses READ from status.json — the triangle’s drivers from the thirds v0.2 row, the clouds from the cloud-storage row; a wrong registry is refused', () => {
  const doc = JSON.parse(providersText);
  assert.equal(doc.spec, PROVIDERS_SPEC);
  const view = providersView(providersText);
  assert.equal(view.refused, null);
  assert.equal(view.skipped, 0);
  assert.equal(view.items.length, doc.providers.length);
  assert.deepEqual(new Set(view.items.map((p) => p.kind)), new Set(doc.providers.map((p) => p.kind)));
  assert.deepEqual(view.items.filter((p) => p.role === 'side').map((p) => p.kind), ['storj']);
  assert.equal(view.items[0].kind, 'storj', 'the side first');
  for (const p of view.items) { assert.equal(p.classWords, CLASS_WORDS[p.cls]); assert.equal(p.roleWords, ROLE_WORDS[p.role]); assert.equal(p.role, roleOf(p)); }
  for (const k of ['s3', 'gdrive', 'notion', 'fileverse', 'git-mirror']) assert.equal(view.items.find((p) => p.kind === k).roleWords, 'mirror · 0 votes', k);
  assert.deepEqual(namesOf('Amazon S3 and S3-compatible stores (MinIO, Cloudflare R2, Backblaze B2, …)'), { label: 'Amazon S3 and S3-compatible stores', also: ['MinIO', 'Cloudflare R2', 'Backblaze B2'] });
  assert.deepEqual(namesOf('Storj (the hosted S3-compatible gateway, gateway.storjshare.io) — the THIRD side of the triangle: Swarm · Filecoin · Storj'), { label: 'Storj', also: ['the hosted S3-compatible gateway', 'gateway.storjshare.io'] });
  const cloud = cloudStatusOf(status); const triangle = triangleStatusOf(status);
  assert.notEqual(cloud.label, NO_STATUS, 'docs/STATUS.md has the cloud storage row');
  assert.notEqual(triangle.label, NO_STATUS, 'docs/STATUS.md has the thirds v0.2 row');
  assert.match(triangle.text, /storj/i);
  const tree = renderProviders(view, { h, statuses: { cloud, triangle } });
  const chips = all(tree, cls('chip'));
  assert.equal(chips.length, doc.providers.length);
  for (const c of chips) {
    const t = textOf(c);
    const want = TRIANGLE_KINDS.includes(c.attrs['data-kind']) ? triangle : cloud;
    assert.ok(t.includes(want.label) && t.includes('never run live · your hands'), t);
    assert.ok(['side', 'mirror'].includes(c.attrs['data-role']));
    assert.ok(t.includes(c.attrs['data-role'] === 'side' ? '1 vote' : '0 votes'), t);
  }
  assert.equal(all(tree, tid('providers-skipped')).length, 0);
  assert.match(textOf(tree[tree.length - 1]), /Swarm and Filecoin are the other two sides/);
  // no status rows → the honest default, never an invented word
  assert.deepEqual(cloudStatusOf(null), { label: NO_STATUS, cls: 'other', text: '' });
  assert.deepEqual(triangleStatusOf({ rows: [] }), { label: NO_STATUS, cls: 'other', text: '' });
  assert.ok(textOf(renderProviders(view, { h })[0]).includes(NO_STATUS));
  // refusals
  assert.match(providersView('{not json').refused, /not JSON/);
  assert.match(providersView({ spec: 'x', providers: [] }).refused, /not an ohana-cloud-providers\/0\.2 registry/);
  const odd = providersView({ spec: PROVIDERS_SPEC, providers: [doc.providers[0], { kind: 'weird', display: 'X', class: 'magic' }, { kind: 'NO CAPS', display: 'Y', class: 'private-cloud' }] });
  assert.deepEqual([odd.items.length, odd.skipped], [1, 2]);
  assert.match(textOf(all(renderProviders(odd, { h }), tid('providers-skipped'))[0]), /^2 rows of the registry could not be understood and are not shown\./);
});

test('the rent line is COMPUTED from data/costs.json (L17): every figure from the file’s inputs and formulas, the read time and the measuring time shown, every source linked; the totals agree with the sheet’s to the cent; a file with no inputs is refused; a typed total cannot be smuggled in', () => {
  const doc = JSON.parse(costsText);
  assert.equal(doc.spec, COSTS_SPEC);
  const v = costView(costsText);
  assert.equal(v.refused, null);
  // the sheet of 21 Dec 2026 (an internal receipt): Swarm ≈ $0.42/GiB-month · Filecoin $2.50/TiB-month + $0.12/data set · Storj $7/TB-month → memory ≈ $0.55, everything ≈ $8.73
  assert.equal(usd(v.perGib.swarm), '$0.42');
  assert.equal(usd(v.classes.memory.total), '$0.55');
  assert.equal(usd(v.classes.everything.total), '$8.73');
  assert.equal(usd(v.classes.memory.totalByCard), '$5.54', 'by card, Storj’s $5 floor replaces its cents');
  assert.equal(usd(v.arweave.usdPerGibOnce), '$23.67', 'the Arweave ticket, computed from winston and the AR price — considered, not wired');
  assert.ok(v.sources.length >= 4 && v.sources.every((s) => /^https:\/\//.test(s.url) && s.read));
  const tree = renderCost(v, { h });
  const line = textOf(all(tree, tid('cost-line'))[0]);
  assert.match(line, /^≈ \$0\.55 a month for the ʻohana’s memory \(≈ 1 GiB\) · ≈ \$8\.73 a month for everything, every video included \(≈ 20 GiB\) — of which swarm \$0\.42 · filecoin \$0\.12 · storj \$0\.01 for the memory; Storj paid in USDC — by card its \$5\.00 monthly floor makes the memory ≈ \$5\.54\.$/);
  const meta = textOf(all(tree, tid('cost-meta'))[0]);
  assert.match(meta, /prices read 2026-12-21 08:52Z and sizes measured 2026-12-21 08:55Z/);
  assert.match(meta, /re-read before buying/);
  assert.match(meta, /Arweave was considered .* not wired: pay once ≈ \$23\.67 per GiB/);
  const links = all(tree, (n) => n.tag === 'a');
  assert.equal(links.length, v.sources.length);
  for (const a of links) assert.equal(a.attrs.rel, 'noopener noreferrer');
  // the numbers come from the inputs: double the BZZ price → double Swarm's share
  const twice = JSON.parse(costsText); twice.sides.swarm.inputs.bzz_usd *= 2;
  assert.equal(Math.round(costView(twice).perGib.swarm * 1e6), Math.round(v.perGib.swarm * 2 * 1e6));
  // a typed total is ignored: the view has no field for it
  const typed = JSON.parse(costsText); typed.total_usd_month = 0.01; typed.sizes.classes.memory.total = 0.01;
  assert.equal(usd(costView(typed).classes.memory.total), '$0.55');
  // refusals
  assert.match(costView('{nope').refused, /not JSON/);
  assert.match(costView({ spec: 'x' }).refused, /not an ohana-cost-reading\/0\.1 reading/);
  const noInputs = JSON.parse(costsText); delete noInputs.sides.storj.inputs;
  assert.match(costView(noInputs).refused, /no inputs/);
  const bad = JSON.parse(costsText); bad.sides.filecoin.inputs.usd_per_tib_month_per_copy = 'cheap';
  assert.match(costView(bad).refused, /is not a number/);
  assert.match(textOf(renderCost(costView('{nope'), { h })[0]), /No figure is shown/);
  assert.equal((line + meta).match(HONEST_RE), null);
});

test('the post-quantum block (L26): exactly the permitted sentence, what it protects and what it does not, the browsers line (no browser is named in this file: the runner would take it for a browser test) with the twin’s honest refusal, the probe mount, the spec and law links — and none of the forbidden words anywhere in the section, the module words, parts.json or the demo', () => {
  const pq = html.slice(html.indexOf('id="pq"'), html.indexOf('id="thirds-honest"'));
  assert.ok(pq.includes('post-quantum ready — hybrid classical + NIST FIPS 203/204 (ML-KEM-768 + X25519 for key wraps, ML-DSA-65 + Ed25519 for signatures; both halves must verify)'), 'the exact permitted sentence');
  for (const w of ['That is the whole claim', 'What it protects', 'harvest now, decrypt later', 'What it does not', 'Metadata', 'Hedera’s own signatures', 'stolen key file', '155 and later have WebCrypto ML-KEM-768 and ML-DSA-65', 'pq-unsupported', 'classical half', 'Keys are made by the Reserve', 'legacy', 'spec/capsule-0.2/', 'spec/pq/', 'law L26']) assert.ok(pq.includes(w), `"${w}" in the block`);
  assert.match(pq, /<span id="pq-here" data-pq="probing">/);
  const texts = { section: visible(section), module: readFileSync(join(SITE, 'js/thirds.mjs'), 'utf8'), demo: demoSrc, parts: readFileSync(join(SITE, 'data/parts.json'), 'utf8'), costs: costsText };
  for (const [name, t] of Object.entries(texts)) {
    const problems = pqClaimProblems(t);
    assert.deepEqual(problems, [], `${name}: ${JSON.stringify(problems)}`);
    PQ_CLAIM_RE.lastIndex = 0;
    assert.equal(t.match(PQ_CLAIM_RE), null, `${name} never even mentions a forbidden claim`);
  }
  const st = pqStatusOf(status);
  assert.notEqual(st.label, NO_STATUS, 'docs/STATUS.md has the post-quantum readiness row');
  assert.match(st.text, /ML-KEM-768/);
  assert.match(demoSrc, /pqSupport\(\)/, 'the probe is the capsule-web twin’s own pqSupport(), never a typed answer');
  assert.match(demoSrc, /data-pq.*unsupported/, 'the page says plainly when the browser lacks the algorithms');
});

test('parts.json: the Memory-in-thirds part speaks v0.2 (the triangle, mirrors with zero votes, key destruction, rent) and names the v0.2 STATUS row; the Post-quantum part names its row; both rows exist in status.json', () => {
  const parts = JSON.parse(readFileSync(join(SITE, 'data/parts.json'), 'utf8'));
  const by = Object.fromEntries(parts.parts.map((p) => [p.id, p]));
  for (const w of ['Swarm, Filecoin, Storj', 'mirrors', 'zero votes', 'never the reverse', 'key destruction', 'lives as long as it is paid']) assert.ok(by.thirds.get.includes(w), w);
  assert.equal(by.thirds.spec, 'spec/thirds-0.2/');
  assert.deepEqual(by.thirds.rows, ['thirds — memory in', 'thirds v0.2']);
  assert.ok(by.pq && by.pq.rows.includes('post-quantum readiness'));
  assert.ok(parts.layers.find((l) => l.id === 'sanctuary').parts.includes('pq'));
  for (const p of [by.thirds, by.pq]) for (const key of p.rows) assert.ok(status.rows.some((r) => String(r.part).toLowerCase().includes(key.toLowerCase())), `status.json has a row for "${key}"`);
  assert.doesNotMatch(by['cloud-providers'].get, /home third/, 'the owner’s clouds are mirrors now, not a voting third');
});

test('the Layer B pill and the honest line read the status file: the thirds rows, the last real run’s numbers and the reserve row; without a run the line says so', () => {
  const ts = thirdsStatusOf(status);
  assert.notEqual(ts.label, NO_STATUS, 'docs/STATUS.md has the thirds row');
  assert.match(ts.text, /CANONICAL_3/);
  assert.match(triangleStatusOf(status).text, /MIRRORS|mirrors/);
  const line = textOf(testsLine(status, { h })[0]);
  const t = status.tests;
  assert.ok(line.includes(`${t.pass} pass / ${t.fail} fail`), line);
  assert.ok(line.includes(`commit ${String(t.commit).slice(0, 7)}`), line);
  assert.match(line, /No network copy has been written yet/);
  assert.match(line, /github\.com\/Open-Source-Orchestra\/ohana-sanctuary/);
  const a = all(testsLine(status, { h }), (n) => n.tag === 'a')[0];
  assert.equal(a.attrs.href, 'https://github.com/Open-Source-Orchestra/ohana-sanctuary');
  assert.equal(a.attrs.rel, 'noopener noreferrer');
  assert.match(textOf(testsLine({}, { h })[0]), /^No test run is recorded in this build/);
  assert.equal(line.match(HONEST_RE), null);
  assert.equal(SPEC, vectors.spec);
  assert.equal(SPEC_V2, roles.spec);
});
