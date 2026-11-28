// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
//
// capsule-web · source planning (spec §7 steps 1–3, §13.4): the VIRTUAL directory walk. A browser has no directory to
// read; the caller hands over a Map / array of files (a dropped folder, a zip, a test tree) and this module reproduces
// capsule-core's planner on that in-memory tree: directories are the proper prefixes of the paths, walked top-down;
// a directory a deny pattern matches (probe `D/<U+0001>probe`) is reported ONCE as `D/` and its contents are never
// looked at; then, per file: reserved/unsafe path → built-in deny → policy deny → allow (no match ⇒ not-allowed) →
// symlink → size → secret scan. Names are converted to NFC at the start; names that collide after case/Unicode folding refuse
// the whole capsule (`path-collision`). Nothing here ever returns file contents or matched secret text.
//
// Browser differences (said once, here): no modes of dropped folders ⇒ mode defaults to 0o644; symlinks do not exist in
// a browser, `symlink` entries exist so the conformance tree (which has one) reproduces — they are always excluded;
// there is no `vanished`/`unreadable`/`not-regular-file`/`capsule-output` case. When more than 2000 files are
// `not-allowed`, the 2000 LISTED are the smallest in UTF-8 byte order of path (capsule-core lists the leading 2000 in
// readdir order); the summary count is exact either way.
import { CapsuleError } from './errors.mjs';
import { utf8, isWellFormed, cmpU8 } from './bytes.mjs';
import { sha256hex } from './crypto.mjs';
import { compileAll, anyMatch } from './glob.mjs';
import { nfc, pathProblem, groupOf, cmpBytes, sortByBytes, findFoldCollision, foldKey } from './paths.mjs';
import { scanForSecrets } from './scan.mjs';
import { MAX_BLOCKED_NOT_ALLOWED } from './manifest.mjs';

/**
 * Spec §7 step 1: always denied, whatever the owner's allow list says. Matched CASE-INSENSITIVELY against the folded path (PAʻA CAP-2/SITE-4: `.Env`, `REF.KEY`,
 * `Credentials.json` from case-insensitive systems), so these patterns are written in lower case. The directory forms (a directory named credentials…, .env… or secrets)
 * and the key-file suffix forms (`ref.key.bak`) close the gaps of the name-only patterns. The same list as capsule-core's.
 */
export const BUILTIN_DENY = Object.freeze([
  '**/.env*', '**/*.pem', '**/*.key', '**/id_rsa*', '**/.ssh/**', '**/.git/**', '**/node_modules/**',
  '**/*.sqlite-wal', '**/vault/**', '**/credentials*', '**/.netrc', '**/*.keystore',
  '**/.env*/**', '**/credentials*/**', '**/secrets/**', '**/*.key.*', '**/*.pem.*',
]);
const BUILTIN_COMPILED = compileAll(BUILTIN_DENY, 'builtin deny');
/** Is this capsule path covered by the built-in deny list? (case-insensitive; the one check every consumer should use) */
export function isBuiltinDenied(path) {
  return anyMatch(BUILTIN_COMPILED, foldKey(nfc(path)));
}
/** The allow list of the spec's example manifest. APIs require an explicit list; a wizard may offer this one as its default. */
export const DEFAULT_ALLOW = Object.freeze(['core/**', 'memory/**', 'skills/**', 'tasks/**', 'project-packs/**']);

/** A file above this size is excluded and reported (`too-large`) — it never stops the rest of the capsule (CAP-4). The same limit as capsule-core's. */
export const DEFAULT_MAX_FILE_BYTES = 256 * 1024 * 1024;
const PROBE_SEG = '\u0001probe';

const badOpt = (m) => new CapsuleError('bad-options', m);

const asBytes = (b) => (b instanceof Uint8Array ? b : b instanceof ArrayBuffer ? new Uint8Array(b) : null);

function entryFrom(path, v) {
  if (typeof path !== 'string') throw badOpt('every file needs a string path');
  const direct = asBytes(v);
  if (direct) return { path, bytes: direct, mode: 0o644 };
  if (v && typeof v === 'object') {
    if (typeof v.symlink === 'string') return { path, symlink: v.symlink };
    const bytes = asBytes(v.bytes);
    if (bytes) {
      const mode = v.mode === undefined ? 0o644 : v.mode;
      if (!Number.isInteger(mode) || mode < 0) throw badOpt('file mode must be a non-negative integer');
      return { path, bytes, mode: mode & 0o777 };
    }
  }
  throw badOpt('every file must be a Uint8Array, {bytes, mode?} or {symlink}');
}

