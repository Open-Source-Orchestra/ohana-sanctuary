// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// Default-deny policy, built-in deny list, deny globs, onSecret fail/exclude, and "a secret never appears anywhere"
// (laws L3 credentials-excluded, L4 default-deny; spec §7, §9, §11 item 5).
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile, writeFile, mkdir, symlink } from 'node:fs/promises';
import { join } from 'node:path';
import { cc, tmp, cleanup, writeTree, newKeys, recipientsFor, openerFor, AGENT, ALLOW, exists } from './helpers/fixtures.mjs';
import { loadSecretsCorpus } from './helpers/corpus.mjs';
import { matchGlob } from '../src/index.mjs';
import { openCapsuleManifest, makeChunkReader, groupPieces, consumeGroup } from '../src/engine.mjs';
import { fsSource } from '../src/source.mjs';

after(cleanup);

const fake = (...p) => p.join(''); // secrets are assembled in code, never typed whole
const PEM = fake('-----BEGIN ', 'RSA PRIVATE', ' KEY-----\nMIIEfakefake\n-----END RSA PRIVATE KEY-----\n');
const AWS = fake('AK', 'IA', 'FAKE0000', 'FAKE0000');
const GH = fake('gh', 'p_', 'a1B2'.repeat(9));
const ENV_LINE = fake('DB_', 'PASSWORD=', 'hunter2fake-value');

async function build(files, { policy = { allow: [...ALLOW], deny: [] }, onSecret, extra = {} } = {}) {
  const root = await tmp();
  const src = join(root, 'src');
  await writeTree(src, files);
  const k = newKeys();
  const args = { srcDir: src, outDir: join(root, 'out'), agent: AGENT, policy, recipients: recipientsFor(k), ownerSecretKey: k.owner.secretKey, refKey: k.refKey, chunkSize: 64, ...(onSecret ? { onSecret } : {}), ...extra };
  return { root, src, k, args };
}

/** Run fn while capturing every console and stdio write; returns { value|error, output }. */
async function capture(fn) {
  const chunks = [];
  const saved = { out: process.stdout.write, err: process.stderr.write };
  const con = {};
  for (const m of ['log', 'info', 'warn', 'error', 'debug', 'trace', 'dir']) {
    con[m] = console[m];
    console[m] = (...a) => chunks.push(a.map(String).join(' '));
  }
  process.stdout.write = (c, ...r) => { chunks.push(String(c)); return true; };
  process.stderr.write = (c, ...r) => { chunks.push(String(c)); return true; };
  let value;
  let error;
  try {
    value = await fn();
  } catch (e) {
    error = e;
  } finally {
    process.stdout.write = saved.out;
    process.stderr.write = saved.err;
    for (const m of Object.keys(con)) console[m] = con[m];
  }
  return { value, error, output: chunks.join('\n') };
}

async function allPlaintext(c) {
  // decrypt EVERYTHING in the capsule: manifest JSON text + every file's bytes
  const opened = await openCapsuleManifest(fsSource(c.dir), c.header, openerFor(c.k));
  const parts = [JSON.stringify(opened.manifest)];
  const readChunk = makeChunkReader({ header: c.header, manifest: opened.manifest, tables: opened.tables, source: fsSource(c.dir), cdk: opened.cdk, capAad: opened.capAad });
  for (const g of opened.tables.groupByName.values()) {
    await consumeGroup(g.files, groupPieces(readChunk, g), { start() {}, write: (b) => parts.push(b.toString('latin1')), finish() {} });
  }
  opened.cdk.fill(0);
  return parts.join('\n');
}

test('onSecret "fail" (default): refuses, lists path/rule/line for EVERY offending file, writes nothing, leaks nothing', async () => {
  const { root, args } = await build({
    'core/SOUL.md': 'I am Aria, a machine.',
    'memory/keys.txt': `my notes\n${PEM}`,
    'memory/deploy.sh': `echo start\n${ENV_LINE}\n`,
    'project-packs/example.org/aws.md': `id ${AWS}\n`,
    'tasks/ok.json': '{"id":1}',
  });
  const out = await capture(() => cc.createCapsule(args));
  assert.ok(out.error, 'must refuse');
  assert.equal(out.error.class, 'secrets-found');
  const msg = out.error.message;
  for (const want of ['memory/keys.txt: pem-private-key@2', 'memory/deploy.sh: env-secret-assignment@2', `project-packs/example.org/aws.md: aws-access-key@1`]) assert.ok(msg.includes(want), `message lacks ${want}\n${msg}`);
  assert.ok(!msg.includes('core/SOUL.md') && !msg.includes('tasks/ok.json'), 'clean files are not blamed');
  assert.deepEqual(out.error.findings.map((f) => Object.keys(f).sort().join()), ['line,path,rule', 'line,path,rule', 'line,path,rule']);
  for (const secret of [PEM.split('\n')[1], AWS, ENV_LINE.split('=')[1], 'hunter2fake-value', 'MIIEfakefake']) {
    for (const where of [msg, out.error.stack, JSON.stringify(out.error), out.output]) assert.ok(!where.includes(secret), `leaked ${secret.slice(0, 8)}…`);
  }
  assert.equal(await exists(args.outDir), false, 'nothing was written (not even a staging dir)');
  assert.equal(args.onSecret, undefined); // the default is "fail"
});

