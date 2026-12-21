// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
//
// Generator of the KNOWN-ANSWER vectors of ohana-capsule/0.2 — spec/vectors/capsule-0.2/*.json. DEV TOOL (never imported by src/ or bin/).
//   node packages/capsule-core/tools/pq-vectors.mjs --write     produce the files ONCE and commit them (the test never regenerates them)
//   node packages/capsule-core/tools/pq-vectors.mjs --check     reproduce every DETERMINISTIC part and say what is, by nature, not reproducible
//
// WHY KNOWN-ANSWER VECTORS (and not byte-exact regeneration as capsule-v1.json): ML-KEM encapsulation (FIPS 203 §7.2) and ML-DSA signing (FIPS 204 §5.2,
// hedged) draw fresh randomness inside node:crypto / OpenSSL, with no injection point, so `kem_ct`, the hybrid wrap's `ct`, `capsule.sig`, `capsule_id`
// and the signed header can differ between two runs with the SAME inputs. Everything else — the CDK, the salt, the manifest nonce, the ephemeral X25519
// secret, the wrap nonces, the manifest, every chunk, the passphrase wrap — is drawn from the sha256-ctr stream of spec/vectors/README.md §1.1 and IS
// reproduced byte for byte (`--check` proves it). The committed files are therefore FIPS-style KATs: fixed keys (from public labels — nothing here is a
// secret), fixed ciphertexts and signatures produced once; every implementation must VERIFY, UNWRAP and RESTORE them, and must REFUSE the mutations.
import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { sealCapsule } from '../src/seal.mjs';
import { orderIntoGroups } from '../src/plan.mjs';
import { groupOf } from '../src/paths.mjs';
import { b64u } from '../src/bytes.mjs';
import { sha256hex, SPEC_02 } from '../src/crypto.mjs';
import { hybridOwnerFromSeeds, hybridRecipientFromSeeds, ownerKeyFromSeed, signDetached, publicKeyOf } from '../src/keys.mjs';
import { HYBRID_SIG_ALG, HYBRID_WRAP_TYPE, MLKEM, MLDSA, HYBRID_SIG_BYTES, HYBRID_SIG_CHARS, ED25519_SIG_BYTES } from '../src/pq.mjs';
import { makeDrbg } from './vectors.mjs';

const here = dirname(fileURLToPath(import.meta.url));
export const VECTOR_DIR = join(here, '../../../spec/vectors/capsule-0.2');
const LABEL = 'ohana-capsule/0.2/vectors/v1';
const labelHash = (suffix) => createHash('sha256').update(`${LABEL}${suffix}`).digest();

/** Every key of the vectors derives from a PUBLIC label (SHA-256 of a sentence): nothing here protects anything. */
export const SEEDS = Object.freeze({
  owner_ed25519_seed: labelHash('/owner/ed25519'),
  owner_mldsa65_seed: labelHash('/owner/ml-dsa-65'),
  recipient_x25519_secret: labelHash('/recipient/x25519'),
  recipient_mlkem768_seed: Buffer.concat([labelHash('/recipient/ml-kem-768/d'), labelHash('/recipient/ml-kem-768/z')]),
  ref_key: labelHash('/ref-key'),
  rng_seed: labelHash('/rng'),
  legacy_owner_ed25519_seed: labelHash('/legacy-owner/ed25519'),
});

export const INPUTS = Object.freeze({
  created: '2026-12-21T08:00:00Z',
  seq: 1,
  previous: null,
  chunk_size: 64,
  agent: { slug: 'aria', name: 'Aria', born: '2026-11-28', lineage: ['shaka', 'sysadmin', 'aria'] },
  policy: { allow: ['core/**', 'memory/**', 'project-packs/**'], deny: [] },
  tree: [
    { path: 'core/SOUL.md', utf8: '# Aria\nI am Aria, a small steward of the Open Source Orchestra.\nMy memory is sealed before any network sees it.\n' },
    { path: 'core/agent.yaml', utf8: 'name: Aria\nborn: 2026-11-28\n' },
    { path: 'memory/notes.md', utf8: 'post-quantum ready — hybrid classical + NIST FIPS 203/204; both halves, always.\n' },
    { path: 'project-packs/example.org/facts.md', utf8: 'example.org: a door of the sanctuary.\n' },
  ],
  probes: [{ id: 'identity', kind: 'file-contains', path: 'core/SOUL.md', needle: 'Aria' }],
  passphrase: 'correct horse battery staple',
});

