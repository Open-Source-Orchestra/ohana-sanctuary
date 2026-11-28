// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
//
// The glob dialect of `policy.allow` / `policy.deny` (spec §7, §13):
//   · patterns match the NFC, POSIX, capsule-relative path of a FILE, case-sensitively
//   · segments are split on "/"; the segment `**` matches zero or more whole segments, except a
//     TRAILING `**` which matches one or more (so `core/**` means "everything inside core/")
//   · inside any other segment `*` matches any run of characters (including none) except "/", and `?` matches one
//     code point; there is no special treatment of dot-files (`*` matches `.env`)
//   · NOT supported (a pattern using them is refused, never guessed): `[ ] { } \ !`, control characters,
//     a leading "/", a trailing "/", empty segments, "." / ".." segments, `**` mixed with other characters.
// No regular expressions are built from patterns, so hostile patterns cannot cause catastrophic backtracking.
import { CapsuleError } from './errors.mjs';

const DOUBLE = Symbol('**');

export function compileGlob(pattern) {
  const bad = (why) => new CapsuleError('bad-glob', `unsupported glob pattern (${why})`);
  if (typeof pattern !== 'string' || pattern.length === 0) throw bad('empty');
  if (pattern.length > 512) throw bad('too long');
  if (!pattern.isWellFormed()) throw bad('ill-formed unicode');
  if (/[\\[\]{}!\u0000-\u001f\u007f]/.test(pattern)) throw bad('character not supported: \\ [ ] { } ! or control');
  if (pattern.startsWith('/')) throw bad('leading "/"');
  if (pattern.endsWith('/')) throw bad('trailing "/" — use "dir/**"');
  const segs = pattern.split('/').map((s) => {
    if (s === '') throw bad('empty segment');
    if (s === '.' || s === '..') throw bad('"." or ".." segment');
    if (s.includes('**') && s !== '**') throw bad('"**" must be a whole segment');
    return s === '**' ? DOUBLE : s;
  });
  return { source: pattern, segs: segs.map((s) => (s === DOUBLE ? s : Array.from(s))), literal: segs.map((s) => (s === DOUBLE ? null : (s.includes('*') || s.includes('?') ? null : s))) };
}

function segMatch(gcp, literal, s) {
  if (literal !== null) return literal === s;
  const S = Array.from(s);
  let gi = 0;
  let si = 0;
  let star = -1;
  let mark = 0;
  while (si < S.length) {
    if (gi < gcp.length && gcp[gi] !== '*' && (gcp[gi] === '?' || gcp[gi] === S[si])) { gi++; si++; }
    else if (gi < gcp.length && gcp[gi] === '*') { star = gi++; mark = si; }
    else if (star !== -1) { gi = star + 1; si = ++mark; }
    else return false;
  }
  while (gi < gcp.length && gcp[gi] === '*') gi++;
  return gi === gcp.length;
}

/** Does compiled glob `g` match file path `path` (NFC, "/" separated)? */
export function globMatches(g, path) {
  const ps = path.split('/');
  const gs = g.segs;
  const memo = new Map();
  const rec = (gi, pi) => {
    const key = gi * 100003 + pi;
    if (memo.has(key)) return memo.get(key);
    let r;
    if (gi === gs.length) r = pi === ps.length;
    else if (gs[gi] === DOUBLE) {
      if (gi === gs.length - 1) r = ps.length - pi >= 1;
      else {
        r = false;
        for (let k = pi; k <= ps.length && !r; k++) r = rec(gi + 1, k);
      }
    } else if (pi >= ps.length) r = false;
    else r = segMatch(gs[gi], g.literal[gi], ps[pi]) && rec(gi + 1, pi + 1);
    memo.set(key, r);
    return r;
  };
  return rec(0, 0);
}

export function compileAll(patterns, what) {
  if (!Array.isArray(patterns)) throw new CapsuleError('bad-glob', `${what} must be an array of glob strings`);
  return patterns.map((p) => compileGlob(p));
}

/** True if any compiled glob matches. */
export function anyMatch(globs, path) {
  for (const g of globs) if (globMatches(g, path)) return true;
  return false;
}

/** Convenience for callers/tests: match a raw pattern string. */
export function matchGlob(pattern, path) {
  return globMatches(compileGlob(pattern), path);
}
