// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
//
// Owner signing keys (Ed25519 — and, since 0.2, the HYBRID owner bundle Ed25519 + ML-DSA-65), recovery keys (X25519 — and the hybrid
// recipient bundle X25519 + ML-KEM-768), the agent_ref key, and raw-key import helpers.
// Raw 32-byte keys are imported through fixed PKCS#8 / SPKI prefixes so seeds → keys is deterministic.
//
// Identity of a hybrid owner: the BUNDLE of its two public keys, `{ ed25519_pub, mldsa65_pub }` (b64u each), and
//   owner_id = "oid1:" ‖ b64u(SHA256(canonical(bundle)))        (restricted canonical JSON, spec/capsule-0.2.md §2)
// — a 48-character string that stands wherever a 0.1 owner_pub stood (registry, anchors, receipts' `signer`) and can never be mistaken for an
// Ed25519 key (PAʻA PQ-1: a string anchor is typed by its shape). A hybrid recipient bundle
// `{ x25519_pub, mlkem768_pub }` has the hex kid `recipientKidOf(bundle)` = hex(SHA256(canonical(bundle))) (64 chars, a legal `kid`).
import {
  generateKeyPairSync, createPrivateKey, createPublicKey, sign as nodeSign, verify as nodeVerify, KeyObject,
} from 'node:crypto';
import { CapsuleError } from './errors.mjs';
import { b64u, asBuffer } from './bytes.mjs';
import { canonicalize } from './canonical.mjs';
import { agentRef, sha256 } from './crypto.mjs';
import {
  MLKEM, MLDSA, HYBRID_SIG_ALG, HYBRID_WRAP_TYPE, HYBRID_SIG_BYTES, HYBRID_SIG_CHARS, ED25519_SIG_BYTES,
  mlkemGenerate, mlkemFromSeed, mlkemPublicRaw, mldsaGenerate, mldsaFromSeed, mldsaPublicRaw, mldsaSign, mldsaVerify, splitHybridSig, loadPqSecretKey,
} from './pq.mjs';

const ED_PKCS8 = Buffer.from('302e020100300506032b657004220420', 'hex');
const ED_SPKI = Buffer.from('302a300506032b6570032100', 'hex');
const X_PKCS8 = Buffer.from('302e020100300506032b656e04220420', 'hex');
const X_SPKI = Buffer.from('302a300506032b656e032100', 'hex');
const B64U_32 = /^[A-Za-z0-9_-]{43}$/;

function rawPublic(keyObject) {
  return createPublicKey(keyObject).export({ format: 'der', type: 'spki' }).subarray(-32);
}

function importPrivate(buf, type, what) {
  let b;
  try {
    b = asBuffer(buf, what);
  } catch {
    throw new CapsuleError('bad-key', `${what} must be bytes (PKCS#8 DER or PEM)`);
  }
  try {
    const isPem = b.subarray(0, 11).toString('latin1') === '-----BEGIN ';
    const key = isPem
      ? createPrivateKey({ key: b, format: 'pem' })
      : createPrivateKey({ key: b, format: 'der', type: 'pkcs8' });
    if (key.asymmetricKeyType !== type) throw new Error('wrong key type');
    return key;
  } catch {
    throw new CapsuleError('bad-key', `${what} is not a valid ${type} PKCS#8 private key`);
  }
}

// ── the hybrid bundles (0.2) ──

/** Validate `{ ed25519_pub, mldsa65_pub }` (b64u strings) and return a frozen copy with exactly those two keys. */
export function ownerBundleOf(x) {
  if (!x || typeof x !== 'object' || Array.isArray(x)) throw new CapsuleError('bad-key', 'an owner bundle is an object { ed25519_pub, mldsa65_pub }');
  const keys = Object.keys(x).sort();
  if (keys.length !== 2 || keys[0] !== 'ed25519_pub' || keys[1] !== 'mldsa65_pub') throw new CapsuleError('bad-key', 'an owner bundle holds exactly ed25519_pub and mldsa65_pub');
  try {
    b64u.decodeFixed(x.ed25519_pub, 32, 'ed25519_pub');
    b64u.decodeFixed(x.mldsa65_pub, MLDSA.publicBytes, 'mldsa65_pub');
  } catch {
    throw new CapsuleError('bad-key', `an owner bundle needs ed25519_pub (32 bytes) and mldsa65_pub (${MLDSA.publicBytes} bytes), base64url`);
  }
  return Object.freeze({ ed25519_pub: x.ed25519_pub, mldsa65_pub: x.mldsa65_pub });
}
/**
 * owner_id = "oid1:" ‖ b64u(SHA256(canonical(bundle))) — 48 characters (spec 0.2 §2). The prefix is the point (PAʻA PQ-1): a bare 43-character
 * digest is the same shape as an Ed25519 public key, so a verifier handed a string could not tell "the owner_id of a hybrid owner" from "an
 * Ed25519 owner_pub" — and would accept a classical artifact under a hybrid identity. With the prefix every string anchor is TYPED by its shape.
 */
