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
    assert.equal(a.ownerKeys.publicKey.length, 43);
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
  });

  test('receipts: a classical chain may step to hybrid (an upgraded owner, anchored by the bundle); never back; the upgraded owner\'s old receipts are `legacy`', () => {
    const pq = generateOwnerKeys({ pq: true });
    const edKey = pq.secretKey.ed25519; const edPub = pq.keys.ed25519_pub;
    const f = (seq, prev, type = 'drill') => ({ type, agent_ref: REF, seq, ts: `2026-12-21T08:00:0${seq}Z`, prev, capsule_id: 'c'.repeat(64), capsule_seq: seq, copies: [] });
    const r1 = buildReceipt(f(1, null, 'rested'), { secretKey: edKey, signer: edPub });
    const r2 = buildReceipt(f(2, r1.id), { secretKey: pq.secretKey, signer: pq.publicKey });
    assert.equal(r1.spec, RECEIPT_SPEC); assert.equal(r2.spec, RECEIPT_SPEC_02);
    const v1 = verifyReceipt(r1, { ownerPub: pq.keys }); assert.equal(v1.ok, true); assert.equal(v1.legacy, true); assert.equal(v1.sig_alg, 'ed25519');
    assert.equal(verifyReceipt(r1, { ownerPub: pq.publicKey }).ok, false, 'the owner_id alone does not anchor a classical receipt');
    const chain = verifyReceiptChain([r1, r2], { ownerPub: pq.keys, agentRef: REF }); assert.equal(chain.ok, true, JSON.stringify(chain.errors)); assert.equal(chain.pq, true);
    const r3 = buildReceipt(f(3, r2.id), { secretKey: edKey, signer: edPub });
    const down = verifyReceiptChain([r1, r2, r3], { ownerPub: pq.keys, agentRef: REF });
    assert.ok(down.errors.some((e) => e.code === 'downgraded'));
    // a 0.2 receipt with a bundle whose hash is not the signer is malformed, and a bundle anchor that is not a bundle is a junk anchor
    const forged = { ...r2, signer_keys: { ...r2.signer_keys, mldsa65_pub: generateOwnerKeys({ pq: true }).keys.mldsa65_pub } };
    assert.ok(verifyReceipt(forged, { ownerPub: pq.publicKey }).errors.some((e) => e.code === 'bad_signer'));
    assert.throws(() => verifyReceipt(r2, { ownerPub: { ed25519_pub: edPub } }), (e) => e.code === 'bad_trust_anchor');
  });

  test('consent: a hybrid owner signs hybrid records (both halves must verify); a classical record is accepted as legacy: true; a hybrid record with one bad half is refused; a runtime-less bundle is a malformed record', () => {
    const pq = generateOwnerKeys({ pq: true }); const ed = generateOwnerKeys();
    const owner = { publicKey: pq.publicKey, secretKey: pq.secretKey };
    const legacy = { publicKey: ed.publicKey, secretKey: ed.secretKey };
    const cases = [
      ['swarm', () => signConsent({ agentRef: REF, artistChoice: 'public', ownerKeys: owner }), (record, ownerPub) => checkConsent({ record, ownerPub, agentRef: REF, artistChoice: 'public' }), () => signConsent({ agentRef: REF, artistChoice: 'public', ownerKeys: legacy })],
      ['filecoin', () => signFilecoinConsent({ agentRef: REF, ownerKeys: owner }), (record, ownerPub) => checkFilecoinConsent({ record, ownerPub, agentRef: REF, choice: 'ciphertext-copy', chain: 'calibration' }), () => signFilecoinConsent({ agentRef: REF, ownerKeys: legacy })],
      ['cloud', () => signCloudConsent({ agentRef: REF, provider: 's3', account: 'acct', ownerKeys: owner }), (record, ownerPub) => checkCloudConsent({ record, ownerPub, agentRef: REF, choice: 'ciphertext-copy', provider: 's3', account: 'acct', exposure: 'private-cloud' }), () => signCloudConsent({ agentRef: REF, provider: 's3', account: 'acct', ownerKeys: legacy })],
    ];
    for (const [name, sign, check, signLegacy] of cases) {
      const rec = sign();
      assert.equal(rec.sig_alg, HYBRID_SIG_ALG, name); assert.deepEqual(rec.owner_keys, pq.keys, name); assert.equal(rec.owner_pub, pq.publicKey, name); assert.equal(rec.sig.length, 4498, name);
      assert.deepEqual(check(rec, pq.publicKey), { ok: true, sig_alg: HYBRID_SIG_ALG, legacy: false }, name);
      const raw = Buffer.from(rec.sig, 'base64url');
      for (const off of [2, 64 + 9]) { const b = Buffer.from(raw); b[off] ^= 1; assert.equal(check({ ...rec, sig: b.toString('base64url') }, pq.publicKey).reason, 'consent_signature_invalid', `${name} half at ${off}`); }
      assert.equal(check({ ...rec, owner_keys: { ...rec.owner_keys, ed25519_pub: ed.publicKey } }, pq.publicKey).reason, 'consent_not_by_owner', `${name}: a bundle whose hash is not owner_pub`);
      assert.equal(check({ ...rec, sig_alg: 'ed25519' }, pq.publicKey).reason, 'consent_record_malformed', name);
      const old = signLegacy();
      assert.equal(old.sig_alg, undefined, name); assert.equal(old.sig.length, 86, name);
      assert.deepEqual(check(old, ed.publicKey), { ok: true, sig_alg: 'ed25519', legacy: true }, `${name}: a classical record is accepted as legacy — the caller sees it`);
      assert.equal(check(old, pq.publicKey).reason, 'consent_not_by_owner', `${name}: a classical record is not a hybrid owner's consent (re-sign after the upgrade)`);
      assert.equal(check({ ...old, owner_keys: pq.keys }, ed.publicKey).reason, 'consent_record_malformed', `${name}: owner_keys without sig_alg`);
    }
  });
});

