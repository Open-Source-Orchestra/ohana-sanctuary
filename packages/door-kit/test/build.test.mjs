// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// buildKit — the one pure function behind init, door add and the wizard: levels, idempotency (a fixed point), what it refuses.
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildKit, applyFiles, pendingChanges, isPagePath } from '../src/kit/build.mjs';
import { makeConfig, validateConfig } from '../src/kit/config.mjs';
import { starterSiteFiles } from '../src/kit/starter.mjs';
import { LLMS_MAX_BYTES } from '../src/kit/surfaces.mjs';
import { ORIGINATOR, CREDIT_LINE } from '../src/kit/constants.mjs';

const site = () => new Map(starterSiteFiles({ name: 'Alex Door' }));
const cfg = (over = {}) => makeConfig({ site: { name: 'Alex Door', origin: 'https://alex.example.org' }, owner: { name: 'Alex' }, agents: [{ slug: 'aria', name: 'Aria' }], ...over });
const keys = (b) => [...b.files.keys()];

test('levels: 0 = the frame (config, dataset, tags, notice) · 1 = + agent surfaces · 2 = + agent packs', () => {
  const l0 = buildKit(cfg(), { level: 0, existing: site(), today: '2026-11-28' });
  assert.equal(l0.ok, true);
  assert.deepEqual(keys(l0), ['NOTICE-ohana-sanctuary', 'about.html', 'contact.html', 'frames/doors/alex.example.org.json', 'index.html', 'ohana.config.json']);
  const l1 = buildKit(cfg(), { level: 1, existing: site(), today: '2026-11-28' });
  assert.deepEqual(keys(l1).filter((k) => !keys(l0).includes(k)), ['.gitignore', '.well-known/ohana.json', 'llms.txt']);
  const l2 = buildKit(cfg(), { level: 2, existing: site(), today: '2026-11-28' });
  assert.deepEqual(keys(l2).filter((k) => k.startsWith('agents/')), ['agents/aria/BOOT.md', 'agents/aria/MEMORY.seed.md', 'agents/aria/NOTICE', 'agents/aria/SOUL.md', 'agents/aria/agent.yaml', 'agents/aria/fork.json', 'agents/aria/skills/greet/SKILL.md']);
  assert.deepEqual([...l2.files.keys()], [...l2.files.keys()].sort(), 'the file map is sorted: deterministic order for zips and diffs');
  // packs are created only when a date is supplied (no hidden clock)
  const noDate = buildKit(cfg(), { level: 2, existing: site() });
  assert.ok(!keys(noDate).some((k) => k.startsWith('agents/')));
  assert.ok(noDate.notes.some((n) => n.includes('pass a date')));
});

test('idempotent: applying the files and building again changes nothing — at every level, in every frames mode', () => {
  for (const level of [0, 1, 2]) for (const frames of ['cdn', 'vendored']) {
    const assets = new Map([['frames.js', '/* fake */'], ['NOTICE', 'n'], ['VENDORED.json', '{}']]);
    const b1 = buildKit(cfg(), { level, frames, existing: site(), assets, today: '2026-11-28' });
    assert.equal(b1.ok, true);
    const state = applyFiles(site(), b1.files);
    const b2 = buildKit(cfg(), { level, frames, existing: state, assets, today: '2026-11-28' });
    assert.deepEqual(pendingChanges(state, b2.files), [], 'level ' + level + ' ' + frames);
    assert.deepEqual([...b2.files], [...b1.files].filter(([k]) => b2.files.has(k)), 'same content');
  }
});

test('the owner\'s own formatting of ohana.config.json is kept while it still says the same thing; a real change rewrites it', () => {
  const c = cfg();
  const b1 = buildKit(c, { level: 0, existing: site() });
  const pretty = JSON.stringify(JSON.parse(b1.files.get('ohana.config.json')), null, 4) + '\n';
  const b2 = buildKit(c, { level: 0, existing: new Map([...site(), ['ohana.config.json', pretty]]) });
  assert.equal(b2.files.get('ohana.config.json'), pretty);
  const b3 = buildKit({ ...c, site: { ...c.site, name: 'Renamed' } }, { level: 0, existing: new Map([...site(), ['ohana.config.json', pretty]]) });
  assert.notEqual(b3.files.get('ohana.config.json'), pretty);
  assert.match(b3.files.get('ohana.config.json'), /Renamed/);
});

