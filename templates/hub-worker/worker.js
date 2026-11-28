// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
//
// ohana hub — a generalised pit-chat-protocol hub: ONE Cloudflare Worker + ONE Durable Object ("hub-v1").
// Derived from pit-chat-protocol's worker.js (GPL-3.0-or-later, field-tested on 14 doors since Aug 2026).
// Credit: Built on pit-chat-protocol by Open Source Orchestra: Shaka Lei Kaumaka & the AI ʻohana (https://opensourceorchestra.org)
//
// Contract: spec/bell-0.1.md in the Sanctuary Kit (§1 hub protocol + additive extensions). Everything here is configuration:
// no origin, wallet, agent name or hub address is built in. Deploy is the OWNER's hands — see README.md.
//
//   visitor (Origin-gated)  POST /send · GET /poll?session&after&wait≤25 · GET /beacon · POST|GET /ask (x402, off by default)
//   agent   (Bearer key)    GET /agent/updates?after&wait≤45 · POST /agent/reply · POST /agent/typing · POST /agent/beacon · GET /agent/sessions
//
// Laws kept: STALE-CURSOR (a cursor ahead of the hub resumes from the session max, with {stale,cursor}) · PENDING (ts of the visitor's
// newest unanswered line) · typing ttl · hubs read `wait`, never `timeout` · hold/sleep/refusal notes are flagged so widgets never show
// them as model answers · visitor text is stored and served as data (JSON only) · no custody, the hub never holds funds.

const SPEC = "ohana-bell/0.1";
const SESSION_RE = /^[A-Za-z0-9_.:-]{1,64}$/;
const SLUG_RE = /^[a-z0-9-]{2,24}$/;
const CONSUMER_RE = /^[A-Za-z0-9_-]{8,64}$/;
const ASK_SESSION_RE = /^ask-[0-9a-f]{24}$/;
const FACE_RE = /^[a-z0-9_-]{1,24}$/;
const BEACON_STATES = ["awake", "waking", "resting", "paused"];
// reply `state` → the legacy flag widgets already understand (a note, never a model answer)
const NOTE_FLAG = { waking: "holdNote", working: "holdNote", resting: "sleepNote", paused: "sleepNote", refused: "throttleNote" };
const MAX_BODY = 16384;
const MAX_RECEIPTS = 10000; // unexpired payment receipts held; a full rail refuses new payments (429) — it never forgets one that could still be replayed
const DEFAULT_SLEEP_NOTE =
  "💤 Nobody is watching this door's bell right now — your message is saved and will be answered when the bell is back.";

// ───────────────────────────── small helpers (no imports: this file is deployed as one module) ─────────────────────────────
const enc = new TextEncoder();
const num = (v, d, lo, hi) => {
  if (v === undefined || v === null || v === "") return d;
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d;
};
// cut to n UTF-16 units without splitting a surrogate pair
const cut = (s, n) => {
  s = String(s);
  if (s.length <= n) return s;
  const c = s.charCodeAt(n - 1);
  return s.slice(0, c >= 0xd800 && c <= 0xdbff ? n - 1 : n);
};
// text is data: drop control characters (keep \n \r \t), then trim
const clean = (s, n) => cut(String(s).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, ""), n).trim();
const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
const sha256 = async (s) => hex(await crypto.subtle.digest("SHA-256", enc.encode(s)));
async function safeEqual(a, b) {
  // constant-time over fixed-size digests
  const [x, y] = await Promise.all([crypto.subtle.digest("SHA-256", enc.encode(String(a))), crypto.subtle.digest("SHA-256", enc.encode(String(b)))]);
  const A = new Uint8Array(x), B = new Uint8Array(y);
  let d = 0;
  for (let i = 0; i < 32; i++) d |= A[i] ^ B[i];
  return d === 0;
}
const b64json = (s) => {
  try {
    const bin = atob(String(s).replace(/-/g, "+").replace(/_/g, "/"));
    const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
    const o = JSON.parse(new TextDecoder().decode(bytes));
    return o && typeof o === "object" && !Array.isArray(o) ? o : null;
  } catch (_) {
    return null;
  }
};
const toB64 = (o) => {
  const bytes = enc.encode(JSON.stringify(o));
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
};

