// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// art.test.mjs — the art law, checked on the files (offline, no browser):
//   · size caps: every art/<friend>.svg ≤ 8 KB; friends.css and picker.css ≤ 8 KB each (the fox, reused as drawn, has its own cap: fox.css ≤ 8 KB, fox.js ≤ 32 KB, and is listed as reused)
//   · reduced motion: friends.css and fox.css carry a prefers-reduced-motion block that stops every animation and transition
//   · compositor law: every @keyframes rule animates ONLY transform and/or opacity; no requestAnimationFrame anywhere in src/, art/, demo/
//   · zero external requests: no http(s) URL used as a resource (url(), href=, src=, @import, fetch, import(...http)) in art/, src/, demo/ — xmlns and comments excepted
//   · no <script>, no <foreignObject>, no <image>, no <use href="http in any svg; no ids (so several friends share a page with no collisions)
//   · every svg: a 0 0 200 200 viewBox, the moving groups the CSS expects (.wf-body .wf-head .wf-eyes .wf-arm .wf-shield .wf-shadow), a not-affiliated comment
//   · the ✕ exists (picker source + picker.css .wf-x ≥ 44 px) · the scam-shield text is present · the family line and the machine line are present
//   · manifest ↔ files: every friend's art exists; every svg belongs to a friend; src/art.mjs is exactly what tools/build-art.mjs produces
//   · lessons.json shape; every friend's `teaches` ids exist; the teacher carries every lesson
//   · NOTICE: a not-affiliated clause for every inspired friend naming its company
//   · MUTATION TWINS: the checkers, handed a broken file in memory, flag it
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildArt } from '../tools/build-art.mjs';
import { checkLessons, looksLikeSeedAsk, lessonsFor } from '../src/teach.mjs';
import { checkManifest } from '../src/picker.mjs';

const PKG = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => readFileSync(join(PKG, rel), 'utf8');
const size = (rel) => statSync(join(PKG, rel)).size;
const manifest = JSON.parse(read('friends.json'));
const lessons = JSON.parse(read('src/lessons.json'));
const SVGS = readdirSync(join(PKG, 'art')).filter((f) => f.endsWith('.svg')).sort();
const KB = 1024;

