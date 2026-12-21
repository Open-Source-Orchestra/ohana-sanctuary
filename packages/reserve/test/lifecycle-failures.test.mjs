// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// What goes wrong, and what the Reserve does about it (spec §8): a missing or corrupt copy falls through to the next; a tampered chunk
// quarantines and writes an alarm receipt (no wake); a wrong key is a refusal that changes nothing; adoption proves itself with a drill.
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { cp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createFsStorage, createLocalRuntime, createReserve, initKeys, loadKeys, OwnerKeys, verifyReceipt } from '../src/index.mjs';
import { objectBase } from '../src/copies.mjs';
import { scanForSecrets, generateX25519, loadOwnerSecretKey, loadHybridOwnerKey, publicKeyOf } from '../src/capsule-bridge.mjs';
import { closeWorld, makeWorld, wakeA, wrapEngine } from './helpers/world.mjs';
import { cleanupAfterAll, makeTmp } from './helpers/tmp.mjs';

cleanupAfterAll();
const worlds = [];
const world = async (o) => { const w = await makeWorld({ plainKeys: true, ...o }); worlds.push(w); return w; };
after(async () => { for (const w of worlds) await closeWorld(w); });
const S = 'a'.repeat(64);
const headDir = (w, copy) => { const e = w.reserve.get('aria'); return join(w.storageRoots[copy], objectBase(e.agent_ref, e.head.seq, e.head.capsule_id)); };
const flipAllChunks = async (dir) => { for (const f of await readdir(join(dir, 'chunks'))) { const b = await readFile(join(dir, 'chunks', f)); b[b.length >> 1] ^= 0x80; await writeFile(join(dir, 'chunks', f), b); } };
const log = async (w) => (await readFile(join(w.dir, 'sanctuary/reserve/log/reserve.log.jsonl'), 'utf8')).trim().split('\n').map((l) => JSON.parse(l));
const woke = (w) => w.reserve.wake(wakeA(w));

describe('a missing or corrupt copy falls through to the next', () => {
  const damage = {
    'the whole capsule is missing from the first copy': async (w) => rm(headDir(w, 0), { recursive: true }),
    'a chunk is corrupt in the first copy': async (w) => flipAllChunks(headDir(w, 0)),
    'the header is garbage in the first copy': async (w) => writeFile(join(headDir(w, 0), 'capsule.json'), '{"not":"a header"}'),
    'the signature is missing from the first copy': async (w) => rm(join(headDir(w, 0), 'capsule.sig')),
    'the manifest was swapped in the first copy': async (w) => writeFile(join(headDir(w, 0), 'manifest.enc'), Buffer.alloc(64, 7)),
  };
  for (const [name, doDamage] of Object.entries(damage)) {
    test(`${name}: the wake succeeds from the second copy and the receipt says which copy failed`, async () => {
      const w = await world();
      await w.reserve.rest('aria');
      await doDamage(w);
      const out = await woke(w);
      assert.equal(w.reserve.state('aria'), 'active');
      assert.equal(out.receipt.copies.length, 2);
      assert.equal(out.receipt.copies[0].ok, false);
      assert.ok(['missing', 'integrity'].includes(out.receipt.copies[0].class), out.receipt.copies[0].class);
      assert.equal(out.receipt.copies[1].ok, true);
      assert.equal(out.receipt.detail.degraded_copies, 1);
      assert.ok((await log(w)).some((l) => l.event === 'copy_degraded'), 'logged');
      assert.match((await w.reserve.ask('aria', { text: 'when does the garden door open?', context: { door: 'a.example', session_ref: S } })).text, /nine in the morning/);
      assert.equal((await w.reserve.verifyChain('aria')).ok, true);
    });
  }

  test('a STALE copy (an older capsule\'s header under the current capsule\'s name) is never served as current', async () => {
    const w = await world();
    await w.reserve.rest('aria');
    const old = headDir(w, 0);
    const oldHeader = await readFile(join(old, 'capsule.json'));
    w.clock.advance(1000);
    await w.reserve.wake(wakeA(w));
    await w.reserve.rest('aria');
    assert.equal(w.reserve.get('aria').head.seq, 2);
    await writeFile(join(headDir(w, 0), 'capsule.json'), oldHeader); // rollback attempt
    const out = await w.reserve.wake(wakeA(w, { session: 'again' }));
    assert.equal(out.receipt.copies[0].ok, false);
    assert.equal(out.receipt.copies[0].class, 'integrity');
    assert.equal(out.receipt.copies[1].ok, true);
    assert.equal(out.receipt.capsule_seq, 2, 'the registry\'s head decides what is current, not the storage');
  });

  test('a capsule signed by someone else, put under the current name, is refused — the copy is skipped, not trusted', async () => {
    const w = await world();
    await w.reserve.rest('aria');
    const other = await world({ register: false });
    const otherPack = join(other.dir, 'pack-aria');
    const { createCapsule, generateOwnerKeys, generateX25519: gx } = await import('../../capsule-core/src/index.mjs');
    const o = generateOwnerKeys();
    const r = gx();
    const made = await createCapsule({ srcDir: otherPack, outDir: join(other.dir, 'forged'), agent: { slug: 'aria', name: 'Aria', born: '2026-11-28', lineage: ['x'] }, policy: { allow: ['core/**', 'memory/**', 'project-packs/**'] }, recipients: [{ type: 'x25519', kid: 'k', publicKey: r.publicKey }], ownerSecretKey: o.secretKey, refKey: Buffer.alloc(32, 1), seq: 1, previous: null });
    const target = headDir(w, 0);
    await rm(target, { recursive: true });
    await cp(made.dir, target, { recursive: true });
    const out = await woke(w);
    assert.equal(out.receipt.copies[0].class, 'integrity');
    assert.equal(out.receipt.copies[1].ok, true);
  });
});