function keysOf() {
  const owner = hybridOwnerFromSeeds({ ed25519Seed: SEEDS.owner_ed25519_seed, mldsa65Seed: SEEDS.owner_mldsa65_seed });
  const recipient = hybridRecipientFromSeeds({ x25519Secret: SEEDS.recipient_x25519_secret, mlkem768Seed: SEEDS.recipient_mlkem768_seed });
  const legacy = ownerKeyFromSeed(SEEDS.legacy_owner_ed25519_seed);
  return { owner, recipient, legacy };
}

function groupsOf() {
  const files = INPUTS.tree.map((f) => {
    const data = Buffer.from(f.utf8, 'utf8');
    return { path: f.path, data, bytes: data.length, sha256: sha256hex(data), mode: 0o644, group: groupOf(f.path) };
  });
  return orderIntoGroups(files);
}

// ── PKCS#8 encodings of an ML-KEM-768 private key (PAʻA PQ-4): the kit WRITES OpenSSL 3.5's default `seed ‖ expanded` (ml-kem.output_formats=seed-priv);
// readers MUST accept `seed-only` and `priv-only` too (draft-ietf-lamps-kyber-certificates: CHOICE { seed [0] OCTET STRING(64), expandedKey OCTET STRING(2400), both SEQUENCE }).
const MLKEM_ALG_ID = Buffer.from('300b0609608648016503040402', 'hex'); // AlgorithmIdentifier { id-alg-ml-kem-768 2.16.840.1.101.3.4.4.2 }
const derLen = (n) => (n < 128 ? Buffer.from([n]) : n < 256 ? Buffer.from([0x81, n]) : Buffer.from([0x82, n >> 8, n & 255]));
const tlv = (tag, body) => Buffer.concat([Buffer.from([tag]), derLen(body.length), body]);
/** The three PKCS#8 encodings of one ML-KEM-768 private key (hand-built DER; `both` equals what OpenSSL 3.5 / Node write). */
export function mlkemPkcs8Encodings(mlkemKeyObject) {
  const both = mlkemKeyObject.export({ format: 'der', type: 'pkcs8' });
  const seed = mlkemKeyObject.export({ format: 'raw-seed' });
  const expanded = both.subarray(both.length - 2400);
  const pkcs8 = (inner) => tlv(0x30, Buffer.concat([Buffer.from('020100', 'hex'), MLKEM_ALG_ID, tlv(0x04, inner)]));
  const rebuilt = pkcs8(tlv(0x30, Buffer.concat([tlv(0x04, seed), tlv(0x04, expanded)])));
  if (!rebuilt.equals(both)) throw new Error('the hand-built seed ‖ expanded PKCS#8 does not equal what OpenSSL wrote: the encoding assumption moved');
  return { seed_only: pkcs8(tlv(0x80, seed)), priv_only: pkcs8(tlv(0x04, expanded)), seed_priv: both };
}

/** Seal the KAT capsule with the deterministic stream for every drawn value. Returns { dir, header, draws, sig }. `rngLabel` picks a second stream (capsule B of the transplant negative). */
export async function sealKat(outDir, { rngLabel = '/rng' } = {}) {
  const { owner, recipient } = keysOf();
  const { rng, draws } = makeDrbg(rngLabel === '/rng' ? SEEDS.rng_seed : labelHash(rngLabel));
  const r = await sealCapsule({
    outDir, ownerSecretKey: owner, refKey: SEEDS.ref_key, agent: INPUTS.agent, seq: INPUTS.seq, previous: INPUTS.previous, created: INPUTS.created,
    chunkSize: INPUTS.chunk_size, groups: groupsOf(), growth: [], probes: INPUTS.probes, blocked: [], policy: INPUTS.policy,
    recipients: [
      { type: HYBRID_WRAP_TYPE, kid: 'owner-hybrid-1', publicKeys: recipient.publicKeys },
      { type: 'passphrase', kid: 'owner-pass-1', passphrase: INPUTS.passphrase },
    ],
    rng,
  });
  const sig = await readFile(join(r.dir, 'capsule.sig'), 'latin1');
  return { ...r, draws, sig, owner, recipient };
}

