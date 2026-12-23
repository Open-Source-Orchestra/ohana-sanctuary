// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// A loopback FAKE of the two Bee API operations the swarm adapter uses, speaking the documented shapes (https://docs.ethswarm.org/api/, Bee API 8.2.1, tag Bytes) and
// failing closed the way the real node fails: POST /bytes without a batch header → 400; with a batch the node does not hold → 402; GET /bytes/{ref} of a bad reference → 400,
// of an unknown one → 404 (application/problem+json). It is NOT Swarm: the "reference" it returns is a sha-256 of the bytes (a real node returns a BMT hash), so a test
// can only assert the SHAPE (64 hex), never the value, of a reference. Tampering helpers let a test corrupt or drop a stored blob.
// Optional `network` (a Map shared by several fakes) models "the rest of Swarm": an upload is published there only when `publish` is true; GET /bytes
// answers from the node's own store first, then from the network (so a second fake = an independent gateway that sees only what was published).
// GET /stewardship/{ref} → {isRetrievable} (from the network when there is one); PUT /stewardship/{ref} (batch header required, like the real API)
// re-pushes, which publishes only when `repushPublishes` is true. Defaults keep the old behaviour (no network: retrievable = held locally).
// Shapes: ethersphere/bee openapi/Swarm.yaml "/stewardship/{address}" (GET IsRetrievableResponse · PUT re-upload with swarm-postage-batch-id), read 5 Dec 2026.
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';

const HEX64 = /^[0-9a-f]{64}$/i;

// GET /health → { status, version, apiVersion } (Bee OpenAPI "/health" HealthStatus, read 23 Dec 2026): `version` defaults to 2.8.4 — the first release without
// ethersphere/bee#5734 (a direct upload could answer 201 while no neighbourhood node kept the data) — a test passes an older `version`, or `health: false` for a node
// that does not answer, to prove the driver refuses BEFORE any upload (PAʻA BLOCKER 4).
export const FAKE_BEE_VERSION = '2.8.4';

export async function startFakeBee({ batches = [], network = null, publish = true, repushPublishes = false, version = FAKE_BEE_VERSION, health = true } = {}) {
  const blobs = new Map();
  const requests = [];
  const held = new Set(batches.map((b) => String(b).toLowerCase()));
  const problem = (res, code, message) => { res.writeHead(code, { 'content-type': 'application/problem+json' }); res.end(JSON.stringify({ code, message })); };
  const server = createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    requests.push({ method: req.method, path: url.pathname, headers: { ...req.headers } });
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const body = Buffer.concat(chunks);
      if (req.method === 'GET' && url.pathname === '/health') {
        if (!health) return problem(res, 404, 'no such route');
        res.writeHead(200, { 'content-type': 'application/json' });
        return res.end(JSON.stringify({ status: 'ok', version: `${version}-abcdef01`, apiVersion: '8.2.1' }));
      }
      if (req.method === 'POST' && url.pathname === '/bytes') {
        const batch = req.headers['swarm-postage-batch-id'];
        if (typeof batch !== 'string' || !HEX64.test(batch)) return problem(res, 400, 'invalid header params: swarm-postage-batch-id');
        if (!held.has(batch.toLowerCase())) return problem(res, 402, 'batch not found or not usable');
        const reference = createHash('sha256').update(body).digest('hex'); // FAKE reference: shape only
        blobs.set(reference, body);
        if (network && publish) network.set(reference, body);
        res.writeHead(201, { 'content-type': 'application/json' });
        return res.end(JSON.stringify({ reference }));
      }
      const m = /^\/bytes\/([^/]+)$/.exec(url.pathname);
      if (req.method === 'GET' && m) {
        if (!HEX64.test(m[1])) return problem(res, 400, 'invalid address');
        const b = blobs.get(m[1].toLowerCase()) ?? (network ? network.get(m[1].toLowerCase()) : undefined);
        if (!b) return problem(res, 404, 'not found');
        res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-length': b.length });
        return res.end(b);
      }
      const st = /^\/stewardship\/([^/]+)$/.exec(url.pathname);
      if (st) {
        const ref = st[1].toLowerCase();
        if (!HEX64.test(ref)) return problem(res, 400, 'invalid address');
        if (req.method === 'GET') {
          if (!blobs.has(ref) && !(network && network.has(ref))) return problem(res, 404, 'not found');
          res.writeHead(200, { 'content-type': 'application/json' });
          return res.end(JSON.stringify({ isRetrievable: network ? network.has(ref) : blobs.has(ref) }));
        }
        if (req.method === 'PUT') {
          const batch = req.headers['swarm-postage-batch-id'];
          if (typeof batch !== 'string' || !HEX64.test(batch)) return problem(res, 400, 'invalid header params: swarm-postage-batch-id');
          if (!held.has(batch.toLowerCase())) return problem(res, 402, 'batch not found or not usable');
          if (!blobs.has(ref)) return problem(res, 404, 'not found');
          if (network && repushPublishes) network.set(ref, blobs.get(ref));
          res.writeHead(200, { 'content-type': 'application/json' });
          return res.end('{}');
        }
      }
      return problem(res, 404, 'no such route');
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address();
  return {
    url: `http://127.0.0.1:${port}`,
    requests,
    blobs,
    flip(reference) { const b = Buffer.from(blobs.get(reference)); b[b.length >> 1] ^= 1; blobs.set(reference, b); },
    drop(reference) { blobs.delete(reference); },
    close: () => new Promise((r) => server.close(r)),
  };
}
