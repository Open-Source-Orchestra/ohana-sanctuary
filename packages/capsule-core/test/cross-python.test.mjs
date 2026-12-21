// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// Cross-implementation proof, Node side (spec §11 item 2): capsules made here restore in the independent Python implementation
// (packages/capsule-py), and capsules made there verify and restore here — all three wrap types × core / project / full — driven
// through the real command line of the Python package. The Python side has the mirror image in packages/capsule-py/tests/.
// Skipped (loudly) when python3 or its `cryptography` package is missing.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as cc from '../src/index.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const OHCAP = join(here, '../../capsule-py/bin/ohcap');
const PY = process.env.PYTHON || 'python3';
const BASE = process.env.OHANA_TMP || (existsSync('/workspace/tmp') ? '/workspace/tmp' : tmpdir());

const probe = spawnSync(PY, ['-I', '-c', 'import cryptography, sys; sys.exit(0 if sys.version_info >= (3, 10) else 1)'], { encoding: 'utf8' });
const SKIP = probe.status !== 0 || !existsSync(OHCAP) ? 'python3 (>= 3.10) with the `cryptography` package and packages/capsule-py are required' : false;

const MKFIFO = spawnSync('mkfifo', ['--version'], { stdio: 'ignore' }).error === undefined; // a platform without mkfifo has no FIFO cases
const made = [];
const tmp = () => { const d = mkdtempSync(join(BASE, 'cross-python-')); made.push(d); return d; };
after(() => { for (const d of made) rmSync(d, { recursive: true, force: true }); });

