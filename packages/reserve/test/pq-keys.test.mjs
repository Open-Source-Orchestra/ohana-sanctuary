// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// The Reserve is post-quantum ready (law L26): a NEW key set is the hybrid bundle (nine files), its public identity is the owner_id, every capsule it
// seals is ohana-capsule/0.2 with a HYBRID private wrap (never x25519 alone), every receipt is ohana-receipt/0.2 (both halves), and every consent it
// signs is hybrid — while a classical five-file set still loads and keeps working, and a classical consent record is accepted as `legacy`, said so.
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { initKeys, loadKeys, KEY_FILES, CLASSICAL_FILES, PQ_FILES, keysDir, OwnerKeys } from '../src/keys.mjs';
import { signConsent, checkConsent } from '../src/adapters/storage-swarm.mjs';
import { signFilecoinConsent, checkFilecoinConsent } from '../src/adapters/storage-filecoin.mjs';
import { signCloudConsent, checkCloudConsent } from '../src/adapters/storage-object.mjs';
import { buildReceipt, verifyReceipt, verifyReceiptChain, RECEIPT_SPEC, RECEIPT_SPEC_02 } from '../src/receipts.mjs';
import { generateOwnerKeys, generateX25519, generateHybridRecipient, pqAvailable, HYBRID_WRAP_TYPE, HYBRID_SIG_ALG, SPEC_02 } from '../../capsule-core/src/index.mjs';
import { makeWorld, closeWorld } from './helpers/world.mjs';
import { cleanupAfterAll, makeTmp } from './helpers/tmp.mjs';

cleanupAfterAll();
const worlds = [];
after(async () => { for (const w of worlds) await closeWorld(w); });
const REF = 'AbCdEfGhIjKlMnOpQrStUv';

