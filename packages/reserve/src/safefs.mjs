// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// Race-free filesystem primitives for everything the Reserve reads, copies or deletes inside a sandbox (finding RES-1).
//
// The bug class is "check-then-use-by-name": looking at a directory entry (lstat / Dirent says "directory") and then opening it AGAIN by
// its path. A co-resident writer that swaps the entry for a symlink in that window makes the second open follow the link to somewhere
// else — and a recursive delete there deletes files OUTSIDE the sandbox. The fix is to never resolve a name twice: every directory is
// opened ONCE with O_DIRECTORY|O_NOFOLLOW, and everything below it is reached through that open descriptor (`/proc/self/fd/<fd>/<name>`:
// the kernel resolves the name against the opened inode, not against whatever the path means now). Linux only; on any other platform
// the Reserve refuses to touch the tree (fail closed) instead of falling back to a racy path-based walk.
import { constants as C, existsSync } from 'node:fs';
import { lstat, mkdir, open, readdir, rename, rmdir, unlink } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { ReserveError } from './util.mjs';

const O_DIR = C.O_RDONLY | C.O_DIRECTORY | C.O_NOFOLLOW;
const MAX_DEPTH = 1024;
const utf8 = new TextDecoder('utf-8', { fatal: true });

/** Test seam: hooks run at the exact instants a hostile writer would strike. Nothing in production code sets them. */
export const seam = { afterList: null, beforeOpenChild: null, beforeUnlink: null };

let procOk = null;
export function requireProcFd() {
  if (procOk === null) procOk = process.platform === 'linux' && existsSync('/proc/self/fd');
  if (!procOk) throw new ReserveError('unsupported_platform', 'the Reserve needs Linux (/proc/self/fd) to read, copy and delete sandbox files without a race; refusing to use a path-based walk');
}

/** A directory opened once, NOFOLLOW. Children are named relative to the descriptor, never re-resolved through the original path. */
export class DirHandle {
  constructor(fh, st) { this.fh = fh; this.dev = st.dev; this.ino = st.ino; this.base = Buffer.from(`/proc/self/fd/${fh.fd}/`); }
  /** Buffer path of a child (name is a Buffer or a string; it must be one plain path component). */
  at(name) {
    const n = Buffer.isBuffer(name) ? name : Buffer.from(name, 'utf8');
    if (n.length === 0 || n.includes(0) || n.includes(0x2f) || (n.length <= 2 && n.toString('latin1').replace(/\./g, '') === '')) throw new ReserveError('bad_path', 'not a single path component');
    return Buffer.concat([this.base, n]);
  }
  get self() { return Buffer.from(`/proc/self/fd/${this.fh.fd}`); }
  async close() { try { await this.fh.close(); } catch { /* already closed */ } }
}

const notDir = (e) => e && (e.code === 'ENOTDIR' || e.code === 'ELOOP');

/** Open an absolute directory path (final component must not be a symlink). */
export async function openDir(path) {
  requireProcFd();
  let fh;
  try { fh = await open(path, O_DIR); } catch (e) {
    if (notDir(e)) throw new ReserveError('path_escape', 'expected a real directory, found a symbolic link or a file');
    throw e;
  }
  try {
    const st = await fh.stat();
    if (!st.isDirectory()) throw new ReserveError('path_escape', 'expected a directory');
    return new DirHandle(fh, st);
  } catch (e) { await fh.close().catch(() => {}); throw e; }
}

/** Open child directory `name` of an open directory (NOFOLLOW). Returns null when it does not exist; throws path_escape for a link or a file. */
export async function openDirAt(parent, name, { missingOk = false } = {}) {
  if (seam.beforeOpenChild) await seam.beforeOpenChild(parent, name);
  let fh;
  try { fh = await open(parent.at(name), O_DIR); } catch (e) {
    if (e.code === 'ENOENT' && missingOk) return null;
    if (notDir(e)) {
      let st = null;
      try { st = await lstat(parent.at(name)); } catch { /* vanished */ }
      if (!st && missingOk) return null;
      throw new ReserveError('path_escape', st?.isSymbolicLink() ? 'a path component is a symbolic link' : 'a path component is not a directory', { kind: st?.isSymbolicLink() ? 'link' : 'not_dir' });
    }
    throw e;
  }
  try {
    const st = await fh.stat();
    if (!st.isDirectory()) throw new ReserveError('path_escape', 'a path component is not a directory');
    return new DirHandle(fh, st);
  } catch (e) { await fh.close().catch(() => {}); throw e; }
}

