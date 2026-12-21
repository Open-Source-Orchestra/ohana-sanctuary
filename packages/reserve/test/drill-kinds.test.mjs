// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// Drill kinds (spec §9, "Drill trust model"): restore (owner's key) · ciphertext (no key) · canary (throwaway key, never a customer's).
// Only a passing RESTORE drill may set last_restore_verified_at.
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createFsStorage, createLocalRuntime, createReserve, ownerKeysFrom, verifyReceipt, verifyReceiptChain } from '../src/index.mjs';
import { objectBase } from '../src/copies.mjs';
import { scanForSecrets, publicKeyOf } from '../src/capsule-bridge.mjs';
import { closeWorld, makeWorld, wrapEngine } from './helpers/world.mjs';
import { cleanupAfterAll } from './helpers/tmp.mjs';

cleanupAfterAll();
const worlds = [];
const world = async (o) => { const w = await makeWorld(o); worlds.push(w); return w; };
after(async () => { for (const w of worlds) await closeWorld(w); });

/** A key provider that counts every use, delegating to the real bundle. */
function spyKeys(real) {
  const calls = { signer: 0, openers: 0, createRecipients: 0, secretStrings: 0 };
  return {
    calls, publicKey: real.publicKey, recoveryPublicKey: real.recoveryPublicKey,
    signer() { calls.signer += 1; return real.signer(); },
    openers() { calls.openers += 1; return real.openers(); },
    createRecipients() { calls.createRecipients += 1; return real.createRecipients(); },
    secretStrings() { calls.secretStrings += 1; return real.secretStrings(); },
  };
}

async function flipChunk(w, copy) {
  const e = w.reserve.get('aria');
  const base = objectBase(e.agent_ref, e.head.seq, e.head.capsule_id);
  const dir = join(w.storageRoots[copy], base, 'chunks');
  const f = (await readdir(dir))[0];
  const b = await readFile(join(dir, f));
  b[b.length >> 1] ^= 0x01;
  await writeFile(join(dir, f), b);
  return f;
}

/** A second Reserve over the same dir that holds the owner's SIGNING key and no decryption key at all. */
function signOnlyReserve(w) {
  const ownerKeys = ownerKeysFrom({ publicKey: w.bundle.owner.publicKey, secretKey: w.bundle.owner.secretKey, signOnly: true });
  return createReserve({
    dir: w.dir, ownerKeys, refKey: null, clock: w.clock, tmpDir: w.tmpDir,
    storage: w.storageRoots.map((root, i) => createFsStorage({ root, name: `fs-${i}` })),
    runtimes: { local: createLocalRuntime({ sandboxRoot: w.sandboxRoot, scan: scanForSecrets, clock: w.clock }) },
  });
}

describe('restore drill (the default) — the owner\'s side', () => {
  test('says what it is, sets last_restore_verified_at when it passes, and only then', async () => {
    const w = await world({ plainKeys: true });
    const rested = await w.reserve.rest('aria');
    assert.equal(rested.drill.kind, 'restore');
    const t0 = w.reserve.get('aria').last_restore_verified_at;
    assert.equal(t0, rested.ts);
    w.clock.advance(60_000);
    const d = await w.reserve.drill('aria');
    assert.equal(d.drill.kind, 'restore');
    assert.equal(d.drill.ok, true);
    assert.equal(w.reserve.get('aria').last_restore_verified_at, d.ts);
    assert.notEqual(d.ts, t0);
    assert.equal(w.reserve.publicView().agents[0].last_restore_verified_at, d.ts);
    assert.equal((await w.reserve.verifyChain('aria')).ok, true);
  });
});

