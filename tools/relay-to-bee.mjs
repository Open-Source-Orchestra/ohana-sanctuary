#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// relay-to-bee — the OWNER-RUN payer funds our Bee node in one honest step: USDC on Base → a Relay deposit address → xBZZ (+ a little xDAI for gas) on Gnosis.
// Written by machines of the ʻohana (HACK HOST 🏠, night of 5 Dec 2026); run on a person's "go". It is NOT run by the kit, by a test or by an agent on its own.
//
//   node tools/relay-to-bee.mjs quote  --amount-usdc 6 --recipient 0xBEE… --refund-to 0xPAYER… --out <a private dir, not /shared>/quote.json   (keyless: asks Relay, writes the quote;
//        --refund-to is REQUIRED and must be the payer's OWN address — `send` refuses any other; keep the quote file out of /shared)
//   OHANA_MAINNET=1 OHANA_RELAY_KEY_FILE=/abs/0600-key-file OHANA_VIEM_DIR=/abs/dir-with-node_modules/viem \
//     node tools/relay-to-bee.mjs send --quote-file quote.json --recipient 0xBEE… --max-usdc 6 --min-xbzz 40 --i-mean-mainnet
//   node tools/relay-to-bee.mjs status --quote-file quote.json                                                          (keyless: Relay status + the recipient's balances)
//
// `send`, in this order, and it stops at the first thing that is not right (nothing is signed before step 6):
//   1. the double lock (--i-mean-mainnet AND OHANA_MAINNET=1) and no secret in argv; 2. the key from a 0600 FILE (never argv, never printed); 3. RE-VALIDATE the
//   quote against pins: origin Base 8453 + USDC, destination Gnosis 100 + xBZZ, recipient == the --recipient typed now, refundTo == recoveryAddress == the signer's
//   own address, EXACT_INPUT + a strict deposit address, amount ≤ --max-usdc ≤ the hard ceiling of 10 USDC, quote age ≤ 120 s, Relay's minimum out ≥ --min-xbzz,
//   one deposit step with one item whose call is BYTE-IDENTICAL to the USDC transfer(depositAddress, amount) this file builds itself; 4. the payer's USDC and ETH
//   on Base, the deposit address empty, gas and fee caps; 5. a "sent" marker next to the quote file (a quote is sent at most once); 6. sign (the owner's viem),
//   7. broadcast, print the Base tx hash + BaseScan link, wait for the receipt; 8. poll Relay's /intents/status/v3 (bounded, 10 min); 9. PROVE the fill: the recipient's
//   xBZZ (balanceOf, 16 decimals) and xDAI are read on BOTH Gnosis RPCs before signing (baseline) and after; "done" only if, on BOTH, xBZZ rose by ≥ Relay's minimum AND
//   xDAI rose — one RPC down is "unverified" (exit 5, never send again). Every fetch refuses redirects (redirect: 'error'): a 30x is refused before anything is signed.
// Facts relied on (read 5 Dec 2026): POST https://api.relay.link/quote/v2 keeps x-api-key optional and supports useDepositAddress / strict / refundTo /
// recoveryAddress / topupGas / topupGasAmount (docs.relay.link/references/api/get-quote-v2; a live keyless 200 at 18:43Z with `sunset: Tue, 23 Feb 2027`; v3 needs a
// key: 401 UNAUTHORIZED_QUOTE); the deposit step's item is `{ to: USDC, data: 0xa9059cbb<depositAddress><amount>, value: "0", chainId: 8453 }` and its check is
// GET /intents/status/v3?requestId=… (sysadmin's keyless probe, 5 Dec 2026); "EXACT_INPUT fills whatever amount arrives at the current rate"; refunds go to refundTo
// "minus the gas cost of the refund" (docs.relay.link/features/deposit-addresses). Token pins: USDC on Base 0x8335…2913 (6 decimals), xBZZ on Gnosis 0xdBF3…68da (16).
// Signing is the OWNER's viem install (OHANA_VIEM_DIR, loaded like tools/filecoin-live.mjs loads its SDK): the kit stays zero-dependency.
// Exit codes: 0 ok · 1 failed · 2 usage · 3 refused by a law · 5 outcome unknown — NEVER send again before checking the deposit address on-chain (BaseScan).
import { readFileSync, lstatSync, writeFileSync, existsSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const PINS = Object.freeze({
  baseChainId: 8453, usdc: '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913', usdcDecimals: 6,
  gnosisChainId: 100, xbzz: '0xdbf3ea6f5bee45c02255b2c26a16f300502f68da', xbzzDecimals: 16,
});
export const ENDPOINTS = Object.freeze({
  relay: 'https://api.relay.link', base: 'https://mainnet.base.org',
  gnosis: ['https://rpc.gnosischain.com', 'https://gnosis-rpc.publicnode.com'],
});
export const HARD_MAX_USDC = 10_000_000n; // 10 USDC in base units — the hard ceiling of one send (PAʻA round 1)
export const QUOTE_MAX_AGE_MS = 120_000;   // a quote older than 120 s is refused: quote again
export const GAS_LIMIT_CAP = 100_000n;     // a USDC transfer is ≈ 40–65k gas
export const MAX_FEE_CAP = 1_000_000_000n; // 1 gwei — Base fees are far below; above it we wait
export const STATUS_POLL = Object.freeze({ everyMs: 10_000, maxMs: 600_000 });
export const RECEIPT_POLL = Object.freeze({ everyMs: 3_000, maxMs: 180_000 });
const ZERO = '0x0000000000000000000000000000000000000000';
const FLAGS = new Set(['--amount-usdc', '--recipient', '--refund-to', '--out', '--quote-file', '--max-usdc', '--min-xbzz', '--topup-usd', '--i-mean-mainnet', '--help']);
const SECRET_FLAG = /^--?(?:key|private-key|privatekey|secret|seed|mnemonic|passphrase|password|token|wallet-key)(?:=|$)/i;
const KEY_SHAPE = /^(?:0x)?[0-9a-fA-F]{64}$/;
export const USAGE = [
  'usage: node tools/relay-to-bee.mjs quote --amount-usdc N --recipient 0xBEE… --refund-to 0xPAYER… --out FILE [--topup-usd 0.5]   (--refund-to REQUIRED: the payer\'s own address; keep FILE out of /shared)',
  '       OHANA_MAINNET=1 OHANA_RELAY_KEY_FILE=<abs 0600 file> OHANA_VIEM_DIR=<abs dir holding node_modules/viem> node tools/relay-to-bee.mjs send --quote-file FILE --recipient 0x… --max-usdc N --min-xbzz M --i-mean-mainnet',
  '       node tools/relay-to-bee.mjs status --quote-file FILE',
].join('\n');

export class RelayError extends Error { constructor(exit, message) { super(message); this.exit = exit; } }
const refuse = (msg) => { throw new RelayError(3, `refused: ${msg}`); };
const lc = (s) => String(s ?? '').toLowerCase();
const isAddr = (s) => /^0x[0-9a-fA-F]{40}$/.test(String(s ?? ''));

/** "6" | "6.5" → base units with `decimals`; anything else is a usage error. */
export function parseUnits(text, decimals, flag) {
  const m = new RegExp(`^(\\d{1,9})(?:\\.(\\d{1,${decimals}}))?$`).exec(String(text ?? ''));
  if (!m) throw new RelayError(2, `${flag} takes a decimal amount like 6 or 6.5 (at most ${decimals} decimals)`);
  return BigInt(m[1]) * 10n ** BigInt(decimals) + BigInt((m[2] ?? '').padEnd(decimals, '0') || '0');
}
export const formatUnits = (v, d) => { const s = BigInt(v).toString().padStart(d + 1, '0'); const f = s.slice(-d).replace(/0+$/, ''); return s.slice(0, -d) + (f ? '.' + f : ''); };

/** the USDC transfer(depositAddress, amount) call — built here, never taken from Relay */
export function buildTransferData(to, amount) {
  if (!isAddr(to)) throw new RelayError(3, 'refused: the deposit address is not a 0x address');
  const a = BigInt(amount);
  if (a <= 0n || a >= 2n ** 256n) throw new RelayError(3, 'refused: the amount is out of range');
  return '0xa9059cbb' + lc(to).slice(2).padStart(64, '0') + a.toString(16).padStart(64, '0');
}

/** argv → { cmd, o }. A secret-looking flag or a key-shaped argument is refused (exit 3) and never echoed; anything unknown is a usage error (exit 2). */
export function parseArgs(argv) {
  const [cmd, ...rest] = argv.map(String);
  const o = { iMeanMainnet: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = String(argv[i]);
    if (SECRET_FLAG.test(a)) refuse(`argument #${i + 1} looks like a secret flag — the payer's key comes from the 0600 file named by OHANA_RELAY_KEY_FILE, never from argv (law L2)`);
    if (KEY_SHAPE.test(a)) refuse(`argument #${i + 1} looks like a key — keys never travel in argv (law L2)`);
  }
  if (cmd === '--help' || cmd === undefined) return { cmd: 'help', o };
  if (!['quote', 'send', 'status'].includes(cmd)) throw new RelayError(2, `unknown command\n${USAGE}`);
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    if (!FLAGS.has(a)) throw new RelayError(2, `unknown argument #${i + 2}\n${USAGE}`);
    if (a === '--help') { o.help = true; continue; }
    if (a === '--i-mean-mainnet') { o.iMeanMainnet = true; continue; }
    const v = rest[i + 1]; i += 1;
    if (v === undefined || v.startsWith('--')) throw new RelayError(2, `${a} needs a value\n${USAGE}`);
    o[a.slice(2).replace(/-([a-z])/g, (_, c) => c.toUpperCase())] = v;
  }
  return { cmd, o };
}

