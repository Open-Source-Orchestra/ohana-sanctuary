#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// swarm-x402 — the steward pays rent for its own memory: the OWNER's tool to buy a Swarm postage stamp and upload ONE ciphertext capsule through the
// Datafund Provenance Gateway (a third party, ALPHA, real money), paying over x402 with USDC on Base. Written by machines of the ʻohana; run by a human.
// It is NOT run by the kit, by a test or by an agent on its own: paying needs the owner's funded payer key and two explicit mainnet signals.
//
//   node tools/swarm-x402.mjs quote  --depth 18 --hours 720 [--bytes N]              keyless: GET /api/v1/pricing + the 402 challenge of an unpaid stamp request
//   node tools/swarm-x402.mjs check  --stamp <batchID>                                keyless: GET /api/v1/stamps/<id>/check  (exit 0 only when can_upload is true)
//   node tools/swarm-x402.mjs verify --ref <reference> --sha256 <hex>                 keyless, INDEPENDENT read: GET https://api.gateway.ethswarm.org/bzz/<ref>/
//   node tools/swarm-x402.mjs resolve --nonce 0x<64 hex>                              keyless: authorizationState(from, nonce) on Base through TWO RPCs (and the tx receipt)
//   node tools/swarm-x402.mjs ledger                                                  today's spend, receipts, anything unresolved (reads the ledger only)
//   OHANA_MAINNET=1 OHANA_X402_KEY_FILE=/abs/0600-file node tools/swarm-x402.mjs stamp  --depth 18 --hours 720 --max-usd 1 --i-mean-mainnet [--label L]
//   OHANA_MAINNET=1 OHANA_X402_KEY_FILE=/abs/0600-file node tools/swarm-x402.mjs upload --stamp <batchID> --file <path> --max-usd 0.05 --i-mean-mainnet [--type T]
//   (--gateway / --reader / --rpc point a run at a loopback fake in the tests; a real run never needs them)
//
// Laws: paying needs `--i-mean-mainnet` AND OHANA_MAINNET=1 (the hcs-anchor / filecoin-live double lock, L16/L19); without both only the keyless reads run.
// The payer key comes from a 0600 FILE named in OHANA_X402_KEY_FILE — never argv, never printed, never in an error (L2). Caps IN CODE: one payment ≤ --max-usd and
// never above $2; one UTC day ≤ $5, counted in a 0600 append-only ledger next to the key file (every signed authorization counts until `resolve` proves on-chain that
// its nonce was never used and its validBefore has passed); a file named PAUSE next to the key stops every command; an unresolved outcome stops every payment.
// What is signed comes ONLY from the gateway's 402 and must match the pins below (Base mainnet 8453, USDC, the gateway's payTo, the EIP-712 domain) — any mismatch
// refuses before a signature exists. Every payment writes a receipt line: time, endpoint, amount, payTo, nonce, the settlement tx from X-PAYMENT-RESPONSE, the
// batch / reference returned.
// Facts this relies on, read on 5 Dec 2026 from the gateway's MIT source at the commit its /health reports (github.com/datafund/swarm_connect f35ed5f):
// app/x402/payment_headers.py (v1 pays with `X-PAYMENT`, v2 with `PAYMENT-SIGNATURE`; this gateway accepts v1), app/x402/middleware.py (settlement after the work,
// proof in `X-PAYMENT-RESPONSE` = base64 JSON {success, errorReason, transaction, network, payer}; 502 PAYMENT_SETTLEMENT_UNKNOWN with X-Payment-Status:
// settlement_unknown), app/x402/dependency.py (validAfter must be in the past; at least 120 s before validBefore — AUTHORIZATION_MIN_REMAINING_SECONDS),
// app/x402/idempotency.py (`Idempotency-Key`: a retry with the same key is answered from the first result and the new payment is never settled), README
// (400 STAMP_COST_EXCEEDS_LIMIT, 429 DAILY_SPEND_BUDGET_EXHAUSTED: refused, not charged; free tier `X-Payment-Mode: free`), ALPHA_NOTICE.md (real money, no refunds,
// "set a per-payment cap in your client"). EIP-3009 `authorizationState(address,bytes32) returns (bool)`: https://eips.ethereum.org/EIPS/eip-3009 .
// "settled" is never the gateway's word alone (PAʻA round 2, X1): a payment is `settled` in the ledger only after the machine reads Base ITSELF through two public
// RPCs that must agree — the settlement tx receipt with status 1 AND a USDC Transfer(from = the payer, to = the pinned payTo, value = the signed amount) log, AND
// authorizationState(payer, nonce) == true. Anything less is `unverified`: it is never printed as settled, never offered for anchoring, and stops every payment
// until `resolve`. A redirect is refused (fetch `redirect: 'error'`), so a 402 or a payment never follows the gateway to another host. After a `refused`,
// `unknown` or `unverified` outcome the same resource is not signed for again until the LATER of 5 minutes and that authorization's validBefore + 60 s
// (`cooldown_until`, written in the 0600 ledger), unless `resolve` cleared it on chain (X2, PAʻA rounds 2 + 3).
// Exit codes: 0 ok · 1 failed · 2 usage · 3 refused by a law or a cap (nothing signed or sent) · 4 the gateway refused (it says nothing was charged) · 5 outcome UNKNOWN or UNVERIFIED (run resolve).
import { readFileSync, lstatSync, existsSync, openSync, writeSync, fsyncSync, closeSync, unlinkSync } from 'node:fs';
import { randomBytes, createHash, randomUUID } from 'node:crypto';
import { dirname, isAbsolute, join, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildTransferWithAuthorizationTypedData, eip3009Digest } from '../packages/gift-rail/src/eip712.mjs';
import { makeAuthorization, toWirePayload, normalizePayment } from '../packages/gift-rail/src/x402.mjs';
import { isAddress, toChecksumAddress } from '../packages/gift-rail/src/address.mjs';
import { bytesToHex } from '../packages/gift-rail/src/bytes.mjs';
import { recoverAddress } from '../packages/gift-rail/src/secp256k1.mjs';
import { selector } from '../packages/gift-rail/src/evm.mjs';
import { keccak256Hex } from '../packages/gift-rail/src/keccak.mjs';
import { createPayer } from './lib/payer-signer.mjs';

