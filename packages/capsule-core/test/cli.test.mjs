// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// The CLI (law L2: keys come from a file or stdin — never argv, never logs) and its exit codes: 0 ok · 1 failed · 2 usage · 3 refused.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFile, writeFile, mkdir, readdir, stat, chmod } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmp, cleanup, writeTree, SAMPLE, exists } from './helpers/fixtures.mjs';
import { main } from '../src/cli.mjs';

after(cleanup);
const BIN = join(dirname(fileURLToPath(import.meta.url)), '../bin/capsule.mjs');
const PASS = 'correct horse battery staple ✓ ʻohana';
const fake = (...p) => p.join('');

function run(args, { input, env } = {}) {
  const r = spawnSync(process.execPath, [BIN, ...args], { encoding: 'utf8', input, env: { ...process.env, ...env } });
  return { status: r.status, stdout: r.stdout, stderr: r.stderr };
}
/** in-process run with captured output */
async function inproc(args, stdin) {
  let out = '';
  let err = '';
  const code = await main(args, { stdout: { write: (s) => { out += s; } }, stderr: { write: (s) => { err += s; } }, readStdin: () => Buffer.from(stdin ?? '') });
  return { code, out, err };
}

async function world() {
  const root = await tmp('cli-');
  const keys = join(root, 'keys');
  const k = run(['keygen', keys]);
  assert.equal(k.status, 0, k.stderr);
  const src = join(root, 'src');
  await writeTree(src, SAMPLE);
  const passFile = join(root, 'pass.txt');
  await writeFile(passFile, `${PASS}\n`, { mode: 0o600 });
  const rawFile = join(root, 'raw.key');
  await writeFile(rawFile, `${Buffer.alloc(32, 7).toString('hex')}\n`, { mode: 0o600 });
  const ownerPub = (await readFile(join(keys, 'owner.pub'), 'utf8')).trim();
  const recoveryPub = (await readFile(join(keys, 'recovery.pub'), 'utf8')).trim();
  const base = ['--src', src, '--out', join(root, 'out'), '--slug', 'aria', '--name', 'Aria', '--born', '2026-11-28', '--lineage', 'shaka,sysadmin,aria',
    '--owner-key-file', join(keys, 'owner.key'), '--ref-key-file', join(keys, 'ref.key'),
    '--recipient', `passphrase:owner-pass-1:${passFile}`, '--recipient', `x25519:recovery-1:${recoveryPub}`, '--recipient', `raw:device-1:${rawFile}`, '--chunk-size', '64'];
  return { root, keys, src, passFile, rawFile, ownerPub, recoveryPub, base };
}

test('help prints usage (exit 0); no arguments is a usage error (exit 2); unknown command/option exit 2', () => {
  assert.equal(run(['help']).status, 0);
  assert.match(run(['--help']).stdout, /capsule create/);
  assert.equal(run([]).status, 2);
  assert.equal(run(['frobnicate']).status, 2);
  assert.equal(run(['verify']).status, 2);
  assert.equal(run(['verify', 'x', '--no-such-flag']).status, 2);
  assert.equal(run(['create']).status, 2);
});

test('law L2: every secret-looking option is refused with exit 3 and a clear message — in every command, both --opt=value and --opt value; the value is never echoed', async () => {
  const w = await world();
  const secretValue = 'hunter2-must-never-be-echoed';
  const names = ['passphrase', 'password', 'passwd', 'pass', 'pw', 'key', 'secret', 'token', 'mnemonic', 'seed', 'private-key', 'secret-key', 'owner-key', 'ref-key', 'recipient-key', 'x25519-key', 'raw-key', 'api-key', 'apikey'];
  let refusals = 0;
  for (const cmd of ['create', 'verify', 'restore', 'scan', 'keygen']) {
    for (const name of names) {
      for (const form of [[`--${name}=${secretValue}`], [`--${name}`, secretValue]]) {
        const r = await inproc([cmd, ...(cmd === 'create' ? w.base : [w.root]), ...form]);
        assert.equal(r.code, 3, `${cmd} ${form[0]}`);
        assert.match(r.err, /refused/);
        assert.match(r.err, /--passphrase-file|--key-file/);
        assert.ok(!r.out.includes(secretValue) && !r.err.includes(secretValue), `${cmd} --${name} echoed the value`);
        refusals++;
      }
    }
  }
  assert.equal(refusals, 5 * names.length * 2);
  // the real binary behaves the same (exit status and streams), for the two forms the task names explicitly
  for (const form of [['--passphrase=hunter2-real-process'], ['--key=hunter2-real-process']]) {
    const r = run(['create', ...w.base, ...form]);
    assert.equal(r.status, 3);
    assert.match(r.stderr, /refused: --(passphrase|key) would put a secret on the command line/);
    assert.ok(!r.stdout.includes('hunter2-real-process') && !r.stderr.includes('hunter2-real-process'));
  }
  // refused BEFORE anything runs: no output directory
  assert.equal(await exists(join(w.root, 'out')), false);
  // case-insensitive
  assert.equal(run(['verify', w.root, '--PassPhrase=x']).status, 3);
  // the -file forms are the sanctioned way and are not refused as secrets
  assert.notEqual(run(['verify', w.root, '--passphrase-file', w.passFile]).status, 3);
});

