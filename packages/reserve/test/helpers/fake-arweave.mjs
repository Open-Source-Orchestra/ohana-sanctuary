// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// A loopback FAKE of the Arweave node routes the arweave driver uses (https://docs.arweave.org/developers/arweave-node-server/http-api, read 21 Dec 2026): GET /price/{bytes}
// (winston, a decimal string: a base fee plus one unit per 256 KiB chunk — the live shape read the same day), GET /tx_anchor (a 64-character block hash), POST /tx (a format-2
// JSON transaction: format, a 4096-bit owner with e = AQAB, id = sha256(signature), the RSA-PSS/SHA-256 signature over the deep hash (any salt, as the network verifies),
// data_size = the data's length, data_root recomputed from the data, reward ≥ the price, last_tx an anchor this node issued or empty; a duplicate id → 208), GET /tx/{id}
// (the JSON, data elided), GET /tx/{id}/status (202 "Pending" until confirm(id), then 200 { block_height, block_indep_hash, number_of_confirmations }), GET /tx/{id}/data
// (base64url) and GET /{id} (the bytes; with `strictPending` a pending transaction answers 202 like a node that has not mined it). Unknown → 404 "Not Found.".
// It is NOT Arweave: nothing is mined, replicated or paid; prices are a formula, not the network's. The deep hash and data_root it re-checks are the driver's own pure
// functions, which test/arweave.test.mjs holds to a live mainnet transaction — the fake's signature check uses node:crypto directly. Tampering helpers let a test corrupt or
// drop a stored transaction's bytes.
import { createServer } from 'node:http';
import { createHash, createPublicKey, verify, constants, randomBytes } from 'node:crypto';
import { dataRoot, signatureData } from '../../src/adapters/drivers/arweave.mjs';

const ID_RE = /^[A-Za-z0-9_-]{43}$/;
const b64u = { enc: (b) => Buffer.from(b).toString('base64url'), dec: (s) => Buffer.from(String(s ?? ''), 'base64url') };
const sha256 = (b) => createHash('sha256').update(b).digest();
export const FAKE_BASE_WINSTON = 34185357n;        // arweave.net /price/0 on 21 Dec 2026
export const FAKE_CHUNK_WINSTON = 2791740305n;     // arweave.net /price/1024 − /price/0 the same day: one 256 KiB chunk

