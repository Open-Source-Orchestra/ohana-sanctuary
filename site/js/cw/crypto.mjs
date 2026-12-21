// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
//
// capsule-web · primitives of suite `oc1` (spec §1) over WebCrypto only (globalThis.crypto.subtle): SHA-256, HKDF-SHA256,
// HMAC-SHA256, AES-256-GCM; scrypt is the pure-JS port in scrypt.mjs. crypto.subtle exists only in a SECURE CONTEXT
// (https or localhost) — anywhere else every call here fails with a clear `internal-error`.
//
// Zeroing: Uint8Array copies this module owns (CDK, KEKs, passphrase bytes) are overwritten when done, best effort —
// CryptoKey objects cannot be wiped and the JS engine may have copied bytes; this is hygiene, not a promise.
import { CapsuleError } from './errors.mjs';
import { asU8, utf8, concat, be64, isWellFormed } from './bytes.mjs';
import { scrypt } from './scrypt.mjs';

export const SPEC = 'ohana-capsule/0.1';
export const SPEC_02 = 'ohana-capsule/0.2'; // post-quantum ready: hybrid wraps + hybrid signatures (spec/capsule-0.2.md); the data layer below is the same
export const SPECS = Object.freeze([SPEC, SPEC_02]);
export const SUITE = 'oc1';
export const SCRYPT = Object.freeze({ N: 32768, r: 8, p: 1, dkLen: 32, saltLen: 16 });
export const NONCE_LEN = 12;
const TAG_LEN = 16;
const ZERO32 = new Uint8Array(32);

export function subtle() {
  const s = globalThis.crypto?.subtle;
  if (!s) throw new CapsuleError('internal-error', 'WebCrypto (crypto.subtle) is not available here: a secure context (https or localhost) is required');
  return s;
}

const wrapPlatform = (e, what) => {
  if (e instanceof CapsuleError) return e;
  const name = e && e.name ? String(e.name) : 'error';
  return new CapsuleError('internal-error', `WebCrypto ${what} failed (${name})`);
};

export async function sha256(...parts) {
  const data = parts.length === 1 ? asU8(parts[0], 'sha256 input') : concat(...parts.map((p) => asU8(p, 'sha256 input')));
  try {
    return new Uint8Array(await subtle().digest('SHA-256', data));
  } catch (e) { throw wrapPlatform(e, 'digest'); }
}
export const sha256hex = async (...parts) => {
  const d = await sha256(...parts);
  let out = '';
  for (let i = 0; i < d.length; i++) out += (d[i] < 16 ? '0' : '') + d[i].toString(16);
  return out;
};

/** HKDF-SHA256, salt = 32 zero bytes (spec §1), info = ASCII string. */
export async function hkdf(ikm, info, length) {
  try {
    const s = subtle();
    const key = await s.importKey('raw', asU8(ikm, 'hkdf input'), 'HKDF', false, ['deriveBits']);
    return new Uint8Array(await s.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: ZERO32, info: utf8(info) }, key, length * 8));
  } catch (e) { throw wrapPlatform(e, 'hkdf'); }
}