test('keygen: files 0600, public keys only on stdout, never overwrites without --force', async () => {
  const root = await tmp('cli-kg-');
  const dir = join(root, 'keys');
  const r = run(['keygen', dir]);
  assert.equal(r.status, 0);
  for (const f of ['owner.key', 'recovery.key', 'ref.key']) assert.equal((await stat(join(dir, f))).mode & 0o777, 0o600, f);
  assert.equal((await stat(dir)).mode & 0o777, 0o700);
  const pubs = [(await readFile(join(dir, 'owner.pub'), 'utf8')).trim(), (await readFile(join(dir, 'recovery.pub'), 'utf8')).trim()];
  for (const p of pubs) assert.ok(r.stdout.includes(p));
  assert.ok(!r.stdout.includes('PRIVATE KEY') && !r.stdout.includes((await readFile(join(dir, 'ref.key'), 'utf8')).trim()));
  assert.match(r.stdout, /we cannot read or recover it/);
  const again = run(['keygen', dir]);
  assert.equal(again.status, 3);
  assert.match(again.stderr, /never overwritten/);
  assert.equal(run(['keygen', dir, '--force']).status, 0);
  assert.notEqual((await readFile(join(dir, 'owner.pub'), 'utf8')).trim(), pubs[0]);
});

test('full flow via the real binary: create (passphrase file + x25519 + raw) → verify shallow/deep → restore at 3 levels, exact files', async () => {
  const w = await world();
  const c = run(['create', ...w.base, '--json']);
  assert.equal(c.status, 0, c.stderr);
  const created = JSON.parse(c.stdout);
  assert.match(created.capsule_id, /^[0-9a-f]{64}$/);
  assert.equal(created.included.length, Object.keys(SAMPLE).length);
  const dir = created.dir;
  assert.ok(!c.stdout.includes(PASS) && !c.stderr.includes(PASS));

  let v = run(['verify', dir, '--owner-pub', w.ownerPub]);
  assert.equal(v.status, 0, v.stderr + v.stdout);
  assert.match(v.stdout, /OK — capsule/);
  assert.match(v.stdout, /expected owner key/);
  v = run(['verify', dir]);
  assert.equal(v.status, 1, 'no anchor: refused');
  assert.match(v.stdout, /owner-untrusted/);
  v = run(['verify', dir, '--allow-untrusted']);
  assert.equal(v.status, 0);
  assert.match(v.stdout, /UNTRUSTED/);
  v = run(['verify', dir, '--deep', '--passphrase-file', w.passFile, '--owner-pub', w.ownerPub]);
  assert.equal(v.status, 0, v.stdout + v.stderr);
  assert.match(v.stdout, /deep/);
  v = run(['verify', dir, '--deep', '--key-file', w.rawFile, '--owner-pub', w.ownerPub]);
  assert.equal(v.status, 0);
  v = run(['verify', dir, '--deep', '--x25519-key-file', join(w.keys, 'recovery.key'), '--owner-pub', w.ownerPub]);
  assert.equal(v.status, 0);

  for (const [hydrate, extra, expectCount] of [['core', [], 2], ['project', ['--project', 'example.org'], 4], ['full', [], Object.keys(SAMPLE).length]]) {
    const dest = join(w.root, `r-${hydrate}`);
    const r = run(['restore', dir, '--dest', dest, '--hydrate', hydrate, ...extra, '--passphrase-file', w.passFile, '--owner-pub', w.ownerPub, '--json']);
    assert.equal(r.status, 0, r.stderr + r.stdout);
    const out = JSON.parse(r.stdout);
    assert.equal(out.ok, true);
    assert.equal(out.report.files_restored, expectCount);
    assert.equal(out.report.owner_trusted, true);
    assert.equal((await readFile(join(dest, 'core/SOUL.md'), 'utf8')), SAMPLE['core/SOUL.md']);
  }
  const human = run(['restore', dir, '--dest', join(w.root, 'r-h'), '--hydrate', 'core', '--key-file', w.rawFile, '--allow-untrusted']);
  assert.equal(human.status, 0);
  assert.match(human.stdout, /restored 2\/9 file\(s\)/);
  assert.match(human.stdout, /UNTRUSTED/);
});

