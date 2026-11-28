// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// The only module of the Door Kit that touches the disk. Reads a project snapshot, writes planned files — never outside the
// project directory (relative paths are re-validated, symlinked path components are refused, writes are atomic).
import { readFileSync, readdirSync, lstatSync, writeFileSync, mkdirSync, renameSync, existsSync, realpathSync, unlinkSync, statSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkRel, normalizeRel } from '../kit/path.mjs';
import { FRAMES_RELEASES } from '../kit/frames-data.mjs';
import { sha256Hex } from '../kit/bytes.mjs';
import { refuse } from './args.mjs';

const PKG = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const TEXT_EXT = /\.(?:html?|json|jsonc|md|txt|ya?ml|js|mjs|css|svg|xml|vtt|srt|toml)$/i;
const TEXT_NAMES = new Set(['.gitignore', 'NOTICE', 'LICENSE', 'llms.txt', 'NOTICE-ohana-sanctuary']);
const SKIP_DIRS = new Set(['.git', 'node_modules', 'sanctuary', '.cache']);
export const MAX_FILE = 1_500_000;
const MAX_FILES = 6000;

export function packageDir() { return PKG; }

/** Snapshot of a project: { files: Map<path, text>, allPaths: Set<path>, skipped: [] }. Never follows symlinks; never reads sanctuary/. */
export function loadProject(root) {
  const files = new Map();
  const allPaths = new Set();
  const skipped = [];
  let n = 0;
  const walk = (dir, rel) => {
    let names;
    try { names = readdirSync(dir).sort(); } catch (e) { return; }
    for (const name of names) {
      const p = rel ? rel + '/' + name : name;
      const abs = join(dir, name);
      let st;
      try { st = lstatSync(abs); } catch (e) { continue; }
      if (st.isSymbolicLink()) { skipped.push(p + ' (symlink)'); continue; }
      if (st.isDirectory()) {
        if (SKIP_DIRS.has(name) || (name.startsWith('.') && name !== '.well-known')) continue;
        walk(abs, p);
        continue;
      }
      if (!st.isFile() || ++n > MAX_FILES) continue;
      allPaths.add(p);
      if (!(TEXT_EXT.test(name) || TEXT_NAMES.has(name))) continue;
      if (st.size > MAX_FILE) { skipped.push(p + ' (too large)'); continue; }
      try { files.set(p, readFileSync(abs, 'utf8')); } catch (e) { skipped.push(p + ' (unreadable)'); }
    }
  };
  walk(root, '');
  return { files, allPaths, skipped };
}

/**
 * The vendored frames shipped inside this package: Map<relPath, text> + the version. The copy is checked against the hashes PINNED IN THE KIT
 * (frames-data.mjs) before it is handed to anything that would write it into a project: a damaged or altered install fails closed (exit 3) — finding DOOR-2.
 * `dir` is for tests (a copy of the folder).
 */
export function loadVendoredAssets({ dir } = {}) {
  const root = dir || join(PKG, 'vendor', 'frames');
  const assets = new Map();
  const walk = (d, rel) => {
    for (const name of readdirSync(d).sort()) {
      const abs = join(d, name); const p = rel ? rel + '/' + name : name;
      if (statSync(abs).isDirectory()) walk(abs, p); else assets.set(p, readFileSync(abs, 'utf8'));
    }
  };
  if (!existsSync(root)) return { assets, version: null };
  walk(root, '');
  const pinned = FRAMES_RELEASES[0];
  const problems = [];
  for (const [f, h] of Object.entries(pinned.files)) { if (!assets.has(f)) problems.push(f + ' is missing'); else if (sha256Hex(assets.get(f)) !== h) problems.push(f + ' differs from the pinned hash'); }
  for (const f of assets.keys()) if (!(f in pinned.files)) problems.push(f + ' is not part of the pinned release');
  if (problems.length) throw refuse('refused: the frame vendored inside this kit does not match the hashes pinned in the kit itself (' + problems.slice(0, 4).join('; ') + ') — a damaged or altered install; reinstall the kit. Nothing was written.');
  return { assets, version: pinned.version };
}