/** What a payment may be for. Anything a 402 says that differs from these is refused before anything is signed. */
export const PINS = Object.freeze({
  gateway: 'https://provenance-gateway.datafund.io',  // README homepage of github.com/datafund/swarm_connect; /health version 0.831.f35ed5f (5 Dec 2026)
  reader: 'https://api.gateway.ethswarm.org',          // the Swarm Foundation's public gateway: the INDEPENDENT read (not the gateway that was paid)
  rpcs: Object.freeze(['https://mainnet.base.org', 'https://base-rpc.publicnode.com']), // TWO public Base RPCs that must agree (Base's own: the kit's registry
                                                       // checks, packages/gift-rail/registry/chains.json; PublicNode's: keyless, read 5 Dec 2026)
  v1Network: 'base', caip2: 'eip155:8453', chainId: 8453,
  asset: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913', // USDC on Base — https://developers.circle.com/stablecoins/usdc-contract-addresses (registry: source_url)
  eip712: Object.freeze({ name: 'USD Coin', version: '2' }), // the token's EIP-712 domain (registry eip712 + the 402's `extra`, 5 Dec 2026)
  payTo: '0xCa0fbF30fedb87dCC991AaD16f0168aD0dd959a1', // the gateway's pay_to — live GET /api/v1/pricing 5 Dec 2026 16:13Z and the 402 of 18:2xZ
});
export const HARD_MAX_ATOMIC = 2_000_000n;   // $2.00: no single payment above this, whatever --max-usd says
export const DAILY_MAX_ATOMIC = 5_000_000n;  // $5.00 per UTC day
export const MIN_REMAINING_S = 120;          // the gateway's AUTHORIZATION_MIN_REMAINING_SECONDS
export const MAX_TIMEOUT_S = 600;            // a 402 asking for a longer-lived authorization is refused
export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024; // the gateway's default upload cap
export const LEDGER_NAME = 'swarm-x402-ledger.jsonl';
export const COOLDOWN_MS = 5 * 60 * 1000;    // X2: after refused / unknown / unverified, the same resource waits at least 5 minutes (or a resolve) …
export const COOLDOWN_GRACE_S = 60;          // … and until that authorization's validBefore + 60 s, whichever is LATER (PAʻA round 3)
/** X2: when a refused / unknown / unverified authorization stops cooling its resource — the LATER of 5 minutes after the outcome and validBefore + 60 s */
export const cooldownEnd = (tMs, validBefore) => Math.max(tMs + COOLDOWN_MS, (Number(validBefore) + COOLDOWN_GRACE_S) * 1000);
export const VERIFY_TRIES = 6;               // the receipt may lag behind the gateway's answer: up to 6 reads, 5 s apart, then `unverified`
export const VERIFY_WAIT_MS = 5000;
export const TRANSFER_TOPIC = keccak256Hex(new TextEncoder().encode('Transfer(address,address,uint256)')); // ERC-20 Transfer event, derived (never typed)
export const UNKNOWN_CODES = new Set(['PAYMENT_SETTLEMENT_UNKNOWN', 'PAYMENT_AUTHORIZATION_OUTCOME_UNKNOWN', 'IDEMPOTENCY_KEY_SETTLEMENT_UNKNOWN', 'IDEMPOTENCY_KEY_SETTLED_PENDING',
  'IDEMPOTENCY_KEY_DELIVERED_NOT_STORED', 'IDEMPOTENCY_KEY_IN_PROGRESS', 'PAYMENT_SETTLEMENT_IN_PROGRESS', 'PAYMENT_STATE_UNAVAILABLE', 'DELIVERY_FAILED_AFTER_PAYMENT', 'PAYMENT_SETTLEMENT_UNAVAILABLE']);
const BY = 'swarm-x402 (a tool written by machines of the ʻohana, run by its owner)';
export const USAGE = 'usage: node tools/swarm-x402.mjs quote --depth D --hours H [--bytes N] | check --stamp ID | verify --ref R --sha256 HEX | resolve --nonce 0x… | ledger\n'
  + '       OHANA_MAINNET=1 OHANA_X402_KEY_FILE=<abs 0600 file> node tools/swarm-x402.mjs stamp --depth D --hours H --max-usd X --i-mean-mainnet [--label L]\n'
  + '       OHANA_MAINNET=1 OHANA_X402_KEY_FILE=<abs 0600 file> node tools/swarm-x402.mjs upload --stamp ID --file F --max-usd X --i-mean-mainnet [--type T]';

export class ToolError extends Error { constructor(exit, message) { super(message); this.exit = exit; } }
const refuse = (m) => new ToolError(3, 'refused: ' + m);

// ───────────────────────────────────────── argv ─────────────────────────────────────────
const COMMANDS = {
  quote: ['--depth', '--hours', '--bytes', '--label', '--gateway'],
  check: ['--stamp', '--gateway'],
  verify: ['--ref', '--sha256', '--reader'],
  resolve: ['--nonce', '--rpc'],
  ledger: [],
  stamp: ['--depth', '--hours', '--label', '--max-usd', '--i-mean-mainnet', '--gateway', '--rpc'],
  upload: ['--stamp', '--file', '--type', '--max-usd', '--i-mean-mainnet', '--gateway', '--rpc'],
};
const BOOL = new Set(['--i-mean-mainnet', '--help']);
const SECRET_FLAG = /^--?(?:key|private-key|privatekey|api-key|apikey|secret|seed|mnemonic|passphrase|password|token|wallet-key|payer-key)(?:=|$)/i;
const KEY_SHAPE = /^(?:0x)?[0-9a-fA-F]{64}$/;
const HEX_VALUE_FLAGS = new Set(['--stamp', '--ref', '--sha256', '--nonce']); // public identifiers that are 64 hex by nature

