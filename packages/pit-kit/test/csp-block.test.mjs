// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// Integration issue I-11, decided 28 Nov (option b): the theater and radio pages carry their Content-Security-Policy in ONE managed marker block,
// `<!-- ohana:csp:start v0.1 --> … <!-- ohana:csp:end -->`, holding a single <meta http-equiv="Content-Security-Policy">. On a page by itself the block
// holds the policy of a stand-alone page (a PLACEHOLDER as far as the frame is concerned); when the frame is put on the page, the Door Kit rewrites
// exactly this block with a policy the frame can run under. pit-kit writes the block only while it still holds one of its OWN policies (or nothing);
// a policy it did not write — the Door Kit's, or the owner's — is left exactly as it is, and the rest of the page is still regenerated.
// The pages carry no inline script and no event-handler attribute, which is why the Door Kit's policy needs no 'unsafe-inline' for scripts.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { buildPit, checkPit, initRadio, initTheater, PitError } from '../src/index.mjs';
import { isOwnCsp, cspMeta } from '../src/project.mjs';
import { countMarkers, readMarkerBlock, replaceMarkerBlock, walk } from '../src/fsx.mjs';
import { emptySite, NOW } from './helpers/site.mjs';
import { kitPolicy, kitCspMeta } from './helpers/kit-csp.mjs';
import { mkTmp, cleanup } from './helpers/tmp.mjs';
import { buildSampleSite } from '../src/samples.mjs';
import { TEMPLATES_DIR } from '../src/template.mjs';
after(cleanup);

const META = /<meta http-equiv="Content-Security-Policy" content="[^"]*">/g;
const read = (p) => readFile(p, 'utf8');
const policyOf = (html) => { const m = /<meta http-equiv="Content-Security-Policy" content="([^"]*)">/.exec(html); return m ? m[1].replace(/&#39;/g, "'").replace(/&amp;/g, '&') : null; };
const PAGES = [['theater', 'theater/index.html'], ['radio', 'radio/index.html']];

test('I-11 · the CSP of each room page is ONE managed block, first in the head, holding one meta and nothing else — in the shipped templates and in a generated site', async () => {
  const site = await mkTmp('csp-pages'); await buildSampleSite(site);
  for (const [name, rel] of PAGES) {
    for (const [where, html] of [['template', await read(join(TEMPLATES_DIR, name, 'index.html'))], ['generated', await read(join(site, rel))]]) {
      const label = `${where} ${name}`;
      assert.deepEqual(countMarkers(html, 'csp'), { starts: 1, ends: 1 }, label);
      assert.match(html, /<!-- ohana:csp:start v0\.1 -->/, label);
      const inner = readMarkerBlock(html, 'csp'); assert.equal(inner.match(META).length, 1, label + ': one meta'); assert.equal(inner.replace(META, '').trim(), '', label + ': nothing else in the block');
      assert.equal((html.match(META) || []).length, 1, label + ': no second CSP meta anywhere on the page');
      const at = html.indexOf('<!-- ohana:csp:start'); for (const later of ['<title', '<link', '<script']) assert.ok(at > 0 && at < html.indexOf(later), `${label}: the block comes before ${later}`);
      assert.ok(html.indexOf('<meta charset') < at, label + ': after the charset, before everything that loads');
    }
    const meta = JSON.parse(await read(join(TEMPLATES_DIR, name, 'template.json')));
    assert.deepEqual(meta.blocks, ['csp', `${name}-head`, `${name}-data`], 'the template says which blocks the kit manages');
  }
});

test('I-11 · the pages carry no inline script, no event-handler attribute, no inline style attribute and no javascript: URL — so the frame’s policy never needs \'unsafe-inline\' for scripts', async () => {
  for (const [name] of PAGES) {
    const html = await read(join(TEMPLATES_DIR, name, 'index.html'));
    const scripts = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)];
    assert.ok(scripts.length >= 2, `${name}: the data block and the page script`);
    for (const [, attrs, body] of scripts) {
      if (/\bsrc="/.test(attrs)) assert.equal(body.trim(), '', `${name}: a script with src has no inline code`);
      else { assert.match(attrs, /type="application\/json"/, `${name}: the only inline script is data, not code`); assert.doesNotThrow(() => JSON.parse(body), name); }
    }
    const noScripts = html.replace(/<script[\s\S]*?<\/script>/g, '').replace(/<!--[\s\S]*?-->/g, '');
    assert.ok(!/\s(?:on[a-z]+|style)\s*=/i.test(noScripts), `${name}: no on…= or style= attribute`);
    assert.ok(!/javascript:/i.test(html), `${name}: no javascript: URL`);
    assert.ok(!/<style\b/i.test(html), `${name}: no inline <style> (the sheet is css/${name}.css)`);
  }
  // …and the stand-alone placeholder policy asks for none of it
  const policy = kitPolicyOf(await read(join(TEMPLATES_DIR, 'radio', 'index.html')));
  assert.ok(!/unsafe-inline|unsafe-eval/.test(policy), policy);
});
const kitPolicyOf = (html) => policyOf(html);

