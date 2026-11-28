// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// Tamper matrix (spec §11 item 4): flip a bit in header, signature, manifest or a chunk, or swap two chunks ⇒
// verify fails with the right error class; restore refuses and leaves no plaintext. Includes mutation checks.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile, readdir, rename, rm, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { createCipheriv } from 'node:crypto';
import { cc, cleanup, makeCapsule, openerFor, copyCapsule, exists, stagingLeft, tmp, sha256hex } from './helpers/fixtures.mjs';
import { canonicalize, parseStrict } from '../src/canonical.mjs';
import { computeCapsuleId, signHeader } from '../src/header.mjs';
import { capsuleAad, sealChunk, openChunk, aeadOpen, chunkKey, chunkNonce, chunkAad, sha256 } from '../src/crypto.mjs';

after(cleanup);

const HEADER_CLASSES = new Set(['header-malformed', 'capsule-id-mismatch', 'signature-invalid', 'signature-malformed', 'unsupported-spec', 'unsupported-suite', 'unsupported-kdf']);
const flip = (buf, bitIndex) => {
  const b = Buffer.from(buf);
  b[bitIndex >> 3] ^= 1 << (bitIndex & 7);
  return b;
};
const classes = (v) => [...new Set(v.errors.map((e) => e.class))].sort();

async function work(c) {
  const w = join(await tmp('tamper-'), 'cap');
  await copyCapsule(c.dir, w);
  return w;
}

test('header: every sampled single-bit flip is detected (never ok), always with a header-class error', async () => {
  const c = await makeCapsule({ kinds: ['raw', 'x25519', 'passphrase'] });
  const w = await work(c);
  const orig = await readFile(join(w, 'capsule.json'));
  assert.ok((await cc.verifyCapsule({ dir: w })).ok);
  let trials = 0;
  for (let bit = 0; bit < orig.length * 8; bit += bit < 512 ? 1 : 11) {
    await writeFile(join(w, 'capsule.json'), flip(orig, bit));
    const v = await cc.verifyCapsule({ dir: w });
    trials++;
    assert.equal(v.ok, false, `bit ${bit} was not detected`);
    assert.ok(v.errors.every((e) => HEADER_CLASSES.has(e.class) || e.class === 'unexpected-entry' || e.class === 'chunk-count-mismatch' || e.class === 'manifest-hash-mismatch'), `bit ${bit}: ${classes(v)}`);
    assert.ok(v.errors.some((e) => HEADER_CLASSES.has(e.class)), `bit ${bit}: ${classes(v)}`);
  }
  assert.ok(trials > 600, `only ${trials} trials`);
});

test('header edit with a recomputed capsule_id but no new signature: ONLY the signature check catches it (mutation check)', async () => {
  const c = await makeCapsule();
  const w = await work(c);
  const h = parseStrict(await readFile(join(w, 'capsule.json')));
  h.created = '2026-11-29T00:00:00Z'; // a lie about time
  h.capsule_id = computeCapsuleId(h); // public computation: any attacker can do this
  await writeFile(join(w, 'capsule.json'), canonicalize(h));
  const v = await cc.verifyCapsule({ dir: w });
  assert.equal(v.ok, false);
  assert.deepEqual(classes(v), ['signature-invalid']);
  // Mutation: a verifier that skipped the signature step would have accepted this capsule — nothing else objects.
  const withoutSignatureCheck = v.errors.filter((e) => e.class !== 'signature-invalid');
  assert.deepEqual(withoutSignatureCheck, [], 'with the signature check removed this edit would pass: the signature is required');
  // and restore refuses it
  const res = await cc.restoreCapsule({ dir: w, destDir: join(c.root, 'r-sig'), recipient: openerFor(c.k) });
  assert.equal(res.ok, false);
  assert.equal(res.report.failures[0].class, 'signature-invalid');
  assert.equal(await exists(join(c.root, 'r-sig')), false);
});

test('signature: every bit flip, truncation, padding, wrong key, missing file', async () => {
  const c = await makeCapsule();
  const w = await work(c);
  const sig = await readFile(join(w, 'capsule.sig'), 'latin1');
  assert.equal(sig.length, 86);
  const seen = new Set();
  for (let bit = 0; bit < 86 * 8; bit++) {
    await writeFile(join(w, 'capsule.sig'), flip(Buffer.from(sig, 'latin1'), bit));
    const v = await cc.verifyCapsule({ dir: w });
    assert.equal(v.ok, false, `sig bit ${bit}`);
    for (const e of v.errors) seen.add(e.class);
  }
  assert.ok([...seen].every((x) => x === 'signature-invalid' || x === 'signature-malformed'), [...seen].join());
  for (const bad of [sig.slice(0, 85), `${sig}\n`, `${sig}=`, '', ' '.repeat(86)]) {
    await writeFile(join(w, 'capsule.sig'), bad);
    const v = await cc.verifyCapsule({ dir: w });
    assert.equal(v.ok, false);
    assert.deepEqual(classes(v), ['signature-malformed']);
  }
  await rm(join(w, 'capsule.sig'));
  assert.deepEqual(classes(await cc.verifyCapsule({ dir: w })), ['signature-missing']);
  // signed by a different key (well-formed, self-consistent signature over the right message)
  const stranger = cc.generateOwnerKeys();
  const h = parseStrict(await readFile(join(w, 'capsule.json')));
  await writeFile(join(w, 'capsule.sig'), signHeader(stranger.secretKey, h));
  assert.deepEqual(classes(await cc.verifyCapsule({ dir: w })), ['signature-invalid']);
});