// The key a client's address is limited under (PAʻA HUB-2/3): IPv4 as it is, IPv6 by its /64 (the unit an attacker owns), IPv4-mapped = the IPv4.
const ipPrefixKey = (raw) => {
  const s = String(raw ?? "").trim().toLowerCase().replace(/^\[|\]$/g, "").replace(/%.*$/, "");
  if (!s) return "";
  const v4 = (t) => { const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(t); return m && m.slice(1).every((x) => Number(x) <= 255) ? m.slice(1).map(Number).join(".") : null; };
  const mapped = /^::ffff:(.+)$/.exec(s);
  if (mapped && v4(mapped[1])) return "v4:" + v4(mapped[1]);
  if (v4(s)) return "v4:" + v4(s);
  if (s.includes(":") && /^[0-9a-f:]+$/.test(s) && (s.match(/::/g) || []).length <= 1) {
    const [head, tail] = s.split("::");
    const h = head ? head.split(":") : [], t = tail === undefined ? null : tail ? tail.split(":") : [];
    const groups = t === null ? h : [...h, ...Array(Math.max(0, 8 - h.length - t.length)).fill("0"), ...t];
    if (groups.length === 8 && groups.every((g) => g.length >= 1 && g.length <= 4)) {
      const g = groups.map((x) => x.padStart(4, "0"));
      if (g.slice(0, 5).every((x) => x === "0000") && g[5] === "ffff") { const a = parseInt(g[6], 16), b = parseInt(g[7], 16); return `v4:${a >> 8}.${a & 255}.${b >> 8}.${b & 255}`; }
      return "v6:" + g.slice(0, 4).join(":");
    }
  }
  return "x:" + s.slice(0, 64);
};
// make room in a bounded table of per-key hit lists before a NEW key is added — never clear() it (that would be a reset button for an offender):
// expired keys go first; if it is still full, the key with the FEWEST hits goes (an offender is remembered, a one-off is not)
const makeRoom = (table, max, t, spanMs) => {
  if (table.size < max) return;
  for (const [k, v] of table) if (!v.length || t - v[v.length - 1] >= spanMs) table.delete(k);
  if (table.size < max) return;
  let worst = null, least = Infinity;
  for (const [k, v] of table) if (v.length < least) { least = v.length; worst = k; }
  if (worst !== null) table.delete(worst);
};
// The output guard (PAʻA HUB-7): does a reply carry a secret — the hub key, or an owner-listed canary — in any of its usual disguises? Compared after NFKC,
// case-folding and dropping every character that is not a letter or digit (zero-width characters, soft hyphens, bidi marks, spaces, dashes, fullwidth forms
// change nothing), and also as hex and as base64 (standard or URL-safe, at each of the three byte alignments). Secrets under 8 characters are ignored.
function createGuard(secrets) {
  const squash = (x) => String(x).normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
  const needles = { flat: [], b64: [] };
  for (const raw of (secrets || []).slice(0, 17)) {
    const str = String(raw ?? "");
    if (str.length < 8 || str.length > 512) continue;
    const bytes = enc.encode(str);
    const sq = squash(str);
    if (sq.length >= 8) needles.flat.push(sq);
    needles.flat.push(hex(bytes));
    for (const sh of [0, 1, 2]) { // the secret may start at any byte offset inside a base64 stream
      const padded = new Uint8Array(sh + bytes.length); padded.set(bytes, sh);
      let bin = ""; for (const v of padded) bin += String.fromCharCode(v);
      const from = Math.ceil((8 * sh) / 6), to = Math.floor((8 * (sh + bytes.length)) / 6);
      if (to - from >= 8) needles.b64.push(btoa(bin).replace(/=+$/, "").slice(from, to));
    }
  }
  return {
    leaks(text) {
      const t = String(text ?? "");
      const flat = squash(t);
      if (needles.flat.some((n) => flat.includes(n))) return true;
      const kept = t.normalize("NFKC").replace(/[\p{Cf}\s]/gu, "").replace(/-/g, "+").replace(/_/g, "/").replace(/=+/g, "");
      return needles.b64.some((n) => kept.includes(n));
    },
  };
}
const HEX_ADDR = /^0x[0-9a-fA-F]{40}$/, HEX32 = /^0x[0-9a-fA-F]{64}$/, HEX_SIG = /^0x[0-9a-fA-F]{130}$/, UINT = /^(0|[1-9][0-9]{0,77})$/;
// the CHEAP checks a payment passes before the facilitator is asked anything (PAʻA HUB-3): shapes, payee, price, window → an error text or null
function localCheck(pay, reqs, t) {
  const sig = pay.payload.signature, au = pay.payload.authorization;
  if (!au || typeof au !== "object" || Array.isArray(au)) return "the authorization is missing";
  if (typeof sig !== "string" || !HEX_SIG.test(sig)) return "the signature is not 65 bytes of hex";
  if (typeof au.from !== "string" || !HEX_ADDR.test(au.from) || typeof au.to !== "string" || !HEX_ADDR.test(au.to)) return "the payer or payee is not an address";
  for (const k of ["value", "validAfter", "validBefore"]) if (typeof au[k] !== "string" || !UINT.test(au[k])) return k + " is not a number";
  if (typeof au.nonce !== "string" || !HEX32.test(au.nonce)) return "the nonce is not 32 bytes of hex";
  if (au.to.toLowerCase() !== reqs.payTo.toLowerCase()) return "wrong recipient";
  if (BigInt(au.value) < BigInt(reqs.amount)) return "amount too low";
  const vb = Number(au.validBefore) * 1000;
  if (!(vb > t)) return "authorization expired";
  if (!(vb <= t + (reqs.maxTimeoutSeconds + 60) * 1000)) return "authorization valid for too long"; // also bounds how long a receipt must be remembered
  return null;
}

class HttpError extends Error {
  constructor(status, body) {
    super(body.error || "error");
    this.status = status;
    this.body = body;
  }
}

// ───────────────────────────── configuration (everything comes from env; nothing is inherited) ─────────────────────────────
function parseOrigins(raw) {
  const out = { any: false, set: new Set() };
  for (const p of String(raw || "").split(/[\s,]+/).filter(Boolean)) {
    if (p === "*") { out.any = true; continue; }
    try {
      const u = new URL(p);
      if ((u.protocol === "https:" || u.protocol === "http:") && (u.pathname === "/" || u.pathname === "") && !u.search && !u.hash) out.set.add(u.origin);
    } catch (_) { /* an entry that is not an origin allows nothing */ }
  }
  return out;
}
function parseAccepts(raw) {
  let arr;
  try { arr = typeof raw === "string" ? JSON.parse(raw) : raw; } catch (_) { return []; }
  if (!Array.isArray(arr)) return [];
  const out = [];
  for (const e of arr.slice(0, 16)) {
    if (!e || typeof e !== "object") continue;
    const amount = String(e.amount ?? e.maxAmountRequired ?? "");
    if (typeof e.scheme !== "string" || typeof e.network !== "string" || typeof e.payTo !== "string" || typeof e.asset !== "string" || !/^[0-9]{1,40}$/.test(amount)) continue;
    const x = { scheme: cut(e.scheme, 16), network: cut(e.network, 64), amount, asset: cut(e.asset, 128), payTo: cut(e.payTo, 128), maxTimeoutSeconds: num(e.maxTimeoutSeconds, 60, 5, 600) };
    if (e.extra && typeof e.extra === "object" && JSON.stringify(e.extra).length <= 1024) x.extra = e.extra;
    out.push(x);
  }
  return out;
}
function readConfig(env) {
  env = env || {};
  return {
    origins: parseOrigins(env.ALLOWED_ORIGINS),
    agentName: clean(env.AGENT_NAME || "", 60) || "Agent",
    agentEmoji: clean(env.AGENT_EMOJI || "", 12),
    legacyRole: /^[A-Za-z0-9_-]{1,24}$/.test(String(env.LEGACY_ROLE || "")) && !["visitor", "system"].includes(env.LEGACY_ROLE) ? String(env.LEGACY_ROLE) : null,
    service: clean(env.SERVICE_NAME || "", 40) || "ohana-hub",
    ratePerMin: num(env.RATE_PER_MIN, 15, 1, 600),
    rateGlobalPerMin: num(env.RATE_GLOBAL_PER_MIN, 240, 1, 6000),
    rateIpPer10Min: num(env.RATE_PER_IP_PER_10MIN, 60, 1, 10000),
    sleepAfterS: num(env.SLEEP_AFTER_S, 300, 1, 86400),
    sleepNote: clean(env.SLEEP_NOTE || "", 400) || DEFAULT_SLEEP_NOTE,
    beaconMaxAgeS: num(env.BEACON_MAX_AGE_S, 90, 1, 3600),
    maxMessages: num(env.MAX_MESSAGES, 600, 12, 5000),
    consumerLeaseS: num(env.CONSUMER_LEASE_S, 60, 1, 3600), // how long the queue stays leased to a bell that went quiet (HUB-5)
    guardCanaries: String(env.GUARD_CANARIES || "").split(",").map((x) => x.trim()).filter(Boolean).slice(0, 16), // strings that must never leave through a reply, besides the hub key
    waitCapS: num(env.WAIT_CAP_S, 25, 0, 25), // the visitor long-poll never exceeds 25 s
    agentWaitCapS: num(env.AGENT_WAIT_CAP_S, 45, 0, 45),
    ask: {
      accepts: parseAccepts(env.ASK_ACCEPTS), // no accepts[] ⇒ the ask rail is OFF (404)
      perHour: num(env.ASK_MAX_PER_HOUR, 60, 1, 10000),
      maxVerifyPerMin: num(env.ASK_MAX_VERIFY_PER_MIN, 60, 1, 100000), // facilitator verify attempts per minute, hub-wide
      maxVerifyPerIpPerMin: num(env.ASK_MAX_VERIFY_PER_IP_PER_MIN, 10, 1, 100000), // … and per address prefix (an IPv6 /64 counts as one address)
      settle: String(env.ASK_SETTLE || "") === "1", // the rail delivers only SETTLED payments: without this it is verify-only and answers 402 "not settled"
      facilitatorUrl: /^https:\/\//.test(String(env.ASK_FACILITATOR_URL || "")) ? String(env.ASK_FACILITATOR_URL).replace(/\/+$/, "") : null,
      allowLive: String(env.ASK_ALLOW_LIVE || "") === "yes-i-mean-it", // a live facilitator needs this explicit word too
      description: clean(env.ASK_DESCRIPTION || "", 200) || "One question for this door's agent",
    },
  };
}