test('I-11 · the decided policy of the Door Kit is written down once (the tests’ oracle): no unsafe-eval, unsafe-inline for styles only, the frame and the hub named once', () => {
  const p = kitPolicy({ frameOrigins: ['https://frames.example.org'], hubOrigins: ['https://hub.example.org'], mediaOrigins: ['https://media.example.org'] });
  assert.equal(p, "default-src 'none'; script-src 'self' https://frames.example.org; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https://media.example.org; media-src 'self' blob: https://media.example.org; connect-src 'self' https://hub.example.org https://frames.example.org; font-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'");
  assert.deepEqual([...p.matchAll(/'unsafe-[a-z]+'/g)].map((m) => m[0]), ["'unsafe-inline'"]);
  assert.ok(/style-src [^;]*'unsafe-inline'/.test(p) && !/script-src [^;]*unsafe/.test(p));
  assert.equal(kitPolicy(), "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self'; font-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'", 'a vendored frame on the page’s own origin adds no origin');
});

test('I-11 · isOwnCsp: exactly the policies pit-kit writes (for any list of media origins) are its own; the Door Kit’s policy and anything else are not', () => {
  for (const media of [[], ['https://a.example.org'], ['https://a.example.org', 'https://b.example.org:8443']]) assert.equal(isOwnCsp(cspMeta({ origins: [], media })), true, JSON.stringify(media));
  assert.equal(isOwnCsp('\n  ' + cspMeta({ origins: [], media: [] }) + '\n'), true, 'surrounding whitespace is fine');
  for (const foreign of [kitCspMeta(), kitCspMeta({ frameOrigins: ['https://f.example.org'], hubOrigins: ['https://h.example.org'] }), cspMeta({ origins: [], media: [] }).replace("form-action &#39;none&#39;", "form-action &#39;self&#39;"), cspMeta({ origins: [], media: [] }).replace("default-src &#39;none&#39;", "default-src *"),
    '<meta http-equiv="Content-Security-Policy" content="default-src *">', '<meta http-equiv="Content-Security-Policy" content="">', '', null, undefined, '<p>not a policy</p>', cspMeta({ origins: [], media: [] }) + '<!-- and more -->', cspMeta({ origins: [], media: [] }) + cspMeta({ origins: [], media: [] })]) assert.equal(isOwnCsp(foreign), false, String(foreign).slice(0, 80));
});

test('I-11 · pit-kit keeps ITS block current (a media origin added later is in the policy) and fills an empty one', async () => {
  const root = await emptySite({ theater: false });
  assert.equal(policyOf(await read(join(root, 'radio/index.html'))).includes('cdn.example.org'), false);
  await initRadio(root, { mediaOrigins: ['https://cdn.example.org'], now: NOW });
  const html = await read(join(root, 'radio/index.html'));
  assert.match(policyOf(html), /media-src 'self' blob: https:\/\/cdn\.example\.org;/); assert.match(policyOf(html), /connect-src 'self' https:\/\/cdn\.example\.org;/);
  // an empty block (an owner who cleared it, or a hand-made page) is filled, not refused
  const emptied = replaceMarkerBlock(html, 'csp', '').text; await writeFile(join(root, 'radio/index.html'), emptied);
  assert.equal(await checkPit(root, { now: NOW }).then((r) => r.errors.some((e) => e.code === 'csp_missing')), true, 'the doctor notices a page with no policy');
  await buildPit(root);
  assert.equal(policyOf(await read(join(root, 'radio/index.html'))), policyOf(html));
});

