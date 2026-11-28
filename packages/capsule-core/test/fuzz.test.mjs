// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// Structured mutation fuzz of the attack surface that survives the signature: a hostile header or manifest that was
// RE-SIGNED / RE-ENCRYPTED with valid keys. Properties: verify/restore never throw; nothing is ever written outside
// destDir; an `ok` restore always yields exactly the original bytes; failures leave no staging directory.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { cc, cleanup, makeCapsule, openerFor, copyCapsule, snapshot, tmp, exists } from './helpers/fixtures.mjs';
import { canonicalize } from '../src/canonical.mjs';
import { computeCapsuleId, signHeader } from '../src/header.mjs';
import { capsuleAad, sealManifest, sha256hex } from '../src/crypto.mjs';
import { openCapsuleManifest } from '../src/engine.mjs';
import { fsSource } from '../src/source.mjs';
import { b64u } from '../src/bytes.mjs';

after(cleanup);

function prng(seed) {
  let x = seed >>> 0 || 1;
  return () => { x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0; return x / 0x100000000; };
}
const clone = (v) => JSON.parse(JSON.stringify(v));
const HOSTILE_VALUES = [null, 0, -1, 1, 2 ** 31, 2 ** 53, 'x', '', 'A'.repeat(200), [], {}, true, false, '../../etc/passwd', '/abs', 'core/../../x', [1], { a: 1 }, 'ff'.repeat(32), '0'.repeat(64), 'AAAA'];

function paths(obj, prefix = []) {
  const out = [];
  for (const [k, v] of Object.entries(obj)) {
    const p = [...prefix, Array.isArray(obj) ? Number(k) : k];
    out.push(p);
    if (v && typeof v === 'object') out.push(...paths(v, p));
  }
  return out;
}
function setAt(obj, p, val) { let o = obj; for (const k of p.slice(0, -1)) o = o[k]; if (val === undefined) { if (Array.isArray(o)) o.splice(p.at(-1), 1); else delete o[p.at(-1)]; } else o[p.at(-1)] = val; }

async function resignHeader(dir, k, header) {
  header.capsule_id = computeCapsuleId(header);
  await writeFile(join(dir, 'capsule.json'), canonicalize(header));
  await writeFile(join(dir, 'capsule.sig'), signHeader(k.owner.secretKey, header));
}

/** the properties every attempt must satisfy */
async function attempt(label, c, dir, parent, original, expectFrom = null) {
  const dest = join(parent, 'dest');
  let v;
  let res;
  try {
    v = await cc.verifyCapsule({ dir });
    const deep = await cc.verifyCapsule({ dir, deep: { recipient: openerFor(c.k) } });
    assert.equal(typeof deep.ok, 'boolean');
    res = await cc.restoreCapsule({ dir, destDir: dest, recipient: openerFor(c.k), hydrate: 'full' });
  } catch (e) {
    assert.fail(`${label}: threw ${e && e.class ? e.class : e}: ${e && e.message}`);
  }
  assert.equal(typeof v.ok, 'boolean', label);
  assert.ok(Array.isArray(v.errors), label);
  const entries = (await readdir(parent)).sort();
  assert.ok(entries.every((n) => n === 'dest' || n === 'cap'), `${label}: stray entries next to destDir: ${entries.join(',')}`);
  if (res.ok) {
    const snap = await snapshot(dest);
    delete snap['restore-report.json'];
    assert.deepEqual(snap, expectFrom ?? original, `${label}: an ok restore must reproduce exactly the declared bytes`);
  } else {
    assert.ok(res.report.failures.length > 0, label);
    assert.equal(await exists(dest), res.kept === true, `${label}: no destDir unless files were kept for a failed probe`);
  }
  return { res, v };
}

test('fuzz: hostile headers, re-signed with the real owner key (≈ 300 mutations): never throw, never escape, never restore different bytes', async () => {
  const base = await makeCapsule({ kinds: ['raw', 'x25519'] });
  const orig = await snapshot(join(base.root, 'src'));
  const header = JSON.parse(await readFile(join(base.dir, 'capsule.json'), 'utf8'));
  const rnd = prng(0xc0ffee);
  const all = paths(header).filter((p) => p[0] !== 'capsule_id');
  let tried = 0;
  let okRestores = 0;
  const work = await tmp('fz-h-');
  for (let i = 0; i < 300; i++) {
    const h = clone(header);
    const p = all[Math.floor(rnd() * all.length)];
    const r = rnd();
    if (r < 0.2) setAt(h, p, undefined);
    else if (r < 0.9) setAt(h, p, HOSTILE_VALUES[Math.floor(rnd() * HOSTILE_VALUES.length)]);
    else h[`extra${i}`] = HOSTILE_VALUES[i % HOSTILE_VALUES.length];
    const parent = join(work, `i${i}`);
    const dir = await copyCapsule(base.dir, join(parent, 'cap'));
    await resignHeader(dir, base.k, h);
    const { res } = await attempt(`header#${i} ${p.join('.')}`, base, dir, parent, orig);
    tried++;
    if (res.ok) okRestores++;
  }
  assert.equal(tried, 300);
  // benign mutations exist (e.g. `created`, wrap order): fuzz must not be a vacuous all-fail
  assert.ok(okRestores >= 1 && okRestores < tried / 3, `okRestores=${okRestores}`);
  // targeted benign mutation: a different but valid timestamp and a reordered wrap list still restore the same bytes
  const h = clone(header);
  h.created = '2026-12-01T00:00:00Z';
  h.wrapped_keys.reverse();
  const parent = join(work, 'benign');
  const dir = await copyCapsule(base.dir, join(parent, 'cap'));
  await resignHeader(dir, base.k, h);
  const { res } = await attempt('benign', base, dir, parent, orig);
  assert.equal(res.ok, true);
});

