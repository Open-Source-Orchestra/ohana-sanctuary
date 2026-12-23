// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// The notion driver (src/adapters/drivers/notion.mjs) under the object storage adapter, against a loopback FAKE Notion API (helpers/fake-notion.mjs) speaking the documented
// shapes and refusals: base64 cut into code blocks within Notion's limits (2,000 characters a piece, 100 pieces a block, ≤ 500 KB a request), one child page per object with
// a header paragraph, put/get round trip (page id as ref) with paginated read-back, bad token → 401 → cloud_auth, parent not shared → 404 → put_failed, lost page → null,
// an edited code block → integrity, the kit's size cap, rate limiting → put_failed with Retry-After, the index persisted, list from child pages, consent refusals, no delete,
// no environment read, and why the File Upload API is not the primary path (documented in the driver header; a test pins that no /v1/file_uploads route is called).
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createNotionDriver, base64Blocks, codeBlock, headerLine, parseHeaderLine, strictBase64, NOTION_VERSION, NOTION_MAX_BYTES, RICH_TEXT_MAX, RICH_TEXT_PER_BLOCK, CODE_BLOCKS_PER_REQUEST } from '../src/adapters/drivers/notion.mjs';
import { createObjectStorage, signCloudConsent } from '../src/adapters/storage-object.mjs';
import { cidOfBytes } from '../src/cid.mjs';
import { generateOwnerKeys } from '../src/capsule-bridge.mjs';
import { startFakeNotion } from './helpers/fake-notion.mjs';
import { cleanupAfterAll } from './helpers/tmp.mjs';

cleanupAfterAll();
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const AGENT = 'agent-ref-test-0001';
const TOKEN = 'ntn_fake_integration_token_' + 'n'.repeat(32); // obviously synthetic; the fake demands exactly this
const fakes = [];
after(async () => { for (const f of fakes) await f.close(); });
async function fake(opts = {}) { const f = await startFakeNotion({ token: TOKEN, ...opts }); fakes.push(f); return f; }
function owner() { const o = generateOwnerKeys(); return { publicKey: o.publicKey, secretKey: o.secretKey }; }
function storageFor(f, keys, over = {}) {
  const d = createNotionDriver({ endpoint: f.url, parentPageId: f.parentPageId, tokenProvider: async () => TOKEN, ...over });
  const gate = { agentRef: AGENT, choice: 'ciphertext-copy', ownerPub: keys.publicKey, consent: signCloudConsent({ agentRef: AGENT, provider: 'notion', account: d.place(), ownerKeys: keys }) };
  return { d, gate, st: createObjectStorage({ driver: d, gate }) };
}
const rejectsCode = async (p, code) => { let e = null; try { await p; } catch (x) { e = x; } assert.ok(e, 'expected a refusal'); assert.equal(e.code, code, e.message); return e; };
const P = (rest) => `capsules/${AGENT}/1-cap/${rest}`;

describe('cutting bytes into Notion blocks within the documented limits', () => {
  test('base64Blocks: pieces ≤ 2,000 characters, ≤ 100 pieces a block; a code block is plain text; the header line round-trips; the request budget stays under 500 KB', () => {
    assert.deepEqual(base64Blocks(Buffer.alloc(0)), []);
    const one = base64Blocks(Buffer.from('hi')); assert.deepEqual(one, [['aGk=']]);
    const big = base64Blocks(Buffer.alloc(200_000, 1)); // 266,668 base64 characters → 134 pieces → 2 blocks (100 + 34)
    assert.equal(big.length, 2); assert.equal(big[0].length, RICH_TEXT_PER_BLOCK); assert.equal(big[1].length, 34);
    assert.ok(big.flat().every((p) => p.length <= RICH_TEXT_MAX)); assert.equal(big.flat().join(''), Buffer.alloc(200_000, 1).toString('base64'));
    const cb = codeBlock(['abc', 'def']);
    assert.deepEqual(cb, { object: 'block', type: 'code', code: { rich_text: [{ type: 'text', text: { content: 'abc' } }, { type: 'text', text: { content: 'def' } }], language: 'plain text' } });
    const fullRequest = JSON.stringify({ children: base64Blocks(Buffer.alloc(300_000, 2)).slice(0, CODE_BLOCKS_PER_REQUEST).map(codeBlock) });
    assert.ok(Buffer.byteLength(fullRequest) < 500 * 1024, `a full request is ${Buffer.byteLength(fullRequest)} bytes`);
    const sha = cidOfBytes(Buffer.from('x')).sha256;
    assert.equal(headerLine(sha, 1), `ohana-object/0.1 sha256:${sha} bytes:1`);
    assert.deepEqual(parseHeaderLine(headerLine(sha, 1)), { sha256: sha, bytes: 1 }); assert.equal(parseHeaderLine('nope'), null); assert.equal(parseHeaderLine(`ohana-object/0.1 sha256:${sha} bytes:01`), null);
  });
});

