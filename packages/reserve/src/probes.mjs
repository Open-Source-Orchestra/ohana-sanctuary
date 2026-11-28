// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// Manifest probes (capsule spec §6): file-contains · file-sha256 · json-path. A restore is NOT healthy until every probe passes.
// Probe results carry ids and booleans only — never file content.
import { ReserveError, deepEqual, isPlainObject, sha256Hex } from './util.mjs';
import { assertRelPath, readFileSafe } from './sandbox.mjs';

export const PROBE_KINDS = Object.freeze(['file-contains', 'file-sha256', 'json-path']);
const ID_RE = /^[a-z0-9][a-z0-9_.:-]{0,47}$/;

export function validateProbeSpecs(probes) {
  if (!Array.isArray(probes) || probes.length === 0 || probes.length > 64) throw new ReserveError('bad_probes', 'an agent needs between 1 and 64 probes');
  const seen = new Set();
  for (const p of probes) {
    if (!isPlainObject(p) || typeof p.id !== 'string' || !ID_RE.test(p.id) || seen.has(p.id)) throw new ReserveError('bad_probes', 'probe ids must be unique [a-z0-9_.:-]');
    seen.add(p.id);
    if (!PROBE_KINDS.includes(p.kind)) throw new ReserveError('bad_probes', `probe "${p.id}": unknown kind`);
    assertRelPath(p.path, `probe "${p.id}" path`);
    if (p.kind === 'file-contains' && (typeof p.needle !== 'string' || p.needle.length === 0 || p.needle.length > 256)) throw new ReserveError('bad_probes', `probe "${p.id}": needle`);
    if (p.kind === 'file-sha256' && !/^[0-9a-f]{64}$/.test(p.sha256 ?? '')) throw new ReserveError('bad_probes', `probe "${p.id}": sha256`);
    if (p.kind === 'json-path' && (typeof p.pointer !== 'string' || !('equals' in p))) throw new ReserveError('bad_probes', `probe "${p.id}": pointer/equals`);
  }
  return probes;
}

/** RFC 6901 JSON Pointer lookup. Returns {found, value}. */
export function jsonPointer(doc, pointer) {
  if (pointer === '') return { found: true, value: doc };
  if (!pointer.startsWith('/')) return { found: false };
  let cur = doc;
  for (const raw of pointer.slice(1).split('/')) {
    const key = raw.replace(/~1/g, '/').replace(/~0/g, '~');
    if (Array.isArray(cur)) {
      if (!/^(0|[1-9]\d*)$/.test(key) || Number(key) >= cur.length) return { found: false };
      cur = cur[Number(key)];
    } else if (cur !== null && typeof cur === 'object' && Object.prototype.hasOwnProperty.call(cur, key)) cur = cur[key];
    else return { found: false };
  }
  return { found: true, value: cur };
}

/** Run probes against a directory of restored (or live) files. Missing file ⇒ the probe fails. */
export async function runProbes(dir, probes) {
  const results = [];
  for (const p of probes) {
    let ok = false;
    try {
      const buf = await readFileSafe(dir, p.path);
      if (buf) {
        if (p.kind === 'file-contains') ok = buf.toString('utf8').includes(p.needle);
        else if (p.kind === 'file-sha256') ok = sha256Hex(buf) === p.sha256;
        else if (p.kind === 'json-path') {
          const r = jsonPointer(JSON.parse(buf.toString('utf8')), p.pointer);
          ok = r.found && deepEqual(r.value, p.equals);
        }
      }
    } catch { ok = false; }
    results.push({ id: p.id, ok });
  }
  return results;
}

/** A default identity probe for agents that declare none: SOUL.md must carry the agent's name. */
export const identityProbe = (name) => ({ id: 'identity', kind: 'file-contains', path: 'core/SOUL.md', needle: name });