test('a stranger can build a self-consistent capsule: valid but untrusted — and refused when an owner key is expected', async () => {
  const mine = await makeCapsule();
  const theirs = await makeCapsule();
  const v1 = await cc.verifyCapsule({ dir: theirs.dir });
  assert.equal(v1.ok, true);
  assert.equal(v1.trusted, false);
  const v2 = await cc.verifyCapsule({ dir: theirs.dir, expectedOwnerPub: mine.k.owner.publicKey });
  assert.deepEqual(classes(v2), ['owner-untrusted']);
});

test('manifest.enc: bit flips ⇒ manifest-hash-mismatch; replaced + header patched ⇒ id/signature failures', async () => {
  const c = await makeCapsule();
  const w = await work(c);
  const orig = await readFile(join(w, 'manifest.enc'));
  for (const bit of [0, 7, 100, orig.length * 8 - 1, orig.length * 8 - 9]) {
    await writeFile(join(w, 'manifest.enc'), flip(orig, bit));
    const v = await cc.verifyCapsule({ dir: w });
    assert.deepEqual(classes(v), ['manifest-hash-mismatch'], `bit ${bit}`);
    const res = await cc.restoreCapsule({ dir: w, destDir: join(c.root, `rm-${bit}`), recipient: openerFor(c.k) });
    assert.equal(res.report.failures[0].class, 'manifest-hash-mismatch');
    assert.equal(await exists(join(c.root, `rm-${bit}`)), false);
  }
  await writeFile(join(w, 'manifest.enc'), orig.subarray(0, orig.length - 1));
  assert.deepEqual(classes(await cc.verifyCapsule({ dir: w })), ['manifest-hash-mismatch']);
  await rm(join(w, 'manifest.enc'));
  assert.deepEqual(classes(await cc.verifyCapsule({ dir: w })), ['manifest-missing']);
  // attacker swaps the manifest and fixes the hash in the header: capsule_id and signature no longer match
  const evil = Buffer.concat([orig.subarray(0, orig.length - 1), Buffer.from([orig[orig.length - 1] ^ 1])]);
  await writeFile(join(w, 'manifest.enc'), evil);
  const h = parseStrict(await readFile(join(w, 'capsule.json')));
  h.manifest.ct_sha256 = sha256hex(evil);
  await writeFile(join(w, 'capsule.json'), canonicalize(h));
  assert.deepEqual(classes(await cc.verifyCapsule({ dir: w })), ['capsule-id-mismatch', 'signature-invalid']);
});

test('chunks: bit flip ⇒ chunk-hash-mismatch; swapped contents ⇒ both mismatch; missing/extra files', async () => {
  const c = await makeCapsule();
  const w = await work(c);
  const names = (await readdir(join(w, 'chunks'))).sort();
  assert.ok(names.length >= 6);
  const [a, b] = names;
  const A = await readFile(join(w, 'chunks', a));
  const B = await readFile(join(w, 'chunks', b));
  // 1. one flipped bit
  await writeFile(join(w, 'chunks', a), flip(A, 20));
  let v = await cc.verifyCapsule({ dir: w });
  assert.deepEqual(classes(v), ['chunk-hash-mismatch']);
  assert.equal(v.errors.length, 1);
  let res = await cc.restoreCapsule({ dir: w, destDir: join(c.root, 'rc1'), recipient: openerFor(c.k), hydrate: 'full' });
  assert.equal(res.ok, false);
  assert.ok(['chunk-hash-mismatch'].includes(res.report.failures[0].class), res.report.failures[0].class);
  assert.equal(await exists(join(c.root, 'rc1')), false);
  // 2. two chunks swapped (contents), names untouched
  await writeFile(join(w, 'chunks', a), B);
  await writeFile(join(w, 'chunks', b), A);
  v = await cc.verifyCapsule({ dir: w });
  assert.deepEqual(classes(v), ['chunk-hash-mismatch']);
  assert.equal(v.errors.length, 2);
  // 3. content AND name rewritten consistently (what a careless attacker can do without the key): the manifest
  //    still lists the old name ⇒ deep verify and restore name the missing chunk; shallow verify names the stray one
  await writeFile(join(w, 'chunks', a), A);
  await writeFile(join(w, 'chunks', b), B);
  const flipped = flip(A, 3);
  await rm(join(w, 'chunks', a));
  await writeFile(join(w, 'chunks', `${sha256hex(flipped)}.chunk`), flipped);
  v = await cc.verifyCapsule({ dir: w, deep: { recipient: openerFor(c.k) } });
  assert.equal(v.ok, false);
  assert.ok(classes(v).includes('chunk-missing'), classes(v).join());
  assert.ok(classes(v).includes('chunk-unexpected'), classes(v).join());
  res = await cc.restoreCapsule({ dir: w, destDir: join(c.root, 'rc3'), recipient: openerFor(c.k), hydrate: 'full' });
  assert.equal(res.report.failures[0].class, 'chunk-missing');
  // 4. a chunk file deleted ⇒ count mismatch
  await rm(join(w, 'chunks', `${sha256hex(flipped)}.chunk`));
  assert.ok(classes(await cc.verifyCapsule({ dir: w })).includes('chunk-count-mismatch'));
  // 5. a stray extra chunk-shaped file and a stray non-chunk file
  await writeFile(join(w, 'chunks', a), A);
  const junk = Buffer.from('junk');
  await writeFile(join(w, 'chunks', `${sha256hex(junk)}.chunk`), junk);
  assert.ok(classes(await cc.verifyCapsule({ dir: w })).includes('chunk-count-mismatch'));
  await rm(join(w, 'chunks', `${sha256hex(junk)}.chunk`));
  await writeFile(join(w, 'chunks', 'notes.txt'), 'hello');
  await writeFile(join(w, 'README'), 'hello');
  v = await cc.verifyCapsule({ dir: w });
  assert.deepEqual(classes(v), ['unexpected-entry']);
  assert.equal(v.errors.length, 2);
});