test('fuzz: hostile manifests, re-encrypted + re-signed with the real keys (≈ 300 mutations): never throw, no write outside destDir, an ok restore equals exactly what the manifest declares', async () => {
  const base = await makeCapsule({ kinds: ['raw'] });
  const orig = await snapshot(join(base.root, 'src'));
  const opened = await openCapsuleManifest(fsSource(base.dir), base.header, openerFor(base.k));
  const { manifest, cdk } = opened;
  const capAad = capsuleAad(b64u.decode(base.header.salt), b64u.decode(base.header.owner_pub), base.header.seq);
  const rnd = prng(0xfeed);
  const all = paths(manifest).filter((p) => !(p[0] === 'chunk_ct_sha256' && p.length > 1 && rnd() < 0.6));
  const work = await tmp('fz-m-');
  let okRestores = 0;
  for (let i = 0; i < 300; i++) {
    const m = clone(manifest);
    const p = all[Math.floor(rnd() * all.length)];
    const r = rnd();
    if (r < 0.2) setAt(m, p, undefined);
    else if (r < 0.9) setAt(m, p, HOSTILE_VALUES[Math.floor(rnd() * HOSTILE_VALUES.length)]);
    else m.files.push({ path: '../escape.txt', sha256: '0'.repeat(64), bytes: 0, group: 'rest', offset: 0, mode: 420 });
    let enc;
    try {
      enc = sealManifest(cdk, capAad, b64u.decode(base.header.manifest.nonce), canonicalize(m));
    } catch {
      continue; // the mutation is not even encodable as canonical JSON (e.g. undefined) — nothing to attack with
    }
    const h = clone(base.header);
    h.manifest.bytes = enc.length;
    h.manifest.ct_sha256 = sha256hex(enc);
    const parent = join(work, `i${i}`);
    const dir = await copyCapsule(base.dir, join(parent, 'cap'));
    await writeFile(join(dir, 'manifest.enc'), enc);
    await resignHeader(dir, base.k, h);
    // the manifest is authentic (re-encrypted and re-signed with the owner's keys): an ok restore must equal what IT declares,
    // byte for byte (sha-256 per path), with nothing extra and nothing outside destDir
    const declared = Array.isArray(m.files) && m.files.every((f) => f && typeof f === 'object')
      ? Object.fromEntries(m.files.map((f) => [f.path, f.sha256]))
      : { '<manifest has no usable file list: nothing may restore>': 'x' }; // never equals a snapshot, so an ok restore fails the test
    const { res } = await attempt(`manifest#${i} ${p.join('.')}`, base, dir, parent, orig, declared);
    if (res.ok) okRestores++;
  }
  cdk.fill(0);
  // some mutations are harmless (e.g. growth text) — restore may succeed, and then only with the original bytes
  assert.ok(okRestores < 300 / 3, `okRestores=${okRestores}`);
});

test('fuzz: random byte mutations of ANY capsule file (no key needed): shallow verify always fails; restore never succeeds with different bytes', async () => {
  const base = await makeCapsule({ kinds: ['raw'] });
  const orig = await snapshot(join(base.root, 'src'));
  const rnd = prng(0xbeef);
  const work = await tmp('fz-b-');
  const names = ['capsule.json', 'capsule.sig', 'manifest.enc', ...(await readdir(join(base.dir, 'chunks'))).map((n) => `chunks/${n}`)];
  for (let i = 0; i < 200; i++) {
    const parent = join(work, `i${i}`);
    const dir = await copyCapsule(base.dir, join(parent, 'cap'));
    const target = names[Math.floor(rnd() * names.length)];
    const buf = await readFile(join(dir, target));
    const n = 1 + Math.floor(rnd() * 3);
    for (let j = 0; j < n; j++) buf[Math.floor(rnd() * buf.length)] ^= 1 << Math.floor(rnd() * 8);
    await writeFile(join(dir, target), buf);
    const { res, v } = await attempt(`bytes#${i} ${target}`, base, dir, parent, orig);
    assert.equal(v.ok, false, `bytes#${i} ${target}: a modified file passed shallow verification`);
    assert.equal(res.ok, false, `bytes#${i} ${target}: a modified capsule restored`);
  }
});
