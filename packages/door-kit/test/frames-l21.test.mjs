// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// TRIPWIRE for law L21 (FORKS PAY THEMSELVES). The frames `gift` card (v0.1.8 — v0.1.11, hotfix build vendored) pays ONE hard-wired wallet: the ʻohana's. The kit therefore never
// emits `gift: true`, never inherits a gift door, and checks it (doctor, exit 3). This test pins the fact the whole guard rests on: while it passes, the
// guard is necessary; the day frames adds a payTo hook (frames v0.2, Task H) it FAILS on purpose — read docs/SPEC-NOTES.md F-2, then teach the kit the hook.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PKG } from './helpers.mjs';
import { ORIGINATOR } from '../src/kit/constants.mjs';

const frames = readFileSync(join(PKG, 'vendor/frames/frames.js'), 'utf8');
const meta = JSON.parse(readFileSync(join(PKG, 'vendor/frames/VENDORED.json'), 'utf8'));

test('L21 tripwire: the vendored frames\' gift piece still hard-wires the ʻohana wallet and the originator\'s x402 resource — so the kit must keep refusing gift:true on a fork', () => {
  const payTo = /var PAYTO = '(0x[0-9a-fA-F]{40})';/.exec(frames);
  assert.ok(payTo, 'frames v' + meta.version + ' no longer has a literal PAYTO — a payTo hook was added: re-read law L21 and docs/SPEC-NOTES.md F-2 before touching the kit');
  assert.equal(payTo[1], '0x25965899f4600b3AA5362ee4f34be95E5E62c934');
  assert.equal(payTo[1], ORIGINATOR.wallet);
  assert.match(frames, /var RESOURCE = 'https:\/\/shakaleikaumaka\.com\/x402-bless\.json';/);
  // the card builds its payment authorisation with that constant and nothing a dataset can set
  assert.match(frames, /to: PAYTO, value: value/);
  assert.match(frames, /payTo: PAYTO/);
  assert.doesNotMatch(frames, /gift\.(?:payTo|wallet|address)/, 'no dataset field overrides the wallet');
});

test('L21 tripwire: which release is vendored is read from VENDORED.json (not typed in a test), and its checksum list names frames.js', () => {
  assert.match(meta.version, /^0\.\d+\.\d+$/);
  assert.match(meta.source_commit, /^[0-9a-f]{40}$/);
  assert.match(meta.files['frames.js'], /^[0-9a-f]{64}$/);
});
