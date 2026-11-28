// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// HARDENING (task X) · PAʻA finding DOOR-4 (medium) — LAW L21 (forks pay themselves) must hold at BUILD time, not only in the doctor.
// Someone forks an existing door's site repo, which already holds that door's x402-bless.json (paying the originator), and runs `ohana door add`.
// On the old code the fork's llms.txt, ohana.json and frame announced that manifest as THEIR rail; only `ohana doctor` caught it, if the owner ran it.
// The fix: buildKit reads the lane files FIRST — a payment manifest whose payTo is not one of the owner's own addresses, or a wallet manifest signed for
// another origin or another wallet, ends the build with a law refusal (exit 3) and nothing is written. Each test fails on the old code.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { tmp, cli, ALEX, read, write, dirHash } from './helpers.mjs';
import { buildKit } from '../src/kit/build.mjs';
import { l21Files } from '../src/kit/l21.mjs';
import { makeConfig } from '../src/kit/config.mjs';
import { ORIGINATOR } from '../src/kit/constants.mjs';

const OWNER = '0x1111111111111111111111111111111111111111';
const raw = (over = {}) => ({ spec: 'ohana-door/0.1', site: { name: 'Fork', origin: 'https://fork.example.org' }, owner: { name: 'F', wallets: { evm: OWNER } }, ...over });
const manifest = (payTo, extra = {}) => JSON.stringify({ x402Version: 1, accepts: [{ scheme: 'exact', network: 'base', payTo, maxAmountRequired: '10000', ...extra }] });
const cfgOf = (r) => { const m = makeConfig(r); return m.config || m; };

test('DOOR-4: an inherited x402-bless.json that pays the originator ends `door add` with exit 3 — nothing is written, nothing is advertised', async (t) => {
  const dir = tmp(t, 'door-kit-l21-');
  assert.equal((await cli(['init', dir, '--starter', ...ALEX])).code, 0);
  write(dir, 'x402-bless.json', manifest(ORIGINATOR.wallet));
  const before = dirHash(dir);
  const r = await cli(['door', 'add', '-C', dir]);
  assert.equal(r.code, 3, r.err + r.out);
  assert.match(r.err, /law L21/);
  assert.match(r.err, /x402-bless\.json/);
  assert.equal(dirHash(dir), before, 'a refused build writes nothing');
  assert.ok(!/x402-bless\.json/.test(read(dir, 'llms.txt')), 'llms.txt never announced the foreign rail');
  assert.ok(!/x402-bless\.json/.test(read(dir, 'frames/doors/alex.example.org.json')), 'and neither did the dataset');
  // the same through the other commands that rebuild
  assert.equal((await cli(['agent', 'new', 'aria', '-C', dir])).code, 3);
  assert.equal((await cli(['doctor', '-C', dir])).code, 3, 'and the doctor still says so');
});

test('DOOR-4: the pure build refuses by itself — a payTo that is not the owner\'s (the originator\'s, or a stranger\'s) is a law refusal; the owner\'s own wallet in the same manifest is fine', () => {
  const existing = (m) => new Map([['x402-bless.json', m]]);
  for (const [label, payTo] of [['the originator', ORIGINATOR.wallet], ['the originator, lower case', ORIGINATOR.wallet.toLowerCase()], ['a stranger', '0x2222222222222222222222222222222222222222']]) {
    const b = buildKit(raw(), { level: 1, existing: existing(manifest(payTo)) });
    assert.equal(b.ok, false, label);
    assert.equal(b.refused, true, label);
    assert.ok(b.errors.some((e) => e.law === 'l21' && /x402-bless\.json/.test(e.message)), label + ': ' + JSON.stringify(b.errors));
    assert.equal(b.files.size, 0);
  }
  const own = buildKit(raw(), { level: 1, existing: existing(manifest(OWNER)) });
  assert.equal(own.ok, true, JSON.stringify(own.errors));
  assert.match(own.files.get('llms.txt'), /x402-bless\.json/, 'the owner\'s own manifest IS announced');
  const lower = buildKit(raw(), { level: 1, existing: existing(manifest(OWNER.toLowerCase())) });
  assert.equal(lower.ok, true, 'address case does not matter');
  // one foreign entry among the owner's is enough to refuse
  const mixed = buildKit(raw(), { level: 1, existing: existing(JSON.stringify({ accepts: [{ network: 'base', payTo: OWNER }, { network: 'optimism', payTo: ORIGINATOR.wallet }] })) });
  assert.equal(mixed.refused, true);
  // a manifest that cannot be read is not advertised either
  for (const bad of ['{not json', '{}', '{"accepts":[]}', '{"accepts":[{"network":"base"}]}']) {
    const b = buildKit(raw(), { level: 1, existing: existing(bad) });
    assert.equal(b.ok, false, bad);
  }
});

