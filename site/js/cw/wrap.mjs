// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
//
// capsule-web · CDK wrapping (spec §2 · 0.2 §3): passphrase (scrypt) · x25519 (ephemeral-static ECDH + HKDF) · raw (32-byte key) ·
// hybrid-x25519-mlkem768 (0.2: OPENED here — an X25519 agreement AND an ML-KEM-768 decapsulation into ONE HKDF; both secrets needed — over WebCrypto ML-KEM-768,
// cw/pq.mjs; a browser without it refuses with `pq-unsupported`, never a guess. Sealing a 0.2 capsule is the Node reference's: this module never signs with ML-DSA).
// The order in which `draw` is called is part of the test-vector contract (spec/vectors/README.md):
//   passphrase: salt(16), nonce(12) · x25519: ephemeral secret(32), nonce(12) · raw: nonce(12) · hybrid: ephemeral secret(32), nonce(12)
//   (the ML-KEM encapsulation draws its own randomness from the platform — not from `draw`: spec 0.2 §7, known-answer vectors)
import { CapsuleError } from './errors.mjs';
import { b64u, asU8, concat, utf8 } from './bytes.mjs';
import { SPEC, SPEC_02, SCRYPT, NONCE_LEN, aeadSeal, aeadOpen, hkdf, passphraseBytes, scryptKey } from './crypto.mjs';
import { x25519Derive, x25519PublicOf } from './keys.mjs';
import { HYBRID_WRAP_TYPE, MLKEM, mlkemDecapsulate, mlkemPkcs8Parts, mlkemPublicOfExpanded } from './pq.mjs';

export const KID_RE = /^[A-Za-z0-9][A-Za-z0-9._:@+-]{0,63}$/;
const WRAP_AAD = utf8(`${SPEC}/wrap`);
const WRAP_AAD_02 = utf8(`${SPEC_02}/wrap`);
const X25519_INFO = `${SPEC}/wrap/x25519`;
export const HYBRID_INFO = `${SPEC_02}/wrap/hybrid`;
export { HYBRID_WRAP_TYPE };

/** AAD of a wrap record: the 0.1 types keep "ohana-capsule/0.1/wrap" ‖ kid in every header; the hybrid type uses "ohana-capsule/0.2/wrap" ‖ kid. */
export const wrapAad = (kid, type = 'passphrase') => concat(type === HYBRID_WRAP_TYPE ? WRAP_AAD_02 : WRAP_AAD, utf8(kid));

function raw32(x, what) {
  let b;
  try {
    b = typeof x === 'string' ? b64u.decodeFixed(x, 32, what) : asU8(x, what);
  } catch {
    throw new CapsuleError('bad-recipient', `${what} must be 32 bytes (a Uint8Array or 43 base64url characters)`);
  }
  if (b.length !== 32) throw new CapsuleError('bad-recipient', `${what} must be 32 bytes`);
  return new Uint8Array(b);
}

/** Validate a recipient given to createCapsule and return a normalized copy (no secret ever echoed in errors). */
export function normalizeCreateRecipient(r, index) {
  if (!r || typeof r !== 'object') throw new CapsuleError('bad-recipient', `recipient #${index} must be an object`);
  if (typeof r.kid !== 'string' || !KID_RE.test(r.kid)) throw new CapsuleError('bad-recipient', `recipient #${index}: kid must match ${KID_RE}`);
  switch (r.type) {
    case 'passphrase':
      passphraseBytes(r.passphrase).fill(0); // validates
      return { type: 'passphrase', kid: r.kid, passphrase: r.passphrase };
    case 'x25519':
      return { type: 'x25519', kid: r.kid, publicKey: raw32(r.publicKey, 'recipient publicKey') };
    case 'raw':
      return { type: 'raw', kid: r.kid, key: raw32(r.key, 'recipient key') };
    case HYBRID_WRAP_TYPE:
      // the browser twin VERIFIES and OPENS 0.2 capsules; it does not seal them (a 0.2 header needs a hybrid owner signature, which this module does not produce — the Node reference does)
      throw new CapsuleError('bad-options', `recipient #${index}: the browser implementation opens ${HYBRID_WRAP_TYPE} wraps but does not create them (seal 0.2 capsules with the Node reference)`);
    default:
      throw new CapsuleError('bad-recipient', `recipient #${index}: unknown type`);
  }
}