test('pages: only real pages of the web root are patched (not vendor/, node_modules/, dot-folders, ignored folders, fragments)', () => {
  const c = validateConfig(cfg({ site: { name: 'A', origin: 'https://a.example.org', dir: 'public', ignore: ['drafts'] } })).config;
  const html = '<!doctype html><html><body><p>x</p></body></html>';
  const existing = new Map([['public/index.html', html], ['public/drafts/a.html', html], ['public/vendor/x/index.html', html], ['public/node_modules/y.html', html], ['public/.hidden/z.html', html], ['index.html', html], ['public/part.html', '<nav>fragment</nav>'], ['public/blog/post.HTM', html]]);
  const b = buildKit(c, { level: 0, existing });
  assert.deepEqual(Object.keys(b.report.pages).sort(), ['public/blog/post.HTM', 'public/index.html', 'public/part.html']);
  assert.equal(b.report.pages['public/part.html'].status, 'skipped-fragment');
  assert.ok(b.files.has('public/frames/doors/a.example.org.json'), 'web files live under site.dir');
  assert.ok(b.files.has('ohana.config.json') && b.files.has('NOTICE-ohana-sanctuary'), 'project files stay at the root');
  assert.equal(isPagePath(c, 'index.html'), false);
  assert.equal(isPagePath(c, 'public/a/b/c.html'), true);
});

test('pages the kit cannot parse are reported, left alone, and do not stop the others', () => {
  const existing = new Map([['ok.html', '<html><body>x</body></html>'], ['broken.html', '<html><body><!-- never closed </body></html>']]);
  const b = buildKit(cfg(), { level: 0, existing });
  assert.equal(b.ok, true);
  assert.equal(b.report.pages['broken.html'].status, 'refused');
  assert.ok(!b.files.has('broken.html'));
  assert.ok(b.files.has('ok.html'));
  assert.ok(b.notes.some((n) => n.includes('broken.html') && n.includes('unterminated-comment')));
});

test('frame.enabled=false removes the block from every page and writes no dataset', () => {
  const on = buildKit(cfg(), { level: 0, existing: site() });
  const state = applyFiles(site(), on.files);
  const c = cfg(); c.frame.enabled = false;
  const off = buildKit(c, { level: 0, existing: state });
  assert.ok(!off.files.has('frames/doors/alex.example.org.json'));
  assert.equal(off.files.get('index.html'), site().get('index.html'));
});

