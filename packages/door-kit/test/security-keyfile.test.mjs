// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// HARDENING (task X) · law L2 (keys never in argv; a key FILE is 0600 or it is refused) — found by lane I's tests/laws/keys-not-in-argv.test.mjs, not by the
// outside review: `ohana hub dev` read bell/.hub-key with readFileSync and never looked at the mode, while the bell (`ohana bell once`) refused a loose file.
// Each test spawns the REAL bin (the server blocks until Ctrl-C when it starts, so an in-process call could not tell "refused" from "hung") and FAILS on the old code:
// it printed "listening on …" and served on a key every user of the machine could read.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, writeFileSync, chmodSync, symlinkSync, mkdirSync, statSync, readFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { tmp, cli, ALEX, BIN } from './helpers.mjs';

const haveBell = existsSync(new URL('../../bell/src/hub-local.mjs', import.meta.url).pathname);
// built from pieces so no scanner mistakes the test for a leaked key (the value is a synthetic canary)
const CANARY = ['hubkey', 'canary', '0123456789abcdef', 'ZYXWVU'].join('-');

/** Run `ohana hub dev …` for real. Resolves on exit, or — if the hub STARTS — on the "listening on" line (then kills it): { code, started, out, err }. */
function hubDev(args, { timeoutMs = 20000 } = {}) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [BIN, 'hub', 'dev', ...args], { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = ''; let err = ''; let done = false;
    const finish = (r) => { if (done) return; done = true; clearTimeout(to); child.kill('SIGKILL'); resolve({ out, err, ...r }); };
    const to = setTimeout(() => finish({ code: null, started: /listening on/.test(out), timedOut: true }), timeoutMs);
    child.stdout.on('data', (d) => { out += d; if (/listening on/.test(out)) finish({ code: null, started: true }); });
    child.stderr.on('data', (d) => { err += d; });
    child.on('exit', (code) => finish({ code, started: /listening on/.test(out) }));
  });
}

async function project(t) {
  const dir = tmp(t, 'door-kit-keyfile-');
  const r = await cli(['init', dir, '--starter', ...ALEX, '--full']);
  assert.equal(r.code, 0, r.err + r.out);
  mkdirSync(join(dir, 'bell'), { recursive: true });
  return dir;
}
const keyAt = (dir, rel, mode, text = CANARY + '\n') => { const f = join(dir, rel); writeFileSync(f, text, { mode: 0o600 }); chmodSync(f, mode); return f; };
const refused = (r, why) => {
  const said = r.out + r.err;
  assert.equal(r.started, false, why + ': the hub must not start — ' + said.slice(0, 200));
  assert.equal(r.code, 3, why + ': exit 3 (refused by a law) — got ' + r.code + ': ' + said.slice(0, 200));
  assert.match(said, /refus/i, why + ': says it refused');
  assert.ok(!said.includes(CANARY), why + ': the key is never printed');
};

test('L2 · `hub dev` on bell/.hub-key at 0644 / 0640 / 0604 / 0660: refused (exit 3), the hub never starts, the key is never printed', { skip: !haveBell, timeout: 120000 }, async (t) => {
  const dir = await project(t);
  for (const mode of [0o644, 0o640, 0o604, 0o660]) {
    keyAt(dir, 'bell/.hub-key', mode);
    refused(await hubDev(['-C', dir]), 'mode ' + mode.toString(8));
    assert.equal(statSync(join(dir, 'bell/.hub-key')).mode & 0o777, mode, 'the file is neither read nor "fixed": its mode is as the owner left it');
  }
});

test('L2 · `hub dev` on a hub key that is a symlink, or too short to be a key: refused (exit 3), the hub never starts', { skip: !haveBell, timeout: 120000 }, async (t) => {
  const dir = await project(t);
  const away = tmp(t, 'door-kit-keyfile-away-');
  // (a) --key-file → a link to a 0600 file outside the project (the link itself is the refusal: the bell's reader opens with O_NOFOLLOW)
  const real = join(away, 'real.key'); writeFileSync(real, CANARY + '\n', { mode: 0o600 }); chmodSync(real, 0o600);
  const link = join(away, 'link.key'); symlinkSync(real, link);
  refused(await hubDev(['--key-file', link, '-C', dir]), 'a symlink');
  // (b) a 0600 file that holds something too short to be a key (a typo, an empty file)
  keyAt(dir, 'bell/.hub-key', 0o600, 'short\n');
  refused(await hubDev(['-C', dir]), 'a short key');
});

test('L2 · `hub dev` still starts on a 0600 key (the one it created itself, and one the owner made), and a looser file is refused only until the owner tightens it', { skip: !haveBell, timeout: 120000 }, async (t) => {
  const dir = await project(t);
  const first = await hubDev(['-C', dir]);
  assert.equal(first.started, true, 'creates its own key and listens: ' + first.out + first.err);
  const key = readFileSync(join(dir, 'bell/.hub-key'), 'utf8').trim();
  assert.match(key, /^[0-9a-f]{64}$/); assert.equal(statSync(join(dir, 'bell/.hub-key')).mode & 0o777, 0o600);
  assert.ok(!(first.out + first.err).includes(key), 'and never prints it');
  chmodSync(join(dir, 'bell/.hub-key'), 0o644);
  assert.equal((await hubDev(['-C', dir])).started, false, 'loosened → refused');
  chmodSync(join(dir, 'bell/.hub-key'), 0o600);
  assert.equal((await hubDev(['-C', dir])).started, true, 'tightened → starts again, on the same key');
  assert.equal(readFileSync(join(dir, 'bell/.hub-key'), 'utf8').trim(), key, 'the key was never replaced');
});
