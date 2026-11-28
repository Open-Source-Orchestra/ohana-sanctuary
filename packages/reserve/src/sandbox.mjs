// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// Sandbox filesystem safety: containment checks, symlink-proof tree walking/copying, and the ONLY deletion code in the
// package (reclaim of an approved sandbox + cleanup of our own temp dirs). Nothing here ever follows a symlink, and nothing here
// resolves a name twice: every walk, read, write and removal goes through directories opened ONCE with O_NOFOLLOW (see safefs.mjs, finding RES-1).
import { lstat, readdir, realpath, rename } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { randomBytes } from 'node:crypto';
import { ReserveError, sha256Hex } from './util.mjs';
import { listAt, nameString, openChain, openDir, openRel, readFileAt, removeEntryAt, removeTreeFd, walkTreeFd, writeFileAt } from './safefs.mjs';

/** Validate a capsule-relative POSIX path (NFC, no `..`, no absolute, no control chars). Returns the path. */
export function assertRelPath(p, what = 'path') {
  if (typeof p !== 'string' || p.length === 0 || p.length > 1024) throw new ReserveError('bad_path', `${what} has a bad length`);
  if (p.startsWith('/') || p.includes('\\') || /[\u0000-\u001f\u007f]/.test(p) || p.normalize('NFC') !== p) throw new ReserveError('bad_path', `${what} must be a relative, NFC, "/"-separated path`);
  for (const s of p.split('/')) if (s === '' || s === '.' || s === '..') throw new ReserveError('bad_path', `${what} has an empty or dot segment`);
  return p;
}

/**
 * Prove `target` is strictly inside `root`: lexically, and by walking every existing component with lstat
 * (a symlink on the way is a refusal) and comparing realpaths. Returns the resolved absolute target.
 */
export async function assertInside(root, target, { allowEqual = false } = {}) {
  if (typeof root !== 'string' || typeof target !== 'string' || !isAbsolute(root) || !isAbsolute(target)) {
    throw new ReserveError('path_escape', 'sandbox paths must be absolute');
  }
  const r = resolve(root);
  const t = resolve(target);
  const rel = relative(r, t);
  if (rel === '' && !allowEqual) throw new ReserveError('path_escape', 'target is the sandbox root itself');
  if (rel === '..' || rel.startsWith('..' + sep) || isAbsolute(rel)) throw new ReserveError('path_escape', 'target is outside the sandbox root');
  let cur = r;
  let rootSt;
  try { rootSt = await lstat(r); } catch (e) { if (e.code === 'ENOENT') return t; throw e; }
  if (rootSt.isSymbolicLink()) throw new ReserveError('path_escape', 'the sandbox root is a symbolic link');
  for (const seg of rel === '' ? [] : rel.split(sep)) {
    cur = join(cur, seg);
    let st;
    try { st = await lstat(cur); } catch (e) { if (e.code === 'ENOENT' || e.code === 'ENOTDIR') break; throw e; }
    if (st.isSymbolicLink()) throw new ReserveError('path_escape', 'a path component inside the sandbox is a symbolic link');
  }
  // realpath check on the deepest existing ancestor
  let probe = t;
  for (;;) {
    try {
      const rp = await realpath(probe);
      const rr = await realpath(r);
      const rel2 = relative(rr, rp);
      if (rel2 === '..' || rel2.startsWith('..' + sep) || isAbsolute(rel2)) throw new ReserveError('path_escape', 'target resolves outside the sandbox root');
      break;
    } catch (e) {
      if (e instanceof ReserveError) throw e;
      if (e.code !== 'ENOENT' && e.code !== 'ENOTDIR') throw e;
      const up = dirname(probe);
      if (up === probe) break;
      probe = up;
    }
  }
  return t;
}