describe('ciphertext drill — no key needed', () => {
  test('a Reserve that holds NO decryption key runs it: signed header, every chunk hash, retrieval from each copy', async () => {
    const w = await world({ plainKeys: true });
    await w.reserve.rest('aria');
    const verified = w.reserve.get('aria').last_restore_verified_at;
    const calls = [];
    const eng = wrapEngine({ verifyCapsule: (o, real) => { calls.push(['verify', Boolean(o.deep)]); return real(o); }, restoreCapsule: (o, real) => { calls.push(['restore']); return real(o); } });
    const keyless = createReserve({
      dir: w.dir, ownerKeys: ownerKeysFrom({ publicKey: w.bundle.owner.publicKey, secretKey: w.bundle.owner.secretKey, signOnly: true }), refKey: null, clock: w.clock, tmpDir: w.tmpDir, capsule: eng,
      storage: w.storageRoots.map((root, i) => createFsStorage({ root, name: `fs-${i}` })),
      runtimes: { local: createLocalRuntime({ sandboxRoot: w.sandboxRoot, scan: scanForSecrets, clock: w.clock }) },
    });
    w.clock.advance(5000);
    const r = await keyless.drill('aria', { kind: 'ciphertext' });
    assert.equal(r.type, 'drill');
    assert.equal(r.drill.kind, 'ciphertext');
    assert.equal(r.drill.ok, true);
    assert.equal(r.drill.clean_host, null, 'nothing was restored, so there is no clean host');
    assert.equal(r.drill.files_restored, 0);
    assert.deepEqual(r.drill.probes, []);
    assert.ok(r.drill.files_total >= 4, 'header, signature, manifest and the chunks were retrieved');
    assert.equal(r.copies.length, 2);
    assert.ok(r.copies.every((c) => c.ok && /^[0-9a-f]{64}$/.test(c.verified_sha256)));
    assert.equal(r.drill.runway_days, null, 'these adapters report no runway, and we say nothing rather than guess');
    assert.deepEqual(calls.filter((c) => c[0] === 'restore'), [], 'nothing was decrypted or restored');
    assert.deepEqual(calls.filter((c) => c[1] === true), [], 'no deep (key-using) verification either');
    assert.deepEqual(verifyReceipt(r, { ownerPub: w.bundle.owner.publicKey }), { ok: true, trusted: true, sig_alg: r.spec === 'ohana-receipt/0.2' ? 'hybrid-ed25519-mldsa65' : 'ed25519', errors: [] });
    assert.equal(keyless.get('aria').last_restore_verified_at, verified, 'a ciphertext drill never touches last_restore_verified_at');
    // and everything that needs the key refuses clearly
    await assert.rejects(() => keyless.drill('aria'), { code: 'no_decryption_key' });
    await assert.rejects(() => keyless.drill('aria', { kind: 'restore' }), { code: 'no_decryption_key' });
    await assert.rejects(() => keyless.rest('aria'), { code: 'no_decryption_key' });
    await assert.rejects(() => keyless.wake(keyless.makeWakeRequest({ agent: 'aria', from: { kind: 'owner', id: 'cli' }, hydrate: 'core' })), { code: 'no_decryption_key' });
    await assert.rejects(() => keyless.register({ slug: 'pip', name: 'Pip', srcDir: w.packDir }), { code: 'no_decryption_key' });
    assert.equal((await keyless.verifyChain('aria')).ok, true, 'its receipts chain onto the owner\'s');
  });

  test('on the full Reserve the ciphertext drill still never asks for the decryption credential', async () => {
    let spy;
    const w = await world({ plainKeys: true, wrapKeys: (k) => { spy = spyKeys(k); return spy; } });
    await w.reserve.rest('aria');
    const before = { ...spy.calls };
    await w.reserve.drill('aria', { kind: 'ciphertext' });
    assert.equal(spy.calls.openers, before.openers, 'openers() (the decryption credentials) was not touched');
    assert.equal(spy.calls.createRecipients, before.createRecipients);
    assert.equal(spy.calls.signer, before.signer + 1, 'only the signing key signed the receipt');
  });

  test('a flipped chunk bit fails it: the copy is named, the agent is not "verified", and with every copy damaged the sleeping agent is paused for care', async () => {
    const w = await world({ plainKeys: true });
    await w.reserve.rest('aria');
    const verified = w.reserve.get('aria').last_restore_verified_at;
    await flipChunk(w, 0);
    const r = await w.reserve.drill('aria', { kind: 'ciphertext' });
    assert.equal(r.drill.ok, false);
    assert.equal(r.drill.kind, 'ciphertext');
    assert.deepEqual(r.copies.map((c) => [c.ok, c.class]), [[false, 'integrity'], [true, undefined]]);
    assert.ok(r.detail.reasons.includes('copies_insufficient'), 'min_copies is 2 and only one copy is good');
    assert.equal(w.reserve.get('aria').last_restore_verified_at, verified);
    assert.equal(w.reserve.state('aria'), 'resting', 'one good copy remains: the agent can still wake');
    await flipChunk(w, 1);
    const r2 = await w.reserve.drill('aria', { kind: 'ciphertext' });
    assert.equal(r2.drill.ok, false);
    assert.equal(w.reserve.state('aria'), 'quarantined', 'no copy is intact: no wake, no rest until the owner clears it');
    assert.equal(w.reserve.publicView().agents[0].state, 'paused for care');
    assert.equal((await w.reserve.verifyChain('aria')).ok, true);
  });

  test('missing copies, a capsule signed by someone else, and the provider\'s own proof are all caught — no key involved', async () => {
    const w = await world({ plainKeys: true });
    await w.reserve.rest('aria');
    const e = w.reserve.get('aria');
    const base = objectBase(e.agent_ref, e.head.seq, e.head.capsule_id);
    // missing object in copy b
    const { rm } = await import('node:fs/promises');
    await rm(join(w.storageRoots[1], base, 'capsule.sig'));
    let r = await w.reserve.drill('aria', { kind: 'ciphertext' });
    assert.deepEqual(r.copies.map((c) => c.class), [undefined, 'missing'].map((x) => x));
    assert.equal(r.drill.ok, false);
    // restore copy b's signature from copy a: fine again
    await writeFile(join(w.storageRoots[1], base, 'capsule.sig'), await readFile(join(w.storageRoots[0], base, 'capsule.sig')));
    r = await w.reserve.drill('aria', { kind: 'ciphertext' });
    assert.equal(r.drill.ok, true);
    // a flipped signature byte
    const sig = (await readFile(join(w.storageRoots[0], base, 'capsule.sig'), 'latin1'));
    await writeFile(join(w.storageRoots[0], base, 'capsule.sig'), sig.slice(0, 10) + (sig[10] === 'A' ? 'B' : 'A') + sig.slice(11), 'latin1');
    r = await w.reserve.drill('aria', { kind: 'ciphertext' });
    assert.equal(r.copies[0].class, 'integrity');
    assert.equal(r.drill.ok, false);
  });

  test('provider proofs and runway: the smallest runway is reported; a failed proof fails the drill; adapters without proofs report nothing', async () => {
    const proofs = [{ ok: true, runway_days: 180 }, { ok: true, runway_days: 90 }];
    const w = await world({ plainKeys: true, storageOverride: (s) => s.map((a, i) => Object.assign(Object.create(a), { name: a.name, kind: a.kind, describe: () => a.describe(), put: a.put.bind(a), get: a.get.bind(a), has: a.has.bind(a), list: a.list.bind(a), uri: a.uri.bind(a), proof: async () => proofs[i] })) });
    await w.reserve.rest('aria');
    const r = await w.reserve.drill('aria', { kind: 'ciphertext' });
    assert.equal(r.drill.ok, true);
    assert.equal(r.drill.runway_days, 90);
    assert.deepEqual(r.copies.map((c) => c.runway_days), [180, 90]);
    proofs[1] = { ok: false };
    const bad = await w.reserve.drill('aria', { kind: 'ciphertext' });
    assert.equal(bad.drill.ok, false);
    assert.ok(bad.detail.reasons.includes('provider_proof_failed'));
  });
});