const py = (args, input) => spawnSync(PY, ['-I', OHCAP, ...args.map(String)], { input, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
const secretFile = (path, data) => { writeFileSync(path, data, { mode: 0o600 }); chmodSync(path, 0o600); return path; };
const sha = (b) => createHash('sha256').update(b).digest('hex');

const PASSPHRASE = 'correct horse ʻohana päss ✓';
const FAKE_AWS = 'AKIA' + 'ABCDEFGHIJKLMNOP';
const AGENT = { slug: 'aria', name: 'Aria', born: '2026-11-28', lineage: ['shaka', 'sysadmin', 'aria'] };
const CHUNK = 64;

/** A synthetic source tree: groups, an empty project, boundary sizes, unicode names, modes, files the capsule must leave out. */
function makeSource(root) {
  const files = {
    'core/SOUL.md': 'I am Aria, a machine. \u{1F33A}\n', 'core/fork.json': '{"lineage":["shaka","sysadmin","aria"]}', 'core/empty.txt': '', 'core/run.sh': '#!/bin/sh\necho aloha\n',
    'core/exact64.bin': Buffer.from([...Array(64).keys()]), 'core/plus65.bin': Buffer.from([...Array(65).keys()]),
    'memory/café.md': 'latte\n', 'memory/notes.md': 'remember: the garden gate opens at dawn\n'.repeat(9), 'memory/ﬀ.md': 'ligature', 'memory/\u{1F33A}.md': 'flower',
    'skills/haiku/SKILL.md': '# haiku\nfive seven five\n', 'project-packs/example.org/facts.md': 'example.org opens at nine.\n'.repeat(5),
    'project-packs/example.org/plus127.bin': Buffer.from([...Array(127).keys()]), 'project-packs/zero.org/placeholder.txt': '', 'project-packs/other.net/tasks.md': 'water the plants\n'.repeat(7),
    'memory/secret.md': `my key ${FAKE_AWS}\n`, '.env': 'FOO=bar\n', '.git/config': '[core]\n', 'scratch/log.txt': 'not on the allow list',
  };
  const modes = { 'core/run.sh': 0o755, 'core/SOUL.md': 0o600, 'memory/notes.md': 0o444 };
  for (const [rel, content] of Object.entries(files)) {
    const p = join(root, rel);
    mkdirSync(dirname(p), { recursive: true });
    writeFileSync(p, content);
    chmodSync(p, modes[rel] ?? 0o644);
  }
  return root;
}

/** What `full` restore must contain: every allowed, non-secret, non-denied file (restored mode = mode & 0o755 | 0o600). */
const fullExpected = (src) => Object.fromEntries(Object.entries(walk(src)).filter(([p]) => !['.env', 'memory/secret.md'].includes(p) && !p.startsWith('.git/') && !p.startsWith('scratch/'))
  .map(([p, v]) => [p, { sha: v.sha, mode: (v.mode & 0o755) | 0o600 }]));
const isCore = (p) => p.startsWith('core/');
const isExample = (p) => p.startsWith('project-packs/example.org/');

function walk(root) {
  const out = {};
  const rec = (d) => {
    for (const n of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, n.name);
      if (n.isDirectory()) rec(p);
      else if (n.isFile()) out[relative(root, p).normalize('NFC')] = { sha: sha(readFileSync(p)), mode: statSync(p).mode & 0o777 };
    }
  };
  rec(root);
  return out;
}
const withoutReport = (t) => { const c = { ...t }; delete c['restore-report.json']; return c; };
const normReport = (r) => { const c = JSON.parse(JSON.stringify(r)); delete c.started; delete c.finished; return c; };

const PROBES = [
  { id: 'identity', kind: 'file-contains', path: 'core/SOUL.md', needle: 'Aria' },
  { id: 'lineage-leaf', kind: 'json-path', path: 'core/fork.json', pointer: '/lineage/2', equals: 'aria' },
  { id: 'facts', kind: 'file-contains', path: 'project-packs/example.org/facts.md', needle: 'opens at nine' },
];

function kit() {
  const dir = tmp();
  const owner = cc.generateOwnerKeys();
  const recovery = cc.generateX25519();
  const refKey = randomBytes(32);
  const rawKey = randomBytes(32);
  const keys = join(dir, 'keys');
  mkdirSync(keys);
  const files = {
    pass: secretFile(join(keys, 'pass.txt'), PASSPHRASE + '\n'),
    raw: secretFile(join(keys, 'raw.key'), rawKey.toString('hex') + '\n'),
    x25519: secretFile(join(keys, 'recovery.key'), recovery.secretKey.export({ type: 'pkcs8', format: 'pem' })),
    owner: secretFile(join(keys, 'owner.key'), owner.secretKey.export({ type: 'pkcs8', format: 'pem' })),
    ref: secretFile(join(keys, 'ref.key'), refKey.toString('hex')),
  };
  const src = makeSource(join(dir, 'src'));
  return { dir, owner, recovery, refKey, rawKey, files, src };
}

const pyCred = (k) => ({ pass: ['--passphrase-file', k.files.pass], raw: ['--key-file', k.files.raw], x25519: ['--x25519-key-file', k.files.x25519] });
const nodeCred = (k) => ({ pass: { type: 'passphrase', passphrase: PASSPHRASE }, raw: { type: 'raw', key: k.rawKey }, x25519: { type: 'x25519', secretKey: k.recovery.secretKey } });
const levels = [['core', {}, isCore], ['project', { project: 'example.org' }, (p) => isCore(p) || isExample(p)], ['full', {}, () => true]];

test('Node-made capsule: Python verifies it (shallow + deep) and restores it — 3 wrap types × 3 hydration levels, byte for byte what Node restores', { skip: SKIP }, async () => {
  const k = kit();
  const made1 = await cc.createCapsule({
    srcDir: k.src, outDir: join(k.dir, 'node-out'), agent: AGENT, policy: { allow: cc.DEFAULT_ALLOW, deny: ['**/*.tmp'] }, onSecret: 'exclude', chunkSize: CHUNK, probes: PROBES,
    recipients: [{ type: 'passphrase', kid: 'pw', passphrase: PASSPHRASE }, { type: 'x25519', kid: 'rec', publicKey: k.recovery.publicKey }, { type: 'raw', kid: 'dev', key: k.rawKey }],
    ownerSecretKey: k.owner.secretKey, refKey: k.refKey,
  });
  const pub = k.owner.publicKey;
  const sv = py(['verify', made1.dir, '--owner-pub', pub, '--json']);
  assert.equal(sv.status, 0, sv.stdout + sv.stderr);
  assert.deepEqual(JSON.parse(sv.stdout), { ok: true, capsule_id: made1.capsuleId, trusted: true, deep: false, sig_alg: 'ed25519', legacy: false, errors: [] });
  const expectedFull = fullExpected(k.src);
  for (const [name, args] of Object.entries(pyCred(k))) {
    const dv = py(['verify', made1.dir, '--deep', ...args, '--ref-key-file', k.files.ref, '--owner-pub', pub, '--json']);
    assert.equal(dv.status, 0, `${name}: ${dv.stdout}${dv.stderr}`);
    assert.equal(JSON.parse(dv.stdout).deep, true);
    for (const [hydrate, extra, want] of levels) {
      const label = `${name}-${hydrate}`;
      const pyDest = join(k.dir, `py-${label}`), nodeDest = join(k.dir, `node-${label}`);
      const pr = py(['restore', made1.dir, '--dest', pyDest, '--hydrate', hydrate, ...(extra.project ? ['--project', extra.project] : []), ...args, '--owner-pub', pub, '--json']);
      assert.equal(pr.status, 0, `${label}: ${pr.stdout}${pr.stderr}`);
      const nr = await cc.restoreCapsule({ dir: made1.dir, destDir: nodeDest, hydrate, ...extra, recipient: nodeCred(k)[name], expectedOwnerPub: pub });
      assert.ok(nr.ok, label);
      assert.deepEqual(withoutReport(walk(pyDest)), withoutReport(walk(nodeDest)), `${label}: Python restored exactly what Node restores (bytes and modes)`);
      assert.deepEqual(normReport(JSON.parse(pr.stdout).report), normReport(nr.report), `${label}: same report`);
      assert.deepEqual(withoutReport(walk(pyDest)), Object.fromEntries(Object.entries(expectedFull).filter(([p]) => want(p))), `${label}: the right files`);
    }
  }
});

test('Python-made capsule: Node verifies it (shallow + deep) and restores it — all nine combinations', { skip: SKIP }, async () => {
  const k = kit();
  const outDir = join(k.dir, 'py-out');
  secretFile(join(k.dir, 'probes.json'), JSON.stringify(PROBES));
  const mk = py(['create', '--src', k.src, '--out', outDir, '--slug', AGENT.slug, '--name', AGENT.name, '--born', AGENT.born, '--lineage', AGENT.lineage.join(','), '--owner-key-file', k.files.owner,
    '--ref-key-file', k.files.ref, '--recipient', `passphrase:pw:${k.files.pass}`, '--recipient', `x25519:rec:${k.recovery.publicKey}`, '--recipient', `raw:dev:${k.files.raw}`,
    '--chunk-size', CHUNK, '--on-secret', 'exclude', '--deny', '**/*.tmp', '--probes-file', join(k.dir, 'probes.json'), '--json']);
  assert.equal(mk.status, 0, mk.stdout + mk.stderr);
  const created = JSON.parse(mk.stdout);
  assert.ok(created.blocked.some((b) => b.path === 'memory/secret.md' && b.reason === 'secret:aws-access-key'));
  const dir = created.dir;
  const pub = k.owner.publicKey;
  const v = await cc.verifyCapsule({ dir, expectedOwnerPub: pub });
  assert.ok(v.ok && v.trusted, JSON.stringify(v.errors));
  const expectedFull = fullExpected(k.src);
  for (const [name, recipient] of Object.entries(nodeCred(k))) {
    const dv = await cc.verifyCapsule({ dir, deep: { recipient }, expectedOwnerPub: pub });
    assert.ok(dv.ok, `${name}: ${JSON.stringify(dv.errors)}`);
    for (const [hydrate, extra, want] of levels) {
      const label = `${name}-${hydrate}`;
      const nodeDest = join(k.dir, `n-${label}`), pyDest = join(k.dir, `p-${label}`);
      const nr = await cc.restoreCapsule({ dir, destDir: nodeDest, hydrate, ...extra, recipient, expectedOwnerPub: pub });
      assert.ok(nr.ok, `${label}: ${JSON.stringify(nr.report.failures)}`);
      const pr = py(['restore', dir, '--dest', pyDest, '--hydrate', hydrate, ...(extra.project ? ['--project', extra.project] : []), ...pyCred(k)[name], '--owner-pub', pub, '--json']);
      assert.equal(pr.status, 0, pr.stdout + pr.stderr);
      assert.deepEqual(withoutReport(walk(nodeDest)), withoutReport(walk(pyDest)), label);
      assert.deepEqual(normReport(nr.report), normReport(JSON.parse(pr.stdout).report), label);
      assert.deepEqual(withoutReport(walk(nodeDest)), Object.fromEntries(Object.entries(expectedFull).filter(([p]) => want(p))), label);
      assert.ok(nr.report.probes.every((p) => p.ok) || hydrate !== 'full', label);
    }
  }
});

test('selective restore of a Python-made capsule requests only the needed chunk files, each at most once (counting adapter)', { skip: SKIP }, async () => {
  const k = kit();
  const mk = py(['create', '--src', k.src, '--out', join(k.dir, 'o'), '--slug', 'aria', '--name', 'Aria', '--born', '2026-11-28', '--owner-key-file', k.files.owner, '--ref-key-file', k.files.ref,
    '--recipient', `raw:dev:${k.files.raw}`, '--chunk-size', CHUNK, '--on-secret', 'exclude', '--json']);
  assert.equal(mk.status, 0, mk.stderr);
  const dir = JSON.parse(mk.stdout).dir;
  const fs = cc.fsSource(dir);
  const calls = [];
  const source = async (name) => { calls.push(name); return fs(name); };
  const r = await cc.restoreCapsule({ source, destDir: join(k.dir, 'sel'), hydrate: 'core', recipient: { type: 'raw', key: k.rawKey }, expectedOwnerPub: k.owner.publicKey });
  assert.ok(r.ok);
  const coreChunks = calls.filter((c) => c.startsWith('chunks/'));
  assert.ok(coreChunks.length > 0 && coreChunks.length < readdirSync(join(dir, 'chunks')).length, 'some, not all');
  assert.equal(new Set(calls).size, calls.length, 'each object at most once');
  assert.deepEqual(calls.slice(0, 3), ['capsule.json', 'capsule.sig', 'manifest.enc']);
});

test('wrong keys and wrong owner fail the same way on both sides, leaving nothing', { skip: SKIP }, async () => {
  const k = kit();
  const mk = py(['create', '--src', k.src, '--out', join(k.dir, 'o'), '--slug', 'aria', '--name', 'Aria', '--born', '2026-11-28', '--owner-key-file', k.files.owner, '--ref-key-file', k.files.ref,
    '--recipient', `passphrase:pw:${k.files.pass}`, '--chunk-size', CHUNK, '--on-secret', 'exclude', '--json']);
  const dir = JSON.parse(mk.stdout).dir;
  const wrong = secretFile(join(k.dir, 'wrong.txt'), 'not the passphrase\n');
  const pr = py(['restore', dir, '--dest', join(k.dir, 'pw'), '--passphrase-file', wrong, '--owner-pub', k.owner.publicKey, '--json']);
  assert.equal(pr.status, 1);
  assert.equal(JSON.parse(pr.stdout).report.failures[0].class, 'wrong-key');
  const nr = await cc.restoreCapsule({ dir, destDir: join(k.dir, 'nw'), recipient: { type: 'passphrase', passphrase: 'not the passphrase' }, expectedOwnerPub: k.owner.publicKey });
  assert.equal(nr.report.failures[0].class, 'wrong-key');
  assert.ok(!existsSync(join(k.dir, 'pw')) && !existsSync(join(k.dir, 'nw')));
  const other = cc.generateOwnerKeys().publicKey;
  const po = py(['restore', dir, '--dest', join(k.dir, 'po'), '--passphrase-file', k.files.pass, '--owner-pub', other, '--json']);
  assert.equal(JSON.parse(po.stdout).report.failures[0].class, 'owner-untrusted');
  const no = await cc.restoreCapsule({ dir, destDir: join(k.dir, 'no'), recipient: { type: 'passphrase', passphrase: PASSPHRASE }, expectedOwnerPub: other });
  assert.equal(no.report.failures[0].class, 'owner-untrusted');
  assert.ok(!existsSync(join(k.dir, 'po')) && !existsSync(join(k.dir, 'no')));
});

test('the same tampering gets the same verdict from both verifiers and both restorers', { skip: SKIP }, async () => {
  const k = kit();
  const mk = py(['create', '--src', k.src, '--out', join(k.dir, 'o'), '--slug', 'aria', '--name', 'Aria', '--born', '2026-11-28', '--owner-key-file', k.files.owner, '--ref-key-file', k.files.ref,
    '--recipient', `raw:dev:${k.files.raw}`, '--chunk-size', CHUNK, '--on-secret', 'exclude', '--json']);
  const base = JSON.parse(mk.stdout).dir;
  const chunkNames = readdirSync(join(base, 'chunks')).sort();
  const flip = (file, i, mask = 1) => (root) => { const p = join(root, file); const b = readFileSync(p); b[i % b.length] ^= mask; writeFileSync(p, b); };
  const ops = {
    'header bit': flip('capsule.json', 40), 'signature bit': flip('capsule.sig', 3), 'manifest bit': flip('manifest.enc', 20), 'first chunk bit': flip(`chunks/${chunkNames[0]}`, 0),
    'last chunk bit': flip(`chunks/${chunkNames.at(-1)}`, 10), 'chunk deleted': (r) => rmSync(join(r, 'chunks', chunkNames[1])), 'manifest deleted': (r) => rmSync(join(r, 'manifest.enc')),
    'signature newline': (r) => writeFileSync(join(r, 'capsule.sig'), readFileSync(join(r, 'capsule.sig'), 'utf8') + '\n'), 'stray file': (r) => writeFileSync(join(r, 'notes.txt'), 'hello'),
    'chunks swapped': (r) => { const a = join(r, 'chunks', chunkNames[0]), b = join(r, 'chunks', chunkNames[1]); const da = readFileSync(a), db = readFileSync(b); writeFileSync(a, db); writeFileSync(b, da); },
    // SPEC-NOTES X-B3: a link, a directory or a FIFO in place of an object is `source-unreadable` + `unexpected-entry` in both verifiers (and never an exception, never a wait)
    ...Object.fromEntries(['capsule.json', 'capsule.sig', 'manifest.enc'].flatMap((f) => [
      [`${f} is a symlink`, (r) => { const real = `${r}-real-${f}`; renameSync(join(r, f), real); symlinkSync(real, join(r, f)); }],
      [`${f} is a directory`, (r) => { rmSync(join(r, f)); mkdirSync(join(r, f)); }],
      ...(MKFIFO ? [[`${f} is a FIFO`, (r) => { rmSync(join(r, f)); spawnSync('mkfifo', [join(r, f)]); }]] : []),
    ])),
  };
  const keyFile = k.files.raw;
  for (const [label, op] of Object.entries(ops)) {
    const copy = join(k.dir, `t-${label.replace(/\W+/g, '-')}`);
    spawnSync('cp', ['-r', base, copy]);
    op(copy);
    const nv = await cc.verifyCapsule({ dir: copy, expectedOwnerPub: k.owner.publicKey });
    const pv = JSON.parse(py(['verify', copy, '--owner-pub', k.owner.publicKey, '--json']).stdout);
    assert.deepEqual([...new Set(nv.errors.map((e) => e.class))].sort(), [...new Set(pv.errors.map((e) => e.class))].sort(), `${label}: verify`);
    const nr = await cc.restoreCapsule({ dir: copy, destDir: join(k.dir, `nd-${label.replace(/\W+/g, '-')}`), hydrate: 'full', recipient: { type: 'raw', key: k.rawKey }, expectedOwnerPub: k.owner.publicKey });
    const pr = JSON.parse(py(['restore', copy, '--dest', join(k.dir, `pd-${label.replace(/\W+/g, '-')}`), '--hydrate', 'full', '--key-file', keyFile, '--owner-pub', k.owner.publicKey, '--json']).stdout);
    assert.equal(nr.report.failures[0]?.class ?? null, pr.report.failures[0]?.class ?? null, `${label}: restore`);
    assert.equal(existsSync(join(k.dir, `nd-${label.replace(/\W+/g, '-')}`)), existsSync(join(k.dir, `pd-${label.replace(/\W+/g, '-')}`)), `${label}: destination`);
  }
});

test('the scan reads the same ways in both implementations: a BOM, a NUL pattern or UTF-16 around a secret is excluded by both creators, UTF-16 and BOM-led plain text is included by both', { skip: SKIP }, async () => {
  const k = kit();
  const frag = (...p) => p.join('');
  const aws = `aws key id: ${frag('AK', 'IA', 'FAKE0000', 'FAKE0000')}\n`;
  const gh = `token ${frag('gh', 'p_')}${'a1B2'.repeat(9)}\n`;
  const pem = `notes\n${frag('-----BEGIN ', 'RSA PRIVATE', ' KEY-----')}\n`;
  const env = `${frag('DB_', 'PASS=')}${frag('FAKE', '0000FAKE')}\n`;
  const u16 = (text, be = false, bom = false) => { const b = Buffer.from(text, 'utf16le'); if (be) b.swap16(); return bom ? Buffer.concat([Buffer.from(be ? [0xfe, 0xff] : [0xff, 0xfe]), b]) : b; };
  const plain = 'ordinary notes about the tea and the garden\n';
  const files = {
    'memory/ff-fe-then-ascii.txt': Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(aws)]), 'memory/fe-ff-then-ascii.txt': Buffer.concat([Buffer.from([0xfe, 0xff]), Buffer.from(gh)]),
    'memory/nul-pairs-then-ascii.txt': Buffer.concat([Buffer.from('a\0'.repeat(4200)), Buffer.from(`\n${pem}`)]), 'memory/utf16le-bom-env.txt': u16(env, false, true),
    'memory/utf16be-github.txt': u16(gh, true), 'memory/utf16le-pem.txt': u16(pem), 'memory/utf16-plain.txt': u16(plain, false, true), 'memory/utf16be-plain.txt': u16(plain, true),
    'memory/bom-then-plain.txt': Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(plain)]), 'memory/stray-nul.txt': Buffer.from(`${plain}\0${plain}`),
  };
  const src = join(k.dir, 'readings-src');
  mkdirSync(join(src, 'core'), { recursive: true });
  mkdirSync(join(src, 'memory'), { recursive: true });
  writeFileSync(join(src, 'core', 'SOUL.md'), 'I am Aria.\n');
  for (const [rel, bytes] of Object.entries(files)) writeFileSync(join(src, rel), bytes);
  const node = await cc.createCapsule({
    srcDir: src, outDir: join(k.dir, 'rd-node'), agent: AGENT, policy: { allow: cc.DEFAULT_ALLOW }, onSecret: 'exclude', chunkSize: CHUNK,
    recipients: [{ type: 'raw', kid: 'dev', key: k.rawKey }], ownerSecretKey: k.owner.secretKey, refKey: k.refKey,
  });
  const mk = py(['create', '--src', src, '--out', join(k.dir, 'rd-py'), '--slug', 'aria', '--name', 'Aria', '--born', '2026-11-28', '--owner-key-file', k.files.owner, '--ref-key-file', k.files.ref,
    '--recipient', `raw:dev:${k.files.raw}`, '--chunk-size', CHUNK, '--on-secret', 'exclude', '--json']);
  assert.equal(mk.status, 0, mk.stdout + mk.stderr);
  const reasons = (blocked) => Object.fromEntries(Object.entries(Object.groupBy(blocked, (b) => b.path)).map(([path, list]) => [path, list.map((b) => b.reason).sort()]));
  const nodeBlocked = reasons(node.report.blocked);
  const pyOut = JSON.parse(mk.stdout);
  const pyBlocked = reasons(pyOut.blocked);
  assert.deepEqual(pyBlocked, nodeBlocked, 'the same files are excluded for the same reasons');
  assert.deepEqual(Object.keys(nodeBlocked).sort(), ['memory/fe-ff-then-ascii.txt', 'memory/ff-fe-then-ascii.txt', 'memory/nul-pairs-then-ascii.txt', 'memory/utf16be-github.txt', 'memory/utf16le-bom-env.txt', 'memory/utf16le-pem.txt']);
  const inc = (r) => r.included.map((f) => f.path).sort();
  assert.deepEqual(inc(pyOut), inc(node.report));
  assert.ok(inc(node.report).includes('memory/utf16-plain.txt') && inc(node.report).includes('memory/bom-then-plain.txt') && inc(node.report).includes('memory/stray-nul.txt'));
});