/** argv → { cmd, opts }. A secret-looking flag or a key-shaped argument anywhere else is refused (exit 3) and NEVER echoed. */
export function parseArgs(argv) {
  const args = argv.map(String);
  args.forEach((a, i) => { if (SECRET_FLAG.test(a)) throw refuse(`argument #${i + 1} looks like a secret flag — the payer key comes from the 0600 file named by OHANA_X402_KEY_FILE, never from argv (law L2)`); });
  const cmd = args[0];
  if (cmd === '--help' || cmd === undefined) return { cmd: 'help', opts: {} };
  if (KEY_SHAPE.test(cmd)) throw refuse('argument #1 looks like a key — keys never travel in argv (law L2)');
  if (!Object.hasOwn(COMMANDS, cmd)) throw new ToolError(2, `unknown command #1\n${USAGE}`);
  const opts = {};
  for (let i = 1; i < args.length; i++) {
    const a = args[i];
    if (KEY_SHAPE.test(a)) throw refuse(`argument #${i + 1} looks like a key — keys never travel in argv (law L2)`);
    if (a === '--help') return { cmd: 'help', opts: {} };
    if (!COMMANDS[cmd].includes(a)) throw new ToolError(2, `unknown argument #${i + 1} for ${cmd}\n${USAGE}`);
    if (BOOL.has(a)) { opts[a.slice(2)] = true; continue; }
    const v = args[i + 1];
    if (v === undefined || v.startsWith('--')) throw new ToolError(2, `${a} needs a value\n${USAGE}`);
    if (KEY_SHAPE.test(v) && !HEX_VALUE_FLAGS.has(a)) throw refuse(`argument #${i + 2} looks like a key — keys never travel in argv (law L2)`);
    opts[a.slice(2)] = v; i += 1;
  }
  return { cmd, opts };
}

const int = (v, name, lo, hi) => { if (!/^\d{1,9}$/.test(String(v ?? ''))) throw new ToolError(2, `--${name} needs a whole number`); const n = Number(v); if (n < lo || n > hi) throw new ToolError(2, `--${name} must be ${lo}…${hi}`); return n; };
/** "$" text → atomic USDC units (6 decimals), exactly — no floating point anywhere near money. */
export function usdToAtomic(text) {
  const m = /^(\d{1,4})(?:\.(\d{1,6}))?$/.exec(String(text ?? ''));
  if (!m) throw new ToolError(2, '--max-usd needs a dollar amount like 1 or 0.05 (at most 6 decimals)');
  return BigInt(m[1]) * 1_000_000n + BigInt((m[2] || '').padEnd(6, '0'));
}
export const atomicToUsd = (a) => { const s = BigInt(a).toString().padStart(7, '0'); return `$${s.slice(0, -6)}.${s.slice(-6)}`; };
const hex64 = (v, name) => { const s = String(v ?? '').replace(/^0x/i, ''); if (!/^[0-9a-fA-F]{64}$/.test(s)) throw new ToolError(2, `--${name} needs 64 hex characters`); return s.toLowerCase(); };
/** --rpc A,B → exactly two distinct RPC origins (default: the pinned two) */
export function rpcPair(v) {
  if (v === undefined) return [...PINS.rpcs];
  const list = String(v).split(',').map((x) => baseUrl(x.trim(), undefined, 'rpc'));
  if (list.length !== 2 || list[0] === list[1]) throw new ToolError(2, '--rpc needs two different RPC URLs, comma-separated (they must agree)');
  return list;
}
/** an endpoint override: https anywhere, plain http only on this machine (the tests' loopback fakes) */
export function baseUrl(v, fallback, name) {
  if (v === undefined) return fallback;
  let u;
  try { u = new URL(String(v)); } catch { throw new ToolError(2, `--${name} needs a URL`); }
  const loop = u.hostname === '127.0.0.1' || u.hostname === 'localhost' || u.hostname === '[::1]';
  if (!(u.protocol === 'https:' || (u.protocol === 'http:' && loop))) throw refuse(`--${name} must be https (plain http only on this machine)`);
  return u.origin;
}

// ───────────────────────────────────────── the 402 ─────────────────────────────────────────
const b64json = (text) => JSON.parse(Buffer.from(String(text), 'base64').toString('utf8'));
const same = (a, b) => typeof a === 'string' && typeof b === 'string' && a.toLowerCase() === b.toLowerCase();

/**
 * Read a 402 answer (v1 JSON body, optional v2 `payment-required` header) and judge it against the pins and the caps. Pure.
 * → { ok, checks: [{ ok, what }], entry (the v1 accepts[] entry), amount: bigint, timeout }
 */
export function judgeChallenge({ status, body, v2Header, gatewayOrigin, path, capAtomic }) {
  const checks = [];
  const c = (ok, what) => { checks.push({ ok: Boolean(ok), what }); return Boolean(ok); };
  let entry = null; let amount = null; let timeout = null;
  if (c(status === 402, `the gateway answered 402 Payment Required (got ${status})`) && c(body && body.x402Version === 1 && Array.isArray(body.accepts), 'an x402 v1 body with accepts[]')) {
    const exact = body.accepts.filter((a) => a && a.scheme === 'exact' && a.network === PINS.v1Network);
    c(exact.length === 1, `exactly one "exact" offer on ${PINS.v1Network} (Base mainnet, chain ${PINS.chainId}) — offered: ${body.accepts.map((a) => `${a?.scheme}/${a?.network}`).join(', ') || 'none'}`);
    entry = exact.length === 1 ? exact[0] : null;
    if (entry) {
      c(same(entry.asset, PINS.asset) && isAddress(entry.asset), `asset is USDC on Base ${PINS.asset}`);
      c(same(entry.payTo, PINS.payTo) && isAddress(entry.payTo), `payTo is the gateway's pinned address ${PINS.payTo}`);
      c(entry.extra && entry.extra.name === PINS.eip712.name && entry.extra.version === PINS.eip712.version, `EIP-712 domain "${PINS.eip712.name}" version ${PINS.eip712.version}`);
      const amt = typeof entry.maxAmountRequired === 'string' && /^[1-9]\d{0,17}$/.test(entry.maxAmountRequired) ? BigInt(entry.maxAmountRequired) : null;
      if (c(amt !== null, 'a positive whole amount in USDC units')) {
        amount = amt;
        c(amt <= HARD_MAX_ATOMIC, `${atomicToUsd(amt)} is within the hard cap ${atomicToUsd(HARD_MAX_ATOMIC)} per payment`);
        if (capAtomic !== undefined) c(amt <= capAtomic, `${atomicToUsd(amt)} is within --max-usd ${atomicToUsd(capAtomic)}`);
      }
      timeout = Number.isInteger(entry.maxTimeoutSeconds) ? entry.maxTimeoutSeconds : null;
      c(timeout !== null && timeout > MIN_REMAINING_S && timeout <= MAX_TIMEOUT_S, `maxTimeoutSeconds ${entry.maxTimeoutSeconds} is in (${MIN_REMAINING_S}, ${MAX_TIMEOUT_S}]`);
      let res = null; try { res = new URL(String(entry.resource)); } catch { /* judged below */ }
      c(res && res.origin === gatewayOrigin && res.pathname.replace(/\/+$/, '') === path.replace(/\/+$/, ''), `the resource is the request we made (${path} on ${gatewayOrigin})`);
      if (v2Header) {
        let v2 = null; try { v2 = b64json(v2Header); } catch { /* judged below */ }
        const a2 = v2 && Array.isArray(v2.accepts) ? v2.accepts.find((a) => a && a.scheme === 'exact' && a.network === PINS.caip2) : null;
        c(v2 && v2.x402Version === 2 && a2 && String(a2.amount) === entry.maxAmountRequired && same(a2.payTo, entry.payTo) && same(a2.asset, entry.asset),
          'the v2 payment-required header says the same amount, payTo and asset as the v1 body');
      }
    }
  }
  return { ok: checks.every((x) => x.ok), checks, entry, amount, timeout };
}

