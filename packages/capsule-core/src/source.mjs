// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
//
// How bytes reach verify/restore. A "source" is `async (relPath) => Buffer | null` over the capsule's object names:
//   capsule.json · capsule.sig · manifest.enc · chunks/<64 hex>.chunk
// The default source reads a directory (no symlinks followed); a storage adapter can supply any other.
import { readdir, lstat, open } from 'node:fs/promises';
import { constants as fsc } from 'node:fs';
import { join } from 'node:path';
import { CapsuleError } from './errors.mjs';
import { asBuffer } from './bytes.mjs';

export const OBJECT_RE = /^(?:capsule\.json|capsule\.sig|manifest\.enc|chunks\/[0-9a-f]{64}\.chunk)$/;
export const CHUNK_FILE_RE = /^[0-9a-f]{64}\.chunk$/;
const LIMITS = { 'capsule.json': 1024 * 1024, 'capsule.sig': 8192, 'manifest.enc': 1024 * 1024 * 1024 }; // capsule.sig: 86 chars (0.1) or 4498 (0.2 hybrid); 8192 bounds any read
const CHUNK_LIMIT = 2 ** 28 + 64;
/** Spec §13.9: a reader never asks for more than this many bytes of a manifest, whatever the header claims. */
export const MAX_MANIFEST_READ = 1024 * 1024 * 1024;

export function chunkObjectName(hex) {
  return `chunks/${hex}.chunk`;
}

/**
 * Read at most `maxBytes + 1` bytes of one regular file, never following a link in the last component (O_NOFOLLOW), never blocking on
 * a special file (O_NONBLOCK: opening a FIFO for reading would wait for a writer for ever — the answer is `not-regular-file`) and
 * never allocating from the file's size beyond that bound. One byte more than the limit is returned when the file is longer:
 * enough for the caller to see "too long" (it fails the hash/length check), no more.
 */
async function readPrefix(abs, maxBytes) {
  let fh;
  try {
    fh = await open(abs, fsc.O_RDONLY | fsc.O_NOFOLLOW | (fsc.O_NONBLOCK ?? 0));
  } catch (e) {
    if (e.code === 'ELOOP') return { problem: 'symlink' };
    if (e.code === 'ENOENT') return { problem: 'vanished' };
    return { problem: `unreadable:${e.code || 'error'}` };
  }
  try {
    const st = await fh.stat();
    if (!st.isFile()) return { problem: 'not-regular-file' };
    const want = Math.min(st.size, maxBytes + 1);
    const buf = Buffer.allocUnsafe(want);
    let off = 0;
    while (off < want) {
      const { bytesRead } = await fh.read(buf, off, want - off, off);
      if (bytesRead === 0) break;
      off += bytesRead;
    }
    return { buf: off === want ? buf : buf.subarray(0, off) };
  } finally {
    await fh.close();
  }
}

/**
 * Default source over a capsule directory. Resolves null when the object does not exist.
 * `opts.maxBytes` (the limit travels with the request: chunk_size + 16 for a chunk, manifest.bytes for the manifest) bounds the read.
 * Symbolic links are refused: the last component by O_NOFOLLOW, and `chunks/` itself by an lstat before every chunk read (CAP-14;
 * the bytes are hash-checked anyway, this keeps the reader consistent with verify and with the Python restorer).
 */
export function fsSource(dir) {
  return async (rel, opts = {}) => {
    if (typeof rel !== 'string' || !OBJECT_RE.test(rel)) throw new CapsuleError('bad-source-path', 'not a capsule object name');
    if (rel.startsWith('chunks/')) {
      let st;
      try {
        st = await lstat(join(dir, 'chunks'));
      } catch {
        return null;
      }
      if (!st.isDirectory()) throw new CapsuleError('source-unreadable', 'chunks/ is not a real directory (a symbolic link or a file): refusing to read below it');
    }
    const limit = Number.isSafeInteger(opts?.maxBytes) && opts.maxBytes >= 0 ? opts.maxBytes : (LIMITS[rel] ?? CHUNK_LIMIT);
    const r = await readPrefix(join(dir, rel), limit);
    if (r.problem === 'vanished') return null;
    if (r.problem) throw new CapsuleError('source-unreadable', `capsule object is not a readable regular file (${r.problem}): ${rel}`);
    return r.buf;
  };
}

/** Wrap a user supplied source so every answer is a Buffer or null. */
export function normalizeSource(source) {
  return async (rel, opts) => {
    const out = await source(rel, opts); // hooks MAY use opts.maxBytes to avoid fetching more than needed; the engine enforces the limit regardless
    if (out === null || out === undefined) return null;
    try {
      return asBuffer(out, 'source result');
    } catch {
      throw new CapsuleError('source-unreadable', `source returned a non-binary value for ${rel}`);
    }
  };
}

/**
 * Enumerate a capsule directory: the object names present, anything that should not be there, and which of the three top-level objects
 * exists but is not a regular file (a link, a directory, a FIFO: it is in `unexpected` too, and reading it is `source-unreadable`).
 */
export async function listCapsuleDir(dir) {
  const present = [];
  const unexpected = [];
  const unreadable = [];
  let top;
  try {
    top = await readdir(dir, { withFileTypes: true });
  } catch {
    throw new CapsuleError('capsule-missing', 'capsule directory cannot be read');
  }
  for (const e of top) {
    if (e.name === 'chunks') {
      if (!e.isDirectory()) { unexpected.push('chunks (not a directory)'); continue; }
      const inner = await readdir(join(dir, 'chunks'), { withFileTypes: true });
      for (const c of inner) {
        if (!CHUNK_FILE_RE.test(c.name)) unexpected.push(`chunks/${c.name}`);
        else if (!c.isFile()) unexpected.push(`chunks/${c.name} (not a regular file)`);
        else present.push(`chunks/${c.name}`);
      }
    } else if (e.name === 'capsule.json' || e.name === 'capsule.sig' || e.name === 'manifest.enc') {
      const st = await lstat(join(dir, e.name));
      if (!st.isFile()) { unexpected.push(`${e.name} (not a regular file)`); unreadable.push(e.name); } else present.push(e.name);
    } else {
      unexpected.push(e.name);
    }
  }
  return { present: present.sort(), unexpected: unexpected.sort(), unreadable: unreadable.sort() };
}

/** Relative object names of a capsule directory (for copying it into a storage adapter). */
export async function listCapsuleFiles(dir) {
  const { present, unexpected } = await listCapsuleDir(dir);
  if (unexpected.length) throw new CapsuleError('unexpected-entry', `capsule directory holds unexpected entries: ${unexpected.join(', ')}`);
  return present;
}