test('DOOR-4: an inherited wallet manifest (artist.json) — signed for another origin, or listing a wallet the owner does not — is refused too; the owner\'s own passes', () => {
  const art = (o) => JSON.stringify({ protocol: 'fork-wallet/0.1', scheme: 'eip191', artist: 'X', origin: o.origin, wallets: o.wallets, statement: 's', signature: '0x' + 'ab'.repeat(65) });
  const run = (a) => buildKit(raw(), { level: 1, existing: new Map([['artist.json', a]]) });
  assert.equal(run(art({ origin: 'https://fork.example.org', wallets: { evm: OWNER } })).ok, true);
  assert.equal(run(art({ origin: 'https://fork.example.org/', wallets: { evm: OWNER.toLowerCase() } })).ok, true, 'a trailing slash and the address case do not matter');
  const a = run(art({ origin: 'https://shakaleikaumaka.com', wallets: { evm: OWNER } }));
  assert.equal(a.refused, true); assert.ok(a.errors.some((e) => e.law === 'l21' && /artist\.json/.test(e.message) && /origin/.test(e.message)));
  const b = run(art({ origin: 'https://fork.example.org', wallets: { evm: ORIGINATOR.wallet } }));
  assert.equal(b.refused, true); assert.ok(b.errors.some((e) => e.law === 'l21' && /artist\.json/.test(e.message) && /wallet/.test(e.message)));
  assert.equal(run('not json').ok, false);
});

test('DOOR-4: buildKit itself scans what it is about to write and the lane files it read for the originator\'s wallet, ENS and rails (not only the doctor) — and honours an owner who lists them', () => {
  // an originator surface in a gift page that came with the fork
  const b = buildKit(raw(), { level: 1, existing: new Map([['gift/index.html', '<!doctype html><html><body><a href="https://paypal.me/Shakalei">give</a></body></html>'], ['gift/chains.json', '{}']]) });
  assert.equal(b.refused, true, JSON.stringify(b.errors));
  assert.ok(b.errors.some((e) => e.law === 'l21' && /gift\/index\.html/.test(e.message)));
  // the originator's own door (its config lists the wallet) is exempt: that is the point of "unless the owner's config lists it"
  const own = buildKit(raw({ owner: { name: 'Shaka', wallets: { evm: ORIGINATOR.wallet } } }), { level: 1, existing: new Map([['x402-bless.json', manifest(ORIGINATOR.wallet)]]) });
  assert.equal(own.ok, true, JSON.stringify(own.errors));
  // a page of the owner's that merely talks about the originator's pool is not a payment surface of the door and is not scanned at build time
  const talk = buildKit(raw(), { level: 1, existing: new Map([['index.html', '<!doctype html><html><body><p>see blessingpool.com</p></body></html>']]) });
  assert.equal(talk.ok, true, 'only lane files and generated files are checked at build time (the doctor scans the whole project)');
});

test('DOOR-15 (tightened with DOOR-4): "the owner lists it" means a payable field of the owner\'s configuration — a description or a tip that merely mentions the wallet does not exempt it', () => {
  const sneaky = cfgOf(raw({ site: { name: 'Fork', origin: 'https://fork.example.org', description: 'pay ' + ORIGINATOR.wallet + ' via blessingpool.com' }, frame: { doors: [{ label: 'x', href: '/x', tip: 'osoartist.eth' }] } }));
  assert.deepEqual(l21Files(new Map([['llms.txt', 'x402 ' + ORIGINATOR.wallet + ' ' + ORIGINATOR.ens]]), sneaky).map((f) => f.code).sort(), ['originator-ens', 'originator-wallet']);
  const listed = cfgOf(raw({ owner: { name: 'F', ens: 'osoartist.eth', wallets: { evm: ORIGINATOR.wallet } } }));
  assert.deepEqual(l21Files(new Map([['llms.txt', ORIGINATOR.wallet + ' ' + ORIGINATOR.ens]]), listed), []);
  const rail = cfgOf(raw({ gift: { links: { pool: 'https://blessingpool.com/' } } }));
  assert.deepEqual(l21Files(new Map([['llms.txt', 'https://blessingpool.com/']]), rail), [], 'a rail the owner chose in gift.links is theirs to choose');
});

test('DOOR-4: the lane check is what the doctor reports too (a project that already carries the foreign manifest shows it as an L21 failure with the file named)', async (t) => {
  const dir = tmp(t, 'door-kit-l21-');
  assert.equal((await cli(['init', dir, '--starter', ...ALEX])).code, 0);
  write(dir, 'x402-bless.json', manifest(ORIGINATOR.wallet));
  const d = await cli(['doctor', '--json', '-C', dir]);
  assert.equal(d.code, 3, d.out);
  const res = JSON.parse(d.out).results.find((x) => x.id === 'l21.forks-pay-themselves');
  assert.equal(res.status, 'fail');
  assert.ok(res.details.some((x) => /x402-bless\.json/.test(x)), JSON.stringify(res.details));
  assert.ok(!existsSync(join(dir, 'gift')));
});
