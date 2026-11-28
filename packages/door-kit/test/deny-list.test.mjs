// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// The paths that never travel in an agent pack are capsule-core's built-in deny list (spec/capsule-0.1.md §7). After the hardening wave (CAP-2) that list is matched
// CASE-INSENSITIVELY and has directory forms (a folder named .env…, credentials…, secrets) and key-suffix forms (ref.key.bak). The kit's `isDeniedPath` is the same list read the
// same way, and is held to capsule-core's own `isBuiltinDenied` on a hostile corpus: the pre-hardening kit matcher let `memory/secrets/`, `a/Credentials/`, `ref.key.bak` through.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { DENY_PATTERNS, isDeniedPath, scanPack } from '../src/kit/agents.mjs';
import { isDeniedPath as publicIsDeniedPath } from '../src/kit/index.mjs';

const haveCore = existsSync(new URL('../../capsule-core/src/plan.mjs', import.meta.url).pathname);
const core = haveCore ? await import('../../capsule-core/src/index.mjs') : null;
const U = String.fromCharCode;   // non-ASCII letters by code, so no editor or tool can fold them in this file

const DENIED = ['.env', '.ENV', 'app/.Env.local', 'app/.envrc', 'a/.env.d/settings.json', '.ENV.D/x', 'a/.environment-notes', 'REF.KEY', 'keys/ref.key', 'keys/Ref.Key.bak', 'owner.key.old', 'cert.PEM', 'cert.pem.bak', 'a/b/id_rsa', 'a/ID_RSA.pub',
  'a/.ssh/known_hosts', 'a/.SSH/id', 'a/.git/config', '.GIT/config', 'node_modules/x/y.js', 'a/Node_Modules/p/i.js', 'db.sqlite-wal', 'DB.SQLITE-WAL', 'vault/notes.md', 'a/Vault/notes.md', 'a/credentials.json', 'Credentials.JSON',
  'a/credentials/token.txt', 'CREDENTIALS/x', 'creds/credentials-old/x', 'secrets/a.md', 'memory/secrets/x.md', 'memory/Secrets/x.md', 'a/SECRETS/b/c', '.netrc', 'home/.NETRC', 'owner.keystore', 'a/Owner.KeyStore',
  'owner.' + U(0x212a) + 'ey', 'REF.' + U(0x212a) + 'EY.bak'];   // KELVIN SIGN folds to a plain k: `owner.Key` in another alphabet is still a key file
const ALLOWED = ['memory/notes.md', 'SOUL.md', 'fork.json', 'skills/greet/SKILL.md', 'tasks/t1.md', 'core/identity.md', 'my-secrets/x.md', 'secrets.md', 'secret/x', 'a/key', 'monkey', 'keys.md', 'a/vault.md', 'a/.gitignore', 'a/.gitkeep',
  'notes/environment.md', 'a/env', 'a/credits.md', 'a/pem', 'a/x.pemx', 'a/id_rs', 'a/idrsa', 'a/ssh/known', 'a/node-modules/x', 'a/sqlite-wal', 'memory/Secrets', 'a/.git', 'vault'];

test('the pack deny list: capsule-core\'s patterns, matched case-insensitively, with directory forms (.env*/ credentials*/ secrets/) and key-suffix forms (*.key.* *.pem.*)', () => {
  assert.equal(publicIsDeniedPath, isDeniedPath, 'the public export is this function');
  for (const p of DENIED) assert.equal(isDeniedPath(p), true, 'denied: ' + p);
  for (const p of ALLOWED) assert.equal(isDeniedPath(p), false, 'allowed: ' + p);
  // the matcher works on the NFC, lower-cased path — a decomposed name is the same name
  assert.equal(isDeniedPath('a/cred' + 'entials/x'), true);
  assert.equal(isDeniedPath('a/' + 'E' + U(0x301) + '.key'), true);
});

