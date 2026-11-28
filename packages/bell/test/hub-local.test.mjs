// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// hub-local: the shared hub conformance suite + the properties only a LOOPBACK hub has (bind guard, Host guard, port policy, persistence).
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import { mkdtempSync, rmSync, statSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { createHubLocal, PORT_RANGE } from '../src/hub-local.mjs';
import { randomHex } from '../src/util.mjs';
import { defineHubConformance, ORIGIN } from './hub-conformance.mjs';
import { createStubFacilitator } from './stub-facilitator.mjs';

const TMP = '/workspace/tmp';
const tmpdir = () => mkdtempSync(join(existsSync(TMP) ? TMP : '/tmp', 'bell-hub-local-'));

// ── the shared conformance suite, against hub-local ──
defineHubConformance({
  name: 'hub-local',
  async start(k = {}) {
    const dir = tmpdir();
    const key = randomHex(32);
    const stub = k.ask ? (k.ask.facilitator === undefined ? createStubFacilitator() : k.ask.facilitator || null) : null;
    const make = () => createHubLocal({
      port: 0, agentKey: key, allowedOrigins: [ORIGIN], persistFile: join(dir, 'hub.json'),
      waitCapS: k.waitCapS ?? 25, agentWaitCapS: k.waitCapS ?? 45, sleepAfterS: k.sleepAfterS ?? 300, beaconMaxAgeS: k.beaconMaxAgeS ?? 90,
      maxMessages: k.maxMessages ?? 600, ratePerMin: k.ratePerMin ?? 15, legacyRole: k.legacyRole,
      // the conformance suite drives "other visitors" through cf-connecting-ip on BOTH hubs: hub-local trusts that header only because the test says so
      trustProxyHeader: 'cf-connecting-ip',
      ...(k.rateGlobalPerMin ? { rateGlobalPerMin: k.rateGlobalPerMin } : {}), ...(k.ratePerIpPer10Min ? { ratePerIpPer10Min: k.ratePerIpPer10Min } : {}),
      ...(k.consumerLeaseS ? { consumerLeaseS: k.consumerLeaseS } : {}), ...(k.guardCanaries ? { guardCanaries: k.guardCanaries } : {}),
      ask: k.ask ? { accepts: k.ask.accepts, facilitator: stub, perHour: k.ask.perHour, settle: k.ask.settle === true, maxVerifyPerMin: k.ask.maxVerifyPerMin, maxVerifyPerIpPerMin: k.ask.maxVerifyPerIpPerMin } : null,
    });
    let hub = await make();
    const fx = {
      get url() { return hub.url; },
      key,
      async stop() { await hub.close(); rmSync(dir, { recursive: true, force: true }); },
      async restart() { await hub.close(); hub = await make(); },
    };
    return fx;
  },
});

const rawGet = (port, path, headers) => new Promise((resolve, reject) => {
  const r = http.request({ host: '127.0.0.1', port, path, method: 'GET', headers }, (res) => { let t = ''; res.on('data', (c) => (t += c)); res.on('end', () => resolve({ status: res.statusCode, text: t })); });
  r.on('error', reject);
  r.end();
});

describe('hub-local · who is asking (PAʻA HUB-2: the address limit keys on a trusted proxy header ONLY when one is named, else on the socket)', () => {
  const sendAs = (h, session, hdr = {}) => fetch(h.url + '/send', { method: 'POST', headers: { 'content-type': 'application/json', ...hdr }, body: JSON.stringify({ session, text: 'hi' }) }).then((r) => r.status);

  it('L10 without a named header, a forged cf-connecting-ip changes nothing: every request is the socket address and the per-address limit holds', async () => {
    const h = await createHubLocal({ port: 0, ratePerIpPer10Min: 3 });
    try {
      assert.equal(h.config.trustProxyHeader, null);
      const codes = [];
      for (let i = 0; i < 6; i++) codes.push(await sendAs(h, 'spoof-' + i + '-sess', { 'cf-connecting-ip': '198.51.100.' + (i + 1) }));
      assert.deepEqual(codes, [200, 200, 200, 429, 429, 429], 'rotating a forged header does not buy more lines');
    } finally { await h.close(); }
  });

  it('L11 MUTATION CHECK: with trustProxyHeader named, THAT header is the client — so L10 passes for the right reason', async () => {
    const h = await createHubLocal({ port: 0, ratePerIpPer10Min: 3, trustProxyHeader: 'cf-connecting-ip' });
    try {
      const other = [];
      for (let i = 0; i < 6; i++) other.push(await sendAs(h, 'other-' + i + '-sess', { 'cf-connecting-ip': '198.51.100.' + (i + 1) }));
      assert.ok(other.every((c) => c === 200), 'six different clients, six lines: ' + other);
      const same = [];
      for (let i = 0; i < 5; i++) same.push(await sendAs(h, 'same-' + i + '-sess', { 'cf-connecting-ip': '203.0.113.9' }));
      assert.deepEqual(same, [200, 200, 200, 429, 429]);
      const v6 = [];
      for (let i = 0; i < 5; i++) v6.push(await sendAs(h, 'six-' + i + '-sess', { 'cf-connecting-ip': '2001:db8:5:6::' + (i + 1).toString(16) }));
      assert.deepEqual(v6, [200, 200, 200, 429, 429], 'one /64 is one address');
    } finally { await h.close(); }
  });

  it('L12 the per-address limit is OFF on plain loopback (one socket = everyone) and ON once the hub is exposed or told where the client address lives', async () => {
    const plain = await createHubLocal({ port: 0 });
    const exposed = await createHubLocal({ port: 0, host: '127.0.0.1', allowNonLoopback: true });
    const proxied = await createHubLocal({ port: 0, trustProxyHeader: 'x-real-ip' });
    try {
      assert.equal(plain.config.ratePerIpPer10Min, 0);
      assert.equal(exposed.config.ratePerIpPer10Min, 60);
      assert.equal(proxied.config.ratePerIpPer10Min, 60);
      const codes = [];
      for (let i = 0; i < 70; i++) codes.push(await sendAs(plain, 'plain-' + i + '-sess'));
      assert.ok(codes.every((c) => c === 200), 'a dev hub on loopback is not throttled by its own socket');
    } finally { await plain.close(); await exposed.close(); await proxied.close(); }
  });
});

describe('hub-local · the loopback guard (fail closed)', () => {
  it('L01 refuses every non-loopback bind unless the caller says allowNonLoopback — and the error never carries the key', async () => {
    const key = randomHex(32);
    for (const host of ['0.0.0.0', '::', '192.168.1.5', '10.0.0.1', '8.8.8.8', 'localhost', 'example.org', '', '127.0.0.1.evil.test', '128.0.0.1', '127.0.0.256']) {
      await assert.rejects(() => createHubLocal({ host, port: 0, agentKey: key }), (e) => e.code === 'E_NOT_LOOPBACK' && !String(e.message).includes(key), `host ${JSON.stringify(host)}`);
    }
    for (const host of ['127.0.0.1', '127.9.9.9']) {
      const h = await createHubLocal({ host, port: 0 });
      assert.match(h.host, /^127\./);
      assert.equal(h.config.loopbackOnly, true);
      await h.close();
    }
  });

  it('L02 MUTATION CHECK: the explicit flag really is what lifts the guard (it also lifts the Host guard) — so L01 has teeth', async () => {
    const strict = await createHubLocal({ port: 0 });
    const loose = await createHubLocal({ port: 0, host: '127.0.0.1', allowNonLoopback: true });
    try {
      assert.equal(strict.config.loopbackOnly, true);
      assert.equal(loose.config.loopbackOnly, false);
      assert.equal((await rawGet(strict.port, '/health', { host: 'evil.example' })).status, 403);
      assert.equal((await rawGet(loose.port, '/health', { host: 'evil.example' })).status, 200, 'with the flag, the Host guard is off too');
    } finally { await strict.close(); await loose.close(); }
  });

  it('L03 DNS-rebinding guard: a loopback hub refuses a Host that is not loopback (even from a loopback client)', async () => {
    const h = await createHubLocal({ port: 0 });
    try {
      for (const host of ['evil.example', 'evil.example:' + h.port, '127.0.0.1.evil.test:' + h.port, '10.0.0.1:' + h.port]) {
        const r = await rawGet(h.port, '/health', { host });
        assert.equal(r.status, 403, `Host ${JSON.stringify(host)}`);
      }
      // no Host header at all (HTTP/1.0 over a raw socket) is refused as well
      const noHost = await new Promise((resolve, reject) => {
        const sock = net.connect(h.port, '127.0.0.1', () => sock.write('GET /health HTTP/1.0\r\n\r\n'));
        let t = '';
        sock.on('data', (c) => (t += c));
        sock.on('end', () => resolve(t));
        sock.on('error', reject);
      });
      assert.match(noHost, /^HTTP\/1\.[01] 403/);
      for (const host of [`127.0.0.1:${h.port}`, `localhost:${h.port}`]) assert.equal((await rawGet(h.port, '/health', { host })).status, 200, host);
    } finally { await h.close(); }
  });

  it('L04 the port policy: auto = first free port in 18400–18409 (or a clear error), 0 = ephemeral, junk is refused', async () => {
    let h;
    try {
      h = await createHubLocal({ port: 'auto' });
      assert.ok(h.port >= PORT_RANGE[0] && h.port <= PORT_RANGE[1], 'port ' + h.port);
    } catch (e) {
      assert.equal(e.code, 'E_NO_FREE_PORT', 'if the range is busy the failure is explicit');
    } finally { await h?.close(); }
    assert.deepEqual(PORT_RANGE, [18400, 18409]);
    for (const port of [-1, 70000, 'abc', 1.5]) await assert.rejects(() => createHubLocal({ port }), (e) => e.code === 'E_BAD_OPTION', 'port ' + port);
    const e = await createHubLocal({ port: 0 });
    assert.ok(e.port > 0);
    await e.close();
  });

  it('L05 two hubs on "auto" never fight for a port', async () => {
    const hubs = [];
    try {
      for (let i = 0; i < 2; i++) { try { hubs.push(await createHubLocal({ port: 'auto' })); } catch (e) { assert.equal(e.code, 'E_NO_FREE_PORT'); } }
      assert.equal(new Set(hubs.map((h) => h.port)).size, hubs.length);
    } finally { for (const h of hubs) await h.close(); }
  });

  it('L06 the key: too short is refused; a generated key is long; the hub never prints it', async () => {
    await assert.rejects(() => createHubLocal({ port: 0, agentKey: 'short' }), (e) => e.code === 'E_KEY_TOO_SHORT');
    const lines = [];
    const h = await createHubLocal({ port: 0, logger: (l) => lines.push(JSON.stringify(l)) });
    try {
      assert.ok(h.agentKey.length >= 32);
      await fetch(h.url + '/agent/sessions', { headers: { authorization: 'Bearer wrong' } });
      await fetch(h.url + '/send', { method: 'POST', body: '{"session":' });
      assert.ok(!lines.join('\n').includes(h.agentKey));
    } finally { await h.close(); }
  });

  it('L07 persistence: 0600 file, survives a restart, a damaged file is refused (not silently emptied)', async () => {
    const dir = tmpdir();
    const file = join(dir, 'sub', 'hub.json');
    try {
      let h = await createHubLocal({ port: 0, persistFile: file });
      await fetch(h.url + '/send', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ session: 'persist-1', text: 'remember me' }) });
      assert.equal(statSync(file).mode & 0o777, 0o600);
      await h.close();
      h = await createHubLocal({ port: 0, persistFile: file });
      const p = await (await fetch(h.url + '/poll?session=persist-1&after=0')).json();
      assert.equal(p.messages[0].text, 'remember me');
      await h.close();
      writeFileSync(file, '{ not json');
      await assert.rejects(() => createHubLocal({ port: 0, persistFile: file }), (e) => e.code === 'E_BAD_STATE');
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it('L08 close() releases pending long-polls at once (no hanging shutdown)', async () => {
    const h = await createHubLocal({ port: 0 });
    const lp = fetch(h.url + '/poll?session=closing-1&after=0&wait=25').then((r) => r.json()).catch(() => 'aborted');
    await new Promise((r) => setTimeout(r, 150));
    const t = Date.now();
    await h.close();
    assert.ok(Date.now() - t < 5000, 'closed in ' + (Date.now() - t) + ' ms');
    await lp;
  });

  it('L09 the ask rail is mock-only here: hub-local has no URL option, no fetch, and the default config has no rail at all', async () => {
    const h = await createHubLocal({ port: 0 });
    const real = globalThis.fetch;
    const seen = [];
    globalThis.fetch = (u, ...a) => { const s = String(u?.url ?? u); if (!s.startsWith('http://127.0.0.1:')) seen.push(s); return real(u, ...a); };
    try {
      assert.equal(h.config.askEnabled, false);
      assert.equal((await fetch(h.url + '/ask')).status, 404);
      const r = await fetch(h.url + '/ask', { method: 'POST', headers: { 'content-type': 'application/json', 'payment-signature': 'AAAA' }, body: JSON.stringify({ question: 'hi' }) });
      assert.equal(r.status, 404);
      assert.deepEqual(seen, [], 'nothing left the loopback');
    } finally { globalThis.fetch = real; await h.close(); }
  });
});
