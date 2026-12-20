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
//       "fileverse": { "chain": "sepolia"|"gnosis", "namespace": "…", "sdkDir": "/abs/dir with node_modules/@fileverse/agents", "walletKeyFile": "/abs/0600 file holding 0x + 64 hex", "pimlicoApiKey": "…", "pinataJwt": "…", "pinataGateway": "<name>.mypinata.cloud" } }
//   The Fileverse wallet key is NOT in the config: it sits in its own 0600 file named by walletKeyFile (the filecoin-live pattern, law L2); a wallet made only for this, never a main wallet.
//   Fileverse is sepolia by default; gnosis (mainnet: a sponsored UserOperation billed to your Pimlico pay-as-you-go plan) needs `--i-mean-mainnet` AND OHANA_MAINNET=1 (laws L16/L19).
//   setupStorage() writes the portal's secrets in plaintext to ./creds/ in the CURRENT directory — run this tool from a scratch folder you own, never from the repository.
//
//   What it does: 1. reads the config (refuses a loose mode, a link, a missing provider); 2. builds the driver exactly as the Reserve would and prints describe() (no secret in it);
//   3. --check-only stops here (gdrive/notion/s3: one authenticated LIST of the account, read-only); 4. else it puts ONE synthetic object (random bytes, ciphertext-shaped, no memory
//   of anyone; path capsules/<throwaway ref>/1-live/chunks/00.chunk) through the adapter — consent signed by a throwaway owner key made for this run — reads it back, compares
//   the sha-256, and writes a fixture (provider, place, ref, CID, bytes, the day) to packages/reserve/test/fixtures/ (or --fixtures DIR). The object STAYS in your account: the kit has no
//   delete (law L5) — remove it with your own hands if you want. Fileverse is a PUBLIC pin: the synthetic object is random bytes, so nothing of anyone is published; the fixture says so.
//   Exit codes: 0 ok · 1 failed · 2 usage · 3 refused by a law.
import { readFileSync, lstatSync, writeFileSync, mkdirSync } from 'node:fs';
import { randomBytes, createHash } from 'node:crypto';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createObjectStorage, signCloudConsent } from '../packages/reserve/src/adapters/storage-object.mjs';
import { createS3Driver } from '../packages/reserve/src/adapters/drivers/s3.mjs';
import { createGDriveDriver } from '../packages/reserve/src/adapters/drivers/gdrive.mjs';
import { createNotionDriver } from '../packages/reserve/src/adapters/drivers/notion.mjs';
import { createFileverseDriver } from '../packages/reserve/src/adapters/drivers/fileverse.mjs';
import { generateOwnerKeys } from '../packages/reserve/src/capsule-bridge.mjs';
import { cidOfBytes } from '../packages/reserve/src/cid.mjs';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const PROVIDERS = ['s3', 'gdrive', 'notion', 'fileverse'];
const SECRET_FLAG = /^--?(?:key|private-key|privatekey|api-key|apikey|secret|seed|mnemonic|passphrase|password|token|access-key|jwt)(?:=|$)/i;
export const USAGE = 'usage: OHANA_LIVE=1 OHANA_CLOUD_CONFIG=<abs 0600 json> node tools/cloud-live.mjs <s3|gdrive|notion|fileverse> [--check-only] [--fixtures DIR] [--i-mean-mainnet  (fileverse on gnosis; also OHANA_MAINNET=1)]';
class LiveError extends Error { constructor(exit, message) { super(message); this.exit = exit; } }
const out = (s) => process.stdout.write(s + '\n');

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

