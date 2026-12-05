// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// Counting storage adapter: wraps any storage adapter and records every call, so a test can prove that
// a selective restore fetched ONLY the chunk files it needed ("only needed chunks fetched").
import { assertStorageAdapter } from './path.mjs';

export function createCountingStorage(inner, { name } = {}) {
  assertStorageAdapter(inner);
  const calls = [];
  const record = (op, path) => calls.push({ op, path });
  const self = {
    name: name ?? `counting:${inner.name}`,
    kind: 'counting',
    describe: () => ({ ...inner.describe(), counting: true }),
    ...(typeof inner.place === 'function' ? { place: () => inner.place() } : {}),
    ...(typeof inner.proof === 'function' ? { proof: (base) => inner.proof(base) } : {}), // a wrapper hides nothing a ciphertext drill reads (the filecoin adapter's runway)
    async put(path, bytes) { record('put', path); return inner.put(path, bytes); },
    async get(path) { record('get', path); return inner.get(path); },
    async has(path) { record('has', path); return inner.has(path); },
    async list(prefix = '') { record('list', prefix); return inner.list(prefix); },
    uri: (path) => inner.uri(path),
    // ── instrument ──
    calls,
    /** every get() path, in order (misses included) */
    gets: () => calls.filter((c) => c.op === 'get').map((c) => c.path),
    getSet: () => new Set(calls.filter((c) => c.op === 'get').map((c) => c.path)),
    puts: () => calls.filter((c) => c.op === 'put').map((c) => c.path),
    count: (op) => calls.filter((c) => c.op === op).length,
    reset: () => { calls.length = 0; },
    inner,
  };
  return self;
}
