// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// Loopback-only test server for the browser suite (ports 18430–18439): serves the package's src/ as ES modules, a test page,
// and a mock facilitator at /facilitator/* — nothing else, no directory listing, no traversal, GET/POST only, 127.0.0.1 bind.
import http from 'node:http';
import { readFileSync, existsSync, statSync } from 'node:fs';
import { join, normalize, extname, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const PKG = fileURLToPath(new URL('../../', import.meta.url));
const TYPES = { '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json', '.html': 'text/html; charset=utf-8' };

export async function startServer({ facilitator, pageHtml, overrides = {}, routes = {}, cors = false, ports = [18430, 18431, 18432, 18433, 18434, 18435, 18436, 18437, 18438, 18439] }) {
  const log = [];
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    log.push({ method: req.method, path: url.pathname });
    if (cors && req.method === 'OPTIONS') { res.writeHead(204, { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'content-type', 'access-control-allow-methods': 'GET,POST' }); return res.end(); }
    // `cors` models a PARENT/ORIGINATOR site that publishes its files for anyone to fetch (the realistic worst case for cross-origin trust)
    const send = (status, body, type = 'application/json') => { res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store', ...(cors ? { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'content-type' } : {}) }); res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body)); };
    try {
      if (url.pathname === '/page') return send(200, pageHtml(), TYPES['.html']);
      if (url.pathname === '/favicon.ico') return send(204, '');
      if (Object.hasOwn(routes, url.pathname)) return send(200, typeof routes[url.pathname] === 'function' ? routes[url.pathname]() : routes[url.pathname], url.pathname.endsWith('.js') ? TYPES['.js'] : TYPES['.json']);
      if (url.pathname.startsWith('/pkg/')) {
        const rel = normalize(decodeURIComponent(url.pathname.slice(5)));
        const top = rel.split(sep)[0];
        if (rel.includes('..') || !['src', 'registry'].includes(top)) return send(403, { error: 'not served' });
        if (Object.hasOwn(overrides, url.pathname)) return send(200, overrides[url.pathname], TYPES['.js']);
        const file = join(PKG, rel);
        if (!existsSync(file) || !statSync(file).isFile()) return send(404, { error: 'nope' });
        return send(200, readFileSync(file), TYPES[extname(file)] || 'application/octet-stream');
      }
      if (url.pathname.startsWith('/facilitator/')) {
        if (req.method === 'GET' && url.pathname === '/facilitator/supported') return send(200, await facilitator.supported());
        if (req.method === 'POST' && (url.pathname === '/facilitator/verify' || url.pathname === '/facilitator/settle')) {
          let raw = '';
          for await (const c of req) { raw += c; if (raw.length > 1_000_000) return send(413, { error: 'too large' }); }
          let body; try { body = JSON.parse(raw); } catch { return send(400, { error: 'bad json' }); }
          const out = url.pathname.endsWith('/verify') ? await facilitator.verify(body.paymentPayload, body.paymentRequirements) : await facilitator.settle(body.paymentPayload, body.paymentRequirements);
          return send(200, out);
        }
      }
      return send(404, { error: 'not found' });
    } catch (e) { return send(500, { error: String(e && e.message) }); }
  });
  let port = null;
  for (const p of ports) {
    try { await new Promise((ok, bad) => { server.once('error', bad); server.listen(p, '127.0.0.1', () => { server.off('error', bad); ok(); }); }); port = p; break; } catch { /* next port */ }
  }
  if (!port) throw new Error('no free port in 18430–18439');
  return { port, origin: `http://127.0.0.1:${port}`, log, close: () => new Promise((ok) => server.close(() => ok())) };
}
