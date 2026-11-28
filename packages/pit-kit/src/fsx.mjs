// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
//
// fsx — the small, careful filesystem layer of pit-kit.
//   * Plan: collect every write/copy/remove up front, then apply only what differs (idempotent by construction),
//     with --dry-run (no writes, diffs available) and --check (exit 1 if anything would change) semantics
//     as in spec/door-0.1.md §0.
//   * safe paths: nothing is ever written outside the target root; symlinks are never followed for writes.
//   * marker blocks: `<!-- ohana:<piece>:start v0.1 -->` … `<!-- ohana:<piece>:end -->` (or `# …` for dotfiles).
import { createHash, randomBytes } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { copyFile, lstat, mkdir, readFile, readdir, realpath, rename, rm, writeFile, chmod } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';

export class PathError extends Error {
  constructor(message, code = 'bad_path') { super(message); this.name = 'PathError'; this.code = code; }
}
export class MarkerError extends Error {
  constructor(message, code = 'bad_marker') { super(message); this.name = 'MarkerError'; this.code = code; }
}

export const sha256Hex = (data) => createHash('sha256').update(data).digest('hex');

/** Deterministic JSON: two-space indent, trailing newline, insertion order (callers build objects in a fixed order). */
export const stableJson = (value) => JSON.stringify(value, null, 2) + '\n';

/** Relative POSIX path that stays inside its root: no absolute paths, no `..`, no NUL, no backslashes, no empty segments. */
export function isSafeRel(rel) {
  if (typeof rel !== 'string' || rel === '' || rel.length > 400) return false;
  if (rel.startsWith('/') || rel.includes('\0') || rel.includes('\\')) return false;
  if (/^[a-zA-Z]:/.test(rel)) return false;
  const parts = rel.split('/');
  return parts.every((p) => p !== '' && p !== '.' && p !== '..');
}

/** Join a root and a safe relative path. Throws PathError on any escape attempt (lexical check; symlinks are checked at write time). */
export function safeJoin(root, rel) {
  if (!isSafeRel(rel)) throw new PathError(`refusing unsafe relative path: ${JSON.stringify(String(rel).slice(0, 80))}`);
  const base = resolve(root);
  const abs = resolve(base, rel);
  if (abs !== base && !abs.startsWith(base + sep)) throw new PathError('path escapes the target directory');
  return abs;
}

/** Refuse to write through symlinks: every existing component below the (real) root must be a plain directory/file. */
async function assertNoSymlinks(rootReal, abs) {
  const rel = abs.slice(rootReal.length + 1);
  let cur = rootReal;
  for (const part of rel.split(sep)) {
    cur = join(cur, part);
    let st;
    try { st = await lstat(cur); } catch (e) { if (e.code === 'ENOENT') return; throw e; }
    if (st.isSymbolicLink()) throw new PathError(`refusing to write through a symlink: ${rel}`, 'symlink');
  }
}

export class Plan {
  constructor(root) { this.root = resolve(root); this.items = new Map(); }