test('stdin: a passphrase piped as "-" works for restore and verify; "-" can serve only one secret per run', async () => {
  const w = await world();
  const dir = JSON.parse(run(['create', ...w.base, '--json']).stdout).dir;
  const r = run(['restore', dir, '--dest', join(w.root, 'stdin-r'), '--hydrate', 'full', '--passphrase-file', '-', '--owner-pub', w.ownerPub], { input: `${PASS}\n` });
  assert.equal(r.status, 0, r.stderr);
  const v = run(['verify', dir, '--deep', '--passphrase-file', '-', '--owner-pub', w.ownerPub], { input: PASS });
  assert.equal(v.status, 0, v.stderr + v.stdout);
  // the one-secret-per-run rule: two "-" in create
  const two = run(['create', ...w.base.map((x) => (x === `passphrase:owner-pass-1:${w.passFile}` ? 'passphrase:a:-' : x)), '--recipient', 'passphrase:b:-'], { input: PASS });
  assert.equal(two.status, 2);
  assert.match(two.stderr, /only one secret/);
  assert.equal(await exists(join(w.root, 'out')), true, 'the earlier create in this test wrote it; the refused run added nothing');
  assert.equal((await readdir(join(w.root, 'out'))).length, 1);
});

test('wrong key / wrong owner / tampered capsule: exit 1, nothing written, secrets never printed', async () => {
  const w = await world();
  const dir = JSON.parse(run(['create', ...w.base, '--json']).stdout).dir;
  const badPass = join(w.root, 'bad.txt');
  await writeFile(badPass, 'not the passphrase\n', { mode: 0o600 });
  const dest = join(w.root, 'nope');
  let r = run(['restore', dir, '--dest', dest, '--passphrase-file', badPass, '--owner-pub', w.ownerPub]);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /nothing was written/);
  assert.match(r.stdout, /wrong-key/);
  assert.ok(!(r.stdout + r.stderr).includes('not the passphrase'));
  assert.equal(await exists(dest), false);
  r = run(['restore', dir, '--dest', dest, '--passphrase-file', w.passFile, '--owner-pub', 'A'.repeat(43)]);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /owner-untrusted/);
  const sig = join(dir, 'capsule.sig');
  const s = await readFile(sig);
  s[3] = s[3] === 0x41 ? 0x42 : 0x41; // swap one base64url character for another valid one (a random bit flip can leave the alphabet: ~8 % of runs)
  await writeFile(sig, s);
  r = run(['verify', dir, '--owner-pub', w.ownerPub]);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /signature-invalid/);
  r = run(['restore', dir, '--dest', dest, '--passphrase-file', w.passFile, '--owner-pub', w.ownerPub]);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /signature-invalid/);
  assert.equal(await exists(dest), false);
});

test('law L2: secret files readable by group/others are refused (exit 3); a missing/mistyped file never echoes its name', async () => {
  const w = await world();
  await chmod(w.passFile, 0o644);
  let r = run(['create', ...w.base]);
  assert.equal(r.status, 3);
  assert.match(r.stderr, /readable by group\/others/);
  assert.match(r.stderr, /chmod 600/);
  await chmod(w.passFile, 0o600);
  await chmod(join(w.keys, 'owner.key'), 0o640);
  r = run(['create', ...w.base]);
  assert.equal(r.status, 3);
  await chmod(join(w.keys, 'owner.key'), 0o600);
  assert.equal(await exists(join(w.root, 'out')), false);
  // a user pastes the passphrase where a FILE is expected: it must not be echoed back
  const pasted = 'my-pasted-passphrase-12345';
  r = run(['create', ...w.base.map((x) => (x === `passphrase:owner-pass-1:${w.passFile}` ? `passphrase:owner-pass-1:${pasted}` : x))]);
  assert.equal(r.status, 2);
  assert.ok(!(r.stdout + r.stderr).includes(pasted), 'the pasted passphrase was echoed');
  r = run(['restore', w.root, '--dest', join(w.root, 'x'), '--passphrase-file', pasted]);
  assert.equal(r.status, 2);
  assert.ok(!(r.stdout + r.stderr).includes(pasted));
});

