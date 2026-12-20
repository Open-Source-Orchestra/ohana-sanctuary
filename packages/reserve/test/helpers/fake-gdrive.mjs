// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// A loopback FAKE of the Drive API v3 routes the gdrive driver uses, with the documented shapes (developers.google.com/workspace/drive, guides manage-uploads ·
// manage-downloads · search-files · handle-errors, read 20 Dec 2026) and the documented refusals: a missing or wrong bearer token → 401 { error: { code: 401, errors:
// [{ reason: 'authError' }] } } · a parent folder the token cannot see → 404 notFound · an unknown file id → 404 notFound · a multipart body that is not RFC 2387 → 400
// badRequest · a file larger than the multipart limit → 400 · a quota the test sets → 403 storageQuotaExceeded. It is NOT Drive (no OAuth, no sharing, no revisions): file
// ids are random, names may repeat in a folder (as on Drive), `files.list` pages by pageSize with an opaque pageToken. Tampering helpers alter or drop a stored file.
import { createServer } from 'node:http';
import { randomBytes } from 'node:crypto';

const MULTIPART_MAX = 5 * 1024 * 1024;
const gerr = (res, code, reason, message = reason) => { res.writeHead(code, { 'content-type': 'application/json; charset=UTF-8' }); res.end(JSON.stringify({ error: { code, message, errors: [{ domain: 'global', reason, message }] } })); };

/** parse an RFC 2387 multipart/related body with two parts → { metadata, media } or null */
export function parseMultipart(body, contentType) {
  const m = /boundary=("?)([^";]+)\1/.exec(String(contentType || ''));
  if (!m) return null;
  const b = Buffer.from(`--${m[2]}`);
  const parts = [];
  let i = body.indexOf(b);
  while (i >= 0) {
    const next = body.indexOf(b, i + b.length);
    if (next < 0) break;
    const chunk = body.subarray(i + b.length, next);
    const sep = chunk.indexOf('\r\n\r\n');
    if (sep < 0) return null;
    const headers = chunk.subarray(0, sep).toString('utf8').replace(/^\r\n/, '');
    let content = chunk.subarray(sep + 4);
    if (content.subarray(-2).toString() === '\r\n') content = content.subarray(0, -2);
    parts.push({ headers, content });
    i = next;
  }
  if (parts.length !== 2 || !/application\/json/i.test(parts[0].headers)) return null;
  let metadata; try { metadata = JSON.parse(parts[0].content.toString('utf8')); } catch { return null; }
  return { metadata, media: parts[1].content };
}

export async function startFakeGDrive({ token, folders = ['folder-ohana-0001'], quotaBytes = Infinity } = {}) {
  const files = new Map(); // id → { name, parents, mimeType, appProperties, body, trashed }
  const requests = [];
  const state = { quotaBytes, used: 0 };
  const server = createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const body = Buffer.concat(chunks);
      requests.push({ method: req.method, path: url.pathname, query: Object.fromEntries(url.searchParams), headers: { ...req.headers }, bytes: body.length });
      if (req.headers.authorization !== `Bearer ${token}`) return gerr(res, 401, 'authError', 'Invalid Credentials');
      if (req.method === 'POST' && url.pathname === '/upload/drive/v3/files') {
        if (url.searchParams.get('uploadType') !== 'multipart') return gerr(res, 400, 'badRequest', 'only uploadType=multipart is faked');
        if (body.length > MULTIPART_MAX + 4096) return gerr(res, 400, 'badRequest', 'multipart upload too large; use a resumable upload');
        const parsed = parseMultipart(body, req.headers['content-type']);
        if (!parsed) return gerr(res, 400, 'badRequest', 'malformed multipart/related body');
        const { metadata, media } = parsed;
        const parents = Array.isArray(metadata.parents) ? metadata.parents : [];
        if (parents.length !== 1 || !folders.includes(parents[0])) return gerr(res, 404, 'notFound', `File not found: ${parents[0] ?? '(no parent)'}.`);
        if (state.used + media.length > state.quotaBytes) return gerr(res, 403, 'storageQuotaExceeded', 'The user\'s Drive storage quota has been exceeded.');
        const id = 'f_' + randomBytes(12).toString('base64url');
        files.set(id, { name: String(metadata.name ?? 'Untitled'), parents, mimeType: String(metadata.mimeType ?? 'application/octet-stream'), appProperties: metadata.appProperties ?? {}, body: Buffer.from(media), trashed: false });
        state.used += media.length;
        res.writeHead(200, { 'content-type': 'application/json; charset=UTF-8' });
        return res.end(JSON.stringify({ kind: 'drive#file', id, name: files.get(id).name, mimeType: files.get(id).mimeType, size: String(media.length) }));
      }
      const one = /^\/drive\/v3\/files\/([^/]+)$/.exec(url.pathname);
      if (req.method === 'GET' && one) {
        const f = files.get(decodeURIComponent(one[1]));
        if (!f) return gerr(res, 404, 'notFound', `File not found: ${one[1]}.`);
        if (url.searchParams.get('alt') === 'media') { res.writeHead(200, { 'content-type': f.mimeType, 'content-length': f.body.length }); return res.end(f.body); }
        res.writeHead(200, { 'content-type': 'application/json; charset=UTF-8' });
        return res.end(JSON.stringify({ kind: 'drive#file', id: one[1], name: f.name, mimeType: f.mimeType, size: String(f.body.length), appProperties: f.appProperties, trashed: f.trashed }));
      }
      if (req.method === 'GET' && url.pathname === '/drive/v3/files') {
        const q = url.searchParams.get('q') ?? '';
        const pm = /^'([^']+)' in parents and trashed = false$/.exec(q);
        if (!pm) return gerr(res, 400, 'badRequest', 'the fake understands only "\'<folder>\' in parents and trashed = false"');
        const all = [...files.entries()].filter(([, f]) => f.parents.includes(pm[1]) && !f.trashed).sort((a, b) => (a[1].name < b[1].name ? -1 : 1));
        const size = Math.max(1, Math.min(1000, Number(url.searchParams.get('pageSize') ?? 100) || 100));
        const start = url.searchParams.get('pageToken') ? Number(Buffer.from(url.searchParams.get('pageToken'), 'base64').toString()) : 0;
        const page = all.slice(start, start + size);
        const out = { kind: 'drive#fileList', incompleteSearch: false, files: page.map(([id, f]) => ({ kind: 'drive#file', id, name: f.name, mimeType: f.mimeType, size: String(f.body.length), appProperties: f.appProperties })) };
        if (start + size < all.length) out.nextPageToken = Buffer.from(String(start + size)).toString('base64');
        res.writeHead(200, { 'content-type': 'application/json; charset=UTF-8' });
        return res.end(JSON.stringify(out));
      }
      return gerr(res, 404, 'notFound', 'no such route');
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address();
  return {
    url: `http://127.0.0.1:${port}`,
    folderId: folders[0],
    requests,
    files,
    state,
    /** flip one bit in the middle of a stored file (altered or corrupted at the provider) */
    flip(id) { const f = files.get(id); const b = Buffer.from(f.body); b[b.length >> 1] ^= 1; f.body = b; },
    /** the file is gone (the owner emptied the trash, or the account closed) */
    drop(id) { files.delete(id); },
    close: () => new Promise((r) => server.close(r)),
  };
}
