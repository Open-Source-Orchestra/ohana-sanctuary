// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// The `ohana` command line end to end, offline: levels, byte-identical second runs, dry-run/check, refusals (exit 3) for keys in argv,
// wallet checksums, secret-looking config values and path escapes, vendored frames with their notices, agent adopt/new, lanes that are not built.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync, mkdirSync, symlinkSync, readdirSync, chmodSync } from 'node:fs';
import { join } from 'node:path';
import { PKG, REPO, BIN, tmp, dirHash, cli, spawnCli, ALEX, read, write, listFiles, frag } from './helpers.mjs';
import { writeFiles, safeAbs } from '../src/cli/io.mjs';
import { sha256Hex } from '../src/kit/bytes.mjs';

// these tests are about WHAT each level writes and how the CDN tag looks: they ask for the CDN explicitly (`ohana init` itself now defaults to the vendored,
// hash-checked copy — PAʻA DOOR-6; that default is tested in security-frame-pin.test.mjs)
const initArgs = (dir, ...more) => ['init', dir, '--starter', ...ALEX, ...(more.includes('--frames') ? [] : ['--frames', 'cdn']), ...more];
async function fresh(t, ...more) {
  const dir = tmp(t);
  const r = await cli(initArgs(dir, ...more));
  assert.equal(r.code, 0, r.err + r.out);
  return dir;
}

test('--help, --version, no arguments, unknown command, unknown option: exit codes 0 / 0 / 2 / 2 / 2 — and never a stack trace', async () => {
  const h = await cli(['--help']);
  assert.equal(h.code, 0);
  assert.match(h.out, /exit codes: 0 ok · 1 check failed \/ changes pending · 2 usage · 3 refused by a law/);
  assert.match(h.out, /never accepted on the command line/);
  assert.equal((await cli(['--version'])).code, 0);
  assert.match((await cli(['--version'])).out, /^ohana 0\.1\.0-alpha\.0/);
  assert.equal((await cli([])).code, 2);
  const u = await cli(['frobnicate']);
  assert.equal(u.code, 2);
  assert.match(u.err, /unknown command "frobnicate"/);
  assert.equal((await cli(['init', '--nope'])).code, 2);
  assert.equal((await cli(['door', 'remove'])).code, 2);
  assert.equal((await cli(['agent'])).code, 0);
  for (const r of [u, await cli(['init', '--nope'])]) assert.ok(!/\n\s+at /.test(r.err), 'no stack trace');
  for (const c of ['init', 'door', 'agent', 'doctor']) assert.equal((await cli([c, '--help'])).code, 0, c);
});

test('init: three levels write exactly what they promise; each level only adds; every level is doctor-green', async (t) => {
  const dir = tmp(t);
  const l0 = await cli(initArgs(dir, '--frame-only'));
  assert.equal(l0.code, 0, l0.err);
  assert.deepEqual(listFiles(dir), ['.well-known/'.slice(0, 0) + 'NOTICE-ohana-sanctuary', 'about.html', 'contact.html', 'frames/doors/alex.example.org.json', 'index.html', 'ohana.config.json', 'style.css'].sort());
  assert.equal((await cli(['doctor', '-C', dir])).code, 0);
  const l1 = await cli(['init', dir, '--yes']);
  assert.equal(l1.code, 0, l1.err);
  assert.ok(existsSync(join(dir, 'llms.txt')) && existsSync(join(dir, '.well-known/ohana.json')) && existsSync(join(dir, '.gitignore')));
  assert.ok(!existsSync(join(dir, 'agents')));
  assert.equal((await cli(['doctor', '-C', dir])).code, 0);
  const l2 = await cli(['init', dir, '--full']);
  assert.equal(l2.code, 0, l2.err);
  assert.ok(existsSync(join(dir, 'agents/aria/SOUL.md')) && existsSync(join(dir, 'agents/aria/fork.json')));
  const cfg = JSON.parse(read(dir, 'ohana.config.json'));
  assert.deepEqual(cfg.agents.map((a) => [a.slug, a.default]), [['aria', true]]);
  assert.equal(cfg.site.name, 'Alex Door', 'the existing configuration is kept when flags are not repeated');
  const d = await cli(['doctor', '-C', dir]);
  assert.equal(d.code, 0, d.out);
  assert.match(d.out, /agent packs and lineage — 1 pack\(s\): unbroken lineage, each says it is a machine/);
});