/** Walk a directory without following symlinks. Returns [{path, size, mode, sha256}] sorted by path (byte order). */
export async function listTree(dir, { hash = true } = {}) {
  const out = [];
  await walkTreeFd(dir, async ({ rel, st, dh, name }) => {
    let sha = null;
    if (hash) {
      const buf = await readFileAt(dh, name, { maxBytes: 2 ** 31 - 1 });
      if (!buf) throw new ReserveError('tree_changed', 'a file vanished while the sandbox was being read');
      sha = sha256Hex(buf);
    }
    out.push({ path: rel, size: st.size, mode: st.mode & 0o777, sha256: sha });
  });
  return out.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}

/** Read a regular file inside `dir` (never through a symlink, one open per path component). Returns Buffer or null when absent. */
export async function readFileSafe(dir, rel, { maxBytes = 4 * 1024 * 1024 } = {}) {
  assertRelPath(rel);
  const segs = rel.split('/');
  const leaf = segs.pop();
  let h;
  try { h = await openRel(dir, segs, { missingOk: true }); } catch (e) {
    if (e.code === 'ENOENT' || e.code === 'ENOTDIR') return null;
    if (e instanceof ReserveError && e.code === 'path_escape' && e.details?.kind === 'not_dir') return null; // a file where a directory should be: nothing to read
    throw e;
  }
  if (!h) return null;
  try { return await readFileAt(h.dh, leaf, { maxBytes }); } finally { await h.release(); }
}

/** Atomic write of one file inside `dir` (tmp + fsync + rename), creating parents one NOFOLLOW component at a time. */
export async function writeFileSafe(dir, rel, data, { mode = 0o600, append = false } = {}) {
  assertRelPath(rel);
  const segs = rel.split('/');
  const base = segs.pop();
  const h = await openRel(dir, segs, { create: true });
  try {
    const bytes = await writeFileAt(h.dh, base, data, { mode, append });
    return { path: rel, bytes };
  } finally { await h.release(); }
}

/** Copy regular files from srcDir → destDir in ONE pass over descriptors (symlinks and special files refuse). `include(relPath)` filters. */
export async function copyTree(srcDir, destDir, { include = () => true } = {}) {
  const copied = [];
  const skipped = [];
  await walkTreeFd(srcDir, async () => {}); // first pass: refuse a tree that holds a link or a special file BEFORE anything is written
  await walkTreeFd(srcDir, async ({ rel, st, dh, name }) => {
    if (!include(rel)) { skipped.push(rel); return; }
    const data = await readFileAt(dh, name, { maxBytes: 2 ** 31 - 1 });
    if (!data) throw new ReserveError('tree_changed', 'a file vanished while the sandbox was being copied');
    await writeFileSafe(destDir, rel, data, { mode: st.mode & 0o100 ? 0o700 : 0o600 });
    copied.push(rel);
  });
  copied.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  skipped.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  return { copied, skipped };
}

/** Entries of a directory below `dir` (`relDir` is "" for dir itself): [{name, dir, file}] sorted, links and unreadable names skipped; [] when absent. */
export async function listDirEntries(dir, relDir = '') {
  let h;
  try { h = await openRel(dir, relDir ? relDir.split('/') : [], { missingOk: true }); } catch (e) {
    if (e.code === 'ENOENT' || e.code === 'ENOTDIR' || (e instanceof ReserveError && e.code === 'path_escape')) return [];
    throw e;
  }
  if (!h) return [];
  try {
    const out = [];
    for (const { name, st } of await listAt(h.dh)) {
      if (st.isSymbolicLink()) continue;
      let nm;
      try { nm = nameString(name); } catch { continue; }
      out.push({ name: nm, dir: st.isDirectory(), file: st.isFile() });
    }
    return out.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  } finally { await h.release(); }
}

/** Remove a tree we own, without ever resolving a name twice (links are unlinked, targets untouched). Returns {bytes, files}. */
export async function removeTree(dir) {
  return removeTreeFd(dir);
}

