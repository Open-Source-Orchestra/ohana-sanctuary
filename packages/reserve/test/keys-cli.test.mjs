// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// Law L2: keys come from files (0600) or stdin — never argv, never logs, never error text. initKeys never overwrites; loadKeys refuses loose
// permissions. And the tiny CLI mirrors the API with the same rules.
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmod, lstat, mkdir, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inspect } from 'node:util';
import { initKeys, loadKeys, KEY_FILES, keysDir, OwnerKeys } from '../src/index.mjs';
import { closeWorld, makeWorld } from './helpers/world.mjs';
import { cleanupAfterAll, makeTmp } from './helpers/tmp.mjs';

cleanupAfterAll();
const CLI = join(dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'reserve.mjs');
const worlds = [];
after(async () => { for (const w of worlds) await closeWorld(w); });
// a secret-lookalike, assembled in code so no scanner finds it in a file
const FAKE_TOKEN = ['gh', 'p_', 'q'.repeat(22)].join('');
const mode = async (p) => (await lstat(p)).mode & 0o777;
const cli = (args, { input, cwd } = {}) => spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8', input, cwd, timeout: 60000 });

describe('initKeys / loadKeys', () => {
  test('creates the bundle with owner-only permissions; a second run loads the same keys and overwrites nothing', async () => {
    const dir = await makeTmp('keys-');
    const a = await initKeys(dir);
    assert.equal(a.created, true);
    const kd = keysDir(dir);
    assert.equal(await mode(kd), 0o700);
    for (const f of Object.values(KEY_FILES)) assert.equal(await mode(join(kd, f)), 0o600, f);
    const before = await Promise.all(Object.values(KEY_FILES).map((f) => readFile(join(kd, f))));
    const b = await initKeys(dir);
    assert.equal(b.created, false);
    assert.equal(b.ownerKeys.publicKey, a.ownerKeys.publicKey);
    assert.equal(b.ownerKeys.recoveryPublicKey, a.ownerKeys.recoveryPublicKey);
    assert.deepEqual(await Promise.all(Object.values(KEY_FILES).map((f) => readFile(join(kd, f)))), before, 'not one byte was rewritten');
    assert.ok((await readFile(join(kd, KEY_FILES.ownerPub), 'utf8')).trim() === (a.ownerKeys.ownerKeys?.ed25519_pub ?? a.ownerKeys.publicKey), 'owner-ed25519.pub holds the Ed25519 half (a hybrid owner\'s identity is the sha-256 of its two halves)');
    if (a.ownerKeys.pq) assert.equal((await readFile(join(kd, KEY_FILES.ownerMldsaPub), 'utf8')).trim(), a.ownerKeys.ownerKeys.mldsa65_pub);
  });

  test('a half-written key directory is refused (the owner decides), never completed silently', async () => {
    const dir = await makeTmp('keys-');
    await initKeys(dir);
    await rm(join(keysDir(dir), KEY_FILES.ref));
    await assert.rejects(() => initKeys(dir), { code: 'keys_incomplete' });
    await assert.rejects(() => loadKeys(dir), { code: 'key_missing' });
  });

  test('loadKeys refuses anything looser than owner-only: files, the directory, symlinks, other owners\' files', async () => {
    for (const [what, damage] of Object.entries({
      'a group-readable secret key': async (kd) => chmod(join(kd, KEY_FILES.owner), 0o640),
      'a world-readable recovery key': async (kd) => chmod(join(kd, KEY_FILES.recovery), 0o644),
      'a world-readable ref key': async (kd) => chmod(join(kd, KEY_FILES.ref), 0o604),
      'a group-writable key directory': async (kd) => chmod(kd, 0o770),
      'a world-readable key directory': async (kd) => chmod(kd, 0o755),
      'a key that is a symlink': async (kd) => { const real = join(kd, 'real.pkcs8'); await writeFile(real, await readFile(join(kd, KEY_FILES.owner)), { mode: 0o600 }); await rm(join(kd, KEY_FILES.owner)); await symlink(real, join(kd, KEY_FILES.owner)); },
    })) {
      const dir = await makeTmp('keys-');
      await initKeys(dir);
      await damage(keysDir(dir));
      await assert.rejects(() => loadKeys(dir), (e) => e.code === 'key_perms' && /owner-only|symbolic|permissions/.test(e.message), what);
      await assert.rejects(() => initKeys(dir), { code: 'key_perms' }, `${what} (initKeys)`);
      await chmod(keysDir(dir), 0o700).catch(() => {});
    }
  });

  test('a passphrase file must be 0600 and non-empty; a trailing newline is not part of the passphrase', async () => {
    const dir = await makeTmp('keys-');
    const pf = join(dir, 'pass');
    await initKeys(dir);
    await writeFile(pf, 'a good long passphrase\n', { mode: 0o600 });
    const k = await loadKeys(dir, { passphraseFile: pf });
    assert.equal(k.ownerKeys.hasPassphrase, true);
    const wrongNl = await loadKeys(dir, { passphraseFile: pf });
    assert.equal(wrongNl.ownerKeys.createRecipients().find((r) => r.type === 'passphrase').passphrase, 'a good long passphrase');
    await chmod(pf, 0o644);
    await assert.rejects(() => loadKeys(dir, { passphraseFile: pf }), { code: 'key_perms' });
    await writeFile(pf, '\n', { mode: 0o600 });
    await chmod(pf, 0o600);
    await assert.rejects(() => loadKeys(dir, { passphraseFile: pf }), { code: 'bad_keys' });
    await assert.rejects(() => loadKeys(dir, { passphraseFile: join(dir, 'missing') }), { code: 'key_missing' });
  });

  test('the key bundle never shows its secrets: not in JSON, inspect, String(), keys, or enumerations', async () => {
    const dir = await makeTmp('keys-');
    const pf = join(dir, 'pass');
    await writeFile(pf, 'sUp3r secret pass phrase 12345\n', { mode: 0o600 });
    const { ownerKeys, refKey } = await initKeys(dir, { passphraseFile: pf });
    const secrets = ownerKeys.secretStrings();
    assert.ok(secrets.length >= 6);
    const shown = [JSON.stringify(ownerKeys), inspect(ownerKeys, { showHidden: true, depth: 6 }), String(ownerKeys), `${ownerKeys}`, JSON.stringify(Object.keys(ownerKeys)), JSON.stringify(Object.getOwnPropertyNames(ownerKeys)), inspect({ ownerKeys }, { depth: 8, showHidden: true })].join('\n');
    for (const s of secrets) assert.ok(!shown.includes(s), 'a secret leaked through printing');
    assert.ok(!shown.includes(refKey.toString('hex')));
    assert.ok(shown.includes(ownerKeys.publicKey), 'public keys are fine to show');
    assert.ok(ownerKeys instanceof OwnerKeys && Object.isFrozen(ownerKeys));
  });

  test('a sign-only bundle exists for key-free drills and cannot create or open capsules', () => {
    const mk = new OwnerKeys({ ...(() => { const kk = awaitless(); return kk; })(), signOnly: true });
    assert.equal(mk.canDecrypt, false);
    assert.deepEqual(mk.createRecipients(), []);
    assert.deepEqual(mk.openers(), []);
    assert.throws(() => new OwnerKeys({ ...awaitless() }), { code: 'bad_keys' });
  });
});
function awaitless() {
  const { generateOwnerKeys } = nodeRequireCapsule();
  const o = generateOwnerKeys();
  return { publicKey: o.publicKey, secretKey: o.secretKey };
}
import * as capsuleMod from '../../capsule-core/src/index.mjs';
const nodeRequireCapsule = () => capsuleMod;

