// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
//
// capsule-web · errors. One error type for everything this package refuses to do. `class` is a stable,
// documented machine-readable string (spec §13.8). Messages NEVER contain passphrases, keys, plaintext or
// secret previews: only paths, rule ids, counts and line numbers.

export class CapsuleError extends Error {
  /**
   * @param {string} errClass stable error class, e.g. 'wrong-key', 'chunk-hash-mismatch'
   * @param {string} message  human text, never secret material
   * @param {object} [extra]  extra safe fields (e.g. { findings })
   */
  constructor(errClass, message, extra) {
    super(message);
    this.name = 'CapsuleError';
    this.class = errClass;
    if (extra && typeof extra === 'object') {
      for (const [k, v] of Object.entries(extra)) {
        if (k !== 'class' && k !== 'message' && k !== 'name' && k !== 'stack') this[k] = v;
      }
    }
  }
}

export function fail(errClass, message, extra) {
  throw new CapsuleError(errClass, message, extra);
}

/** A failure record that is safe to put in reports and logs. */
export function toFailure(err, extra = {}) {
  if (err instanceof CapsuleError) return { class: err.class, message: err.message, ...extra };
  // Unknown exception: expose only a code/name, never err.message (it may echo user data).
  const code = err && (err.code || err.name) ? String(err.code || err.name) : 'unknown';
  return { class: 'internal-error', message: `unexpected failure (${code})`, ...extra };
}
