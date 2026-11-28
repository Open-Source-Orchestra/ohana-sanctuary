// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// A mock OpenAI-compatible model server on 127.0.0.1 (a port of the 18400–18449 range). The only "model" the integration tests ever talk to:
// it records every request — so a test can prove what the model was and was not given — and answers from the MEMORY block of the system
// prompt, like a small honest model would (a line that shares a word with the question), or says it does not know.
import { createServer } from 'node:http';

const words = (s) => (String(s).toLowerCase().match(/[\p{L}\p{N}]{4,}/gu) || []);

export async function startMockModel({ port = 18405 } = {}) {
  const requests = [];
  const server = createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      let body = null;
      try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { /* recorded as null */ }
      requests.push({ method: req.method, path: req.url, auth: req.headers.authorization || null, body });
      const system = body?.messages?.find((m) => m.role === 'system')?.content ?? '';
      const user = body?.messages?.find((m) => m.role === 'user')?.content ?? '';
      const asked = user.split('\n').slice(1, -1).join(' ');            // the text inside the data block
      const memory = system.split('MEMORY (what you remember for this door):')[1] ?? '';
      const lines = memory.split('\n').map((l) => l.replace(/^- /, '').trim()).filter((l) => l && !l.startsWith('TASKS'));
      const q = new Set(words(asked));
      const best = lines.map((l) => ({ l, hits: words(l).filter((w) => q.has(w)).length })).sort((a, b) => b.hits - a.hits)[0];
      const content = best && best.hits >= 1 ? `From my notes: ${best.l}` : 'I do not know that.';
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ id: 'mock-1', choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }], usage: { prompt_tokens: 300, completion_tokens: 20, total_tokens: 320 } }));
    });
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, '127.0.0.1', resolve); });
  return {
    url: `http://127.0.0.1:${port}/v1`,
    port,
    requests,
    async close() { server.closeAllConnections?.(); await new Promise((r) => server.close(r)); },
  };
}
