// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// LAW L21 — FORKS PAY THEMSELVES (builder F finding · 28 Nov: the frames `gift` card hard-wires the ʻohana's wallet): a forker's merged frame dataset, generated files and rails never contain the
// originator's wallet / ENS / rails, and never a `gift:true` door, unless the OWNER's own configuration lists them. Test id: laws/forks-pay-themselves.
//   1 · an independent scan of EVERY file of a really generated door (init → adopt → init --full → gift sign/config → PIT, theater, radio → sanctuary init) for the originator's wallet, ENS names and rails
//       — spelled here AGAIN from fragments (so a drifted constant in the kit is caught) and compared with the kit's own ORIGINATOR. The one exemption is the vendored frames
//       (public/vendor/frames: the upstream's code, byte-identical to packages/door-kit/vendor/frames) — and the scan is shown to FIND the wallet there (a positive control: it can fail)
//   2 · the MERGED dataset (the door's file resolved on its base exactly as the frame does it — door-kit's mergeFrame + the vendored minimal.json) has no `gift:true` door, no inherited `gift` rails, no
//       ceremony voice; resolved on the originator's own `universe` base the same checker lights up
//   3 · x402-bless.json: every accepts[].payTo is the address the owner SIGNED; the owner's manifest verifies; .well-known/ohana.json carries no address at all
//   4 · MUTATIONS through the real command line on copies of the door: the originator's wallet in x402-bless.json → `ohana gift verify` exit 3; a gift:true door in the dataset → `ohana doctor` exit 3; the
//       configured wallet differing from the signed one → `gift verify` exit 3; artist.json deleted → `gift config` writes no x402-bless.json (awaiting the owner's wallet)
//   5 · the vendored frames' gift piece still hard-wires the originator's wallet (that is why the kit never turns it on): packages/door-kit/test/frames-l21.test.mjs is wrapped and must pass
//   6 · `ohana init --full` on a door with NO wallet configured emits no payable surface at all
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, rmSync, writeFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { REPO, tmp, frag, listFiles } from '../lib/env.mjs';
import { ohana, run } from '../lib/proc.mjs';
import { buildDoor, readJson, demoOwner, DOOR_HOST, DOOR_ORIGIN } from '../lib/door.mjs';
import { makeRooms } from '../lib/rooms.mjs';
import { settle, violation } from '../lib/lint-core.mjs';
import { ORIGINATOR } from '../../packages/door-kit/src/kit/constants.mjs';
import { mergeFrame } from '../../packages/door-kit/src/kit/frames-merge.mjs';
import { FRAMES_PARENTS } from '../../packages/door-kit/src/kit/frames-data.mjs';
import { verifyOwnerManifest } from '../../packages/gift-rail/src/wallets.mjs';

const S = {};

// ───────────────────────────────────────── the originator, spelled again (never typed whole) ─────────────────────────────────────────
const THEIRS = {
  wallet: frag('0x2596', '5899f4600b3AA5362ee4f34be95E5E62c934'),
  ens: [frag('osoartist', '.eth'), frag('shakalei', '.eth'), frag('shakaleikaumaka', '.eth'), frag('shakaohana', '.eth'), frag('myagent', 'ohana.eth')],
  rails: [frag('blessing', 'pool.com'), frag('shakaleikaumaka.com', '/x402-bless.json'), frag('paypal.me', '/shakalei'), frag('venmo.com/u/', 'jordanham')],
};
const NEEDLES = [THEIRS.wallet, ...THEIRS.ens, ...THEIRS.rails].map((s) => s.toLowerCase());

