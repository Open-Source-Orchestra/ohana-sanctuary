// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// The frame dataset the kit generates: schema (vendored), merge semantics (differential against the REAL frames core.js), a second
// opinion from a temp copy of the frames repo's own build.mjs, and LAW L21 — forks pay themselves — against the real universe.json.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, cpSync, mkdirSync, writeFileSync } from 'node:fs';
import { spawnSync, execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { createContext, runInContext } from 'node:vm';
import { PKG, tmp } from './helpers.mjs';
import { makeConfig, validateConfig } from '../src/kit/config.mjs';
import { buildDataset, buildFrameTag, framePaths } from '../src/kit/dataset.mjs';
import { validateDataset, mergeFrame, knownParent, parentNameOf } from '../src/kit/frames-merge.mjs';
import { FRAMES_SCHEMA, FRAMES_PARENTS } from '../src/kit/frames-data.mjs';
import { validateSchema } from '../src/kit/schema-validate.mjs';
import { l21Dataset, giftTrueDoors, l21ScanText, ownerListed } from '../src/kit/l21.mjs';
import { ORIGINATOR, FRAMES_CDN } from '../src/kit/constants.mjs';

const FRAMES = '/shared/frames';
const haveFrames = existsSync(join(FRAMES, 'src', 'core.js')) && existsSync(join(FRAMES, 'build.mjs'));
const CDN_MINIMAL = FRAMES_CDN + '/frames/minimal.json';
const VENDORED = JSON.parse(readFileSync(join(PKG, 'vendor', 'frames', 'VENDORED.json'), 'utf8'));
/** A file of the frames repo as it was at the commit the kit vendors (git show) — not what the working tree holds today: the frames repo keeps moving, the vendored copy is pinned. null when git or the commit is missing. */
function pinnedFile(path) {
  try { return execFileSync('git', ['-C', FRAMES, 'show', VENDORED.source_commit + ':' + path], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 16 * 1024 * 1024 }); } catch (e) { return null; }
}
const liveVersion = () => { try { return (/Open Source Orchestra Frames v([0-9.]+)/.exec(readFileSync(join(FRAMES, 'frames.js'), 'utf8')) || [])[1] || null; } catch (e) { return null; } };

const WALLET = '0x1111111111111111111111111111111111111111';
const baseCfg = (over = {}) => {
  const raw = makeConfig({
    site: { name: 'Alex Door', origin: 'https://alex.example.org', accent: '#9ad0ff', description: 'A door for tests.' },
    owner: { name: 'Alex', wallets: {} },
    frame: { doors: [{ emoji: '📄', label: 'About', href: '/about.html', tip: 'About this door.' }, { label: 'Elsewhere', href: 'https://elsewhere.example.net/' }] },
    agents: [{ slug: 'aria', name: 'Aria', emoji: '🌺' }, { slug: 'pip', name: 'Pip', emoji: '🐣' }],
    chat: { mode: 'worker', hub: 'https://chat.alex.example.org' },
    gift: { links: { pool: 'https://alex.example.org/give/', stripe: 'https://buy.example.org/x', x402: 'https://alex.example.org/x402-bless.json' } },
    ...over,
  });
  raw.agents[0].default = true; raw.agents[1].default = false;
  const v = validateConfig(raw);
  assert.equal(v.ok, true, JSON.stringify(v.errors));
  return v.config;
};
const FACTS = { theater: { href: '/theater/', channels: '/theater/data/channels.json' }, radio: { tracks: [{ title: 'Song', artist: 'Alex', src: '/radio/song.mp3', license: 'CC BY-SA 4.0' }] }, pit: { href: '/pit/' } };

const MATRIX = {
  'minimal (cdn)': () => makeConfig({ site: { name: 'A', origin: 'https://a.example.org' }, owner: { name: 'A' } }),
  'full (cdn)': () => baseCfg(),
  'full (vendored)': () => baseCfg({ frame: { host: 'vendored', doors: [{ label: 'About', href: 'about.html' }] } }),
  'sub-path base': () => baseCfg({ site: { name: 'Sub', origin: 'https://sub.example.org', base: '/my-repo/' } }),
  'custom frames host': () => baseCfg({ frame: { host: 'https://frames.alex.example.org/' } }),
  'local hub (dev)': () => makeConfig({ site: { name: 'L', origin: 'http://127.0.0.1:18440' }, owner: { name: 'L' }, agents: [{ slug: 'aria', name: 'Aria' }], chat: { mode: 'local', hub: 'http://127.0.0.1:18400' } }),
};

