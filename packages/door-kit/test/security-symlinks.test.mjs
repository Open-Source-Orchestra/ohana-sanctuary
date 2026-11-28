// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// HARDENING (task X) · PAʻA findings DOOR-1 (high) and DOOR-11: the sanctuary lane must not follow symbolic links.
// The model is forking: someone clones a door repo they got from a stranger. Git keeps symlinks, so the repo can ship `sanctuary -> assets`. Each test
// below is a port of the reviewer's repro (the reviewer's register-symlinks and devserver scripts, kept in the private review notes) and FAILS on the code before the fix:
//   (a) sanctuary/staging → a folder outside the project: `register` ran rm -rf there and wrote the pack there
//   (b) agents/<slug> itself a link to a folder outside: the Reserve was handed the outside folder's files
//   (c) sanctuary → assets: the owner's private keys were written into a served, tracked folder; the doctor stayed green
//   (d) bell → assets: `hub dev` put the hub key there
//   DOOR-11: the preview served a key through a link inside its root, a *.passphrase file, and /Sanctuary/… on a case-insensitive disk.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, writeFileSync, mkdirSync, symlinkSync, rmSync, readFileSync, chmodSync } from 'node:fs';
import { spawn, spawnSync } from 'node:child_process';
import { request } from 'node:http';
import { join } from 'node:path';
import { tmp, cli, ALEX, read, BIN } from './helpers.mjs';
import { startDoorServer, resolveRequest } from '../src/cli/devserver.mjs';
import { gitignoreLines } from '../src/kit/surfaces.mjs';
import { makeConfig } from '../src/kit/config.mjs';

const haveReserve = existsSync(new URL('../../reserve/src/index.mjs', import.meta.url).pathname);
const haveBell = existsSync(new URL('../../bell/src/hub-local.mjs', import.meta.url).pathname);
const haveGit = spawnSync('git', ['--version']).status === 0;

async function project(t) {
  const dir = tmp(t, 'door-kit-sec-');
  const r = await cli(['init', dir, '--starter', ...ALEX, '--agent', 'aria', '--full']);
  assert.equal(r.code, 0, r.err + r.out);
  return dir;
}
const outside = (t) => tmp(t, 'door-kit-outside-');
const packFiles = (to) => {
  mkdirSync(join(to, 'memory'), { recursive: true });
  writeFileSync(join(to, 'SOUL.md'), '# Aria\nI am an AI agent — a machine, and I say so.\n');
  writeFileSync(join(to, 'fork.json'), JSON.stringify({ slug: 'aria', parent: 'o', tree_root: 'o', born: '2026-11-28', forked_from: null, forks: [], lineage: ['o', 'aria'] }));
  writeFileSync(join(to, 'memory', 'notes-outside-the-project.md'), 'private notes that live outside the project\n');
};

test('DOOR-1 (a): a checkout that ships sanctuary/staging → a folder OUTSIDE the project cannot make `register` delete or write there (refused, exit 3, nothing outside touched)', { skip: !haveReserve, timeout: 120000 }, async (t) => {
  const dir = await project(t);
  const out = outside(t);
  mkdirSync(join(out, 'aria'), { recursive: true });
  writeFileSync(join(out, 'aria', 'precious.txt'), 'the owner\'s file outside the project\n');
  mkdirSync(join(dir, 'sanctuary'), { recursive: true });
  symlinkSync(out, join(dir, 'sanctuary/staging'));
  const r = await cli(['sanctuary', 'init', '-C', dir]);
  assert.equal(r.code, 3, r.err + r.out);
  assert.match(r.err, /"sanctuary\/staging" is a symbolic link/);
  assert.deepEqual(readdirSync(out), ['aria'], 'nothing was added outside');
  assert.deepEqual(readdirSync(join(out, 'aria')), ['precious.txt'], 'and nothing was deleted: `rm -rf <staging>/aria` followed the link on the old code');
  assert.equal(readFileSync(join(out, 'aria', 'precious.txt'), 'utf8'), 'the owner\'s file outside the project\n');
  assert.ok(!existsSync(join(dir, 'sanctuary/keys')), 'no key was made in a tree that holds a link');
});

