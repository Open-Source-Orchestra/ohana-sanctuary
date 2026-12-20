// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// The ONE place a cloud driver touches the network (lane `cloud-storage`, 20 Dec 2026). Every provider driver under src/adapters/drivers/ builds its request and hands it here;
// the reserve lint (test/lint.test.mjs) lets exactly this file use `fetch` among the drivers, so a reviewer reads one function to know what leaves the process.
// Rules, each with a test (test/object-storage.test.mjs): https only, except http to a loopback host (the fakes) · `redirect: 'manual'` — a 3xx is an answer, never followed (a redirect
// could carry an Authorization header to another host) · the body a refusal quotes is cut to PROBLEM_MAX characters and never includes the request's own headers (tokens stay in the caller)
// · every request carries an AbortSignal.timeout (DEFAULT_TIMEOUT_MS unless the driver was handed another number — never from the environment) and the wait is raced against it, so a
// provider that never answers is a `timeout`, not a hung rest or wake (PAʻA CLOUD-4) · a byte download is capped: a `content-length` above the cap is refused BEFORE the body is read
// (`too_large`), and a body without a length is read as a stream that stops at cap + 1 — a hostile gateway cannot push gigabytes into memory.
import { ReserveError } from '../../util.mjs';

export const PROBLEM_MAX = 400;
export const DEFAULT_TIMEOUT_MS = 30_000; // one request, including the body; a driver option, never an environment variable
const LOOPBACK = new Set(['127.0.0.1', '[::1]', 'localhost']);
const errName = (e) => String((e && (e.code || e.name)) || 'Error').replace(/[^A-Za-z0-9_]/g, '').slice(0, 40) || 'Error';
const isAbort = (e) => e && (e.name === 'TimeoutError' || e.name === 'AbortError');

/** Validate a provider endpoint: an origin only (no path, query, hash or userinfo), https — or http to a loopback host. → the origin string. */
export function checkOrigin(url, what = 'endpoint') {
  let u;
  try { u = new URL(String(url)); } catch { throw new ReserveError('bad_adapter', `${what}: not a URL`); }
  if (!(u.protocol === 'https:' || (u.protocol === 'http:' && LOOPBACK.has(u.hostname)))) throw new ReserveError('bad_adapter', `${what}: must be https:// (http:// only to a loopback host)`);
  if (u.pathname !== '/' || u.search || u.hash || u.username || u.password) throw new ReserveError('bad_adapter', `${what}: give the origin only (no path, query, hash or user info)`);
  return u.origin;
}

/** A driver's timeout option: a positive integer of milliseconds (≤ 1 hour). Throws bad_adapter. */
export function checkTimeout(ms, what = 'cloud driver') {
  if (!(Number.isSafeInteger(ms) && ms > 0 && ms <= 3_600_000)) throw new ReserveError('bad_adapter', `${what}: timeoutMs must be a positive integer of milliseconds (≤ 3600000)`);
  return ms;
}

/** True when `url` has the same origin as the configured one — every request a driver makes must pass this (tested); a URL from data never does. */
export const sameOrigin = (url, origin) => { try { return new URL(url).origin === origin; } catch { return false; } };

/** the response's content-length as a safe integer, or null when absent or unreadable */
export function contentLength(res) {
  const raw = res && res.headers && typeof res.headers.get === 'function' ? res.headers.get('content-length') : null;
  if (raw === null || raw === undefined || String(raw).trim() === '') return null;
  const n = Number(String(raw).trim());
  return Number.isSafeInteger(n) && n >= 0 ? n : null;
}

const tooLarge = (maxBytes) => new ReserveError('too_large', `cloud driver: the answer is larger than this driver may hold (${maxBytes} bytes) — refused`);

/**
 * Perform one request. `fetchImpl` is the standard fetch (or a test double); `origin` is the configured endpoint the URL must belong to.
 *   timeoutMs  the whole wait for the headers (and, through the same signal, the body) — DEFAULT_TIMEOUT_MS unless the driver was configured otherwise
 *   maxBytes   when given, a `content-length` above it is refused as `too_large` before any byte of the body is read (readBody() caps a lengthless body)
 * Throws bad_adapter when the URL strays; no answer in time → `timeout`; other network failures → `network` (one reason, no stack from the provider).
 */
export async function request(fetchImpl, origin, url, { method = 'GET', headers = {}, body, timeoutMs = DEFAULT_TIMEOUT_MS, maxBytes } = {}) {
  if (typeof fetchImpl !== 'function') throw new ReserveError('bad_adapter', 'cloud driver needs fetch');
  if (!sameOrigin(url, origin)) throw new ReserveError('bad_adapter', 'cloud driver: a request left the configured endpoint — refused');
  checkTimeout(timeoutMs);
  const signal = AbortSignal.timeout(timeoutMs);
  // raced, not only passed: a fetch double (or a transport) that ignores the signal still cannot hang the caller
  const abort = new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }));
  let res;
  try {
    res = await Promise.race([fetchImpl(url, { method, headers, body, redirect: 'manual', signal }), abort]);
  } catch (e) {
    if (isAbort(e) || signal.aborted) throw new ReserveError('timeout', `cloud driver: no answer within ${timeoutMs} ms`);
    throw new ReserveError('network', `cloud driver: the request failed before an answer (${errName(e)})`);
  }
  if (maxBytes !== undefined) {
    if (!(Number.isSafeInteger(maxBytes) && maxBytes >= 0)) throw new ReserveError('bad_adapter', 'cloud driver: maxBytes must be a non-negative integer');
    const len = contentLength(res);
    if (len !== null && len > maxBytes) throw tooLarge(maxBytes); // refused on the header alone — the body is never read
  }
  return res;
}

/**
 * Read a response body as bytes, capped: a `content-length` above `maxBytes` is refused before reading; without a length the stream is read chunk by chunk and stops at
 * maxBytes + 1 (`too_large`). A read cut by the request's timeout is `timeout`; any other failure `network`. → a Buffer (a fresh copy, nothing shared with the stream).
 */
export async function readBody(res, maxBytes) {
  if (!(Number.isSafeInteger(maxBytes) && maxBytes >= 0)) throw new ReserveError('bad_adapter', 'cloud driver: readBody needs a non-negative integer cap');
  const len = contentLength(res);
  if (len !== null && len > maxBytes) throw tooLarge(maxBytes);
  const chunks = []; let total = 0;
  try {
    if (!res.body || typeof res.body.getReader !== 'function') {
      const all = Buffer.from(await res.arrayBuffer());
      if (all.length > maxBytes) throw tooLarge(maxBytes);
      return all;
    }
    const reader = res.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) { await reader.cancel().catch(() => {}); throw tooLarge(maxBytes); }
      chunks.push(Buffer.from(value.buffer, value.byteOffset, value.byteLength));
    }
  } catch (e) {
    if (e instanceof ReserveError) throw e;
    if (isAbort(e)) throw new ReserveError('timeout', 'cloud driver: the body did not arrive in time');
    throw new ReserveError('network', `cloud driver: the body could not be read (${errName(e)})`);
  }
  return Buffer.concat(chunks, total);
}

/** The first PROBLEM_MAX characters of a response body, for a refusal message; never throws. */
export async function problem(res) {
  let t = '';
  try { t = (await res.text()).slice(0, PROBLEM_MAX); } catch { /* body unreadable */ }
  return t.replace(/[\u0000-\u001f\u007f]/g, ' ');
}

/** Parse a JSON body, or null. */
export async function json(res) {
  try { return await res.json(); } catch { return null; }
}
