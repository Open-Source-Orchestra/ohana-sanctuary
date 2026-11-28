// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// Regression tests for PAʻA's capsule findings CAP-7 and CAP-12 (hardening wave X): CLI keys and passphrases.
// Each test FAILS on the code PAʻA reviewed (9ee7a2f); the receipt is in docs/SECURITY-NOTES.md.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile, mkdir, readdir, stat, chmod, rename, rm, symlink, open, utimes, lstat } from 'node:fs/promises';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { cc, tmp, cleanup, makeCapsule, openerFor, exists, copyCapsule } from './helpers/fixtures.mjs';
import { main } from '../src/cli.mjs';
import { fsSource } from '../src/source.mjs';

after(cleanup);
const quiet = () => { const o = { out: '', err: '' }; o.io = { stdout: { write: (s) => { o.out += s; } }, stderr: { write: (s) => { o.err += s; } }, readStdin: () => Buffer.from('') }; return o; };
const classes = (r) => [...new Set(r.errors.map((e) => e.class))].sort();
const sparse = async (p, size) => { const fh = await open(p, 'w'); await fh.truncate(size); await fh.close(); };

test('CAP-12: `capsule keygen --force` leaves the NEW secret key files at 0600, whatever mode the old files had — and never writes through a symlink', async () => {
  const root = await tmp('hard-kg-');
  const dir = join(root, 'keys');
  const o = quiet();
  assert.equal(await main(['keygen', dir], o.io), 0);
  for (const f of ['owner.key', 'recovery.key', 'ref.key']) await chmod(join(dir, f), 0o644);
  const oldPub = (await readFile(join(dir, 'owner.pub'), 'utf8')).trim();
  assert.equal(await main(['keygen', dir, '--force'], o.io), 0);
  for (const f of ['owner.key', 'recovery.key', 'ref.key']) assert.equal((await stat(join(dir, f))).mode & 0o777, 0o600, `${f} must be 0600 after --force`);
  assert.notEqual((await readFile(join(dir, 'owner.pub'), 'utf8')).trim(), oldPub, 'the keys really were replaced');
  // a symlink planted where a key file goes: --force replaces the LINK, it does not write through it
  const victim = join(root, 'victim.txt');
  await writeFile(victim, 'precious');
  await rm(join(dir, 'ref.key'));
  await symlink(victim, join(dir, 'ref.key'));
  assert.equal(await main(['keygen', dir, '--force'], o.io), 0);
  assert.equal(await readFile(victim, 'utf8'), 'precious', 'the file the symlink pointed at is untouched');
  const st = await lstat(join(dir, 'ref.key'));
  assert.ok(st.isFile() && !st.isSymbolicLink());
  assert.equal(st.mode & 0o777, 0o600);
  // without --force an existing symlink is "already exists", never followed
  await rm(join(dir, 'owner.key'));
  await symlink(victim, join(dir, 'owner.key'));
  const refused = quiet();
  assert.equal(await main(['keygen', dir], refused.io), 3);
  assert.equal(await readFile(victim, 'utf8'), 'precious');
});

test('CAP-7: a passphrase file that is not UTF-8 is refused (exit 2) — distinct non-UTF-8 passphrases never collapse into one', async () => {
  const root = await tmp('hard-pw-');
  await mkdir(join(root, 'src/core'), { recursive: true });
  await writeFile(join(root, 'src/core/SOUL.md'), 'synthetic\n');
  const o = quiet();
  assert.equal(await main(['keygen', join(root, 'keys')], o.io), 0);
  const pw = async (name, bytes) => { const p = join(root, name); await writeFile(p, Buffer.from(bytes), { mode: 0o600 }); return p; };
  const marker = [...Buffer.from('zq9-marker-')];
  const made = await pw('made.pw', [...marker, 0xe9]); // marker + 0xE9 (é in Latin-1)
  const other = await pw('other.pw', [...marker, 0xe8]); // marker + 0xE8 — a different secret
  const create = (extra = []) => ['create', '--src', join(root, 'src'), '--out', join(root, 'out'), '--slug', 'aria', '--name', 'Aria', '--born', '2026-11-28',
    '--owner-key-file', join(root, 'keys/owner.key'), '--ref-key-file', join(root, 'keys/ref.key'), '--allow', 'core/**', ...extra];
  const c = quiet();
  const code = await main(create(['--recipient', `passphrase:owner-pass-1:${made}`]), c.io);
  assert.equal(code, 2, `create must refuse a non-UTF-8 passphrase file (got ${code})`);
  assert.match(c.err, /not UTF-8/);
  assert.ok(!(c.out + c.err).includes('zq9-marker'), 'the passphrase bytes are not echoed');
  assert.equal(await exists(join(root, 'out')), false, 'nothing was written');
  // a good capsule (valid UTF-8 passphrase), then restore/verify with a non-UTF-8 file: usage error, not a lossy attempt
  const good = join(root, 'good.pw');
  await writeFile(good, 'pass-é-ok\n', { mode: 0o600 });
  const ownerPub = (await readFile(join(root, 'keys/owner.pub'), 'utf8')).trim();
  assert.equal(await main(create(['--recipient', `passphrase:owner-pass-1:${good}`]), quiet().io), 0);
  const cap = join(root, 'out', (await readdir(join(root, 'out')))[0]);
  for (const bad of [made, other]) {
    const r = quiet();
    assert.equal(await main(['restore', cap, '--dest', join(root, 'dest'), '--passphrase-file', bad, '--owner-pub', ownerPub], r.io), 2);
    assert.match(r.err, /not UTF-8/);
    const v = quiet();
    assert.equal(await main(['verify', cap, '--deep', '--passphrase-file', bad, '--owner-pub', ownerPub], v.io), 2);
  }
  // the good one still opens it
  assert.equal(await main(['restore', cap, '--dest', join(root, 'dest-good'), '--passphrase-file', good, '--owner-pub', ownerPub], quiet().io), 0);
});