describe('post-quantum keys in the Reserve (law L26)', { skip: pqAvailable() ? false : 'this Node has no ML-KEM-768 / ML-DSA-65' }, () => {
  test('initKeys writes the hybrid set by default: nine 0600 files; publicKey is the owner_id, anchor the public bundle; a second run loads the same bundle', async () => {
    const dir = await makeTmp('pq-keys-');
    const a = await initKeys(dir);
    assert.equal(a.created, true); assert.equal(a.pq, true);
    assert.deepEqual([...a.files].sort(), [...CLASSICAL_FILES, ...PQ_FILES].sort());
    assert.deepEqual((await readdir(keysDir(dir))).sort(), Object.values(KEY_FILES).sort());
    assert.equal(a.ownerKeys.pq, true); assert.equal(a.ownerKeys.sigAlg, HYBRID_SIG_ALG);
    assert.equal(a.ownerKeys.publicKey.length, 48); assert.ok(a.ownerKeys.publicKey.startsWith('oid1:'), 'the owner_id is typed by its shape (PAʻA PQ-1)');
    assert.deepEqual(Object.keys(a.ownerKeys.anchor).sort(), ['ed25519_pub', 'mldsa65_pub']);
    assert.equal(a.ownerKeys.ownerKeys.ed25519_pub, (await readFile(join(keysDir(dir), KEY_FILES.ownerPub), 'utf8')).trim(), 'owner-ed25519.pub is the classical half; the identity is derived');
    assert.equal(a.ownerKeys.ownerKeys.mldsa65_pub, (await readFile(join(keysDir(dir), KEY_FILES.ownerMldsaPub), 'utf8')).trim());
    assert.deepEqual(a.ownerKeys.recoveryKeys && Object.keys(a.ownerKeys.recoveryKeys).sort(), ['mlkem768_pub', 'x25519_pub']);
    const b = await initKeys(dir);
    assert.equal(b.created, false); assert.equal(b.ownerKeys.publicKey, a.ownerKeys.publicKey); assert.deepEqual(b.ownerKeys.anchor, a.ownerKeys.anchor);
    const c = await loadKeys(dir);
    assert.equal(c.ownerKeys.publicKey, a.ownerKeys.publicKey); assert.equal(c.ownerKeys.pq, true);
    // the private wrap of every capsule is the hybrid type — never x25519 alone (law L26 i)
    assert.deepEqual(a.ownerKeys.createRecipients().map((r) => r.type), [HYBRID_WRAP_TYPE]);
    assert.deepEqual(a.ownerKeys.openers().map((o) => o.type), [HYBRID_WRAP_TYPE]);
    // no secret shows in text
    const text = JSON.stringify(a.ownerKeys) + String(a.ownerKeys) + (await import('node:util')).inspect(a.ownerKeys);
    for (const s of a.ownerKeys.secretStrings()) assert.ok(!text.includes(s));
    assert.ok(a.ownerKeys.secretStrings().length >= 16, 'both halves of both keys, as PKCS#8, raw tail and seed');
  });

  test('pq: false writes the classical five; a classical directory loads as before (pq false, Ed25519 identity); a half-written post-quantum set is refused, never completed', async () => {
    const dir = await makeTmp('classic-keys-');
    const a = await initKeys(dir, { pq: false });
    assert.equal(a.pq, false); assert.deepEqual([...a.files].sort(), [...CLASSICAL_FILES].sort());
    assert.equal(a.ownerKeys.pq, false); assert.equal(a.ownerKeys.sigAlg, 'ed25519'); assert.equal(a.ownerKeys.anchor, a.ownerKeys.publicKey);
    assert.deepEqual(a.ownerKeys.createRecipients().map((r) => r.type), ['x25519']);
    const b = await loadKeys(dir); assert.equal(b.ownerKeys.pq, false); assert.equal(b.ownerKeys.publicKey, a.ownerKeys.publicKey);
    // one post-quantum file beside a classical set = a half-written upgrade: refused
    const { writeFile } = await import('node:fs/promises');
    await writeFile(join(keysDir(dir), KEY_FILES.ownerMldsaPub), 'x\n', { mode: 0o600 });
    await assert.rejects(loadKeys(dir), (e) => e.code === 'keys_incomplete');
    await assert.rejects(initKeys(dir), (e) => e.code === 'keys_incomplete');
    await rm(join(keysDir(dir), KEY_FILES.ownerMldsaPub));
    assert.equal((await loadKeys(dir)).ownerKeys.pq, false);
  });

  test('OwnerKeys refuses a mismatched pair: a hybrid owner with a classical recovery key, or the reverse (a post-quantum owner never holds a classical-only private wrap)', () => {
    const pq = generateOwnerKeys({ pq: true }); const ed = generateOwnerKeys(); const x = generateX25519();
    assert.throws(() => new OwnerKeys({ publicKey: pq.publicKey, secretKey: pq.secretKey, recovery: { publicKey: x.publicKey, secretKey: x.secretKey } }), (e) => e.code === 'bad_keys' && /law L26/.test(e.message));
    const hr = generateHybridRecipient();
    assert.throws(() => new OwnerKeys({ publicKey: ed.publicKey, secretKey: ed.secretKey, recovery: { publicKey: hr.keys.x25519_pub, secretKey: hr.secretKey } }), (e) => e.code === 'bad_keys');
    const ok = new OwnerKeys({ publicKey: pq.publicKey, secretKey: pq.secretKey, recovery: { publicKey: hr.keys.x25519_pub, secretKey: hr.secretKey } });
    assert.equal(ok.pq, true); assert.equal(ok.recoveryPublicKey, hr.keys.x25519_pub);
  });

  test('a Reserve on hybrid keys seals an ohana-capsule/0.2 capsule with ONE hybrid wrap, writes ohana-receipt/0.2 receipts that verify only with both halves, and the registry owner_pub is the owner_id', async () => {
    const w = await makeWorld(); worlds.push(w);
    assert.equal(w.ownerKeys.pq, true, 'the world helper takes initKeys\' default: hybrid');
    const r = await w.reserve.rest('aria');
    assert.equal(r.type, 'rested', JSON.stringify(r).slice(0, 200));
    const registry = JSON.parse(await readFile(join(w.dir, 'sanctuary', 'reserve', 'registry.json'), 'utf8'));
    assert.equal(registry.owner_pub, w.ownerKeys.publicKey, 'the registry names the owner_id');
    const head = registry.agents.aria.head;
    assert.equal(r.capsule_id, head.capsule_id);
    // the sealed capsule, read from the first storage copy: ohana-capsule/0.2, one hybrid wrap, no x25519 wrap
    const prefix = `capsules/${registry.agents.aria.agent_ref}/${head.seq}-${head.capsule_id}/`;
    const headerBytes = await w.storage[0].get(prefix + 'capsule.json');
    const hdr = JSON.parse(Buffer.from(headerBytes).toString('utf8'));
    assert.equal(hdr.spec, SPEC_02); assert.equal(hdr.sig_alg, HYBRID_SIG_ALG); assert.equal(hdr.owner_id, w.ownerKeys.publicKey);
    assert.deepEqual(hdr.wrapped_keys.map((x) => x.type), [HYBRID_WRAP_TYPE], 'one hybrid wrap, never x25519 alone');
    const lines = (await readFile(join(w.dir, 'sanctuary', 'reserve', 'receipts', 'aria.jsonl'), 'utf8')).trim().split('\n').map((l) => JSON.parse(l));
    assert.ok(lines.length >= 1);
    for (const rc of lines) { assert.equal(rc.spec, RECEIPT_SPEC_02); assert.equal(rc.sig_alg, HYBRID_SIG_ALG); assert.equal(rc.signer, w.ownerKeys.publicKey); assert.equal(rc.sig.length, 4498); }
    const chain = verifyReceiptChain(lines, { ownerPub: w.ownerKeys.publicKey, agentRef: registry.agents.aria.agent_ref });
    assert.equal(chain.ok, true, JSON.stringify(chain.errors)); assert.equal(chain.trusted, true); assert.equal(chain.pq, true);
    assert.equal(verifyReceiptChain(lines, { ownerPub: w.ownerKeys.anchor, agentRef: registry.agents.aria.agent_ref }).trusted, true, 'the bundle anchors the chain too');
    const raw = Buffer.from(lines[0].sig, 'base64url'); raw[64 + 5] ^= 1;
    const bad = verifyReceipt({ ...lines[0], sig: raw.toString('base64url') }, { ownerPub: w.ownerKeys.publicKey });
    assert.equal(bad.ok, false); assert.deepEqual(bad.errors.map((e) => e.code), ['bad_signature']); assert.match(bad.errors[0].message, /ml-dsa-65 FAILED/);
    // the Reserve's own chain check anchors by the bundle (legacy accepted) and reports pq
    const own = await w.reserve.verifyChain('aria'); assert.equal(own.ok, true); assert.equal(own.trusted, true); assert.equal(own.pq, true);
    // PQ-2: acceptLegacy lives in the registry — default true; keys-upgrade --done (setAcceptLegacy(false)) closes the classical door, a classical set has none
    assert.equal(w.reserve.acceptLegacy, true);
    assert.deepEqual(await w.reserve.setAcceptLegacy(false), { accept_legacy: false }); assert.equal(w.reserve.acceptLegacy, false);
    assert.equal(JSON.parse(await readFile(join(w.dir, 'sanctuary', 'reserve', 'registry.json'), 'utf8')).accept_legacy, false);
    const closed = await w.reserve.verifyChain('aria'); assert.equal(closed.trusted, true, 'a 0.2 chain is untouched by the policy');
    const d = await w.reserve.drill('aria'); assert.equal(d.drill?.ok, true, 'the Reserve still verifies and restores its own 0.2 capsule with the door closed (the anchor is then the owner_id alone): ' + JSON.stringify(d).slice(0, 200));
    await assert.rejects(w.reserve.setAcceptLegacy('yes'), (e) => e.code === 'bad_options');
    assert.deepEqual(await w.reserve.setAcceptLegacy(true), { accept_legacy: true }); assert.equal('accept_legacy' in JSON.parse(await readFile(join(w.dir, 'sanctuary', 'reserve', 'registry.json'), 'utf8')), false, 'reopened = the field is gone (default true)');
  });

  test('where the two lanes met: a FORGETTABLE agent of a hybrid Reserve gets a HYBRID shred key (two 0600 files), its capsule is wrapped for that one key as hybrid-x25519-mlkem768 (never x25519 alone, law L26 i), it wakes and rests, and destroying the key destroys both files', async () => {
    const { createThirdsStorage, createMemStorage, agentKeysDir, hasAgentShredKey, SHRED_KID } = await import('../src/index.mjs').then(async (m) => ({ ...m, ...(await import('../src/keys.mjs')) }));
    const mem = (id) => createMemStorage({ id });
    const thirds = createThirdsStorage({ triangle: { swarm: mem('swarm'), filecoin: mem('filecoin'), third: mem('storj') }, mirrors: [mem('disk')] });
    const G = generateOwnerKeys(); const W = generateOwnerKeys();
    const w = await makeWorld({ storageOverride: () => [thirds, mem('beside')], agent: { forgettable: true, holders: { agent: G.publicKey, witness: W.publicKey } } }); worlds.push(w);
    assert.equal(w.ownerKeys.pq, true);
    const e = w.reserve.get('aria');
    assert.equal(e.shred_key.kid, SHRED_KID); assert.match(e.shred_key.publicKey, /^[A-Za-z0-9_-]{43}$/); assert.equal(typeof e.shred_key.mlkem768_pub, 'string', 'the ML-KEM-768 half rides in the registry too');
    const { stat } = await import('node:fs/promises');
    for (const f of ['aria.x25519.pkcs8', 'aria.mlkem768.pkcs8']) assert.equal(((await stat(join(agentKeysDir(w.dir), f))).mode & 0o777), 0o600, f);
    const r = await w.reserve.rest('aria'); assert.equal(r.type, 'rested', JSON.stringify(r).slice(0, 300));
    const registry = JSON.parse(await readFile(join(w.dir, 'sanctuary', 'reserve', 'registry.json'), 'utf8'));
    const head = registry.agents.aria.head; const prefix = `capsules/${registry.agents.aria.agent_ref}/${head.seq}-${head.capsule_id}/`;
    const hdr = JSON.parse(Buffer.from(await thirds.get(prefix + 'capsule.json')).toString('utf8'));
    assert.equal(hdr.spec, SPEC_02); assert.deepEqual(hdr.wrapped_keys.map((k) => [k.kid, k.type]), [[SHRED_KID, HYBRID_WRAP_TYPE]], 'one recipient: the agent\'s hybrid shred key');
    const out = await w.reserve.wake(w.reserve.makeWakeRequest({ agent: 'aria', door: 'a.example', face: 'aria', project: 'project:a.example', hydrate: 'project', session: 's-1' }));
    assert.equal(out.receipt.wake.hydrate, 'project', 'the hybrid shred key opens the capsule');
    await w.reserve.rest('aria'); assert.equal(w.reserve.state('aria'), 'resting');
    // the steward's forget share is HYBRID (signed by the owner bundle, signer = owner_id); a classical share by the owner's Ed25519 half alone is not the steward's (typed by shape)
    const { signForgetShare, checkForgetShares, FORGET_ROLES } = await import('../src/forget.mjs');
    const id = 'ab'.repeat(16); const nowIso = () => new Date(w.clock.now()).toISOString();
    const steward = { publicKey: w.ownerKeys.publicKey, secretKey: w.ownerKeys.signer().secretKey };
    const sS = signForgetShare({ agentRef: w.ref, role: 'steward', requestId: id, keys: steward, now: nowIso });
    assert.equal(sS.alg, HYBRID_SIG_ALG); assert.equal(sS.signer, w.ownerKeys.publicKey); assert.deepEqual(sS.signer_keys, w.ownerKeys.ownerKeys); assert.equal(sS.sig.length, 4498);
    const sG = signForgetShare({ agentRef: w.ref, role: 'agent', requestId: id, keys: { publicKey: G.publicKey, secretKey: G.secretKey }, now: nowIso });
    const sW = signForgetShare({ agentRef: w.ref, role: 'witness', requestId: id, keys: { publicKey: W.publicKey, secretKey: W.secretKey }, now: nowIso });
    const holders = { steward: w.ownerKeys.publicKey, agent: G.publicKey, witness: W.publicKey };
    assert.deepEqual(checkForgetShares({ shares: [sS, sG, sW], holders, agentRef: w.ref, nowMs: w.clock.now() }), { ok: true, request_id: id, by: [...FORGET_ROLES] });
    const classicalSteward = signForgetShare({ agentRef: w.ref, role: 'steward', requestId: id, keys: { publicKey: w.ownerKeys.ownerKeys.ed25519_pub, secretKey: w.ownerKeys.signer().secretKey.ed25519 }, now: nowIso });
    assert.equal(checkForgetShares({ shares: [classicalSteward, sG, sW], holders, agentRef: w.ref, nowMs: w.clock.now() }).reason, 'share_not_by_holder', 'the Ed25519 half alone is not the hybrid steward');
    const raw = Buffer.from(sS.sig, 'base64url'); raw[64 + 7] ^= 1;
    assert.equal(checkForgetShares({ shares: [{ ...sS, sig: raw.toString('base64url') }, sG, sW], holders, agentRef: w.ref, nowMs: w.clock.now() }).reason, 'share_signature_invalid', 'one flipped ML-DSA bit: both halves must verify');
    const pending = await w.reserve.forget('aria', { shares: [sS, sG, sW] }); assert.equal(pending.type, 'forget_pending');
    const cancel = signForgetShare({ agentRef: w.ref, role: 'steward', requestId: id, action: 'cancel', keys: steward, now: nowIso });
    const back = await w.reserve.cancelForget('aria', { share: cancel }); assert.equal(back.type, 'forget_cancelled'); assert.equal(w.reserve.state('aria'), 'resting');
    const { destroyAgentShredKey } = await import('../src/keys.mjs');
    assert.deepEqual(await destroyAgentShredKey(w.dir, 'aria'), { kid: SHRED_KID, destroyed: true });
    assert.equal(await hasAgentShredKey(w.dir, 'aria'), false);
    await assert.rejects(stat(join(agentKeysDir(w.dir), 'aria.mlkem768.pkcs8')), { code: 'ENOENT' }, 'both halves are gone');
    await assert.rejects(w.reserve.drill('aria'), (err) => err.code === 'no_shred_key');
  });

  test('receipts: a classical chain may step to hybrid (an upgraded owner, anchored by the bundle); never back; the upgraded owner\'s old receipts are `legacy`', () => {
    const pq = generateOwnerKeys({ pq: true });
    const edKey = pq.secretKey.ed25519; const edPub = pq.keys.ed25519_pub;
    const f = (seq, prev, type = 'drill') => ({ type, agent_ref: REF, seq, ts: `2026-12-21T08:00:0${seq}Z`, prev, capsule_id: 'c'.repeat(64), capsule_seq: seq, copies: [] });
    const r1 = buildReceipt(f(1, null, 'rested'), { secretKey: edKey, signer: edPub });
    const r2 = buildReceipt(f(2, r1.id), { secretKey: pq.secretKey, signer: pq.publicKey });
    assert.equal(r1.spec, RECEIPT_SPEC); assert.equal(r2.spec, RECEIPT_SPEC_02);
    const v1 = verifyReceipt(r1, { ownerPub: pq.keys }); assert.equal(v1.ok, true); assert.equal(v1.legacy, true); assert.equal(v1.sig_alg, 'ed25519');
    assert.equal(verifyReceipt(r1, { ownerPub: edPub }).legacy, undefined, 'under its own Ed25519 key a classical receipt is simply classical — the word legacy is for a hybrid anchor');
    // PQ-1: the owner_id (typed by its shape) anchors no classical receipt — signer_mismatch, never a classical-only pass; an Ed25519 key anchors no 0.2 receipt
    const under = verifyReceipt(r1, { ownerPub: pq.publicKey }); assert.equal(under.ok, false, 'the owner_id alone does not anchor a classical receipt'); assert.deepEqual(under.errors.map((e) => e.code), ['signer_mismatch']); assert.match(under.errors[0].message, /not vouched for by a hybrid owner_id/);
    const edUnder = verifyReceipt(r2, { ownerPub: edPub }); assert.deepEqual(edUnder.errors.map((e) => e.code), ['signer_mismatch']); assert.match(edUnder.errors[0].message, /Ed25519 key anchors no post-quantum/);
    assert.equal(verifyReceipt(r2, { ownerPub: pq.publicKey }).trusted, true); assert.equal(verifyReceipt(r2, { ownerPub: pq.keys }).trusted, true);
    // PQ-2: with acceptLegacy: false the bundle refuses the pre-upgrade receipt (legacy_refused) and still trusts the 0.2 one
    const refused = verifyReceipt(r1, { ownerPub: pq.keys, acceptLegacy: false }); assert.equal(refused.ok, false); assert.deepEqual(refused.errors.map((e) => e.code), ['legacy_refused']); assert.equal(refused.legacy, undefined);
    assert.equal(verifyReceipt(r2, { ownerPub: pq.keys, acceptLegacy: false }).trusted, true);
    assert.throws(() => verifyReceipt(r1, { ownerPub: pq.keys, acceptLegacy: 'no' }), (e) => e.code === 'bad_options');
    const chain = verifyReceiptChain([r1, r2], { ownerPub: pq.keys, agentRef: REF }); assert.equal(chain.ok, true, JSON.stringify(chain.errors)); assert.equal(chain.pq, true);
    const chainClosed = verifyReceiptChain([r1, r2], { ownerPub: pq.keys, agentRef: REF, acceptLegacy: false }); assert.equal(chainClosed.ok, false); assert.deepEqual(chainClosed.errors.map((e) => e.code), ['legacy_refused']);
    assert.equal(verifyReceiptChain([r1, r2], { ownerPub: pq.publicKey, agentRef: REF }).ok, false, 'the owner_id alone cannot anchor the pre-upgrade head of the chain');
    const r3 = buildReceipt(f(3, r2.id), { secretKey: edKey, signer: edPub });
    const down = verifyReceiptChain([r1, r2, r3], { ownerPub: pq.keys, agentRef: REF });
    assert.ok(down.errors.some((e) => e.code === 'downgraded'));
    // a 0.2 receipt with a bundle whose hash is not the signer is malformed, and a bundle anchor that is not a bundle is a junk anchor; so is an owner_id with a bad digest, or a 0.2 receipt whose signer lacks the prefix
    const forged = { ...r2, signer_keys: { ...r2.signer_keys, mldsa65_pub: generateOwnerKeys({ pq: true }).keys.mldsa65_pub } };
    assert.ok(verifyReceipt(forged, { ownerPub: pq.publicKey }).errors.some((e) => e.code === 'bad_signer'));
    assert.ok(verifyReceipt({ ...r2, signer: r2.signer.slice(5) }, { ownerPub: pq.publicKey }).errors.some((e) => e.code === 'bad_signer'), 'a 0.2 signer is an owner_id "oid1:…"');
    assert.throws(() => verifyReceipt(r2, { ownerPub: { ed25519_pub: edPub } }), (e) => e.code === 'bad_trust_anchor');
    assert.throws(() => verifyReceipt(r2, { ownerPub: 'oid1:' + 'x'.repeat(43) }), (e) => e.code === 'bad_trust_anchor');
  });

  test('consent: a hybrid owner signs hybrid records (both halves must verify); the gate\'s anchor is typed by shape — a classical record is `legacy` ONLY under the upgraded owner\'s BUNDLE (refused with acceptLegacy: false), never under a bare owner_id; a hybrid record with one bad half is refused; a runtime-less bundle is a malformed record', () => {
    const pq = generateOwnerKeys({ pq: true }); const ed = generateOwnerKeys();
    const owner = { publicKey: pq.publicKey, secretKey: pq.secretKey };
    const legacy = { publicKey: ed.publicKey, secretKey: ed.secretKey };
    const upgraded = { publicKey: pq.keys.ed25519_pub, secretKey: pq.secretKey.ed25519 }; // the same owner BEFORE the upgrade: its Ed25519 half alone
    const cases = [
      ['swarm', () => signConsent({ agentRef: REF, artistChoice: 'public', noTakedownAck: true, ownerKeys: owner }), (record, ownerPub, acceptLegacy) => checkConsent({ record, ownerPub, agentRef: REF, artistChoice: 'public', ...(acceptLegacy === undefined ? {} : { acceptLegacy }) }), (k) => signConsent({ agentRef: REF, artistChoice: 'public', noTakedownAck: true, ownerKeys: k })],
      ['filecoin', () => signFilecoinConsent({ agentRef: REF, ownerKeys: owner }), (record, ownerPub, acceptLegacy) => checkFilecoinConsent({ record, ownerPub, agentRef: REF, choice: 'ciphertext-copy', chain: 'calibration', ...(acceptLegacy === undefined ? {} : { acceptLegacy }) }), (k) => signFilecoinConsent({ agentRef: REF, ownerKeys: k })],
      ['cloud', () => signCloudConsent({ agentRef: REF, provider: 's3', account: 'acct', ownerKeys: owner }), (record, ownerPub, acceptLegacy) => checkCloudConsent({ record, ownerPub, agentRef: REF, choice: 'ciphertext-copy', provider: 's3', account: 'acct', exposure: 'private-cloud', ...(acceptLegacy === undefined ? {} : { acceptLegacy }) }), (k) => signCloudConsent({ agentRef: REF, provider: 's3', account: 'acct', ownerKeys: k })],
    ];
    for (const [name, sign, check, signWith] of cases) {
      const rec = sign();
      assert.equal(rec.sig_alg, HYBRID_SIG_ALG, name); assert.deepEqual(rec.owner_keys, pq.keys, name); assert.equal(rec.owner_pub, pq.publicKey, name); assert.equal(rec.sig.length, 4498, name);
      assert.deepEqual(check(rec, pq.publicKey), { ok: true, sig_alg: HYBRID_SIG_ALG, legacy: false }, name);
      assert.deepEqual(check(rec, pq.keys), { ok: true, sig_alg: HYBRID_SIG_ALG, legacy: false }, `${name}: the bundle anchors the hybrid record too`);
      assert.equal(check(rec, pq.keys.ed25519_pub).reason, 'consent_not_by_owner', `${name}: an Ed25519 key anchors no hybrid record`);
      const raw = Buffer.from(rec.sig, 'base64url');
      for (const off of [2, 64 + 9]) { const b = Buffer.from(raw); b[off] ^= 1; assert.equal(check({ ...rec, sig: b.toString('base64url') }, pq.publicKey).reason, 'consent_signature_invalid', `${name} half at ${off}`); }
      assert.equal(check({ ...rec, owner_keys: { ...rec.owner_keys, ed25519_pub: ed.publicKey } }, pq.publicKey).reason, 'consent_not_by_owner', `${name}: a bundle whose hash is not owner_pub`);
      assert.equal(check({ ...rec, sig_alg: 'ed25519' }, pq.publicKey).reason, 'consent_record_malformed', name);
      // a classical record of a classical owner: plain, not "legacy" (the word is for a hybrid anchor)
      const old = signWith(legacy);
      assert.equal(old.sig_alg, undefined, name); assert.equal(old.sig.length, 86, name);
      assert.deepEqual(check(old, ed.publicKey), { ok: true, sig_alg: 'ed25519', legacy: false }, `${name}: a classical Reserve reads its own classical record`);
      assert.equal(check(old, pq.publicKey).reason, 'consent_not_by_owner', `${name}: a stranger's classical record is not a hybrid owner's consent`);
      // a classical record signed BEFORE the upgrade by the same owner: under the bare owner_id it is consent_not_by_owner (the ML-DSA half cannot be consulted); under the BUNDLE it is legacy: true — until acceptLegacy: false
      const pre = signWith(upgraded);
      assert.equal(check(pre, pq.publicKey).reason, 'consent_not_by_owner', `${name}: an owner_id vouches for no classical record (PQ-1)`);
      assert.deepEqual(check(pre, pq.keys), { ok: true, sig_alg: 'ed25519', legacy: true }, `${name}: the bundle accepts its own pre-upgrade record, and says so`);
      assert.equal(check(pre, pq.keys, false).reason, 'consent_legacy_refused', `${name}: keys-upgrade --done closes the door (PQ-2)`);
      assert.deepEqual(check(rec, pq.keys, false), { ok: true, sig_alg: HYBRID_SIG_ALG, legacy: false }, `${name}: the hybrid record is untouched by the policy`);
      assert.equal(check({ ...old, owner_keys: pq.keys }, ed.publicKey).reason, 'consent_record_malformed', `${name}: owner_keys without sig_alg`);
      assert.equal(check(rec, 'not-a-key').reason, 'owner_pub_malformed', `${name}: a junk anchor is no anchor`);
      assert.equal(check(rec, '').reason, 'owner_pub_missing', name);
    }
  });
});