test('secrets never reach Python\'s output or Node\'s: markers in a passphrase, a plaintext and a rejected secret appear nowhere', { skip: SKIP }, async () => {
  const k = kit();
  const marker = 'zq-cross-marker-7c2e';
  writeFileSync(join(k.src, 'memory', 'diary.md'), `private thought ${marker}\n`);
  secretFile(join(k.dir, 'marker.pass'), `${marker}-passphrase\n`);
  const mk = py(['create', '--src', k.src, '--out', join(k.dir, 'o'), '--slug', 'aria', '--name', 'Aria', '--born', '2026-11-28', '--owner-key-file', k.files.owner, '--ref-key-file', k.files.ref,
    '--recipient', `passphrase:pw:${join(k.dir, 'marker.pass')}`, '--on-secret', 'exclude', '--json']);
  assert.equal(mk.status, 0, mk.stderr);
  const dir = JSON.parse(mk.stdout).dir;
  const outputs = [mk.stdout, mk.stderr];
  const bad = py(['restore', dir, '--dest', join(k.dir, 'b'), '--passphrase-file', k.files.pass, '--owner-pub', k.owner.publicKey, '--json']);
  outputs.push(bad.stdout, bad.stderr);
  for (const f of readdirSync(dir, { recursive: true })) {
    const p = join(dir, f);
    if (statSync(p).isFile()) assert.ok(!readFileSync(p).includes(marker), `plaintext marker found in ${f}`);
  }
  assert.ok(outputs.every((o) => !o.includes(marker) && !o.includes(FAKE_AWS)));
});