export async function dirSize(dir) {
  let bytes = 0;
  let files = 0;
  try {
    await walkTreeFd(dir, async ({ st }) => { bytes += st.size; files += 1; }, { skipLinks: true });
  } catch (e) { if (e.code !== 'ENOENT' && e.code !== 'ENOTDIR' && !(e instanceof ReserveError && e.code === 'path_escape')) throw e; }
  return { bytes, files };
}

/**
 * Reclaim (delete) an approved sandbox directory. This is the single destructive code path for agent data.
 * It refuses unless `dir` is strictly inside `root` with no symlink on the way. The sandbox root is opened ONCE (NOFOLLOW), the parent chain is
 * walked one NOFOLLOW component at a time, the target is renamed — by name relative to those descriptors — to a `.reclaim-*` grave directly under
 * the root, and the grave is emptied through the descriptor. A swap at any instant can only make us rename or unlink a LINK, never follow one.
 * Returns {bytes, files}.
 */
const SLUG_NAME = /^[a-z0-9][a-z0-9_-]{0,47}$/;
export const GRAVE_RE = /^\.reclaim-(?:([a-z0-9][a-z0-9_-]{0,47})-)?([0-9a-f]{12})$/; // (the slug-less form is how an earlier build named it)

/** The half-removed sandboxes of reclaims that were interrupted: [{ name, slug }] (`slug` is null for the slug-less name an earlier build used). */
export async function listGraves(root) {
  let names;
  try { names = await readdir(root); } catch { return []; }
  return names.map((name) => ({ name, m: GRAVE_RE.exec(name) })).filter((x) => x.m).map((x) => ({ name: x.name, slug: x.m[1] ?? null })).sort((a, b) => (a.name < b.name ? -1 : 1));
}

/** Finish removing one grave (descriptor-relative, like every removal). Returns { bytes, files } removed by THIS call. */
export async function removeGrave(root, name) {
  if (!GRAVE_RE.test(name)) throw new ReserveError('bad_grave', 'not a reclaim grave');
  const rootDh = await openDir(resolve(root));
  try { return await removeEntryAt(rootDh, Buffer.from(name)); } finally { await rootDh.close(); }
}

export async function reclaimSandbox({ root, dir }) {
  const target = await assertInside(root, dir);
  const rootAbs = resolve(root);
  const rel = relative(rootAbs, target).split(sep);
  const leaf = Buffer.from(rel[rel.length - 1], 'utf8');
  const rootDh = await openDir(rootAbs);
  try {
    const chain = await openChain(rootDh, rel.slice(0, -1), { missingOk: true });
    if (!chain) return { bytes: 0, files: 0 };
    try {
      let st;
      try { st = await lstat(chain.dh.at(leaf)); } catch (e) { if (e.code === 'ENOENT') return { bytes: 0, files: 0 }; throw e; }
      if (st.isSymbolicLink() || !st.isDirectory()) throw new ReserveError('path_escape', 'sandbox target is not a real directory');
      // the grave carries the agent's slug, so that recovery after a crash knows whose lock to respect before it finishes the removal (RES-9)
      const graveName = Buffer.from(`.reclaim-${SLUG_NAME.test(rel[rel.length - 1]) ? rel[rel.length - 1] : 'x'}-${randomBytes(6).toString('hex')}`);
      await rename(chain.dh.at(leaf), rootDh.at(graveName));
      const gst = await lstat(rootDh.at(graveName));
      if (gst.isSymbolicLink() || !gst.isDirectory()) { // swapped under us: undo, delete nothing
        await rename(rootDh.at(graveName), chain.dh.at(leaf)).catch(() => {});
        throw new ReserveError('path_escape', 'sandbox target changed while reclaiming; nothing was deleted');
      }
      return await removeEntryAt(rootDh, graveName);
    } finally { if (chain.owned) await chain.dh.close(); }
  } finally { await rootDh.close(); }
}

