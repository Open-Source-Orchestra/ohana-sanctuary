// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// Deterministic vectors (spec §11 item 1, 3, 4, 6, 8): spec/vectors/capsule-v1.json is reproducible byte-for-byte
// from the generator, restores from the JSON alone, and its negative / hostile cases fail with the documented classes.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import * as cc from '../src/index.mjs';
import { buildVectors, serialize, VECTOR_FILE, makeDrbg, INPUTS, buildTree } from '../tools/vectors.mjs';
import { tmp, cleanup, snapshot } from './helpers/fixtures.mjs';
import { x25519KeyFromSecret } from '../src/keys.mjs';

after(cleanup);
const V = JSON.parse(readFileSync(VECTOR_FILE, 'utf8'));
const here = dirname(fileURLToPath(import.meta.url));

async function materialize(files, to) {
  await mkdir(join(to, 'chunks'), { recursive: true });
  await writeFile(join(to, 'capsule.json'), files['capsule.json']);
  await writeFile(join(to, 'capsule.sig'), files['capsule.sig']);
  await writeFile(join(to, 'manifest.enc'), Buffer.from(files['manifest.enc'], 'base64'));
  for (const [name, b64] of Object.entries(files.chunks)) await writeFile(join(to, 'chunks', `${name}.chunk`), Buffer.from(b64, 'base64'));
  return to;
}
const opener = (r) => (r.type === 'passphrase' ? { type: 'passphrase', kid: r.kid, passphrase: r.passphrase } : r.type === 'x25519'
  ? { type: 'x25519', kid: r.kid, secretKey: x25519KeyFromSecret(Buffer.from(r.recipient_secret_hex, 'hex')) } : { type: 'raw', kid: r.kid, key: Buffer.from(r.key_hex, 'hex') });
const classes = (v) => [...new Set(v.errors.map((e) => e.class))].sort();

test('the vector file is reproducible byte-for-byte from the generator (inputs → outputs)', async () => {
  const again = serialize(await buildVectors());
  assert.equal(again, readFileSync(VECTOR_FILE, 'utf8'), 'regenerate with: node packages/capsule-core/tools/vectors.mjs --write');
});

test('vector coverage: ≥ 3 groups, an empty group, 0-byte file, chunk_size and chunk_size+1 files, NFC unicode path, every wrap type, blocked reasons', () => {
  const m = JSON.parse(cc.canonicalize(JSON.parse(V.expected.manifest_text)).toString());
  const cs = V.inputs.chunk_size;
  assert.ok(m.groups.length >= 3);
  assert.ok(m.groups.some((g) => g.bytes === 0 && g.chunks.length === 0), 'empty group');
  assert.ok(m.files.some((f) => f.bytes === 0), '0-byte file');
  assert.ok(m.files.some((f) => f.bytes === cs), 'file == chunk_size');
  assert.ok(m.files.some((f) => f.bytes === cs + 1), 'file == chunk_size + 1');
  assert.ok(m.files.some((f) => /[^\x00-\x7f]/.test(f.path) && f.path === f.path.normalize('NFC')), 'unicode NFC path');
  assert.deepEqual(V.expected.intermediates.wraps.map((w) => w.type).sort(), ['passphrase', 'raw', 'x25519']);
  assert.notEqual(V.recipients[0].passphrase, V.recipients[0].passphrase.normalize('NFC'), 'passphrase is stored decomposed on purpose');
  const reasons = new Set(V.expected.blocked.map((b) => b.reason));
  for (const r of ['deny:builtin', 'deny:policy', 'not-allowed', 'symlink', 'secret:aws-access-key']) assert.ok(reasons.has(r), r);
  assert.ok(V.expected.blocked.some((b) => b.path === '.git/'), 'directory pruning is exercised');
  // hardening wave (CAP-2): the built-in deny list is case-insensitive, has directory + key-suffix forms; a labelled bare 64-hex and the RK1- recovery key are scan rules
  const blockedWhy = Object.fromEntries(V.expected.blocked.map((b) => [b.path, b.reason]));
  assert.equal(blockedWhy['memory/REF.KEY'], 'deny:builtin');
  assert.equal(blockedWhy['memory/backup.key.bak'], 'deny:builtin');
  assert.equal(blockedWhy['memory/.SSH/'], 'deny:builtin', 'a pruned directory in another case');
  assert.equal(blockedWhy['memory/credentials/'], 'deny:builtin', 'the directory form');
  assert.equal(blockedWhy['memory/raw-notes.md'], 'secret:hex-private-key');
  assert.equal(blockedWhy['memory/recovery-note.md'], 'secret:recovery-key');
  assert.ok(V.expected.included.some((f) => f.path === 'memory/proposals.jsonl'), "the Reserve's own proposal/ledger lines (SHA-256 values everywhere) are NOT secrets");
  assert.equal(V.inputs.seq, 1);
  assert.equal(V.expected.chunk_count, m.chunk_ct_sha256.length);
});

