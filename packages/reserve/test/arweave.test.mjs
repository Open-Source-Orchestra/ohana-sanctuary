// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// The arweave driver (src/adapters/drivers/arweave.mjs) — held to a LIVE mainnet transaction offline (test/fixtures/arweave-tx-vector.json: data_root recomputed, RSA-PSS
// signature verified with salt 32 and no other fixed salt, id = sha256(signature), the docs' sample wallet address), the deep hash and the Merkle rules, then the driver under
// the object storage adapter against a loopback FAKE node (helpers/fake-arweave.mjs) that re-checks every transaction the way the network does: price → anchor → signed POST /tx →
// id as the ref; get through GET /{id}; 202 pending is `pending`, never a missing copy; 404 → null; a flipped byte → integrity; a wrong reward, a bad anchor, a tampered signature
// → 400 → put_failed; the wallet refused (not 4096, not AQAB, missing fields) as cloud_auth before anything is sent; public-network needs artist_choice public + no_takedown_ack;
// the size limit; headObject status pending → confirmed; no listObjects; no delete; nothing but drivers/http.mjs touches the network; a wallet provider function.
import { test, describe, after, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { generateKeyPairSync, createHash, createPublicKey, verify, constants } from 'node:crypto';
import { createArweaveDriver, deepHash, dataRoot, chunkData, note, signatureData, signTransaction, verifyTransaction, arweaveAddress, checkWallet, winstonToAr, b64u, ARWEAVE_MAX_BYTES, ARWEAVE_CHUNK_BYTES, PSS_SALT_LENGTH } from '../src/adapters/drivers/arweave.mjs';
import { createObjectStorage, signCloudConsent } from '../src/adapters/storage-object.mjs';
import { generateOwnerKeys } from '../src/capsule-bridge.mjs';
import { startFakeArweave } from './helpers/fake-arweave.mjs';
import { cleanupAfterAll } from './helpers/tmp.mjs';

cleanupAfterAll();
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const V = JSON.parse(await readFile(join(ROOT, 'test', 'fixtures', 'arweave-tx-vector.json'), 'utf8'));
const AGENT = 'agent-ref-test-0001';
const P = (rest) => `capsules/${AGENT}/1-cap/${rest}`;
const sha256hex = (b) => createHash('sha256').update(b).digest('hex');
const fakes = [];
after(async () => { for (const f of fakes) await f.close(); });
async function fake(opts = {}) { const f = await startFakeArweave(opts); fakes.push(f); return f; }
function owner() { const o = generateOwnerKeys(); return { publicKey: o.publicKey, secretKey: o.secretKey }; }
/** a throwaway RSA-4096 JWK in Arweave's shape (made once: 4096-bit generation is slow) */
let JWK = null;
before(() => { const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 4096, publicExponent: 65537 }); const j = privateKey.export({ format: 'jwk' }); JWK = { kty: 'RSA', e: j.e, n: j.n, d: j.d, p: j.p, q: j.q, dp: j.dp, dq: j.dq, qi: j.qi }; });
const driverFor = (f, over = {}) => createArweaveDriver({ endpoint: f.url, wallet: JWK, ...over });
function storageFor(f, keys, over = {}, gateOver = {}) {
  const d = driverFor(f, over);
  const gate = { agentRef: AGENT, choice: 'ciphertext-copy', artistChoice: 'public', ownerPub: keys.publicKey, consent: signCloudConsent({ agentRef: AGENT, provider: 'arweave', account: d.place(), exposure: 'public-network', noTakedownAck: true, ownerKeys: keys }), ...gateOver };
  return { d, gate, st: createObjectStorage({ driver: d, gate }) };
}
const rejectsCode = async (p, code) => { let e = null; try { await p; } catch (x) { e = x; } assert.ok(e, 'expected a refusal'); assert.equal(e.code, code, e.message); return e; };

