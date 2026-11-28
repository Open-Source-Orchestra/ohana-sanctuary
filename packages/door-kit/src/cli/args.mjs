// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// Argument parsing and CLI hygiene. Law L2: keys come from the owner, by FILE or FD — never argv. A flag that would put a secret
// into the process list is refused (exit 3) before anything else happens, and the value is never echoed.
import { scanText, looksLikePrivateKeyOrSeed } from '../kit/secrets.mjs';

export class CliError extends Error {
  constructor(code, message) { super(message); this.exitCode = code; }
}
export const usage = (m) => new CliError(2, m);
export const refuse = (m) => new CliError(3, m);

const SECRETISH = /(?:^|-)(?:key|keys|passphrase|password|passwd|secret|token|mnemonic|seed|privkey|private-key|api-key|apikey|auth)(?:-|$)/i;
const SAFE_SUFFIX = /-(?:file|fd|path|stdin|env|dir)$/i;

/** → null when argv is clean, else { flag, why }. Never returns a value. */
export function argvHygiene(argv) {
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const m = /^--?([A-Za-z][A-Za-z0-9-]*)(?:=(.*))?$/.exec(a);
    if (m) {
      const name = m[1];
      if (SECRETISH.test(name) && !SAFE_SUFFIX.test(name)) return { flag: '--' + name.replace(/^-+/, ''), why: 'flag' };
      if (m[2] !== undefined && (scanText(m[2]).length || looksLikePrivateKeyOrSeed(m[2]))) return { flag: '--' + name, why: 'value' };
    } else if (a.length > 6 && (scanText(a).length || looksLikePrivateKeyOrSeed(a))) return { flag: '(argument ' + (i + 1) + ')', why: 'value' };
  }
  // a value that looks like a key in a "--flag value" pair
  for (let i = 1; i < argv.length; i++) if (/^--/.test(argv[i - 1]) && !/^-/.test(argv[i]) && (scanText(argv[i]).length || looksLikePrivateKeyOrSeed(argv[i]))) return { flag: argv[i - 1], why: 'value' };
  return null;
}

/**
 * spec: { bool: [names], string: [names], alias: { '-y': 'yes' } }
 * → { flags: {name: value}, positional: [] }  (unknown flags → usage error)
 */
export function parseFlags(argv, spec) {
  const flags = {};
  const positional = [];
  const bool = new Set(spec.bool || []);
  const str = new Set(spec.string || []);
  const alias = spec.alias || {};
  for (let i = 0; i < argv.length; i++) {
    let a = argv[i];
    if (a === '--') { positional.push(...argv.slice(i + 1)); break; }
    if (!/^-/.test(a) || a === '-') { positional.push(a); continue; }
    let val;
    const eq = a.indexOf('=');
    if (a.startsWith('--') && eq > 0) { val = a.slice(eq + 1); a = a.slice(0, eq); }
    const name = alias[a] || a.replace(/^--?/, '');
    if (bool.has(name)) {
      if (val !== undefined) { if (val === 'true') flags[name] = true; else if (val === 'false') flags[name] = false; else throw usage('--' + name + ' does not take a value'); } else flags[name] = true;
    } else if (str.has(name)) {
      if (val === undefined) {
        if (i + 1 >= argv.length) throw usage('--' + name + ' needs a value');
        val = argv[++i];
      }
      flags[name] = val;
    } else throw usage('unknown option ' + a + ' (try: ohana --help)');
  }
  return { flags, positional };
}
