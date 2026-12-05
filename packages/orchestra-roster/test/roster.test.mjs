// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// The roster: seats are signed and hash-linked; verify is held to the owner key the caller names; bad slugs, duplicates and unchecksummed addresses are refused;
// the public view holds slugs and a count, nothing private; the unsigned calldata decodes to the parent's node and the slug's label; the even gift reproduces the
// spec's worked vector (GIFT-0.01-SPEC §3.4) and every invariant. Mutation twins: an altered address, a foreign key, a cut chain, a dropped checksum — each goes red.
// Offline; synthetic names only (`example.eth`, byte-pattern addresses).
import test from 'node:test';
import assert from 'node:assert/strict';
import { generateOwnerKeys } from '../../capsule-core/src/keys.mjs';
import { toChecksumAddress } from '../../gift-rail/src/address.mjs';
import { decodeCall } from '../../ens-names/src/abi.mjs';
import { namehash, labelhash } from '../../ens-names/src/names.mjs';
import { SIG, LEGACY_REGISTRY } from '../../ens-names/src/contracts.mjs';
import * as R from '../src/index.mjs';

const A = (b) => toChecksumAddress('0x' + b.repeat(20));
const NOW = '2026-12-05T12:00:00Z';
const K = generateOwnerKeys();
const seat = (r, slug, b, agents) => R.addSeat(r, { slug, addr: A(b), agents, now: NOW }, K.secretKey);
const fresh = () => R.emptyRoster({ parent: 'example.eth', signer: K.publicKey });

test('slugs: a–z 0–9 "-", 1–32, no edge hyphen; everything else refused with a reason', () => {
  for (const ok of ['a', 'aria', 'kai-7', 'x'.repeat(32), '0abc']) assert.equal(R.checkSlug(ok).ok, true, ok);
  for (const bad of ['', 'Aria', 'aria_x', '-aria', 'aria-', 'x'.repeat(33), 'ari a', 'ärïa', 'a.b', 42, null]) assert.equal(R.checkSlug(bad).ok, false, String(bad));
});
test('addresses: EIP-55 checksummed only — lower-case carries no checksum, a wrong-case letter is refused', () => {
  assert.equal(R.checkAddr(A('b2')).ok, true);
  assert.equal(R.checkAddr(A('b2').toLowerCase()).ok, false);
  const flipped = A('b2').replace(/B/, 'b'); assert.notEqual(flipped, A('b2')); assert.equal(R.checkAddr(flipped).ok, false);
  assert.equal(R.checkAddr('0x1234').ok, false); assert.equal(R.checkAddr(A('b2').toUpperCase()).ok, false);
});

test('addSeat: appends a signed, hash-linked seat; the input roster is untouched; verify is ok and trusted under the signer key', () => {
  const r0 = fresh();
  const r1 = seat(r0, 'aria', 'b2', ['a1', 'a2']);
  const r2 = seat(r1, 'kai', 'c3');
  assert.equal(r0.seats.length, 0); assert.equal(r1.seats.length, 1); assert.equal(r2.seats.length, 2);
  assert.equal(r2.seats[0].name, 'aria.example.eth'); assert.equal(r2.seats[0].prev, null); assert.equal(r2.seats[1].prev, r2.seats[0].id); assert.equal(r2.seats[1].seq, 2);
  assert.deepEqual(r2.seats[0].agents, ['a1', 'a2']); assert.deepEqual(r2.seats[1].agents, []);
  assert.deepEqual(R.verifyRoster(r2, { ownerPub: K.publicKey }), { ok: true, trusted: true, problems: [], count: 2 });
  assert.equal(R.verifyRoster(r0, { ownerPub: K.publicKey }).ok, true, 'an empty roster verifies');
  // a round trip through text is the same roster
  assert.deepEqual(R.parseRoster(JSON.stringify(r2)), r2);
});