test('rng draws: documented order and sizes; the stream definition reproduces every draw', () => {
  const seed = Buffer.from(V.rng.seed_hex, 'hex');
  const { rng } = makeDrbg(seed);
  for (const d of V.rng.draws) assert.equal(rng(d.n).toString('hex'), d.hex, d.label);
  assert.deepEqual(V.rng.draws.map((d) => d.n), [32, 16, 12, 16, 12, 32, 12, 12]);
  assert.deepEqual(V.rng.draws.map((d) => d.label.split('.').pop()), ['cdk', 'salt', 'manifest_nonce', 'wrap_salt', 'wrap_nonce', 'ephemeral_secret', 'wrap_nonce', 'wrap_nonce']);
});

test('from the JSON alone: shallow + deep verify with every wrap type, byte-exact header/manifest/signature texts', async () => {
  const dir = await materialize(V.capsule_files, join(await tmp('vec-'), 'cap'));
  assert.equal(readFileSync(join(dir, 'capsule.json'), 'utf8'), V.expected.header_text);
  assert.equal(readFileSync(join(dir, 'capsule.sig'), 'utf8'), V.expected.capsule_sig);
  assert.equal(createHash('sha256').update(readFileSync(join(dir, 'manifest.enc'))).digest('hex'), V.expected.manifest_enc_sha256);
  const shallow = await cc.verifyCapsule({ dir, expectedOwnerPub: V.keys.owner_pub });
  assert.deepEqual(shallow.errors, []);
  assert.equal(shallow.capsuleId, V.expected.capsule_id);
  assert.equal(shallow.trusted, true);
  for (const r of V.recipients) {
    const deep = await cc.verifyCapsule({ dir, deep: { recipient: opener(r) }, expectedOwnerPub: V.keys.owner_pub });
    assert.deepEqual(deep.errors, [], r.type);
    assert.equal(deep.trusted, true);
    assert.equal(deep.deep, true);
  }
  assert.equal(shallow.header.agent_ref, cc.refKeyFor('aria', Buffer.from(V.keys.ref_key_hex, 'hex')));
});

test('from the JSON alone: every wrap × every hydration restores the exact files and the exact report bytes', async () => {
  const dir = await materialize(V.capsule_files, join(await tmp('vec-'), 'cap'));
  for (const r of V.recipients) {
    for (const exp of V.restores) {
      const dest = join(await tmp('vec-rest-'), 'd');
      const res = await cc.restoreCapsule({ dir, destDir: dest, recipient: opener(r), hydrate: exp.hydrate, project: exp.project ?? undefined, now: V.inputs.restore_now, expectedOwnerPub: V.keys.owner_pub });
      assert.equal(res.ok, true, `${r.type}/${exp.hydrate}: ${JSON.stringify(res.report.failures)}`);
      const snap = await snapshot(dest);
      const report = snap['restore-report.json'];
      delete snap['restore-report.json'];
      assert.deepEqual(snap, exp.files, `${r.type}/${exp.hydrate} files`);
      const text = await readFile(join(dest, 'restore-report.json'), 'utf8');
      assert.equal(text, exp.report_text, `${r.type}/${exp.hydrate}: restore-report.json byte for byte`);
      assert.equal(JSON.parse(text).owner_trusted, true, 'the vector restores run with the owner key as the trust anchor');
      assert.equal(Buffer.from(text).equals(cc.canonicalize(JSON.parse(text))), true, 'report file is canonical JSON');
      assert.ok(report);
    }
  }
});

