#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// filecoin-live — the OWNER's one live check of the Reserve's filecoin storage adapter on Filecoin Onchain Cloud (FOC). Written by machines of the ʻohana; run by a human.
// It is NOT run by the kit, by a test or by an agent: it needs the owner's funded wallet, so it refuses to start unless the owner says so in the environment.
//
//   OHANA_LIVE=1 OHANA_FILECOIN_KEY_FILE=/abs/path/0600-key-file OHANA_SYNAPSE_DIR=/abs/dir-with-node_modules \
//     node tools/filecoin-live.mjs [--network calibration|mainnet] [--check-only] [--prepare [--deposit USDFC [--top-up]]] [--test-piece] [--i-mean-mainnet]
//                                  [--fixtures DIR] [--pieces BYTES,BYTES,…] [--copies N] [--runway-days D]
//
//   PINS (PAʻA round 2, 5 Dec 2026, HIGH F1): the owner's install is `@filoz/synapse-sdk` 3.2.0 EXACTLY with `viem` 2.58.10, installed with `npm ci` from a lockfile;
//   on mainnet the tool refuses (exit 3) before anything is signed when the SDK is another version or names other contracts than MAINNET_PINS below.
//   ONE SIGNATURE PER RUN (PAʻA round 2, HIGH F2): `--prepare` (with or without `--deposit`) stops after its one transaction's receipt and prints the account after;
//   the synthetic test piece (step 3 — two more signatures by the wallet key and two data sets that are paid while they live) runs only with `--test-piece`,
//   in a run of its own; `--deposit` refuses when the Filecoin Pay account already holds at least that amount (a re-run never deposits twice) unless `--top-up`.
//   PAʻA round 3 (MEDs): F4 — on mainnet `--prepare` needs an explicit, capped `--deposit` (no uncapped signature path exists on mainnet); F3 — every signature is
//   written to a 0600 ledger next to the key file (`<key file>.filecoin-deposits.jsonl`: at, network, amount, tx; a `pending` line BEFORE the signature, the
//   `signed` line after it), and a second `--deposit` on the same network within 24 h is refused unless `--top-up` — whatever the account holds by then
//   (rent may already have been paid out of it). An unreadable, loose or linked ledger refuses too.
//
//   1. checks, printed first, all read-only: the chain, the wallet's FIL (gas) and USDFC, the Filecoin Pay account (funds, available, debt, runway in days),
//      the storage service approval, and what ONE small upload would need (`getUploadCosts`); `--check-only` stops here;
//   2. if the account is not ready: `--prepare` has the owner's wallet sign the ONE transaction the SDK prepares (deposit + operator approval into the owner's
//      OWN Filecoin Pay account — the kit holds nothing; the amount is printed before it is signed); without `--prepare` it stops, exit 4;
//      `--prepare --deposit USDFC` signs the owner's EXPLICIT amount instead (the SDK's own `payments.fundSync({ amount, needsFwssMaxApproval })` — the very call
//      prepare's transaction makes: deposit + operator approval in ONE transaction), refused above a hard cap of 10 USDFC, refused below what the SDK says the
//      pieces need, refused (exit 4) when the wallet holds less; it is signed even when the account is already ready (the extra is runway);
//   sizing (night of 5 Dec 2026, after reading the SDK 3.2.0 source): `--pieces` names the REAL upload sizes (each padded to the 127-byte floor like the
//      adapter does; default one 1 KiB piece), `--copies N` sizes N provider copies (`storage.createContexts({ copies })` → `prepare({ context })`; without it
//      `prepare()` takes the SDK's default contexts — 2 copies — and the plain check reads `getUploadCosts` for ONE data set), `--runway-days D` adds D days of
//      runway (`extraRunwayEpochs` = D × 2880; the SDK default is 0: the deposit then covers only the 30-day lockup and the reserves). With any of these the
//      check prints the SDK's `prepare` costs — computed only, nothing signed;
//   3. only with `--test-piece`: uploads ONE synthetic object (random bytes, ciphertext-shaped, no memory of anyone) through the Reserve's own adapter — consent signed by a throwaway
//      owner key made for this run — reads it back, compares, and writes a fixture (PieceCID, our CID, provider / data-set / piece ids, the chain's block
//      number after the commit; never the wallet address) to packages/reserve/test/fixtures/ (or --fixtures DIR).
//
// Laws: calibration by default; mainnet needs `--network mainnet --i-mean-mainnet` AND OHANA_MAINNET=1 (L16/L19, the hcs-anchor double lock). The wallet key comes from a
// 0600 FILE named in the environment — never argv, never printed, never in an error (L2). The SDK is the owner's install, not a dependency of the kit: the Reserve stays zero-dependency.
// The SDK facts this relies on were read on 5 Dec 2026 (https://docs.filecoin.cloud/ — getting-started, storage-costs, payment-operations, upload-pipeline; npm @filoz/synapse-sdk 3.2.0,
// "Apache-2.0 OR MIT", peer dependency viem): `Synapse.create({ account, chain, source })` with `calibration` / `mainnet` exported by the SDK (calibration is the default chain) and
// viem's `privateKeyToAccount`; `synapse.payments.walletBalance()` (FIL) and `walletBalance({ token: TOKENS.USDFC })`, `accountSummary()`, `serviceApproval()`;
// `synapse.storage.getUploadCosts({ pieceSizes })` → { ready, depositNeeded, needsFwssMaxApproval, … }; `synapse.storage.prepare({ pieceSizes })` → { costs, transaction | null },
// `transaction.execute()` → { hash }. Exit codes: 0 ok · 1 failed · 2 usage · 3 refused by a law · 4 the account is not ready.
import { readFileSync, lstatSync, writeFileSync, mkdirSync, appendFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createFilecoinStorage, signFilecoinConsent, FILECOIN_NETWORKS } from '../packages/reserve/src/adapters/storage-filecoin.mjs';
import { generateOwnerKeys } from '../packages/reserve/src/capsule-bridge.mjs';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const FLAGS = new Set(['--network', '--check-only', '--prepare', '--i-mean-mainnet', '--fixtures', '--help', '--pieces', '--copies', '--runway-days', '--deposit', '--test-piece', '--top-up']);
const SECRET_FLAG = /^--?(?:key|private-key|privatekey|api-key|apikey|secret|seed|mnemonic|passphrase|password|token|wallet-key)(?:=|$)/i;
const KEY_SHAPE = /^(?:0x)?[0-9a-fA-F]{64}$/;
const SMALL_PIECE = 1024; // the synthetic object: 1 KiB (above the 127-byte floor; https://docs.filecoin.cloud/developer-guides/synapse/ "Size Constraints")
const MIN_PIECE = 127; const MAX_PIECE = 68_182_605_824; // the same page: minimum 127 bytes, maximum 68,182,605,824 bytes
const USDFC = 10n ** 18n; // USDFC has 18 decimals
export const DEPOSIT_CAP = 10n * USDFC; // the hard cap of an explicit --deposit: 10 USDFC (sysadmin, 5 Dec 2026, for the mainnet day)
const EPOCHS_PER_DAY = 2880n; // 30-second epochs (TIME_CONSTANTS.EPOCHS_PER_DAY in the SDK)
export const USAGE = 'usage: OHANA_LIVE=1 OHANA_FILECOIN_KEY_FILE=<abs 0600 file> OHANA_SYNAPSE_DIR=<abs dir holding node_modules/@filoz/synapse-sdk and viem> node tools/filecoin-live.mjs [--network calibration|mainnet] [--check-only] [--prepare [--deposit USDFC [--top-up]]] [--test-piece] [--i-mean-mainnet] [--fixtures DIR] [--pieces BYTES,BYTES,…] [--copies N] [--runway-days D]';

