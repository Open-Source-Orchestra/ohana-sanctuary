// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// 🌊 The library's network copies (lane library-copies, 5–6 Dec 2026), offline: site/js/copies.mjs checks data/copies.json and draws the strip with the
// page's own `h` — here a tiny tree builder, so 0, 1 and 3 copies render in Node without a browser. A copy shows only when PROVEN; every link is built
// from checked parts; mainnet and testnet anchors never look alike; the page never fetches a gateway, a mirror or an explorer; size caps hold.
// Each rule has a mutation twin (tests/site/helpers/mutant.mjs): the weakened copy shows what the real module refuses.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { SPEC, LIMITS, EMPTY_LINE, MACHINE_LINE, SWARM_GATEWAY, HTML_START, HTML_END, INK, copiesView, renderCopies, copiesHtml, checkCopy, utcLabel, swarmReadUrl, hashscanUrl } from '../../site/js/copies.mjs';
import { HONEST_RE } from '../lib/lint-honest.mjs';
import { mutant } from './helpers/mutant.mjs';
import { SITE } from './helpers/paths.mjs';
import { sha } from '../lib/copies-fixtures.mjs';

const html = readFileSync(join(SITE, 'index.html'), 'utf8');
const css = readFileSync(join(SITE, 'css/site.css'), 'utf8');
const lib = readFileSync(join(SITE, 'js/library.js'), 'utf8');
const src = readFileSync(join(SITE, 'js/copies.mjs'), 'utf8');

// ── a tiny `h`: { tag, attrs, kids } trees; text and queries over them ──
const h = (tag, attrs, ...kids) => ({ tag, attrs: attrs || {}, kids: kids.flat(Infinity).filter((k) => k !== null && k !== undefined && k !== false) });
const textOf = (n) => (typeof n === 'string' ? n : `${n.attrs.text ?? ''}${n.kids.map(textOf).join('')}`);
const all = (nodes, pred, acc = []) => { for (const n of [].concat(nodes)) { if (typeof n === 'string') continue; if (pred(n)) acc.push(n); all(n.kids, pred, acc); } return acc; };
const cls = (c) => (n) => String(n.attrs.class || '').split(' ').includes(c);
const draw = (input) => renderCopies(copiesView(input), { h });

const REF = sha('one swarm reference');
const PIECE = 'bafkzcibcgybzgafrv5wlq7dntvnlhfkeszmjmhtra3xavtdrom3zbvbcqdhcmaq'; // pieceCidOf(200 × 0x07) — synthetic bytes
const swarmPublic = (x = {}) => ({ network: 'swarm', chain: 'mainnet', layer: 'public', ref: REF, read_via: 'bytes', objects: 1, files: 12, bytes: 18944, state: 'proven', proven_at: '2026-12-06T02:41:07.512Z', checked_from: SWARM_GATEWAY, anchor: null, ...x });
const swarmSynthetic = (x = {}) => ({ ...swarmPublic(), layer: 'synthetic', ref: sha('header ref'), objects: 5, files: null, bytes: 26876, proven_at: '2026-12-06T02:58:31.004Z', anchor: { network: 'mainnet', topic: '0.0.9000001', sequence: 3, consensus_timestamp: '1796526072.123456789' }, ...x });
const filecoinSynthetic = (x = {}) => ({ network: 'filecoin', chain: 'mainnet', layer: 'synthetic', ref: PIECE, read_via: null, objects: 5, files: null, bytes: 26876, state: 'proven', proven_at: '2026-12-06T03:20:12.250Z', checked_from: null, anchor: null, ...x });
const doc = (...copies) => ({ spec: SPEC, copies });

test('the committed data/copies.json is a list the page shows WHOLE (nothing hidden, nothing refused); the empty default says honestly: no network copy yet — the shelf is synthetic', () => {
  const text = readFileSync(join(SITE, 'data/copies.json'), 'utf8');
  const live = copiesView(text);
  assert.deepEqual([live.hidden, live.clipped, live.refused], [0, 0, null], 'every committed entry is proven and understood (write it with tools/copies-from-index.mjs, never by hand)');
  if (live.items.length === 0) assert.equal(text, '{"spec":"ohana-copies/0.1","copies":[]}\n', 'the committed default (the brief, 5 Dec 2026)');
  const v = copiesView('{"spec":"ohana-copies/0.1","copies":[]}\n');
  assert.deepEqual([v.items.length, v.hidden, v.clipped, v.refused], [0, 0, 0, null]);
  const tree = renderCopies(v, { h });
  assert.equal(all(tree, cls('copies-empty')).length, 1);
  assert.match(textOf(all(tree, cls('copies-empty'))[0]), /No network copy yet — the shelf is synthetic\./);
  assert.equal(all(tree, (n) => n.tag === 'a').length, 0, 'no link when there is no copy');
  assert.match(tree.map(textOf).join(' '), /machines of the ʻohana/, 'machines say they are machines (L7)');
  assert.equal(EMPTY_LINE.startsWith('No network copy yet — the shelf is synthetic.'), true);
});

