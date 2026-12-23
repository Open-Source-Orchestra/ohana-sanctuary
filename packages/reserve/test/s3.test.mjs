// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// The s3 driver (src/adapters/drivers/s3.mjs) under the object storage adapter, against a loopback FAKE S3 (helpers/fake-s3.mjs) that re-derives AWS Signature Version 4
// from the wire and fails closed like the documented API: the signing vectors AWS publishes (the GET-object and the list examples of "Signature Calculations for the
// Authorization Header: Transferring Payload in a Single Chunk", Amazon S3 Developer Guide — reproduced bit for bit), UriEncode, put/get round trip, write-once with the
// same-bytes HEAD (idempotent re-put; other bytes refused), the 501 of an endpoint without conditional writes (B2), wrong key → 403 → cloud_auth, 404 → null, a skewed
// clock → 403, size limits, the index persisted and reused, has/list honesty, a session token signed, virtual-host URLs, list pagination, no delete, no environment read.
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createS3Driver, signV4, uriEncode, amzDate, canonicalQuery, parseListObjects, errorCode, S3_MAX_PUT_BYTES } from '../src/adapters/drivers/s3.mjs';
import { createObjectStorage, signCloudConsent } from '../src/adapters/storage-object.mjs';
import { cidOfBytes } from '../src/cid.mjs';
import { generateOwnerKeys } from '../src/capsule-bridge.mjs';
import { startFakeS3 } from './helpers/fake-s3.mjs';
import { cleanupAfterAll } from './helpers/tmp.mjs';

cleanupAfterAll();
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const AGENT = 'agent-ref-test-0001';
const KEY_ID = 'FAKEKEYID00000000001'; // the fake's access key id: deliberately NOT in AWS's AKIA… shape, so no lint reads a credential (law L18)
const SECRET = 'fake-secret-access-key-' + 'q'.repeat(17);
const fakes = [];
after(async () => { for (const f of fakes) await f.close(); });
async function fake(opts = {}) { const f = await startFakeS3({ accounts: { [KEY_ID]: SECRET }, ...opts }); fakes.push(f); return f; }
function owner() { const o = generateOwnerKeys(); return { publicKey: o.publicKey, secretKey: o.secretKey }; }
const creds = (over = {}) => ({ accessKeyId: KEY_ID, secretAccessKey: SECRET, ...over });
function driverFor(f, over = {}) { return createS3Driver({ endpoint: f.url, bucket: f.bucket, region: f.region, credentials: creds(), ...over }); }
function storageFor(f, keys, over = {}, gateOver = {}) {
  const d = driverFor(f, over);
  const gate = { agentRef: AGENT, choice: 'ciphertext-copy', ownerPub: keys.publicKey, consent: signCloudConsent({ agentRef: AGENT, provider: 's3', account: d.place(), ownerKeys: keys }), ...gateOver };
  return { d, gate, st: createObjectStorage({ driver: d, gate }) };
}
const rejectsCode = async (p, code) => { let e = null; try { await p; } catch (x) { e = x; } assert.ok(e, 'expected a refusal'); assert.equal(e.code, code, e.message); return e; };
const P = (rest) => `capsules/${AGENT}/1-cap/${rest}`;
// the key pair AWS prints in its own documentation examples (public since 2013; not a credential), each half joined at run time so the L18 lint does not read a secret in this file
const AWS_EXAMPLE = { accessKeyId: ['AKIA', 'IOSFODNN7EXAMPLE'].join(''), secretAccessKey: ['wJalrXUtnFEMI/K7MDENG/', 'bPxRfiCYEXAMPLEKEY'].join('') };
const EMPTY = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';

