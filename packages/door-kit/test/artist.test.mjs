// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// `ohana artist add|list|verify|shares`: a seat <slug>.<owner.ens> appended to orchestra/roster.json with a receipt signed by the owner key of sanctuary/keys/, the public
// view with slugs + count only, the UNSIGNED wallet plan as a dry run, verify held to the owner's public key (a tampered roster fails, exit 1), the even gift printed in
// integers; refusals: no owner.ens (L21), a bad slug, a duplicate seat, a non-checksummed address, a key in argv (L2, exit 3), a key file readable by others.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdirSync, chmodSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { tmp, cli, ALEX, dirHash, read } from './helpers.mjs';
import { generateOwnerKeys } from '../../capsule-core/src/keys.mjs';
import { toChecksumAddress } from '../../gift-rail/src/address.mjs';

const A = (b) => toChecksumAddress('0x' + b.repeat(20));
const ENV = { OHANA_NOW: '2026-12-05T12:00:00Z' };
const setOwnerEns = (dir, ens) => { const p = join(dir, 'ohana.config.json'); const c = JSON.parse(readFileSync(p, 'utf8')); c.owner.ens = ens; writeFileSync(p, JSON.stringify(c, null, 2) + '\n'); };
function keys(dir) {
  const k = generateOwnerKeys(); const kd = join(dir, 'sanctuary', 'keys'); mkdirSync(kd, { recursive: true, mode: 0o700 });
  writeFileSync(join(kd, 'owner-ed25519.pkcs8'), k.exportSecretPkcs8(), { mode: 0o600 }); writeFileSync(join(kd, 'owner-ed25519.pub'), k.publicKey + '\n', { mode: 0o600 });
  return k;
}
async function door(t, { ens = 'example.eth', withKeys = true } = {}) {
  const dir = tmp(t);
  const r = await cli(['init', dir, '--starter', ...ALEX, '--frames', 'cdn']); assert.equal(r.code, 0, r.err + r.out);
  if (ens) setOwnerEns(dir, ens);
  const k = withKeys ? keys(dir) : null;
  return { dir, k };
}

