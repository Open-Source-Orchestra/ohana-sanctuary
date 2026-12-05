// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// serve-demo.mjs — a loopback static server for demo/index.html (and the browser test). Binds 127.0.0.1 only, serves ONLY this repository's
// `packages/` folder (the demo imports gift-rail's swap builder for the "quote → preview → wallet" path), no directory listing, no upload. Port from WF_PORT or the demo/site range 18440–18449 (BUILD-RULES).
//   node tools/serve-demo.mjs            → prints the URL
import { createServer } from 'node:http';
import { createReadStream, existsSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, normalize, extname } from 'node:path';

const PKG = join(dirname(fileURLToPath(import.meta.url)), '..');
const PACKAGES = join(PKG, '..');
const DEMO = '/wallet-friends/demo/index.html';
const TYPES = { '.html': 'text/html; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml' };

export function serveDemo({ port = Number(process.env.WF_PORT) || 0, root = PACKAGES } = {}) {
  const server = createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    let p = normalize(decodeURIComponent(url.pathname)).replace(/^(\.\.[/\\])+/, '');
    if (p === '/' || p === '') p = DEMO;
    const file = join(root, p);
    if (!file.startsWith(root) || !existsSync(file) || !statSync(file).isFile()) { res.writeHead(404, { 'content-type': 'text/plain' }); res.end('not here'); return; }
    res.writeHead(200, { 'content-type': TYPES[extname(file)] || 'application/octet-stream', 'cache-control': 'no-store' });
    createReadStream(file).pipe(res);
  });
  return new Promise((resolve, reject) => {
    const tryPort = (p) => server.listen(p, '127.0.0.1', () => resolve({ server, port: server.address().port, url: `http://127.0.0.1:${server.address().port}${DEMO}` }));
    server.on('error', (e) => { if (e.code === 'EADDRINUSE' && port && port < 18449) { port += 1; tryPort(port); } else reject(e); });
    tryPort(port || 18440);
  });
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  serveDemo().then(({ url }) => console.log(url)).catch((e) => { console.error(e.message); process.exitCode = 1; });
}
