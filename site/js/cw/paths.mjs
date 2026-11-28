// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
//
// capsule-web · capsule paths (spec §13.3): POSIX-style, relative, NFC, no traversal. Used at create time (to refuse)
// and at restore time (to reject a hostile manifest) — the same function decides both.
import { utf8, cmpU8, isWellFormed } from './bytes.mjs';

export const RESTORE_REPORT_NAME = 'restore-report.json';
const MAX_PATH_BYTES = 1024;
const MAX_SEGMENT_BYTES = 255;
// C0/C1 controls, DEL, bidi overrides/isolates U+202A–U+202E and U+2066–U+2069 (display spoofing)
const UNSAFE_CHARS = /[\u0000-\u001f\u007f-\u009f‪-‮⁦-⁩]/u;

export const nfc = (s) => s.normalize('NFC');
const byteLength = (s) => utf8(s).length;

/** Byte-order (UTF-8) comparison, the order used for `files` and `groups` (spec §13.2). */
export function cmpBytes(a, b) {
  return cmpU8(utf8(a), utf8(b));
}

/** Sort strings by UTF-8 byte order (encodes each key once). */
export function sortByBytes(items, keyOf = (x) => x) {
  return items.map((it) => ({ it, k: utf8(keyOf(it)) })).sort((a, b) => cmpU8(a.k, b.k)).map((x) => x.it);
}

/** Case-insensitive collision key (spec §13.3: fold(p) = NFC(lowercase(p))). */
export function foldKey(p) {
  return p.toLowerCase().normalize('NFC');
}

/**
 * @returns {string|null} null when `p` is a safe capsule-relative path, else a short reason string.
 * `requireNfc`: manifest paths MUST already be NFC (create normalizes before calling this).
 */
export function pathProblem(p, { requireNfc = true } = {}) {
  if (typeof p !== 'string' || p.length === 0) return 'empty-path';
  if (!isWellFormed(p)) return 'ill-formed-unicode';
  if (byteLength(p) > MAX_PATH_BYTES) return 'path-too-long';
  if (requireNfc && p !== nfc(p)) return 'not-nfc';
  if (p.startsWith('/')) return 'absolute-path';
  if (p.includes('\\')) return 'backslash';
  if (UNSAFE_CHARS.test(p)) return 'control-character';
  if (/^[A-Za-z]:/.test(p)) return 'drive-letter';
  const segs = p.split('/');
  for (const s of segs) {
    if (s === '') return 'empty-segment';
    if (s === '.' || s === '..') return 'dot-segment';
    if (byteLength(s) > MAX_SEGMENT_BYTES) return 'segment-too-long';
  }
  if (p === RESTORE_REPORT_NAME) return 'reserved-name';
  return null;
}

/** Group a (valid) path belongs to (spec §7.2). */
export function groupOf(p) {
  if (p.startsWith('core/')) return 'core';
  if (p.startsWith('project-packs/')) {
    const parts = p.split('/');
    if (parts.length >= 3 && parts[1]) return `project:${parts[1]}`;
  }
  return 'rest';
}

/** All proper directory prefixes of a path: 'a/b/c' → ['a', 'a/b'] */
export function dirPrefixes(p) {
  const parts = p.split('/');
  const out = [];
  for (let i = 1; i < parts.length; i++) out.push(parts.slice(0, i).join('/'));
  return out;
}

/**
 * Earliest case-folding / Unicode collision among a set of (valid, NFC) file paths, or null.
 * Detects: two files whose names fold to the same string, two DIRECTORIES that fold together
 * (they would merge on a case-insensitive filesystem), and a file whose name folds to a directory's.
 */
export function findFoldCollision(paths) {
  const files = new Map();
  const dirs = new Map();
  for (const p of paths) {
    const fk = foldKey(p);
    if (files.has(fk)) return { a: files.get(fk), b: p, kind: 'file' };
    files.set(fk, p);
    for (const d of dirPrefixes(p)) {
      const dk = foldKey(d);
      const prev = dirs.get(dk);
      if (prev !== undefined && prev !== d) return { a: prev, b: d, kind: 'directory' };
      dirs.set(dk, d);
    }
  }
  for (const [fk, p] of files) if (dirs.has(fk)) return { a: p, b: dirs.get(fk), kind: 'file-vs-directory' };
  return null;
}
