// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// HARDENING (task X) · PAʻA finding DOOR-2 (medium): the doctor's "tampered vendored frame" check trusted a manifest that sat in the SAME writable folder.
// frames.js runs on every page and handles gifts; whoever can change it (a contributor PR, a compromised build step, a hostile template) can recompute one
// hash in vendor/frames/VENDORED.json — and the doctor said "intact". The fix: the expected hashes are PINNED IN THE KIT (frames-data.mjs, written by
// tools/vendor-frames.mjs); the project's copy is compared with those, and a file beside frames.js that is not part of the release is refused. These tests are
// ports of the reviewer's vendored-integrity script (kept in the private review notes) and fail on the old code. Also here: the re-vendoring from the hotfix build (SITE-2, record + gate).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, existsSync, readdirSync, statSync, mkdirSync, rmSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { PKG, tmp, cli, ALEX, read, write } from './helpers.mjs';
import { buildDoctorChecks } from '../src/kit/doctor.mjs';
import { FRAMES_RELEASES, FRAMES_VERSION } from '../src/kit/frames-data.mjs';
import { loadVendoredAssets } from '../src/cli/io.mjs';
import { FRAMES_CREDIT_LINE } from '../src/kit/constants.mjs';

const sha = (t) => createHash('sha256').update(t).digest('hex');
const doctor = async (dir) => { const r = await cli(['doctor', '--json', '-C', dir]); return { code: r.code, res: JSON.parse(r.out).results.find((x) => x.id === 'frame.vendored') }; };
async function vendoredProject(t) {
  const dir = tmp(t, 'door-kit-vend-');
  const r = await cli(['init', dir, '--starter', ...ALEX, '--frames', 'vendored']);
  assert.equal(r.code, 0, r.err + r.out);
  return dir;
}

test('DOOR-2: tamper with frames.js AND rewrite VENDORED.json → the doctor still refuses (exit 3) — the hashes it trusts are pinned in the kit, not in the project', async (t) => {
  const dir = await vendoredProject(t);
  assert.equal((await doctor(dir)).code, 0);
  const fj = join(dir, 'vendor/frames/frames.js');
  const evil = readFileSync(fj, 'utf8') + '\n;(function(){/* could re-route gifts, read the page */})();\n';
  writeFileSync(fj, evil);
  let d = await doctor(dir);
  assert.equal(d.code, 3, 'the naive tamper');
  assert.match(d.res.details.join(' '), /frames\.js was modified/);
  // the attacker also recomputes the manifest the old doctor believed
  const vj = join(dir, 'vendor/frames/VENDORED.json');
  const meta = JSON.parse(readFileSync(vj, 'utf8')); meta.files['frames.js'] = sha(evil);
  writeFileSync(vj, JSON.stringify(meta, null, 2) + '\n');
  d = await doctor(dir);
  assert.equal(d.code, 3, 'tamper + rewritten manifest');
  assert.equal(d.res.status, 'fail');
  assert.match(d.res.message, /frames\.js is not a release this kit knows/);
  assert.match(d.res.details.join(' '), /VENDORED\.json was modified/);
  // `ohana door add` puts the kit's copy back and everything is green again (the build overwrites vendored files byte for byte)
  assert.equal((await cli(['door', 'add', '-C', dir])).code, 0);
  assert.equal(readFileSync(fj, 'utf8').includes('could re-route gifts'), false);
  assert.equal((await doctor(dir)).code, 0);
});

test('DOOR-2: a file beside frames.js that is not part of the release is refused (exit 3) — text or not; a missing file too', async (t) => {
  const dir = await vendoredProject(t);
  writeFileSync(join(dir, 'vendor/frames/extra.js'), 'alert(1)');
  let d = await doctor(dir);
  assert.equal(d.code, 3);
  assert.match(d.res.details.join(' '), /extra\.js is not part of the frames release/);
  rmSync(join(dir, 'vendor/frames/extra.js'));
  writeFileSync(join(dir, 'vendor/frames/payload.wasm'), Buffer.from([0, 97, 115, 109]));          // not a text file: the project snapshot does not hold it, the file list does
  d = await doctor(dir);
  assert.equal(d.code, 3, 'a non-text file counts');
  assert.match(d.res.details.join(' '), /payload\.wasm is not part of the frames release/);
  rmSync(join(dir, 'vendor/frames/payload.wasm'));
  mkdirSync(join(dir, 'vendor/frames/sub'), { recursive: true }); writeFileSync(join(dir, 'vendor/frames/sub/x.js'), 'x');
  assert.equal((await doctor(dir)).code, 3, 'a nested file counts');
  rmSync(join(dir, 'vendor/frames/sub'), { recursive: true });
  rmSync(join(dir, 'vendor/frames/LICENSE'));
  d = await doctor(dir);
  assert.equal(d.code, 3);
  assert.match(d.res.details.join(' '), /LICENSE is missing/);
});

