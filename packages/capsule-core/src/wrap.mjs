// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
//
// CDK wrapping (spec §2): passphrase (scrypt) · x25519 (ephemeral-static ECDH + HKDF) · raw (32-byte key).
// The order in which `draw` is called is part of the test-vector contract (spec/vectors/README.md):
//   passphrase: salt(16), nonce(12) · x25519: ephemeral secret(32), nonce(12) · raw: nonce(12)
import { diffieHellman, KeyObject } from 'node:crypto';
import { CapsuleError } from './errors.mjs';
import { b64u, asBuffer } from './bytes.mjs';
import {
  SPEC, SCRYPT, NONCE_LEN, aeadSeal, aeadOpen, hkdf, passphraseBytes, scryptKey,
} from './crypto.mjs';
import { x25519KeyFromSecret, x25519PublicKeyObject, loadX25519SecretKey, publicKeyOf } from './keys.mjs';

export const KID_RE = /^[A-Za-z0-9][A-Za-z0-9._:@+-]{0,63}$/;
const WRAP_AAD = Buffer.from(`${SPEC}/wrap`, 'utf8');
const X25519_INFO = `${SPEC}/wrap/x25519`;

export const wrapAad = (kid) => Buffer.concat([WRAP_AAD, Buffer.from(kid, 'utf8')]);

function raw32(x, what) {
  let b;
  try {
    b = typeof x === 'string' ? b64u.decodeFixed(x, 32, what) : asBuffer(x, what);
  } catch {
    throw new CapsuleError('bad-recipient', `${what} must be 32 bytes (a Buffer or 43 base64url characters)`);
  }
  if (b.length !== 32) throw new CapsuleError('bad-recipient', `${what} must be 32 bytes`);
  return b;
}

function ecdh(privateKey, publicKey) {
  let shared;
  try {
    shared = diffieHellman({ privateKey, publicKey });
  } catch {
    throw new CapsuleError('bad-recipient', 'x25519 key agreement failed (invalid or low-order public key)');
  }
  if (shared.every((x) => x === 0)) throw new CapsuleError('bad-recipient', 'x25519 key agreement produced an all-zero secret');
  return shared;
}

/** Validate a recipient given to createCapsule and return a normalized copy (no secret ever echoed in errors). */
export function normalizeCreateRecipient(r, index) {
  if (!r || typeof r !== 'object') throw new CapsuleError('bad-recipient', `recipient #${index} must be an object`);
  if (typeof r.kid !== 'string' || !KID_RE.test(r.kid)) throw new CapsuleError('bad-recipient', `recipient #${index}: kid must match ${KID_RE}`);
  switch (r.type) {
    case 'passphrase':
      passphraseBytes(r.passphrase); // validates
      return { type: 'passphrase', kid: r.kid, passphrase: r.passphrase };
    case 'x25519':
      return { type: 'x25519', kid: r.kid, publicKey: raw32(r.publicKey, 'recipient publicKey') };
    case 'raw':
      return { type: 'raw', kid: r.kid, key: raw32(r.key, 'recipient key') };
    default:
      throw new CapsuleError('bad-recipient', `recipient #${index}: unknown type`);
  }
}

/** Wrap the CDK for one recipient → wrapped_keys record. */
export async function wrapCdk(cdk, recipient, draw) {
  const { kid } = recipient;
  const aad = wrapAad(kid);
  if (recipient.type === 'passphrase') {
    const pw = passphraseBytes(recipient.passphrase);
    const salt = draw(SCRYPT.saltLen, 'wrap-salt');
    const nonce = draw(NONCE_LEN, 'wrap-nonce');
    const kek = await scryptKey(pw, salt);
    try {
      const ct = aeadSeal(kek, nonce, aad, cdk);
      return {
        kid, type: 'passphrase', kdf: 'scrypt', N: SCRYPT.N, r: SCRYPT.r, p: SCRYPT.p,
        salt: b64u.encode(salt), nonce: b64u.encode(nonce), ct: b64u.encode(ct),
      };
    } finally {
      kek.fill(0);
      pw.fill(0);
    }
  }
  if (recipient.type === 'x25519') {
    const R = recipient.publicKey;
    const ephKey = x25519KeyFromSecret(draw(32, 'wrap-eph-secret'));
    const nonce = draw(NONCE_LEN, 'wrap-nonce');
    const E = Buffer.from(b64u.decode(publicKeyOf(ephKey)));
    const shared = ecdh(ephKey, x25519PublicKeyObject(R));
    const kek = hkdf(Buffer.concat([shared, E, R]), X25519_INFO, 32);
    try {
      const ct = aeadSeal(kek, nonce, aad, cdk);
      return { kid, type: 'x25519', eph: b64u.encode(E), nonce: b64u.encode(nonce), ct: b64u.encode(ct) };
    } finally {
      kek.fill(0);
      shared.fill(0);
    }
  }
  if (recipient.type === 'raw') {
    const nonce = draw(NONCE_LEN, 'wrap-nonce');
    const ct = aeadSeal(recipient.key, nonce, aad, cdk);
    return { kid, type: 'raw', nonce: b64u.encode(nonce), ct: b64u.encode(ct) };
  }
  throw new CapsuleError('bad-recipient', 'unknown recipient type');
}