export const OWNER_ID_PREFIX = 'oid1:';
const OWNER_ID_RE = /^oid1:[A-Za-z0-9_-]{43}$/;
export const ownerIdOf = (bundle) => OWNER_ID_PREFIX + b64u.encode(sha256(canonicalize(ownerBundleOf(bundle))));
export const isOwnerBundle = (x) => { try { ownerBundleOf(x); return true; } catch { return false; } };
/** true iff `s` has the owner_id shape ("oid1:" + canonical base64url of 32 bytes). */
export const isOwnerId = (s) => { if (typeof s !== 'string' || !OWNER_ID_RE.test(s)) return false; try { b64u.decodeFixed(s.slice(OWNER_ID_PREFIX.length), 32, 'owner_id'); return true; } catch { return false; } };
/** The 32 digest bytes of an owner_id (what capsule_aad binds). Throws bad-key for anything that is not an owner_id. */
export function ownerIdBytes(s) {
  if (!isOwnerId(s)) throw new CapsuleError('bad-key', 'not an owner_id ("oid1:" followed by 43 base64url characters)');
  return b64u.decodeFixed(s.slice(OWNER_ID_PREFIX.length), 32, 'owner_id');
}
/** true iff `s` has the shape of a 0.1 owner_pub / Ed25519 public key (canonical base64url of 32 bytes, 43 characters). */
export const isEd25519PubString = (s) => { if (typeof s !== 'string' || !B64U_32.test(s)) return false; try { b64u.decodeFixed(s, 32, 'owner_pub'); return true; } catch { return false; } };

/** Validate `{ x25519_pub, mlkem768_pub }` (b64u strings) and return a frozen copy. */
export function recipientBundleOf(x) {
  if (!x || typeof x !== 'object' || Array.isArray(x)) throw new CapsuleError('bad-recipient', 'a recipient bundle is an object { x25519_pub, mlkem768_pub }');
  const keys = Object.keys(x).sort();
  if (keys.length !== 2 || keys[0] !== 'mlkem768_pub' || keys[1] !== 'x25519_pub') throw new CapsuleError('bad-recipient', 'a recipient bundle holds exactly x25519_pub and mlkem768_pub');
  try {
    b64u.decodeFixed(x.x25519_pub, 32, 'x25519_pub');
    b64u.decodeFixed(x.mlkem768_pub, MLKEM.publicBytes, 'mlkem768_pub');
  } catch {
    throw new CapsuleError('bad-recipient', `a recipient bundle needs x25519_pub (32 bytes) and mlkem768_pub (${MLKEM.publicBytes} bytes), base64url`);
  }
  return Object.freeze({ x25519_pub: x.x25519_pub, mlkem768_pub: x.mlkem768_pub });
}
/** hex(SHA256(canonical(bundle))) — 64 lowercase hex characters, a legal wrap `kid`. */
export const recipientKidOf = (bundle) => sha256(canonicalize(recipientBundleOf(bundle))).toString('hex');