test('DOOR-2 (pure): the check needs no manifest at all; an UNMODIFIED older release the kit once vendored is "refresh it" (exit 1), not "tampered" (exit 3); an unknown frames.js is exit 3', () => {
  const cur = FRAMES_RELEASES[0];
  const dirp = 'vendor/frames/';
  const content = (name) => (name === 'NOTICE' ? FRAMES_CREDIT_LINE + '\n' : 'content of ' + name);
  // a synthetic pair of releases (hashes of the synthetic content): the older one is "known"
  const rel = (version, salt) => ({ version, source_commit: 'a'.repeat(40), files: Object.fromEntries(Object.keys(cur.files).map((n) => [n, sha(content(n) + salt)])) });
  const newer = rel('9.9.9', ''); const older = rel('9.9.8', '-old');
  const place = (r, salt) => { const m = new Map(); for (const n of Object.keys(r.files)) m.set(dirp + n, content(n) + salt); return m; };
  const cfg = { spec: 'ohana-door/0.1', site: { name: 'A', origin: 'https://a.example.org' }, owner: { name: 'A' }, frame: { host: 'vendored' } };
  const withCfg = (m) => { m.set('ohana.config.json', JSON.stringify(cfg)); return m; };
  const check = (m, extra = {}) => buildDoctorChecks(withCfg(m), { today: '2026-11-28', releases: [newer, older], ...extra }).find((x) => x.id === 'frame.vendored');
  // exact newest → pass (no VENDORED.json needed: the hashes come from the kit; here the synthetic release lists it as a file like the others)
  const ok = check(place(newer, ''));
  assert.equal(ok.status, 'pass', JSON.stringify(ok));
  // exact older → exit 1, names the version, tells what to run
  const stale = check(place(older, '-old'));
  assert.equal(stale.status, 'fail'); assert.equal(stale.exit, 1);
  assert.match(stale.message, /older release v9\.9\.8/); assert.match(stale.message, /ohana door add/);
  // frames.js unknown → exit 3, even though every other file is the newest release's
  const odd = place(newer, ''); odd.set(dirp + 'frames.js', 'something else');
  const bad = check(odd);
  assert.equal(bad.status, 'fail'); assert.equal(bad.exit, 3); assert.match(bad.message, /not a release this kit knows/);
  // an older release with ONE file changed is tampering (exit 3), not staleness
  const mix = place(older, '-old'); mix.set(dirp + 'frames/minimal.json', 'tampered');
  assert.equal(check(mix).exit, 3);
  // a file that is not part of the release, found through allPaths even though it is not text
  const clean = place(newer, '');
  const withExtra = check(clean, { allPaths: new Set([...clean.keys(), dirp + 'x.bin', 'ohana.config.json']) });
  assert.equal(withExtra.exit, 3); assert.match(withExtra.details.join(' '), /x\.bin is not part of the frames release/);
});

