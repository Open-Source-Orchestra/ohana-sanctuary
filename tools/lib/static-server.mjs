// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// A tiny static file server for the preview site (dev + tests): loopback only, optionally under a path prefix ({ prefix: '/sanctuary/' } — the root 404s, as on a host whose root is another site), `nosniff` like the hosted preview (so a wrong MIME type
// fails here, not on the phone) and, with { headers: HOSTED_HEADERS }, the host's frame-ancestors / COOP / referrer headers, Range support for audio, no directory listings, no path escapes, dot-files are 404 (as on the host).
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { join, normalize, resolve, extname, sep } from 'node:path';

/** The headers the dashboard host (taur.link) really sends. A page that only works without them is a page that breaks on the phone — so the suite serves with them. */
export const HOSTED_HEADERS = Object.freeze({
  'content-security-policy': 'frame-ancestors https://app.taurusagents.com https://app.taurus.cloud',
  'cross-origin-opener-policy': 'same-origin', 'referrer-policy': 'no-referrer', 'x-robots-tag': 'noindex',
});

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.txt': 'text/plain; charset=utf-8', '.md': 'text/plain; charset=utf-8', '.vtt': 'text/vtt; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.ico': 'image/x-icon', '.wav': 'audio/wav', '.webmanifest': 'application/manifest+json',
};

/** @returns {Promise<{url:string, port:number, requests:string[], close():Promise<void>}>} */
export async function startServer(root, { port = 18440, host = '127.0.0.1', maxPort = 18449, extra = null, headers = {}, prefix = '/' } = {}) {
  const base = resolve(root);
  if (!/^\/(?:[^/]+\/)*$/.test(prefix)) throw new Error('static-server: prefix must be "/" or "/folder/" (ending in a slash)');
  const requests = [];
  const server = createServer(async (req, res) => {
    try {
      const u = new URL(req.url, 'http://x');
      requests.push(`${req.method} ${u.pathname}`);
      if (extra) { const handled = await extra(req, res, u); if (handled) return; }
      if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405, { allow: 'GET, HEAD' }).end(); return; }
      let p;
      try { p = decodeURIComponent(u.pathname); } catch { res.writeHead(400).end(); return; }
      if (prefix !== '/') { // a path-prefixed deploy (a project site under a domain whose root is another site): only the prefix is ours, the root is not us → 404
        if (p + '/' === prefix) { res.writeHead(301, { location: prefix + (u.search || '') }).end(); return; }
        if (!p.startsWith(prefix)) { res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8', 'x-content-type-options': 'nosniff' }).end('not found (outside the site prefix)'); return; }
        p = '/' + p.slice(prefix.length);
      }
      if (p.includes('\0') || p.split('/').some((s) => s.startsWith('.'))) { res.writeHead(404, { 'content-type': 'text/plain' }).end('not found'); return; }
      let file = normalize(join(base, p));
      if (file !== base && !file.startsWith(base + sep)) { res.writeHead(403).end(); return; }
      let st = await stat(file).catch(() => null);
      if (st && st.isDirectory()) { file = join(file, 'index.html'); st = await stat(file).catch(() => null); }
      if (!st || !st.isFile()) { res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8', 'x-content-type-options': 'nosniff' }).end('not found'); return; }
      const body = await readFile(file);
      const type = TYPES[extname(file).toLowerCase()] || 'application/octet-stream';
      const h = { 'content-type': type, 'cache-control': 'no-cache', 'x-content-type-options': 'nosniff', 'accept-ranges': 'bytes', ...headers };
      const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
      if (range) {
        const s = range[1] === '' ? Math.max(0, body.length - Number(range[2])) : Number(range[1]);
        const e = range[1] === '' || range[2] === '' ? body.length - 1 : Math.min(Number(range[2]), body.length - 1);
        if (s > e || s >= body.length) { res.writeHead(416, { 'content-range': `bytes */${body.length}` }).end(); return; }
        res.writeHead(206, { ...h, 'content-range': `bytes ${s}-${e}/${body.length}`, 'content-length': e - s + 1 });
        res.end(req.method === 'HEAD' ? undefined : body.subarray(s, e + 1));
        return;
      }
      res.writeHead(200, { ...h, 'content-length': body.length });
      res.end(req.method === 'HEAD' ? undefined : body);
    } catch (e) {
      res.writeHead(500, { 'content-type': 'text/plain' }).end('server error');
    }
  });
  let lastErr = null;
  for (let p = port; p <= maxPort; p++) {
    try {
      await new Promise((ok, no) => { server.once('error', no); server.listen(p, host, () => { server.off('error', no); ok(); }); });
      return { url: `http://${host}:${p}`, port: p, requests, close: () => new Promise((r) => { server.closeAllConnections?.(); server.close(() => r()); }) };
    } catch (e) { lastErr = e; }
  }
  throw new Error(`no free port in ${port}-${maxPort}: ${lastErr && lastErr.message}`);
}