  _put(rel, item) {
    if (!isSafeRel(rel)) throw new PathError(`refusing unsafe relative path: ${JSON.stringify(String(rel).slice(0, 80))}`);
    const prev = this.items.get(rel);
    if (prev) {
      const same = prev.type === item.type && (item.type === 'remove' || (item.type === 'write' && Buffer.compare(prev.data, item.data) === 0) || (item.type === 'copy' && prev.src === item.src));
      if (!same) throw new Error(`plan conflict: two different operations for ${rel}`);
    }
    this.items.set(rel, item);
  }
  /** content: string | Buffer */
  write(rel, content, { mode = 0o644 } = {}) { this._put(rel, { type: 'write', data: Buffer.isBuffer(content) ? content : Buffer.from(String(content), 'utf8'), mode, text: !Buffer.isBuffer(content) }); return this; }
  /** like write(), but replaces an earlier planned write of the same file (a page copied from the template, then given its data blocks) */
  set(rel, content, { mode = 0o644 } = {}) {
    const prev = this.items.get(rel);
    if (prev && prev.type !== 'write') throw new Error(`plan conflict: ${rel} is already planned as ${prev.type}`);
    this.items.delete(rel);
    return this.write(rel, content, { mode });
  }
  /** copy a file from anywhere (the importer's own file) into the target */
  copy(rel, srcAbs, { mode = 0o644 } = {}) { this._put(rel, { type: 'copy', src: resolve(srcAbs), mode }); return this; }
  remove(rel) { this._put(rel, { type: 'remove' }); return this; }
  has(rel) { return this.items.has(rel); }
  paths() { return [...this.items.keys()].sort(); }
  /** What a read of `rel` would see once the plan is applied: Buffer (pending write/copy) · null (pending removal) · undefined (untouched by the plan) */
  async peek(rel) {
    const it = this.items.get(rel);
    if (!it) return undefined;
    if (it.type === 'remove') return null;
    return it.type === 'write' ? it.data : readFile(it.src);
  }
  /** text of `rel` as it will be after the plan (falls back to the disk; null when absent) */
  async readText(rel) {
    const p = await this.peek(rel);
    if (p === null) return null;
    if (p !== undefined) return p.toString('utf8');
    try { return await readFile(safeJoin(this.root, rel), 'utf8'); } catch (e) { if (e.code === 'ENOENT') return null; throw e; }
  }

  /**
   * Apply (or, with dryRun, only describe) the plan. Returns { changes, created, updated, unchanged, removed, pending }.
   * changes[i] = { path, action: 'created'|'updated'|'unchanged'|'removed'|'absent', binary, before?, after?, bytes }
   */
  async apply({ dryRun = false } = {}) {
    if (!dryRun) await mkdir(this.root, { recursive: true });
    let rootReal;
    try { rootReal = await realpath(this.root); } catch { rootReal = this.root; }
    const changes = [];
    for (const rel of this.paths()) {
      const it = this.items.get(rel);
      const abs = safeJoin(rootReal, rel);
      await assertNoSymlinks(rootReal, abs);
      let st = null;
      try { st = await lstat(abs); } catch (e) { if (e.code !== 'ENOENT') throw e; }
      if (st && !st.isFile()) throw new PathError(`${rel} exists and is not a regular file`, 'not_a_file');
      if (it.type === 'remove') {
        if (!st) { changes.push({ path: rel, action: 'absent', binary: false, bytes: 0 }); continue; }
        if (!dryRun) await rm(abs, { force: true });
        changes.push({ path: rel, action: 'removed', binary: true, bytes: st.size });
        continue;
      }
      if (it.type === 'copy') {
        const src = await hashFile(it.src);
        const same = st && st.size === src.bytes && (await hashFile(abs)).sha256 === src.sha256;
        if (same) { changes.push({ path: rel, action: 'unchanged', binary: true, bytes: src.bytes }); continue; }
        if (!dryRun) {
          await mkdir(dirname(abs), { recursive: true });
          const tmp = `${abs}.tmp-${process.pid}-${randomBytes(4).toString('hex')}`;
          try { await copyFile(it.src, tmp); await chmod(tmp, it.mode); await rename(tmp, abs); }
          catch (e) { await rm(tmp, { force: true }).catch(() => {}); throw e; }
        }
        changes.push({ path: rel, action: st ? 'updated' : 'created', binary: true, bytes: src.bytes });
        continue;
      }
      const cur = st ? await readFile(abs) : null;
      const next = it.data;
      if (cur !== null && Buffer.compare(cur, next) === 0) { changes.push({ path: rel, action: 'unchanged', binary: !it.text, bytes: next.length }); continue; }
      if (!dryRun) {
        await mkdir(dirname(abs), { recursive: true });
        const tmp = `${abs}.tmp-${process.pid}-${randomBytes(4).toString('hex')}`;
        try { await writeFile(tmp, next, { mode: it.mode }); await rename(tmp, abs); await chmod(abs, it.mode); }
        catch (e) { await rm(tmp, { force: true }).catch(() => {}); throw e; }
      }
      changes.push({ path: rel, action: cur === null ? 'created' : 'updated', binary: !it.text, before: it.text && cur ? cur.toString('utf8') : undefined, after: it.text ? next.toString('utf8') : undefined, bytes: next.length });
    }
    const pick = (a) => changes.filter((c) => c.action === a).map((c) => c.path);
    return { dryRun, changes, created: pick('created'), updated: pick('updated'), unchanged: pick('unchanged'), removed: pick('removed'), pending: changes.some((c) => ['created', 'updated', 'removed'].includes(c.action)) };
  }
}