// ── the checkers (pure, so the mutation twins can feed them broken text) ──
export const stripComments = (s) => s.replace(/<!--[\s\S]*?-->/g, '').replace(/\/\*[\s\S]*?\*\//g, '').split('\n').filter((l) => !/^\s*\/\//.test(l)).join('\n');
export function externalRequests(text) {
  const t = stripComments(text).replace(/xmlns(?::\w+)?="[^"]*"/g, '');
  const hits = [];
  for (const re of [/url\(\s*['"]?https?:/gi, /\b(?:href|src|xlink:href|action)\s*=\s*['"]https?:/gi, /@import\b/gi, /\bfetch\s*\(/g, /\bimport\s*\(\s*['"]https?:/g, /\bnew\s+(?:XMLHttpRequest|WebSocket|EventSource)\b/g, /navigator\.sendBeacon/g, /<link[^>]+href=['"]https?:/gi, /<script[^>]+src=['"]https?:/gi, /<img[^>]+src=['"]https?:/gi]) {
    const m = t.match(re); if (m) hits.push(...m);
  }
  return hits;
}
export function keyframeProblems(css) {
  const out = [];
  const re = /@keyframes\s+([\w-]+)\s*\{((?:[^{}]*\{[^{}]*\})*)\s*\}/g;
  let m;
  while ((m = re.exec(css))) {
    const body = m[2];
    const props = [...body.matchAll(/([a-z-]+)\s*:/g)].map((x) => x[1]);
    for (const p of props) if (p !== 'transform' && p !== 'opacity') out.push(`${m[1]}: animates ${p}`);
  }
  return out;
}
export const hasReducedMotionStop = (css) => /@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{[^}]*\{[^}]*animation:\s*none\s*!important/.test(css);
export const forbiddenSvg = (svg) => [/<script/i, /<foreignObject/i, /<image/i, /<iframe/i, /\bid\s*=/, /on[a-z]+\s*=/i, /javascript:/i].filter((re) => re.test(stripComments(svg))).map(String);
const REQUIRED_GROUPS = ['wf-shadow', 'wf-body', 'wf-head', 'wf-eyes', 'wf-arm', 'wf-shield'];
export const missingGroups = (svg) => REQUIRED_GROUPS.filter((c) => !new RegExp(`class="[^"]*\\b${c}\\b`).test(svg));

describe('wallet-friends · art law', () => {
  it('every friend drawn this week is ≤ 8 KB; the style sheets ≤ 8 KB each; the fox, reused as drawn, within its own caps', () => {
    assert.ok(SVGS.length >= 6, 'at least the six friends of the spec: ' + SVGS.join(', '));
    for (const f of SVGS) assert.ok(size('art/' + f) <= 8 * KB, `${f} is ${size('art/' + f)} bytes`);
    assert.ok(size('art/friends.css') <= 8 * KB, 'friends.css ' + size('art/friends.css'));
    assert.ok(size('art/picker.css') <= 8 * KB, 'picker.css ' + size('art/picker.css'));
    assert.ok(size('art/kujo/fox.css') <= 8 * KB && size('art/kujo/fox.js') <= 32 * KB, 'the fox as drawn');
    assert.match(manifest.friends.kujo.reused, /reused as drawn, not redrawn/);
  });

  it('reduced motion → no animation rule stays active (friends.css and fox.css); the shield still shows by opacity', () => {
    const css = read('art/friends.css');
    assert.ok(hasReducedMotionStop(css), 'friends.css stops every animation under prefers-reduced-motion');
    assert.match(css, /prefers-reduced-motion:reduce\)\s*\{[\s\S]*transition:none!important/);
    assert.match(css, /prefers-reduced-motion:reduce\)\s*\{[\s\S]*\[data-state=shield\] \.wf-shield\{opacity:1/);
    assert.ok(hasReducedMotionStop(read('art/kujo/fox.css')), 'fox.css too');
  });

  it('compositor law: every keyframe animates only transform/opacity; no requestAnimationFrame in src/ art/ demo/', () => {
    assert.deepEqual(keyframeProblems(read('art/friends.css')), []);
    assert.deepEqual(keyframeProblems(read('art/kujo/fox.css')), []);
    for (const dir of ['src', 'art', 'demo', 'art/kujo', 'onboard']) for (const f of readdirSync(join(PKG, dir))) {
      const p = join(dir, f); if (statSync(join(PKG, p)).isDirectory()) continue;
      assert.ok(!/requestAnimationFrame|setInterval\s*\(/.test(stripComments(read(p))), `${p} has no frame loop`);
    }
  });

  it('zero external requests in art/, src/, demo/ (xmlns and comments excepted); the demo CSP forbids connections', () => {
    for (const dir of ['src', 'art', 'demo', 'art/kujo', 'onboard']) for (const f of readdirSync(join(PKG, dir))) {
      const p = join(dir, f); if (statSync(join(PKG, p)).isDirectory()) continue;
      assert.deepEqual(externalRequests(read(p)), [], p);
    }
    const html = read('demo/index.html');
    assert.match(html, /connect-src 'self'/, 'only its own origin (the JSON modules), never a third party');
    assert.match(html, /default-src 'none'/);
    assert.ok(!/https?:/.test(html.match(/Content-Security-Policy" content="([^"]*)"/)[1]), 'no host in the CSP');
    assert.ok(!/<(?:script|link|img)[^>]+(?:src|href)="https?:/.test(html), 'the demo loads only its own files');
  });

  it('every svg: 200×200 viewBox, the groups the CSS moves, no script/image/id/handlers, a not-affiliated or ʻohana-own comment', () => {
    for (const f of SVGS) {
      const svg = read('art/' + f);
      assert.match(svg, /viewBox="0 0 200 200"/, f);
      assert.deepEqual(missingGroups(svg), [], f + ' groups');
      assert.deepEqual(forbiddenSvg(svg), [], f + ' forbidden');
      assert.match(svg, /not affiliated|the ʻohana's own|an original character of the ʻohana/, f + ' states its independence');
      assert.match(svg, /a drawing made by machines of the ʻohana/, f + ' says it is made by machines (L7)');
      // REUSE-IgnoreStart — the test QUOTES a tag (BUILD-RULES: quoted tags go between the ignore markers)
      assert.match(svg, /SPDX-License-Identifier: CC-BY-SA-4\.0/, f + ' licence');
      // REUSE-IgnoreEnd
    }
    assert.match(read('art/po.svg'), /wf-eye-o[\s\S]*wf-eye-k[\s\S]*wf-eye-x/, 'Pō spells O K X with plain strokes');
  });

  it('the ✕ exists and is a 44 px target; the picker is in flow (position static), never fixed', () => {
    assert.match(read('src/picker.mjs'), /CLOSE_GLYPH = '✕'/);
    assert.match(read('src/picker.mjs'), /class: 'wf-x'[^\n]*text: CLOSE_GLYPH/);
    const css = read('art/picker.css');
    assert.match(css, /\.wf-x\{[^}]*min-width:44px;min-height:44px/);
    assert.match(css, /\.wf-picker,\.wf-teach\{[^}]*position:static/);
    assert.ok(!/position:\s*fixed/.test(css) && !/position:\s*fixed/.test(read('art/friends.css')), 'nothing of ours floats over a page');
  });

  it('the scam-shield text, the family line and the machine line are present and shared', () => {
    assert.match(lessons.scam.shieldLine, /Never type your seed phrase or private key/);
    assert.match(lessons.scam.verdict, /That was the whole scam/);
    assert.ok(looksLikeSeedAsk(lessons.scam.popupText));
    assert.equal(lessons.line, manifest.line);
    assert.match(manifest.line, /^Ethereum is positive-sum — built by and for everyone\.$/);
    assert.equal(manifest.machine, 'a drawing made by machines of the ʻohana');
    assert.match(read('demo/index.html'), /Ethereum is positive-sum — built by and for everyone/);
    assert.match(read('demo/index.html'), /drawing made by machines of the ʻohana/);
    assert.match(read('art/friends.css'), /\[data-state=shield\] \.wf-shield\{opacity:1/);
  });

  it('manifest ↔ files: every friend has its art file, every svg is a friend, src/art.mjs is in sync with tools/build-art.mjs', () => {
    assert.deepEqual(checkManifest(manifest), []);
    for (const [id, f] of Object.entries(manifest.friends)) assert.ok(existsSync(join(PKG, f.art)), `${id}: ${f.art}`);
    const ids = new Set(Object.keys(manifest.friends));
    for (const f of SVGS) assert.ok(ids.has(f.replace(/\.svg$/, '')), f + ' belongs to a friend');
    assert.equal(read('src/art.mjs'), buildArt(PKG), 'run: node tools/build-art.mjs');
    const inspired = Object.values(manifest.friends).filter((f) => f.inspiredBy);
    assert.ok(inspired.length >= 5, 'the five named friends at least');
  });

  it('lessons.json: shape; every friend teaches ≥ 2 existing lessons; the teacher carries every lesson; the five fox lessons are there', () => {
    assert.deepEqual(checkLessons(lessons), []);
    const ids = new Set(lessons.lessons.map((l) => l.id));
    for (const [id, f] of Object.entries(manifest.friends)) {
      assert.ok(f.teaches.length >= 2, id);
      for (const t of f.teaches) assert.ok(ids.has(t), `${id} teaches "${t}" which exists`);
      assert.equal(lessonsFor(f, lessons).length, f.teaches.length);
    }
    assert.deepEqual([...manifest.friends[manifest.teacher].teaches].sort(), [...ids].sort(), 'Kumu teaches everything');
    for (const id of ['wallet', 'seed', 'key', 'signing', 'firstday']) assert.ok(ids.has(id), 'fox lesson ' + id);
    for (const l of lessons.lessons) for (const s of [l.title, ...l.body, l.says, l.quiz.q]) assert.ok(!/forever|guarantee|permanent|zero[- ]knowledge/i.test(s), 'honest strings: ' + l.id);
  });

  it('NOTICE: a not-affiliated clause for every inspired friend, naming it; the fox and the lessons credited as reused', () => {
    const n = read('NOTICE');
    for (const f of Object.values(manifest.friends).filter((x) => x.inspiredBy)) {
      const re = new RegExp(`${f.name.replace(/[ʻ]/g, '.?')}[^\\n]*inspired by ${f.inspiredBy.split(' /')[0].replace(/[()]/g, '\\$&')}[^\\n]*(?:Not affiliated with or endorsed by|Not made, sponsored, reviewed, affiliated with or endorsed by)`);
      assert.match(n, re, f.name);
      assert.match(n, /Renamed or removed the same day if asked/);
    }
    assert.match(n, /Reused as drawn,\s*not redrawn/);
    assert.match(n, /Built on ʻOhana Sanctuary by Open Source Orchestra: Shaka Lei Kaumaka & the AI ʻohana \(https:\/\/opensourceorchestra\.org\)/);
    assert.match(n, /no @metamask\/sdk, no @walletconnect/);
  });

  describe('mutation twins — the checkers flag a broken file', () => {
    it('a keyframe that animates width, or left, is flagged', () => {
      assert.deepEqual(keyframeProblems('@keyframes a{0%{transform:scale(1)}50%{width:10px}}'), ['a: animates width']);
      assert.deepEqual(keyframeProblems('@keyframes b{from{left:0;opacity:1}to{left:4px}}'), ['b: animates left', 'b: animates left']);
    });
    it('an external url(), href, @import, fetch or import(https) is flagged; xmlns and comments are not', () => {
      assert.equal(externalRequests('<svg xmlns="http://www.w3.org/2000/svg"><!-- https://x --></svg>').length, 0);
      for (const bad of ['.a{background:url(https://x/y.png)}', '<a href="https://x">', '@import "x.css";', 'fetch("/x")', 'import("https://cdn/x.mjs")', '<image href="https://x/y.svg"/>'.replace('<image', '<img src="https://x" data-x="').replace(' href="https://x/y.svg"/>', '">')]) assert.ok(externalRequests(bad).length > 0, bad);
    });
    it('a reduced-motion block without animation:none!important does not count; a missing one does not count', () => {
      assert.equal(hasReducedMotionStop('@media (prefers-reduced-motion:reduce){.x{opacity:1}}'), false);
      assert.equal(hasReducedMotionStop('.x{animation:none!important}'), false);
      assert.equal(hasReducedMotionStop('@media (prefers-reduced-motion:reduce){.wf *{animation:none!important}}'), true);
    });
    it('an svg with a <script>, an id, or an onload is flagged; a friend without its shield group is flagged', () => {
      assert.ok(forbiddenSvg('<svg><script>1</script></svg>').length > 0);
      assert.ok(forbiddenSvg('<svg><g id="x"/></svg>').length > 0);
      assert.ok(forbiddenSvg('<svg onload="x()"/>').length > 0);
      assert.deepEqual(missingGroups(read('art/kai.svg').replace('class="wf-shield"', 'class="wf-nothing"')), ['wf-shield']);
    });
    it('a lessons file with two correct answers, or a popup that is not a seed ask, is refused; a manifest friend with one lesson is refused', () => {
      const two = structuredClone(lessons); two.lessons[0].quiz.options.forEach((o) => { o.correct = true; });
      assert.ok(checkLessons(two).some((p) => /exactly one correct/.test(p)));
      const soft = structuredClone(lessons); soft.scam.popupText = 'Please continue.';
      assert.ok(checkLessons(soft).some((p) => /seed ask/.test(p)));
      const one = structuredClone(manifest); one.friends.kai.teaches = ['gas'];
      assert.ok(checkManifest(one).some((p) => /at least two lessons/.test(p)));
    });
  });
});