async function capsuleFilesOf(dir, header) {
  const chunks = {};
  const { readdir } = await import('node:fs/promises');
  for (const name of (await readdir(join(dir, 'chunks'))).sort()) chunks[name.replace(/\.chunk$/, '')] = (await readFile(join(dir, 'chunks', name))).toString('base64');
  return {
    'capsule.json': (await readFile(join(dir, 'capsule.json'))).toString('utf8'),
    'capsule.sig': (await readFile(join(dir, 'capsule.sig'))).toString('latin1'),
    'manifest.enc': (await readFile(join(dir, 'manifest.enc'))).toString('base64'),
    chunks,
    chunk_count: header.chunks.count,
  };
}

/**
 * The second implementation's half of the vectors (PAʻA PQ-6): pqcrypto (PQClean) signs the signature-KAT message and encapsulates to the KAT recipient and to
 * another key, through tools/pq-foreign.py (python3 -I). Produced ONCE with --write; --check never needs Python. `previous` = the committed block, reused when
 * the generator runs where pqcrypto is absent (then said so on stderr), so a --write for other reasons never silently drops the foreign vectors.
 */
async function foreignVectors(message, recipientPub, otherPub, previous) {
  const { spawnSync } = await import('node:child_process');
  const req = JSON.stringify({ message_b64u: b64u.encode(message), recipient_mlkem768_pub_b64u: recipientPub, other_mlkem768_pub_b64u: otherPub });
  const r = spawnSync('python3', ['-I', join(here, 'pq-foreign.py')], { input: req, encoding: 'utf8' });
  if (r.status !== 0) {
    if (previous) { console.error('pq-vectors: pqcrypto not available here — keeping the committed foreign (PQClean) vectors unchanged'); return previous; }
    throw new Error(`pq-foreign.py failed (python3 -I; needs pqcrypto 1.0.0): ${r.stderr}`);
  }
  return JSON.parse(r.stdout);
}

/** The signature KAT: one message, one hybrid signature produced once, and the mutations every verifier must refuse. `foreign` = pqcrypto's ML-DSA-65 signature of the same message. */
export function buildSigKat(foreign = null) {
  const { owner, legacy } = keysOf();
  const message = Buffer.from(`${LABEL}/sig-kat: the same bytes under both halves`, 'utf8');
  const sig = signDetached(owner, message);
  const raw = Buffer.from(b64u.decode(sig));
  const flip = (off) => { const b = Buffer.from(raw); b[off] ^= 0x01; return b64u.encode(b); };
  const legacySig = signDetached(legacy, message);
  return {
    spec: SPEC_02, vectors: 'signature known-answer', sig_alg: HYBRID_SIG_ALG, message_utf8: message.toString('utf8'),
    owner: { ...owner.publicKeys }, owner_id: owner.ownerId,
    signature: sig, signature_bytes: HYBRID_SIG_BYTES, signature_chars: HYBRID_SIG_CHARS, layout: `ed25519(${ED25519_SIG_BYTES}) ‖ ml-dsa-65(${MLDSA.signatureBytes})`,
    must_verify: true,
    must_refuse: [
      { case: 'ed25519 half flipped (bit 0 of byte 3)', signature: flip(3), expect: { ok: false, ed25519: false, mldsa65: true } },
      { case: 'ml-dsa-65 half flipped (bit 0 of byte 64+100)', signature: flip(ED25519_SIG_BYTES + 100), expect: { ok: false, ed25519: true, mldsa65: false } },
      { case: 'ml-dsa-65 half last byte flipped', signature: flip(HYBRID_SIG_BYTES - 1), expect: { ok: false, ed25519: true, mldsa65: false } },
      { case: 'ed25519 half alone (86 chars) offered against the bundle', signature: b64u.encode(raw.subarray(0, ED25519_SIG_BYTES)), expect: { ok: false } },
      { case: 'the hybrid signature offered against the owner_id string alone', against: 'owner_id', signature: sig, expect: { ok: false } },
      { case: 'the hybrid signature truncated by one character (4497)', signature: sig.slice(0, -1), expect: { ok: false } },
    ],
    // PQ-6: a signature NOT made by OpenSSL — PQClean (pqcrypto) over its own throwaway key, same message; Node, the browser and Python must all verify it
    ...(foreign ? { must_verify_foreign: { note: 'ML-DSA-65 (pure, empty context) by PQClean via pqcrypto — a second implementation signs, every reader verifies; the key is a throwaway, its secret was never kept', produced_by: foreign.produced_by, mldsa65_pub: foreign.mldsa65.public_b64u, signature: foreign.mldsa65.signature_b64u, signature_bytes: foreign.mldsa65.signature_bytes, expect: { ok: true } } } : {}),
    legacy: { note: 'a classical owner signs the same message: 86 chars, Ed25519 only — accepted under its own key as sig_alg ed25519, refused under the hybrid bundle', ed25519_pub: publicKeyOf(legacy), signature: legacySig },
  };
}

