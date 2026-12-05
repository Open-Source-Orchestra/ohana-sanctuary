// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// registry.test.mjs — the registry and the art law, on the files (offline, no browser):
//   · registry ↔ files: every member's art exists (own: art/<id>.svg · wallet-friends: their art.mjs / the fox), every art/*.svg belongs to a member, the reused friends keep the
//     names of packages/wallet-friends/friends.json, family.js and family.css are exactly what tools/build.mjs produces
//   · every member: a name with its meaning, a personality line, "what I do" tied to a doc that EXISTS in the repository, one lesson, doors that the registry knows, an emoji
//   · size caps: every own art/<id>.svg ≤ 8 KB (Nalu, reused as drawn, carries his own declared cap); src/family.css ≤ 8 KB
//   · no external URL used as a resource anywhere in family.js, family.css, art/, src/, demo/ (xmlns and comments excepted); no fetch, no import(), no <script>/<image>/<foreignObject> in an svg
//   · compositor law: every @keyframes in src/family.css animates only transform/opacity; no requestAnimationFrame CALL in family.js (a comment that says "0 rAF" is not a call)
//   · reduced motion: src/family.css carries a prefers-reduced-motion block that stops every animation and transition
//   · every own svg: the moving groups the family CSS expects, a 200×200 viewBox (Nalu keeps the scene's own), a not-affiliated / original-character comment, the machine line
//   · the ✕ (of-x, ≥ 44 px) · the machines line · the family line · the KAAAK canon call and lore
//   · NOTICE: a not-affiliated clause is carried for every friend inspired by a wallet (wallet-friends' NOTICE, referenced), and an original-character line for every own drawing
//   · MUTATION TWINS: each checker, handed a broken text in memory, flags it
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build, PKG, WF, inlineSvg } from '../tools/build.mjs';

const REPO = join(PKG, '..', '..');
const read = (rel) => readFileSync(join(PKG, rel), 'utf8');
const size = (rel) => statSync(join(PKG, rel)).size;
const reg = JSON.parse(read('family.json'));
const wfManifest = JSON.parse(readFileSync(join(WF, 'friends.json'), 'utf8'));
const OWN = readdirSync(join(PKG, 'art')).filter((f) => f.endsWith('.svg')).map((f) => f.replace(/\.svg$/, '')).sort();
const KB = 1024;
const MOVERS = ['wf-shadow', 'wf-body', 'wf-head', 'wf-eyes', 'wf-arm', 'wf-shield', 'wf-mouth', 'wf-mouth-open'];