export async function startFakeArweave({ strictPending = false, minReward = true } = {}) {
  const txs = new Map();      // id → { tx (JSON without data), data (Buffer), confirmed: null | { height } }
  const anchors = new Set();
  const requests = [];
  let height = 2_067_000;
  const text = (res, status, body, type = 'text/plain') => { res.writeHead(status, { 'content-type': type }); res.end(body); };
  const priceOf = (bytes) => FAKE_BASE_WINSTON + BigInt(Math.ceil(bytes / (256 * 1024))) * FAKE_CHUNK_WINSTON;

  /** → null when the transaction is good, else a 400 message (the node's own words where known) */
  function checkTx(t) {
    if (!t || typeof t !== 'object') return 'Invalid JSON.';
    if (Number(t.format) !== 2) return 'Transaction verification failed.';
    for (const f of ['id', 'owner', 'signature', 'reward', 'data_size', 'data_root', 'last_tx', 'target', 'quantity']) if (typeof t[f] !== 'string') return 'Transaction verification failed.';
    if (!ID_RE.test(t.id)) return 'Transaction verification failed.';
    const owner = b64u.dec(t.owner);
    if (owner.length !== 512) return 'Transaction verification failed.';
    if (t.last_tx !== '' && !anchors.has(t.last_tx)) return 'Invalid anchor (last_tx).';
    if (!Array.isArray(t.tags) || t.tags.some((g) => !g || typeof g.name !== 'string' || typeof g.value !== 'string')) return 'Transaction verification failed.';
    const data = b64u.dec(t.data ?? '');
    if (!/^\d+$/.test(t.data_size) || Number(t.data_size) !== data.length) return 'Transaction verification failed.';
    if (data.length > 12 * 1024 * 1024) return 'Transaction data too large (use chunk upload).';
    if (b64u.enc(dataRoot(data)) !== t.data_root) return 'Transaction verification failed.';
    if (!/^\d+$/.test(t.reward) || (minReward && BigInt(t.reward) < priceOf(data.length))) return 'Transaction verification failed.';
    const sig = b64u.dec(t.signature);
    if (b64u.enc(sha256(sig)) !== t.id) return 'Transaction verification failed.';
    let key;
    try { key = createPublicKey({ key: { kty: 'RSA', n: t.owner, e: 'AQAB' }, format: 'jwk' }); } catch { return 'Transaction verification failed.'; }
    let good = false;
    try { good = verify('sha256', signatureData(t), { key, padding: constants.RSA_PKCS1_PSS_PADDING, saltLength: constants.RSA_PSS_SALTLEN_AUTO }, sig); } catch { good = false; }
    return good ? null : 'Transaction verification failed.';
  }

  const server = createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    requests.push({ method: req.method, path: url.pathname, headers: { ...req.headers } });
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const body = Buffer.concat(chunks);
      const path = url.pathname;
      let m;
      if (req.method === 'GET' && (m = /^\/price\/(\d+)(?:\/([A-Za-z0-9_-]{43}))?$/.exec(path))) return text(res, 200, priceOf(Number(m[1])).toString());
      if (req.method === 'GET' && path === '/tx_anchor') { const a = b64u.enc(randomBytes(48)); anchors.add(a); return text(res, 200, a); }
      if (req.method === 'POST' && path === '/tx') {
        let t;
        try { t = JSON.parse(body.toString('utf8')); } catch { return text(res, 400, 'Invalid JSON.'); }
        const why = checkTx(t);
        if (why) return text(res, 400, why);
        if (txs.has(t.id)) return text(res, 208, 'Transaction already processed.');
        const { data, ...rest } = t;
        txs.set(t.id, { tx: { ...rest, data: '', data_tree: [] }, data: b64u.dec(data ?? ''), confirmed: null });
        return text(res, 200, 'OK');
      }
      if (req.method === 'GET' && (m = /^\/tx\/([A-Za-z0-9_-]{43})\/status$/.exec(path))) {
        const e = txs.get(m[1]);
        if (!e) return text(res, 404, 'Not Found.');
        if (!e.confirmed) return text(res, 202, 'Pending');
        return text(res, 200, JSON.stringify({ block_height: e.confirmed.height, block_indep_hash: e.confirmed.hash, number_of_confirmations: height - e.confirmed.height + 1 }), 'application/json');
      }
      if (req.method === 'GET' && (m = /^\/tx\/([A-Za-z0-9_-]{43})\/data$/.exec(path))) {
        const e = txs.get(m[1]);
        if (!e) return text(res, 404, 'Not Found.');
        return text(res, 200, b64u.enc(e.data));
      }
      if (req.method === 'GET' && (m = /^\/tx\/([A-Za-z0-9_-]{43})$/.exec(path))) {
        const e = txs.get(m[1]);
        if (!e) return text(res, 404, 'Not Found.');
        return text(res, 200, JSON.stringify(e.tx), 'application/json');
      }
      if (req.method === 'GET' && (m = /^\/([A-Za-z0-9_-]{43})$/.exec(path))) {
        const e = txs.get(m[1]);
        if (!e) return text(res, 404, 'Not Found.');
        if (strictPending && !e.confirmed) return text(res, 202, 'Pending');
        res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-length': e.data.length });
        return res.end(e.data);
      }
      return text(res, 404, 'Not Found.');
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address();
  return {
    url: `http://127.0.0.1:${port}`,
    requests,
    txs,
    priceOf: (bytes) => priceOf(bytes).toString(),
    /** mine it: the status turns 200 with a block height; `mine(n)` advances the chain so confirmations grow */
    confirm(id) { const e = txs.get(id); if (!e) throw new Error('no such tx'); height += 1; e.confirmed = { height, hash: b64u.enc(randomBytes(48)) }; return height; },
    confirmAll() { for (const id of txs.keys()) if (!txs.get(id).confirmed) this.confirm(id); },
    mine(n = 1) { height += n; return height; },
    flip(id) { const e = txs.get(id); const b = Buffer.from(e.data); b[b.length >> 1] ^= 1; e.data = b; },
    forget(id) { txs.delete(id); },
    close: () => new Promise((r) => server.close(r)),
  };
}