/** The payer's key: an absolute path from the environment, a regular file (not a link), mode 0600 or stricter, holding 0x + 64 hex. Never printed. */
export function readKeyFile(env) {
  const p = env.OHANA_RELAY_KEY_FILE;
  if (typeof p !== 'string' || p === '') refuse('name the payer key FILE in OHANA_RELAY_KEY_FILE (a 0600 file holding 0x + 64 hex); keys never travel in argv (law L2)');
  if (!isAbsolute(p)) refuse('OHANA_RELAY_KEY_FILE must be an absolute path');
  let st;
  try { st = lstatSync(p); } catch { refuse('the key file named in OHANA_RELAY_KEY_FILE cannot be read'); }
  if (!st.isFile()) refuse('the key file must be a regular file (not a link, not a folder)');
  if ((st.mode & 0o077) !== 0) refuse(`the key file is readable by others (mode ${(st.mode & 0o777).toString(8)}); chmod 600 it first (law L2)`);
  const text = readFileSync(p, 'utf8').trim();
  if (!/^0x[0-9a-fA-F]{64}$/.test(text)) refuse('the key file does not hold one 0x-prefixed 64-hex key (its content is not shown)');
  return text;
}

/** The owner's viem from OHANA_VIEM_DIR (ESM: read the package's "exports" and import the file it names) — exactly as tools/filecoin-live.mjs loads its SDK. */
export async function loadViem(env) {
  const dir = env.OHANA_VIEM_DIR;
  if (typeof dir !== 'string' || !isAbsolute(dir)) throw new RelayError(2, 'OHANA_VIEM_DIR must be the absolute folder where `npm install viem` was run (it holds node_modules/viem)');
  const root = join(dir, 'node_modules', 'viem');
  let manifest;
  try { manifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')); } catch { throw new RelayError(2, 'viem is not installed in OHANA_VIEM_DIR'); }
  const entry = (sub) => { const ex = manifest.exports?.[sub]; const file = typeof ex === 'string' ? ex : ex?.import ?? ex?.default; if (typeof file !== 'string') throw new RelayError(2, `viem has no ESM entry for "${sub}"`); return pathToFileURL(join(root, file)).href; };
  const main = await import(entry('.'));
  const acc = await import(entry('./accounts'));
  if (typeof acc.privateKeyToAccount !== 'function' || typeof main.keccak256 !== 'function') throw new RelayError(2, 'this viem lacks privateKeyToAccount / keccak256');
  return { toAccount: acc.privateKeyToAccount, keccak256: main.keccak256, version: manifest.version };
}

/**
 * Every pin, before anything is signed. `q` = the quote file ({ schema, fetchedAt, request, response }). Returns what the send needs.
 * Each rule is ONE line so its mutation twin in the test can break exactly that rule.
 */
export function validateQuote(q, { recipient, signer, maxUnits, minOutUnits, nowMs }) {
  if (q?.schema !== 'ohana-relay-quote/0.1') refuse('this is not a quote file written by `relay-to-bee quote`');
  const req = q.request ?? {}; const res = q.response ?? {}; const det = res.details ?? {};
  if (Number(req.originChainId) !== PINS.baseChainId || lc(req.originCurrency) !== PINS.usdc) refuse('the quote does not start from USDC on Base (8453)');
  if (Number(req.destinationChainId) !== PINS.gnosisChainId || lc(req.destinationCurrency) !== PINS.xbzz) refuse('the quote does not end in xBZZ on Gnosis (100)');
  if (lc(req.recipient) !== lc(recipient)) refuse('the quote pays a different recipient than the --recipient you typed');
  if (lc(req.refundTo) !== lc(signer) || lc(req.recoveryAddress) !== lc(signer)) refuse('refundTo / recoveryAddress is not the signer\'s own address');
  if (req.tradeType !== 'EXACT_INPUT' || req.useDepositAddress !== true || req.strict !== true) refuse('the quote is not an EXACT_INPUT, strict (single-use) deposit address');
  if (!/^\d{1,12}$/.test(String(req.amount))) refuse('the quote amount is not a whole number of USDC base units');
  const amount = BigInt(req.amount);
  if (amount <= 0n || amount > HARD_MAX_USDC) refuse('the amount is above the hard ceiling of 10 USDC');
  if (amount > maxUnits) refuse(`the amount ${formatUnits(amount, 6)} USDC is above your --max-usdc ${formatUnits(maxUnits, 6)}`);
  const fetchedMs = Date.parse(q.fetchedAt ?? '');
  if (!Number.isFinite(fetchedMs) || fetchedMs > nowMs + 5_000) refuse('the quote has no believable fetch time');
  if (nowMs - fetchedMs > QUOTE_MAX_AGE_MS) refuse(`the quote is ${Math.round((nowMs - fetchedMs) / 1000)} s old (limit 120 s): run \`relay-to-bee quote\` again`);
  if (det.currencyIn && (Number(det.currencyIn.currency?.chainId) !== PINS.baseChainId || lc(det.currencyIn.currency?.address) !== PINS.usdc)) refuse('Relay\'s answer does not start from USDC on Base');
  if (Number(det.currencyOut?.currency?.chainId) !== PINS.gnosisChainId || lc(det.currencyOut?.currency?.address) !== PINS.xbzz) refuse('Relay\'s answer does not deliver xBZZ on Gnosis');
  if (det.recipient !== undefined && lc(det.recipient) !== lc(recipient)) refuse('Relay\'s answer names a different recipient');
  if (!/^\d+$/.test(String(det.currencyOut?.minimumAmount ?? ''))) refuse('Relay\'s answer has no minimum out');
  const minOut = BigInt(det.currencyOut.minimumAmount);
  if (minOut < minOutUnits) refuse(`Relay's minimum out ${formatUnits(minOut, 16)} xBZZ is below your --min-xbzz ${formatUnits(minOutUnits, 16)}`);
  const steps = Array.isArray(res.steps) ? res.steps : [];
  if (steps.length !== 1 || steps[0]?.id !== 'deposit' || steps[0]?.kind !== 'transaction') refuse('Relay\'s answer is not ONE deposit transaction');
  const step = steps[0]; const deposit = step.depositAddress;
  if (!isAddr(deposit) || [ZERO, PINS.usdc, lc(signer), lc(recipient)].includes(lc(deposit))) refuse('the deposit address is missing or impossible');
  const items = Array.isArray(step.items) ? step.items : [];
  if (items.length !== 1) refuse('the deposit step does not hold exactly one call');
  const call = items[0]?.data ?? {};
  if (lc(call.to) !== PINS.usdc || Number(call.chainId) !== PINS.baseChainId || BigInt(call.value ?? '1') !== 0n) refuse('the deposit call is not a plain USDC call on Base');
  const expected = buildTransferData(deposit, amount);
  if (lc(call.data) !== expected) refuse('the deposit call is not byte-identical to transfer(depositAddress, amount)');
  const requestId = res.requestId ?? step.requestId;
  if (!/^0x[0-9a-fA-F]{64}$/.test(String(requestId ?? ''))) refuse('Relay\'s answer has no requestId');
  return { amount, deposit: lc(deposit), data: expected, requestId, minOut, outText: det.currencyOut?.amountFormatted, topup: det.currencyGasTopup?.amountFormatted };
}

/** a tiny JSON-RPC / HTTP client over the injected fetch (tests pass a loopback-only fetch) */
function clients(fetchFn, endpoints) {
  const rpc = async (url, method, params) => {
    const r = await fetchFn(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), redirect: 'error' });
    const j = await r.json();
    if (j.error) throw new RelayError(1, `${method} failed at ${new URL(url).host}: ${String(j.error.message ?? 'error').slice(0, 160)}`);
    return j.result;
  };
  const balanceOf = (url, token, who) => rpc(url, 'eth_call', [{ to: token, data: '0x70a08231' + lc(who).slice(2).padStart(64, '0') }, 'latest']).then((h) => BigInt(h === '0x' ? 0 : h));
  return {
    rpc, balanceOf,
    relayQuote: async (body) => { const r = await fetchFn(`${endpoints.relay}/quote/v2`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), redirect: 'error' }); const j = await r.json(); if (!r.ok) throw new RelayError(1, `Relay quote refused (${r.status}): ${String(j.message ?? '').slice(0, 200)}`); return j; },
    relayStatus: async (id) => { const r = await fetchFn(`${endpoints.relay}/intents/status/v3?requestId=${encodeURIComponent(id)}`, { redirect: 'error' }); return r.json(); },
  };
}