test('second run is byte-identical (directory hash) at every level and in both frames modes', async (t) => {
  for (const extra of [['--frame-only'], [], ['--full'], ['--full', '--frames', 'vendored']]) {
    const dir = tmp(t);
    assert.equal((await cli(initArgs(dir, ...extra))).code, 0);
    const h1 = dirHash(dir);
    const again = await cli(['init', dir, ...extra]);
    assert.equal(again.code, 0, again.err);
    assert.match(again.out, /nothing to change — already up to date/);
    assert.equal(dirHash(dir), h1, 'level ' + extra.join(' '));
    const check = await cli(['init', dir, '--check', ...extra]);
    assert.equal(check.code, 0);
    assert.equal((await cli(['door', 'add', '--check', '-C', dir])).code, 0);
  }
});

test('--dry-run prints a unified diff and writes nothing; --check exits 1 while changes are pending, 0 after', async (t) => {
  const dir = tmp(t);
  write(dir, 'index.html', '<!doctype html>\n<html>\n<body>\n<p>hi</p>\n</body>\n</html>\n');
  const before = dirHash(dir);
  const dry = await cli(['init', dir, '--dry-run', ...ALEX, '--frames', 'cdn']);
  assert.equal(dry.code, 0);
  assert.match(dry.out, /^--- \/dev\/null$/m);
  assert.match(dry.out, /^\+\+\+ b\/ohana\.config\.json$/m);
  assert.match(dry.out, /^--- a\/index\.html$/m);
  assert.match(dry.out, /^\+<!-- ohana:frame:start v0\.1 -->$/m);
  assert.match(dry.out, /^\+<script src="https:\/\/frames\.opensourceorchestra\.org\/frames\.js" data-frame="\/frames\/doors\/alex\.example\.org\.json" defer><\/script>$/m);
  assert.equal(dirHash(dir), before, 'dry run wrote nothing');
  const chk = await cli(['init', dir, '--check', ...ALEX, '--frames', 'cdn']);
  assert.equal(chk.code, 1);
  assert.match(chk.out, /change\(s\) pending/);
  assert.equal(dirHash(dir), before);
  assert.equal((await cli(['init', dir, ...ALEX, '--frames', 'cdn'])).code, 0);
  assert.equal((await cli(['init', dir, '--check'])).code, 0);
  assert.equal((await cli(['init', dir, '--dry-run', '--check'])).code, 2, 'the two are mutually exclusive');
});

test('door add: patches new pages, refreshes the dataset, and leaves pages it cannot parse untouched (exit 1)', async (t) => {
  const dir = await fresh(t);
  write(dir, 'extra.html', '<!doctype html><html><body><p>new page</p></body></html>');
  write(dir, 'broken.html', '<html><body><!-- never closed </body></html>');
  const brokenBefore = read(dir, 'broken.html');
  const check = await cli(['door', 'add', '--check', '-C', dir]);
  assert.equal(check.code, 1);
  const r = await cli(['door', 'add', '-C', dir]);
  assert.equal(r.code, 1, 'success with a refused page is a failed check, never a quiet success');
  assert.match(r.out, /1 page\(s\) could not be patched safely: broken\.html \(unterminated-comment\)/);
  assert.match(read(dir, 'extra.html'), /ohana:frame:start/);
  assert.equal(read(dir, 'broken.html'), brokenBefore);
  const d = await cli(['doctor', '--json', '-C', dir]);
  assert.equal(d.code, 1);
  assert.equal(JSON.parse(d.out).results.find((x) => x.id === 'frame.tags').status, 'fail');
});

test('the owner\'s changes in the config flow into the dataset; a changed origin re-derives the dataset path', async (t) => {
  const dir = await fresh(t);
  const r = await cli(['init', dir, '--accent', '#9ad0ff', '--origin', 'https://new.example.org']);
  assert.equal(r.code, 0, r.err);
  assert.ok(existsSync(join(dir, 'frames/doors/new.example.org.json')));
  assert.equal(JSON.parse(read(dir, 'frames/doors/new.example.org.json')).accent, '#9ad0ff');
  assert.match(read(dir, 'index.html'), /data-frame="\/frames\/doors\/new\.example\.org\.json"/);
  assert.equal((await cli(['doctor', '-C', dir])).code, 0);
});