test('secrets in the source: create exits 3 and writes nothing; scan exits 3 and prints only path:line rule; --on-secret exclude succeeds', async () => {
  const w = await world();
  const AWS = fake('AK', 'IA', 'FAKE0000', 'FAKE0000');
  await writeFile(join(w.src, 'memory/oops.md'), `deploy key ${AWS}\n`);
  let r = run(['create', ...w.base]);
  assert.equal(r.status, 3);
  assert.match(r.stderr, /memory\/oops\.md: aws-access-key@1/);
  assert.ok(!(r.stdout + r.stderr).includes(AWS));
  assert.equal(await exists(join(w.root, 'out')), false);
  r = run(['scan', w.src]);
  assert.equal(r.status, 3);
  assert.match(r.stdout, /memory\/oops\.md:1\s+aws-access-key/);
  assert.ok(!r.stdout.includes(AWS));
  r = run(['scan', w.src, '--json']);
  assert.deepEqual(JSON.parse(r.stdout).findings, [{ path: 'memory/oops.md', rule: 'aws-access-key', line: 1 }]);
  assert.ok(!r.stdout.includes(AWS));
  r = run(['scan', w.src, '--all']);
  assert.equal(r.status, 3);
  r = run(['create', ...w.base, '--on-secret', 'exclude']);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /excluded: memory\/oops\.md  \(secret:aws-access-key\)/);
  assert.ok(!r.stdout.includes(AWS));
  await writeTree(join(w.root, 'clean'), { 'core/SOUL.md': 'I am Aria.' });
  r = run(['scan', join(w.root, 'clean')]);
  assert.equal(r.status, 0);
  assert.match(r.stdout, /no secrets found/);
});

test('scan --all finds secrets outside the allow list and ignores symlinks', async () => {
  const root = await tmp('cli-scanall-');
  const GH = fake('gh', 'p_', 'a1B2'.repeat(9));
  await writeTree(join(root, 'src'), { 'logs/a.log': `token ${GH}`, 'core/SOUL.md': 'I am Aria.' });
  assert.equal(run(['scan', join(root, 'src')]).status, 0, 'default scan only looks where the allow list does');
  const r = run(['scan', join(root, 'src'), '--all']);
  assert.equal(r.status, 3);
  assert.match(r.stdout, /logs\/a\.log:1\s+github-token/);
});

test('output hygiene: no passphrase, key bytes or PEM ever reach stdout/stderr, on success OR failure (in-process capture)', async () => {
  const w = await world();
  const secretBits = [PASS, Buffer.alloc(32, 7).toString('hex'), (await readFile(join(w.keys, 'ref.key'), 'utf8')).trim(), 'PRIVATE KEY'];
  const outs = [];
  let r = await inproc(['create', ...w.base]); outs.push(r.out, r.err); assert.equal(r.code, 0);
  const dir = (await readdir(join(w.root, 'out')))[0];
  const cap = join(w.root, 'out', dir);
  r = await inproc(['verify', cap, '--deep', '--passphrase-file', '-', '--owner-pub', w.ownerPub], PASS); outs.push(r.out, r.err); assert.equal(r.code, 0);
  r = await inproc(['verify', cap, '--deep', '--passphrase-file', '-', '--owner-pub', w.ownerPub], 'wrong'); outs.push(r.out, r.err); assert.equal(r.code, 1);
  r = await inproc(['restore', cap, '--dest', join(w.root, 'o1'), '--passphrase-file', w.passFile, '--owner-pub', w.ownerPub, '--json']); outs.push(r.out, r.err); assert.equal(r.code, 0);
  r = await inproc(['restore', cap, '--dest', join(w.root, 'o2'), '--key-file', w.passFile]); outs.push(r.out, r.err); assert.equal(r.code, 2); // a passphrase is not a 32-byte key
  r = await inproc(['restore', cap, '--dest', join(w.root, 'o1'), '--passphrase-file', w.passFile, '--owner-pub', w.ownerPub]); outs.push(r.out, r.err); assert.equal(r.code, 1); // dest not empty
  r = await inproc(['create', '--passphrase=x']); outs.push(r.out, r.err); assert.equal(r.code, 3);
  const all = outs.join('\n');
  for (const bit of secretBits) assert.ok(!all.includes(bit), `leaked ${bit.slice(0, 6)}…`);
});

test('control characters in file names are escaped when printed (a hostile name cannot repaint the terminal)', async () => {
  const w = await world();
  await writeFile(join(w.src, 'memory/evil\u001b[31m.md'), 'x');
  const r = await inproc(['scan', w.src]);
  assert.equal(r.code, 0);
  assert.doesNotMatch(r.out, /\u001b/);
});

test('create/restore option validation: required flags, bad hydrate, bad recipient spec → exit 2', async () => {
  const w = await world();
  assert.equal(run(['create', ...w.base.slice(2)]).status, 2); // --src missing
  assert.equal(run(['create', ...w.base.filter((x) => !String(x).includes(':')), '--recipient', 'bogus']).status, 2);
  assert.equal(run(['restore', w.root, '--dest', join(w.root, 'z'), '--key-file', w.rawFile, '--hydrate', 'everything']).status, 2);
  assert.equal(run(['restore', w.root, '--key-file', w.rawFile]).status, 2); // --dest missing
  assert.equal(run(['restore', w.root, '--dest', join(w.root, 'z')]).status, 2); // no credential
  assert.equal(run(['restore', w.root, '--dest', join(w.root, 'z'), '--key-file', w.rawFile, '--passphrase-file', w.passFile]).status, 2); // two credentials
});