test('the pack scan uses it: a denied file is listed by path (never read for secrets, never echoed), the rest is scanned', () => {
  const secret = 'AWS_SECRET_ACCESS_KEY=' + 'abc' + 'DEF123456xyz';
  const files = new Map([['SOUL.md', 'I am an AI agent.\n'], ['memory/secrets/old.md', 'x\n'], ['keys/Ref.Key.bak', 'y\n'], ['a/Credentials/t.txt', 'z\n'], ['memory/hot/env.txt', secret + '\n']]);
  const r = scanPack(files);
  assert.deepEqual(r.denied, ['memory/secrets/old.md', 'keys/Ref.Key.bak', 'a/Credentials/t.txt']);
  assert.deepEqual(r.findings, [{ path: 'memory/hot/env.txt', rule: 'env-secret-assignment', line: 1 }]);
  assert.ok(!JSON.stringify(r).includes('abcDEF'), 'never the text');
});

test('the list IS capsule-core\'s: the same patterns in the same order (a pattern added or removed there goes red here until the kit follows)', { skip: !haveCore }, () => {
  assert.deepEqual([...DENY_PATTERNS], [...core.BUILTIN_DENY]);
});

test('differential: isDeniedPath agrees with capsule-core\'s isBuiltinDenied on the corpus above, on case and Unicode-fold variants of every name, and on 6 000 seeded random paths', { skip: !haveCore }, () => {
  const agree = (p) => assert.equal(isDeniedPath(p), core.isBuiltinDenied(p), JSON.stringify(p));
  for (const p of [...DENIED, ...ALLOWED]) agree(p);
  const names = ['.env', '.ENV', '.Env.local', '.envrc', '.env.d', 'credentials', 'Credentials.json', 'CREDENTIALS', 'credentials-old', 'secrets', 'Secrets', 'SECRETS', 'secret', 'my-secrets', 'secrets.md', 'vault', 'Vault', 'vault.md',
    '.git', '.Git', '.gitignore', '.ssh', '.SSH', 'node_modules', 'Node_Modules', 'node-modules', 'ref.key', 'REF.KEY', 'ref.key.bak', 'a.key.b', '.key.', 'x.pem', 'X.PEM', 'x.pem.bak', 'x.pemx', 'id_rsa', 'id_rsa.pub', 'ID_RSA', 'id_rs',
    '.netrc', '.NETRC', 'netrc', 'x.sqlite-wal', 'x.SQLITE-WAL', 'x.sqlite', 'owner.keystore', 'owner.KeyStore', 'owner.keystore.bak', 'memory', 'notes.md', 'core', 'SOUL.md', 'fork.json', 'a', 'b.txt', '', '.',
    U(0x130), 'i' + U(0x307), 'owner.' + U(0x212a) + 'ey', 'REF.' + U(0x212a) + 'EY', 'e' + U(0x301) + '.key', U(0xe9) + '.key', U(0xdf) + 'secrets', U(0x1c5) + '.pem', 'secret' + U(0x17f), U(0x17f) + 'ecrets'];
  for (const n of names) { agree(n); agree('a/' + n); agree(n + '/b'); agree('a/' + n + '/b/c'); agree(n + '/' + n); }
  let seed = 424242;
  const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
  for (let i = 0; i < 6000; i++) {
    const depth = 1 + Math.floor(rnd() * 5);
    agree(Array.from({ length: depth }, () => names[Math.floor(rnd() * names.length)]).join('/'));
  }
});

test('red on the pre-hardening matcher: the cases the old list let through are in the table above (directory forms, suffix forms, folded case)', () => {
  const oldDenied = (path) => {   // the matcher the kit carried before the hardening wave, verbatim
    const segs = String(path).split('/');
    const base = segs[segs.length - 1].toLowerCase();
    if (segs.some((s) => ['.git', '.ssh', 'node_modules', 'vault'].includes(s.toLowerCase()))) return true;
    if (/^\.env/.test(base) || base === '.netrc') return true;
    if (/\.(?:pem|key|keystore|sqlite-wal)$/.test(base)) return true;
    if (/^id_rsa/.test(base) || /^credentials/.test(base)) return true;
    return false;
  };
  const gaps = DENIED.filter((p) => !oldDenied(p));
  assert.ok(gaps.length >= 12, 'the old matcher missed ' + gaps.length + ' of the paths: ' + gaps.slice(0, 5).join(' '));
  for (const p of ['memory/secrets/x.md', 'a/Credentials/token.txt', 'keys/ref.key.bak', 'a/.env.d/settings.json', 'cert.pem.bak']) assert.ok(!oldDenied(p) && isDeniedPath(p), p);
});