/** Read a pack folder into Map<relPath, text> (text only; symlinks, binaries and oversized files are listed in `skipped`). */
export function loadPackDir(dir) {
  const files = new Map(); const skipped = [];
  let total = 0;
  const walk = (d, rel) => {
    for (const name of readdirSync(d).sort()) {
      const abs = join(d, name); const p = rel ? rel + '/' + name : name;
      const st = lstatSync(abs);
      if (st.isSymbolicLink()) { skipped.push(p + ' (symlink)'); continue; }
      if (st.isDirectory()) { if (name === '.git' || name === 'node_modules') { skipped.push(p + '/ (not copied)'); continue; } walk(abs, p); continue; }
      if (!st.isFile()) continue;
      if (st.size > 1_000_000 || total + st.size > 5_000_000) { skipped.push(p + ' (too large)'); continue; }
      const buf = readFileSync(abs);
      if (buf.includes(0)) { skipped.push(p + ' (binary)'); continue; }
      total += st.size;
      files.set(p, buf.toString('utf8'));
    }
  };
  walk(dir, '');
  return { files, skipped };
}

/** Resolve a project-relative path to an absolute one that is provably inside `root`. Throws a law refusal otherwise. */
export function safeAbs(root, rel) {
  const c = checkRel(rel);
  if (!c.ok || c.path === '') throw refuse('refused: "' + String(rel).slice(0, 60) + '" is not a path inside the project (' + (c.reason || 'root') + ')');
  const rootReal = realpathSync(root);
  const abs = resolve(rootReal, c.path);
  if (abs !== rootReal && !abs.startsWith(rootReal + sep)) throw refuse('refused: "' + c.path + '" would leave the project directory');
  // no symlinked component on the way down
  let cur = rootReal;
  for (const seg of c.path.split('/')) {
    cur = join(cur, seg);
    let st = null;
    try { st = lstatSync(cur); } catch (e) { break; }
    if (st.isSymbolicLink()) throw refuse('refused: "' + c.path + '" passes through a symbolic link');
  }
  return abs;
}

/**
 * A PRIVATE place of the project (sanctuary/, its keys and staging folders, bell/, an agent's pack folder …): every component from the project root
 * down is lstat'd and must be a REAL directory — never a symbolic link (finding DOOR-1: git keeps symlinks, so a checkout from a stranger can ship
 * `sanctuary -> assets`, and the owner's private keys would be written into a folder that is served and not git-ignored; a symlinked `staging` makes
 * a recursive remove run outside the project). → the absolute path of the directory, or null when it does not exist (and `create` is false).
 * With `create: true` missing components are made (0700 for the last one) and every component is checked again after it exists.
 * Refuses with exit 3. NOTE (threat model, spec door-0.1 §8): this stops a link that is already in the checkout. A hostile process that swaps a
 * component for a link between this check and the use by name is a different attacker (a co-resident writer) and is not claimed to be stopped here.
 */
export function privateDir(root, rel, { create = false } = {}) {
  const c = checkRel(rel);
  if (!c.ok || c.path === '') throw refuse('refused: "' + String(rel).slice(0, 60) + '" is not a path inside the project (' + (c.reason || 'root') + ')');
  const rootReal = realpathSync(root);
  const segs = c.path.split('/');
  let cur = rootReal;
  for (let i = 0; i < segs.length; i++) {
    cur = join(cur, segs[i]);
    const shown = segs.slice(0, i + 1).join('/');
    let st = null;
    try { st = lstatSync(cur); } catch (e) { if (e.code !== 'ENOENT') throw e; }
    if (st === null) {
      if (!create) return null;
      mkdirSync(cur, { mode: i === segs.length - 1 ? 0o700 : 0o755 });
      st = lstatSync(cur);
    }
    if (st.isSymbolicLink()) throw refuse('refused: "' + shown + '" is a symbolic link — private state never goes through a link (a checkout can ship one that points at a published folder). Remove the link; nothing was read or written.');
    if (!st.isDirectory()) throw refuse('refused: "' + shown + '" is not a folder — nothing was read or written.');
  }
  return cur;
}

