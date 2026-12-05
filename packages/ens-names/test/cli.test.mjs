// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// The CLI, offline: `--keys` (the documented text-record list) is accepted while a key-looking VALUE is still refused (L2); `plan --records-only` prints ONE unsigned
// multicall and says there is no token. No network: `resolve` runs on a recorded fixture.
import test from 'node:test';
import assert from 'node:assert/strict';
import { main } from '../bin/ohana-ens.mjs';
import { toChecksumAddress } from '../../gift-rail/src/address.mjs';

const run = async (argv) => { const out = []; const err = []; const code = await main(argv, (s) => out.push(s), (s) => err.push(s)); return { code, out: out.join('\n'), err: err.join('\n') }; };
const FIX = new URL('./fixtures/rpc-recorded.json', import.meta.url).pathname;

test('--keys is the list of record names, not a secret: accepted (bug until 5 Dec 2026: refused with exit 3); a 64-hex value is still refused, exit 3', async () => {
  const ok = await run(['resolve', 'vitalik.eth', '--keys', 'description', '--fixtures', FIX]);
  assert.notEqual(ok.code, 3, ok.err);
  assert.doesNotMatch(ok.err, /looks like a key/);
  const bad = await run(['resolve', 'vitalik.eth', '--keys', 'ab'.repeat(32)]);
  assert.equal(bad.code, 3);
  const bad2 = await run(['plan', 'aria.example.eth', '--private-key', 'x']);
  assert.equal(bad2.code, 3);
});

test('plan --records-only: one unsigned multicall to the given resolver, value 0, the inner calls in words, "no subname token"', async () => {
  const R = toChecksumAddress('0x' + 'c3'.repeat(20)); const A = toChecksumAddress('0x' + 'b2'.repeat(20));
  const r = await run(['plan', 'aria.example.eth', '--records-only', '--resolver', R, '--agent-addr', A, '--default-evm', '--web', 'https://aria.example.org', '--text', 'url=https://aria.example.org']);
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /^DRY RUN — 1 unsigned transaction\(s\) for aria\.example\.eth \(chain 1, path v2-records\)/);
  assert.match(r.out, new RegExp('to: +' + R));
  assert.match(r.out, /data: +0xac9650d8…/);
  assert.match(r.out, /wallet check: multicall of 5: \[1\] setAddress\(name aria\.example\.eth, coinType 60, /);
  assert.match(r.out, /coinType 2147483648/);
  assert.match(r.out, /no subname token and no owner of its own/);
  const j = await run(['plan', 'aria.example.eth', '--records-only', '--resolver', R, '--agent-addr', A, '--json']);
  const plan = JSON.parse(j.out);
  assert.equal(plan.steps.length, 1); assert.equal(plan.steps[0].value, '0x0'); assert.equal(plan.inner.length, 2);   // address + the default agent-context
});

test('resolve --expect-addr / --expect-text: "agree" on an EMPTY name is not proof of a write — exit 1 unless both RPCs agree on the expected values (offline, recorded fixture)', async () => {
  const fx = JSON.parse(await import('node:fs').then((fs) => fs.readFileSync(FIX, 'utf8')));
  const plain = await run(['resolve', 'vitalik.eth', '--fixtures', FIX, '--json']);
  assert.equal(plain.code, 0, 'the recorded fixture must hold the vitalik.eth control answer (no silent skip)');
  const r = JSON.parse(plain.out);
  assert.ok(r.addr, 'the recorded control resolves');
  assert.equal((await run(['resolve', 'vitalik.eth', '--fixtures', FIX, '--expect-addr', r.addr])).code, 0);
  const wrong = await run(['resolve', 'vitalik.eth', '--fixtures', FIX, '--expect-addr', '0x' + '00'.repeat(19) + '01']);
  assert.equal(wrong.code, 1); assert.match(wrong.err, /NOT on the expected values: addr is/);
  const txt = await run(['resolve', 'vitalik.eth', '--fixtures', FIX, '--expect-text', 'description=surely not this']);
  assert.equal(txt.code, 1);
  assert.ok(fx.spec);
});
