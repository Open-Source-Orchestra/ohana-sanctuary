// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// Pure POSIX-style relative path helpers (no node:path). Every path the kit writes is a RELATIVE, forward-slash path
// inside the project; anything else is refused ("nothing is written outside the target dir").

/**
 * Check a relative path. Returns { ok, path, reason }. `path` is normalised (no "./", no "//", no trailing "/").
 * Refuses: non-strings, empty, NUL/control chars, backslashes, absolute paths, drive letters, "~", ".." that would leave the root.
 */
export function checkRel(p) {
  if (typeof p !== 'string') return { ok: false, reason: 'not-a-string' };
  if (p === '') return { ok: false, reason: 'empty' };
  if (p.length > 240) return { ok: false, reason: 'too-long' };
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(p)) return { ok: false, reason: 'control-char' };
  if (p.indexOf('\\') >= 0) return { ok: false, reason: 'backslash' };
  if (p[0] === '/') return { ok: false, reason: 'absolute' };
  if (/^[A-Za-z]:/.test(p)) return { ok: false, reason: 'drive-letter' };
  if (p[0] === '~') return { ok: false, reason: 'home' };
  const out = [];
  for (const seg of p.split('/')) {
    if (seg === '' || seg === '.') continue;
    if (seg === '..') {
      if (!out.length) return { ok: false, reason: 'escapes-root' };
      out.pop();
      continue;
    }
    if (seg.length > 120) return { ok: false, reason: 'segment-too-long' };
    out.push(seg);
  }
  return { ok: true, path: out.join('/') };
}

/** Normalised relative path, or null when unsafe. "." and "" normalise to "" only via checkRel('.') → '' (root). */
export function normalizeRel(p) {
  if (p === '.' || p === './') return '';
  const r = checkRel(p);
  return r.ok ? r.path : null;
}

export function isSafeRel(p) { return normalizeRel(p) !== null; }

export function join(...parts) {
  const segs = [];
  for (const p of parts) if (p !== '' && p != null) segs.push(String(p));
  const r = normalizeRel(segs.join('/'));
  if (r === null) throw new Error('unsafe path: ' + segs.join('/').slice(0, 80));
  return r;
}

export function dirname(p) { const i = p.lastIndexOf('/'); return i < 0 ? '' : p.slice(0, i); }
export function basename(p) { const i = p.lastIndexOf('/'); return i < 0 ? p : p.slice(i + 1); }
export function extname(p) { const b = basename(p); const i = b.lastIndexOf('.'); return i <= 0 ? '' : b.slice(i).toLowerCase(); }

/** Is `p` equal to, or inside, directory `dir` (both normalised relative paths; '' is the root)? */
export function isWithin(dir, p) {
  if (dir === '') return true;
  return p === dir || p.startsWith(dir + '/');
}

/** Relative path from directory `fromDir` to file `toPath` (both normalised, root = ''). */
export function relative(fromDir, toPath) {
  const a = fromDir === '' ? [] : fromDir.split('/');
  const b = toPath === '' ? [] : toPath.split('/');
  let i = 0;
  while (i < a.length && i < b.length - 1 && a[i] === b[i]) i++;
  const up = a.length - i;
  const rest = b.slice(i);
  return (up ? '../'.repeat(up) : '') + rest.join('/');
}

/** Resolve a (possibly relative) URL path `ref` against the directory of `fromFile` (all site-relative, no scheme). */
export function resolveFrom(fromFile, ref) {
  if (ref[0] === '/') return normalizeRel(ref.slice(1));
  const d = dirname(fromFile);
  return normalizeRel(d ? d + '/' + ref : ref);
}

// ── capsule paths ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
// The rule capsule-core's `pathProblem` applies when a capsule is made and when one is restored (POSIX-style, relative, NFC, no traversal, no control
// or bidi character, bounded). The kit applies the SAME rule to every name it maps into the Reserve's sandbox, so a hostile name is refused HERE, named, and
// never staged. test/capsule-path.test.mjs holds this port to capsule-core's own function on a hostile corpus (same verdict AND same reason).
const CAPSULE_UNSAFE = new RegExp('[\\u0000-\\u001f\\u007f-\\u009f\\u202a-\\u202e\\u2066-\\u2069]');   // C0/C1 controls, DEL, bidi overrides/isolates (display spoofing)
const LONE_SURROGATE = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/;
function utf8Length(s) { let n = 0; for (const ch of s) { const c = ch.codePointAt(0); n += c < 0x80 ? 1 : c < 0x800 ? 2 : c < 0x10000 ? 3 : 4; } return n; }
/** null when `p` is a safe capsule-relative path, else a short reason (capsule-core's `pathProblem`, same order, same words). */
export function capsulePathProblem(p) {
  if (typeof p !== 'string' || p.length === 0) return 'empty-path';
  if (LONE_SURROGATE.test(p)) return 'ill-formed-unicode';
  if (utf8Length(p) > 1024) return 'path-too-long';
  if (p !== p.normalize('NFC')) return 'not-nfc';
  if (p.startsWith('/')) return 'absolute-path';
  if (p.includes('\\')) return 'backslash';
  if (CAPSULE_UNSAFE.test(p)) return 'control-character';
  if (/^[A-Za-z]:/.test(p)) return 'drive-letter';
  for (const seg of p.split('/')) {
    if (seg === '') return 'empty-segment';
    if (seg === '.' || seg === '..') return 'dot-segment';
    if (utf8Length(seg) > 255) return 'segment-too-long';
  }
  if (p === 'restore-report.json') return 'reserved-name';
  return null;
}
