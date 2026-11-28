// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
//
// Source planning (spec §7 steps 1–3): walk srcDir without following symlinks, apply default-deny policy,
// refuse unsafe/colliding paths, scan every allowed file for secrets, and describe the groups.
// Nothing here ever returns file contents or matched secret text.
import { readdir, lstat, realpath, stat as fsStat, open } from 'node:fs/promises';
import { constants as fsc } from 'node:fs';
import { join, basename } from 'node:path';
import { CapsuleError } from './errors.mjs';
import { sha256hex } from './crypto.mjs';
import { compileAll, anyMatch } from './glob.mjs';
import { nfc, pathProblem, groupOf, cmpBytes, findFoldCollision, foldKey } from './paths.mjs';
import { scanForSecrets } from './scan.mjs';
import { MAX_BLOCKED_NOT_ALLOWED } from './manifest.mjs';

/**
 * Spec §7 step 1: always denied, whatever the owner's allow list says. Matched CASE-INSENSITIVELY against the folded path (CAP-2: `.Env`,
 * `REF.KEY`, `Credentials.json` from case-insensitive systems), so these patterns are written in lower case. The directory forms
 * (a directory named credentials…, .env… or secrets) and the key-file suffix forms (`ref.key.bak`) close the gaps of the name-only patterns.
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
/** The allow list of the spec's example manifest. APIs require an explicit list; the CLI offers this one as its default. */
export const DEFAULT_ALLOW = Object.freeze(['core/**', 'memory/**', 'skills/**', 'tasks/**', 'project-packs/**']);

/**
 * A file above this size is excluded and reported (`too-large`) — it never stops the rest of the capsule (CAP-4). 256 MiB keeps the whole
 * file, the decoded text the scanner reads and the encryption buffers comfortably below V8's 512 MiB string limit.
 */
export const DEFAULT_MAX_FILE_BYTES = 256 * 1024 * 1024;
const PROBE_SEG = '\u0001probe';
const decoder = new TextDecoder('utf-8', { fatal: true });

/** Read one regular file without following a final symlink. Returns { buf } or { problem }. */
export async function readRegularFile(abs, maxBytes) {
  let fh;
  try {
    fh = await open(abs, fsc.O_RDONLY | fsc.O_NOFOLLOW | (fsc.O_NONBLOCK ?? 0)); // a file swapped for a FIFO between the lstat and this open must not make the open wait for a writer
  } catch (e) {
    if (e.code === 'ELOOP') return { problem: 'symlink' };
    if (e.code === 'ENOENT') return { problem: 'vanished' };
    return { problem: `unreadable:${e.code || 'error'}` };
  }
  try {
    const st = await fh.stat();
    if (!st.isFile()) return { problem: 'not-regular-file' };
    if (st.size > maxBytes) return { problem: 'too-large' };
    // read exactly what was stat'ed: a file that grows meanwhile cannot make this allocate more (a change is caught by the hash check at seal time)
    const buf = Buffer.allocUnsafe(st.size);
    let off = 0;
    while (off < st.size) {
      const { bytesRead } = await fh.read(buf, off, st.size - off, off);
      if (bytesRead === 0) break;
      off += bytesRead;
    }
    return { buf: off === st.size ? buf : buf.subarray(0, off), mode: st.mode & 0o777 };
  } finally {
    await fh.close();
  }
}

/**
 * @returns {Promise<{ files: object[], blocked: object[], findings: object[] }>}
 *   files: [{ path, abs, bytes, sha256, mode, group }] sorted by (group order, path bytes)
 */