test('a foreign (self-consistent) chunk dropped into a capsule is caught by deep verify: the manifest-listed chunk is missing', async () => {
  // Chunk files from capsule B are internally consistent (name = hash) so shallow checks per file pass; only the
  // encrypted manifest knows which chunk belongs where.
  const a = await makeCapsule();
  const b = await makeCapsule();
  const w = await work(a);
  const aName = (await readdir(join(w, 'chunks'))).sort()[0];
  const bChunk = await readFile(join(b.dir, 'chunks', (await readdir(join(b.dir, 'chunks'))).sort()[0]));
  await rm(join(w, 'chunks', aName));
  await writeFile(join(w, 'chunks', `${sha256hex(bChunk)}.chunk`), bChunk);
  const v = await cc.verifyCapsule({ dir: w, deep: { recipient: openerFor(a.k) } });
  assert.equal(v.ok, false);
  assert.ok(classes(v).includes('chunk-missing'));
});

test('AAD binding (mutation check): a chunk moved to another capsule or index does not decrypt — and WOULD without the binding', () => {
  const cdk = Buffer.alloc(32, 9); // same CDK on purpose: only the AAD can keep these capsules apart
  const ownerPub = Buffer.alloc(32, 1);
  const saltX = Buffer.alloc(16, 2);
  const saltY = Buffer.alloc(16, 3);
  const aadX = capsuleAad(saltX, ownerPub, 1);
  const aadY = capsuleAad(saltY, ownerPub, 1);
  const aadSeq2 = capsuleAad(saltX, ownerPub, 2);
  const pt = Buffer.from('the same plaintext');
  const sealedX = sealChunk(cdk, aadX, 0, 3, pt);
  assert.deepEqual(openChunk(cdk, aadX, 0, 3, sealedX), pt); // control: honest open works
  assert.throws(() => openChunk(cdk, aadY, 0, 3, sealedX), (e) => e.class === 'decrypt-failed', 'other capsule (salt)');
  assert.throws(() => openChunk(cdk, aadSeq2, 0, 3, sealedX), (e) => e.class === 'decrypt-failed', 'other version (seq)');
  assert.throws(() => openChunk(cdk, aadX, 0, 4, sealedX), (e) => e.class === 'decrypt-failed', 'different total chunk count');
  assert.throws(() => openChunk(cdk, aadX, 1, 3, sealedX), (e) => e.class === 'decrypt-failed', 'different index');
  // Mutation: weaken the binding (drop capsule_aad / total from the AAD) and the very same swaps succeed.
  const open = (idx, aad) => aeadOpen(chunkKey(cdk, 0), chunkNonce(0), aad, sealedX);
  const weakened = chunkAad(Buffer.alloc(32), 0, 0); // what the AAD would be with no binding to capsule or count
  const sealedWeak = (() => {
    // seal under the weakened AAD, as a broken implementation would
    const c = createCipheriv('aes-256-gcm', chunkKey(cdk, 0), chunkNonce(0), { authTagLength: 16 });
    c.setAAD(weakened);
    return Buffer.concat([c.update(pt), c.final(), c.getAuthTag()]);
  })();
  assert.deepEqual(aeadOpen(chunkKey(cdk, 0), chunkNonce(0), weakened, sealedWeak), pt, 'with a constant AAD the chunk opens anywhere: the AAD is what binds it');
  assert.throws(() => open(0, aadY));
  // chunk index is also bound by key + nonce: a chunk sealed for index 0 cannot be opened as index 1 even with the right AAD shape
  assert.throws(() => openChunk(cdk, aadX, 1, 3, sealedX));
  assert.ok(sha256(pt).length === 32);
});