/** A private FILE (a key): not a symbolic link, and no symbolic link on the way. → its absolute path, or null when it does not exist. Refuses with exit 3. */
export function privateFile(root, rel) {
  const c = checkRel(rel);
  if (!c.ok || c.path === '') throw refuse('refused: "' + String(rel).slice(0, 60) + '" is not a path inside the project (' + (c.reason || 'root') + ')');
  const parent = c.path.includes('/') ? c.path.slice(0, c.path.lastIndexOf('/')) : null;
  const base = parent === null ? realpathSync(root) : privateDir(root, parent);
  if (base === null) return null;
  const abs = join(base, c.path.slice(c.path.lastIndexOf('/') + 1));
  let st = null;
  try { st = lstatSync(abs); } catch (e) { if (e.code !== 'ENOENT') throw e; }
  if (st === null) return null;
  if (st.isSymbolicLink()) throw refuse('refused: "' + c.path + '" is a symbolic link — a key is a plain file that only you can read. Nothing was read or written.');
  if (!st.isFile()) throw refuse('refused: "' + c.path + '" is not a plain file — nothing was read or written.');
  return abs;
}

/**
 * Every private place the CLI is about to use, checked as real folders / plain files: the Reserve's tree (keys, staging, sandboxes, registry, receipts,
 * the configured copies), the bell's folder, every agent's pack folder and the runtime key files. Absent places are fine (they are made later, by the
 * Reserve, inside a folder that has just been checked). Refuses with exit 3 at the first link.
 */
export function assertPrivateLayout(root, cfg, { packs = true } = {}) {
  const S = normalizeRel(cfg.sanctuary.dir) || 'sanctuary';
  const bellDir = (normalizeRel(cfg.chat.bell) || 'bell/bell.config.json').split('/').slice(0, -1).join('/') || 'bell';
  const dirs = [S, S + '/keys', S + '/staging', S + '/sandboxes', S + '/reserve', S + '/reserve/receipts', S + '/reserve/locks', S + '/reserve/log', S + '/reserve/staging', bellDir, bellDir + '/.cursors'];
  for (const st of cfg.sanctuary.storage || []) { const r = normalizeRel(st.root); if (r) dirs.push(r); }
  if (packs) for (const a of cfg.agents || []) { const r = normalizeRel(a.pack); if (r) dirs.push(r); }
  for (const d of dirs) privateDir(root, d);
  // the key folder holds plain files only; every sandbox folder (agent, generation) is a real folder
  const keys = privateDir(root, S + '/keys');
  if (keys) for (const f of readdirSync(keys)) { const st = lstatSync(join(keys, f)); if (st.isSymbolicLink() || !st.isFile()) throw refuse('refused: "' + S + '/keys/' + f + '" is not a plain file — nothing was read or written.'); }
  const sb = privateDir(root, S + '/sandboxes');
  const noLink = (abs, shown) => { const st = lstatSync(abs); if (st.isSymbolicLink()) throw refuse('refused: "' + shown + '" is a symbolic link — private state never goes through a link. Nothing was read or written.'); return st; };
  if (sb) {
    for (const slug of readdirSync(sb)) {
      const agentDir = join(sb, slug);
      if (!noLink(agentDir, S + '/sandboxes/' + slug).isDirectory()) continue;
      for (const g of readdirSync(agentDir)) noLink(join(agentDir, g), S + '/sandboxes/' + slug + '/' + g);
    }
  }
  for (const rt of cfg.sanctuary.runtimes || []) if (rt.key_file) privateFile(root, normalizeRel(rt.key_file));
}

/** Write planned files atomically. `plan` = [{ path, content }]. Returns the list of written paths. */
export function writeFiles(root, plan) {
  const written = [];
  for (const { path, content } of plan) {
    const abs = safeAbs(root, path);
    mkdirSync(dirname(abs), { recursive: true });
    const tmp = join(dirname(abs), '.' + path.split('/').pop() + '.ohana-tmp-' + process.pid);
    let mode = 0o644;
    try { mode = statSync(abs).mode & 0o777; } catch (e) { /* new file */ }
    try {
      writeFileSync(tmp, content, { mode });
      renameSync(tmp, abs);
    } catch (e) { try { unlinkSync(tmp); } catch (e2) { /* nothing to clean */ } throw e; }
    written.push(path);
  }
  return written;
}
