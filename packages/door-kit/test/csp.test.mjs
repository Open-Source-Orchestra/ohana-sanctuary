// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// INTEGRATION ISSUE I-11 (the Content-Security-Policy of the pages the kit manages). The theater and radio templates ship a strict stand-alone policy in a marker block; the frame put on
// those same pages injects <style> elements, loads its script from the frames host and talks to the hub, so every framed room page reported violations. The Door Kit now WRITES the policy
// the frame can run under (src/kit/csp.mjs): exact policy per mode, the handshake with pit-kit (it leaves a block alone once it is not its own), the patcher (placeholder pages, `--csp`
// pages, minified and CRLF pages, an owner's own policy), the doctor (it can fail), the preview. The browser half — zero `securitypolicyviolation` events with the REAL frame on desktop
// and a 390 px phone — is test/csp-browser.test.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { REPO, tmp, cli, ALEX, read, write } from './helpers.mjs';
import { makeConfig, validateConfig } from '../src/kit/config.mjs';
import { buildKit, applyFiles } from '../src/kit/build.mjs';
import { buildCspPolicy, cspBlock, cspMetaTag, classifyCspBlock, checkCspPolicy, parsePolicy, mediaOriginsOf, isOrigin, originOf, frameOrigin, hubOrigin, wantsLangBridge } from '../src/kit/csp.mjs';
import { readMarkerBlock, patchHtmlDetailed, unpatchHtml, scanHtml } from '../src/kit/html.mjs';
import { buildDoctorChecks } from '../src/kit/doctor.mjs';
import { starterSiteFiles } from '../src/kit/starter.mjs';
import { relaxCspForPreview } from '../src/cli/devserver.mjs';
import { loadVendoredAssets } from '../src/cli/io.mjs';

const cfg = (over = {}) => {
  const v = validateConfig(makeConfig({ site: { name: 'Alex Door', origin: 'https://alex.example.org' }, owner: { name: 'Alex' }, agents: [{ slug: 'aria', name: 'Aria' }], ...over }));
  assert.ok(v.ok, JSON.stringify(v.errors));
  return v.config;
};
const VENDORED_NOGLOBE = ['ceremony', 'totem', 'chat', 'theater', 'radio', 'gift', 'signature', 'thanks'];
const vend = (extra = {}) => cfg({ frame: { host: 'vendored', pieces: VENDORED_NOGLOBE }, ...extra });
const HUB = 'https://hub.example.org';
const FO = 'https://frames.opensourceorchestra.org';
const LANG = 'https://lang.opensourceorchestra.org';
const tpl = (n) => readFileSync(join(REPO, 'templates', n, 'index.html'), 'utf8');
const site = () => new Map([...starterSiteFiles({ name: 'Alex Door' }), ['theater/index.html', tpl('theater')], ['radio/index.html', tpl('radio')]]);
const decode = (s) => s.replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
const policyOf = (html) => { const m = /<meta http-equiv="Content-Security-Policy" content="([^"]*)">/.exec(html); return m ? decode(m[1]) : null; };