/** Walk `segments` below an open directory, one NOFOLLOW open per component (the intermediate handles are closed). */
export async function openChain(root, segments, { create = false, missingOk = false } = {}) {
  let cur = root;
  let owned = false;
  try {
    for (const seg of segments) {
      let next = await openDirAt(cur, seg, { missingOk: missingOk || create });
      if (!next && create) {
        try { await mkdir(cur.at(seg), { mode: 0o700 }); } catch (e) { if (e.code !== 'EEXIST') throw e; }
        next = await openDirAt(cur, seg);
      }
      if (!next) { if (owned) await cur.close(); return null; }
      if (owned) await cur.close();
      cur = next;
      owned = true;
    }
    return { dh: cur, owned };
  } catch (e) { if (owned) await cur.close(); throw e; }
}

/** Open `absRoot`, then a relative directory chain below it. `release()` closes everything opened. */
export async function openRel(absRoot, segments, opts = {}) {
  const root = await openDir(absRoot);
  try {
    const r = await openChain(root, segments, opts);
    if (!r) { await root.close(); return null; }
    return { dh: r.dh, release: async () => { if (r.owned) await r.dh.close(); await root.close(); } };
  } catch (e) { await root.close(); throw e; }
}

/** Entries of an open directory as raw names + their lstat (never following). Sorted by raw bytes. */
export async function listAt(dh) {
  const names = await readdir(dh.self, { encoding: 'buffer' });
  names.sort(Buffer.compare);
  const out = [];
  for (const name of names) {
    let st;
    try { st = await lstat(dh.at(name)); } catch (e) { if (e.code === 'ENOENT') continue; throw e; }
    out.push({ name, st });
  }
  if (seam.afterList) await seam.afterList(dh, out);
  return out;
}

export const nameString = (buf) => {
  try { return utf8.decode(buf); } catch { throw new ReserveError('bad_path', 'a file name in the sandbox is not valid UTF-8'); }
};

/** Read a regular file below an open directory (NOFOLLOW). Returns null if absent or not a regular file. */
export async function readFileAt(dh, name, { maxBytes = 4 * 1024 * 1024 } = {}) {
  let fh;
  try { fh = await open(dh.at(name), C.O_RDONLY | C.O_NOFOLLOW); } catch (e) {
    if (e.code === 'ENOENT') return null;
    if (e.code === 'ELOOP') throw new ReserveError('path_escape', 'a symbolic link was found where a file was expected');
    throw e;
  }
  try {
    const st = await fh.stat();
    if (!st.isFile()) return null;
    if (st.size > maxBytes) throw new ReserveError('too_large', 'file is too large to read');
    return await fh.readFile();
  } finally { await fh.close(); }
}

/** Create-or-replace a file below an open directory atomically (tmp + fsync + rename, all by name relative to the descriptor). */
export async function writeFileAt(dh, name, data, { mode = 0o600, append = false } = {}) {
  const nameBuf = Buffer.isBuffer(name) ? name : Buffer.from(name, 'utf8');
  let existing = null;
  try { existing = await lstat(dh.at(nameBuf)); } catch (e) { if (e.code !== 'ENOENT') throw e; }
  if (existing && (existing.isSymbolicLink() || !existing.isFile())) throw new ReserveError('path_escape', 'target is a symbolic link or not a regular file');
  let payload = Buffer.isBuffer(data) ? data : Buffer.from(data);
  if (append && existing) {
    const prev = await readFileAt(dh, nameBuf, { maxBytes: 2 ** 31 - 1 });
    if (prev) payload = Buffer.concat([prev, payload]);
  }
  const tmpName = Buffer.concat([nameBuf, Buffer.from(`.tmp-${process.pid}-${randomBytes(4).toString('hex')}`)]);
  const fh = await open(dh.at(tmpName), C.O_WRONLY | C.O_CREAT | C.O_EXCL | C.O_NOFOLLOW, mode);
  try { await fh.writeFile(payload); await fh.sync(); } catch (e) { await fh.close().catch(() => {}); await unlink(dh.at(tmpName)).catch(() => {}); throw e; }
  await fh.close();
  try { await rename(dh.at(tmpName), dh.at(nameBuf)); } catch (e) { await unlink(dh.at(tmpName)).catch(() => {}); throw e; }
  return payload.length;
}

/** Open a directory FOLLOWING links in its own path — for the parent of something we are about to remove (those ancestors are the Reserve's own). */
export async function openDirFollow(path) {
  requireProcFd();
  const fh = await open(path, C.O_RDONLY | C.O_DIRECTORY);
  try {
    const st = await fh.stat();
    return new DirHandle(fh, st);
  } catch (e) { await fh.close().catch(() => {}); throw e; }
}

/**
 * Remove a tree without ever resolving a name twice. Symlinks are unlinked (never followed); a directory is opened NOFOLLOW and the
 * inode actually opened is what gets emptied; a mount point inside the tree is never crossed. Returns { bytes, files } of regular files removed.
 */
