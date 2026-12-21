// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
//
// Primitives of suite `oc1` (spec §1). Everything goes through named imports from node:crypto so the
// guard tests can observe every AEAD call / every random draw (module.syncBuiltinESMExports).
// The DATA LAYER is the same in 0.1 and 0.2 (AES-256-GCM, HKDF-SHA256, scrypt; the chunk/manifest HKDF labels keep the 0.1 text);
// what a 0.2 header changes is its own spec string in `capsule_aad` and in the signature prefix (spec/capsule-0.2.md §5).
import {
  createHash, createHmac, createCipheriv, createDecipheriv, hkdfSync, randomBytes, scrypt as nodeScrypt,
} from 'node:crypto';
import { CapsuleError } from './errors.mjs';
import { be64, asBuffer } from './bytes.mjs';

export const SPEC = 'ohana-capsule/0.1';
export const SPEC_02 = 'ohana-capsule/0.2';
export const SPECS = Object.freeze([SPEC, SPEC_02]);
export const SUITE = 'oc1';
export const SCRYPT = Object.freeze({ N: 32768, r: 8, p: 1, dkLen: 32, saltLen: 16 });
const ZERO32 = Buffer.alloc(32);
const TAG_LEN = 16;
export const NONCE_LEN = 12;

const ascii = (s) => Buffer.from(s, 'utf8');

export function sha256(...parts) {
  const h = createHash('sha256');
  for (const p of parts) h.update(p);
  return h.digest();
}
export const sha256hex = (...parts) => sha256(...parts).toString('hex');

/** HKDF-SHA256, salt = 32 zero bytes (spec §1), info = ASCII string. */
export function hkdf(ikm, info, length) {
  return Buffer.from(hkdfSync('sha256', ikm, ZERO32, ascii(info), length));
}

/** AES-256-GCM seal → ciphertext ‖ 16-byte tag. */
export function aeadSeal(key, nonce, aad, plaintext) {
  if (key.length !== 32) throw new TypeError('AEAD key must be 32 bytes');
  if (nonce.length !== NONCE_LEN) throw new TypeError('AEAD nonce must be 12 bytes');
  const c = createCipheriv('aes-256-gcm', key, nonce, { authTagLength: TAG_LEN });
  c.setAAD(aad);
  const ct = Buffer.concat([c.update(plaintext), c.final()]);
  return Buffer.concat([ct, c.getAuthTag()]);
}

/** AES-256-GCM open. Throws CapsuleError('decrypt-failed') on any authentication failure. */
export function aeadOpen(key, nonce, aad, sealed) {
  if (sealed.length < TAG_LEN) throw new CapsuleError('decrypt-failed', 'ciphertext shorter than the authentication tag');
  const tag = sealed.subarray(sealed.length - TAG_LEN);
  const ct = sealed.subarray(0, sealed.length - TAG_LEN);
  try {
    const d = createDecipheriv('aes-256-gcm', key, nonce, { authTagLength: TAG_LEN });
    d.setAAD(aad);
    d.setAuthTag(tag);
    return Buffer.concat([d.update(ct), d.final()]);
  } catch {
    throw new CapsuleError('decrypt-failed', 'authentication failed');
  }
}

// ── derived keys, nonces and AADs (spec §5, §6) ──

/**
 * capsule_aad = SHA256(spec ‖ salt ‖ owner_bytes ‖ be64(seq)). `owner_bytes` is the 32-byte owner_pub of a 0.1 header, or the 32-byte
 * owner_id (SHA256 of the owner bundle) of a 0.2 header; `spec` is the header's own spec string (default 0.1).
 */
export const capsuleAad = (saltBytes, ownerBytes, seq, spec = SPEC) =>
  sha256(ascii(spec), saltBytes, ownerBytes, be64(seq));

export const chunkKey = (cdk, i) => hkdf(cdk, `${SPEC}/chunk/${i}`, 32);
export const chunkNonce = (i) => Buffer.concat([Buffer.alloc(4), be64(i)]);
export const chunkAad = (capAad, i, total) => Buffer.concat([capAad, be64(i), be64(total)]);
export const manifestKey = (cdk) => hkdf(cdk, `${SPEC}/manifest`, 32);
export const manifestAad = (capAad) => Buffer.concat([capAad, ascii('manifest')]);

export function sealChunk(cdk, capAad, i, total, plaintext) {
  const key = chunkKey(cdk, i);
  try {
    return aeadSeal(key, chunkNonce(i), chunkAad(capAad, i, total), plaintext);
  } finally {
    key.fill(0);
  }
}
export function openChunk(cdk, capAad, i, total, sealed) {
  const key = chunkKey(cdk, i);
  try {
    return aeadOpen(key, chunkNonce(i), chunkAad(capAad, i, total), sealed);
  } finally {
    key.fill(0);
  }
}

export function sealManifest(cdk, capAad, nonce, manifestBytes) {
  const key = manifestKey(cdk);
  try {
    return aeadSeal(key, nonce, manifestAad(capAad), manifestBytes);
  } finally {
    key.fill(0);
  }
}
export function openManifest(cdk, capAad, nonce, sealed) {
  const key = manifestKey(cdk);
  try {
    return aeadOpen(key, nonce, manifestAad(capAad), sealed);
  } finally {
    key.fill(0);
  }
}

// ── scrypt ──

export function scryptKey(passphraseBytes, salt, params = SCRYPT) {
  return new Promise((resolve, reject) => {
    nodeScrypt(passphraseBytes, salt, SCRYPT.dkLen,
      { N: params.N, r: params.r, p: params.p, maxmem: 128 * 1024 * 1024 },
      (err, key) => (err ? reject(new CapsuleError('kdf-failed', 'scrypt failed')) : resolve(key)));
  });
}

/** passphrase string/bytes → UTF-8 bytes of the NFC form (spec §2). */
export function passphraseBytes(passphrase) {
  let str;
  if (typeof passphrase === 'string') str = passphrase;
  else {
    try {
      str = new TextDecoder('utf-8', { fatal: true }).decode(asBuffer(passphrase, 'passphrase'));
    } catch {
      throw new CapsuleError('bad-recipient', 'passphrase bytes are not valid UTF-8');
    }
  }
  if (!str.isWellFormed()) throw new CapsuleError('bad-recipient', 'passphrase is not well-formed Unicode');
  if (str.length === 0) throw new CapsuleError('bad-recipient', 'passphrase must not be empty');
  return Buffer.from(str.normalize('NFC'), 'utf8');
}

// ── agent_ref (spec §2) ──

export function agentRef(refKey, slug) {
  const mac = createHmac('sha256', refKey).update(ascii(`ohana-agent:${slug}`)).digest();
  return mac.subarray(0, 16);
}

// ── randomness ──

/** Production randomness. Test-vector mode replaces this with the caller's `rng`; nothing in src/ or bin/ ever does. */
export const systemRng = (n) => randomBytes(n);

/** Wrap an rng so every draw is checked for type and length. */
export function checkedRng(rng) {
  return (n, label = 'value') => {
    const b = rng(n);
    const buf = Buffer.isBuffer(b) ? b : b instanceof Uint8Array ? Buffer.from(b) : null;
    if (!buf || buf.length !== n) throw new CapsuleError('bad-rng', `rng returned wrong length for ${label}`);
    return buf;
  };
}
