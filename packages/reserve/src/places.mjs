// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// Where a copy LIVES (law L5, RES-4). Two adapters that point at the same place are ONE copy, not two, and a place nested inside another
// dies with it — so "N verified copies" counts INDEPENDENT places, never adapters.
//
// A storage adapter MAY implement `async place() → { id: string, path?: string }`:
//   · `id`   — a stable identity of the physical place (an fs adapter: device:inode of the real root directory);
//   · `path` — for path-like places, the REAL absolute path, so that nesting can be seen.
// An adapter without place() is its own place, told apart only by its describe() (the pre-RES-4 behaviour).
import { sep } from 'node:path';

const contains = (outer, inner) => outer === inner || inner.startsWith(outer.endsWith(sep) ? outer : outer + sep);

/** The place of one adapter. Never throws: an adapter that cannot say where it lives is its own place. */
export async function placeOf(adapter) {
  if (typeof adapter.place === 'function') {
    try {
      const p = await adapter.place();
      if (p && typeof p.id === 'string' && p.id && (p.path === undefined || (typeof p.path === 'string' && p.path.startsWith('/')))) return { id: p.id, path: p.path ?? null };
    } catch { /* fall through: its describe() stands for it */ }
  }
  return { id: `describe:${JSON.stringify(adapter.describe())}`, path: null };
}

const same = (a, b) => a.id === b.id || (a.path !== null && b.path !== null && (contains(a.path, b.path) || contains(b.path, a.path)));

/** Do two places share a failure domain (same place, or one inside the other)? */
export const sharesPlace = same;

/** How many INDEPENDENT places hold a verified copy? `copies[i]` is the verdict for `adapters[i]` (`ok` true when verified). */
export async function independentVerified(adapters, copies) {
  const kept = [];
  for (let i = 0; i < adapters.length; i++) {
    if (!copies[i]?.ok) continue;
    const p = await placeOf(adapters[i]);
    if (!kept.some((q) => same(q, p))) kept.push(p);
  }
  return kept.length;
}

/** The first pair of adapters that share a place, or null. Used once, at start, to refuse a configuration that cannot hold two copies. */
export async function findSharedPlace(adapters, extraPaths = []) {
  const places = [];
  for (const a of adapters) places.push(await placeOf(a));
  for (let i = 0; i < places.length; i++) {
    for (let j = i + 1; j < places.length; j++) if (same(places[i], places[j])) return { a: adapters[i].name, b: adapters[j].name, why: 'same_or_nested' };
    for (const x of extraPaths) if (places[i].path && (contains(places[i].path, x.path) || contains(x.path, places[i].path))) return { a: adapters[i].name, b: x.label, why: 'overlaps_sandboxes' };
  }
  return null;
}