export async function buildVectors(tmpBase, { previous = null } = {}) {
  const outDir = join(tmpBase, 'pq-kat');
  await mkdir(outDir, { recursive: true });
  const k = await sealKat(outDir);
  const files = await capsuleFilesOf(k.dir, k.header);
  const w = k.header.wrapped_keys.find((x) => x.type === HYBRID_WRAP_TYPE);
  // capsule B: the SAME recipient, another stream (another CDK) — its hybrid wrap record is the "transplant" negative (a record moved into capsule A opens to B's CDK, which does not open A's manifest)
  const kb = await sealKat(join(tmpBase, 'pq-kat-b'), { rngLabel: '/rng-b' });
  const wb = kb.header.wrapped_keys.find((x) => x.type === HYBRID_WRAP_TYPE);
  const other = hybridRecipientFromSeeds({ x25519Secret: labelHash('/other/x25519'), mlkem768Seed: Buffer.concat([labelHash('/other/ml-kem-768/d'), labelHash('/other/ml-kem-768/z')]) });
  const sigKatMessage = Buffer.from(`${LABEL}/sig-kat: the same bytes under both halves`, 'utf8');
  const foreign = await foreignVectors(sigKatMessage, k.recipient.publicKeys.mlkem768_pub, other.publicKeys.mlkem768_pub, previous?.foreign ?? null);
  const sigKat = buildSigKat(foreign);
  const enc = mlkemPkcs8Encodings(k.recipient.mlkem768);
  // the ML-DSA half of ANOTHER message (the signature KAT's) spliced behind this capsule's own Ed25519 half: ed ok, ml-dsa FAILED → signature-invalid
  const spliced = b64u.encode(Buffer.concat([Buffer.from(b64u.decode(k.sig)).subarray(0, ED25519_SIG_BYTES), Buffer.from(b64u.decode(sigKat.signature)).subarray(ED25519_SIG_BYTES)]));
  const capsule = {
    spec: SPEC_02, vectors: 'capsule known-answer', version: 2,
    note: 'Produced ONCE by packages/capsule-core/tools/pq-vectors.mjs --write and committed. Keys derive from public labels (nothing here is a secret). kem_ct, the hybrid wrap ct, capsule.sig and capsule_id are not reproducible across runs (ML-KEM encapsulation and hedged ML-DSA signing draw inside OpenSSL); every other value is reproduced from the sha256-ctr stream by --check. Implementations VERIFY (both halves), UNWRAP (both secrets), RESTORE, and REFUSE the mutations. Version 2 (PAʻA review, 21 Dec 2026): owner_id carries the "oid1:" prefix; the three PKCS#8 encodings of the recipient key; foreign (PQClean) vectors; four more negatives.',
    rng: { kind: 'sha256-ctr', seed_hex: SEEDS.rng_seed.toString('hex'), draws: k.draws.map((d, i) => ({ ...d, label: DRAW_LABELS[i] ?? `draw-${i}` })) },
    keys: {
      owner_ed25519_seed_hex: SEEDS.owner_ed25519_seed.toString('hex'), owner_mldsa65_seed_hex: SEEDS.owner_mldsa65_seed.toString('hex'),
      owner: { ...k.owner.publicKeys }, owner_id: k.owner.ownerId,
      recipient_x25519_secret_hex: SEEDS.recipient_x25519_secret.toString('hex'), recipient_mlkem768_seed_hex: SEEDS.recipient_mlkem768_seed.toString('hex'),
      recipient_mlkem768_pkcs8_hex: enc.seed_priv.toString('hex'),
      // PQ-4: the same key in the three PKCS#8 encodings — the kit writes seed_priv (OpenSSL 3.5 default); every reader accepts seed_only and priv_only too, or says why not
      recipient_mlkem768_pkcs8_encodings: { note: 'one key, three encodings (draft-ietf-lamps-kyber-certificates CHOICE): seed_only [0] seed(64) · priv_only expandedKey(2400) · seed_priv = both (what OpenSSL 3.5 / the kit write)', seed_only_hex: enc.seed_only.toString('hex'), priv_only_hex: enc.priv_only.toString('hex'), seed_priv_hex: enc.seed_priv.toString('hex') },
      recipient: { ...k.recipient.publicKeys }, recipient_kid: k.recipient.kid,
      ref_key_hex: SEEDS.ref_key.toString('hex'), agent_ref: k.header.agent_ref,
      passphrase: INPUTS.passphrase,
    },
    inputs: INPUTS,
    expected: {
      capsule_id: k.capsuleId, header_text: files['capsule.json'], capsule_sig: k.sig, sig_alg: HYBRID_SIG_ALG,
      wrap_types: k.header.wrapped_keys.map((x) => x.type), hybrid_wrap: { kid: w.kid, eph: w.eph, nonce: w.nonce, kem_ct_bytes: MLKEM.ciphertextBytes },
      reproducible: ['salt', 'manifest.nonce', 'manifest.ct_sha256', 'manifest.bytes', 'chunks', 'wrapped_keys[passphrase]', 'wrapped_keys[hybrid].eph', 'wrapped_keys[hybrid].nonce', 'agent_ref'],
      not_reproducible: ['wrapped_keys[hybrid].kem_ct', 'wrapped_keys[hybrid].ct', 'capsule.sig', 'capsule_id'],
      files: Object.fromEntries(INPUTS.tree.map((f) => [f.path, sha256hex(Buffer.from(f.utf8, 'utf8'))])),
    },
    capsule_files: files,
    negative: [
      { op: 'flip-sig-ed25519', byte: 3, expect: ['signature-invalid'] },
      { op: 'flip-sig-mldsa65', byte: ED25519_SIG_BYTES + 100, expect: ['signature-invalid'] },
      { op: 'truncate-sig-to-86', expect: ['signature-malformed'] },
      { op: 'flip-kem-ct', byte: 7, expect_restore: ['wrong-key'] },
      { op: 'swap-owner-id', expect: ['header-malformed'] },
      { op: 'drop-mldsa65-pub-to-0.1-shape', expect: ['header-malformed'] },
      // PQ-6 (PAʻA): four more. `expect` = verify's classes with the mutation in place (the header changed → id + signature break); `expect_unwrap` = what the DATA LAYER says when the
      // mutated wrap record is unwrapped directly with the right hybrid key (the test a signature check would otherwise hide): a transplanted record yields a 32-byte key that is NOT
      // this capsule's CDK — the manifest refuses it; a relabelled kid or a foreign ciphertext never yields a key at all.
      { op: 'transplant-hybrid-wrap', note: 'the hybrid wrap record of capsule B (same recipient, another CDK) moved into capsule A', record: { ...wb }, expect: ['capsule-id-mismatch', 'signature-invalid'], expect_restore: ['capsule-id-mismatch'], expect_unwrap: 'manifest-decrypt-failed' },
      { op: 'relabel-kid', note: 'the hybrid wrap record with its kid renamed (the kid is bound by the AAD)', kid: 'owner-hybrid-2', expect: ['capsule-id-mismatch', 'signature-invalid'], expect_restore: ['capsule-id-mismatch'], expect_unwrap: 'wrong-key' },
      { op: 'foreign-kem-ct', note: 'a ML-KEM-768 ciphertext of the right shape, encapsulated by PQClean to ANOTHER recipient key (implicit rejection → a different secret → the AEAD refuses)', kem_ct: foreign.kem_to_other.ciphertext_b64u, expect: ['capsule-id-mismatch', 'signature-invalid'], expect_restore: ['capsule-id-mismatch'], expect_unwrap: 'wrong-key' },
      { op: 'truncate-sig-by-one', note: 'a 4497-character capsule.sig', expect: ['signature-malformed'] },
      { op: 'splice-mldsa65-from-other-message', note: 'this capsule\'s Ed25519 half ‖ the ML-DSA-65 half of another message (the signature KAT\'s), by the same owner', signature: spliced, expect: ['signature-invalid'], expect_detail: { ed25519: true, mldsa65: false } },
    ],
    wrong_keys: {
      note: 'a half-right hybrid key (the right X25519 scalar with another ML-KEM seed, or the reverse) must be wrong-key — both secrets are needed',
      other_mlkem768_seed_hex: Buffer.concat([labelHash('/other/ml-kem-768/d'), labelHash('/other/ml-kem-768/z')]).toString('hex'),
      other_x25519_secret_hex: labelHash('/other/x25519').toString('hex'),
      other_mlkem768_pub: other.publicKeys.mlkem768_pub,
    },
    // PQ-6: the other direction of interop, committed — PQClean encapsulated to the KAT recipient; Node, WebCrypto and pqcrypto decapsulate to the same 32 bytes
    foreign: { note: 'made by pqcrypto (PQClean), not OpenSSL: every reader must decapsulate kem_to_recipient to decapsulates_to_hex with the KAT recipient key; kem_to_other feeds the foreign-kem-ct negative; mldsa65 is the signature KAT\'s must_verify_foreign', ...foreign },
  };
  return { capsule, sig: sigKat };
}
const DRAW_LABELS = ['cdk', 'salt', 'manifest_nonce', 'hybrid.ephemeral_secret', 'hybrid.wrap_nonce', 'passphrase.wrap_salt', 'passphrase.wrap_nonce'];