/** Sign the v1 `X-PAYMENT` for a judged entry. Everything signed comes from the entry; the domain comes from the PINS it was checked against. */
export function buildPayment({ payer, entry, nowSec, nonce }) {
  const authorization = makeAuthorization({ from: payer.address, to: entry.payTo, amount: entry.maxAmountRequired, nowSec, timeoutSec: entry.maxTimeoutSeconds, nonce });
  const domain = { name: PINS.eip712.name, version: PINS.eip712.version, chainId: PINS.chainId, verifyingContract: toChecksumAddress(PINS.asset) };
  const signature = payer.signTypedData(buildTransferWithAuthorizationTypedData({ domain, message: authorization }));
  const payload = toWirePayload({ version: 1, v1Network: PINS.v1Network, authorization, signature });
  // the kit's own verifier must accept what we are about to send (fail closed): shape, network, amount — and the signature recovers to the payer
  const n = normalizePayment(payload, entry, { aliases: { [PINS.v1Network]: PINS.caip2 } });
  if (!n.ok) throw new ToolError(1, `self-check failed (${n.reason}); nothing was sent`);
  if (n.authorization.value !== BigInt(entry.maxAmountRequired) || !same(n.authorization.to, entry.payTo)) throw new ToolError(1, 'self-check failed (amount or payee); nothing was sent');
  const back = recoverAddress(eip3009Digest({ domain, message: authorization }), signature, { strictLowS: true });
  if (!same(back, payer.address)) throw new ToolError(1, 'self-check failed (the signature does not recover to the payer); nothing was sent');
  return { header: Buffer.from(JSON.stringify(payload), 'utf8').toString('base64'), authorization, signature };
}

// ───────────────────────────────────────── key · pause · ledger · lock ─────────────────────────────────────────
function keyPath(env) {
  const p = env.OHANA_X402_KEY_FILE;
  if (typeof p !== 'string' || p === '') throw refuse('name the payer key FILE in OHANA_X402_KEY_FILE (a 0600 file holding 0x + 64 hex); keys never travel in argv (law L2)');
  if (!isAbsolute(p)) throw refuse('OHANA_X402_KEY_FILE must be an absolute path');
  return p;
}
/** The payer key: a regular file (not a link), mode 0600 or stricter, holding 0x + 64 hex. Never printed; errors never quote it. */
export function readKeyFile(env) {
  const p = keyPath(env);
  let st;
  try { st = lstatSync(p); } catch { throw refuse('the key file named in OHANA_X402_KEY_FILE cannot be read'); }
  if (!st.isFile()) throw refuse('the key file must be a regular file (not a link, not a folder)');
  if ((st.mode & 0o077) !== 0) throw refuse(`the key file is readable by others (mode ${(st.mode & 0o777).toString(8)}); chmod 600 it first (law L2)`);
  const text = readFileSync(p, 'utf8').trim();
  if (!/^0x[0-9a-fA-F]{64}$/.test(text)) throw refuse('the key file does not hold one 0x-prefixed 64-hex key (its content is not shown)');
  return text;
}
const pauseFile = (env) => join(dirname(keyPath(env)), 'PAUSE');
const ledgerFile = (env) => join(dirname(keyPath(env)), LEDGER_NAME);

export function readLedger(path) {
  if (!existsSync(path)) return [];
  const st = lstatSync(path);
  if (!st.isFile() || (st.mode & 0o077) !== 0) throw refuse(`the ledger ${LEDGER_NAME} must be a regular 0600 file`);
  const lines = readFileSync(path, 'utf8').split('\n').filter((l) => l.trim() !== '');
  return lines.map((l, i) => { try { return JSON.parse(l); } catch { throw refuse(`ledger line ${i + 1} is not JSON — fix it by hand before paying again`); } });
}
function appendLine(path, row) {
  // an outcome that cools its resource carries the moment the cooling ends, written down (X2): a later run reads it back, it does not recompute it
  if (COOLING(row.status) && row.valid_before !== undefined) row = { ...row, cooldown_until: new Date(cooldownEnd(Date.parse(row.t), row.valid_before)).toISOString() };
  const fd = openSync(path, 'a', 0o600);
  try { writeSync(fd, JSON.stringify(row) + '\n'); fsyncSync(fd); } finally { closeSync(fd); }
}
/** latest row per nonce (the ledger only ever appends; a later row is the newer status of the same authorization) */
export function latestByNonce(rows) {
  const m = new Map();
  for (const r of rows) if (r && typeof r.nonce === 'string') m.set(r.nonce, { ...(m.get(r.nonce) || {}), ...r });
  return [...m.values()];
}
const COUNTED = (s) => s !== 'expired-unused';
const OPEN = (s) => s === 'sent' || s === 'unknown' || s === 'unverified';
const COOLING = (s) => s === 'refused' || s === 'unknown' || s === 'unverified';
/** X2: the moment a cooling row stops cooling — its recorded cooldown_until, else computed; unreadable → NaN → still cooling (fail closed) */
export const coolingUntil = (r) => (typeof r.cooldown_until === 'string' ? Date.parse(r.cooldown_until) : cooldownEnd(Date.parse(r.t), r.valid_before));
/** X2: the latest refused / unknown / unverified authorization for this resource that is still cooling (a resolve replaces its status and clears it) */
export function cooling(rows, endpoint, nowMs) {
  return latestByNonce(rows).find((r) => r.endpoint === endpoint && COOLING(r.status) && !(nowMs >= coolingUntil(r))) || null;
}
export function spentOn(rows, day) { return latestByNonce(rows).filter((r) => r.day === day && COUNTED(r.status)).reduce((a, r) => a + BigInt(r.amount_atomic || '0'), 0n); }
export function unresolved(rows) { return latestByNonce(rows).filter((r) => OPEN(r.status)); }

