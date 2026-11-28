// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// LAW L22 (trust anchor by default; PAʻA CAP-1 / CAP-8): capsule-core verifies or restores a capsule only against the owner key the caller NAMES, or an explicit opt-out.
// The door's sanctuary lane never restores or verifies by itself — the Reserve does, and it always passes its registered owner key — so what the lane owes the law is:
//   (a) it never opts out (no `allowUntrusted` / `--allow-untrusted` anywhere in the kit's sources), and
//   (b) the key it hands the Reserve is the owner's own key FILE: another owner's key in that place is refused (exit 3), by the Reserve's pinned registry, never "accepted as untrusted".
// No code change was needed in the lane for the new default; this test is the guard that keeps it so (the whole sanctuary flow in test/lanes.test.mjs runs on the default).
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, writeFileSync, copyFileSync, chmodSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { tmp, cli, ALEX, PKG } from './helpers.mjs';

const haveReserve = existsSync(new URL('../../reserve/src/index.mjs', import.meta.url).pathname) && existsSync(new URL('../../capsule-core/src/index.mjs', import.meta.url).pathname);

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) { const p = join(dir, name); if (statSync(p).isDirectory()) walk(p, out); else if (/\.mjs$/.test(name)) out.push(p); }
  return out;
}

test('L22 (a): nothing in the kit\'s sources opts out of the trust anchor — no allowUntrusted, no --allow-untrusted, no unanchored verify or restore', () => {
  const files = [...walk(join(PKG, 'src')), ...walk(join(PKG, 'bin'))];
  assert.ok(files.length > 30);
  for (const f of files) {
    const code = readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[\s;,{}()])\/\/.*$/gm, '$1');
    assert.ok(!/allowUntrusted|allow-untrusted|allow_untrusted/i.test(code), f + ' names the opt-out');
    assert.ok(!/\b(?:verifyCapsule|restoreCapsule|capsule\.restore|capsule\.verify)\s*\(/.test(code), f + ' calls capsule-core directly: only the Reserve verifies and restores (it passes the owner key)');
  }
});

test('L22 (b): the owner key the lane hands the Reserve is the door\'s own key FILE — another owner\'s key in its place is refused (exit 3, owner_mismatch), and the right one makes the same command pass', { skip: !haveReserve, timeout: 180000 }, async (t) => {
  const mk = async (label) => {
    const dir = tmp(t, 'door-kit-anchor-' + label + '-');
    const r = await cli(['init', dir, '--starter', ...ALEX, '--agent', 'aria', '--full']);
    assert.equal(r.code, 0, r.err + r.out);
    const s = await cli(['sanctuary', 'init', '-C', dir]);
    assert.equal(s.code, 0, s.err + s.out);
    return dir;
  };
  const a = await mk('a'); const b = await mk('b');
  const rest = await cli(['sanctuary', 'rest', '--agent', 'aria', '-C', a]);
  assert.equal(rest.code, 0, rest.err + rest.out);
  const ka = join(a, 'sanctuary', 'keys'); const kb = join(b, 'sanctuary', 'keys');
  const files = ['owner-ed25519.pkcs8', 'owner-ed25519.pub'];
  const mine = files.map((f) => [f, readFileSync(join(ka, f))]);
  assert.notDeepEqual(readFileSync(join(ka, files[1])), readFileSync(join(kb, files[1])), 'two doors, two owners');
  const drillOk = await cli(['sanctuary', 'drill', '--agent', 'aria', '-C', a]);
  assert.equal(drillOk.code, 0, 'with the owner\'s own key: ' + drillOk.err + drillOk.out);
  // another owner's key where the owner's belongs
  for (const f of files) { copyFileSync(join(kb, f), join(ka, f)); chmodSync(join(ka, f), 0o600); }
  for (const args of [['sanctuary', 'drill', '--agent', 'aria'], ['sanctuary', 'wake', '--agent', 'aria', '--hydrate', 'core'], ['sanctuary', 'rest', '--agent', 'aria']]) {
    const r = await cli([...args, '-C', a]);
    const said = r.out + r.err;
    assert.equal(r.code, 3, args.slice(0, 2).join(' ') + ' with another owner\'s key must be refused: ' + said.slice(0, 200));
    assert.match(said, /refused/i);
    assert.match(said, /different owner key|owner_mismatch|untrusted/i);
    assert.ok(!said.includes(readFileSync(join(kb, files[0]), 'utf8').trim().slice(0, 24)), 'no key material in the refusal');
  }
  // the mutation twin: put the owner's own key back and the very same command passes (the key is the only difference)
  for (const [f, bytes] of mine) writeFileSync(join(ka, f), bytes, { mode: 0o600 });
  for (const f of files) chmodSync(join(ka, f), 0o600);
  const again = await cli(['sanctuary', 'drill', '--agent', 'aria', '-C', a]);
  assert.equal(again.code, 0, 'the owner\'s own key again: ' + again.err + again.out);
});