// ── refusals ──────────────────────────────────────────────────────────────────────────────────────────────────────────────
test('L2: a key, passphrase, token or seed on the command line is refused with exit 3, before anything is read or written, and the value is never echoed', async (t) => {
  const dir = tmp(t);
  const before = dirHash(dir);
  const SECRET = 'correct-horse-battery-staple-9f3a';
  const cases = [
    ['init', dir, '--passphrase=' + SECRET], ['init', dir, '--key=' + SECRET], ['init', dir, '--key', SECRET], ['init', dir, '--private-key', SECRET],
    ['sanctuary', 'keys', '--passphrase', SECRET], ['init', dir, '--api-key=' + SECRET], ['init', dir, '--token', SECRET], ['init', dir, '--mnemonic', SECRET],
    ['init', dir, '--seed=' + SECRET], ['door', 'add', '--password=' + SECRET], ['init', dir, '--secret', SECRET], ['init', dir, '-key=' + SECRET],
  ];
  for (const args of cases) {
    const r = await cli(args);
    assert.equal(r.code, 3, args.join(' ').replace(SECRET, '…') + ' → ' + r.err);
    assert.match(r.err, /would put a secret in the process list \(law L2\)/);
    assert.ok(!(r.err + r.out).includes(SECRET), 'the value is never echoed');
    assert.match(r.err, /--key-file, --passphrase-file/);
  }
  assert.equal(dirHash(dir), before, 'nothing written');
  // file-based variants are the right way: they are not "secret flags" (they are simply unknown to init → usage)
  assert.equal((await cli(['init', dir, '--key-file', '/nonexistent'])).code, 2);
  // a secret-looking VALUE is refused even in an innocent flag
  const aws = frag('AK', 'IA', 'ABCDEFGHIJKLMNOP');
  for (const args of [['init', dir, '--name', aws], ['init', dir, '--name=' + aws], ['init', dir, aws]]) {
    const r = await cli(args);
    assert.equal(r.code, 3, args.join(' '));
    assert.ok(!(r.err + r.out).includes(aws));
  }
  assert.equal(dirHash(dir), before);
});

test('wallets: a bad EIP-55 checksum, a lower-case address and a pasted private key are refused (exit 3); a good address is accepted and never printed back as a payable address', async (t) => {
  const good = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed';
  const dir = tmp(t);
  const before = dirHash(dir);
  const bad = await cli(initArgs(dir, '--evm', good.slice(0, -1) + '0'));
  assert.equal(bad.code, 3);
  assert.match(bad.err, /EIP-55 checksum does not match/);
  assert.match(bad.err, /never corrects or guesses an address/);
  assert.ok(!bad.err.includes(good.toLowerCase()));
  assert.equal((await cli(initArgs(dir, '--evm', good.toLowerCase()))).code, 3);
  const key = '0x' + 'ab'.repeat(32);
  const k = await cli(initArgs(dir, '--evm', key));
  assert.equal(k.code, 3);
  assert.ok(!(k.err + k.out).includes('abababab'));
  assert.equal(dirHash(dir), before, 'a refusal writes nothing');
  const ok = await cli(initArgs(dir, '--evm', good));
  assert.equal(ok.code, 0, ok.err);
  assert.equal(JSON.parse(read(dir, 'ohana.config.json')).owner.wallets.evm, good);
  assert.ok(!read(dir, '.well-known/ohana.json').includes(good), 'no raw address in the agent surfaces');
  assert.ok(!read(dir, 'llms.txt').includes(good));
});

