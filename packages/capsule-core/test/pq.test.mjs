// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// ohana-capsule/0.2 — post-quantum ready (hybrid X25519 + ML-KEM-768 wraps, hybrid Ed25519 + ML-DSA-65 signatures; both halves, always):
//   · the committed KNOWN-ANSWER vectors (spec/vectors/capsule-0.2/) verify, unwrap and restore here; every deterministic part is reproduced from the stream; the mutations are refused
//   · round trips: a hybrid owner seals a 0.2 capsule a hybrid recipient opens; a passphrase beside it; a wrong, a half-right and a foreign key are wrong-key; one flipped half is signature-invalid
//   · law L26 (i): a hybrid owner never writes an x25519-only wrap; a hybrid wrap needs a hybrid owner
//   · backward compatibility: 0.1 capsules still open and verify; a 0.1 capsule is `legacy` under its owner's hybrid bundle; a chain may step 0.1 → 0.2, never back
//   · performance is MEASURED here and printed (never typed into a document)
import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { randomBytes, createHash } from 'node:crypto';
import * as cc from '../src/index.mjs';
import { mldsaVerify, mlkemDecapsulate, loadPqSecretKey } from '../src/pq.mjs';
import { unwrapCdk } from '../src/wrap.mjs';
import { openCapsuleManifest } from '../src/engine.mjs';
import { VECTOR_DIR, sealKat, SEEDS, INPUTS, mlkemPkcs8Encodings } from '../tools/pq-vectors.mjs';
import { tmp, cleanup } from './helpers/fixtures.mjs';

after(cleanup);
const KAT = JSON.parse(readFileSync(join(VECTOR_DIR, 'kat-capsule.json'), 'utf8'));
const SIG = JSON.parse(readFileSync(join(VECTOR_DIR, 'kat-signature.json'), 'utf8'));
const hex = (h) => Buffer.from(h, 'hex');
const classes = (v) => [...new Set(v.errors.map((e) => e.class))].sort();
const AGENT = { slug: 'aria', name: 'Aria', born: '2026-11-28', lineage: ['shaka'] };

async function materialize(files, to) {
  await mkdir(join(to, 'chunks'), { recursive: true });
  await writeFile(join(to, 'capsule.json'), files['capsule.json']);
  await writeFile(join(to, 'capsule.sig'), files['capsule.sig'], 'latin1');
  await writeFile(join(to, 'manifest.enc'), Buffer.from(files['manifest.enc'], 'base64'));
  for (const [name, b64] of Object.entries(files.chunks)) await writeFile(join(to, 'chunks', `${name}.chunk`), Buffer.from(b64, 'base64'));
  return to;
}
async function srcTree(base) {
  const src = join(base, 'src');
  for (const f of INPUTS.tree) { await mkdir(join(src, f.path, '..'), { recursive: true }); await writeFile(join(src, f.path), f.utf8); }
  return src;
}
const katRecipient = () => cc.hybridRecipientFromSeeds({ x25519Secret: hex(KAT.keys.recipient_x25519_secret_hex), mlkem768Seed: hex(KAT.keys.recipient_mlkem768_seed_hex) });
const katOwner = () => cc.hybridOwnerFromSeeds({ ed25519Seed: hex(KAT.keys.owner_ed25519_seed_hex), mldsa65Seed: hex(KAT.keys.owner_mldsa65_seed_hex) });