test('DOOR-2: the kit\'s OWN copy is checked against the pinned hashes before it is ever vendored into a project (a damaged install fails closed, exit 3)', (t) => {
  const real = loadVendoredAssets();
  assert.equal(real.version, FRAMES_VERSION);
  assert.equal(real.assets.size, Object.keys(FRAMES_RELEASES[0].files).length);
  // a copy of the folder with one byte changed
  const dir = tmp(t, 'door-kit-vendcopy-');
  const walk = (d, rel) => { for (const n of readdirSync(d)) { const a = join(d, n); const p = rel ? rel + '/' + n : n; if (statSync(a).isDirectory()) walk(a, p); else { mkdirSync(join(dir, p, '..'), { recursive: true }); writeFileSync(join(dir, p), readFileSync(a)); } } };
  walk(join(PKG, 'vendor/frames'), '');
  assert.equal(loadVendoredAssets({ dir }).assets.size, real.assets.size, 'an intact copy loads');
  writeFileSync(join(dir, 'frames.js'), readFileSync(join(dir, 'frames.js'), 'utf8') + ' ');
  assert.throws(() => loadVendoredAssets({ dir }), (e) => e.exitCode === 3 && /pinned/.test(e.message), 'a changed byte');
  writeFileSync(join(dir, 'frames.js'), readFileSync(join(PKG, 'vendor/frames/frames.js')));
  writeFileSync(join(dir, 'extra.js'), 'x');
  assert.throws(() => loadVendoredAssets({ dir }), (e) => e.exitCode === 3, 'an extra file');
});

// ── the re-vendoring from the hotfix build (PAʻA SITE-2): record + gate ───────────────────────────────────────────────────
test('re-vendored from the HOTFIX build: the manifest records the source commit and branch; the vendored gift piece no longer interpolates network data into markup (SITE-2) — and still hard-wires the ʻohana wallet (so L21 stays)', () => {
  const meta = JSON.parse(readFileSync(join(PKG, 'vendor/frames/VENDORED.json'), 'utf8'));
  const js = readFileSync(join(PKG, 'vendor/frames/frames.js'), 'utf8');
  assert.match(meta.source_commit, /^[0-9a-f]{40}$/);
  assert.ok(meta.source_branch && meta.note_release, 'the manifest says which branch and what this copy is (the hotfix-gift-sink build, commit f9d4694; c3fdd6b was its pre-amend hash)');
  assert.equal(meta.files['frames.js'], sha(js));
  // provenance: the file at the RECORDED commit of the frames repo is byte-for-byte what is vendored (skipped when the frames repo or the commit is not on this machine)
  let atCommit = null;
  try { atCommit = execFileSync('git', ['-C', '/shared/frames', 'show', meta.source_commit + ':frames.js'], { stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 16 * 1024 * 1024 }); } catch (e) { atCommit = null; }
  if (atCommit) assert.equal(createHash('sha256').update(atCommit).digest('hex'), meta.files['frames.js'], 'frames.js at ' + meta.source_commit.slice(0, 7) + ' of the frames repo is what the kit vendors');
  assert.equal(FRAMES_RELEASES[0].files['frames.js'], sha(js), 'the pinned hash is the vendored file');
  assert.equal(FRAMES_RELEASES[0].source_commit, meta.source_commit);
  // the gate: a re-vendor from a build WITHOUT the hotfix fails here
  assert.match(js, /var txh = \(typeof sj\.transaction === 'string' && \/\^0x\[0-9a-fA-F\]\{64\}\$\/\.test\(sj\.transaction\)\) \? sj\.transaction : null;/, 'only a 64-hex hash survives');
  assert.doesNotMatch(js, /basescan\.org\/tx\/' \+ sj\.transaction/, 'the facilitator\'s raw reply never reaches the markup');
  assert.doesNotMatch(js, /emit\('gift:sent', \{ tx: sj\.transaction/, 'nor the event');
  assert.doesNotMatch(js, /on-chain forever/, 'law L6: "recorded on-chain", never "forever"');
  // earlier releases stay known-good (so an unmodified older vendored copy reads as "refresh", not "tampered")
  assert.ok(FRAMES_RELEASES.length >= 2 && FRAMES_RELEASES.some((r) => r.version === '0.1.9' && r.source_commit.startsWith('d7ad9c4')));
  // the vendor folder holds exactly the pinned files
  const onDisk = []; const walk = (d, rel) => { for (const n of readdirSync(d).sort()) { const a = join(d, n); const p = rel ? rel + '/' + n : n; if (statSync(a).isDirectory()) walk(a, p); else onDisk.push(p); } };
  walk(join(PKG, 'vendor/frames'), '');
  assert.deepEqual(onDisk.sort(), Object.keys(FRAMES_RELEASES[0].files).sort());
  for (const [f, h] of Object.entries(FRAMES_RELEASES[0].files)) assert.equal(sha(readFileSync(join(PKG, 'vendor/frames', f))), h, f);
  void existsSync; void read; void write;
});