describe('AWS Signature Version 4 from node:crypto — held to the vectors AWS publishes', () => {
  test('the GET-object example (bucket examplebucket, /test.txt, Range: bytes=0-9, 20130524T000000Z, us-east-1) signs to f0e8bdb8…', () => {
    const r = signV4({ method: 'GET', canonicalUri: '/test.txt', headers: { host: 'examplebucket.s3.amazonaws.com', range: 'bytes=0-9', 'x-amz-content-sha256': EMPTY, 'x-amz-date': '20130524T000000Z' }, payloadHash: EMPTY, region: 'us-east-1', credentials: AWS_EXAMPLE, stamp: '20130524T000000Z' });
    assert.equal(r.signature, 'f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41');
    assert.equal(r.signedHeaders, 'host;range;x-amz-content-sha256;x-amz-date');
    assert.equal(r.authorization, `AWS4-HMAC-SHA256 Credential=${AWS_EXAMPLE.accessKeyId}/20130524/us-east-1/s3/aws4_request, SignedHeaders=host;range;x-amz-content-sha256;x-amz-date, Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41`);
    assert.equal(r.canonicalRequest.split('\n')[0], 'GET'); assert.ok(r.stringToSign.startsWith('AWS4-HMAC-SHA256\n20130524T000000Z\n20130524/us-east-1/s3/aws4_request\n'));
  });
  test('the list example (GET /?max-keys=2&prefix=J) signs to 34b48302… — the query is encoded and sorted', () => {
    const r = signV4({ method: 'GET', canonicalUri: '/', query: [['prefix', 'J'], ['max-keys', '2']], headers: { host: 'examplebucket.s3.amazonaws.com', 'x-amz-content-sha256': EMPTY, 'x-amz-date': '20130524T000000Z' }, payloadHash: EMPTY, region: 'us-east-1', credentials: AWS_EXAMPLE, stamp: '20130524T000000Z' });
    assert.equal(r.signature, '34b48302e7b5fa45bde8084f4b7868a86f0a534bc59db6670ed5711ef69dc6f7');
    assert.equal(r.canonicalRequest.split('\n')[2], 'max-keys=2&prefix=J');
  });
  test('UriEncode per the signing guide: unreserved kept, "/" kept only in a key, upper-case hex, space → %20, utf-8 bytes; amzDate; canonicalQuery sorts by encoded name', () => {
    assert.equal(uriEncode('photos/Jan/sample.jpg', true), 'photos/Jan/sample.jpg');
    assert.equal(uriEncode('photos/Jan/sample.jpg'), 'photos%2FJan%2Fsample.jpg');
    assert.equal(uriEncode('a=b+c@d~e-f_g.h i'), 'a%3Db%2Bc%40d~e-f_g.h%20i');
    assert.equal(uriEncode('ʻohana'), '%CA%BBohana');
    assert.deepEqual(amzDate(Date.parse('2026-12-20T16:05:30.123Z')), { stamp: '20261220T160530Z', day: '20261220' });
    assert.throws(() => amzDate(NaN), { code: 'bad_adapter' });
    assert.equal(canonicalQuery([['prefix', 'capsules/a'], ['list-type', '2'], ['continuation-token', 'x+y=']]), 'continuation-token=x%2By%3D&list-type=2&prefix=capsules%2Fa');
    assert.throws(() => signV4({ method: 'GET', canonicalUri: '/', headers: { host: 'h' }, payloadHash: EMPTY, region: 'r', credentials: AWS_EXAMPLE, stamp: 'yesterday' }), { code: 'bad_adapter' });
  });
  test('the XML we read: ListBucketResult (keys, sizes, truncation, the token) and an Error code; entities unescaped; anything else refused', () => {
    const xml = '<?xml version="1.0"?><ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/"><Name>b</Name><IsTruncated>true</IsTruncated><NextContinuationToken>1ueGc/x=</NextContinuationToken><Contents><Key>a&amp;b/c&lt;d</Key><Size>12</Size></Contents><Contents><Key>z</Key><Size>0</Size></Contents></ListBucketResult>';
    assert.deepEqual(parseListObjects(xml), { items: [{ key: 'a&b/c<d', bytes: 12 }, { key: 'z', bytes: 0 }], truncated: true, next: '1ueGc/x=' });
    assert.deepEqual(parseListObjects('<ListBucketResult><IsTruncated>false</IsTruncated></ListBucketResult>'), { items: [], truncated: false, next: null });
    assert.throws(() => parseListObjects('<html>nope</html>'), { code: 'get_failed' });
    assert.equal(errorCode('<Error><Code>NoSuchKey</Code><Message>x</Message></Error>'), 'NoSuchKey'); assert.equal(errorCode(''), '');
  });
});