/** sha256 + size of a file, streamed (media can be large) */
export async function hashFile(abs) {
  const h = createHash('sha256'); let bytes = 0;
  await new Promise((res, rej) => { const s = createReadStream(abs); s.on('data', (d) => { h.update(d); bytes += d.length; }); s.on('error', rej); s.on('end', res); });
  return { sha256: h.digest('hex'), bytes };
}

/** Tiny unified diff (3 lines of context) for --dry-run output. Falls back to a one-line note for very large inputs. */
export function unifiedDiff(path, before, after) {
  const a = (before ?? '').split('\n'); const b = (after ?? '').split('\n');
  if (before !== null && before !== undefined && a[a.length - 1] === '') a.pop();
  if (after !== null && after !== undefined && b[b.length - 1] === '') b.pop();
  const head = `--- ${before == null ? '/dev/null' : 'a/' + path}\n+++ ${after == null ? '/dev/null' : 'b/' + path}\n`;
  if (a.length * b.length > 4_000_000) return `${head}@@ files differ (${a.length} lines → ${b.length} lines) @@\n`;
  // LCS table (small files only)
  const n = a.length, m = b.length;
  const t = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) t[i][j] = a[i] === b[j] ? t[i + 1][j + 1] + 1 : Math.max(t[i + 1][j], t[i][j + 1]);
  const ops = []; let i = 0, j = 0;
  while (i < n && j < m) { if (a[i] === b[j]) { ops.push([' ', a[i]]); i++; j++; } else if (t[i + 1][j] >= t[i][j + 1]) { ops.push(['-', a[i++]]); } else { ops.push(['+', b[j++]]); } }
  while (i < n) ops.push(['-', a[i++]]); while (j < m) ops.push(['+', b[j++]]);
  const out = []; const C = 3; const changed = ops.map((o, k) => (o[0] !== ' ' ? k : -1)).filter((k) => k >= 0);
  if (!changed.length) return '';
  let k = 0;
  while (k < changed.length) {
    let lo = Math.max(0, changed[k] - C), hi = Math.min(ops.length - 1, changed[k] + C);
    let k2 = k + 1; while (k2 < changed.length && changed[k2] - C <= hi + 1) { hi = Math.min(ops.length - 1, changed[k2] + C); k2++; }
    const slice = ops.slice(lo, hi + 1);
    let la = 1, lb = 1; for (let x = 0; x < lo; x++) { if (ops[x][0] !== '+') la++; if (ops[x][0] !== '-') lb++; }
    const ca = slice.filter((o) => o[0] !== '+').length, cb = slice.filter((o) => o[0] !== '-').length;
    out.push(`@@ -${la},${ca} +${lb},${cb} @@`); for (const [s, line] of slice) out.push(s + line);
    k = k2;
  }
  return head + out.join('\n') + '\n';
}