/** Which needles appear in which files. `files` = [{ rel, bytes }]; read as Latin-1 so a binary file is searched too. → [{ rel, needle }] (pure) */
export function originatorHits(files, needles = NEEDLES) {
  const out = [];
  for (const f of files) { const t = f.bytes.toString('latin1').toLowerCase(); const u = f.bytes.toString('utf8').toLowerCase(); for (const n of needles) if (t.includes(n) || u.includes(n)) out.push({ rel: f.rel, needle: n.slice(0, 10) + '…' }); }
  return out;
}
/** Every `gift: true` anywhere in an object (deep). → [path] (pure) */
const giftTrueAnywhere = (o, path = '') => (o && typeof o === 'object' ? Object.entries(o).flatMap(([k, v]) => (k === 'gift' && v === true ? [path + '/' + k] : giftTrueAnywhere(v, path + '/' + k))) : []);
/** The MERGED dataset's verdict (pure): no gift:true door, no gift rail the door did not set itself, no ceremony voice, nothing of the originator's. → problems[] */
export function mergedProblems(dataset, parent) {
  const merged = mergeFrame(parent, dataset);
  const problems = [];
  for (const h of giftTrueAnywhere(merged)) problems.push('a gift:true door in the merged dataset: ' + h);
  const own = dataset.gift && typeof dataset.gift === 'object' ? Object.keys(dataset.gift) : [];
  for (const k of Object.keys(merged.gift || {})) if (!own.includes(k)) problems.push('an inherited gift rail: gift.' + k);
  if (merged.ceremony && !dataset.ceremony) problems.push('an inherited ceremony (the originator\'s voice)');
  if (merged.ceremony && merged.ceremony.voice && !(dataset.ceremony && dataset.ceremony.voice)) problems.push('an inherited ceremony voice');
  const dump = JSON.stringify(merged).toLowerCase();
  for (const n of NEEDLES) if (dump.includes(n)) problems.push('the originator is in the merged dataset: ' + n.slice(0, 10) + '…');
  return problems;
}

