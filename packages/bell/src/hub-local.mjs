// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
//
// hub-local — the same HTTP semantics as templates/hub-worker/worker.js, in plain Node, on 127.0.0.1, for `ohana dev` and tests.
// Derived in shape from pit-chat-protocol's hub (GPL-3.0-or-later). Built on pit-chat-protocol by Open Source Orchestra:
// Shaka Lei Kaumaka & the AI ʻohana (https://opensourceorchestra.org)
//
// FAILS CLOSED: it binds a literal loopback address only (127.0.0.0/8 or ::1). Anything else throws E_NOT_LOOPBACK unless the caller
// passes allowNonLoopback:true (the CLI flag --allow-nonloopback). A loopback hub also refuses requests whose Host header is not
// loopback (DNS-rebinding guard) and every browser Origin that is not in allowedOrigins. In-memory, with optional JSON persistence
// (atomic write, mode 0600). Mock payments only: the ask rail takes an INJECTED facilitator; this file has no URL and no outbound fetch.
import http from 'node:http';
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { BellError, FACE_RE, SESSION_RE, SLUG_RE, Waiters, clean, createGuard, ipPrefixKey, isLoopbackHost, makeRoom, randomHex, safeEqual } from './util.mjs';
import { createAskRail } from './ask-rail.mjs';

export const SPEC = 'ohana-bell/0.1';
export const PORT_RANGE = Object.freeze([18400, 18409]);
const MAX_BODY = 16384;
const BEACON_STATES = ['awake', 'waking', 'resting', 'paused'];
// reply `state` → the legacy flag widgets already understand (a note, never a model answer)
const NOTE_FLAG = { waking: 'holdNote', working: 'holdNote', resting: 'sleepNote', paused: 'sleepNote', refused: 'throttleNote' };
const DEFAULT_SLEEP_NOTE = "💤 Nobody is watching this door's bell right now — your message is saved and will be answered when the bell is back.";

class HttpError extends Error {
  constructor(status, body, headers) { super(body.error || 'error'); this.status = status; this.body = body; this.headers = headers || {}; }
}
const num = (v, d, lo, hi) => { if (v === undefined || v === null || v === '') return d; const n = Number(v); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; };

function parseOrigins(raw) {
  const out = { any: false, set: new Set() };
  const list = Array.isArray(raw) ? raw : String(raw || '').split(/[\s,]+/);
  for (const p of list.map(String).filter(Boolean)) {
    if (p === '*') { out.any = true; continue; }
    try {
      const u = new URL(p);
      if ((u.protocol === 'https:' || u.protocol === 'http:') && (u.pathname === '/' || u.pathname === '') && !u.search && !u.hash) out.set.add(u.origin);
    } catch { /* an entry that is not an origin allows nothing */ }
  }
  return out;
}

