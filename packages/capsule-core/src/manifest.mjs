// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
//
// The encrypted manifest (spec §6): strict validation. A restorer validates the WHOLE manifest —
// paths, offsets, chunk ranges, probes — before it writes a single byte to disk.
import { CapsuleError } from './errors.mjs';
import { HEX64_RE } from './bytes.mjs';
import { canonicalize } from './canonical.mjs';
import { SPEC, SPECS } from './crypto.mjs';
import { isRfc3339Utc } from './header.mjs';
import { pathProblem, cmpBytes, findFoldCollision, groupOf } from './paths.mjs';
import { compileGlob } from './glob.mjs';

export const SLUG_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const ID_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/;
const TYPE_RE = /^[a-z][a-z0-9_]{0,63}$/;
const REASON_RE = /^[a-z0-9][a-z0-9:_.+*-]{0,199}$/;
const CONTROL_RE = /[\u0000-\u001f\u007f-\u009f]/;
export const PROBE_KINDS = Object.freeze(['file-contains', 'file-sha256', 'json-path']);
export const MAX_BLOCKED_NOT_ALLOWED = 2000;

const MANIFEST_KEYS = ['agent', 'blocked', 'chunk_ct_sha256', 'files', 'groups', 'growth', 'policy', 'probes', 'spec'];

const bad = (msg) => new CapsuleError('manifest-malformed', msg);
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isInt = (v, min, max = 2 ** 53) => Number.isInteger(v) && v >= min && v <= max;
/** Length in Unicode CODE POINTS (spec §13.2: "characters" are code points, not UTF-16 units — 150 emoji are 150 characters, as in every other language). */
export const cpLen = (s) => { let n = 0; for (const _c of s) n++; return n; };
const isText = (v, max) => typeof v === 'string' && v.isWellFormed() && !CONTROL_RE.test(v) && cpLen(v) >= 1 && cpLen(v) <= max;

function exactKeys(obj, keys, what) {
  const have = Object.keys(obj).sort();
  const want = [...keys].sort();
  if (have.length !== want.length || have.some((k, i) => k !== want[i])) throw bad(`${what}: unexpected or missing fields`);
}

function isJsonValue(v, depth = 0) {
  if (depth > 16) return false;
  if (v === null || typeof v === 'boolean') return true;
  if (typeof v === 'number') return Number.isInteger(v) && Math.abs(v) <= 2 ** 53;
  if (typeof v === 'string') return v.isWellFormed();
  if (Array.isArray(v)) return v.length <= 10000 && v.every((x) => isJsonValue(x, depth + 1));
  if (isObj(v)) return Object.keys(v).length <= 1000 && Object.values(v).every((x) => isJsonValue(x, depth + 1));
  return false;
}

export function validateAgent(a) {
  if (!isObj(a)) throw bad('agent must be an object');
  exactKeys(a, ['born', 'lineage', 'name', 'slug'], 'agent');
  if (typeof a.slug !== 'string' || !SLUG_RE.test(a.slug)) throw bad('agent.slug must match ^[a-z0-9][a-z0-9._-]{0,63}$');
  if (!isText(a.name, 200)) throw bad('agent.name must be 1..200 characters without control characters');
  if (typeof a.born !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(a.born) || !isRfc3339Utc(`${a.born}T00:00:00Z`)) throw bad('agent.born must be YYYY-MM-DD');
  if (!Array.isArray(a.lineage) || a.lineage.length > 64 || !a.lineage.every((x) => isText(x, 200))) throw bad('agent.lineage must be an array of up to 64 short strings');
}

export function validateProbe(p) {
  if (!isObj(p)) throw bad('probe must be an object');
  if (typeof p.kind !== 'string' || !PROBE_KINDS.includes(p.kind)) throw bad('unknown probe kind');
  if (typeof p.id !== 'string' || !ID_RE.test(p.id)) throw bad('probe id is malformed');
  if (p.kind === 'file-contains') {
    exactKeys(p, ['id', 'kind', 'needle', 'path'], 'probe');
    if (typeof p.needle !== 'string' || !p.needle.isWellFormed() || cpLen(p.needle) < 1 || cpLen(p.needle) > 4096) throw bad('probe needle must be 1..4096 characters');
  } else if (p.kind === 'file-sha256') {
    exactKeys(p, ['id', 'kind', 'path', 'sha256'], 'probe');
    if (typeof p.sha256 !== 'string' || !HEX64_RE.test(p.sha256)) throw bad('probe sha256 must be lowercase hex');
  } else {
    exactKeys(p, ['equals', 'id', 'kind', 'path', 'pointer'], 'probe');
    if (typeof p.pointer !== 'string' || !p.pointer.isWellFormed() || cpLen(p.pointer) > 1024 || (p.pointer !== '' && !p.pointer.startsWith('/'))) throw bad('probe pointer must be an RFC 6901 JSON pointer');
    if (!isJsonValue(p.equals)) throw bad('probe equals must be restricted JSON');
  }
  const pp = pathProblem(p.path);
  if (pp) throw bad(`probe path is not a safe capsule path (${pp})`);
}