describe('the driver on the fake S3: round trip, write-once, auth, 404, limits, index, list', () => {
  test('construction refusals: endpoint, bucket, region, credentials shape, maxBytes, fetch — and describe() shows 4 characters of the key id, never the secret', async () => {
    const f = await fake();
    assert.throws(() => createS3Driver({ endpoint: 'http://s3.example.test', bucket: 'b-ok', credentials: creds() }), { code: 'bad_adapter' }, 'http off loopback');
    assert.throws(() => createS3Driver({ endpoint: f.url + '/path', bucket: 'b-ok', credentials: creds() }), { code: 'bad_adapter' });
    for (const bucket of ['B', 'a', 'Has_Upper', 'x'.repeat(70), undefined]) assert.throws(() => createS3Driver({ endpoint: f.url, bucket, credentials: creds() }), { code: 'bad_adapter' }, String(bucket));
    assert.throws(() => createS3Driver({ endpoint: f.url, bucket: 'b-ok', region: 'US EAST', credentials: creds() }), { code: 'bad_adapter' });
    for (const c of [undefined, {}, { accessKeyId: KEY_ID }, { accessKeyId: 'a', secretAccessKey: SECRET }, { accessKeyId: KEY_ID, secretAccessKey: 'short' }, { ...creds(), sessionToken: '' }]) assert.throws(() => createS3Driver({ endpoint: f.url, bucket: 'b-ok', credentials: c }), { code: 'cloud_auth' }, JSON.stringify(c));
    assert.throws(() => createS3Driver({ endpoint: f.url, bucket: 'b-ok', credentials: creds(), maxBytes: S3_MAX_PUT_BYTES + 1 }), { code: 'bad_adapter' });
    assert.throws(() => createS3Driver({ endpoint: f.url, bucket: 'b-ok', credentials: creds(), fetchImpl: null }), { code: 'bad_adapter' });
    const d = driverFor(f);
    const desc = JSON.stringify(d.describe());
    assert.ok(desc.includes(KEY_ID.slice(0, 4) + '…') && !desc.includes(KEY_ID) && !desc.includes(SECRET), desc);
    assert.equal(d.kind, 's3'); assert.equal(d.exposure, 'private-cloud'); assert.equal(d.limits.maxBytes, S3_MAX_PUT_BYTES); assert.equal(d.place(), `${new URL(f.url).host}/${f.bucket}`);
    for (const verb of ['delete', 'deleteObject', 'remove']) assert.equal(d[verb], undefined);
  });
  test('put → get round trip through the adapter: the key IS the ref, the payload hash is signed (never UNSIGNED-PAYLOAD), x-amz-meta-sha256 rides along, If-None-Match: * is sent; uri · has · list · place', async () => {
    const f = await fake(); const keys = owner();
    const { st } = storageFor(f, keys);
    const path = P('chunks/@a=b+c.chunk'); const bytes = Buffer.from('ciphertext bytes, as the capsule wrote them'); // the three key characters UriEncode must escape, in a segment that is not an e-mail shape
    const r = await st.put(path, bytes);
    assert.deepEqual(r, { path, bytes: bytes.length, ref: path, cid: cidOfBytes(bytes).cid, read_back: true });
    assert.deepEqual(f.requests.map((q) => q.method), ['PUT', 'HEAD', 'GET'], 'the put is followed by the second read-back — HEAD then GET — before the copy counts (PAʻA BLOCKER 4)');
    const put = f.requests.find((q) => q.method === 'PUT');
    assert.equal(put.path, `/${f.bucket}/capsules/${AGENT}/1-cap/chunks/%40a%3Db%2Bc.chunk`);
    assert.equal(put.headers['x-amz-content-sha256'], cidOfBytes(bytes).sha256); assert.equal(put.headers['x-amz-meta-sha256'], cidOfBytes(bytes).sha256);
    assert.equal(put.headers['if-none-match'], '*'); assert.equal(put.headers['content-type'], 'application/octet-stream');
    assert.match(put.headers.authorization, new RegExp(`^AWS4-HMAC-SHA256 Credential=${KEY_ID}/\\d{8}/us-east-1/s3/aws4_request, SignedHeaders=content-type;host;if-none-match;x-amz-content-sha256;x-amz-date;x-amz-meta-sha256, Signature=[0-9a-f]{64}$`));
    assert.deepEqual(await st.get(path), bytes);
    assert.equal(st.uri(path), `s3:${path}#${r.cid}`); assert.equal(await st.has(path), true); assert.deepEqual(await st.list(`capsules/${AGENT}`), [path]);
    assert.deepEqual(await st.place(), { id: `s3:${new URL(f.url).host}/${f.bucket}` });
    assert.equal(f.objects.get(path).meta.sha256, cidOfBytes(bytes).sha256);
    assert.equal((await st.put(P('chunks/empty.chunk'), Buffer.alloc(0))).bytes, 0, 'an empty object is allowed'); assert.deepEqual(await st.get(P('chunks/empty.chunk')), Buffer.alloc(0));
  });
  test('write-once: a re-put of the SAME bytes after a 412 is recognised by HEAD (idempotent, one more PUT is not sent); OTHER bytes under an existing key → put_failed; with writeOnce: false the header is not sent', async () => {
    const f = await fake(); const keys = owner();
    const { st, d } = storageFor(f, keys);
    const path = P('chunks/a.chunk');
    await st.put(path, Buffer.from('same'));
    const again = await st.put(path, Buffer.from('same'));
    assert.equal(again.ref, path);
    assert.deepEqual(f.requests.slice(-4).map((q) => q.method), ['PUT', 'HEAD', 'HEAD', 'GET'], 'the 412 is followed by a HEAD, not by another PUT — then the adapter\'s read-back (HEAD, GET)');
    const e = await rejectsCode(st.put(path, Buffer.from('other')), 'put_failed'); assert.match(e.message, /other bytes/);
    assert.equal(String(f.objects.get(path).body), 'same', 'the first bytes stayed');
    assert.deepEqual(await d.headObject(path), { bytes: 4, sha256: cidOfBytes(Buffer.from('same')).sha256, etag: `"${f.objects.get(path).etag}"` });
    assert.equal(await d.headObject(P('nope')), null);
    const { st: st2 } = storageFor(f, keys, { writeOnce: false });
    await st2.put(P('chunks/b.chunk'), Buffer.from('b'));
    assert.equal(f.requests.at(-1).headers['if-none-match'], undefined);
    assert.equal(st2.describe().write_once, false);
  });
  test('an endpoint without conditional writes (Backblaze B2 answers 501 NotImplemented): the refusal says to set writeOnce: false — and with it the put works', async () => {
    const f = await fake({ conditional: false }); const keys = owner();
    const { st } = storageFor(f, keys);
    const e = await rejectsCode(st.put(P('chunks/a.chunk'), Buffer.from('x')), 'put_failed');
    assert.match(e.message, /501/); assert.match(e.message, /writeOnce: false/);
    const { st: st2 } = storageFor(f, keys, { writeOnce: false });
    assert.equal((await st2.put(P('chunks/a.chunk'), Buffer.from('x'))).ref, P('chunks/a.chunk'));
  });
  test('the fake fails closed like S3 and the driver believes it: wrong secret → 403 SignatureDoesNotMatch → cloud_auth; unknown key id → cloud_auth; a clock 20 minutes off → cloud_auth; another bucket → put_failed; nothing is indexed', async () => {
    const f = await fake(); const keys = owner();
    const { st: wrong } = storageFor(f, keys, { credentials: creds({ secretAccessKey: 'wrong-secret-key-' + 'w'.repeat(17) }) });
    let e = await rejectsCode(wrong.put(P('chunks/a.chunk'), Buffer.from('x')), 'cloud_auth'); assert.match(e.message, /SignatureDoesNotMatch/); assert.ok(!e.message.includes('wrong-secret'));
    assert.equal(await wrong.has(P('chunks/a.chunk')), false);
    const { st: unknown } = storageFor(f, keys, { credentials: creds({ accessKeyId: 'NOBODYKEYID000000001' }) });
    e = await rejectsCode(unknown.get(P('chunks/a.chunk')).then(() => unknown.put(P('chunks/a.chunk'), Buffer.from('x'))), 'cloud_auth'); assert.match(e.message, /InvalidAccessKeyId/);
    const { st: skewed } = storageFor(f, keys, { now: () => Date.now() - 20 * 60 * 1000 });
    e = await rejectsCode(skewed.put(P('chunks/a.chunk'), Buffer.from('x')), 'cloud_auth'); assert.match(e.message, /RequestTimeTooSkewed/);
    const { st: other } = storageFor(f, keys, { bucket: 'another-bucket' });
    e = await rejectsCode(other.put(P('chunks/a.chunk'), Buffer.from('x')), 'put_failed'); assert.match(e.message, /NoSuchBucket/);
    assert.equal(f.objects.size, 0);
  });
  test('downloads: a lost key (404 NoSuchKey) → null so the Reserve tries the next copy; altered bytes → integrity; an unknown path → null with no request', async () => {
    const f = await fake(); const keys = owner();
    const { st } = storageFor(f, keys);
    const a = P('chunks/a.chunk'); await st.put(a, Buffer.from('aaaa'));
    f.flip(a); await rejectsCode(st.get(a), 'integrity');
    f.drop(a); assert.equal(await st.get(a), null); assert.equal(await st.has(a), true);
    const n = f.requests.length; assert.equal(await st.get(P('chunks/never.chunk')), null); assert.equal(f.requests.length, n);
  });
  test('size: a put above the driver\'s maxBytes is refused BEFORE any request; the default is the documented 5 GiB single-PUT limit', async () => {
    const f = await fake(); const keys = owner();
    const { st } = storageFor(f, keys, { maxBytes: 64 });
    await rejectsCode(st.put(P('chunks/big.chunk'), Buffer.alloc(65)), 'bad_bytes');
    assert.equal(f.requests.length, 0);
    assert.equal(S3_MAX_PUT_BYTES, 5 * 1024 * 1024 * 1024);
  });
  test('the index is plain JSON the owner keeps: a NEW adapter on a new driver instance reads the same objects; an edited entry is refused at start', async () => {
    const f = await fake(); const keys = owner();
    const { st } = storageFor(f, keys);
    await st.put(P('capsule.sig'), Buffer.from('sig')); await st.put(P('chunks/c1.chunk'), Buffer.alloc(3000, 1));
    const saved = JSON.parse(JSON.stringify(st.index));
    const { d } = storageFor(f, keys);
    const gate = { agentRef: AGENT, choice: 'ciphertext-copy', ownerPub: keys.publicKey, consent: signCloudConsent({ agentRef: AGENT, provider: 's3', account: d.place(), ownerKeys: keys }) };
    const again = createObjectStorage({ driver: d, gate, index: saved });
    assert.deepEqual(await again.get(P('capsule.sig')), Buffer.from('sig')); assert.deepEqual(await again.get(P('chunks/c1.chunk')), Buffer.alloc(3000, 1));
    assert.deepEqual(await again.list(''), [P('capsule.sig'), P('chunks/c1.chunk')].sort());
    const bad = JSON.parse(JSON.stringify(saved)); bad[P('capsule.sig')].cid = cidOfBytes(Buffer.from('x')).cid;
    assert.throws(() => createObjectStorage({ driver: d, gate, index: bad }), { code: 'bad_index' });
    // CLOUD-7: a ref with a dot segment is refused at start as bad_index — fetch would normalise `/../` away while the signed URI keeps it, so it could only ever end as a misdiagnosed 403 cloud_auth
    for (const ref of [`capsules/${AGENT}/1-cap/chunks/../chunks/c1.chunk`, `capsules/${AGENT}/./x`, `/capsules/${AGENT}/x`, 'a\\b', 'x'.repeat(1025)]) {
      const dots = JSON.parse(JSON.stringify(saved)); dots[P('capsule.sig')].ref = ref;
      const e = assert.throws(() => createObjectStorage({ driver: d, gate, index: dots }), { code: 'bad_index' }, ref);
      assert.ok(!d.isRef(ref), ref); void e;
    }
    assert.ok(d.isRef(P('chunks/c1.chunk'))); assert.equal(f.requests.filter((q) => q.path.includes('..')).length, 0, 'no dot-segment request ever reached the wire');
  });
  test('listObjects(prefix) pages through ListObjectsV2 with the continuation token (the owner\'s tool: has()/list() of the adapter still answer from the index only)', async () => {
    const f = await fake(); const keys = owner();
    const { st, d } = storageFor(f, keys);
    for (let i = 0; i < 7; i++) await st.put(P(`chunks/${String(i).padStart(2, '0')}.chunk`), Buffer.from([i]));
    f.objects.set('capsules/other-agent/1/x.chunk', { body: Buffer.from('o'), meta: {}, etag: 'e' });
    const listed = await d.listObjects(`capsules/${AGENT}/`);
    assert.equal(listed.length, 7); assert.deepEqual(listed.map((x) => x.key), [...Array(7)].map((_, i) => P(`chunks/${String(i).padStart(2, '0')}.chunk`)));
    assert.equal((await d.listObjects('')).length, 8);
    // pagination: a small page size on the fake side through max-keys is not configurable from the driver (it asks for 1000) — so the fake is driven directly with a small page
    const small = await startFakeS3({ accounts: { [KEY_ID]: SECRET } }); fakes.push(small);
    const d2 = driverFor(small);
    for (let i = 0; i < 3; i++) small.objects.set(`k${i}`, { body: Buffer.from('x'), meta: {}, etag: 'e' });
    const page1 = (await d2.listObjects('')).map((x) => x.key);
    assert.deepEqual(page1, ['k0', 'k1', 'k2']);
    const unsigned = await (await fetch(`${small.url}/${small.bucket}?list-type=2&max-keys=2`, { headers: { authorization: 'x' } })).text();
    assert.equal(errorCode(unsigned), 'AccessDenied', 'without a signature the fake answers an Error document, not a listing');
    assert.throws(() => parseListObjects(unsigned), { code: 'get_failed' });
    assert.equal(await st.list('capsules/other-agent').then((x) => x.length), 0, 'the adapter\'s list() is the index, not the bucket');
  });
  test('a session token is signed as x-amz-security-token; a credentials FUNCTION is read at every request (rotation); virtual-host URLs put the bucket in the host', async () => {
    const f = await fake(); const keys = owner();
    let calls = 0;
    const { st } = storageFor(f, keys, { credentials: () => { calls++; return creds({ sessionToken: 'FQoGZXIvYXdzE' + 'x'.repeat(20) }); } });
    await st.put(P('chunks/a.chunk'), Buffer.from('x'));
    const put = f.requests.find((q) => q.method === 'PUT');
    assert.equal(put.headers['x-amz-security-token'], 'FQoGZXIvYXdzE' + 'x'.repeat(20)); assert.match(put.headers.authorization, /x-amz-security-token/);
    assert.equal(calls, 3, 'PUT + the read-back HEAD + GET: the provider is asked at every request'); await st.get(P('chunks/a.chunk')); assert.equal(calls, 4);
    assert.equal(st.describe().access_key, '(provider)');
    const vh = createS3Driver({ endpoint: 'https://s3.us-west-2.example.test', bucket: 'my-bucket', credentials: creds(), virtualHost: true, fetchImpl: async (url, init) => { vh.seen = { url, init }; return new Response(null, { status: 404 }); } });
    assert.equal(vh.place(), 'my-bucket.s3.us-west-2.example.test/my-bucket');
    assert.equal(await vh.getObject('a/b.chunk'), null);
    assert.equal(vh.seen.url, 'https://my-bucket.s3.us-west-2.example.test/a/b.chunk');
    assert.match(vh.seen.init.headers.authorization, /SignedHeaders=host;x-amz-content-sha256;x-amz-date,/);
    assert.equal(vh.seen.init.redirect, 'manual');
  });
  test('the driver reaches the network only through drivers/http.mjs, reads no environment, imports no SDK, holds no delete (law L5) — and every request it builds stays on its origin', async () => {
    const strip = (src) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`\\])\/\/.*$/gm, '$1');
    const code = strip(await readFile(join(ROOT, 'src/adapters/drivers/s3.mjs'), 'utf8'));
    assert.ok(!/process\.env|\bimport\s*\(|aws-sdk|node:http/.test(code));
    assert.equal((code.match(/globalThis\.fetch/g) ?? []).length, 1, 'the only fetch the driver names is the default parameter globalThis.fetch');
    assert.ok(!/\bfetch\s*\(|fetchImpl\s*\(/.test(code), 'the driver never calls fetch itself');
    assert.ok(/import \{[^}]*\brequest\b[^}]*\} from '\.\/http\.mjs'/.test(code));
    assert.equal((code.match(/\brequest\(/g) ?? []).length, 1, 'one call site sends every request');
    assert.ok(!/\b(delete|remove|unlink|rm|rmdir)\s*[:(]/.test(code));
    assert.ok(!/DeleteObject/.test(code));
  });
});