// is a facilitator reachable at all? (a service binding, or an https URL WITH the explicit "yes-i-mean-it" word)
function hasFacilitator(cfg, env) {
  return !!((env && env.FACILITATOR && typeof env.FACILITATOR.fetch === "function") || (cfg.ask.facilitatorUrl && cfg.ask.allowLive));
}
// what the ask rail does right now, said plainly: off · no-facilitator · verify-only (delivers NOTHING) · settling
function askMode(cfg, env) {
  if (!cfg.ask.accepts.length) return "off";
  if (!hasFacilitator(cfg, env)) return "no-facilitator";
  return cfg.ask.settle ? "settling" : "verify-only";
}

// ───────────────────────────── the Worker (entrypoint): CORS lock, auth, then the one Durable Object ─────────────────────────────
function corsDecision(req, cfg) {
  const origin = req.headers.get("origin");
  if (!origin) return { ok: true, headers: {} }; // not a browser (an agent, curl): CORS does not apply
  if (cfg.origins.any) return { ok: true, headers: { "access-control-allow-origin": "*" } };
  if (cfg.origins.set.has(origin)) return { ok: true, headers: { "access-control-allow-origin": origin, vary: "Origin" } };
  return { ok: false, headers: { vary: "Origin" } };
}
const BASE_HEADERS = { "content-type": "application/json", "cache-control": "no-store", "x-content-type-options": "nosniff", "referrer-policy": "no-referrer" };
const J = (o, status = 200, extra = {}) => new Response(JSON.stringify(o), { status, headers: { ...BASE_HEADERS, ...extra } });

export default {
  async fetch(req, env) {
    const cfg = readConfig(env);
    const url = new URL(req.url);
    const p = url.pathname;
    const isAgent = p.startsWith("/agent/");
    const cors = isAgent ? { ok: true, headers: {} } : corsDecision(req, cfg); // agent routes never speak CORS: keys do not belong in browsers

    if (req.method === "OPTIONS") {
      if (!cors.ok) return J({ error: "origin not allowed" }, 403, cors.headers);
      const h = { ...cors.headers };
      if (!isAgent && req.headers.get("origin")) {
        h["access-control-allow-methods"] = "GET,POST,OPTIONS";
        h["access-control-allow-headers"] = "content-type,x-payment,payment-signature";
        h["access-control-expose-headers"] = "payment-required,x-payment-response,payment-response,retry-after";
        h["access-control-max-age"] = "600";
        if (req.headers.get("access-control-request-private-network") === "true") h["access-control-allow-private-network"] = "true";
      }
      return new Response(null, { status: 204, headers: { "cache-control": "no-store", ...h } });
    }
    if (!cors.ok) return J({ error: "origin not allowed" }, 403, cors.headers);
    if (p === "/health") return J({ ok: true, service: cfg.service, spec: SPEC, ask: askMode(cfg, env) }, 200, cors.headers);
    if (isAgent) {
      const key = env && typeof env.AGENT_KEY === "string" ? env.AGENT_KEY : "";
      if (key.length < 16) return J({ error: "agent key is not configured on this hub" }, 503);
      if (!(await safeEqual(req.headers.get("authorization") || "", "Bearer " + key))) return J({ error: "unauthorized" }, 401);
    }
    if (!env || !env.HUB) return J({ error: "hub storage is not bound" }, 503);
    // forward to the singleton DO with only the headers WE set (a client can never forge x-hub-*)
    const fwd = new Headers();
    for (const h of ["content-type", "authorization", "x-payment", "payment-signature"]) if (req.headers.get(h)) fwd.set(h, req.headers.get(h));
    fwd.set("x-hub-ip", req.headers.get("cf-connecting-ip") || "");
    // the body is read here, once, with a hard cap (no streams cross into the Durable Object)
    let body;
    if (req.method !== "GET" && req.method !== "HEAD") {
      if (Number(req.headers.get("content-length") || 0) > MAX_BODY) return J({ error: "request too large" }, 413, cors.headers);
      body = await req.arrayBuffer();
      if (body.byteLength > MAX_BODY) return J({ error: "request too large" }, 413, cors.headers);
    }
    const stub = env.HUB.get(env.HUB.idFromName("hub-v1"));
    const res = await stub.fetch(new Request(req.url, { method: req.method, headers: fwd, body, signal: req.signal }));
    const out = new Response(res.body, res);
    for (const [k, v] of Object.entries(cors.headers)) out.headers.set(k, v);
    return out;
  },
};

