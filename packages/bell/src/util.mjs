// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// Small shared helpers for the bell package (zero dependencies). Everything here treats text as DATA.
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

export const SESSION_RE = /^[A-Za-z0-9_.:-]{1,64}$/;
export const SLUG_RE = /^[a-z0-9-]{2,24}$/;
export const FACE_RE = /^[a-z0-9_-]{1,24}$/;
export const HUB_ID_RE = /^[a-z0-9][a-z0-9_-]{0,31}$/;

/** An error with a stable machine-readable `code` (never carries keys or visitor text in its message). */
export class BellError extends Error {
  constructor(code, message, extra) {
    super(message);
    this.name = 'BellError';
    this.code = code;
    if (extra) Object.assign(this, extra);
  }
}

/** Cut to n UTF-16 units without splitting a surrogate pair. */
export function cut(s, n) {
  s = String(s);
  if (s.length <= n) return s;
  const c = s.charCodeAt(n - 1);
  return s.slice(0, c >= 0xd800 && c <= 0xdbff ? n - 1 : n);
}

/** Visitor/agent text is data: drop control characters (keep \n \r \t), cut, trim. */
// eslint-disable-next-line no-control-regex
export const clean = (s, n) => cut(String(s).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, ''), n).trim();

export const sha256hex = (data) => createHash('sha256').update(data).digest('hex');
export const randomHex = (bytes = 16) => randomBytes(bytes).toString('hex');

/** Constant-time string equality (over fixed-size digests, so length differences leak nothing). */
export function safeEqual(a, b) {
  return timingSafeEqual(createHash('sha256').update(String(a)).digest(), createHash('sha256').update(String(b)).digest());
}

/** Deterministic JSON (sorted keys) — the same bytes in the Worker and here, so receipt hashes agree. */
export function stable(v) {
  if (Array.isArray(v)) return '[' + v.map(stable).join(',') + ']';
  if (v && typeof v === 'object') return '{' + Object.keys(v).sort().map((k) => JSON.stringify(k) + ':' + stable(v[k])).join(',') + '}';
  return JSON.stringify(v);
}