/** Wrap the CDK for one recipient → wrapped_keys record. `opts.onProgress(fraction)` follows the scrypt of a passphrase wrap. */
export async function wrapCdk(cdk, recipient, draw, opts = {}) {
  const { kid } = recipient;
  const aad = wrapAad(kid, recipient.type);
  if (recipient.type === 'passphrase') {
    const pw = passphraseBytes(recipient.passphrase);
    let kek = null;
    try {
      const salt = draw(SCRYPT.saltLen, 'wrap-salt');
      const nonce = draw(NONCE_LEN, 'wrap-nonce');
      kek = await scryptKey(pw, salt, SCRYPT, { onProgress: opts.onProgress });
      const ct = await aeadSeal(kek, nonce, aad, cdk);
      return {
        kid, type: 'passphrase', kdf: 'scrypt', N: SCRYPT.N, r: SCRYPT.r, p: SCRYPT.p,
        salt: b64u.encode(salt), nonce: b64u.encode(nonce), ct: b64u.encode(ct),
      };
    } finally {
      if (kek) kek.fill(0);
      pw.fill(0);
    }
  }
  if (recipient.type === 'x25519') {
    const R = recipient.publicKey;
    const eph = draw(32, 'wrap-eph-secret');
    const nonce = draw(NONCE_LEN, 'wrap-nonce');
    const E = await x25519PublicOf(eph);
    const shared = await x25519Derive(eph, R);
    const kek = await hkdf(concat(shared, E, R), X25519_INFO, 32);
    try {
      const ct = await aeadSeal(kek, nonce, aad, cdk);
      return { kid, type: 'x25519', eph: b64u.encode(E), nonce: b64u.encode(nonce), ct: b64u.encode(ct) };
    } finally {
      kek.fill(0);
      shared.fill(0);
      eph.fill(0);
    }
  }
  if (recipient.type === 'raw') {
    const nonce = draw(NONCE_LEN, 'wrap-nonce');
    const ct = await aeadSeal(recipient.key, nonce, aad, cdk);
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
      if (r.secret === undefined || r.secret === null) throw new CapsuleError('bad-recipient', 'an x25519 credential needs a secret (32 bytes)');
      let secret;
      try {
        secret = asU8(r.secret, 'x25519 secret');
      } catch {
        throw new CapsuleError('bad-key', 'x25519 secret must be 32 bytes');
      }
      if (secret.length !== 32) throw new CapsuleError('bad-key', 'x25519 secret must be 32 bytes');
      return { type: 'x25519', kid: r.kid, secret };
    }
    case 'raw':
      return { type: 'raw', kid: r.kid, key: raw32(r.key, 'recipient key') };
    case HYBRID_WRAP_TYPE: {
      // BOTH secret halves — the X25519 scalar (32 bytes) and the ML-KEM-768 key: EITHER `mlkemPkcs8` (the kit's own key file: seed ‖ expanded, or seed-only / expandedKey-only;
      // PAʻA PQ-4) OR `mlkemSeed` (64 bytes, d ‖ z, the `raw-seed` WebCrypto imports) — plus the recipient's PUBLIC ML-KEM key (1184 bytes; it is bound into the KEK). The public key is
      // DERIVED from the expanded key when the PKCS#8 carries one (PQ-5: a wrong caller-supplied public half can no longer silently turn into wrong-key); with a bare seed the holder
      // passes `mlkemPub` from its own public bundle (WebCrypto cannot derive the public half of an imported seed).
      if (r.x25519Secret === undefined || (r.mlkemSeed === undefined && r.mlkemPkcs8 === undefined)) throw new CapsuleError('bad-recipient', 'a hybrid credential needs x25519Secret (32 bytes) AND the ML-KEM-768 key — mlkemPkcs8 (the key file) or mlkemSeed (64 bytes) — plus mlkemPub (1184 bytes or its base64url) when the file holds no expanded key');
      let secret;
      let seed = null;
      let pub = null;
      try {
        secret = asU8(r.x25519Secret, 'x25519 secret');
        if (r.mlkemPkcs8 !== undefined) {
          const parts = mlkemPkcs8Parts(r.mlkemPkcs8);
          if (parts.seed === null) throw new CapsuleError('bad-key', 'this ML-KEM-768 PKCS#8 holds the expanded key only (no seed): WebCrypto imports a seed, so this browser cannot open with it — give the seed ‖ expanded file the kit wrote');
          seed = parts.seed;
          if (parts.expanded !== null) pub = mlkemPublicOfExpanded(parts.expanded);
        }
        if (seed === null) seed = asU8(r.mlkemSeed, 'ml-kem-768 seed');
        if (pub === null) {
          if (r.mlkemPub === undefined) throw new CapsuleError('bad-recipient', 'a hybrid credential from a bare seed needs mlkemPub (the recipient public ML-KEM-768 key, 1184 bytes or its base64url): WebCrypto cannot derive it from the seed');
          pub = typeof r.mlkemPub === 'string' ? b64u.decodeFixed(r.mlkemPub, MLKEM.publicBytes, 'ml-kem-768 public key') : asU8(r.mlkemPub, 'ml-kem-768 public key');
        }
      } catch (e) {
        if (e instanceof CapsuleError && (e.class === 'bad-key' || e.class === 'bad-recipient')) throw e;
        throw new CapsuleError('bad-key', 'hybrid credential: x25519Secret must be 32 bytes, mlkemSeed 64 bytes and mlkemPub 1184 bytes');
      }
      if (secret.length !== 32 || seed.length !== MLKEM.seedBytes || pub.length !== MLKEM.publicBytes) throw new CapsuleError('bad-key', 'hybrid credential: x25519Secret must be 32 bytes, mlkemSeed 64 bytes and mlkemPub 1184 bytes');
      return { type: HYBRID_WRAP_TYPE, kid: r.kid, x25519Secret: secret, mlkemSeed: seed, mlkemPub: new Uint8Array(pub) };
    }
    default:
      throw new CapsuleError('bad-recipient', 'unknown recipient type');
  }
}

