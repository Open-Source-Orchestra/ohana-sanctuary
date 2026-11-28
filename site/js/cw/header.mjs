// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
//
// capsule-web · capsule.json (spec §3, §13.1) and capsule.sig (spec §4): strict shape validation, capsule_id, signature.
import { CapsuleError } from './errors.mjs';
import { b64u, HEX64_RE, utf8, concat } from './bytes.mjs';
import { canonicalize, parseCanonical } from './canonical.mjs';
import { SPEC, SUITE, SCRYPT, sha256hex } from './crypto.mjs';
import { verifyDetached } from './keys.mjs';
import { KID_RE } from './wrap.mjs';

export const SIG_PREFIX = utf8(`${SPEC}/sig\n`);
export const DEFAULT_CHUNK_SIZE = 262144;
export const MIN_CHUNK_SIZE = 16;
export const MAX_CHUNK_SIZE = 2 ** 28;
export const MAX_HEADER_BYTES = 1024 * 1024;
export const MAX_WRAPS = 32;
export const HYDRATION = Object.freeze(['core', 'project', 'full']);

const HEADER_KEYS = ['agent_ref', 'capsule_id', 'chunk_size', 'chunks', 'created', 'hydration', 'manifest', 'owner_pub', 'previous', 'salt', 'seq', 'spec', 'suite', 'wrapped_keys'];
const WRAP_KEYS = {
  passphrase: ['N', 'ct', 'kdf', 'kid', 'nonce', 'p', 'r', 'salt', 'type'],
  x25519: ['ct', 'eph', 'kid', 'nonce', 'type'],
  raw: ['ct', 'kid', 'nonce', 'type'],
};

const CREATED_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})Z$/;

export function isRfc3339Utc(s) {
  if (typeof s !== 'string') return false;
  const m = CREATED_RE.exec(s);
  if (!m) return false;
  const d = new Date(s);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 19) + 'Z' === s;
}

/**
 * Format a Date/ms/ISO string/function result as RFC 3339 UTC with second precision. The wall clock is read ONLY when the
 * caller gave no `now` (production); it is a public header field and decides no key, nonce or random value.
 */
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

/** Validate a parsed header object. Throws CapsuleError (header-malformed | unsupported-spec | unsupported-suite | unsupported-kdf). */
export function validateHeader(h) {
  if (!isObj(h)) throw malformed('header must be a JSON object');
  if (h.spec !== SPEC) throw new CapsuleError('unsupported-spec', 'unknown spec value');
  if (h.suite !== SUITE) throw new CapsuleError('unsupported-suite', 'unknown suite value');
  exactKeys(h, HEADER_KEYS, 'header');
  if (!isRfc3339Utc(h.created)) throw malformed('created must be RFC 3339 UTC with a Z suffix');
  if (!isInt(h.seq, 1, 2 ** 53)) throw malformed('seq must be an integer >= 1');
  if (h.seq === 1) {
    if (h.previous !== null) throw malformed('previous must be null when seq is 1');
  } else if (typeof h.previous !== 'string' || !HEX64_RE.test(h.previous)) {
    throw malformed('previous must be a capsule_id when seq > 1');
  }
  b64uFixed(h.agent_ref, 16, 'agent_ref');
  b64uFixed(h.owner_pub, 32, 'owner_pub');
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
    }
  }
  if (!Array.isArray(h.hydration) || h.hydration.length !== 3 || h.hydration.some((x, i) => x !== HYDRATION[i])) throw malformed('hydration must be ["core","project","full"]');
  if (typeof h.capsule_id !== 'string' || !HEX64_RE.test(h.capsule_id)) throw malformed('capsule_id must be lowercase hex sha-256');
  return h;
}

/** capsule_id = hex(SHA256(canonical(header without capsule_id))) (spec §3). */
export async function computeCapsuleId(header) {
  const { capsule_id: _ignored, ...rest } = header;
  return sha256hex(canonicalize(rest));
}

export const sigMessage = (header) => concat(SIG_PREFIX, canonicalize(header));

export async function signHeader(owner, header) {
  return b64u.encode(await owner.sign(sigMessage(header)));
}

export async function checkSignature(header, sigText) {
  if (typeof sigText !== 'string') return false;
  return verifyDetached(header.owner_pub, sigMessage(header), sigText);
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
