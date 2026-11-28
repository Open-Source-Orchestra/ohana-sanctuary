// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
//
// Restore health probes (spec §6): file-contains · file-sha256 · json-path. A probe reads a restored file as
// DATA — nothing restored is ever imported, evaluated or executed.
import { open } from 'node:fs/promises';
import { constants as fsc } from 'node:fs';
import { join } from 'node:path';
import { sha256hex } from './crypto.mjs';
import { ctEqual } from './bytes.mjs';

/** Spec §13.2: a probe reads at most this many bytes of a restored file; a longer file fails the probe and is not read at all. */
export const MAX_PROBE_FILE = 64 * 1024 * 1024;

function pointerGet(doc, pointer) {
  if (pointer === '') return { found: true, value: doc };
  let cur = doc;
  for (const raw of pointer.slice(1).split('/')) {
    const tok = raw.replace(/~1/g, '/').replace(/~0/g, '~');
    if (Array.isArray(cur)) {
      if (!/^(?:0|[1-9]\d*)$/.test(tok) || Number(tok) >= cur.length) return { found: false };
      cur = cur[Number(tok)];
    } else if (cur !== null && typeof cur === 'object') {
      if (!Object.hasOwn(cur, tok)) return { found: false };
      cur = cur[tok];
    } else {
      return { found: false };
    }
  }
  return { found: true, value: cur };
}

export function jsonEqual(a, b) {
  if (a === b) return true;
  if (typeof a !== typeof b || a === null || b === null || typeof a !== 'object') return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) return a.length === b.length && a.every((x, i) => jsonEqual(x, b[i]));
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  return ka.length === kb.length && ka.every((k) => Object.hasOwn(b, k) && jsonEqual(a[k], b[k]));
}

/** One restored file read as DATA: a regular file of at most `maxBytes` (the size is asked before a byte is read, so a huge file costs nothing); anything else throws. */
async function readProbeFile(root, rel, maxBytes) {
  const fh = await open(join(root, ...rel.split('/')), fsc.O_RDONLY | fsc.O_NOFOLLOW | (fsc.O_NONBLOCK ?? 0));
  try {
    const st = await fh.stat();
    if (!st.isFile() || st.size > maxBytes) throw new Error('probe file is not a regular file within the limit');
    const buf = Buffer.allocUnsafe(st.size);
    let off = 0;
    while (off < st.size) {
      const { bytesRead } = await fh.read(buf, off, st.size - off, off);
      if (bytesRead === 0) break;
      off += bytesRead;
    }
    return off === st.size ? buf : buf.subarray(0, off);
  } finally {
    await fh.close();
  }
}

/**
 * Run the probes whose target file was restored. Returns { results:[{id,ok}], skipped:[id] }.
 * A probe that cannot be evaluated counts as failed, never as skipped.
 */
export async function runProbes(probes, restoredPaths, root, { maxBytes = MAX_PROBE_FILE } = {}) {
  const results = [];
  const skipped = [];
  for (const p of probes) {
    if (!restoredPaths.has(p.path)) { skipped.push(p.id); continue; }
    let ok = false;
    try {
      const buf = await readProbeFile(root, p.path, maxBytes);
      if (p.kind === 'file-contains') ok = buf.includes(Buffer.from(p.needle, 'utf8'));
      else if (p.kind === 'file-sha256') ok = ctEqual(sha256hex(buf), p.sha256);
      else if (p.kind === 'json-path') {
        const got = pointerGet(JSON.parse(buf.toString('utf8')), p.pointer);
        ok = got.found && jsonEqual(got.value, p.equals);
      }
    } catch {
      ok = false;
    }
    results.push({ id: p.id, ok });
  }
  return { results, skipped };
}