test('artist add: refused without owner.ens (L21) and without a key file; with both the seat is written, signed, public view has slugs + count only; --dry-run writes nothing; the wallet plan is a dry run', async (t) => {
  const { dir } = await door(t, { ens: null, withKeys: false });
  const noEns = await cli(['artist', 'add', 'aria', '--addr', A('b2'), '-C', dir], { env: ENV });
  assert.equal(noEns.code, 2); assert.match(noEns.err, /owner\.ens is not set/); assert.match(noEns.err, /L21/);
  setOwnerEns(dir, 'example.eth');
  const noKey = await cli(['artist', 'add', 'aria', '--addr', A('b2'), '-C', dir], { env: ENV });
  assert.equal(noKey.code, 2); assert.match(noKey.err, /no owner key at sanctuary\/keys\/owner-ed25519\.pkcs8/);
  const k = keys(dir);
  const before = dirHash(dir);
  const dry = await cli(['artist', 'add', 'aria', '--addr', A('b2'), '--agents', 'a1,a2', '--resolver', A('c3'), '--dry-run', '-C', dir], { env: ENV });
  assert.equal(dry.code, 0, dry.err + dry.out); assert.equal(dirHash(dir), before, '--dry-run writes nothing');
  assert.match(dry.out, /DRY RUN — 2 unsigned transaction\(s\) for aria\.example\.eth \(chain 1, path v1\)\. Nothing is sent by this tool\./);
  assert.match(dry.out, /setSubnodeRecord\(node 0x/); assert.match(dry.out, /setAddr\(node 0x/); assert.match(dry.out, /dry run: seat aria\.example\.eth → 0x/);
  assert.doesNotMatch(dry.out, /\b(?:was|were|has been|have been) (?:sent|signed|broadcast)\b|broadcast/);
  const w = await cli(['artist', 'add', 'aria', '--addr', A('b2'), '--agents', 'a1,a2', '-C', dir], { env: ENV });
  assert.equal(w.code, 0, w.err + w.out); assert.match(w.out, /no --resolver/); assert.match(w.out, /seat 1: aria\.example\.eth → 0x/); assert.match(w.out, /on chain: not read by this command/);
  const roster = JSON.parse(read(dir, 'orchestra/roster.json'));
  assert.equal(roster.parent, 'example.eth'); assert.equal(roster.signer, k.publicKey); assert.equal(roster.seats.length, 1);
  assert.equal(roster.seats[0].name, 'aria.example.eth'); assert.equal(roster.seats[0].addr, A('b2')); assert.deepEqual(roster.seats[0].agents, ['a1', 'a2']); assert.equal(roster.seats[0].named_at, ENV.OHANA_NOW);
  const pub = JSON.parse(read(dir, 'public/.well-known/ohana-orchestra.json'));
  assert.equal(pub.count, 1); assert.deepEqual(pub.slugs, ['aria']); assert.doesNotMatch(read(dir, 'public/.well-known/ohana-orchestra.json'), /0x[0-9a-fA-F]{40}|"sig"|"id"/);
  // a second seat links to the first; list and verify agree
  const w2 = await cli(['artist', 'add', 'kai', '--addr', A('c3'), '-C', dir], { env: ENV }); assert.equal(w2.code, 0, w2.err);
  const r2 = JSON.parse(read(dir, 'orchestra/roster.json')); assert.equal(r2.seats[1].prev, r2.seats[0].id); assert.equal(r2.seats[1].seq, 2);
  const l = await cli(['artist', 'list', '-C', dir]); assert.equal(l.code, 0); assert.match(l.out, /2 seats under example\.eth/); assert.match(l.out, /aria\.example\.eth/); assert.match(l.out, /kai\.example\.eth/);
  const lj = await cli(['artist', 'list', '--json', '-C', dir]); assert.deepEqual(JSON.parse(lj.out).slugs, ['aria', 'kai']);
  const v = await cli(['artist', 'verify', '-C', dir]); assert.equal(v.code, 0, v.out); assert.match(v.out, /\[pass\] roster of example\.eth: 2 seats, every receipt signed by the owner key you named, chain intact; public view matches/); assert.match(v.out, /the chain was not read \(offline\)/);
});

test('artist add refuses: a bad slug, a duplicate seat (slug and wallet), a non-checksummed address, three agents, a key in argv (exit 3), a key file others can read (exit 3)', async (t) => {
  const { dir } = await door(t);
  const ok = await cli(['artist', 'add', 'aria', '--addr', A('b2'), '-C', dir], { env: ENV }); assert.equal(ok.code, 0, ok.err);
  const after = dirHash(dir);
  const cases = [
    [['artist', 'add', 'Aria', '--addr', A('c3')], 2, /lower-case/],
    [['artist', 'add', 'x'.repeat(33), '--addr', A('c3')], 2, /at most 32/],
    [['artist', 'add', '-aria', '--addr', A('c3')], 2, /./],
    [['artist', 'add', 'aria', '--addr', A('c3')], 2, /already holds a seat/],
    [['artist', 'add', 'kai', '--addr', A('b2')], 2, /already holds a seat as "aria"/],
    [['artist', 'add', 'kai', '--addr', A('c3').toLowerCase()], 2, /EIP-55/],
    [['artist', 'add', 'kai', '--addr', A('c3').toUpperCase()], 2, /EIP-55|40 hex/],
    [['artist', 'add', 'kai', '--addr', '0x1234'], 2, /40 hex/],
    [['artist', 'add', 'kai'], 2, /--addr/],
    [['artist', 'add', 'kai', '--addr', A('c3'), '--agents', 'a,b,c'], 2, /at most 2 agents/],
    [['artist', 'add', 'kai', '--addr', A('c3'), '--resolver', A('d4').toLowerCase()], 2, /EIP-55/],
    [['artist', 'add', 'kai', '--addr', A('c3'), '--private-key', 'abc'], 3, /law L2/],
    [['artist', 'add'], 2, /exactly one argument/],
    [['artist', 'nope'], 2, /unknown artist command/],
  ];
  for (const [args, code, re] of cases) { const r = await cli([...args, '-C', dir], { env: ENV }); assert.equal(r.code, code, args.join(' ') + ' → ' + r.out + r.err); assert.match(r.err, re, args.join(' ')); }
  assert.equal(dirHash(dir), after, 'a refusal writes nothing');
  chmodSync(join(dir, 'sanctuary/keys/owner-ed25519.pkcs8'), 0o644);
  const loose = await cli(['artist', 'add', 'kai', '--addr', A('c3'), '-C', dir], { env: ENV }); assert.equal(loose.code, 3); assert.match(loose.err, /readable by others/);
});

test('artist verify: a tampered roster (address changed · a seat pasted in · chain cut) fails with exit 1 and names the seat; a drifted public view fails; another owner key cannot append', async (t) => {
  const { dir } = await door(t);
  for (const [s, b] of [['aria', 'b2'], ['kai', 'c3']]) assert.equal((await cli(['artist', 'add', s, '--addr', A(b), '-C', dir], { env: ENV })).code, 0);
  const p = join(dir, 'orchestra/roster.json'); const good = readFileSync(p, 'utf8');
  const mutate = (f) => { const r = JSON.parse(good); f(r); writeFileSync(p, JSON.stringify(r, null, 2) + '\n'); };
  mutate((r) => { r.seats[0].addr = A('d4'); });
  let v = await cli(['artist', 'verify', '-C', dir]); assert.equal(v.code, 1); assert.match(v.out, /\[FAIL\]/); assert.match(v.out, /seat 1 \(aria\): id does not match/);
  mutate((r) => { r.seats[1].prev = null; });
  v = await cli(['artist', 'verify', '--json', '-C', dir]); assert.equal(v.code, 1); assert.match(JSON.parse(v.out).problems.join('\n'), /chain is broken/);
  mutate((r) => { r.seats.push({ ...r.seats[1], slug: 'zed', name: 'zed.example.eth', seq: 3, prev: r.seats[1].id }); });
  v = await cli(['artist', 'verify', '-C', dir]); assert.equal(v.code, 1); assert.match(v.out, /seat 3 \(zed\)/);
  writeFileSync(p, good);
  assert.equal((await cli(['artist', 'verify', '-C', dir])).code, 0, 'restored → green');
  const pubPath = join(dir, 'public/.well-known/ohana-orchestra.json'); const pubGood = readFileSync(pubPath, 'utf8');
  writeFileSync(pubPath, pubGood.replace('"kai"', '"zed"'));
  v = await cli(['artist', 'verify', '-C', dir]); assert.equal(v.code, 1); assert.match(v.out, /public view DRIFTED/);
  writeFileSync(pubPath, pubGood);
  // another owner key: cannot append to a roster it did not sign
  keys(dir);
  const other = await cli(['artist', 'add', 'zed', '--addr', A('e5'), '-C', dir], { env: ENV }); assert.equal(other.code, 3); assert.match(other.err, /signed by another owner key/);
  const vo = await cli(['artist', 'verify', '-C', dir]); assert.equal(vo.code, 1); assert.match(vo.out, /not the owner key you trust/);
});

test('artist shares: the even gift of one round over the roster, in integers (spec §3.3); zero seats ⇒ held; 7 decimals refused; --json carries strings for every amount', async (t) => {
  const { dir } = await door(t);
  const none = await cli(['artist', 'shares', '--amount', '10000', '-C', dir]); assert.equal(none.code, 0, none.err); assert.match(none.out, /GIFT BUCKET 0\.01 % 1\.000000/); assert.match(none.out, /HELD, not burned/);
  for (const [s, b] of [['aria', 'b2'], ['kai', 'c3'], ['lio', 'd4']]) assert.equal((await cli(['artist', 'add', s, '--addr', A(b), '-C', dir], { env: ENV })).code, 0);
  const r = await cli(['artist', 'shares', '--amount', '10000', '-C', dir]); assert.equal(r.code, 0, r.err);
  assert.match(r.out, /aria\.example\.eth\s+slice 0\.333334\s+wallet 0\.233334\s+agents 0\.050000 \+ 0\.050000/); // 1 000 000 = 3 × 333 333 + 1: the extra micro-unit to seat 1 (rotate 0); 333 334 × 0.7 = 233 333.8 → 233 334 by largest remainder, agents 100 000
  assert.match(r.out, /kai\.example\.eth\s+slice 0\.333333\s+wallet 0\.233333\s+agents 0\.050000 \+ 0\.050000/);
  assert.match(r.out, /Checks: lanes_sum_equals_flow=ok · slices_sum_equals_bucket=ok · artist_plus_compute_equals_slices=ok · shares_equal_within_one_micro=ok · no_members_holds_the_bucket=ok/);
  assert.match(r.out, /not a transfer/);
  const rot = await cli(['artist', 'shares', '--amount', '10000', '--rotate', '1', '-C', dir]); assert.match(rot.out, /kai\.example\.eth\s+slice 0\.333334/);
  const j = JSON.parse((await cli(['artist', 'shares', '--amount', '0.50', '--json', '-C', dir])).out); assert.equal(j.flow, '500000'); assert.equal(j.lanes.gift, '50'); assert.equal(j.seats.length, 3);
  const bad = await cli(['artist', 'shares', '--amount', '0.0000001', '-C', dir]); assert.equal(bad.code, 2); assert.match(bad.err, /more than 6 decimals/);
  assert.equal((await cli(['artist', 'shares', '-C', dir])).code, 2);
  assert.ok(existsSync(join(dir, 'orchestra/roster.json')));
});
