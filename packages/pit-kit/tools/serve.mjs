// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
//
// serve — a tiny static file server for previewing a pit (and for the browser tests). Zero dependencies.
//   * binds 127.0.0.1 only (never a public interface);
//   * HTTP byte ranges (206 / 416) — the way real hosts stream audio and video, and what makes seeking work;
//   * dot-files and dot-folders are never served (404), like the hosts we publish on;
//   * can record every request (the tests use it as a traffic recorder).
//   usage: node tools/serve.mjs <dir> [port]       (ports 18420–18429 are reserved for the theater and radio)
import { createServer } from 'node:http';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.vtt': 'text/vtt; charset=utf-8', '.txt': 'text/plain; charset=utf-8', '.md': 'text/markdown; charset=utf-8',
  '.yaml': 'text/yaml; charset=utf-8', '.yml': 'text/yaml; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp',
  '.wav': 'audio/wav', '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg', '.opus': 'audio/ogg', '.flac': 'audio/flac', '.m4a': 'audio/mp4', '.mp4': 'video/mp4', '.webm': 'video/webm', '.ogv': 'video/ogg'
};

/** parse a Range header for a file of `size` bytes → { start, end } | 'unsatisfiable' | null (no/ignored range) */
export function parseRange(header, size) {
  const m = /^bytes=(\d*)-(\d*)$/.exec(String(header || '').trim());
  if (!m || (m[1] === '' && m[2] === '')) return null;
  let start, end;
  if (m[1] === '') { const n = Number(m[2]); if (n === 0) return 'unsatisfiable'; start = Math.max(0, size - n); end = size - 1; }
  else { start = Number(m[1]); end = m[2] === '' ? size - 1 : Math.min(Number(m[2]), size - 1); }
  if (start >= size || start > end) return 'unsatisfiable';
  return { start, end };
}

/**
 * start({ root, port = 0, host = '127.0.0.1', record = false, routes = {} }) → { url, port, requests, close() }
 * routes: { '/path': (req, res) => boolean|void } — return true when the route answered (used by tests for fake live.json etc.)
 */
export function start({ root, port = 0, host = '127.0.0.1', record = false, routes = {}, headers = {} } = {}) {
  if (host !== '127.0.0.1' && host !== 'localhost') throw new Error('serve binds the loopback address only');
  const base = resolve(root);
  const requests = [];
  const server = createServer(async (req, res) => {
    const entry = { method: req.method, url: req.url, range: req.headers.range || null, status: 0 };
    if (record) requests.push(entry);
    const done = (status, h = {}, body) => { entry.status = status; res.writeHead(status, { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...headers, ...h }); res.end(body); };
    try {
      if (req.method !== 'GET' && req.method !== 'HEAD') return done(405, { allow: 'GET, HEAD' });
      const u = new URL(req.url, 'http://localhost');
      if (routes[u.pathname]) { const r = await routes[u.pathname](req, res, u); if (r) { entry.status = res.statusCode; return; } }
      let rel; try { rel = decodeURIComponent(u.pathname); } catch { return done(400); }
      if (rel.includes('\0') || rel.split('/').some((p) => p.startsWith('.') && p !== '')) return done(404);
      let abs = normalize(join(base, rel));
      if (abs !== base && !abs.startsWith(base + sep)) return done(403);
      let st = await stat(abs).catch(() => null);
      if (st && st.isDirectory()) { if (!rel.endsWith('/')) return done(301, { location: u.pathname + '/' + u.search }); abs = join(abs, 'index.html'); st = await stat(abs).catch(() => null); }
      if (!st || !st.isFile()) return done(404, { 'content-type': 'text/plain; charset=utf-8' }, 'not found\n');
      const type = TYPES[extname(abs).toLowerCase()] || 'application/octet-stream';
      const range = parseRange(req.headers.range, st.size);
      if (range === 'unsatisfiable') return done(416, { 'content-range': `bytes */${st.size}` });
      const common = { 'content-type': type, 'accept-ranges': 'bytes' };
      if (range) {
        entry.status = 206;
        res.writeHead(206, { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...headers, ...common, 'content-range': `bytes ${range.start}-${range.end}/${st.size}`, 'content-length': range.end - range.start + 1 });
        if (req.method === 'HEAD') return res.end();
        return createReadStream(abs, { start: range.start, end: range.end }).pipe(res);
      }
      entry.status = 200;
      res.writeHead(200, { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...headers, ...common, 'content-length': st.size });
      if (req.method === 'HEAD') return res.end();
      createReadStream(abs).pipe(res);
    } catch (e) { if (!res.headersSent) done(500, { 'content-type': 'text/plain; charset=utf-8' }, 'server error\n'); else res.destroy(); }
  });
  return new Promise((ok, fail) => {
    server.once('error', fail);
    server.listen(port, host, () => {
      const p = server.address().port;
      ok({ url: `http://${host}:${p}`, port: p, requests, server, close: () => new Promise((r) => { server.closeAllConnections?.(); server.close(() => r()); }) });
    });
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const dir = process.argv[2];
  if (!dir) { console.error('usage: node tools/serve.mjs <dir> [port]  (ports 18420–18429 are reserved for the theater and radio)'); process.exit(2); }
  const s = await start({ root: dir, port: Number(process.argv[3] || 18420), record: false });
  console.log(`serving ${resolve(dir)} at ${s.url}/  (loopback only; Ctrl-C to stop)`);
}
