// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// The preview server: loopback only, HTTP byte ranges (what makes seeking work), no dot-files, no escapes.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { writeFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { start, parseRange } from '../tools/serve.mjs';
import { mkTmp, cleanup } from './helpers/tmp.mjs';

let srv, root;
before(async () => {
  root = await mkTmp('serve'); await mkdir(join(root, 'd'), { recursive: true }); await mkdir(join(root, '.secret'), { recursive: true });
  await writeFile(join(root, 'a.wav'), Buffer.from(Array.from({ length: 100 }, (_, i) => i))); await writeFile(join(root, 'd/index.html'), '<p>hi</p>');
  await writeFile(join(root, '.secret/k.txt'), 'nope'); await writeFile(join(root, '.env'), 'nope'); await writeFile(join(root, 'x.vtt'), 'WEBVTT\n');
  srv = await start({ root, record: true });
});
after(async () => { await srv.close(); await cleanup(); });
const get = (p, headers = {}, method = 'GET') => fetch(srv.url + p, { method, headers });

test('parseRange covers the forms real players send', () => {
  assert.deepEqual(parseRange('bytes=0-', 100), { start: 0, end: 99 });
  assert.deepEqual(parseRange('bytes=10-19', 100), { start: 10, end: 19 });
  assert.deepEqual(parseRange('bytes=90-500', 100), { start: 90, end: 99 }, 'end is clamped');
  assert.deepEqual(parseRange('bytes=-10', 100), { start: 90, end: 99 }, 'suffix range');
  for (const bad of ['bytes=100-', 'bytes=200-300', 'bytes=50-10', 'bytes=-0']) assert.equal(parseRange(bad, 100), 'unsatisfiable', bad);
  for (const ignored of ['', undefined, 'items=0-5', 'bytes=', 'bytes=a-b', 'bytes=1-2,5-6']) assert.equal(parseRange(ignored, 100), null, String(ignored));
});

test('200 with Accept-Ranges, then 206 with the right Content-Range and bytes, then 416', async () => {
  const full = await get('/a.wav'); assert.equal(full.status, 200); assert.equal(full.headers.get('accept-ranges'), 'bytes'); assert.equal(full.headers.get('content-type'), 'audio/wav'); assert.equal((await full.arrayBuffer()).byteLength, 100);
  const part = await get('/a.wav', { range: 'bytes=10-19' });
  assert.equal(part.status, 206); assert.equal(part.headers.get('content-range'), 'bytes 10-19/100'); assert.equal(part.headers.get('content-length'), '10');
  assert.deepEqual([...new Uint8Array(await part.arrayBuffer())], [10, 11, 12, 13, 14, 15, 16, 17, 18, 19]);
  const open = await get('/a.wav', { range: 'bytes=95-' }); assert.equal(open.status, 206); assert.equal(open.headers.get('content-range'), 'bytes 95-99/100');
  const bad = await get('/a.wav', { range: 'bytes=500-' }); assert.equal(bad.status, 416); assert.equal(bad.headers.get('content-range'), 'bytes */100');
  const head = await get('/a.wav', { range: 'bytes=0-9' }, 'HEAD'); assert.equal(head.status, 206); assert.equal((await head.arrayBuffer()).byteLength, 0);
});

test('directories serve index.html, with a redirect to the trailing slash; captions get a text/vtt type', async () => {
  const r = await fetch(srv.url + '/d', { redirect: 'manual' }); assert.equal(r.status, 301); assert.equal(r.headers.get('location'), '/d/');
  const i = await get('/d/'); assert.equal(i.status, 200); assert.equal(await i.text(), '<p>hi</p>');
  assert.match((await get('/x.vtt')).headers.get('content-type'), /^text\/vtt/);
  assert.equal((await get('/nope.txt')).status, 404);
});

test('dot-files, traversal and write methods are refused', async () => {
  for (const p of ['/.env', '/.secret/k.txt', '/%2e%2e/etc/passwd', '/..%2f..%2fetc/passwd', '/a.wav%00.txt']) { const s = (await get(p)).status; assert.ok([400, 403, 404].includes(s), `${p} → ${s}`); }
  assert.equal((await get('/a.wav', {}, 'POST')).status, 405); assert.equal((await get('/a.wav', {}, 'DELETE')).status, 405);
  assert.equal((await get('/a.wav')).headers.get('cache-control'), 'no-store');
  assert.equal((await get('/a.wav')).headers.get('x-content-type-options'), 'nosniff');
});

test('it records every request (the tests use it as a traffic recorder) and binds the loopback address only', async () => {
  srv.requests.length = 0; await get('/a.wav', { range: 'bytes=0-4' }); await get('/missing');
  assert.deepEqual(srv.requests.map((r) => [r.method, r.url, r.status, r.range]), [['GET', '/a.wav', 206, 'bytes=0-4'], ['GET', '/missing', 404, null]]);
  assert.match(srv.url, /^http:\/\/127\.0\.0\.1:\d+$/);
  await assert.rejects(async () => start({ root, host: '0.0.0.0' }), /loopback/);
});