/** Normalize the credential handed to verify(deep)/restore. */
export function normalizeOpenRecipient(r) {
  if (!r || typeof r !== 'object') throw new CapsuleError('bad-recipient', 'recipient must be an object');
  if (r.kid !== undefined && (typeof r.kid !== 'string' || !KID_RE.test(r.kid))) throw new CapsuleError('bad-recipient', 'kid is malformed');
  switch (r.type) {
    case 'passphrase':
      if (typeof r.passphrase !== 'string' && !(r.passphrase instanceof Uint8Array)) throw new CapsuleError('bad-recipient', 'a passphrase credential needs a passphrase (string)');
      return { type: 'passphrase', kid: r.kid, passphrase: r.passphrase };
    case 'x25519': {
      let sk = r.secretKey;
      if (sk === undefined || sk === null) throw new CapsuleError('bad-recipient', 'an x25519 credential needs secretKey');
      if (!(sk instanceof KeyObject)) sk = loadX25519SecretKey(sk);
      if (sk.type !== 'private' || sk.asymmetricKeyType !== 'x25519') throw new CapsuleError('bad-recipient', 'x25519 recipient needs an X25519 private key');
      return { type: 'x25519', kid: r.kid, secretKey: sk };
    }
    case 'raw':
      return { type: 'raw', kid: r.kid, key: raw32(r.key, 'recipient key') };
    default:
      throw new CapsuleError('bad-recipient', 'unknown recipient type');
  }
}

/**
 * Open the wrapped CDK with a credential. Every matching wrap is tried (type, and kid when given).
 * Throws CapsuleError('wrong-key') with a deliberately uniform message when nothing opens.
 */
export async function unwrapCdk(wrappedKeys, recipientIn) {
  const recipient = normalizeOpenRecipient(recipientIn);
  const candidates = wrappedKeys.filter((w) => w.type === recipient.type && (recipient.kid === undefined || w.kid === recipient.kid));
  const noMatch = () => new CapsuleError('wrong-key', 'the supplied credential does not open this capsule');
  if (candidates.length === 0) throw noMatch();
  let pw = null;
  let myPub = null;
  if (recipient.type === 'passphrase') pw = passphraseBytes(recipient.passphrase);
  if (recipient.type === 'x25519') myPub = Buffer.from(b64u.decode(publicKeyOf(recipient.secretKey)));
  try {
    for (const w of candidates) {
      let kek = null;
      try {
        if (w.type === 'passphrase') {
          kek = await scryptKey(pw, b64u.decode(w.salt), { N: w.N, r: w.r, p: w.p });
        } else if (w.type === 'x25519') {
          const E = b64u.decodeFixed(w.eph, 32, 'eph');
          const shared = ecdh(recipient.secretKey, x25519PublicKeyObject(E));
          kek = hkdf(Buffer.concat([shared, E, myPub]), X25519_INFO, 32);
          shared.fill(0);
        } else {
          kek = Buffer.from(recipient.key);
        }
        const cdk = aeadOpen(kek, b64u.decode(w.nonce), wrapAad(w.kid), b64u.decode(w.ct));
        if (cdk.length === 32) return cdk;
      } catch {
        // try the next candidate; never reveal which step failed
      } finally {
        if (kek) kek.fill(0);
      }
    }
  } finally {
    if (pw) pw.fill(0);
  }
  throw noMatch();
}
