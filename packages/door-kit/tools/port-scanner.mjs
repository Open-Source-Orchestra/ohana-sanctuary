#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// DEV TOOL: the Door Kit's secret scanner IS capsule-core's rule code.
//
// A hand-written port repeats every hole its original has and misses every fix the original gets (PAʻA found the same false negatives in three copies of the scanner;
// the integration run found the old "a bare 64-hex is a key" rule blocking every rest). So `src/kit/scan-core.mjs` is GENERATED from `packages/capsule-core/src/scan.mjs`
// by the transform below, and `--check` (run by test/secrets.test.mjs) goes red the moment capsule-core's scanner moves on. This is the approach of lane G's capsule-web
// port (tools/lib/cw-scan-port.mjs). Only two things change, and both are about the platform, not the rules:
//   1. the byte DECODER is dropped — the pure kit reads TEXT (the CLI reads pack files as text and says so about binary ones; the Reserve's capsule-core re-scans the bytes,
//      decoded as spec §9 says, at the real boundary);
//   2. the entry point is `scanText(string)` — no `path`, no bytes.
// Every anchor must be found exactly once: if capsule-core's file changes shape the tool FAILS and says which anchor moved, instead of porting a guess.
//
//   node tools/port-scanner.mjs            write src/kit/scan-core.mjs
//   node tools/port-scanner.mjs --check    write nothing; exit 1 when the file on disk is not what capsule-core's current scanner generates
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const PKG = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const SOURCE = resolve(PKG, '..', 'capsule-core', 'src', 'scan.mjs');
export const TARGET = join(PKG, 'src', 'kit', 'scan-core.mjs');

const sha256 = (s) => createHash('sha256').update(s).digest('hex');

const LEAD = '// SPDX-License-Identifier: GPL-3.0-or-later\n// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana\n';

/**
 * The places of capsule-core's scan.mjs this transform stands on (each must be there exactly once; test/secrets.test.mjs removes and doubles every one of them). Two shapes of the file
 * are known: `v1` — one decoder (`decodeForScan`) and one `scanForSecrets` that reads it; `v2` — the READINGS of a file (`readingsForScan`: the union of the byte reading, the Latin-1 reading and
 * the two UTF-16 readings) and an internal `scanTextInto(text, found)` that the exported function loops over. The pure kit reads text, so it takes the rule code and the single reading of a string.
 */
export const ANCHORS = Object.freeze({
  v1: Object.freeze({
    lead: LEAD,
    importLine: "import { asBuffer } from './bytes.mjs';\n",
    decBanner: '// ───────────────────────── decoding ─────────────────────────',
    linesBanner: '// ───────────────────────── lines',
    entry: ['/**', ' * Scan text or bytes for secrets.', ' * @returns {{rule:string,line:number,path?:string}[]} sorted by line then rule; NEVER contains the matched text.', ' */', 'export function scanForSecrets(input, { path } = {}) {', '  const text = decodeForScan(input);'].join('\n'),
    record: 'if (!found.has(k)) found.set(k, path === undefined ? { rule, line } : { rule, line, path });',
  }),
  v2: Object.freeze({
    lead: LEAD,
    importBuffer: "import { isAscii } from 'node:buffer';\n",
    importLine: "import { asBuffer } from './bytes.mjs';\n",
    decBanner: '// ───────────────────────── decoding',
    linesBanner: '// ───────────────────────── lines',
    inner: 'function scanTextInto(text, found) {',
    tail: '/**\n * Scan text or bytes for secrets: the union of the findings of every reading of the input',
  }),
});

/** Which shape is this scan.mjs? */
export const shapeOf = (core) => (core.includes('function scanTextInto(') ? 'v2' : 'v1');

