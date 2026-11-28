// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// Shared helpers for the Reserve: errors, hashing, time, ids, name validation, secret scrubbing.
import { createHash, randomBytes } from 'node:crypto';

/** Every refusal the Reserve makes is a ReserveError with a stable machine-readable `code`. Messages never carry secrets. */
export class ReserveError extends Error {
  constructor(code, message, details) {
    super(message ?? code);
    this.name = 'ReserveError';
    this.code = code;
    if (details !== undefined) this.details = details;
  }
}

export const sha256Hex = (data) => createHash('sha256').update(data).digest('hex');
export const sha256Buf = (data) => createHash('sha256').update(data).digest();

/** RFC 3339 UTC, `Z` suffix, second precision (the format the capsule and receipt specs use). */
export const isoSecond = (ms) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z');
const ISO_RE = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/;
export const isIsoSecond = (s) => typeof s === 'string' && ISO_RE.test(s) && !Number.isNaN(Date.parse(s));
export const parseIso = (s) => {
  if (!isIsoSecond(s)) throw new ReserveError('bad_time', 'timestamp must be RFC 3339 UTC with a Z suffix');
  return Date.parse(s);
};

export const toMs = (v) => {
  if (v instanceof Date) return v.getTime();
  if (typeof v === 'number' && Number.isFinite(v)) return Math.floor(v);
  if (typeof v === 'string') return parseIso(v);
  throw new ReserveError('bad_clock', 'clock must return a Date, epoch milliseconds, or an ISO string');
};
/** clock: undefined | () => Date|ms|iso | { now(): Date|ms|iso } → () => epoch ms */
export function makeClock(clock) {
  if (clock === undefined || clock === null) return () => Date.now();
  if (typeof clock === 'function') return () => toMs(clock());
  if (typeof clock.now === 'function') return () => toMs(clock.now());
  throw new ReserveError('bad_clock', 'clock must be a function or an object with now()');
}

/** rng: undefined | (nBytes) => Buffer. Used for ids and temp names only — never handed to the capsule engine. */
export function makeRng(rng) {
  if (rng === undefined || rng === null) return (n) => randomBytes(n);
  if (typeof rng !== 'function') throw new ReserveError('bad_rng', 'rng must be a function (nBytes) => Buffer');
  return (n) => {
    const b = rng(n);
    if (!Buffer.isBuffer(b) || b.length !== n) throw new ReserveError('bad_rng', 'rng must return exactly nBytes bytes');
    return b;
  };
}
export const hexId = (rng, nBytes = 8) => rng(nBytes).toString('hex');

// ── names ────────────────────────────────────────────────────────────────────────────────────────
export const SLUG_RE = /^[a-z0-9][a-z0-9_-]{0,47}$/;
export const FACE_RE = /^[a-z0-9_-]{1,24}$/;
export const DOOR_RE = /^[a-z0-9](?:[a-z0-9.-]{0,251}[a-z0-9])?$/;
export const PROJECT_RE = /^project:[a-z0-9][a-z0-9._-]{0,63}$/;
export const HEX_RE = (n) => new RegExp(`^[0-9a-f]{${n}}$`);
export const B64U_RE = /^[A-Za-z0-9_-]+$/;
// a slug names a key of the registry's `agents` object: it must not also name something every object inherits ("constructor" matches the pattern)
export const isSlug = (s) => typeof s === 'string' && SLUG_RE.test(s) && !(s in Object.prototype);
export function assertSlug(s) {
  if (!isSlug(s)) throw new ReserveError('bad_slug', 'agent slug must match [a-z0-9][a-z0-9_-]{0,47}');
  return s;
}
export const projectDirName = (project) => {
  if (typeof project !== 'string' || !PROJECT_RE.test(project)) throw new ReserveError('bad_project', 'project must look like project:<name>');
  return project.slice('project:'.length);
};

// ── objects ──────────────────────────────────────────────────────────────────────────────────────
export const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
export const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v) && Object.getPrototypeOf(v) === Object.prototype;
export function deepEqual(a, b) {
  if (a === b) return true;
  if (typeof a !== typeof b || a === null || b === null || typeof a !== 'object') return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a), kb = Object.keys(b);
  if (ka.length !== kb.length) return false;
  for (const k of ka) if (!Object.prototype.hasOwnProperty.call(b, k) || !deepEqual(a[k], b[k])) return false;
  return true;
}
/** Reject unknown keys: the Reserve fails closed on shapes it does not know. */
export function assertKeys(obj, allowed, what) {
  for (const k of Object.keys(obj)) if (!allowed.includes(k)) throw new ReserveError('unknown_field', `${what}: unknown field "${k}"`);
}
export const isInt = (n, min = 0, max = Number.MAX_SAFE_INTEGER) => Number.isSafeInteger(n) && n >= min && n <= max;

// ── secret scrubbing (logs and error text) ───────────────────────────────────────────────────────
/** makeScrubber(secrets) → (string) => string with every known secret value replaced. Values shorter than 4 chars are ignored (RES-16: a 7-character passphrase used to slip through). */
export function makeScrubber(secrets = []) {
  const list = new Set();
  const add = (s) => { if (typeof s === 'string' && s.length >= 4) list.add(s); };
  secrets.forEach(add);
  const fn = (text) => {
    let out = String(text);
    for (const s of list) if (out.includes(s)) out = out.split(s).join('[redacted]');
    return out;
  };
  fn.add = add;
  return fn;
}

/** A tiny async mutex keyed by string (in-process serialisation of read-modify-write sections). */
export class KeyedMutex {
  #tails = new Map();
  async run(key, fn) {
    const prev = this.#tails.get(key) ?? Promise.resolve();
    let release;
    const gate = new Promise((r) => { release = r; });
    const tail = prev.then(() => gate);
    this.#tails.set(key, tail);
    await prev;
    try { return await fn(); } finally {
      release();
      if (this.#tails.get(key) === tail) this.#tails.delete(key);
    }
  }
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