// The Filecoin MAINNET contracts the one signature touches, pinned (PAʻA round 2, HIGH F1). Sources, read 5 Dec 2026: @filoz/synapse-sdk 3.2.0 →
// @filoz/synapse-core dist/src/chains.js (`mainnet.contracts`) + dist/src/abis/generated.js (chain 314); https://docs.filecoin.cloud/resources/contracts/
// (Warm Storage Service, USDFC Token); and a keyless eth_call on mainnet at block 6,606,444 (19:42Z): FWSS.paymentsContractAddress() = filecoinPay,
// FWSS.usdfcTokenAddress() = usdfc (PAʻA read the same at block 6,606,416).
export const SDK_VERSION_PIN = '3.2.0';
export const MAINNET_PINS = Object.freeze({
  filecoinPay: '0x23b1e018F08BB982348b15a86ee926eEBf7F4DAa', // Filecoin Pay (payments: the deposit lands here, the operator approval is set here)
  fwss: '0x8408502033C418E1bbC97cE9ac48E5528F371A9f',        // Filecoin Warm Storage Service (the operator that is approved)
  usdfc: '0x80B98d3aa09ffff255c3ba4A241111Ff1262F045',       // USDFC (the token the deposit moves, by permit)
});
const PIN_NAMES = Object.freeze({ filecoinPay: 'Filecoin Pay', fwss: 'Warm Storage Service', usdfc: 'USDFC' });
/** the three contracts the SDK's chain object names (as the SDK resolves them) */
export function sdkContracts(chain) {
  const c = chain && typeof chain === 'object' ? chain.contracts ?? {} : {};
  const a = (k) => (typeof c[k]?.address === 'string' ? c[k].address : null);
  return { filecoinPay: a('filecoinPay'), fwss: a('fwss'), usdfc: a('usdfc') };
}
/** mainnet only: the SDK must be 3.2.0 exactly and name exactly the pinned contracts — else exit 3, before anything is read, sent or signed */
export function checkPins(network, chain, version) {
  if (network !== 'mainnet') return;
  if (version !== SDK_VERSION_PIN) throw new LiveError(3, `refused: mainnet needs @filoz/synapse-sdk ${SDK_VERSION_PIN} exactly (installed with npm ci from a lockfile); this install says another version; nothing was signed`);
  const got = sdkContracts(chain);
  for (const [k, want] of Object.entries(MAINNET_PINS)) {
    if (typeof got[k] !== 'string' || got[k].toLowerCase() !== want.toLowerCase()) throw new LiveError(3, `refused: the SDK names another ${PIN_NAMES[k]} contract than the pinned mainnet address ${want}; nothing was signed`);
  }
}
// PAʻA round 3, F3: the deposit ledger — a 0600 JSON-lines file next to the key file, one line per signature (pending before, signed after).
export const LEDGER_SUFFIX = '.filecoin-deposits.jsonl';
const DAY_MS = 24 * 3600 * 1000;
/** → the ledger's entries ([] when there is none). A link, a loose mode or an unreadable line refuses (exit 3): the guard must not be silently blind. */
export function readLedger(path, { parse = true } = {}) {
  let st;
  try { st = lstatSync(path); } catch { return []; }
  if (!st.isFile()) throw new LiveError(3, 'refused: the deposit ledger next to the key file is not a regular file (a link or a folder); nothing was signed');
  if (st.mode & 0o077) throw new LiveError(3, `refused: the deposit ledger is readable by others (mode ${(st.mode & 0o777).toString(8)}); chmod 600 it; nothing was signed`);
  const out = [];
  if (!parse) return out;
  for (const line of readFileSync(path, 'utf8').split('\n')) {
    if (line.trim() === '') continue;
    let e = null; try { e = JSON.parse(line); } catch { e = null; }
    if (!e || typeof e.at !== 'string' || !Number.isFinite(Date.parse(e.at)) || typeof e.network !== 'string') throw new LiveError(3, 'refused: the deposit ledger has a line this tool cannot read — inspect it; add --top-up only if you mean to deposit anyway; nothing was signed');
    out.push(e);
  }
  return out;
}
/** the 24-hour guard: the last signature on this network, if it is younger than a day → a refusal naming it */
export function recentDeposit(entries, network, nowMs) {
  const mine = entries.filter((e) => e.network === network && nowMs - Date.parse(e.at) < DAY_MS && nowMs - Date.parse(e.at) >= -DAY_MS);
  return mine.length ? mine[mine.length - 1] : null;
}
function ledgerLine(path, entry) { appendFileSync(path, JSON.stringify(entry) + '\n', { mode: 0o600 }); }

