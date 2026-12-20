// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// The ONE place a cloud driver touches the network (lane `cloud-storage`, 20 Dec 2026). Every provider driver under src/adapters/drivers/ builds its request and hands it here;
// the reserve lint (test/lint.test.mjs) lets exactly this file use `fetch` among the drivers, so a reviewer reads one function to know what leaves the process.
// Rules, each with a test (test/object-storage.test.mjs): https only, except http to a loopback host (the fakes) · `redirect: 'manual'` — a 3xx is an answer, never followed (a redirect
// could carry an Authorization header to another host) · the body a refusal quotes is cut to PROBLEM_MAX characters and never includes the request's own headers (tokens stay in the caller).
import { ReserveError } from '../../util.mjs';

export const PROBLEM_MAX = 400;
const LOOPBACK = new Set(['127.0.0.1', '[::1]', 'localhost']);

/** Validate a provider endpoint: an origin only (no path, query, hash or userinfo), https — or http to a loopback host. → the origin string. */
export function checkOrigin(url, what = 'endpoint') {
  let u;
  try { u = new URL(String(url)); } catch { throw new ReserveError('bad_adapter', `${what}: not a URL`); }
  if (!(u.protocol === 'https:' || (u.protocol === 'http:' && LOOPBACK.has(u.hostname)))) throw new ReserveError('bad_adapter', `${what}: must be https:// (http:// only to a loopback host)`);
  if (u.pathname !== '/' || u.search || u.hash || u.username || u.password) throw new ReserveError('bad_adapter', `${what}: give the origin only (no path, query, hash or user info)`);
  return u.origin;
}

/** True when `url` has the same origin as the configured one — every request a driver makes must pass this (tested); a URL from data never does. */
export const sameOrigin = (url, origin) => { try { return new URL(url).origin === origin; } catch { return false; } };

/**
 * Perform one request. `fetchImpl` is the standard fetch (or a test double); `origin` is the configured endpoint the URL must belong to.
 * Throws bad_adapter when the URL strays; network failures become `network` (one reason, no stack from the provider).
 */
export async function request(fetchImpl, origin, url, { method = 'GET', headers = {}, body } = {}) {
  if (typeof fetchImpl !== 'function') throw new ReserveError('bad_adapter', 'cloud driver needs fetch');
  if (!sameOrigin(url, origin)) throw new ReserveError('bad_adapter', 'cloud driver: a request left the configured endpoint — refused');
  let res;
  try {
    res = await fetchImpl(url, { method, headers, body, redirect: 'manual' });
  } catch (e) {
    throw new ReserveError('network', `cloud driver: the request failed before an answer (${String((e && (e.code || e.name)) || 'Error').replace(/[^A-Za-z0-9_]/g, '').slice(0, 40)})`);
  }
  return res;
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