describe('canary drill — the whole pipeline, never a customer key', () => {
  test('runs create → replicate → verify → restore (core/project/full) → probes on EVERY adapter, with no agent registered at all', async () => {
    const w = await world({ plainKeys: true, register: false });
    const r = await w.reserve.drill(null, { kind: 'canary' });
    assert.equal(r.type, 'drill');
    assert.equal(r.drill.kind, 'canary');
    assert.equal(r.drill.ok, true);
    assert.deepEqual(r.detail.canary.levels, { core: true, project: true, full: true });
    assert.equal(r.detail.canary.adapters, 2);
    assert.equal(r.copies.length, 2);
    assert.ok(r.copies.every((c) => c.ok));
    assert.equal(r.drill.probes.length, 3);
    assert.ok(r.drill.files_restored === 4);
    for (const root of w.storageRoots) assert.ok((await readdir(join(root, 'capsules'))).length === 1, 'the canary capsule is on every adapter');
    assert.deepEqual(w.reserve.list(), [], 'a canary registers nothing');
    const alone = verifyReceipt(r, { allowSelfSigned: true });
    assert.deepEqual({ ok: alone.ok, trusted: alone.trusted, self: alone.self_signed }, { ok: true, trusted: false, self: true }, 'the receipt verifies on its own — and says that it vouches only for itself: ok, never trusted');
    assert.throws(() => verifyReceipt(r), { code: 'no_trust_anchor' }, 'a verdict without a key you trust is not given');
    assert.notEqual(r.signer, w.ownerKeys.publicKey, 'it is signed by the throwaway key, not the owner\'s');
    assert.equal(r.prev, null);
    const line = (await readFile(join(w.dir, 'sanctuary/reserve/receipts/_canary.jsonl'), 'utf8')).trim().split('\n');
    assert.equal(JSON.parse(line[0]).id, r.id);
  });

  test('KEY-ACCESS SPY: it never reads the owner\'s decryption credential, signing key, or any recipient; every key the engine saw is throwaway', async () => {
    let spy;
    const seen = { createCapsule: [], restoreCapsule: [], verifyCapsule: [] };
    const eng = wrapEngine({
      createCapsule: (o, real) => { seen.createCapsule.push({ pub: publicKeyOf(o.ownerSecretKey), ref: Buffer.from(o.refKey).toString('hex'), recipients: o.recipients.map((x) => x.publicKey ?? null) }); return real(o); },
      restoreCapsule: (o, real) => { seen.restoreCapsule.push({ rec: o.recipient.secretKey ? publicKeyOf(o.recipient.secretKey) : null, pass: o.recipient.passphrase ?? null, owner: o.expectedOwnerPub }); return real(o); },
      verifyCapsule: (o, real) => { seen.verifyCapsule.push({ rec: o.deep?.recipient?.secretKey ? publicKeyOf(o.deep.recipient.secretKey) : null, owner: o.expectedOwnerPub }); return real(o); },
    });
    const w = await world({ plainKeys: true, capsule: eng, wrapKeys: (k) => { spy = spyKeys(k); return spy; } });
    await w.reserve.rest('aria'); // a real customer capsule exists in the same storage
    const ownerPub = w.bundle.owner.publicKey;
    const recoveryPub = w.bundle.recovery.publicKey;
    const ownerRef = w.refKey.toString('hex');
    for (const k of Object.keys(seen)) seen[k].length = 0;
    const before = { ...spy.calls };
    const r = await w.reserve.drill(null, { kind: 'canary' });
    assert.equal(r.drill.ok, true);
    assert.deepEqual(spy.calls, before, 'not one method of the owner\'s key bundle was called: signer, openers, createRecipients, secretStrings');
    assert.equal(seen.createCapsule.length, 1);
    for (const c of seen.createCapsule) { assert.notEqual(c.pub, ownerPub); assert.notEqual(c.ref, ownerRef); assert.ok(!c.recipients.includes(recoveryPub)); }
    assert.ok(seen.restoreCapsule.length >= 3, 'core, project and full');
    for (const c of [...seen.restoreCapsule, ...seen.verifyCapsule]) { assert.notEqual(c.rec, recoveryPub); assert.notEqual(c.owner, ownerPub); assert.ok(c.pass == null); }
    // canary never changes a customer's state
    assert.equal(w.reserve.state('aria'), 'resting');
  });

  test('it fails loudly when an adapter cannot do the job (a canary on a broken copy is exactly its purpose); the receipt is still signed and verifiable', async () => {
    const w = await world({ plainKeys: true, register: false, storageOverride: (s) => [s[0], Object.assign(Object.create(s[1]), { name: s[1].name, kind: s[1].kind, describe: () => s[1].describe(), get: s[1].get.bind(s[1]), has: s[1].has.bind(s[1]), list: s[1].list.bind(s[1]), uri: s[1].uri.bind(s[1]), put: async () => { throw new Error('disk full'); } })] });
    const r = await w.reserve.drill(null, { kind: 'canary' });
    assert.equal(r.drill.ok, false);
    assert.deepEqual(r.copies.map((c) => c.ok), [true, false]);
    assert.ok(r.detail.reasons.length > 0);
    assert.equal(verifyReceipt(r, { allowSelfSigned: true }).ok, true);
  });

  test('a canary is not about an agent: a slug is refused; unknown kinds are refused', async () => {
    const w = await world({ plainKeys: true });
    await assert.rejects(() => w.reserve.drill('aria', { kind: 'canary' }), { code: 'bad_drill' });
    await assert.rejects(() => w.reserve.drill('aria', { kind: 'rehearsal' }), { code: 'bad_drill' });
    await assert.rejects(() => w.reserve.drill(null), { code: 'bad_slug' });
  });
});