describe('tampering with every copy: quarantined + alarm receipt, no wake', () => {
  test('flipped chunks in all copies ⇒ quarantined, a signed alarm receipt, no sandbox, no handle — and only the owner can clear it', async () => {
    const w = await world();
    await w.reserve.rest('aria');
    const backup = join(w.dir, 'backup-copies');
    await cp(join(w.dir, 'copies'), backup, { recursive: true });
    await flipAllChunks(headDir(w, 0));
    await flipAllChunks(headDir(w, 1));
    const gensBefore = await readdir(join(w.sandboxRoot, 'aria'));
    await assert.rejects(() => woke(w), (e) => {
      assert.equal(e.code, 'quarantined');
      assert.equal(e.details.receipt.type, 'quarantined');
      assert.equal(e.details.receipt.detail.reason, 'tamper');
      assert.deepEqual(verifyReceipt(e.details.receipt, { ownerPub: w.ownerKeys.publicKey }), { ok: true, trusted: true, sig_alg: e.details.receipt.spec === 'ohana-receipt/0.2' ? 'hybrid-ed25519-mldsa65' : 'ed25519', errors: [] });
      return true;
    });
    assert.equal(w.reserve.state('aria'), 'quarantined');
    assert.equal(w.reserve.publicView().agents[0].state, 'paused for care');
    assert.deepEqual(await readdir(join(w.sandboxRoot, 'aria')), gensBefore, 'no restored plaintext was left behind');
    assert.equal(w.reserve.get('aria').waking, undefined);
    const rs = await w.reserve.receipts('aria');
    assert.equal(rs.at(-1).type, 'quarantined');
    assert.equal(rs.filter((r) => r.type === 'woke').length, 0, 'no wake was recorded');
    assert.equal((await w.reserve.verifyChain('aria')).ok, true);
    // a quarantined agent accepts nothing
    await assert.rejects(() => woke(w), { code: 'agent_quarantined' });
    await assert.rejects(() => w.reserve.wake(w.reserve.makeWakeRequest({ agent: 'aria', from: { kind: 'owner', id: 'cli' }, hydrate: 'core' })), { code: 'agent_quarantined' });
    await assert.rejects(() => w.reserve.rest('aria'), { code: 'not_active' });
    await assert.rejects(() => w.reserve.ask('aria', { text: 'hi', context: {} }), { code: 'not_active' });
    // the owner repairs the copies and clears it
    await rm(join(w.dir, 'copies'), { recursive: true });
    await cp(backup, join(w.dir, 'copies'), { recursive: true });
    const cleared = await w.reserve.clear('aria', { to: 'resting', note: 'copies restored from my backup' });
    assert.equal(cleared.type, 'cleared');
    assert.equal(w.reserve.state('aria'), 'resting');
    assert.equal((await woke(w)).receipt.type, 'woke');
    assert.equal((await w.reserve.verifyChain('aria')).ok, true);
  });

  test('one good copy is enough to wake; no good copy and NO tampering (all missing) is "unavailable", not quarantine — state unchanged', async () => {
    const w = await world();
    await w.reserve.rest('aria');
    await rm(join(w.storageRoots[0], 'capsules'), { recursive: true });
    await rm(join(w.storageRoots[1], 'capsules'), { recursive: true });
    const before = JSON.stringify(w.reserve.get('aria'));
    const receiptsBefore = (await w.reserve.receipts('aria')).length;
    await assert.rejects(() => woke(w), { code: 'capsule_unavailable' });
    assert.equal(JSON.stringify(w.reserve.get('aria')), before, 'state unchanged, byte for byte');
    assert.equal((await w.reserve.receipts('aria')).length, receiptsBefore);
    assert.equal(w.reserve.state('aria'), 'resting');
  });

  test('the restored agent fails its probes ⇒ quarantined, NEVER active (probe failure after a verified drill is an alarm)', async () => {
    const engine = wrapEngine({ restoreCapsule: async (o, real) => {
      const r = await real(o);
      if (String(o.destDir).includes('ohana-drill-') || !r.ok) return r;
      return { ...r, ok: false, kept: true, report: { ...r.report, ok: false, probes: r.report.probes.map((p, i) => (i === 0 ? { ...p, ok: false } : p)), failures: [{ class: 'probe-failed', message: 'probe "identity" did not pass' }] } };
    } });
    const w = await world({ capsule: engine });
    assert.equal((await w.reserve.rest('aria')).type, 'rested', 'the drill passed (it restores through the same engine, unflipped)');
    await assert.rejects(() => woke(w), (e) => e.code === 'quarantined' && e.details.receipt.detail.reason === 'probes_failed');
    assert.equal(w.reserve.state('aria'), 'quarantined');
    assert.deepEqual(await readdir(join(w.sandboxRoot, 'aria')), ['g0001'], 'the restored files were removed');
    assert.notEqual(w.reserve.publicView().agents[0].state, 'awake');
  });

  test('a behaviour probe that the restored agent cannot answer ⇒ quarantined (the files matched, the agent did not)', async () => {
    const w = await world({ agent: { behavior_probes: [{ id: 'hours', text: 'when does the garden door open?', expect: ['nine in the morning'], scope: 'project' }] } });
    await w.reserve.rest('aria');
    const reg = JSON.parse(await readFile(join(w.dir, 'sanctuary/reserve/registry.json'), 'utf8'));
    reg.agents.aria.behavior_probes[0].expect = ['a sentence no restored memory contains'];
    await writeFile(join(w.dir, 'sanctuary/reserve/registry.json'), JSON.stringify(reg, null, 2));
    await assert.rejects(() => woke(w), { code: 'quarantined' });
    assert.equal(w.reserve.state('aria'), 'quarantined');
  });
});

