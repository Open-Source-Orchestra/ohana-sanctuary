// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// Filesystem storage adapter: atomic writes (tmp + fsync + rename), symlink-proof reads, no path escapes, no delete().
import { constants as C } from 'node:fs';
import { lstat, mkdir, open, readdir, realpath, rename, stat, unlink } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import { randomBytes } from 'node:crypto';
import { ReserveError, sha256Hex } from '../util.mjs';
import { asBytes, splitStoragePath } from './path.mjs';

const MAX_READ = 512 * 1024 * 1024;

async function fsyncDir(dir) {
  try {
    const fh = await open(dir, 'r');
    try { await fh.sync(); } finally { await fh.close(); }
  } catch { /* some filesystems refuse directory fsync; the rename is still atomic */ }
}

export function createFsStorage({ root, name = 'fs' } = {}) {
  if (typeof root !== 'string' || !isAbsolute(root)) throw new ReserveError('bad_adapter', 'fs storage needs an absolute root directory');
  const base = resolve(root);
  const fingerprint = sha256Hex(base).slice(0, 12);

  const ensureRoot = async () => { await mkdir(base, { recursive: true, mode: 0o700 }); };

  // Walk the path one segment at a time with lstat: any symlink on the way is a refusal (never followed).
  async function walk(segs, { create = false } = {}) {
    let cur = base;
    for (let i = 0; i < segs.length; i++) {
      cur = join(cur, segs[i]);
      const last = i === segs.length - 1;
      let st = null;
      try { st = await lstat(cur); } catch (e) { if (e.code !== 'ENOENT') throw e; }
      if (st) {
        if (st.isSymbolicLink()) throw new ReserveError('path_escape', 'storage path crosses a symbolic link');
        if (!last && !st.isDirectory()) throw new ReserveError('path_escape', 'storage path crosses a non-directory');
      } else if (!last) {
        if (!create) return null;
        try { await mkdir(cur, { mode: 0o700 }); } catch (e) { if (e.code !== 'EEXIST') throw e; }
        const again = await lstat(cur);
        if (again.isSymbolicLink() || !again.isDirectory()) throw new ReserveError('path_escape', 'storage path crosses a symbolic link');
      } else if (!create) return null;
    }
    return cur;
  }

  // Resolve a directory path (every component must be a real directory; a symlink anywhere is a refusal).
  async function walkDir(segs) {
    let cur = base;
    for (const s of segs) {
      cur = join(cur, s);
      let st;
      try { st = await lstat(cur); } catch (e) { if (e.code === 'ENOENT' || e.code === 'ENOTDIR') return null; throw e; }
      if (st.isSymbolicLink()) throw new ReserveError('path_escape', 'storage path crosses a symbolic link');
      if (!st.isDirectory()) return null;
    }
    return cur;
  }

  return {
    name,
    kind: 'fs',
    describe: () => ({ adapter: 'fs', root: base }),
    /** RES-4 — where this copy really lives: the REAL path (every symlink on the way resolved) and, once the root exists, its device:inode. Two roots with one identity, or one inside the other, are ONE copy. */
    async place() {
      let real = base;
      const tail = [];
      for (;;) {
        try { real = await realpath(real); break; } catch (e) {
          if (e.code !== 'ENOENT' && e.code !== 'ENOTDIR') throw e;
          const up = dirname(real);
          if (up === real) break;
          tail.unshift(basename(real));
          real = up;
        }
      }
      const path = tail.length ? join(real, ...tail) : real;
      if (tail.length) return { id: `fs-path:${path}`, path };
      const st = await stat(path);
      return { id: `fs:${st.dev}:${st.ino}`, path };
    },
    async put(path, bytes) {
      const segs = splitStoragePath(path);
      const b = asBytes(bytes);
      await ensureRoot();
      const final = await walk(segs, { create: true });
      try {
        const st = await lstat(final);
        if (st.isSymbolicLink() || !st.isFile()) throw new ReserveError('path_escape', 'storage target is not a regular file');
      } catch (e) { if (e.code !== 'ENOENT') throw e; }
      const tmp = `${final}.tmp-${process.pid}-${randomBytes(4).toString('hex')}`;
      const fh = await open(tmp, C.O_WRONLY | C.O_CREAT | C.O_EXCL, 0o600);
      try {
        await fh.writeFile(b);
        await fh.sync();
      } catch (e) {
        await fh.close().catch(() => {});
        await unlink(tmp).catch(() => {});
        throw e;
      }
      await fh.close();
      try { await rename(tmp, final); } catch (e) { await unlink(tmp).catch(() => {}); throw e; }
      await fsyncDir(join(final, '..'));
      return { path: segs.join('/'), bytes: b.length };
    },
    async get(path) {
      const segs = splitStoragePath(path);
      let final;
      try { final = await walk(segs); } catch (e) { if (e instanceof ReserveError) throw e; if (e.code === 'ENOENT' || e.code === 'ENOTDIR') return null; throw e; }
      if (!final) return null;
      let fh;
      try { fh = await open(final, C.O_RDONLY | C.O_NOFOLLOW); } catch (e) {
        if (e.code === 'ENOENT') return null;
        if (e.code === 'ELOOP') throw new ReserveError('path_escape', 'storage path crosses a symbolic link');
        throw e;
      }
      try {
        const st = await fh.stat();
        if (!st.isFile()) throw new ReserveError('path_escape', 'storage target is not a regular file');
        if (st.size > MAX_READ) throw new ReserveError('too_large', 'storage object is too large to read');
        return await fh.readFile();
      } finally { await fh.close(); }
    },
    async has(path) {
      const segs = splitStoragePath(path);
      let final;
      try { final = await walk(segs); } catch (e) { if (e instanceof ReserveError) throw e; return false; }
      if (!final) return false;
      try { return (await lstat(final)).isFile(); } catch { return false; }
    },
    async list(prefix = '') {
      const segs = splitStoragePath(prefix, { allowEmpty: true });
      const start = await walkDir(segs);
      if (!start) return [];
      const out = [];
      const rec = async (dir, rel) => {
        let ents;
        try { ents = await readdir(dir, { withFileTypes: true }); } catch { return; }
        for (const d of ents) {
          if (d.isSymbolicLink()) continue;
          const r = rel ? `${rel}/${d.name}` : d.name;
          if (d.isDirectory()) await rec(join(dir, d.name), r);
          else if (d.isFile() && !/\.tmp-\d+-[0-9a-f]{8}$/.test(d.name)) out.push(r);
        }
      };
      await rec(start, segs.join('/'));
      return out.sort();
    },
    uri(path) {
      return `fs:${fingerprint}/${splitStoragePath(path).join('/')}`;
    },
    // test affordance (not part of the adapter contract)
    _root: base,
  };
}