test('one copy renders: badges, the short reference with a copy button that carries the FULL reference, the read link built from the reference, the proof time', () => {
  const tree = draw(doc(swarmPublic()));
  const items = all(tree, cls('copy'));
  assert.equal(items.length, 1);
  const t = textOf(items[0]);
  for (const w of ['🐝 Swarm', 'mainnet', 'public layer', 'one tar of public files · 12 files · 18,944 bytes', '✅ proven', '6 Dec 2026 · 02:41 UTC', 'read back byte-exact from api.gateway.ethswarm.org', 'kept while its postage stamp is paid']) assert.ok(t.includes(w), `"${w}" in: ${t}`);
  const btn = all(items, (n) => n.tag === 'button')[0];
  assert.equal(btn.attrs['data-ref'], REF, 'the button copies the whole reference');
  assert.equal(btn.attrs.type, 'button');
  assert.match(btn.attrs['aria-label'], /^Copy the full reference/);
  const code = all(items, (n) => n.tag === 'code')[0];
  assert.equal(code.attrs.title, REF); assert.ok(code.attrs.text.includes('…') && code.attrs.text.length < 24, 'short on screen, whole in the title');
  const links = all(items, (n) => n.tag === 'a');
  assert.deepEqual(links.map((a) => a.attrs.href), [`https://api.gateway.ethswarm.org/bytes/${REF}`], 'the driver uploads with POST /bytes — so the read link is GET /bytes/{ref}');
  assert.ok(links.every((a) => a.attrs.rel === 'noopener noreferrer' && !a.attrs.target), 'no new window, no referrer');
  assert.match(textOf(all(items, cls('anchor-none'))[0]), /no Hedera anchor yet/);
  // a manifest upload (the gateway's /bzz) reads at /bzz/{ref}/
  assert.equal(all(draw(doc(swarmPublic({ read_via: 'bzz' }))), (n) => n.tag === 'a')[0].attrs.href, `https://api.gateway.ethswarm.org/bzz/${REF}/`);
});