function normalize(opts) {
  const host = opts.host ?? '127.0.0.1';
  if (!isLoopbackHost(host) && opts.allowNonLoopback !== true) {
    throw new BellError('E_NOT_LOOPBACK', 'hub-local binds a literal loopback address only (127.x.x.x or ::1); pass allowNonLoopback:true (--allow-nonloopback) if you really mean to expose it');
  }
  const key = opts.agentKey ?? randomHex(32);
  if (typeof key !== 'string' || key.length < 16) throw new BellError('E_KEY_TOO_SHORT', 'agentKey must be a string of at least 16 characters');
  const o = {
    host,
    port: opts.port ?? 'auto',
    allowNonLoopback: opts.allowNonLoopback === true,
    agentKey: key,
    origins: parseOrigins(opts.allowedOrigins),
    agentName: clean(opts.agentName || '', 60) || 'Agent',
    agentEmoji: clean(opts.agentEmoji || '', 12),
    legacyRole: /^[A-Za-z0-9_-]{1,24}$/.test(String(opts.legacyRole || '')) && !['visitor', 'system'].includes(opts.legacyRole) ? String(opts.legacyRole) : null,
    service: clean(opts.service || '', 40) || 'ohana-hub-local',
    ratePerMin: num(opts.ratePerMin, 15, 1, 600),
    rateGlobalPerMin: num(opts.rateGlobalPerMin, 240, 1, 6000),
    // per address-prefix limit (an IPv6 /64 is one address). OFF on plain loopback — every client there is the same socket address, so a per-address
    // limit would be a per-hub limit; ON (60 per 10 min) as soon as the hub is exposed (allowNonLoopback) or told which header carries the client address.
    ratePerIpPer10Min: opts.ratePerIpPer10Min === undefined ? ((opts.allowNonLoopback === true || /^[A-Za-z0-9-]{1,40}$/.test(String(opts.trustProxyHeader || ''))) ? 60 : 0) : num(opts.ratePerIpPer10Min, 0, 0, 100000),
    sleepAfterS: num(opts.sleepAfterS, 300, 0.05, 86400),
    sleepNote: clean(opts.sleepNote || '', 400) || DEFAULT_SLEEP_NOTE,
    beaconMaxAgeS: num(opts.beaconMaxAgeS, 90, 0.05, 3600),
    maxMessages: num(opts.maxMessages, 600, 12, 5000),
    waitCapS: num(opts.waitCapS, 25, 0, 25),
    agentWaitCapS: num(opts.agentWaitCapS, 45, 0, 45),
    consumerLeaseS: num(opts.consumerLeaseS, 60, 1, 3600), // how long the queue stays leased to a bell that went quiet (HUB-5)
    // the header YOUR reverse proxy sets to the client's address (e.g. cf-connecting-ip). Trusted ONLY when named here; otherwise clients are told apart by
    // their socket address (on plain loopback that is everyone — which is why the per-address line limit stays off there unless asked for).
    trustProxyHeader: /^[A-Za-z0-9-]{1,40}$/.test(String(opts.trustProxyHeader || '')) ? String(opts.trustProxyHeader).toLowerCase() : null,
    // strings that must never leave through a reply, besides the hub key (each ≥ 8 characters; checked in every disguise — see createGuard)
    guardCanaries: Array.isArray(opts.guardCanaries) ? opts.guardCanaries.filter((x) => typeof x === 'string').slice(0, 16) : [],
    persistFile: opts.persistFile || null,
    clock: typeof opts.clock === 'function' ? opts.clock : () => Date.now(),
    logger: typeof opts.logger === 'function' ? opts.logger : null,
  };
  if (!(o.port === 'auto' || (Number.isInteger(o.port) && o.port >= 0 && o.port <= 65535))) throw new BellError('E_BAD_OPTION', 'port must be "auto", 0 or an integer 1–65535');
  const ask = opts.ask || null;
  o.askRail = ask ? (ask.rail || createAskRail({ accepts: ask.accepts, facilitator: ask.facilitator || null, perHour: ask.perHour, settle: ask.settle === true, description: ask.description, now: o.clock, maxVerifyPerMin: ask.maxVerifyPerMin, maxVerifyPerIpPerMin: ask.maxVerifyPerIpPerMin })) : null;
  o.askHasFacilitator = !!(ask && (ask.rail || ask.facilitator));
  return o;
}

async function listen(server, host, port) {
  const tryPort = (p) => new Promise((resolve, reject) => {
    const onErr = (e) => { server.off('listening', onOk); reject(e); };
    const onOk = () => { server.off('error', onErr); resolve(); };
    server.once('error', onErr);
    server.once('listening', onOk);
    server.listen(p, host);
  });
  if (port === 'auto') {
    for (let p = PORT_RANGE[0]; p <= PORT_RANGE[1]; p++) {
      try { await tryPort(p); return; } catch (e) { if (e.code !== 'EADDRINUSE') throw e; }
    }
    throw new BellError('E_NO_FREE_PORT', `no free port in ${PORT_RANGE[0]}–${PORT_RANGE[1]}`);
  }
  await tryPort(port);
}

/**
 * Start a local hub. Returns { url, host, port, agentKey, config, stats, snapshot(), testHooks, close() }.
 * The agent key is only ever returned to the in-process caller; this module never logs or prints it.
 */
