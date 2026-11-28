// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// X-hardening (PAʻA review DOOR-5 and its siblings): every parser of this kit that reads text somebody else wrote runs in time
// proportional to that text. The inputs below are the hostile shapes — one unclosed "<" repeated, a voice tag whose class list is
// ambiguous, a run of address characters, a thousand closing tags with no opener — and each is measured against a budget that the
// previous implementations missed by seconds to minutes (the quadratic and exponential regular expressions they were written with).
// A second half pins the OTHER direction: for ordinary and for random small inputs the new scanners say exactly what the old ones said.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { readFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseVtt } from '../../../templates/theater/js/karaoke.js';
import * as theaterGuard from '../../../templates/theater/js/guard.js';
import * as radioGuard from '../../../templates/radio/js/guard.js';
import { checkLive } from '../../../templates/radio/js/live.js';
import { scanText, scanHtml, addChannel, buildSearchIndex, loadState } from '../src/index.mjs';
import { emptySite, media, YES, NOW } from './helpers/site.mjs';
import { cleanup } from './helpers/tmp.mjs';
after(cleanup);

const BUDGET_MS = 2000; // the new code needs a few milliseconds for each of these (the budget leaves room for a busy machine); the old code needed 4 to 60 seconds, or never finished
const timed = (fn) => { const t0 = performance.now(); const r = fn(); return { ms: performance.now() - t0, r }; };
const within = (label, fn) => { const { ms, r } = timed(fn); assert.ok(ms < BUDGET_MS, `${label}: ${Math.round(ms)} ms (budget ${BUDGET_MS} ms)`); return r; };
const cue = (body) => `WEBVTT\n\n00:00.000 --> 00:01.000\n${body}\n`;
const NEXT = '\n00:02.000 --> 00:03.000\nnext line\n';

// ── DOOR-5 · WebVTT ─────────────────────────────────────────────────────────────────────────────────────────────
test('DOOR-5 · a caption cue of 100 kB of unclosed "<" parses in milliseconds (the old tag-stripping regex was quadratic: 256 kB ≈ 1 minute)', () => {
  const r = within('100000 × "<"', () => parseVtt(cue('<'.repeat(100000)) + NEXT));
  assert.deepEqual(r.map((c) => c.text.length), [2000, 9], 'the cue is cut at 2000 characters as before; the next cue is untouched');
  within('30000 × "<b"', () => parseVtt(cue('<b'.repeat(30000)) + NEXT));
  within('"<" and ">" interleaved with text, 250 kB', () => parseVtt(cue('a<b>'.repeat(60000)) + NEXT));
  within('many cues, each hostile', () => parseVtt('WEBVTT\n\n' + Array.from({ length: 2000 }, (_, i) => `00:00:${String(i % 60).padStart(2, '0')}.000 --> 00:00:59.000\n${'<'.repeat(100)}\n`).join('\n')));
});

test('DOOR-5 · a voice tag whose class list is ambiguous does not hang the tab (the old pattern `(?:\\.[^\\s>]+)*` is exponential: a 62-character cue)', () => {
  const r = within('<v.a.a.a… ×30', () => parseVtt(cue('<v' + '.a'.repeat(30) + '!') + NEXT));
  assert.equal(r[0].speaker, '', 'no closing ">" ⇒ no voice tag');
  assert.ok(r[0].text.startsWith('<v.a.a.a'), 'and the characters stay text');
  const ok = within('a long but well-formed voice tag', () => parseVtt(cue('<v' + '.a'.repeat(5000) + ' Aria>Hello')));
  assert.deepEqual([ok[0].speaker, ok[0].text], ['Aria', 'Hello']);
});

test('DOOR-5 · whitespace runs and repeated "<v " without a closing ">" are linear too (the old voice pattern retried the whole tail from every one)', () => {
  within('"<v" + 100000 spaces', () => parseVtt(cue('<v' + ' '.repeat(100000)) + NEXT));
  within('"<v " × 40000', () => parseVtt(cue('<v '.repeat(40000)) + NEXT));
  within('"<v." × 40000 (class runs that overlap)', () => parseVtt(cue('<v.'.repeat(40000)) + NEXT));
  within('"<v" + 50000 tabs + "x"', () => parseVtt(cue('<v' + '\t'.repeat(50000) + 'x') + NEXT));
  // one ">" at the very end: every candidate has to know where it is without searching for it again
  const r = within('"<v." × 40000 then one ">"', () => parseVtt(cue('<v.'.repeat(40000) + '>') + NEXT));
  assert.deepEqual(r.map((c) => c.text), ['next line'], 'the whole run is one tag (as before), so that cue has no words and is dropped');
});