function takeLock(dir) {
  const p = join(dir, 'swarm-x402.lock');
  try { closeSync(openSync(p, 'wx', 0o600)); } catch { throw refuse(`another swarm-x402 run holds ${basename(p)} next to the key; if no run is going, check the ledger, then delete that file by hand`); }
  return () => { try { unlinkSync(p); } catch { /* already gone */ } };
}

// ───────────────────────────────────────── HTTP ─────────────────────────────────────────
async function getJson(fetchFn, url, init = {}, ms = 30_000) {
  const res = await fetchFn(url, { redirect: 'error', ...init, signal: AbortSignal.timeout(ms) }); // a redirect is an error, never followed (X1)
  const text = await res.text();
  let body = null; try { body = text ? JSON.parse(text) : null; } catch { body = null; }
  return { status: res.status, headers: res.headers, body, text };
}
const codeOf = (r) => (r.body && (r.body.code || (r.body.detail && r.body.detail.code))) || null;

// ───────────────────────────────────────── the chain, read twice ─────────────────────────────────────────
const UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36 ohana-sanctuary-swarm-x402/read-only';
async function rpcCall(ctx, url, method, params) {
  const r = await getJson(ctx.fetch, url, { method: 'POST', headers: { 'content-type': 'application/json', 'user-agent': UA }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) }, 20_000);
  if (r.status !== 200 || !r.body || !('result' in r.body)) throw new Error(`${method}: HTTP ${r.status}${r.body && r.body.error ? ' ' + String(r.body.error.message).slice(0, 80) : ''}`);
  return r.body.result;
}
const word = (addr) => '0x' + String(addr).slice(2).toLowerCase().padStart(64, '0');
async function authorizationUsed(ctx, url, from, nonce) {
  const data = selector('authorizationState(address,bytes32)') + word(from).slice(2) + nonce.slice(2);
  const out = await rpcCall(ctx, url, 'eth_call', [{ to: toChecksumAddress(PINS.asset), data }, 'latest']);
  if (typeof out !== 'string' || !/^0x[0-9a-fA-F]{64}$/.test(out)) throw new Error('authorizationState: not one word');
  return BigInt(out) === 1n;
}
/** ONE RPC's verdict on a settlement: → { ok, why, block, blockHash } — status 1, the exact USDC Transfer log, the nonce used */
export async function settlementOn(ctx, url, args) {
  try { return await settlementOnUnsafe(ctx, url, args); } catch (e) { return { ok: false, why: `unreadable answer (${String(e && e.message || e).slice(0, 80)})` }; }
}
async function settlementOnUnsafe(ctx, url, { tx, from, to, amount, nonce }) {
  let rc;
  try { rc = await rpcCall(ctx, url, 'eth_getTransactionReceipt', [tx]); } catch (e) { return { ok: false, why: `no answer (${e.message})` }; }
  if (!rc || typeof rc !== 'object') return { ok: false, why: 'no receipt for this transaction' };
  if (String(rc.transactionHash).toLowerCase() !== tx.toLowerCase()) return { ok: false, why: 'the receipt is for another transaction' };
  if (rc.status !== '0x1') return { ok: false, why: `status ${rc.status} (not 1)` };
  const logs = Array.isArray(rc.logs) ? rc.logs : [];
  const hit = logs.find((l) => l && same(l.address, PINS.asset) && Array.isArray(l.topics) && l.topics.length === 3 && String(l.topics[0]).toLowerCase() === TRANSFER_TOPIC
    && String(l.topics[1]).toLowerCase() === word(from) && String(l.topics[2]).toLowerCase() === word(to) && typeof l.data === 'string' && /^0x[0-9a-fA-F]{1,64}$/.test(l.data) && BigInt(l.data) === BigInt(amount));
  if (!hit) return { ok: false, why: 'no USDC Transfer(payer → pinned payTo, signed amount) in the receipt' };
  let used;
  try { used = await authorizationUsed(ctx, url, from, nonce); } catch (e) { return { ok: false, why: `authorizationState: ${e.message}` }; }
  if (!used) return { ok: false, why: 'authorizationState(payer, nonce) is false' };
  return { ok: true, why: 'ok', block: String(BigInt(rc.blockNumber)), blockHash: String(rc.blockHash).toLowerCase() };
}
/** both RPCs, retried while the receipt may still be on its way: → { ok, why, block, rpcs } — they must each pass AND agree on the block */
export async function verifySettlement(ctx, rpcs, args, tries = VERIFY_TRIES) {
  let last = 'not read';
  for (let i = 0; i < tries; i++) {
    if (i > 0) await ctx.sleep(VERIFY_WAIT_MS);
    const [a, b] = await Promise.all(rpcs.map((u) => settlementOn(ctx, u, args)));
    if (a.ok && b.ok && a.block === b.block && a.blockHash === b.blockHash) return { ok: true, why: 'ok', block: a.block, rpcs };
    last = !a.ok ? `${rpcs[0]}: ${a.why}` : !b.ok ? `${rpcs[1]}: ${b.why}` : 'the two RPCs disagree on the block';
  }
  return { ok: false, why: last };
}