export function validateGrowthEntry(g) {
  if (!isObj(g)) throw bad('growth entry must be an object');
  for (const k of ['t', 'type', 'ref', 'hash']) if (!(k in g)) throw bad('growth entry needs t, type, ref and hash');
  if (!isRfc3339Utc(g.t)) throw bad('growth.t must be RFC 3339 UTC');
  if (typeof g.type !== 'string' || !TYPE_RE.test(g.type)) throw bad('growth.type must match ^[a-z][a-z0-9_]{0,63}$');
  if (!isText(g.ref, 1024)) throw bad('growth.ref must be 1..1024 characters without control characters');
  if (g.hash !== null && (typeof g.hash !== 'string' || !HEX64_RE.test(g.hash))) throw bad('growth.hash must be lowercase hex sha-256 or null');
  if (!isJsonValue(g) || canonicalize(g).length > 4096) throw bad('growth entry is too large or not restricted JSON');
}

export function validatePolicy(p) {
  if (!isObj(p)) throw bad('policy must be an object');
  exactKeys(p, ['allow', 'deny'], 'policy');
  for (const k of ['allow', 'deny']) {
    if (!Array.isArray(p[k]) || p[k].length > 256) throw bad(`policy.${k} must be an array of globs`);
    for (const g of p[k]) {
      try {
        compileGlob(g);
      } catch {
        throw bad(`policy.${k} holds an unsupported glob`);
      }
    }
  }
}

/**
 * Validate a decrypted manifest object against the header it belongs to. Throws CapsuleError('manifest-malformed').
 * Returns derived lookup tables used by restore/verify.
 */
