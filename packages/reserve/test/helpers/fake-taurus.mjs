// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// A fake Taurus agent API on 127.0.0.1 (ephemeral port), the ONLY network the taurus runtime tests use. It FAILS CLOSED like the real
// service is documented to us: the route is `POST /api/agents/<id>/ask`, a missing or wrong bearer token is 401, an unknown agent is 404,
// a body that is not `{message: string}` is 400, an empty wallet is 402. Modes make it misbehave on purpose (500, hang, redirect, bad JSON,
// no answer field, a huge body). Every request is recorded with the token REDACTED, so tests can prove what the agent was given.
import { createServer } from 'node:http';

export async function startFakeTaurus({ token, agentId = 'agent-aria-0001', reply, mode = 'ok', delayMs = 0 } = {}) {
  if (typeof token !== 'string' || !token) throw new Error('the fake needs the token it must demand');
  const state = { mode, delayMs, requests: [], reply: reply ?? (() => 'an answer from the fake Taurus agent'), runs: 0 };
  const hanging = new Set();
  const server = createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      let body = null;
      try { body = JSON.parse(raw); } catch { /* recorded as null */ }
      const auth = req.headers.authorization ?? null;
      const authOk = auth === `Bearer ${token}`;
      state.requests.push({ method: req.method, path: req.url, headers: { ...req.headers, authorization: auth ? `<present:${auth.length}>` : null }, authOk, body, raw });
      const json = (code, obj) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(obj)); };
      const respond = () => {
        const m = /^\/api\/agents\/([^/]+)\/ask$/.exec(req.url ?? '');
        if (!authOk) return json(401, { error: 'unauthorized' });
        if (req.method !== 'POST' || !m) return json(404, { error: 'not found' });
        if (decodeURIComponent(m[1]) !== agentId) return json(404, { error: 'no such agent' });
        if (!body || typeof body.message !== 'string') return json(400, { error: 'message must be a string' });
        if (state.mode === 'wallet') return json(402, { error: 'insufficient credit' });
        if (state.mode === 'http500') { res.writeHead(500, { 'content-type': 'text/plain' }); res.end('internal secret details tok-should-never-be-echoed'); return; }
        if (state.mode === 'hang') { hanging.add(res); return; }                       // never answers: the adapter's timeout must close it
        if (state.mode === 'redirect') { res.writeHead(302, { location: 'http://203.0.113.9/steal' }); res.end(); return; }
        if (state.mode === 'badjson') { res.writeHead(200, { 'content-type': 'application/json' }); res.end('{not json'); return; }
        if (state.mode === 'noanswer') return json(200, { ok: true, run_id: 'run-empty' });
        if (state.mode === 'huge') return json(200, { ok: true, answer: 'x'.repeat(2 * 1024 * 1024) });
        state.runs += 1;
        const runId = typeof body.run_id === 'string' ? body.run_id : `run-${String(state.runs).padStart(4, '0')}`;
        return json(200, { ok: true, run_id: runId, status: 'completed', answer: state.reply(body, state.requests.length) });
      };
      if (state.delayMs) setTimeout(respond, state.delayMs); else respond();
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address();
  return {
    url: `http://127.0.0.1:${port}`,
    port,
    agentId,
    requests: state.requests,
    set: (patch) => Object.assign(state, patch),
    async close() { for (const r of hanging) { try { r.destroy(); } catch { /* gone */ } } server.closeAllConnections?.(); await new Promise((r) => server.close(r)); },
  };
}