export async function createHubLocal(opts = {}) {
  const o = normalize(opts);
  const now = () => o.clock();
  const waiters = new Waiters();
  const S = { seq: 0, msgs: [], beacon: null, lastAgentSeen: 0, consumer: null }; // consumer: { id, until } — the bell that holds the queue (memory only)
  const CONSUMER_RE = /^[A-Za-z0-9_-]{8,64}$/;
  const ASK_SESSION_RE = /^ask-[0-9a-f]{24}$/;
  const typing = new Map();
  const guard = createGuard([o.agentKey, ...o.guardCanaries]);
  const ipHits = new Map(); // address prefix → accepted free-lane lines (last 10 min)
  let recent = []; // {t, k}: lines accepted in the last minute, by address prefix — what "fair share" is computed from
  const IP_TABLE_MAX = 5000;
  const stats = { requests: 0, agentPollsInFlight: 0, agentPollsMaxInFlight: 0 };
  let boundPort = 0;
  let closed = false;

  // ── persistence (optional): one JSON file, atomic, 0600 ──
  const persist = () => {
    if (!o.persistFile) return;
    const body = JSON.stringify({ spec: SPEC, seq: S.seq, msgs: S.msgs, beacon: S.beacon, lastAgentSeen: S.lastAgentSeen, receipts: o.askRail ? o.askRail.snapshot() : [] });
    mkdirSync(dirname(o.persistFile), { recursive: true, mode: 0o700 });
    const tmp = o.persistFile + '.tmp';
    writeFileSync(tmp, body, { mode: 0o600 });
    chmodSync(tmp, 0o600);
    renameSync(tmp, o.persistFile);
  };
  if (o.persistFile && existsSync(o.persistFile)) {
    let j;
    try { j = JSON.parse(readFileSync(o.persistFile, 'utf8')); } catch { throw new BellError('E_BAD_STATE', 'the hub-local persistence file is not valid JSON'); }
    if (j && j.spec === SPEC && Array.isArray(j.msgs)) {
      S.seq = Number(j.seq) || 0; S.msgs = j.msgs; S.beacon = j.beacon || null; S.lastAgentSeen = Number(j.lastAgentSeen) || 0;
      if (o.askRail) o.askRail.restore(j.receipts);
    }
  }

  // ── pure helpers (mirror templates/hub-worker/worker.js) ──
  const sessionMsgs = (session, after) => S.msgs.filter((m) => m.session === session && m.seq > after);
  const sessionMax = (session) => { let mx = 0; for (const m of S.msgs) if (m.session === session && m.seq > mx) mx = m.seq; return mx; };
  const pendingSince = (session) => {
    let lastV = 0, answered = true;
    for (const m of S.msgs) {
      if (m.session !== session) continue;
      if (m.role === 'visitor') { lastV = m.ts || 0; answered = false; }
      else if (m.role !== 'system' && !m.holdNote && !m.sleepNote && !m.throttleNote) answered = true;
    }
    return answered ? 0 : lastV;
  };
  const pub = (m) => {
    const x = { seq: m.seq, session: m.session, role: m.role, name: m.name, text: m.text, ts: m.ts };
    for (const k of ['agent_slug', 'state', 'reply_to', 'machine', 'holdNote', 'sleepNote', 'throttleNote', 'paid']) if (m[k] !== undefined) x[k] = m[k];
    return x;
  };
  // what the ask rail does right now, said plainly (L6): off · no-facilitator · verify-only (delivers nothing) · settling
  const askMode = () => {
    const r = o.askRail;
    if (!r || !r.enabled) return 'off';
    if (r.settleEnabled) return 'settling';
    return o.askHasFacilitator ? 'verify-only' : 'no-facilitator';
  };
  const agentRole = () => o.legacyRole || 'agent';
  const agentLabel = () => o.agentName + (o.agentEmoji ? ' ' + o.agentEmoji : '');
  const touchAgent = () => { S.lastAgentSeen = now(); };
  const store = (m) => {
    S.msgs.push(m);
    if (S.msgs.length > o.maxMessages) S.msgs.splice(0, S.msgs.length - Math.floor((o.maxMessages * 5) / 6));
    persist();
  };
  const session = (v) => {
    if (typeof v !== 'string' || !SESSION_RE.test(v)) throw new HttpError(400, { error: 'a valid session id is required (1–64 of A-Z a-z 0-9 _ . : -)' });
    return v;
  };
  /**
   * The free lane's limits (PAʻA HUB-2: a session is not an identity, and an address is not either — an IPv6 /64 is ONE address):
   *   per session per minute · per address prefix per 10 min · hub-wide per minute with a FAIR SHARE: once the hub-wide cap is reached, a session that
   *   already has history keeps talking, a prefix holding less than its fair share can still start one, the noisiest prefix is the one refused.
   * `paid` lines (a payment settled; the rail has its own caps) answer to the per-session limit only; `dry` checks without recording anything.
   */
  const rateCheck = (sess, t, { ipk = '', paid = false, dry = false } = {}) => {
    let n = 0, g = 0;
    for (let i = S.msgs.length - 1; i >= 0; i--) {
      const m = S.msgs[i];
      if (t - m.ts >= 60000) break;
      if (m.role !== 'visitor') continue;
      g++;
      if (m.session === sess) n++;
    }
    const refuse = () => new HttpError(429, { error: 'slow down a little 🌺 — try again in a minute', throttled: true }, { 'retry-after': '30' });
    if (n >= o.ratePerMin) throw refuse();
    const k = ipk || 'unknown';
    if (!paid) {
      let hits = null;
      if (ipk && o.ratePerIpPer10Min > 0) {
        hits = (ipHits.get(ipk) || []).filter((x) => t - x < 600000);
        if (hits.length >= o.ratePerIpPer10Min) { ipHits.set(ipk, hits); throw refuse(); }
      }
      if (g >= o.rateGlobalPerMin && sessionMax(sess) === 0) {
        recent = recent.filter((r) => t - r.t < 60000);
        const mine = recent.reduce((c, r) => c + (r.k === k ? 1 : 0), 0);
        const fair = Math.max(1, Math.floor(o.rateGlobalPerMin / Math.max(1, new Set(recent.map((r) => r.k)).size)));
        if (g >= 2 * o.rateGlobalPerMin || mine >= fair) throw refuse();
      }
      if (!dry && hits) { if (!ipHits.has(ipk)) makeRoom(ipHits, IP_TABLE_MAX, t, 600000); hits.push(t); ipHits.set(ipk, hits); }
    }
    if (!dry) { recent = recent.filter((r) => t - r.t < 60000); recent.push({ t, k }); }
  };
  const enqueueVisitor = (sess, name, text, ipk, extra) => {
    const t = now();
    rateCheck(sess, t, { ipk, paid: !!(extra && extra.paid) });
    const m = { seq: ++S.seq, session: sess, role: 'visitor', name, text, ts: t, ...(extra || {}) };
    store(m);
    waiters.notify('agent');
    waiters.notify('v:' + sess);
    if (t - S.lastAgentSeen > o.sleepAfterS * 1000) { // honest sleep-note: the BELL has not been seen for a while → say so once per window
      const noted = S.msgs.some((x) => x.session === sess && x.sleepNote && x.hub && t - x.ts < o.sleepAfterS * 1000);
      if (!noted) {
        store({ seq: ++S.seq, session: sess, role: agentRole(), name: agentLabel(), text: o.sleepNote, ts: now(), machine: true, state: 'resting', sleepNote: true, hub: true });
        waiters.notify('v:' + sess);
      }
    }
    return m;
  };

  // ── request plumbing ──
  const readBody = (req) => new Promise((resolve, reject) => {
    const len = Number(req.headers['content-length'] || 0);
    if (len > MAX_BODY) return reject(new HttpError(413, { error: 'request too large' }));
    const chunks = [];
    let n = 0;
    req.on('data', (c) => { n += c.length; if (n > MAX_BODY) { reject(new HttpError(413, { error: 'request too large' })); req.destroy(); } else chunks.push(c); });
    req.on('end', () => {
      let b;
      try { b = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); } catch { return reject(new HttpError(400, { error: 'invalid JSON' })); }
      if (!b || typeof b !== 'object' || Array.isArray(b)) return reject(new HttpError(400, { error: 'a JSON object is required' }));
      resolve(b);
    });
    req.on('error', () => reject(new HttpError(400, { error: 'unreadable request' })));
  });

  // who is asking, as a limit key (an IPv6 address counts by its /64): the named proxy header if configured, else the socket address
  const clientKey = (req) => {
    if (o.trustProxyHeader) {
      const h = req.headers[o.trustProxyHeader];
      const v = String(Array.isArray(h) ? h[0] : h || '').split(',').pop().trim(); // several values ⇒ the last one is the one OUR proxy appended
      if (v) return ipPrefixKey(v);
    }
    return ipPrefixKey(req.socket?.remoteAddress || '');
  };
  const hostOk = (h) => {
    if (o.allowNonLoopback) return true;
    const p = boundPort;
    return !!h && [`${o.host}:${p}`, `127.0.0.1:${p}`, `localhost:${p}`, `[::1]:${p}`].includes(String(h).toLowerCase());
  };
  const corsFor = (origin) => {
    if (!origin) return { ok: true, headers: {} };
    if (o.origins.any) return { ok: true, headers: { 'access-control-allow-origin': '*' } };
    if (o.origins.set.has(origin)) return { ok: true, headers: { 'access-control-allow-origin': origin, vary: 'Origin' } };
    return { ok: false, headers: { vary: 'Origin' } };
  };
  const BASE = { 'content-type': 'application/json', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer' };
  const send = (res, status, body, headers) => {
    if (res.writableEnded || res.destroyed) return;
    res.writeHead(status, { ...BASE, ...(headers || {}) });
    res.end(body === null ? undefined : JSON.stringify(body));
  };

  // ── routes ──
  async function handle(req, res) {
    stats.requests++;
    const ac = new AbortController();
    res.on('close', () => { if (!res.writableFinished) ac.abort(); });
    const signal = ac.signal;
    const url = new URL(req.url, 'http://hub.local');
    const p = url.pathname;
    const isAgent = p.startsWith('/agent/');
    if (!hostOk(req.headers.host)) return send(res, 403, { error: 'bad host' });
    const cors = isAgent ? { ok: true, headers: {} } : corsFor(req.headers.origin);
    if (req.method === 'OPTIONS') {
      if (!cors.ok) return send(res, 403, { error: 'origin not allowed' }, cors.headers);
      const h = { ...cors.headers, 'cache-control': 'no-store' };
      if (!isAgent && req.headers.origin) {
        h['access-control-allow-methods'] = 'GET,POST,OPTIONS';
        h['access-control-allow-headers'] = 'content-type,x-payment,payment-signature';
        h['access-control-expose-headers'] = 'payment-required,x-payment-response,payment-response,retry-after';
        h['access-control-max-age'] = '600';
        if (req.headers['access-control-request-private-network'] === 'true') h['access-control-allow-private-network'] = 'true';
      }
      res.writeHead(204, h);
      return res.end();
    }
    if (!cors.ok) return send(res, 403, { error: 'origin not allowed' }, cors.headers);
    if (p === '/health') return send(res, 200, { ok: true, service: o.service, spec: SPEC, ask: askMode() }, cors.headers);
    if (isAgent && !safeEqual(req.headers.authorization || '', 'Bearer ' + o.agentKey)) return send(res, 401, { error: 'unauthorized' });
    try {
      const out = await route(req, url, p, signal);
      send(res, out.status, out.body, { ...cors.headers, ...(out.headers || {}) });
    } catch (e) {
      if (e instanceof HttpError) return send(res, e.status, e.body, { ...cors.headers, ...e.headers });
      o.logger?.({ ev: 'hub_error', code: e?.code || e?.name || 'error' });
      return send(res, 500, { error: 'hub error' }, cors.headers);
    }
  }
  const ok = (body, status = 200, headers) => ({ status, body, headers });

  async function route(req, url, p, signal) {
    if (p === '/send' && req.method === 'POST') {
      const b = await readBody(req);
      const sess = session(b.session);
      const text = typeof b.text === 'string' ? clean(b.text, 2000) : '';
      if (!text) throw new HttpError(400, { error: 'session and text required' });
      const name = (typeof b.name === 'string' && clean(b.name, 60)) || 'guest';
      const m = enqueueVisitor(sess, name, text, clientKey(req)); // `paid`, `role` and any other body field are ignored: only /ask can mark a line as paid
      return ok({ ok: true, seq: m.seq });
    }
    if (p === '/poll' && req.method === 'GET') {
      const sess = session(url.searchParams.get('session') || '');
      let after = Number(url.searchParams.get('after') || 0);
      const wait = Math.min(num(url.searchParams.get('wait'), 0, 0, 1e6), o.waitCapS); // `wait`, never `timeout`
      let stale = false;
      if (!(after >= 0) || after > S.seq) { stale = true; after = sessionMax(sess); }
      let out = sessionMsgs(sess, after);
      if (!out.length && wait > 0) { await waiters.wait('v:' + sess, wait * 1000, signal); out = sessionMsgs(sess, after); }
      return ok({ messages: out.map(pub), typing: (typing.get(sess) || 0) > now(), member: null, now: now(), cursor: sessionMax(sess), pending: pendingSince(sess), ...(stale ? { stale: true } : {}) });
    }
    if (p === '/beacon' && req.method === 'GET') {
      const b = S.beacon;
      const fresh = b && now() - b.pushed <= o.beaconMaxAgeS * 1000;
      return ok(b ? { agents: fresh ? b.agents : [], updated: b.updated, ...(fresh ? {} : { stale: true }) } : { agents: [], updated: null }, 200, { 'cache-control': 'public, max-age=15', vary: 'Origin' });
    }
    if (p === '/ask' && (req.method === 'POST' || req.method === 'GET')) return await ask(req, url, signal);

    if (p === '/agent/release' && req.method === 'POST') { // a bell that stops cleanly gives the queue back at once
      const b = await readBody(req);
      if (typeof b.consumer !== 'string' || !CONSUMER_RE.test(b.consumer)) throw new HttpError(400, { error: 'consumer must match [A-Za-z0-9_-]{8,64}' });
      const held = !!(S.consumer && S.consumer.id === b.consumer);
      if (held) S.consumer = null;
      return ok({ ok: true, released: held });
    }
    if (p === '/agent/updates' && req.method === 'GET') {
      // HUB-5: ONE consumer per queue, enforced HERE (a lock file only works on one machine). A bell names itself with ?consumer=<id>; the first one holds the
      // queue while it keeps polling (a lease that lapses `consumerLeaseS` after its last poll); another id is refused with 409 and told when to come back.
      // A consumer that sends NO id is neither leased nor blocked (older bells, curl): the lease covers bells that identify themselves, nothing else.
      const cons = url.searchParams.get('consumer');
      if (cons !== null) {
        if (!CONSUMER_RE.test(cons)) throw new HttpError(400, { error: 'consumer must match [A-Za-z0-9_-]{8,64}' });
        const t = now();
        if (S.consumer && S.consumer.until > t && S.consumer.id !== cons) {
          const retry = Math.max(1, Math.ceil((S.consumer.until - t) / 1000));
          throw new HttpError(409, { error: 'another bell holds this queue', held: true, retry_after_s: retry }, { 'retry-after': String(retry) });
        }
        S.consumer = { id: cons, until: t + o.consumerLeaseS * 1000 };
      }
      touchAgent();
      let after = Number(url.searchParams.get('after') || 0);
      const wait = Math.min(num(url.searchParams.get('wait'), 0, 0, 1e6), o.agentWaitCapS);
      let stale = false;
      if (!(after >= 0) || after > S.seq) stale = true; // the hub was reset or swapped under this cursor: say so, never hot-loop
      const pick = () => S.msgs.filter((m) => (m.role === 'visitor' || m.role === 'system') && m.seq > after).map(pub);
      let out = stale ? [] : pick();
      stats.agentPollsInFlight++;
      stats.agentPollsMaxInFlight = Math.max(stats.agentPollsMaxInFlight, stats.agentPollsInFlight);
      try {
        if (!out.length && wait > 0) {
          await waiters.wait('agent', (stale ? Math.min(wait, 1) : wait) * 1000, signal);
          if (!stale) out = pick();
        }
      } finally { stats.agentPollsInFlight--; }
      if (cons !== null && S.consumer && S.consumer.id === cons) S.consumer.until = now() + o.consumerLeaseS * 1000; // a long poll is activity too
      return ok({ messages: out, seq: S.seq, now: now(), ...(stale ? { stale: true, cursor: S.seq } : {}) });
    }
    if (p === '/agent/reply' && req.method === 'POST') return reply(await readBody(req));
    if (p === '/agent/typing' && req.method === 'POST') {
      touchAgent();
      const b = await readBody(req);
      const sess = session(b.session);
      const t = Number(b.ttl);
      const ttl = Number.isFinite(t) && t > 0 ? Math.min(120000, Math.max(1000, t)) : 6000; // ms; one call keeps 'typing' on for the whole wait
      typing.set(sess, now() + ttl);
      if (typing.size > 5000) for (const [k, v] of typing) if (v < now()) typing.delete(k);
      waiters.notify('v:' + sess);
      return ok({ ok: true });
    }
    if (p === '/agent/beacon' && req.method === 'POST') {
      touchAgent();
      const b = await readBody(req);
      const agents = cleanBeacon(b.agents);
      S.beacon = { agents, updated: now(), pushed: now() };
      persist();
      return ok({ ok: true, count: agents.length });
    }
    if (p === '/agent/sessions' && req.method === 'GET') {
      const map = {};
      for (const m of S.msgs) {
        map[m.session] = map[m.session] || { session: m.session, count: 0, last: 0, name: 'guest' };
        map[m.session].count++;
        map[m.session].last = m.ts;
        if (m.role === 'visitor') map[m.session].name = m.name;
      }
      return ok({ sessions: Object.values(map).sort((a, b) => b.last - a.last) });
    }
    return ok({ error: 'not found' }, 404);
  }

  function cleanBeacon(list) {
    if (!Array.isArray(list) || list.length > 32) throw new HttpError(400, { error: 'agents must be an array of at most 32' });
    const seen = new Set();
    return list.map((a) => {
      if (!a || typeof a !== 'object') throw new HttpError(400, { error: 'each agent must be an object' });
      if (typeof a.face !== 'string' || !FACE_RE.test(a.face)) throw new HttpError(400, { error: 'agent.face must match [a-z0-9_-]{1,24}' });
      if (!BEACON_STATES.includes(a.state)) throw new HttpError(400, { error: 'agent.state must be one of ' + BEACON_STATES.join('|') });
      if (seen.has(a.face)) throw new HttpError(400, { error: 'duplicate face' });
      seen.add(a.face);
      const x = { face: a.face, name: clean(a.name ?? '', 60), emoji: clean(a.emoji ?? '', 16), state: a.state, thinking_on: a.thinking_on == null ? null : clean(a.thinking_on, 80) };
      if (typeof a.label === 'string' && a.label) x.label = clean(a.label, 40);
      if (typeof a.last_restore_verified_at === 'string' && /^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/.test(a.last_restore_verified_at)) x.last_restore_verified_at = a.last_restore_verified_at;
      return x; // unknown fields are dropped, never stored
    });
  }

  function reply(b) {
    touchAgent();
    const sess = session(b.session);
    const text = typeof b.text === 'string' ? clean(b.text, 4000) : '';
    if (!text) throw new HttpError(400, { error: 'session and text required' });
    let flag = null;
    if (b.state !== undefined) {
      if (typeof b.state !== 'string' || !Object.hasOwn(NOTE_FLAG, b.state)) throw new HttpError(400, { error: 'state must be one of ' + Object.keys(NOTE_FLAG).join('|') });
      flag = NOTE_FLAG[b.state];
    }
    if (b.agent_slug !== undefined && (typeof b.agent_slug !== 'string' || !SLUG_RE.test(b.agent_slug))) throw new HttpError(400, { error: 'agent_slug must match [a-z0-9-]{2,24}' });
    if (guard.leaks(text)) return ok({ ok: false, blocked: true, error: 'reply blocked by the output guard' }, 451); // a key (or canary) never leaves through a reply — in any disguise
    let reply_to = null;
    if (b.reply_to !== undefined) {
      const r = Number(b.reply_to);
      if (Number.isInteger(r) && r > 0 && S.msgs.some((m) => m.session === sess && m.role === 'visitor' && m.seq === r)) reply_to = r;
    }
    if (reply_to !== null) {
      const kind = b.state || 'answer';
      const dup = S.msgs.find((m) => m.session === sess && m.reply_to === reply_to && (m.state || 'answer') === kind && m.role !== 'visitor');
      if (dup) return ok({ ok: true, seq: dup.seq, duplicate: true }); // idempotent: one hold-note, one soft-ack, one answer per visitor line
    }
    const m = { seq: ++S.seq, session: sess, role: agentRole(), name: (typeof b.name === 'string' && clean(b.name, 60)) || agentLabel(), text, ts: now(), machine: true };
    if (b.agent_slug) m.agent_slug = b.agent_slug;
    if (reply_to !== null) m.reply_to = reply_to;
    if (flag) { m.state = b.state; m[flag] = true; }
    store(m);
    if (flag !== 'holdNote') typing.delete(sess); // an answer or a terminal note ends the typing; a hold-note does not
    waiters.notify('v:' + sess);
    return ok({ ok: true, seq: m.seq });
  }

  async function ask(req, url, signal) {
    const rail = o.askRail;
    if (!rail || !rail.enabled) return ok({ error: 'the ask rail is not enabled on this hub' }, 404);
    const resourceUrl = new URL('/ask', 'http://' + (req.headers.host || `${o.host}:${boundPort}`)).href;
    if (req.method === 'GET') { const r = rail.requirements(resourceUrl); return ok(r.body, 402, { 'payment-required': r.header }); }
    const b = await readBody(req);
    const question = typeof b.question === 'string' ? clean(b.question, 2000) : '';
    if (!question) throw new HttpError(400, { error: 'a question is required' });
    let agent = null;
    if (b.agent !== undefined && b.agent !== null) {
      if (typeof b.agent !== 'string' || !FACE_RE.test(b.agent)) throw new HttpError(400, { error: 'agent must match [a-z0-9_-]{1,24}' });
      agent = b.agent;
    }
    // HUB-10: a payer may continue only a session of the shape THE HUB mints for /ask (ask-<24 hex>, unguessable) — never push a paid line into someone else's conversation
    if (b.session !== undefined && b.session !== null && !(typeof b.session === 'string' && ASK_SESSION_RE.test(b.session))) throw new HttpError(400, { error: 'session must be an id this hub returned from /ask (ask-<24 hex>)' });
    const sess = b.session !== undefined && b.session !== null ? b.session : 'ask-' + randomHex(12);
    const ipk = clientKey(req);
    // the order (PAʻA HUB-1): the hub's own refusals (`precheck`) → facilitator verify → facilitator settle → ONLY THEN the paid line is enqueued
    const a = await rail.authorize({ paymentHeader: req.headers['payment-signature'] || req.headers['x-payment'] || '', question, agent, resourceUrl, ip: ipk, precheck: () => rateCheck(sess, now(), { ipk, paid: true, dry: true }) });
    if (!a.ok) return ok(a.body, a.status, a.header ? { 'payment-required': a.header } : undefined);
    if (a.replay) return ok(a.body);
    let m;
    try { m = enqueueVisitor(sess, 'agent-visitor', (agent ? `🗿[face:${agent}] ` : '') + question, ipk, { paid: a.paid }); }
    catch (e) { a.abandon?.(); throw e; } // settled but not enqueued: the receipt is kept, so a retry of the same payment + question is delivered without charging again
    await a.commit(sess, m.seq);
    const payment = { receipt_hash: a.paid.receipt_hash, network: a.paid.network, amount: a.paid.amount, settled: a.paid.settled === true };
    const deadline = now() + o.waitCapS * 1000;
    // the answer to THIS question: the line that says it replies to it (reply_to). An answer that names no line is not handed to a payer as "the answer" (HUB-10): it is in the session for /poll
    const real = (x) => x.session === sess && x.seq > m.seq && x.role !== 'visitor' && x.role !== 'system' && !x.holdNote && !x.sleepNote && !x.throttleNote;
    const answer = () => S.msgs.find((x) => real(x) && x.reply_to === m.seq);
    let ans = answer();
    while (!ans && now() < deadline && !signal.aborted) { await waiters.wait('v:' + sess, deadline - now(), signal); ans = answer(); }
    if (ans) return ok({ ok: true, session: sess, seq: m.seq, answer: pub(ans), payment });
    return ok({ ok: true, session: sess, seq: m.seq, pending: true, poll: { session: sess, after: m.seq - 1 }, payment }, 202);
  }

  // ── start ──
  const server = http.createServer((req, res) => { handle(req, res).catch(() => { try { send(res, 500, { error: 'hub error' }); } catch { /* socket gone */ } }); });
  server.keepAliveTimeout = 1000;
  await listen(server, o.host, o.port);
  const addr = server.address();
  if (!o.allowNonLoopback && !isLoopbackHost(addr.address)) { // belt and braces: whatever the OS bound, it must be loopback
    await new Promise((r) => server.close(r));
    throw new BellError('E_NOT_LOOPBACK', 'the socket did not bind a loopback address');
  }
  boundPort = addr.port;
  const hostForUrl = addr.family === 'IPv6' ? `[${addr.address}]` : addr.address;
  const url = `http://${hostForUrl}:${boundPort}`;
  o.logger?.({ ev: 'hub_listening', port: boundPort, loopback: isLoopbackHost(addr.address) });

  return {
    url,
    host: addr.address,
    port: boundPort,
    agentKey: o.agentKey,
    stats,
    config: Object.freeze({ waitCapS: o.waitCapS, agentWaitCapS: o.agentWaitCapS, ratePerMin: o.ratePerMin, rateGlobalPerMin: o.rateGlobalPerMin, ratePerIpPer10Min: o.ratePerIpPer10Min, trustProxyHeader: o.trustProxyHeader, sleepAfterS: o.sleepAfterS, beaconMaxAgeS: o.beaconMaxAgeS, maxMessages: o.maxMessages, loopbackOnly: !o.allowNonLoopback, askEnabled: !!(o.askRail && o.askRail.enabled) }),
    /** a deep copy of what the hub holds — for tests only */
    snapshot: () => structuredClone({ seq: S.seq, msgs: S.msgs, beacon: S.beacon, lastAgentSeen: S.lastAgentSeen }),
    /** test hooks: simulate a hub that was reset or swapped under a bell's cursor */
    testHooks: {
      reset() { S.seq = 0; S.msgs = []; S.beacon = null; S.consumer = null; typing.clear(); waiters.notifyAll(); persist(); },
      forgetAgentSeen() { S.lastAgentSeen = 0; },
    },
    async close() {
      if (closed) return;
      closed = true;
      waiters.notifyAll();
      await new Promise((resolve) => { server.close(() => resolve()); server.closeAllConnections?.(); });
      persist();
    },
  };
}
