// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// Keys come from the owner, by FILE (chmod 600 — or tighter —, owned by us, a regular file, not a symlink) or by an already-open file descriptor —
// never argv, never env, never a config value. A looser file is REFUSED, not "fixed" and not read. Messages carry the path and the mode,
// never any content.
import { closeSync, constants as C, fstatSync, openSync, readFileSync } from 'node:fs';
import { BellError } from './util.mjs';

const MIN_KEY = 16;
const MAX_KEY_FILE = 4096;

function finish(raw, what) {
  const key = String(raw).trim();
  if (key.length < MIN_KEY) throw new BellError('E_KEY_SHORT', `the hub key in ${what} is shorter than ${MIN_KEY} characters`);
  // eslint-disable-next-line no-control-regex
  if (/[\s\u0000-\u001f\u007f]/.test(key)) throw new BellError('E_KEY_FORMAT', `the hub key in ${what} contains whitespace or control characters`);
  return key;
}

/** Read a key from a file. Throws E_KEY_MISSING | E_KEY_PERMS | E_KEY_SHORT | E_KEY_FORMAT. */
export function readKeyFile(path) {
  let fd;
  try { fd = openSync(path, C.O_RDONLY | (C.O_NOFOLLOW || 0)); }
  catch (e) { throw new BellError(e.code === 'ELOOP' ? 'E_KEY_PERMS' : 'E_KEY_MISSING', `cannot open the key file ${path} (${e.code || 'error'}); a symlink is refused`); }
  try {
    const st = fstatSync(fd);
    if (!st.isFile()) throw new BellError('E_KEY_PERMS', `the key file ${path} is not a regular file`);
    if (st.mode & 0o777 & ~0o600) throw new BellError('E_KEY_PERMS', `the key file ${path} is mode ${(st.mode & 0o777).toString(8)}; it must be 600 (owner read/write, nothing else) — refusing to read it`);
    if (typeof process.getuid === 'function' && st.uid !== process.getuid()) throw new BellError('E_KEY_PERMS', `the key file ${path} is not owned by the user running the bell`);
    if (st.size > MAX_KEY_FILE) throw new BellError('E_KEY_FORMAT', `the key file ${path} is too large to be a key`);
    return finish(readFileSync(fd, 'utf8'), path);
  } finally { closeSync(fd); }
}

/** Read a key from an inherited file descriptor (e.g. `3< keyfile`). */
export function readKeyFd(fd) {
  if (!Number.isInteger(fd) || fd < 3) throw new BellError('E_KEY_FORMAT', 'a key file descriptor must be an integer ≥ 3');
  return finish(readFileSync(fd, 'utf8'), `fd ${fd}`);
}
