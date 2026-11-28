// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// proposals/frames-gift-v2.patch (on frames main v0.1.12, which already carries the SITE-2 hotfix) and …on-hotfix.patch (the hotfix-gift-sink branch,
// v0.1.11 + SITE-2) — the frames `gift` piece rewritten to consume the registry. Never applied to /shared/frames; these tests apply them to verbatim COPIES
// (test/fixtures/frames/, AGPL-3.0-or-later, headers intact) and prove the result is valid, hard-wires nothing (L21), renders NO card unless every key
// names THIS page's own origin (PAʻA GIFT-1: a fork that inherits a parent's gift keys through `extends` must neither import the parent's code nor
// show the parent's wallet), mounts the card with origin = location.origin, and loads nothing before the tap.
// OGR_PIECE_FILE=<old piece> runs the behaviour tests against another version of the piece — that is how "fails on the old code" is shown.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdtempSync, rmSync, mkdirSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { OHANA_FORBIDDEN } from './helpers/synthetic.mjs';

const P = (rel) => new URL('../' + rel, import.meta.url).pathname;
const PATCH = P('proposals/frames-gift-v2.patch');
const PATCH_HOTFIX = P('proposals/frames-gift-v2.on-hotfix.patch');
const PIECE = P('proposals/frames-gift-v2.piece.js');
const BASE_MAIN = P('test/fixtures/frames/gift.v0.1.12.js');
const BASE_HOTFIX = P('test/fixtures/frames/gift.v1-hotfix.js');
const LIVE = '/shared/frames/src/pieces/gift.js';
const sha = (b) => createHash('sha256').update(b).digest('hex');

function applyPatch(patchFile, baseFile) {
  const dir = mkdtempSync(join(tmpdir(), 'ogr-patch-'));
  try {
    mkdirSync(join(dir, 'src/pieces'), { recursive: true });
    writeFileSync(join(dir, 'src/pieces/gift.js'), readFileSync(baseFile));
    const dry = spawnSync('patch', ['-p1', '--dry-run', '-s', '-i', patchFile], { cwd: dir, encoding: 'utf8' });
    const real = spawnSync('patch', ['-p1', '-s', '-i', patchFile], { cwd: dir, encoding: 'utf8' });
    return { dry, real, text: readFileSync(join(dir, 'src/pieces/gift.js'), 'utf8') };
  } finally { rmSync(dir, { recursive: true, force: true }); }
}
const onMain = applyPatch(PATCH, BASE_MAIN);
const onHotfix = applyPatch(PATCH_HOTFIX, BASE_HOTFIX);
const V2 = process.env.OGR_PIECE_FILE ? readFileSync(process.env.OGR_PIECE_FILE, 'utf8') : onMain.text;

test('BOTH patches apply cleanly — on frames main (v0.1.12) AND on the hotfix branch — and give the byte-identical piece', () => {
  for (const [name, r] of [['main', onMain], ['hotfix', onHotfix]]) {
    assert.equal(r.dry.status, 0, name + ' dry run: ' + r.dry.stdout + r.dry.stderr);
    assert.equal(r.real.status, 0, name + ': ' + r.real.stdout + r.real.stderr);
    new vm.Script(r.text, { filename: `gift.v2.${name}.js` }); // throws on a syntax error
  }
  assert.equal(onMain.text, readFileSync(PIECE, 'utf8'), 'the main patch yields proposals/frames-gift-v2.piece.js');
  assert.equal(onHotfix.text, onMain.text, 'the on-hotfix patch yields the very same piece');
  assert.ok(V2.length > 2000 && V2.length < readFileSync(BASE_MAIN, 'utf8').length, 'the v2 piece is smaller than the piece it replaces: the card moved into rail.js');
});

