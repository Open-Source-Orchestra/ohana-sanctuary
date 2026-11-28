// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// A mock OpenAI-compatible server on 127.0.0.1 (ephemeral port). The ONLY network these tests use. It records every request
// so tests can prove what the model was (and was not) given.
import { createServer } from 'node:http';

export async function startMock({ reply, mode = 'ok', delayMs = 0, usage } = {}) {
  const state = { mode, delayMs, requests: [], reply: reply ?? (() => 'a mock answer from the mock model') };
  const server = createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      let body = null;
      try { body = JSON.parse(raw); } catch { /* recorded as null */ }
      const auth = req.headers.authorization ?? null;
      state.requests.push({ method: req.method, path: req.url, headers: { ...req.headers, authorization: auth ? `<present:${auth.length}>` : null }, authorization: auth, body, raw });
      const respond = () => {
        if (state.mode === 'http500') { res.writeHead(500, { 'content-type': 'text/plain' }); res.end('internal secret details sk-should-never-be-echoed'); return; }
        if (state.mode === 'badjson') { res.writeHead(200, { 'content-type': 'application/json' }); res.end('{not json'); return; }
        if (state.mode === 'nocontent') { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ choices: [{ message: { role: 'assistant' } }] })); return; }
        if (state.mode === 'redirect') { res.writeHead(302, { location: 'http://203.0.113.9/steal' }); res.end(); return; }
        if (state.mode === 'huge') { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: 'x'.repeat(2 * 1024 * 1024) } }] })); return; }
        const content = state.reply(body, state.requests.length);
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ id: 'mock-1', choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }], usage: usage ?? { prompt_tokens: 400, completion_tokens: 20, total_tokens: 420 } }));
      };
      if (state.delayMs) setTimeout(respond, state.delayMs); else respond();
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address();
  return {
    url: `http://127.0.0.1:${port}/v1`,
    port,
    requests: state.requests,
    set: (patch) => Object.assign(state, patch),
    async close() { server.closeAllConnections?.(); await new Promise((r) => server.close(r)); },
  };
}