test('negative vectors: the documented error classes (verify = set of classes; restore = first failure)', async () => {
  const base = await materialize(V.capsule_files, join(await tmp('vec-'), 'cap'));
  const raw = Buffer.from(V.recipients.find((r) => r.type === 'raw').key_hex, 'hex');
  for (const n of V.negative) {
    const dir = await materialize(V.capsule_files, join(await tmp('vec-neg-'), 'cap'));
    if (n.op === 'replace') { const p = join(dir, n.file); await writeFile(p, readFileSync(p, 'utf8').replace(n.find, n.replace)); }
    if (n.op === 'flip') { const p = join(dir, n.file); const b = readFileSync(p); b[n.byte] ^= n.mask; await writeFile(p, b); }
    if (n.op === 'append') { const p = join(dir, n.file); await writeFile(p, readFileSync(p, 'utf8') + n.text); }
    if (n.op === 'delete') await rm(join(dir, n.file));
    if (n.op === 'add') await writeFile(join(dir, n.file), n.text);
    if (n.op === 'swap') { const [a, b] = n.files.map((f) => join(dir, f)); const A = readFileSync(a); const B = readFileSync(b); await writeFile(a, B); await writeFile(b, A); }
    const v = await cc.verifyCapsule({ dir, expectedOwnerPub: V.keys.owner_pub });
    assert.deepEqual(classes(v), [...n.verify_classes].sort(), `${n.id}: verify classes`);
    assert.equal(v.ok, false);
    const res = await cc.restoreCapsule({ dir, destDir: join(await tmp('vec-neg-rest-'), 'd'), recipient: { type: 'raw', key: raw }, hydrate: 'full', expectedOwnerPub: V.keys.owner_pub });
    if (n.restore_failure_class === null) assert.equal(res.ok, true, `${n.id}: restore ignores stray files but verify flags them`);
    else { assert.equal(res.ok, false, n.id); assert.equal(res.report.failures[0].class, n.restore_failure_class, `${n.id}: restore class`); }
  }
  assert.equal((await cc.verifyCapsule({ dir: base, expectedOwnerPub: V.keys.owner_pub })).ok, true);
});

test('negative vectors: wrong passphrase, wrong raw key, wrong x25519 key, wrong expected owner', async () => {
  const dir = await materialize(V.capsule_files, join(await tmp('vec-'), 'cap'));
  const dest = async () => join(await tmp('vec-w-'), 'd');
  let r = await cc.restoreCapsule({ dir, destDir: await dest(), recipient: { type: 'passphrase', passphrase: 'pässword ʻohana' }, expectedOwnerPub: V.keys.owner_pub });
  assert.equal(r.report.failures[0].class, 'wrong-key');
  r = await cc.restoreCapsule({ dir, destDir: await dest(), recipient: { type: 'raw', key: Buffer.alloc(32, 7) }, expectedOwnerPub: V.keys.owner_pub });
  assert.equal(r.report.failures[0].class, 'wrong-key');
  r = await cc.restoreCapsule({ dir, destDir: await dest(), recipient: { type: 'x25519', secretKey: cc.generateX25519().secretKey }, expectedOwnerPub: V.keys.owner_pub });
  assert.equal(r.report.failures[0].class, 'wrong-key');
  r = await cc.restoreCapsule({ dir, destDir: await dest(), recipient: { type: 'raw', key: Buffer.from(V.recipients[2].key_hex, 'hex') }, expectedOwnerPub: cc.generateOwnerKeys().publicKey });
  assert.equal(r.report.failures[0].class, 'owner-untrusted');
  // the composed and decomposed forms of the passphrase are the same passphrase (spec §2: NFC before scrypt)
  const pass = V.recipients[0].passphrase;
  assert.notEqual(pass, pass.normalize('NFC'));
  for (const form of [pass, pass.normalize('NFC'), pass.normalize('NFD')]) {
    r = await cc.restoreCapsule({ dir, destDir: await dest(), recipient: { type: 'passphrase', passphrase: form }, hydrate: 'core', expectedOwnerPub: V.keys.owner_pub });
    assert.equal(r.ok, true, `form ${[...form].length} code points`);
  }
});