export const serialize = (v) => `${JSON.stringify(v, null, 2)}\n`;

if (import.meta.url === `file://${process.argv[1]}`) {
  const { mkdtemp, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const base = await mkdtemp(join(process.env.OHANA_TMP || (existsSync('/workspace/tmp') ? '/workspace/tmp' : tmpdir()), 'pq-vectors-'));
  try {
    let previous = null;
    try { previous = JSON.parse(await readFile(join(VECTOR_DIR, 'kat-capsule.json'), 'utf8')); } catch { previous = null; }
    const built = await buildVectors(base, { previous });
    if (process.argv.includes('--write')) {
      await mkdir(VECTOR_DIR, { recursive: true });
      await writeFile(join(VECTOR_DIR, 'kat-capsule.json'), serialize(built.capsule));
      await writeFile(join(VECTOR_DIR, 'kat-signature.json'), serialize(built.sig));
      console.log(`wrote ${VECTOR_DIR}/kat-capsule.json and kat-signature.json (known-answer vectors, produced once)`);
    } else if (process.argv.includes('--check')) {
      const committed = JSON.parse(await readFile(join(VECTOR_DIR, 'kat-capsule.json'), 'utf8'));
      const a = JSON.parse(built.capsule.capsule_files['capsule.json']);
      const b = JSON.parse(committed.capsule_files['capsule.json']);
      const same = (x, y) => JSON.stringify(x) === JSON.stringify(y);
      const report = {
        salt: same(a.salt, b.salt), manifest: same(a.manifest, b.manifest), chunks: same(built.capsule.capsule_files.chunks, committed.capsule_files.chunks),
        manifest_enc: built.capsule.capsule_files['manifest.enc'] === committed.capsule_files['manifest.enc'],
        passphrase_wrap: same(a.wrapped_keys.find((w) => w.type === 'passphrase'), b.wrapped_keys.find((w) => w.type === 'passphrase')),
        hybrid_eph_nonce: same([a.wrapped_keys[0].eph, a.wrapped_keys[0].nonce], [b.wrapped_keys[0].eph, b.wrapped_keys[0].nonce]),
        hybrid_kem_ct_differs: a.wrapped_keys[0].kem_ct !== b.wrapped_keys[0].kem_ct, hybrid_ct_differs: a.wrapped_keys[0].ct !== b.wrapped_keys[0].ct,
        sig_differs: built.capsule.expected.capsule_sig !== committed.expected.capsule_sig, capsule_id_differs: a.capsule_id !== b.capsule_id,
        owner_same: same(a.owner, b.owner) && a.owner_id === b.owner_id, agent_ref_same: a.agent_ref === b.agent_ref,
      };
      console.log(JSON.stringify(report, null, 2));
      const ok = report.salt && report.manifest && report.chunks && report.manifest_enc && report.passphrase_wrap && report.hybrid_eph_nonce && report.owner_same && report.agent_ref_same;
      console.log(ok ? 'every deterministic part is reproduced; the KEM ciphertext, the hybrid wrap ct, the signature and the capsule_id differ by design (fresh randomness inside OpenSSL)' : 'MISMATCH in a deterministic part');
      process.exitCode = ok ? 0 : 1;
    } else console.log(serialize(built.capsule).slice(0, 2000) + '…');
  } finally {
    await rm(base, { recursive: true, force: true });
  }
}
