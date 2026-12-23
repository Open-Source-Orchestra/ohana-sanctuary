// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// The fileverse driver (src/adapters/drivers/fileverse.mjs) under the object storage adapter, against the FAKE Agents client + loopback gateway (helpers/fake-fileverse.mjs)
// built from the shapes the ʻohana read in the SDK source (FILEVERSE-FACTS, 20 Dec 2026): the chain double lock (sepolia default; gnosis only with allowMainnet + OHANA_MAINNET=1,
// re-checked at every put), the PUBLIC exposure (artist_choice: public AND a public-network consent naming chain + portal), put = create() + getFile() → ref <portal>/<fileId>/<cid>,
// get = getFile() + ONE gateway GET on the configured origin, a re-pointed record → integrity, altered gateway bytes → integrity, unpinned → null, ipfs://deleted → null, another
// portal → refused, storage not set up / Pinata down → put_failed, the 64 MiB cap, the index, never update/delete/unpin (law L5), no SDK import, no environment read.
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createFileverseDriver, assertFileverseChain, ipfsCid, parseFileverseRef, FILEVERSE_CHAINS, FILEVERSE_MAX_BYTES } from '../src/adapters/drivers/fileverse.mjs';
import { createObjectStorage, signCloudConsent } from '../src/adapters/storage-object.mjs';
import { cidOfBytes } from '../src/cid.mjs';
import { generateOwnerKeys } from '../src/capsule-bridge.mjs';
import { startFakeFileverse } from './helpers/fake-fileverse.mjs';
import { cleanupAfterAll } from './helpers/tmp.mjs';

cleanupAfterAll();
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const AGENT = 'agent-ref-test-0001';
const fakes = [];
after(async () => { for (const f of fakes) await f.close(); });
async function fake(opts = {}) { const f = await startFakeFileverse(opts); fakes.push(f); return f; }
function owner() { const o = generateOwnerKeys(); return { publicKey: o.publicKey, secretKey: o.secretKey }; }
function driverFor(f, over = {}) { return createFileverseDriver({ client: f.client, gatewayBase: f.gateway, portalAddress: f.portalAddress, chain: f.chain, namespace: f.namespace, ...over }); }
function storageFor(f, keys, over = {}, gateOver = {}) {
  const d = driverFor(f, over);
  const gate = { agentRef: AGENT, choice: 'ciphertext-copy', artistChoice: 'public', ownerPub: keys.publicKey, consent: signCloudConsent({ agentRef: AGENT, provider: 'fileverse', account: d.place(), exposure: 'public-network', noTakedownAck: true, ownerKeys: keys }), ...gateOver };
  return { d, gate, st: createObjectStorage({ driver: d, gate }) };
}
const rejectsCode = async (p, code) => { let e = null; try { await p; } catch (x) { e = x; } assert.ok(e, 'expected a refusal'); assert.equal(e.code, code, e.message); return e; };
const P = (rest) => `capsules/${AGENT}/1-cap/${rest}`;
const PORTAL = '0x' + 'ab'.repeat(20);