/** the recipient's xBZZ (16 decimals) and xDAI on EVERY Gnosis RPC — one record per RPC: { host, ok, xbzz, xdai } (a failed read is ok:false, never a zero) */
async function readRecipient(c, endpoints, recipient, out, label) {
  const recs = [];
  for (const url of endpoints.gnosis) {
    const host = new URL(url).host;
    try {
      const xbzz = await c.balanceOf(url, PINS.xbzz, recipient); const xdai = BigInt(await c.rpc(url, 'eth_getBalance', [recipient, 'latest']));
      recs.push({ host, ok: true, xbzz, xdai }); out(`  ${label} · ${host}: ${formatUnits(xbzz, 16)} xBZZ · ${formatUnits(xdai, 18)} xDAI at ${recipient}`);
    } catch (e) { recs.push({ host, ok: false }); out(`  ${label} · ${host}: could not read (${e.message})`); }
  }
  return recs;
}

/** one RPC's verdict: the fill is proven there only if xBZZ ROSE by at least Relay's minimum AND xDAI ROSE (the gas top-up) since the baseline read before signing */
export function verdictOne(b, a, minOut) {
  if (!b?.ok || !a?.ok) return 'unverified';
  if (a.xbzz - b.xbzz < minOut) return 'xbzz-short';
  if (a.xdai - b.xdai <= 0n) return 'xdai-flat';
  return 'proven';
}
/** "done" needs EVERY Gnosis RPC (at least two) to prove the fill; one RPC down is "unverified", never "done" */
export function fillVerdict(before, after, minOut) {
  if (!Array.isArray(before) || !Array.isArray(after) || before.length < 2 || after.length !== before.length) return 'unverified';
  const verdicts = before.map((b, i) => verdictOne(b, after[i], minOut));
  if (verdicts.every((x) => x === 'proven')) return 'proven';
  return verdicts.find((x) => x !== 'proven');
}
export const PROOF_POLL = Object.freeze({ everyMs: 10_000, tries: 6 });