test('I-11 · a policy the Door Kit wrote is NOT overwritten by pit-kit — not by build, not when a media origin is added — while the rest of the page is still regenerated; an owner’s own policy is left too', async () => {
  const root = await emptySite({ theater: true });
  for (const [name, rel] of PAGES) {
    const doorPolicy = kitCspMeta({ frameOrigins: [], hubOrigins: ['https://hub.example.org'], mediaOrigins: [] });
    const original = await read(join(root, rel));
    await writeFile(join(root, rel), replaceMarkerBlock(original, 'csp', doorPolicy).text);
    // pit-kit changes its own mind about the page: a new name, a new media origin
    if (name === 'radio') await initRadio(root, { name: 'A renamed radio', mediaOrigins: ['https://cdn.example.org'], now: NOW }); else await initTheater(root, { name: 'A renamed theater', mediaOrigins: ['https://cdn.example.org'], now: NOW });
    await buildPit(root);
    const after = await read(join(root, rel));
    assert.equal(readMarkerBlock(after, 'csp'), doorPolicy, `${name}: the Door Kit's block is exactly as it left it`);
    assert.deepEqual(countMarkers(after, 'csp'), { starts: 1, ends: 1 });
    assert.match(after, name === 'radio' ? /<title>A renamed radio<\/title>/ : /<title>A renamed theater<\/title>/, `${name}: the head block is still regenerated`);
    const chk = await checkPit(root, { now: NOW }); assert.deepEqual(chk.errors.filter((e) => e.file === rel), [], `${name}: the pit still checks clean with the Door Kit's policy`);
    // the owner's own policy
    const mine = '<meta http-equiv="Content-Security-Policy" content="default-src &#39;self&#39;">';
    await writeFile(join(root, rel), replaceMarkerBlock(after, 'csp', mine).text); await buildPit(root);
    assert.equal(readMarkerBlock(await read(join(root, rel)), 'csp'), mine, `${name}: an owner's policy is left`);
  }
});

test('I-11 · a page from an older kit (no csp block) is refused, never stripped of its policy: the error says what to do, the doctor says it too', async () => {
  const root = await emptySite({ theater: false });
  const html = await read(join(root, 'radio/index.html'));
  const legacy = html.replace(/<!-- The Content-Security-Policy of this page on its own[\s\S]*?-->\n/, '').replace(/<!-- ohana:csp:start v0\.1 -->\n([\s\S]*?)\n<!-- ohana:csp:end -->\n/, (all, meta) => '<!-- ohana:radio-head:start v0.1 -->\n' + meta + '\n').replace('<!-- ohana:radio-head:start v0.1 -->\n<!-- ohana:radio-head:start v0.1 -->', '<!-- ohana:radio-head:start v0.1 -->');
  assert.equal(countMarkers(legacy, 'csp').starts, 0, 'the fixture really is the old layout');
  await writeFile(join(root, 'radio/index.html'), legacy);
  await assert.rejects(buildPit(root), (e) => e instanceof PitError && /"csp" marker block/.test(e.message) && e.code === 'refused');
  const chk = await checkPit(root, { now: NOW }); assert.ok(chk.errors.some((e) => e.code === 'markers' && /"csp"/.test(e.message)), JSON.stringify(chk.errors.map((e) => e.code)));
  assert.equal(await read(join(root, 'radio/index.html')), legacy, 'and nothing was written');
});