describe('ohana-capsule/0.2 · known-answer vectors', { skip: cc.pqAvailable() ? false : 'this Node has no ML-KEM-768 / ML-DSA-65' }, () => {
  test('the KAT keys derive from their public seeds: the owner bundle, owner_id, the recipient bundle and its kid are the committed ones', () => {
    const o = katOwner();
    assert.deepEqual({ ...o.publicKeys }, KAT.keys.owner); assert.equal(o.ownerId, KAT.keys.owner_id);
    const r = katRecipient();
    assert.deepEqual({ ...r.publicKeys }, KAT.keys.recipient); assert.equal(r.kid, KAT.keys.recipient_kid);
    assert.equal(cc.ownerIdOf(KAT.keys.owner), KAT.keys.owner_id, 'owner_id = "oid1:" + b64u(sha256(canonical(bundle)))');
    assert.ok(KAT.keys.owner_id.startsWith('oid1:') && KAT.keys.owner_id.length === 48 && cc.isOwnerId(KAT.keys.owner_id), 'an owner_id is typed by its shape — never 43 characters like an Ed25519 key (PAʻA PQ-1)');
    assert.equal(cc.isOwnerId(KAT.keys.owner.ed25519_pub), false); assert.equal(cc.b64u.encode(cc.ownerIdBytes(KAT.keys.owner_id)), KAT.keys.owner_id.slice(5));
    assert.equal(cc.recipientKidOf(KAT.keys.recipient), KAT.keys.recipient_kid);
    assert.equal(r.mlkem768.export({ format: 'der', type: 'pkcs8' }).toString('hex'), KAT.keys.recipient_mlkem768_pkcs8_hex, 'the PKCS#8 the Python twin opens');
  });

  test('PQ-4: the ML-KEM-768 key in its three PKCS#8 encodings (seed-only · expandedKey-only · seed ‖ expanded = what the kit writes) — each imports here and opens the KAT; the hand-built DER equals OpenSSL\'s', async () => {
    const enc = KAT.keys.recipient_mlkem768_pkcs8_encodings;
    const built = mlkemPkcs8Encodings(katRecipient().mlkem768);
    assert.equal(built.seed_priv.toString('hex'), enc.seed_priv_hex); assert.equal(built.seed_only.toString('hex'), enc.seed_only_hex); assert.equal(built.priv_only.toString('hex'), enc.priv_only_hex);
    assert.equal(enc.seed_priv_hex, KAT.keys.recipient_mlkem768_pkcs8_hex, 'the kit writes seed ‖ expanded (OpenSSL 3.5 default, ml-kem.output_formats=seed-priv)');
    const dir = await materialize(KAT.capsule_files, await tmp('pq-enc'));
    const x = cc.x25519KeyFromSecret(hex(KAT.keys.recipient_x25519_secret_hex));
    for (const form of ['seed_only', 'priv_only', 'seed_priv']) {
      const k = loadPqSecretKey(hex(enc[`${form}_hex`]), 'ml-kem-768');
      const rec = new cc.HybridRecipientKey({ x25519: x, mlkem768: k });
      assert.deepEqual({ ...rec.publicKeys }, KAT.keys.recipient, `${form}: the same public bundle`);
      const r = await cc.restoreCapsule({ dir, destDir: await tmp(`pq-enc-${form}`), recipient: { type: cc.HYBRID_WRAP_TYPE, secretKey: rec }, expectedOwnerPub: KAT.keys.owner_id });
      assert.equal(r.ok, true, `${form}: ${JSON.stringify(r.report.failures)}`);
    }
  });

  test('PQ-6: the foreign (PQClean, not OpenSSL) vectors — pqcrypto\'s ML-DSA-65 signature verifies here; pqcrypto\'s ML-KEM-768 ciphertext decapsulates to the committed secret with the KAT key, and to something ELSE with another key', () => {
    const F = KAT.foreign; const msg = Buffer.from(SIG.message_utf8, 'utf8');
    assert.equal(mldsaVerify(Buffer.from(cc.b64u.decode(SIG.must_verify_foreign.mldsa65_pub)), msg, Buffer.from(cc.b64u.decode(SIG.must_verify_foreign.signature))), true, 'a second implementation signed, the reference verifies');
    assert.equal(mldsaVerify(Buffer.from(cc.b64u.decode(SIG.must_verify_foreign.mldsa65_pub)), Buffer.concat([msg, Buffer.from('.')]), Buffer.from(cc.b64u.decode(SIG.must_verify_foreign.signature))), false);
    assert.equal(mldsaVerify(Buffer.from(cc.b64u.decode(SIG.owner.mldsa65_pub)), msg, Buffer.from(cc.b64u.decode(SIG.must_verify_foreign.signature))), false, 'and not under the KAT owner\'s key');
    const ct = Buffer.from(cc.b64u.decode(F.kem_to_recipient.ciphertext_b64u));
    assert.equal(mlkemDecapsulate(katRecipient().mlkem768, ct).toString('hex'), F.kem_to_recipient.decapsulates_to_hex, 'PQClean encapsulated, OpenSSL decapsulates to the same 32 bytes');
    const other = cc.hybridRecipientFromSeeds({ x25519Secret: hex(KAT.wrong_keys.other_x25519_secret_hex), mlkem768Seed: hex(KAT.wrong_keys.other_mlkem768_seed_hex) });
    assert.equal(other.publicKeys.mlkem768_pub, KAT.wrong_keys.other_mlkem768_pub);
    assert.notEqual(mlkemDecapsulate(other.mlkem768, ct).toString('hex'), F.kem_to_recipient.decapsulates_to_hex, 'implicit rejection: another key yields another secret, never an error');
  });

  test('the committed capsule verifies (shallow + deep, owner_id anchor AND bundle anchor), says sig_alg hybrid, and restores every file', async () => {
    const dir = await materialize(KAT.capsule_files, await tmp('pq-kat'));
    const opener = { type: cc.HYBRID_WRAP_TYPE, secretKey: katRecipient() };
    const v = await cc.verifyCapsule({ dir, expectedOwnerPub: KAT.keys.owner_id, deep: { recipient: opener } });
    assert.deepEqual(v.errors, []); assert.equal(v.trusted, true); assert.equal(v.sig_alg, cc.HYBRID_SIG_ALG); assert.equal(v.legacy, false);
    assert.equal(v.header.capsule_id, KAT.expected.capsule_id);
    assert.deepEqual(v.header.wrapped_keys.map((w) => w.type), KAT.expected.wrap_types);
    const v2 = await cc.verifyCapsule({ dir, expectedOwnerPub: KAT.keys.owner });
    assert.equal(v2.trusted, true, 'the bundle anchors too');
    const v3 = await cc.verifyCapsule({ dir, expectedOwnerPub: KAT.keys.owner.ed25519_pub });
    assert.deepEqual(classes(v3), ['owner-untrusted'], 'the Ed25519 half alone is not the owner of a 0.2 capsule');
    const r = await cc.restoreCapsule({ dir, destDir: await tmp('pq-kat-dest'), recipient: opener, expectedOwnerPub: KAT.keys.owner_id, hydrate: 'full' });
    assert.equal(r.ok, true, JSON.stringify(r.report.failures)); assert.equal(r.report.spec, cc.SPEC_02); assert.equal(r.trusted, true);
    for (const [path, sha] of Object.entries(KAT.expected.files)) assert.equal(createHash('sha256').update(await readFile(join(r.destDir, path))).digest('hex'), sha, path);
    const rp = await cc.restoreCapsule({ dir, destDir: await tmp('pq-kat-dest2'), recipient: { type: 'passphrase', passphrase: KAT.keys.passphrase }, expectedOwnerPub: KAT.keys.owner_id });
    assert.equal(rp.ok, true, 'the passphrase wrap beside the hybrid one still opens (symmetric wraps are unchanged)');
  });

  test('every DETERMINISTIC part of the KAT is reproduced from the sha256-ctr stream; kem_ct, the hybrid ct, the signature and the capsule_id differ by design', async () => {
    const again = await sealKat(await tmp('pq-kat-again'));
    const a = again.header; const b = JSON.parse(KAT.capsule_files['capsule.json']);
    assert.equal(a.salt, b.salt); assert.deepEqual(a.manifest, b.manifest); assert.equal(a.agent_ref, b.agent_ref); assert.deepEqual(a.owner, b.owner); assert.equal(a.owner_id, b.owner_id);
    assert.deepEqual(a.wrapped_keys.find((w) => w.type === 'passphrase'), b.wrapped_keys.find((w) => w.type === 'passphrase'));
    const ha = a.wrapped_keys.find((w) => w.type === cc.HYBRID_WRAP_TYPE); const hb = b.wrapped_keys.find((w) => w.type === cc.HYBRID_WRAP_TYPE);
    assert.equal(ha.eph, hb.eph); assert.equal(ha.nonce, hb.nonce);
    assert.notEqual(ha.kem_ct, hb.kem_ct, 'ML-KEM encapsulation draws inside OpenSSL'); assert.notEqual(ha.ct, hb.ct); assert.notEqual(again.sig, KAT.expected.capsule_sig, 'hedged ML-DSA signing'); assert.notEqual(a.capsule_id, b.capsule_id);
    assert.deepEqual(again.draws.map((d) => d.n), KAT.rng.draws.map((d) => d.n), 'the draw order: cdk, salt, manifest nonce, hybrid eph + nonce, passphrase salt + nonce');
    assert.deepEqual(again.draws.map((d) => d.hex), KAT.rng.draws.map((d) => d.hex));
  });

  /** Apply one committed `negative` mutation to the KAT files → { files, header } (shared with the browser and Python tests in spirit: the same ops, the same classes). */
  function mutate(n) {
    const base = KAT.capsule_files;
    const sigRaw = Buffer.from(cc.b64u.decode(base['capsule.sig']));
    const flip = (off) => { const s = Buffer.from(sigRaw); s[off] ^= 1; return cc.b64u.encode(s); };
    const header = JSON.parse(base['capsule.json']);
    const withHeader = (h) => ({ ...base, 'capsule.json': cc.canonicalize(h).toString('utf8') });
    const hybridOf = (h) => h.wrapped_keys.find((x) => x.type === cc.HYBRID_WRAP_TYPE);
    let files = base; let h = structuredClone(header);
    if (n.op === 'flip-sig-ed25519' || n.op === 'flip-sig-mldsa65') files = { ...base, 'capsule.sig': flip(n.byte) };
    else if (n.op === 'truncate-sig-to-86') files = { ...base, 'capsule.sig': base['capsule.sig'].slice(0, 86) };
    else if (n.op === 'truncate-sig-by-one') files = { ...base, 'capsule.sig': base['capsule.sig'].slice(0, -1) };
    else if (n.op === 'splice-mldsa65-from-other-message') files = { ...base, 'capsule.sig': n.signature };
    else if (n.op === 'swap-owner-id') { h.owner_id = 'oid1:' + cc.b64u.encode(randomBytes(32)); files = withHeader(h); }
    else if (n.op === 'drop-mldsa65-pub-to-0.1-shape') { h.owner_pub = h.owner.ed25519_pub; delete h.owner; delete h.owner_id; delete h.sig_alg; files = withHeader(h); }
    else if (n.op === 'transplant-hybrid-wrap') { h.wrapped_keys[h.wrapped_keys.indexOf(hybridOf(h))] = { ...n.record }; files = withHeader(h); }
    else if (n.op === 'relabel-kid') { hybridOf(h).kid = n.kid; files = withHeader(h); }
    else if (n.op === 'foreign-kem-ct') { hybridOf(h).kem_ct = n.kem_ct; files = withHeader(h); }
    else if (n.op === 'flip-kem-ct') {
      const w = hybridOf(h); const ct = Buffer.from(cc.b64u.decode(w.kem_ct)); ct[n.byte] ^= 1; w.kem_ct = cc.b64u.encode(ct);
      // re-seal the header honestly (we hold the owner's seeds): the wrap record changed, the id and signature follow — only the unwrap must fail
      h.capsule_id = createHash('sha256').update(cc.canonicalize((({ capsule_id, ...rest }) => rest)(h))).digest('hex');
      const sig = cc.signDetached(katOwner(), Buffer.concat([Buffer.from(`${cc.SPEC_02}/sig\n`), cc.canonicalize(h)]));
      files = { ...base, 'capsule.json': cc.canonicalize(h).toString('utf8'), 'capsule.sig': sig };
    } else throw new Error(`unknown negative op ${n.op}: the test must learn it`);
    return { files, header: JSON.parse(files['capsule.json']) };
  }

  test('negative: each committed mutation is refused with the documented class — in place (verify + restore) AND, for the wrap mutations, at the DATA LAYER (the right key unwraps the mutated record: a transplant yields a key the manifest refuses, a relabelled kid or a foreign ciphertext yields none)', async () => {
    assert.equal(KAT.negative.length, 11, 'six of the first KAT, five of PAʻA PQ-6');
    for (const n of KAT.negative) {
      const { files, header } = mutate(n);
      const dir = await materialize(files, await tmp(`pq-neg-${n.op}`));
      if (n.expect) assert.deepEqual(classes(await cc.verifyCapsule({ dir, expectedOwnerPub: KAT.keys.owner_id })), n.expect, n.op);
      if (n.expect_detail) { const d = cc.verifyDetachedDetail(KAT.keys.owner, Buffer.concat([Buffer.from(`${cc.SPEC_02}/sig\n`), cc.canonicalize(header)]), files['capsule.sig']); for (const [k, v] of Object.entries(n.expect_detail)) assert.equal(d[k], v, `${n.op}: ${k}`); }
      if (n.expect_restore) {
        const r = await cc.restoreCapsule({ dir, destDir: await tmp(`pq-neg-dest-${n.op}`), recipient: { type: cc.HYBRID_WRAP_TYPE, secretKey: katRecipient() }, expectedOwnerPub: KAT.keys.owner_id });
        assert.equal(r.ok, false); assert.deepEqual(r.report.failures.map((f) => f.class), n.expect_restore, n.op); assert.equal(r.destDir, null, 'nothing written');
      }
      if (n.expect_unwrap) {
        // the data layer alone, with the RIGHT hybrid key: no signature check hides what the wrap record does
        const source = async (rel) => (rel === 'manifest.enc' ? Buffer.from(files['manifest.enc'], 'base64') : null);
        await assert.rejects(openCapsuleManifest(source, header, { type: cc.HYBRID_WRAP_TYPE, secretKey: katRecipient() }), (e) => e.class === n.expect_unwrap, `${n.op}: data layer → ${n.expect_unwrap}`);
        if (n.expect_unwrap === 'manifest-decrypt-failed') {
          const cdk = await unwrapCdk(header.wrapped_keys, { type: cc.HYBRID_WRAP_TYPE, secretKey: katRecipient() });
          assert.equal(cdk.length, 32, 'the transplanted record DOES unwrap — to capsule B\'s key, which is why the manifest must be the check');
          cdk.fill(0);
        } else await assert.rejects(unwrapCdk(header.wrapped_keys, { type: cc.HYBRID_WRAP_TYPE, secretKey: katRecipient() }), (e) => e.class === 'wrong-key', n.op);
      }
    }
  });

  test('wrong keys: a foreign hybrid key, the right X25519 half with another ML-KEM half, and the reverse are all wrong-key — both secrets are needed', async () => {
    const dir = await materialize(KAT.capsule_files, await tmp('pq-kat-wk'));
    const good = katRecipient();
    const wrong = [
      ['foreign', cc.hybridRecipientFromSeeds({ x25519Secret: hex(KAT.wrong_keys.other_x25519_secret_hex), mlkem768Seed: hex(KAT.wrong_keys.other_mlkem768_seed_hex) })],
      ['right x25519, other ml-kem', new cc.HybridRecipientKey({ x25519: good.x25519, mlkem768: cc.hybridRecipientFromSeeds({ x25519Secret: hex(KAT.wrong_keys.other_x25519_secret_hex), mlkem768Seed: hex(KAT.wrong_keys.other_mlkem768_seed_hex) }).mlkem768 })],
      ['other x25519, right ml-kem', new cc.HybridRecipientKey({ x25519: cc.x25519KeyFromSecret(hex(KAT.wrong_keys.other_x25519_secret_hex)), mlkem768: good.mlkem768 })],
    ];
    for (const [label, k] of wrong) {
      const r = await cc.restoreCapsule({ dir, destDir: await tmp('pq-wk-' + label.replace(/\W+/g, '-')), recipient: { type: cc.HYBRID_WRAP_TYPE, secretKey: k }, expectedOwnerPub: KAT.keys.owner_id });
      assert.equal(r.ok, false, label); assert.deepEqual(r.report.failures.map((f) => f.class), ['wrong-key'], label); assert.equal(r.destDir, null, 'nothing written');
    }
  });

  test('signature KAT: the committed hybrid signature verifies; each committed mutation is refused and names the half that failed; the legacy Ed25519 signature is its own thing', () => {
    const msg = Buffer.from(SIG.message_utf8, 'utf8');
    assert.equal(SIG.signature.length, cc.HYBRID_SIG_CHARS);
    assert.deepEqual(cc.verifyDetachedDetail(SIG.owner, msg, SIG.signature), { ok: true, alg: cc.HYBRID_SIG_ALG, ed25519: true, mldsa65: true });
    assert.equal(cc.ownerIdOf(SIG.owner), SIG.owner_id);
    for (const m of SIG.must_refuse) {
      const d = cc.verifyDetachedDetail(m.against === 'owner_id' ? SIG.owner_id : SIG.owner, msg, m.signature);
      assert.equal(d.ok, false, m.case);
      for (const [k, v] of Object.entries(m.expect)) assert.equal(d[k], v, `${m.case}: ${k}`);
    }
    assert.deepEqual(cc.verifyDetachedDetail(SIG.legacy.ed25519_pub, msg, SIG.legacy.signature), { ok: true, alg: 'ed25519', ed25519: true, mldsa65: null });
    assert.equal(cc.verifyDetached(SIG.owner, msg, SIG.legacy.signature), false, 'an Ed25519-only signature never passes under the hybrid bundle');
    assert.equal(SIG.must_verify_foreign.expect.ok, true); assert.equal(SIG.must_verify_foreign.signature_bytes, cc.MLDSA.signatureBytes);
  });

  test('PQ-1 regression: a classical (0.1) artifact is NEVER vouched for by a hybrid owner_id — the owner_id\'s shape cannot be a 0.1 owner_pub (header-malformed when forced), its digest cannot stand in as one (owner-untrusted), and the bundle\'s own Ed25519 half under the owner_id is owner-untrusted too', async () => {
    const base = await tmp('pq-1'); const src = await srcTree(base);
    const o = katOwner(); const digest43 = KAT.keys.owner_id.slice(5);
    // (a) a 0.1 capsule signed by the bundle's own Ed25519 half: under the owner_id it is refused; under the bundle it is legacy; under the Ed25519 key it is a plain 0.1 capsule
    const c1 = await cc.createCapsule({ srcDir: src, outDir: join(base, 'c1'), agent: AGENT, policy: { allow: ['core/**'] }, recipients: [{ type: 'passphrase', kid: 'p', passphrase: 'x' }], ownerSecretKey: o.ed25519, refKey: randomBytes(32) });
    assert.deepEqual(classes(await cc.verifyCapsule({ dir: c1.dir, expectedOwnerPub: KAT.keys.owner_id })), ['owner-untrusted']);
    assert.equal((await cc.verifyCapsule({ dir: c1.dir, expectedOwnerPub: KAT.keys.owner })).legacy, true);
    assert.equal((await cc.verifyCapsule({ dir: c1.dir, expectedOwnerPub: KAT.keys.owner.ed25519_pub })).trusted, true);
    // (b) PAʻA's attack shape: a 0.1 header whose owner_pub IS the owner_id's 32-byte digest (what a Shor-era forger would sign for) — under the owner_id anchor it is owner-untrusted, whatever the signature says
    const h = JSON.parse(await readFile(join(c1.dir, 'capsule.json'), 'utf8'));
    h.owner_pub = digest43; h.capsule_id = createHash('sha256').update(cc.canonicalize((({ capsule_id, ...rest }) => rest)(h))).digest('hex');
    const forged = join(base, 'forged'); await mkdir(join(forged, 'chunks'), { recursive: true });
    await writeFile(join(forged, 'capsule.json'), cc.canonicalize(h)); await writeFile(join(forged, 'capsule.sig'), 'A'.repeat(86)); await writeFile(join(forged, 'manifest.enc'), Buffer.alloc(h.manifest.bytes));
    const v = await cc.verifyCapsule({ dir: forged, expectedOwnerPub: KAT.keys.owner_id });
    assert.ok(classes(v).includes('owner-untrusted'), `the digest is not the owner: ${classes(v)}`); assert.equal(v.trusted, false);
    // (c) the owner_id itself can never be a 0.1 owner_pub: forced into a 0.1 header it is header-malformed
    h.owner_pub = KAT.keys.owner_id; await writeFile(join(forged, 'capsule.json'), cc.canonicalize(h));
    assert.ok(classes(await cc.verifyCapsule({ dir: forged, expectedOwnerPub: KAT.keys.owner_id })).includes('header-malformed'));
    // (d) and a 0.2 capsule is never vouched for by an Ed25519 key, not even the bundle's own half
    const dir = await materialize(KAT.capsule_files, await tmp('pq-1-kat'));
    assert.deepEqual(classes(await cc.verifyCapsule({ dir, expectedOwnerPub: KAT.keys.owner.ed25519_pub })), ['owner-untrusted']);
  });
});

