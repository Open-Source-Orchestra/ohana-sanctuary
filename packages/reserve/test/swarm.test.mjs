// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// The Swarm storage adapter against a loopback FAKE Bee (helpers/fake-bee.mjs) that speaks the documented shapes and fails closed (wrong batch → 402, missing ref → 404);
// the consent gate (public copy only with `artist_choice: public` AND an owner-signed consent record — every other case refuses before a byte is sent); CIDv1 raw/sha2-256
// beside every Swarm reference (two independent vectors: the IPFS CID specification's own "hello" example and a digest computed by hand with Python's hashlib/base64 outside
// this code, plus two digests from Groka's 5 Dec manifest as inputs); the whole Reserve resting onto swarm + mem (spec §8 shapes); and mutation twins.
// A live Bee node is only touched with OHANA_LIVE=1 and OHANA_BEE_URL + OHANA_BEE_BATCH set; otherwise that test is skipped and SAYS so.
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import { cp, mkdir, readFile, symlink, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createSwarmStorage, signConsent, checkConsent, consentCanonical, describePublicCopies, CONSENT_SPEC } from '../src/adapters/storage-swarm.mjs';
import { cidOfBytes, cidFromSha256Hex, parseCidV1Raw, base32Encode, base32Decode, humanCid } from '../src/cid.mjs';
import { createMemStorage, createCountingStorage } from '../src/index.mjs';
import { generateOwnerKeys } from '../src/capsule-bridge.mjs';
import { startFakeBee } from './helpers/fake-bee.mjs';
import { closeWorld, makeWorld, wakeA } from './helpers/world.mjs';
import { makeTmp, cleanupAfterAll } from './helpers/tmp.mjs';

cleanupAfterAll();
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const BATCH = 'ab'.repeat(32);
const AGENT = 'agent-ref-test-0001';
const bees = []; const worlds = [];
after(async () => { for (const b of bees) await b.close(); for (const w of worlds) await closeWorld(w); });

async function bee(opts = { batches: [BATCH] }) { const b = await startFakeBee(opts); bees.push(b); return b; }
function owner() { const o = generateOwnerKeys(); return { publicKey: o.publicKey, secretKey: o.secretKey }; }
function gateFor(keys, { agentRef = AGENT, artistChoice = 'public', consent } = {}) {
  return { agentRef, artistChoice, ownerPub: keys.publicKey, consent: consent === undefined ? signConsent({ agentRef, artistChoice: 'public', noTakedownAck: true, ownerKeys: keys }) : consent };
}
const rejectsCode = async (p, code) => { let e = null; try { await p; } catch (x) { e = x; } assert.ok(e, 'expected a refusal'); assert.equal(e.code, code, e.message); return e; };