/** build the driver for a provider from its config block (the only place a credential is read) */
export async function buildDriver(provider, c, { env = {}, meanMainnet = false } = {}) {
  if (provider === 's3') return createS3Driver({ endpoint: c.endpoint, region: c.region ?? 'us-east-1', bucket: c.bucket, credentials: { accessKeyId: c.accessKeyId, secretAccessKey: c.secretAccessKey, ...(c.sessionToken ? { sessionToken: c.sessionToken } : {}) }, virtualHost: c.virtualHost === true, writeOnce: c.writeOnce !== false });
  if (provider === 'gdrive') return createGDriveDriver({ folderId: c.folderId, tokenProvider: async () => c.accessToken });
  if (provider === 'notion') return createNotionDriver({ parentPageId: c.parentPageId, tokenProvider: async () => c.token });
  if (provider === 'fileverse') {
    if (typeof c.sdkDir !== 'string' || !isAbsolute(c.sdkDir)) throw new LiveError(2, 'fileverse.sdkDir must be an absolute directory holding node_modules/@fileverse/agents (the kit stays zero-dependency)');
    // the owner's install, loaded from the owner's directory — shapes from the SDK README, read 20 Dec 2026
    const agents = await import(pathToFileURL(join(c.sdkDir, 'node_modules', '@fileverse', 'agents', 'index.js')).href);
    const storage = await import(pathToFileURL(join(c.sdkDir, 'node_modules', '@fileverse', 'agents', 'storage', 'index.js')).href).catch(() => agents);
    const viem = await import(pathToFileURL(join(c.sdkDir, 'node_modules', 'viem', 'accounts', 'index.js')).href).catch(() => import(pathToFileURL(join(c.sdkDir, 'node_modules', 'viem', '_esm', 'accounts', 'index.js')).href));
    const chain = c.chain ?? 'sepolia';
    if (chain === 'gnosis' && !meanMainnet) throw new LiveError(3, 'refused: fileverse on gnosis is a mainnet write (a sponsored UserOperation billed to your Pimlico plan) — add --i-mean-mainnet and OHANA_MAINNET=1 (laws L16/L19); sepolia is the default');
    // PinataStorageProvider takes { pinataJWT, pinataGateway } — the SDK SOURCE's names (its README's { jwt, gateway } throws), FILEVERSE-FACTS 20 Dec 2026
    const storageProvider = new storage.PinataStorageProvider({ pinataJWT: c.pinataJwt, pinataGateway: c.pinataGateway });
    // the owner's wallet key for the Agents SDK's Safe account: its own 0600 file (law L2), read here and handed to viem once; it signs the owner's own portal
    // operations through Pimlico's paymaster and moves nobody else's funds — no transfer, no allowance, no balance is kept (law L1)
    const key = readWalletKey(c.walletKeyFile);
    const agent = new agents.Agent({ chain, viemAccount: viem.privateKeyToAccount(key), pimlicoAPIKey: c.pimlicoApiKey, storageProvider });
    const portalAddress = await agent.setupStorage(c.namespace); // deploys or loads the portal; writes creds/<namespace>-<chain>.json in the CURRENT directory (run from a scratch folder you own)
    const gatewayBase = /^https?:\/\//.test(String(c.pinataGateway)) ? c.pinataGateway : `https://${c.pinataGateway}`;
    return createFileverseDriver({ client: agent, gatewayBase, portalAddress, chain, namespace: c.namespace, allowMainnet: meanMainnet, env });
  }
  throw new LiveError(2, USAGE);
}

export async function main(argv, env) {
  if (argv.includes('--help') || argv.length === 0) { out(USAGE); return 0; }
  for (const a of argv) if (SECRET_FLAG.test(a) || /^(0x)?[0-9a-fA-F]{64}$/.test(a) || /^(ya29\.|ntn_|secret_|AKIA)/.test(a)) throw new LiveError(3, 'refused: a secret-shaped argument is on the command line; credentials come from the 0600 config file only (law L2)');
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
  const driver = await buildDriver(provider, c, { env, meanMainnet });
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
  const gate = { agentRef, choice: 'ciphertext-copy', artistChoice: 'public', ownerPub: owner.publicKey, consent: signCloudConsent({ agentRef, provider: driver.kind, account: driver.place(), exposure: driver.exposure, ownerKeys: owner }) };
  const st = createObjectStorage({ driver, gate });
  const path = `capsules/${agentRef}/1-live/chunks/00.chunk`;
  const bytes = randomBytes(1024);
  const put = await st.put(path, bytes);
  out(`put: ${put.bytes} B → ${driver.kind}:${put.ref} cid:${put.cid}`);
  const back = await st.get(path);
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
  main(process.argv.slice(2), process.env).then((code) => process.exit(code)).catch((e) => { process.stderr.write(`${e && e.exit === 2 ? USAGE + '\n' : ''}${e && e.message ? e.message : String(e)}\n`); process.exit(e && Number.isInteger(e.exit) ? e.exit : 1); });
}