// ───────────────────────────────────────── the commands ─────────────────────────────────────────
async function cmdQuote(o, ctx) {
  const gw = baseUrl(o.gateway, PINS.gateway, 'gateway');
  const depth = int(o.depth, 'depth', 17, 30); const hours = int(o.hours, 'hours', 1, 24 * 366);
  const q = new URLSearchParams(); if (o.bytes !== undefined) { q.set('upload_bytes', String(int(o.bytes, 'bytes', 1, MAX_UPLOAD_BYTES))); q.set('redundancy', '0'); }
  const p = await getJson(ctx.fetch, `${gw}/api/v1/pricing${q.size ? '?' + q : ''}`);
  ctx.out(`pricing ${p.status} · ${p.headers.get('date') || 'no Date header'}`);
  if (p.body) {
    ctx.out(`  x402 ${p.body.x402_enabled} · ${p.body.currency} on ${p.body.network} · asset ${p.body.asset} · pay_to ${p.body.pay_to} · min $${p.body.min_price_usd}`);
    for (const [k, v] of Object.entries(p.body.quotes || {})) ctx.out(`  quote ${k}: $${v && v.price_usd} — ${v && v.description}`);
  }
  const path = '/api/v1/stamps/';
  const r = await getJson(ctx.fetch, gw + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ depth, duration_hours: hours, ...(o.label ? { label: o.label } : {}) }) });
  const j = judgeChallenge({ status: r.status, body: r.body, v2Header: r.headers.get('payment-required'), gatewayOrigin: gw, path });
  ctx.out(`stamp depth ${depth} · ${hours} h → HTTP ${r.status} · ${r.headers.get('date') || 'no Date header'}${j.amount !== null ? ` · ${j.amount} USDC units = ${atomicToUsd(j.amount)}` : ''} (a quote: nothing signed, nothing paid)`);
  for (const x of j.checks) ctx.out(`  ${x.ok ? '✓' : '✗'} ${x.what}`);
  return j.ok ? 0 : 3;
}

async function cmdCheck(o, ctx) {
  const gw = baseUrl(o.gateway, PINS.gateway, 'gateway');
  const id = hex64(o.stamp, 'stamp');
  const r = await getJson(ctx.fetch, `${gw}/api/v1/stamps/${id}/check`);
  ctx.out(`check ${id.slice(0, 8)}… → HTTP ${r.status} · ${JSON.stringify(r.body ?? r.text).slice(0, 400)}`);
  const ok = r.status === 200 && r.body && r.body.can_upload === true;
  ctx.out(ok ? 'usable: yes (can_upload true)' : 'usable: not yet (wait 30–90 s after a purchase and check again)');
  return ok ? 0 : 1;
}

async function cmdVerify(o, ctx) {
  const reader = baseUrl(o.reader, PINS.reader, 'reader');
  if (reader === PINS.gateway) throw refuse('verify reads through a DIFFERENT gateway than the one that was paid');
  const ref = String(o.ref ?? '').toLowerCase();
  if (!/^[0-9a-f]{64}(?:[0-9a-f]{64})?$/.test(ref)) throw new ToolError(2, '--ref needs a Swarm reference (64 or 128 hex)');
  const want = hex64(o.sha256, 'sha256');
  const res = await ctx.fetch(`${reader}/bzz/${ref}/`, { signal: AbortSignal.timeout(60_000) });
  const bytes = new Uint8Array(await res.arrayBuffer());
  const got = createHash('sha256').update(bytes).digest('hex');
  const ok = res.status === 200 && got === want;
  ctx.out(`verify ${ref.slice(0, 8)}… via ${reader} → HTTP ${res.status} · ${res.headers.get('date') || 'no Date header'} · ${bytes.length} B · sha256 ${got.slice(0, 16)}… ${ok ? '✓ the bytes are ours' : '✗ NOT the bytes we expected'}`);
  return ok ? 0 : 1;
}

async function cmdLedger(o, ctx) {
  const rows = readLedger(ledgerFile(ctx.env));
  const day = ctx.now().toISOString().slice(0, 10);
  ctx.out(`ledger ${LEDGER_NAME}: ${rows.length} line(s) · today (${day} UTC) counted ${atomicToUsd(spentOn(rows, day))} of ${atomicToUsd(DAILY_MAX_ATOMIC)}`);
  for (const r of unresolved(rows)) ctx.out(`  UNRESOLVED ${r.status} nonce ${r.nonce} · ${atomicToUsd(r.amount_atomic)} · validBefore ${r.valid_before} → node tools/swarm-x402.mjs resolve --nonce ${r.nonce}`);
  for (const r of latestByNonce(rows).slice(-10)) ctx.out(`  ${r.t} ${r.cmd} ${atomicToUsd(r.amount_atomic)} → ${r.status}${r.tx ? ' tx ' + r.tx : ''}${r.batch_id ? ' batch ' + r.batch_id : ''}${r.reference ? ' ref ' + r.reference : ''}`);
  return 0;
}

async function cmdResolve(o, ctx) {
  const rpcs = rpcPair(o.rpc);
  const nonce = '0x' + hex64(o.nonce, 'nonce');
  const path = ledgerFile(ctx.env);
  const row = latestByNonce(readLedger(path)).find((r) => r.nonce === nonce);
  if (!row) throw new ToolError(2, 'no ledger line has this nonce');
  let used;
  try { used = await Promise.all(rpcs.map((u) => authorizationUsed(ctx, u, row.from, nonce))); } catch (e) { ctx.out(`an RPC did not answer (${e.message}): nothing changed; resolve again later`); return 5; }
  if (used[0] !== used[1]) { ctx.out(`the two RPCs disagree on authorizationState (${rpcs.join(' / ')}): nothing changed; resolve again later`); return 5; }
  const nowSec = Math.floor(ctx.now().getTime() / 1000);
  ctx.out(`authorizationState(${row.from}, ${nonce.slice(0, 10)}…) on ${rpcs.length} RPCs → ${used[0] ? 'USED (the payment moved)' : 'not used'}`);
  if (used[0]) {
    let v = { ok: false, why: 'the ledger names no settlement transaction' };
    if (row.tx) v = await verifySettlement(ctx, rpcs, { tx: row.tx, from: row.from, to: row.pay_to, amount: row.amount_atomic, nonce }, 1);
    appendLine(path, { ...row, t: ctx.now().toISOString(), status: v.ok ? 'settled' : 'used-onchain', ...(v.ok ? { verified_block: v.block, verified_by: v.rpcs } : { why: v.why }) });
    ctx.out(v.ok ? `settled — proven on Base at block ${v.block} by both RPCs: https://basescan.org/tx/${row.tx}` : `the money moved, but the settlement is not proven (${v.why}): counted, closed, never anchored`);
    return 0;
  }
  if (nowSec <= Number(row.valid_before)) { ctx.out(`still spendable until validBefore ${row.valid_before} (${new Date(Number(row.valid_before) * 1000).toISOString()}): wait, then resolve again. Do not pay again before that.`); return 5; }
  appendLine(path, { ...row, t: ctx.now().toISOString(), status: 'expired-unused' });
  ctx.out('expired and never used: nothing moved; this authorization no longer counts against the day');
  return 0;
}

