// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// The preview's own words and files obey the kit's laws: honest strings (L6) · no static counts (L17) · names in full (L20) · credit and both licences (L15)
// · literal colours only · SPDX on every file we wrote · noindex on every page · nothing loads from another origin.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { FORBIDDEN_CLAIMS, CREDIT_LINE } from '../../site/vendor/door-kit/constants.mjs';
import { SITE } from './helpers/paths.mjs';
import { SITE_CSP } from '../../tools/build-site.mjs';
import * as kit from '../../site/vendor/door-kit/index.mjs';

const walk = (dir, out = []) => { for (const n of readdirSync(dir).sort()) { const p = join(dir, n); statSync(p).isDirectory() ? walk(p, out) : out.push(p); } return out; };
const rel = (p) => relative(SITE, p);
const ours = walk(SITE).filter((p) => !/\/(vendor|previews|licenses|qa)\//.test(p));
const authoredJs = ours.filter((p) => /\/js\/[^/]+\.(js|mjs)$/.test(p));
const authoredCw = ours.filter((p) => /\/js\/cw\/[^/]+\.mjs$/.test(p));
const pages = ours.filter((p) => p.endsWith('.html'));
const docsPages = pages.filter((p) => /\/(blueprint|spec)\//.test(p));
const mine = pages.filter((p) => !docsPages.includes(p));
const read = (p) => readFileSync(p, 'utf8');
const visibleText = (html) => html.replace(/<script[\s\S]*?<\/script>/g, ' ').replace(/<style[\s\S]*?<\/style>/g, ' ').replace(/<!--[\s\S]*?-->/g, ' ').replace(/<svg[\s\S]*?<\/svg>/g, ' ').replace(/<[^>]+>/g, ' ').replace(/&nbsp;|&amp;|&#39;|&quot;/g, ' ');
const codeLines = (src) => src.split('\n').filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l));

test('honest strings (L6): none of the forbidden claims in the words we wrote (page, data, scripts)', () => {
  for (const p of [...mine, ...authoredJs, join(SITE, 'data/parts.json')]) {
    const text = p.endsWith('.html') ? visibleText(read(p)) : codeLines(read(p)).join('\n');
    for (const [re, word] of FORBIDDEN_CLAIMS) assert.doesNotMatch(text, re, `${rel(p)} claims "${word}"`);
  }
});

test('never a number we cannot prove (L17): the page text carries no counts of chains, tests, doors, agents, parts or files — those are read from data at run time', () => {
  const COUNT = /\b(\d+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|dozens?|hundreds?)\s+(chains?|tests?|doors?|agents?|packages?|parts?|files?|rows?|specs?|laws?|networks?|checks?|vectors?|hubs?)\b/i;
  for (const p of [...mine, join(SITE, 'data/parts.json')]) {
    const text = p.endsWith('.html') ? visibleText(read(p)) : read(p);
    const m = COUNT.exec(text);
    assert.equal(m, null, `${rel(p)} states a count: "${m && m[0]}"`);
  }
});

test('names (L20): “Open Source Orchestra” is written in full in prose; the abbreviation never appears in our pages', () => {
  for (const p of mine) assert.doesNotMatch(visibleText(read(p)), /\bOSO\b/, rel(p));
});

test('literal colours only: no CSS custom properties anywhere in our stylesheet', () => {
  const css = read(join(SITE, 'css/site.css'));
  assert.doesNotMatch(css, /var\(\s*--|(^|[;{\s])--[a-z-]+\s*:/m);
});

test('SPDX + copyright on every file we wrote', () => {
  for (const p of [...authoredJs, ...authoredCw, join(SITE, 'css/site.css'), ...mine]) {
    const head = read(p).split('\n').slice(0, 6).join('\n');
// REUSE-IgnoreStart
    assert.match(head, /SPDX-License-Identifier: (GPL-3\.0-or-later|CC-BY-SA-4\.0)/, rel(p));
// REUSE-IgnoreEnd
  }
  for (const p of authoredJs) assert.match(read(p).split('\n').slice(0, 4).join('\n'), /Copyright \(C\) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana/, rel(p));
});

test('every page: noindex, the credit line, both licences, the alpha notice — and nothing loads from another origin', () => {
  assert.ok(pages.length >= 8, `pages found: ${pages.length}`);
  for (const p of pages) {
    const html = read(p);
    assert.match(html, /<meta name="robots" content="noindex">/, `${rel(p)}: noindex`);
    assert.ok(html.replace(/&amp;/g, '&').includes(CREDIT_LINE), `${rel(p)}: the canonical credit line`);
    assert.match(html, /CC BY-SA 4\.0/, `${rel(p)}: words licence`);
    assert.match(html, /GPL-3\.0-or-later/, `${rel(p)}: code licence`);
    assert.match(html, /Alpha preview · synthetic data only · nothing deployed or connected to real memory/, `${rel(p)}: the honest notice`);
    assert.doesNotMatch(html, /<(script|link|img|iframe|source|video|audio|embed|object)\b[^>]*\b(src|href|data)=["']\s*(https?:)?\/\//i, `${rel(p)}: an external load`);
    assert.doesNotMatch(html, /@import|url\(\s*["']?https?:/i, `${rel(p)}: external css`);
  }
  assert.doesNotMatch(read(join(SITE, 'css/site.css')), /@import|url\(\s*["']?https?:/i);
});

test('our scripts never reach for the network on their own: no fetch of an absolute URL, no WebSocket, no sendBeacon, no XHR, no analytics', () => {
  for (const p of authoredJs) {
    const code = codeLines(read(p)).join('\n');
    assert.doesNotMatch(code, /\bnew\s+(WebSocket|EventSource|XMLHttpRequest)\b|sendBeacon|navigator\.connection|gtag\(|ga\(|_paq|plausible/, rel(p));
    assert.doesNotMatch(code, /\bfetch\(\s*['"`]https?:\/\//, `${rel(p)}: fetch of an absolute URL`);
    assert.doesNotMatch(code, /document\.cookie\s*=|\bMath\.random\b|\beval\(|new Function\(/, rel(p));
  }
});

test('no page frames another page of this site by URL: the host forbids it (frame-ancestors) — previews use srcdoc', () => {
  for (const p of mine) assert.doesNotMatch(read(p), /<iframe\b[^>]*\ssrc=/i, `${rel(p)}: an <iframe src> of our own page is refused by the live host; hand the frame its document (srcdoc) instead`);
});

test('SITE-10: every page we write carries ONE Content-Security-Policy — scripts from this site only (no inline, no eval), no plug-ins, no form posts — and the previews are sandboxed', () => {
  assert.ok(pages.length >= 8, 'index.html and the rendered docs: ' + pages.length);
  const dirs = Object.fromEntries(SITE_CSP.split(';').map((d) => d.trim().split(/\s+/)).map(([k, ...v]) => [k, v]));
  assert.deepEqual(dirs['script-src'], ["'self'"], 'scripts: this site only — no inline, no eval, no other origin');
  assert.deepEqual(dirs['default-src'], ["'self'"]);
  assert.deepEqual(dirs['object-src'], ["'none'"]);
  assert.deepEqual(dirs['form-action'], ["'none'"]);
  assert.deepEqual(dirs['base-uri'], ["'self'"], 'a <base> may only point at this site (the previews are handed their folder as a base; a frame inherits this policy)');
  assert.ok(!/unsafe-eval|https?:|\*/.test(SITE_CSP), 'no eval, no other origin, no wildcard');
  for (const p of pages) {
    const html = read(p);
    const metas = [...html.matchAll(/<meta\s+http-equiv="Content-Security-Policy"\s+content="([^"]*)"/g)].map((m) => m[1]);
    assert.deepEqual(metas, [SITE_CSP], `${rel(p)}: exactly one CSP meta, equal to the build's policy`);
    assert.ok(html.indexOf('Content-Security-Policy') < html.indexOf('<link'), `${rel(p)}: the policy comes before anything it governs`);
    assert.doesNotMatch(html, /<script(?![^>]*\bsrc=)(?![^>]*type="application\/json")[^>]*>/i, `${rel(p)}: an inline script would be refused by the policy`);
    assert.doesNotMatch(html, /\son[a-z]+\s*=\s*["']/i, `${rel(p)}: an inline event handler would be refused`);
  }
  const index = read(join(SITE, 'index.html'));
  const frames = [...index.matchAll(/<iframe\b[^>]*>/g)].map((m) => m[0]);
  assert.equal(frames.length, 2, 'the theater and the radio');
  for (const f of frames) {
    const sb = (f.match(/\ssandbox="([^"]*)"/) || [])[1];
    assert.ok(sb !== undefined, `an iframe without sandbox: ${f.slice(0, 80)}`);
    assert.deepEqual(sb.split(/\s+/).sort(), ['allow-same-origin', 'allow-scripts'], 'scripts and same-origin fetches only: no popups, no top navigation, no forms, no downloads, no modals');
  }
});

test('the wizard\'s tag box is never empty on first view: the markup already holds the first output — exactly what the kit writes for the form\'s defaults (so it cannot lie)', () => {
  const html = read(join(SITE, 'index.html'));
  const m = html.match(/<pre id="w-tag"[^>]*>([\s\S]*?)<\/pre>/);
  assert.ok(m && m[1].trim().length > 0, 'the tag box holds text before any script runs');
  const shown = m[1].replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&');
  const cfg = kit.makeConfig({ spec: kit.SPEC, site: { name: 'My Door', origin: 'https://example.org', emoji: '🌺', accent: '#e8c476', languages: ['en'], dir: '.' }, owner: { name: 'Alex', wallets: {} },
    frame: { enabled: true, host: 'cdn', pieces: ['ceremony', 'totem', 'chat', 'theater', 'radio', 'gift', 'signature', 'thanks'] }, agents: [], chat: { mode: 'local', hub: 'http://127.0.0.1:18400' }, gift: { chains: [...kit.DEFAULT_CHAINS] },
    sanctuary: { enabled: false }, pit: { enabled: false }, theater: { enabled: false }, radio: { enabled: false } });
  const built = kit.buildKit(cfg, { level: 0, frames: 'cdn', today: '2026-11-28', facts: {} });
  assert.ok(built.ok, JSON.stringify(built.errors));
  assert.equal(shown, built.report.tag, 'the placeholder is the kit\'s own output for the defaults of the form — change the kit and this test says to change the markup');
});

test('index.html: the sections and anchors the nav, the frame doors and the tests rely on exist exactly once', () => {
  const html = read(join(SITE, 'index.html'));
  for (const id of ['top', 'main', 'banner', 'blackout', 'kit', 'wizard', 'simulator', 'gift', 'pit', 'open', 'builders', 'wizard-root', 'sim-root', 'rail-root', 'kit-diagram']) {
    assert.equal((html.match(new RegExp(`\\sid="${id}"`, 'g')) || []).length, 1, `#${id}`);
  }
  assert.match(html, /<!-- ohana:frame:start/, 'the frame tag is placed by the kit (dogfood)');
  assert.equal((html.match(/<h1\b/g) || []).length, 1, 'one h1');
});