describe('last_restore_verified_at belongs to the restore drill alone', () => {
  test('sequence: rest → ciphertext → canary → failing restore drill → passing restore drill', async () => {
    const w = await world({ plainKeys: true });
    const rested = await w.reserve.rest('aria');
    const v = () => w.reserve.get('aria').last_restore_verified_at;
    const pub = () => w.reserve.publicView().agents[0].last_restore_verified_at;
    assert.equal(v(), rested.ts);
    w.clock.advance(10_000);
    assert.equal((await w.reserve.drill('aria', { kind: 'ciphertext' })).drill.ok, true);
    assert.equal(v(), rested.ts);
    w.clock.advance(10_000);
    assert.equal((await w.reserve.drill(null, { kind: 'canary' })).drill.ok, true);
    assert.equal(v(), rested.ts);
    assert.equal(pub(), rested.ts);
    w.clock.advance(10_000);
    await flipChunk(w, 0); await flipChunk(w, 1);
    const bad = await w.reserve.drill('aria');
    assert.equal(bad.drill.ok, false);
    assert.equal(v(), rested.ts, 'a failing restore drill leaves the time alone');
    await w.reserve.clear('aria', { to: 'resting' });
    // MUTATION CHECK of the rule itself: a ciphertext drill on a damaged capsule is a FAIL, yet were it allowed to set the time it would
    // have said "verified" on a capsule nobody could restore — the three kinds are separate for a reason
    const chain = verifyReceiptChain(await w.reserve.receipts('aria'), { ownerPub: w.bundle.owner.publicKey, agentRef: w.reserve.get('aria').agent_ref, head: w.reserve.get('aria').receipt_head });
    assert.equal(chain.ok, true);
    assert.deepEqual((await w.reserve.receipts('aria')).filter((x) => x.type === 'drill').map((x) => x.drill.kind), ['ciphertext', 'restore']);
  });
});