export function validateManifest(m, header) {
  if (!isObj(m)) throw bad('manifest must be an object');
  // the manifest names the same spec as its header (0.1 or 0.2); a header-less check (tests) accepts either
  if (header && typeof header.spec === 'string' ? m.spec !== header.spec : !SPECS.includes(m.spec)) throw new CapsuleError('unsupported-spec', 'manifest spec does not name the spec of its header (ohana-capsule/0.1 or /0.2)');
  exactKeys(m, MANIFEST_KEYS, 'manifest');
  validateAgent(m.agent);
  validatePolicy(m.policy);

  // ── groups ──
  if (!Array.isArray(m.groups) || m.groups.length > 100000) throw bad('groups must be an array');
  const chunkSize = header.chunk_size;
  let nextChunk = 0;
  let stage = 0; // 0 core, 1 project, 2 rest
  let lastProject = null;
  const groupByName = new Map();
  m.groups.forEach((g, gi) => {
    if (!isObj(g)) throw bad('group must be an object');
    exactKeys(g, ['bytes', 'chunks', 'kind', 'name'], 'group');
    if (typeof g.name !== 'string' || !isInt(g.bytes, 0)) throw bad('group name/bytes malformed');
    if (g.kind === 'core') {
      if (g.name !== 'core' || stage > 0) throw bad('group "core" must come first, once');
      stage = 1;
    } else if (g.kind === 'project') {
      if (!g.name.startsWith('project:') || stage > 1) throw bad('project groups must follow core and precede rest');
      const proj = g.name.slice('project:'.length);
      if (proj.length === 0 || proj.includes('/') || pathProblem(proj)) throw bad('project group name is not a safe path segment');
      if (lastProject !== null && cmpBytes(lastProject, g.name) >= 0) throw bad('project groups must be sorted by name, without duplicates');
      lastProject = g.name;
      stage = 1;
    } else if (g.kind === 'rest') {
      if (g.name !== 'rest' || stage > 1) throw bad('group "rest" must come last, once');
      stage = 3;
    } else {
      throw bad('unknown group kind');
    }
    if (groupByName.has(g.name)) throw bad('duplicate group name');
    const expect = Math.ceil(g.bytes / chunkSize);
    if (!Array.isArray(g.chunks) || g.chunks.length !== expect) throw bad('group chunk list does not match its byte count');
    for (const c of g.chunks) {
      if (c !== nextChunk) throw bad('group chunk indices must be consecutive across groups');
      nextChunk++;
    }
    groupByName.set(g.name, { ...g, index: gi, files: [] });
  });
  if (nextChunk !== header.chunks.count) throw bad('manifest chunk count disagrees with the header');
  if (!Array.isArray(m.chunk_ct_sha256) || m.chunk_ct_sha256.length !== nextChunk) throw bad('chunk_ct_sha256 length disagrees with the header');
  const seenCt = new Set();
  for (const h of m.chunk_ct_sha256) {
    if (typeof h !== 'string' || !HEX64_RE.test(h)) throw bad('chunk_ct_sha256 entries must be lowercase hex sha-256');
    if (seenCt.has(h)) throw bad('duplicate chunk ciphertext hash');
    seenCt.add(h);
  }

  // ── files ──
  if (!Array.isArray(m.files)) throw bad('files must be an array');
  const paths = new Set();
  let curGroup = null;
  let lastPath = null;
  let offset = 0;
  for (const f of m.files) {
    if (!isObj(f)) throw bad('file entry must be an object');
    exactKeys(f, ['bytes', 'group', 'mode', 'offset', 'path', 'sha256'], 'file');
    const pp = pathProblem(f.path);
    if (pp) throw bad(`unsafe path in manifest (${pp})`);
    if (typeof f.sha256 !== 'string' || !HEX64_RE.test(f.sha256)) throw bad('file sha256 must be lowercase hex');
    if (!isInt(f.bytes, 0) || !isInt(f.offset, 0) || !isInt(f.mode, 0, 0o777)) throw bad('file bytes/offset/mode out of range');
    const g = groupByName.get(f.group);
    if (!g) throw bad('file refers to an unknown group');
    if (groupOf(f.path) !== f.group) throw bad('file is filed under the wrong group');
    if (curGroup === null || g !== curGroup) {
      if (curGroup !== null && g.index < curGroup.index) throw bad('files are not in group order');
      curGroup = g;
      lastPath = null;
      offset = 0;
    }
    if (lastPath !== null && cmpBytes(lastPath, f.path) >= 0) throw bad('files must be sorted by path, without duplicates');
    if (f.offset !== offset) throw bad('file offsets must be contiguous within a group');
    offset += f.bytes;
    lastPath = f.path;
    g.files.push(f);
    if (paths.has(f.path)) throw bad('duplicate path');
    paths.add(f.path);
  }
  const clash = findFoldCollision(m.files.map((f) => f.path));
  if (clash) throw bad(`case-folding or Unicode path collision (${clash.kind})`);
  for (const g of groupByName.values()) {
    if (g.files.length === 0) throw bad('a group exists only if at least one file is filed under it');
    const sum = g.files.reduce((a, f) => a + f.bytes, 0);
    if (sum !== g.bytes) throw bad('group byte count disagrees with its files');
  }

  // ── growth / blocked / probes ──
  if (!Array.isArray(m.growth) || m.growth.length > 100000) throw bad('growth must be an array');
  m.growth.forEach(validateGrowthEntry);
  if (!Array.isArray(m.blocked) || m.blocked.length > 200000) throw bad('blocked must be an array');
  for (const b of m.blocked) {
    if (!isObj(b)) throw bad('blocked entry must be an object');
    exactKeys(b, ['action', 'path', 'reason'], 'blocked entry');
    // A too-long path is recorded in full (`unsafe-path:path-too-long`, up to the OS limit), so this cap must exceed any real path:
    // at 2048 one pathological file made createCapsule refuse the whole tree (found by the Python cross-check, task B).
    if (typeof b.path !== 'string' || !b.path.isWellFormed() || cpLen(b.path) > 65536) throw bad('blocked path malformed');
    if (typeof b.reason !== 'string' || !REASON_RE.test(b.reason)) throw bad('blocked reason malformed');
    if (b.action !== 'excluded') throw bad('blocked action must be "excluded"');
  }
  if (!Array.isArray(m.probes) || m.probes.length > 1000) throw bad('probes must be an array');
  const probeIds = new Set();
  for (const p of m.probes) {
    validateProbe(p);
    if (probeIds.has(p.id)) throw bad('duplicate probe id');
    probeIds.add(p.id);
    if (!paths.has(p.path)) throw bad('probe refers to a path that is not in the capsule');
  }
  return { groupByName, paths };
}