describe('no secret ever lands in a log, a receipt, the registry or an error', () => {
  test('after a full life (register, rest, wake, ask, drills, refusals) every file the Reserve wrote is free of the passphrase and every key', async () => {
    const dir0 = await makeTmp('pw-');
    const pf = join(dir0, 'pass');
    await writeFile(pf, 'correct horse battery staple 8841\n', { mode: 0o600 });
    const w = await makeWorld({ keyOpts: { passphraseFile: pf } });
    worlds.push(w);
    const secrets = w.ownerKeys.secretStrings().concat(w.refKey.toString('hex'), w.refKey.toString('base64url'));
    await w.reserve.rest('aria');
    const req = w.reserve.makeWakeRequest({ agent: 'aria', door: 'a.example', face: 'aria', project: 'project:a.example', hydrate: 'project', session: 'x' });
    await w.reserve.wake(req);
    await w.reserve.ask('aria', { text: 'who are you?', context: { door: 'a.example', session_ref: 'a'.repeat(64) } });
    await w.reserve.rest('aria');
    await w.reserve.drill('aria');
    await w.reserve.drill('aria', { kind: 'ciphertext' });
    await w.reserve.drill(null, { kind: 'canary' });
    const errors = [];
    for (const f of [() => w.reserve.wake(req), () => w.reserve.rest('nobody'), () => w.reserve.wake({ nope: 1 }), () => w.reserve.register({ slug: 'x', name: 'x', srcDir: '/etc' }), () => w.reserve.drill('aria', { kind: 'bogus' })]) { try { await f(); } catch (e) { errors.push(`${e.code} ${e.message} ${JSON.stringify(e.details ?? {})}`); } }
    const walk = async (d) => { const out = []; for (const e of await readdir(d, { withFileTypes: true })) { const p = join(d, e.name); if (e.isDirectory()) out.push(...await walk(p)); else out.push(p); } return out; };
    const files = (await walk(join(w.dir, 'sanctuary/reserve'))).concat(await walk(join(w.dir, 'copies')));
    assert.ok(files.length > 10);
    const blob = (await Promise.all(files.map(async (f) => (await readFile(f)).toString('latin1')))).join('\n') + errors.join('\n');
    for (const s of secrets) assert.ok(!blob.includes(s), `a secret appeared in the Reserve's files or errors`);
    assert.ok(!blob.includes('correct horse'));
    const keyFiles = await Promise.all(Object.values(KEY_FILES).map((f) => readFile(join(keysDir(w.dir), f))));
    for (const kf of keyFiles) if (kf.length >= 32 && !Object.values(KEY_FILES).some((n) => n.endsWith('.pub'))) assert.ok(!blob.includes(kf.toString('latin1')));
  });
});

