// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// The gdrive driver (src/adapters/drivers/gdrive.mjs) under the object storage adapter, against a loopback FAKE Drive API v3 (helpers/fake-gdrive.mjs) speaking the
// documented shapes and refusals: the RFC 2387 multipart body, put/get round trip (file id as ref, name = path, appProperties with the sha-256), bad token → 401 authError →
// cloud_auth, folder not visible → 404 → put_failed, lost file → null, altered bytes → integrity, the 5 MB multipart limit, the index persisted, list pagination, the token
// provider called at every request and never stored, consent refusals, no delete, no environment read.
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createGDriveDriver, multipartBody, googleReason, GDRIVE_MULTIPART_MAX_BYTES, GDRIVE_ENDPOINT } from '../src/adapters/drivers/gdrive.mjs';
import { createObjectStorage, signCloudConsent } from '../src/adapters/storage-object.mjs';
import { cidOfBytes } from '../src/cid.mjs';
import { generateOwnerKeys } from '../src/capsule-bridge.mjs';
import { startFakeGDrive, parseMultipart } from './helpers/fake-gdrive.mjs';
import { cleanupAfterAll } from './helpers/tmp.mjs';

cleanupAfterAll();
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const AGENT = 'agent-ref-test-0001';
const TOKEN = 'ya29.fake-access-token-' + 'g'.repeat(40); // obviously synthetic; the fake demands exactly this
const fakes = [];
after(async () => { for (const f of fakes) await f.close(); });
async function fake(opts = {}) { const f = await startFakeGDrive({ token: TOKEN, ...opts }); fakes.push(f); return f; }
function owner() { const o = generateOwnerKeys(); return { publicKey: o.publicKey, secretKey: o.secretKey }; }
function storageFor(f, keys, over = {}) {
  const d = createGDriveDriver({ endpoint: f.url, folderId: f.folderId, tokenProvider: async () => TOKEN, ...over });
  const gate = { agentRef: AGENT, choice: 'ciphertext-copy', ownerPub: keys.publicKey, consent: signCloudConsent({ agentRef: AGENT, provider: 'gdrive', account: d.place(), ownerKeys: keys }) };
  return { d, gate, st: createObjectStorage({ driver: d, gate }) };
}
const rejectsCode = async (p, code) => { let e = null; try { await p; } catch (x) { e = x; } assert.ok(e, 'expected a refusal'); assert.equal(e.code, code, e.message); return e; };
const P = (rest) => `capsules/${AGENT}/1-cap/${rest}`;

describe('the multipart/related body (RFC 2387) and the error reason', () => {
  test('metadata first as JSON, media second as octet-stream, the boundary closes with two hyphens; the fake\'s parser reads it back; binary bytes survive', () => {
    const bytes = Buffer.from([0, 1, 2, 13, 10, 13, 10, 45, 45, 255]);
    const { body, contentType } = multipartBody({ name: 'x', parents: ['f'] }, bytes, 'b0undary');
    assert.equal(contentType, 'multipart/related; boundary=b0undary');
    assert.ok(body.toString('latin1').startsWith('--b0undary\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n{"name":"x","parents":["f"]}\r\n--b0undary\r\nContent-Type: application/octet-stream\r\n\r\n'));
    assert.ok(body.toString('latin1').endsWith('\r\n--b0undary--'));
    const back = parseMultipart(body, contentType);
    assert.deepEqual(back.metadata, { name: 'x', parents: ['f'] }); assert.deepEqual(back.media, bytes);
    assert.equal(parseMultipart(Buffer.from('nope'), contentType), null); assert.equal(parseMultipart(body, 'text/plain'), null);
    assert.equal(googleReason({ error: { code: 401, errors: [{ reason: 'authError' }] } }), 'authError'); assert.equal(googleReason({}), ''); assert.equal(googleReason(null), '');
  });
});