// Regression (found by the Python cross-check, task B): a path longer than the 2048-character cap that the manifest validator then
// applied to `blocked` entries made createCapsule refuse the WHOLE tree, because a too-long path is recorded in full as
// `unsafe-path:path-too-long`. One pathological file must exclude itself, never stop the backup.
test('regression: a 2 700-character path is excluded as unsafe-path:path-too-long and the rest of the tree is still capsuled — and restores in both implementations', async () => {
  const k = kit();
  let deep = join(k.src, 'memory');
  for (let i = 0; i < 45; i++) deep = join(deep, 'd'.repeat(60));
  mkdirSync(deep, { recursive: true });
  writeFileSync(join(deep, 'f.md'), 'x');
  const made1 = await cc.createCapsule({
    srcDir: k.src, outDir: join(k.dir, 'node-out'), agent: AGENT, policy: { allow: cc.DEFAULT_ALLOW, deny: ['**/*.tmp'] }, onSecret: 'exclude', chunkSize: CHUNK,
    recipients: [{ type: 'raw', kid: 'dev', key: k.rawKey }], ownerSecretKey: k.owner.secretKey, refKey: k.refKey,
  });
  const long = made1.report.blocked.find((b) => b.reason === 'unsafe-path:path-too-long');
  assert.ok(long && long.path.length > 2048, 'recorded in full, beyond the old cap');
  assert.ok(made1.report.included.length > 5, 'the rest of the tree is in the capsule');
  const nr = await cc.restoreCapsule({ dir: made1.dir, destDir: join(k.dir, 'nd'), hydrate: 'full', recipient: { type: 'raw', key: k.rawKey }, expectedOwnerPub: k.owner.publicKey });
  assert.ok(nr.ok, JSON.stringify(nr.report.failures));
  const pr = py(['restore', made1.dir, '--dest', join(k.dir, 'pd'), '--hydrate', 'full', '--key-file', k.files.raw, '--owner-pub', k.owner.publicKey, '--json']);
  assert.equal(pr.status, 0, pr.stdout + pr.stderr);
  assert.deepEqual(withoutReport(walk(join(k.dir, 'pd'))), withoutReport(walk(join(k.dir, 'nd'))));
  // and a Python-made capsule of the same tree restores in Node
  const mk = py(['create', '--src', k.src, '--out', join(k.dir, 'py-out'), '--slug', 'aria', '--name', 'Aria', '--born', '2026-11-28', '--owner-key-file', k.files.owner, '--ref-key-file', k.files.ref,
    '--recipient', `raw:dev:${k.files.raw}`, '--chunk-size', CHUNK, '--on-secret', 'exclude', '--json']);
  assert.equal(mk.status, 0, mk.stdout + mk.stderr);
  const back = await cc.restoreCapsule({ dir: JSON.parse(mk.stdout).dir, destDir: join(k.dir, 'back'), hydrate: 'full', recipient: { type: 'raw', key: k.rawKey }, expectedOwnerPub: k.owner.publicKey });
  assert.ok(back.ok, JSON.stringify(back.report.failures));
});