test('fail closed: duplicate slug, duplicate address, bad slug, unchecksummed address, three agents, a foreign key, a bad timestamp', () => {
  const r1 = seat(fresh(), 'aria', 'b2');
  assert.throws(() => seat(r1, 'aria', 'c3'), /already holds a seat/);
  assert.throws(() => seat(r1, 'kai', 'b2'), /already holds a seat as "aria"/);
  assert.throws(() => seat(r1, 'Kai', 'c3'), /lower-case/);
  assert.throws(() => R.addSeat(r1, { slug: 'kai', addr: A('c3').toLowerCase(), now: NOW }, K.secretKey), /EIP-55/);
  assert.throws(() => seat(r1, 'kai', 'c3', ['a', 'b', 'c']), /at most 2 agents/);
  assert.throws(() => seat(r1, 'kai', 'c3', ['a', 'a']), /twice/);
  assert.throws(() => R.addSeat(r1, { slug: 'kai', addr: A('c3'), now: NOW }, generateOwnerKeys().secretKey), /not the roster's signer/);
  assert.throws(() => R.addSeat(r1, { slug: 'kai', addr: A('c3'), now: '2026-12-05' }, K.secretKey), /RFC 3339/);
  assert.throws(() => R.emptyRoster({ parent: 'Example.eth', signer: K.publicKey }), /lower-case ENS name/);
  assert.throws(() => R.emptyRoster({ parent: 'example.com', signer: K.publicKey }), /ending in \.eth/);
});

test('verify (L22): no named key ⇒ owner-untrusted, never "trust whoever signed"; a foreign key ⇒ not ok; mutation twins — altered address, cut chain, swapped order, dropped checksum, unknown field', () => {
  const r2 = seat(seat(fresh(), 'aria', 'b2'), 'kai', 'c3');
  assert.match(R.verifyRoster(r2, {}).problems[0], /owner-untrusted/);
  assert.equal(R.verifyRoster(r2, { ownerPub: null }).ok, false);
  const other = generateOwnerKeys().publicKey;
  const foreign = R.verifyRoster(r2, { ownerPub: other }); assert.equal(foreign.ok, false); assert.equal(foreign.trusted, false);
  const clone = () => JSON.parse(JSON.stringify(r2));
  const twins = {
    'altered address': (r) => { r.seats[0].addr = A('d4'); },
    'altered agents': (r) => { r.seats[0].agents = ['x']; },
    'cut chain': (r) => { r.seats[1].prev = null; },
    'swapped order': (r) => { r.seats.reverse(); },
    'dropped checksum': (r) => { r.seats[1].addr = r.seats[1].addr.toLowerCase(); },
    'unknown field': (r) => { r.seats[0].note = 'hi'; },
    'wrong name': (r) => { r.seats[0].name = 'aria.other.eth'; },
    'duplicate seat pasted': (r) => { r.seats.push({ ...r.seats[0], seq: 3, prev: r.seats[1].id }); },
    'signature from another seat': (r) => { r.seats[0].sig = r.seats[1].sig; },
    'roster signer swapped': (r) => { r.signer = other; },
  };
  for (const [name, mutate] of Object.entries(twins)) { const m = clone(); mutate(m); const v = R.verifyRoster(m, { ownerPub: K.publicKey }); assert.equal(v.ok, false, name + ' must go red'); assert.ok(v.problems.length, name); }
  assert.equal(R.verifyRoster(clone(), { ownerPub: K.publicKey }).ok, true, 'the untouched clone stays green (the twins fail for their mutation, not for the cloning)');
});

test('public view: parent, slugs, names, count, a date, a note — never an address, a receipt id, a signature or a key', () => {
  const r2 = seat(seat(fresh(), 'aria', 'b2'), 'kai', 'c3');
  const p = R.publicView(r2, { now: NOW });
  assert.deepEqual(Object.keys(p).sort(), ['count', 'names', 'note', 'parent', 'slugs', 'spec', 'updated_at']);
  assert.equal(p.count, 2); assert.deepEqual(p.slugs, ['aria', 'kai']); assert.deepEqual(p.names, ['aria.example.eth', 'kai.example.eth']);
  const text = JSON.stringify(p);
  assert.doesNotMatch(text, /0x[0-9a-fA-F]{40}/); assert.doesNotMatch(text, new RegExp(r2.seats[0].id)); assert.doesNotMatch(text, new RegExp(K.publicKey.slice(0, 20)));
  assert.match(p.note, /Open Source Orchestra/); assert.match(p.note, /machine/);
});

test('seat calldata: v1 = setSubnodeRecord on the ENS registry (parent node, slug label, owner = the artist, ttl 0) + setAddr on the resolver; value 0; nothing "sent"; v2 needs what the owner verified', () => {
  const plan = R.seatPlan({ parent: 'example.eth', slug: 'aria', addr: A('b2'), resolver: A('c3') });
  assert.equal(plan.steps.length, 2); assert.equal(plan.name, 'aria.example.eth'); assert.equal(plan.chainId, 1);
  const [create, point] = plan.steps;
  assert.equal(create.to, LEGACY_REGISTRY); assert.equal(create.value, '0x0'); assert.equal(point.to, A('c3')); assert.equal(point.value, '0x0');
  const d = decodeCall(SIG.setSubnodeRecord, create.data);
  assert.equal(d[0], namehash('example.eth')); assert.equal(d[1], labelhash('aria')); assert.equal(d[2], A('b2')); assert.equal(d[3], A('c3')); assert.equal(d[4], 0n);
  const e = decodeCall(SIG.setAddrV1, point.data);
  assert.equal(e[0], namehash('aria.example.eth')); assert.equal(e[1], A('b2'));
  const text = R.dryRunText(plan);
  assert.match(text, /DRY RUN — 2 unsigned transaction\(s\) for aria\.example\.eth/); assert.match(text, /Signer: the owner of example\.eth/);
  assert.doesNotMatch(text, /\b(?:was|were|has been|have been) (?:sent|signed|broadcast)\b/); assert.doesNotMatch(text, /agent-context/, 'a seat holder is a person: no ENSIP-26 agent record');
  // the subname may be owned by another address than the one it points at (--owner), still checksummed
  assert.equal(decodeCall(SIG.setSubnodeRecord, R.seatPlan({ parent: 'example.eth', slug: 'aria', addr: A('b2'), owner: A('d4'), resolver: A('c3') }).steps[0].data)[2], A('d4'));
  assert.throws(() => R.seatPlan({ parent: 'example.eth', slug: 'aria', addr: A('b2'), resolver: A('c3').toLowerCase() }), /EIP-55/);
  assert.throws(() => R.seatPlan({ parent: 'example.eth', slug: 'Aria', addr: A('b2'), resolver: A('c3') }), /slug/);
  assert.throws(() => R.seatPlan({ parent: 'example.eth', slug: 'aria', addr: A('b2'), resolver: A('c3'), version: 'v2', subregistry: A('e5') }), /roleBitmap/);
  const v2 = R.seatPlan({ parent: 'example.eth', slug: 'aria', addr: A('b2'), resolver: A('c3'), version: 'v2', subregistry: A('e5'), roleBitmap: 1n, expiry: 1800000000n });
  assert.equal(v2.steps[0].to, A('e5')); assert.match(R.walletView(v2.steps[0]), /^register\(label "aria"/); assert.match(R.walletView(v2.steps[1]), /^setAddress\(name aria\.example\.eth, coinType 60/);
});

test('even gift: the spec\'s worked vector (§3.4) — 10 000 USDC over 41 seats: bucket 1.000000, slices 24 390 / 24 391 µ (ten walk), wallet 17 073 / 17 074, agents 3 659 + 3 658; every invariant', () => {
  const seats = Array.from({ length: 41 }, (_, i) => ({ slug: 's' + i, name: 's' + i + '.example.eth', addr: A('a' + (i % 10)) }));
  const g = R.evenGift({ seats }, '10000');
  assert.equal(g.lanes.artist, 9_630_000_000n); assert.equal(g.lanes.compute, 369_000_000n); assert.equal(g.lanes.gift, 1_000_000n); assert.equal(g.held, 0n);
  const slices = g.seats.map((s) => s.slice);
  assert.equal(slices.filter((x) => x === 24_391n).length, 10); assert.equal(slices.filter((x) => x === 24_390n).length, 31);
  assert.equal(slices.reduce((a, b) => a + b, 0n), 1_000_000n);
  const big = g.seats.find((s) => s.slice === 24_391n); const small = g.seats.find((s) => s.slice === 24_390n);
  assert.equal(big.wallet, 17_074n); assert.deepEqual(big.agents, [3_659n, 3_658n]); assert.equal(small.wallet, 17_073n); assert.deepEqual(small.agents, [3_659n, 3_658n]);
  assert.ok(Object.values(g.checks).every(Boolean));
  // rotation: with rotate 10 the extra micro-units land on seats 10…19 — the odd units walk (§3.2)
  const g10 = R.evenGift({ seats }, '10000', { rotate: 10 });
  assert.deepEqual(g10.seats.map((s, i) => (s.slice === 24_391n ? i : -1)).filter((i) => i >= 0), [10, 11, 12, 13, 14, 15, 16, 17, 18, 19]);
  // zero seats: the bucket is held, not burned
  const g0 = R.evenGift({ seats: [] }, '10000'); assert.equal(g0.held, 1_000_000n); assert.deepEqual(g0.seats, []); assert.match(R.sharesText(g0), /HELD, not burned/);
  // amounts: integers only; 7 decimals refused; a tiny flow still reconciles
  assert.equal(R.parseAmountToMicro('0.024390'), 24_390n); assert.equal(R.parseAmountToMicro('10,000.5'), 10_000_500_000n);
  assert.throws(() => R.parseAmountToMicro('0.0000001'), /more than 6 decimals/); assert.throws(() => R.parseAmountToMicro('-1'), /not an amount/); assert.throws(() => R.parseAmountToMicro('1e3'), /not an amount/);
  const tiny = R.evenGift({ seats: seats.slice(0, 3) }, '0.000010'); assert.equal(tiny.lanes.gift, 0n); assert.ok(Object.values(tiny.checks).every(Boolean));
  assert.equal(R.formatMicro(24_391n), '0.024391'); assert.equal(R.formatMicro(10_000_000_000n), '10000.000000');
});

test('split primitives: splitWeighted never loses a unit (largest remainder), splitEqual differs by ≤ 1 and sums exactly; a mutation twin of the lane weights fails the 100 % check', () => {
  for (const total of [0n, 1n, 7n, 9999n, 10_000n, 123_456_789n]) {
    const parts = R.splitWeighted(total, [9630n, 369n, 1n]); assert.equal(parts.reduce((a, b) => a + b, 0n), total);
    const eq = R.splitEqual(total, 7, 3); assert.equal(eq.reduce((a, b) => a + b, 0n), total); assert.ok(eq.reduce((a, b) => (a > b ? a : b)) - eq.reduce((a, b) => (a < b ? a : b)) <= 1n);
  }
  assert.equal(R.LANES.artist + R.LANES.compute + R.LANES.gift, R.BPS, 'the lanes close at 100 %');
  assert.notEqual(9631n + 369n + 1n, R.BPS, 'the twin (96.31 + 3.69 + 0.01) does not close — the old dossier figure the spec corrected');
  assert.throws(() => R.splitEqual(5n, 0), /n ≥ 1/);
});
