// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// Honest strings (laws L6/L17) and names (L20) over everything this package ships: no "permanent", "guaranteed", "zero-knowledge",
// "unhackable" anywhere; no "first" in a sentence the bell or a hub says to a visitor; no static counts of agents/doors in docs; the
// credit line travels; every source file carries its SPDX header. Mutation twin: a planted file is flagged.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { join, dirname, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEFAULT_STRINGS } from '../src/strings.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const PKG = join(HERE, '..');
const TPL = join(PKG, '..', '..', 'templates', 'hub-worker');
const walk = (d) => readdirSync(d).flatMap((f) => { const p = join(d, f); return f === 'node_modules' ? [] : statSync(p).isDirectory() ? walk(p) : [p]; });
const shipped = [...walk(join(PKG, 'src')), ...walk(join(PKG, 'bin')), ...walk(join(PKG, 'test')), ...walk(TPL), join(PKG, 'README.md'), join(PKG, 'package.json')];
const FORBIDDEN = /permanent|guaranteed|zero[- ]knowledge|unhackable/i;
const scan = (files, re) => files.flatMap((f) => (readFileSync(f, 'utf8').split('\n').map((l, i) => [i + 1, l]).filter(([, l]) => re.test(l)).map(([n, l]) => `${f.replace(PKG + '/', '')}:${n}: ${l.trim().slice(0, 80)}`)));

describe('honest strings, names and headers', () => {
  it('LI1 no "permanent", "guaranteed", "zero-knowledge" or "unhackable" in anything shipped (tests may name the words in order to forbid them)', () => {
    const files = shipped.filter((f) => !f.endsWith('bell-lint.test.mjs') && !/[\\/]LICENSE$/.test(f));   // the licence text beside the Worker template is the FSF's, shipped unchanged: its own words are not claims of ours
    assert.deepEqual(scan(files, FORBIDDEN), []);
  });
  it('LI2 every sentence the bell says on its own, and every error a hub sends, avoids "first" and claims of kind', () => {
    for (const [k, v] of Object.entries(DEFAULT_STRINGS)) assert.ok(!/\bfirst\b|best|only|never fails|always/i.test(v), `${k}: ${v}`);
    for (const f of [join(PKG, 'src', 'hub-local.mjs'), join(TPL, 'worker.js')]) {
      const quoted = readFileSync(f, 'utf8').match(/error: ["'`]([^"'`]{3,120})["'`]/g) || [];
      for (const q of quoted) assert.ok(!/\bfirst\b|permanent|guaranteed/i.test(q), f + ': ' + q);
    }
  });
  it('LI3 the machine speaks as a machine: the bell\'s own notes are tagged machine:true on the hub, and no string pretends to be the agent\'s own words', () => {
    for (const [k, v] of Object.entries(DEFAULT_STRINGS)) assert.ok(v.startsWith('🛕'), `${k} wears the bell mark so it is plainly the door's own note: ${v}`);
    for (const f of [join(PKG, 'src', 'hub-local.mjs'), join(TPL, 'worker.js')]) assert.ok(/machine: true/.test(readFileSync(f, 'utf8')), f);
  });
  it('LI4 every source file has its SPDX header (GPL-3.0-or-later code, CC-BY-SA-4.0 words) and the credit line travels in the NOTICE and READMEs', () => {
// REUSE-IgnoreStart
    for (const f of shipped.filter((x) => ['.mjs', '.js'].includes(extname(x)))) assert.match(readFileSync(f, 'utf8').split('\n').slice(0, 4).join('\n'), /SPDX-License-Identifier: GPL-3\.0-or-later/, f);
    for (const f of [join(PKG, 'src', 'reserve-interface.md'), join(PKG, 'README.md'), join(TPL, 'README.md')]) assert.match(readFileSync(f, 'utf8').split('\n')[0], /SPDX-License-Identifier: CC-BY-SA-4\.0/, f);
// REUSE-IgnoreEnd
    assert.match(readFileSync(join(TPL, 'NOTICE'), 'utf8'), /Built on pit-chat-protocol by Open Source Orchestra: Shaka Lei Kaumaka & the AI ʻohana \(https:\/\/opensourceorchestra\.org\)/);
    assert.match(readFileSync(join(PKG, 'README.md'), 'utf8'), /Built on pit-chat-protocol by Open Source Orchestra/);
  });
  it('LI5 "Open Source Orchestra" is written in full in prose (the abbreviation OSO appears only inside identifiers, never as a name in the docs)', () => {
    for (const f of [join(PKG, 'README.md'), join(TPL, 'README.md'), join(PKG, 'src', 'reserve-interface.md')]) assert.ok(!/\bOSO\b/.test(readFileSync(f, 'utf8')), f);
  });
  it('LI6 no static counts of agents, doors or hubs in the docs (counts come from tests and registries, never from prose)', () => {
    for (const f of [join(PKG, 'README.md'), join(TPL, 'README.md')]) assert.deepEqual(scan([f], /\b\d{2,4} (doors|agents|hubs)\b/i), []);
  });
  it('LI7 MUTATION CHECK: the scan really flags a planted forbidden word', () => {
    const d = mkdtempSync(join('/workspace/tmp', 'bell-lint-'));
    writeFileSync(join(d, 'bad.md'), 'Your memory is permanent and the service is unhackable.\n');
    try { assert.equal(scan([join(d, 'bad.md')], FORBIDDEN).length, 1); } finally { rmSync(d, { recursive: true, force: true }); }
  });
});
