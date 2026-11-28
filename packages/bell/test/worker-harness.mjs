// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// A small fake-Durable-Object harness: runs the REAL templates/hub-worker/worker.js (default export + the Hub class) in Node behind a
// loopback HTTP server, with an in-memory DO storage that follows the Durable Object KV API (get/put/delete/list, structured-clone values).
// What it proves: the Worker's HTTP semantics. What it does NOT prove: Cloudflare's runtime (input gates, hibernation, real storage limits).
import http from 'node:http';
import { pathToFileURL } from 'node:url';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

export const WORKER_PATH = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'templates', 'hub-worker', 'worker.js');

export class FakeStorage {
  constructor() { this.m = new Map(); this.ops = { put: 0, get: 0, delete: 0, list: 0 }; }
  async get(k) {
    this.ops.get++;
    if (Array.isArray(k)) return new Map(k.filter((x) => this.m.has(x)).map((x) => [x, structuredClone(this.m.get(x))]));
    return this.m.has(k) ? structuredClone(this.m.get(k)) : undefined;
  }
  async put(k, v) {
    this.ops.put++;
    if (k && typeof k === 'object') { const keys = Object.keys(k); if (keys.length > 128) throw new Error('too many keys'); for (const x of keys) this.m.set(x, structuredClone(k[x])); } else this.m.set(k, structuredClone(v));
  }
  async delete(k) {
    this.ops.delete++;
    if (Array.isArray(k)) { if (k.length > 128) throw new Error('too many keys'); let n = 0; for (const x of k) if (this.m.delete(x)) n++; return n; }
    return this.m.delete(k);
  }
  async list({ prefix = '', limit = Infinity, reverse = false } = {}) {
    this.ops.list++;
    let keys = [...this.m.keys()].filter((k) => k.startsWith(prefix)).sort();
    if (reverse) keys.reverse();
    return new Map(keys.slice(0, limit).map((k) => [k, structuredClone(this.m.get(k))]));
  }
}

let instance = 0;
/** Start the Worker behind a loopback server. `env` are the Worker vars; `facilitator` (optional) is bound as env.FACILITATOR. */
export async function startWorkerHarness({ env = {}, binding = null, storage = new FakeStorage(), workerPath = WORKER_PATH } = {}) {
  const mod = await import(pathToFileURL(workerPath).href + '?harness=' + ++instance); // a fresh module instance per harness
  const fullEnv = { ...env };
  let hub = null;
  fullEnv.HUB = {
    idFromName: (n) => ({ name: n }),
    get: () => ({ fetch: (req) => (hub ||= new mod.Hub({ storage }, fullEnv)).fetch(req) }),
  };
  if (binding) fullEnv.FACILITATOR = binding;
  const server = http.createServer(async (req, res) => {
    const ac = new AbortController();
    res.on('close', () => { if (!res.writableFinished) ac.abort(); });
    try {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const body = req.method === 'GET' || req.method === 'HEAD' ? undefined : Buffer.concat(chunks);
      const request = new Request('http://' + req.headers.host + req.url, { method: req.method, headers: req.headers, body, signal: ac.signal });
      const response = await mod.default.fetch(request, fullEnv);
      res.writeHead(response.status, Object.fromEntries(response.headers));
      res.end(Buffer.from(await response.arrayBuffer()));
    } catch (e) {
      if (!res.headersSent) res.writeHead(500, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: 'harness error', code: e?.code || e?.name }));
    }
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  return {
    url: 'http://127.0.0.1:' + port,
    port,
    storage,
    env: fullEnv,
    /** drop the Durable Object instance: the next request rebuilds it from storage (a DO eviction/restart) */
    restartHub() { hub = null; },
    get hubInstance() { return hub; },
    async close() { server.closeAllConnections?.(); await new Promise((r) => server.close(r)); },
  };
}