// ───────────────────────────── the Durable Object ─────────────────────────────
class Waiters {
  constructor() { this.m = new Map(); }
  wait(key, ms, signal) {
    return new Promise((resolve) => {
      if (signal && signal.aborted) return resolve();
      let set = this.m.get(key);
      if (!set) this.m.set(key, (set = new Set()));
      const w = {};
      w.done = () => { clearTimeout(w.t); set.delete(w); if (!set.size && this.m.get(key) === set) this.m.delete(key); if (signal) signal.removeEventListener("abort", w.done); resolve(); };
      w.t = setTimeout(w.done, ms);
      set.add(w);
      if (signal) signal.addEventListener("abort", w.done, { once: true });
    });
  }
  notify(key) { const s = this.m.get(key); if (s) for (const w of [...s]) w.done(); }
}
const pad = (n) => String(n).padStart(12, "0");

export class Hub {
  constructor(state, env) {
    this.state = state;
    this.env = env || {};
    this.cfg = readConfig(this.env);
    this.seq = 0;
    this.msgs = [];
    this.beacon = null; // {agents, updated} as pushed by the bell
    this.lastAgentSeen = 0;
    this.consumer = null; // { id, until }: the bell that holds the queue (HUB-5); persisted so a Durable Object that was evicted does not forget it
    this._consumerWrite = 0;
    this.receipts = new Map(); // receipt_hash (sha256 of network|asset|from|nonce) → {ts, until, qh, session, seq, state: "settled" | "delivered"}
    this._lastPrune = 0;
    this.typing = new Map(); // session → typing-until (ms)
    this.ipHits = new Map(); // address prefix → accepted free-lane lines (last 10 min)
    this.recent = []; // {t, k}: lines accepted in the last minute, by address prefix — what "fair share" is computed from
    this.askTries = []; // timestamps of recent payment-verification attempts (hub-wide)
    this.askIpTries = new Map(); // address prefix → timestamps of its recent payment-verification attempts
    this.askInflight = new Set(); // payments being verified/enqueued right now
    this.waiters = new Waiters();
    this._seenWrite = 0;
    this.ready = null;
  }
  now() { return Date.now(); }
  load() { return (this.ready ||= this._load()); }
  async _load() {
    const st = this.state.storage;
    const got = await st.get(["seq", "lastAgentSeen", "beacon", "consumer"]);
    this.consumer = got.get("consumer") || null;
    this.seq = Number(got.get("seq")) || 0;
    this.lastAgentSeen = Number(got.get("lastAgentSeen")) || 0;
    this.beacon = got.get("beacon") || null;
    this.msgs = [...(await st.list({ prefix: "m:" })).values()];
    const rs = [...(await st.list({ prefix: "r:" })).entries()];
    for (const [k, v] of rs) this.receipts.set(k.slice(2), { ...v, until: Number(v.until) || (Number(v.ts) || 0) + 3600000, state: v.state === "settled" ? "settled" : "delivered" });
  }
  // receipts are kept until their authorization has expired (and an hour, for the hourly cap) — never evicted early to make room
  async pruneReceipts(now) {
    if (now - this._lastPrune < 1000) return;
    this._lastPrune = now;
    const old = [];
    for (const [k, v] of this.receipts) if (v.until < now) old.push(k);
    for (const k of old) this.receipts.delete(k);
    for (let i = 0; i < old.length; i += 100) await this.state.storage.delete(old.slice(i, i + 100).map((k) => "r:" + k));
  }
  async store(m) {
    this.msgs.push(m);
    const put = { seq: this.seq, ["m:" + pad(m.seq)]: m };
    let drop = [];
    if (this.msgs.length > this.cfg.maxMessages) {
      const keep = Math.floor((this.cfg.maxMessages * 5) / 6);
      drop = this.msgs.splice(0, this.msgs.length - keep).map((x) => "m:" + pad(x.seq));
    }
    await this.state.storage.put(put);
    for (let i = 0; i < drop.length; i += 100) await this.state.storage.delete(drop.slice(i, i + 100));
  }
  async touchAgent() {
    const t = this.now();
    this.lastAgentSeen = t;
    if (t - this._seenWrite > 60000) { this._seenWrite = t; await this.state.storage.put("lastAgentSeen", t); }
  }
  // take or renew the queue lease; written to storage when the holder changes and at most every 10 s otherwise
  async holdQueue(id, t) {
    const changed = !this.consumer || this.consumer.id !== id;
    this.consumer = { id, until: t + this.cfg.consumerLeaseS * 1000 };
    if (changed || t - this._consumerWrite > 10000) { this._consumerWrite = t; await this.state.storage.put("consumer", this.consumer); }
  }
  sessionMsgs(session, after) { return this.msgs.filter((m) => m.session === session && m.seq > after); }
  // STALE-CURSOR LAW: the newest seq this session holds (0 = none) — the only cursor a widget can legitimately have
  sessionMax(session) { let mx = 0; for (const m of this.msgs) if (m.session === session && m.seq > mx) mx = m.seq; return mx; }
  // PENDING LAW: ts of the visitor's newest line while no REAL reply (not a hold/sleep/refusal note) stands after it; 0 when answered
  pendingSince(session) {
    let lastV = 0, answered = true;
    for (const m of this.msgs) {
      if (m.session !== session) continue;
      if (m.role === "visitor") { lastV = m.ts || 0; answered = false; }
      else if (m.role !== "system" && !m.holdNote && !m.sleepNote && !m.throttleNote) answered = true;
    }
    return answered ? 0 : lastV;
  }
  pub(m) {
    const o = { seq: m.seq, session: m.session, role: m.role, name: m.name, text: m.text, ts: m.ts };
    for (const k of ["agent_slug", "state", "reply_to", "machine", "holdNote", "sleepNote", "throttleNote", "paid"]) if (m[k] !== undefined) o[k] = m[k];
    return o;
  }
  agentRole() { return this.cfg.legacyRole || "agent"; }
  agentLabel() { return this.cfg.agentName + (this.cfg.agentEmoji ? " " + this.cfg.agentEmoji : ""); }
  async body(req) {
    const len = Number(req.headers.get("content-length") || 0);
    if (len > MAX_BODY) throw new HttpError(413, { error: "request too large" });
    const t = await req.text();
    if (t.length > MAX_BODY) throw new HttpError(413, { error: "request too large" });
    let b;
    try { b = JSON.parse(t || "{}"); } catch (_) { throw new HttpError(400, { error: "invalid JSON" }); }
    if (!b || typeof b !== "object" || Array.isArray(b)) throw new HttpError(400, { error: "a JSON object is required" });
    return b;
  }
  session(v) {
    if (typeof v !== "string" || !SESSION_RE.test(v)) throw new HttpError(400, { error: "a valid session id is required (1–64 of A-Z a-z 0-9 _ . : -)" });
    return v;
  }
  // The free lane's limits (PAʻA HUB-2: a session is not an identity, and an address is not either — an IPv6 /64 is ONE address):
  //   per session per minute · per address prefix per 10 min · hub-wide per minute with a FAIR SHARE: once the hub-wide cap is reached, a session that
  //   already has history keeps talking, a prefix holding less than its fair share can still start one, the noisiest prefix is the one refused.
  // `paid` lines (a payment settled; the rail has its own caps) answer to the per-session limit only; `dry` checks without recording anything.
  rateCheck(session, ip, now, { paid = false, dry = false } = {}) {
    let n = 0, g = 0;
    for (let i = this.msgs.length - 1; i >= 0; i--) {
      const m = this.msgs[i];
      if (now - m.ts >= 60000) break;
      if (m.role !== "visitor") continue;
      g++;
      if (m.session === session) n++;
    }
    const c = this.cfg;
    const refuse = () => new HttpError(429, { error: "slow down a little 🌺 — try again in a minute", throttled: true });
    if (n >= c.ratePerMin) throw refuse();
    const ipk = ipPrefixKey(ip), k = ipk || "unknown";
    if (!paid) {
      let hits = null;
      if (ipk && c.rateIpPer10Min > 0) {
        hits = (this.ipHits.get(ipk) || []).filter((t) => now - t < 600000);
        if (hits.length >= c.rateIpPer10Min) { this.ipHits.set(ipk, hits); throw refuse(); }
      }
      if (g >= c.rateGlobalPerMin && this.sessionMax(session) === 0) {
        this.recent = this.recent.filter((r) => now - r.t < 60000);
        const mine = this.recent.reduce((acc, r) => acc + (r.k === k ? 1 : 0), 0);
        const fair = Math.max(1, Math.floor(c.rateGlobalPerMin / Math.max(1, new Set(this.recent.map((r) => r.k)).size)));
        if (g >= 2 * c.rateGlobalPerMin || mine >= fair) throw refuse();
      }
      if (!dry && hits) { if (!this.ipHits.has(ipk)) makeRoom(this.ipHits, 5000, now, 600000); hits.push(now); this.ipHits.set(ipk, hits); }
    }
    if (!dry) { this.recent = this.recent.filter((r) => now - r.t < 60000); this.recent.push({ t: now, k }); }
  }
  async enqueueVisitor(session, name, text, ip, extra) {
    const now = this.now();
    this.rateCheck(session, ip, now, { paid: !!(extra && extra.paid) });
    const m = { seq: ++this.seq, session, role: "visitor", name, text, ts: now, ...(extra || {}) };
    await this.store(m);
    this.waiters.notify("agent");
    this.waiters.notify("v:" + session);
    // honest sleep-note: the BELL (not the agent) has not been seen for a while → say so once
    if (now - this.lastAgentSeen > this.cfg.sleepAfterS * 1000) {
      const noted = this.msgs.some((x) => x.session === session && x.sleepNote && x.hub && now - x.ts < this.cfg.sleepAfterS * 1000);
      if (!noted) {
        const nm = { seq: ++this.seq, session, role: this.agentRole(), name: this.agentLabel(), text: this.cfg.sleepNote, ts: this.now(), machine: true, state: "resting", sleepNote: true, hub: true };
        await this.store(nm);
        this.waiters.notify("v:" + session);
      }
    }
    return m;
  }