/** files: Map<path, Uint8Array | {bytes, mode?}> OR Array<{path, bytes?, mode?, symlink?}> → [{path, bytes?, mode?, symlink?}] */
export function normalizeFilesInput(files) {
  const out = [];
  if (files instanceof Map) {
    for (const [path, v] of files) out.push(entryFrom(path, v));
  } else if (Array.isArray(files)) {
    for (const e of files) {
      if (!e || typeof e !== 'object') throw badOpt('every file must be an object {path, bytes?, mode?, symlink?}');
      out.push(entryFrom(e.path, e));
    }
  } else {
    throw badOpt('files must be a Map or an array');
  }
  return out;
}

const newDir = () => ({ kids: new Map(), invalid: new Map() });
// the same name as a file AND as a directory is the extreme case of a file/directory collision (spec §13.3): refuse, never pick a winner
const clash = (path) => new CapsuleError('path-collision', `two source paths collide (file-vs-directory): "${path}" is used both as a file and as a directory`);

function addToTree(root, entry) {
  const raw = entry.path;
  let segs;
  let invalid = null;
  if (isWellFormed(raw)) {
    segs = nfc(raw).split('/');
  } else {
    const rawSegs = raw.split('/');
    const k = rawSegs.findIndex((s) => !isWellFormed(s));
    segs = rawSegs.slice(0, k).map(nfc);
    invalid = rawSegs[k]; // a name that is not valid Unicode: reported as a placeholder, never descended into
  }
  let dir = root;
  const dirSegs = invalid === null ? segs.slice(0, -1) : segs;
  for (const name of dirSegs) {
    let kid = dir.kids.get(name);
    if (kid === undefined) { kid = { dir: newDir() }; dir.kids.set(name, kid); }
    else if (!kid.dir) throw clash(entry.path);
    dir = kid.dir;
  }
  if (invalid !== null) { dir.invalid.set(invalid, utf8(invalid).length); return; }
  const name = segs[segs.length - 1];
  const kid = dir.kids.get(name);
  if (kid === undefined) dir.kids.set(name, { files: [entry] });
  else if (kid.dir) throw clash(entry.path);
  else kid.files.push(entry); // two names that are equal after NFC: both reach the collision check below
}

/**
 * @param {object} o
 * @param {{path:string, bytes?:Uint8Array, mode?:number, symlink?:string}[]} o.entries  (see normalizeFilesInput)
 * @param {{allow:string[], deny?:string[]}} o.policy
 * @param {'fail'|'exclude'} [o.onSecret]
 * @param {{maybe:()=>Promise<boolean>}} [o.yielder]  cooperative yielding between files
 * @param {(done:number,total:number)=>void} [o.onFile] called after each scanned file
 * @returns {Promise<{ files: object[], blocked: object[], findings: object[] }>}
 *   files: [{ path, entry, bytes, sha256, mode, group }] (unordered; see orderIntoGroups)
 */