export function b64json(s) {
  try {
    const o = JSON.parse(Buffer.from(String(s).replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'));
    return o && typeof o === 'object' && !Array.isArray(o) ? o : null;
  } catch { return null; }
}
export const toB64 = (o) => Buffer.from(JSON.stringify(o), 'utf8').toString('base64');

/**
 * The key a client's network address is limited under (PAʻA HUB-2/3): an IPv4 address as it is, an IPv6 address by its /64 — the unit an
 * attacker owns (any VPS has one), so rotating inside it buys nothing. IPv4-mapped IPv6 is the IPv4 address. Unparseable ⇒ 'x:<text>'.
 * Empty ⇒ '' (the caller decides what "unknown" means).
 */
export function ipPrefixKey(raw) {
  let s = String(raw ?? '').trim().toLowerCase().replace(/^\[|\]$/g, '').replace(/%.*$/, '');
  if (!s) return '';
  const v4 = (t) => { const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(t); return m && m.slice(1).every((x) => Number(x) <= 255) ? m.slice(1).map(Number).join('.') : null; };
  const mapped = /^::ffff:(.+)$/.exec(s);
  if (mapped && v4(mapped[1])) return 'v4:' + v4(mapped[1]);
  if (v4(s)) return 'v4:' + v4(s);
  if (s.includes(':') && /^[0-9a-f:]+$/.test(s) && (s.match(/::/g) || []).length <= 1) {
    const [head, tail] = s.split('::');
    const h = head ? head.split(':') : [], t = tail === undefined ? null : tail ? tail.split(':') : [];
    const groups = t === null ? h : [...h, ...Array(Math.max(0, 8 - h.length - t.length)).fill('0'), ...t];
    if (groups.length === 8 && groups.every((g) => g.length >= 1 && g.length <= 4)) {
      const g = groups.map((x) => x.padStart(4, '0'));
      if (g.slice(0, 5).every((x) => x === '0000') && g[5] === 'ffff') { // ::ffff:c000:0201 — an IPv4 address in hex clothes
        const a = parseInt(g[6], 16), b = parseInt(g[7], 16);
        return `v4:${a >> 8}.${a & 255}.${b >> 8}.${b & 255}`;
      }
      return 'v6:' + g.slice(0, 4).join(':');
    }
  }
  return 'x:' + s.slice(0, 64);
}

/**
 * Make room in a bounded table of per-key hit lists before a NEW key is added (PAʻA HUB-2: never clear() the whole table — that is a reset button
 * for an offender). Expired keys go first; if it is still full, the key with the FEWEST hits goes: an offender is remembered, a one-off is not.
 */
export function makeRoom(table, max, t, spanMs) {
  if (table.size < max) return;
  for (const [k, v] of table) if (!v.length || t - v[v.length - 1] >= spanMs) table.delete(k);
  if (table.size < max) return;
  let worst = null, least = Infinity;
  for (const [k, v] of table) if (v.length < least) { least = v.length; worst = k; }
  if (worst !== null) table.delete(worst);
}

/**
 * The output guard (PAʻA HUB-7): does a reply carry a secret — the hub key, or an owner-listed canary — in any of its usual disguises?
 * Compared after NFKC, case-folding and dropping every character that is not a letter or digit (so zero-width characters, soft hyphens, bidi marks, spaces,
 * dashes and fullwidth forms change nothing), and also as hex and as base64 (standard or URL-safe, at every one of the three byte alignments).
 * Secrets shorter than 8 characters are ignored (they would match innocent words). Defence in depth: the agent never holds the hub key in its context.
 */
export function createGuard(secrets) {
  const squash = (x) => String(x).normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
  const bytesOf = (x) => new TextEncoder().encode(String(x));
  const hexOf = (b) => [...b].map((v) => v.toString(16).padStart(2, '0')).join('');
  const needles = { flat: [], b64: [] };
  for (const raw of (secrets || []).slice(0, 17)) {
    const str = String(raw ?? '');
    if (str.length < 8 || str.length > 512) continue;
    const bytes = bytesOf(str);
    const sq = squash(str);
    if (sq.length >= 8) needles.flat.push(sq);
    needles.flat.push(hexOf(bytes));
    for (const sh of [0, 1, 2]) { // the secret may start at any byte offset inside a base64 stream
      const padded = new Uint8Array(sh + bytes.length); padded.set(bytes, sh);
      let bin = ''; for (const v of padded) bin += String.fromCharCode(v);
      const from = Math.ceil((8 * sh) / 6), to = Math.floor((8 * (sh + bytes.length)) / 6);
      if (to - from >= 8) needles.b64.push(btoa(bin).replace(/=+$/, '').slice(from, to));
    }
  }
  return {
    active: needles.flat.length > 0,
    leaks(text) {
      const t = String(text ?? '');
      const flat = squash(t);
      if (needles.flat.some((n) => flat.includes(n))) return true;
      const kept = t.normalize('NFKC').replace(/[\p{Cf}\s]/gu, '').replace(/-/g, '+').replace(/_/g, '/').replace(/=+/g, '');
      return needles.b64.some((n) => kept.includes(n));
    },
  };
}

/**
 * Is this command-line argument a secret-bearing OPTION (--passphrase, --password, --token, --secret, --key, --api-key, --seed, --mnemonic, --credentials, -p …)?
 * → the KIND of secret it names ("passphrase", "key" …) — never the argument itself, never its value — or null. Secrets never travel in argv (law L2): a CLI calls this on
 * EVERY argument before it reads a command, and refuses (exit 3) with a message that names only the kind. The name is folded first (NFKC, case, invisible characters, typographic
 * dashes), so `--PASSPHRASE=…`, a fullwidth `--ｐａｓｓｐｈｒａｓｅ`, an em-dash `—passphrase` and `--pass<ZWSP>phrase` are all caught; a single-letter `-p -k -t -s -w` is read as
 * password/key/token/secret. `--key-file` — a PATH to a 0600 file — is the one sanctioned spelling and is not secret-bearing.
 */
const SECRET_NAME = /passphras|passw|passcode|secret|token|credential|mnemonic|seed|private|api[-_]?key|key/;
const SECRET_KIND = { passphras: 'passphrase', passw: 'password', credential: 'credentials', private: 'private key' };
export function secretFlag(arg) {
  const s = String(arg ?? '').normalize('NFKC').replace(/[\p{Cf}\s]/gu, '');
  const m = /^[-‐-―−]{1,2}([^=]*)/u.exec(s);
  if (!m) return null;
  const name = m[1].toLowerCase();
  if (name === 'key-file' || name === 'keyfile') return null;
  const hit = SECRET_NAME.exec(name);
  if (hit) return SECRET_KIND[hit[0]] ?? (/^api/.test(hit[0]) ? 'api key' : hit[0]);
  if (name.length === 1 && 'pktsw'.includes(name)) return { p: 'password or passphrase', k: 'key', t: 'token', s: 'secret', w: 'password' }[name];
  return null;
}
/** the refusal every CLI prints for it (exit 3): the kind, a reason, the way out — and nothing the user typed */
export const secretFlagMessage = (kind) => `refusing a secret-style option (${kind}): secrets never travel in arguments — put the key in a 0600 file and pass --key-file`;

/** A literal loopback address only (127.0.0.0/8 or ::1). Names such as "localhost" are NOT trusted: a hosts file can point them anywhere. */
export function isLoopbackHost(h) {
  h = String(h ?? '').replace(/^\[|\]$/g, '');
  if (h === '::1') return true;
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(h);
  if (!m) return false;
  const o = m.slice(1).map(Number);
  return o.every((x) => x >= 0 && x <= 255) && o[0] === 127;
}

/** A bell may carry its key over https, or over plain http only to a literal loopback host. */
export function isSafeHubUrl(u) {
  let x;
  try { x = new URL(u); } catch { return false; }
  if (x.username || x.password || x.hash) return false;
  if (x.protocol === 'https:') return true;
  return x.protocol === 'http:' && isLoopbackHost(x.hostname);
}

export const sleep = (ms, signal) => new Promise((resolve) => {
  if (signal?.aborted) return resolve();
  const t = setTimeout(done, ms);
  function done() { clearTimeout(t); signal?.removeEventListener('abort', done); resolve(); }
  signal?.addEventListener('abort', done, { once: true });
});

/** Keyed waiters that clean up after themselves (no leak of one resolver per timed-out poll). */
export class Waiters {
  constructor() { this.m = new Map(); }
  wait(key, ms, signal) {
    return new Promise((resolve) => {
      if (signal?.aborted) return resolve();
      let set = this.m.get(key);
      if (!set) this.m.set(key, (set = new Set()));
      const w = {};
      w.done = () => {
        clearTimeout(w.t);
        set.delete(w);
        if (!set.size && this.m.get(key) === set) this.m.delete(key);
        signal?.removeEventListener('abort', w.done);
        resolve();
      };
      w.t = setTimeout(w.done, ms);
      set.add(w);
      signal?.addEventListener('abort', w.done, { once: true });
    });
  }
  notify(key) { const s = this.m.get(key); if (s) for (const w of [...s]) w.done(); }
  notifyAll() { for (const k of [...this.m.keys()]) this.notify(k); }
  get size() { let n = 0; for (const s of this.m.values()) n += s.size; return n; }
}
