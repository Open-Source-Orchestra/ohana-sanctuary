// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// A fail-closed network guard for a child process:   node --import tests/lib/net-guard.mjs <script> …   with   OHANA_NET_LOG=<file>
// Every attempt to reach a host that is not this machine (a socket connect, a DNS lookup, a fetch) is WRITTEN to OHANA_NET_LOG (one JSON line: { how, host, port? }) and
// REFUSED (the call fails as a network error would). Loopback — 127.0.0.0/8, ::1, localhost — is let through, so the loopback hub, the preview and a mock model keep working.
// It proves "nothing here talks to the outside world" for a command that never should (law L19, L10), and cannot be skipped by the code under test: it patches the
// primitives (net, dns, fetch), not a wrapper the code might not use.
import net from 'node:net';
import dns from 'node:dns';
import { appendFileSync } from 'node:fs';

const LOG = process.env.OHANA_NET_LOG;
const LOOP = (h) => {
  const s = String(h ?? '').toLowerCase().replace(/^\[|\]$/g, '');
  return s === '' || s === 'localhost' || s === '::1' || s === '0.0.0.0' || s === '::' || /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(s) || s === '::ffff:127.0.0.1';
};
const note = (how, host, port) => { try { if (LOG) appendFileSync(LOG, JSON.stringify({ how, host: String(host), ...(port !== undefined ? { port: Number(port) } : {}) }) + '\n'); } catch { /* the log is best effort */ } };
const refusal = (host) => Object.assign(new Error('network refused by the test guard: ' + host), { code: 'ECONNREFUSED' });

const origConnect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (...args) {
  let o = args[0];
  if (Array.isArray(o)) o = o[0];
  if (o && typeof o === 'object' && o.path) return origConnect.apply(this, args);               // a unix socket is not the network
  const host = o && typeof o === 'object' ? o.host : undefined;
  const port = o && typeof o === 'object' ? o.port : typeof o === 'number' ? o : undefined;
  const h = o && typeof o === 'object' ? host : typeof args[1] === 'string' ? args[1] : undefined;
  if (!LOOP(h)) { note('connect', h, port); const e = refusal(h); process.nextTick(() => this.destroy(e)); return this; }
  return origConnect.apply(this, args);
};

const origLookup = dns.lookup;
dns.lookup = function (hostname, ...rest) {
  if (!LOOP(hostname)) {
    note('lookup', hostname);
    const cb = rest.find((x) => typeof x === 'function');
    if (cb) return process.nextTick(cb, refusal(hostname));
  }
  return origLookup.call(dns, hostname, ...rest);
};
const origP = dns.promises.lookup;
dns.promises.lookup = (hostname, ...rest) => { if (!LOOP(hostname)) { note('lookup', hostname); return Promise.reject(refusal(hostname)); } return origP.call(dns.promises, hostname, ...rest); };

const origFetch = globalThis.fetch;
if (origFetch) {
  globalThis.fetch = (input, init) => {
    let u; try { u = new URL(typeof input === 'string' ? input : input && input.url ? input.url : String(input)); } catch { u = null; }
    if (u && (u.protocol === 'http:' || u.protocol === 'https:') && !LOOP(u.hostname)) { note('fetch', u.hostname, u.port || undefined); return Promise.reject(Object.assign(new TypeError('fetch failed'), { cause: refusal(u.hostname) })); }
    return origFetch(input, init);
  };
}
