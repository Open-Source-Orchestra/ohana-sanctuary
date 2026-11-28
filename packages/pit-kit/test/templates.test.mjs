// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// The templates and the packages that ship them: no stale samples, no real media, no external requests, no one else's wallet or door,
// honest words, licence headers and credit lines — and the page-side consent guards agree with the generator's, case by case.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, stat, readdir } from 'node:fs/promises';
import { join, extname, dirname, basename } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { CONSENT_STATES, canPublish, LABELS, walk, buildSampleSite, validateDoc, searchIndex, buildSearchIndex, tokenize, loadState } from '../src/index.mjs';
import * as theaterGuard from '../../../templates/theater/js/guard.js';
import * as radioGuard from '../../../templates/radio/js/guard.js';
import * as live from '../../../templates/radio/js/live.js';
import { mkTmp, cleanup } from './helpers/tmp.mjs';
after(cleanup);

const HERE = dirname(fileURLToPath(import.meta.url));
const PKG = join(HERE, '..'); const REPO = join(PKG, '..', '..'); const TPL = join(REPO, 'templates');
// other builders own the other folders under templates/; this file looks only at the theater and the radio
const MINE = [join(TPL, 'theater'), join(TPL, 'radio')];
const read = (p) => readFile(p, 'utf8');
const relWalk = async (dir) => (Array.isArray(dir) ? (await Promise.all(dir.map(relWalk))).flat() : (await walk(dir, { includeDot: true })).map((r) => join(dir, r)));
const join_ = (...parts) => parts.join('');