test('DOOR-1 (a2): any link inside the Reserve\'s tree is refused — keys, sandboxes (agent and generation), reserve/, a configured copy', { skip: !haveReserve, timeout: 120000 }, async (t) => {
  for (const place of ['sanctuary/keys', 'sanctuary/sandboxes', 'sanctuary/reserve', 'sanctuary/copies']) {
    const dir = await project(t);
    const out = outside(t);
    mkdirSync(join(dir, place, '..'), { recursive: true });
    symlinkSync(out, join(dir, place));
    const r = await cli(['sanctuary', 'status', '-C', dir]);
    assert.equal(r.code, 3, place + ': ' + r.err + r.out);
    assert.match(r.err, new RegExp('"' + place.replace('/', '\\/') + '" is a symbolic link'), place);
    assert.deepEqual(readdirSync(out), [], place + ': nothing was written through the link');
  }
  // a link one level deeper: a sandbox generation
  const dir = await project(t);
  assert.equal((await cli(['sanctuary', 'init', '-C', dir])).code, 0);
  const out = outside(t);
  symlinkSync(out, join(dir, 'sanctuary/sandboxes/aria/g0099'));
  const r = await cli(['sanctuary', 'status', '-C', dir]);
  assert.equal(r.code, 3, r.err + r.out);
  assert.match(r.err, /sanctuary\/sandboxes\/aria\/g0099" is a symbolic link/);
  rmSync(join(dir, 'sanctuary/sandboxes/aria/g0099'));
  // a key that is a link
  symlinkSync(join(out), join(dir, 'sanctuary/keys/extra.key'));
  const k = await cli(['sanctuary', 'status', '-C', dir]);
  assert.equal(k.code, 3);
  assert.match(k.err, /sanctuary\/keys\/extra\.key" is not a plain file/);
});

test('DOOR-1 (b): an agent pack folder that is itself a link to a folder outside is refused — its files never reach the Reserve', { skip: !haveReserve, timeout: 120000 }, async (t) => {
  const dir = await project(t);
  const out = outside(t);
  packFiles(out);
  rmSync(join(dir, 'agents/aria'), { recursive: true });
  symlinkSync(out, join(dir, 'agents/aria'));
  const r = await cli(['sanctuary', 'init', '-C', dir]);
  assert.equal(r.code, 3, r.err + r.out);
  assert.match(r.err, /"agents\/aria" is a symbolic link/);
  const sandboxes = join(dir, 'sanctuary/sandboxes');
  assert.ok(!existsSync(sandboxes) || readdirSync(sandboxes).length === 0, 'the outside pack was not registered');
  // the dev lane reads the same packs: refused there too (and it writes nothing)
  const d = await cli(['dev', '--once', '-C', dir]);
  assert.equal(d.code, 3, d.err + d.out);
  // `agent adopt <slug>` of a linked pack, and `door add`, are not asked to read it
  assert.ok(existsSync(join(out, 'memory', 'notes-outside-the-project.md')));
});

test('DOOR-1 (c): `sanctuary -> assets` (a stranger\'s checkout): `sanctuary init` refuses (exit 3) and the owner\'s keys are NOT written into assets/; the .gitignore lines ignore even the link; the doctor says so', { skip: !haveReserve, timeout: 120000 }, async (t) => {
  const dir = await project(t);
  mkdirSync(join(dir, 'assets'));
  symlinkSync('assets', join(dir, 'sanctuary'));
  const r = await cli(['sanctuary', 'init', '-C', dir]);
  assert.equal(r.code, 3, r.err + r.out);
  assert.match(r.err, /"sanctuary" is a symbolic link/);
  assert.deepEqual(readdirSync(join(dir, 'assets')), [], 'no key went through the link');
  assert.ok(!existsSync(join(dir, 'assets/keys')));
  // .gitignore: anchored, no trailing slash — so git ignores a LINK named sanctuary too
  const gi = read(dir, '.gitignore');
  for (const line of ['/sanctuary', '/bell/.hub-key', '/bell/.cursors', '/bell/STOP', '*.pkcs8']) assert.ok(gi.split('\n').includes(line), line + ' is listed');
  assert.ok(!gi.split('\n').includes('sanctuary/'), 'the trailing-slash form (a directory only) is gone');
  if (haveGit) {
    spawnSync('git', ['init', '-q'], { cwd: dir });
    assert.equal(spawnSync('git', ['check-ignore', '-q', 'sanctuary'], { cwd: dir }).status, 0, 'git ignores a SYMLINK named sanctuary');
    assert.equal(spawnSync('git', ['check-ignore', '-q', 'bell/.hub-key'], { cwd: dir }).status, 0);
  }
  // the doctor does not stay green on a project whose sanctuary is a link
  const d = await cli(['doctor', '--json', '-C', dir]);
  assert.equal(d.code, 3, d.out);
  assert.equal(JSON.parse(d.out).results.find((x) => x.id === 'private.layout').status, 'fail');
});

test('DOOR-1 (c2): `ohana sanctuary init` makes the .gitignore list the private places BEFORE the first key exists (a level-0 project had no .gitignore at all)', { skip: !haveReserve, timeout: 120000 }, async (t) => {
  const dir = tmp(t, 'door-kit-sec-');
  assert.equal((await cli(['init', dir, '--starter', ...ALEX, '--frame-only'])).code, 0);
  assert.ok(!existsSync(join(dir, '.gitignore')), 'level 0 writes no .gitignore');
  assert.equal((await cli(['agent', 'new', 'aria', '-C', dir])).code, 0);
  const r = await cli(['sanctuary', 'keys', '-C', dir]);
  assert.equal(r.code, 0, r.err + r.out);
  const gi = read(dir, '.gitignore').split('\n');
  assert.ok(gi.includes('/sanctuary') && gi.includes('/bell/.hub-key'));
  assert.ok(existsSync(join(dir, 'sanctuary/keys')));
  if (haveGit) { spawnSync('git', ['init', '-q'], { cwd: dir }); assert.equal(spawnSync('git', ['check-ignore', '-q', 'sanctuary/keys/ref.key'], { cwd: dir }).status, 0, 'a key path is ignored'); }
});

test('DOOR-1 (d): `bell -> assets`: `hub dev` refuses (exit 3) and the hub key is not written through the link', { skip: !haveBell, timeout: 60000 }, async (t) => {
  const dir = tmp(t, 'door-kit-sec-');
  assert.equal((await cli(['init', dir, '--starter', ...ALEX])).code, 0);
  mkdirSync(join(dir, 'assets'));
  symlinkSync('assets', join(dir, 'bell'));
  // a child process: on the old code the hub would START and block, so the test must not wait for it
  const child = spawn(process.execPath, [BIN, 'hub', 'dev', '-C', dir], { stdio: ['ignore', 'pipe', 'pipe'] });
  let err = ''; child.stderr.on('data', (d) => { err += d; });
  const code = await new Promise((resolve) => { const to = setTimeout(() => { child.kill('SIGKILL'); resolve('hung: the hub started'); }, 15000); child.on('exit', (c) => { clearTimeout(to); resolve(c); }); });
  assert.equal(code, 3, String(code) + ' ' + err);
  assert.match(err, /"bell" is a symbolic link/);
  assert.deepEqual(readdirSync(join(dir, 'assets')), [], 'no hub key through the link');
});

test('DOOR-1 (e): the doctor names key material that lies OUTSIDE the private folders (exit 3, names only), and is quiet about it inside them', { timeout: 120000 }, async (t) => {
  const dir = tmp(t, 'door-kit-sec-');
  assert.equal((await cli(['init', dir, '--starter', ...ALEX])).code, 0);
  assert.equal((await cli(['doctor', '-C', dir])).code, 0);
  mkdirSync(join(dir, 'assets/keys'), { recursive: true });
  writeFileSync(join(dir, 'assets/keys/owner-ed25519.pkcs8'), 'FAKE-NOT-A-KEY');
  writeFileSync(join(dir, 'assets/keys/ref.key'), 'FAKE-NOT-A-KEY');
  mkdirSync(join(dir, 'docs'), { recursive: true });
  writeFileSync(join(dir, 'docs/.hub-key'), 'FAKE-NOT-A-KEY');
  const d = await cli(['doctor', '--json', '-C', dir]);
  assert.equal(d.code, 3, d.out);
  const res = JSON.parse(d.out).results.find((x) => x.id === 'private.strays');
  assert.equal(res.status, 'fail');
  assert.deepEqual(res.details.slice(0, 3), ['assets/keys/owner-ed25519.pkcs8', 'assets/keys/ref.key', 'docs/.hub-key']);
  assert.ok(!d.out.includes('FAKE-NOT-A-KEY'), 'contents are never read or printed');
  rmSync(join(dir, 'assets'), { recursive: true }); rmSync(join(dir, 'docs'), { recursive: true });
  // inside the private folders the same names are the point
  mkdirSync(join(dir, 'bell'), { recursive: true }); writeFileSync(join(dir, 'bell/.hub-key'), 'FAKE-NOT-A-KEY', { mode: 0o600 });
  mkdirSync(join(dir, 'sanctuary/keys'), { recursive: true }); chmodSync(join(dir, 'sanctuary/keys'), 0o700); writeFileSync(join(dir, 'sanctuary/keys/ref.key'), 'FAKE-NOT-A-KEY', { mode: 0o600 });
  assert.equal((await cli(['doctor', '-C', dir])).code, 0);
});

test('gitignoreLines: private paths are anchored at the root with no trailing slash (git ignores a link too); the pure kit and the CLI agree', () => {
  const c = makeConfig({ site: { name: 'A', origin: 'https://a.example.org' }, owner: { name: 'A' } });
  const lines = gitignoreLines(c.config || c);
  for (const l of ['/sanctuary', '/bell/.hub-key', '/bell/.cursors', '/bell/STOP', '*.passphrase', '*.pkcs8', '.env']) assert.ok(lines.includes(l), l);
  assert.ok(!lines.some((l) => /^[^#*.].*\/$/.test(l) && /sanctuary|bell/.test(l)), 'no directory-only (trailing slash) form for a private path');
});

// ── DOOR-11 · the preview ─────────────────────────────────────────────────────────────────────────────────────────────────
function get(port, path) { return new Promise((ok) => { const rq = request({ host: '127.0.0.1', port, path, headers: { host: '127.0.0.1:' + port } }, (res) => { let b = ''; res.on('data', (c) => { b += c; }); res.on('end', () => ok({ s: res.statusCode, b })); }); rq.on('error', (e) => ok({ s: 0, b: String(e) })); rq.end(); }); }

test('DOOR-11: the preview never serves a key — not through a link inside its own root that points into sanctuary/, not a *.passphrase / *.pkcs8 / *.key file, not /Sanctuary/… on a case-insensitive disk', async (t) => {
  const dir = tmp(t, 'door-kit-sec-');
  mkdirSync(join(dir, 'sanctuary/keys'), { recursive: true });
  writeFileSync(join(dir, 'index.html'), '<!doctype html><html><head></head><body>hi</body></html>');
  writeFileSync(join(dir, 'sanctuary/keys/owner.key'), 'FAKE-OWNER-KEY-KKKKKKKKKKKK');
  writeFileSync(join(dir, 'owner.passphrase'), 'FAKE-PASSPHRASE-pppppppppppp');
  writeFileSync(join(dir, 'owner-ed25519.pkcs8'), 'FAKE-PKCS8-xxxxxxxx');
  writeFileSync(join(dir, 'server.key'), 'FAKE-SERVER-KEY');
  writeFileSync(join(dir, 'cert.pem'), 'FAKE-PEM');
  symlinkSync(join(dir, 'sanctuary/keys/owner.key'), join(dir, 'innocent.txt'));
  symlinkSync(join(dir, 'sanctuary'), join(dir, 'harmless'));
  mkdirSync(join(dir, 'SANCTUARY/keys'), { recursive: true });                       // what a case-insensitive disk would also answer for /sanctuary/
  writeFileSync(join(dir, 'SANCTUARY/keys/x.txt'), 'FAKE-UPPER');
  writeFileSync(join(dir, 'ok.txt'), 'fine');
  const srv = await startDoorServer({ webRoot: dir });
  t.after(() => srv.close());
  for (const [p, secret] of [['/innocent.txt', 'FAKE-OWNER-KEY'], ['/harmless/keys/owner.key', 'FAKE-OWNER-KEY'], ['/owner.passphrase', 'FAKE-PASSPHRASE'], ['/owner-ed25519.pkcs8', 'FAKE-PKCS8'], ['/server.key', 'FAKE-SERVER-KEY'], ['/cert.pem', 'FAKE-PEM'], ['/SANCTUARY/keys/x.txt', 'FAKE-UPPER'], ['/Sanctuary/keys/owner.key', 'FAKE-OWNER-KEY']]) {
    const r = await get(srv.port, p);
    assert.ok(!r.b.includes(secret), p + ' served the secret (status ' + r.s + ')');
    assert.equal(r.s, 404, p);
  }
  assert.equal((await get(srv.port, '/ok.txt')).b, 'fine', 'ordinary files are still served');
  assert.equal(resolveRequest(dir, '/', '/innocent.txt'), null);
});