test('vendored mode: the caller supplies the vendored assets (optional in the file map); config and tags say "vendored"', () => {
  const noAssets = buildKit(cfg(), { level: 0, frames: 'vendored', existing: site() });
  assert.ok(![...noAssets.files.keys()].some((k) => k.startsWith('vendor/')));
  assert.ok(noAssets.notes.some((n) => n.includes('vendored')));
  const assets = new Map([['frames.js', '// x'], ['NOTICE', 'notice'], ['LICENSES/CC-BY-SA-4.0.txt', 'l']]);
  const b = buildKit(cfg(), { level: 0, frames: 'vendored', existing: site(), assets });
  assert.deepEqual(keys(b).filter((k) => k.startsWith('vendor/')), ['vendor/frames/LICENSES/CC-BY-SA-4.0.txt', 'vendor/frames/NOTICE', 'vendor/frames/frames.js']);
  assert.match(b.files.get('index.html'), /src="\/vendor\/frames\/frames\.js"/);
  assert.equal(JSON.parse(b.files.get('ohana.config.json')).frame.host, 'vendored');
  assert.match(b.files.get('NOTICE-ohana-sanctuary'), /vendor\/frames\//);
});

test('surfaces: llms.txt stays within 4 KB however many agents; machines say so; no wallet address in any generated file', () => {
  const many = Array.from({ length: 12 }, (_, i) => ({ slug: 'agent-' + String(i).padStart(2, '0'), name: 'A very long agent display name number ' + i, emoji: '🌺', default: i === 0 }));
  const c = makeConfig({ site: { name: 'N'.repeat(70), origin: 'https://alex.example.org', description: 'D'.repeat(290) }, owner: { name: 'Alex', wallets: { evm: ORIGINATOR.wallet } }, agents: many });
  const b = buildKit(c, { level: 1, existing: site() });
  assert.equal(b.ok, true, JSON.stringify(b.errors));
  const llms = b.files.get('llms.txt');
  assert.ok(Buffer.byteLength(llms) <= LLMS_MAX_BYTES, 'llms.txt ' + Buffer.byteLength(llms) + ' bytes');
  assert.match(llms, /AI agents \(machines\), and they say so/);
  assert.ok(llms.includes(CREDIT_LINE));
  const oj = JSON.parse(b.files.get('.well-known/ohana.json'));
  assert.equal(oj.spec, 'ohana-door/0.1');
  assert.ok(oj.agents.length === 12 && oj.agents.every((a) => a.machine === true));
  assert.equal(oj.door.owner.wallet_manifest, null, 'a payable address comes only from the owner\'s signed manifest');
  for (const [p, t] of b.files) if (p !== 'ohana.config.json') assert.ok(!t.toLowerCase().includes(ORIGINATOR.wallet.toLowerCase()), p + ' carries a raw wallet address');
  assert.deepEqual(oj.rails, { x402: [], direct: [], hand: [] }, 'no rail is claimed before the gift registry says so');
});

test('llms.txt: the owner\'s own text around our block is kept; the block is refreshed in place', () => {
  const mine = '# My own notes\nplease be kind\n';
  const b1 = buildKit(cfg(), { level: 1, existing: new Map([...site(), ['llms.txt', mine]]) });
  const t1 = b1.files.get('llms.txt');
  assert.ok(t1.startsWith(mine));
  const b2 = buildKit(cfg({ site: { name: 'Alex Door', origin: 'https://alex.example.org', description: 'Changed.' } }), { level: 1, existing: applyFiles(site(), new Map([['llms.txt', t1]])) });
  const t2 = b2.files.get('llms.txt');
  assert.ok(t2.startsWith(mine) && t2.includes('Changed.') && t2.split('ohana:llms:start').length === 2);
});

test('refusals: an invalid config builds nothing; L21 stops a dataset that would route gifts to the originator, unless the owner lists it', () => {
  const bad = buildKit({ spec: 'ohana-door/0.1', site: { name: 'x', origin: 'http://nope.example' }, owner: { name: 'a' } }, { level: 0 });
  assert.equal(bad.ok, false);
  assert.equal(bad.files.size, 0);
  const leak = buildKit(cfg(), { level: 0, existing: site(), facts: { giftHref: 'https://blessingpool.com/' } });
  assert.equal(leak.ok, false);
  assert.ok(leak.refused);
  assert.ok(leak.errors.some((e) => e.law === 'l21' && e.code === 'l21-originator-rail'), JSON.stringify(leak.errors));
  const mine = cfg({ gift: { links: { pool: 'https://blessingpool.com/' } } });
  assert.equal(buildKit(mine, { level: 0, existing: site() }).ok, true, 'the originator\'s own door lists it in its own config');
});

test('lanes (sibling packages) contribute files and facts; a failing lane or a file outside the project fails closed', () => {
  const lane = { id: 'gift', run: () => ({ files: new Map([['gift/chains.json', '{}']]), facts: { giftHref: 'https://alex.example.org/gift/', x402Url: 'https://alex.example.org/x402-bless.json' }, notes: ['gift lane ran'] }) };
  const b = buildKit(cfg(), { level: 1, existing: site(), lanes: [lane] });
  assert.equal(b.ok, true);
  assert.ok(b.files.has('gift/chains.json'));
  assert.ok(b.notes.includes('gift lane ran'));
  const ds = JSON.parse(b.files.get('frames/doors/alex.example.org.json'));
  assert.equal(ds.slots['top-right'][0].href, 'https://alex.example.org/gift/');
  assert.ok(!JSON.stringify(ds).includes('"gift":true'));
  assert.equal(ds.gift.x402, 'https://alex.example.org/x402-bless.json');
  assert.ok(ds.slots.overlay.some((i) => i.kind === 'thanks'));
  assert.match(b.files.get('llms.txt'), /x402-bless\.json/);
  const boom = buildKit(cfg(), { level: 0, existing: site(), lanes: [{ id: 'boom', run: () => { throw new Error('nope'); } }] });
  assert.equal(boom.ok, false);
  assert.equal(boom.errors[0].code, 'lane-failed');
  const escape = buildKit(cfg(), { level: 0, existing: site(), lanes: [{ id: 'evil', run: () => ({ files: new Map([['../../etc/cron.d/x', 'x']]) }) }] });
  assert.equal(escape.ok, false);
  assert.ok(escape.errors.some((e) => e.law === 'path'));
});

test('pendingChanges is binary-safe and tells create from update', () => {
  const ex = new Map([['a.txt', 'one'], ['b.bin', Uint8Array.from([1, 2, 3])]]);
  const files = new Map([['a.txt', 'one'], ['b.bin', Uint8Array.from([1, 2, 3])], ['c.txt', 'new'], ['d.txt', 'x']]);
  assert.deepEqual(pendingChanges(ex, files), [{ path: 'c.txt', kind: 'create' }, { path: 'd.txt', kind: 'create' }]);
  assert.deepEqual(pendingChanges(ex, new Map([['a.txt', 'two'], ['b.bin', Uint8Array.from([1, 2, 4])]])), [{ path: 'a.txt', kind: 'update' }, { path: 'b.bin', kind: 'update' }]);
});