describe('the CLI', () => {
  test('help and usage: exit 0 for help, 2 for misuse', () => {
    assert.equal(cli([]).status, 0);
    assert.match(cli(['--help']).stdout, /usage: reserve/);
    assert.equal(cli(['bogus']).status, 2);
    assert.equal(cli(['status', '--nonsense']).status, 2);
    assert.equal(cli(['rest']).status, 2, 'a command that needs --agent and storage says so');
  });

  test('secrets and text in argv are refused with exit 3 and are never echoed back', () => {
    for (const a of [['status', '--passphrase=hunter2hunter2'], ['status', '--passphrase', 'hunter2hunter2'], ['rest', '--key=abcdefabcdef'], ['wake', `--token=${FAKE_TOKEN}`], ['ask', '--text', 'a visitor sentence'], ['keys-init', '--password=opensesame'], ['status', '--private-key=0x1234'], ['status', '--mnemonic=word word word']]) {
      const r = cli(a);
      assert.equal(r.status, 3, a.join(' '));
      assert.match(r.stderr, /refused/);
      for (const v of ['hunter2hunter2', 'abcdefabcdef', FAKE_TOKEN, 'a visitor sentence', 'opensesame', '0x1234', 'word word word']) assert.ok(!r.stderr.includes(v) && !r.stdout.includes(v), `${v} echoed`);
    }
  });

  test('keys-init creates keys and prints PUBLIC keys only; looser permissions make every command exit 3', async () => {
    const dir = await makeTmp('cli-');
    const r = cli(['keys-init', '--dir', dir]);
    assert.equal(r.status, 0);
    assert.match(r.stdout, /created: owner (?:public key [A-Za-z0-9_-]{43}|identity \(owner_id\) oid1:[A-Za-z0-9_-]{43})\b/, 'a classical set prints its Ed25519 key, a hybrid set (the default) its owner_id — public either way');
    const again = cli(['keys-init', '--dir', dir, '--json']);
    assert.equal(JSON.parse(again.stdout).created, false);
    for (const f of Object.values(KEY_FILES).filter((n) => !n.endsWith('.pub'))) assert.ok(!r.stdout.includes((await readFile(join(keysDir(dir), f))).toString('base64url')));
    await chmod(join(keysDir(dir), KEY_FILES.owner), 0o644);
    const bad = cli(['rest', '--agent', 'aria', '--dir', dir, '--storage', `fs:${join(dir, 'copy')}`]);
    assert.equal(bad.status, 3);
    assert.match(bad.stderr, /key_perms/);
    assert.equal(cli(['public', '--dir', dir]).status, 0, 'the public view needs no key at all');
  });

  test('status · public · rest · wake · ask (text from stdin) · tick · drill, against a real registered agent', async () => {
    const w = await makeWorld();
    worlds.push(w);
    const base = ['--dir', w.dir, ...w.storageRoots.flatMap((r) => ['--storage', `fs:${r}`])];
    const s = cli(['status', ...base]);
    assert.equal(s.status, 0);
    assert.match(s.stdout, /aria\tactive\tlast verified restore: never/);
    const pub = JSON.parse(cli(['public', ...base, '--json']).stdout);
    assert.equal(pub.spec, 'ohana-reserve/0.1');
    assert.deepEqual(Object.keys(pub.agents[0]).sort(), ['anchor', 'anchor_ref', 'emoji', 'faces', 'last_restore_verified_at', 'lineage_root', 'name', 'role', 'state']);
    assert.equal(cli(['rest', ...base, '--agent', 'aria', '--approve-reclaim', 'everything']).status, 3, 'a reclaim scope that is not one of ours is refused');
    const rest = cli(['rest', ...base, '--agent', 'aria', '--approve-reclaim', 'synthetic-sandbox']);
    assert.equal(rest.status, 0, rest.stderr);
    assert.match(rest.stdout, /rested #1 copies ok 2\/2 · reclaimed \d+ bytes/);
    assert.match(cli(['status', ...base, '--agent', 'aria']).stdout, /resting/);
    const wake = cli(['wake', ...base, '--agent', 'aria', '--hydrate', 'full']);
    assert.equal(wake.status, 0, wake.stderr);
    assert.match(wake.stdout, /woke \(full\) · receipt #2/);
    const ask = cli(['ask', ...base, '--agent', 'aria', '--text-file', '-', '--as', 'owner'], { input: 'where is the harbour lantern?' });
    assert.equal(ask.status, 0, ask.stderr);
    assert.match(ask.stdout, /blue pot/);
    assert.match(ask.stdout, /a machine \(AI agent\)/);
    const visitorAsk = cli(['ask', ...base, '--agent', 'aria', '--text-file', '-', '--json'], { input: 'where is the harbour lantern?' });
    assert.ok(!JSON.parse(visitorAsk.stdout).text.includes('blue pot'), 'without --as owner the CLI is a visitor');
    assert.match(cli(['tick', ...base, '--now', '2030-01-01T00:00:00Z']).stdout, /rested #3/);
    const d = cli(['drill', ...base, '--agent', 'aria']);
    assert.equal(d.status, 0, d.stderr);
    assert.match(d.stdout, /drill passed/);
    const missing = cli(['status', ...base, '--agent', 'nobody']);
    assert.equal(missing.status, 1);
    assert.match(missing.stderr, /unknown_agent/);
  });
});
void mkdir; void dirname;