/** capsule-core's scan.mjs (text) → the pure, text-only module (text). Throws, naming the anchor, when the source changed shape. */
export function portScanner(core) {
  const once = (text, find, what) => {
    const i = text.indexOf(find);
    if (i < 0 || text.indexOf(find, i + 1) >= 0) throw new Error(`port-scanner: the anchor "${what}" is not in capsule-core's scan.mjs exactly once — the scanner changed shape; adapt tools/port-scanner.mjs`);
    return i;
  };
  const cut = (text, find, what) => { const i = once(text, find, what); return text.slice(0, i) + text.slice(i + find.length); };
  if (!core.startsWith(LEAD)) throw new Error('port-scanner: capsule-core\'s scan.mjs no longer starts with its two licence lines — adapt tools/port-scanner.mjs');
  // the file's own two licence lines are replaced by the header below (and the empty comment line that followed them: the header ends with one)
  let out = core.slice(LEAD.length).replace(/^\/\/\n/, '');
  const shape = shapeOf(core);
  const A = ANCHORS[shape];

  // decoding: from its banner to the next banner (the only users of Buffer / TextDecoder / isAscii)
  const dropDecoding = (text, note) => {
    const decStart = once(text, A.decBanner, 'the decoding banner');
    once(text, A.linesBanner, 'the lines banner');
    const decEnd = text.indexOf(A.linesBanner, decStart);
    if (decEnd < decStart) throw new Error('port-scanner: the "lines" banner moved before the "decoding" banner — adapt tools/port-scanner.mjs');
    return text.slice(0, decStart) + note + text.slice(decEnd);
  };

  if (shape === 'v1') {
    out = cut(out, A.importLine, 'the asBuffer import');
    out = dropDecoding(out, NO_DECODER_V1);
    const iEntry = once(out, A.entry, 'the scanForSecrets opening');
    out = out.slice(0, iEntry) + ENTRY_V1 + out.slice(iEntry + A.entry.length);
    const iRec = once(out, A.record, 'the finding record');
    out = out.slice(0, iRec) + 'if (!found.has(k)) found.set(k, { rule, line });' + out.slice(iRec + A.record.length);
  } else {
    out = cut(out, A.importBuffer, 'the isAscii import');
    out = cut(out, A.importLine, 'the asBuffer import');
    out = dropDecoding(out, NO_DECODER_V2);
    once(out, A.inner, 'the per-reading scan (scanTextInto)');
    const iTail = once(out, A.tail, 'the scanForSecrets doc comment');
    out = out.slice(0, iTail) + ENTRY_V2;
  }

  // nothing of the platform may be left behind (the kit is pure: no Buffer, no TextDecoder, no byte helpers)
  for (const bad of ['asBuffer', 'isAscii', 'Buffer', 'TextDecoder', 'decodeForScan', 'readingsForScan', 'sniffUtf16', 'afterBom', 'utf16Text', 'process.', 'node:']) {
    if (out.includes(bad)) throw new Error(`port-scanner: "${bad}" is still in the ported scanner — capsule-core's scan.mjs uses the platform somewhere new; adapt tools/port-scanner.mjs`);
  }
  return headerFor(core) + out;
}

const headerFor = (core) => `// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
//
// GENERATED by tools/port-scanner.mjs from packages/capsule-core/src/scan.mjs (sha256 ${sha256(core)}) — DO NOT EDIT.
// The Door Kit's secret scanner is capsule-core's rule code, so a fix in one can never be missing in the other (a hand port repeats every hole of its original). What differs is only the
// platform: the byte decoder is gone (this module reads TEXT) and the entry point is \`scanText(string)\`. Below this banner is capsule-core's file, unchanged except for those two parts.
// PURE: no node:, no fs, no process, no Buffer, no clock.
//
`;

const NO_DECODER_V1 = `// ───────────────────────── decoding ─────────────────────────
// (not in the pure kit: this module reads TEXT. capsule-core's own reader of bytes is the normative one — UTF-16 by its mark or its NUL pattern, valid UTF-8, else Latin-1 —
// and the Reserve re-scans every file's bytes with it at the real boundary; the kit's own callers read files as text and report the binary ones they skipped.)

`;

const NO_DECODER_V2 = `// ───────────────────────── decoding: the READINGS of a file (spec §9) ─────────────────────────
// (not in the pure kit: this module reads TEXT — one reading, the way capsule-core reads a string, with a leading U+FEFF dropped. The other readings of BYTES (UTF-8 and Latin-1,
// UTF-16 both ways) are the byte reader's: the Reserve re-scans every file's bytes with all of them at the real boundary; the kit's own callers read files as text and report the binary ones they skipped.)

`;

const ENTRY_V1 = [
  '/**',
  ' * Scan TEXT for secrets (anything that is not a string is the empty text).',
  ' * @returns {{rule:string,line:number}[]} sorted by line then rule; NEVER contains the matched text.',
  ' */',
  'export function scanText(input) {',
  "  const text = typeof input === 'string' ? input : '';",
].join('\n');

const ENTRY_V2 = `/**
 * Scan TEXT for secrets (anything that is not a string is the empty text). A string is its own and only reading, and a leading U+FEFF is not text — exactly how capsule-core reads a string.
 * @returns {{rule:string,line:number}[]} sorted by line then rule; NEVER contains the matched text.
 */
export function scanText(input) {
  const text = typeof input === 'string' ? (input.charCodeAt(0) === 0xfeff ? input.slice(1) : input) : '';
  const found = new Map();
  scanTextInto(text, found);
  return [...found.values()].sort((a, b) => a.line - b.line || (a.rule < b.rule ? -1 : a.rule > b.rule ? 1 : 0));
}
`;

function main() {
  const check = process.argv.includes('--check');
  if (!existsSync(SOURCE)) { console.error('port-scanner: ' + SOURCE + ' is not here (packages/capsule-core is a sibling package of this one)'); return 2; }
  const generated = portScanner(readFileSync(SOURCE, 'utf8'));
  const onDisk = existsSync(TARGET) ? readFileSync(TARGET, 'utf8') : null;
  if (check) {
    if (onDisk === generated) { console.log('scan-core.mjs is what capsule-core\'s scanner generates (' + generated.length + ' bytes)'); return 0; }
    console.error('scan-core.mjs is ' + (onDisk === null ? 'missing' : 'out of date') + ' — capsule-core\'s scanner moved on: run `node tools/port-scanner.mjs` and commit the result');
    return 1;
  }
  if (onDisk === generated) { console.log('scan-core.mjs is already up to date'); return 0; }
  writeFileSync(TARGET, generated);
  console.log('wrote src/kit/scan-core.mjs (' + generated.length + ' bytes) from capsule-core\'s scan.mjs');
  return 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = main();
