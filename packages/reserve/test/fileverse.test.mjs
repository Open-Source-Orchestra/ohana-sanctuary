// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// The fileverse driver (src/adapters/drivers/fileverse.mjs) under the object storage adapter, against an in-process FAKE of the @fileverse/agents client
// (helpers/fake-fileverse.mjs): the envelope (header lines + base64), put/get round trip through create()/getFile() only, the PUBLIC exposure (the gate needs artist_choice:
// public AND a public-network consent), a replaced or edited pin → integrity, a lost pin → null, no storage set up / Pinata down → put_failed, the kit's size cap, the index,
// the two client shapes of getFile, that update()/delete() are never called (law L5), no environment read, and that the driver imports nothing of Fileverse.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createFileverseDriver, envelope, parseEnvelope, FILEVERSE_CHAINS, FILEVERSE_MAX_BYTES } from '../src/adapters/drivers/fileverse.mjs';
import { createObjectStorage, signCloudConsent } from '../src/adapters/storage-object.mjs';
import { cidOfBytes } from '../src/cid.mjs';
import { generateOwnerKeys } from '../src/capsule-bridge.mjs';
import { startFakeFileverse } from './helpers/fake-fileverse.mjs';
import { cleanupAfterAll } from './helpers/tmp.mjs';

cleanupAfterAll();
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const AGENT = 'agent-ref-test-0001';
function owner() { const o = generateOwnerKeys(); return { publicKey: o.publicKey, secretKey: o.secretKey }; }
function storageFor(f, keys, over = {}, gateOver = {}) {
  const d = createFileverseDriver({ client: f.client, chain: 'gnosis', namespace: 'ohana-test', ...over });
  const gate = { agentRef: AGENT, choice: 'ciphertext-copy', artistChoice: 'public', ownerPub: keys.publicKey, consent: signCloudConsent({ agentRef: AGENT, provider: 'fileverse', account: d.place(), exposure: 'public-network', ownerKeys: keys }), ...gateOver };
  return { d, gate, st: createObjectStorage({ driver: d, gate }) };
}
const rejectsCode = async (p, code) => { let e = null; try { await p; } catch (x) { e = x; } assert.ok(e, 'expected a refusal'); assert.equal(e.code, code, e.message); return e; };
const P = (rest) => `capsules/${AGENT}/1-cap/${rest}`;

describe('the envelope a portal file holds', () => {
  test('four header lines, a blank line, the base64; parses back; refuses a changed header, a non-base64 body, another spec', () => {
    const bytes = Buffer.from([0, 255, 10, 13, 65]);
    const text = envelope('capsules/a/1/x', bytes);
    const sha = cidOfBytes(bytes).sha256;
    assert.equal(text, `ohana-object/0.1\nkey: capsules/a/1/x\nsha256: ${sha}\nbytes: 5\n\nAP8KDUE=\n`);
    assert.deepEqual(parseEnvelope(text), { key: 'capsules/a/1/x', sha256: sha, bytes: 5, body: bytes });
    assert.equal(parseEnvelope(text.replace('bytes: 5', 'bytes: 05')), null); assert.equal(parseEnvelope(text.replace('AP8KDUE=', 'AP8KDUE=!')), null);
    assert.equal(parseEnvelope('ohana-object/0.2\n' + text.split('\n').slice(1).join('\n')), null); assert.equal(parseEnvelope(''), null); assert.equal(parseEnvelope(null), null);
    assert.deepEqual(parseEnvelope(envelope('k', Buffer.alloc(0))).body, Buffer.alloc(0));
  });
});