test('DOOR-5 · one 256 kB single-cue file (the largest the kit accepts) is fast, and the text is cut as before', () => {
  const body = ('<v.x Aria>Hello <i>there</i> <').repeat(9000).slice(0, 250000);
  const r = within('256 kB cue', () => parseVtt(cue(body)));
  assert.equal(r.length, 1);
  assert.ok(r[0].text.length <= 2000 && r[0].speaker === 'Aria');
});

// ── the other direction: the same answers as before on ordinary and on random small inputs ──────────────────────────
const ENT = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&nbsp;': ' ', '&quot;': '"', '&#39;': "'" };
/** THE OLD SEMANTICS of one cue body, written out with the old patterns — the reference the new scanner is held to */
function oldBody(body) {
  const v = /<v(?:\.[^\s>]+)*\s+([^>]+)>/.exec(body);
  const dec = (s) => s.replace(/&(?:amp|lt|gt|nbsp|quot|#39);/g, (e) => ENT[e]);
  const speaker = v ? dec(v[1].trim()).slice(0, 120) : '';
  const text = dec(body.replace(/<[^>]*>/g, '')).replace(/\s+/g, ' ').trim().slice(0, 2000);
  return { speaker, text };
}
function lcg(seed) { let s = seed >>> 0; return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; }; }

test('DOOR-5 · random small cue bodies: speaker and text are exactly what the old patterns produced (60 000 bodies over a hostile alphabet)', () => {
  const rnd = lcg(0x0eaf);
  const alphabet = ['<', '>', '<', 'v', '.', ' ', 'a', 'b', '&amp;', '&lt;', '\t', ' ', '/', 'v.', '<v', '<v ', '<v.x ', '>', 'i', 'é'];
  let withSpeaker = 0, withTag = 0;
  for (let n = 0; n < 60000; n++) {
    const len = Math.floor(rnd() * 14);
    let body = ''; for (let k = 0; k < len; k++) body += alphabet[Math.floor(rnd() * alphabet.length)];
    const want = oldBody(body);
    const got = parseVtt(cue(body));
    if (want.speaker) withSpeaker++; if (/<[^>]*>/.test(body)) withTag++;
    if (!want.text) { assert.deepEqual(got, [], JSON.stringify(body)); continue; }
    assert.deepEqual([got[0]?.speaker, got[0]?.text], [want.speaker, want.text], JSON.stringify(body));
  }
  assert.ok(withSpeaker > 500 && withTag > 5000, `the generator reaches the interesting cases (${withSpeaker} voice tags, ${withTag} tags)`);
});

test('DOOR-5 · ordinary captions: voice tags, class lists, nested tags, entities, a stray "<" — unchanged', () => {
  const same = (body) => { const w = oldBody(body); assert.deepEqual(parseVtt(cue(body)).map((c) => [c.speaker, c.text]), w.text ? [[w.speaker, w.text]] : [], body); }; // a cue with no words is dropped, as ever
  for (const b of ['<v Aria>Hello</v>', '<v.loud Aria>Hello &amp; welcome', '<v.a.b.c Zed Q. Public>x</v>', '<v Aria><i>emph</i> and <b>bold</b></v>', 'a < b and c > d', '2 < 3', '<c.yellow>word</c> <00:00:01.000>next', '<ruby>漢<rt>kan</rt></ruby>', '<video>not a voice</video>', '<v>', '<v >', '<v  >', '<v. Name>text', '<v.. Name>text', '<v.x>no name</v>', '<v Aria', 'x <v Bob> y <v Carl> z']) same(b);
  assert.equal(parseVtt(cue('<v.x Aria Bell>hi')).length, 1);
});

test('DOOR-5 · stripTags (the shared helper) removes every "<…>" and leaves an unclosed "<" as text — exactly /<[^>]*>/g, in one pass', async () => {
  const { stripTags } = await import('../../../templates/theater/js/karaoke.js');
  assert.equal(typeof stripTags, 'function');
  const rnd = lcg(0xbeef); const alphabet = ['<', '>', 'a', ' ', 'b', '<<', '>>', '\n'];
  for (let n = 0; n < 40000; n++) {
    let s = ''; const len = Math.floor(rnd() * 16); for (let k = 0; k < len; k++) s += alphabet[Math.floor(rnd() * alphabet.length)];
    assert.equal(stripTags(s), s.replace(/<[^>]*>/g, ''), JSON.stringify(s));
    assert.equal(stripTags(s, ' '), s.replace(/<[^>]*>/g, ' '), JSON.stringify(s));
  }
  within('stripTags on 1 MB of "<"', () => stripTags('<'.repeat(1000000)));
});

// ── pit build: a hostile caption file does not freeze `pit add`, the search index, or the scan that guards the file ──
test('DOOR-5 · a hostile 120 kB caption file is added, scanned and indexed in seconds (every stage that read it was quadratic or worse)', async () => {
  const root = await emptySite();
  const bomb = ['WEBVTT', '', '00:00.000 --> 00:02.000', '<'.repeat(60000), '', '00:02.000 --> 00:04.000', 'a'.repeat(60000), '', '00:04.000 --> 00:06.000', '<v' + '.a'.repeat(27) + '!', '', '00:06.000 --> 00:08.000', 'a real line of the talk', ''].join('\n');
  assert.ok(bomb.length < 262144, 'inside the 256 kB the kit accepts');
  const t0 = performance.now();
  await addChannel(root, media('talk.wav', 2, 523), { id: 'bomb', title: 'A talk with a hostile caption file', consent: 'published_with_consent', confirmation: YES, captions: { data: Buffer.from(bomb), name: 'bomb.vtt' }, now: NOW });
  const ms = performance.now() - t0;
  assert.ok(ms < 6000, `add took ${Math.round(ms)} ms`);
  const idx = JSON.parse(await readFile(join(root, 'pit/data/search-index.json'), 'utf8'));
  assert.ok(idx.cues.some((c) => c[2] === 'a real line of the talk'), 'the honest cue is searchable');
  const t1 = performance.now(); const again = await buildSearchIndex(await loadState(root), async (rel) => readFile(join(root, rel), 'utf8').catch(() => null));
  assert.ok(performance.now() - t1 < 3000); assert.deepEqual(again, idx, 'regenerating gives the same index');
});

// ── the secret/PII scanner ───────────────────────────────────────────────────────────────────────────────────────
test('DOOR-5 · the scanner reads one long token in milliseconds (the old email pattern re-read the whole run from every character: 200 kB ≈ 35 s)', () => {
  const f = within('100 kB of "a"', () => scanText('a'.repeat(100000)));
  assert.deepEqual(f, []);
  within('100 kB of "a."', () => scanText('a.'.repeat(50000)));
  within('100 kB of digits', () => scanText('1'.repeat(100000)));
  within('a base64-looking run of 100 kB (an embedded bitmap)', () => scanText('data:image/png;base64,' + 'A'.repeat(100000)));
  within('"a@" × 50000', () => scanText('a@'.repeat(50000)));
  within('"a@b." × 25000', () => scanText('a@b.'.repeat(25000)));
  within('one address after 100 kB of address characters', () => { const r = scanText('x'.repeat(100000) + '@private-mail.net'); assert.equal(r.length, 1); return r; });
});

const AT = '@'; // addresses are assembled at run time, never typed whole (law L18 d: no address at a real domain in the repository)
const OLD_EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g;
const RESERVED = /@(?:example\.(?:com|org|net|invalid)|[a-z0-9.-]*\.invalid|[a-z0-9.-]*\.test|localhost)$/i;
test('DOOR-5 · the email rule finds the very same addresses as the old pattern (random strings, 80 000 of them)', () => {
  const rnd = lcg(0x5ca9); const alphabet = ['a', 'b', '1', '.', '-', '_', '%', '+', '@', '@', ' ', 'com', 'org', '.co', 'x.y', ',', '<', '"', 'é', 'example.com', '.invalid', '.test', 'A', 'me' + AT + 'mail.net', 'q' + AT + 'localhost'];
  let hits = 0;
  for (let n = 0; n < 80000; n++) {
    let s = ''; const len = Math.floor(rnd() * 12); for (let k = 0; k < len; k++) s += alphabet[Math.floor(rnd() * alphabet.length)];
    const want = []; OLD_EMAIL.lastIndex = 0; let m;
    while ((m = OLD_EMAIL.exec(s))) { if (m.index === OLD_EMAIL.lastIndex) OLD_EMAIL.lastIndex++; if (!RESERVED.test(m[0])) want.push(m.index + 1); }
    const got = scanText(s).filter((f) => f.rule === 'email').map((f) => f.col);
    if (want.length) hits++;
    assert.deepEqual(got, want, JSON.stringify(s));
  }
  assert.ok(hits > 3000, `the generator reaches real addresses (${hits})`);
  assert.deepEqual(scanText('write to a.b+c' + AT + 'sub.private-mail.net, or d' + AT + 'e.fr.').filter((f) => f.rule === 'email').map((f) => f.col), [10, 41]);
  assert.deepEqual(scanText('Bob.Real' + AT + 'Private-Mail.NET', { allowEmails: ['bob.real' + AT + 'private-mail.net'] }), [], 'the configured takedown address is still allowed, any case');
});

// ── the time-honest scanner ──────────────────────────────────────────────────────────────────────────────────────
const NOW_D = new Date('2026-11-28T00:00:00Z');
test('DOOR-5 · the time-honest scanner is linear in the page: unmatched closing tags, unclosed comments, thousands of findings, deep nesting', () => {
  within('40000 "<div>" then 40000 "</span>"', () => scanHtml('<div>'.repeat(40000) + '</span>'.repeat(40000), { now: NOW_D }));
  within('40000 unclosed "<!--"', () => scanHtml('<p>x</p>' + '<!--'.repeat(40000), { now: NOW_D }));
  const stale = '<p>Join us <time datetime="2020-01-01">x</time></p>\n';
  const f = within('8000 stale blocks (a line number for each)', () => scanHtml(stale.repeat(8000), { now: NOW_D }));
  assert.equal(f.length, 8000); assert.deepEqual([f[0].line, f[1].line, f[7999].line], [1, 2, 8000], 'the line numbers are the same ones the old scan counted');
  within('6000 levels deep, a stale <time> at every one of them', () => scanHtml('<div>'.repeat(6000) + '<time datetime="2020-01-01">x</time>'.repeat(6000), { now: NOW_D }));
  within('a stale block whose text is 6000 "<"', () => scanHtml('<section><p>Join us <time datetime="2020-01-01">x</time>' + '<'.repeat(6000) + '</p></section>'.repeat(30), { now: NOW_D }));
});

test('DOOR-5 · the time-honest scanner still finds what it found: nested close tags, comments, line numbers, retired markers far up the tree', () => {
  const page = '<!-- <time datetime="2020-01-01">hidden in a comment</time> -->\n<main>\n<section data-retired>\n<div><div><div><p>Join us <time datetime="2020-01-01">old</time></p></div></div></div>\n</section>\n<section>\n  <p>Join us <time datetime="2020-02-02">stale</time> for the call</p>\n</section>\n</main>';
  const f = scanHtml(page, { now: NOW_D });
  assert.deepEqual(f.map((x) => [x.line, x.datetime]), [[7, '2020-02-02']], 'the comment is not scanned, the retired section is clean, the stale block is found on its own line');
  const broken = '<div><span>a</div></span><p>Join us <time datetime="2020-01-01">x</time></p></p></div></div>';
  assert.equal(scanHtml(broken, { now: NOW_D }).length, 1, 'mismatched and surplus closing tags do not lose the finding');
});

// ── the page reads a file only up to a cap ───────────────────────────────────────────────────────────────────────
const bytes = (x) => (typeof x === 'string' ? new TextEncoder().encode(x) : x);
const streamOf = (chunks, headers = {}) => new Response(new ReadableStream({ start(c) { for (const x of chunks) c.enqueue(bytes(x)); c.close(); } }), { headers });
function endless({ chunk = 4096, byte = 97, signal = null } = {}) {
  const st = { pulled: 0, cancelled: false };
  const body = new ReadableStream({
    start(c) { if (signal) signal.addEventListener('abort', () => { try { c.error(new DOMException('aborted', 'AbortError')); } catch { /* already closed */ } }); },
    async pull(c) { await new Promise((r) => setImmediate(r)); st.pulled++; c.enqueue(new Uint8Array(chunk).fill(byte)); }, // chunks arrive as network events do: between them the event loop (timers, abort) runs
    cancel() { st.cancelled = true; }
  });
  return { st, res: new Response(body) };
}

test('DOOR-5 · readText (the page’s one reader of fetched text): reads what fits, refuses or truncates at the cap, stops pulling from a stream that never ends', async () => {
  for (const [name, g] of [['theater', theaterGuard], ['radio', radioGuard]]) {
    assert.equal(typeof g.readText, 'function', name);
    assert.equal(await g.readText(streamOf(['héllo ', 'wörld ✓']), 100), 'héllo wörld ✓', `${name}: ordinary text, several chunks, multi-byte characters`);
    const split = bytes('✓✓✓'); assert.equal(await g.readText(streamOf([split.subarray(0, 4), split.subarray(4)]), 100), '✓✓✓', `${name}: a character cut between two chunks is whole again`);
    assert.equal(await g.readText(streamOf(['x'.repeat(100)]), 100), 'x'.repeat(100), `${name}: exactly the cap is fine`);
    await assert.rejects(g.readText(streamOf(['x'.repeat(60), 'x'.repeat(41)]), 100), /too large/, `${name}: one byte over the cap is refused`);
    assert.equal(await g.readText(streamOf(['x'.repeat(60), 'y'.repeat(60)]), 100, { truncate: true }), 'x'.repeat(60) + 'y'.repeat(40), `${name}: truncate keeps the opening bytes`);
    // the declared length is enough to refuse, without reading a byte
    const declared = new Response(new ReadableStream({ pull(c) { c.enqueue(bytes('x')); } }), { headers: { 'content-length': '5000000' } });
    await assert.rejects(g.readText(declared, 1000), /too large/, `${name}: a declared length over the cap is refused up front`);
    // a stream that never ends
    const e = endless();
    const t0 = performance.now(); await assert.rejects(g.readText(e.res, 64 * 1024), /too large/);
    assert.ok(e.st.cancelled, `${name}: the source is told to stop`); assert.ok(e.st.pulled < 100, `${name}: it did not keep pulling (${e.st.pulled} chunks)`); assert.ok(performance.now() - t0 < 2000);
    const e2 = endless({ byte: 98 }); const cut = await g.readText(e2.res, 65536, { truncate: true });
    assert.equal(cut.length, 65536); assert.ok(/^b+$/.test(cut)); assert.ok(e2.st.cancelled && e2.st.pulled < 100, `${name}: truncating also stops the stream`);
  }
});

test('DOOR-5 · the two copies of readText are the same code (the theater and the radio ship one file each; nothing may drift)', () => {
  const grab = (p) => { const s = readFileSync(new URL(p, import.meta.url), 'utf8'); const i = s.indexOf('export async function readText'); assert.ok(i > 0, p); return s.slice(i); };
  assert.equal(grab('../../../templates/theater/js/guard.js'), grab('../../../templates/radio/js/guard.js'));
});

test('DOOR-5 · live.js refuses a live manifest of megabytes — it is a handful of fields — and a stream that never ends costs nothing', async () => {
  const live = { manifest: 'live.json', allowOrigins: [] }; const base = 'https://door.example/radio/';
  const real = globalThis.fetch;
  try {
    let e = null; let seen = null;
    globalThis.fetch = async (url, init) => { seen = init; e = endless({ byte: 32, signal: init.signal }); return e.res; }; // a real fetch ends its body when the page aborts
    const t0 = performance.now(); const r = await checkLive(live, base, { timeoutMs: 3000 });
    assert.deepEqual([r.onAir, r.reason], [false, 'too-large']);
    assert.ok(performance.now() - t0 < 2000, 'answered at the cap, not at the timeout'); assert.ok(e.st.cancelled && e.st.pulled < 100, `${e.st.pulled} chunks`);
    assert.equal(seen.credentials, 'omit');
    globalThis.fetch = async () => new Response(JSON.stringify({ on_air: true, title: 'Evening set', sources: [{ type: 'audio', url: 'https://door.example/radio/live/stream.mp3' }] }), { headers: { 'content-type': 'application/json' } });
    const ok = await checkLive(live, base); assert.equal(ok.onAir, true); assert.equal(ok.title, 'Evening set');
    globalThis.fetch = async () => { throw new TypeError('network'); };
    assert.equal((await checkLive(live, base)).reason, 'unreachable');
    globalThis.fetch = async () => new Response('not json{', { status: 200 }); assert.equal((await checkLive(live, base)).reason, 'unreachable');
  } finally { globalThis.fetch = real; }
});

// ── law L2 at the pit-kit command line: a flag that names a secret is refused before the command runs ─────────────────
test('L2 · pit-kit refuses every secret-looking flag — `--key` too — as --x=V and --x V, before and after the command: exit 3, never echoed, nothing written', async () => {
  const bin = fileURLToPath(new URL('../bin/pit-kit.mjs', import.meta.url));
  const dir = await emptySite();
  const CANARY = 'canary-value-' + 'q7z9x2k4m8';
  const bad = [];
  for (const name of ['passphrase', 'key', 'password', 'token', 'seed', 'mnemonic', 'private-key', 'api-key', 'secret']) {
    for (const form of [[`--${name}=${CANARY}`], [`--${name}`, CANARY]]) {
      for (const argv of [['check', dir, ...form], [...form, 'check', dir]]) {
        const r = spawnSync(process.execPath, [bin, ...argv], { encoding: 'utf8' });
        const said = r.stdout + r.stderr;
        if (r.status !== 3 || said.includes(CANARY) || !/refused/.test(said)) bad.push(`${argv.join(' ').replace(dir, '<dir>')} → exit ${r.status}: ${said.slice(0, 80).replace(/\n/g, ' ')}`);
      }
    }
  }
  assert.deepEqual(bad, []);
});