describe('the driver on the fake Drive: round trip, auth, 404, limits, index, list, token hygiene', () => {
  test('construction refusals; describe() names the folder and the scope, never a token; the default endpoint is Google\'s and the default limit the multipart one', async () => {
    const f = await fake();
    assert.throws(() => createGDriveDriver({ folderId: f.folderId, tokenProvider: async () => TOKEN, endpoint: 'http://drive.example.test' }), { code: 'bad_adapter' });
    for (const folderId of [undefined, '', 'short', 'has space in it', 'x'.repeat(300)]) assert.throws(() => createGDriveDriver({ endpoint: f.url, folderId, tokenProvider: async () => TOKEN }), { code: 'bad_adapter' }, String(folderId));
    assert.throws(() => createGDriveDriver({ endpoint: f.url, folderId: f.folderId, tokenProvider: TOKEN }), { code: 'bad_adapter' }, 'a token string instead of a provider is refused: the kit never holds the token');
    assert.throws(() => createGDriveDriver({ endpoint: f.url, folderId: f.folderId, tokenProvider: async () => TOKEN, maxBytes: GDRIVE_MULTIPART_MAX_BYTES + 1 }), { code: 'bad_adapter' });
    const d = createGDriveDriver({ folderId: f.folderId, tokenProvider: async () => TOKEN });
    assert.deepEqual(d.describe(), { driver: 'gdrive', endpoint: GDRIVE_ENDPOINT, folder: f.folderId, scope: 'https://www.googleapis.com/auth/drive.file', write_once: false, timeout_ms: 30_000 });
    assert.equal(d.limits.maxBytes, 5 * 1024 * 1024); assert.equal(d.place(), `www.googleapis.com/${f.folderId}`, 'the place names the API host too (a yes to Google\'s API is not a yes to another host configured for the same id)'); assert.equal(d.exposure, 'private-cloud');
    assert.throws(() => createGDriveDriver({ endpoint: f.url, folderId: f.folderId, tokenProvider: async () => TOKEN, timeoutMs: 0 }), { code: 'bad_adapter' }, 'timeoutMs must be a positive integer');
    assert.equal(createGDriveDriver({ endpoint: f.url, folderId: f.folderId, tokenProvider: async () => TOKEN, timeoutMs: 5000 }).describe().timeout_ms, 5000);
    for (const verb of ['delete', 'remove', 'trash']) assert.equal(d[verb], undefined);
  });
  test('put → get round trip: one file per object in the owner\'s folder (name = path, octet-stream, appProperties ohana_key + ohana_sha256), the file id is the ref; uri · has · list · place; the bearer header on the wire', async () => {
    const f = await fake(); const keys = owner();
    const { st } = storageFor(f, keys);
    const path = P('chunks/aa.chunk'); const bytes = Buffer.from('ciphertext bytes, as the capsule wrote them');
    const r = await st.put(path, bytes);
    assert.equal(r.path, path); assert.equal(r.bytes, bytes.length); assert.equal(r.cid, cidOfBytes(bytes).cid); assert.match(r.ref, /^f_[A-Za-z0-9_-]+$/);
    const up = f.requests.find((q) => q.method === 'POST');
    assert.equal(up.path, '/upload/drive/v3/files'); assert.equal(up.query.uploadType, 'multipart'); assert.equal(up.query.supportsAllDrives, 'true'); assert.equal(up.headers.authorization, `Bearer ${TOKEN}`);
    const stored = f.files.get(r.ref);
    assert.equal(stored.name, path); assert.deepEqual(stored.parents, [f.folderId]); assert.equal(stored.mimeType, 'application/octet-stream');
    assert.deepEqual(stored.appProperties, { ohana_key: path, ohana_sha256: cidOfBytes(bytes).sha256 }); assert.deepEqual(stored.body, bytes);
    assert.deepEqual(await st.get(path), bytes);
    assert.equal(f.requests.at(-1).query.alt, 'media');
    assert.equal(st.uri(path), `gdrive:${r.ref}#${r.cid}`); assert.equal(await st.has(path), true); assert.deepEqual(await st.list(`capsules/${AGENT}`), [path]);
    assert.deepEqual(await st.place(), { id: `gdrive:${new URL(f.url).host}/${f.folderId}` });
    assert.ok(!JSON.stringify(st.describe()).includes(TOKEN));
    assert.equal((await st.put(P('chunks/empty.chunk'), Buffer.alloc(0))).bytes, 0); assert.deepEqual(await st.get(P('chunks/empty.chunk')), Buffer.alloc(0));
  });
  test('the fake fails closed like Drive and the driver believes it: wrong token → 401 authError → cloud_auth (the token is not echoed); a folder the token cannot see → 404 → put_failed; quota → 403 → cloud_auth; a token provider that fails or returns junk → cloud_auth before any request', async () => {
    const f = await fake(); const keys = owner();
    const { st: wrong } = storageFor(f, keys, { tokenProvider: async () => 'ya29.wrong-' + 'w'.repeat(40) });
    let e = await rejectsCode(wrong.put(P('chunks/a.chunk'), Buffer.from('x')), 'cloud_auth'); assert.match(e.message, /401 authError/); assert.ok(!e.message.includes('wrong-'));
    assert.equal(await wrong.has(P('chunks/a.chunk')), false);
    const { st: elsewhere } = storageFor(f, keys, { folderId: 'folder-nobody-0002' });
    e = await rejectsCode(elsewhere.put(P('chunks/a.chunk'), Buffer.from('x')), 'put_failed'); assert.match(e.message, /404 notFound/);
    const q = await fake({ quotaBytes: 10 }); const { st: full } = storageFor(q, keys);
    e = await rejectsCode(full.put(P('chunks/a.chunk'), Buffer.alloc(11)), 'cloud_auth'); assert.match(e.message, /storageQuotaExceeded/);
    const n = f.requests.length;
    const { st: broken } = storageFor(f, keys, { tokenProvider: async () => { throw new Error('refresh failed: token=secret'); } });
    e = await rejectsCode(broken.put(P('chunks/a.chunk'), Buffer.from('x')), 'cloud_auth'); assert.ok(!e.message.includes('secret'));
    const { st: junk } = storageFor(f, keys, { tokenProvider: async () => 'bad token with space' });
    await rejectsCode(junk.put(P('chunks/a.chunk'), Buffer.from('x')), 'cloud_auth');
    assert.equal(f.requests.length, n, 'no request left with a bad token');
    assert.equal(f.files.size, 0);
  });
  test('downloads: a lost file (404 notFound) → null so the Reserve tries the next copy; altered bytes → integrity; an unknown path → null with no request; headObject reads size + sha from appProperties', async () => {
    const f = await fake(); const keys = owner();
    const { st, d } = storageFor(f, keys);
    const a = P('chunks/a.chunk'); const r = await st.put(a, Buffer.from('aaaa'));
    assert.deepEqual(await d.headObject(r.ref), { bytes: 4, sha256: cidOfBytes(Buffer.from('aaaa')).sha256, name: a, trashed: false });
    f.flip(r.ref); await rejectsCode(st.get(a), 'integrity');
    f.drop(r.ref); assert.equal(await st.get(a), null); assert.equal(await d.headObject(r.ref), null); assert.equal(await st.has(a), true);
    const n = f.requests.length; assert.equal(await st.get(P('chunks/never.chunk')), null); assert.equal(f.requests.length, n);
    await rejectsCode(d.getObject('../../etc'), 'get_failed');
  });
  test('size: above maxBytes → bad_bytes before any request (the default is Drive\'s multipart limit; a resumable upload is not built)', async () => {
    const f = await fake(); const keys = owner();
    const { st } = storageFor(f, keys, { maxBytes: 100 });
    await rejectsCode(st.put(P('chunks/big.chunk'), Buffer.alloc(101)), 'bad_bytes');
    assert.equal(f.requests.length, 0);
  });
  test('the index is plain JSON the owner keeps: a NEW adapter and driver read the same files; an edited entry is refused; listObjects pages through files.list with pageToken and filters by prefix', async () => {
    const f = await fake(); const keys = owner();
    const { st } = storageFor(f, keys);
    for (let i = 0; i < 5; i++) await st.put(P(`chunks/${i}.chunk`), Buffer.from([i]));
    const saved = JSON.parse(JSON.stringify(st.index));
    const { d, gate } = storageFor(f, keys);
    const again = createObjectStorage({ driver: d, gate, index: saved });
    assert.deepEqual(await again.get(P('chunks/3.chunk')), Buffer.from([3])); assert.equal((await again.list('')).length, 5);
    const bad = JSON.parse(JSON.stringify(saved)); bad[P('chunks/0.chunk')].ref = 'not a file id!';
    assert.throws(() => createObjectStorage({ driver: d, gate, index: bad }), { code: 'bad_index' });
    // list: the fake pages by pageSize — the driver asks 1000 at a time, so drive the fake's paging with a second, small-page listing of our own
    const listed = await d.listObjects(`capsules/${AGENT}/`);
    assert.deepEqual(listed.map((x) => x.key), [0, 1, 2, 3, 4].map((i) => P(`chunks/${i}.chunk`))); assert.ok(listed.every((x) => /^f_/.test(x.ref) && x.bytes === 1));
    assert.deepEqual(await d.listObjects('capsules/other/'), []);
    const page1 = await (await fetch(`${f.url}/drive/v3/files?q=${encodeURIComponent(`'${f.folderId}' in parents and trashed = false`)}&pageSize=2`, { headers: { authorization: `Bearer ${TOKEN}` } })).json();
    assert.equal(page1.files.length, 2); assert.ok(page1.nextPageToken, 'the fake pages');
    const page2 = await (await fetch(`${f.url}/drive/v3/files?q=${encodeURIComponent(`'${f.folderId}' in parents and trashed = false`)}&pageSize=2&pageToken=${page1.nextPageToken}`, { headers: { authorization: `Bearer ${TOKEN}` } })).json();
    assert.equal(page2.files.length, 2); assert.notEqual(page1.files[0].id, page2.files[0].id);
  });
  test('the token provider is asked at EVERY request (so the owner\'s script can refresh), and the token appears nowhere but the Authorization header', async () => {
    const f = await fake(); const keys = owner();
    let calls = 0;
    const { st, d } = storageFor(f, keys, { tokenProvider: async () => { calls++; return TOKEN; } });
    await st.put(P('chunks/a.chunk'), Buffer.from('x')); assert.equal(calls, 3, 'upload + the read-back HEAD + GET (PAʻA BLOCKER 4): the token is asked for each');
    await st.get(P('chunks/a.chunk')); assert.equal(calls, 4);
    await d.listObjects(''); assert.equal(calls, 5);
    const everything = JSON.stringify({ d: st.describe(), i: st.index, u: st.uri(P('chunks/a.chunk')), p: await st.place() });
    assert.ok(!everything.includes(TOKEN));
    for (const q of f.requests) assert.ok(!q.path.includes(TOKEN) && !JSON.stringify(q.query).includes(TOKEN), 'never in a URL');
  });
  test('consent: without the owner\'s yes for THIS folder nothing is sent; a yes for another folder is refused', async () => {
    const f = await fake(); const keys = owner();
    const { st, gate } = storageFor(f, keys);
    gate.consent = signCloudConsent({ agentRef: AGENT, provider: 'gdrive', account: 'folder-other-0009', ownerKeys: keys });
    const e = await rejectsCode(st.put(P('chunks/a.chunk'), Buffer.from('x')), 'consent_required'); assert.match(e.message, /consent_for_another_account/);
    gate.consent = null; await rejectsCode(st.put(P('chunks/a.chunk'), Buffer.from('x')), 'consent_required');
    assert.equal(f.requests.length, 0);
  });
  test('the driver reaches the network only through drivers/http.mjs, reads no environment, imports no SDK, holds no delete or trash (law L5)', async () => {
    const strip = (src) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`\\])\/\/.*$/gm, '$1');
    const code = strip(await readFile(join(ROOT, 'src/adapters/drivers/gdrive.mjs'), 'utf8'));
    assert.ok(!/process\.env|\bimport\s*\(|googleapis'|node:http/.test(code));
    assert.equal((code.match(/globalThis\.fetch/g) ?? []).length, 1); assert.ok(!/\bfetch\s*\(|fetchImpl\s*\(/.test(code));
    assert.equal((code.match(/\brequest\(/g) ?? []).length, 1, 'one call site sends every request');
    assert.ok(!/\b(delete|remove|unlink|rm|rmdir|trash)\s*[:(]/.test(code)); assert.ok(!/files\.delete|emptyTrash|trashed:\s*true/.test(code));
  });
});