describe('a wrong key is a refusal that changes nothing', () => {
  const sameSigningKeyOtherRecovery = (w) => {
    const wrong = generateX25519();
    const keys = new OwnerKeys({ publicKey: w.bundle.owner.publicKey, secretKey: w.bundle.owner.secretKey, recovery: { publicKey: wrong.publicKey, secretKey: wrong.secretKey } });
    return createReserve({
      dir: w.dir, ownerKeys: keys, refKey: w.refKey, clock: w.clock, tmpDir: w.tmpDir,
      storage: w.storageRoots.map((root, i) => createFsStorage({ root, name: `fs-${i}` })),
      runtimes: { local: createLocalRuntime({ sandboxRoot: w.sandboxRoot, scan: scanForSecrets, clock: w.clock }) },
    });
  };

  test('wrong decryption key ⇒ wrong_key; the registry entry, receipts, sandboxes and chain are byte-identical afterwards', async () => {
    const w = await world();
    await w.reserve.rest('aria');
    const entry = JSON.stringify(w.reserve.get('aria'));
    const receipts = await readFile(join(w.dir, 'sanctuary/reserve/receipts/aria.jsonl'), 'utf8');
    const gens = await readdir(join(w.sandboxRoot, 'aria'));
    const wrong = sameSigningKeyOtherRecovery(w);
    await assert.rejects(() => wrong.wake(wrong.makeWakeRequest({ agent: 'aria', door: 'a.example', face: 'aria', project: 'project:a.example', hydrate: 'project', session: 's' })), { code: 'wrong_key' });
    assert.equal(JSON.stringify(wrong.get('aria')), entry);
    assert.equal(await readFile(join(w.dir, 'sanctuary/reserve/receipts/aria.jsonl'), 'utf8'), receipts);
    assert.deepEqual(await readdir(join(w.sandboxRoot, 'aria')), gens);
    assert.equal(wrong.state('aria'), 'resting');
    assert.equal((await wrong.verifyChain('aria')).ok, true);
    assert.ok((await log(w)).some((l) => l.event === 'wake_failed' && l.code === 'wrong_key'));
    // the right key still works afterwards
    assert.equal((await woke(w)).receipt.type, 'woke');
  });

  test('a different OWNER (another signing key) cannot even open the registry', async () => {
    const w = await world();
    const stranger = await initKeys(await makeTmp('stranger-'));
    const r = createReserve({
      dir: w.dir, ownerKeys: stranger.ownerKeys, refKey: stranger.refKey, clock: w.clock, tmpDir: w.tmpDir,
      storage: w.storageRoots.map((root, i) => createFsStorage({ root, name: `fs-${i}` })),
      runtimes: { local: createLocalRuntime({ sandboxRoot: w.sandboxRoot, scan: scanForSecrets }) },
    });
    await assert.rejects(() => r.verifyChain('aria'), { code: 'owner_mismatch' });
    await assert.rejects(() => r.rest('aria'), { code: 'owner_mismatch' });
  });

  test('a passphrase opens the capsule on its own (any one valid credential is enough); a wrong passphrase is refused', async () => {
    const pdir = await makeTmp('pass-');
    const passFile = join(pdir, 'pass');
    await writeFile(passFile, 'correct horse battery staple, with feeling\n', { mode: 0o600 });
    const w = await makeWorld({ keyOpts: { passphraseFile: passFile } });
    worlds.push(w);
    await w.reserve.rest('aria');
    const { ownerKeys, refKey } = await loadKeys(w.dir, { passphraseFile: passFile });
    assert.equal(ownerKeys.hasPassphrase, true);
    const bad = join(pdir, 'bad');
    await writeFile(bad, 'not the passphrase at all, sorry\n', { mode: 0o600 });
    const mk = (pass) => {
      const keys = ownerKeysFromBundle(w, pass);
      return createReserve({ dir: w.dir, ownerKeys: keys, refKey, clock: w.clock, tmpDir: w.tmpDir, storage: w.storageRoots.map((root, i) => createFsStorage({ root, name: `fs-${i}` })), runtimes: { local: createLocalRuntime({ sandboxRoot: w.sandboxRoot, scan: scanForSecrets }) } });
    };
    const good = mk('correct horse battery staple, with feeling');
    assert.equal((await good.wake(good.makeWakeRequest({ agent: 'aria', from: { kind: 'owner', id: 'cli' }, hydrate: 'core' }))).receipt.type, 'woke');
    const wrong = mk('not the passphrase at all, sorry');
    await good.rest('aria');
    await assert.rejects(() => wrong.wake(wrong.makeWakeRequest({ agent: 'aria', from: { kind: 'owner', id: 'cli' }, hydrate: 'core' })), { code: 'wrong_key' });
  });
});