test('the committed samples are what the generator would write today (no stale templates)', () => {
  const r = spawnSync(process.execPath, [join(PKG, 'tools/refresh-templates.mjs'), '--check'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr || r.stdout);
  assert.match(r.stdout, /templates are current/);
});

test('SYNTHETIC ONLY (law L18): every sample sound is a tiny WAV of sine waves, and the templates hold no other media', async () => {
  const ok = new Set(['.html', '.css', '.js', '.json', '.md', '.txt', '.vtt', '.wav', '']);
  let total = 0;
  for (const f of await relWalk(MINE)) {
    const ext = extname(f).toLowerCase(); const st = await stat(f); if (basename(f) !== 'LICENSE') total += st.size;   // the licence texts (GPL, AGPL) travel with the templates (LEFTY F-5) and are not part of the weight budget
    assert.ok(ok.has(ext), `unexpected file type in a template: ${f}`);
    if (ext === '.wav') { assert.ok(st.size <= 60000, `${f} is ${st.size} bytes (limit 60 KB)`); const b = await readFile(f); assert.equal(b.toString('ascii', 0, 4), 'RIFF'); assert.equal(b.readUInt16LE(22), 1, 'mono'); assert.equal(b.readUInt32LE(24), 8000, '8 kHz'); }
  }
  assert.ok(total < 400 * 1024, `the templates weigh ${total} bytes`);
  const wavs = (await relWalk(MINE)).filter((f) => f.endsWith('.wav'));
  assert.equal(wavs.length, 4, 'welcome-tone, second-tone, sunrise-tone, evening-tone — and nothing else (the taken-down sample leaves no file)');
  for (const f of await relWalk(MINE)) if (/\.(?:txt|vtt|json)$/.test(f)) assert.ok(!/real recording|actual recording of/i.test(await read(f)), f);
});

const BANNED = [['perma', 'nent'], ['guaran', 'teed'], ['zero[- ]know', 'ledge'], ['un', 'hackable'], ['un', 'breakable'], ['100% ', 'secure'], ['(?<!consent-)\\bfir', 'st\\b'], ['\\bO', 'SO\\b']].map((p) => new RegExp(join_(...p), p[0] === '\\bO' ? '' : 'i'));
const SHIPPED = async () => [...(await relWalk(join(PKG, 'src'))), ...(await relWalk(join(PKG, 'bin'))), ...(await relWalk(join(PKG, 'tools'))), ...(await relWalk(join(PKG, 'schema'))), ...(await relWalk(MINE)), join(REPO, 'docs/PIT-THEATER-RADIO.md'), join(PKG, 'README.md')].filter((f) => /\.(?:mjs|js|json|html|css|md|txt|vtt)$|NOTICE$/.test(f));
test('HONEST STRINGS (law L6/L20): nothing we ship claims permanence, guarantees, "zero knowledge", firsts, or abbreviates the orchestra in prose', async () => {
  for (const f of await SHIPPED()) {
    let text; try { text = await read(f); } catch { continue; }
    for (const re of BANNED) { const m = re.exec(text); assert.equal(m, null, `${f.replace(REPO + '/', '')}: found "${m && m[0]}" (${re})`); }
  }
});

test('LICENCE HEADERS (law L15): every source file names its licence; the radio player is AGPL with the §7(b) term; the kit credit travels', async () => {
  const files = [...(await relWalk(join(PKG, 'src'))), ...(await relWalk(join(PKG, 'bin'))), ...(await relWalk(join(PKG, 'tools'))), ...(await relWalk(join(PKG, 'test'))), ...(await relWalk(MINE))].filter((f) => /\.(?:mjs|js|html|css)$/.test(f));
  assert.ok(files.length > 30);
  for (const f of files) {
    const head = (await read(f)).slice(0, 1500); const rel = f.replace(REPO + '/', '');
// REUSE-IgnoreStart
    assert.match(head, /SPDX-License-Identifier: /, `${rel} has no SPDX header`);
// REUSE-IgnoreEnd
    if (rel.startsWith('templates/radio/') && !rel.endsWith('guard.js')) assert.match(head, /AGPL-3\.0-or-later/, `${rel} is adapted from AGPL work`);
    else assert.match(head, /GPL-3\.0-or-later/, rel);
    assert.match(head, /Shaka Lei Kaumaka & the Open Source Orchestra ʻohana/, `${rel} has no copyright line`);
  }
  const credit = 'Built on ʻOhana Sanctuary by Open Source Orchestra: Shaka Lei Kaumaka & the AI ʻohana (https://opensourceorchestra.org)';
  for (const t of ['theater', 'radio']) { const n = await read(join(TPL, t, 'NOTICE')); assert.ok(n.includes(credit), `${t}/NOTICE carries the kit credit`); assert.match(n, /GPL-3\.0-or-later/); }
  const rn = await read(join(TPL, 'radio/NOTICE')); assert.ok(rn.includes('Built on LIVE PIT by Open Source Orchestra:\n    Shaka Lei Kaumaka & the AI ʻohana (https://opensourceorchestra.org)'), 'the §7(b) attribution is in the NOTICE verbatim');
  assert.match(await read(join(TPL, 'radio/index.html')), /Built on LIVE PIT by Open Source Orchestra: Shaka Lei Kaumaka &amp; the AI ʻohana/, 'and visible in the footer');
  for (const p of ['theater', 'radio']) assert.match(await read(join(TPL, p, 'index.html')), /Built on ʻOhana Sanctuary by Open Source Orchestra: Shaka Lei Kaumaka &amp; the AI ʻohana/, `${p} footer credit`);
  assert.ok((await read(join(TPL, 'theater/tv.js'))).includes(credit));
  for (const t of ['theater', 'radio']) assert.match(await read(join(TPL, t, 'SOURCES.md')), /Where it came from/);
});

const NAMES = ['Shaka Lei Kaumaka'];
// the addresses and doors of the originators, assembled from pieces so that this file itself is clean
const DENY = [
  join_('0x2596', '5899f4600b3AA5362ee4f34be95E5E62c934'), join_('0x1216', 'C288be58c47a65f8Ea008b404d098D177A1C'),
  ...['osoartist', 'shakalei', 'shakaleikaumaka', 'shakaohana', 'myagentohana'].map((n) => `${n}.eth`),
  ...['ohana-chat.shakaverse.workers.dev', 'chat.opensourceorchestra.org', 'osodaomeet.opensourceorchestra.org', 'theater.opensourceorchestra.org', 'artist.opensourceorchestra.org', 'lang.opensourceorchestra.org', 'frames.opensourceorchestra.org', 'shakaleikaumaka.com', 'publicinform.', 'live.zuchiangmai.app', 'zuchiangmai', 'myagentohana.com', 'github.com/Open-Source-Orchestra', 'consent@publicinform'].map((x) => x)
];
test('FORKS PAY THEMSELVES (law L21): no wallet, ENS name, hub or door of the originators in any template, generator, schema or generated site', async () => {
  const site = await mkTmp('l21'); await buildSampleSite(site);
  const files = [...(await relWalk(join(PKG, 'src'))), ...(await relWalk(join(PKG, 'bin'))), ...(await relWalk(join(PKG, 'tools'))), ...(await relWalk(join(PKG, 'schema'))), ...(await relWalk(MINE)), ...(await relWalk(site))].filter((f) => /\.(?:mjs|js|json|html|css|md|txt|vtt|yaml|yml)$|NOTICE$|\.gitignore$/.test(f));
  assert.ok(files.length > 60);
  for (const f of files) {
    const txt = await read(f); const rel = f.replace(REPO + '/', '').replace(site, '<site>');
    for (const bad of DENY) assert.ok(!txt.toLowerCase().includes(bad.toLowerCase()), `${rel} contains ${bad.slice(0, 8)}…`);
    assert.equal(/0x[0-9a-fA-F]{40}\b/.test(txt), false, `${rel} contains a wallet address`);
    // the only link to the originators is the credit line
    for (const m of txt.matchAll(/https?:\/\/[^\s"'<>)`]+/g)) { const u = m[0].replace(/[.,;]+$/, ''); if (/opensourceorchestra\.org/.test(u)) assert.equal(u.replace(/\/$/, ''), 'https://opensourceorchestra.org', `${rel}: ${u}`); }
  }
  assert.ok(NAMES.length);
});

test('NO EXTERNAL REQUESTS from any template: only the credit link, and no network API except the audited fetches', async () => {
  const ALLOWED_URLS = new Set(['https://opensourceorchestra.org', 'http://www.w3.org/2000/svg', 'http://127.0.0.1:18420/']);
  const FETCH_OK = new Set(['templates/theater/js/theater.js', 'templates/theater/tv.js', 'templates/radio/js/radio.js', 'templates/radio/js/live.js']);
  for (const f of (await relWalk(MINE)).filter((x) => /\.(?:html|js|css)$/.test(x))) {
    const txt = await read(f); const rel = f.replace(REPO + '/', '');
    for (const m of txt.matchAll(/https?:\/\/[^\s"'<>)`\\]+/g)) { const u = m[0].replace(/[.,;&]+$/, '').replace(/\/$/, ''); assert.ok(ALLOWED_URLS.has(u) || ALLOWED_URLS.has(u + '/') || /^https:\/\/[a-z0-9.-]*example\.(?:org|com|net)$/.test(u), `${rel} mentions ${u}`); }
    for (const api of [/\bsendBeacon\b/, /\bWebSocket\b/, /\bEventSource\b/, /\bXMLHttpRequest\b/, /\bimportScripts\b/, /\bnew Worker\(/, /document\.cookie/, /\blocalStorage\b/, /\bindexedDB\b/, /\beval\(/, /new Function\(/, /\.innerHTML\s*=/, /@import/, /url\(\s*['"]?https?:/]) assert.ok(!api.test(txt.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, '')), `${rel} uses ${api}`);
    if (/\bfetch\(/.test(txt) && !FETCH_OK.has(rel)) assert.fail(`${rel} calls fetch()`);
    for (const m of txt.matchAll(/\bfetch\(([^,)]*)/g)) assert.ok(!/^['"`]/.test(m[1].trim()), `${rel}: fetch() must take a validated variable, not a literal (${m[1]})`);
    for (const m of txt.matchAll(/\bimport\(([^)]*)\)/g)) assert.ok(/^['"]\.\/[a-z]+\.js['"]$/.test(m[1].trim()), `${rel}: dynamic import of ${m[1]}`);
  }
  // the TV and the radio keep their one session flag out of the storage law: sessionStorage only, and only the ✕
  const tv = await read(join(TPL, 'theater/tv.js')); assert.equal((tv.match(/sessionStorage/g) || []).length, 4); assert.ok(!/localStorage|document\.cookie/.test(tv));
});

test('the generated pages: CSP first, no inline script or handler, one main, inline data equals the data file', async () => {
  const site = await mkTmp('pages'); await buildSampleSite(site);
  for (const [page, dataId, file, kind] of [['theater/index.html', 'pit-theater-data', 'theater/data/channels.json', 'channels'], ['radio/index.html', 'pit-radio-data', 'radio/radio.json', 'radio']]) {
    const html = await read(join(site, page));
    const csp = /<meta http-equiv="Content-Security-Policy" content="([^"]+)">/.exec(html); assert.ok(csp, `${page} has a CSP meta`);
    const policy = csp[1].replace(/&#39;/g, "'");
    assert.ok(html.indexOf(csp[0]) < html.indexOf('<link rel="stylesheet"') && html.indexOf(csp[0]) < html.indexOf('<script'), 'the CSP comes before anything that loads');
    assert.match(policy, /default-src 'none'/); assert.match(policy, /script-src 'self'(?:;|$)/); assert.match(policy, /connect-src 'self'(?:;|$)/); assert.match(policy, /base-uri 'none'/); assert.match(policy, /form-action 'none'/); assert.ok(!/unsafe-inline|unsafe-eval|\*/.test(policy), policy);
    assert.equal((html.match(/<main[\s>]/g) || []).length, 1); assert.match(html, /<html lang="en">/); assert.match(html, /<title>[^<]+<\/title>/);
    assert.ok(!/\son[a-z]+\s*=/i.test(html.replace(/<script[\s\S]*?<\/script>/g, '')), 'no inline event handlers'); assert.ok(!/javascript:/i.test(html));
    const scripts = [...html.matchAll(/<script\b([^>]*)>/g)].map((m) => m[1]); assert.deepEqual(scripts.filter((a) => !/type="application\/json"/.test(a)).map((a) => a.trim()), [`type="module" src="js/${kind === 'channels' ? 'theater' : 'radio'}.js"`]);
    const m = new RegExp(`<script type="application/json" id="${dataId}">([\\s\\S]*?)</script>`).exec(html); assert.ok(m);
    assert.ok(!m[1].includes('<'), 'every < is escaped inside the inline JSON');
    assert.deepEqual(JSON.parse(m[1]), JSON.parse(await read(join(site, file))), 'the inline data and the data file are the same document');
    assert.equal(validateDoc(kind, JSON.parse(m[1])).ok, true);
    assert.match(html, /<noscript>[\s\S]*Takedown[\s\S]*<\/noscript>/);
  }
});

test('the page-side consent guard agrees with the generator’s canPublish on every combination', () => {
  const states = [...CONSENT_STATES, 'banana', undefined, null, 7];
  const yes = [undefined, {}, { confirmedBy: '' }, { confirmedBy: '  ' }, { confirmedBy: 'A' }, { confirmedAt: '2026-11-27' }, { confirmedBy: 'A', confirmedAt: 'tomorrow' }, { confirmedBy: 'A', confirmedAt: '2026-11-27' }, { confirmedBy: 'A', confirmedAt: '2026-11-27T10:00:00Z' }, { confirmedBy: 'A', confirmedAt: '2026-13-40' }, { confirmedBy: 7, confirmedAt: '2026-11-27' }, { confirmedBy: 'x'.repeat(201), confirmedAt: '2026-11-27' }];
  let n = 0;
  for (const state of states) for (const c of yes) {
    const generator = canPublish({ state, consent: c });
    const theater = theaterGuard.consentComplete({ status: state, ...(c || {}) }); const radio = radioGuard.consentComplete({ status: state, ...(c || {}) });
    assert.equal(theater, generator, `theater guard: ${state} ${JSON.stringify(c)}`); assert.equal(radio, generator, `radio guard: ${state} ${JSON.stringify(c)}`); n++;
  }
  assert.equal(n, states.length * yes.length);
  assert.deepEqual(theaterGuard.STATES, CONSENT_STATES); assert.deepEqual(radioGuard.STATES, CONSENT_STATES);
  for (const s of CONSENT_STATES.filter((x) => x !== 'private')) for (const g of [theaterGuard, radioGuard]) assert.deepEqual(g.LABELS[s], LABELS[s], `label text for ${s} must match the generator's`);
});

test('the page guard strips and refuses: normalize() keeps a media URL only for a complete yes on an allowed origin', () => {
  const base = 'http://127.0.0.1:18420/theater/'; const yes = { status: 'published_with_consent', confirmedBy: 'All', confirmedAt: '2026-11-27', line: 'ok' };
  const ch = (id, over = {}) => ({ id, number: 1, kind: 'audio', title: id, consent: { ...yes }, media: { audio: { url: 'media/a.wav', type: 'audio/wav', sha256: 'ab'.repeat(32) }, captions: 'data/a.vtt' }, ...over });
  const doc = { theater: 'T', halls: [{ id: 'main', title: 'Main' }], mediaOrigins: { audio: ['https://cdn.example.org'], video: [] }, channels: [
    ch('good'), ch('notes', { consent: { status: 'notes_only' } }), ch('pending', { consent: { status: 'consent_confirmed_media_not_attached', confirmedBy: 'A', confirmedAt: '2026-11-27' } }),
    ch('private-one', { consent: { status: 'private' } }), ch('weird', { consent: { status: 'banana' } }), ch('no-who', { consent: { status: 'published_with_consent', confirmedAt: '2026-11-27' } }),
    ch('revoked', { consent: { status: 'revoked', revokedAt: '2026-11-28' }, title: 'still named' }), ch('Bad Id'), ch('good'),
    ch('evil-js', { media: { audio: { url: 'javascript:alert(1)' } } }), ch('evil-data', { media: { audio: { url: 'data:audio/wav;base64,AAAA' } } }), ch('evil-proto', { media: { audio: { url: '//evil.example/a.wav' } } }),
    ch('evil-origin', { media: { audio: { url: 'https://evil.example/a.wav' } } }), ch('evil-http', { media: { audio: { url: 'http://cdn.example.org/a.wav' } } }), ch('evil-cred', { media: { audio: { url: 'https://u:p@cdn.example.org/a.wav' } } }),
    ch('cdn-ok', { media: { audio: { url: 'https://cdn.example.org/a.wav' } } }), ch('traversal', { media: { audio: { url: '../../etc/passwd' } } })
  ] };
  const n = theaterGuard.normalize(doc, { base });
  const by = Object.fromEntries(n.channels.map((c) => [c.id, c]));
  assert.ok(by.good.media && by.good.media.url === 'http://127.0.0.1:18420/theater/media/a.wav' && by.good.media.captions === 'http://127.0.0.1:18420/theater/data/a.vtt');
  for (const id of ['notes', 'pending', 'no-who', 'revoked', 'evil-js', 'evil-data', 'evil-proto', 'evil-origin', 'evil-http', 'evil-cred']) assert.equal(by[id].media, undefined, `${id} keeps no media URL`);
  assert.equal(by['no-who'].incomplete, true, 'published on paper but unproven: shown honestly, never played'); assert.equal(theaterGuard.labelFor(by['no-who']).short, 'Consent record incomplete');
  assert.deepEqual(Object.keys(by.revoked).sort(), ['consent', 'hall', 'id', 'kind', 'number'], 'a revoked channel keeps nothing but the fact');
  assert.ok(by['cdn-ok'].media && by['cdn-ok'].media.url === 'https://cdn.example.org/a.wav', 'an origin the owner listed');
  assert.equal(by.traversal.media.url, 'http://127.0.0.1:18420/etc/passwd', '.. is resolved against the origin and stays inside it (it can never leave)');
  assert.equal(n.channels.filter((c) => c.id === 'good').length, 1, 'duplicate ids dropped');
  for (const id of ['private-one', 'weird', 'Bad Id']) assert.equal(by[id], undefined, `${id} is dropped entirely`);
  assert.deepEqual(n.dropped.map((d) => d.why).sort(), ['id', 'id', 'state', 'state'].sort());
  // radio: the same rules
  const rdoc = { name: 'R', mediaOrigins: [], tracks: [{ id: 'ok', number: 1, title: 'ok', consent: { ...yes }, src: 'media/a.wav', lyrics: 'media/a.lyrics.txt' }, { id: 'held', number: 2, title: 'held', consent: { status: 'consent_confirmed_media_not_attached', confirmedBy: 'A', confirmedAt: '2026-11-27' }, src: 'media/held.wav' }, { id: 'priv', number: 3, title: 'p', consent: { status: 'private' }, src: 'media/p.wav' }, { id: 'evil', number: 4, title: 'e', consent: { ...yes }, src: 'https://evil.example/e.wav' }] };
  const r = radioGuard.normalize(rdoc, { base: 'http://127.0.0.1:18420/radio/' }); const rb = Object.fromEntries(r.tracks.map((t) => [t.id, t]));
  assert.equal(rb.ok.src, 'http://127.0.0.1:18420/radio/media/a.wav'); assert.equal(rb.held.src, undefined); assert.equal(rb.priv, undefined); assert.equal(rb.evil.src, undefined); assert.equal(rb.evil.incomplete, true);
});

test('allowedUrl: the shapes a hostile data file might try', () => {
  const base = 'http://127.0.0.1:18420/theater/';
  for (const g of [theaterGuard, radioGuard]) {
    for (const ok of ['media/a.wav', './media/a.wav', '/theater/media/a.wav', 'a.wav?x=1#t=2']) assert.ok(g.allowedUrl(ok, base), ok);
    for (const bad of ['javascript:alert(1)', 'data:text/html,hi', 'blob:http://127.0.0.1/x', 'file:///etc/passwd', '//evil.example/x', 'https://evil.example/x', 'http://evil.example/x', 'ftp://127.0.0.1/x', 'http://u:p@127.0.0.1:18420/x', '', 'a b', 'a\nb', 'a\u0000b', null, undefined, 42, 'x'.repeat(2100)]) assert.equal(g.allowedUrl(bad, base), null, String(bad).slice(0, 40));
    assert.ok(g.allowedUrl('https://cdn.example.org/x', base, ['https://cdn.example.org'])); assert.equal(g.allowedUrl('http://cdn.example.org/x', base, ['https://cdn.example.org']), null, 'http is never an allowed cross-origin scheme');
    assert.equal(g.allowedUrl('media/a.wav', 'not a url'), null);
  }
});

test('live.js decides like the LIVE PIT protocol, and plays only an allowed audio source', () => {
  const base = 'http://127.0.0.1:18420/radio/'; const lv = { manifest: 'live.json', allowOrigins: ['https://stream.example.org'] };
  assert.equal(live.decide({ on_air: true, sources: [{ type: 'audio', url: 'https://stream.example.org/m' }] }, lv, base).onAir, true);
  assert.equal(live.decide({ on_air: false, live: true, sources: [{ type: 'audio', url: 'https://stream.example.org/m' }] }, lv, base).onAir, false, 'the human switch wins');
  assert.equal(live.decide({ on_air: 'auto', live: true, sources: [{ type: 'audio', url: 'https://stream.example.org/m' }] }, lv, base).onAir, true);
  assert.equal(live.decide({ on_air: 'auto', live: false, sources: [{ type: 'audio', url: 'https://stream.example.org/m' }] }, lv, base).onAir, false);
  assert.equal(live.decide({ on_air: true, sources: [{ type: 'hls', url: 'https://stream.example.org/m.m3u8' }] }, lv, base).reason, 'no-playable-source', 'only the audio lane is implemented');
  assert.equal(live.decide({ on_air: true, sources: [{ type: 'audio', url: 'https://evil.example/m' }, { type: 'audio', url: 'live/m.mp3' }] }, lv, base).url, 'http://127.0.0.1:18420/radio/live/m.mp3', 'skips a source from an origin nobody listed');
  for (const junk of [null, 'x', [], 0, {}]) assert.equal(live.decide(junk, lv, base).onAir, false);
  assert.match(live.bust('https://x/y'), /\?t=\d+$/); assert.match(live.bust('https://x/y?a=1'), /&t=\d+$/);
});

test('karaoke.js: times, WebVTT, word timing, sync and deep links', async () => {
  const k = await import('../../../templates/theater/js/karaoke.js');
  const t = (s) => k.parseTime(s);
  assert.deepEqual(['12', '12.5', '1:30', '01:30', '1:02:03.5', '1m30s', '1h2m3s', '90s', '0'].map(t), [12, 12.5, 90, 90, 3723.5, 90, 3723, 90, 0]);
  for (const bad of ['', 'abc', '-5', '99:99', '1e9', '360000', ' ', null, undefined, '1:2:3:4', '1m-3s', '12px']) assert.ok(Number.isNaN(t(bad)), String(bad));
  assert.equal(k.clock(3725), '1:02:05'); assert.equal(k.clock(65), '1:05'); assert.equal(k.clock(-3), '0:00'); assert.equal(k.clock('x'), '0:00');
  const raw = '\uFEFFWEBVTT - title\r\n\r\nNOTE a note\r\nstill a note\r\n\r\nSTYLE\r\n::cue{color:red}\r\n\r\ncue-1\r\n00:00.000 --> 00:02.000 align:start\r\n<v.loud Aria>Hello &amp; <i>welcome</i> &lt;friends&gt;\r\n\r\n00:00:02,500 --> 00:00:04.000\r\nSecond <c.yellow>line</c>\r\nover two lines\r\n\r\nbad --> timing\r\nignored\r\n\r\n00:05.000 --> 00:06.000\r\n<img src=x onerror=alert(1)>\r\n';
  const cues = k.parseVtt(raw);
  assert.deepEqual(cues, [{ start: 0, end: 2, speaker: 'Aria', text: 'Hello & welcome <friends>' }, { start: 2.5, end: 4, speaker: '', text: 'Second line over two lines' }]);
  for (const notVtt of ['', 'WEBVT\n\n00:00.000 --> 00:01.000\nx', '<html>', null, 5, undefined]) assert.deepEqual(k.parseVtt(notVtt), [], String(notVtt));
  assert.deepEqual(k.parseVtt('WEBVTT\n\n00:03.000 --> 00:04.000\nlate\n\n00:01.000 --> 00:02.000\nearly\n').map((c) => c.text), ['early', 'late'], 'sorted by start');
  assert.equal(k.parseVtt('WEBVTT\n\n00:05.000 --> 00:01.000\nbackwards\n')[0].end, 5, 'an end before the start is clamped');
  const words = k.parseWords({ words: [{ w: 'b', s: 1, e: 1.5 }, { w: 'a', s: 0, e: 0.5 }] }); assert.deepEqual(words.map((w) => w.w), ['a', 'b']);
  assert.deepEqual(k.parseWords([{ word: 'x', start: 1, end: 2 }]), [{ w: 'x', s: 1, e: 2 }], 'a bare array and the long field names');
  for (const bad of [null, {}, { words: 'x' }, { words: [{ w: 1, s: 0, e: 1 }] }, { words: [{ w: 'a', s: -1, e: 1 }] }, { words: [{ w: 'a', s: 2, e: 1 }] }, { words: [{ w: 'a', s: 0, e: 1 }, null] }]) assert.deepEqual(k.parseWords(bad), [], JSON.stringify(bad));
  const withWords = k.attachWords(cues, k.parseWords({ words: [{ w: 'Hello', s: 0.1, e: 0.4 }, { w: 'there', s: 1.2, e: 1.6 }, { w: 'Second', s: 2.6, e: 3 }, { w: 'stray', s: 9, e: 9.5 }] }));
  assert.deepEqual(withWords.map((c) => c.words.map((w) => w.w)), [['Hello', 'there'], ['Second']], 'a word outside every cue is dropped');
  assert.deepEqual(k.attachWords(cues, []).map((c) => c.words), [[], []]);
  assert.deepEqual([-1, 0, 1.9, 2.2, 2.4, 2.6, 3.9, 4.3, 4.4, 99].map((x) => k.findCue(cues, x)), [-1, 0, 0, 0, -1, 1, 1, 1, -1, -1], 'silence between cues is silence');
  assert.deepEqual([-1, 0.1, 0.39, 1.2, 99].map((x) => k.findWord(withWords[0].words, x)), [-1, 0, 0, 1, 1]);
  assert.equal(k.cueProgress({ start: 0, end: 2 }, 1), 0.5); assert.equal(k.cueProgress({ start: 0, end: 2 }, 5), 1); assert.equal(k.cueProgress({ start: 3, end: 4 }, 0), 0);
  assert.deepEqual(k.cuesFromWords(Array.from({ length: 10 }, (_, i) => ({ w: `w${i}`, s: i, e: i + 0.5 })), { maxWords: 4 }).map((c) => c.text), ['w0 w1 w2 w3', 'w4 w5 w6 w7', 'w8 w9']);
  assert.deepEqual(k.parseDeepLink('?channel=second-tone&t=3&hall=main'), { channel: 'second-tone', hall: 'main', t: 3 });
  assert.deepEqual(k.parseDeepLink('#channel=x1&t=1m5s'), { channel: 'x1', hall: null, t: 65 });
  for (const hostile of ['?channel=../x', '?channel=<script>', '?channel=A', '?channel=a%20b', '?t=-5&channel=ok', '?t=1e9', '?hall=%00']) { const d = k.parseDeepLink(hostile); assert.ok(d.channel === null || d.channel === 'ok', hostile); assert.equal(d.hall, null); assert.equal(d.t, null); }
  assert.deepEqual(k.parseDeepLink(undefined), { channel: null, hall: null, t: null });
  const huge = 'WEBVTT\n\n' + Array.from({ length: 25000 }, (_, i) => `00:00:${String(i % 60).padStart(2, '0')}.000 --> 00:00:59.000\nline ${i}\n`).join('\n');
  assert.ok(k.parseVtt(huge).length <= 20000, 'capped');
});

test('the search index: titles of public items, spoken words of published ones, never a prototype key', async () => {
  const site = await mkTmp('search'); await buildSampleSite(site);
  const idx = JSON.parse(await read(join(site, 'pit/data/search-index.json')));
  assert.equal(idx.spec, 'pit-search-index/0.2');
  assert.deepEqual(searchIndex(idx, 'sine waves').map((r) => [r.type, r.id]).sort(), [['cue', 'welcome-tone'], ['doc', 'sunrise-tone'], ['doc', 'welcome-tone']], 'two notes (theater and radio) and one spoken line match; the second tone does not say it');
  const hits = searchIndex(idx, 'nobody recorded');
  assert.deepEqual(hits.map((h) => [h.type, h.id]), [['doc', 'welcome-tone'], ['cue', 'welcome-tone']]); assert.match(hits[1].href, /^theater\/\?channel=welcome-tone&t=2$/);
  assert.equal(searchIndex(idx, 'surgery').length, 0); assert.equal(searchIndex(idx, 'taken down').filter((r) => r.id === 'takedown-demo').length, 0, 'a revoked item is not indexed at all');
  assert.ok(searchIndex(idx, 'gathering').some((r) => r.id === 'notes-demo'), 'the public-safe title of a notes-only item is findable');
  for (const q of ['constructor', '__proto__', 'hasOwnProperty', 'toString', '', '   ', 'a', '🙂']) assert.deepEqual(searchIndex(idx, q), [], JSON.stringify(q));
  assert.deepEqual(tokenize('ʻOhana, the Ōlelo — 12'), ['ohana', 'the', 'olelo', '12']);
  assert.deepEqual(searchIndex(null, 'x'), []); assert.deepEqual(searchIndex({ docs: [], terms: null }, 'x'), []);
  const st = await loadState(site); const again = await buildSearchIndex(st, async (rel) => read(join(site, rel)).catch(() => null));
  assert.deepEqual(again, idx, 'regenerating gives the same index');
});

test('tools/make-sample-media.mjs writes only synthetic files — every WAV a sine-wave file of at most 60 KB — and the same bytes every time', async () => {
  const a = await mkTmp('sm-a'); const b = await mkTmp('sm-b');
  const run = (d) => spawnSync(process.execPath, [join(PKG, 'tools/make-sample-media.mjs'), d], { encoding: 'utf8' });
  assert.equal(run(a).status, 0); assert.equal(run(b).status, 0);
  const fa = await walk(a); const fb = await walk(b); assert.deepEqual(fa, fb);
  for (const rel of fa) { assert.deepEqual(await readFile(join(a, rel)), await readFile(join(b, rel)), rel); if (rel.endsWith('.wav')) { const st = await stat(join(a, rel)); assert.ok(st.size <= 60000, `${rel}: ${st.size}`); } }
  assert.ok(fa.includes('theater/welcome-tone.wav') && fa.includes('radio/sunrise-tone.lyrics.txt'));
  assert.equal(spawnSync(process.execPath, [join(PKG, 'tools/make-sample-media.mjs')], { encoding: 'utf8' }).status, 2, 'usage');
  const viaCli = await mkTmp('sm-c'); assert.equal(spawnSync(process.execPath, [join(PKG, 'bin/pit-kit.mjs'), 'sample-media', viaCli], { encoding: 'utf8' }).status, 0);
  assert.ok((await walk(viaCli)).includes('welcome-tone.wav'));
});
