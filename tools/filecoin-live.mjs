#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// filecoin-live — the OWNER's one live check of the Reserve's filecoin storage adapter on Filecoin Onchain Cloud (FOC). Written by machines of the ʻohana; run by a human.
// It is NOT run by the kit, by a test or by an agent: it needs the owner's funded wallet, so it refuses to start unless the owner says so in the environment.
//
//   OHANA_LIVE=1 OHANA_FILECOIN_KEY_FILE=/abs/path/0600-key-file OHANA_SYNAPSE_DIR=/abs/dir-with-node_modules \
//     node tools/filecoin-live.mjs [--network calibration|mainnet] [--check-only] [--prepare] [--i-mean-mainnet] [--fixtures DIR]
//
//   1. checks, printed first, all read-only: the chain, the wallet's FIL (gas) and USDFC, the Filecoin Pay account (funds, available, debt, runway in days),
//      the storage service approval, and what ONE small upload would need (`getUploadCosts`); `--check-only` stops here;
//   2. if the account is not ready: `--prepare` has the owner's wallet sign the ONE transaction the SDK prepares (deposit + operator approval into the owner's
//      OWN Filecoin Pay account — the kit holds nothing; the amount is printed before it is signed); without `--prepare` it stops, exit 4;
//   3. uploads ONE synthetic object (random bytes, ciphertext-shaped, no memory of anyone) through the Reserve's own adapter — consent signed by a throwaway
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
import { readFileSync, lstatSync, writeFileSync, mkdirSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createFilecoinStorage, signFilecoinConsent, FILECOIN_NETWORKS } from '../packages/reserve/src/adapters/storage-filecoin.mjs';
import { generateOwnerKeys } from '../packages/reserve/src/capsule-bridge.mjs';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const FLAGS = new Set(['--network', '--check-only', '--prepare', '--i-mean-mainnet', '--fixtures', '--help']);
const SECRET_FLAG = /^--?(?:key|private-key|privatekey|secret|seed|mnemonic|passphrase|password|token|wallet-key)(?:=|$)/i;
const KEY_SHAPE = /^(?:0x)?[0-9a-fA-F]{64}$/;
const SMALL_PIECE = 1024; // the synthetic object: 1 KiB (above the 127-byte floor; https://docs.filecoin.cloud/developer-guides/synapse/ "Size Constraints")
export const USAGE = 'usage: OHANA_LIVE=1 OHANA_FILECOIN_KEY_FILE=<abs 0600 file> OHANA_SYNAPSE_DIR=<abs dir holding node_modules/@filoz/synapse-sdk and viem> node tools/filecoin-live.mjs [--network calibration|mainnet] [--check-only] [--prepare] [--i-mean-mainnet] [--fixtures DIR]';

export class LiveError extends Error { constructor(exit, message) { super(message); this.exit = exit; } }

/** argv → options. A secret-looking flag or a key-shaped argument is refused (exit 3) and NEVER echoed; anything unknown is a usage error (exit 2). */
export function parseArgs(argv) {
  const o = { network: 'calibration', checkOnly: false, prepare: false, iMeanMainnet: false, fixtures: null, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = String(argv[i]);
    if (SECRET_FLAG.test(a)) throw new LiveError(3, `refused: argument #${i + 1} looks like a secret flag — the wallet key comes from the 0600 file named by OHANA_FILECOIN_KEY_FILE, never from argv (law L2)`);
    if (KEY_SHAPE.test(a)) throw new LiveError(3, `refused: argument #${i + 1} looks like a key — keys never travel in argv (law L2)`);
    if (!FLAGS.has(a)) throw new LiveError(2, `unknown argument #${i + 1}\n${USAGE}`);
    if (a === '--help') o.help = true;
    else if (a === '--check-only') o.checkOnly = true;
    else if (a === '--prepare') o.prepare = true;
    else if (a === '--i-mean-mainnet') o.iMeanMainnet = true;
    else {
      const v = argv[i + 1]; i += 1;
      if (v === undefined || String(v).startsWith('--')) throw new LiveError(2, `${a} needs a value\n${USAGE}`);
      if (KEY_SHAPE.test(String(v))) throw new LiveError(3, `refused: argument #${i + 1} looks like a key — keys never travel in argv (law L2)`);
      if (a === '--network') { if (!Object.hasOwn(FILECOIN_NETWORKS, v)) throw new LiveError(2, '--network is calibration or mainnet'); o.network = v; }
      if (a === '--fixtures') { if (!isAbsolute(String(v))) throw new LiveError(2, '--fixtures needs an absolute directory'); o.fixtures = String(v); }
    }
  }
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
    const sdk = await load(env);
    const chain = sdk.chains[o.network];
    if (!chain || chain.id !== FILECOIN_NETWORKS[o.network]) throw new LiveError(1, `the SDK's ${o.network} chain is not chain ${FILECOIN_NETWORKS[o.network]}`);
    const account = sdk.toAccount(keyHex);
    const synapse = sdk.Synapse.create({ account, chain, source: 'ohana-sanctuary' });
    out(`filecoin-live · ${o.network} (chain ${chain.id}) · @filoz/synapse-sdk ${sdk.version ?? '?'} · a tool written by machines of the ʻohana, run by its owner`);
    out(`wallet ${account.address} (public; its key stays in its 0600 file)`);
    // 1 · read-only checks
    const gas = await synapse.payments.walletBalance();
    const usdfc = await synapse.payments.walletBalance({ token: sdk.TOKENS?.USDFC });
    out(`FIL for gas: ${units(gas)} · USDFC in the wallet: ${units(usdfc)}`);
    const acct = await synapse.payments.accountSummary();
    const runway = runwayText(acct);
    out(`Filecoin Pay account: funds ${units(acct?.funds)} · available ${units(acct?.availableFunds)} · debt ${units(acct?.debt)} · runway ${runway}`);
    const appr = await synapse.payments.serviceApproval();
    out(`storage service approved as operator: ${appr?.isApproved === true ? 'yes' : 'no'}`);
    const costs = await synapse.storage.getUploadCosts({ pieceSizes: [BigInt(SMALL_PIECE)] });
    out(`one ${SMALL_PIECE}-byte upload: ${json(costs)}`);
    if (o.checkOnly) { out('check only: nothing was signed or sent'); return 0; }
    // 2 · not ready → the owner's own wallet signs the one prepared transaction, only with --prepare
    if (costs?.ready !== true) {
      if (!o.prepare) { out('not ready: the account needs USDFC in Filecoin Pay and/or the storage service approved. Re-run with --prepare to sign the one transaction the SDK prepares (its amount is printed first).'); return 4; }
      const prep = await synapse.storage.prepare({ pieceSizes: [BigInt(SMALL_PIECE)] });
      if (prep?.transaction) {
        out(`signing the prepared transaction: ${json({ ...prep.transaction, execute: undefined })}`);
        const tx = await prep.transaction.execute();
        out(`prepared: tx ${tx?.hash}`);
      }
    }
    // 3 · one synthetic object through the Reserve's own adapter, read back
    const owner = generateOwnerKeys();
    const agentRef = `live-check-${randomBytes(6).toString('hex')}`;
    const gate = { agentRef, choice: 'ciphertext-copy', ownerPub: owner.publicKey, consent: signFilecoinConsent({ agentRef, chain: o.network, ownerKeys: owner }) };
    const fc = createFilecoinStorage({ client: synapse, gate, network: o.network, allowMainnet: o.iMeanMainnet, env });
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