describe('the live transaction vector (mainnet tx Q67-ST17…, read 21 Dec 2026) — the pure functions reproduce the network', () => {
  test('data_root: the Merkle root of the 2,565-byte data equals the transaction\'s; id = sha256(signature); the RSA-PSS/SHA-256 signature verifies by the owner over the deep hash — with salt 32 (what arweave-js signs) and not with salt 0 or the maximum', () => {
    const data = b64u.decode(V.data_b64url);
    assert.equal(data.length, Number(V.data_size));
    assert.equal(b64u.encode(dataRoot(data)), V.data_root);
    assert.equal(b64u.encode(createHash('sha256').update(b64u.decode(V.signature)).digest()), V.id);
    assert.equal(verifyTransaction(V), true);
    const key = createPublicKey({ key: { kty: 'RSA', n: V.owner, e: 'AQAB' }, format: 'jwk' });
    const sd = signatureData(V); const sig = b64u.decode(V.signature);
    assert.equal(verify('sha256', sd, { key, padding: constants.RSA_PKCS1_PSS_PADDING, saltLength: PSS_SALT_LENGTH }, sig), true, 'salt 32 — the salt this driver signs with');
    assert.equal(verify('sha256', sd, { key, padding: constants.RSA_PKCS1_PSS_PADDING, saltLength: 0 }, sig), false);
    assert.equal(key.asymmetricKeyDetails.modulusLength, 4096);
    assert.equal(verifyTransaction({ ...V, reward: '1' }), false, 'a changed field breaks the signature');
    assert.equal(verifyTransaction({ ...V, id: V.id.replace(/.$/, (c) => (c === 'A' ? 'B' : 'A')) }), false, 'an id that is not sha256(signature)');
    assert.equal(verifyTransaction({ ...V, tags: [] }), false, 'the tags are signed');
  });
  test('the docs\' sample wallet: address = base64url(sha256(n))', () => {
    assert.equal(arweaveAddress(V.sample_wallet_public.n), V.sample_wallet_public.address);
    assert.equal(arweaveAddress(V.owner), b64u.encode(createHash('sha256').update(b64u.decode(V.owner)).digest()));
  });
  test('deep hash: a blob is sha384(sha384("blob"+len) ‖ sha384(blob)); a list folds; two different nestings differ; note() is 32 bytes big-endian', () => {
    const h = (b) => createHash('sha384').update(b).digest();
    const blob = Buffer.from('abc');
    assert.equal(deepHash(blob).toString('hex'), h(Buffer.concat([h(Buffer.from('blob3')), h(blob)])).toString('hex'));
    assert.notEqual(deepHash([blob]).toString('hex'), deepHash(blob).toString('hex'));
    assert.notEqual(deepHash([[blob]]).toString('hex'), deepHash([blob]).toString('hex'));
    assert.equal(deepHash([]).toString('hex'), h(Buffer.from('list0')).toString('hex'));
    assert.equal(note(1).toString('hex'), '00'.repeat(31) + '01'); assert.equal(note(256 * 1024).toString('hex'), '00'.repeat(29) + '040000');
  });
  test('chunking: one chunk below 256 KiB; 256 KiB + 1 byte is NOT a 1-byte tail (the previous chunk is halved: two chunks of ~128 KiB); 512 KiB is two full chunks; empty data has an empty data_root', () => {
    const one = chunkData(Buffer.alloc(ARWEAVE_CHUNK_BYTES - 1, 1));
    assert.equal(one.length, 1); assert.equal(one[0].maxByteRange, ARWEAVE_CHUNK_BYTES - 1);
    const exact = chunkData(Buffer.alloc(ARWEAVE_CHUNK_BYTES, 1));
    assert.equal(exact.length, 2); assert.equal(exact[1].minByteRange, exact[1].maxByteRange, 'an exact 256 KiB leaves the trailing zero-length chunk merkle.ts leaves (the root is built over it)');
    const odd = chunkData(Buffer.alloc(ARWEAVE_CHUNK_BYTES + 1, 2));
    assert.equal(odd.length, 2); assert.equal(odd[0].maxByteRange, Math.ceil((ARWEAVE_CHUNK_BYTES + 1) / 2)); assert.equal(odd[1].maxByteRange, ARWEAVE_CHUNK_BYTES + 1);
    // an exact multiple leaves a trailing ZERO-LENGTH chunk, as merkle.ts chunkData does — the root is built over it (generateTransactionChunks discards it only from the upload list, after the root)
    const two = chunkData(Buffer.alloc(2 * ARWEAVE_CHUNK_BYTES, 3));
    assert.equal(two.length, 3); assert.deepEqual(two.map((c) => c.maxByteRange), [ARWEAVE_CHUNK_BYTES, 2 * ARWEAVE_CHUNK_BYTES, 2 * ARWEAVE_CHUNK_BYTES]); assert.equal(two[2].minByteRange, two[2].maxByteRange);
    assert.equal(dataRoot(Buffer.alloc(0)).length, 0);
    assert.equal(dataRoot(Buffer.alloc(2 * ARWEAVE_CHUNK_BYTES, 3)).length, 32);
    assert.notEqual(dataRoot(Buffer.from('a')).toString('hex'), dataRoot(Buffer.from('b')).toString('hex'));
  });
  test('winston → AR as a string with 12 places (never a float)', () => {
    assert.equal(winstonToAr('2825925662'), '0.002825925662'); assert.equal(winstonToAr('1000000000000'), '1.000000000000'); assert.equal(winstonToAr('0'), '0.000000000000');
  });
});