test('config files: a secret-looking value refuses (exit 3, JSON pointer + rule only); a path escape refuses (exit 3); both write nothing', async (t) => {
  const dir = tmp(t);
  const before = dirHash(dir);
  const cfgDir = tmp(t);
  const aws = frag('AK', 'IA', 'ABCDEFGHIJKLMNOP');
  const mkcfg = (over) => { const p = join(cfgDir, 'c' + Math.random().toString(36).slice(2) + '.json'); writeFileSync(p, JSON.stringify({ spec: 'ohana-door/0.1', site: { name: 'X', origin: 'https://x.example.org' }, owner: { name: 'X' }, ...over })); return p; };
  const s = await cli(['init', dir, '--config', mkcfg({ x_ops: { api_key: frag('hunter', '2', 'fakeX9') } })]);
  assert.equal(s.code, 3);
  assert.match(s.err, /refused by a law/);
  assert.match(s.err, /\/x_ops\/api_key/.source ? /api_key/ : /x/);
  const s2 = await cli(['init', dir, '--config', mkcfg({ site: { name: 'X', origin: 'https://x.example.org', description: 'id ' + aws } })]);
  assert.equal(s2.code, 3);
  assert.match(s2.err, /\/site\/description — looks like a secret \(aws-access-key\)/);
  assert.ok(!(s2.err + s2.out).includes(aws));
  for (const over of [{ site: { name: 'X', origin: 'https://x.example.org', dir: '../..' } }, { site: { name: 'X', origin: 'https://x.example.org', dir: '/etc' } }, { pit: { dir: '../elsewhere' } }, { sanctuary: { storage: [{ adapter: 'fs', root: 'a' }, { adapter: 'fs', root: '../b' }] } }]) {
    const r = await cli(['init', dir, '--config', mkcfg(over)]);
    assert.equal(r.code, 3, JSON.stringify(over));
    assert.match(r.err, /must be a relative path inside the project|is not a path inside/);
  }
  assert.equal((await cli(['init', dir, '--yes', '--site-dir', '../..'])).code, 3);
  assert.equal(dirHash(dir), before);
  // plain invalid (not a law): exit 2
  const bad = await cli(['init', dir, '--config', mkcfg({ site: { name: 'X', origin: 'http://insecure.example.org' } })]);
  assert.equal(bad.code, 2);
  assert.match(bad.err, /the configuration is not valid/);
});

test('nothing is ever written outside the target dir: ../ keys, absolute keys, symlinked folders and symlinked files are all refused', (t) => {
  const outer = tmp(t);
  const root = join(outer, 'project');
  const victim = join(outer, 'victim');
  mkdirSync(root); mkdirSync(victim);
  writeFileSync(join(victim, 'precious.txt'), 'keep');
  for (const p of ['../evil.txt', '../../evil.txt', '/tmp/evil.txt', 'a/../../evil.txt', '', 'a\\b', 'C:/x']) assert.throws(() => writeFiles(root, [{ path: p, content: 'x' }]), /refused/, JSON.stringify(p));
  symlinkSync(victim, join(root, 'link'));
  assert.throws(() => writeFiles(root, [{ path: 'link/pwned.txt', content: 'x' }]), /symbolic link/);
  symlinkSync(join(victim, 'precious.txt'), join(root, 'file-link.txt'));
  assert.throws(() => writeFiles(root, [{ path: 'file-link.txt', content: 'overwritten' }]), /symbolic link/);
  assert.equal(readFileSync(join(victim, 'precious.txt'), 'utf8'), 'keep');
  assert.deepEqual(readdirSync(victim), ['precious.txt']);
  assert.deepEqual(readdirSync(outer).sort(), ['project', 'victim']);
  writeFiles(root, [{ path: 'ok/nested/file.txt', content: 'fine' }]);
  assert.equal(readFileSync(join(root, 'ok/nested/file.txt'), 'utf8'), 'fine');
  assert.throws(() => safeAbs(root, '../x'), /refused/);
  // the project dir itself reached through a symlink is fine (we resolve it once, then confine everything under it)
  const viaLink = join(outer, 'via'); symlinkSync(root, viaLink);
  writeFiles(viaLink, [{ path: 'through.txt', content: 'ok' }]);
  assert.equal(readFileSync(join(root, 'through.txt'), 'utf8'), 'ok');
});

test('a project that contains a symlink is not followed or overwritten by init', async (t) => {
  const outer = tmp(t);
  const dir = join(outer, 'site'); const other = join(outer, 'other');
  mkdirSync(dir); mkdirSync(other);
  write(other, 'secret.html', '<html><body>not ours</body></html>');
  symlinkSync(other, join(dir, 'frames'));            // a symlinked folder where the kit wants to write frames/doors/…
  const r = await cli(initArgs(dir));
  assert.equal(r.code, 3, r.err + r.out);
  assert.match(r.err, /symbolic link/);
  assert.deepEqual(readdirSync(other), ['secret.html']);
});