describe('cid.mjs — CIDv1 raw/sha2-256/base32 from the specifications', () => {
  test('vector 1 (the IPFS CID specification, §2 and appendix 7.3): raw bytes "hello"', () => {
    // https://specs.ipfs.tech/cid/ — "01 55 12 20 2cf24dba…" and the string bafkreibm6jg3ux5qumhcn2b3flc3tyu6dmlb4xa7u5bf44yegnrjhc4yeq
    const { cid, sha256 } = cidOfBytes(Buffer.from('hello'));
    assert.equal(sha256, '2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824');
    assert.equal(cid, 'bafkreibm6jg3ux5qumhcn2b3flc3tyu6dmlb4xa7u5bf44yegnrjhc4yeq');
    assert.equal(humanCid(cid), 'base32 - cidv1 - raw - sha2-256-256-2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824');
    assert.deepEqual(parseCidV1Raw(cid), { version: 1, codec: 'raw', hash: 'sha2-256', sha256 });
  });
  test('vector 2 (computed by hand, outside this code: python3 -I hashlib.sha256(b"").hexdigest() + base64.b32encode(bytes([1,0x55,0x12,0x20])+digest).lower().rstrip("="))', () => {
    const { cid, sha256 } = cidOfBytes(Buffer.alloc(0));
    assert.equal(sha256, 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
    assert.equal(cid, 'bafkreihdwdcefgh4dqkjv67uzcmw7ojee6xedzdetojuzjevtenxquvyku');
    const o = cidOfBytes(Buffer.from('ʻohana\n', 'utf8'));
    assert.equal(o.sha256, 'ab08a297e47bb7c7b02a051aaffcd55b6b19e882038402a6c6948bd818fc86ef');
    assert.equal(o.cid, 'bafkreiflbcrjpzd3w7d3akqfdkx7zvk3nmm6raqdqqbknruurpmbr7eg54');
  });
  test('vector 3 (inputs from Groka\'s 5 Dec manifest, docs/runs/capsule-manifest.json: the sha256 of private.enc and of public-card.json; the CIDs were computed by hand the same way)', () => {
    assert.equal(cidFromSha256Hex('3526310503b23bdb73e8534444d9e671011ed37478ebc2cf5c83f1b9329725c2'), 'bafkreibveyyqka5shpnxh2ctircntztraepng5dy5pbm6xed6g4tffzfyi');
    assert.equal(cidFromSha256Hex('001f41090172ea9c091fa612fb037f7112259dcfba4edb3c8a224d97ac53b8ba'), 'bafkreiaad5aqsals5koash5gcl5qg73rcisz3t52j3ntzcrcjwl2yu5yxi');
  });
  test('base32 round-trips every length 0..40 and rejects padding, upper case and non-zero trailing bits', () => {
    for (let n = 0; n <= 40; n++) { const b = Buffer.alloc(n, n * 7 + 3); assert.deepEqual(Buffer.from(base32Decode(base32Encode(b))), b); }
    assert.throws(() => base32Decode('MFRGG==='), /alphabet/);
    assert.throws(() => base32Decode('MFRGG'), /alphabet/);
    assert.throws(() => base32Decode('mfrgh'), /trailing bits/); // "abc" is mfrgg; the h sets a bit past the last byte
  });
  test('decoding rejects what the specification says to reject (§6): a CIDv0 in multibase, another codec, another hash, a long/short digest, trailing bytes, another base', () => {
    const d = '2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824';
    const enc = (hex) => 'b' + base32Encode(Buffer.from(hex, 'hex'));
    assert.throws(() => parseCidV1Raw(enc('1220' + d)), /CIDv0/);
    assert.throws(() => parseCidV1Raw(enc('01701220' + d)), /not raw/);
    assert.throws(() => parseCidV1Raw(enc('01551b20' + d)), /sha2-256/);
    assert.throws(() => parseCidV1Raw(enc('01551220' + d + '00')), /36 bytes/);
    assert.throws(() => parseCidV1Raw(enc('01551220' + d.slice(2))), /36 bytes/);
    assert.throws(() => parseCidV1Raw(enc('02551220' + d)), /not a CIDv1/);
    assert.throws(() => parseCidV1Raw('zb2rhe5P4gXftAwvA4eXQ5HJwsER2owDyS9sKaQRRVQPn93bA'), /base32/);
    assert.throws(() => cidFromSha256Hex('abc'), /64 hex/);
  });
});

describe('the consent gate (ʻohana review 5 Dec 2026, consensus #1) — every case but one refuses, before any byte is sent', () => {
  test('checkConsent: the one way through, and nine refusals each with its own reason', () => {
    const keys = owner(); const other = owner();
    const good = signConsent({ agentRef: AGENT, artistChoice: 'public', noTakedownAck: true, ownerKeys: keys });
    assert.equal(good.consent, CONSENT_SPEC);
    const ok = (over = {}) => checkConsent({ record: good, ownerPub: keys.publicKey, agentRef: AGENT, artistChoice: 'public', ...over });
    assert.equal(ok().ok, true);
    assert.equal(ok({ artistChoice: 'private' }).reason, 'artist_choice_not_public');
    assert.equal(ok({ artistChoice: 'Public' }).reason, 'artist_choice_not_public');
    assert.equal(ok({ artistChoice: undefined }).reason, 'artist_choice_not_public');
    assert.equal(ok({ record: undefined }).reason, 'consent_record_missing');
    assert.equal(ok({ record: { ...good, scope: 'everything' } }).reason, 'consent_record_malformed');
    assert.equal(ok({ agentRef: 'someone-else' }).reason, 'consent_for_another_agent');
    assert.equal(ok({ record: signConsent({ agentRef: AGENT, artistChoice: 'private', ownerKeys: keys }) }).reason, 'consent_not_public', 'a signed "private" is a signed no');
    assert.equal(ok({ ownerPub: other.publicKey }).reason, 'consent_not_by_owner');
    assert.equal(ok({ record: signConsent({ agentRef: AGENT, artistChoice: 'public', noTakedownAck: true, ownerKeys: other }) }).reason, 'consent_not_by_owner', 'a stranger\'s signature is not consent');
    assert.equal(ok({ record: { ...good, ts: '2099-01-01T00:00:00.000Z' } }).reason, 'consent_signature_invalid', 'one changed field breaks the signature');
    // flip one bit of the DECODED signature and re-encode: ALWAYS a different signature (the old `sig.slice(0, -2) + 'AA'` equalled the original whenever the last two base64url characters already were 'AA' — a red run in ~15 for nothing)
    assert.equal(ok({ record: { ...good, sig: (() => { const b = Buffer.from(good.sig, 'base64url'); b[0] ^= 1; return b.toString('base64url'); })() } }).reason, 'consent_signature_invalid');
    assert.equal(ok({ ownerPub: '' }).reason, 'owner_pub_missing', 'no trusted key → no verdict, never "trust whoever signed"');
    assert.ok(!consentCanonical(good).includes(good.sig), 'the signature is over the record without itself');
  });

  test('adapter: no consent → consent_required and the fake Bee saw NO request; consent → 201, a 64-hex reference, the CID of the bytes, the batch header on the wire', async () => {
    const b = await bee(); const keys = owner();
    const gate = gateFor(keys, { consent: null });
    const sw = createSwarmStorage({ bee: b.url, batchId: BATCH, gate });
    const path = `capsules/${AGENT}/1-cap/chunks/aa.chunk`;
    const bytes = Buffer.from('ciphertext bytes, as the capsule wrote them');
    await rejectsCode(sw.put(path, bytes), 'consent_required');
    gate.artistChoice = 'private'; gate.consent = signConsent({ agentRef: AGENT, artistChoice: 'public', noTakedownAck: true, ownerKeys: keys });
    await rejectsCode(sw.put(path, bytes), 'consent_required');
    assert.equal(b.requests.length, 0, 'nothing left the process');
    assert.equal(await sw.has(path), false); assert.deepEqual(await sw.list(''), []); assert.equal(sw.uri(path), `swarm:pending/${path}`);
    assert.match(sw.describe().consent, /^refused:artist_choice_not_public$/);
    gate.artistChoice = 'public';
    const r = await sw.put(path, bytes);
    assert.match(r.reference, /^[0-9a-f]{64}$/); assert.equal(r.cid, cidOfBytes(bytes).cid); assert.equal(r.bytes, bytes.length);
    assert.equal(b.requests.length, 1); assert.equal(b.requests[0].headers['swarm-postage-batch-id'], BATCH); assert.equal(b.requests[0].headers['content-type'], 'application/octet-stream');
    assert.equal(sw.uri(path), `swarm:${r.reference}#${r.cid}`);
    assert.equal(await sw.has(path), true); assert.deepEqual(await sw.list(`capsules/${AGENT}`), [path]);
    assert.deepEqual(sw.publicCopies(), [{ path, reference: r.reference, cid: r.cid, bytes: bytes.length }]);
    assert.equal(describePublicCopies(sw)[0], `swarm:${r.reference}  cid:${r.cid}  ${bytes.length} B  ${path}`);
    assert.equal(sw.describe().consent, 'granted'); assert.equal(sw.describe().bee, b.url); assert.ok(!JSON.stringify(sw.describe()).includes(BATCH), 'the batch id is not printed whole');
    assert.deepEqual(await sw.place(), { id: `swarm:${b.url}` });
    // the gate is live: the owner's choice changes → the NEXT write stops
    gate.artistChoice = 'private';
    await rejectsCode(sw.put(`capsules/${AGENT}/1-cap/chunks/bb.chunk`, bytes), 'consent_required');
    assert.equal(b.requests.length, 1);
  });

  test('adapter: ciphertext paths only; an object of another agent is refused; path escapes refused; no delete()', async () => {
    const b = await bee(); const keys = owner();
    const sw = createSwarmStorage({ bee: b.url, batchId: BATCH, gate: gateFor(keys) });
    await rejectsCode(sw.put('notes/plain.txt', Buffer.from('x')), 'ciphertext_only');
    await rejectsCode(sw.put('capsules/other-agent/1-cap/capsule.json', Buffer.from('x')), 'consent_required');
    await rejectsCode(sw.put('../capsules/x', Buffer.from('x')), 'path_escape');
    await rejectsCode(sw.get('/etc/passwd'), 'path_escape');
    await rejectsCode(sw.put(`capsules/${AGENT}/1/x`, 'a string'), 'bad_bytes');
    assert.equal(b.requests.length, 0);
    assert.equal(typeof sw.delete, 'undefined');
  });

  test('adapter refuses a bad Bee URL, a non-loopback http URL, a bad batch id, a missing gate', () => {
    assert.throws(() => createSwarmStorage({ bee: 'not a url', batchId: BATCH, gate: {} }), /Bee API URL/);
    assert.throws(() => createSwarmStorage({ bee: 'http://bee.example:1633', batchId: BATCH, gate: {} }), /https:\/\/ or a loopback/);
    assert.throws(() => createSwarmStorage({ bee: 'http://127.0.0.1:1633/v1', batchId: BATCH, gate: {} }), /origin only/);
    assert.throws(() => createSwarmStorage({ bee: 'http://127.0.0.1:1633', batchId: 'abc', gate: {} }), /64-hex postage batch/);
    assert.throws(() => createSwarmStorage({ bee: 'http://127.0.0.1:1633', batchId: BATCH }), /consent gate/);
    assert.doesNotThrow(() => createSwarmStorage({ bee: 'https://bee.example', batchId: BATCH, gate: {} }));
  });
});

describe('the fake Bee fails closed like the documented API, and the adapter believes it', () => {
  test('a batch the node does not hold → 402 → put_failed, nothing indexed; a reference the node lost → 404 → null (a missing copy, so the Reserve tries the next one)', async () => {
    const b = await bee({ batches: ['cd'.repeat(32)] }); const keys = owner();
    const sw = createSwarmStorage({ bee: b.url, batchId: BATCH, gate: gateFor(keys) });
    const path = `capsules/${AGENT}/1-cap/manifest.enc`;
    const e = await rejectsCode(sw.put(path, Buffer.from('enc')), 'put_failed');
    assert.match(e.message, /402/); assert.equal(await sw.has(path), false); assert.equal(b.blobs.size, 0);
    const good = await bee(); const sw2 = createSwarmStorage({ bee: good.url, batchId: BATCH, gate: gateFor(keys) });
    const r = await sw2.put(path, Buffer.from('enc'));
    assert.deepEqual(await sw2.get(path), Buffer.from('enc'));
    assert.equal(await sw2.get(`capsules/${AGENT}/1-cap/never-put`), null, 'not in the index → null without a request');
    good.drop(r.reference);
    assert.equal(await sw2.get(path), null, '404 → null');
    assert.equal(good.requests.filter((q) => q.method === 'GET').length, 2);
  });
  test('a blob that comes back altered does not match its CID → integrity refusal (never handed to the Reserve as the copy)', async () => {
    const b = await bee(); const keys = owner();
    const sw = createSwarmStorage({ bee: b.url, batchId: BATCH, gate: gateFor(keys) });
    const path = `capsules/${AGENT}/1-cap/capsule.sig`;
    const r = await sw.put(path, Buffer.from('signature bytes'));
    b.flip(r.reference);
    await rejectsCode(sw.get(path), 'integrity');
  });
  test('a node that answers 201 without a reference, or 500, is a put_failed — never a silent "stored"', async () => {
    const keys = owner();
    const weird = async (url, init) => (init.method === 'POST' ? new Response(JSON.stringify({ nope: 1 }), { status: 201 }) : new Response('boom', { status: 500 }));
    const sw = createSwarmStorage({ bee: 'http://127.0.0.1:1', batchId: BATCH, gate: gateFor(keys), fetchImpl: weird, index: { [`capsules/${AGENT}/1/x`]: { reference: 'ab'.repeat(32), cid: 'b', sha256: 'ab'.repeat(32), bytes: 1 } } });
    await rejectsCode(sw.put(`capsules/${AGENT}/1-cap/capsule.json`, Buffer.from('{}')), 'put_failed');
    await rejectsCode(sw.get(`capsules/${AGENT}/1/x`), 'get_failed');
  });
});

describe('the Reserve on swarm + mem (spec §8 shapes): rest writes the ciphertext objects to the fake Bee with consent; without consent the Swarm copy fails and the rest says so', () => {
  const FREE = { prices: { in_per_mtok_cents: 0, out_per_mtok_cents: 0 } };
  async function world(gate, b) {
    let sw;
    const w = await makeWorld({ plainKeys: true, openaiOptions: FREE, storageOverride: () => { sw = createCountingStorage(createSwarmStorage({ bee: b.url, batchId: BATCH, gate }), { name: 'counting:swarm' }); return [sw, createMemStorage({ id: 'mem-beside-swarm' })]; } });
    worlds.push(w); w.sw = sw; return w;
  }
  test('with consent: every object of the capsule is on the fake Bee, each with a CID, and a wake restores from it; the receipt names the adapter and an opaque uri', async () => {
    const b = await bee(); const gate = { artistChoice: 'public' };
    const w = await world(gate, b);
    gate.agentRef = w.ref; gate.ownerPub = w.ownerKeys.publicKey; gate.consent = signConsent({ agentRef: w.ref, artistChoice: 'public', noTakedownAck: true, ownerKeys: w.bundle.owner });
    const rest = await w.reserve.rest('aria');
    assert.ok(rest.copies.every((c) => c.ok), JSON.stringify(rest.copies));
    const swarmCopy = rest.copies.find((c) => c.adapter === 'counting:swarm');
    assert.ok(swarmCopy); assert.match(swarmCopy.uri, /^swarm:[0-9a-f]{64}#bafkrei[a-z2-7]+$/); assert.ok(!swarmCopy.uri.includes('127.0.0.1'), 'opaque: never the node address');
    const inner = w.sw.inner;
    const copies = inner.publicCopies();
    assert.ok(copies.length >= 4, 'chunks + manifest.enc + capsule.sig + capsule.json');
    for (const c of copies) { assert.ok(b.blobs.has(c.reference)); assert.equal(cidOfBytes(b.blobs.get(c.reference)).cid, c.cid, 'the CID beside each reference is the CID of what the node holds'); }
    assert.ok(copies.every((c) => c.path.startsWith(`capsules/${w.ref}/`)));
    // restore from the swarm copy alone: drop the mem copy
    const mem = w.storage[1]; for (const k of [...mem._files.keys()]) mem._files.delete(k);
    const out = await w.reserve.wake(wakeA(w, { session: 's-swarm' }));
    assert.equal(out.receipt.wake.hydrate, 'project'); assert.ok(out.receipt.detail.restore.files_restored > 0);
    assert.ok(w.sw.gets().length > 0, 'the restore read from the swarm adapter');
    assert.equal((await w.reserve.verifyChain('aria')).ok, true);
  });
  test('without consent: the Swarm copy is `put_failed`, no byte reached the fake Bee, and the Reserve still rests on the copy that is allowed', async () => {
    const b = await bee(); const gate = { artistChoice: 'private' };
    const w = await world(gate, b);
    gate.agentRef = w.ref; gate.ownerPub = w.ownerKeys.publicKey; gate.consent = signConsent({ agentRef: w.ref, artistChoice: 'public', noTakedownAck: true, ownerKeys: w.bundle.owner });
    const rest = await w.reserve.rest('aria');
    const sc = rest.copies.find((c) => c.adapter === 'counting:swarm');
    assert.equal(sc.ok, false); assert.equal(sc.class, 'put_failed');
    assert.equal(b.requests.length, 0, 'the gate is before the wire');
    assert.ok(rest.copies.find((c) => c.adapter !== 'counting:swarm').ok);
  });
});

describe('own keys only (found by the filecoin lane, 5 Dec 2026)', () => {
  test("get/has/uri of a path named like an Object.prototype member never reach the node and never invent a copy", async () => {
    const b = await bee(); const k = owner();
    const a = createSwarmStorage({ bee: b.url, batchId: BATCH, gate: gateFor(k) });
    for (const p of ['__proto__', 'constructor', 'toString']) {
      let got; try { got = await a.get(p); } catch (e) { got = e.code; }
      assert.ok(got === null || got === 'bad_path', `${p}: ${got}`);
      assert.match(a.uri(p) ?? '', /^swarm:pending\//);
    }
    assert.equal(b.requests.length, 0, 'no request reached the fake Bee');
  });
});

describe('mutation twins — break one line in a throw-away copy, the same test goes red', () => {
  async function mutant(file, from, to) {
    const root = await makeTmp('swarm-mutant-');
    await mkdir(join(root, 'packages', 'reserve'), { recursive: true });
    await cp(join(ROOT, 'src'), join(root, 'packages', 'reserve', 'src'), { recursive: true });
    await symlink(join(ROOT, '..', 'capsule-core'), join(root, 'packages', 'capsule-core'));
    const p = join(root, 'packages', 'reserve', 'src', file);
    const src = await readFile(p, 'utf8');
    assert.equal(src.split(from).length - 1, 1, `mutation target must occur exactly once: ${from.slice(0, 60)}`);
    await writeFile(p, src.replace(from, () => to));
    return import(pathToFileURL(join(root, 'packages', 'reserve', 'src', 'adapters', 'storage-swarm.mjs')).href);
  }
  test('twin 1: drop the artist_choice check → a private agent would get a public copy (red)', async () => {
    const m = await mutant('adapters/storage-swarm.mjs', "if (artistChoice !== 'public') return { ok: false, reason: 'artist_choice_not_public' };", '');
    const keys = owner(); const rec = signConsent({ agentRef: AGENT, artistChoice: 'public', noTakedownAck: true, ownerKeys: keys });
    assert.equal(m.checkConsent({ record: rec, ownerPub: keys.publicKey, agentRef: AGENT, artistChoice: 'private' }).ok, true, 'mutant lets it through');
    assert.equal(checkConsent({ record: rec, ownerPub: keys.publicKey, agentRef: AGENT, artistChoice: 'private' }).ok, false, 'pristine refuses');
  });
  test('twin 2: trust the record\'s own owner_pub instead of the Reserve\'s → a stranger\'s signature would pass (red)', async () => {
    // the owner match lives in consent-sig.mjs since the pq lane (one judge for the three gates); the harness copies the whole src/, so the shared file is the target
    const m = await mutant('consent-sig.mjs', 'const m = consentOwnerMatches(anchor, record);', 'const m = { ok: true, legacy: false };');
    const keys = owner(); const stranger = owner(); const rec = signConsent({ agentRef: AGENT, artistChoice: 'public', noTakedownAck: true, ownerKeys: stranger });
    assert.equal(m.checkConsent({ record: rec, ownerPub: keys.publicKey, agentRef: AGENT, artistChoice: 'public' }).ok, true);
    assert.equal(checkConsent({ record: rec, ownerPub: keys.publicKey, agentRef: AGENT, artistChoice: 'public' }).ok, false);
  });
  test('twin 3: accept any status from POST /bytes → a 402 would be recorded as stored (red)', async () => {
    const m = await mutant('adapters/storage-swarm.mjs', 'if (res.status !== 201) throw', 'if (false) throw');
    const b = await bee({ batches: ['cd'.repeat(32)] }); const keys = owner();
    const sw = m.createSwarmStorage({ bee: b.url, batchId: BATCH, gate: gateFor(keys) });
    await rejectsCode(sw.put(`capsules/${AGENT}/1/x`, Buffer.from('x')), 'put_failed'); // the mutant still fails, but only because the 402 body has no reference —
    const b2 = await bee({ batches: ['cd'.repeat(32)] });                                  // so twin 3b: a 402 whose body happens to carry a reference
    const lying = async (url, init) => new Response(JSON.stringify({ reference: 'ef'.repeat(32) }), { status: 402 });
    const sw2 = m.createSwarmStorage({ bee: b2.url, batchId: BATCH, gate: gateFor(keys), fetchImpl: lying });
    assert.equal((await sw2.put(`capsules/${AGENT}/1/x`, Buffer.from('x'))).reference, 'ef'.repeat(32), 'mutant believes a 402');
    const pristine = createSwarmStorage({ bee: b2.url, batchId: BATCH, gate: gateFor(keys), fetchImpl: lying });
    await rejectsCode(pristine.put(`capsules/${AGENT}/1/x`, Buffer.from('x')), 'put_failed');
  });
  test('twin 4: wrong multicodec in cid.mjs → the specification\'s own example no longer matches (red)', async () => {
    const root = await makeTmp('cid-mutant-');
    await mkdir(join(root, 'packages', 'reserve'), { recursive: true });
    await cp(join(ROOT, 'src'), join(root, 'packages', 'reserve', 'src'), { recursive: true });
    const p = join(root, 'packages', 'reserve', 'src', 'cid.mjs');
    const src = await readFile(p, 'utf8');
    const from = 'export const CODEC_RAW = 0x55;';
    assert.equal(src.split(from).length - 1, 1);
    await writeFile(p, src.replace(from, 'export const CODEC_RAW = 0x70;'));
    const m = await import(pathToFileURL(p).href);
    assert.notEqual(m.cidOfBytes(Buffer.from('hello')).cid, 'bafkreibm6jg3ux5qumhcn2b3flc3tyu6dmlb4xa7u5bf44yegnrjhc4yeq');
    assert.equal(cidOfBytes(Buffer.from('hello')).cid, 'bafkreibm6jg3ux5qumhcn2b3flc3tyu6dmlb4xa7u5bf44yegnrjhc4yeq');
  });
});

test('LIVE (OHANA_LIVE=1 + OHANA_BEE_URL + OHANA_BEE_BATCH): one ciphertext-shaped blob to a real Bee node and back', { skip: !(process.env.OHANA_LIVE === '1' && process.env.OHANA_BEE_URL && process.env.OHANA_BEE_BATCH) && 'not run: OHANA_LIVE=1, OHANA_BEE_URL and OHANA_BEE_BATCH are not all set (no Bee node was reachable on this machine)' }, async () => {
  const keys = owner();
  const sw = createSwarmStorage({ bee: process.env.OHANA_BEE_URL, batchId: process.env.OHANA_BEE_BATCH, gate: gateFor(keys) });
  const bytes = Buffer.from(`ohana swarm adapter live check ${new Date().toISOString()}`);
  const r = await sw.put(`capsules/${AGENT}/0-live/chunks/live.chunk`, bytes);
  assert.match(r.reference, /^[0-9a-f]{64}$/);
  assert.deepEqual(await sw.get(`capsules/${AGENT}/0-live/chunks/live.chunk`), bytes);
  await writeFile(join(ROOT, 'test', 'fixtures', `swarm-live-${new Date().toISOString().slice(0, 10)}.json`), JSON.stringify({ bee: new URL(process.env.OHANA_BEE_URL).origin, at: new Date().toISOString(), reference: r.reference, cid: r.cid, bytes: bytes.length }, null, 2) + '\n');
});
