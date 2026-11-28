// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// HARDENING (task X) · DOOR-1: the one symlink-safe helper of the CLI (src/cli/io.mjs privateDir / privateFile). Unit level; the behaviour it buys is in
// security-symlinks.test.mjs. "Check-then-use-by-name is a race": this stops a link that is ALREADY in the checkout (the model is forking);
// a co-resident process that swaps a component after the check is a different attacker, named in spec door-0.1 §8.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, writeFileSync, symlinkSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { tmp } from './helpers.mjs';
import { privateDir, privateFile } from '../src/cli/io.mjs';

const outside = (t) => tmp(t, 'door-kit-outside-');
const statModeOf = (p) => statSync(p).mode;

test('privateDir / privateFile: every component is looked at; a link anywhere on the way, a file where a folder belongs, and a path that leaves the project are refused (exit 3); absent is null; create makes 0700 folders', (t) => {
  const dir = tmp(t, 'door-kit-sec-');
  const out = outside(t);
  assert.equal(privateDir(dir, 'sanctuary'), null);
  const made = privateDir(dir, 'sanctuary/keys', { create: true });
  assert.ok(made.endsWith('/sanctuary/keys'));
  assert.equal(privateDir(dir, 'sanctuary/keys'), made);
  assert.equal(statModeOf(made) & 0o077, 0, 'the folder is private');
  symlinkSync(out, join(dir, 'link'));
  for (const rel of ['link', 'link/x', 'link/x/y']) assert.throws(() => privateDir(dir, rel), (e) => e.exitCode === 3 && /symbolic link/.test(e.message), rel);
  assert.throws(() => privateDir(dir, 'link/x', { create: true }), (e) => e.exitCode === 3);
  assert.deepEqual(readdirSync(out), [], 'create never went through a link');
  writeFileSync(join(dir, 'afile'), 'x');
  assert.throws(() => privateDir(dir, 'afile'), (e) => e.exitCode === 3 && /not a folder/.test(e.message));
  for (const bad of ['../up', '/etc', 'a\\b', '', '.']) assert.throws(() => privateDir(dir, bad), (e) => e.exitCode === 3, JSON.stringify(bad));
  // files
  writeFileSync(join(dir, 'sanctuary/keys/k'), 'x', { mode: 0o600 });
  assert.ok(privateFile(dir, 'sanctuary/keys/k').endsWith('/k'));
  assert.equal(privateFile(dir, 'sanctuary/keys/absent'), null);
  assert.equal(privateFile(dir, 'nodir/k'), null);
  symlinkSync(join(dir, 'afile'), join(dir, 'sanctuary/keys/l'));
  assert.throws(() => privateFile(dir, 'sanctuary/keys/l'), (e) => e.exitCode === 3 && /symbolic link/.test(e.message));
  assert.throws(() => privateFile(dir, 'link/k'), (e) => e.exitCode === 3);
});

