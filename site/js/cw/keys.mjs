// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
//
// capsule-web · owner signing keys (Ed25519), recipient keys (X25519), the agent_ref key — all WebCrypto.
// Raw 32-byte seeds/secrets are imported through the fixed PKCS#8 prefixes (the same bytes capsule-core uses), so a
// seed → key derivation is deterministic and identical to Node's. Secrets are the CALLER'S bytes: the seed of an owner
// key is returned once by generateOwnerKeys() and is never stored, logged or sent anywhere by this package.
import { CapsuleError } from './errors.mjs';
import { b64u, hex, asU8, concat } from './bytes.mjs';
import { subtle, systemRng, agentRef, sha256 } from './crypto.mjs';
import { canonicalize } from './canonical.mjs';
import { MLDSA, HYBRID_SIG_ALG, HYBRID_SIG_BYTES, HYBRID_SIG_CHARS, mldsaVerify, splitHybridSig } from './pq.mjs';

const ED_PKCS8 = hex.decode('302e020100300506032b657004220420');
const X_PKCS8 = hex.decode('302e020100300506032b656e04220420');
const X_BASEPOINT = (() => { const b = new Uint8Array(32); b[0] = 9; return b; })();

const platform = (e, what) => (e instanceof CapsuleError ? e
  : new CapsuleError('internal-error', `WebCrypto ${what} failed (${e && e.name ? e.name : 'error'}) — this browser may lack Ed25519/X25519 in WebCrypto`));

function key32(x, what) {
  let b;
  try {
    b = asU8(x, what);
  } catch {
    throw new CapsuleError('bad-key', `${what} must be 32 bytes`);
  }
  if (b.length !== 32) throw new CapsuleError('bad-key', `${what} must be 32 bytes`);
  return b;
}

// ── Ed25519 ──

/**
 * Deterministic Ed25519 owner key from a 32-byte seed (RFC 8032).
 * @returns {Promise<{publicKey:string, sign:(msg:Uint8Array)=>Promise<Uint8Array>}>} publicKey = b64u(32)
 */
export async function ownerKeyFromSeed(seed32) {
  const seed = key32(seed32, 'seed');
  const pkcs8 = concat(ED_PKCS8, seed);
  try {
    const s = subtle();
    // the public key comes out of the JWK `x` of an extractable import; the signing key kept is NOT extractable
    const tmp = await s.importKey('pkcs8', pkcs8, { name: 'Ed25519' }, true, ['sign']);
    const jwk = await s.exportKey('jwk', tmp);
    const publicKey = b64u.encode(b64u.decodeFixed(jwk.x, 32, 'public key'));
    const signKey = await s.importKey('pkcs8', pkcs8, { name: 'Ed25519' }, false, ['sign']);
    return {
      publicKey,
      sign: async (msg) => {
        try {
          return new Uint8Array(await subtle().sign({ name: 'Ed25519' }, signKey, asU8(msg, 'message')));
        } catch (e) { throw platform(e, 'sign'); }
      },
    };
  } catch (e) { throw platform(e, 'Ed25519 import'); } finally { pkcs8.fill(0); }
}

/** A fresh owner key. `seed` (32 random bytes from getRandomValues) is THE secret to keep; losing it loses the signing key. */
export async function generateOwnerKeys() {
  const seed = systemRng(32);
  const k = await ownerKeyFromSeed(seed);
  return { seed, publicKey: k.publicKey, sign: k.sign };
}

/** Detached Ed25519 verification with b64u I/O. Never throws: any malformed input is simply `false`. */
export async function verifyDetached(publicKeyB64u, message, sigB64u) {
  try {
    const sig = b64u.decodeFixed(sigB64u, 64, 'signature');
    const pub = b64u.decodeFixed(publicKeyB64u, 32, 'public key');
    const s = subtle();
    const k = await s.importKey('raw', pub, { name: 'Ed25519' }, false, ['verify']);
    return (await s.verify({ name: 'Ed25519' }, k, sig, asU8(message, 'message'))) === true;
  } catch {
    return false;
  }
}

// ── the hybrid owner bundle (0.2) ──

/** `{ ed25519_pub, mldsa65_pub }` (b64u) validated → a frozen copy with exactly those two keys; throws bad-key. */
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
export const isOwnerBundle = (x) => { try { ownerBundleOf(x); return true; } catch { return false; } };
/** owner_id = "oid1:" ‖ b64u(SHA256(canonical(bundle))) — 48 characters; the prefix keeps an owner_id from ever looking like an Ed25519 key (spec 0.2 §2, PAʻA PQ-1). */
export const OWNER_ID_PREFIX = 'oid1:';
const OWNER_ID_RE = /^oid1:[A-Za-z0-9_-]{43}$/;
const B64U_32_RE = /^[A-Za-z0-9_-]{43}$/;
export async function ownerIdOf(bundle) {
  return OWNER_ID_PREFIX + b64u.encode(await sha256(canonicalize(ownerBundleOf(bundle))));
}
/** true iff `s` has the owner_id shape ("oid1:" + canonical base64url of 32 bytes). */
export const isOwnerId = (s) => { if (typeof s !== 'string' || !OWNER_ID_RE.test(s)) return false; try { return b64u.encode(b64u.decodeFixed(s.slice(OWNER_ID_PREFIX.length), 32, 'owner_id')) === s.slice(OWNER_ID_PREFIX.length); } catch { return false; } }; // canonical: re-encodes to itself
/** The 32 digest bytes of an owner_id (what capsule_aad binds). Throws bad-key for anything else. */
export function ownerIdBytes(s) {
  if (!isOwnerId(s)) throw new CapsuleError('bad-key', 'not an owner_id ("oid1:" followed by 43 base64url characters)');
  return b64u.decodeFixed(s.slice(OWNER_ID_PREFIX.length), 32, 'owner_id');
}
/** true iff `s` has the shape of a 0.1 owner_pub / Ed25519 public key (canonical base64url of 32 bytes). */
export const isEd25519PubString = (s) => { if (typeof s !== 'string' || !B64U_32_RE.test(s)) return false; try { return b64u.encode(b64u.decodeFixed(s, 32, 'owner_pub')) === s; } catch { return false; } }; // canonical: re-encodes to itself

