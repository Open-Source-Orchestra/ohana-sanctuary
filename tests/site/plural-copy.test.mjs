// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// INTEGRATION-ISSUES I-16 — three small page defects the recordings showed, kept from coming back. A SOURCE check (the wizard and the simulator are browser scripts; their rendered words are
// proved in the browser suites, under the shared lock): a count that is shown to a visitor goes through a singular/plural choice, and the simulator's visitor chat shows its newest line.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { REPO } from '../lib/env.mjs';

const read = (rel) => readFileSync(join(REPO, rel), 'utf8');

/** Lines of `src` where a template literal counts something and hard-codes the plural noun right after the number: `${n} payment entries`, `${xs.length} files look`. → [{ line, text }] */
export function hardPlurals(src, nouns = ['payment entries', 'files', 'entries', 'agents', 'copies', 'chunks', 'receipts']) {
  const out = [];
  const re = new RegExp('\\$\\{[^}]*\\}\\s+(?:' + nouns.join('|') + ')\\b');
  src.split('\n').forEach((text, i) => { if (re.test(text)) out.push({ line: i + 1, text: text.trim().slice(0, 140) }); });
  return out;
}

describe('site · plural copy (I-16)', () => {
  it('the judge can fail: a hard-coded plural after a count is flagged, a choice is not', () => {
    assert.equal(hardPlurals('say(`its ${n} payment entries in x`)').length, 1);
    assert.equal(hardPlurals('`${xs.length} files look like they hold a credential`').length, 1);
    assert.equal(hardPlurals("`${plural(n, 'payment entry', 'payment entries')} written`").length, 0);
    assert.equal(hardPlurals("`${n} file${n === 1 ? '' : 's'}`").length, 0);
  });

  it('the wizard says "1 payment entry" and "3 payment entries": every such count goes through plural()', () => {
    const src = read('site/js/wizard.js');
    assert.match(src, /const plural = \(n, one, many\)/);
    assert.deepEqual(hardPlurals(src, ['payment entries']), []);
    assert.equal((src.match(/plural\(r\.gift\.accepts \?\? 0, 'payment entry', 'payment entries'\)/g) || []).length, 2, 'both messages (a demo owner, a real one) use it');
  });

  it('the simulator says "1 file looks like it holds a credential" and "2 files look like they hold a credential"', () => {
    const src = read('site/js/simulator.js');
    assert.match(src, /'1 file looks like it holds a credential:'/);
    assert.match(src, /files look like they hold a credential:/);
    assert.doesNotMatch(src, /file\$\{[^}]*\? '' : 's'\} look like/, 'the old sentence (a verb that does not agree with one file) is gone');
  });

  it('the simulator\'s visitor chat shows its newest line: the log is rebuilt on every message, so it is scrolled to the end after it is built', () => {
    const src = read('site/js/simulator.js');
    const step5 = src.slice(src.indexOf('function step5()'));
    assert.match(step5.slice(0, 2500), /requestAnimationFrame \|\| queueMicrotask\)\(\(\) => \{ log\.scrollTop = log\.scrollHeight; \}\)/);
  });
});