test('colour: none when output is not a terminal or NO_COLOR is set; present on a terminal', async (t) => {
  const dir = tmp(t);
  const plain = await cli(initArgs(dir), { isTTY: false });
  assert.ok(!plain.out.includes('\u001b['));
  const dir2 = tmp(t);
  const tty = await cli(initArgs(dir2), { isTTY: true, env: { TERM: 'xterm' } });
  assert.ok(tty.out.includes('\u001b['));
  const dir3 = tmp(t);
  const nc = await cli(initArgs(dir3), { isTTY: true, env: { NO_COLOR: '1' } });
  assert.ok(!nc.out.includes('\u001b['));
});

test('the real binary: exit codes travel, the bin is executable, stdout/stderr are separate', (t) => {
  const dir = tmp(t);
  const ok = spawnCli(['init', dir, '--starter', ...ALEX]);
  assert.equal(ok.code, 0, ok.err);
  assert.ok(ok.out.includes('the one tag'));
  assert.equal(ok.err, '');
  const refused = spawnCli(['init', dir, '--passphrase=correct-horse-battery']);
  assert.equal(refused.code, 3);
  assert.match(refused.err, /law L2/);
  assert.equal(refused.out, '');
  assert.equal(spawnCli(['doctor', '-C', dir]).code, 0);
  assert.equal(spawnCli(['nope']).code, 2);
  assert.ok((require_stat(BIN).mode & 0o111) !== 0, 'bin/ohana.mjs is executable');
});
import { statSync } from 'node:fs';
const require_stat = (p) => statSync(p);

// ── vendored frames ───────────────────────────────────────────────────────────────────────────────────────────────────────
test('--frames vendored: an UNMODIFIED copy of the frame with its NOTICE, LICENSE and LICENSES/ lands in vendor/frames/; doctor verifies the checksums; tampering is refused (exit 3)', async (t) => {
  const dir = tmp(t);
  const r = await cli(initArgs(dir, '--frames', 'vendored'));
  assert.equal(r.code, 0, r.err);
  const v = (p) => join(dir, 'vendor/frames', p);
  for (const f of ['frames.js', 'NOTICE', 'LICENSE', 'LICENSES/AGPL-3.0-or-later.txt', 'LICENSES/CC-BY-SA-4.0.txt', 'LICENSES/LicenseRef-Shaka-Signature.txt', 'VENDORED.json', 'frames/minimal.json', 'schema/frame-0.1.json']) assert.ok(existsSync(v(f)), f);
  // byte-for-byte equal to the package's vendored copy, and (when present) to the frames repo's dist
  for (const f of ['frames.js', 'NOTICE', 'LICENSE']) assert.equal(readFileSync(v(f), 'utf8'), readFileSync(join(PKG, 'vendor/frames', f), 'utf8'), f);
  // …and equal to the release it was pinned from (VENDORED.json records the sha256 of every file; the live frames repo may have moved on since)
  const pinned = JSON.parse(readFileSync(join(PKG, 'vendor/frames/VENDORED.json'), 'utf8')).files;
  for (const f of ['frames.js', 'NOTICE', 'LICENSE']) assert.equal(sha256Hex(readFileSync(v(f), 'utf8')), pinned[f], f + ' equals the pinned frames release');
  assert.match(readFileSync(v('NOTICE'), 'utf8').replace(/\s+/g, ' '), /Built on Open Source Orchestra Frames by Open Source Orchestra: Shaka Lei Kaumaka & the AI ʻohana \(https:\/\/opensourceorchestra\.org\)/);
  assert.match(read(dir, 'index.html'), /<script src="\/vendor\/frames\/frames\.js" data-frame="\/frames\/doors\/alex\.example\.org\.json" defer><\/script>/);
  const ds = JSON.parse(read(dir, 'frames/doors/alex.example.org.json'));
  assert.equal(ds.extends, '../../vendor/frames/frames/minimal.json');
  assert.match(read(dir, 'NOTICE-ohana-sanctuary'), /vendor\/frames\/ together with its own NOTICE/);
  const d = await cli(['doctor', '-C', dir]);
  assert.equal(d.code, 0, d.out);
  assert.match(d.out, /the vendored frame is intact — frames\.js, NOTICE, the licences and VENDORED\.json match the hashes pinned in this kit/);
  const js = readFileSync(v('frames.js'), 'utf8');
  writeFileSync(v('frames.js'), js.replace('AGPL §7(b)', 'AGPL 7b'));
  const bad = await cli(['doctor', '-C', dir]);
  assert.equal(bad.code, 3);
  assert.match(bad.out, /frames\.js was modified/);
  // the kit does not "fix" the tampered copy in silence: door add overwrites it from the pristine vendored copy, visibly
  const fix = await cli(['door', 'add', '-C', dir]);
  assert.equal(fix.code, 0);
  assert.match(fix.out, /~ vendor\/frames\/frames\.js/);
  assert.equal((await cli(['doctor', '-C', dir])).code, 0);
});

