#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// cloud-live — the OWNER's one live check of a cloud storage driver (s3 · gdrive · notion · fileverse) under the Reserve's object storage adapter. Written by machines of the
// ʻohana (lane cloud-storage, 20 Dec 2026); run by a human. It is NOT run by the kit, by a test or by an agent: it needs the owner's own account and credentials, so it refuses to
// start unless the owner says so in the environment, and it reads credentials from ONE 0600 JSON file only — never argv, never printed, never in an error (law L2).
//
//   OHANA_LIVE=1 OHANA_CLOUD_CONFIG=/abs/path/0600-config.json node tools/cloud-live.mjs <s3|gdrive|notion|fileverse> [--check-only] [--fixtures DIR]
//
//   The config file (JSON, mode 0600, owned by you) — one object per provider you use:
//     { "s3":        { "endpoint": "https://…", "region": "us-east-1", "bucket": "…", "accessKeyId": "…", "secretAccessKey": "…", "sessionToken": "…"?, "virtualHost": false?, "writeOnce": true? },
//       "gdrive":    { "folderId": "…", "accessToken": "ya29.…" }                    ← a CURRENT access token you minted with your own OAuth client (scope drive.file); it expires in an hour
//       "notion":    { "parentPageId": "…", "token": "ntn_…" }                          ← your internal integration's token; the page must be shared with the connection
//       "fileverse": { "chain": "sepolia"|"gnosis", "namespace": "…", "sdkDir": "/abs/dir with node_modules/@fileverse/agents", "walletKeyFile": "/abs/0600 file holding 0x + 64 hex", "pimlicoApiKey": "…", "pinataJwt": "…", "pinataGateway": "<name>.mypinata.cloud" },
//       "arweave":   { "endpoint": "https://arweave.net", "walletFile": "/abs/0600 JWK file (the RSA-4096 wallet; AR on it)" } }        ← thirds v0.2: the pay-once third side; EVERY put is a real AR fee (mainnet only: --i-mean-mainnet + OHANA_MAINNET=1); --check-only reads /price only
//   The Fileverse wallet key is NOT in the config: it sits in its own 0600 file named by walletKeyFile (the filecoin-live pattern, law L2); a wallet made only for this, never a main wallet.
//   Fileverse is sepolia by default; gnosis (mainnet: a sponsored UserOperation billed to your Pimlico pay-as-you-go plan) needs `--i-mean-mainnet` AND OHANA_MAINNET=1 (laws L16/L19).
//
//   FILEVERSE AND THE PORTAL (PAʻA CLOUD-5): this tool DEPLOYS NOTHING. The SDK's setupStorage() deploys a portal on its first run (a Pinata upload + a sponsored UserOperation,
//   billed on gnosis) and writes the portal's secrets in plaintext to ./creds/<namespace>-<chain>.json in the CURRENT directory. So: `--check-only` constructs the Agent and never calls
//   setupStorage(); a run WITHOUT --check-only is REFUSED unless that creds file already exists in the current directory — deploy the portal once by your own hands (the SDK's README,
//   from a scratch folder you own), then run this tool FROM that folder, where setupStorage() only LOADS the portal. Never run it from the repository.
//   SECRETS IN ERRORS (PAʻA CLOUD-1): the Pimlico key rides in the RPC URL the SDK builds, and viem puts that URL into error messages; the SDK also console.error()s them. Every SDK
//   call here runs with the console silenced, and anything this tool prints about an error is the error's NAME plus a SCRUBBED message (scrub(): apikey= values, Bearer tokens,
//   JWT-shaped strings, hex addresses, any 32+ character token) — no stack, no cause, no details.
//
//   What it does: 1. reads the config (refuses a loose mode, a link, a missing provider); 2. builds the driver exactly as the Reserve would and prints describe() (no secret in it);
//   3. --check-only stops here (gdrive/notion/s3: one authenticated LIST of the account, read-only; fileverse: the Agent constructed, nothing called); 4. else it puts ONE synthetic
//   object (random bytes, ciphertext-shaped, no memory of anyone; path capsules/<throwaway ref>/1-live/chunks/00.chunk) through the adapter — consent signed by a throwaway owner key
//   made for this run — reads it back, compares the sha-256, and writes a fixture (provider, place, ref, CID, bytes, the day) to packages/reserve/test/fixtures/ (or --fixtures DIR).
//   The object STAYS in your account: the kit has no delete (law L5) — remove it with your own hands if you want. Fileverse is a PUBLIC pin: the synthetic object is random bytes, so
//   nothing of anyone is published; the fixture says so.
//   Exit codes: 0 ok · 1 failed · 2 usage · 3 refused by a law.
import { readFileSync, lstatSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { randomBytes, createHash } from 'node:crypto';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createObjectStorage, signCloudConsent } from '../packages/reserve/src/adapters/storage-object.mjs';
import { createS3Driver } from '../packages/reserve/src/adapters/drivers/s3.mjs';
import { createGDriveDriver } from '../packages/reserve/src/adapters/drivers/gdrive.mjs';
import { createNotionDriver } from '../packages/reserve/src/adapters/drivers/notion.mjs';
import { createFileverseDriver } from '../packages/reserve/src/adapters/drivers/fileverse.mjs';
import { createArweaveDriver } from '../packages/reserve/src/adapters/drivers/arweave.mjs';
import { generateOwnerKeys } from '../packages/reserve/src/capsule-bridge.mjs';
import { cidOfBytes } from '../packages/reserve/src/cid.mjs';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const PROVIDERS = ['s3', 'gdrive', 'notion', 'fileverse', 'arweave'];
const SECRET_FLAG = /^--?(?:key|private-key|privatekey|api-key|apikey|secret|seed|mnemonic|passphrase|password|token|access-key|jwt)(?:=|$)/i;
export const USAGE = 'usage: OHANA_LIVE=1 OHANA_CLOUD_CONFIG=<abs 0600 json> node tools/cloud-live.mjs <s3|gdrive|notion|fileverse|arweave> [--check-only] [--fixtures DIR] [--i-mean-mainnet  (fileverse on gnosis · arweave: a real AR fee; also OHANA_MAINNET=1)]';
export class LiveError extends Error { constructor(exit, message) { super(message); this.exit = exit; } }
const out = (s) => process.stdout.write(s + '\n');