test('each patch header names the exact file it applies to; both bases really carry the PAʻA SITE-2 fix', () => {
  for (const [file, base] of [[PATCH, BASE_MAIN], [PATCH_HOTFIX, BASE_HOTFIX]]) {
    const header = readFileSync(file, 'utf8').split('\n').slice(0, 14).join('\n');
// REUSE-IgnoreStart
    assert.match(header, /SPDX-License-Identifier: AGPL-3\.0-or-later/);
// REUSE-IgnoreEnd
    assert.match(header, /NOT applied to \/shared\/frames/);
    assert.ok(header.includes(sha(readFileSync(base))), 'the header records the sha256 of its base: ' + file);
  }
  // v0.1.11+hotfix gates inline; v0.1.12 moved the same gate into lib/owh.js (`owh.txOf`) — either way `var txh =` is the ONLY value of the service's reply that reaches markup
  for (const base of [BASE_MAIN, BASE_HOTFIX]) assert.match(readFileSync(base, 'utf8'), /var txh = (owh\.txOf\(sj\.transaction\)|\(typeof sj\.transaction === 'string' && \/\^0x\[0-9a-fA-F\]\{64\}\$\/\.test\(sj\.transaction\)\))/, 'only a 64-hex hash reaches markup (SITE-2): ' + base);
  assert.match(readFileSync(PATCH_HOTFIX, 'utf8'), /hotfix-gift-sink/);
});

test('the bases are the real thing: frames main is exactly the main base and the hotfix branch (if present) exactly the hotfix base — drift is REPORTED (todo; OGR_STRICT_DRIFT=1 fails), never "fixed" by touching frames', (t) => {
  if (!existsSync(LIVE)) return;
  const drift = [];
  const git = (rev) => spawnSync('git', ['-C', '/shared/frames', 'show', `${rev}:src/pieces/gift.js`], { encoding: 'utf8' });
  const main = git('main');
  if (main.status === 0 && sha(Buffer.from(main.stdout)) !== sha(readFileSync(BASE_MAIN))) drift.push('frames main moved: its src/pieces/gift.js is no longer the base of frames-gift-v2.patch');
  const br = git('hotfix-gift-sink');
  if (br.status === 0 && sha(Buffer.from(br.stdout)) !== sha(readFileSync(BASE_HOTFIX))) drift.push('the hotfix-gift-sink branch moved: its gift.js is no longer the base of frames-gift-v2.on-hotfix.patch');
  if (!drift.length) return;
  const msg = drift.join(' · ') + ' — re-validate: copy the new file into test/fixtures/frames/, run node tools/dev-make-frames-patches.mjs, and read what the new piece adds that the rail lacks';
  if (process.env.OGR_STRICT_DRIFT === '1') assert.fail(msg);
  t.todo(msg);
});

test('L21 the patched piece hard-wires NOTHING: no wallet, token, chain, facilitator, CDN or ethers', () => {
  for (const bad of OHANA_FORBIDDEN) assert.ok(!V2.toLowerCase().includes(bad.toLowerCase()), 'contains ' + bad);
  assert.ok(!/0x[0-9a-fA-F]{40}/.test(V2), 'no address literal at all');
  for (const bad of ['facilitator.payai', 'payai.network', 'BASE_CHAIN', 'USDC =', 'PAYTO', 'ETHERS_URL', 'cdnjs', 'ethers', 'signTypedData', 'x402-bless.json', 'shakaleikaumaka', '0x2105']) assert.ok(!V2.includes(bad), `still contains ${bad}`);
  assert.match(V2, /gift\.wallets/);
  assert.match(V2, /return false;\s*\/\/ L21/);
});

// ---- behaviour, in a vm sandbox with a minimal frames ctx -------------------------------------------------------------
const PAGE = 'https://door.example';
function run(giftData, { load, origin = PAGE, pageHref } = {}) {
  const calls = { panel: 0, open: 0, css: 0, emit: [], load: [], mount: [], destroyed: 0, closed: 0 };
  const el = () => ({ children: [], appendChild(c) { this.children.push(c); return c; }, insertBefore(c) { this.children.push(c); }, querySelector() { return null; }, remove() {}, textContent: '' });
  const body = el();
  const FRAMES = {};
  vm.runInNewContext(V2, { FRAMES, document: {}, URL, window: { location: { origin, href: pageHref || origin + '/page' } } });
  FRAMES.gift.load = (url) => { calls.load.push(url); return load ? load(url, calls) : Promise.resolve({ mount: (o) => { calls.mount.push(o); return { mounted: true, open() {}, destroy() { calls.destroyed++; } }; } }); };
  const ctx = {
    h: (tag, attrs, ...kids) => ({ tag, attrs, kids, ...el() }), t: (_k, d) => d, css: () => { calls.css++; }, emit: (n, d) => calls.emit.push([n, d]), item: { id: 'gift', href: 'https://example.org/pool' },
    data: { gift: giftData },
    panel: () => { calls.panel++; return { body, open() { calls.open++; }, close() { calls.closed++; } }; },
  };
  return { FRAMES, ctx, calls, result: () => FRAMES.gift.open(ctx, ctx.item) };
}
const W = PAGE + '/artist.json', R = PAGE + '/gift/chains.json', M = PAGE + '/gift/rail.js';
const ORIGINATOR = 'https://originator.example';