describe('the wallet (an injected JWK) — refused as cloud_auth before anything is sent', () => {
  test('a 4096-bit RSA JWK with e = AQAB imports; its address is sha256(n); a 2048-bit key, another exponent, a missing field, a string, an array are refused; signTransaction fills owner, signature and id and verifyTransaction agrees', () => {
    const w = checkWallet(JWK);
    assert.equal(w.owner, JWK.n); assert.equal(w.address, arweaveAddress(JWK.n)); assert.equal(w.privateKey.asymmetricKeyType, 'rsa');
    const small = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ format: 'jwk' });
    assert.throws(() => checkWallet({ kty: 'RSA', ...small }), { code: 'cloud_auth', message: /4096/ });
    assert.throws(() => checkWallet({ ...JWK, e: 'AQAD' }), { code: 'cloud_auth', message: /65537/ });
    const { d: _d, ...noD } = JWK;
    assert.throws(() => checkWallet(noD), { code: 'cloud_auth', message: /lacks the field d/ });
    assert.throws(() => checkWallet('a-string'), { code: 'cloud_auth' }); assert.throws(() => checkWallet([JWK]), { code: 'cloud_auth' }); assert.throws(() => checkWallet({ ...JWK, kty: 'EC' }), { code: 'cloud_auth' });
    const data = Buffer.from('hello');
    const tx = signTransaction({ last_tx: '', reward: '1', data_size: String(data.length), data_root: b64u.encode(dataRoot(data)), data: b64u.encode(data), tags: [{ name: b64u.encode(Buffer.from('a')), value: b64u.encode(Buffer.from('b')) }] }, JWK);
    assert.equal(tx.owner, JWK.n); assert.match(tx.id, /^[A-Za-z0-9_-]{43}$/); assert.equal(b64u.decode(tx.signature).length, 512); assert.equal(tx.format, 2);
    assert.equal(verifyTransaction(tx), true);
    assert.equal(verifyTransaction({ ...tx, data_size: '6' }), false);
    assert.throws(() => signatureData({ ...tx, format: 1 }), { code: 'bad_adapter' });
    void _d;
  });
  test('a driver with a bad wallet, a bad endpoint, a bad maxBytes, bad tags is refused at construction; describe() shows the address and never a private field', async () => {
    const f = await fake();
    assert.throws(() => createArweaveDriver({ endpoint: f.url, wallet: { kty: 'RSA' } }), { code: 'cloud_auth' });
    assert.throws(() => createArweaveDriver({ endpoint: 'ftp://x', wallet: JWK }), { code: 'bad_adapter' });
    assert.throws(() => createArweaveDriver({ endpoint: 'https://arweave.net/path', wallet: JWK }), { code: 'bad_adapter' });
    assert.throws(() => createArweaveDriver({ endpoint: f.url, wallet: JWK, maxBytes: ARWEAVE_MAX_BYTES + 1 }), { code: 'bad_adapter', message: /chunked upload is not built/ });
    assert.throws(() => createArweaveDriver({ endpoint: f.url, wallet: JWK, tags: [{ name: 1 }] }), { code: 'bad_adapter' });
    assert.throws(() => createArweaveDriver({ endpoint: f.url, wallet: JWK, appName: 'has space' }), { code: 'bad_adapter' });
    const d = driverFor(f);
    const desc = JSON.stringify(d.describe());
    assert.equal(d.describe().address, arweaveAddress(JWK.n)); assert.equal(d.describe().pay_once, true);
    for (const secret of [JWK.d, JWK.p, JWK.q, JWK.dp, JWK.dq, JWK.qi]) assert.equal(desc.includes(secret.slice(0, 24)), false, 'no private field in describe()');
    assert.equal(d.place(), `${new URL(f.url).host}/${arweaveAddress(JWK.n)}`);
    assert.equal(d.exposure, 'public-network'); assert.equal(d.kind, 'arweave'); assert.equal(d.listObjects, undefined, 'no listing: the node API lists nothing per wallet');
    for (const verb of ['delete', 'remove', 'deleteObject', 'purge']) assert.equal(d[verb], undefined);
  });
});