describe('laws/forks-pay-themselves (L21) — a really generated door', () => {
  before(async () => {
    S.base = tmp(null, 'ohana-l21-');
    S.d = await buildDoor(S.base, { name: 'fork-door' });
    S.rooms = await makeRooms(S.d.root, S.d.owner, join(S.base, 'scratch'));
    const init = await ohana(['sanctuary', 'init', '-C', S.d.root]);
    assert.equal(init.code, 0, init.err + init.out);
    S.root = S.d.root; S.web = join(S.root, 'public');
    S.dataset = readJson(join(S.web, 'frames', 'doors', DOOR_HOST + '.json'));
  });
  after(() => { rmSync(S.base, { recursive: true, force: true }); });

  // ── 1 ──
  it('L21 · the kit\'s own ORIGINATOR constants are the ones spelled here (a drifted constant would blind the doctor)', () => {
    assert.equal(ORIGINATOR.wallet.toLowerCase(), THEIRS.wallet.toLowerCase());
    assert.equal(ORIGINATOR.ens.toLowerCase(), THEIRS.ens[0].toLowerCase());
    for (const r of ORIGINATOR.rails) assert.ok(THEIRS.rails.some((x) => x.toLowerCase() === r.toLowerCase()), 'the kit\'s rail ' + r + ' is on the list here');
    for (const r of THEIRS.rails) assert.ok(ORIGINATOR.rails.some((x) => x.toLowerCase() === r.toLowerCase()), 'the rail ' + r + ' is known to the kit');
  });

  it('L21 · an independent scan of EVERY generated file (and the Reserve\'s own folders) finds nothing of the originator — the vendored frames excepted; without that exception the scan finds the wallet there (it can fail)', () => {
    const all = listFiles(S.root).map((rel) => ({ rel, bytes: readFileSync(join(S.root, rel)) }));
    assert.ok(all.length > 80, 'the whole door was read: ' + all.length + ' files');
    const vendor = (rel) => rel.startsWith('public/vendor/frames/');
    const hits = originatorHits(all.filter((f) => !vendor(f.rel)));
    settle('L21', hits.map((h) => violation('L21', h.rel, 1, `the originator's ${h.needle} is in a generated file of a fork`)), 'generated files carry the originator\'s wallet, ENS or rails');
    // the exemption is exactly the upstream's code, unmodified …
    const upstream = join(REPO, 'packages', 'door-kit', 'vendor', 'frames');
    const copied = listFiles(upstream);
    assert.ok(copied.length >= 9);
    for (const f of copied) assert.deepEqual(readFileSync(join(S.root, 'public', 'vendor', 'frames', f)), readFileSync(join(upstream, f)), 'vendor/frames/' + f + ' is byte-identical to upstream');
    // … and the scan is not blind: with the exception lifted it finds the hard-wired wallet in the frames' own script
    const withVendor = originatorHits(all);
    assert.ok(withVendor.some((h) => h.rel === 'public/vendor/frames/frames.js' && /^0x2596/i.test(h.needle)), 'the scan finds the originator\'s wallet inside the vendored gift piece — the very reason the kit never turns that piece on: ' + JSON.stringify(withVendor.slice(0, 3)));
    // MUTATION: plant the wallet in one generated page, in another as part of a longer string — both are found
    const planted = [...all.filter((f) => !vendor(f.rel)), { rel: 'public/planted.html', bytes: Buffer.from('<p>pay ' + THEIRS.wallet + ' now</p>') }, { rel: 'public/planted2.txt', bytes: Buffer.from('see https://www.' + THEIRS.rails[0].toUpperCase() + '/x') }];
    const found = originatorHits(planted).map((h) => h.rel);
    assert.ok(found.includes('public/planted.html') && found.includes('public/planted2.txt'), 'the scan finds a planted wallet and a planted rail (case-insensitive): ' + found);
  });

  // ── 2 ──
  it('L21 · the MERGED dataset (the door\'s file resolved on the vendored minimal frame, as the frame does it) has no gift:true door, no inherited gift rail and no ceremony voice; it extends `minimal`, not the universe', () => {
    assert.match(String(S.dataset.extends), /\/frames\/minimal\.json$|minimal/);
    assert.deepEqual(mergedProblems(S.dataset, FRAMES_PARENTS.minimal), []);
    assert.deepEqual(giftTrueAnywhere(S.dataset), [], 'the door\'s own file has none either');
    assert.ok(!Object.hasOwn(S.dataset, 'ceremony'));
    const own = Object.keys(S.dataset.gift || {});
    assert.ok(own.every((k) => ['x402', 'stripe', 'paypal', 'venmo', 'pool'].includes(k)), 'gift rails of the door are the owner\'s own: ' + own);
  });

  it('L21 · MUTATION: the same checker, handed the door resolved on the originator\'s own `universe` frame, or a dataset with a gift:true door, LIGHTS UP', () => {
    const onUniverse = mergedProblems(S.dataset, FRAMES_PARENTS.universe);
    assert.ok(onUniverse.length >= 1, 'the originator\'s universe frame carries payment surfaces of its own: ' + JSON.stringify(onUniverse).slice(0, 200));
    const withGift = structuredClone(S.dataset); withGift.slots.left.push({ kind: 'door', id: 'gift', label: 'Give', gift: true });
    assert.ok(mergedProblems(withGift, FRAMES_PARENTS.minimal).some((p) => /gift:true door/.test(p)));
    const withRail = structuredClone(S.dataset); withRail.slots['top-right'] = [...(withRail.slots['top-right'] || []), { kind: 'door', id: 'x', label: 'x', href: 'https://' + THEIRS.rails[0] + '/' }];
    assert.ok(mergedProblems(withRail, FRAMES_PARENTS.minimal).some((p) => /originator is in the merged dataset/.test(p)));
  });

  // ── 3 ──
  it('L21 · x402-bless.json pays only the address the owner SIGNED (every accepts[]), the owner\'s manifest verifies for this origin, and .well-known/ohana.json carries no address', () => {
    const bless = readJson(join(S.web, 'x402-bless.json'));
    assert.ok(bless.accepts.length >= 1);
    for (const a of bless.accepts) assert.equal(a.payTo.toLowerCase(), S.d.evm.toLowerCase(), 'accepts[] ' + a.network + ' pays the signer');
    const manifest = readJson(join(S.web, 'artist.json'));
    const v = verifyOwnerManifest(manifest, { origin: DOOR_ORIGIN });
    assert.equal(v.ok, true, JSON.stringify(v)); assert.equal(v.evm.toLowerCase(), S.d.evm.toLowerCase());
    assert.equal(manifest.wallets.evm.toLowerCase(), S.d.evm.toLowerCase());
    assert.ok(!/0x[0-9a-fA-F]{40}/.test(JSON.stringify(readJson(join(S.web, '.well-known', 'ohana.json')))), '.well-known/ohana.json carries no address');
    // every address-shaped string in a generated, non-vendored text file is either the owner's or a public token/registry address of the rail's own data
    const owner = S.d.evm.toLowerCase();
    for (const rel of ['llms.txt', '.well-known/ohana.json', 'frames/doors/' + DOOR_HOST + '.json', 'x402-bless.json']) {
      const t = readFileSync(join(S.web, rel), 'utf8');
      for (const m of t.matchAll(/0x[0-9a-fA-F]{40}/g)) assert.ok(rel === 'x402-bless.json' ? m[0].toLowerCase() === owner || /asset|"extra"/.test(t) : m[0].toLowerCase() === owner, rel + ' holds an address that is not the owner\'s: ' + m[0].slice(0, 10));
    }
  });

  // ── 4 ──
  describe('mutations through the real command line (on copies of the door)', () => {
    const copy = async (name) => { const to = join(S.base, name); const r = await run('cp', ['-a', S.root, to]); assert.equal(r.code, 0); return to; };
    it('L21 · the control: the door itself is green — doctor and gift verify', async () => {
      const doc = await ohana(['doctor', '-C', S.root]);
      assert.equal(doc.code, 0, 'the doctor is not green:\n' + doc.out + doc.err);
      const gv = await ohana(['gift', 'verify', '-C', S.root]);
      assert.equal(gv.code, 0, 'gift verify is not green:\n' + gv.out + gv.err);
    });
    it('L21 · the originator\'s wallet in x402-bless.json → `ohana gift verify` exits 3 (and the doctor too)', async () => {
      const c = await copy('m-bless');
      const b = readJson(join(c, 'public', 'x402-bless.json')); b.accepts[0].payTo = THEIRS.wallet; writeFileSync(join(c, 'public', 'x402-bless.json'), JSON.stringify(b, null, 2));
      const v = await ohana(['gift', 'verify', '-C', c]);
      assert.equal(v.code, 3, v.out + v.err); assert.match(v.out, /pays someone other than the signer|originator/);
      const d = await ohana(['doctor', '-C', c]); assert.equal(d.code, 3, d.out.slice(-300)); assert.match(d.out, /L21/);
    });
    it('L21 · a gift:true door added to the dataset → `ohana doctor` exits 3 and says law L21', async () => {
      const c = await copy('m-gift');
      const p = join(c, 'public', 'frames', 'doors', DOOR_HOST + '.json');
      const ds = readJson(p); ds.slots.left.push({ kind: 'door', id: 'gift-card', label: 'Give', gift: true }); writeFileSync(p, JSON.stringify(ds, null, 2));
      const d = await ohana(['doctor', '-C', c]);
      assert.equal(d.code, 3, d.out.slice(-400)); assert.match(d.out, /\[FAIL\] law L21/);
    });
    it('L21 · the configured wallet differing from the signed one → `ohana gift verify` exits 3, and `ohana gift config` refuses to write (exit 3)', async () => {
      const c = await copy('m-wallet');
      const cfg = readJson(join(c, 'ohana.config.json')); cfg.owner.wallets.evm = (await demoOwner('somebody else · nobody owns this wallet')).address; writeFileSync(join(c, 'ohana.config.json'), JSON.stringify(cfg, null, 2));
      const before = readFileSync(join(c, 'public', 'x402-bless.json'), 'utf8');
      const v = await ohana(['gift', 'verify', '-C', c]);
      assert.equal(v.code, 3, v.out + v.err); assert.match(v.out, /differs from owner\.wallets\.evm|no verified owner/);
      const g = await ohana(['gift', 'config', '-C', c]);
      assert.equal(g.code, 3, g.out + g.err);
      assert.equal(readFileSync(join(c, 'public', 'x402-bless.json'), 'utf8'), before, 'a refusal writes nothing');
    });
    it('L21 · artist.json deleted (no owner signature) → `ohana gift config` writes NO x402-bless.json: nothing is payable until the owner\'s own signature is there', async () => {
      const c = await copy('m-noowner');
      rmSync(join(c, 'public', 'artist.json')); rmSync(join(c, 'public', 'x402-bless.json'));
      const g = await ohana(['gift', 'config', '-C', c]);
      assert.ok([0, 3].includes(g.code), g.out + g.err);
      assert.ok(!existsSync(join(c, 'public', 'x402-bless.json')), 'no x402-bless.json was written');
      assert.ok(!existsSync(join(c, 'public', 'artist.json')), 'and no manifest was invented');
      assert.ok(!originatorHits(listFiles(c, (d) => d === 'public/vendor' || d.startsWith('sanctuary')).map((rel) => ({ rel, bytes: readFileSync(join(c, rel)) }))).length, 'nothing of the originator\'s took its place');
      const oj = readJson(join(c, 'public', '.well-known', 'ohana.json')); assert.ok(!oj.rails || !oj.rails.x402 || oj.rails.x402.length === 0, 'the rails do not announce x402 without an owner');
    });
  });

  // ── 5 ──
  it('L21 · the vendored frames\' gift piece still hard-wires the originator\'s wallet (the reason the kit never emits gift:true): packages/door-kit/test/frames-l21.test.mjs passes — and if it ever FAILS, frames grew a payTo hook and the kit must learn it', async () => {
    const r = await run(process.execPath, ['--test', '--test-reporter=tap', join(REPO, 'packages', 'door-kit', 'test', 'frames-l21.test.mjs')], { cwd: REPO, timeoutMs: 120000, env: { NODE_TEST_CONTEXT: undefined } });
    assert.equal(r.code, 0, 'the tripwire test of the door kit: ' + (r.out + r.err).slice(-500));
    assert.match(r.out, /# pass \d+/);
    const frames = readFileSync(join(REPO, 'packages', 'door-kit', 'vendor', 'frames', 'frames.js'), 'utf8');
    assert.ok(frames.toLowerCase().includes(THEIRS.wallet.toLowerCase()), 'the vendored script still holds the originator\'s wallet — so a fork that turned the piece on would pay the originator');
    // …which is exactly why NO dataset of the door can switch it on:
    assert.deepEqual(giftTrueAnywhere(S.dataset), []);
  });
});

// ───────────────────────────────────────── 6 · no wallet configured ⇒ nothing payable ─────────────────────────────────────────
describe('laws/forks-pay-themselves (L21) — a door with NO wallet configured', () => {
  before(async () => {
    S.nbase = tmp(null, 'ohana-l21n-');
    S.nroot = join(S.nbase, 'plain-door');
    const i = await ohana(['init', S.nroot, '--yes', '--name', 'Plain Door', '--origin', 'https://plain.example.org', '--owner', 'Plain Owner', '--site-dir', 'public']);
    assert.equal(i.code, 0, i.err + i.out);
  });
  after(() => { rmSync(S.nbase, { recursive: true, force: true }); });

  it('L21 · `ohana init --full` on a door with no wallet emits no payable surface at all: no x402-bless.json, no artist.json, no gift page, no address, no gift rail in the dataset, nothing of the originator — and the doctor says so plainly (a warning, not a pass-through)', async () => {
    const full = await ohana(['init', '--full', '-C', S.nroot]);
    assert.equal(full.code, 0, full.err + full.out);
    const files = listFiles(S.nroot).filter((f) => !f.startsWith('public/vendor/frames/'));
    for (const must of ['public/x402-bless.json', 'public/artist.json', 'public/gift/index.html', 'public/gift/rail.js']) assert.ok(!files.includes(must), must + ' must not exist without an owner wallet');
    const text = files.map((rel) => ({ rel, bytes: readFileSync(join(S.nroot, rel)) }));
    assert.deepEqual(originatorHits(text), [], 'nothing of the originator\'s');
    const addr = text.filter((f) => /0x[0-9a-fA-F]{40}/.test(f.bytes.toString('latin1'))).map((f) => f.rel);
    assert.deepEqual(addr, [], 'no wallet address of any kind in a generated file: ' + addr.join(', '));
    const ds = readJson(join(S.nroot, 'public', 'frames', 'doors', 'plain.example.org.json'));
    assert.ok(!ds.gift || Object.keys(ds.gift).length === 0, 'no gift rail in the dataset');
    assert.deepEqual(giftTrueAnywhere(ds), []);
    assert.deepEqual(mergedProblems(ds, FRAMES_PARENTS.minimal), []);
    const slotsDump = JSON.stringify(ds.slots);
    assert.ok(!/"kind":"(?:gift|thanks)"/.test(slotsDump) && !/"id":"gift"/.test(slotsDump), 'no give / thank-you piece without a rail');
    const oj = readJson(join(S.nroot, 'public', '.well-known', 'ohana.json'));
    assert.ok(!oj.rails || !oj.rails.x402 || oj.rails.x402.length === 0);
    const doc = await ohana(['doctor', '-C', S.nroot]);
    assert.equal(doc.code, 0, doc.out.slice(-300)); assert.match(doc.out, /no wallet yet — the gift rail stays closed/);
  });
});