test('onSecret "exclude": the file is dropped and reported by reason only; the capsule never contains the secret anywhere', async () => {
  const { root, args, k } = await build({
    'core/SOUL.md': 'I am Aria, a machine.',
    'memory/keys.txt': `my notes\n${PEM}`,
    'memory/gh.md': `token ${GH}\n`,
    'memory/fine.md': 'nothing secret here\n',
  }, { onSecret: 'exclude' });
  const out = await capture(() => cc.createCapsule(args));
  assert.equal(out.error, undefined, out.error?.message);
  const c = { ...out.value, k };
  assert.deepEqual(c.report.included.map((f) => f.path).sort(), ['core/SOUL.md', 'memory/fine.md']);
  assert.deepEqual(c.report.blocked, [
    { path: 'memory/gh.md', reason: 'secret:github-token', action: 'excluded' },
    { path: 'memory/keys.txt', reason: 'secret:pem-private-key', action: 'excluded' },
  ]);
  const plain = await allPlaintext(c);
  const raw = [];
  for (const f of await readdir(join(c.dir, 'chunks'))) raw.push((await readFile(join(c.dir, 'chunks', f))).toString('latin1'));
  const everything = [plain, raw.join(''), out.output, JSON.stringify(c.report), await readFile(join(c.dir, 'capsule.json'), 'utf8')].join('\n');
  for (const secret of [PEM.split('\n')[1], GH, 'MIIEfakefake', 'a1B2a1B2']) assert.ok(!everything.includes(secret), `secret leaked into the capsule/report/log: ${secret.slice(0, 8)}…`);
  // restore says what it lost
  const res = await cc.restoreCapsule({ dir: c.dir, destDir: join(c.root ?? root, 'rest'), recipient: openerFor(k), hydrate: 'full' });
  assert.equal(res.ok, true);
  assert.deepEqual(res.report.excluded_at_export, [{ path: 'memory/gh.md', reason: 'secret:github-token' }, { path: 'memory/keys.txt', reason: 'secret:pem-private-key' }]);
  assert.ok(!JSON.stringify(res.report).includes(GH));
  assert.equal(await exists(join(c.root ?? root, 'rest', 'memory/keys.txt')), false);
});

test('secret hidden in a binary container and in a UTF-16 file is still caught', async () => {
  const { args } = await build({ 'core/SOUL.md': 'I am Aria, a machine.' });
  await writeFile(join(args.srcDir, 'memory-blob.bin'), 'x');
  await mkdir(join(args.srcDir, 'memory'), { recursive: true });
  await writeFile(join(args.srcDir, 'memory/blob.bin'), Buffer.concat([Buffer.from([0, 1, 2, 255]), Buffer.from(PEM), Buffer.from([0, 9])]));
  await writeFile(join(args.srcDir, 'memory/u16.txt'), Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(`line\n${ENV_LINE}\n`, 'utf16le')]));
  await assert.rejects(cc.createCapsule(args), (e) => e.class === 'secrets-found' && e.findings.some((f) => f.path === 'memory/blob.bin') && e.findings.some((f) => f.path === 'memory/u16.txt'));
});

test('every corpus positive, written as a file, stops capsule creation; every benign look-alike is included', async () => {
  const cases = loadSecretsCorpus();
  const positives = cases.filter((c) => c.expect === 'positive');
  const benign = cases.filter((c) => c.expect === 'benign');
  const files = { 'core/SOUL.md': 'I am Aria, a machine.' };
  for (const c of positives) files[`memory/p-${c.id}.txt`] = c.bytes; // the BYTES of the case: a BOM or a NUL is only one at byte level
  const bad = await build(files);
  await assert.rejects(cc.createCapsule(bad.args), (e) => {
    assert.equal(e.class, 'secrets-found');
    const flagged = new Set(e.findings.map((f) => f.path));
    for (const c of positives) assert.ok(flagged.has(`memory/p-${c.id}.txt`), `${c.id} not flagged`);
    return true;
  });
  const good = {};
  for (const c of benign) good[`memory/b-${c.id}.txt`] = c.bytes;
  good['core/SOUL.md'] = 'I am Aria, a machine.';
  const ok = await build(good);
  const made = await cc.createCapsule(ok.args);
  assert.equal(made.report.included.length, benign.length + 1);
  assert.deepEqual(made.report.blocked, []);
});