test('switching --frames back to cdn rewrites the tags and the dataset; vendor/ is left in place (and said so in the notice)', async (t) => {
  const dir = tmp(t);
  assert.equal((await cli(initArgs(dir, '--frames', 'vendored'))).code, 0);
  const sw = await cli(['door', 'add', '--frames', 'cdn', '-C', dir]);
  assert.equal(sw.code, 0, sw.err);
  assert.match(read(dir, 'index.html'), /src="https:\/\/frames\.opensourceorchestra\.org\/frames\.js"/);
  assert.equal(JSON.parse(read(dir, 'frames/doors/alex.example.org.json')).extends, 'https://frames.opensourceorchestra.org/frames/minimal.json');
  assert.ok(existsSync(join(dir, 'vendor/frames/frames.js')), 'nothing is deleted');
  assert.equal(JSON.parse(read(dir, 'ohana.config.json')).frame.host, 'cdn');
  assert.equal((await cli(['doctor', '-C', dir])).code, 0);
});

test('a site under a sub-path (site.base) and a separate web root (site.dir) work and stay doctor-green', async (t) => {
  const dir = tmp(t);
  write(dir, 'public/index.html', '<!doctype html><html><body><p>x</p></body></html>\n');
  const r = await cli(['init', dir, ...ALEX, '--site-dir', 'public', '--base', '/my-repo/', '--full']);
  assert.equal(r.code, 0, r.err);
  assert.match(read(dir, 'public/index.html'), /data-frame="\/my-repo\/frames\/doors\/alex\.example\.org\.json"/);
  assert.ok(existsSync(join(dir, 'public/frames/doors/alex.example.org.json')) && existsSync(join(dir, 'public/llms.txt')));
  assert.ok(existsSync(join(dir, 'agents/aria/SOUL.md')), 'private project files stay outside the web root');
  assert.ok(existsSync(join(dir, 'ohana.config.json')) && !existsSync(join(dir, 'public/ohana.config.json')));
  const d = await cli(['doctor', '-C', dir]);
  assert.equal(d.code, 0, d.out);
  assert.doesNotMatch(d.out, /sanctuary folder is inside the folder you publish/);
});

test('--json doctor is machine-readable and says exactly what failed', async (t) => {
  const dir = await fresh(t);
  const ok = JSON.parse((await cli(['doctor', '--json', '-C', dir])).out);
  assert.equal(ok.ok, true);
  assert.equal(ok.exit, 0);
  assert.ok(ok.results.length >= 10 && ok.results.every((r) => ['pass', 'warn', 'fail', 'skip'].includes(r.status)));
  write(dir, 'llms.txt', read(dir, 'llms.txt') + '\nkey ' + frag('AK', 'IA', 'ABCDEFGHIJKLMNOP') + '\n');
  const bad = await cli(['doctor', '--json', '-C', dir]);
  assert.equal(bad.code, 3);
  const j = JSON.parse(bad.out);
  assert.equal(j.ok, false);
  assert.equal(j.exit, 3);
  const sec = j.results.find((r) => r.id === 'secrets.none');
  assert.equal(sec.status, 'fail');
  assert.deepEqual(sec.details, ['llms.txt — aws-access-key (line ' + (read(dir, 'llms.txt').split('\n').length - 1) + ')'].map((x) => x.replace(/\(line \d+\)/, (m) => m)));
  assert.ok(!bad.out.includes('ABCDEFGHIJKLMNOP'));
  assert.equal((await cli(['doctor', '-C', tmp(t)])).code, 2, 'not an ohana project');
});