test('hostile vectors: forged-but-signed capsules are refused with manifest-malformed by restore and by deep verify', async () => {
  const rawKey = Buffer.from(V.recipients.find((r) => r.type === 'raw').key_hex, 'hex');
  assert.ok(V.hostile.length >= 7);
  for (const h of V.hostile) {
    const dir = await materialize(h.capsule_files, join(await tmp('vec-h-'), 'cap'));
    const shallow = await cc.verifyCapsule({ dir, expectedOwnerPub: V.keys.owner_pub });
    assert.equal(shallow.ok, true, `${h.name}: a forged capsule is structurally and cryptographically valid`);
    const dest = join(await tmp('vec-h-rest-'), 'd');
    const res = await cc.restoreCapsule({ dir, destDir: dest, recipient: { type: 'raw', key: rawKey }, hydrate: 'full', expectedOwnerPub: V.keys.owner_pub });
    assert.equal(res.ok, false, h.name);
    assert.equal(res.report.failures[0].class, h.expect.restore_failure_class, h.name);
    const deep = await cc.verifyCapsule({ dir, deep: { recipient: { type: 'raw', key: rawKey } }, expectedOwnerPub: V.keys.owner_pub });
    assert.ok(deep.errors.some((e) => e.class === h.expect.deep_verify_has_class), h.name);
    assert.equal(existsSync(dest), false, `${h.name}: nothing written`);
  }
});

test('determinism and freshness: same inputs + same rng ⇒ identical capsule; no rng ⇒ every capsule is different', async () => {
  const build = async (rng) => {
    const root = await tmp('vec-det-');
    const src = join(root, 'src');
    await buildTree(src, INPUTS.tree);
    const keys = cc.generateOwnerKeys();
    const k = { refKey: Buffer.alloc(32, 3), raw: Buffer.alloc(32, 4) };
    return cc.createCapsule({ srcDir: src, outDir: join(root, 'out'), agent: INPUTS.agent, policy: INPUTS.policy, onSecret: 'exclude', recipients: [{ type: 'raw', kid: 'k', key: k.raw }], ownerSecretKey: keys.secretKey, refKey: k.refKey, now: INPUTS.created, chunkSize: 64, rng });
  };
  // identical owner key needed for byte equality: use a seeded owner
  const seeded = async (rng) => {
    const root = await tmp('vec-det-');
    const src = join(root, 'src');
    await buildTree(src, INPUTS.tree);
    return cc.createCapsule({ srcDir: src, outDir: join(root, 'out'), agent: INPUTS.agent, policy: INPUTS.policy, onSecret: 'exclude', recipients: [{ type: 'raw', kid: 'k', key: Buffer.alloc(32, 4) }], ownerSecretKey: (await import('../src/keys.mjs')).ownerKeyFromSeed(Buffer.alloc(32, 9)), refKey: Buffer.alloc(32, 3), now: INPUTS.created, chunkSize: 64, rng });
  };
  const a = await seeded(makeDrbg(Buffer.alloc(32, 1)).rng);
  const b = await seeded(makeDrbg(Buffer.alloc(32, 1)).rng);
  assert.equal(a.capsuleId, b.capsuleId);
  assert.equal(readFileSync(join(a.dir, 'manifest.enc')).equals(readFileSync(join(b.dir, 'manifest.enc'))), true);
  const c = await seeded(makeDrbg(Buffer.alloc(32, 2)).rng);
  assert.notEqual(a.capsuleId, c.capsuleId);
  const r1 = await seeded(undefined);
  const r2 = await seeded(undefined);
  assert.notEqual(r1.capsuleId, r2.capsuleId);
  assert.notEqual(r1.header.salt, r2.header.salt);
  assert.notEqual(r1.header.manifest.nonce, r2.header.manifest.nonce);
  assert.notDeepEqual(r1.header.wrapped_keys[0].ct, r2.header.wrapped_keys[0].ct);
  assert.ok(await build(undefined));
});

