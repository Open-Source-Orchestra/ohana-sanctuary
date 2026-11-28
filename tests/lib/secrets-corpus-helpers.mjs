// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// Helpers of the L3 law test (laws/credentials-excluded): the shared secret corpus (spec/vectors/secrets.json) assembled from its fragments at TEST TIME, and the four scanners of the kit behind one shape —
// capsule-core (Node reference) · door-kit scanText · the Python scanner (ohcap/scanner.py, through `python3 -I`) · the browser one (site/js/capsule-web.mjs, imported in Node). Not a test file.
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { REPO } from './env.mjs';

export const CORPUS_PATH = join(REPO, 'spec', 'vectors', 'secrets.json');
export const loadCorpus = () => JSON.parse(readFileSync(CORPUS_PATH, 'utf8'));
/** the text of a case: its parts concatenated (a part is a string or { repeat, times }) */
export const textOf = (c) => c.parts.map((p) => (typeof p === 'string' ? p : p.repeat.repeat(p.times))).join('');
/** the BYTES of a case, encoded as the case says (README §2) */
export function bytesOf(c) {
  const t = textOf(c);
  switch (c.encoding) {
    case 'utf16le': return Buffer.from(t, 'utf16le');
    case 'utf16le-bom': return Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(t, 'utf16le')]);
    case 'utf16be': { const b = Buffer.from(t, 'utf16le'); b.swap16(); return b; }
    case 'latin1': return Buffer.from(t, 'latin1');
    default: return Buffer.from(t, 'utf8');
  }
}
/** the rules a conforming scanner MUST implement (a required case names one of them); `required:false` cases are optional extras */
export const isRequired = (c) => c.required !== false;

const href = (rel) => pathToFileURL(join(REPO, rel)).href;

/**
 * What the TEXT-ONLY door-kit scanner is handed for a case: the way the command line reads a file — the bytes decoded as UTF-8 (a BOM dropped by the decoder; invalid bytes become U+FFFD).
 * For a case whose bytes are Latin-1 that is NOT the case's text (the Latin-1 rendering would hand the kit characters a real file read never produces), so the bytes are decoded as the CLI decodes them.
 * UTF-16 cases stay as their text: a text-only scanner has no bytes to decode (the corpus's `encoding` is about bytes) — that disagreement is the documented one.
 */
const kitText = (c) => (c.encoding === 'latin1' ? bytesOf(c).toString('utf8') : textOf(c));

/**
 * The four scanners, each as { name, scan(cases) → Promise<[{ rule, line }[]]> } in the order of the cases.
 * `kit` is text-only (a JavaScript string has no bytes: the corpus's `encoding` is about bytes), so it is handed the decoded text of the case.
 */
export async function loadScanners() {
  const core = await import(href('packages/capsule-core/src/index.mjs'));
  const kit = await import(href('packages/door-kit/src/kit/secrets.mjs'));
  const web = await import(href('site/js/capsule-web.mjs'));
  const pyScan = (cases) => {
    const input = JSON.stringify(cases.map((c) => bytesOf(c).toString('base64')));
    const code = ['import sys, json, base64', `sys.path.insert(0, ${JSON.stringify(join(REPO, 'packages', 'capsule-py'))})`, 'from ohcap.scanner import scan_for_secrets', 'data = json.load(sys.stdin)',
      "print(json.dumps([[{'rule': f['rule'], 'line': f.get('line')} for f in scan_for_secrets(base64.b64decode(d))] for d in data]))"].join('\n');
    const r = spawnSync('python3', ['-I', '-B', '-c', code], { input, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    if (r.status !== 0) throw new Error('the Python scanner could not be driven: ' + String(r.stderr).slice(0, 300));
    return JSON.parse(r.stdout);
  };
  const pick = (f) => ({ rule: f.rule, line: f.line });
  return [
    { name: 'capsule-core', src: 'packages/capsule-core/src/scan.mjs', scan: async (cases) => cases.map((c) => core.scanForSecrets(bytesOf(c)).map(pick)) },
    { name: 'door-kit', src: 'packages/door-kit/src/kit/secrets.mjs', scan: async (cases) => cases.map((c) => kit.scanText(kitText(c)).map(pick)) },
    { name: 'python', src: 'packages/capsule-py/ohcap/scanner.py', scan: async (cases) => pyScan(cases) },
    { name: 'browser', src: 'site/js/cw/scan.mjs', scan: async (cases) => cases.map((c) => web.scanForSecrets(new Uint8Array(bytesOf(c))).map(pick)) },
  ];
}

/**
 * THE JUDGE of one case (pure). → '' when the scanner behaves as the corpus says, else one sentence.
 * positive: a finding with the named rule (on the named line, when the case gives one) · benign: no finding at all.
 */
export function judgeCase(c, findings) {
  if (c.expect === 'positive') {
    const hit = findings.find((f) => f.rule === c.rule && (c.line === undefined || f.line === c.line));
    if (hit) return '';
    return findings.some((f) => f.rule === c.rule) ? `found ${c.rule} on the wrong line (wanted ${c.line}, got ${findings.filter((f) => f.rule === c.rule).map((f) => f.line).join(',')})` : `MISSED ${c.rule}` + (findings.length ? ` (it found ${[...new Set(findings.map((f) => f.rule))].join(',')} instead)` : '');
  }
  return findings.length ? `FALSE POSITIVE (${[...new Set(findings.map((f) => f.rule))].join(',')})` : '';
}
