// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// The secret-lookalike scanner (default-deny, fail-closed). The RULES are capsule-core's own: src/kit/scan-core.mjs is GENERATED from packages/capsule-core/src/scan.mjs
// by tools/port-scanner.mjs (the same approach as capsule-web's browser scanner), so a finding means the same thing in the Door Kit and in a capsule and a fix can never be
// in one and missing in the other. This file keeps only what is the kit's own: the walkers over a configuration value / a Map of files, the "a key pasted into a free-text
// field" lookalikes, and the typed-where-an-address-belongs check. The contract is the shared corpus spec/vectors/secrets.json (test/secrets.test.mjs runs it, decodes its
// byte encodings, and runs a differential against capsule-core itself).
// A finding carries the RULE ID and the LINE only — never the matched text (laws L2/L3: no scan previews of secrets).
// PURE: no node:, no fs, no process, no Buffer.
import { scanText, RULE_IDS, EXTRA_RULE_IDS as CORE_EXTRA_RULE_IDS } from './scan-core.mjs';

export { scanText, RULE_IDS } from './scan-core.mjs';
/** Rules beyond the conformance minimum: capsule-core's extras plus the kit's own field-name rule (scanValues). */
export const EXTRA_RULE_IDS = Object.freeze([...CORE_EXTRA_RULE_IDS, 'secret-field-name']);

const SECRET_FIELD = /secret|passw(?:or)?d|passphrase|mnemonic|private[_-]?key|privkey|api[_-]?key|seed[_-]?phrase|access[_-]?key|token/i;
// a value that is clearly a file path or a plain URL (a pointer, not the secret itself)
const PATHLIKE = /^(?:[\w.\-]+\/)+[\w.\-]*$|^\.?[\w-]+\.[A-Za-z0-9]{1,5}$/;
const PLACEHOLDERISH = /^(?:<[^>]*>|\$\{[^}]*\}|\{\{[^}]*\}\}|x{4,}|\*{4,}|changeme|change-me|your[-_ ].*|example|redacted|null|none|true|false)$/i;

/**
 * Scan every string value of a JSON-ish value, and flag a FIELD NAME that says secret/token/password/… holding a real-looking value.
 * → [{ path, rule }] (JSON pointers). Values themselves are never returned.
 */
export function scanValues(value, opts = {}) {
  const out = [];
  const cap = opts.maxFindings || 50;
  function walk(v, path, key) {
    if (out.length >= cap) return;
    if (typeof v === 'string') {
      if (key && SECRET_FIELD.test(key) && v.length >= 8 && !PLACEHOLDERISH.test(v) && !PATHLIKE.test(v) && !/^https?:\/\/\S+$/.test(v)) out.push({ path, rule: 'secret-field-name' });
      for (const f of scanText(v)) out.push({ path, rule: f.rule });
    } else if (Array.isArray(v)) {
      v.forEach((x, i) => walk(x, path + '/' + i, key));
    } else if (v && typeof v === 'object') {
      for (const k of Object.keys(v)) walk(v[k], path + '/' + k.replace(/~/g, '~0').replace(/\//g, '~1'), k);
    }
  }
  walk(value, '', '');
  return out.slice(0, cap);
}

/** Scan a Map<path, string> of text files. → [{ path, rule, line }] */
export function scanFiles(files, opts = {}) {
  const out = [];
  const cap = opts.maxFindings || 100;
  for (const [path, content] of files) {
    if (typeof content !== 'string') continue;
    for (const f of scanText(content)) { if (out.length < cap) out.push({ path, rule: f.rule, line: f.line }); }
  }
  return out;
}

/**
 * Looks like a private key or a seed phrase pasted into a FREE-TEXT field ("Name of your door") — SITE-8. The labelled-secret scanner cannot see these (its hex rule
 * needs a key label, its mnemonic rule a "seed" label). Whole value: a bare 64-hex (with or without 0x) or exactly 12/15/18/21/24 lowercase words of 3–8 letters;
 * embedded: any token that is `0x` + 64 hex, or a bare 64-hex token. Prose with punctuation, capitals or short words is not touched. Never returns the text.
 */
export function looksLikeSecretText(s) {
  if (typeof s !== 'string') return false;
  const t = s.trim();
  if (/^(?:0x)?[0-9a-fA-F]{64}$/.test(t)) return true;
  const words = t.split(/\s+/);
  if ([12, 15, 18, 21, 24].includes(words.length) && words.every((w) => /^[a-z]{3,8}$/.test(w))) return true;
  return /(?:^|[^0-9A-Za-z])(?:0x)?[0-9a-fA-F]{64}(?![0-9A-Za-z])/.test(t);
}

/** Looks like a private key / seed typed where a PUBLIC wallet address belongs? (wizard + CLI kind messages). */
export function looksLikePrivateKeyOrSeed(s) {
  if (typeof s !== 'string') return false;
  const t = s.trim();
  if (/^(?:0x)?[0-9a-fA-F]{64}$/.test(t)) return true;
  const words = t.split(/\s+/);
  if (words.length >= 12 && words.every((w) => /^[a-z]{3,8}$/.test(w))) return true;
  return false;
}
