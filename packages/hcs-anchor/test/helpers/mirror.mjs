// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// A loopback mirror node for the tests: a REAL http server on 127.0.0.1 that speaks the shape of /api/v1/topics/{id}/messages (paging via `page=N` in links.next),
// records every request and its User-Agent, and FAILS CLOSED like the real one: a path it does not know is 404, a page past the end is 404, and it can be told to
// answer 403 (the bare-agent scar of 4 Dec 2026) or to return garbage. Nothing inside the code under test is mocked.
import { createServer } from 'node:http';

export const page = (messages, next = null) => ({ messages, links: next ? { next } : {} });
export const mirrorMessage = (raw, seq, ts, payer = '0.0.999') => ({ sequence_number: seq, consensus_timestamp: ts, payer_account_id: payer, running_hash: 'h', message: Buffer.from(raw).toString('base64') });

/** Start a fake mirror. `pages` is an array of page bodies; `mode` is 'ok' | 'forbidden' | 'garbage' | 'html'. */
export async function startMirror(pages, { mode = 'ok', topic = null } = {}) {
  const requests = [];
  let seenUa = null;
  const server = createServer((req, res) => {
    requests.push(req.url);
    seenUa = req.headers['user-agent'] ?? null;
    const m = /^\/api\/v1\/topics\/(\d+\.\d+\.\d+)\/messages(?:\?|$)/.exec(req.url);
    if (!m || (topic && m[1] !== topic)) { res.writeHead(404, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ _status: { messages: [{ message: 'Not found' }] } })); return; }
    if (mode === 'forbidden') { res.writeHead(403, { 'Content-Type': 'text/html' }); res.end('<html>403</html>'); return; }
    if (mode === 'garbage') { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end('{not json'); return; }
    if (mode === 'html') { res.writeHead(200, { 'Content-Type': 'text/html' }); res.end('<html>a captive portal</html>'); return; }
    const pm = /page=(\d+)/.exec(req.url);
    const idx = pm ? Number(pm[1]) - 1 : 0;
    if (idx >= pages.length) { res.writeHead(404, { 'Content-Type': 'application/json' }); res.end('{}'); return; }
    const body = JSON.stringify(pages[idx]);
    res.writeHead(200, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) });
    res.end(body);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  return { base, requests, get seenUa() { return seenUa; }, close: () => new Promise((r) => server.close(r)) };
}
