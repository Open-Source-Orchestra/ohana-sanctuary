// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
//
// capsule-web · how bytes reach verify/restore. A "source" is `async (relPath) => Uint8Array | null` over the capsule's
// object names:   capsule.json · capsule.sig · manifest.enc · chunks/<64 hex>.chunk
// The default source reads an in-memory Map of those objects; a storage adapter (fetch, IndexedDB, a folder handle…)
// can supply any other. A source may carry an optional `.list()` (all object names present, anything unexpected
// included) — only then can verifyCapsule report stray entries, count chunks and check every chunk file's name.
import { CapsuleError } from './errors.mjs';

export const OBJECT_RE = /^(?:capsule\.json|capsule\.sig|manifest\.enc|chunks\/[0-9a-f]{64}\.chunk)$/;
export const CHUNK_FILE_RE = /^[0-9a-f]{64}\.chunk$/;

export const chunkObjectName = (hex) => `chunks/${hex}.chunk`;

function toMap(files) {
  if (files instanceof Map) return files;
  if (files && typeof files === 'object' && !Array.isArray(files) && !(files instanceof Uint8Array)) return new Map(Object.entries(files));
  throw new CapsuleError('bad-options', 'files must be a Map (or an object) of capsule object name → bytes');
}

/** Source over a Map<objectName, Uint8Array> (or a plain object). Resolves null when the object does not exist. */
export function mapSource(files) {
  const m = toMap(files);
  const src = async (rel) => {
    if (typeof rel !== 'string' || !OBJECT_RE.test(rel)) throw new CapsuleError('bad-source-path', 'not a capsule object name');
    const v = m.get(rel);
    if (v === undefined) return null;
    if (v instanceof Uint8Array) return v;
    if (v instanceof ArrayBuffer) return new Uint8Array(v);
    throw new CapsuleError('source-unreadable', `capsule object is not binary: ${rel}`);
  };
  src.list = async () => [...m.keys()];
  return src;
}

/** Wrap a user supplied source so every answer is a Uint8Array or null; keeps `.list`. */
export function normalizeSource(source) {
  const wrapped = async (rel) => {
    const out = await source(rel);
    if (out === null || out === undefined) return null;
    if (out instanceof Uint8Array) return out;
    if (out instanceof ArrayBuffer) return new Uint8Array(out);
    throw new CapsuleError('source-unreadable', `source returned a non-binary value for ${rel}`);
  };
  if (typeof source.list === 'function') wrapped.list = () => source.list();
  return wrapped;
}

/** A source that records every object name it is asked for (the proof that selective restore touches only what it needs). */
export function countingSource(source) {
  const calls = [];
  const counting = async (rel) => { calls.push(rel); return source(rel); };
  if (typeof source.list === 'function') counting.list = () => source.list();
  return { source: counting, calls, chunkCalls: () => calls.filter((n) => n.startsWith('chunks/')) };
}

/** Split object names into the expected ones and everything else (both sorted). */
export function classifyObjects(names) {
  const present = [];
  const unexpected = [];
  for (const n of names) (typeof n === 'string' && OBJECT_RE.test(n) ? present : unexpected).push(String(n));
  return { present: present.sort(), unexpected: unexpected.sort() };
}

/** Sorted object names of a capsule (what to copy into a storage adapter); stray entries are an error. */
export function listObjects(files) {
  const { present, unexpected } = classifyObjects([...toMap(files).keys()]);
  if (unexpected.length) throw new CapsuleError('unexpected-entry', `capsule holds unexpected entries: ${unexpected.join(', ')}`);
  return present;
}

/** `{ files }` or `{ source }` → a normalized source. Exactly one must be given. */
export function resolveCapsuleInput(o, what = 'files or source') {
  const hasFiles = o.files !== undefined && o.files !== null;
  const hasSource = o.source !== undefined && o.source !== null;
  if (hasFiles === hasSource) throw new CapsuleError('bad-options', `give exactly one of ${what}`);
  if (hasFiles) return normalizeSource(mapSource(o.files));
  if (typeof o.source !== 'function') throw new CapsuleError('bad-options', 'source must be an async function (relPath) => bytes | null');
  return normalizeSource(o.source);
}

/** A predecessor given as files (Map/object) or as a source function. */
export function resolvePrevious(prev) {
  if (typeof prev === 'function') return normalizeSource(prev);
  return normalizeSource(mapSource(prev));
}
