// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// `node demo/self-spend.mjs` — the steward pays for its own inference with a priced request (x402 v2, EIP-3009 `exact`) through the kit's real ask rail and the MOCK facilitator.
// Run, not admired: exit 0, five sections in order, every ✓ a claim the run just verified (the count in the last line equals the ✓ lines), no ✗, the settlement is visibly a mock
// (its transaction id starts with the "mock" prefix), zero network calls, and the ʻohana's own wallet or name appears nowhere (L21). Mutation twin: the same script with the live
// switch forced on would have to be refused — the demo proves it inline (section 05), and this test checks that line is there.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { REPO, frag } from '../lib/env.mjs';
import { run } from '../lib/proc.mjs';

const DEMO = join(REPO, 'demo', 'self-spend.mjs');

describe('e2e/self-spend · node demo/self-spend.mjs', { concurrency: false }, () => {
  it('runs: exit 0 under 20 s; five sections; every ✓ is a counted claim; the settlement is a mock; no network; nothing of the ʻohana\'s (L21)', async () => {
    const t0 = Date.now();
    const r = await run(process.execPath, [DEMO], { timeoutMs: 60000, env: { OHANA_MAINNET: '' } });
    const ms = Date.now() - t0;
    assert.equal(r.code, 0, 'exit code ' + r.code + '\n' + r.out.slice(-800) + r.err.slice(-400));
    assert.ok(ms < 20000, `the demo takes ${ms} ms (limit 20 000)`);
    const sections = [...r.out.matchAll(/^=== (\d\d) · (.*?) =+$/gm)].map((m) => m[2]);
    assert.deepEqual(sections, ['THE PRICE', 'THE STEWARD\'S OWN WALLET', 'PAY, THEN THINK', 'ONE PAYMENT, ONE ANSWER', 'MAINNET IS OFF']);
    const ticks = (r.out.match(/^  ✓ /gm) || []).length;
    const m = /ALL (\d+) OF (\d+) CLAIMS VERIFIED/.exec(r.out);
    assert.ok(m, 'the closing line counts the claims');
    assert.equal(Number(m[1]), ticks); assert.equal(Number(m[2]), ticks);
    assert.ok(!/^  ✗ /m.test(r.out), 'no failed claim');
    assert.match(r.out, /tx 0x6d6f636b/, 'the settlement\'s transaction id carries the mock prefix ("mock" in ASCII)');
    assert.match(r.out, /zero network calls/);
    assert.match(r.out, /a facilitator that calls itself live was refused/, 'the live switch is refused inline (the mutation the demo shows)');
    const forbidden = [frag('0x2596', '5899f4600b3aa5362ee4f34be95e5e62c934'), frag('osoartist', '.eth')];
    for (const f of forbidden) assert.ok(!r.out.toLowerCase().includes(f), 'the originator appears in the demo output');
    assert.match(r.out, /Open Source Orchestra/, 'the credit line, in full (L20)');
    assert.match(r.out, /Machines wrote parts of this, and we say so/, 'L7');
  });

  it('is DETERMINISTIC in its story: two runs print the same lines once hashes, addresses and times are normalised', async () => {
    const norm = (s) => s.replace(/0x[0-9a-f]{4,}…?/gi, '0x…').replace(/[0-9a-f]{12}…/g, '…').replace(/\(\d+\.\d s\)/g, '(N s)');
    const [a, b] = await Promise.all([run(process.execPath, [DEMO]), run(process.execPath, [DEMO])]);
    assert.equal(a.code, 0); assert.equal(b.code, 0);
    assert.equal(norm(a.out), norm(b.out));
  });
});
