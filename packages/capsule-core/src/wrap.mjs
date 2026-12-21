// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
//
// CDK wrapping (spec 0.1 §2 · spec 0.2 §3): passphrase (scrypt) · x25519 (ephemeral-static ECDH + HKDF) · raw (32-byte key) ·
// hybrid-x25519-mlkem768 (0.2: ephemeral-static X25519 AND an ML-KEM-768 encapsulation, both secrets into ONE HKDF; unwrap needs BOTH).
// The order in which `draw` is called is part of the test-vector contract (spec/vectors/README.md):
//   passphrase: salt(16), nonce(12) · x25519: ephemeral secret(32), nonce(12) · raw: nonce(12) · hybrid: ephemeral secret(32), nonce(12)
//   — the ML-KEM encapsulation's own randomness comes from node:crypto and is NOT drawn (no injection point): spec 0.2 §7, KATs.
import { diffieHellman, KeyObject } from 'node:crypto';
import { CapsuleError } from './errors.mjs';
import { b64u, asBuffer } from './bytes.mjs';
import {
  SPEC, SPEC_02, SCRYPT, NONCE_LEN, aeadSeal, aeadOpen, hkdf, passphraseBytes, scryptKey,
} from './crypto.mjs';
import {
  x25519KeyFromSecret, x25519PublicKeyObject, loadX25519SecretKey, publicKeyOf, recipientBundleOf, HybridRecipientKey, loadHybridRecipientKey,
} from './keys.mjs';
import { HYBRID_WRAP_TYPE, MLKEM, mlkemPublicKeyObject, mlkemEncapsulate, mlkemDecapsulate } from './pq.mjs';

export const KID_RE = /^[A-Za-z0-9][A-Za-z0-9._:@+-]{0,63}$/;
const WRAP_AAD = Buffer.from(`${SPEC}/wrap`, 'utf8');
const WRAP_AAD_02 = Buffer.from(`${SPEC_02}/wrap`, 'utf8');
const X25519_INFO = `${SPEC}/wrap/x25519`;
export const HYBRID_INFO = `${SPEC_02}/wrap/hybrid`;
export { HYBRID_WRAP_TYPE };

/** AAD of a wrap record: the 0.1 types keep "ohana-capsule/0.1/wrap" ‖ kid in every header; the hybrid type uses "ohana-capsule/0.2/wrap" ‖ kid. */
export const wrapAad = (kid, type = 'passphrase') => Buffer.concat([type === HYBRID_WRAP_TYPE ? WRAP_AAD_02 : WRAP_AAD, Buffer.from(kid, 'utf8')]);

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

/** The hybrid recipient's public bundle out of a flat recipient `{ x25519_pub, mlkem768_pub }` or `{ keys: {…} }` or a HybridRecipientKey. */
function hybridPublicOf(r, index) {
  const src = r instanceof HybridRecipientKey ? r.publicKeys : r.keys ?? { x25519_pub: r.x25519_pub, mlkem768_pub: r.mlkem768_pub };
  try {
    const pub = typeof src.x25519_pub === 'string' ? src.x25519_pub : b64u.encode(raw32(src.x25519_pub, 'x25519_pub'));
    const kem = typeof src.mlkem768_pub === 'string' ? src.mlkem768_pub : b64u.encode(asBuffer(src.mlkem768_pub, 'mlkem768_pub'));
    return recipientBundleOf({ x25519_pub: pub, mlkem768_pub: kem });
  } catch (e) {
    throw new CapsuleError('bad-recipient', `recipient #${index}: ${e.message}`);
  }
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
    case HYBRID_WRAP_TYPE:
      return { type: HYBRID_WRAP_TYPE, kid: r.kid, publicKeys: hybridPublicOf(r, index) };
    default:
      throw new CapsuleError('bad-recipient', `recipient #${index}: unknown type`);
  }
}