test('built-in deny list wins over any allow list (spec §7.1): every pattern, nested and top-level', async () => {
  const sensitive = [
    '.env', '.env.local', 'core/.env', 'core/.envrc', 'memory/server.pem', 'memory/deploy.key', 'core/id_rsa', 'core/id_rsa.pub', 'core/.ssh/config',
    'memory/.git/config', 'memory/node_modules/pkg/index.js', 'memory/db.sqlite-wal', 'core/vault/token.txt', 'memory/vault/x', 'core/credentials.json',
    'memory/credentials-backup.txt', 'core/.netrc', 'memory/wallet.keystore',
  ];
  const files = { 'core/SOUL.md': 'I am Aria, a machine.' };
  for (const p of sensitive) files[p] = 'harmless text';
  const { args } = await build(files, { policy: { allow: ['**'], deny: [] } }); // allow EVERYTHING
  const made = await cc.createCapsule(args);
  assert.deepEqual(made.report.included.map((f) => f.path), ['core/SOUL.md']);
  const reasons = new Map(made.report.blocked.map((b) => [b.path, b.reason]));
  for (const p of sensitive) {
    const covered = reasons.get(p) ?? [...reasons].find(([bp]) => bp.endsWith('/') && p.startsWith(bp))?.[1];
    assert.equal(covered, 'deny:builtin', `${p} was not denied by the built-in list (${covered})`);
  }
  // denied directories are pruned: reported once, contents never read
  for (const dir of ['core/.ssh/', 'memory/.git/', 'memory/node_modules/', 'core/vault/', 'memory/vault/']) assert.equal(reasons.get(dir), 'deny:builtin', dir);
  assert.equal(reasons.has('core/.ssh/config'), false);
});

test('policy.deny adds to the built-ins; default deny excludes and REPORTS everything not allow-listed', async () => {
  const { args } = await build({
    'core/SOUL.md': 'I am Aria, a machine.',
    'core/draft.tmp': 'scratch',
    'memory/notes.md': 'notes',
    'logs/today.log': 'log line',
    'random.txt': 'unknown file at the root',
    'project-packs/example.org/facts.md': 'facts',
    'project-packs/readme.md': 'directly under project-packs',
  }, { policy: { allow: [...ALLOW], deny: ['**/*.tmp'] } });
  const made = await cc.createCapsule(args);
  assert.deepEqual(made.report.included.map((f) => [f.path, f.group]).sort(), [
    ['core/SOUL.md', 'core'], ['memory/notes.md', 'rest'], ['project-packs/example.org/facts.md', 'project:example.org'], ['project-packs/readme.md', 'rest'],
  ].sort());
  assert.deepEqual(made.report.blocked, [
    { path: 'core/draft.tmp', reason: 'deny:policy', action: 'excluded' },
    { path: 'logs/today.log', reason: 'not-allowed', action: 'excluded' },
    { path: 'random.txt', reason: 'not-allowed', action: 'excluded' },
  ]);
});

test('create refuses: empty result, colliding names, reserved name; reports unsafe names instead of guessing', async () => {
  let b = await build({ 'logs/a.log': 'x' });
  await assert.rejects(cc.createCapsule(b.args), (e) => e.class === 'nothing-to-capsule' && e.blocked.length === 1);
  b = await build({ 'core/Readme.md': 'a', 'core/readme.md': 'b' });
  await assert.rejects(cc.createCapsule(b.args), (e) => e.class === 'path-collision' && /Readme\.md/.test(e.message));
  b = await build({ 'core/Dir/x': 'a', 'core/dir/y': 'b' });
  await assert.rejects(cc.createCapsule(b.args), (e) => e.class === 'path-collision' && /directory/.test(e.message));
  b = await build({ 'core/SOUL.md': 'I am Aria.', 'restore-report.json': '{}', 'core/bell\u0007.md': 'x', 'core/back\\slash.md': 'y' }, { policy: { allow: ['**'] } });
  const made = await cc.createCapsule(b.args);
  const why = Object.fromEntries(made.report.blocked.map((x) => [x.path, x.reason]));
  assert.equal(why['restore-report.json'], 'reserved-name');
  assert.equal(why['core/bell\u0007.md'], 'unsafe-path:control-character');
  assert.equal(why['core/back\\slash.md'], 'unsafe-path:backslash');
  assert.deepEqual(made.report.included.map((f) => f.path), ['core/SOUL.md']);
});

