// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// Small filesystem helpers: atomic writes (tmp + fsync + rename + dir fsync), fsynced appends, strict permission checks.
import { constants as C } from 'node:fs';
import { lstat, mkdir, mkdtemp, open, readFile, rename, unlink } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { ReserveError } from './util.mjs';

export async function fsyncDir(dir) {
  try {
    const fh = await open(dir, 'r');
    try { await fh.sync(); } finally { await fh.close(); }
  } catch { /* directory fsync is best effort; the rename itself is atomic */ }
}

export const ensureDir = (dir, mode = 0o700) => mkdir(dir, { recursive: true, mode });

/**
 * A private temp directory for decrypted material (a drill, an additive restore). Its name carries this process's pid, so that if the process dies in the middle
 * (SIGKILL inside a drill) `recover()` knows whose plaintext it is and that nobody is using it any more (RES-9).
 */
export async function mkTemp(root, prefix) {
  await mkdir(root, { recursive: true, mode: 0o700 });
  return mkdtemp(join(root, `${prefix}${process.pid}-`));
}
export const TEMP_RE = /^(ohana-(?:drill|cdrill|canary|add))-(\d{1,10})-[A-Za-z0-9]{6}$/;

/** Write `data` so that a reader (or a crash at any point) sees the old file or the whole new one — never a torn file. */
export async function atomicWrite(path, data, { mode = 0o600, failpoint } = {}) {
  await ensureDir(dirname(path));
  const tmp = `${path}.tmp-${process.pid}-${randomBytes(4).toString('hex')}`;
  const fh = await open(tmp, C.O_WRONLY | C.O_CREAT | C.O_EXCL, mode);
  try {
    await fh.writeFile(data);
    await fh.sync();
  } catch (e) {
    await fh.close().catch(() => {});
    await unlink(tmp).catch(() => {});
    throw e;
  }
  await fh.close();
  if (failpoint) await failpoint('atomic:tmp_written', path);
  try { await rename(tmp, path); } catch (e) { await unlink(tmp).catch(() => {}); throw e; }
  await fsyncDir(dirname(path));
}

/** Append one line (fsynced). Single writer per file by construction (the agent lock). */
export async function appendLine(path, line, { mode = 0o600 } = {}) {
  await ensureDir(dirname(path));
  const fh = await open(path, C.O_WRONLY | C.O_CREAT | C.O_APPEND, mode);
  try {
    await fh.writeFile(line.endsWith('\n') ? line : line + '\n');
    await fh.sync();
  } finally { await fh.close(); }
}

export async function readJson(path) {
  try { return JSON.parse(await readFile(path, 'utf8')); } catch (e) {
    if (e.code === 'ENOENT') return null;
    throw new ReserveError('bad_json', 'a state file is not valid JSON');
  }
}

/** Refuse key/secret files and directories readable by anyone but the owner (L2). */
export async function assertPrivate(path, { dir = false } = {}) {
  let st;
  try { st = await lstat(path); } catch (e) {
    if (e.code === 'ENOENT') throw new ReserveError('key_missing', `required file is missing: ${dir ? 'directory' : 'file'}`);
    throw e;
  }
  if (st.isSymbolicLink()) throw new ReserveError('key_perms', 'key material must not be reached through a symbolic link');
  if (dir ? !st.isDirectory() : !st.isFile()) throw new ReserveError('key_perms', 'unexpected file type for key material');
  if ((st.mode & 0o077) !== 0) {
    throw new ReserveError('key_perms', `${dir ? 'directory' : 'file'} permissions are looser than owner-only (found ${(st.mode & 0o777).toString(8)}); run chmod ${dir ? '700' : '600'} on it`);
  }
  if (typeof process.getuid === 'function' && st.uid !== process.getuid()) throw new ReserveError('key_perms', 'key material is owned by another user');
  return st;
}