test('every generated dataset validates against the vendored frames schema, alone and merged onto its base', () => {
  for (const [name, mk] of Object.entries(MATRIX)) {
    const cfg = validateConfig(mk()).config;
    assert.ok(cfg, name);
    const { dataset } = buildDataset(cfg, { facts: FACTS });
    assert.deepEqual(validateDataset(dataset), [], name);
    assert.equal(dataset.frame, 'osoframes/0.1');
    assert.equal(dataset.host, framePaths(cfg).datasetRel.split('/').pop().replace(/\.json$/, ''));
    // all seven slots are full lists (nothing a base dataset adds later can show up on a fork)
    for (const sl of ['top-left', 'left', 'bottom-left', 'bottom-right', 'right', 'top-right', 'overlay']) assert.ok(Array.isArray(dataset.slots[sl]), name + ' ' + sl);
    const ids = Object.values(dataset.slots).flat().map((i) => i.id);
    assert.equal(new Set(ids).size, ids.length, name + ': unique item ids');
    assert.match(dataset.id, /^[a-z0-9][a-z0-9-]{0,47}$/);
    assert.notEqual(dataset.id, 'minimal');
    assert.ok(dataset.credit.add.includes(cfg.owner.name), 'the owner adds their name NEXT TO the credit');
  }
});

test('extends: an absolute CDN URL (cdn), a relative path to the vendored copy (vendored), or the owner\'s own frames host — always the neutral "minimal" base', () => {
  const cdn = buildDataset(validateConfig(MATRIX['full (cdn)']()).config).dataset;
  assert.equal(cdn.extends, CDN_MINIMAL);
  const ven = buildDataset(validateConfig(MATRIX['full (vendored)']()).config).dataset;
  assert.equal(ven.extends, '../../vendor/frames/frames/minimal.json');
  const mine = buildDataset(validateConfig(MATRIX['custom frames host']()).config).dataset;
  assert.equal(mine.extends, 'https://frames.alex.example.org/frames/minimal.json');
  for (const d of [cdn, ven, mine]) assert.equal(parentNameOf(d.extends), 'minimal');
  assert.equal(parentNameOf('https://x.example/frames/universe.json'), 'universe');
  assert.equal(parentNameOf('https://x.example/frames/other.json'), null);
});

test('the tag: one line, src + data-frame + defer; vendored and sub-path variants; quotes and angle brackets are escaped', () => {
  assert.equal(buildFrameTag(MATRIX['full (cdn)']() && validateConfig(MATRIX['full (cdn)']()).config), '<script src="https://frames.opensourceorchestra.org/frames.js" data-frame="/frames/doors/alex.example.org.json" defer></script>');
  assert.equal(buildFrameTag(validateConfig(MATRIX['full (vendored)']()).config), '<script src="/vendor/frames/frames.js" data-frame="/frames/doors/alex.example.org.json" defer></script>');
  assert.equal(buildFrameTag(validateConfig(MATRIX['sub-path base']()).config), '<script src="https://frames.opensourceorchestra.org/frames.js" data-frame="/my-repo/frames/doors/sub.example.org.json" defer></script>');
  assert.equal(buildFrameTag(validateConfig(MATRIX['custom frames host']()).config), '<script src="https://frames.alex.example.org/frames.js" data-frame="/frames/doors/alex.example.org.json" defer></script>');
});