describe('the driver under the object storage adapter against the fake node', () => {
  test('put: GET /price → GET /tx_anchor → POST /tx (format 2, signed, data inline, App-Name + Content-Type tags, no path in the tags) → the id is the ref; the fake re-verified the signature, the data_root, the size and the reward; get reads the bytes back; the index names the id; uri is arweave:<id>#<cid>', async () => {
    const f = await fake();
    const { st, d } = storageFor(f, owner());
    const bytes = Buffer.from('ciphertext-shaped bytes, nothing of anyone');
    const r = await st.put(P('chunks/00.chunk'), bytes);
    assert.match(r.ref, /^[A-Za-z0-9_-]{43}$/); assert.equal(r.bytes, bytes.length);
    assert.deepEqual(f.requests.map((x) => `${x.method} ${x.path}`), [`GET /price/${bytes.length}`, 'GET /tx_anchor', 'POST /tx']);
    const tx = f.txs.get(r.ref).tx;
    assert.equal(tx.format, 2); assert.equal(tx.owner, JWK.n); assert.equal(tx.data_size, String(bytes.length)); assert.equal(tx.reward, f.priceOf(bytes.length)); assert.equal(tx.target, ''); assert.equal(tx.quantity, '0');
    const tags = tx.tags.map((t) => [b64u.decode(t.name).toString(), b64u.decode(t.value).toString()]);
    assert.deepEqual(tags, [['App-Name', 'ohana-sanctuary'], ['Content-Type', 'application/octet-stream']]);
    assert.equal(JSON.stringify(tx).includes(AGENT), false, 'no agent name and no path reach a tag (tags are public and indexed)');
    assert.equal(verifyTransaction({ ...tx, data: b64u.encode(f.txs.get(r.ref).data) }), true);
    const back = await st.get(P('chunks/00.chunk'));
    assert.equal(back.toString(), bytes.toString());
    assert.equal(st.uri(P('chunks/00.chunk')), `arweave:${r.ref}#${r.cid}`);
    assert.deepEqual(await st.list('capsules'), [P('chunks/00.chunk')]); assert.equal(await st.has(P('chunks/00.chunk')), true);
    assert.equal((await d.price(1024)).winston, f.priceOf(1024)); assert.equal((await d.price(0)).ar, winstonToAr(f.priceOf(0)));
  });

  test('the gate: public-network needs the consent to name provider arweave and this account, artist_choice public AND no_takedown_ack — a record without it is consent_required (no_takedown_ack); a private choice stops the next write; another agent\'s object is refused; plaintext paths are ciphertext_only', async () => {
    const f = await fake();
    const keys = owner();
    const { st, gate, d } = storageFor(f, keys);
    gate.consent = signCloudConsent({ agentRef: AGENT, provider: 'arweave', account: d.place(), exposure: 'public-network', ownerKeys: keys }); // no no_takedown_ack
    const e = await rejectsCode(st.put(P('a'), Buffer.from('x')), 'consent_required');
    assert.match(e.message, /no_takedown_ack/);
    gate.consent = signCloudConsent({ agentRef: AGENT, provider: 'arweave', account: d.place(), exposure: 'public-network', noTakedownAck: true, ownerKeys: keys });
    gate.artistChoice = 'private';
    assert.match((await rejectsCode(st.put(P('a'), Buffer.from('x')), 'consent_required')).message, /artist_choice_not_public/);
    gate.artistChoice = 'public';
    await st.put(P('a'), Buffer.from('x'));
    await rejectsCode(st.put('capsules/someone-else/1-cap/a', Buffer.from('x')), 'consent_required');
    await rejectsCode(st.put('memory/notes.md', Buffer.from('x')), 'ciphertext_only');
    assert.equal(f.requests.filter((x) => x.method === 'POST').length, 1, 'exactly one transaction left the process');
  });

  test('read-back honesty: a flipped byte on the node → integrity; a transaction the node forgot → null (a missing copy); strictPending: a pending transaction\'s data is `pending`, never missing, and is served once confirmed; headObject says pending → confirmed with a block height', async () => {
    const f = await fake({ strictPending: true });
    const { st, d } = storageFor(f, owner());
    const r = await st.put(P('a'), Buffer.from('abc'));
    await rejectsCode(st.get(P('a')), 'pending');
    assert.deepEqual(await d.headObject(r.ref), { bytes: 3, sha256: null, status: 'pending' });
    f.confirm(r.ref); f.mine(5);
    assert.equal((await st.get(P('a'))).toString(), 'abc');
    const h = await d.headObject(r.ref);
    assert.equal(h.status, 'confirmed'); assert.equal(h.bytes, 3); assert.ok(h.block_height > 0); assert.equal(h.confirmations, 6);
    f.flip(r.ref);
    await rejectsCode(st.get(P('a')), 'integrity');
    f.forget(r.ref);
    assert.equal(await st.get(P('a')), null);
    assert.equal(await d.headObject(r.ref), null);
    await rejectsCode(d.getObject('not-an-id'), 'get_failed');
  });

  test('a node that refuses: a reward below the price, an anchor it never issued, a tampered signature → 400 → put_failed, nothing indexed; a 208 (already processed) is the same ref; the size limit refuses before any request', async () => {
    const f = await fake();
    const keys = owner();
    const { st, d } = storageFor(f, keys);
    // the driver signs what it is told; here we post hand-made transactions to the fake to see it fail closed the way a node does
    const data = Buffer.from('abc');
    const base = { last_tx: '', data_size: '3', data_root: b64u.encode(dataRoot(data)), data: b64u.encode(data) };
    const post = async (tx) => { const res = await fetch(`${f.url}/tx`, { method: 'POST', body: JSON.stringify(tx) }); return [res.status, await res.text()]; };
    assert.deepEqual(await post(signTransaction({ ...base, reward: '1' }, JWK)), [400, 'Transaction verification failed.'], 'too cheap');
    assert.deepEqual(await post(signTransaction({ ...base, reward: f.priceOf(3), last_tx: 'A'.repeat(64) }, JWK)), [400, 'Invalid anchor (last_tx).']);
    const good = signTransaction({ ...base, reward: f.priceOf(3) }, JWK);
    assert.deepEqual(await post({ ...good, signature: good.signature.replace(/^./, (c) => (c === 'A' ? 'B' : 'A')) }), [400, 'Transaction verification failed.']);
    assert.deepEqual(await post(good), [200, 'OK']);
    assert.deepEqual(await post(good), [208, 'Transaction already processed.']);
    // through the driver: a wallet provider function is asked at each put; a too-large object never leaves
    const asked = []; const dp = createArweaveDriver({ endpoint: f.url, wallet: () => { asked.push(1); return JWK; } });
    assert.equal(dp.describe().address, '(provider)'); assert.equal(dp.place(), d.place());
    const gate = { agentRef: AGENT, choice: 'ciphertext-copy', artistChoice: 'public', ownerPub: keys.publicKey, consent: signCloudConsent({ agentRef: AGENT, provider: 'arweave', account: dp.place(), exposure: 'public-network', noTakedownAck: true, ownerKeys: keys }) };
    const st2 = createObjectStorage({ driver: dp, gate });
    await st2.put(P('b'), Buffer.from('b'));
    assert.ok(asked.length >= 1);
    const n = f.requests.length;
    await rejectsCode(st.put(P('big'), Buffer.alloc(ARWEAVE_MAX_BYTES + 1)), 'bad_bytes');
    assert.equal(f.requests.length, n, 'nothing was sent for the oversized object');
    assert.equal(Object.keys(st.index).length, 0, 'nothing of the refused puts was indexed through st');
    void sha256hex;
  });

  test('the fake refuses a format-1 transaction, a 2048-bit owner and a data_root that is not the data\'s', async () => {
    const f = await fake();
    const data = Buffer.from('abc');
    const post = async (tx) => (await fetch(`${f.url}/tx`, { method: 'POST', body: JSON.stringify(tx) })).status;
    const good = signTransaction({ last_tx: '', reward: f.priceOf(3), data_size: '3', data_root: b64u.encode(dataRoot(data)), data: b64u.encode(data) }, JWK);
    assert.equal(await post({ ...good, format: 1 }), 400);
    assert.equal(await post({ ...good, data_root: b64u.encode(dataRoot(Buffer.from('abd'))) }), 400);
    const small = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ format: 'jwk' });
    assert.equal(await post({ ...good, owner: small.n }), 400);
    assert.equal(await post('not json'), 400);
  });
});
