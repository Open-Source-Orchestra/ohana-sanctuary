// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// Guards: randomness provenance, (key, nonce) uniqueness (with a mutant the same checker must catch), no Math.random /
// eval / dynamic loading / network / env in production code, timing-safe hash comparison, SPDX headers, honest strings.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import net from 'node:net';
import dns from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import { syncBuiltinESMExports } from 'node:module';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, dirname, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as cc from '../src/index.mjs';
import { cleanup, makeCapsule, openerFor, tmp, writeTree, SAMPLE, newKeys, recipientsFor, AGENT, ALLOW } from './helpers/fixtures.mjs';
import { makeDrbg } from '../tools/vectors.mjs';
import { ctEqual } from '../src/bytes.mjs';

after(cleanup);
const here = dirname(fileURLToPath(import.meta.url));
const PKG = join(here, '..');

function filesIn(dir, ext = ['.mjs']) {
  const out = [];
  for (const n of readdirSync(dir)) {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) out.push(...filesIn(p, ext));
    else if (ext.some((e) => n.endsWith(e)) || ext.includes('*')) out.push(p);
  }
  return out;
}
const PROD = [...filesIn(join(PKG, 'src')), ...filesIn(join(PKG, 'bin'), ['*'])];
const strip = (src) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/([^:'"`])\/\/.*$/gm, '$1');

/** Patch builtin crypto functions for the duration of fn (named ESM imports see the patch after sync). */
async function patched(patches, fn) {
  const saved = {};
  for (const [name, impl] of Object.entries(patches)) { saved[name] = crypto[name]; crypto[name] = impl(saved[name]); }
  syncBuiltinESMExports();
  try {
    return await fn();
  } finally {
    for (const [name, orig] of Object.entries(saved)) crypto[name] = orig;
    syncBuiltinESMExports();
  }
}

/** ── (key, nonce) reuse checker used on honest runs AND on a mutant ── */
function findReuse(records) {
  const seen = new Set();
  const dupes = [];
  for (const r of records) {
    const id = `${r.key}:${r.iv}`;
    if (seen.has(id)) dupes.push(r);
    seen.add(id);
  }
  return dupes;
}
function recordCiphers(records, { constantKey = false, constantIv = false } = {}) {
  return (orig) => (alg, key, iv, opts) => {
    if (alg === 'aes-256-gcm') {
      const k = constantKey ? Buffer.alloc(32, 1) : key;
      const v = constantIv ? Buffer.alloc(12, 2) : iv;
      records.push({ key: Buffer.from(k).toString('hex'), iv: Buffer.from(v).toString('hex') });
      return orig(alg, k, v, opts);
    }
    return orig(alg, key, iv, opts);
  };
}

test('randomness: key material comes from crypto.randomBytes in production; an injected rng replaces ALL of it (and only the 8-byte temp-dir name stays system-random)', async () => {
  const sizes = [];
  const wrapped = (orig) => (n, ...rest) => { sizes.push(n); return orig(n, ...rest); };
  const keys = newKeys();
  const root = await tmp('guard-');
  await writeTree(join(root, 'src'), SAMPLE);
  const args = (rng) => ({ srcDir: join(root, 'src'), outDir: join(root, rng ? 'out-det' : 'out-sys'), agent: AGENT, policy: { allow: [...ALLOW] }, recipients: recipientsFor(keys, ['raw', 'x25519', 'passphrase']), ownerSecretKey: keys.owner.secretKey, refKey: keys.refKey, ...(rng ? { rng } : {}) });
  await patched({ randomBytes: wrapped }, () => cc.createCapsule(args(undefined)));
  // cdk 32, salt 16, manifest nonce 12, raw nonce 12, x25519 eph 32 + nonce 12, passphrase salt 16 + nonce 12 (+ one 8-byte staging name)
  assert.deepEqual(sizes.filter((n) => n !== 8), [32, 16, 12, 12, 32, 12, 16, 12]);
  assert.equal(sizes.filter((n) => n === 8).length, 1);
  sizes.length = 0;
  const drbg = makeDrbg(Buffer.alloc(32, 5));
  await patched({ randomBytes: wrapped }, () => cc.createCapsule(args(drbg.rng)));
  assert.deepEqual(sizes, [8], 'with an injected rng, no key material is drawn from the system');
  assert.deepEqual(drbg.draws.map((d) => d.n), [32, 16, 12, 12, 32, 12, 16, 12]);
});

test('production code never contains a fixed/deterministic rng, and nothing in src/ or bin/ passes `rng` or reads the environment', () => {
  for (const f of PROD) {
    const src = strip(readFileSync(f, 'utf8'));
    const rel = relative(PKG, f);
    assert.ok(!/drbg|sha256-ctr|seed_hex|makeDrbg|fixedRng|testRng/i.test(src), `${rel}: deterministic randomness has no place in production code`);
    assert.ok(!/process\.env/.test(src), `${rel}: production code must not read the environment`);
    if (!/src[\\/](create|seal|crypto)\.mjs$/.test(f)) assert.ok(!/\brng\b/.test(src), `${rel}: only create/seal/crypto handle rng`);
  }
  // the CLI creates capsules without ever passing one
  const cli = strip(readFileSync(join(PKG, 'src/cli.mjs'), 'utf8'));
  assert.ok(!/\brng\b/.test(cli) && !/randomBytes\(32\)[^;]*rng/.test(cli));
  // the default is the system CSPRNG
  const crypto_ = readFileSync(join(PKG, 'src/crypto.mjs'), 'utf8');
  assert.match(crypto_, /export const systemRng = \(n\) => randomBytes\(n\);/);
  assert.match(readFileSync(join(PKG, 'src/seal.mjs'), 'utf8'), /checkedRng\(rng \?\? systemRng\)/);
});

test('(key, nonce) pairs are unique across a whole capsule: chunks (counter nonces), manifest and every wrap type', async () => {
  const records = [];
  const c = await patched({ createCipheriv: recordCiphers(records) }, () => makeCapsule({ kinds: ['raw', 'x25519', 'passphrase'] }));
  const chunks = c.header.chunks.count;
  assert.equal(records.length, chunks + 1 + 3, 'one AEAD per chunk + the manifest + one per wrap');
  assert.deepEqual(findReuse(records), [], 'no (key, nonce) pair was used twice');
  // chunk nonces are the documented counter: 4 zero bytes ‖ be64(i)
  const chunkIvs = records.slice(-0 || 0).map((r) => r.iv);
  for (let i = 0; i < chunks; i++) assert.ok(chunkIvs.includes(`00000000${i.toString(16).padStart(16, '0')}`), `nonce for chunk ${i}`);
  // random nonces (manifest + 3 wraps) are distinct
  const random = chunkIvs.filter((iv) => !iv.startsWith('00000000'));
  assert.equal(new Set(random).size, random.length);
  assert.equal(random.length, 4);
  // and two capsules of the same content never share a chunk key/nonce pair or any random nonce
  const records2 = [];
  await patched({ createCipheriv: recordCiphers(records2) }, () => makeCapsule({ kinds: ['raw'] }));
  assert.deepEqual(findReuse([...records.filter((r) => !r.iv.startsWith('00000000')), ...records2.filter((r) => !r.iv.startsWith('00000000'))]), []);
});

test('mutation check (nonce uniqueness): the SAME checker flags a mutant that reuses key and nonce', async () => {
  const mutant = [];
  await patched({ createCipheriv: recordCiphers(mutant, { constantKey: true, constantIv: true }) }, () => makeCapsule());
  const dupes = findReuse(mutant);
  assert.ok(dupes.length >= mutant.length - 1, 'the checker must catch a constant key+nonce mutant');
  // nonce-only mutant (per-chunk keys but a constant IV) stays safe because keys differ — the layered design the spec relies on
  const nonceOnly = [];
  await patched({ createCipheriv: recordCiphers(nonceOnly, { constantIv: true }) }, () => makeCapsule());
  assert.deepEqual(findReuse(nonceOnly), [], 'distinct per-chunk keys keep (key, nonce) unique even if a nonce repeats');
  // doctored list
  assert.equal(findReuse([{ key: 'a', iv: 'b' }, { key: 'a', iv: 'c' }, { key: 'a', iv: 'b' }]).length, 1);
});

test('production source: no Math.random, eval, new Function, require, dynamic import, child_process, vm, workers, or network modules; zero dependencies', () => {
  const banned = [
    [/\bMath\.random\b/, 'Math.random'], [/\beval\s*\(/, 'eval'], [/\bnew\s+Function\b/, 'new Function'], [/\brequire\s*\(/, 'require()'], [/\bimport\s*\(/, 'dynamic import()'],
    [/child_process|node:vm|worker_threads|node:cluster/, 'process/vm/worker modules'], [/node:(net|http|https|http2|dgram|tls|dns)\b/, 'network modules'],
    [/\bfetch\s*\(/, 'fetch'], [/XMLHttpRequest|WebSocket|EventSource/, 'browser network APIs'], [/\bglobalThis\.process\.binding\b/, 'process.binding'],
  ];
  for (const f of PROD) {
    const src = strip(readFileSync(f, 'utf8'));
    for (const [re, label] of banned) assert.ok(!re.test(src), `${relative(PKG, f)} uses ${label}`);
    for (const m of src.matchAll(/from\s+'([^']+)'/g)) assert.ok(m[1].startsWith('node:') || m[1].startsWith('.'), `${relative(PKG, f)} imports ${m[1]}`);
  }
  const pkg = JSON.parse(readFileSync(join(PKG, 'package.json'), 'utf8'));
  assert.equal(pkg.dependencies, undefined);
  assert.equal(pkg.devDependencies, undefined);
  assert.equal(pkg.scripts.test.includes('node --test'), true);
});

test('offline: a full create → verify → restore → CLI-free flow touches no network API', async () => {
  const hits = [];
  const orig = { connect: net.connect, createConnection: net.createConnection, lookup: dns.lookup, req: http.request, sreq: https.request, fetch: globalThis.fetch, resolve: dns.resolve };
  net.connect = net.createConnection = (...a) => { hits.push('net'); throw new Error('network'); };
  dns.lookup = (...a) => { hits.push('dns'); throw new Error('network'); };
  dns.resolve = (...a) => { hits.push('dns'); throw new Error('network'); };
  http.request = (...a) => { hits.push('http'); throw new Error('network'); };
  https.request = (...a) => { hits.push('https'); throw new Error('network'); };
  globalThis.fetch = (...a) => { hits.push('fetch'); throw new Error('network'); };
  try {
    const c = await makeCapsule({ kinds: ['raw', 'x25519', 'passphrase'] });
    assert.equal((await cc.verifyCapsule({ dir: c.dir, deep: { recipient: openerFor(c.k, 'passphrase') }, expectedOwnerPub: c.k.owner.publicKey })).ok, true);
    const res = await cc.restoreCapsule({ dir: c.dir, destDir: `${c.root}/restored`, recipient: openerFor(c.k, 'x25519'), hydrate: 'full', expectedOwnerPub: c.k.owner.publicKey });
    assert.equal(res.ok, true);
  } finally {
    Object.assign(net, { connect: orig.connect, createConnection: orig.createConnection });
    dns.lookup = orig.lookup; dns.resolve = orig.resolve; http.request = orig.req; https.request = orig.sreq; globalThis.fetch = orig.fetch;
  }
  assert.deepEqual(hits, []);
});

test('timing-safe comparison: ctEqual semantics, and no direct ===/!== on digests, ids, signatures or owner keys in production code', () => {
  assert.equal(ctEqual('abc', 'abc'), true);
  assert.equal(ctEqual('abc', 'abd'), false);
  assert.equal(ctEqual('abc', 'abcd'), false);
  assert.equal(ctEqual(Buffer.from('ab'), 'ab'), true);
  assert.equal(ctEqual(Buffer.alloc(0), ''), true);
  const sensitive = /\b(?:ct_sha256|capsule_id|capsuleId|sha256|owner_pub|agent_ref)\b\s*[!=]==|[!=]==\s*[\w.]*\b(?:ct_sha256|capsule_id|capsuleId|\.sha256|owner_pub|agent_ref)\b|(?:sha256hex?\([^)]*\)|\.digest\([^)]*\))\s*[!=]==|[!=]==\s*(?:sha256hex?\(|\w+\.digest\()/;
  for (const f of PROD) {
    const lines = strip(readFileSync(f, 'utf8')).split('\n');
    // a `typeof x !== 'string'` type check is not a comparison of secret-dependent bytes
    lines.forEach((l, i) => assert.ok(!sensitive.test(l.replace(/typeof\s+[\w.[\]]+\s*[!=]==\s*'[a-z]+'/g, '')), `${relative(PKG, f)}:${i + 1} compares a digest/id/key with ===: ${l.trim()}`));
  }
});

test('every source, test and tool file carries the SPDX line and the copyright line', () => {
  for (const f of [...filesIn(join(PKG, 'src')), ...filesIn(join(PKG, 'test')), ...filesIn(join(PKG, 'bin'), ['*']), ...filesIn(join(PKG, 'tools'), ['.mjs', '.py'])]) {
    const head = readFileSync(f, 'utf8').split('\n').slice(0, 4).join('\n');
// REUSE-IgnoreStart
    assert.match(head, /SPDX-License-Identifier: GPL-3\.0-or-later/, relative(PKG, f));
// REUSE-IgnoreEnd
    assert.match(head, /Copyright \(C\) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana/, relative(PKG, f));
  }
});

test('honest strings (law L6): production code and docs make no "permanent / guaranteed / zero-knowledge / unhackable" claims', () => {
  const claim = /\bpermanen(?:t|tly|ce)\b|\bguarantee[sd]?\b|zero[- ]knowledge|unhackable|unbreakable|military[- ]grade|100% secure|\bthe first\b/i;
  const docs = ['API.md', 'package.json'].map((n) => join(PKG, n)).filter((p) => { try { statSync(p); return true; } catch { return false; } });
  for (const f of [...PROD, ...docs]) {
    // comments may say "the first failure"; strings and docs may not make claims
    const text = PROD.includes(f) ? strip(readFileSync(f, 'utf8')) : readFileSync(f, 'utf8');
    const m = text.match(claim);
    assert.ok(!m, `${relative(PKG, f)} contains the claim "${m && m[0]}"`);
  }
  // the CLI says what is true
  assert.match(readFileSync(join(PKG, 'src/cli.mjs'), 'utf8'), /we cannot read or recover it/);
});