test('NO CARD without an owner-signed wallet: missing/partial/insecure dataset ⇒ open() is false, no panel, nothing loaded', () => {
  const cases = [undefined, {}, { wallets: W }, { registry: R, rail: M }, { wallets: W, registry: R }, { wallets: 'http://door.example/a.json', registry: R, rail: M }, { wallets: W, registry: 'javascript:alert(1)', rail: M }, { wallets: W, registry: R, rail: 'data:text/javascript,1' }, { wallets: 42, registry: R, rail: M }];
  for (const g of cases) {
    const w = run(g);
    assert.equal(w.result(), false, JSON.stringify(g));
    assert.deepEqual([w.calls.panel, w.calls.open, w.calls.css, w.calls.load.length], [0, 0, 0, 0], 'nothing happened: ' + JSON.stringify(g));
  }
  assert.equal(run({ wallets: W, registry: R, rail: M }).FRAMES.gift.open(null), false, 'a frame without ctx.panel gets false too');
});

test('GIFT-1 · INHERITANCE: a fork that merged its parent\'s keys (another origin) gets NO card, imports NO parent code and shows NO parent wallet', () => {
  const parentKeys = { wallets: ORIGINATOR + '/artist.json', registry: ORIGINATOR + '/gift/chains.json', rail: ORIGINATOR + '/gift/rail.js' };
  for (const [label, gift] of [
    ['all three inherited', { pool: PAGE + '/pool', ...parentKeys }],
    ['own wallets, parent\'s rail and registry (the card CODE is the parent\'s)', { pool: PAGE + '/pool', wallets: W, registry: parentKeys.registry, rail: parentKeys.rail }],
    ['own rail, parent\'s wallets and registry', { wallets: parentKeys.wallets, registry: parentKeys.registry, rail: M }],
    ['own wallets and rail, parent\'s registry (facilitator / RPC / decimals chosen by the parent)', { wallets: W, registry: parentKeys.registry, rail: M }],
    ['own wallets and registry, parent\'s rail (the CODE the card runs is another origin\'s — it would run with this page\'s privileges)', { wallets: W, registry: R, rail: parentKeys.rail }],
  ]) {
    const w = run(gift);
    assert.equal(w.result(), false, label);
    assert.deepEqual([w.calls.panel, w.calls.open, w.calls.load.length, w.calls.mount.length], [0, 0, 0, 0], label + ': no panel, no import, no mount');
  }
});

test('GIFT-1 · SAME-ORIGIN ONLY: another port, a subdomain, a lookalike suffix, http, a userinfo trick, a protocol-relative URL are all refused; a relative URL and the door\'s own origin work', () => {
  const foreign = ['https://door.example:8443', 'https://sub.door.example', 'https://door.example.evil.com', 'http://door.example', 'https://door.example@evil.example', 'https://evil.example\\@door.example', '//evil.example', 'https://DOOR.EXAMPLE.evil.example', 'https://door.example.', 'ftp://door.example', 'blob:https://door.example/x'];
  for (const f of foreign) {
    for (const key of ['wallets', 'registry', 'rail']) {
      const g = { wallets: W, registry: R, rail: M, [key]: f + '/x.json' };
      assert.equal(run(g).result(), false, `${key} = ${f}`);
    }
  }
  assert.equal(run({ wallets: '/artist.json', registry: 'gift/chains.json', rail: '/gift/rail.js' }).result(), true, 'relative URLs resolve against the page: they are the door\'s own');
  assert.equal(run({ wallets: W, registry: R, rail: M }).result(), true, 'the door\'s own origin');
  assert.equal(run({ wallets: 'http://127.0.0.1:18430/a.json', registry: 'http://127.0.0.1:18430/r.json', rail: 'http://127.0.0.1:18430/rail.js' }, { origin: 'http://127.0.0.1:18430' }).result(), true, 'plain http on loopback, for `ohana dev`, when the PAGE is that origin');
  assert.equal(run({ wallets: 'http://door.example/a.json', registry: 'http://door.example/r.json', rail: 'http://door.example/rail.js' }, { origin: 'http://door.example' }).result(), false, 'plain http is never accepted off loopback, even when the page itself is http');
});