/**
 * The detailed verdict of a detached signature — the same contract as capsule-core's verifyDetachedDetail:
 *   pub = b64u(32) string              → Ed25519 (86 chars); `alg: 'ed25519'`
 *   pub = { ed25519_pub, mldsa65_pub } → hybrid (4498 chars); `ok` ONLY when BOTH halves verify (law L26)
 * Never throws for a bad signature or key; a WebCrypto without ML-DSA-65 answers `pq_unsupported: true` and `ok: false`.
 */
export async function verifyDetachedDetail(pub, message, sigB64u) {
  if (typeof pub === 'string') {
    const ok = await verifyDetached(pub, message, sigB64u);
    return { ok, alg: 'ed25519', ed25519: ok, mldsa65: null };
  }
  let bundle;
  try { bundle = ownerBundleOf(pub); } catch { return { ok: false, alg: null, ed25519: false, mldsa65: false }; }
  let raw;
  try { raw = typeof sigB64u === 'string' && sigB64u.length === HYBRID_SIG_CHARS ? b64u.decodeFixed(sigB64u, HYBRID_SIG_BYTES, 'hybrid signature') : null; } catch { raw = null; }
  const halves = raw ? splitHybridSig(raw) : null;
  if (!halves) return { ok: false, alg: HYBRID_SIG_ALG, ed25519: false, mldsa65: false };
  const ed = await verifyDetached(bundle.ed25519_pub, message, b64u.encode(halves.ed25519));
  let ml;
  try {
    ml = await mldsaVerify(b64u.decode(bundle.mldsa65_pub), message, halves.mldsa65);
  } catch (e) {
    if (e instanceof CapsuleError && e.class === 'pq-unsupported') return { ok: false, alg: HYBRID_SIG_ALG, ed25519: ed, mldsa65: null, pq_unsupported: true };
    ml = false;
  }
  return { ok: ed && ml, alg: HYBRID_SIG_ALG, ed25519: ed, mldsa65: ml };
}

// ── X25519 ──

async function x25519PrivateKey(secret) {
  const pkcs8 = concat(X_PKCS8, secret);
  try {
    return await subtle().importKey('pkcs8', pkcs8, { name: 'X25519' }, false, ['deriveBits']);
  } finally { pkcs8.fill(0); }
}

/** X25519 shared secret (32 bytes); refuses the all-zero result of a low-order peer key. */
export async function x25519Derive(secret32, peerPublic32) {
  const secret = key32(secret32, 'x25519 secret');
  const peer = key32(peerPublic32, 'x25519 public key');
  let shared;
  try {
    const s = subtle();
    const priv = await x25519PrivateKey(secret);
    const pub = await s.importKey('raw', peer, { name: 'X25519' }, false, []);
    shared = new Uint8Array(await s.deriveBits({ name: 'X25519', public: pub }, priv, 256));
  } catch {
    throw new CapsuleError('bad-recipient', 'x25519 key agreement failed (invalid or low-order public key)');
  }
  if (shared.every((x) => x === 0)) throw new CapsuleError('bad-recipient', 'x25519 key agreement produced an all-zero secret');
  return shared;
}

/** The public key of an X25519 secret: X25519(secret, 9). */
export async function x25519PublicOf(secret32) {
  const secret = key32(secret32, 'x25519 secret');
  try {
    const s = subtle();
    const priv = await x25519PrivateKey(secret);
    const base = await s.importKey('raw', X_BASEPOINT, { name: 'X25519' }, false, []);
    return new Uint8Array(await s.deriveBits({ name: 'X25519', public: base }, priv, 256));
  } catch (e) { throw platform(e, 'X25519'); }
}

/** @returns {Promise<{publicKey:string, secret:Uint8Array}>} publicKey = b64u(32); `secret` is a private copy of the 32-byte scalar */
export async function x25519KeyFromSecret(secret32) {
  const secret = new Uint8Array(key32(secret32, 'x25519 secret'));
  const pub = await x25519PublicOf(secret);
  return { publicKey: b64u.encode(pub), secret };
}

/** A fresh X25519 recipient key pair; keep `secret` safe — it is the only way to open that wrap. */
export async function generateX25519() {
  return x25519KeyFromSecret(systemRng(32));
}

// ── agent_ref (spec §2) ──

/** agent_ref = b64u(HMAC-SHA256(refKey, "ohana-agent:" ‖ slug)[0:16]) */
export async function agentRefFor(slug, refKey32) {
  if (typeof slug !== 'string' || slug.length === 0) throw new CapsuleError('bad-agent', 'slug must be a non-empty string');
  const k = key32(refKey32, 'refKey');
  return b64u.encode(await agentRef(k, slug));
}