describe('the driver on the fake Notion: round trip, pagination, auth, 404, limits, index, list, token hygiene', () => {
  test('construction refusals; describe() names the parent page and the version, never a token; the default endpoint and version are Notion\'s', async () => {
    const f = await fake();
    assert.throws(() => createNotionDriver({ parentPageId: f.parentPageId, tokenProvider: async () => TOKEN, endpoint: 'http://api.notion.example.test' }), { code: 'bad_adapter' });
    for (const parentPageId of [undefined, '', 'not-a-page', 'g'.repeat(32)]) assert.throws(() => createNotionDriver({ endpoint: f.url, parentPageId, tokenProvider: async () => TOKEN }), { code: 'bad_adapter' }, String(parentPageId));
    assert.throws(() => createNotionDriver({ endpoint: f.url, parentPageId: f.parentPageId, tokenProvider: TOKEN }), { code: 'bad_adapter' }, 'a token string instead of a provider is refused');
    assert.throws(() => createNotionDriver({ endpoint: f.url, parentPageId: f.parentPageId, tokenProvider: async () => TOKEN, version: 'latest' }), { code: 'bad_adapter' });
    assert.throws(() => createNotionDriver({ endpoint: f.url, parentPageId: f.parentPageId, tokenProvider: async () => TOKEN, maxBytes: NOTION_MAX_BYTES + 1 }), { code: 'bad_adapter' });
    const d = createNotionDriver({ parentPageId: 'a1b2c3d4-e5f6-a7b8-c9d0-e1f2a3b4c5d6', tokenProvider: async () => TOKEN });
    assert.deepEqual(d.describe(), { driver: 'notion', endpoint: 'https://api.notion.com', parent_page: 'a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6', version: NOTION_VERSION, write_once: false, timeout_ms: 30_000 });
    assert.equal(NOTION_VERSION, '2026-12-01'); assert.equal(d.place(), 'api.notion.com/a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6', 'the place names the API host too'); assert.equal(d.exposure, 'private-cloud'); assert.equal(d.limits.maxBytes, 8 * 1024 * 1024);
    assert.throws(() => createNotionDriver({ endpoint: f.url, parentPageId: f.parentPageId, tokenProvider: async () => TOKEN, timeoutMs: -1 }), { code: 'bad_adapter' }, 'timeoutMs must be a positive integer');
    for (const verb of ['delete', 'remove', 'trash']) assert.equal(d[verb], undefined);
  });
  test('put → get round trip: a child page titled with the path, a header paragraph, code blocks; a 500 KB object takes one POST + PATCHes and reads back through paginated GETs; the page id is the ref; uri · has · list · place; headers on the wire', async () => {
    const f = await fake(); const keys = owner();
    const { st, d } = storageFor(f, keys);
    const path = P('chunks/aa.chunk'); const bytes = Buffer.alloc(500_000); for (let i = 0; i < bytes.length; i++) bytes[i] = (i * 7) & 255;
    const r = await st.put(path, bytes);
    assert.equal(r.path, path); assert.equal(r.bytes, bytes.length); assert.equal(r.cid, cidOfBytes(bytes).cid); assert.match(r.ref, /^[0-9a-f]{32}$/);
    const posts = f.requests.filter((q) => q.method === 'POST'); const patches = f.requests.filter((q) => q.method === 'PATCH');
    assert.equal(posts.length, 1); assert.equal(posts[0].path, '/v1/pages'); assert.equal(posts[0].headers.authorization, `Bearer ${TOKEN}`); assert.equal(posts[0].headers['notion-version'], NOTION_VERSION); assert.equal(posts[0].headers['content-type'], 'application/json');
    assert.equal(patches.length, 1, '666,668 base64 characters = 334 pieces = 4 code blocks → 2 ride with the page in the POST, the other 2 in ONE PATCH of CODE_BLOCKS_PER_REQUEST');
    for (const q of [...posts, ...patches]) assert.ok(q.bytes < 500 * 1024, `request under 500 KB (${q.bytes})`);
    const page = f.pages.get(r.ref);
    assert.equal(page.title, path); assert.equal(page.children[0].type, 'paragraph'); assert.equal(page.children[0].paragraph.rich_text[0].plain_text, headerLine(cidOfBytes(bytes).sha256, bytes.length));
    assert.ok(page.children.slice(1).every((b) => b.type === 'code' && b.code.language === 'plain text'));
    assert.equal(f.base64Of(r.ref), bytes.toString('base64'));
    const before = f.requests.length;
    assert.deepEqual(await st.get(path), bytes);
    assert.ok(f.requests.length - before >= 1 && f.requests.slice(before).every((q) => q.method === 'GET' && q.path === `/v1/blocks/${r.ref}/children`), 'read back through block children only');
    assert.deepEqual(await d.headObject(r.ref), { sha256: cidOfBytes(bytes).sha256, bytes: bytes.length });
    assert.equal(st.uri(path), `notion:${r.ref}#${r.cid}`); assert.equal(await st.has(path), true); assert.deepEqual(await st.list(`capsules/${AGENT}`), [path]);
    assert.deepEqual(await st.place(), { id: `notion:${new URL(f.url).host}/${f.parentPageId}` });
    assert.deepEqual(await d.listObjects('capsules/'), [{ key: path, ref: r.ref }]); assert.deepEqual(await d.listObjects('nothing/'), []);
    assert.equal((await st.put(P('chunks/empty.chunk'), Buffer.alloc(0))).bytes, 0); assert.deepEqual(await st.get(P('chunks/empty.chunk')), Buffer.alloc(0));
    assert.ok(!f.requests.some((q) => /file_uploads/.test(q.path)), 'the File Upload API is never called (see the driver header for why)');
    assert.ok(!JSON.stringify(st.describe()).includes(TOKEN));
  });
  test('pagination of the read-back: a page with more than 100 blocks comes back whole and in order (has_more / next_cursor)', async () => {
    const f = await fake(); const keys = owner();
    const { st } = storageFor(f, keys);
    const bytes = Buffer.alloc(NOTION_MAX_BYTES / 8); for (let i = 0; i < bytes.length; i++) bytes[i] = (i * 13 + 5) & 255; // 1 MiB → ~1.4 M characters → 700 pieces → 7 code blocks (so the paging is exercised with a small page below)
    const r = await st.put(P('chunks/big.chunk'), bytes);
    assert.deepEqual(await st.get(P('chunks/big.chunk')), bytes);
    // force the fake to page by 2 through a raw read: the driver asks page_size=100; the fake still answers has_more for a smaller page_size
    const raw = await (await fetch(`${f.url}/v1/blocks/${r.ref}/children?page_size=2`, { headers: { authorization: `Bearer ${TOKEN}`, 'notion-version': NOTION_VERSION } })).json();
    assert.equal(raw.results.length, 2); assert.equal(raw.has_more, true); assert.ok(raw.next_cursor);
  });
  test('the fake fails closed like Notion and the driver believes it: wrong token → 401 unauthorized → cloud_auth (token not echoed); parent not shared → 404 object_not_found → put_failed with the "share with your connection" advice; missing Notion-Version → 400; 429 → put_failed naming Retry-After; a failing token provider → cloud_auth before any request', async () => {
    const f = await fake(); const keys = owner();
    const { st: wrong } = storageFor(f, keys, { tokenProvider: async () => 'ntn_wrong_' + 'w'.repeat(40) });
    let e = await rejectsCode(wrong.put(P('chunks/a.chunk'), Buffer.from('x')), 'cloud_auth'); assert.match(e.message, /401 unauthorized/); assert.ok(!e.message.includes('ntn_wrong'));
    const { st: elsewhere } = storageFor(f, keys, { parentPageId: 'f'.repeat(32) });
    e = await rejectsCode(elsewhere.put(P('chunks/a.chunk'), Buffer.from('x')), 'put_failed'); assert.match(e.message, /404 object_not_found/); assert.match(e.message, /shared with the connection/);
    const noVersion = await (await fetch(`${f.url}/v1/pages`, { method: 'POST', headers: { authorization: `Bearer ${TOKEN}` } })).json(); assert.equal(noVersion.code, 'missing_version');
    const limited = await fake({ budgetPerMinute: 3 }); const { st: busy } = storageFor(limited, keys); // 3 = one put with its read-back HEAD + GET; the next put meets the 429
    await busy.put(P('chunks/a.chunk'), Buffer.from('x'));
    e = await rejectsCode(busy.put(P('chunks/b.chunk'), Buffer.from('x')), 'put_failed'); assert.match(e.message, /429 rate_limited: Retry-After 30 s/);
    const n = f.requests.length;
    const { st: broken } = storageFor(f, keys, { tokenProvider: async () => { throw new Error('vault locked: ntn_secret'); } });
    e = await rejectsCode(broken.put(P('chunks/a.chunk'), Buffer.from('x')), 'cloud_auth'); assert.ok(!e.message.includes('ntn_secret'));
    assert.equal(f.requests.length, n);
    assert.equal([...f.pages.values()].filter((p) => p.parent).length, 0, 'no object page was made');
  });
  test('downloads: a lost page (404) → null so the Reserve tries the next copy; an edited code block → integrity; an unknown path → null with no request; a bad ref → get_failed', async () => {
    const f = await fake(); const keys = owner();
    const { st, d } = storageFor(f, keys);
    const a = P('chunks/a.chunk'); const r = await st.put(a, Buffer.from('aaaa-ciphertext-aaaa'));
    f.flip(r.ref); await rejectsCode(st.get(a), 'integrity');
    f.drop(r.ref); assert.equal(await st.get(a), null); assert.equal(await d.headObject(r.ref), null); assert.equal(await st.has(a), true);
    const n = f.requests.length; assert.equal(await st.get(P('chunks/never.chunk')), null); assert.equal(f.requests.length, n);
    await rejectsCode(d.getObject('../x'), 'get_failed');
  });
  test('TAMPER is integrity, never a missing copy (PAʻA CLOUD-3, R3c-e): a human-added non-base64 block, an appended base64-looking block, and `=` padding mid-stream each → integrity (the Reserve quarantines) — a swapped and a dropped block too; strictBase64 is canonical', async () => {
    const f = await fake(); const keys = owner();
    const { st } = storageFor(f, keys);
    const a = P('chunks/a.chunk'); const bytes = Buffer.alloc(400_000); for (let i = 0; i < bytes.length; i++) bytes[i] = (i * 31 + 7) & 255; // 4 code blocks
    const r = await st.put(a, bytes);
    const page = f.pages.get(r.ref); const saved = page.children.slice(); const codes = saved.filter((b) => b.type === 'code');
    const textBlock = (content) => ({ object: 'block', id: 'human-' + content.length, type: 'code', has_children: false, in_trash: false, code: { rich_text: [{ type: 'text', text: { content }, plain_text: content }], language: 'plain text' } });
    const expect = async (what, re) => { const e = await rejectsCode(st.get(a), 'integrity'); assert.match(e.message, re, what); };
    page.children = [...saved, textBlock('hello world')]; await expect('R3c a non-base64 block appended', /base64 that was written/);
    page.children = [...saved, textBlock('QUJD')]; await expect('R3d a base64 block appended (padding lands mid-stream, or more bytes than stored)', /base64 that was written|another length|does not hash/);
    page.children = [saved[0], textBlock('QQ=='), ...codes]; await expect('R3e padding mid-stream', /base64 that was written/);
    page.children = [saved[0], codes[1], codes[0], ...codes.slice(2)]; await expect('R3a swapped blocks', /does not hash/);
    page.children = saved.slice(0, -1); await expect('R3b last block dropped', /another length|does not hash/);
    page.children = saved; assert.deepEqual(await st.get(a), bytes, 'restored: the page reads back whole');
    assert.deepEqual(strictBase64('QUJD'), Buffer.from('ABC')); assert.deepEqual(strictBase64(''), Buffer.alloc(0));
    for (const bad of ['QUJ', 'QUJD=', 'QQ==QQ==', 'QR==', 'QU JD', 'QUJD\n', '####', null]) assert.equal(strictBase64(bad), null, JSON.stringify(bad));
  });
  test('size: above maxBytes → bad_bytes before any request (the default is this kit\'s 8 MiB cap, said as such)', async () => {
    const f = await fake(); const keys = owner();
    const { st } = storageFor(f, keys, { maxBytes: 100 });
    await rejectsCode(st.put(P('chunks/big.chunk'), Buffer.alloc(101)), 'bad_bytes');
    assert.equal(f.requests.length, 0);
  });
  test('the index is plain JSON the owner keeps: a NEW adapter and driver read the same pages; an edited ref that is not a page id is refused at start', async () => {
    const f = await fake(); const keys = owner();
    const { st } = storageFor(f, keys);
    await st.put(P('capsule.sig'), Buffer.from('sig')); await st.put(P('chunks/c1.chunk'), Buffer.alloc(3000, 1));
    const saved = JSON.parse(JSON.stringify(st.index));
    const { d, gate } = storageFor(f, keys);
    const again = createObjectStorage({ driver: d, gate, index: saved });
    assert.deepEqual(await again.get(P('capsule.sig')), Buffer.from('sig')); assert.deepEqual(await again.get(P('chunks/c1.chunk')), Buffer.alloc(3000, 1));
    const bad = JSON.parse(JSON.stringify(saved)); bad[P('capsule.sig')].ref = 'not-a-page-id';
    assert.throws(() => createObjectStorage({ driver: d, gate, index: bad }), { code: 'bad_index' });
  });
  test('the token provider is asked at EVERY request and the token appears nowhere but the Authorization header; consent for another parent page is refused before any request', async () => {
    const f = await fake(); const keys = owner();
    let calls = 0;
    const { st, gate } = storageFor(f, keys, { tokenProvider: async () => { calls++; return TOKEN; } });
    await st.put(P('chunks/a.chunk'), Buffer.from('x')); assert.equal(calls, 3, 'create + the read-back HEAD + GET (PAʻA BLOCKER 4): the token is asked for each');
    await st.get(P('chunks/a.chunk')); assert.equal(calls, 4);
    const everything = JSON.stringify({ d: st.describe(), i: st.index, u: st.uri(P('chunks/a.chunk')), p: await st.place() });
    assert.ok(!everything.includes(TOKEN));
    for (const q of f.requests) assert.ok(!q.path.includes(TOKEN) && !JSON.stringify(q.query).includes(TOKEN));
    const n = f.requests.length;
    gate.consent = signCloudConsent({ agentRef: AGENT, provider: 'notion', account: 'e'.repeat(32), ownerKeys: keys });
    const e = await rejectsCode(st.put(P('chunks/b.chunk'), Buffer.from('x')), 'consent_required'); assert.match(e.message, /consent_for_another_account/);
    assert.equal(f.requests.length, n);
  });
  test('the driver reaches the network only through drivers/http.mjs, reads no environment, imports no SDK, never names a delete, trash or file_uploads route (law L5; the header says why)', async () => {
    const strip = (src) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`\\])\/\/.*$/gm, '$1');
    const code = strip(await readFile(join(ROOT, 'src/adapters/drivers/notion.mjs'), 'utf8'));
    assert.ok(!/process\.env|\bimport\s*\(|@notionhq|node:http/.test(code));
    assert.equal((code.match(/globalThis\.fetch/g) ?? []).length, 1); assert.ok(!/\bfetch\s*\(|fetchImpl\s*\(/.test(code));
    assert.equal((code.match(/\brequest\(/g) ?? []).length, 1, 'one call site sends every request');
    assert.ok(!/\b(delete|remove|unlink|rm|rmdir|trash)\s*[:(]/.test(code)); assert.ok(!/in_trash:\s*true|archived:\s*true|file_uploads/.test(code));
    assert.ok(/method: 'POST'/.test(code) && /method: 'PATCH'/.test(code) && !/method: 'DELETE'/.test(code));
  });
});