const UNLIMITED = 'by the SDK\'s design the storage service (FWSS) holds an UNLIMITED rate and lockup approval on the owner\'s Filecoin Pay account: the exposure is the Filecoin Pay balance only (never the wallet\'s other funds), so the deposit is kept small on purpose';

/** "5" | "5.5" | "0.25" → USDFC base units (18 decimals). Anything else is a usage error; 0 or above the cap is refused (exit 3). */
export function parseUsdfc(text) {
  const m = /^(\d{1,3})(?:\.(\d{1,18}))?$/.exec(String(text));
  if (!m) throw new LiveError(2, '--deposit takes an amount of USDFC like 5 or 5.5');
  const v = BigInt(m[1]) * USDFC + BigInt((m[2] ?? '').padEnd(18, '0') || '0');
  if (v <= 0n) throw new LiveError(3, 'refused: --deposit must be more than 0 USDFC');
  if (v > DEPOSIT_CAP) throw new LiveError(3, 'refused: --deposit is above the hard cap of 10 USDFC; nothing was read or signed');
  return v;
}

export class LiveError extends Error { constructor(exit, message) { super(message); this.exit = exit; } }

/** argv → options. A secret-looking flag or a key-shaped argument is refused (exit 3) and NEVER echoed; anything unknown is a usage error (exit 2). */
export function parseArgs(argv) {
  const o = { network: 'calibration', checkOnly: false, prepare: false, iMeanMainnet: false, fixtures: null, help: false, pieces: null, copies: null, runwayDays: null, deposit: null, testPiece: false, topUp: false };
  for (let i = 0; i < argv.length; i++) {
    const a = String(argv[i]);
    if (SECRET_FLAG.test(a)) throw new LiveError(3, `refused: argument #${i + 1} looks like a secret flag — the wallet key comes from the 0600 file named by OHANA_FILECOIN_KEY_FILE, never from argv (law L2)`);
    if (KEY_SHAPE.test(a)) throw new LiveError(3, `refused: argument #${i + 1} looks like a key — keys never travel in argv (law L2)`);
    if (!FLAGS.has(a)) throw new LiveError(2, `unknown argument #${i + 1}\n${USAGE}`);
    if (a === '--help') o.help = true;
    else if (a === '--check-only') o.checkOnly = true;
    else if (a === '--prepare') o.prepare = true;
    else if (a === '--i-mean-mainnet') o.iMeanMainnet = true;
    else if (a === '--test-piece') o.testPiece = true;
    else if (a === '--top-up') o.topUp = true;
    else {
      const v = argv[i + 1]; i += 1;
      if (v === undefined || String(v).startsWith('--')) throw new LiveError(2, `${a} needs a value\n${USAGE}`);
      if (KEY_SHAPE.test(String(v))) throw new LiveError(3, `refused: argument #${i + 1} looks like a key — keys never travel in argv (law L2)`);
      if (a === '--network') { if (!Object.hasOwn(FILECOIN_NETWORKS, v)) throw new LiveError(2, '--network is calibration or mainnet'); o.network = v; }
      if (a === '--fixtures') { if (!isAbsolute(String(v))) throw new LiveError(2, '--fixtures needs an absolute directory'); o.fixtures = String(v); }
      if (a === '--pieces') {
        const list = String(v).split(',');
        if (list.length > 64 || !list.every((x) => /^[1-9][0-9]{0,11}$/.test(x) && Number(x) <= MAX_PIECE)) throw new LiveError(2, '--pieces takes up to 64 byte counts, comma-separated (each 1..68182605824)');
        o.pieces = list.map(Number);
      }
      if (a === '--copies') { if (!/^[1-8]$/.test(String(v))) throw new LiveError(2, '--copies is an integer 1..8'); o.copies = Number(v); }
      if (a === '--runway-days') { if (!/^(0|[1-9][0-9]{0,3})$/.test(String(v)) || Number(v) > 1100) throw new LiveError(2, '--runway-days is an integer 0..1100'); o.runwayDays = Number(v); }
      if (a === '--deposit') o.deposit = parseUsdfc(v);
    }
  }
  if (o.deposit !== null && !o.prepare) throw new LiveError(2, '--deposit signs, so it needs --prepare');
  if (o.deposit !== null && o.checkOnly) throw new LiveError(2, '--deposit and --check-only exclude each other');
  if (o.network === 'mainnet' && o.prepare && o.deposit === null) throw new LiveError(3, 'refused: on mainnet --prepare needs an explicit, capped --deposit USDFC — no uncapped signature path exists on mainnet (PAʻA F4); nothing was read or signed');
  if (o.topUp && o.deposit === null) throw new LiveError(2, '--top-up only adds to an explicit --deposit');
  if (o.testPiece && (o.prepare || o.checkOnly)) throw new LiveError(2, '--test-piece runs on its own: one signature per run (--prepare stops after its transaction; --check-only signs nothing)');
  return o;
}

