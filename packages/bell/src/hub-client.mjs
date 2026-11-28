// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// The agent side of the hub protocol (spec/bell-0.1.md §1) over plain HTTP. A custom User-Agent is MANDATORY (Cloudflare WAFs 403 the
// defaults). The key lives in a closure: it is not a property, not in any error, not in any log. Redirects are refused (a Bearer key must
// never follow a redirect to another host). Errors carry a stable code + HTTP status — never the URL, the body or the key.
import { BellError, isSafeHubUrl } from './util.mjs';

export function createHubClient({ url, key, userAgent, fetchImpl = globalThis.fetch, timeoutMs = 15000 }) {
  if (!isSafeHubUrl(url)) throw new BellError('E_HUB_URL', 'a hub URL must be https, or http on a literal loopback address');
  if (!userAgent || /[^\x20-\x7e]/.test(userAgent)) throw new BellError('E_CONFIG', 'user_agent must be printable ASCII');
  const base = new URL(url);

  async function call(method, path, { query, body, wait = 0, signal } = {}) {
    const u = new URL(path, base);
    for (const [k, v] of Object.entries(query || {})) u.searchParams.set(k, String(v));
    const ac = new AbortController();
    const onAbort = () => ac.abort(signal.reason);
    if (signal) { if (signal.aborted) throw new BellError('E_ABORTED', 'aborted'); signal.addEventListener('abort', onAbort, { once: true }); }
    const timer = setTimeout(() => ac.abort(new Error('timeout')), timeoutMs + wait * 1000);
    let res;
    try {
      res = await fetchImpl(u, {
        method,
        redirect: 'error',
        signal: ac.signal,
        headers: { authorization: 'Bearer ' + key, 'user-agent': userAgent, accept: 'application/json', ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
    } catch (e) {
      throw new BellError(signal?.aborted ? 'E_ABORTED' : 'E_HUB_NET', signal?.aborted ? 'aborted' : 'the hub could not be reached');
    } finally { clearTimeout(timer); signal?.removeEventListener('abort', onAbort); }
    let json = null;
    try { json = await res.json(); } catch { /* not JSON */ }
    // HUB-5: 409 {held:true} = ANOTHER bell holds this hub's queue (the hub-side lease). Not an outage: the caller stands by and comes back (retry_after_s).
    if (res.status === 409 && json?.held === true) throw new BellError('E_BELL_LOCKED', "another bell holds this hub's queue", { status: 409, retry_after_s: Number.isFinite(json.retry_after_s) ? Math.min(3600, Math.max(1, json.retry_after_s)) : 5 });
    if (!res.ok) throw new BellError('E_HUB_HTTP', `the hub answered HTTP ${res.status}`, { status: res.status, blocked: json?.blocked === true });
    if (!json || typeof json !== 'object' || Array.isArray(json)) throw new BellError('E_HUB_BODY', 'the hub answered with something that is not a JSON object');
    return json;
  }

  return {
    /** GET /agent/updates → { messages, seq, now, stale?, cursor? }. `consumer` names this bell to the hub's one-consumer lease (HUB-5); 409 ⇒ E_BELL_LOCKED. */
    updates: ({ after, wait, consumer, signal }) => call('GET', '/agent/updates', { query: { after, wait, ...(consumer ? { consumer } : {}) }, wait, signal }),
    /** POST /agent/release — give the queue back (a bell that stops cleanly) */
    release: (consumer, signal) => call('POST', '/agent/release', { body: { consumer }, signal }),
    /** POST /agent/reply — idempotent per (session, reply_to, state) on the hub */
    reply: (body, signal) => call('POST', '/agent/reply', { body, signal }),
    typing: (session, ttl, signal) => call('POST', '/agent/typing', { body: { session, ttl }, signal }),
    beacon: (agents, signal) => call('POST', '/agent/beacon', { body: { agents }, signal }),
  };
}