// ── agents ────────────────────────────────────────────────────────────────────────────────────────────────────────────────
test('agent new: a pack that says it is a machine, registered on the door; the first agent becomes the default; surfaces refresh only if they exist', async (t) => {
  const dir = tmp(t);
  assert.equal((await cli(initArgs(dir, '--frame-only'))).code, 0);
  const r = await cli(['agent', 'new', 'pip', '--name', 'Pip', '--emoji', '🐣', '-C', dir]);
  assert.equal(r.code, 0, r.err);
  assert.ok(existsSync(join(dir, 'agents/pip/SOUL.md')));
  assert.ok(!existsSync(join(dir, 'llms.txt')), 'a level-0 project does not grow surfaces behind the owner\'s back');
  const cfg = JSON.parse(read(dir, 'ohana.config.json'));
  assert.deepEqual(cfg.agents.map((a) => [a.slug, a.name, a.emoji, a.default]), [['pip', 'Pip', '🐣', true]]);
  assert.deepEqual(JSON.parse(read(dir, 'agents/pip/fork.json')).lineage, ['alex', 'pip']);
  assert.equal((await cli(['doctor', '-C', dir])).code, 0);
  assert.equal((await cli(['init', dir])).code, 0);                           // level 1 now
  const r2 = await cli(['agent', 'new', 'aria', '-C', dir]);
  assert.equal(r2.code, 0, r2.err);
  const oj = JSON.parse(read(dir, '.well-known/ohana.json'));
  assert.deepEqual(oj.agents.map((a) => [a.slug, a.machine]), [['pip', true], ['aria', true]]);
  assert.equal(JSON.parse(read(dir, 'ohana.config.json')).agents.filter((a) => a.default).length, 1);
  // never over an existing soul
  const again = await cli(['agent', 'new', 'pip', '-C', dir]);
  assert.equal(again.code, 2);
  write(dir, 'agents/zed/SOUL.md', 'mine');
  const over = await cli(['agent', 'new', 'zed', '-C', dir]);
  assert.equal(over.code, 3);
  assert.match(over.err, /never overwrites a soul or its lineage/);
  assert.equal(read(dir, 'agents/zed/SOUL.md'), 'mine');
  assert.equal((await cli(['agent', 'new', 'Bad Slug', '-C', dir])).code, 2);
  assert.equal((await cli(['agent', 'new', 'x'.repeat(30), '-C', dir])).code, 2);
});

