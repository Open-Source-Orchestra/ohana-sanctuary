// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// In-memory storage adapter (tests, demos). Same contract as every storage adapter; rejects path escapes.
import { randomBytes } from 'node:crypto';
import { asBytes, validateStoragePath, validateStoragePrefix } from './path.mjs';

export function createMemStorage({ name = 'mem', id = randomBytes(4).toString('hex') } = {}) {
  const files = new Map();
  return {
    name,
    kind: 'mem',
    describe: () => ({ adapter: 'mem', id }),
    async place() { return { id: `mem:${id}` }; },
    async put(path, bytes) {
      const p = validateStoragePath(path);
      const b = asBytes(bytes);
      files.set(p, b);
      return { path: p, bytes: b.length };
    },
    async get(path) {
      const p = validateStoragePath(path);
      const b = files.get(p);
      return b ? Buffer.from(b) : null;
    },
    async has(path) {
      return files.has(validateStoragePath(path));
    },
    async list(prefix = '') {
      const pre = validateStoragePrefix(prefix);
      const needle = pre === '' ? '' : pre + '/';
      return [...files.keys()].filter((k) => k.startsWith(needle)).sort();
    },
    uri(path) {
      return `mem:${id}/${validateStoragePath(path)}`;
    },
    // test affordances (not part of the adapter contract): peek / tamper / drop to simulate damage
    _files: files,
  };
}