export async function removeTreeFd(path) {
  requireProcFd();
  const slash = path.lastIndexOf('/');
  const parentPath = slash <= 0 ? '/' : path.slice(0, slash);
  const name = path.slice(slash + 1);
  if (!name) throw new ReserveError('bad_path', 'refusing to remove a path without a final component');
  let parent;
  try { parent = await openDirFollow(parentPath); } catch (e) { if (e.code === 'ENOENT' || e.code === 'ENOTDIR') return { bytes: 0, files: 0 }; throw e; }
  try { return await removeEntryAt(parent, Buffer.from(name, 'utf8')); } finally { await parent.close(); }
}

/** Remove one entry (file, link or whole tree) that is a child of an already-open directory. */
export async function removeEntryAt(parent, name) {
  const stats = { bytes: 0, files: 0 };
  let st;
  try { st = await lstat(parent.at(name)); } catch (e) { if (e.code === 'ENOENT') return stats; throw e; }
  if (!st.isDirectory()) { if (st.isFile()) { stats.bytes += st.size; stats.files += 1; } await unlinkEntry(parent, name); return stats; }
  let child = null;
  try { child = await openDirAt(parent, name, { missingOk: true }); } catch (e) {
    if (e instanceof ReserveError && e.code === 'path_escape') { await unlinkEntry(parent, name); return stats; } // became a link/file in the window: remove only the entry
    throw e;
  }
  if (!child) return stats;
  try { await emptyDir(child, child.dev, stats, 0); } finally { await child.close(); }
  try { await rmdir(parent.at(name)); } catch (e) { if (e.code !== 'ENOENT' && e.code !== 'ENOTDIR') throw e; } // ENOTDIR: swapped for a link after we emptied it — not ours to remove
  return stats;
}

async function emptyDir(dh, rootDev, stats, depth) {
  if (depth > MAX_DEPTH) throw new ReserveError('tree_too_deep', 'the tree is nested too deeply to remove safely');
  for (let pass = 0; pass < 4; pass++) {
    const entries = await listAt(dh);
    if (entries.length === 0) return;
    for (const { name, st } of entries) {
      if (st.isDirectory()) {
        if (st.dev !== rootDev) throw new ReserveError('crosses_device', 'a mount point inside the tree: refusing to cross it');
        let child = null;
        try { child = await openDirAt(dh, name, { missingOk: true }); } catch (e) {
          if (e instanceof ReserveError && e.code === 'path_escape') { await unlinkEntry(dh, name); continue; } // became a link/file in the window: remove the entry itself
          throw e;
        }
        if (!child) continue;
        try {
          if (child.dev !== rootDev) throw new ReserveError('crosses_device', 'a mount point inside the tree: refusing to cross it');
          await emptyDir(child, rootDev, stats, depth + 1);
        } finally { await child.close(); }
        try { await rmdir(dh.at(name)); } catch (e) { if (e.code !== 'ENOENT' && e.code !== 'ENOTDIR' && e.code !== 'ENOTEMPTY') throw e; }
      } else {
        if (st.isFile()) { stats.bytes += st.size; stats.files += 1; }
        await unlinkEntry(dh, name);
      }
    }
  }
  const left = await readdir(dh.self);
  if (left.length) throw new ReserveError('tree_busy', 'something keeps writing into the tree being removed');
}

async function unlinkEntry(dh, name) {
  if (seam.beforeUnlink) await seam.beforeUnlink(dh, name);
  try { await unlink(dh.at(name)); } catch (e) {
    if (e.code === 'ENOENT') return;
    if (e.code === 'EISDIR' || e.code === 'EPERM') { // the entry became a directory after we looked: leave it for the next pass
      return;
    }
    throw e;
  }
}

/**
 * Visit every regular file of a tree through open descriptors. `onFile({ rel, st, dh, name })` may read the file in place with readFileAt(dh, name)
 * (so the bytes come from the inode we walked, not from a path that may mean something else by now). Symlinks and special files throw
 * `sandbox_symlink` / `sandbox_special_file` unless `skipLinks`.
 */
export async function walkTreeFd(absRoot, onFile, { skipLinks = false } = {}) {
  const root = await openDir(absRoot);
  try { await walkDir(root, '', onFile, skipLinks, 0); } finally { await root.close(); }
}

async function walkDir(dh, rel, onFile, skipLinks, depth) {
  if (depth > MAX_DEPTH) throw new ReserveError('tree_too_deep', 'the tree is nested too deeply');
  for (const { name, st } of await listAt(dh)) {
    const nm = nameString(name);
    const r = rel ? `${rel}/${nm}` : nm;
    if (st.isSymbolicLink()) { if (skipLinks) continue; throw new ReserveError('sandbox_symlink', 'the sandbox contains a symbolic link; refusing to read it'); }
    if (st.isDirectory()) {
      const child = await openDirAt(dh, name);
      try { await walkDir(child, r, onFile, skipLinks, depth + 1); } finally { await child.close(); }
      continue;
    }
    if (!st.isFile()) { if (skipLinks) continue; throw new ReserveError('sandbox_special_file', 'the sandbox contains a special file; refusing to read it'); }
    await onFile({ rel: r, st, dh, name });
  }
}