test('a decomposed (NFD) on-disk name is stored under its NFC path and round-trips', async () => {
  const nfd = 'memory/café.md';
  const { args, k } = await build({ 'core/SOUL.md': 'I am Aria.', [nfd]: 'latte' });
  const made = await cc.createCapsule(args);
  assert.ok(made.report.included.some((f) => f.path === 'memory/café.md'), JSON.stringify(made.report.included));
  const res = await cc.restoreCapsule({ dir: made.dir, destDir: join(args.outDir, '..', 'r'), recipient: openerFor(k), hydrate: 'full' });
  assert.equal(await readFile(join(args.outDir, '..', 'r', 'memory/café.md'), 'utf8'), 'latte');
});

test('files that change between scan and seal are refused (the bytes encrypted are the bytes scanned)', async () => {
  const { args } = await build({ 'core/SOUL.md': 'I am Aria, a machine.', 'memory/n.md': 'clean' });
  const { sealCapsule } = await import('../src/seal.mjs');
  const { planSource, orderIntoGroups } = await import('../src/plan.mjs');
  const plan = await planSource({ srcDir: args.srcDir, policy: { allow: [...ALLOW] } });
  await writeFile(join(args.srcDir, 'memory/n.md'), 'swapped after the scan');
  await assert.rejects(sealCapsule({ outDir: args.outDir, ownerSecretKey: args.ownerSecretKey, refKey: args.refKey, agent: AGENT, seq: 1, previous: null, created: '2026-11-28T04:00:00Z', chunkSize: 64, groups: orderIntoGroups(plan.files), growth: [], probes: [], blocked: [], policy: { allow: [], deny: [] }, recipients: args.recipients }), (e) => e.class === 'file-changed');
  assert.deepEqual(await readdir(args.outDir), [], 'no staging directory left behind');
});

test('glob dialect (spec §13.4): table', () => {
  const T = [
    ['core/**', 'core/a', true], ['core/**', 'core/a/b/c', true], ['core/**', 'core', false], ['core/**', 'xcore/a', false], ['core/**', 'sub/core/a', false],
    ['**/.env*', '.env', true], ['**/.env*', 'a/b/.env.local', true], ['**/.env*', 'a/envfile', false],
    ['**/*.pem', 'x.pem', true], ['**/*.pem', 'a/b/c.pem', true], ['**/*.pem', 'a/b/c.PEM', false], ['**/*.pem', 'a/b.pem/c', false],
    ['*.md', 'a.md', true], ['*.md', 'dir/a.md', false], ['*', '.hidden', true], ['*', 'a/b', false],
    ['a/**/b', 'a/b', true], ['a/**/b', 'a/x/y/b', true], ['a/**/b', 'a/x/yb', false], ['a/**/b', 'a/b/c', false],
    ['**', 'x', true], ['**', 'x/y/z', true], ['**/**', 'x', true], ['**/**/x', 'x', true], ['**/**/x', 'a/b/x', true],
    ['a?c', 'abc', true], ['a?c', 'ac', false], ['a?c', 'a/c', false], ['?', '😀', true], ['??', '😀', false],
    ['é*', 'éa', true], ['é*', 'éa', false], ['a*b*c', 'axxbyyc', true], ['a*b*c', 'axxbyy', false], ['*a*a*a*a*b', `${'a'.repeat(40)}`, false],
    ['**/vault/**', 'a/vault/x', true], ['**/vault/**', 'vault/x', true], ['**/vault/**', 'vault', false], ['**/vault/**', 'a/vault', false],
    ['**/credentials*', 'credentials', true], ['**/credentials*', 'x/credentials.json', true], ['**/credentials*', 'x/my-credentials', false],
    ['project-packs/*/tasks/**', 'project-packs/ex.org/tasks/t.json', true], ['project-packs/*/tasks/**', 'project-packs/tasks/t.json', false],
  ];
  for (const [pattern, path, want] of T) assert.equal(matchGlob(pattern, path), want, `${pattern} vs ${path}`);
});