export async function planSource({ srcDir, policy, onSecret = 'fail', maxFileBytes = DEFAULT_MAX_FILE_BYTES, excludeDirs = [], scanner = scanForSecrets }) {
  if (onSecret !== 'fail' && onSecret !== 'exclude') throw new CapsuleError('bad-options', 'onSecret must be "fail" or "exclude"');
  const allow = compileAll(policy.allow, 'policy.allow');
  const deny = compileAll(policy.deny ?? [], 'policy.deny');
  if (allow.length === 0) throw new CapsuleError('bad-options', 'policy.allow is empty: default deny leaves nothing to capsule');

  // srcDir itself may be a symlink to a directory (the owner chose it); entries INSIDE are never followed
  const root = await fsStat(srcDir).catch(() => null);
  if (!root || !root.isDirectory()) throw new CapsuleError('bad-options', 'srcDir must be an existing directory');
  // directories that must never enter the capsule (the output directory, when it lies inside the source): compared by REAL path
  const skipReal = new Set();
  for (const d of excludeDirs) {
    try {
      skipReal.add(await realpath(d));
    } catch {
      // does not exist yet: nothing to exclude
    }
  }
  const skipNames = new Set([...skipReal].map((p) => basename(p)));

  const blocked = [];
  let notAllowed = 0;
  const candidates = [];

  async function walk(absDir, relDirRaw) {
    const names = await readdir(absDir, { encoding: 'buffer' });
    for (const nameBuf of names) {
      let name;
      try {
        name = decoder.decode(nameBuf);
      } catch {
        blocked.push({ path: `${relDirRaw ? `${nfc(relDirRaw)}/` : ''}<${nameBuf.length}-byte name>`, reason: 'unsafe-path:invalid-utf8', action: 'excluded' });
        continue;
      }
      const relRaw = relDirRaw ? `${relDirRaw}/${name}` : name;
      const rel = nfc(relRaw);
      const abs = join(absDir, name);
      const st = await lstat(abs);
      if (st.isDirectory()) {
        const probe = `${rel}/${PROBE_SEG}`;
        if (skipNames.has(name) && skipReal.has(await realpath(abs).catch(() => ''))) blocked.push({ path: `${rel}/`, reason: 'capsule-output', action: 'excluded' });
        else if (anyMatch(BUILTIN_COMPILED, foldKey(probe))) blocked.push({ path: `${rel}/`, reason: 'deny:builtin', action: 'excluded' });
        else if (anyMatch(deny, probe)) blocked.push({ path: `${rel}/`, reason: 'deny:policy', action: 'excluded' });
        else await walk(abs, relRaw);
        continue;
      }
      const pp = pathProblem(rel, { requireNfc: false });
      if (pp) { blocked.push({ path: rel, reason: pp === 'reserved-name' ? 'reserved-name' : `unsafe-path:${pp}`, action: 'excluded' }); continue; }
      if (isBuiltinDenied(rel)) { blocked.push({ path: rel, reason: 'deny:builtin', action: 'excluded' }); continue; }
      if (anyMatch(deny, rel)) { blocked.push({ path: rel, reason: 'deny:policy', action: 'excluded' }); continue; }
      if (!anyMatch(allow, rel)) {
        notAllowed++;
        if (notAllowed <= MAX_BLOCKED_NOT_ALLOWED) blocked.push({ path: rel, reason: 'not-allowed', action: 'excluded' });
        continue;
      }
      if (st.isSymbolicLink()) { blocked.push({ path: rel, reason: 'symlink', action: 'excluded' }); continue; }
      if (!st.isFile()) { blocked.push({ path: rel, reason: 'not-regular-file', action: 'excluded' }); continue; }
      candidates.push({ path: rel, abs, size: st.size });
    }
  }
  await walk(srcDir, '');
  if (notAllowed > MAX_BLOCKED_NOT_ALLOWED) {
    blocked.push({ path: '*', reason: `not-allowed:+${notAllowed - MAX_BLOCKED_NOT_ALLOWED}-more`, action: 'excluded' });
  }

  // Colliding names can never be restored safely on every filesystem: refuse, never pick a winner.
  const clash = findFoldCollision(candidates.map((c) => c.path));
  if (clash) throw new CapsuleError('path-collision', `two source paths collide after Unicode/case folding (${clash.kind}): "${clash.a}" and "${clash.b}"`);

  const files = [];
  const findings = [];
  for (const c of candidates) {
    if (c.size > maxFileBytes) { blocked.push({ path: c.path, reason: 'too-large', action: 'excluded' }); continue; }
    const r = await readRegularFile(c.abs, maxFileBytes);
    if (r.problem) { blocked.push({ path: c.path, reason: r.problem.replace(/[^a-z0-9:_.+*-]/gi, '-').toLowerCase(), action: 'excluded' }); continue; }
    // a scanner that fails on one file (an exception of any kind) blocks THAT file — reported, never silently included, never aborting the capsule (CAP-4)
    let hits;
    try {
      hits = scanner(r.buf);
    } catch {
      blocked.push({ path: c.path, reason: 'unreadable:scan', action: 'excluded' });
      continue;
    }
    if (hits.length > 0) {
      for (const h of hits) findings.push({ path: c.path, rule: h.rule, line: h.line });
      if (onSecret === 'exclude') {
        for (const rule of new Set(hits.map((h) => h.rule))) blocked.push({ path: c.path, reason: `secret:${rule}`, action: 'excluded' });
      }
      continue;
    }
    files.push({ path: c.path, abs: c.abs, bytes: r.buf.length, sha256: sha256hex(r.buf), mode: r.mode, group: groupOf(c.path) });
  }

  blocked.sort((a, b) => cmpBytes(a.path, b.path) || cmpBytes(a.reason, b.reason));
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
  const names = [...byGroup.keys()].sort((a, b) => rank(a) - rank(b) || cmpBytes(a, b));
  return names.map((name) => {
    const list = byGroup.get(name).sort((a, b) => cmpBytes(a.path, b.path));
    let offset = 0;
    for (const f of list) { f.offset = offset; offset += f.bytes; }
    return { name, kind: name === 'core' ? 'core' : name === 'rest' ? 'rest' : 'project', files: list, bytes: offset };
  });
}