/** The hybrid OWNER signing key: an Ed25519 private KeyObject and an ML-DSA-65 private KeyObject. Secrets are never printed. */
export class HybridSigningKey {
  constructor({ ed25519, mldsa65 }) {
    if (!(ed25519 instanceof KeyObject) || ed25519.type !== 'private' || ed25519.asymmetricKeyType !== 'ed25519') throw new CapsuleError('bad-key', 'HybridSigningKey needs an Ed25519 private KeyObject');
    if (!(mldsa65 instanceof KeyObject) || mldsa65.type !== 'private' || mldsa65.asymmetricKeyType !== MLDSA.alg) throw new CapsuleError('bad-key', 'HybridSigningKey needs an ML-DSA-65 private KeyObject');
    this.alg = HYBRID_SIG_ALG;
    this.ed25519 = ed25519;
    this.mldsa65 = mldsa65;
    this.publicKeys = Object.freeze({ ed25519_pub: b64u.encode(rawPublic(ed25519)), mldsa65_pub: b64u.encode(mldsaPublicRaw(mldsa65)) });
    this.ownerId = ownerIdOf(this.publicKeys);
    Object.freeze(this);
  }
  /** { ed25519: Buffer, mldsa65: Buffer } — PKCS#8 DER of each half (ML-DSA-65: seed ‖ expanded key, as OpenSSL 3.5 writes it). */
  exportSecretPkcs8() { return { ed25519: this.ed25519.export({ format: 'der', type: 'pkcs8' }), mldsa65: this.mldsa65.export({ format: 'der', type: 'pkcs8' }) }; }
  toJSON() { return { alg: this.alg, owner_id: this.ownerId, keys: this.publicKeys }; }
  toString() { return `HybridSigningKey(${this.ownerId})`; }
}

/** The hybrid RECIPIENT key: an X25519 private KeyObject and an ML-KEM-768 private KeyObject. */
export class HybridRecipientKey {
  constructor({ x25519, mlkem768 }) {
    if (!(x25519 instanceof KeyObject) || x25519.type !== 'private' || x25519.asymmetricKeyType !== 'x25519') throw new CapsuleError('bad-key', 'HybridRecipientKey needs an X25519 private KeyObject');
    if (!(mlkem768 instanceof KeyObject) || mlkem768.type !== 'private' || mlkem768.asymmetricKeyType !== MLKEM.alg) throw new CapsuleError('bad-key', 'HybridRecipientKey needs an ML-KEM-768 private KeyObject');
    this.type = HYBRID_WRAP_TYPE;
    this.x25519 = x25519;
    this.mlkem768 = mlkem768;
    this.publicKeys = Object.freeze({ x25519_pub: b64u.encode(rawPublic(x25519)), mlkem768_pub: b64u.encode(mlkemPublicRaw(mlkem768)) });
    this.kid = recipientKidOf(this.publicKeys);
    Object.freeze(this);
  }
  exportSecretPkcs8() { return { x25519: this.x25519.export({ format: 'der', type: 'pkcs8' }), mlkem768: this.mlkem768.export({ format: 'der', type: 'pkcs8' }) }; }
  toJSON() { return { type: this.type, kid: this.kid, keys: this.publicKeys }; }
  toString() { return `HybridRecipientKey(${this.kid.slice(0, 12)}…)`; }
}

/**
 * Generate an owner signing key. Default: Ed25519 (0.1) → `{ publicKey: b64u(32), secretKey: KeyObject, exportSecretPkcs8() }`.
 * `{ pq: true }` → the hybrid owner (0.2): `{ alg, publicKey: owner_id, keys: { ed25519_pub, mldsa65_pub }, secretKey: HybridSigningKey, exportSecretPkcs8() → { ed25519, mldsa65 } }`.
 * `publicKey` is the string that identifies the owner in either case (a registry, an anchor, a receipt's `signer`).
 */
export function generateOwnerKeys({ pq = false } = {}) {
  const { privateKey } = generateKeyPairSync('ed25519');
  if (pq !== true) {
    return {
      publicKey: b64u.encode(rawPublic(privateKey)),
      secretKey: privateKey,
      exportSecretPkcs8: () => privateKey.export({ format: 'der', type: 'pkcs8' }),
    };
  }
  const k = new HybridSigningKey({ ed25519: privateKey, mldsa65: mldsaGenerate() });
  return { alg: k.alg, publicKey: k.ownerId, keys: k.publicKeys, secretKey: k, exportSecretPkcs8: () => k.exportSecretPkcs8() };
}

/** PKCS#8 (DER or PEM) → Ed25519 private KeyObject. */
export function loadOwnerSecretKey(pkcs8) {
  return importPrivate(pkcs8, 'ed25519', 'owner secret key');
}
/** The two PKCS#8 files of a hybrid owner → HybridSigningKey. */
export function loadHybridOwnerKey({ ed25519, mldsa65 }) {
  return new HybridSigningKey({ ed25519: importPrivate(ed25519, 'ed25519', 'owner secret key (ed25519 half)'), mldsa65: loadPqSecretKey(mldsa65, MLDSA.alg, 'owner secret key (ml-dsa-65 half)') });
}