/**
 * Scrub a text that may carry a credential before it is printed (CLOUD-1): the Pimlico key in `…/rpc?apikey=<KEY>` (viem puts the request URL into HttpRequestError / RpcRequestError /
 * TimeoutError messages), `Bearer <token>`, `key=`/`token=`/`jwt:`-style pairs, JWT-shaped strings, 0x hex strings of 40+ digits, and any run of 32+ base64/hex characters. What
 * stays is the shape of the error, which is all an owner needs; the value never was theirs to read on a console. Idempotent; never throws.
 */
export function scrub(text) {
  return String(text ?? '')
    .replace(/apikey=[^&\s'"`]+/gi, 'apikey=…')
    .replace(/\b(api[_-]?key|pimlicoAPIKey|jwt|token|secret|password|passphrase|private[_-]?key)(["']?\s*[:=]\s*["']?)[^\s&'",}`]+/gi, '$1$2…')
    .replace(/\bBearer\s+\S+/gi, 'Bearer …')
    .replace(/\beyJ[A-Za-z0-9_-]{8,}(?:\.[A-Za-z0-9_.-]+)?/g, 'jwt…')
    .replace(/0x[0-9a-fA-F]{40,}/g, '0x…')
    .replace(/[A-Za-z0-9+/_=-]{32,}/g, '…');
}
/** an error for the owner's eyes: NAME + scrubbed message, cut short — never the stack, the cause, viem's `details` or `metaMessages` (they carry the request) */
export function safeError(e) {
  const name = String((e && e.name) || 'Error').replace(/[^A-Za-z0-9_]/g, '').slice(0, 60) || 'Error';
  const message = scrub(e && typeof e.message === 'string' ? e.message : '').replace(/\s+/g, ' ').trim().slice(0, 300);
  return message ? `${name}: ${message}` : name;
}
/** run fn with the console silenced (the SDK console.error()s errors whose text carries the RPC URL); the console is restored whatever happens */
export async function quiet(fn) {
  const saved = {};
  for (const k of ['error', 'warn', 'log', 'info', 'debug', 'trace']) { saved[k] = console[k]; console[k] = () => {}; }
  try { return await fn(); } finally { for (const k of Object.keys(saved)) console[k] = saved[k]; }
}

/** read the 0600 config; refuse a link, a loose mode, bad JSON, a missing provider block — never echo a value */
export function readConfig(path, provider) {
  if (typeof path !== 'string' || !isAbsolute(path)) throw new LiveError(2, 'OHANA_CLOUD_CONFIG must be an absolute path to a 0600 JSON file');
  let st; try { st = lstatSync(path); } catch { throw new LiveError(3, 'refused: the config file does not exist'); }
  if (!st.isFile()) throw new LiveError(3, 'refused: the config path is not a regular file (a link or a folder)');
  if (st.mode & 0o077) throw new LiveError(3, `refused: the config file is readable by others (mode ${(st.mode & 0o777).toString(8)}); chmod 600 it`);
  let cfg; try { cfg = JSON.parse(readFileSync(path, 'utf8')); } catch { throw new LiveError(2, 'the config file is not JSON'); }
  const c = cfg && typeof cfg === 'object' ? cfg[provider] : null;
  if (!c || typeof c !== 'object') throw new LiveError(2, `the config has no "${provider}" block`);
  return c;
}

/** the Fileverse wallet key: a 0600 regular file holding 0x + 64 hex — refused loose, linked, missing or malformed; never echoed (law L2) */
export function readWalletKey(path) {
  if (typeof path !== 'string' || !isAbsolute(path)) throw new LiveError(2, 'fileverse.walletKeyFile must be an absolute path to a 0600 file holding 0x + 64 hex');
  let st; try { st = lstatSync(path); } catch { throw new LiveError(3, 'refused: the wallet key file does not exist'); }
  if (!st.isFile()) throw new LiveError(3, 'refused: the wallet key path is not a regular file');
  if (st.mode & 0o077) throw new LiveError(3, `refused: the wallet key file is readable by others (mode ${(st.mode & 0o777).toString(8)}); chmod 600 it`);
  const key = readFileSync(path, 'utf8').trim();
  if (!/^0x[0-9a-fA-F]{64}$/.test(key)) throw new LiveError(3, 'refused: the wallet key file does not hold 0x + 64 hex');
  return key;
}

/** the Arweave wallet: a 0600 regular JWK file (kty RSA, 4096 bits, e AQAB, the private fields) — refused loose, linked, missing or not JSON; never echoed; the driver validates the key itself (law L2) */
export function readWalletJwk(path) {
  if (typeof path !== 'string' || !isAbsolute(path)) throw new LiveError(2, 'arweave.walletFile must be an absolute path to a 0600 JWK file');
  let st; try { st = lstatSync(path); } catch { throw new LiveError(3, 'refused: the wallet file does not exist'); }
  if (!st.isFile()) throw new LiveError(3, 'refused: the wallet path is not a regular file');
  if (st.mode & 0o077) throw new LiveError(3, `refused: the wallet file is readable by others (mode ${(st.mode & 0o777).toString(8)}); chmod 600 it`);
  let jwk; try { jwk = JSON.parse(readFileSync(path, 'utf8')); } catch { throw new LiveError(2, 'the wallet file is not JSON'); }
  if (!jwk || typeof jwk !== 'object' || jwk.kty !== 'RSA') throw new LiveError(3, 'refused: the wallet file is not an RSA JWK');
  return jwk;
}

/** the owner's install of the Fileverse SDK, loaded from the owner's directory (the kit stays zero-dependency) → { agents, storage, viem }; shapes from the SDK SOURCE, read 20 Dec 2026 */
export async function loadFileverseSdk(sdkDir) {
  const agents = await import(pathToFileURL(join(sdkDir, 'node_modules', '@fileverse', 'agents', 'index.js')).href);
  const storage = await import(pathToFileURL(join(sdkDir, 'node_modules', '@fileverse', 'agents', 'storage', 'index.js')).href).catch(() => agents);
  const viem = await import(pathToFileURL(join(sdkDir, 'node_modules', 'viem', 'accounts', 'index.js')).href).catch(() => import(pathToFileURL(join(sdkDir, 'node_modules', 'viem', '_esm', 'accounts', 'index.js')).href));
  return { agents, storage, viem };
}
/** where the SDK keeps (and would write) the portal's state: ./creds/<namespace>-<chain>.json in the current directory — this tool only asks whether it EXISTS, never reads it */
export const portalStateFile = (cwd, namespace, chain) => join(cwd, 'creds', `${namespace}-${chain}.json`);

/**
 * build the driver for a provider from its config block (the only place a credential is read).
 * fileverse: returns a driver when the portal can be LOADED (creds file present, not check-only); with checkOnly it returns { checkOnly: true, chain, namespace, gateway, portalState }
 * after constructing the Agent — setupStorage() is never called in a check (CLOUD-5).
 */
export async function buildDriver(provider, c, { env = {}, meanMainnet = false, checkOnly = false, loadSdk = loadFileverseSdk, cwd = process.cwd() } = {}) {
  if (provider === 's3') return createS3Driver({ endpoint: c.endpoint, region: c.region ?? 'us-east-1', bucket: c.bucket, credentials: { accessKeyId: c.accessKeyId, secretAccessKey: c.secretAccessKey, ...(c.sessionToken ? { sessionToken: c.sessionToken } : {}) }, virtualHost: c.virtualHost === true, writeOnce: c.writeOnce !== false });
  if (provider === 'gdrive') return createGDriveDriver({ folderId: c.folderId, tokenProvider: async () => c.accessToken });
  if (provider === 'notion') return createNotionDriver({ parentPageId: c.parentPageId, tokenProvider: async () => c.token });
  if (provider === 'arweave') {
    // Arweave has no testnet in this kit: a put is a real AR fee on mainnet → the double lock (laws L16/L19); --check-only asks /price and nothing else
    if (!checkOnly && !meanMainnet) throw new LiveError(3, 'refused: an arweave put is a real AR fee on mainnet — add --i-mean-mainnet and OHANA_MAINNET=1 (laws L16/L19), or --check-only to read the price');
    const jwk = readWalletJwk(c.walletFile);
    const d = createArweaveDriver({ endpoint: c.endpoint ?? 'https://arweave.net', wallet: jwk });
    if (checkOnly) { const p = await d.price(1024); return { checkOnly: true, kind: 'arweave', endpoint: d.describe().endpoint, address: d.describe().address, price_1kib: `${p.winston} winston (${p.ar} AR)` }; }
    return d;
  }
  if (provider === 'fileverse') {
    if (typeof c.sdkDir !== 'string' || !isAbsolute(c.sdkDir)) throw new LiveError(2, 'fileverse.sdkDir must be an absolute directory holding node_modules/@fileverse/agents (the kit stays zero-dependency)');
    if (typeof c.namespace !== 'string' || !/^[a-z0-9][a-z0-9._-]{0,62}$/.test(c.namespace)) throw new LiveError(2, 'fileverse.namespace must be the short lower-case name you gave setupStorage()');
    const chain = c.chain ?? 'sepolia';
    if (chain === 'gnosis' && !meanMainnet) throw new LiveError(3, 'refused: fileverse on gnosis is a mainnet write (a sponsored UserOperation billed to your Pimlico plan) — add --i-mean-mainnet and OHANA_MAINNET=1 (laws L16/L19); sepolia is the default');
    const gatewayBase = /^https?:\/\//.test(String(c.pinataGateway)) ? c.pinataGateway : `https://${c.pinataGateway}`;
    const portalState = portalStateFile(cwd, c.namespace, chain);
    const hasState = existsSync(portalState);
    // the owner's wallet key for the Agents SDK's Safe account: its own 0600 file (law L2), read here and handed to viem once; it signs the owner's own portal
    // operations through Pimlico's paymaster and moves nobody else's funds — no transfer, no allowance, no balance is kept (law L1)
    const key = readWalletKey(c.walletKeyFile);
    let agent;
    try {
      agent = await quiet(async () => {
        const sdk = await loadSdk(c.sdkDir);
        // PinataStorageProvider takes { pinataJWT, pinataGateway } — the SDK SOURCE's names (its README's { jwt, gateway } throws), FILEVERSE-FACTS 20 Dec 2026
        const storageProvider = new sdk.storage.PinataStorageProvider({ pinataJWT: c.pinataJwt, pinataGateway: c.pinataGateway });
        return new sdk.agents.Agent({ chain, viemAccount: sdk.viem.privateKeyToAccount(key), pimlicoAPIKey: c.pimlicoApiKey, storageProvider });
      });
    } catch (e) { throw new LiveError(1, `fileverse: the SDK could not be loaded or the Agent constructed (${safeError(e)})`); }
    if (checkOnly) return { checkOnly: true, kind: 'fileverse', chain, namespace: c.namespace, gateway: gatewayBase, portalState: hasState ? 'present' : 'absent' };
    if (!hasState) throw new LiveError(3, `refused: no portal state at ./creds/${c.namespace}-${chain}.json in the current directory — this tool deploys nothing: deploy the portal once by your own hands (setupStorage from a scratch folder you own), then run from that folder`);
    let portalAddress;
    try { portalAddress = await quiet(() => agent.setupStorage(c.namespace)); } // LOADS the portal from the creds file (the SDK re-run path); the console stays silent: its errors carry the RPC URL
    catch (e) { throw new LiveError(1, `fileverse: setupStorage() could not load the portal (${safeError(e)})`); }
    if (typeof portalAddress !== 'string' || !/^0x[0-9a-fA-F]{40}$/.test(portalAddress)) throw new LiveError(1, 'fileverse: setupStorage() returned no portal address');
    return createFileverseDriver({ client: agent, gatewayBase, portalAddress, chain, namespace: c.namespace, allowMainnet: meanMainnet, env });
  }
  throw new LiveError(2, USAGE);
}

export async function main(argv, env, { loadSdk = loadFileverseSdk, cwd = process.cwd() } = {}) {
  if (argv.includes('--help') || argv.length === 0) { out(USAGE); return 0; }
  for (const a of argv) if (SECRET_FLAG.test(a) || /^(0x)?[0-9a-fA-F]{64}$/.test(a) || /^(ya29\.|ntn_|secret_|AKIA|pim_|eyJ)/.test(a)) throw new LiveError(3, 'refused: a secret-shaped argument is on the command line; credentials come from the 0600 config file only (law L2)');
  const provider = argv[0];
  if (!PROVIDERS.includes(provider)) throw new LiveError(2, USAGE);
  if (env.OHANA_LIVE !== '1') throw new LiveError(3, 'refused: this tool talks to a real account; set OHANA_LIVE=1 to say you mean it');
  const c = readConfig(env.OHANA_CLOUD_CONFIG, provider);
  const checkOnly = argv.includes('--check-only');
  const fx = argv.indexOf('--fixtures');
  const fixtures = fx >= 0 ? argv[fx + 1] : join(REPO, 'packages', 'reserve', 'test', 'fixtures');
  if (fx >= 0 && (!fixtures || !isAbsolute(fixtures))) throw new LiveError(2, '--fixtures takes an absolute directory');

  const meanMainnet = argv.includes('--i-mean-mainnet');
  if (meanMainnet && env.OHANA_MAINNET !== '1') throw new LiveError(3, 'refused: --i-mean-mainnet also needs OHANA_MAINNET=1 in the environment (the double lock, laws L16/L19)');
  const driver = await buildDriver(provider, c, { env, meanMainnet, checkOnly, loadSdk, cwd });
  if (driver.checkOnly && driver.kind === 'arweave') {
    out(`arweave check: endpoint ${driver.endpoint} · wallet ${driver.address} · GET /price/1024 = ${driver.price_1kib} (read live; the fee is per 256 KiB chunk per transaction) — nothing posted, nothing spent`);
    return 0;
  }
  if (driver.checkOnly) {
    out(`fileverse check: chain ${driver.chain} · namespace ${driver.namespace} · gateway ${driver.gateway} · Agent constructed, setupStorage() NOT called`);
    out(`portal state ./creds/${driver.namespace}-${driver.chain}.json: ${driver.portalState}${driver.portalState === 'present' ? ' — a run without --check-only will LOAD it' : ' — a run without --check-only will be REFUSED until you deploy the portal by your own hands'}`);
    out('check-only: nothing written, nothing deployed');
    return 0;
  }
  out(`driver: ${JSON.stringify(driver.describe())}`);
  out(`place: ${driver.kind}:${driver.place()} · exposure: ${driver.exposure}${driver.exposure === 'public-network' ? ' — a PUBLIC pin: anyone with the id can read what goes there' : ''}`);
  if (typeof driver.listObjects === 'function') {
    const listed = await driver.listObjects('capsules/');
    out(`list: ${listed.length} object(s) under capsules/ already in this account (read-only)`);
  }
  if (checkOnly) { out('check-only: nothing written'); return 0; }

  // one synthetic object through the adapter, with a throwaway owner key: ciphertext-shaped random bytes, no memory of anyone
  const owner = generateOwnerKeys();
  const agentRef = 'live-' + randomBytes(8).toString('hex');
  const gate = { agentRef, choice: 'ciphertext-copy', artistChoice: 'public', ownerPub: owner.publicKey, consent: signCloudConsent({ agentRef, provider: driver.kind, account: driver.place(), exposure: driver.exposure, ...(driver.exposure === 'public-network' ? { noTakedownAck: true } : {}), ownerKeys: owner }) }; // a public pin: the throwaway owner acknowledges that the pin cannot be taken down, for its random bytes (thirds v0.2 §3)
  const st = createObjectStorage({ driver, gate });
  const path = `capsules/${agentRef}/1-live/chunks/00.chunk`;
  const bytes = randomBytes(1024);
  let put, back;
  try {
    put = await quiet(() => st.put(path, bytes)); // an SDK's console.error on failure would carry the RPC URL — silenced; the refusal reaches the catch below
    out(`put: ${put.bytes} B → ${driver.kind}:${put.ref} cid:${put.cid}`);
    back = await quiet(() => st.get(path));
  } catch (e) { throw new LiveError(1, `the live round trip failed (${safeError(e)})`); }
  if (!back || !back.equals(bytes)) throw new LiveError(1, 'the bytes read back are not the bytes written');
  out(`get: ${back.length} B, sha256 ${createHash('sha256').update(back).digest('hex')} — equal`);
  const fixture = { tool: 'cloud-live', provider: driver.kind, exposure: driver.exposure, place: `${driver.kind}:${driver.place()}`, path, ref: put.ref, cid: put.cid, bytes: put.bytes, synthetic: 'random bytes under a throwaway agent ref; no memory of anyone', day: new Date().toISOString().slice(0, 10), note: 'the object stays in the account: the kit has no delete (law L5)' };
  mkdirSync(fixtures, { recursive: true });
  const file = join(fixtures, `cloud-live-${driver.kind}-${fixture.day}.json`);
  writeFileSync(file, JSON.stringify(fixture, null, 2) + '\n', { mode: 0o644 });
  out(`fixture: ${file}`);
  return 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2), process.env).then((code) => process.exit(code)).catch((e) => {
    // the owner's console: a LiveError's own message (scrubbed again, cheaply), any other error by NAME only — never a stack, never a cause (CLOUD-1)
    const line = e instanceof LiveError ? scrub(e.message) : safeError(e);
    process.stderr.write(`${e && e.exit === 2 ? USAGE + '\n' : ''}${line}\n`);
    process.exit(e && Number.isInteger(e.exit) ? e.exit : 1);
  });
}
