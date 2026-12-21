// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
//
// capsule.json (spec 0.1 §3 · spec 0.2 §4) and capsule.sig (spec 0.1 §4 · spec 0.2 §6): strict shape validation, capsule_id, signature.
// Two header shapes are read: 0.1 (`owner_pub`, Ed25519 signature of 86 characters) and 0.2 (`sig_alg`, `owner` bundle, `owner_id`,
// a hybrid Ed25519 ‖ ML-DSA-65 signature of 4498 characters, and the `hybrid-x25519-mlkem768` wrap type). A 0.2 header is refused unless it
// is hybrid-signed; a hybrid wrap in a 0.1 header is refused (header-malformed): the format tells a reader exactly what to verify.
import { CapsuleError } from './errors.mjs';
import { b64u, HEX64_RE, ctEqual } from './bytes.mjs';
import { canonicalize, parseCanonical } from './canonical.mjs';
import { SPEC, SPEC_02, SUITE, SCRYPT, sha256hex } from './crypto.mjs';
import { signDetached, verifyDetachedDetail, ownerBundleOf, ownerIdOf, ownerIdBytes, isOwnerId, HybridSigningKey } from './keys.mjs';
import { KID_RE } from './wrap.mjs';
import { HYBRID_SIG_ALG, HYBRID_WRAP_TYPE, HYBRID_SIG_CHARS, MLKEM, MLDSA } from './pq.mjs';

export const SIG_PREFIX = Buffer.from(`${SPEC}/sig\n`, 'utf8');
export const sigPrefix = (spec) => Buffer.from(`${spec}/sig\n`, 'utf8');
export const DEFAULT_CHUNK_SIZE = 262144;
export const MIN_CHUNK_SIZE = 16;
export const MAX_CHUNK_SIZE = 2 ** 28;
export const MAX_HEADER_BYTES = 1024 * 1024;
export const MAX_WRAPS = 32;
export const HYDRATION = Object.freeze(['core', 'project', 'full']);
export const ED25519_SIG_CHARS = 86;

const HEADER_KEYS = ['agent_ref', 'capsule_id', 'chunk_size', 'chunks', 'created', 'hydration', 'manifest', 'owner_pub', 'previous', 'salt', 'seq', 'spec', 'suite', 'wrapped_keys'];
const HEADER_KEYS_02 = ['agent_ref', 'capsule_id', 'chunk_size', 'chunks', 'created', 'hydration', 'manifest', 'owner', 'owner_id', 'previous', 'salt', 'seq', 'sig_alg', 'spec', 'suite', 'wrapped_keys'];
const WRAP_KEYS = {
  passphrase: ['N', 'ct', 'kdf', 'kid', 'nonce', 'p', 'r', 'salt', 'type'],
  x25519: ['ct', 'eph', 'kid', 'nonce', 'type'],
  raw: ['ct', 'kid', 'nonce', 'type'],
  [HYBRID_WRAP_TYPE]: ['ct', 'eph', 'kem_ct', 'kid', 'nonce', 'type'],
};

const CREATED_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})Z$/;

export function isRfc3339Utc(s) {
  if (typeof s !== 'string') return false;
  const m = CREATED_RE.exec(s);
  if (!m) return false;
  const d = new Date(s);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 19) + 'Z' === s;
}

/** Format a Date/ms/ISO string/function result as RFC 3339 UTC with second precision. */
export function formatCreated(now) {
  let v = typeof now === 'function' ? now() : now;
  if (v === undefined) v = new Date();
  const d = v instanceof Date ? v : new Date(v);
  if (Number.isNaN(d.getTime())) throw new CapsuleError('bad-options', 'now is not a valid time');
  return d.toISOString().slice(0, 19) + 'Z';
}

const malformed = (msg) => new CapsuleError('header-malformed', msg);
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isInt = (v, min, max) => Number.isInteger(v) && v >= min && v <= max;

function exactKeys(obj, keys, what) {
  const have = Object.keys(obj).sort();
  const want = [...keys].sort();
  if (have.length !== want.length || have.some((k, i) => k !== want[i])) throw malformed(`${what}: unexpected or missing fields`);
}

function b64uFixed(v, n, what) {
  try {
    return b64u.decodeFixed(v, n, what);
  } catch {
    throw malformed(`${what} must be base64url of ${n} bytes`);
  }
}