test('the policy, exactly: a vendored door with no hub and no recordings is the decided template and names no other origin', () => {
  assert.equal(buildCspPolicy(vend()), "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self'; font-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'");
  assert.equal(buildCspPolicy(vend()), buildCspPolicy(vend(), new Map()), 'same with an empty project');
  assert.equal(cspBlock(vend()).block, '<meta http-equiv="Content-Security-Policy" content="' + cspBlock(vend()).policy.replace(/'/g, '&#39;') + '">', 'the attribute is escaped the way the pit templates escape theirs');
});

test('the policy follows the configuration: the frames host (CDN, a pinned CDN, your own host) in script-src and connect-src; the hub of a published chat in connect-src; the language bridge only while the globe piece is on', () => {
  const cdn = cfg({ frame: { host: 'cdn', pieces: VENDORED_NOGLOBE } });
  assert.equal(frameOrigin(cdn), FO);
  assert.deepEqual([...parsePolicy(buildCspPolicy(cdn)).entries()].filter(([k]) => /script-src|connect-src/.test(k)), [['script-src', ["'self'", FO]], ['connect-src', ["'self'", FO]]]);
  const pinned = cfg({ frame: { host: 'cdn', pieces: VENDORED_NOGLOBE, pin: { version: '0.1.11', integrity: 'sha256-' + 'A'.repeat(43) + '=' } } });
  assert.deepEqual(parsePolicy(buildCspPolicy(pinned)).get('script-src'), ["'self'", FO]);
  const own = cfg({ frame: { host: 'https://frames.alex.example.org', pieces: VENDORED_NOGLOBE } });
  assert.deepEqual(parsePolicy(buildCspPolicy(own)).get('script-src'), ["'self'", 'https://frames.alex.example.org']);
  // the chat: a published hub (worker) is allowed; a local hub is never in a published page
  const worker = vend({ chat: { mode: 'worker', hub: HUB + '/v1/chat' } });
  assert.equal(hubOrigin(worker), HUB);
  assert.deepEqual(parsePolicy(buildCspPolicy(worker)).get('connect-src'), ["'self'", HUB]);
  const local = vend({ chat: { mode: 'local', hub: 'http://127.0.0.1:18400' } });
  assert.equal(hubOrigin(local), null);
  assert.ok(!buildCspPolicy(local).includes('127.0.0.1'), 'a loopback address never reaches a page');
  // the globe loads lang.js from another site: its origin is in script-src exactly while the piece is on
  const globe = cfg({ frame: { host: 'vendored', pieces: ['globe', 'ceremony'] } });
  assert.ok(wantsLangBridge(globe)); assert.deepEqual(parsePolicy(buildCspPolicy(globe)).get('script-src'), ["'self'", LANG]);
  assert.ok(!wantsLangBridge(vend())); assert.ok(!buildCspPolicy(vend()).includes('lang.'));
  const both = cfg({ frame: { host: 'cdn', pieces: ['globe'] }, chat: { mode: 'worker', hub: HUB } });
  assert.deepEqual(parsePolicy(buildCspPolicy(both)).get('script-src'), ["'self'", FO, LANG]);
  assert.deepEqual(parsePolicy(buildCspPolicy(both)).get('connect-src'), ["'self'", FO, HUB], 'origins are sorted, so the policy is the same whatever order the configuration lists them');
});

test('recordings: the media origins are the ones the pit\'s own data lists (theater channels, radio tracks, the live layer) — canonical https origins only, sorted, no duplicates, in img-src, media-src and nothing else', () => {
  const files = new Map([
    ['theater/data/channels.json', JSON.stringify({ mediaOrigins: { video: ['https://v.example.org', 'https://a.example.org'], audio: ['https://a.example.org'] } })],
    ['radio/radio.json', JSON.stringify({ mediaOrigins: ['https://m.example.org', 'http://plain.example.org', 'https://*.example.org', 'https://evil.example.org/path', 'https://Up.Example.Org', "https://x.example.org'; script-src *", 'https://127.0.0.1', 'https://localhost', 'https://u@h.example.org'], live: { manifest: 'https://l.example.org/m.json', allowOrigins: ['https://l.example.org', 'https://m.example.org'] } })],
  ]);
  const c = vend();
  assert.deepEqual(mediaOriginsOf(c, files), ['https://a.example.org', 'https://l.example.org', 'https://m.example.org', 'https://v.example.org']);
  const d = parsePolicy(buildCspPolicy(c, files));
  const media = ['https://a.example.org', 'https://l.example.org', 'https://m.example.org', 'https://v.example.org'];
  assert.deepEqual(d.get('img-src'), ["'self'", 'data:', 'blob:', ...media]); assert.deepEqual(d.get('media-src'), ["'self'", 'blob:', ...media]);
  for (const k of ['script-src', 'connect-src', 'style-src', 'font-src', 'default-src']) assert.ok(!d.get(k).some((t) => /example\.org/.test(t)), k + ' names no media origin');
  assert.deepEqual(mediaOriginsOf(c, new Map([['theater/data/channels.json', '{ not json'], ['radio/radio.json', '[]']])), []);
  assert.deepEqual(mediaOriginsOf(c, undefined), []);
  // the origin shape itself
  for (const ok of ['https://a.example.org', 'https://a.b.example.org:8443', 'https://xn--n3h.example.org']) assert.ok(isOrigin(ok), ok);
  for (const bad of ['http://a.example.org', 'https://a.example.org/', 'https://a.example.org:443', 'https://a.example.org:99999', 'https://*.example.org', 'https://A.example.org', 'https://example', 'https://127.0.0.1', 'https://a.example.org;', "https://a.example.org' x", '', null, 42]) assert.ok(!isOrigin(bad), String(bad));
  assert.equal(originOf('https://Hub.Example.org/v1?x#y'), 'https://hub.example.org'); assert.equal(originOf('http://hub.example.org'), null); assert.equal(originOf('https://u:p@hub.example.org/'), null);
});

test('the generated policy is safe and the frame can run under it — in every mode — and the check can FAIL: unsafe-eval, inline script, wildcard, scheme-only and plain-http sources, a missing hub or frames host or style allowance', () => {
  const matrix = [vend(), cfg({ frame: { host: 'cdn' } }), cfg({ frame: { host: 'cdn', pieces: VENDORED_NOGLOBE }, chat: { mode: 'worker', hub: HUB } }), cfg({ frame: { host: 'https://frames.alex.example.org' }, chat: { mode: 'worker', hub: HUB } }), vend({ chat: { mode: 'worker', hub: HUB } })];
  for (const c of matrix) assert.deepEqual(checkCspPolicy(buildCspPolicy(c), c), [], c.frame.host);
  const c = matrix[2]; const good = buildCspPolicy(c);
  const codes = (policy) => checkCspPolicy(policy, c).map((f) => f.code);
  assert.ok(codes(good.replace("script-src 'self'", "script-src 'unsafe-eval' 'self'")).includes('unsafe-eval'));
  assert.ok(codes(good.replace("script-src 'self'", "script-src 'self' 'unsafe-inline'")).includes('unsafe-inline-script'));
  assert.ok(codes(good.replace("connect-src 'self'", "connect-src 'self' *")).includes('wildcard'));
  assert.ok(codes(good.replace("img-src 'self'", "img-src 'self' https://*.example.org")).includes('wildcard'));
  assert.ok(codes(good.replace("img-src 'self'", "img-src 'self' https:")).includes('scheme-source'));
  assert.ok(codes(good.replace("img-src 'self'", "img-src 'self' http://x.example.org")).includes('http-source'));
  assert.ok(codes(good.replace("script-src 'self'", "script-src 'self' data:")).includes('script-from-data'));
  assert.ok(codes(good.replace(HUB, 'https://other.example.org')).includes('frame-blocked'), 'the hub is missing');
  assert.ok(codes(good.replace("script-src 'self' " + FO, "script-src 'self'")).includes('frame-blocked'), 'the frames host is missing');
  assert.ok(codes(good.replace(" 'unsafe-inline'", '')).includes('frame-blocked'), 'the frame injects <style>');
  assert.ok(codes("default-src 'none'; style-src 'self' 'unsafe-inline'").includes('frame-blocked'), 'no script-src and a closed default: the frame cannot run');
  assert.ok(codes(good.replace("default-src 'none'", "default-src 'self'")).includes('no-default'));
  assert.deepEqual(checkCspPolicy('', c).map((f) => f.code).length >= 1, true);
  assert.ok(checkCspPolicy('script-src', c).length >= 0);
});

test('what is between the markers: empty · the stand-alone policy pit-kit ships · one this module wrote · the owner\'s own — and pit-kit\'s own predicate agrees about who may rewrite it', async () => {
  const c = vend({ chat: { mode: 'worker', hub: HUB } });
  const mine = cspBlock(c).block;
  assert.equal(classifyCspBlock('').kind, 'empty'); assert.equal(classifyCspBlock('\n  \n').kind, 'empty'); assert.equal(classifyCspBlock(null).kind, 'empty');
  assert.equal(classifyCspBlock('\n' + mine + '\n').kind, 'ours');
  assert.equal(classifyCspBlock(cspMetaTag(buildCspPolicy(cfg({ frame: { host: 'cdn', pieces: ['globe'] } }), site()))).kind, 'ours', 'any origins in the origin slots');
  // the page templates' own blocks are the stand-alone policy
  for (const n of ['theater', 'radio']) assert.equal(classifyCspBlock(readMarkerBlock(tpl(n), 'csp')).kind, 'pit', n + ' template');
  // the owner's: a different policy, an extra directive, a different element, a weaker script-src
  const owner = "default-src 'self'; script-src 'self' https://cdn.example.org";
  for (const inner of ['\n' + cspMetaTag(owner) + '\n', '\n' + cspMetaTag(buildCspPolicy(c) + "; frame-ancestors 'none'") + '\n', '\n<meta name="x" content="y">\n', '\n' + mine + '\n<!-- note -->\n', '\n' + cspMetaTag(buildCspPolicy(c).replace("'unsafe-inline'", "'unsafe-inline' 'unsafe-eval'")) + '\n', '\n' + cspMetaTag(buildCspPolicy(c).replace("script-src 'self'", "script-src 'self' *")) + '\n']) assert.equal(classifyCspBlock(inner).kind, 'foreign', inner.slice(0, 70));
  // the handshake with pit-kit: it rewrites a block only while `isOwnCsp` says it is its own; ours and the owner's are left alone, whatever origins they carry
  const pk = new URL('../../pit-kit/src/project.mjs', import.meta.url).pathname;
  if (!existsSync(pk)) return;
  const { isOwnCsp, cspMeta } = await import(pk);
  for (const media of [[], ['https://a.example.org'], ['https://a.example.org', 'https://b.example.org']]) {
    const theirs = cspMeta({ origins: [], media });
    assert.equal(isOwnCsp('\n' + theirs + '\n'), true); assert.equal(classifyCspBlock('\n' + theirs + '\n').kind, 'pit', 'we call their block "pit": ours to replace');
  }
  for (const c2 of [vend(), cfg({ frame: { host: 'cdn' } }), c]) { const b = cspBlock(c2, site()).block; assert.equal(isOwnCsp('\n' + b + '\n'), false, 'pit-kit never rewrites our block'); assert.equal(classifyCspBlock(b).kind, 'ours'); }
  assert.equal(isOwnCsp('\n' + cspMetaTag(owner) + '\n'), false);
});

// ── the patcher, through buildKit ─────────────────────────────────────────────────────────────────────────────────────────────────
const assets = () => loadVendoredAssets().assets;
const strip = (h) => unpatchHtml(unpatchHtml(h, 'frame'), 'csp');
const frameVersion = () => JSON.parse(loadVendoredAssets().assets.get('VENDORED.json')).version;
const run = (c, existing, extra = {}) => { const r = buildKit(c, { level: 0, surfaces: false, existing, assets: assets(), today: '2026-11-28', framesVersion: frameVersion(), ...extra }); assert.ok(r.ok, JSON.stringify(r.errors)); return r; };

test('buildKit puts the policy into the placeholder block of the theater and radio pages — and only there — keeps the rest of the page byte for byte, and a second run changes nothing', () => {
  const c = vend({ chat: { mode: 'worker', hub: HUB } });
  const existing = site();
  const r = run(c, existing);
  for (const p of ['theater/index.html', 'radio/index.html']) {
    const out = r.files.get(p);
    assert.equal(classifyCspBlock(readMarkerBlock(out, 'csp')).kind, 'ours', p);
    assert.equal(policyOf(out), buildCspPolicy(c, existing), p + ': the policy of this door');
    assert.ok(/data-frame="/.test(out), p + ' wears the frame');
    assert.equal(strip(out), strip(existing.get(p)), p + ': everything else is the template, byte for byte');
    assert.equal(r.report.pages[p].csp, 'set');
  }
  assert.equal(readMarkerBlock(r.files.get('index.html'), 'csp'), null, 'the owner\'s home page gets no policy by default');
  assert.equal(r.report.pages['index.html'].csp, 'none');
  const r2 = run(c, applyFiles(existing, r.files));
  for (const p of ['theater/index.html', 'radio/index.html', 'index.html']) assert.equal(r2.files.get(p), r.files.get(p), p + ': idempotent');
  for (const p of ['theater/index.html', 'radio/index.html']) assert.equal(r2.report.pages[p].csp, 'unchanged');
});

test('a door with recordings: the page policy lists the media origins of the project\'s own data, and it is refreshed when they change', () => {
  const c = vend();
  const existing = site();
  existing.set('radio/radio.json', JSON.stringify({ mediaOrigins: ['https://m.example.org'], live: null, tracks: [] }));
  const r = run(c, existing);
  for (const p of ['theater/index.html', 'radio/index.html']) assert.deepEqual(parsePolicy(policyOf(r.files.get(p))).get('media-src'), ["'self'", 'blob:', 'https://m.example.org'], p);
  const after = applyFiles(existing, r.files); after.set('radio/radio.json', JSON.stringify({ mediaOrigins: ['https://m.example.org', 'https://n.example.org'], live: null, tracks: [] }));
  const r2 = run(c, after);
  assert.deepEqual(parsePolicy(policyOf(r2.files.get('radio/index.html'))).get('media-src'), ["'self'", 'blob:', 'https://m.example.org', 'https://n.example.org'], 'pit-kit leaves our block alone; the Door Kit refreshes it');
  assert.equal(r2.report.pages['radio/index.html'].csp, 'set');
});

test('a policy the OWNER wrote between the markers is never touched (a note says so); "off" touches no policy; a disabled frame leaves the block as it is', () => {
  const c = vend();
  const ownerBlock = '\n' + cspMetaTag("default-src 'self'; script-src 'self'") + '\n';
  const existing = site();
  const theater = existing.get('theater/index.html');
  existing.set('theater/index.html', theater.replace(readMarkerBlock(theater, 'csp'), ownerBlock));
  const r = run(c, existing);
  assert.equal(readMarkerBlock(r.files.get('theater/index.html'), 'csp'), ownerBlock, 'the owner\'s block is byte for byte');
  assert.equal(r.report.pages['theater/index.html'].csp, 'owner');
  assert.ok(r.notes.some((n) => /theater\/index\.html: the Content-Security-Policy between its ohana:csp markers is not one the kit wrote — left as it is/.test(n)));
  assert.equal(classifyCspBlock(readMarkerBlock(r.files.get('radio/index.html'), 'csp')).kind, 'ours', 'the other page is still ours');
  // off
  const off = run(cfg({ frame: { host: 'vendored', pieces: VENDORED_NOGLOBE, csp: 'off' } }), site());
  for (const p of ['theater/index.html', 'radio/index.html']) { assert.equal(readMarkerBlock(off.files.get(p), 'csp'), readMarkerBlock(tpl(p.split('/')[0]), 'csp'), p + ': pit-kit\'s stand-alone policy stays'); assert.equal(off.report.pages[p].csp, 'none'); }
  // a frame that is switched off: its tag goes, the policy block stays as it is
  const gone = run(cfg({ frame: { host: 'vendored', pieces: VENDORED_NOGLOBE, enabled: false } }), applyFiles(site(), r.files));
  assert.ok(!/data-frame=/.test(gone.files.get('radio/index.html')));
  assert.equal(readMarkerBlock(gone.files.get('radio/index.html'), 'csp'), readMarkerBlock(r.files.get('radio/index.html'), 'csp'));
});

test('frame.csp "all": every page that wears the frame gets its own block, in <head> after the page\'s <meta charset>; exact removal; an existing policy of the page is never doubled', () => {
  const c = cfg({ frame: { host: 'vendored', pieces: VENDORED_NOGLOBE, csp: 'all' } });
  const existing = site();
  const r = run(c, existing);
  const index = r.files.get('index.html');
  assert.equal(classifyCspBlock(readMarkerBlock(index, 'csp')).kind, 'ours');
  assert.equal(policyOf(index), buildCspPolicy(c, existing));
  const lines = index.split('\n');
  const at = lines.findIndex((l) => /ohana:csp:start/.test(l));
  assert.match(lines[at - 1], /^ {2}<meta charset="utf-8">$/, 'right after the charset, which stays near the top');
  assert.match(lines[at], /^ {2}<!-- ohana:csp:start v0.1 -->$/, 'indented like its neighbours');
  assert.ok(index.indexOf('ohana:csp:start') < index.indexOf('<link rel="stylesheet"') && index.indexOf('ohana:csp:start') < index.indexOf('data-frame='), 'the policy comes before anything it governs');
  for (const p of ['index.html', 'about.html', 'contact.html', 'theater/index.html', 'radio/index.html']) assert.equal(classifyCspBlock(readMarkerBlock(r.files.get(p), 'csp')).kind, 'ours', p);
  assert.equal(unpatchHtml(index, 'csp'), run(vend(), existing).files.get('index.html'), 'removing the block restores the page exactly');
  assert.equal(run(c, applyFiles(existing, r.files)).files.get('index.html'), index, 'idempotent');
  // a page with a policy of its own: no second one (two policies intersect), and a page without <head>: left as it is
  const own = new Map(existing); own.set('about.html', existing.get('about.html').replace('<meta charset="utf-8">', '<meta charset="utf-8">\n  <meta http-equiv="Content-Security-Policy" content="default-src \'self\'">'));
  own.set('bare.html', '<!doctype html><html><body><p>no head here</p>\n</body></html>\n');
  const r3 = run(c, own);
  assert.equal(readMarkerBlock(r3.files.get('about.html'), 'csp'), null); assert.equal((r3.files.get('about.html').match(/Content-Security-Policy/g) || []).length, 1);
  assert.equal(r3.report.pages['about.html'].csp, 'unmanaged'); assert.equal(r3.report.pages['bare.html'].csp, 'no-head');
  assert.ok(r3.notes.some((n) => /about\.html: it already carries a Content-Security-Policy of its own/.test(n)) && r3.notes.some((n) => /bare\.html: no <head> tag/.test(n)));
});

test('frame.csp "all" on awkward pages: a minified one-line head (inline block, exact removal), CRLF (kept), upper-case tags, no charset (right after <head>), a <meta charset> that is not first', () => {
  const c = cfg({ frame: { host: 'vendored', pieces: VENDORED_NOGLOBE, csp: 'all' } });
  const plain = vend();
  const pages = {
    min: '<!doctype html><html><head><meta charset="utf-8"><title>x</title></head><body><p>x</p></body></html>',
    crlf: '<!doctype html>\r\n<html>\r\n<head>\r\n  <meta charset="utf-8">\r\n  <title>x</title>\r\n</head>\r\n<body>\r\n<p>x</p>\r\n</body>\r\n</html>\r\n',
    upper: '<!DOCTYPE html><HTML><HEAD><META CHARSET="utf-8"><TITLE>x</TITLE></HEAD><BODY><P>hi</P></BODY></HTML>\n',
    nocharset: '<!doctype html>\n<html>\n<head>\n  <title>x</title>\n</head>\n<body>\n<p>x</p>\n</body>\n</html>\n',
    late: '<!doctype html>\n<html>\n<head>\n  <title>x</title>\n  <meta charset="utf-8">\n</head>\n<body>\n<p>x</p>\n</body>\n</html>\n',
  };
  for (const [name, html] of Object.entries(pages)) {
    const existing = new Map([['p.html', html]]);
    const withCsp = run(c, existing).files.get('p.html'); const without = run(plain, existing).files.get('p.html');
    assert.equal(classifyCspBlock(readMarkerBlock(withCsp, 'csp')).kind, 'ours', name);
    assert.equal(unpatchHtml(withCsp, 'csp'), without, name + ': removing the block restores the page exactly');
    const dom = scanHtml(withCsp); assert.ok(dom.ok && dom.headOpen && dom.markers.find((m) => m.piece === 'csp' && m.kind === 'start').start > dom.headOpen.end, name + ': inside <head>');
    if (name === 'crlf') assert.ok(!/[^\r]\n/.test(withCsp), 'CRLF kept: no bare LF');
    if (name === 'min') assert.ok(withCsp.includes('<meta charset="utf-8"><!-- ohana:csp:start v0.1 -->') && withCsp.includes('<!-- ohana:csp:end --><title>'), 'mid-line in a minified head: nothing is added to its line structure outside the block');
    if (name === 'nocharset') assert.match(withCsp, /<head>\n {2}<!-- ohana:csp:start/, 'right after <head>, indented like its children');
    assert.equal(run(c, applyFiles(existing, new Map([['p.html', withCsp]]))).files.get('p.html'), withCsp, name + ': idempotent');
  }
});

test('a page that wears a hand-written frame tag is left alone — policy included', () => {
  const c = vend();
  const existing = site();
  existing.set('theater/index.html', existing.get('theater/index.html').replace('</body>', '<script src="/my/frames.js" data-frame="/mine.json"></script>\n</body>'));
  const r = run(c, existing);
  assert.equal(r.files.get('theater/index.html'), undefined, 'not touched at all');
  assert.equal(r.report.pages['theater/index.html'].status, 'unmanaged');
});

// ── the doctor ────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
const project = (c, existing = site()) => applyFiles(existing, run(c, existing).files);
const checks = (files) => buildDoctorChecks(files, { today: '2026-11-28' });
const cspCheck = (files) => checks(files).find((x) => x.id === 'csp.pages');
const swap = (html, inner) => html.replace(readMarkerBlock(html, 'csp'), inner);

test('doctor: a door the kit built passes csp.pages (and everything else); the check can FAIL — the stand-alone policy on a framed page, an empty block, unsafe-eval, a wildcard, a hub that is not allowed, an owner\'s policy that blocks the frame', () => {
  const c = vend({ chat: { mode: 'worker', hub: HUB } });
  const files = project(c);
  const all = checks(files);
  assert.equal(all.find((x) => x.id === 'csp.pages').status, 'pass', JSON.stringify(cspCheck(files)));
  assert.ok(all.every((x) => x.status !== 'fail'), JSON.stringify(all.filter((x) => x.status === 'fail')));
  const mutate = (path, inner) => { const f = new Map(files); f.set(path, swap(f.get(path), inner)); return cspCheck(f); };
  const ours = cspBlock(c).policy;
  // 1 · what the template ships: the frame cannot run under it
  const standalone = readMarkerBlock(tpl('theater'), 'csp');
  let r = mutate('theater/index.html', standalone);
  assert.equal(r.status, 'fail'); assert.match(r.details.join('\n'), /theater\/index\.html — wears the frame but carries the stand-alone policy/);
  // 2 · empty
  r = mutate('radio/index.html', '\n');
  assert.equal(r.status, 'fail'); assert.match(r.details.join('\n'), /the Content-Security-Policy block is empty/);
  // 3 · unsafe-eval / a wildcard / a scheme-only source / inline script — the owner's own, so the kit says so and does not edit it
  for (const [what, policy, re] of [['unsafe-eval', ours.replace("script-src 'self'", "script-src 'self' 'unsafe-eval'"), /allows 'unsafe-eval'/], ['a wildcard', ours.replace("connect-src 'self'", "connect-src 'self' *"), /a wildcard source/],
    ['a wildcard host', ours.replace("img-src 'self'", "img-src 'self' https://*.example.org"), /a wildcard source/], ['every https address', ours.replace("img-src 'self'", "img-src 'self' https:"), /every address of the scheme https:/], ['inline script', ours.replace("script-src 'self'", "script-src 'self' 'unsafe-inline'"), /inline script would run/]]) {
    r = mutate('theater/index.html', '\n' + cspMetaTag(policy) + '\n');
    assert.equal(r.status, 'fail', what); assert.match(r.details.join('\n'), re, what); assert.match(r.details.join('\n'), /a policy of your own: the kit does not edit it/, what);
  }
  // 4 · the hub of a published chat must be allowed (a block of ours that lost it is stale: the doctor says "run door add")
  r = mutate('radio/index.html', '\n' + cspMetaTag(ours.replace(HUB, 'https://other.example.org')) + '\n');
  assert.equal(r.status, 'fail'); assert.match(r.details.join('\n'), /connect-src lacks the hub https:\/\/hub\.example\.org/); assert.match(r.details.join('\n'), /run `ohana door add`/);
  // 5 · an owner's policy that blocks the frame's own styles
  r = mutate('theater/index.html', '\n' + cspMetaTag("default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self'") + '\n');
  assert.equal(r.status, 'fail'); assert.match(r.details.join('\n'), /style-src lacks 'unsafe-inline'/);
});

test('doctor: "present only where expected" — a block on an ordinary page is a note while frame.csp is "pit"; "off" is respected; a page with no block is fine; a door with no policy blocks at all is skipped', () => {
  const c = vend();
  const files = project(c);
  const stray = new Map(files); stray.set('about.html', stray.get('about.html').replace('<meta charset="utf-8">', '<meta charset="utf-8">\n  <!-- ohana:csp:start v0.1 -->\n  ' + cspBlock(c).block + '\n  <!-- ohana:csp:end -->'));
  let r = cspCheck(stray);
  assert.equal(r.status, 'warn'); assert.match(r.details.join('\n'), /about\.html — carries a Content-Security-Policy block although it is not a theater or radio page and frame\.csp is "pit"/);
  const all = project(cfg({ frame: { host: 'vendored', pieces: VENDORED_NOGLOBE, csp: 'all' } }));
  assert.equal(cspCheck(all).status, 'pass', 'with "all" a block everywhere is expected');
  const off = project(cfg({ frame: { host: 'vendored', pieces: VENDORED_NOGLOBE, csp: 'off' } }));
  r = cspCheck(off); assert.equal(r.status, 'pass'); assert.match(r.details.join('\n'), /frame\.csp is "off"/);
  const none = project(c, new Map(starterSiteFiles({ name: 'Alex Door' })));
  assert.equal(cspCheck(none).status, 'skip');
});

test('doctor: a vendored door that still asks for the language globe is told it loads a script from another site — and its policy allows exactly that origin', () => {
  const c = cfg({ frame: { host: 'vendored', pieces: ['globe', 'ceremony', 'thanks'] } });
  const files = project(c);
  const t = checks(files).find((x) => x.id === 'frame.third-party');
  assert.equal(t.status, 'warn'); assert.match(t.message, /lang\.opensourceorchestra\.org/);
  assert.deepEqual(parsePolicy(policyOf(files.get('theater/index.html'))).get('script-src'), ["'self'", LANG]);
  assert.equal(cspCheck(files).status, 'pass');
  assert.equal(checks(project(vend())).find((x) => x.id === 'frame.third-party'), undefined, 'no warning without the piece');
  assert.equal(checks(project(cfg({ frame: { host: 'cdn', pieces: ['globe'] } }))).find((x) => x.id === 'frame.third-party'), undefined, 'a CDN door has chosen third-party code already (frame.cdn-pin says so)');
});

// ── the preview ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────
test('ohana dev: a page whose policy the kit wrote lets the chat reach the LOCAL hub in the preview response only — the owner\'s own policy, the stand-alone one and pages without a block are never changed, and no loopback address is ever written to a file', () => {
  const c = vend({ chat: { mode: 'worker', hub: HUB } });
  const page = run(c, site()).files.get('theater/index.html');
  const overlay = { slots: { right: [{ kind: 'chat', id: 'chat', hub: 'http://127.0.0.1:18400' }], left: [{ kind: 'totem', id: 'totem', hub: 'http://127.0.0.1:18400/' }, { kind: 'door', id: 'x' }] } };
  const served = relaxCspForPreview(page, overlay);
  assert.deepEqual(parsePolicy(policyOf(served)).get('connect-src'), ["'self'", HUB, 'http://127.0.0.1:18400']);
  assert.equal(classifyCspBlock(readMarkerBlock(served, 'csp')).kind, 'foreign', 'the response is no longer a block of ours — and the file on disk never was this');
  assert.equal(relaxCspForPreview(page, { slots: {} }), page); assert.equal(relaxCspForPreview(page, null), page); assert.equal(relaxCspForPreview(page, { slots: { right: [{ hub: 'http://evil.example.org' }, { hub: 'https://hub.example.org' }, { hub: 'http://127.0.0.1.evil.example/' }] } }), page, 'only loopback hubs');
  const owner = swap(page, '\n' + cspMetaTag("default-src 'self'") + '\n'); assert.equal(relaxCspForPreview(owner, overlay), owner);
  const standalone = site().get('radio/index.html'); assert.equal(relaxCspForPreview(standalone, overlay), standalone);
  const plain = site().get('index.html'); assert.equal(relaxCspForPreview(plain, overlay), plain);
  assert.ok(!page.includes('127.0.0.1'), 'the file the kit writes never carries a loopback address');
});

// ── the command line ──────────────────────────────────────────────────────────────────────────────────────────────────────────────
test('ohana init: a NEW door vendors its frame and leaves the language globe out (no third-party code); --frames cdn keeps every piece; --csp / --no-csp are written to the configuration and conflict with each other', async (t) => {
  const a = tmp(t, 'door-kit-csp-a-'); const b = tmp(t, 'door-kit-csp-b-'); const c = tmp(t, 'door-kit-csp-c-');
  assert.equal((await cli(['init', a, '--starter', ...ALEX])).code, 0);
  const ca = JSON.parse(read(a, 'ohana.config.json'));
  assert.equal(ca.frame.host, 'vendored'); assert.ok(!ca.frame.pieces.includes('globe'), JSON.stringify(ca.frame.pieces)); assert.equal(ca.frame.csp, undefined, 'the default is not written down');
  assert.ok(!/lang\.opensourceorchestra\.org/.test(read(a, 'frames/doors/alex.example.org.json')) && !JSON.parse(read(a, 'frames/doors/alex.example.org.json')).slots['top-left'].some((i) => i.kind === 'globe'), 'no globe item in the dataset');
  assert.equal((await cli(['init', b, '--starter', ...ALEX, '--frames', 'cdn'])).code, 0);
  assert.ok(JSON.parse(read(b, 'ohana.config.json')).frame.pieces.includes('globe'), 'the CDN default keeps every piece');
  assert.equal((await cli(['init', c, '--starter', ...ALEX, '--csp'])).code, 0);
  assert.equal(JSON.parse(read(c, 'ohana.config.json')).frame.csp, 'all');
  for (const p of ['index.html', 'about.html', 'contact.html']) assert.equal(classifyCspBlock(readMarkerBlock(read(c, p), 'csp')).kind, 'ours', p);
  assert.equal((await cli(['init', tmp(t), '--starter', ...ALEX, '--csp', '--no-csp'])).code, 2);
  assert.equal((await cli(['door', 'add', '--csp', '--no-csp', '-C', a])).code, 2);
  // door add --csp on an existing door; idempotent; doctor green; --no-csp turns it off again and stops touching blocks
  assert.equal((await cli(['door', 'add', '--csp', '-C', a])).code, 0);
  assert.equal(JSON.parse(read(a, 'ohana.config.json')).frame.csp, 'all');
  assert.equal((await cli(['door', 'add', '--check', '-C', a])).code, 0, 'a second run changes nothing');
  assert.equal((await cli(['doctor', '-C', a])).code, 0);
  assert.equal((await cli(['door', 'add', '--no-csp', '-C', a])).code, 0);
  assert.equal(JSON.parse(read(a, 'ohana.config.json')).frame.csp, 'off');
  assert.equal(classifyCspBlock(readMarkerBlock(read(a, 'index.html'), 'csp')).kind, 'ours', 'a block already there is left as it is');
});

test('the whole story with the pit: init → pit init → theater init → radio init --sample → the room pages carry the door\'s policy, not the stand-alone one, and the doctor is green', { skip: !existsSync(new URL('../../pit-kit/src/project.mjs', import.meta.url).pathname), timeout: 120000 }, async (t) => {
  const dir = tmp(t, 'door-kit-csp-pit-');
  assert.equal((await cli(['init', dir, '--starter', ...ALEX])).code, 0);
  for (const args of [['pit', 'init', '--contact', 'consent@alex.example.org'], ['theater', 'init', '--sample'], ['radio', 'init', '--sample']]) { const r = await cli([...args, '-C', dir]); assert.equal(r.code, 0, args.join(' ') + ': ' + r.err + r.out); }
  const files = new Map(); for (const p of ['theater/index.html', 'radio/index.html']) files.set(p, read(dir, p));
  const c = validateConfig(JSON.parse(read(dir, 'ohana.config.json'))).config;
  for (const p of ['theater/index.html', 'radio/index.html']) {
    assert.equal(classifyCspBlock(readMarkerBlock(files.get(p), 'csp')).kind, 'ours', p + ' (not the stand-alone policy)');
    assert.ok(/data-frame="/.test(files.get(p)), p + ' wears the frame');
    assert.equal(policyOf(files.get(p)), buildCspPolicy(c, new Map([['theater/data/channels.json', read(dir, 'theater/data/channels.json')], ['radio/radio.json', read(dir, 'radio/radio.json')]])), p);
  }
  const d = await cli(['doctor', '-C', dir]); assert.equal(d.code, 0, d.out); assert.match(d.out, /csp\.pages|Content-Security-Policy/);
});

test('doctor: an inline <script> on a page the policy governs is a note (a data block of JSON is not) — so a page of yours never silently loses a feature', () => {
  const c = cfg({ frame: { host: 'vendored', pieces: VENDORED_NOGLOBE, csp: 'all' } });
  const existing = site();
  existing.set('about.html', existing.get('about.html').replace('</body>', '<script>window.x = 1;</script>\n<script type="application/json" id="d">{"a":1}</script>\n<script src="/a.js"></script>\n</body>'));
  const files = project(c, existing);
  const r = cspCheck(files);
  assert.equal(r.status, 'warn'); assert.deepEqual(r.details.filter((d) => /inline/.test(d)).map((d) => d.replace(/ — .*/, '')), ['note: about.html']);
  assert.match(r.details.join('\n'), /about\.html — has 1 inline <script> element\(s\) the policy blocks/);
});