test('three copies render (Swarm public · Swarm synthetic · Filecoin synthetic): mainnet and testnet anchors are labelled and linked differently; private layers say ciphertext', () => {
  const v = copiesView(doc(swarmPublic({ anchor: { network: 'testnet', topic: '0.0.9000002', sequence: 7, consensus_timestamp: null } }), swarmSynthetic(), filecoinSynthetic()));
  assert.equal(v.items.length, 3);
  assert.match(v.line, /^3 network copies, proven on Swarm and Filecoin — tap a link to see for yourself\.$/);
  assert.match(copiesView(doc(swarmPublic())).line, /^One network copy, proven on Swarm — /);
  const tree = renderCopies(v, { h });
  const items = all(tree, cls('copy'));
  assert.deepEqual(items.map((n) => [n.attrs['data-network'], n.attrs['data-chain'], n.attrs['data-layer']]), [['swarm', 'mainnet', 'public'], ['swarm', 'mainnet', 'synthetic'], ['filecoin', 'mainnet', 'synthetic']]);
  const test_ = all(items[0], cls('anchor-testnet'))[0]; const main_ = all(items[1], cls('anchor-mainnet'))[0];
  assert.ok(test_ && main_, 'each anchor carries its own network class');
  assert.equal(all(test_, (n) => n.tag === 'a')[0].attrs.href, 'https://hashscan.io/testnet/topic/0.0.9000002');
  assert.equal(all(main_, (n) => n.tag === 'a')[0].attrs.href, 'https://hashscan.io/mainnet/topic/0.0.9000001');
  assert.match(textOf(test_), /🧪 anchored on Hedera testnet — a rehearsal network · topic 0\.0\.9000002 · message #7/);
  assert.match(textOf(main_), /⛓️ anchored on Hedera mainnet · topic 0\.0\.9000001 · message #3 · 6 Dec 2026 · 03:01 UTC/);
  assert.doesNotMatch(textOf(test_), /mainnet/, 'a testnet anchor never says mainnet');
  // the synthetic Swarm copy: ciphertext note + a link to its signed header; the Filecoin copy: PieceCID, no gateway link, the data-set wording
  assert.match(textOf(items[1]), /sealed ciphertext — readable only with its owner’s key/);
  assert.equal(all(items[1], (n) => n.tag === 'a')[0].attrs.href.startsWith(`${SWARM_GATEWAY}/bytes/`), true);
  assert.match(textOf(items[2]), /🗄️ Filecoin.*PieceCID.*read back byte-exact by its PieceCID.*kept while its data set is paid/s);
  assert.equal(all(items[2], (n) => n.tag === 'a').length, 0, 'no made-up retrieval link for a PieceCID');
  // a private (non-synthetic) ciphertext copy: the brief's words, no link at all
  const priv = all(draw(doc(swarmPublic({ layer: 'private-ciphertext' }))), cls('copy'))[0];
  assert.match(textOf(priv), /ciphertext only — readable only with its owner’s key/);
  assert.equal(all(priv, (n) => n.tag === 'a').length, 0);
});

test('UNPROVEN is never shown: a pending copy, a missing or impossible proven_at, an unknown network, chain, layer or anchor network — left out, counted, said', () => {
  const bad = [
    swarmPublic({ state: 'pending' }), swarmPublic({ state: undefined }), swarmPublic({ proven_at: undefined }), swarmPublic({ proven_at: '2026-02-31T00:00:00Z' }), swarmPublic({ proven_at: '6 Dec 2026' }),
    swarmPublic({ network: 'ipfs' }), swarmPublic({ chain: 'goerli' }), filecoinSynthetic({ chain: 'testnet' }), swarmPublic({ layer: 'secret' }),
    swarmPublic({ anchor: { network: 'previewnet', topic: '0.0.1', sequence: 1 } }), swarmPublic({ anchor: { network: 'mainnet', topic: '0.0.1', sequence: 0 } }),
    swarmPublic({ ref: REF.toUpperCase() }), swarmPublic({ ref: `${REF}/../x` }), filecoinSynthetic({ ref: 'bafy-not-a-piece' }), filecoinSynthetic({ read_via: 'bytes' }),
    swarmPublic({ read_via: 'https://evil.example/' }), swarmPublic({ checked_from: 'http://127.0.0.1:1633' }), swarmPublic({ bytes: -1 }), null, 'x', [],
  ];
  for (const b of bad) assert.equal(checkCopy(b).ok, false, JSON.stringify(b)?.slice(0, 120));
  const v = copiesView(doc(...bad));
  assert.deepEqual([v.items.length, v.hidden], [0, bad.length]);
  const t = renderCopies(v, { h }).map(textOf).join(' ');
  assert.match(t, /No network copy yet/);
  assert.match(t, new RegExp(`Honest note: ${bad.length} entries were left out: not proven or not understood`));
  // a data file can never smuggle a URL: unknown fields are ignored, every href is built here
  const smuggle = all(draw(doc(swarmPublic({ read_url: 'https://evil.example/', href: 'javascript:alert(1)', hashscan: 'https://evil.example/' }))), (n) => n.tag === 'a');
  assert.ok(smuggle.every((a) => a.attrs.href.startsWith(`${SWARM_GATEWAY}/`) || a.attrs.href.startsWith('https://hashscan.io/')), JSON.stringify(smuggle.map((a) => a.attrs.href)));
  assert.throws(() => swarmReadUrl('nothex', 'bytes'), /not a Swarm reference/);
  assert.throws(() => hashscanUrl('previewnet', '0.0.1'), /mainnet or testnet/);
  assert.equal(utcLabel('2026-12-06T03:12:09.120Z'), '6 Dec 2026 · 03:12 UTC');
});

test('size caps: a file over the cap is not even parsed; more copies than the shelf holds are clipped and said; a copy listed twice shows once', () => {
  const big = JSON.stringify(doc(swarmPublic())) + ' '.repeat(LIMITS.bytes);
  const v = copiesView(big);
  assert.equal(v.items.length, 0); assert.match(v.refused, /larger than 65,536 bytes/);
  assert.match(renderCopies(v, { h }).map(textOf).join(' '), /could not be read .* so nothing is shown/);
  const many = Array.from({ length: LIMITS.copies + 3 }, (_, i) => swarmPublic({ ref: sha(`ref ${i}`) }));
  const c = copiesView(doc(...many));
  assert.deepEqual([c.items.length, c.clipped], [LIMITS.copies, 3]);
  assert.match(renderCopies(c, { h }).map(textOf).join(' '), /3 more copies are in data\/copies\.json/);
  const twice = copiesView(doc(swarmPublic(), swarmPublic()));
  assert.deepEqual([twice.items.length, twice.hidden], [1, 1]);
  assert.match(copiesView('not json').refused, /not JSON/);
  assert.match(copiesView({ spec: 'other/1', copies: [] }).refused, /not ohana-copies\/0\.1/);
});

test('no fetch on load beyond this site\'s own data file: copies.mjs fetches nothing; library.js reads data/copies.json as text (the cap before the parse)', () => {
  assert.doesNotMatch(src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, ''), /fetch\(|XMLHttpRequest|import\(|sendBeacon|WebSocket|EventSource|new Image|innerHTML/, 'the copies module is pure');
  assert.match(src, /export const COPIES = 'data\/copies\.json';/);
  assert.deepEqual([...lib.matchAll(/fetch\(([^)]*)\)/g)].map((m) => m[1]), ['COPIES', 'REGISTRY', "'data/lessons.json'"], 'the only fetches are this site\'s own data');
  assert.match(lib, /fetch\(COPIES\)\.then\(\(r\) => \(r\.ok \? r\.text\(\) : null\)\)/, 'text first: the size cap is checked before parsing');
  assert.match(lib, /const copies = initCopies\(\)\.catch\(\(\) => null\);/, 'the strip never stands in the shelves\' way');
  // the CSP of the page still allows connections to 'self' only
  assert.match(html, /connect-src 'self';/);
});

test('the strip lives on the shelf (in flow, inside the library room, before the caption), says what it is before any script runs, and is big on the stage', () => {
  const main = html.slice(html.indexOf('<main id="main">'));
  const section = main.slice(0, main.indexOf('</section>'));
  const at = section.indexOf('<div class="lib-copies" id="lib-copies" data-ohana-copies');
  assert.ok(at > section.indexOf('data-ohana-shelves') && at < section.indexOf('id="lib-caption"'), 'between the shelves and the caption');
  assert.match(section, /<h3 class="copies-title" id="lib-copies-h" style="color:#1f7a70"><span aria-hidden="true">🌊<\/span> Network copies<\/h3>/, 'the heading wears its ink inline (never the global near-white h3 on cream)');
  // the first paint and the no-script fallback ARE the list: the static block is copiesHtml() of the committed data file (round 2, 6 Dec 2026)
  const still = section.slice(section.indexOf(HTML_START) + HTML_START.length, section.indexOf(HTML_END));
  assert.ok(section.indexOf(HTML_START) > at && section.split(HTML_START).length === 2 && section.split(HTML_END).length === 2, 'one static block, inside the strip');
  assert.equal(still, copiesHtml(copiesView(readFileSync(join(SITE, 'data/copies.json'), 'utf8'))), 'the static block says what data/copies.json says (write both with tools/copies-from-index.mjs --out … --html site/index.html)');
  if (JSON.parse(readFileSync(join(SITE, 'data/copies.json'), 'utf8')).copies.length === 0) assert.ok(still.includes(`🌊 ${EMPTY_LINE}`), 'empty: the no-script fallback is the honest empty line');
  assert.doesNotMatch(still, /<script|<button|\son[a-z]+=/, 'static: no script, no button, no handler');
  assert.match(section, /machines of the ʻohana have read it back/);
  const block = css.slice(css.indexOf('/* 🌊 network copies'));
  assert.ok(block.length > 100, 'the strip has its own CSS block');
  assert.doesNotMatch(block, /position:(?:fixed|sticky)/, 'nothing floats: no piece to fold (L9)');
  assert.doesNotMatch(block, /var\(\s*--/, 'literal colours only');
  for (const sel of ['html[data-stage] .lib-copies .copies-title{font-size:1.8rem}', 'html[data-stage] .copy{font-size:1.2rem;', '@media (prefers-reduced-motion:reduce){.lib-copies::before{animation:none!important}}']) assert.ok(block.includes(sel), sel);
  assert.ok(block.includes('.copies-list .copy.chain-testnet,.copies-list .copy.chain-calibration{border:2px dashed #e08a2a}') && block.includes('.copy-chain.chain-mainnet{background:#1f7a70;'), 'mainnet solid teal · testnet dashed mango');
  for (const f of block.matchAll(/@keyframes ([a-z-]+)\{([\s\S]*?)\}\s*\n/g)) assert.ok([...f[2].matchAll(/([a-z-]+):/g)].every((m) => m[1] === 'opacity' || m[1] === 'transform'), f[1]);
});

test('the stage tour stops on the strip right after the shelves — only when at least one PROVEN copy is listed; a highlight, never a move', () => {
  assert.match(lib, /const cv = await copies; \/\/ already in flight/);
  const guard = /if \(cv && cv\.items\.length && strip\) \{([\s\S]*?)\n  \}/.exec(lib);
  assert.ok(guard, 'the stop is added only for a non-empty proven list');
  assert.match(guard[1], /state\.order\.push\('copies'\);/);
  assert.doesNotMatch(lib, /state\.order\.unshift\(/, 'never the first stop: the projector does not jump half a page down at load');
  assert.ok(lib.indexOf("state.order.push('copies')") < lib.indexOf('// ── the grid (#family)') && lib.indexOf("state.order.push('copies')") > lib.indexOf('state.order.push(id);'), 'after the shelves, before the grid cards join the tour');
  assert.match(lib, /e\.shelf === 'copies'\) caption\.replaceChildren\(h\('strong', \{ text: `\$\{e\.f\.name\} `, style: INK \}\), `— \$\{e\.f\.personality\}`\)/, 'the caption reads the view\'s own line');
  const block = css.slice(css.indexOf('/* 🌊 network copies'));
  const tour = /html\[data-stage\] \.lib-copies\.tour\{([^}]*)\}/.exec(block);
  assert.ok(tour && /^box-shadow:/.test(tour[1]) && !/transform|top|left|margin/.test(tour[1]), 'the toured strip glows in place');
});

test('inks that hold on cream even with an older stylesheet: the caption\'s names, the strip\'s strong/links/code carry their colour inline; site.css says it too', () => {
  assert.match(lib, /const INK = 'color:#2a1f1a';/);
  const names = [...lib.matchAll(/caption\.replaceChildren\(h\('strong', \{ text: `\$\{e\.f\.name\} `(, style: INK)? \}\)/g)].map((m) => m[1] || 'NO INK');
  assert.deepEqual(names, [', style: INK', ', style: INK', ', style: INK'], 'every caption name wears the ink');
  assert.ok(css.includes('.lib-caption strong{color:#2a1f1a}') && css.includes('.lib-copies .copies-title{'), 'the stylesheet rules (the global strong/h3 are #fbf7ff for the dark page)');
  const tree = draw(doc(swarmPublic({ anchor: { network: 'testnet', topic: '0.0.9000002', sequence: 7 } }), swarmSynthetic()));
  for (const n of all(tree, (x) => ['strong', 'a', 'code'].includes(x.tag))) assert.match(String(n.attrs.style || ''), /^color:#(1b7a3a|0b5d55|8a4b00|2a1f1a)/, `${n.tag} carries its ink inline`);
  assert.equal(all(tree, cls('anchor-testnet')).map((n) => all(n, (x) => x.tag === 'a')[0].attrs.style)[0], INK.test, 'testnet keeps its own (mango-brown) ink');
});

test('copiesHtml: the static strip — the same items, whole references, every text escaped, no button, no handler', () => {
  const html = copiesHtml(copiesView(doc(swarmPublic(), swarmSynthetic(), filecoinSynthetic())));
  assert.equal((html.match(/<li class="copy /g) || []).length, 3);
  assert.ok(html.includes(`>${REF}</code>`) && html.includes(`href="https://api.gateway.ethswarm.org/bytes/${REF}"`) && html.includes('href="https://hashscan.io/mainnet/topic/0.0.9000001"'));
  assert.doesNotMatch(html, /<button|<script|\son[a-z]+=/);
  const evil = { items: [{ ...copiesView(doc(swarmPublic())).items[0], what: '<script>alert(1)</script>', refShort: '"><img src=x onerror=alert(1)>' }], hidden: 0, clipped: 0, refused: null, line: 'x' };
  const out = copiesHtml(evil);
  assert.ok(!out.includes('<script>') && out.includes('&lt;script&gt;alert(1)&lt;/script&gt;'), 'text escaped');
  assert.doesNotMatch(out, /<img/, 'nothing breaks out of an attribute or a text');
  assert.match(copiesHtml(copiesView('{"spec":"ohana-copies/0.1","copies":[]}')), new RegExp(`^<p class="copies-empty">🌊 ${EMPTY_LINE.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}</p>`));
});

test('MUTANT: a static strip that forgot to escape would let a crafted text run as markup — the real one escapes', async (t) => {
  const m = await mutant(t, 'js/copies.mjs', [["const esc = (v) => String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\"/g, '&quot;');", 'const esc = (v) => String(v);']]);
  const evil = { items: [{ ...m.copiesView(doc(swarmPublic())).items[0], what: '<script>alert(1)</script>' }], hidden: 0, clipped: 0, refused: null, line: 'x' };
  assert.ok(m.copiesHtml(evil).includes('<script>alert(1)</script>'), 'the twin (red)');
  assert.ok(!copiesHtml({ ...evil, items: [{ ...copiesView(doc(swarmPublic())).items[0], what: '<script>alert(1)</script>' }] }).includes('<script>'));
});

test('honest words: no claim we cannot prove in the strip\'s strings; it says a copy is kept only while paid; machines say they are machines', () => {
  const strings = [...src.matchAll(/'([^'\n]{12,})'|`([^`\n]{12,})`/g)].map((m) => m[1] || m[2]).join('\n');
  assert.equal((strings.match(HONEST_RE) || []).length, 0, String(strings.match(HONEST_RE)));
  assert.match(src, /kept only while it is paid for: a Swarm copy while its postage stamp is paid, a Filecoin copy while its data set is paid/);
  assert.match(MACHINE_LINE, /machines of the ʻohana/);
});

test('MUTANT: a module that forgot the proof check would put a PENDING copy on the shelf — the real one leaves it out', async (t) => {
  const m = await mutant(t, 'js/copies.mjs', [["if (c.state !== 'proven') return { ok: false, why: 'not proven' };", '']]);
  assert.equal(m.copiesView(doc(swarmPublic({ state: 'pending' }))).items.length, 1, 'the twin shows it (red)');
  assert.equal(copiesView(doc(swarmPublic({ state: 'pending' }))).items.length, 0);
});

test('MUTANT: a HashScan link that ignored the anchor\'s network would send a testnet anchor to mainnet — the real one keeps them apart', async (t) => {
  const m = await mutant(t, 'js/copies.mjs', [['return `${HASHSCAN}/${network}/topic/${topic}`;', 'return `${HASHSCAN}/mainnet/topic/${topic}`;']]);
  const a = { network: 'testnet', topic: '0.0.9000002', sequence: 7 };
  assert.equal(m.copiesView(doc(swarmPublic({ anchor: a }))).items[0].anchor.href, 'https://hashscan.io/mainnet/topic/0.0.9000002', 'the twin (red)');
  assert.equal(copiesView(doc(swarmPublic({ anchor: a }))).items[0].anchor.href, 'https://hashscan.io/testnet/topic/0.0.9000002');
});

test('MUTANT: without the size cap an oversized file would be parsed and shown; without the clip the shelf would grow without end', async (t) => {
  const m = await mutant(t, 'js/copies.mjs', [['if (new TextEncoder().encode(input).length > LIMITS.bytes) return { ...out, refused: `data/copies.json is larger than ${grouped(LIMITS.bytes)} bytes` };', ''], ['if (out.items.length >= LIMITS.copies) { out.clipped++; continue; }', '']]);
  assert.equal(m.copiesView(JSON.stringify(doc(swarmPublic())) + ' '.repeat(LIMITS.bytes)).items.length, 1, 'the twin parses it (red)');
  assert.equal(m.copiesView(doc(...Array.from({ length: LIMITS.copies + 3 }, (_, i) => swarmPublic({ ref: sha(`r${i}`) })))).items.length, LIMITS.copies + 3, 'the twin shows them all (red)');
});

test('MUTANT: trusting the data for the read link would let a file point anywhere — the real one builds it from the reference', async (t) => {
  const m = await mutant(t, 'js/copies.mjs', [["if (c.layer === 'public') read = { href: swarmReadUrl(ref, c.read_via), label: '📖 read it on the public Swarm gateway ↗' };", "if (c.layer === 'public') read = { href: c.read_url || swarmReadUrl(ref, c.read_via), label: '📖 read it on the public Swarm gateway ↗' };"]]);
  assert.equal(m.copiesView(doc(swarmPublic({ read_url: 'https://evil.example/' }))).items[0].read.href, 'https://evil.example/', 'the twin (red)');
  assert.equal(copiesView(doc(swarmPublic({ read_url: 'https://evil.example/' }))).items[0].read.href, `${SWARM_GATEWAY}/bytes/${REF}`);
});