/** HMAC-SHA256 with a non-empty key. */
export async function hmacSha256(key, message) {
  try {
    const s = subtle();
    const k = await s.importKey('raw', asU8(key, 'hmac key'), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    return new Uint8Array(await s.sign('HMAC', k, asU8(message, 'hmac message')));
  } catch (e) { throw wrapPlatform(e, 'hmac'); }
}

/** AES-256-GCM seal → ciphertext ‖ 16-byte tag. */
export async function aeadSeal(key, nonce, aad, plaintext) {
  if (key.length !== 32) throw new TypeError('AEAD key must be 32 bytes');
  if (nonce.length !== NONCE_LEN) throw new TypeError('AEAD nonce must be 12 bytes');
  try {
    const s = subtle();
    const k = await s.importKey('raw', key, { name: 'AES-GCM' }, false, ['encrypt']);
    return new Uint8Array(await s.encrypt({ name: 'AES-GCM', iv: nonce, additionalData: aad, tagLength: TAG_LEN * 8 }, k, plaintext));
  } catch (e) { throw wrapPlatform(e, 'encrypt'); }
}

/** AES-256-GCM open. Throws CapsuleError('decrypt-failed') on any authentication failure. */
export async function aeadOpen(key, nonce, aad, sealed) {
  if (sealed.length < TAG_LEN) throw new CapsuleError('decrypt-failed', 'ciphertext shorter than the authentication tag');
  let k;
  try {
    k = await subtle().importKey('raw', key, { name: 'AES-GCM' }, false, ['decrypt']);
  } catch (e) { throw wrapPlatform(e, 'decrypt'); }
  try {
    return new Uint8Array(await subtle().decrypt({ name: 'AES-GCM', iv: nonce, additionalData: aad, tagLength: TAG_LEN * 8 }, k, sealed));
  } catch {
    throw new CapsuleError('decrypt-failed', 'authentication failed');
  }
}

// ── derived keys, nonces and AADs (spec §5, §6) ──

/** capsule_aad = SHA256(spec ‖ salt ‖ owner_bytes ‖ be64(seq)) — the header's own spec string; owner_pub (0.1) or owner_id (0.2). */
export const capsuleAad = (saltBytes, ownerPubBytes, seq, spec = SPEC) => sha256(utf8(spec), saltBytes, ownerPubBytes, be64(seq));
export const chunkKey = (cdk, i) => hkdf(cdk, `${SPEC}/chunk/${i}`, 32);
export const chunkNonce = (i) => concat(new Uint8Array(4), be64(i));
export const chunkAad = (capAad, i, total) => concat(capAad, be64(i), be64(total));
export const manifestKey = (cdk) => hkdf(cdk, `${SPEC}/manifest`, 32);
export const manifestAad = (capAad) => concat(capAad, utf8('manifest'));

export async function sealChunk(cdk, capAad, i, total, plaintext) {
  const key = await chunkKey(cdk, i);
  try {
    return await aeadSeal(key, chunkNonce(i), chunkAad(capAad, i, total), plaintext);
  } finally {
    key.fill(0);
  }
}
export async function openChunk(cdk, capAad, i, total, sealed) {
  const key = await chunkKey(cdk, i);
  try {
    return await aeadOpen(key, chunkNonce(i), chunkAad(capAad, i, total), sealed);
  } finally {
    key.fill(0);
  }
}

export async function sealManifest(cdk, capAad, nonce, manifestBytes) {
  const key = await manifestKey(cdk);
  try {
    return await aeadSeal(key, nonce, manifestAad(capAad), manifestBytes);
  } finally {
    key.fill(0);
  }
}
export async function openManifest(cdk, capAad, nonce, sealed) {
  const key = await manifestKey(cdk);
  try {
    return await aeadOpen(key, nonce, manifestAad(capAad), sealed);
  } finally {
    key.fill(0);
  }
}

// ── scrypt (pure JS) ──

export async function scryptKey(passphraseBytesNfc, salt, params = SCRYPT, opts = {}) {
  try {
    return await scrypt(passphraseBytesNfc, salt, { N: params.N, r: params.r, p: params.p, dkLen: SCRYPT.dkLen }, opts);
  } catch (e) {
    if (e instanceof CapsuleError) throw e;
    throw new CapsuleError('kdf-failed', 'scrypt failed');
  }
}

/** passphrase string/bytes → UTF-8 bytes of the NFC form (spec §2). */
export function passphraseBytes(passphrase) {
  let str;
  if (typeof passphrase === 'string') str = passphrase;
  else {
    try {
      str = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(asU8(passphrase, 'passphrase'));
    } catch {
      throw new CapsuleError('bad-recipient', 'passphrase bytes are not valid UTF-8');
    }
  }
  if (!isWellFormed(str)) throw new CapsuleError('bad-recipient', 'passphrase is not well-formed Unicode');
  if (str.length === 0) throw new CapsuleError('bad-recipient', 'passphrase must not be empty');
  return utf8(str.normalize('NFC'));
}

// ── agent_ref (spec §2) ──

export async function agentRef(refKey, slug) {
  const mac = await hmacSha256(refKey, utf8(`ohana-agent:${slug}`));
  return mac.subarray(0, 16);
}

// ── randomness ──

/** Production randomness: crypto.getRandomValues only — never Math.random. */
export function systemRng(n) {
  const c = globalThis.crypto;
  if (!c || typeof c.getRandomValues !== 'function') throw new CapsuleError('internal-error', 'crypto.getRandomValues is not available');
  const out = new Uint8Array(n);
  for (let o = 0; o < n; o += 65536) c.getRandomValues(out.subarray(o, Math.min(n, o + 65536)));
  return out;
}

/** Wrap an rng so every draw is checked for type and length. */
export function checkedRng(rng) {
  return (n, label = 'value') => {
    const b = rng(n);
    if (!(b instanceof Uint8Array) || b.length !== n) throw new CapsuleError('bad-rng', `rng returned wrong length for ${label}`);
    return new Uint8Array(b); // a private copy: callers wipe what they drew, never the rng's own buffer
  };
}