/** Wrap the CDK for one recipient → wrapped_keys record. */
export async function wrapCdk(cdk, recipient, draw) {
  const { kid } = recipient;
  const aad = wrapAad(kid, recipient.type);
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
  if (recipient.type === HYBRID_WRAP_TYPE) {
    // spec 0.2 §3: KEK = HKDF(ss_x25519 ‖ ss_mlkem ‖ E ‖ kem_ct ‖ R ‖ kem_pub, "ohana-capsule/0.2/wrap/hybrid", 32)
    const R = b64u.decode(recipient.publicKeys.x25519_pub);
    const kemPub = b64u.decode(recipient.publicKeys.mlkem768_pub);
    const ephKey = x25519KeyFromSecret(draw(32, 'wrap-eph-secret'));
    const nonce = draw(NONCE_LEN, 'wrap-nonce');
    const E = Buffer.from(b64u.decode(publicKeyOf(ephKey)));
    const sharedX = ecdh(ephKey, x25519PublicKeyObject(R));
    const { sharedSecret: sharedKem, ciphertext: kemCt } = mlkemEncapsulate(mlkemPublicKeyObject(kemPub));
    const kek = hkdf(Buffer.concat([sharedX, sharedKem, E, kemCt, R, kemPub]), HYBRID_INFO, 32);
    try {
      const ct = aeadSeal(kek, nonce, aad, cdk);
      return { kid, type: HYBRID_WRAP_TYPE, eph: b64u.encode(E), kem_ct: b64u.encode(kemCt), nonce: b64u.encode(nonce), ct: b64u.encode(ct) };
    } finally {
      kek.fill(0);
      sharedX.fill(0);
      sharedKem.fill(0);
    }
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
    case HYBRID_WRAP_TYPE: {
      // `secretKey: HybridRecipientKey`, or the two halves `{ x25519SecretKey, mlkem768SecretKey }` (KeyObjects or PKCS#8 bytes) — BOTH are required
      let sk = r.secretKey;
      if (sk === undefined || sk === null) {
        if (r.x25519SecretKey === undefined || r.mlkem768SecretKey === undefined) throw new CapsuleError('bad-recipient', 'a hybrid credential needs secretKey (HybridRecipientKey) or BOTH x25519SecretKey and mlkem768SecretKey');
        const x = r.x25519SecretKey instanceof KeyObject ? r.x25519SecretKey : loadX25519SecretKey(r.x25519SecretKey);
        if (r.mlkem768SecretKey instanceof KeyObject) sk = new HybridRecipientKey({ x25519: x, mlkem768: r.mlkem768SecretKey });
        else sk = loadHybridRecipientKey({ x25519: x.export({ format: 'der', type: 'pkcs8' }), mlkem768: r.mlkem768SecretKey });
      }
      if (!(sk instanceof HybridRecipientKey)) throw new CapsuleError('bad-recipient', 'hybrid recipient needs a HybridRecipientKey');
      return { type: HYBRID_WRAP_TYPE, kid: r.kid, secretKey: sk };
    }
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
  let myKemPub = null;
  if (recipient.type === 'passphrase') pw = passphraseBytes(recipient.passphrase);
  if (recipient.type === 'x25519') myPub = Buffer.from(b64u.decode(publicKeyOf(recipient.secretKey)));
  if (recipient.type === HYBRID_WRAP_TYPE) {
    myPub = Buffer.from(b64u.decode(recipient.secretKey.publicKeys.x25519_pub));
    myKemPub = Buffer.from(b64u.decode(recipient.secretKey.publicKeys.mlkem768_pub));
  }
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
        } else if (w.type === HYBRID_WRAP_TYPE) {
          const E = b64u.decodeFixed(w.eph, 32, 'eph');
          const kemCt = b64u.decodeFixed(w.kem_ct, MLKEM.ciphertextBytes, 'kem_ct');
          const sharedX = ecdh(recipient.secretKey.x25519, x25519PublicKeyObject(E));
          const sharedKem = mlkemDecapsulate(recipient.secretKey.mlkem768, kemCt); // a foreign ciphertext yields a different secret: the AEAD below says wrong-key
          kek = hkdf(Buffer.concat([sharedX, sharedKem, E, kemCt, myPub, myKemPub]), HYBRID_INFO, 32);
          sharedX.fill(0);
          sharedKem.fill(0);
        } else {
          kek = Buffer.from(recipient.key);
        }
        const cdk = aeadOpen(kek, b64u.decode(w.nonce), wrapAad(w.kid, w.type), b64u.decode(w.ct));
        if (cdk.length === 32) return cdk;
      } catch (e) {
        // a missing post-quantum runtime is said out loud (never "wrong key"); everything else: try the next candidate, never reveal which step failed
        if (e instanceof CapsuleError && e.class === 'pq-unsupported') throw e;
      } finally {
        if (kek) kek.fill(0);
      }
    }
  } finally {
    if (pw) pw.fill(0);
  }
  throw noMatch();
}