test('independent check: a from-scratch Python script reproduces every crypto step from the spec (skipped if python3/cryptography are missing)', (t) => {
  const probe = spawnSync('python3', ['-I', '-c', 'import cryptography'], { encoding: 'utf8' });
  if (probe.status !== 0) return t.skip('python3 + cryptography not available');
  const r = spawnSync('python3', ['-I', join(here, '../tools/crosscheck.py'), VECTOR_FILE], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /crosscheck OK — \d+ independent checks passed/);
});

test('spec/vectors/README.md quotes every reference regex of the scanner verbatim (no drift between docs and code)', async () => {
  const { SIMPLE_RULES } = await import('../src/scan.mjs');
  const readme = readFileSync(join(here, '../../../spec/vectors/README.md'), 'utf8');
  for (const [id, re] of SIMPLE_RULES) assert.ok(readme.includes(`${id}`) && readme.includes(`/${re.source}/${re.flags}`), `README is missing ${id}`);
  const scan = readFileSync(join(here, '../src/scan.mjs'), 'utf8');
  for (const needle of ['URL_AUTH_RE = /(?<![A-Za-z0-9+.-])[A-Za-z][A-Za-z0-9+.-]{1,15}:\\/\\/[^\\s/:@]{0,128}:([^\\s/@]{1,256})@[^\\s/]{1,256}/g']) assert.ok(scan.includes(needle), 'url rule in code differs from README');
  assert.ok(readme.includes('(?<![A-Za-z0-9+.-])[A-Za-z][A-Za-z0-9+.-]{1,15}:\\/\\/[^\\s/:@]{0,128}:([^\\s/@]{1,256})@[^\\s/]{1,256}'));
  assert.ok(readme.includes('(?<![0-9A-Za-z])(?:0x)?[0-9a-fA-F]{64}(?![0-9A-Za-z])'));
});

test('trust vectors (spec §13.6): the six anchor cases give exactly the documented verdicts from the JSON alone', async () => {
  const dir = await materialize(V.capsule_files, join(await tmp('vec-t-'), 'cap'));
  const raw = { type: 'raw', key: Buffer.from(V.recipients.find((r) => r.type === 'raw').key_hex, 'hex') };
  assert.deepEqual(V.trust.map((t) => t.id), ['no-anchor', 'allow-untrusted', 'right-anchor', 'right-anchor-and-allow', 'wrong-anchor', 'wrong-anchor-with-allow']);
  for (const t of V.trust) {
    const anchor = t.expected_owner_pub ? { expectedOwnerPub: t.expected_owner_pub } : {};
    const allow = t.allow_untrusted ? { allowUntrusted: true } : {};
    const v = await cc.verifyCapsule({ dir, ...anchor, ...allow });
    const dest = join(await tmp('vec-t-rest-'), 'd');
    const r = await cc.restoreCapsule({ dir, destDir: dest, recipient: raw, hydrate: 'core', ...anchor, ...allow, now: V.inputs.restore_now });
    assert.equal(v.ok, t.expect.verify_ok, t.id);
    assert.deepEqual(classes(v), t.expect.verify_classes, t.id);
    assert.equal(v.trusted, t.expect.trusted, t.id);
    assert.equal(r.ok, t.expect.restore_ok, t.id);
    if (r.ok) assert.equal(r.report.owner_trusted, t.expect.restore_owner_trusted, t.id);
    else {
      assert.equal(r.report.failures[0].class, t.expect.restore_failure_class, t.id);
      assert.equal(existsSync(dest), t.expect.restore_writes, `${t.id}: nothing written`);
    }
  }
});

