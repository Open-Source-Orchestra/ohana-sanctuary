// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// Assembles spec/vectors/secrets.json cases into text at test time (the corpus never stores a secret whole).
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
export const VECTORS_DIR = join(here, '../../../../spec/vectors');

export function assemble(parts) {
  return parts.map((p) => (typeof p === 'string' ? p : p.repeat.repeat(p.times))).join('');
}
/** Encode an assembled corpus text the way the case says (default UTF-8); see spec/vectors/secrets.json "about". */
export function encodeCase(text, encoding) {
  switch (encoding) {
    case undefined: case 'utf8': return Buffer.from(text, 'utf8');
    case 'utf16le': return Buffer.from(text, 'utf16le');
    case 'utf16be': { const b = Buffer.from(text, 'utf16le'); b.swap16(); return b; }
    case 'utf16le-bom': return Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text, 'utf16le')]);
    case 'latin1': return Buffer.from(text, 'latin1');
    default: throw new Error(`unknown corpus encoding ${encoding}`);
  }
}
export function loadSecretsCorpus() {
  const corpus = JSON.parse(readFileSync(join(VECTORS_DIR, 'secrets.json'), 'utf8'));
  return corpus.cases.map((c) => { const text = assemble(c.parts); return { ...c, text, bytes: encodeCase(text, c.encoding) }; });
}

/** Substrings that identify the secret inside an assembled positive case (for leak assertions). */
export function secretNeedles(text) {
  const needles = new Set();
  for (const m of text.matchAll(/[A-Za-z0-9_\-+/.=:@]{12,}/g)) needles.add(m[0]);
  return [...needles];
}