describe('the driver on the fake Agents client', () => {
  test('construction refusals: the client must have create() and getFile(); chain gnosis | sepolia; a short namespace; the cap — and describe() says PUBLIC out loud', () => {
    const f = startFakeFileverse();
    assert.throws(() => createFileverseDriver({ client: null, chain: 'gnosis', namespace: 'x' }), { code: 'bad_adapter' });
    assert.throws(() => createFileverseDriver({ client: { create() {} }, chain: 'gnosis', namespace: 'x' }), { code: 'bad_adapter' });
    for (const chain of ['mainnet', 'base', undefined]) assert.throws(() => createFileverseDriver({ client: f.client, chain, namespace: 'x' }), { code: 'bad_adapter' }, String(chain));
    for (const namespace of ['', 'Has Space', '-lead', undefined]) assert.throws(() => createFileverseDriver({ client: f.client, chain: 'gnosis', namespace }), { code: 'bad_adapter' }, String(namespace));
    assert.throws(() => createFileverseDriver({ client: f.client, chain: 'gnosis', namespace: 'x', maxBytes: FILEVERSE_MAX_BYTES + 1 }), { code: 'bad_adapter' });
    const d = createFileverseDriver({ client: f.client, chain: 'sepolia', namespace: 'ohana-test' });
    assert.deepEqual(d.describe(), { driver: 'fileverse', chain: 'sepolia', namespace: 'ohana-test', pinned: 'ipfs (public)', registry: 'portal contract (public)', write_once: true });
    assert.equal(d.exposure, 'public-network'); assert.equal(d.place(), 'sepolia/ohana-test'); assert.deepEqual(FILEVERSE_CHAINS, ['gnosis', 'sepolia']); assert.equal(d.limits.maxBytes, 1024 * 1024);
    for (const verb of ['delete', 'remove', 'update']) assert.equal(d[verb], undefined);
  });
  test('the gate: a public pin needs artist_choice public AND a consent naming public-network — a private agent, or a private-cloud consent, sends nothing; then put → get round trip through create()/getFile() only', async () => {
    const f = startFakeFileverse(); const keys = owner();
    const { st, gate, d } = storageFor(f, keys, {}, { artistChoice: 'private' });
    const path = P('chunks/aa.chunk'); const bytes = Buffer.from('ciphertext bytes, as the capsule wrote them');
    let e = await rejectsCode(st.put(path, bytes), 'consent_required'); assert.match(e.message, /artist_choice_not_public/);
    gate.artistChoice = 'public'; gate.consent = signCloudConsent({ agentRef: AGENT, provider: 'fileverse', account: d.place(), exposure: 'private-cloud', ownerKeys: keys });
    e = await rejectsCode(st.put(path, bytes), 'consent_required'); assert.match(e.message, /consent_for_another_exposure/);
    assert.equal(f.calls.length, 0, 'nothing reached the client');
    gate.consent = signCloudConsent({ agentRef: AGENT, provider: 'fileverse', account: d.place(), exposure: 'public-network', ownerKeys: keys });
    const r = await st.put(path, bytes);
    assert.deepEqual(r, { path, bytes: bytes.length, ref: '1', cid: cidOfBytes(bytes).cid });
    assert.equal(f.files.get('1'), envelope(path, bytes), 'the pinned text is the envelope: header + base64, never the raw ciphertext and never plaintext');
    assert.deepEqual(await st.get(path), bytes);
    assert.deepEqual(await d.headObject('1'), { bytes: bytes.length, sha256: cidOfBytes(bytes).sha256, key: path });
    assert.equal(st.uri(path), `fileverse:1#${r.cid}`); assert.deepEqual(await st.place(), { id: 'fileverse:gnosis/ohana-test' }); assert.equal(st.describe().exposure, 'public-network');
    assert.deepEqual(f.calls.map((c) => c.op), ['create', 'getFile', 'getFile']);
    assert.equal((await st.put(P('chunks/empty.chunk'), Buffer.alloc(0))).bytes, 0); assert.deepEqual(await st.get(P('chunks/empty.chunk')), Buffer.alloc(0));
  });
  test('the fake fails closed like the SDK and its services, and the driver believes it: storage not set up → put_failed; Pinata down → put_failed; a client returning no fileId → put_failed; nothing indexed', async () => {
    const keys = owner();
    const notSetUp = startFakeFileverse({ setUp: false }); const a = storageFor(notSetUp, keys);
    let e = await rejectsCode(a.st.put(P('chunks/a.chunk'), Buffer.from('x')), 'put_failed'); assert.match(e.message, /create refused \(Error\)/);
    const down = startFakeFileverse({ pinataDown: true }); const b = storageFor(down, keys);
    e = await rejectsCode(b.st.put(P('chunks/a.chunk'), Buffer.from('x')), 'put_failed'); assert.match(e.message, /PinataError/);
    const odd = startFakeFileverse(); odd.client.create = async () => ({ ok: true }); const c = storageFor(odd, keys);
    await rejectsCode(c.st.put(P('chunks/a.chunk'), Buffer.from('x')), 'put_failed');
    for (const x of [a, b, c]) assert.equal(await x.st.has(P('chunks/a.chunk')), false);
  });
  test('reads: a replaced pin (another text) → integrity; one flipped base64 character → integrity; a lost pin → null; getFile answering { content } works too; a bad ref → get_failed', async () => {
    const keys = owner();
    const f = startFakeFileverse(); const { st, d } = storageFor(f, keys);
    const a = P('chunks/a.chunk'); const r = await st.put(a, Buffer.from('aaaa-ciphertext-aaaa'));
    f.replace(r.ref, '# someone wrote a poem here'); let e = await rejectsCode(st.get(a), 'integrity'); assert.match(e.message, /not an ohana-object envelope/);
    f.replace(r.ref, envelope(a, Buffer.from('aaaa-ciphertext-aaaa'))); f.flip(r.ref); e = await rejectsCode(st.get(a), 'integrity'); assert.match(e.message, /does not match its own header|does not hash/);
    f.drop(r.ref); assert.equal(await st.get(a), null); assert.equal(await d.headObject(r.ref), null); assert.equal(await st.has(a), true);
    await rejectsCode(d.getObject('../x'), 'get_failed');
    const g = startFakeFileverse({ getFileReturns: 'object' }); const { st: st2 } = storageFor(g, keys);
    await st2.put(a, Buffer.from('bbbb')); assert.deepEqual(await st2.get(a), Buffer.from('bbbb'));
    g.client.getFile = async () => 42; await rejectsCode(st2.get(a), 'get_failed');
  });
  test('size: above maxBytes → bad_bytes before any call; the index is plain JSON the owner keeps and a NEW adapter reads it; a ref that is not a file id is refused', async () => {
    const keys = owner();
    const f = startFakeFileverse(); const { st, d, gate } = storageFor(f, keys, { maxBytes: 100 });
    await rejectsCode(st.put(P('chunks/big.chunk'), Buffer.alloc(101)), 'bad_bytes'); assert.equal(f.calls.length, 0);
    await st.put(P('chunks/a.chunk'), Buffer.alloc(100, 3));
    const saved = JSON.parse(JSON.stringify(st.index));
    const again = createObjectStorage({ driver: d, gate, index: saved });
    assert.deepEqual(await again.get(P('chunks/a.chunk')), Buffer.alloc(100, 3));
    const bad = JSON.parse(JSON.stringify(saved)); bad[P('chunks/a.chunk')].ref = 'has space';
    assert.throws(() => createObjectStorage({ driver: d, gate, index: bad }), { code: 'bad_index' });
  });
  test('the driver touches the client through create() and getFile() ONLY — never update(), never delete() (law L5); it imports nothing of Fileverse, reads no environment, makes no network call of its own', async () => {
    const keys = owner();
    const f = startFakeFileverse(); const { st, d } = storageFor(f, keys);
    await st.put(P('chunks/a.chunk'), Buffer.from('x')); await st.put(P('chunks/a.chunk'), Buffer.from('y')); await st.get(P('chunks/a.chunk')); await d.headObject('1'); await d.getObject('nope-9');
    assert.deepEqual([...new Set(f.calls.map((c) => c.op))].sort(), ['create', 'getFile']);
    const strip = (src) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`\\])\/\/.*$/gm, '$1');
    const code = strip(await readFile(join(ROOT, 'src/adapters/drivers/fileverse.mjs'), 'utf8'));
    assert.equal((code.match(/client\.create\(/g) ?? []).length, 1); assert.equal((code.match(/client\.getFile\(/g) ?? []).length, 2, 'getObject and headObject');
    assert.equal((code.match(/client\.[a-zA-Z]+\(/g) ?? []).length, 3, 'no other call on the client');
    assert.ok(!/client\.(update|delete)|process\.env|\bimport\s*\(|from '(@fileverse|pinata|viem)|\bfetch\b/.test(code), 'no update/delete, no environment, no dynamic import, no Fileverse/Pinata/viem import, no network of its own');
    assert.ok(/from '\.\/\.\.\/\.\.\/util\.mjs'|from '\.\.\/\.\.\/util\.mjs'/.test(code) && !/from '[^.]/.test(code.replace(/from 'node:/g, '')), 'imports only this package and node: modules');
  });
});