/** true iff the header is a 0.2 (hybrid, post-quantum) header. Only call on a validated header, or on an object whose `spec` you have read. */
export const isPqHeader = (h) => isObj(h) && h.spec === SPEC_02;
/** The 32 bytes that identify the owner in `capsule_aad`: owner_pub (0.1) or the digest inside owner_id (0.2; the "oid1:" prefix is not part of them). */
export const ownerBytesOf = (h) => (isPqHeader(h) ? Buffer.from(ownerIdBytes(h.owner_id)) : b64u.decode(h.owner_pub));
/** The owner identity string a trust anchor is compared with: owner_pub (0.1) or owner_id (0.2). */
export const ownerIdentityOf = (h) => (isPqHeader(h) ? h.owner_id : h.owner_pub);
/** The signature algorithm a header announces. */
export const sigAlgOf = (h) => (isPqHeader(h) ? HYBRID_SIG_ALG : 'ed25519');
/** How many characters capsule.sig has for this header. */
export const sigCharsOf = (h) => (isPqHeader(h) ? HYBRID_SIG_CHARS : ED25519_SIG_CHARS);

/** Validate a parsed header object. Throws CapsuleError (header-malformed | unsupported-spec | unsupported-suite | unsupported-kdf). */
export function validateHeader(h) {
  if (!isObj(h)) throw malformed('header must be a JSON object');
  if (h.spec !== SPEC && h.spec !== SPEC_02) throw new CapsuleError('unsupported-spec', 'unknown spec value');
  if (h.suite !== SUITE) throw new CapsuleError('unsupported-suite', 'unknown suite value');
  const pq = h.spec === SPEC_02;
  exactKeys(h, pq ? HEADER_KEYS_02 : HEADER_KEYS, 'header');
  if (!isRfc3339Utc(h.created)) throw malformed('created must be RFC 3339 UTC with a Z suffix');
  if (!isInt(h.seq, 1, 2 ** 53)) throw malformed('seq must be an integer >= 1');
  if (h.seq === 1) {
    if (h.previous !== null) throw malformed('previous must be null when seq is 1');
  } else if (typeof h.previous !== 'string' || !HEX64_RE.test(h.previous)) {
    throw malformed('previous must be a capsule_id when seq > 1');
  }
  b64uFixed(h.agent_ref, 16, 'agent_ref');
  if (pq) {
    if (h.sig_alg !== HYBRID_SIG_ALG) throw malformed(`sig_alg must be ${HYBRID_SIG_ALG} in a ${SPEC_02} header`);
    if (!isObj(h.owner)) throw malformed('owner must be an object { ed25519_pub, mldsa65_pub }');
    exactKeys(h.owner, ['ed25519_pub', 'mldsa65_pub'], 'owner');
    b64uFixed(h.owner.ed25519_pub, 32, 'owner.ed25519_pub');
    b64uFixed(h.owner.mldsa65_pub, MLDSA.publicBytes, 'owner.mldsa65_pub');
    if (!isOwnerId(h.owner_id)) throw malformed('owner_id must be "oid1:" followed by 43 base64url characters (the SHA-256 of the owner bundle)');
    if (!ctEqual(ownerIdOf(h.owner), h.owner_id)) throw malformed('owner_id is not the SHA-256 of the owner bundle');
  } else {
    b64uFixed(h.owner_pub, 32, 'owner_pub');
  }
  b64uFixed(h.salt, 16, 'salt');
  if (!isInt(h.chunk_size, MIN_CHUNK_SIZE, MAX_CHUNK_SIZE)) throw malformed('chunk_size out of range');
  if (!isObj(h.chunks)) throw malformed('chunks must be an object');
  exactKeys(h.chunks, ['count'], 'chunks');
  if (!isInt(h.chunks.count, 0, 2 ** 40)) throw malformed('chunks.count out of range');
  if (!isObj(h.manifest)) throw malformed('manifest must be an object');
  exactKeys(h.manifest, ['bytes', 'ct_sha256', 'nonce'], 'manifest');
  b64uFixed(h.manifest.nonce, 12, 'manifest.nonce');
  if (!isInt(h.manifest.bytes, 16, 2 ** 40)) throw malformed('manifest.bytes out of range');
  if (typeof h.manifest.ct_sha256 !== 'string' || !HEX64_RE.test(h.manifest.ct_sha256)) throw malformed('manifest.ct_sha256 must be lowercase hex sha-256');
  if (!Array.isArray(h.wrapped_keys) || h.wrapped_keys.length < 1 || h.wrapped_keys.length > MAX_WRAPS) throw malformed('wrapped_keys must hold 1..32 records');
  const kids = new Set();
  for (const w of h.wrapped_keys) {
    if (!isObj(w) || typeof w.type !== 'string' || !(w.type in WRAP_KEYS)) throw malformed('wrapped key has an unknown type');
    if (w.type === HYBRID_WRAP_TYPE && !pq) throw malformed(`a ${HYBRID_WRAP_TYPE} wrap needs a ${SPEC_02} header`);
    exactKeys(w, WRAP_KEYS[w.type], 'wrapped key');
    if (typeof w.kid !== 'string' || !KID_RE.test(w.kid)) throw malformed('wrapped key kid is malformed');
    if (kids.has(w.kid)) throw malformed('duplicate wrapped key kid');
    kids.add(w.kid);
    b64uFixed(w.nonce, 12, 'wrap nonce');
    b64uFixed(w.ct, 48, 'wrap ct');
    if (w.type === 'passphrase') {
      if (w.kdf !== 'scrypt') throw new CapsuleError('unsupported-kdf', 'unknown kdf');
      // Suite oc1 fixes the scrypt cost; a hostile header cannot ask a verifier for unbounded work.
      if (w.N !== SCRYPT.N || w.r !== SCRYPT.r || w.p !== SCRYPT.p) throw new CapsuleError('unsupported-kdf', 'scrypt parameters differ from suite oc1');
      b64uFixed(w.salt, SCRYPT.saltLen, 'wrap salt');
    } else if (w.type === 'x25519') {
      b64uFixed(w.eph, 32, 'wrap eph');
    } else if (w.type === HYBRID_WRAP_TYPE) {
      b64uFixed(w.eph, 32, 'wrap eph');
      b64uFixed(w.kem_ct, MLKEM.ciphertextBytes, 'wrap kem_ct');
    }
  }
  if (!Array.isArray(h.hydration) || h.hydration.length !== 3 || h.hydration.some((x, i) => x !== HYDRATION[i])) throw malformed('hydration must be ["core","project","full"]');
  if (typeof h.capsule_id !== 'string' || !HEX64_RE.test(h.capsule_id)) throw malformed('capsule_id must be lowercase hex sha-256');
  return h;
}

