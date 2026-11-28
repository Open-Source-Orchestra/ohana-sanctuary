// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
//
// capsule-web · restore health probes (spec §6): file-contains · file-sha256 · json-path. A probe reads a restored file as
// DATA — nothing restored is ever imported, evaluated or executed.
import { utf8, ctEqual } from './bytes.mjs';
import { sha256hex } from './crypto.mjs';

const MAX_PROBE_FILE = 64 * 1024 * 1024;
const LOOSE_UTF8 = new TextDecoder('utf-8', { fatal: false, ignoreBOM: true });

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

/** Does `hay` contain the byte string `needle`? */
export function bytesIncludes(hay, needle) {
  if (needle.length === 0) return true;
  const head = needle[0];
  for (let i = hay.indexOf(head); i !== -1 && i + needle.length <= hay.length; i = hay.indexOf(head, i + 1)) {
    let j = 1;
    while (j < needle.length && hay[i + j] === needle[j]) j++;
    if (j === needle.length) return true;
  }
  return false;
}

/**
 * Run the probes whose target file was restored. `files` is the restored tree (Map path → bytes).
 * Returns { results:[{id,ok}], skipped:[id] }. A probe that cannot be evaluated counts as failed, never as skipped.
 */
export async function runProbes(probes, restoredPaths, files) {
  const results = [];
  const skipped = [];
  for (const p of probes) {
    if (!restoredPaths.has(p.path)) { skipped.push(p.id); continue; }
    let ok = false;
    try {
      const buf = files.get(p.path);
      if (!(buf instanceof Uint8Array) || buf.length > MAX_PROBE_FILE) throw new Error('unreadable');
      if (p.kind === 'file-contains') ok = bytesIncludes(buf, utf8(p.needle));
      else if (p.kind === 'file-sha256') ok = ctEqual(await sha256hex(buf), p.sha256);
      else if (p.kind === 'json-path') {
        const got = pointerGet(JSON.parse(LOOSE_UTF8.decode(buf)), p.pointer);
        ok = got.found && jsonEqual(got.value, p.equals);
      }
    } catch {
      ok = false;
    }
    results.push({ id: p.id, ok });
  }
  return { results, skipped };
}