/** main({ argv, env, fetch, load, out, now, sleep, endpoints }) → exit code. Nothing runs at import time. */
export async function main({ argv = process.argv.slice(2), env = process.env, fetch: fetchFn = globalThis.fetch, load = loadViem, out = (s) => process.stdout.write(s + '\n'),
  now = () => new Date(), sleep = (ms) => new Promise((r) => setTimeout(r, ms)), endpoints = ENDPOINTS } = {}) {
  try {
    const { cmd, o } = parseArgs(argv);
    if (cmd === 'help' || o.help) { out(USAGE); return 0; }
    const c = clients(fetchFn, endpoints);
    if (cmd === 'quote') {
      if (!isAddr(o.recipient)) throw new RelayError(2, `--recipient must be the Bee node's 0x address\n${USAGE}`);
      if (!isAddr(o.refundTo)) throw new RelayError(2, `--refund-to is REQUIRED: the payer's OWN 0x address (the signer) — \`send\` refuses a quote whose refundTo is anyone else\n${USAGE}`);
      if (typeof o.out !== 'string') throw new RelayError(2, `--out FILE is required\n${USAGE}`);
      const amount = parseUnits(o.amountUsdc, 6, '--amount-usdc');
      if (amount <= 0n || amount > HARD_MAX_USDC) refuse('--amount-usdc must be more than 0 and at most 10 USDC');
      const topup = parseUnits(o.topupUsd ?? '0.5', 6, '--topup-usd');
      if (topup > 2_000_000n) refuse('--topup-usd is at most 2 (the node needs cents of xDAI)');
      const request = { user: ZERO, originChainId: PINS.baseChainId, originCurrency: PINS.usdc, destinationChainId: PINS.gnosisChainId, destinationCurrency: PINS.xbzz,
        recipient: o.recipient, tradeType: 'EXACT_INPUT', amount: amount.toString(), useDepositAddress: true, strict: true, refundTo: o.refundTo, recoveryAddress: o.refundTo,
        topupGas: true, topupGasAmount: topup.toString() };
      const fetchedAt = now().toISOString();
      const response = await c.relayQuote(request);
      const q = { schema: 'ohana-relay-quote/0.1', fetchedAt, request, response };
      const v = validateQuote(q, { recipient: o.recipient, signer: o.refundTo, maxUnits: amount, minOutUnits: 0n, nowMs: now().getTime() });
      writeFileSync(o.out, JSON.stringify(q, null, 1) + '\n');
      const f = response.fees ?? {}; const fee = (k) => (f[k]?.amountFormatted ? `${k} ${f[k].amountFormatted} ${f[k].currency?.symbol ?? ''}`.trim() : null);
      out(`relay-to-bee quote · ${fetchedAt} · a tool written by machines of the ʻohana (information only: nothing was signed or sent)`);
      out(`  ${formatUnits(amount, 6)} USDC on Base → ≈ ${v.outText} xBZZ (minimum ${formatUnits(v.minOut, 16)} xBZZ) + ${v.topup ?? '?'} xDAI gas top-up → ${o.recipient} on Gnosis`);
      out(`  fees: ${['relayer', 'relayerGas', 'relayerService', 'app', 'gas'].map(fee).filter(Boolean).join(' · ') || '?'} · impact ${response.details?.totalImpact?.percent ?? '?'} % · ~${response.details?.timeEstimate ?? '?'} s`);
      out(`  deposit address ${v.deposit} (strict: one deposit) · requestId ${v.requestId}`);
      out(`  refunds (if Relay cannot fill) → ${o.refundTo} on Base · quote written to ${o.out} · send within 120 s`);
      return 0;
    }
    if (cmd === 'send' && !(o.iMeanMainnet === true && env.OHANA_MAINNET === '1')) refuse('send moves real USDC on Base: it needs --i-mean-mainnet AND OHANA_MAINNET=1 (laws L16/L19); nothing was read or signed');
    const q = JSON.parse(readFileSync(String(o.quoteFile ?? ''), 'utf8'));
    if (cmd === 'status') {
      const id = q.response?.requestId; const dep = q.response?.steps?.[0]?.depositAddress;
      const st = await c.relayStatus(id);
      out(`relay status ${st.status ?? '?'} · requestId ${id} · deposit ${dep} · https://basescan.org/address/${dep}#tokentxns`);
      await readRecipient(c, endpoints, q.request?.recipient, out, 'now');
      return 0;
    }
    // ── send (the double lock was checked above, before the quote file was read) ──
    if (!isAddr(o.recipient)) throw new RelayError(2, `--recipient must be the Bee node's 0x address, typed by you\n${USAGE}`);
    const maxUnits = parseUnits(o.maxUsdc, 6, '--max-usdc');
    if (maxUnits > HARD_MAX_USDC) refuse('--max-usdc is above the hard ceiling of 10 USDC');
    const minOutUnits = parseUnits(o.minXbzz, 16, '--min-xbzz');
    if (minOutUnits <= 0n) refuse('--min-xbzz must be more than 0');
    const keyHex = readKeyFile(env);
    const viem = await load(env);
    const account = viem.toAccount(keyHex);
    const signer = account.address;
    const v = validateQuote(q, { recipient: o.recipient, signer, maxUnits, minOutUnits, nowMs: now().getTime() });
    const marker = resolve(String(o.quoteFile)) + '.sent.json';
    if (existsSync(marker)) refuse(`this quote was already sent once (${marker}); check the deposit address on BaseScan, then quote again for a new send`);
    out(`relay-to-bee send · a tool written by machines of the ʻohana, run on its owner's "go" · viem ${viem.version ?? '?'} · payer ${signer} (its key stays in its 0600 file)`);
    const usdc = await c.balanceOf(endpoints.base, PINS.usdc, signer);
    const eth = BigInt(await c.rpc(endpoints.base, 'eth_getBalance', [signer, 'latest']));
    out(`  payer on Base: ${formatUnits(usdc, 6)} USDC · ${formatUnits(eth, 18)} ETH`);
    if (usdc < v.amount) throw new RelayError(1, `the payer holds ${formatUnits(usdc, 6)} USDC, less than the ${formatUnits(v.amount, 6)} to send; nothing was signed`);
    const already = await c.balanceOf(endpoints.base, PINS.usdc, v.deposit);
    if (already !== 0n) refuse('the deposit address already holds USDC (a strict address fills once); check BaseScan, then quote again');
    const nonce = Number(BigInt(await c.rpc(endpoints.base, 'eth_getTransactionCount', [signer, 'pending'])));
    const est = BigInt(await c.rpc(endpoints.base, 'eth_estimateGas', [{ from: signer, to: PINS.usdc, data: v.data, value: '0x0' }]));
    if (est > GAS_LIMIT_CAP) refuse(`the transfer would take ${est} gas (cap ${GAS_LIMIT_CAP}); something is wrong`);
    const gas = (est * 125n) / 100n > GAS_LIMIT_CAP ? GAS_LIMIT_CAP : (est * 125n) / 100n;
    const block = await c.rpc(endpoints.base, 'eth_getBlockByNumber', ['latest', false]);
    const prio = BigInt(await c.rpc(endpoints.base, 'eth_maxPriorityFeePerGas', []));
    const maxFee = 2n * BigInt(block?.baseFeePerGas ?? '0x0') + prio;
    if (maxFee > MAX_FEE_CAP) refuse(`Base gas is above the 1 gwei cap (max fee ${maxFee} wei); wait and quote again`);
    if (eth < gas * maxFee) throw new RelayError(1, `the payer holds ${formatUnits(eth, 18)} ETH, less than the ${formatUnits(gas * maxFee, 18)} ETH of gas; nothing was signed`);
    const before = await readRecipient(c, endpoints, o.recipient, out, 'baseline');
    if (!before.every((r) => r.ok)) throw new RelayError(1, 'the Bee node cannot be read on BOTH Gnosis RPCs, so a fill could not be proven later; nothing was signed');
    const tx = { chainId: PINS.baseChainId, type: 'eip1559', nonce, to: PINS.usdc, data: v.data, value: 0n, gas, maxFeePerGas: maxFee, maxPriorityFeePerGas: prio };
    const signed = await account.signTransaction(tx);
    const hash = viem.keccak256(signed);
    writeFileSync(marker, JSON.stringify({ hash, nonce, deposit: v.deposit, amount: v.amount.toString(), requestId: v.requestId, at: now().toISOString() }, null, 1) + '\n');
    out(`  signed: transfer ${formatUnits(v.amount, 6)} USDC → ${v.deposit} · tx ${hash}`);
    out(`  https://basescan.org/tx/${hash}`);
    try { await c.rpc(endpoints.base, 'eth_sendRawTransaction', [signed]); } catch (e) {
      throw new RelayError(5, `outcome unknown: the broadcast answered "${e.message}". Do NOT send again: check https://basescan.org/tx/${hash} and the deposit address ${v.deposit} first`);
    }
    let receipt = null;
    for (let t = 0; t <= RECEIPT_POLL.maxMs && !receipt; t += RECEIPT_POLL.everyMs) { receipt = await c.rpc(endpoints.base, 'eth_getTransactionReceipt', [hash]).catch(() => null); if (!receipt) await sleep(RECEIPT_POLL.everyMs); }
    if (!receipt) throw new RelayError(5, `outcome unknown: no receipt for ${hash} after 3 min. Do NOT send again: check BaseScan first`);
    if (receipt.status !== '0x1') throw new RelayError(1, `the transfer reverted on Base (tx ${hash}); no USDC moved; the quote stays marked as sent`);
    out(`  Base: mined in block ${BigInt(receipt.blockNumber ?? '0x0')} · now waiting for Relay (requestId ${v.requestId})`);
    let st = null;
    for (let t = 0; t <= STATUS_POLL.maxMs; t += STATUS_POLL.everyMs) {
      st = await c.relayStatus(v.requestId).catch(() => null);
      if (st && ['success', 'failure', 'refund'].includes(st.status)) break;
      await sleep(STATUS_POLL.everyMs);
    }
    out(`  relay status: ${st?.status ?? 'no answer'}`);
    if (st?.status === 'refund' || st?.status === 'failure') throw new RelayError(1, `Relay did not fill (status ${st.status}); a refund goes to refundTo ${signer} on Base minus gas — check its USDC on BaseScan`);
    if (st?.status !== 'success') throw new RelayError(5, `outcome unknown: Relay status is "${st?.status ?? 'no answer'}" after 10 min. Do NOT send again; run \`relay-to-bee status --quote-file …\` later`);
    let verdict = 'unverified';
    for (let k = 0; k < PROOF_POLL.tries; k++) {
      const after = await readRecipient(c, endpoints, o.recipient, out, 'after');
      verdict = fillVerdict(before, after, v.minOut);
      if (verdict === 'proven') break;
      await sleep(PROOF_POLL.everyMs);
    }
    if (verdict !== 'proven') throw new RelayError(5, `NOT proven (${verdict}): Relay says success, but BOTH Gnosis RPCs must show xBZZ up by ≥ ${formatUnits(v.minOut, 16)} AND xDAI up since the baseline. Do NOT send again; run \`status --quote-file …\` later`);
    out(`  done (proven on ${endpoints.gnosis.length} Gnosis RPCs: xBZZ up by ≥ ${formatUnits(v.minOut, 16)}, xDAI up). Buy the batch with the node next.`);
    return 0;
  } catch (e) {
    if (e instanceof RelayError) { out(e.message); return e.exit; }
    if (e instanceof SyntaxError || e?.code === 'ENOENT') { out(`usage: could not read the quote file (${e.code ?? 'bad JSON'})`); return 2; }
    out(`failed: ${String(e?.message ?? e).replace(/0x[0-9a-fA-F]{64}/g, '0x…')}`);
    return 1;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().then((code) => { process.exitCode = code; });
}