// an OwnerKeys with the world's real signing key but ONLY a passphrase (no recovery key)
function ownerKeysFromBundle(w, passphrase) {
  // the owner's SIGNING key alone (no recovery key): the Ed25519 half — and, for a hybrid (post-quantum) set, the ML-DSA-65 half beside it, so the identity matches the registry
  const kd = join(w.dir, 'sanctuary', 'keys');
  const ed = readFileSync(join(kd, 'owner-ed25519.pkcs8'));
  const sk = existsSync(join(kd, 'owner-mldsa65.pkcs8')) ? loadHybridOwnerKey({ ed25519: ed, mldsa65: readFileSync(join(kd, 'owner-mldsa65.pkcs8')) }) : loadOwnerSecretKey(ed);
  return new OwnerKeys({ publicKey: publicKeyOf(sk), secretKey: sk, recovery: null, passphrase });
}

describe('adoption: a capsule already in storage is accepted only after a clean-host drill', () => {
  const newMachine = async (w, dirName) => {
    const dir2 = await makeTmp(dirName);
    const r = createReserve({
      dir: dir2, ownerKeys: w.ownerKeys, refKey: w.refKey, clock: w.clock, tmpDir: join(dir2, 'tmp'),
      storage: w.storageRoots.map((root, i) => createFsStorage({ root, name: `fs-${i}` })),
      runtimes: { local: createLocalRuntime({ sandboxRoot: join(dir2, 'sanctuary', 'sandboxes'), scan: scanForSecrets, clock: w.clock }) },
    });
    return { r, dir2 };
  };

  test('on a new machine with the owner\'s keys, the agent is adopted (resting, verified by a passing restore drill) and wakes', async () => {
    const w = await world();
    const rested = await w.reserve.rest('aria');
    const head = w.reserve.get('aria').head;
    const { r } = await newMachine(w, 'machine2-');
    const e = await r.register({ slug: 'aria', name: 'Aria', emoji: '🌺', role: 'door steward', state: 'resting', head, doors: ['a.example'], faces: ['aria'], lineage: ['shaka', 'sysadmin', 'aria'] });
    assert.equal(e.state, 'resting');
    assert.equal(e.agent_ref, w.reserve.get('aria').agent_ref);
    assert.ok(e.last_restore_verified_at, 'the adoption drill passed');
    const rs = await r.receipts('aria');
    assert.equal(rs.length, 1);
    assert.equal(rs[0].type, 'drill');
    assert.equal(rs[0].drill.kind, 'restore');
    assert.equal(rs[0].detail.adopted, true);
    assert.equal(rs[0].capsule_id, rested.capsule_id);
    assert.equal((await r.verifyChain('aria')).ok, true);
    const out = await r.wake(r.makeWakeRequest({ agent: 'aria', door: 'a.example', face: 'aria', project: 'project:a.example', hydrate: 'project', session: 'x' }));
    assert.equal(out.receipt.type, 'woke');
    assert.match((await r.ask('aria', { text: 'when does the garden door open?', context: { door: 'a.example', session_ref: S } })).text, /nine in the morning/);
  });

  test('refused — and nothing registered — when the head does not exist, or the keys are wrong', async () => {
    const w = await world();
    await w.reserve.rest('aria');
    const head = w.reserve.get('aria').head;
    const { r } = await newMachine(w, 'machine3-');
    await assert.rejects(() => r.register({ slug: 'aria', name: 'Aria', state: 'resting', head: { capsule_id: 'e'.repeat(64), seq: 7 } }), { code: 'adopt_failed' });
    await assert.rejects(() => r.register({ slug: 'aria', name: 'Aria', state: 'resting', head: { capsule_id: 'zz', seq: 1 } }), { code: 'bad_agent' });
    assert.deepEqual(r.list(), []);
    const stranger = await initKeys(await makeTmp('stranger2-'));
    const dir4 = await makeTmp('machine4-');
    const r4 = createReserve({ dir: dir4, ownerKeys: stranger.ownerKeys, refKey: stranger.refKey, clock: w.clock, tmpDir: join(dir4, 'tmp'), storage: w.storageRoots.map((root, i) => createFsStorage({ root, name: `fs-${i}` })), runtimes: { local: createLocalRuntime({ sandboxRoot: join(dir4, 'sanctuary', 'sandboxes'), scan: scanForSecrets }) } });
    await assert.rejects(() => r4.register({ slug: 'aria', name: 'Aria', state: 'resting', head }), { code: 'adopt_failed' });
    assert.deepEqual(r4.list(), []);
  });
});