describe('ohana-capsule/0.2 · round trips, law L26 (i), and 0.1 compatibility', { skip: cc.pqAvailable() ? false : 'this Node has no ML-KEM-768 / ML-DSA-65' }, () => {
  test('a hybrid owner seals a 0.2 capsule for a hybrid recipient; the header carries sig_alg, owner, owner_id and no owner_pub; one flipped half of the signature is signature-invalid', async () => {
    const base = await tmp('pq-rt'); const src = await srcTree(base);
    const owner = cc.generateOwnerKeys({ pq: true }); const rec = cc.generateHybridRecipient();
    assert.equal(owner.alg, cc.HYBRID_SIG_ALG); assert.equal(owner.publicKey.length, 48); assert.ok(owner.publicKey.startsWith('oid1:')); assert.equal(cc.publicKeyOf(owner.secretKey), owner.publicKey);
    const made = await cc.createCapsule({ srcDir: src, outDir: join(base, 'out'), agent: AGENT, policy: { allow: ['core/**'] }, recipients: [{ type: cc.HYBRID_WRAP_TYPE, kid: rec.kid, ...rec.keys }], ownerSecretKey: owner.secretKey, refKey: randomBytes(32) });
    const h = made.header;
    assert.equal(h.spec, cc.SPEC_02); assert.equal(h.sig_alg, cc.HYBRID_SIG_ALG); assert.deepEqual(h.owner, owner.keys); assert.equal(h.owner_id, owner.publicKey); assert.equal('owner_pub' in h, false);
    assert.equal(h.wrapped_keys[0].type, cc.HYBRID_WRAP_TYPE); assert.equal(cc.b64u.decode(h.wrapped_keys[0].kem_ct).length, cc.MLKEM.ciphertextBytes);
    const sig = await readFile(join(made.dir, 'capsule.sig'), 'latin1'); assert.equal(sig.length, cc.HYBRID_SIG_CHARS);
    const raw = Buffer.from(cc.b64u.decode(sig));
    for (const [off, half] of [[0, 'ed25519'], [64 + 7, 'ml-dsa-65']]) {
      const bad = Buffer.from(raw); bad[off] ^= 0x80; await writeFile(join(made.dir, 'capsule.sig'), cc.b64u.encode(bad));
      const v = await cc.verifyCapsule({ dir: made.dir, expectedOwnerPub: owner.publicKey });
      assert.deepEqual(classes(v), ['signature-invalid'], half); assert.match(v.errors[0].message, half === 'ed25519' ? /ed25519 FAILED, ml-dsa-65 ok/ : /ed25519 ok, ml-dsa-65 FAILED/);
    }
    await writeFile(join(made.dir, 'capsule.sig'), sig);
    const r = await cc.restoreCapsule({ dir: made.dir, destDir: join(base, 'dest'), recipient: { type: cc.HYBRID_WRAP_TYPE, secretKey: rec.secretKey }, expectedOwnerPub: owner.publicKey, hydrate: 'full' });
    assert.equal(r.ok, true); assert.equal(r.report.files_restored, 2);
    // the two halves may also be handed over as PKCS#8 bytes
    const pk = rec.exportSecretPkcs8();
    const r2 = await cc.restoreCapsule({ dir: made.dir, destDir: join(base, 'dest2'), recipient: { type: cc.HYBRID_WRAP_TYPE, x25519SecretKey: pk.x25519, mlkem768SecretKey: pk.mlkem768 }, expectedOwnerPub: owner.publicKey });
    assert.equal(r2.ok, true);
  });

  test('law L26 (i): a hybrid owner refuses an x25519-only recipient (bad-recipient); a hybrid recipient needs a hybrid owner (bad-options); passphrase and raw wraps stay allowed', async () => {
    const base = await tmp('pq-l26'); const src = await srcTree(base);
    const owner = cc.generateOwnerKeys({ pq: true });
    const common = { srcDir: src, outDir: join(base, 'out'), agent: AGENT, policy: { allow: ['core/**'] }, refKey: randomBytes(32) };
    await assert.rejects(cc.createCapsule({ ...common, ownerSecretKey: owner.secretKey, recipients: [{ type: 'x25519', kid: 'old', publicKey: cc.generateX25519().publicKey }] }), (e) => e.class === 'bad-recipient' && /never x25519 alone/.test(e.message));
    await assert.rejects(cc.createCapsule({ ...common, ownerSecretKey: cc.generateOwnerKeys().secretKey, recipients: [{ type: cc.HYBRID_WRAP_TYPE, kid: 'h', ...cc.generateHybridRecipient().keys }] }), (e) => e.class === 'bad-options');
    const ok = await cc.createCapsule({ ...common, ownerSecretKey: owner.secretKey, recipients: [{ type: 'passphrase', kid: 'p', passphrase: 'x' }, { type: 'raw', kid: 'r', key: randomBytes(32) }] });
    assert.deepEqual(ok.header.wrapped_keys.map((w) => w.type), ['passphrase', 'raw']);
  });

  test('0.1 stays: a classical capsule verifies and restores exactly as before; under its owner\'s hybrid bundle it is `legacy: true`; under the bundle\'s owner_id alone it is owner-untrusted; a 0.2 successor may follow a 0.1 predecessor, never the reverse', async () => {
    const base = await tmp('pq-compat'); const src = await srcTree(base);
    const pq = cc.generateOwnerKeys({ pq: true });
    const ed = pq.secretKey.ed25519; // the same Ed25519 key as the bundle's classical half: an owner before and after the upgrade
    const refKey = randomBytes(32);
    const c1 = await cc.createCapsule({ srcDir: src, outDir: join(base, 'out'), agent: AGENT, policy: { allow: ['core/**'] }, recipients: [{ type: 'passphrase', kid: 'p', passphrase: 'x' }], ownerSecretKey: ed, refKey });
    assert.equal(c1.header.spec, cc.SPEC);
    let v = await cc.verifyCapsule({ dir: c1.dir, expectedOwnerPub: pq.keys.ed25519_pub }); assert.equal(v.trusted, true); assert.equal(v.sig_alg, 'ed25519'); assert.equal(v.legacy, false);
    v = await cc.verifyCapsule({ dir: c1.dir, expectedOwnerPub: pq.keys }); assert.equal(v.trusted, true); assert.equal(v.legacy, true, 'the bundle anchors its own pre-upgrade capsule, and says so');
    v = await cc.verifyCapsule({ dir: c1.dir, expectedOwnerPub: pq.publicKey }); assert.deepEqual(classes(v), ['owner-untrusted']);
    const c2 = await cc.createCapsule({ srcDir: src, outDir: join(base, 'out'), agent: AGENT, policy: { allow: ['core/**'] }, recipients: [{ type: 'passphrase', kid: 'p', passphrase: 'x' }], ownerSecretKey: pq.secretKey, refKey, seq: 2, previous: c1.capsuleId });
    v = await cc.verifyCapsule({ dir: c2.dir, previousDir: c1.dir, expectedOwnerPub: pq.keys }); assert.deepEqual(v.errors, []); assert.equal(v.trusted, true);
    v = await cc.verifyCapsule({ dir: c2.dir, previousDir: c1.dir, expectedOwnerPub: pq.publicKey }); assert.deepEqual(classes(v), ['previous-invalid'], 'the owner_id alone cannot vouch for the 0.1 predecessor');
    const c3 = await cc.createCapsule({ srcDir: src, outDir: join(base, 'out3'), agent: AGENT, policy: { allow: ['core/**'] }, recipients: [{ type: 'passphrase', kid: 'p', passphrase: 'x' }], ownerSecretKey: ed, refKey, seq: 3, previous: c2.capsuleId });
    v = await cc.verifyCapsule({ dir: c3.dir, previousDir: c2.dir, expectedOwnerPub: pq.keys }); assert.deepEqual(classes(v), ['previous-mismatch'], 'no downgrade after a 0.2 capsule');
    const r = await cc.restoreCapsule({ dir: c1.dir, destDir: join(base, 'd1'), recipient: { type: 'passphrase', passphrase: 'x' }, expectedOwnerPub: pq.keys }); assert.equal(r.ok, true); assert.equal(r.report.spec, cc.SPEC);
    // PQ-2: once the upgraded owner closes the classical door (acceptLegacy: false) the bundle vouches for 0.2 only — the pre-upgrade capsule is owner-untrusted in verify, restore and the header drill
    v = await cc.verifyCapsule({ dir: c1.dir, expectedOwnerPub: pq.keys, acceptLegacy: false }); assert.deepEqual(classes(v), ['owner-untrusted']); assert.equal(v.trusted, false); assert.match(v.errors[0].message, /acceptLegacy is off/);
    const rr = await cc.restoreCapsule({ dir: c1.dir, destDir: join(base, 'd2'), recipient: { type: 'passphrase', passphrase: 'x' }, expectedOwnerPub: pq.keys, acceptLegacy: false }); assert.equal(rr.ok, false); assert.equal(rr.report.failures[0].class, 'owner-untrusted'); assert.equal(rr.destDir, null);
    assert.equal((await cc.inspectCapsuleHeader({ dir: c1.dir, expectedOwnerPub: pq.keys, acceptLegacy: false })).trusted, false);
    assert.equal((await cc.verifyCapsule({ dir: c2.dir, expectedOwnerPub: pq.keys, acceptLegacy: false })).trusted, true, 'the 0.2 capsule is untouched by the policy');
    await assert.rejects(cc.verifyCapsule({ dir: c1.dir, expectedOwnerPub: pq.keys, acceptLegacy: 'no' }), (e) => e.class === 'bad-options');
  });

  test('the anchor forms are TYPED BY SHAPE: an owner_id string, a bundle (0.2); an Ed25519 string or 32 bytes (0.1 only); a PRIVATE HybridSigningKey is refused (pass .publicKeys); junk is bad-options (never "no anchor")', async () => {
    const base = await tmp('pq-anchor'); const src = await srcTree(base);
    const pq = cc.generateOwnerKeys({ pq: true });
    const made = await cc.createCapsule({ srcDir: src, outDir: join(base, 'out'), agent: AGENT, policy: { allow: ['core/**'] }, recipients: [{ type: 'passphrase', kid: 'p', passphrase: 'x' }], ownerSecretKey: pq.secretKey, refKey: randomBytes(32) });
    for (const a of [pq.publicKey, pq.keys, pq.secretKey.publicKeys]) assert.equal((await cc.verifyCapsule({ dir: made.dir, expectedOwnerPub: a })).trusted, true);
    for (const a of [pq.keys.ed25519_pub, Buffer.from(cc.b64u.decode(pq.keys.ed25519_pub))]) assert.deepEqual(classes(await cc.verifyCapsule({ dir: made.dir, expectedOwnerPub: a })), ['owner-untrusted'], 'an Ed25519 key anchors no 0.2 capsule');
    await assert.rejects(cc.verifyCapsule({ dir: made.dir, expectedOwnerPub: pq.secretKey }), (e) => e.class === 'bad-options' && /PRIVATE/.test(e.message), 'PQ-9: a secret key is not a trust anchor');
    for (const junk of ['short', 42, { ed25519_pub: pq.keys.ed25519_pub }, { ed25519_pub: 'x', mldsa65_pub: 'y' }, Buffer.alloc(31), Buffer.from(cc.b64u.decode(pq.publicKey.slice(5))).subarray(0, 32).toString('hex'), 'oid1:' + 'x'.repeat(43), 'oid2:' + pq.publicKey.slice(5)]) {
      await assert.rejects(cc.verifyCapsule({ dir: made.dir, expectedOwnerPub: junk }), (e) => e.class === 'bad-options' && /anchor malformed|PRIVATE/.test(e.message), JSON.stringify(junk));
    }
  });

  test('performance, MEASURED (printed for docs/PQ.md; never typed): hybrid keygen · sign · verify · encapsulate · decapsulate vs their classical halves', () => {
    const N = 50;
    const ms = (fn, n = N) => { const t0 = process.hrtime.bigint(); for (let i = 0; i < n; i++) fn(); return Number(process.hrtime.bigint() - t0) / 1e6 / n; };
    const msg = Buffer.alloc(4096, 7);
    const pq = cc.generateOwnerKeys({ pq: true }); const ed = cc.generateOwnerKeys();
    const sigH = cc.signDetached(pq.secretKey, msg); const sigE = cc.signDetached(ed.secretKey, msg);
    const rec = cc.generateHybridRecipient();
    const out = {
      keygen_hybrid_owner_ms: ms(() => cc.generateOwnerKeys({ pq: true }), 20), keygen_ed25519_ms: ms(() => cc.generateOwnerKeys(), 20),
      sign_hybrid_ms: ms(() => cc.signDetached(pq.secretKey, msg)), sign_ed25519_ms: ms(() => cc.signDetached(ed.secretKey, msg)),
      verify_hybrid_ms: ms(() => cc.verifyDetached(pq.keys, msg, sigH)), verify_ed25519_ms: ms(() => cc.verifyDetached(ed.publicKey, msg, sigE)),
      sizes: { hybrid_sig_bytes: cc.HYBRID_SIG_BYTES, ed25519_sig_bytes: 64, mldsa65_pub_bytes: cc.MLDSA.publicBytes, mlkem768_pub_bytes: cc.MLKEM.publicBytes, mlkem768_ct_bytes: cc.MLKEM.ciphertextBytes },
    };
    void rec;
    console.log('PQ-PERF ' + JSON.stringify(out));
    assert.ok(out.verify_hybrid_ms < 50 && out.sign_hybrid_ms < 50, 'hybrid operations stay in the milliseconds on this machine');
  });
});