/**
 * Open the wrapped CDK with a credential. Every matching wrap is tried (type, and kid when given).
 * Throws CapsuleError('wrong-key') with a deliberately uniform message when nothing opens — and `pq-unsupported`, said out loud, when a
 * hybrid wrap meets a WebCrypto without ML-KEM-768.
 */
export async function unwrapCdk(wrappedKeys, recipientIn, opts = {}) {
  const recipient = normalizeOpenRecipient(recipientIn);
  const candidates = wrappedKeys.filter((w) => w.type === recipient.type && (recipient.kid === undefined || w.kid === recipient.kid));
  const noMatch = () => new CapsuleError('wrong-key', 'the supplied credential does not open this capsule');
  if (candidates.length === 0) throw noMatch();
  let pw = null;
  let myPub = null;
  let myKemPub = null;
  if (recipient.type === 'passphrase') pw = passphraseBytes(recipient.passphrase);
  if (recipient.type === 'x25519') myPub = await x25519PublicOf(recipient.secret);
  if (recipient.type === HYBRID_WRAP_TYPE) {
    myPub = await x25519PublicOf(recipient.x25519Secret);
    myKemPub = recipient.mlkemPub;
  }
  try {
    for (const w of candidates) {
      let kek = null;
      try {
        if (w.type === 'passphrase') {
          kek = await scryptKey(pw, b64u.decode(w.salt), { N: w.N, r: w.r, p: w.p }, { onProgress: opts.onProgress });
        } else if (w.type === 'x25519') {
          const E = b64u.decodeFixed(w.eph, 32, 'eph');
          const shared = await x25519Derive(recipient.secret, E);
          kek = await hkdf(concat(shared, E, myPub), X25519_INFO, 32);
          shared.fill(0);
        } else if (w.type === HYBRID_WRAP_TYPE) {
          const E = b64u.decodeFixed(w.eph, 32, 'eph');
          const kemCt = b64u.decodeFixed(w.kem_ct, MLKEM.ciphertextBytes, 'kem_ct');
          const sharedX = await x25519Derive(recipient.x25519Secret, E);
          const sharedKem = await mlkemDecapsulate(recipient.mlkemSeed, kemCt); // a foreign ciphertext yields another secret: the AEAD below says wrong-key
          kek = await hkdf(concat(sharedX, sharedKem, E, kemCt, myPub, myKemPub), HYBRID_INFO, 32);
          sharedX.fill(0);
          sharedKem.fill(0);
        } else {
          kek = new Uint8Array(recipient.key);
        }
        const cdk = await aeadOpen(kek, b64u.decode(w.nonce), wrapAad(w.kid, w.type), b64u.decode(w.ct));
        if (cdk.length === 32) return cdk;
      } catch (e) {
        if (e instanceof CapsuleError && e.class === 'pq-unsupported') throw e; // never "wrong key" for a missing runtime
        // otherwise try the next candidate; never reveal which step failed
      } finally {
        if (kek) kek.fill(0);
      }
    }
  } finally {
    if (pw) pw.fill(0);
  }
  throw noMatch();
}