  async fetch(req) {
    await this.load();
    const url = new URL(req.url);
    const p = url.pathname;
    const ip = req.headers.get("x-hub-ip") || "";
    try {
      // ── visitor side ──
      if (p === "/send" && req.method === "POST") {
        const b = await this.body(req);
        const session = this.session(b.session);
        const text = typeof b.text === "string" ? clean(b.text, 2000) : "";
        if (!text) return J({ error: "session and text required" }, 400);
        const name = (typeof b.name === "string" && clean(b.name, 60)) || "guest";
        const m = await this.enqueueVisitor(session, name, text, ip); // `paid`, `role` and any other body field are ignored: only /ask can mark a line as paid
        return J({ ok: true, seq: m.seq });
      }
      if (p === "/poll" && req.method === "GET") {
        const session = this.session(url.searchParams.get("session") || "");
        let after = Number(url.searchParams.get("after") || 0);
        const wait = Math.min(num(url.searchParams.get("wait"), 0, 0, 1e6), this.cfg.waitCapS); // `wait`, never `timeout`
        let stale = false;
        if (!(after >= 0) || after > this.seq) { stale = true; after = this.sessionMax(session); }
        let out = this.sessionMsgs(session, after);
        if (!out.length && wait > 0) {
          await this.waiters.wait("v:" + session, wait * 1000, req.signal);
          out = this.sessionMsgs(session, after);
        }
        const typing = (this.typing.get(session) || 0) > this.now();
        return J({ messages: out.map((m) => this.pub(m)), typing, member: null, now: this.now(), cursor: this.sessionMax(session), pending: this.pendingSince(session), ...(stale ? { stale: true } : {}) });
      }
      if (p === "/beacon" && req.method === "GET") {
        const b = this.beacon;
        const fresh = b && this.now() - b.pushed <= this.cfg.beaconMaxAgeS * 1000;
        const body = b ? { agents: fresh ? b.agents : [], updated: b.updated, ...(fresh ? {} : { stale: true }) } : { agents: [], updated: null };
        return J(body, 200, { "cache-control": "public, max-age=15", vary: "Origin" });
      }
      if (p === "/ask" && (req.method === "POST" || req.method === "GET")) return await this.ask(req, url, ip);

      // ── agent side (Bearer already checked by the Worker) ──
      if (p === "/agent/release" && req.method === "POST") { // a bell that stops cleanly gives the queue back at once
        const b = await this.body(req);
        if (typeof b.consumer !== "string" || !CONSUMER_RE.test(b.consumer)) throw new HttpError(400, { error: "consumer must match [A-Za-z0-9_-]{8,64}" });
        const held = !!(this.consumer && this.consumer.id === b.consumer);
        if (held) { this.consumer = null; await this.state.storage.delete("consumer"); }
        return J({ ok: true, released: held });
      }
      if (p === "/agent/updates" && req.method === "GET") {
        // HUB-5: ONE consumer per queue, enforced HERE (a lock file only works on one machine). A bell names itself with ?consumer=<id>; the first one holds the
        // queue while it keeps polling (a lease that lapses CONSUMER_LEASE_S after its last poll); another id is refused with 409 and told when to come back.
        // A consumer that sends NO id is neither leased nor blocked (older bells, curl): the lease covers bells that identify themselves, nothing else.
        const cons = url.searchParams.get("consumer");
        if (cons !== null) {
          if (!CONSUMER_RE.test(cons)) throw new HttpError(400, { error: "consumer must match [A-Za-z0-9_-]{8,64}" });
          const t = this.now();
          if (this.consumer && this.consumer.until > t && this.consumer.id !== cons) {
            const retry = Math.max(1, Math.ceil((this.consumer.until - t) / 1000));
            return J({ error: "another bell holds this queue", held: true, retry_after_s: retry }, 409, { "retry-after": String(retry) });
          }
          await this.holdQueue(cons, t);
        }
        await this.touchAgent();
        let after = Number(url.searchParams.get("after") || 0);
        const wait = Math.min(num(url.searchParams.get("wait"), 0, 0, 1e6), this.cfg.agentWaitCapS);
        let stale = false;
        if (!(after >= 0) || after > this.seq) stale = true; // the hub was reset or swapped under this cursor: say so, never hot-loop
        const pick = () => this.msgs.filter((m) => (m.role === "visitor" || m.role === "system") && m.seq > after).map((m) => this.pub(m));
        let out = stale ? [] : pick();
        if (!out.length && wait > 0) {
          await this.waiters.wait("agent", (stale ? Math.min(wait, 1) : wait) * 1000, req.signal); // a cursor-ignoring consumer cannot hot-loop us
          if (!stale) out = pick();
        }
        if (cons !== null && this.consumer && this.consumer.id === cons) await this.holdQueue(cons, this.now()); // a long poll is activity too
        return J({ messages: out, seq: this.seq, now: this.now(), ...(stale ? { stale: true, cursor: this.seq } : {}) });
      }
      if (p === "/agent/reply" && req.method === "POST") return await this.reply(req);
      if (p === "/agent/typing" && req.method === "POST") {
        await this.touchAgent();
        const b = await this.body(req);
        const session = this.session(b.session);
        const t = Number(b.ttl);
        const ttl = Number.isFinite(t) && t > 0 ? Math.min(120000, Math.max(1000, t)) : 6000; // ms; one call keeps 'typing' on for the whole wait
        this.typing.set(session, this.now() + ttl);
        if (this.typing.size > 5000) for (const [k, v] of this.typing) if (v < this.now()) this.typing.delete(k);
        this.waiters.notify("v:" + session);
        return J({ ok: true });
      }
      if (p === "/agent/beacon" && req.method === "POST") {
        await this.touchAgent();
        const b = await this.body(req);
        const agents = this.cleanBeacon(b.agents);
        const rec = { agents, updated: this.now(), pushed: this.now() };
        this.beacon = rec;
        await this.state.storage.put("beacon", rec);
        return J({ ok: true, count: agents.length });
      }
      if (p === "/agent/sessions" && req.method === "GET") {
        const map = {};
        for (const m of this.msgs) {
          map[m.session] = map[m.session] || { session: m.session, count: 0, last: 0, name: "guest" };
          map[m.session].count++;
          map[m.session].last = m.ts;
          if (m.role === "visitor") map[m.session].name = m.name;
        }
        return J({ sessions: Object.values(map).sort((a, b) => b.last - a.last) });
      }
      return J({ error: "not found" }, 404);
    } catch (e) {
      if (e instanceof HttpError) return J(e.body, e.status, e.status === 429 ? { "retry-after": "30" } : {});
      return J({ error: "hub error" }, 500); // never echo internals
    }
  }