test('stranger vector (CAP-1): a capsule addressed to the owner\'s PUBLIC recovery key by someone else is never restored as the owner\'s', async () => {
  const dir = await materialize(V.stranger.capsule_files, join(await tmp('vec-s-'), 'cap'));
  const x = V.recipients.find((r) => r.type === 'x25519');
  const recipient = { type: 'x25519', kid: V.stranger.recipient_kid, secretKey: x25519KeyFromSecret(Buffer.from(x.recipient_secret_hex, 'hex')) };
  assert.notEqual(V.stranger.stranger_owner_pub, V.keys.owner_pub);
  const shallow = await cc.verifyCapsule({ dir, allowUntrusted: true });
  assert.equal(shallow.ok, true, 'structurally and cryptographically valid, signed by the stranger\'s own key');
  assert.equal(shallow.header.owner_pub, V.stranger.stranger_owner_pub);
  const attempt = async (extra) => {
    const dest = join(await tmp('vec-s-rest-'), 'd');
    const r = await cc.restoreCapsule({ dir, destDir: dest, recipient, hydrate: 'full', ...extra });
    return r.ok ? { ok: true, owner_trusted: r.report.owner_trusted } : { ok: false, failure_class: r.report.failures[0].class, writes: existsSync(dest) };
  };
  assert.deepEqual(await attempt({}), V.stranger.expect.no_anchor);
  assert.deepEqual(await attempt({ expectedOwnerPub: V.keys.owner_pub }), V.stranger.expect.with_the_owners_key);
  assert.deepEqual(await attempt({ allowUntrusted: true }), V.stranger.expect.allow_untrusted);
});

test('create_checks vectors (spec §13.2): the manifest limits give exactly the documented outcomes, from the JSON alone', async () => {
  const root = await tmp('vec-cc-');
  await buildTree(join(root, 'src'), V.inputs.tree);
  const deep = (n) => { let v = 1; for (let i = 0; i < n; i++) v = [v]; return v; };
  const resolve = (v) => {
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      if ('repeat' in v) return v.repeat.repeat(v.times);
      if ('nest' in v) return deep(v.nest);
      return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, resolve(x)]));
    }
    return Array.isArray(v) ? v.map(resolve) : v;
  };
  assert.ok(V.create_checks.length >= 10);
  assert.ok(V.create_checks.some((c) => c.expect === 'ok') && V.create_checks.some((c) => c.expect === 'manifest-malformed'));
  const owner = cc.generateOwnerKeys();
  for (const c of V.create_checks) {
    const change = resolve(c.change);
    let got = 'ok';
    try {
      await cc.createCapsule({ srcDir: join(root, 'src'), outDir: join(root, `o-${c.id}`), agent: { ...V.inputs.agent, ...(change.agent ?? {}) }, policy: V.inputs.policy, onSecret: V.inputs.on_secret,
        recipients: [{ type: 'raw', kid: 'k', key: Buffer.alloc(32, 5) }], ownerSecretKey: owner.secretKey, refKey: Buffer.alloc(32, 6), probes: change.probes ?? [], chunkSize: V.inputs.chunk_size });
    } catch (e) {
      got = e.class;
    }
    assert.equal(got, c.expect, c.id);
  }
});