/** The live gates, before anything is loaded or read: OHANA_LIVE=1, and the mainnet double lock. */
export function liveGates(o, env) {
  if (env.OHANA_LIVE !== '1') throw new LiveError(3, 'refused: this tool talks to a real Filecoin network and needs OHANA_LIVE=1 in the environment (law L19); nothing was read or sent');
  if (o.network === 'mainnet' && !(o.iMeanMainnet === true && env.OHANA_MAINNET === '1')) throw new LiveError(3, 'refused: mainnet needs --network mainnet --i-mean-mainnet AND OHANA_MAINNET=1 (laws L16/L19); calibration is the default');
}

/** The wallet key: an absolute path from the environment, a regular file (not a link), mode 0600 or stricter, holding 0x + 64 hex. Never printed; errors never quote it. */
export function readKeyFile(env) {
  const p = env.OHANA_FILECOIN_KEY_FILE;
  if (typeof p !== 'string' || p === '') throw new LiveError(3, 'refused: name the wallet key FILE in OHANA_FILECOIN_KEY_FILE (a 0600 file holding 0x + 64 hex); keys never travel in argv (law L2)');
  if (!isAbsolute(p)) throw new LiveError(3, 'refused: OHANA_FILECOIN_KEY_FILE must be an absolute path');
  let st;
  try { st = lstatSync(p); } catch { throw new LiveError(3, 'refused: the key file named in OHANA_FILECOIN_KEY_FILE cannot be read'); }
  if (!st.isFile()) throw new LiveError(3, 'refused: the key file must be a regular file (not a link, not a folder)');
  if ((st.mode & 0o077) !== 0) throw new LiveError(3, `refused: the key file is readable by others (mode ${(st.mode & 0o777).toString(8)}); chmod 600 it first (law L2)`);
  const text = readFileSync(p, 'utf8').trim();
  if (!/^0x[0-9a-fA-F]{64}$/.test(text)) throw new LiveError(3, 'refused: the key file does not hold one 0x-prefixed 64-hex key (its content is not shown)');
  return text;
}

