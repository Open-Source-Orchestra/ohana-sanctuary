// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
//
// Owner signing keys (Ed25519), recovery keys (X25519), the agent_ref key, and raw-key import helpers.
// Raw 32-byte keys are imported through fixed PKCS#8 / SPKI prefixes so seeds → keys is deterministic.
import {
  generateKeyPairSync, createPrivateKey, createPublicKey, sign as nodeSign, verify as nodeVerify, KeyObject,
} from 'node:crypto';
import { CapsuleError } from './errors.mjs';
import { b64u, asBuffer } from './bytes.mjs';
import { agentRef } from './crypto.mjs';

const ED_PKCS8 = Buffer.from('302e020100300506032b657004220420', 'hex');
const ED_SPKI = Buffer.from('302a300506032b6570032100', 'hex');
const X_PKCS8 = Buffer.from('302e020100300506032b656e04220420', 'hex');
const X_SPKI = Buffer.from('302a300506032b656e032100', 'hex');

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

/** Generate an Ed25519 owner signing key. `publicKey` is b64u(32). */
export function generateOwnerKeys() {
  const { privateKey } = generateKeyPairSync('ed25519');
  return {
    publicKey: b64u.encode(rawPublic(privateKey)),
    secretKey: privateKey,
    exportSecretPkcs8: () => privateKey.export({ format: 'der', type: 'pkcs8' }),
  };
}

/** PKCS#8 (DER or PEM) → Ed25519 private KeyObject. */
export function loadOwnerSecretKey(pkcs8) {
  return importPrivate(pkcs8, 'ed25519', 'owner secret key');
}

/** Deterministic Ed25519 key from a 32-byte seed (RFC 8032). For derivation and test vectors. */
export function ownerKeyFromSeed(seed) {
  const s = asBuffer(seed, 'seed');
  if (s.length !== 32) throw new CapsuleError('bad-key', 'seed must be 32 bytes');
  return createPrivateKey({ key: Buffer.concat([ED_PKCS8, s]), format: 'der', type: 'pkcs8' });
}

/** b64u(32) public key of an Ed25519/X25519 private or public KeyObject. */
export function publicKeyOf(keyObject) {
  if (!(keyObject instanceof KeyObject)) throw new CapsuleError('bad-key', 'expected a KeyObject');
  return b64u.encode(rawPublic(keyObject));
}

/** Generate an X25519 recovery/recipient key pair. `publicKey` is b64u(32). */
export function generateX25519() {
  const { privateKey } = generateKeyPairSync('x25519');
  return {
    publicKey: b64u.encode(rawPublic(privateKey)),
    secretKey: privateKey,
    exportSecretPkcs8: () => privateKey.export({ format: 'der', type: 'pkcs8' }),
  };
}

export function loadX25519SecretKey(pkcs8) {
  return importPrivate(pkcs8, 'x25519', 'recipient secret key');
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

/** Detached Ed25519 helpers with b64u I/O (used by receipts and the capsule signature). */
export function signDetached(secretKey, message) {
  return b64u.encode(nodeSign(null, message, secretKey));
}
export function verifyDetached(publicKeyB64u, message, sigB64u) {
  try {
    const sig = b64u.decodeFixed(sigB64u, 64, 'signature');
    return nodeVerify(null, message, ed25519PublicKeyObject(publicKeyB64u), sig);
  } catch {
    return false;
  }
}

/** agent_ref = b64u(HMAC-SHA256(refKey, "ohana-agent:" ‖ slug)[0:16]) (spec §2). */
export function refKeyFor(slug, refKeyBuffer) {
  if (typeof slug !== 'string' || slug.length === 0) throw new CapsuleError('bad-agent', 'slug must be a non-empty string');
  const k = asBuffer(refKeyBuffer, 'refKey');
  if (k.length !== 32) throw new CapsuleError('bad-key', 'refKey must be 32 bytes');
  return b64u.encode(agentRef(k, slug));
}