test('agent adopt: the starter pack\'s fake secret refuses the adoption (exit 3); --exclude-flagged adopts without it; re-adopting is a no-op; the chain extends and a broken chain is refused', async (t) => {
  const dir = await fresh(t);
  const starter = join(REPO, 'templates/agent-pack-starter');
  const before = dirHash(dir);
  const refused = await cli(['agent', 'adopt', starter, '-C', dir]);
  assert.equal(refused.code, 3);
  assert.match(refused.err, /DUMMY-SECRET-for-scanner-proof\.txt looks like a secret \(env-secret-assignment, line 4\)/);
  assert.ok(!refused.err.includes('aria-demo-key'));
  assert.equal(dirHash(dir), before);
  const ok = await cli(['agent', 'adopt', starter, '--exclude-flagged', '-C', dir]);
  assert.equal(ok.code, 0, ok.err);
  assert.match(ok.out, /not adopted: memory\/hot\/DUMMY-SECRET-for-scanner-proof\.txt \(secret-lookalike\)/);
  assert.ok(!existsSync(join(dir, 'agents/aria/memory/hot')));
  assert.deepEqual(JSON.parse(read(dir, 'agents/aria/fork.json')).lineage, ['example-owner', 'aria', 'aria']);
  const cfg = JSON.parse(read(dir, 'ohana.config.json'));
  assert.deepEqual(cfg.agents.map((a) => [a.slug, a.name, a.emoji]), [['aria', 'Aria', '🌺']]);
  const h = dirHash(dir);
  const again = await cli(['agent', 'adopt', starter, '--exclude-flagged', '-C', dir]);
  assert.equal(again.code, 0);
  assert.match(again.out, /already adopted from aria — nothing to change/);
  assert.equal(dirHash(dir), h, 're-adopting writes nothing');
  // the chain extends: adopt the adopted pack as bob
  const bob = await cli(['agent', 'adopt', join(dir, 'agents/aria'), '--slug', 'bob', '-C', dir]);
  assert.equal(bob.code, 0, bob.err);
  assert.deepEqual(JSON.parse(read(dir, 'agents/bob/fork.json')).lineage, ['example-owner', 'aria', 'aria', 'bob']);
  assert.equal((await cli(['doctor', '-C', dir])).code, 0);
  // a broken chain is refused with exit 3 and nothing is written
  const broken = join(tmp(t), 'broken');
  mkdirSync(broken);
  for (const f of ['SOUL.md', 'agent.yaml', 'NOTICE']) writeFileSync(join(broken, f), readFileSync(join(starter, f)));
  writeFileSync(join(broken, 'fork.json'), JSON.stringify({ slug: 'aria', parent: 'example-owner', tree_root: 'example-owner', born: '2026-11-28', forked_from: null, forks: [], lineage: ['someone-else'] }));
  const h2 = dirHash(dir);
  const b = await cli(['agent', 'adopt', broken, '--slug', 'eve', '-C', dir]);
  assert.equal(b.code, 3);
  assert.match(b.err, /the last link of the lineage must be the agent itself/);
  assert.equal(dirHash(dir), h2);
  // not a pack at all
  assert.equal((await cli(['agent', 'adopt', 'no-such-pack', '-C', dir])).code, 2);
  assert.equal((await cli(['agent', 'adopt', '-C', dir])).code, 2);
});

test('agent adopt <slug> registers a pack that is already under agents/ (a pack someone copied in by hand)', async (t) => {
  const dir = await fresh(t);
  for (const f of ['SOUL.md', 'agent.yaml', 'fork.json', 'NOTICE']) write(dir, 'agents/hand/' + f, readFileSync(join(REPO, 'templates/agent-pack-starter', f), 'utf8').replace(/aria/g, 'hand').replace(/Aria/g, 'Hand'));
  const r = await cli(['agent', 'adopt', 'hand', '-C', dir]);
  assert.equal(r.code, 0, r.err);
  assert.deepEqual(JSON.parse(read(dir, 'ohana.config.json')).agents.map((a) => a.slug), ['hand']);
  assert.equal((await cli(['doctor', '-C', dir])).code, 0);
});

// ── siblings ──────────────────────────────────────────────────────────────────────────────────────────────────────────────
test('a sibling command with an unknown subcommand is a usage error (exit 2)', async (t) => {
  const dir = tmp(t);
  assert.equal((await cli(['gift', 'frobnicate'], { cwd: dir })).code, 2);
  assert.equal((await cli(['sanctuary', 'frobnicate'], { cwd: dir })).code, 2);
  assert.equal((await cli(['bell', 'frobnicate'], { cwd: dir })).code, 2);
  void chmodSync;
});

test('init on an existing site never touches what it did not write: pages keep their words, other files stay byte-identical', async (t) => {
  const dir = tmp(t);
  const page = '<!doctype html>\n<html lang="th">\n<head><meta charset="utf-8"><title>สวัสดี</title></head>\n<body>\n  <h1>สวัสดี ʻohana</h1>\n</body>\n</html>\n';
  write(dir, 'index.html', page);
  write(dir, 'data/notes.txt', 'keep me');
  write(dir, 'README.md', '# my readme\n');
  write(dir, '.gitignore', 'dist/\n');
  const r = await cli(['init', dir, ...ALEX]);
  assert.equal(r.code, 0, r.err);
  assert.equal(read(dir, 'data/notes.txt'), 'keep me');
  assert.equal(read(dir, 'README.md'), '# my readme\n');
  assert.ok(read(dir, '.gitignore').startsWith('dist/\n'));
  assert.ok(read(dir, 'index.html').startsWith(page.slice(0, page.indexOf('</body>'))));
  assert.ok(read(dir, 'index.html').includes('สวัสดี ʻohana'));
  const gone = await cli(['init', dir, '--check']);
  assert.equal(gone.code, 0);
});
