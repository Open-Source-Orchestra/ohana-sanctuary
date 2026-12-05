// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// A loopback mirror node for the MAINNET-day tests: a REAL http server on 127.0.0.1 that speaks the shapes of GET /api/v1/network/exchangerate and
// GET /api/v1/accounts/{idOrAliasOrEvmAddress} as measured on the mainnet mirror on 5 Dec 2026 (a hollow account answers `key: null`; an unknown EVM address answers
// 404 with {"_status":{"messages":[{"message":"Not found"}]}}). It FAILS CLOSED like the real one: an unknown path is 404, a non-GET is 405, and it can be told to answer
// like a captive portal (404 in HTML) or with garbage. Nothing inside the code under test is mocked. Every request is recorded.
import { createServer } from 'node:http';

export const RATE = Object.freeze({ current_rate: { cent_equivalent: 135832, expiration_time: 1796497200, hbar_equivalent: 30000 }, next_rate: { cent_equivalent: 139203, expiration_time: 1796500800, hbar_equivalent: 30000 }, timestamp: '1796493659.198129104' });

/** An account body in the mirror's shape. `key` = null (hollow) | { _type, key }. */
export const accountBody = ({ account, evm, key = null, balance = 0, deleted = false, memo = '' }) => ({
  account, alias: null, auto_renew_period: 7776000, balance: { balance, timestamp: '1796494531.531240104', tokens: [] }, created_timestamp: '1796494367.032367103', decline_reward: false,
  deleted, ethereum_nonce: 0, evm_address: evm, expiry_timestamp: '1804270367.032367103', key, max_automatic_token_associations: -1, memo, pending_reward: 0, receiver_sig_required: false,
  staked_account_id: null, staked_node_id: null, stake_period_start: null, transactions: [], links: { next: null },
});

/** Start the fake. `accounts` = array of account bodies (found by id or by evm_address); `mode` = 'ok' | 'portal404' | 'garbage-rate' | 'liar' (answers another address). */
export async function startAccountsMirror(accounts = [], { mode = 'ok', rate = RATE } = {}) {
  const requests = [];
  const server = createServer((req, res) => {
    requests.push(`${req.method} ${req.url}`);
    const json = (code, body) => { const t = JSON.stringify(body); res.writeHead(code, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(t) }); res.end(t); };
    const notFound = () => json(404, { _status: { messages: [{ message: 'Not found' }] } });
    if (req.method !== 'GET') { json(405, { _status: { messages: [{ message: 'Method not allowed' }] } }); return; }
    if (/^\/api\/v1\/network\/exchangerate(?:\?|$)/.test(req.url)) {
      if (mode === 'garbage-rate') { json(200, { current_rate: { cent_equivalent: 'lots' }, timestamp: 'now' }); return; }
      json(200, rate); return;
    }
    const m = /^\/api\/v1\/accounts\/([^/?]+)(?:\?transactions=false)?$/.exec(req.url);
    if (!m) { notFound(); return; }
    if (mode === 'portal404') { res.writeHead(404, { 'Content-Type': 'text/html' }); res.end('<html>sign in to the cafe wifi</html>'); return; }
    const q = decodeURIComponent(m[1]).toLowerCase();
    const a = accounts.find((x) => x.account === q || (x.evm_address && x.evm_address.toLowerCase() === q));
    if (!a) { notFound(); return; }
    json(200, mode === 'liar' ? { ...a, evm_address: `0x${'9'.repeat(40)}` } : a);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { base: `http://127.0.0.1:${server.address().port}`, requests, close: () => new Promise((r) => server.close(r)) };
}