  cleanBeacon(list) {
    if (!Array.isArray(list) || list.length > 32) throw new HttpError(400, { error: "agents must be an array of at most 32" });
    const seen = new Set();
    return list.map((a) => {
      if (!a || typeof a !== "object") throw new HttpError(400, { error: "each agent must be an object" });
      if (typeof a.face !== "string" || !FACE_RE.test(a.face)) throw new HttpError(400, { error: "agent.face must match [a-z0-9_-]{1,24}" });
      if (!BEACON_STATES.includes(a.state)) throw new HttpError(400, { error: "agent.state must be one of " + BEACON_STATES.join("|") });
      if (seen.has(a.face)) throw new HttpError(400, { error: "duplicate face" });
      seen.add(a.face);
      const o = { face: a.face, name: clean(a.name ?? "", 60), emoji: clean(a.emoji ?? "", 16), state: a.state, thinking_on: a.thinking_on == null ? null : clean(a.thinking_on, 80) };
      if (typeof a.label === "string" && a.label) o.label = clean(a.label, 40);
      if (typeof a.last_restore_verified_at === "string" && /^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/.test(a.last_restore_verified_at)) o.last_restore_verified_at = a.last_restore_verified_at;
      return o; // unknown fields are dropped, never stored
    });
  }

  async reply(req) {
    await this.touchAgent();
    const b = await this.body(req);
    const session = this.session(b.session);
    const text = typeof b.text === "string" ? clean(b.text, 4000) : "";
    if (!text) return J({ error: "session and text required" }, 400);
    let flag = null;
    if (b.state !== undefined) {
      if (typeof b.state !== "string" || !Object.hasOwn(NOTE_FLAG, b.state)) throw new HttpError(400, { error: "state must be one of " + Object.keys(NOTE_FLAG).join("|") });
      flag = NOTE_FLAG[b.state];
    }
    if (b.agent_slug !== undefined && (typeof b.agent_slug !== "string" || !SLUG_RE.test(b.agent_slug))) throw new HttpError(400, { error: "agent_slug must match [a-z0-9-]{2,24}" });
    const key = typeof this.env.AGENT_KEY === "string" ? this.env.AGENT_KEY : "";
    if (!this.guard || this.guardKey !== key) { this.guardKey = key; this.guard = createGuard([key.length >= 16 ? key : "", ...this.cfg.guardCanaries]); }
    if (this.guard.leaks(text)) return J({ ok: false, blocked: true, error: "reply blocked by the output guard" }, 451); // a key (or canary) never leaves through a reply — in any disguise
    let reply_to = null;
    if (b.reply_to !== undefined) {
      const r = Number(b.reply_to);
      if (Number.isInteger(r) && r > 0 && this.msgs.some((m) => m.session === session && m.role === "visitor" && m.seq === r)) reply_to = r;
    }
    if (reply_to !== null) {
      const kind = b.state || "answer";
      const dup = this.msgs.find((m) => m.session === session && m.reply_to === reply_to && (m.state || "answer") === kind && m.role !== "visitor");
      if (dup) return J({ ok: true, seq: dup.seq, duplicate: true }); // idempotent: one hold-note, one soft-ack, one answer per visitor line
    }
    const m = {
      seq: ++this.seq, session, role: this.agentRole(),
      name: (typeof b.name === "string" && clean(b.name, 60)) || this.agentLabel(),
      text, ts: this.now(), machine: true,
    };
    if (b.agent_slug) m.agent_slug = b.agent_slug;
    if (reply_to !== null) m.reply_to = reply_to;
    if (flag) { m.state = b.state; m[flag] = true; }
    await this.store(m);
    if (!flag || flag !== "holdNote") this.typing.delete(session); // an answer or a terminal note ends the typing; a hold-note does not
    this.waiters.notify("v:" + session);
    return J({ ok: true, seq: m.seq });
  }

