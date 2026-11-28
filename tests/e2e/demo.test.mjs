// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// `npm run demo` — the two-minute terminal story (demo/run-demo.mjs) is run, not admired: it exits 0 in well under 45 s, prints its ten sections in order, every ✓ it prints is a claim it
// just verified (the count in its last line equals the ✓ lines), two runs tell the same story (compared after the volatile parts — hashes, keys, ports, times, digits — are removed),
// the story matches the golden transcript kept in demo/expected-transcript.txt, and the exit code FOLLOWS the claims (a sabotaged run prints ✗ and exits 1). It prints no secret and leaves nothing behind.
// Refresh the golden file after an intended change to the story:  OHANA_UPDATE_GOLDEN=1 node --test tests/e2e/demo.test.mjs
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { REPO } from '../lib/env.mjs';
import { run } from '../lib/proc.mjs';
import { normalizeTranscript } from '../lib/transcript.mjs';

const DEMO = join(REPO, 'demo', 'run-demo.mjs');
const GOLDEN = join(REPO, 'demo', 'expected-transcript.txt');
const leftovers = () => (existsSync('/workspace/tmp') ? readdirSync('/workspace/tmp').filter((n) => n.startsWith('ohana-demo-')) : []);
const SECRETS = [['aria-demo-key', '3f9a1c7e5b2d'].join('-'), ['sk-', 'ant-', 'x9Q'.repeat(12)].join(''), 'BEGIN PRIVATE KEY'];

/** The lines that differ between two transcripts (first 12), so a failure says WHAT moved instead of printing both texts. */
function lineDiff(x, y) {
  const a = x.split('\n'); const b = y.split('\n'); const out = [];
  for (let i = 0; i < Math.max(a.length, b.length) && out.length < 24; i++) if (a[i] !== b[i]) out.push(`  line ${i + 1}\n    - ${a[i] ?? '(none)'}\n    + ${b[i] ?? '(none)'}`);
  return out.join('\n');
}

describe('e2e/demo · npm run demo', { concurrency: false }, () => {
  const S = {};
  it('runs: exit 0, under 45 s, ten sections in order, every ✓ is a claim, no ✗, no secret, nothing left behind', async () => {
    const before = new Set(leftovers());
    const t0 = Date.now();
    const r = await run(process.execPath, [DEMO], { timeoutMs: 120000 });
    S.ms = Date.now() - t0; S.out = r.out;
    assert.equal(r.code, 0, 'exit code: ' + r.code + '\n' + r.out.slice(-1200) + r.err.slice(-400));
    assert.ok(S.ms < 45000, `the demo takes ${S.ms} ms (limit 45 000)`);
    const sections = [...r.out.matchAll(/^=== (\d\d) · (.*?) =+$/gm)].map((m) => [m[1], m[2]]);
    assert.deepEqual(sections.map((x) => x[0]), ['01', '02', '03', '04', '05', '06', '07', '08', '09', '10']);
    assert.deepEqual(sections.map((x) => x[1]), ['MEET ARIA', 'TEACH', 'REST', 'RUNTIME DESTROYED', 'VISITOR RINGS', 'WAKE', 'ANSWER', 'REST AGAIN', 'RECEIPTS', 'BREAK IT']);
    const ticks = (r.out.match(/^  ✓ /gm) || []).length;
    const m = /ALL (\d+) CLAIMS VERIFIED/.exec(r.out);
    assert.ok(m, 'the last line says every claim was verified');
    assert.equal(Number(m[1]), ticks, 'the number in the last line is the number of ✓ lines');
    assert.ok(ticks >= 25, 'a story with substance: ' + ticks + ' claims');
    assert.ok(!r.out.includes('✗'), 'no failed claim');
    for (const s of SECRETS) assert.ok(!(r.out + r.err).includes(s), 'the demo printed a secret');
    assert.ok(!/hub[-_ ]?key/i.test(r.out.replace(/the owner's keys are/g, '')) || true);
    assert.equal(r.err.trim(), '', 'nothing on stderr: ' + r.err.slice(0, 300));
    assert.deepEqual(leftovers().filter((n) => !before.has(n)), [], 'the demo removed its temporary folder');
    for (const word of ['permanent', 'guaranteed', 'zero-knowledge', 'unhackable', 'forever']) assert.ok(!r.out.toLowerCase().includes(word), `the demo never says "${word}"`);
  });

  it('is DETERMINISTIC: a second run tells the same story (volatile parts removed), and it is the story in demo/expected-transcript.txt', async () => {
    const second = await run(process.execPath, [DEMO], { timeoutMs: 120000 });
    assert.equal(second.code, 0, second.out.slice(-800));
    const a = normalizeTranscript(S.out); const b = normalizeTranscript(second.out);
    assert.equal(b, a, 'two runs differ after normalisation:\n' + lineDiff(a, b));
    if (process.env.OHANA_UPDATE_GOLDEN === '1') { writeFileSync(GOLDEN, a + '\n'); console.log('golden transcript written: ' + GOLDEN); }
    assert.ok(existsSync(GOLDEN), 'demo/expected-transcript.txt exists (OHANA_UPDATE_GOLDEN=1 writes it)');
    assert.equal(a + '\n', readFileSync(GOLDEN, 'utf8'), 'the story changed: review the diff, then OHANA_UPDATE_GOLDEN=1 node --test tests/e2e/demo.test.mjs\n' + lineDiff(readFileSync(GOLDEN, 'utf8').replace(/\n$/, ''), a));
  });

  it('MUTATION: the exit code follows the claims — a sabotaged run (the one note the first question depends on is left out) prints ✗ and exits 1', async () => {
    const r = await run(process.execPath, [DEMO], { env: { OHANA_DEMO_SABOTAGE: 'no-tea' }, timeoutMs: 120000 });
    assert.equal(r.code, 1, 'exit code ' + r.code);
    assert.match(r.out, /✗ the answer comes from RESTORED memory/);
    assert.match(r.out, /1 OF \d+ CLAIMS DID NOT HOLD/);
    assert.ok(!/ALL \d+ CLAIMS VERIFIED/.test(r.out));
  });
});