/** Deterministic Ed25519 key from a 32-byte seed (RFC 8032). For derivation and test vectors. */
export function ownerKeyFromSeed(seed) {
  const s = asBuffer(seed, 'seed');
  if (s.length !== 32) throw new CapsuleError('bad-key', 'seed must be 32 bytes');
  return createPrivateKey({ key: Buffer.concat([ED_PKCS8, s]), format: 'der', type: 'pkcs8' });
}
/** Deterministic hybrid owner from two seeds (Ed25519 32 bytes · ML-DSA-65 32 bytes). Test vectors and derivation. */
export function hybridOwnerFromSeeds({ ed25519Seed, mldsa65Seed }) {
  return new HybridSigningKey({ ed25519: ownerKeyFromSeed(ed25519Seed), mldsa65: mldsaFromSeed(mldsa65Seed) });
}

/** The identifying string of a key: b64u(32) public key of an Ed25519/X25519 KeyObject, or the owner_id of a HybridSigningKey. */
export function publicKeyOf(keyObject) {
  if (keyObject instanceof HybridSigningKey) return keyObject.ownerId;
  if (!(keyObject instanceof KeyObject)) throw new CapsuleError('bad-key', 'expected a KeyObject');
  return b64u.encode(rawPublic(keyObject));
}
export const isHybridSigningKey = (k) => k instanceof HybridSigningKey;
export const isHybridRecipientKey = (k) => k instanceof HybridRecipientKey;

/** Generate an X25519 recovery/recipient key pair. `publicKey` is b64u(32). */
export function generateX25519() {
  const { privateKey } = generateKeyPairSync('x25519');
  return {
    publicKey: b64u.encode(rawPublic(privateKey)),
    secretKey: privateKey,
    exportSecretPkcs8: () => privateKey.export({ format: 'der', type: 'pkcs8' }),
  };
}
/** Generate a hybrid recipient (X25519 + ML-KEM-768) → `{ type, kid, keys: { x25519_pub, mlkem768_pub }, secretKey: HybridRecipientKey, exportSecretPkcs8() }`. */
export function generateHybridRecipient() {
  const k = new HybridRecipientKey({ x25519: generateKeyPairSync('x25519').privateKey, mlkem768: mlkemGenerate() });
  return { type: k.type, kid: k.kid, keys: k.publicKeys, secretKey: k, exportSecretPkcs8: () => k.exportSecretPkcs8() };
}
/** Deterministic hybrid recipient from secrets (X25519 32-byte scalar · ML-KEM-768 64-byte seed). Test vectors. */
export function hybridRecipientFromSeeds({ x25519Secret, mlkem768Seed }) {
  return new HybridRecipientKey({ x25519: x25519KeyFromSecret(x25519Secret), mlkem768: mlkemFromSeed(mlkem768Seed) });
}

export function loadX25519SecretKey(pkcs8) {
  return importPrivate(pkcs8, 'x25519', 'recipient secret key');
}
/** The two PKCS#8 files of a hybrid recipient → HybridRecipientKey. */
export function loadHybridRecipientKey({ x25519, mlkem768 }) {
  return new HybridRecipientKey({ x25519: importPrivate(x25519, 'x25519', 'recipient secret key (x25519 half)'), mlkem768: loadPqSecretKey(mlkem768, MLKEM.alg, 'recipient secret key (ml-kem-768 half)') });
}

/** X25519 private KeyObject from the raw 32-byte scalar (used for ephemeral keys and test vectors). */
export function x25519KeyFromSecret(secret32) {
  const s = asBuffer(secret32, 'x25519 secret');
  if (s.length !== 32) throw new CapsuleError('bad-key', 'x25519 secret must be 32 bytes');
  return createPrivateKey({ key: Buffer.concat([X_PKCS8, s]), format: 'der', type: 'pkcs8' });
}

/** Public KeyObject from b64u(32) or a 32-byte Buffer. */
export function ed25519PublicKeyObject(pub) {
  const raw = typeof pub === 'string' ? b64u.decodeFixed(pub, 32, 'owner public key') : asBuffer(pub, 'public key');
  if (raw.length !== 32) throw new CapsuleError('bad-key', 'public key must be 32 bytes');
  return createPublicKey({ key: Buffer.concat([ED_SPKI, raw]), format: 'der', type: 'spki' });
}
export function x25519PublicKeyObject(pub) {
  const raw = typeof pub === 'string' ? b64u.decodeFixed(pub, 32, 'x25519 public key') : asBuffer(pub, 'public key');
  if (raw.length !== 32) throw new CapsuleError('bad-key', 'public key must be 32 bytes');
  return createPublicKey({ key: Buffer.concat([X_SPKI, raw]), format: 'der', type: 'spki' });
}