// ── the checkers (pure, so the mutation twins can feed them broken text) ──
export const stripComments = (s) => s.replace(/<!--[\s\S]*?-->/g, '').replace(/\/\*[\s\S]*?\*\//g, '').split('\n').filter((l) => !/^\s*\/\//.test(l)).join('\n');
export function externalRequests(text) {
  const t = stripComments(text).replace(/xmlns(?::\w+)?="[^"]*"/g, '');
  const hits = [];
  for (const re of [/url\(\s*['"]?https?:/gi, /\b(?:href|src|xlink:href|action)\s*=\s*['"]https?:/gi, /@import\b/gi, /\bfetch\s*\(/g, /\bimport\s*\(\s*['"]https?:/g, /\bnew\s+(?:XMLHttpRequest|WebSocket|EventSource|Image)\s*\(/g, /\bnavigator\.sendBeacon\b/g]) {
    const m = t.match(re); if (m) hits.push(...m);
  }
  return hits;
}
export const svgForbidden = (svg) => stripComments(svg).match(/<(?:script|image|foreignObject)\b/gi) || [];
export function keyframeViolations(css) {
  const bad = [];
  for (const m of stripComments(css).matchAll(/@keyframes\s+([\w-]+)\s*\{((?:[^{}]*\{[^{}]*\})*)\s*\}/g)) {
    for (const p of m[2].matchAll(/([a-z-]+)\s*:/g)) if (!['transform', 'opacity', 'animation-timing-function'].includes(p[1])) bad.push(m[1] + ':' + p[1]);
  }
  return bad;
}
export function reducedMotionOk(css) {
  const m = /@media\s*\(prefers-reduced-motion\s*:\s*reduce\)\s*\{([\s\S]*?)\n\}/.exec(stripComments(css));
  return !!(m && /animation\s*:\s*none\s*!important/.test(m[1]) && /transition\s*:\s*none\s*!important/.test(m[1]));
}
export const rafCalls = (js) => (stripComments(js).match(/requestAnimationFrame\s*\(/g) || []).length;
export const missingMovers = (svg) => MOVERS.filter((c) => !new RegExp('class="[^"]*\\b' + c + '\\b').test(svg));
export const xTarget = (css) => { const m = /\.of-x\{([^}]*)\}/.exec(css); const px = (k) => { const r = new RegExp(k + ':(\\d+)px').exec(m ? m[1] : ''); return r ? Number(r[1]) : 0; }; return Math.min(px('min-width'), px('min-height')); };

describe('ohana-family · registry ↔ files', () => {
  it('family.js and family.css are exactly what tools/build.mjs produces (run `node tools/build.mjs` after editing)', async () => {
    const b = await build();
    assert.equal(read('family.js'), b.js, 'family.js is in sync');
    assert.equal(read('family.css'), b.css, 'family.css is in sync');
  });
  it('every member has art; every own svg belongs to a member; the reused friends keep their wallet-friends names', () => {
    const own = [];
    for (const [id, m] of Object.entries(reg.members)) {
      const [from, aid] = String(m.art).split(':');
      if (from === 'own') { assert.ok(existsSync(join(PKG, 'art', aid + '.svg')), id + ': art/' + aid + '.svg'); own.push(aid); }
      else if (from === 'wallet-friends') {
        assert.ok(wfManifest.friends[aid], id + ': wallet-friends knows ' + aid);
        assert.equal(m.name, wfManifest.friends[aid].name, id + ': the same name as in wallet-friends');
        assert.equal(m.kind, wfManifest.friends[aid].kind, id + ': the same kind as in wallet-friends');
        assert.ok(aid === 'kujo' ? existsSync(join(WF, 'art', 'kujo', 'fox.js')) : existsSync(join(WF, 'art', aid + '.svg')), id + ': the wallet-friends drawing exists');
      } else assert.fail(id + ': unknown art source ' + m.art);
    }
    assert.deepEqual(own.sort(), OWN, 'every art/*.svg belongs to a member');
    for (const id of Object.keys(wfManifest.friends)) assert.ok(reg.members[id], 'every wallet friend is in the family: ' + id);
  });
  it('every member: name + meaning, personality, what-I-do tied to a doc that exists, one lesson, known doors, an emoji; pages never empty', () => {
    for (const [id, m] of Object.entries(reg.members)) {
      for (const k of ['name', 'meaning', 'kind', 'personality', 'does', 'doc', 'lesson', 'emoji', 'art']) assert.ok(typeof m[k] === 'string' && m[k].trim(), id + '.' + k);
      assert.ok(existsSync(join(REPO, m.doc)), id + ': doc exists in the repository: ' + m.doc);
      assert.ok(!/^https?:/.test(m.doc) && !m.doc.includes('..'), id + ': doc is repo-relative');
      assert.ok(Array.isArray(m.pages) && m.pages.length, id + ': lives on at least a door');
      for (const p of m.pages) assert.ok(reg.doors[p], id + ': known door ' + p);
      assert.ok(!/\n/.test(m.does) && !/\n/.test(m.lesson), id + ': one line each');
    }
    assert.ok(reg.members.kaaak.call === "KAAAK!!! I'M KAAAK — KICK ASS AGENT ASSISTANT KIT", 'the crow\'s call is canon');
    assert.match(reg.members.kaaak.lore, /crow assistant since he first started building agents/, 'the crow\'s lore is canon');
    assert.match(reg.machine, /machines of the ʻohana/); assert.match(reg.line, /positive-sum/); assert.match(reg.credit, /CC BY-SA 4\.0/);
  });
});

describe('ohana-family · the art law on the files', () => {
  it('size caps: own art ≤ 8 KB (Nalu: his declared cap, reused as drawn), src/family.css ≤ 8 KB', () => {
    for (const id of OWN) {
      const m = Object.values(reg.members).find((x) => x.art === 'own:' + id);
      const cap = m.reused && m.reused.cap ? m.reused.cap : 8 * KB;
      assert.ok(size('art/' + id + '.svg') <= cap, id + '.svg ≤ ' + cap + ' (' + size('art/' + id + '.svg') + ')');
      if (m.reused) assert.match(m.reused.from, /reused as drawn/, id + ' says it is reused');
    }
    assert.ok(size('src/family.css') <= 8 * KB, 'family.css source ≤ 8 KB');
  });
  it('zero external requests, no script/image/foreignObject in any drawing, no requestAnimationFrame call', () => {
    for (const rel of ['family.js', 'family.css', 'src/family.src.js', 'src/family.css', 'demo/index.html', ...OWN.map((id) => 'art/' + id + '.svg')]) {
      assert.deepEqual(externalRequests(read(rel)), [], rel + ': no external resource');
    }
    for (const id of OWN) assert.deepEqual(svgForbidden(read('art/' + id + '.svg')), [], id + ': no script/image/foreignObject');
    assert.equal(rafCalls(read('family.js')), 0, 'no requestAnimationFrame call in family.js');
  });
  it('compositor law + reduced motion in src/family.css', () => {
    assert.deepEqual(keyframeViolations(read('src/family.css')), []);
    assert.ok(reducedMotionOk(read('src/family.css')), 'a prefers-reduced-motion block stops every animation and transition');
    assert.ok(reducedMotionOk(read('family.css')), 'the built stylesheet too');
  });
  it('every own svg: the moving groups, the viewBox, an original-character comment and the machine line', () => {
    for (const id of OWN) {
      const svg = read('art/' + id + '.svg');
      assert.deepEqual(missingMovers(svg), [], id + ': movers');
      assert.ok(id === 'nalu' ? /viewBox="0 0 260 220"/.test(svg) : /viewBox="0 0 200 200"/.test(svg), id + ': viewBox');
      assert.match(svg, /original character|REUSED AS DRAWN/i, id + ': says it is an original character (or reused as drawn)');
      assert.match(svg, /not a logo of anyone/, id + ': not a logo of anyone');
      assert.match(svg, /a drawing made by machines of the ʻohana/, id + ': the machine line');
      assert.match(svg, /data-friend="/, id + ': data-friend');
    }
  });
  it('the ✕ is a 44 px target; the machines line and the family line are in the runtime', () => {
    assert.ok(xTarget(read('src/family.css')) >= 44, 'of-x ≥ 44 px');
    const src = read('src/family.src.js');
    assert.match(src, /class="of-x" aria-label="close the family">✕</);
    assert.match(src, /the ʻohana are machines and say so/);
  });
  it('NOTICE: the not-affiliated clause for every reused friend (via wallet-friends) and an original-character line for every own drawing', () => {
    const notice = read('NOTICE');
    assert.match(notice, /packages\/wallet-friends\/NOTICE/, 'points at the wallet friends\' clauses');
    for (const id of OWN) assert.ok(notice.includes(reg.members[Object.keys(reg.members).find((k) => reg.members[k].art === 'own:' + id)].name), 'NOTICE names ' + id);
    assert.match(notice, /not affiliated/i);
  });
});

describe('ohana-family · mutation twins (the same checkers flag broken text)', () => {
  it('external request, rAF, a keyframe on `left`, a reduced-motion block that forgets transitions, a drawing without its head, a small ✕', () => {
    assert.ok(externalRequests('<svg><image href="https://x.example/a.png"/></svg>').length, 'an <image> with a URL');
    assert.deepEqual(svgForbidden('<svg><script>1</script><!-- <image> --></svg>'), ['<script'], 'a script in a drawing (a comment is not)');
    assert.ok(externalRequests('const a = fetch("https://x.example")').length, 'a fetch');
    assert.ok(externalRequests('@import url(https://x.example/a.css);').length, 'an @import');
    assert.equal(externalRequests('<svg xmlns="http://www.w3.org/2000/svg"><!-- https://x.example --></svg>').length, 0, 'xmlns and comments are not requests');
    assert.equal(rafCalls('// 0 requestAnimationFrame\nconst x = 1; requestAnimationFrame(tick);'), 1, 'a call counts; a comment does not');
    assert.deepEqual(keyframeViolations('@keyframes a{0%{left:0}100%{left:10px}}'), ['a:left', 'a:left']);
    assert.equal(reducedMotionOk('@media (prefers-reduced-motion:reduce){\n  .x *{animation:none!important}\n}'), false, 'transitions forgotten');
    assert.equal(reducedMotionOk(read('src/family.css').replace('transition:none!important', '')), false);
    const broken = read('art/kani.svg').replace('class="wf-head"', 'class="head"');
    assert.deepEqual(missingMovers(broken), ['wf-head']);
    assert.ok(xTarget('.of-x{min-width:30px;min-height:44px}') < 44);
  });
  it('the build refuses an svg that belongs to nobody and a member whose art is missing', async () => {
    const { mkdtempSync, cpSync, writeFileSync, rmSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const t = mkdtempSync(join(tmpdir(), 'of-mut-'));
    try {
      cpSync(PKG, t, { recursive: true, filter: (s) => !s.includes('node_modules') });
      writeFileSync(join(t, 'art', 'ghost.svg'), inlineSvg('<svg/>'));
      await assert.rejects(build(t), /belongs to no member/);
      rmSync(join(t, 'art', 'ghost.svg'));
      const r = JSON.parse(readFileSync(join(t, 'family.json'), 'utf8')); r.members.kani.art = 'own:nobody'; writeFileSync(join(t, 'family.json'), JSON.stringify(r));
      await assert.rejects(build(t), /ENOENT|nobody/);
    } finally { rmSync(t, { recursive: true, force: true }); }
  });
});