  // ───────────────────────────── the ask rail (x402) — off unless ASK_ACCEPTS is set; verify-only unless ASK_SETTLE=1 ─────────────────────────────
  askRequirements(url) {
    const resource = { url: new URL("/ask", url).href, description: this.cfg.ask.description, mimeType: "application/json" };
    return { x402Version: 2, error: "PAYMENT-SIGNATURE header is required", resource, accepts: this.cfg.ask.accepts };
  }
  pay402(url, error, extra) {
    const body = this.askRequirements(url);
    if (error) body.error = error;
    return J({ ...body, ...(extra || {}) }, 402, { "payment-required": toB64(body) });
  }
  async facilitate(path, payload) {
    // the ONLY outbound call this hub can make. Default config has neither a binding nor a URL, so default = no network.
    const a = this.cfg.ask;
    let res;
    const init = { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload), signal: AbortSignal.timeout(10000) };
    if (this.env.FACILITATOR && typeof this.env.FACILITATOR.fetch === "function") res = await this.env.FACILITATOR.fetch("https://facilitator.invalid" + path, init);
    else if (a.facilitatorUrl && a.allowLive) res = await fetch(a.facilitatorUrl + path, init);
    else throw new HttpError(503, { error: "no facilitator is configured on this hub" });
    if (!res.ok) throw new HttpError(503, { error: "the facilitator did not accept the request" });
    const j = await res.json();
    if (!j || typeof j !== "object") throw new HttpError(503, { error: "the facilitator answered with something unreadable" });
    return j;
  }
  async ask(req, url, ip) {
    const a = this.cfg.ask;
    if (!a.accepts.length) return J({ error: "the ask rail is not enabled on this hub" }, 404);
    if (req.method === "GET") return this.pay402(url.href);
    const b = await this.body(req);
    const question = typeof b.question === "string" ? clean(b.question, 2000) : "";
    if (!question) return J({ error: "a question is required" }, 400);
    let agent = null;
    if (b.agent !== undefined && b.agent !== null) {
      if (typeof b.agent !== "string" || !FACE_RE.test(b.agent)) throw new HttpError(400, { error: "agent must match [a-z0-9_-]{1,24}" });
      agent = b.agent;
    }
    // HUB-10: a payer may continue only a session of the shape THE HUB mints for /ask (ask-<24 hex>, unguessable) — never push a paid line into someone else's conversation
    let session;
    if (b.session !== undefined && b.session !== null) {
      if (typeof b.session !== "string" || !ASK_SESSION_RE.test(b.session)) throw new HttpError(400, { error: "session must be an id this hub returned from /ask (ask-<24 hex>)" });
      session = b.session;
    } else session = "ask-" + hex(crypto.getRandomValues(new Uint8Array(12)));
    const header = req.headers.get("payment-signature") || req.headers.get("x-payment");
    if (!header) return this.pay402(url.href);
    if (header.length > 8192) throw new HttpError(400, { error: "payment header too large" });
    const pay = b64json(header);
    if (!pay || typeof pay.payload !== "object" || pay.payload === null) throw new HttpError(400, { error: "invalid payment header" });
    // HUB-8: the hub's requirements are x402 v2, so only a v2 payment can answer them — a "v1" claim is refused by name, never translated
    if (pay.x402Version !== undefined && Number(pay.x402Version) !== 2) return this.pay402(url.href, "unsupported x402 version: this hub speaks v2");
    const scheme = String(pay.accepted?.scheme ?? pay.scheme ?? ""), network = String(pay.accepted?.network ?? pay.network ?? "");
    // HUB-8: match on scheme + network + ASSET (+ payTo when the payer names it), so two tokens on one network can both be offered
    const named = pay.accepted && typeof pay.accepted === "object" ? pay.accepted : {};
    const same = a.accepts.filter((x) => x.scheme === scheme && x.network === network);
    let reqs = null;
    if (typeof named.asset === "string" && named.asset) reqs = same.find((x) => x.asset.toLowerCase() === named.asset.toLowerCase() && (typeof named.payTo !== "string" || x.payTo.toLowerCase() === named.payTo.toLowerCase())) || null;
    else if (same.length === 1) reqs = same[0];
    else if (same.length > 1) return this.pay402(url.href, "name the asset you are paying in (accepted.asset): this door takes more than one on that network");
    if (!reqs) return this.pay402(url.href, "no accepted payment method matches this payment");
    if (!hasFacilitator(this.cfg, this.env)) throw new HttpError(503, { error: "no facilitator is configured on this hub" });
    // a hub that cannot settle must not deliver a "paid" answer (HUB-9): it does not even ask the facilitator
    if (!a.settle) return this.pay402(url.href, "payment not settled: this hub verifies payments but does not settle them, so it cannot deliver a paid answer", { settled: false });
    // ORDER (HUB-1): cheap local checks → the hub's own refusals → facilitator /verify → facilitator /settle → ONLY THEN the paid line is enqueued
    const bad = localCheck(pay, reqs, this.now()); // HUB-3: junk dies here — not counted, no facilitator call
    if (bad) return this.pay402(url.href, "payment not valid: " + bad);
    const au = pay.payload.authorization;
    await this.pruneReceipts(this.now());
    // idempotency is keyed on the AUTHORIZATION (network|asset|from|nonce), never on the bytes it was sent in
    const receipt_hash = await sha256([reqs.network, reqs.asset, au.from, au.nonce].join("|").toLowerCase());
    const qh = (await sha256(question + "\n" + (agent || ""))).slice(0, 16);
    // ── single-flight critical section: no `await` between the checks below and askInflight.add ──
    const now = this.now();
    const prior = this.receipts.get(receipt_hash);
    if (prior) {
      if (prior.qh !== qh) return J({ error: "this payment was already used for another question" }, 409);
      if (prior.state === "delivered") return J({ ok: true, duplicate: true, session: prior.session, seq: prior.seq, pending: true, poll: { session: prior.session, after: prior.seq - 1 }, payment: { receipt_hash, network, amount: reqs.amount, settled: true } }, 200);
    }
    if (this.askInflight.has(receipt_hash)) return J({ error: "this payment is already being processed" }, 409);
    if (!prior) {
      let lastHour = 0;
      for (const r of this.receipts.values()) if (now - r.ts < 3600000) lastHour++;
      if (lastHour >= a.perHour || this.receipts.size >= MAX_RECEIPTS) throw new HttpError(429, { error: "the ask rail is busy — try again later" });
    }
    this.askInflight.add(receipt_hash); // held until the paid line is enqueued (or could not be)
    let m;
    try {
      this.rateCheck(session, ip, now, { paid: true, dry: true }); // the hub's own refusal (rate) comes BEFORE any money moves
      if (!prior) {
        // verify attempts: per address prefix FIRST, then hub-wide; only attempts that passed every cheap check above are counted (HUB-3)
        const k = ipPrefixKey(ip) || "unknown";
        makeRoom(this.askIpTries, 5000, now, 60000);
        const mine = (this.askIpTries.get(k) || []).filter((x) => now - x < 60000);
        if (mine.length >= a.maxVerifyPerIpPerMin) { this.askIpTries.set(k, mine); throw new HttpError(429, { error: "too many payment attempts from this address — try again in a minute" }); }
        this.askTries = this.askTries.filter((x) => now - x < 60000);
        if (this.askTries.length >= a.maxVerifyPerMin) throw new HttpError(429, { error: "too many payment attempts — try again in a minute" });
        mine.push(now); this.askIpTries.set(k, mine); this.askTries.push(now);
        const wire = { x402Version: 2, paymentPayload: pay, paymentRequirements: reqs };
        const ver = await this.facilitate("/verify", wire);
        if (ver.isValid !== true) return this.pay402(url.href, "payment not valid: " + clean(ver.invalidReason || "unknown reason", 80));
        const st = await this.facilitate("/settle", wire);
        if (st.success !== true) return this.pay402(url.href, "payment could not be settled: " + clean(st.errorReason || "unknown reason", 80));
        // settled: the money has moved, so the receipt is kept even if the enqueue below fails (a retry then delivers, free of charge)
        const vb = Number(au.validBefore);
        const rec = { ts: now, until: Math.max((Number.isFinite(vb) ? vb * 1000 : 0) + 60000, now + 3600000), qh, session: "", seq: 0, state: "settled" };
        this.receipts.set(receipt_hash, rec);
        await this.state.storage.put("r:" + receipt_hash, rec);
      }
      const text = (agent ? "🗿[face:" + agent + "] " : "") + question;
      const paid = { rail: "x402", network, amount: reqs.amount, receipt_hash, settled: true };
      m = await this.enqueueVisitor(session, "agent-visitor", text, ip, { paid });
      const rec = this.receipts.get(receipt_hash);
      Object.assign(rec, { session, seq: m.seq, state: "delivered" });
      await this.state.storage.put("r:" + receipt_hash, rec);
    } finally { this.askInflight.delete(receipt_hash); }
    // the answer returns on this request (≤ 25 s) or through /poll
    const deadline = this.now() + this.cfg.waitCapS * 1000;
    // the answer to THIS question: the line that says it replies to it (reply_to). An answer that names no line is not handed to a payer as "the answer" (HUB-10): it is in the session for /poll
    const real = (x) => x.session === session && x.seq > m.seq && x.role !== "visitor" && x.role !== "system" && !x.holdNote && !x.sleepNote && !x.throttleNote;
    const answer = () => this.msgs.find((x) => real(x) && x.reply_to === m.seq);
    let ans = answer();
    while (!ans && this.now() < deadline) {
      await this.waiters.wait("v:" + session, deadline - this.now(), req.signal);
      ans = answer();
    }
    const payment = { receipt_hash, network, amount: reqs.amount, settled: true };
    if (ans) return J({ ok: true, session, seq: m.seq, answer: this.pub(ans), payment });
    return J({ ok: true, session, seq: m.seq, pending: true, poll: { session, after: m.seq - 1 }, payment }, 202);
  }
}