describe('the pieces: the chain double lock, ipfs:// hashes, the ref', () => {
  test('assertFileverseChain: sepolia always; gnosis only with allowMainnet AND OHANA_MAINNET=1 in the handed-in env; anything else is not a chain', () => {
    assert.doesNotThrow(() => assertFileverseChain({ chain: 'sepolia', allowMainnet: false, env: {} }));
    assert.throws(() => assertFileverseChain({ chain: 'gnosis', allowMainnet: false, env: {} }), { code: 'mainnet_refused' });
    assert.throws(() => assertFileverseChain({ chain: 'gnosis', allowMainnet: true, env: {} }), { code: 'mainnet_refused' });
    assert.throws(() => assertFileverseChain({ chain: 'gnosis', allowMainnet: false, env: { OHANA_MAINNET: '1' } }), { code: 'mainnet_refused' });
    assert.throws(() => assertFileverseChain({ chain: 'gnosis', allowMainnet: true, env: { OHANA_MAINNET: 1 } }), { code: 'mainnet_refused' }, 'the string "1", not the number');
    assert.doesNotThrow(() => assertFileverseChain({ chain: 'gnosis', allowMainnet: true, env: { OHANA_MAINNET: '1' } }));
    for (const chain of ['mainnet', 'base', 'Gnosis', undefined]) assert.throws(() => assertFileverseChain({ chain, allowMainnet: true, env: { OHANA_MAINNET: '1' } }), { code: 'bad_adapter' }, String(chain));
    assert.deepEqual(FILEVERSE_CHAINS, ['sepolia', 'gnosis']);
  });
  test('ipfsCid accepts ipfs://<cid> or a bare CIDv0/CIDv1 and nothing else; parseFileverseRef takes <portal>/<fileId>/<cid>', () => {
    const cid = cidOfBytes(Buffer.from('x')).cid;
    assert.equal(ipfsCid(`ipfs://${cid}`), cid); assert.equal(ipfsCid(cid), cid); assert.equal(ipfsCid(`ipfs://${cid}/`), cid);
    assert.equal(ipfsCid('QmYwAPJzv5CZsnA625s3Xf2nemtYgPpHdWEz79ojWnPbdG'), 'QmYwAPJzv5CZsnA625s3Xf2nemtYgPpHdWEz79ojWnPbdG');
    for (const bad of ['ipfs://deleted', '', null, 'https://x/ipfs/' + cid, 'ipfs://' + cid.toUpperCase(), 'Qm123']) assert.equal(ipfsCid(bad), null, String(bad));
    assert.deepEqual(parseFileverseRef(`${PORTAL}/7/${cid}`), { portal: PORTAL, fileId: '7', cid });
    for (const bad of [`${PORTAL}/07/${cid}`, `${PORTAL}/7`, `nope/7/${cid}`, `${PORTAL}/7/deleted`, `${PORTAL}/7/${cid}/extra`]) assert.equal(parseFileverseRef(bad), null, bad);
  });
});