/** capsule_id = hex(SHA256(canonical(header without capsule_id))) (spec §3). */
export function computeCapsuleId(header) {
  const { capsule_id: _ignored, ...rest } = header;
  return sha256hex(canonicalize(rest));
}

/** message = "<spec>/sig\n" ‖ canonical(header) — the header's own spec string. */
export function sigMessage(header) {
  return Buffer.concat([sigPrefix(header.spec), canonicalize(header)]);
}

/** Sign a header: an Ed25519 KeyObject signs a 0.1 header, a HybridSigningKey a 0.2 header; a mismatch is a programming error. */
export function signHeader(ownerSecretKey, header) {
  const hybrid = ownerSecretKey instanceof HybridSigningKey;
  if (hybrid !== isPqHeader(header)) throw new CapsuleError('bad-key', `a ${header.spec} header is signed by ${isPqHeader(header) ? 'the hybrid owner bundle' : 'an Ed25519 key'}`);
  return signDetached(ownerSecretKey, sigMessage(header));
}

/** The detailed signature verdict of a header: `{ ok, alg, ed25519, mldsa65, pq_unsupported? }` (keys.mjs verifyDetachedDetail). */
export function checkSignatureDetail(header, sigText) {
  if (typeof sigText !== 'string') return { ok: false, alg: sigAlgOf(header), ed25519: false, mldsa65: isPqHeader(header) ? false : null };
  return verifyDetachedDetail(isPqHeader(header) ? ownerBundleOf(header.owner) : header.owner_pub, sigMessage(header), sigText);
}
export function checkSignature(header, sigText) {
  return checkSignatureDetail(header, sigText).ok;
}

/** capsule.json bytes → validated header, requiring canonical form. */
export function parseHeaderBytes(bytes) {
  if (bytes.length > MAX_HEADER_BYTES) throw malformed('capsule.json is too large');
  let parsed;
  try {
    parsed = parseCanonical(bytes, 'capsule.json');
  } catch (e) {
    throw malformed(e.message);
  }
  return validateHeader(parsed);
}

export { ctEqual };
