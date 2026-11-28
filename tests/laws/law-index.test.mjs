// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// THE LAW TABLE IS KEPT: every row of docs/LAWS.md names a test (`laws/<name>`), the file tests/laws/<name>.test.mjs exists, and its test titles carry the law's id (`L7 ·` / `(L7)`),
// so the id of every law appears in the report of `npm test` — and a law added to the table without a test (or a test renamed away from its row) fails here, loudly, by name.
// The judge is a pure function (`lawIndexProblems`) so a MUTATION fixture can hand it a broken table.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { REPO } from '../lib/env.mjs';

/** The rows of the law table: [{ id: 'L7', name: 'machines-say', line }] — one per `| L<n> | … | \`laws/<name>\` |` line. */
export function lawRows(markdown) {
  const out = [];
  markdown.split('\n').forEach((line, i) => {
    const m = /^\|\s*(L\d+)\s*\|.*`laws\/([a-z0-9-]+)`[^|`]*\|\s*$/.exec(line);
    if (m) out.push({ id: m[1], name: m[2], line: i + 1 });
  });
  return out;
}

/** → [problem string] for a table + the files that exist + a reader. */
export function lawIndexProblems(rows, files, read) {
  const problems = [];
  const seenIds = new Set(); const seenNames = new Set();
  for (const r of rows) {
    if (seenIds.has(r.id)) problems.push(`${r.id} appears twice in the table`);
    if (seenNames.has(r.name)) problems.push(`${r.name} is the test of two rows`);
    seenIds.add(r.id); seenNames.add(r.name);
    const file = `${r.name}.test.mjs`;
    if (!files.includes(file)) { problems.push(`${r.id}: tests/laws/${file} does not exist`); continue; }
    const text = read(file);
    if (!new RegExp(`\\b${r.id}\\b`).test(text.replace(/^\s*\/\/.*$/gm, ''))) problems.push(`${r.id}: tests/laws/${file} never says ${r.id} in a test title or a string`);
    if (!/\b(?:it|test|describe)\(/.test(text)) problems.push(`${r.id}: tests/laws/${file} holds no test`);
  }
  const ids = rows.map((r) => Number(r.id.slice(1)));
  for (let n = 1; n <= Math.max(0, ...ids); n++) if (!ids.includes(n)) problems.push(`L${n} is missing from the table (the ids run 1..${Math.max(...ids)} without a gap)`);
  for (const f of files) if (f.endsWith('.test.mjs') && f !== 'law-index.test.mjs' && !seenNames.has(f.replace(/\.test\.mjs$/, ''))) problems.push(`tests/laws/${f} is a test of no row of docs/LAWS.md`);
  return problems;
}

describe('laws/index (every row of docs/LAWS.md has its test)', () => {
  const table = readFileSync(join(REPO, 'docs', 'LAWS.md'), 'utf8');
  const dir = join(REPO, 'tests', 'laws');
  const files = readdirSync(dir).filter((f) => f.endsWith('.test.mjs'));
  const rows = lawRows(table);

  it('the table has its rows, in order, without a gap', () => {
    assert.ok(rows.length >= 24, 'the law table was read: ' + rows.length);
    assert.deepEqual(rows.map((r) => r.id), rows.map((_, i) => 'L' + (i + 1)));
  });

  it('every row has its file, the file says its id, and no test file belongs to no row', () => {
    assert.deepEqual(lawIndexProblems(rows, files, (f) => readFileSync(join(dir, f), 'utf8')), []);
  });

  it('MUTATION (the judge): a row without a file, a file without a row, a file that never says its id, a gap and a duplicate are each reported', () => {
    const good = [{ id: 'L1', name: 'a', line: 1 }, { id: 'L2', name: 'b', line: 2 }];
    const read = (f) => (f === 'a.test.mjs' ? "it('L1 · x', () => {})" : "describe('laws/b (L2)', () => { it('x', () => {}) })");
    assert.deepEqual(lawIndexProblems(good, ['a.test.mjs', 'b.test.mjs'], read), []);
    assert.match(lawIndexProblems(good, ['a.test.mjs'], read).join('|'), /L2: tests\/laws\/b\.test\.mjs does not exist/);
    assert.match(lawIndexProblems(good, ['a.test.mjs', 'b.test.mjs', 'c.test.mjs'], read).join('|'), /c\.test\.mjs is a test of no row/);
    assert.match(lawIndexProblems(good, ['a.test.mjs', 'b.test.mjs'], (f) => (f === 'a.test.mjs' ? "it('x', () => {})" : read(f))).join('|'), /L1: .* never says L1/);
    assert.match(lawIndexProblems([good[0], { id: 'L3', name: 'c', line: 3 }], ['a.test.mjs', 'c.test.mjs'], () => "it('L1 L3', () => {})").join('|'), /L2 is missing/);
    assert.match(lawIndexProblems([good[0], { ...good[0], name: 'z' }], ['a.test.mjs', 'z.test.mjs'], () => "it('L1', () => {})").join('|'), /L1 appears twice/);
    assert.deepEqual(lawRows('| L9 | **x** | y | z | `laws/nine` |\n| not a row |').map((r) => r.id), ['L9']);
  });
});