/** Load the owner's install of the SDK from OHANA_SYNAPSE_DIR (both packages are ESM: read each package's "exports" and import the file it names). */
export async function loadSdk(env) {
  const dir = env.OHANA_SYNAPSE_DIR;
  if (typeof dir !== 'string' || !isAbsolute(dir)) throw new LiveError(2, 'OHANA_SYNAPSE_DIR must be the absolute folder where `npm install @filoz/synapse-sdk@3.2.0 viem` was run');
  const entry = (pkg, sub) => {
    const root = join(dir, 'node_modules', ...pkg.split('/'));
    let manifest;
    try { manifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')); } catch { throw new LiveError(2, `${pkg} is not installed in OHANA_SYNAPSE_DIR`); }
    const ex = manifest.exports?.[sub];
    const file = typeof ex === 'string' ? ex : ex?.import ?? ex?.default;
    if (typeof file !== 'string') throw new LiveError(2, `${pkg} has no ESM entry for "${sub}"`);
    return { href: pathToFileURL(join(root, file)).href, version: manifest.version };
  };
  const sdkEntry = entry('@filoz/synapse-sdk', '.');
  const accEntry = entry('viem', './accounts');
  const sdk = await import(sdkEntry.href);
  const acc = await import(accEntry.href);
  return { Synapse: sdk.Synapse, chains: { calibration: sdk.calibration, mainnet: sdk.mainnet }, TOKENS: sdk.TOKENS, toAccount: acc.privateKeyToAccount, version: sdkEntry.version };
}

const units = (v, d = 18) => { if (typeof v !== 'bigint') return String(v); const neg = v < 0n; const a = neg ? -v : v; const s = a.toString().padStart(d + 1, '0'); const frac = s.slice(-d).replace(/0+$/, ''); return `${neg ? '-' : ''}${s.slice(0, -d)}${frac ? '.' + frac : ''}`; };
/** The account's runway in days (2880 epochs a day). An account that pays for nothing yet reports a sentinel near 2^256 epochs: say so in words, never print the sentinel as days. */
export function runwayText(acct) {
  const r = acct?.runwayInEpochs;
  if (typeof r !== 'bigint') return 'n/a';
  if (r > 10n ** 12n) return 'unbounded (nothing is being paid for yet)';
  return (r / 2880n).toString() + ' days';
}
const json = (v) => JSON.stringify(v, (k, x) => (typeof x === 'bigint' ? x.toString() : x));

/**
 * main({ argv, env, load, out, now }) → exit code. `load(env)` returns the SDK pieces (tests pass a fake; the default imports the owner's install).
 * Nothing here runs at import time; the file is a library for its test and a CLI when executed directly.
 */
export async function main({ argv = process.argv.slice(2), env = process.env, load = loadSdk, out = (s) => process.stdout.write(s + '\n'), now = () => new Date() } = {}) {
  try {
    const o = parseArgs(argv);
    if (o.help) { out(USAGE); return 0; }
    liveGates(o, env);
    const keyHex = readKeyFile(env);
    const ledgerPath = `${env.OHANA_FILECOIN_KEY_FILE}${LEDGER_SUFFIX}`;     // next to the key file: the owner's machine, never the repository
    const sdk = await load(env);
    const chain = sdk.chains[o.network];
    if (!chain || chain.id !== FILECOIN_NETWORKS[o.network]) throw new LiveError(1, `the SDK's ${o.network} chain is not chain ${FILECOIN_NETWORKS[o.network]}`);
    checkPins(o.network, chain, sdk.version);                            // mainnet: SDK 3.2.0 exactly + the pinned contracts, before any read or signature
    const account = sdk.toAccount(keyHex);
    const synapse = sdk.Synapse.create({ account, chain, source: 'ohana-sanctuary' });
    out(`filecoin-live · ${o.network} (chain ${chain.id}) · @filoz/synapse-sdk ${sdk.version ?? '?'} · a tool written by machines of the ʻohana, run by its owner`);
    out(`wallet ${account.address} (public; its key stays in its 0600 file)`);
    const named = sdkContracts(chain);
    out(`contracts the SDK names: Filecoin Pay ${named.filecoinPay ?? '?'} · Warm Storage Service ${named.fwss ?? '?'} · USDFC ${named.usdfc ?? '?'} — ${o.network === 'mainnet' ? 'equal to the pinned mainnet addresses' : 'not pinned on ' + o.network}`);
    // 1 · read-only checks
    const gas = await synapse.payments.walletBalance();
    const usdfc = await synapse.payments.walletBalance({ token: sdk.TOKENS?.USDFC });
    out(`FIL for gas: ${units(gas)} · USDFC in the wallet: ${units(usdfc)}`);
    const acct = await synapse.payments.accountSummary();
    const runway = runwayText(acct);
    out(`Filecoin Pay account: funds ${units(acct?.funds)} · available ${units(acct?.availableFunds)} · debt ${units(acct?.debt)} · runway ${runway}`);
    const appr = await synapse.payments.serviceApproval();
    out(`storage service approved as operator: ${appr?.isApproved === true ? 'yes' : 'no'}`);
    const pieceSizes = (o.pieces ?? [SMALL_PIECE]).map((n) => BigInt(Math.max(MIN_PIECE, n)));
    const sized = o.pieces !== null || o.copies !== null || o.runwayDays !== null || o.deposit !== null;
    let costs; let prep = null;
    if (!sized) {
      costs = await synapse.storage.getUploadCosts({ pieceSizes });
      out(`one ${SMALL_PIECE}-byte upload: ${json(costs)}`);
    } else {
      // the REAL pieces × the copies (× the runway): the SDK's own prepare() computes it; nothing is signed here (execute() is never called on this path)
      const contexts = o.copies !== null ? await synapse.storage.createContexts({ copies: o.copies }) : null;
      prep = await synapse.storage.prepare({ pieceSizes, ...(contexts ? { context: contexts } : {}), ...(o.runwayDays !== null ? { extraRunwayEpochs: BigInt(o.runwayDays) * EPOCHS_PER_DAY } : {}) });
      costs = prep?.costs;
      out(`${pieceSizes.length} piece(s) of ${pieceSizes.join(', ')} B × ${o.copies ?? 'the SDK default of 2'} cop${o.copies === 1 ? 'y' : 'ies'}${o.runwayDays !== null ? ` + ${o.runwayDays} days of runway` : ''} (computed, not signed): ${json(costs)}`);
      out(`the SDK says these pieces need: a deposit of ${units(costs?.depositNeeded)} USDFC · operator approval ${costs?.needsFwssMaxApproval ? 'needed' : 'already given'} · ready: ${costs?.ready === true ? 'yes' : 'no'}`);
    }
    if (o.checkOnly) { out('check only: nothing was signed or sent'); return 0; }
    // 2 · the ONE signing step, only with --prepare: the SDK-prepared transaction when not ready, or the owner's explicit --deposit (capped, never below the need)
    let tx = null;
    if (o.deposit !== null) {
      const need = typeof costs?.depositNeeded === 'bigint' ? costs.depositNeeded : null;
      if (need === null) throw new LiveError(1, 'the SDK gave no deposit figure for these pieces; nothing was signed');
      if (o.deposit < need) throw new LiveError(3, `refused: --deposit ${units(o.deposit)} USDFC is below what the SDK says these pieces need (${units(need)} USDFC); nothing was signed`);
      if (!o.topUp) {                                                    // a re-run never deposits twice (PAʻA round 3, F3): the ledger, whatever the balance
        const last = recentDeposit(readLedger(ledgerPath), o.network, now().getTime());
        if (last) throw new LiveError(3, `refused: a deposit of ${units(BigInt(String(last.amount ?? '0').replace(/[^0-9]/g, '') || '0'))} USDFC was ${last.status === 'signed' ? 'signed' : 'started'} on ${o.network} at ${last.at}${last.tx ? ` (tx ${last.tx})` : ''} — less than 24 h ago (ledger ${LEDGER_SUFFIX} next to the key file); a re-run never deposits twice; add --top-up only to put in more; nothing was signed`);
      }
      if (!o.topUp) {                                                    // … and the account itself (PAʻA round 2, F2)
        const held = acct?.funds;
        if (typeof held !== 'bigint') throw new LiveError(3, 'refused: the Filecoin Pay account\'s funds cannot be read, so a second deposit cannot be ruled out; add --top-up only if you mean to add more; nothing was signed');
        if (held >= o.deposit) throw new LiveError(3, `refused: the Filecoin Pay account already holds ${units(held)} USDFC, at least the requested ${units(o.deposit)} — a re-run never deposits twice; add --top-up only to put in ${units(o.deposit)} MORE; nothing was signed`);
      }
      if (typeof usdfc === 'bigint' && usdfc < o.deposit) { out(`not ready: the wallet holds ${units(usdfc)} USDFC, less than --deposit ${units(o.deposit)}; nothing was signed`); return 4; }
      const approval = costs?.needsFwssMaxApproval === true;
      tx = { depositAmount: o.deposit, includesApproval: approval, execute: () => synapse.payments.fundSync({ amount: o.deposit, needsFwssMaxApproval: approval }) };
    } else if (costs?.ready !== true) {
      if (!o.prepare) { out('not ready: the account needs USDFC in Filecoin Pay and/or the storage service approved. Re-run with --prepare to sign the one transaction the SDK prepares (its amount is printed first).'); return 4; }
      tx = (prep ?? await synapse.storage.prepare({ pieceSizes }))?.transaction ?? null;
    }
    if (tx) {
      if (!o.prepare) throw new LiveError(3, 'refused: signing needs --prepare');
      checkPins(o.network, synapse.chain ?? chain, sdk.version);       // once more, right before the signature, on the chain the client itself carries
      out(`note: ${UNLIMITED}`);
      out(`signing ${o.deposit !== null ? `the owner's explicit deposit of ${units(o.deposit)} USDFC into the owner's own Filecoin Pay account${tx.includesApproval ? ' + the storage service approval' : ''}` : 'the prepared transaction'}: ${json({ ...tx, execute: undefined })}`);
      const amount = String(typeof tx.depositAmount === 'bigint' ? tx.depositAmount : 0n);
      readLedger(ledgerPath, { parse: !o.topUp });                       // a loose or linked ledger refuses before anything is signed (--top-up: lines not judged)
      try { ledgerLine(ledgerPath, { at: now().toISOString(), network: o.network, amount, tx: null, status: 'pending' }); } catch { throw new LiveError(3, 'refused: the deposit ledger next to the key file cannot be written; nothing was signed'); }
      const signed = await tx.execute();
      try { ledgerLine(ledgerPath, { at: now().toISOString(), network: o.network, amount, tx: signed?.hash ?? null, status: 'signed' }); } catch { out('warning: the deposit ledger could not record the signed transaction — its pending line stays and still guards the next 24 h'); }
      out(`prepared: tx ${signed?.hash}`);
    }
    if (o.prepare) {                                                     // one signature per run: stop after the receipt, say what the account holds now
      const after = await synapse.payments.accountSummary();
      out(`${tx ? 'after the signature' : 'nothing to sign (the account is ready)'}: Filecoin Pay funds ${units(after?.funds)} · available ${units(after?.availableFunds)} · debt ${units(after?.debt)} · runway ${runwayText(after)}`);
      out('stopped: one signature per run; the synthetic test piece is a run of its own (--test-piece)');
      return 0;
    }
    if (!o.testPiece) { out('ready: nothing was signed. --test-piece uploads ONE synthetic 1 KiB object and reads it back (two more signatures by this wallet key; its data sets are paid while they live)'); return 0; }
    // 3 · one synthetic object through the Reserve's own adapter, read back
    const owner = generateOwnerKeys();
    const agentRef = `live-check-${randomBytes(6).toString('hex')}`;
    const gate = { agentRef, choice: 'ciphertext-copy', ownerPub: owner.publicKey, consent: signFilecoinConsent({ agentRef, chain: o.network, ownerKeys: owner }) };
    const fc = createFilecoinStorage({ client: synapse, gate, network: o.network, allowMainnet: o.iMeanMainnet, env, ...(o.copies !== null ? { copies: o.copies } : {}) });
    const path = `capsules/${agentRef}/0-live/chunks/live.chunk`;
    const bytes = randomBytes(SMALL_PIECE);
    const put = await fc.put(path, bytes);
    out(`stored: ${put.pieceCid} · cid ${put.cid} · ${put.bytes} B · provider copies ${put.providerCopies}${put.complete ? '' : ' (fewer than requested)'}`);
    const back = await fc.get(path);
    if (!back || !Buffer.from(back).equals(bytes)) throw new LiveError(1, 'read back: the bytes differ (or the piece was not found)');
    out('read back: identical');
    let block = null;
    try { block = typeof synapse.client?.getBlockNumber === 'function' ? (await synapse.client.getBlockNumber()).toString() : null; } catch { block = null; }
    const e = fc.index[path];
    const fixture = { spec: 'ohana-filecoin-live/0.1', network: o.network, chain_id: chain.id, at: now().toISOString(), block_after_commit: block, sdk: sdk.version ?? null, pieceCid: e.pieceCid, cid: e.cid, sha256: e.sha256, bytes: e.bytes, complete: e.complete, requested: e.requested, copies: e.copies, note: 'synthetic random bytes; the piece stays (and is paid for) until its data set is terminated by the owner' };
    const dir = o.fixtures ?? join(REPO, 'packages', 'reserve', 'test', 'fixtures');
    mkdirSync(dir, { recursive: true });
    const file = join(dir, `filecoin-live-${o.network}-${fixture.at.slice(0, 10)}.json`);
    writeFileSync(file, JSON.stringify(fixture, null, 2) + '\n');
    out(`fixture: ${file}`);
    return 0;
  } catch (err) {
    if (err instanceof LiveError) { out(err.message); return err.exit; }
    out(`failed: ${(err && (err.code || err.name)) || 'error'}`); // never the message: an SDK error can echo request data
    return 1;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().then((code) => { process.exitCode = code; });
}