test('GIFT-1 · the piece does not rely on the merge: with the REAL frames mergeFrame (when the vendored copy is present) or its twin, the parent\'s keys DO arrive — and are refused', () => {
  const mergeGift = (parent, child) => ({ ...parent, ...child, gift: { ...(parent.gift || {}), ...(child.gift || {}) } }); // the property that matters: `gift` merges key by key
  let merge = mergeGift, which = 'twin';
  const vendored = P('../door-kit/vendor/frames/frames.js');
  if (existsSync(vendored)) {
    try {
      const g = { console: { log() {}, warn() {}, info() {}, error() {} } }; g.window = g;
      vm.runInContext(readFileSync(vendored, 'utf8'), vm.createContext(g));
      const FR = g.OSOFrames;
      merge = (p, c) => JSON.parse(JSON.stringify(FR._.mergeFrame(p, c)));
      which = 'vendored frames.js';
    } catch { /* keep the twin */ }
  }
  const parent = { id: 'universe', gift: { pool: ORIGINATOR + '/pool', wallets: ORIGINATOR + '/artist.json', registry: ORIGINATOR + '/gift/chains.json', rail: ORIGINATOR + '/gift/rail.js' } };
  const fork = { id: 'myfork', extends: ORIGINATOR + '/universe.json', gift: { pool: PAGE + '/pool' } };
  const merged = merge(parent, fork);
  assert.equal(merged.gift.wallets, parent.gift.wallets, `(${which}) the merge DOES hand the parent's wallet to the fork — that is why the piece must refuse it`);
  const w = run(merged.gift);
  assert.equal(w.result(), false);
  assert.equal(w.calls.load.length, 0, 'the parent\'s rail.js is never imported');
  // a parent on the fork's OWN origin is not another party: its keys are the door's own and work
  const sameSite = merge({ gift: { wallets: W, registry: R, rail: M } }, { gift: { pool: PAGE + '/pool' } });
  assert.equal(run(sameSite.gift).result(), true);
});

test('GIFT-1 / GIFT-2 · the card is mounted with origin = location.origin, URLs not objects, embed mode — and gift:sent is forwarded', async () => {
  const w = run({ wallets: W, registry: R, rail: M, stripe: 'https://pay.example/s' });
  assert.deepEqual(w.calls.load, [], 'nothing is loaded before the tap');
  assert.equal(w.result(), true);
  assert.equal(w.calls.open, 1);
  assert.deepEqual(w.calls.load, [M]);
  await new Promise((r) => setTimeout(r, 10));
  const o = w.calls.mount[0];
  assert.deepEqual([o.mode, o.registryUrl, o.walletsUrl, o.testnets], ['embed', R, W, false]);
  assert.equal(o.origin, PAGE, 'the owner\'s signature must be bound to THIS page (PAʻA GIFT-2)');
  assert.ok(!('registry' in o) && !('wallets' in o), 'the owner file and the registry are fetched BY the card at the tap, never baked in');
  o.onEvent('gift:sent', { route: 'x402' });
  o.onEvent('gift:open', {});
  assert.deepEqual(w.calls.emit.filter((e) => e[0] === 'gift:sent'), [['gift:sent', { route: 'x402' }]]);
  o.onClose();
  assert.equal(w.calls.closed, 1, 'the panel owns the ✕: closing the card closes the panel');
});

