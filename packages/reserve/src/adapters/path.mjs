// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// Storage path rules shared by every storage adapter: relative, '/'-separated, no escapes.
import { ReserveError } from '../util.mjs';

const SEGMENT_RE = /^[A-Za-z0-9._=+~@-]{1,200}$/;

/** Validate and split a storage path. Throws ReserveError('path_escape') on anything that could leave the adapter's root. */
export function splitStoragePath(path, { allowEmpty = false } = {}) {
  if (typeof path !== 'string') throw new ReserveError('path_escape', 'storage path must be a string');
  if (path === '' && allowEmpty) return [];
  if (path.length === 0 || path.length > 1024) throw new ReserveError('path_escape', 'storage path has a bad length');
  if (path.startsWith('/') || path.includes('\\') || /[\u0000-\u001f\u007f]/.test(path)) {
    throw new ReserveError('path_escape', 'storage path must be relative, use "/" and contain no control characters');
  }
  const segs = path.split('/');
  if (allowEmpty && segs[segs.length - 1] === '') segs.pop(); // a trailing slash on a list prefix
  for (const s of segs) {
    if (s === '' || s === '.' || s === '..' || !SEGMENT_RE.test(s)) throw new ReserveError('path_escape', 'storage path segment is not allowed');
  }
  return segs;
}

export const validateStoragePath = (path) => splitStoragePath(path).join('/');
export const validateStoragePrefix = (prefix) => splitStoragePath(prefix, { allowEmpty: true }).join('/');

export function asBytes(bytes) {
  if (Buffer.isBuffer(bytes)) return Buffer.from(bytes);
  if (bytes instanceof Uint8Array) return Buffer.from(bytes);
  throw new ReserveError('bad_bytes', 'storage put() needs a Buffer or Uint8Array');
}

/** Interface every storage adapter implements (documented in README): { name, kind, describe(), put, get, has, list, uri }.
 *  There is deliberately NO delete(): the Reserve can never remove a copy through an adapter. */
export const STORAGE_METHODS = ['put', 'get', 'has', 'list', 'uri', 'describe'];
export function assertStorageAdapter(a) {
  if (!a || typeof a.name !== 'string') throw new ReserveError('bad_adapter', 'storage adapter needs a name');
  for (const m of STORAGE_METHODS) if (typeof a[m] !== 'function') throw new ReserveError('bad_adapter', `storage adapter "${a.name}" lacks ${m}()`);
  return a;
}