// ── detached signatures with b64u I/O (receipts, consent records, the capsule signature) ──

/**
 * Sign `message`. An Ed25519 KeyObject → b64u of 64 bytes (86 chars). A HybridSigningKey → b64u of Ed25519 ‖ ML-DSA-65 over the SAME
 * bytes (3373 bytes, 4498 chars). Nothing else is accepted.
 */
export function signDetached(secretKey, message) {
  if (secretKey instanceof HybridSigningKey) {
    return b64u.encode(Buffer.concat([nodeSign(null, message, secretKey.ed25519), mldsaSign(secretKey.mldsa65, message)]));
  }
  if (!(secretKey instanceof KeyObject) || secretKey.asymmetricKeyType !== 'ed25519') throw new CapsuleError('bad-key', 'signDetached needs an Ed25519 private KeyObject or a HybridSigningKey');
  return b64u.encode(nodeSign(null, message, secretKey));
}

/**
 * The detailed verdict of a detached signature: `{ ok, alg, ed25519, mldsa65 }`.
 *   pub = b64u(32) string         → Ed25519: the signature must be 86 chars; `alg: 'ed25519'`
 *   pub = { ed25519_pub, mldsa65_pub } → hybrid: 4498 chars; `ok` ONLY when BOTH halves verify (law L26: one failing half = invalid)
 * A hybrid signature offered against a bare string (an owner_id without its bundle, or a 43-char key) is `ok: false` — an id alone verifies nothing.
 * Never throws for a bad signature or key; a missing ML-DSA runtime surfaces as `pq_unsupported: true` and `ok: false`.
 */
export function verifyDetachedDetail(pub, message, sigB64u) {
  if (typeof pub === 'string') {
    try {
      const sig = b64u.decodeFixed(sigB64u, ED25519_SIG_BYTES, 'signature');
      const ok = nodeVerify(null, message, ed25519PublicKeyObject(pub), sig) === true;
      return { ok, alg: 'ed25519', ed25519: ok, mldsa65: null };
    } catch {
      return { ok: false, alg: 'ed25519', ed25519: false, mldsa65: null };
    }
  }
  let bundle;
  try {
    bundle = ownerBundleOf(pub);
  } catch {
    return { ok: false, alg: null, ed25519: false, mldsa65: false };
  }
  const halves = typeof sigB64u === 'string' && sigB64u.length === HYBRID_SIG_CHARS ? splitHybridSig(sigB64u) : null;
  if (!halves) return { ok: false, alg: HYBRID_SIG_ALG, ed25519: false, mldsa65: false };
  let ed = false;
  try {
    ed = nodeVerify(null, message, ed25519PublicKeyObject(bundle.ed25519_pub), halves.ed25519) === true;
  } catch {
    ed = false;
  }
  let ml = false;
  try {
    ml = mldsaVerify(bundle.mldsa65_pub, message, halves.mldsa65);
  } catch (e) {
    if (e instanceof CapsuleError && e.class === 'pq-unsupported') return { ok: false, alg: HYBRID_SIG_ALG, ed25519: ed, mldsa65: null, pq_unsupported: true };
    ml = false;
  }
  return { ok: ed && ml, alg: HYBRID_SIG_ALG, ed25519: ed, mldsa65: ml };
}
/** Boolean form of verifyDetachedDetail. */
export function verifyDetached(pub, message, sigB64u) {
  return verifyDetachedDetail(pub, message, sigB64u).ok;
}

/** agent_ref = b64u(HMAC-SHA256(refKey, "ohana-agent:" ‖ slug)[0:16]) (spec §2). */
export function refKeyFor(slug, refKeyBuffer) {
  if (typeof slug !== 'string' || slug.length === 0) throw new CapsuleError('bad-agent', 'slug must be a non-empty string');
  const k = asBuffer(refKeyBuffer, 'refKey');
  if (k.length !== 32) throw new CapsuleError('bad-key', 'refKey must be 32 bytes');
  return b64u.encode(agentRef(k, slug));
}

export { HYBRID_SIG_ALG, HYBRID_WRAP_TYPE, HYBRID_SIG_BYTES, HYBRID_SIG_CHARS, B64U_32 };