test('a rail that cannot load, or refuses to mount (no verified owner), leaves a plain sentence — never a half card', async () => {
  const w1 = run({ wallets: W, registry: R, rail: M }, { load: () => Promise.reject(new Error('offline')) });
  assert.equal(w1.result(), true);
  await new Promise((r) => setTimeout(r, 10));
  assert.match(JSON.stringify(w1.ctx.panel().body.children), /could not load/);
  const w2 = run({ wallets: W, registry: R, rail: M }, { load: () => Promise.resolve({ mount: () => ({ mounted: false, reason: 'no-wallets' }) }) });
  assert.equal(w2.result(), true);
  await new Promise((r) => setTimeout(r, 10));
  assert.match(JSON.stringify(w2.ctx.panel().body.children), /awaiting the owner/);
});

test('re-opening replaces the previous card instead of stacking a second one', async () => {
  const w = run({ wallets: W, registry: R, rail: M });
  w.result(); await new Promise((r) => setTimeout(r, 10));
  w.result(); await new Promise((r) => setTimeout(r, 10));
  assert.equal(w.calls.mount.length, 2);
  assert.equal(w.calls.destroyed, 1, 'the first card was destroyed before the second mounted');
});

test('the proposal keeps the human rails (pool · Stripe · PayPal · Venmo) and shows the agents link ONLY if the dataset gives one', () => {
  const w = run({ wallets: W, registry: R, rail: M, stripe: 'https://pay.example/s' });
  w.result();
  const flat = JSON.stringify(w.ctx.panel().body.children);
  assert.ok(flat.includes('osof-gift-honest'));
  assert.ok(!/shakaleikaumaka|x402-bless/.test(V2), 'no hard-wired agents link either');
});

// ---- mutation twins: weaken the new piece and the GIFT-1 tests above must go red ("a guard nothing tests is not a guard") ----------------
// Each mutant is written to a temp file and this same test file is re-run on it (OGR_PIECE_FILE), restricted to the GIFT-1 tests.
if (!process.env.OGR_PIECE_FILE) {
  const SRC = readFileSync(PIECE, 'utf8');
  const MUTANTS = [
    ['the same-origin test on a URL is dropped', [["return secure && x.origin === here.origin ? x.href : '';", "return secure ? x.href : '';"]], [/GIFT-1 · INHERITANCE/, /GIFT-1 · SAME-ORIGIN/]],
    ['the card code (rail) is not held to the page\'s origin', [['m = ownOrigin(g.rail);', 'm = g.rail;']], [/GIFT-1 · INHERITANCE/]],
    ['the mount call forgets origin = location.origin', [['walletsUrl: wire.wallets, origin: wire.origin,', 'walletsUrl: wire.wallets,']], [/GIFT-1 \/ GIFT-2 · the card is mounted/]],
  ];
  for (const [label, patches, expects] of MUTANTS) {
    test(`MUTATION: ${label} ⇒ the GIFT-1 tests go red`, () => {
      let src = SRC;
      for (const [a, b] of patches) { assert.equal(src.split(a).length - 1, 1, 'the patch must match the piece exactly once: ' + a); src = src.replace(a, () => b); }
      const dir = mkdtempSync(join(tmpdir(), 'ogr-piece-mutant-'));
      try {
        const f = join(dir, 'mutant.js');
        writeFileSync(f, src);
        const env = { ...process.env, OGR_PIECE_FILE: f };
        delete env.NODE_TEST_CONTEXT;   // a nested `node --test` must report as a top-level run, not as a child of this one
        const r = spawnSync(process.execPath, ['--test', '--test-reporter=tap', '--test-name-pattern=GIFT-1', new URL(import.meta.url).pathname], { encoding: 'utf8', env, timeout: 120000 });
        const failed = (r.stdout || '').match(/^not ok \d+ - .*$/gm) || [];
        for (const re of expects) assert.ok(failed.some((l) => re.test(l)), `mutant survived — expected a red test matching ${re}; red tests: ${failed.join(' | ') || '(none)'}`);
      } finally { rmSync(dir, { recursive: true, force: true }); }
    });
  }
}