export async function planSource({ entries, policy, onSecret = 'fail', maxFileBytes = DEFAULT_MAX_FILE_BYTES, yielder = null, onFile = null }) {
  if (onSecret !== 'fail' && onSecret !== 'exclude') throw badOpt('onSecret must be "fail" or "exclude"');
  const allow = compileAll(policy.allow, 'policy.allow');
  const deny = compileAll(policy.deny ?? [], 'policy.deny');
  if (allow.length === 0) throw badOpt('policy.allow is empty: default deny leaves nothing to capsule');
  if (!Number.isInteger(maxFileBytes) || maxFileBytes < 0) throw badOpt('maxFileBytes must be a non-negative integer');

  const root = newDir();
  for (const e of entries) addToTree(root, e);

  const blocked = [];
  const notAllowed = [];
  const candidates = [];

  function walk(dir, relDir) {
    for (const name of sortByBytes([...dir.kids.keys()])) {
      const kid = dir.kids.get(name);
      const rel = relDir === null ? name : `${relDir}/${name}`;
      if (kid.dir) {
        const probe = `${rel}/${PROBE_SEG}`;
        if (anyMatch(BUILTIN_COMPILED, foldKey(probe))) blocked.push({ path: `${rel}/`, reason: 'deny:builtin', action: 'excluded' });
        else if (anyMatch(deny, probe)) blocked.push({ path: `${rel}/`, reason: 'deny:policy', action: 'excluded' });
        else walk(kid.dir, rel);
        continue;
      }
      for (const entry of kid.files) {
        const pp = pathProblem(rel, { requireNfc: false });
        if (pp) { blocked.push({ path: rel, reason: pp === 'reserved-name' ? 'reserved-name' : `unsafe-path:${pp}`, action: 'excluded' }); continue; }
        if (isBuiltinDenied(rel)) { blocked.push({ path: rel, reason: 'deny:builtin', action: 'excluded' }); continue; }
        if (anyMatch(deny, rel)) { blocked.push({ path: rel, reason: 'deny:policy', action: 'excluded' }); continue; }
        if (!anyMatch(allow, rel)) { notAllowed.push(rel); continue; }
        if (entry.symlink !== undefined) { blocked.push({ path: rel, reason: 'symlink', action: 'excluded' }); continue; }
        candidates.push({ path: rel, entry });
      }
    }
    for (const [, n] of dir.invalid) {
      blocked.push({ path: `${relDir === null ? '' : `${relDir}/`}<${n}-byte name>`, reason: 'unsafe-path:invalid-utf8', action: 'excluded' });
    }
  }
  walk(root, null);

  const na = sortByBytes(notAllowed);
  for (const p of na.slice(0, MAX_BLOCKED_NOT_ALLOWED)) blocked.push({ path: p, reason: 'not-allowed', action: 'excluded' });
  if (na.length > MAX_BLOCKED_NOT_ALLOWED) blocked.push({ path: '*', reason: `not-allowed:+${na.length - MAX_BLOCKED_NOT_ALLOWED}-more`, action: 'excluded' });

  // Colliding names can never be restored safely on every filesystem: refuse, never pick a winner.
  const clash = findFoldCollision(candidates.map((c) => c.path));
  if (clash) throw new CapsuleError('path-collision', `two source paths collide after Unicode/case folding (${clash.kind}): "${clash.a}" and "${clash.b}"`);

  const files = [];
  const findings = [];
  let n = 0;
  for (const c of candidates) {
    if (yielder) await yielder.maybe();
    const bytes = c.entry.bytes;
    if (bytes.length > maxFileBytes) { blocked.push({ path: c.path, reason: 'too-large', action: 'excluded' }); continue; }
    const snap = bytes.slice(); // a private snapshot: the bytes scanned are the bytes hashed (and sealed later only if the hash still matches)
    // a scanner that fails on one file (an exception of any kind) blocks THAT file — reported, never silently included, never aborting the capsule (CAP-4)
    let hits;
    try {
      hits = scanForSecrets(snap);
    } catch {
      blocked.push({ path: c.path, reason: 'unreadable:scan', action: 'excluded' });
      continue;
    }
    if (hits.length > 0) {
      for (const h of hits) findings.push({ path: c.path, rule: h.rule, line: h.line });
      if (onSecret === 'exclude') {
        for (const rule of new Set(hits.map((h) => h.rule))) blocked.push({ path: c.path, reason: `secret:${rule}`, action: 'excluded' });
      }
    } else {
      files.push({ path: c.path, entry: c.entry, bytes: snap.length, sha256: await sha256hex(snap), mode: c.entry.mode, group: groupOf(c.path) });
    }
    if (onFile) onFile(++n, candidates.length);
  }

  blocked.sort((a, b) => cmpBytes(a.path, b.path) || cmpBytes(a.reason, b.reason));
  findings.sort((a, b) => cmpBytes(a.path, b.path) || a.line - b.line || (a.rule < b.rule ? -1 : a.rule > b.rule ? 1 : 0));
  return { files, blocked, findings };
}

/** Order files for the manifest: core, project:* (by name), rest; then by path bytes. Assign offsets. */
export function orderIntoGroups(files) {
  const byGroup = new Map();
  for (const f of files) {
    if (!byGroup.has(f.group)) byGroup.set(f.group, []);
    byGroup.get(f.group).push(f);
  }
  const rank = (name) => (name === 'core' ? 0 : name === 'rest' ? 2 : 1);
  const names = [...byGroup.keys()].sort((a, b) => rank(a) - rank(b) || cmpU8(utf8(a), utf8(b)));
  return names.map((name) => {
    const list = sortByBytes(byGroup.get(name), (f) => f.path);
    let offset = 0;
    for (const f of list) { f.offset = offset; offset += f.bytes; }
    return { name, kind: name === 'core' ? 'core' : name === 'rest' ? 'rest' : 'project', files: list, bytes: offset };
  });
}