/** stamp + upload: the one paying path. Order: double lock → pause → key → ledger + caps → unpaid request → judge the 402 → sign → ledger "sent" → paid request → receipt. */
async function cmdPay(cmd, o, ctx) {
  if (!(o['i-mean-mainnet'] === true && ctx.env.OHANA_MAINNET === '1')) throw refuse('paying needs --i-mean-mainnet AND OHANA_MAINNET=1 (laws L16/L19); quote, check, verify, resolve and ledger run without them; nothing was read or sent');
  if (o['max-usd'] === undefined) throw new ToolError(2, `${cmd} needs --max-usd (the most this one payment may cost)`);
  const cap = usdToAtomic(o['max-usd']);
  if (cap <= 0n || cap > HARD_MAX_ATOMIC) throw refuse(`--max-usd must be above $0 and at most ${atomicToUsd(HARD_MAX_ATOMIC)}`);
  const gw = baseUrl(o.gateway, PINS.gateway, 'gateway');
  const rpcs = rpcPair(o.rpc);
  let path; let makeInit; let query = '';
  if (cmd === 'stamp') {
    const depth = int(o.depth, 'depth', 17, 30); const hours = int(o.hours, 'hours', 1, 24 * 366);
    const body = JSON.stringify({ depth, duration_hours: hours, ...(o.label ? { label: String(o.label).slice(0, 64) } : {}) });
    path = '/api/v1/stamps/';
    makeInit = (h = {}) => ({ method: 'POST', headers: { 'content-type': 'application/json', ...h }, body });
  } else {
    const id = hex64(o.stamp, 'stamp');
    if (typeof o.file !== 'string') throw new ToolError(2, 'upload needs --file');
    let bytes; try { const st = lstatSync(o.file); if (!st.isFile()) throw new Error('x'); if (st.size > MAX_UPLOAD_BYTES) throw new ToolError(2, `the file is above the gateway's ${MAX_UPLOAD_BYTES}-byte cap`); bytes = readFileSync(o.file); } catch (e) { if (e instanceof ToolError) throw e; throw new ToolError(2, '--file must be a readable regular file'); }
    const type = String(o.type || 'application/octet-stream');
    if (!/^[\w.+-]+\/[\w.+-]+$/.test(type)) throw new ToolError(2, '--type needs a MIME type');
    path = '/api/v1/data/';
    query = `?stamp_id=${id}&content_type=${encodeURIComponent(type)}`;
    makeInit = (h = {}) => { const fd = new FormData(); fd.append('file', new Blob([bytes], { type }), basename(o.file)); return { method: 'POST', headers: { ...h }, body: fd }; };
    ctx.out(`upload ${basename(o.file)} · ${bytes.length} B · sha256 ${createHash('sha256').update(bytes).digest('hex')} (keep it for verify)`);
  }
  // pause · key · ledger · caps — all before the network
  if (existsSync(pauseFile(ctx.env))) throw refuse('a PAUSE file sits next to the key: every command is stopped until a person removes it');
  const payer = createPayer(readKeyFile(ctx.env));
  const lpath = ledgerFile(ctx.env);
  const release = takeLock(dirname(lpath));
  try {
    const rows = readLedger(lpath);
    const open = unresolved(rows);
    if (open.length) throw new ToolError(5, `refused: ${open.length} earlier payment(s) have an UNKNOWN outcome — run resolve --nonce ${open[0].nonce} first (never pay again before the chain says what happened)`);
    const day = ctx.now().toISOString().slice(0, 10);
    const spent = spentOn(rows, day);
    ctx.out(`${cmd} · payer ${payer.address} (public; the key stays in its 0600 file) · today ${atomicToUsd(spent)} of ${atomicToUsd(DAILY_MAX_ATOMIC)} counted`);
    const url = gw + path + query;
    const cool = cooling(rows, url, ctx.now().getTime());
    if (cool) throw refuse(`a payment for this resource was ${cool.status} at ${cool.t}; it is not signed for again before ${Number.isFinite(coolingUntil(cool)) ? new Date(coolingUntil(cool)).toISOString() : 'a person checks the ledger'} (the later of 5 minutes and its validBefore + 60 s) unless resolve --nonce ${cool.nonce} clears it (X2)`);
    let r1;
    try { r1 = await getJson(ctx.fetch, url, makeInit()); } catch (e) { throw refuse(`the unpaid request failed (${String(e && e.cause && e.cause.message || e && e.message || e).slice(0, 120)}) — a redirect is never followed; nothing was signed`); }
    if (r1.status !== 402) {
      ctx.out(`the unpaid request was answered ${r1.status} ${codeOf(r1) || ''}: ${String(r1.text).slice(0, 300)}`);
      return r1.status === 400 || r1.status === 429 || r1.status === 503 ? 4 : 1;
    }
    const j = judgeChallenge({ status: r1.status, body: r1.body, v2Header: r1.headers.get('payment-required'), gatewayOrigin: gw, path, capAtomic: cap });
    for (const x of j.checks) ctx.out(`  ${x.ok ? '✓' : '✗'} ${x.what}`);
    if (!j.ok) throw refuse('the 402 does not match what this tool may pay for; nothing was signed');
    if (spent + j.amount > DAILY_MAX_ATOMIC) throw refuse(`${atomicToUsd(j.amount)} would take today past ${atomicToUsd(DAILY_MAX_ATOMIC)} (counted ${atomicToUsd(spent)}); nothing was signed`);
    const nowSec = Math.floor(ctx.now().getTime() / 1000);
    const nonce = bytesToHex(ctx.randomBytes(32));
    const pay = buildPayment({ payer, entry: j.entry, nowSec, nonce });
    const idem = ctx.uuid();
    const base = { v: 1, by: BY, t: ctx.now().toISOString(), day, cmd, endpoint: url, amount_atomic: j.amount.toString(), usd: atomicToUsd(j.amount), pay_to: toChecksumAddress(j.entry.payTo), asset: toChecksumAddress(j.entry.asset), network: PINS.caip2, from: payer.address, nonce, valid_before: pay.authorization.validBefore, idempotency_key: idem };
    appendLine(lpath, { ...base, status: 'sent' }); // counted from this moment, before a byte leaves
    ctx.out(`the wallet would say: transferWithAuthorization ${atomicToUsd(j.amount)} USDC on Base from ${payer.address} to ${base.pay_to}, valid until ${new Date(Number(base.valid_before) * 1000).toISOString()}, nonce ${nonce.slice(0, 10)}…`);
    let r2;
    try { r2 = await getJson(ctx.fetch, url, makeInit({ 'X-PAYMENT': pay.header, 'Idempotency-Key': idem }), 180_000); } catch (e) { // a redirect lands here too: never followed

      appendLine(lpath, { ...base, t: ctx.now().toISOString(), status: 'unknown', http: null, code: String(e && e.name || 'network') });
      ctx.out(`no answer (${e && e.name}): the outcome is UNKNOWN. Do not pay again. Run: node tools/swarm-x402.mjs resolve --nonce ${nonce}`);
      return 5;
    }
    const code = codeOf(r2);
    let settle = null; const sh = r2.headers.get('x-payment-response') || r2.headers.get('payment-response');
    if (sh) { try { settle = b64json(sh); } catch { settle = null; } }
    const tx = settle && typeof settle.transaction === 'string' && /^0x[0-9a-fA-F]{64}$/.test(settle.transaction) ? settle.transaction : null;
    if (r2.status >= 200 && r2.status < 300) {
      const out = cmd === 'stamp' ? { batch_id: r2.body && /^[0-9a-fA-F]{64}$/.test(String(r2.body.batchID)) ? String(r2.body.batchID).toLowerCase() : null } : { reference: r2.body && /^[0-9a-fA-F]{64}(?:[0-9a-fA-F]{64})?$/.test(String(r2.body.reference)) ? String(r2.body.reference).toLowerCase() : null };
      const said = settle && settle.success === true && tx && (!settle.payer || same(settle.payer, payer.address));
      const gatewayRow = { ...base, http: r2.status, tx, settle_network: settle && settle.network || null, ...out, expires_at: (r2.body && r2.body.expires_at) || null };
      if (!said) {
        const row = { ...gatewayRow, t: ctx.now().toISOString(), status: 'unknown' };
        appendLine(lpath, row);
        ctx.out('UNKNOWN (no settlement proof from the gateway): ' + JSON.stringify(row));
        ctx.out(`the work was done but no settlement proof came back: outcome UNKNOWN. Run: node tools/swarm-x402.mjs resolve --nonce ${nonce}`);
        return 5;
      }
      ctx.out(`the gateway reports transaction ${tx}; reading Base itself through ${rpcs.length} RPCs …`);
      const v = await verifySettlement(ctx, rpcs, { tx, from: payer.address, to: j.entry.payTo, amount: j.amount, nonce });
      const row = { ...gatewayRow, t: ctx.now().toISOString(), status: v.ok ? 'settled' : 'unverified', ...(v.ok ? { verified_block: v.block, verified_by: v.rpcs } : { why: v.why }) };
      appendLine(lpath, row);
      if (!v.ok) {
        ctx.out('UNVERIFIED (the gateway\'s word only): ' + JSON.stringify(row));
        ctx.out(`the chain did not prove this payment (${v.why}). Not proven: do not pay again; run: node tools/swarm-x402.mjs resolve --nonce ${nonce}`);
        return 5;
      }
      ctx.out('receipt: ' + JSON.stringify(row));
      ctx.out(`settled — proven on Base at block ${v.block} by both RPCs: https://basescan.org/tx/${tx}`);
      return 0;
    }
    const isUnknown = r2.status >= 500 || UNKNOWN_CODES.has(code) || r2.headers.get('x-payment-status') === 'settlement_unknown' || r2.status === 409;
    appendLine(lpath, { ...base, t: ctx.now().toISOString(), status: isUnknown ? 'unknown' : 'refused', http: r2.status, code });
    ctx.out(`the gateway answered ${r2.status} ${code || ''}: ${String((r2.body && (r2.body.message || (r2.body.detail && r2.body.detail.message))) || r2.text).slice(0, 300)}`);
    if (isUnknown) { ctx.out(`outcome UNKNOWN. Do not pay again. Run: node tools/swarm-x402.mjs resolve --nonce ${nonce}`); return 5; }
    ctx.out('refused by the gateway (it says nothing was charged); this authorization still counts against today until resolve shows it expired unused');
    return 4;
  } finally { release(); }
}