// ── the two kits together: the Door Kit's REAL generator and pit-kit never fight over the block ────────────────────────────────────
// Lane F owns the generator (packages/door-kit/src/kit/csp.mjs). While it is not in the tree this test is a TODO, loudly; the day it lands it is a test.
const F_LANDED = existsSync(new URL('../../door-kit/src/kit/csp.mjs', import.meta.url));
test('I-11 · the Door Kit’s real generator and pit-kit: buildKit writes the decided policy into the block, pit-kit’s build leaves it, a media origin added to the pit reaches the policy at the next buildKit', { todo: F_LANDED ? false : 'lane F: packages/door-kit/src/kit/csp.mjs (the generator of the csp block) has not landed' }, async () => {
  const { buildKit } = await import('../../door-kit/src/kit/build.mjs');
  const { makeConfig } = await import('../../door-kit/src/kit/config.mjs');
  const { PIECES } = await import('../../door-kit/src/kit/constants.mjs');
  const site = await mkTmp('both-kits'); await buildSampleSite(site);
  const snapshot = async () => { const m = new Map(); for (const rel of await walk(site)) if (/\.(?:html|json)$/.test(rel) && !/\/media\//.test(rel)) m.set(rel, await read(join(site, rel))); return m; };
  const frame = (over = {}) => makeConfig({ site: { name: 'Both kits (synthetic)', origin: 'https://door.example.org' }, owner: { name: 'Sample' }, frame: { host: 'vendored', pieces: PIECES.filter((p) => p !== 'globe'), ...over } });
  const run = async (config) => { const b = buildKit(config, { level: 0, existing: await snapshot(), today: '2026-11-28' }); assert.equal(b.ok, true, JSON.stringify(b.errors)); for (const [path, text] of b.files) { await mkdir(dirname(join(site, path)), { recursive: true }); await writeFile(join(site, path), text); } return b; };
  const placeholder = readMarkerBlock(await read(join(site, 'radio/index.html')), 'csp');
  assert.equal(isOwnCsp(placeholder), true, 'the page starts with pit-kit’s own policy');
  // 1 · the kit rewrites the block on both room pages, with the decided shape
  await run(frame());
  for (const [, rel] of PAGES) { const html = await read(join(site, rel)); assert.equal(policyOf(html), kitPolicy({}), rel); assert.equal(isOwnCsp(readMarkerBlock(html, 'csp')), false, rel + ': pit-kit does not call it its own'); assert.deepEqual(countMarkers(html, 'csp'), { starts: 1, ends: 1 }); assert.match(html, /ohana:frame:start/); }
  // 2 · pit-kit regenerates the page around it and leaves the policy alone; the doctor is satisfied
  const before = await Promise.all(PAGES.map(([, rel]) => read(join(site, rel)).then((h) => readMarkerBlock(h, 'csp'))));
  await buildPit(site);
  assert.deepEqual(await Promise.all(PAGES.map(([, rel]) => read(join(site, rel)).then((h) => readMarkerBlock(h, 'csp')))), before, 'pit-kit’s build leaves the Door Kit’s block exactly as it is');
  const chk = await checkPit(site, { now: NOW }); assert.deepEqual(chk.errors, [], 'the pit still checks clean with the frame and its policy on the page');
  // 3 · a media origin the owner adds to the pit: pit-kit leaves the block, the next buildKit puts the origin in the policy (the very list the page's own guard uses)
  await initRadio(site, { mediaOrigins: ['https://cdn.example.org'], now: NOW });
  assert.equal(policyOf(await read(join(site, 'radio/index.html'))), kitPolicy({}), 'pit-kit did not touch the policy while the origin was added');
  await run(frame());
  for (const [, rel] of PAGES) assert.equal(policyOf(await read(join(site, rel))), kitPolicy({ mediaOrigins: ['https://cdn.example.org'] }), rel);
  // 4 · a frame served from another host is named in script-src and connect-src, once
  await run(frame({ host: 'cdn' }));
  const cdn = policyOf(await read(join(site, 'radio/index.html')));
  const fo = /script-src 'self' (https:\/\/[^ ;]+)/.exec(cdn); assert.ok(fo, cdn);
  assert.equal(cdn, kitPolicy({ frameOrigins: [fo[1]], mediaOrigins: ['https://cdn.example.org'] }));
  // 5 · the stand-alone placeholder is still what pit-kit writes when the page has no frame (a page by itself)
  const lone = await emptySite({ theater: false }); assert.equal(isOwnCsp(readMarkerBlock(await read(join(lone, 'radio/index.html')), 'csp')), true);
});

// A GAP the decided shape leaves, kept as a TODO so it cannot be forgotten: the live layer FETCHES its manifest (connect-src), and the manifest may live on an origin the
// owner listed in `live.allowOrigins`. pit-kit's stand-alone policy puts that origin in connect-src; the decided policy for a framed page (`connect-src 'self' <hub> <frame>`) does not.
test('I-11 · a radio whose live manifest is on a listed origin keeps working once the frame is on its page (connect-src names that origin)', { todo: 'decision: the decided connect-src is \'self\' <hub> <frame> — a cross-origin live manifest is blocked on a framed page (SECURITY-NOTES, lane D)' }, async () => {
  const { buildKit } = await import('../../door-kit/src/kit/build.mjs');
  const { makeConfig } = await import('../../door-kit/src/kit/config.mjs');
  const { PIECES } = await import('../../door-kit/src/kit/constants.mjs');
  const site = await emptySite({ theater: false });
  await initRadio(site, { live: { manifest: 'https://live.example.org/live.json', allowOrigins: ['https://live.example.org'] }, now: NOW });
  const existing = new Map(); for (const rel of await walk(site)) if (/\.(?:html|json)$/.test(rel) && !/\/media\//.test(rel)) existing.set(rel, await read(join(site, rel)));
  const b = buildKit(makeConfig({ site: { name: 'Live (synthetic)', origin: 'https://door.example.org' }, owner: { name: 'Sample' }, frame: { host: 'vendored', pieces: PIECES.filter((p) => p !== 'globe') } }), { level: 0, existing, today: '2026-11-28' });
  assert.equal(b.ok, true, JSON.stringify(b.errors));
  assert.match(policyOf(b.files.get('radio/index.html')), /connect-src [^;]*https:\/\/live\.example\.org/, 'the page fetches the manifest from there');
});