describe('the driver on the fake Agent + gateway', () => {
  test('construction refusals: client shape, gateway origin, portal address, namespace, the cap, the chain lock — and describe() says PUBLIC and billed out loud', async () => {
    const f = await fake();
    assert.throws(() => driverFor(f, { client: null }), { code: 'bad_adapter' });
    assert.throws(() => driverFor(f, { client: { create() {} } }), { code: 'bad_adapter' });
    assert.throws(() => driverFor(f, { gatewayBase: 'http://gateway.example.test' }), { code: 'bad_adapter' }, 'http off loopback');
    assert.throws(() => driverFor(f, { gatewayBase: f.gateway + '/ipfs' }), { code: 'bad_adapter' });
    for (const portalAddress of ['0xshort', PORTAL.slice(2), undefined]) assert.throws(() => driverFor(f, { portalAddress }), { code: 'bad_adapter' }, String(portalAddress));
    for (const namespace of ['', 'Has Space', '-lead', undefined]) assert.throws(() => driverFor(f, { namespace }), { code: 'bad_adapter' }, String(namespace));
    assert.throws(() => driverFor(f, { maxBytes: FILEVERSE_MAX_BYTES + 1 }), { code: 'bad_adapter' });
    assert.throws(() => driverFor(f, { chain: 'gnosis' }), { code: 'mainnet_refused' });
    assert.throws(() => driverFor(f, { chain: 'gnosis', allowMainnet: true }), { code: 'mainnet_refused' });
    assert.doesNotThrow(() => driverFor(f, { chain: 'gnosis', allowMainnet: true, env: { OHANA_MAINNET: '1' } }));
    const d = driverFor(f);
    const desc = d.describe();
    assert.equal(desc.driver, 'fileverse'); assert.equal(desc.chain, 'sepolia'); assert.equal(desc.portal, PORTAL); assert.equal(desc.gateway, f.gateway); assert.match(desc.pinned, /public IPFS.*Pinata.*billed/); assert.match(desc.registry, /PUBLIC.*enumerable/); assert.equal(desc.write_once, true);
    assert.equal(d.exposure, 'public-network'); assert.equal(d.place(), `sepolia/${PORTAL}`); assert.equal(d.limits.maxBytes, 64 * 1024 * 1024);
    for (const verb of ['delete', 'remove', 'update', 'unpin']) assert.equal(d[verb], undefined);
  });
  test('the gate: a public pin needs artist_choice public AND a consent naming public-network for THIS chain+portal — a private agent, a private-cloud consent, another portal\'s consent send nothing; then put → get round trip', async () => {
    const f = await fake(); const keys = owner();
    const { st, gate, d } = storageFor(f, keys, {}, { artistChoice: 'private' });
    const path = P('chunks/aa.chunk'); const bytes = Buffer.from('ciphertext bytes, as the capsule wrote them');
    let e = await rejectsCode(st.put(path, bytes), 'consent_required'); assert.match(e.message, /artist_choice_not_public/);
    gate.artistChoice = 'public'; gate.consent = signCloudConsent({ agentRef: AGENT, provider: 'fileverse', account: d.place(), exposure: 'private-cloud', ownerKeys: keys });
    e = await rejectsCode(st.put(path, bytes), 'consent_required'); assert.match(e.message, /consent_for_another_exposure/);
    gate.consent = signCloudConsent({ agentRef: AGENT, provider: 'fileverse', account: `sepolia/0x${'cd'.repeat(20)}`, exposure: 'public-network', noTakedownAck: true, ownerKeys: keys });
    e = await rejectsCode(st.put(path, bytes), 'consent_required'); assert.match(e.message, /consent_for_another_account/);
    gate.consent = signCloudConsent({ agentRef: AGENT, provider: 'fileverse', account: `gnosis/${PORTAL}`, exposure: 'public-network', noTakedownAck: true, ownerKeys: keys });
    e = await rejectsCode(st.put(path, bytes), 'consent_required'); assert.match(e.message, /consent_for_another_account/, 'a sepolia yes is not a gnosis yes: the chain is in the place');
    assert.equal(f.calls.length, 0, 'nothing reached the client'); assert.equal(f.requests.length, 0, 'nothing reached the gateway');
    gate.consent = signCloudConsent({ agentRef: AGENT, provider: 'fileverse', account: d.place(), exposure: 'public-network', noTakedownAck: true, ownerKeys: keys });
    const r = await st.put(path, bytes);
    const cid = cidOfBytes(bytes).cid;
    assert.deepEqual(r, { path, bytes: bytes.length, ref: `${PORTAL}/1/${cid}`, cid, read_back: true });
    assert.deepEqual(f.creates(), [{ op: 'create', bytes: bytes.length }], 'the raw ciphertext bytes went to create() — never plaintext, never a text wrapper');
    assert.deepEqual(f.pins.get(cid), bytes); assert.equal(f.cidOf(1), cid, 'a file ≤ 256 KiB pins to our own CIDv1 raw/sha2-256');
    assert.deepEqual(await st.get(path), bytes);
    assert.deepEqual(f.requests.at(-1), { method: 'GET', path: `/ipfs/${cid}` });
    assert.deepEqual(await d.headObject(r.ref), { bytes: bytes.length, cid, repointed: false });
    assert.equal(st.uri(path), `fileverse:${PORTAL}/1/${cid}#${cid}`); assert.deepEqual(await st.place(), { id: `fileverse:sepolia/${PORTAL}` }); assert.equal(st.describe().exposure, 'public-network');
    assert.deepEqual(f.calls.map((c) => c.op), ['create', 'getFile', 'getFile', 'getFile', 'getFile', 'getFile'], 'create, then the adapter\'s read-back (HEAD + GET → two getFile), then the test\'s get and headObject');
    assert.equal((await st.put(P('chunks/empty.chunk'), Buffer.alloc(0))).bytes, 0); assert.deepEqual(await st.get(P('chunks/empty.chunk')), Buffer.alloc(0));
  });
  test('the chain lock is read again at every write: the env the owner handed in says "0" now → the next gnosis write is refused, nothing sent', async () => {
    const f = await fake({ chain: 'gnosis' }); const keys = owner();
    const env = { OHANA_MAINNET: '1' };
    const { st } = storageFor(f, keys, { chain: 'gnosis', allowMainnet: true, env });
    await st.put(P('chunks/a.chunk'), Buffer.from('x'));
    env.OHANA_MAINNET = '0';
    await rejectsCode(st.put(P('chunks/b.chunk'), Buffer.from('y')), 'mainnet_refused');
    assert.equal(f.creates().length, 1);
  });
  test('a bigger file (dag-pb CID at the pinning service) still round-trips: the index keeps OUR CID, the ref keeps the portal\'s', async () => {
    const f = await fake({ cidMode: 'dagpb-ish' }); const keys = owner();
    const { st } = storageFor(f, keys);
    const bytes = Buffer.alloc(300_000, 9);
    const r = await st.put(P('chunks/big.chunk'), bytes);
    assert.equal(r.cid, cidOfBytes(bytes).cid); assert.notEqual(parseFileverseRef(r.ref).cid, r.cid, 'the two CIDs differ and nothing assumes they match');
    assert.deepEqual(await st.get(P('chunks/big.chunk')), bytes);
  });
  test('the fake fails closed like the SDK and its services, and the driver believes it: storage not set up → put_failed; Pinata down → put_failed; an answer naming another portal → put_failed; no fileId → put_failed; nothing indexed', async () => {
    const keys = owner();
    const a = storageFor(await fake({ setUp: false }), keys);
    let e = await rejectsCode(a.st.put(P('chunks/a.chunk'), Buffer.from('x')), 'put_failed'); assert.match(e.message, /create refused \(Error\)/);
    const b = storageFor(await fake({ pinataDown: true }), keys);
    e = await rejectsCode(b.st.put(P('chunks/a.chunk'), Buffer.from('x')), 'put_failed'); assert.match(e.message, /PinataError/);
    const odd = await fake(); const real = odd.client.create.bind(odd.client); odd.client.create = async (o) => ({ ...(await real(o)), portalAddress: '0x' + 'ef'.repeat(20) }); const c = storageFor(odd, keys);
    e = await rejectsCode(c.st.put(P('chunks/a.chunk'), Buffer.from('x')), 'put_failed'); assert.match(e.message, /another portal/);
    const noId = await fake(); noId.client.create = async () => ({ hash: '0x00' }); const d = storageFor(noId, keys);
    e = await rejectsCode(d.st.put(P('chunks/a.chunk'), Buffer.from('x')), 'put_failed'); assert.match(e.message, /no uint fileId/);
    for (const x of [a, b, c, d]) assert.equal(await x.st.has(P('chunks/a.chunk')), false);
  });
  test('reads: the record re-pointed to other bytes → integrity (a tampered copy); the gateway serving altered bytes → integrity; unpinned → null; ipfs://deleted on chain → null; a ref of another portal → get_failed; a bad ref → get_failed', async () => {
    const f = await fake(); const keys = owner();
    const { st, d } = storageFor(f, keys);
    const a = P('chunks/a.chunk'); const r = await st.put(a, Buffer.from('aaaa-ciphertext-aaaa'));
    const cid = parseFileverseRef(r.ref).cid;
    f.repoint(1, Buffer.from('someone wrote a poem here')); let e = await rejectsCode(st.get(a), 'integrity'); assert.match(e.message, /names other bytes/);
    assert.equal((await d.headObject(r.ref)).repointed, true);
    f.files.get('1').contentIpfsHash = 'ipfs://' + cid; f.flip(cid); e = await rejectsCode(st.get(a), 'integrity'); assert.match(e.message, /does not hash/);
    f.unpin(cid); assert.equal(await st.get(a), null); assert.equal(await d.headObject(r.ref), null); assert.equal(await st.has(a), true, 'has() answers from the index, honestly');
    const b = P('chunks/b.chunk'); const rb = await st.put(b, Buffer.from('bbbb')); f.chainDelete(2); assert.equal(await st.get(b), null); assert.equal(await d.headObject(rb.ref), null);
    await rejectsCode(d.getObject(`0x${'cd'.repeat(20)}/1/${cid}`), 'get_failed');
    await rejectsCode(d.getObject('../x'), 'get_failed');
    const n = f.requests.length; assert.equal(await st.get(P('chunks/never.chunk')), null); assert.equal(f.requests.length, n);
    f.client.getFile = async () => 'nope'; await rejectsCode(st.get(a), 'get_failed');
  });
  test('the record\'s portal is the SDK\'s portalData OBJECT (PAʻA CLOUD-2): the fake answers that shape; a record naming ANOTHER portal (object or string) → get_failed, never bytes; a string of this portal is taken too; the record is never spread, no key of it reaches a message', async () => {
    const f = await fake(); const keys = owner();
    const { st, d } = storageFor(f, keys);
    const a = P('chunks/a.chunk'); const r = await st.put(a, Buffer.from('aaaa-ciphertext-aaaa'));
    const rec = await f.client.getFile(1);
    assert.equal(typeof rec.portal, 'object'); assert.equal(rec.portal.portalAddress, PORTAL); assert.ok(!('portalKeys' in rec.portal), 'the fake carries no keys; the real object does — the driver must never spread it');
    assert.deepEqual(await st.get(a), Buffer.from('aaaa-ciphertext-aaaa'), 'the object shape passes the portal check');
    const real = f.client.getFile.bind(f.client);
    const secret = 'did:key:z' + 'Q'.repeat(40);
    const other = { portalAddress: '0x' + 'EF'.repeat(20), owner: rec.portal.owner, namespace: 'ns', portalKeys: { viewDID: secret, editDID: secret }, verifiers: {} };
    f.client.getFile = async (id) => ({ ...(await real(id)), portal: other });
    let e = await rejectsCode(st.get(a), 'get_failed'); assert.match(e.message, /another portal/); assert.ok(!e.message.includes(secret) && !e.message.includes('EF'.repeat(20)));
    e = await rejectsCode(d.headObject(r.ref), 'get_failed'); assert.match(e.message, /another portal/);
    f.client.getFile = async (id) => ({ ...(await real(id)), portal: '0x' + 'ef'.repeat(20) });
    e = await rejectsCode(st.get(a), 'get_failed'); assert.match(e.message, /another portal/, 'a string naming another portal');
    f.client.getFile = async (id) => ({ ...(await real(id)), portal: PORTAL.toUpperCase().replace('0X', '0x') });
    assert.deepEqual(await st.get(a), Buffer.from('aaaa-ciphertext-aaaa'), 'a string of THIS portal, in another case, passes');
    f.client.getFile = async (id) => ({ ...(await real(id)), portal: {} });
    e = await rejectsCode(st.get(a), 'get_failed'); assert.match(e.message, /another portal/, 'an object without an address is not this portal');
    for (const portal of [undefined, null, 7]) { f.client.getFile = async (id) => ({ ...(await real(id)), portal }); await rejectsCode(st.get(a), 'get_failed'); }
  });
  test('"no such file" is the CONTRACT\'s answer only (CLOUD-9): the real contract hands back empty strings → null (a lost copy); a ContractFunctionExecutionError "does not exist" → null; an RPC/transport error whose text happens to say "not found" → get_failed, the copy is NOT counted lost', async () => {
    const f = await fake(); const keys = owner();
    const { st, d } = storageFor(f, keys);
    const a = P('chunks/a.chunk'); const r = await st.put(a, Buffer.from('x'));
    assert.equal(await d.getObject(`${PORTAL}/99/${parseFileverseRef(r.ref).cid}`), null, 'an unknown id answers empty strings in the fake, as the mapping does → null');
    const g = await fake({ contractThrows: true }); const { d: dg } = storageFor(g, keys);
    assert.equal(await dg.getObject(`${PORTAL}/99/${parseFileverseRef(r.ref).cid}`), null, 'the revert shape → null too');
    const rpcUrl = ['https://api.pimlico.io/v2/sepolia/rpc?apikey=', 'pim_' + 'k'.repeat(20)].join('');
    f.client.getFile = async () => { const e = new Error(`HTTP request failed.\nURL: ${rpcUrl}\nDetails: method not found`); e.name = 'HttpRequestError'; throw e; };
    let e = await rejectsCode(st.get(a), 'get_failed'); assert.match(e.message, /portal read failed \(HttpRequestError\)/); assert.ok(!e.message.includes('pim_') && !e.message.includes('apikey'), 'the error NAME only — a viem message carries the RPC URL with the key');
    f.client.getFile = async () => { const x = new Error('the file does not exist (said by a proxy)'); x.name = 'ProxyError'; throw x; };
    e = await rejectsCode(st.get(a), 'get_failed'); assert.match(e.message, /ProxyError/, 'the words alone do not make a lost copy; the error name must be the contract\'s');
    f.client.getFile = async () => { const x = new Error('File 1 does not exist'); x.name = 'ContractFunctionExecutionError'; throw x; };
    assert.equal(await st.get(a), null);
  });
  test('size: above maxBytes → bad_bytes before any call; the index is plain JSON the owner keeps and a NEW adapter reads it; a ref that is not <portal>/<fileId>/<cid> is refused', async () => {
    const keys = owner();
    const f = await fake(); const { st, d, gate } = storageFor(f, keys, { maxBytes: 100 });
    await rejectsCode(st.put(P('chunks/big.chunk'), Buffer.alloc(101)), 'bad_bytes'); assert.equal(f.calls.length, 0);
    await st.put(P('chunks/a.chunk'), Buffer.alloc(100, 3));
    const saved = JSON.parse(JSON.stringify(st.index));
    const again = createObjectStorage({ driver: d, gate, index: saved });
    assert.deepEqual(await again.get(P('chunks/a.chunk')), Buffer.alloc(100, 3));
    const bad = JSON.parse(JSON.stringify(saved)); bad[P('chunks/a.chunk')].ref = `${PORTAL}/1`;
    assert.throws(() => createObjectStorage({ driver: d, gate, index: bad }), { code: 'bad_index' });
  });
  test('the driver touches the client through create() and getFile() ONLY — never update(), delete() or unpin() (law L5); its one network call is a GET of /ipfs/<cid> on the configured gateway through drivers/http.mjs; it imports nothing of Fileverse, Pinata or viem and reads no environment of its own', async () => {
    const keys = owner();
    const f = await fake(); const { st, d } = storageFor(f, keys);
    await st.put(P('chunks/a.chunk'), Buffer.from('x')); await st.put(P('chunks/a.chunk'), Buffer.from('y')); await st.get(P('chunks/a.chunk')); const ref = st.index[P('chunks/a.chunk')].ref; await d.headObject(ref);
    assert.deepEqual([...new Set(f.calls.map((c) => c.op))].sort(), ['create', 'getFile']);
    assert.ok(f.requests.every((q) => /^\/ipfs\/[A-Za-z0-9]+$/.test(q.path) && (q.method === 'GET' || q.method === 'HEAD')));
    const strip = (src) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`\\])\/\/.*$/gm, '$1');
    const code = strip(await readFile(join(ROOT, 'src/adapters/drivers/fileverse.mjs'), 'utf8'));
    assert.equal((code.match(/client\.create\(/g) ?? []).length, 1); assert.equal((code.match(/client\.getFile\(/g) ?? []).length, 1, 'one record() helper reads the portal');
    assert.equal((code.match(/client\.[a-zA-Z]+\(/g) ?? []).length, 2, 'no other call on the client');
    assert.equal((code.match(/\brequest\(/g) ?? []).length, 2, 'getObject and headObject, one gateway call each'); assert.ok(!/\bfetch\s*\(|fetchImpl\s*\(/.test(code));
    assert.ok(!/client\.(update|delete|unpin)|process\.env|\bimport\s*\(|from '(@fileverse|pinata|viem)/.test(code));
  });
});