// ── marker blocks ────────────────────────────────────────────────────────────────────────────────────────────
export const MARKER_VERSION = 'v0.1';
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
export function markerPair(name, style = 'html', version = MARKER_VERSION) {
  if (!/^[a-z0-9][a-z0-9-]{0,40}$/.test(name)) throw new MarkerError(`bad marker name: ${name}`);
  if (style === 'hash') return [`# ohana:${name}:start ${version}`, `# ohana:${name}:end`];
  if (style === 'css') return [`/* ohana:${name}:start ${version} */`, `/* ohana:${name}:end */`];
  return [`<!-- ohana:${name}:start ${version} -->`, `<!-- ohana:${name}:end -->`];
}
const startRe = (name, style) => {
  const [s] = markerPair(name, style, 'V');
  return new RegExp(esc(s).replace('V', 'v[0-9][0-9.]*'), 'g');
};
/** How many start/end markers does `text` carry? */
export function countMarkers(text, name, style = 'html') {
  const [, e] = markerPair(name, style);
  return { starts: (text.match(startRe(name, style)) || []).length, ends: text.split(e).length - 1 };
}
/**
 * Replace the inner content of the (single) marker block `name`. Returns { text, found }.
 * Zero blocks ⇒ found:false (caller decides to insert). More than one, or an unbalanced pair ⇒ MarkerError (fail closed).
 */
export function replaceMarkerBlock(text, name, inner, style = 'html') {
  const [, e] = markerPair(name, style);
  const { starts, ends } = countMarkers(text, name, style);
  if (starts === 0 && ends === 0) return { text, found: false };
  if (starts !== 1 || ends !== 1) throw new MarkerError(`marker block "${name}" is unbalanced or duplicated (${starts} start, ${ends} end) — refusing to touch the file`);
  const m = startRe(name, style).exec(text);
  const s0 = m.index; const s1 = s0 + m[0].length; const e0 = text.indexOf(e, s1);
  if (e0 < 0) throw new MarkerError(`marker block "${name}" has no end marker`);
  const [sCur] = markerPair(name, style);
  const body = inner === '' ? '' : `\n${inner.replace(/\n+$/, '')}\n`;
  return { text: text.slice(0, s0) + sCur + body + text.slice(e0), found: true };
}
/** Build a full block (start + inner + end). */
export function markerBlock(name, inner, style = 'html') {
  const [s, e] = markerPair(name, style);
  return `${s}\n${inner.replace(/\n+$/, '')}\n${e}`;
}
/** Read the inner text of a block (null when absent). */
export function readMarkerBlock(text, name, style = 'html') {
  const [, e] = markerPair(name, style);
  const { starts, ends } = countMarkers(text, name, style);
  if (!starts && !ends) return null;
  if (starts !== 1 || ends !== 1) throw new MarkerError(`marker block "${name}" is unbalanced or duplicated`);
  const m = startRe(name, style).exec(text); const s1 = m.index + m[0].length; return text.slice(s1, text.indexOf(e, s1)).replace(/^\n/, '').replace(/\n$/, '');
}

/** Walk a directory tree (files only), returning sorted POSIX-relative paths. Dot-directories and `skip` names are not entered. */
export async function walk(root, { skipDirs = ['node_modules', '.git'], includeDot = false } = {}) {
  const out = [];
  const rec = async (dir, prefix) => {
    let ents; try { ents = await readdir(dir, { withFileTypes: true }); } catch (e) { if (e.code === 'ENOENT') return; throw e; }
    ents.sort((x, y) => (x.name < y.name ? -1 : x.name > y.name ? 1 : 0));
    for (const e of ents) {
      const rel = prefix ? `${prefix}/${e.name}` : e.name;
      if (e.isSymbolicLink()) continue;
      if (e.isDirectory()) { if (skipDirs.includes(e.name) || (!includeDot && e.name.startsWith('.'))) continue; await rec(join(dir, e.name), rel); }
      else if (e.isFile()) { if (!includeDot && e.name.startsWith('.')) continue; out.push(rel); }
    }
  };
  await rec(resolve(root), '');
  return out;
}

/** Hash of a whole tree (path + content), used by the idempotency tests. */
export async function treeHash(root, opts = {}) {
  const h = createHash('sha256');
  for (const rel of await walk(root, { includeDot: true, ...opts })) { h.update(rel + '\0'); h.update(await readFile(join(root, rel))); h.update('\0'); }
  return h.digest('hex');
}