describe('retirement and illegal transitions', () => {
  test('retire needs the owner\'s approval, is terminal, and keeps lineage and receipts', async () => {
    const w = await world();
    await assert.rejects(() => w.reserve.retire('aria', { approval: { by: 'owner' } }), { code: 'illegal_transition' }, 'an awake agent cannot retire');
    await w.reserve.rest('aria');
    await assert.rejects(() => w.reserve.retire('aria'), { code: 'bad_approval' });
    await assert.rejects(() => w.reserve.retire('aria', { approval: { by: 'policy' } }), { code: 'bad_approval' });
    const r = await w.reserve.retire('aria', { approval: { by: 'owner' } });
    assert.equal(r.type, 'retired');
    assert.equal(w.reserve.state('aria'), 'retired');
    assert.equal(w.reserve.publicView().agents[0].state, 'retired');
    assert.deepEqual(w.reserve.publicView().agents[0].lineage_root, 'shaka');
    await assert.rejects(() => woke(w), { code: 'agent_retired' });
    await assert.rejects(() => w.reserve.rest('aria'), { code: 'not_active' });
    await assert.rejects(() => w.reserve.quarantine('aria'), { code: 'illegal_transition' });
    assert.equal((await w.reserve.verifyChain('aria')).ok, true);
  });

  test('every illegal transition is an error AND is logged', async () => {
    const w = await world();
    await assert.rejects(() => w.reserve.cool('aria'), { code: 'illegal_transition' });
    const lines = (await log(w)).filter((l) => l.event === 'illegal_transition');
    assert.equal(lines.length, 1);
    assert.deepEqual([lines[0].from, lines[0].to], ['active', 'cold']);
  });

  test('resting → cold → waking works like resting → waking', async () => {
    const w = await world();
    await w.reserve.rest('aria');
    assert.equal(await w.reserve.cool('aria'), 'cold');
    assert.equal(w.reserve.publicView().agents[0].state, 'asleep (cold)');
    const out = await woke(w);
    assert.equal(out.receipt.type, 'woke');
    assert.equal(w.reserve.state('aria'), 'active');
  });
});