/** main({ argv, env, fetch, out, now, randomBytes, uuid, sleep }) → exit code. Nothing runs at import time; tests inject a loopback fetch and a clock. */
export async function main({ argv = process.argv.slice(2), env = process.env, fetch: fetchFn = globalThis.fetch, out = (s) => process.stdout.write(s + '\n'), now = () => new Date(), randomBytes: rnd = randomBytes, uuid = randomUUID, sleep = (ms) => new Promise((ok) => setTimeout(ok, ms)) } = {}) {
  const ctx = { env, fetch: fetchFn, out, now, randomBytes: rnd, uuid, sleep };
  try {
    const { cmd, opts } = parseArgs(argv);
    if (cmd === 'help') { out(USAGE); return 0; }
    if (typeof env.OHANA_X402_KEY_FILE === 'string' && env.OHANA_X402_KEY_FILE !== '' && isAbsolute(env.OHANA_X402_KEY_FILE) && existsSync(pauseFile(env))) throw refuse('a PAUSE file sits next to the key: every command is stopped until a person removes it');
    out(`swarm-x402 · ${cmd} · a tool written by machines of the ʻohana (Open Source Orchestra), run by its owner · the gateway is a third party in ALPHA: real money, no refunds`);
    if (cmd === 'quote') return await cmdQuote(opts, ctx);
    if (cmd === 'check') return await cmdCheck(opts, ctx);
    if (cmd === 'verify') return await cmdVerify(opts, ctx);
    if (cmd === 'resolve') return await cmdResolve(opts, ctx);
    if (cmd === 'ledger') return await cmdLedger(opts, ctx);
    return await cmdPay(cmd, opts, ctx);
  } catch (e) {
    if (e instanceof ToolError) { out(e.message); return e.exit; }
    out(`failed: ${String(e && e.name || 'Error')}: ${String(e && e.message || e).replace(/0x[0-9a-fA-F]{64}/g, '0x…').slice(0, 300)}`);
    return 1;
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) process.exitCode = await main();