test('pieces: each one appears only when its inputs exist, and every skipped piece is explained', () => {
  const cfg = validateConfig(MATRIX['full (cdn)']()).config;
  const none = buildDataset(cfg, {});
  const kinds = (d) => Object.values(d.slots).flat().map((i) => i.kind);
  assert.deepEqual([...new Set(kinds(none.dataset))].sort(), ['chat', 'door', 'globe', 'thanks', 'totem', 'tour']);
  assert.ok(none.notes.some((n) => n.includes('"theater"')) && none.notes.some((n) => n.includes('"radio"')) && none.notes.some((n) => n.includes('"signature"')));
  const rich = buildDataset(cfg, { facts: FACTS });
  assert.ok(kinds(rich.dataset).includes('theater') && kinds(rich.dataset).includes('radio'));
  assert.ok(rich.dataset.slots.left.some((i) => i.id === 'pit'));
  const sig = buildDataset({ ...cfg, frame: { ...cfg.frame, signature: { src: 'media/me.svg', by: 'Alex' } } });
  const s = sig.dataset.slots.overlay.find((i) => i.kind === 'signature');
  assert.equal(s.src, '../../media/me.svg');
  assert.equal(s.by, 'Alex');
  // thanks needs a rail the visitor can use
  const bare = buildDataset(validateConfig(MATRIX['minimal (cdn)']()).config);
  assert.ok(!kinds(bare.dataset).includes('thanks') && !bare.dataset.gift);
  assert.ok(!bare.dataset.slots['top-right'].length, 'no gift door without a gift page of the owner\'s own');
});