test('glob dialect: unsupported syntax is refused, never guessed; hostile patterns stay fast', () => {
  for (const bad of ['', '[ab]', '{a,b}', 'a\\b', '!a', '/a', 'a/', 'a//b', './a', 'a/../b', 'a**b', '**a', 'a\u0000b', 'x'.repeat(513)]) {
    assert.throws(() => matchGlob(bad, 'a'), (e) => e.class === 'bad-glob', JSON.stringify(bad).slice(0, 30));
  }
  const t0 = Date.now();
  assert.equal(matchGlob('**/**/**/**/**/**/**/**/x', `${'d/'.repeat(300)}y`), false);
  assert.equal(matchGlob('*a*a*a*a*a*a*a*a*b', 'a'.repeat(200)), false);
  assert.ok(Date.now() - t0 < 2000);
});

// ── mutation checks: the leak detectors above must be able to fail ──

test('mutation check (secret-never-logged): the capture harness sees console, stdout, stderr and error text — so a leak WOULD be caught', async () => {
  const secret = fake('gh', 'p_', 'Zz09'.repeat(9));
  const leaks = (...surfaces) => surfaces.some((s) => String(s).includes(secret));
  for (const leaky of [
    () => console.log(`token is ${secret}`),
    () => console.error(secret),
    () => process.stdout.write(`${secret}\n`),
    () => process.stderr.write(`${secret}\n`),
    () => { throw new Error(`failed with ${secret}`); },
  ]) {
    const out = await capture(async () => leaky());
    assert.ok(leaks(out.output, out.error?.message ?? ''), 'the harness missed a deliberate leak');
  }
  const clean = await capture(async () => { console.log('nothing to see'); });
  assert.equal(leaks(clean.output), false);
});

test('mutation check (secret-never-logged): a scanner that echoed matches would fail the "findings carry no text" assertion', () => {
  const text = fake('API', '_KEY=', 'leaky-mutant-value-123');
  const honest = cc.scanForSecrets(text);
  const mutant = honest.map((f) => ({ ...f, match: text.split('=')[1] })); // what a leaky scanner would return
  assert.ok(!JSON.stringify(honest).includes('leaky-mutant-value-123'));
  assert.ok(JSON.stringify(mutant).includes('leaky-mutant-value-123'), 'the assertion used above does distinguish the mutant');
});

test('mutation check (default deny): with allow ["**"] the built-in list still holds, and removing a file from allow removes it from the capsule', async () => {
  const files = { 'core/SOUL.md': 'I am Aria.', 'memory/a.md': 'a', 'memory/b.md': 'b' };
  const wide = await build(files, { policy: { allow: ['**'] } });
  assert.equal((await cc.createCapsule(wide.args)).report.included.length, 3);
  const narrow = await build(files, { policy: { allow: ['core/**', 'memory/a.md'] } });
  const made = await cc.createCapsule(narrow.args);
  assert.deepEqual(made.report.included.map((f) => f.path).sort(), ['core/SOUL.md', 'memory/a.md']);
  assert.deepEqual(made.report.blocked, [{ path: 'memory/b.md', reason: 'not-allowed', action: 'excluded' }]);
});

test('srcDir may be a symlink to the agent directory; the output directory inside srcDir is never swallowed by the next capsule', async () => {
  const root = await tmp();
  const real = join(root, 'aria-v3');
  await writeTree(real, { ...SAMPLE_MINI });
  await symlink(real, join(root, 'current'));
  const k = newKeys();
  const base = { agent: AGENT, recipients: recipientsFor(k), ownerSecretKey: k.owner.secretKey, refKey: k.refKey, chunkSize: 64 };
  // wide allow list + output INSIDE the source: capsule #2 must not contain capsule #1
  const out = join(real, 'backups');
  const first = await cc.createCapsule({ ...base, srcDir: join(root, 'current'), outDir: out, policy: { allow: ['**'] } });
  const second = await cc.createCapsule({ ...base, srcDir: join(root, 'current'), outDir: out, policy: { allow: ['**'] } });
  assert.deepEqual(first.report.included.map((f) => f.path), ['core/SOUL.md', 'memory/a.md']);
  assert.deepEqual(second.report.included.map((f) => f.path), ['core/SOUL.md', 'memory/a.md']);
  assert.deepEqual(second.report.blocked, [{ path: 'backups/', reason: 'capsule-output', action: 'excluded' }]);
  assert.notEqual(first.capsuleId, second.capsuleId);
});
const SAMPLE_MINI = { 'core/SOUL.md': 'I am Aria, a machine.', 'memory/a.md': 'a' };