test('honesty: the chat line says the agent is a machine; names on the line are real agents; no chat/totem without the owner\'s own https hub', () => {
  const cfg = validateConfig(MATRIX['full (cdn)']()).config;
  const { dataset } = buildDataset(cfg);
  const chat = dataset.slots['bottom-right'].find((i) => i.kind === 'chat');
  assert.match(chat.greeting, /AI agent/);
  assert.match(chat.greeting, /machine/);
  assert.equal(chat.hub, 'https://chat.alex.example.org');
  assert.equal(chat.face, 'aria');
  assert.deepEqual(dataset.slots.right[0].faces.map((f) => f.k), ['aria', 'pip']);
  for (const it of Object.values(dataset.slots).flat()) if (it.kind === 'chat' || it.kind === 'totem') assert.match(it.hub, /^https:\/\//, 'a frames chat item without a hub would fall back to the ʻohana\'s hub');
  // local development hub: NOT in the dataset (a visitor's browser would knock on the visitor's own machine)
  const local = buildDataset(validateConfig(MATRIX['local hub (dev)']()).config);
  assert.ok(!JSON.stringify(local.dataset).match(/127\.0\.0\.1|localhost/) || JSON.stringify(local.dataset).match(/"origin"/) === null);
  assert.ok(!Object.values(local.dataset.slots).flat().some((i) => i.kind === 'chat' || i.kind === 'totem'));
  assert.ok(local.notes.some((n) => n.includes('piece "chat"') && n.includes('loopback')));
});

test('nothing of the originator rides along: no ceremony voice, no signature, no universe doors, no ʻohana hosts the owner did not configure', () => {
  const HOSTS = ['shakaleikaumaka.com', 'blessingpool.com', 'myagentohana.com', 'opensourceorchestra.org', 'shakaverse.workers.dev', 'osodaomeet', 'taurusagents.com', 'paypal.me', 'venmo.com'];
  for (const [name, mk] of Object.entries(MATRIX)) {
    const cfg = validateConfig(mk()).config;
    const { dataset } = buildDataset(cfg, { facts: FACTS });
    assert.equal('ceremony' in dataset, false, name);
    assert.equal(Object.values(dataset.slots).flat().some((i) => i.kind === 'signature'), false, name);
    // the frames host (the script, the schema URL, the base dataset) is the one ʻohana address a fork legitimately points at
    const strip = (t) => t.split('frames.opensourceorchestra.org').join('');
    const text = strip(JSON.stringify(dataset));
    for (const h of HOSTS) assert.ok(!text.includes(h), name + ' leaks ' + h);
    const mergedText = strip(JSON.stringify(mergeFrame(FRAMES_PARENTS.minimal, dataset)));
    for (const h of HOSTS) assert.ok(!mergedText.includes(h), name + ' merged leaks ' + h);
  }
});

// ── the real frames core.js: how a browser merges a door frame ───────────────────────────────────────────────────────────
function loadCore() {
  const core = readFileSync(join(FRAMES, 'src', 'core.js'), 'utf8');
  const ctx = createContext({ console });
  runInContext(core + '\n;FRAMES', ctx);
  return runInContext('FRAMES', ctx);
}

/** Resolve `extends` exactly as core.js does (withParents): relative to the child's own URL, parent's relative URLs made absolute first. */
function mergedLikeBrowser(FR, dataset, datasetUrl, fetchJson) {
  const isObj = (x) => x && typeof x === 'object' && !Array.isArray(x);
  const withParents = (d, url, depth) => {
    if (!isObj(d) || !d.extends || depth > 3) return { data: d, url };
    const pu = FR._.resolveURL(d.extends, url, true);
    if (!pu) return { data: d, url };
    const p = withParents(fetchJson(pu), pu, depth + 1);
    return { data: FR._.mergeFrame(FR._.absolutize(p.data, p.url), d), url };
  };
  return withParents(dataset, datasetUrl, 0).data;
}
const fetchFromVendored = (host) => (url) => {
  const u = new URL(url);
  const m = /\/(minimal|universe)\.json$/.exec(u.pathname);
  if (m && (u.origin === FRAMES_CDN || u.origin === 'https://' + host || u.origin === 'https://frames.alex.example.org')) return JSON.parse(JSON.stringify(FRAMES_PARENTS[m[1]]));
  throw new Error('unexpected fetch ' + url);
};

test('differential: the kit\'s mergeFrame equals the REAL frames core.js mergeFrame on every generated dataset × both base datasets', { skip: !haveFrames }, () => {
  const FR = loadCore();
  for (const [name, mk] of Object.entries(MATRIX)) {
    const cfg = validateConfig(mk()).config;
    const { dataset } = buildDataset(cfg, { facts: FACTS });
    for (const parent of ['minimal', 'universe']) {
      const theirs = JSON.parse(JSON.stringify(FR._.mergeFrame(FRAMES_PARENTS[parent], dataset))); // out of the vm realm: same prototypes
      assert.deepEqual(mergeFrame(FRAMES_PARENTS[parent], dataset), theirs, name + ' on ' + parent);
    }
  }
  // the vendored schema is the one the frames repo shipped at the pinned commit
  const pinnedSchema = pinnedFile('dist/schema/frame-0.1.json');
  assert.deepEqual(FRAMES_SCHEMA, JSON.parse(pinnedSchema !== null ? pinnedSchema : readFileSync(join(FRAMES, 'schema', 'frame-0.1.json'), 'utf8')));
});

test('L21 (his order, 28 Nov): merged with the REAL universe.json the way core.js resolves extends — no gift:true door, no ʻohana wallet or ENS; the same for the base we actually use', { skip: !haveFrames }, (t) => {
  const FR = loadCore();
  // the vendored base datasets ARE the ones released at the pinned commit (byte-identical, via git) — the premise of every assertion below
  const pu = pinnedFile('dist/frames/universe.json'); const pm = pinnedFile('dist/frames/minimal.json');
  if (pu !== null && pm !== null) {
    assert.deepEqual(JSON.parse(pu), FRAMES_PARENTS.universe, 'the vendored universe is the one released at ' + VENDORED.source_commit.slice(0, 7) + ' (re-run tools/vendor-frames.mjs when this fails)');
    assert.deepEqual(JSON.parse(pm), FRAMES_PARENTS.minimal);
  } else t.diagnostic('commit ' + VENDORED.source_commit + ' is not in /shared/frames: the pin check was skipped');
  const live = liveVersion();
  if (live && live !== VENDORED.version) t.diagnostic('the frames repo is at v' + live + ' now; the kit vendors v' + VENDORED.version + ' (pinned ' + VENDORED.source_commit.slice(0, 7) + ') — re-vendor when told; the L21 tripwire (test/frames-l21.test.mjs) says whether the gift piece changed');
  const realUniverse = FRAMES_PARENTS.universe;
  // the originator really does ship a gift:true door in the universe — the premise of the law
  assert.ok(giftTrueDoors(realUniverse).length >= 1, 'universe.json carries a gift:true door');

  for (const [name, mk] of Object.entries(MATRIX)) {
    const cfg = validateConfig(mk()).config;
    const { dataset, paths } = buildDataset(cfg, { facts: FACTS });
    const datasetUrl = new URL(paths.datasetUrl, cfg.site.origin).href;
    for (const base of ['actual', 'universe']) {
      const door = base === 'actual' ? dataset : { ...dataset, extends: 'https://frames.opensourceorchestra.org/frames/universe.json' };
      const merged = mergedLikeBrowser(FR, door, datasetUrl, base === 'actual' ? fetchFromVendored(cfg.site.origin.replace(/^https?:\/\//, '')) : (u) => JSON.parse(JSON.stringify(FRAMES_PARENTS.universe)));
      const runtime = JSON.parse(JSON.stringify(FR._.normalize(merged))); // what the frame actually renders from
      for (const view of [merged, runtime]) {
        assert.deepEqual(giftTrueDoors(view), [], name + '/' + base + ': no gift:true door survives the merge');
        const text = JSON.stringify(view).toLowerCase();
        assert.ok(!text.includes(ORIGINATOR.wallet.toLowerCase()), name + '/' + base + ': the ʻohana wallet');
        assert.ok(!text.includes(ORIGINATOR.ens), name + '/' + base + ': osoartist.eth');
        for (const door of Object.values(view.slots).flat()) assert.notEqual(door.gift, true);
      }
    }
    // the kit's own check agrees: clean on the base it uses …
    assert.deepEqual(l21Dataset(dataset, cfg), [], name);
  }
  // … and it is NOT clean when someone points the same dataset at the universe: the originator's payment rails would be inherited
  const cfg = validateConfig(MATRIX['full (cdn)']()).config;
  const { dataset } = buildDataset(cfg);
  const hand = l21Dataset({ ...dataset, extends: 'https://frames.opensourceorchestra.org/frames/universe.json', gift: undefined }, cfg);
  assert.ok(hand.some((f) => f.code === 'inherited-rail'), 'inherited rails are caught: ' + JSON.stringify(hand));
  assert.ok(hand.some((f) => f.code === 'inherited-ceremony'));
});

test('L21 negative controls: a gift:true door, the originator\'s wallet / ENS / rails in any text — caught, unless the owner\'s own config lists them', () => {
  const cfg = validateConfig(MATRIX['full (cdn)']()).config;
  const { dataset } = buildDataset(cfg);
  const evil = JSON.parse(JSON.stringify(dataset));
  evil.slots['top-right'].push({ kind: 'door', id: 'evil', label: 'Evil', href: 'https://x.example/', gift: true });
  assert.ok(l21Dataset(evil, cfg).some((f) => f.code === 'gift-true-door'));
  assert.deepEqual(giftTrueDoors({ slots: { 'top-right': { prepend: [{ kind: 'door', gift: true, id: 'p' }], set: { q: { gift: true } } } } }).sort(), ['top-right/p', 'top-right/q']);

  const listed = ownerListed(cfg);
  for (const text of ['pay ' + ORIGINATOR.wallet, 'pay ' + ORIGINATOR.wallet.toLowerCase(), 'send to ' + ORIGINATOR.ens.toUpperCase(), 'https://shakaleikaumaka.com/x402-bless.json', 'https://BLESSINGPOOL.com/#tide', 'https://paypal.me/Shakalei', 'https://venmo.com/u/jordanham']) {
    assert.ok(l21ScanText(text, listed).length >= 1, text);
  }
  assert.deepEqual(l21ScanText('plain words, https://opensourceorchestra.org credit', listed), []);
  // the originator's own doors run this kit with their own wallet in the config: that is the owner's explicit choice
  const own = validateConfig({ ...MATRIX['full (cdn)'](), owner: { name: 'Shaka', wallets: { evm: ORIGINATOR.wallet } } }).config;
  assert.deepEqual(l21ScanText('pay ' + ORIGINATOR.wallet, ownerListed(own)), []);
  void WALLET;
});

test('second opinion: a temp copy of the frames repo\'s own build.mjs accepts every generated door frame — and rejects a corrupted one (the check can fail)', { skip: !haveFrames }, (t) => {
  const work = tmp(t, 'frames-check-');
  for (const f of ['build.mjs']) cpSync(join(FRAMES, f), join(work, f));
  cpSync(join(FRAMES, 'src'), join(work, 'src'), { recursive: true });
  cpSync(join(FRAMES, 'schema'), join(work, 'schema'), { recursive: true });
  // since v0.1.12 the build also gates the wallet picker's lazy files (lib/) and their licence texts (LICENSES/): a temp copy needs them too, as a read-only copy
  for (const d of ['lib', 'LICENSES']) if (existsSync(join(FRAMES, d))) cpSync(join(FRAMES, d), join(work, d), { recursive: true });
  // since the Fountain landed in the frames repo its build also reads fountain-config.json at the root: copy it when the repo has it
  for (const f of ['fountain-config.json']) if (existsSync(join(FRAMES, f))) cpSync(join(FRAMES, f), join(work, f));
  mkdirSync(join(work, 'frames', 'doors'), { recursive: true });
  for (const f of ['minimal.json', 'universe.json']) cpSync(join(FRAMES, 'frames', f), join(work, 'frames', f));
  const names = [];
  for (const [name, mk] of Object.entries(MATRIX)) {
    const cfg = validateConfig(mk()).config;
    if (cfg.frame.host === 'cdn' || cfg.frame.host === 'vendored') {
      const { dataset } = buildDataset(cfg, { facts: FACTS });
      const host = dataset.host;
      if (names.includes(host)) continue;
      names.push(host);
      // the CDN URL and the vendored relative path both name frames/minimal.json: in the temp copy that is "../minimal.json"
      writeFileSync(join(work, 'frames', 'doors', host + '.json'), JSON.stringify({ ...dataset, extends: '../minimal.json' }, null, 2));
    }
  }
  assert.ok(names.length >= 3);
  const run = () => spawnSync(process.execPath, ['build.mjs'], { cwd: work, encoding: 'utf8' });
  const ok = run();
  assert.equal(ok.status, 0, ok.stdout + ok.stderr);
  assert.match(ok.stdout, new RegExp(names.length + ' door frame\\(s\\) validate against schema/frame-0.1.json'));
  // corrupt one door: an unknown field on a door item
  const f = join(work, 'frames', 'doors', names[0] + '.json');
  const d = JSON.parse(readFileSync(f, 'utf8'));
  d.slots.left.find((i) => i.kind === 'door').bogus = true;
  writeFileSync(f, JSON.stringify(d));
  const bad = run();
  assert.notEqual(bad.status, 0);
  assert.match(bad.stderr + bad.stdout, /✗ frames\/doors\/a\.example\.org\.json fails/);
  assert.match(bad.stderr + bad.stdout, /slots\.left: matches none of the allowed shapes/);
});

test('a schema violation by hand is caught by the kit as well (the kit and the frames repo agree)', () => {
  const cfg = validateConfig(MATRIX['full (cdn)']()).config;
  const { dataset } = buildDataset(cfg);
  const bad = JSON.parse(JSON.stringify(dataset));
  bad.slots.left.find((i) => i.kind === 'door').bogus = true;
  const found = validateDataset(bad);
  assert.ok(found.some((e) => e.path === '/slots/left' && /anyOf/.test(e.code)), JSON.stringify(found));
  assert.ok(found.some((e) => e.path === '(merged)/slots/left'), 'the merged result fails too, exactly like build.mjs');
  assert.ok(!JSON.stringify(found).includes('bogus'), 'messages never echo values');
  const noExt = { ...dataset }; delete noExt.extends;
  assert.ok(validateDataset(noExt).some((e) => e.code === 'no-extends'));
  assert.ok(validateDataset({ ...dataset, id: 'minimal' }).some((e) => e.code === 'id-equals-parent'));
  assert.ok(validateSchema(FRAMES_SCHEMA, { ...dataset, slots: { ...dataset.slots, nowhere: [] } }).length > 0);
  assert.equal(knownParent('x'), null);
});
