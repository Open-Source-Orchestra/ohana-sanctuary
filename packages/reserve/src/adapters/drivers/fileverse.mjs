// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// Fileverse driver for the object storage adapter (src/adapters/storage-object.mjs): a ciphertext object as a PUBLIC file on the owner's Fileverse agent PORTAL, through the
// owner's own `@fileverse/agents` Agent — injected, exactly the Synapse pattern of storage-filecoin.mjs — plus a plain GET of the bytes from the owner's own IPFS gateway.
// The kit imports nothing of Fileverse, Pinata or viem.
//
// What Fileverse is here, honestly (read 20 Dec 2026: the ʻohana's research packet FILEVERSE-FACTS — KISMET — checked against the SDK SOURCE, not only its README; sources below):
//   * There is NO documented third-party byte-store API at Fileverse. `@fileverse/agents` 2.0.1 (npm, MIT in package.json, published 17 Mar 2025, repo last pushed 19 Aug 2025,
//     https://github.com/fileverse/agents · https://registry.npmjs.org/@fileverse%2Fagents) is a thin SDK: it pins bytes to the OWNER's own Pinata account (public IPFS) or Bee
//     node and records the CID in a Fileverse PORTAL contract on Sepolia (default) or Gnosis, through a Safe v1.4.1 smart account and a Pimlico paymaster. `@fileverse/api`
//     1.0.10 is a local server for end-to-end-encrypted markdown dDocs — document-shaped, not a blob store; not used.
//   * Shapes read in the SDK source (agent/index.js, storage/index.js): `new Agent({ chain: 'gnosis' | 'sepolia', viemAccount, pimlicoAPIKey, storageProvider })` (anything not
//     `gnosis` falls to Sepolia) · `await agent.setupStorage(namespace) → portalAddress` (deploys or loads the portal; WRITES its secrets in plaintext to ./creds/<namespace>-<chain>.json
//     in the process CWD) · `await agent.create(output) → { hash, fileId (bigint), portalAddress }` — `output` goes into `new File([content], 'output.md', { type: 'text/plain' })`,
//     so a Uint8Array is uploaded as raw bytes; two Pinata uploads + one sponsored UserOperation `Portal.addFile(..., FileType.PUBLIC)` · `await agent.getFile(fileId) →
//     { portal, namespace, metadataIpfsHash, contentIpfsHash }` — a contract read ONLY, no bytes · `update(fileId, output)`, `delete(fileId)` (writes `ipfs://deleted` on chain and
//     unpins) — NEVER called here (law L5) · `PinataStorageProvider({ pinataJWT, pinataGateway })` (the README's `{ jwt, gateway }` is wrong; the source throws without these names).
//   * Where the bytes live: public IPFS, pinned by the owner's Pinata account; anyone with the CID can fetch them (https://docs.pinata.cloud/files/private-ipfs); retrieval is
//     `https://<gateway>/ipfs/<cid>` (https://docs.pinata.cloud/gateways/retrieving-files). The portal stores `File { metadataIPFSHash, contentIPFSHash, gateIPFSHash, FileType, version }`
//     and the SDK always writes FileType 0 = PUBLIC (Nethermind's audit of the contracts), so the CID is enumerable by anyone reading the chain and agents.fileverse.io indexes it.
//     An unpin or an on-chain `ipfs://deleted` does not un-copy what others fetched; the AddedFile event keeps the CID in the chain's history for as long as the chain exists → an IRREVOCABLE PUBLIC COPY, like Swarm.
//   * Encryption: none in the SDK ("We don't support encryption of files yet", README) — only ciphertext ever reaches this driver (the adapter's rule).
//   * Money: a Gnosis write is a sponsored UserOperation on the owner's Pimlico PAY-AS-YOU-GO plan (mainnets need a card; https://docs.pimlico.io/guides/pricing, 20 Dec 2026) and
//     Pinata bills monthly for pinned bytes and bandwidth (https://pinata.cloud/pricing: Free 1 GB storage · 10 GB bandwidth/mo · 500 files). Sepolia is free within Pimlico's
//     Free plan. Pinata's largest single file is 1 GB (Free) — this kit caps an object at 64 MiB (the packet's recommendation).
//   * CID shape: Pinata defaults to CIDv1 with raw leaves and 256 KiB chunks (https://docs.pinata.cloud/files/uploading-files), so a file ≤ 256 KiB hashes to ONE raw block and its
//     CID equals our own CIDv1 raw/sha2-256 — a bigger file is a dag-pb tree with another CID. The index keeps OUR sha-256 and CID beside the portal's; nothing assumes they match.
// What this driver does with that (each rule a test, test/fileverse.test.mjs):
//   * exposure `public-network`: the object storage gate needs the agent's `artist_choice: public` on top of the owner's consent, and the consent names this chain AND this portal
//     (place() = `<chain>/<portalAddress>`) — the two facts Swarm lacks are said in docs/STORAGE-CLOUD.md: a public on-chain index anyone can enumerate, and a pin in a named
//     third-party account that bills monthly;
//   * sepolia by default; `gnosis` only with `allowMainnet: true` AND `OHANA_MAINNET=1` in the env object the owner hands in (the filecoin double lock, laws L16/L19), re-checked at
//     every put; the library reads no process environment itself;
//   * putObject = `client.create(bytes)` → the answer must name THIS portal and a uint fileId → `client.getFile(fileId)` → the content hash must be a CID → ref = `<portal>/<fileId>/<cid>`
//     (so a keyless reader can fetch `https://<gateway>/ipfs/<cid>` from the ref alone, and a later read can tell when the chain record was re-pointed);
//   * getObject = `client.getFile(fileId)` → `ipfs://deleted` or an empty hash → null (the owner's hands emptied the record: a lost copy) · another CID than the ref's → `integrity`
//     (the portal now names other bytes) · then ONE GET of `/ipfs/<cid>` on the configured gateway origin through drivers/http.mjs (https; loopback http for the fake; redirect manual;
//     never a URL from data: the CID is validated to its shape and the origin is the owner's) → 404 → null; the adapter re-hashes → `integrity`;
//   * never `update`, never `delete`, never `unpin` (law L5; a test pins the call sites); the SDK's portal secrets file is the owner's — the kit never reads it;
//   * the record's `portal` is, in the SDK SOURCE, the whole portalData OBJECT `{ portalAddress, owner, namespace, metadataIPFSHash, portalKeys, verifiers }` (agent/index.js
//     getFile → `portal: this.portal`), not a string — so the driver reads `portal.portalAddress` (a string is accepted too), compares case-insensitively, and never spreads, logs
//     or returns the record: it carries the portal's private keys (PAʻA CLOUD-2);
//   * "no such file" is ONLY the contract's own answer — `ContractFunctionExecutionError` saying "does not exist", or (the real contract's shape) a record of empty strings → null;
//     any other thrown error (an RPC transport failure, a viem "method not found") is `get_failed`, never a silently lost copy (CLOUD-9);
//   * every request carries `timeoutMs` (a constructor option) and the gateway body is capped at `maxBytes` before and while it is read (CLOUD-4).
import { ReserveError } from '../../util.mjs';
import { checkOrigin, checkTimeout, request, readBody, DEFAULT_TIMEOUT_MS } from './http.mjs';

export const FILEVERSE_CHAINS = Object.freeze(['sepolia', 'gnosis']); // the SDK's two chains; anything else falls to Sepolia inside the SDK, so this driver refuses anything else
export const FILEVERSE_MAX_BYTES = 64 * 1024 * 1024; // this kit's cap (FILEVERSE-FACTS §6); Pinata's own single-file limit is 1 GB on the Free plan
export const FILEVERSE_MAINNET_REFUSED = 'fileverse gnosis is refused: a Gnosis write is a sponsored UserOperation billed to the owner\'s Pimlico pay-as-you-go plan and needs allowMainnet: true AND OHANA_MAINNET=1 in the environment the owner hands in (laws L16/L19: no mainnet spend without a specific bless); sepolia is the default';
const ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;
const UINT_RE = /^(0|[1-9][0-9]{0,30})$/;
const CID_RE = /^(?:Qm[1-9A-HJ-NP-Za-km-z]{44}|b[a-z2-7]{50,120})$/; // CIDv0 base58btc · CIDv1 base32 (Pinata's default) — https://docs.pinata.cloud/files/uploading-files
const NAMESPACE_RE = /^[a-z0-9][a-z0-9._-]{0,62}$/;
const errName = (e) => String((e && (e.name || e.code)) || 'Error').replace(/[^A-Za-z0-9_]/g, '').slice(0, 60) || 'Error';
const idString = (v) => { if (typeof v === 'bigint' && v >= 0n) return v.toString(); if (Number.isSafeInteger(v) && v >= 0) return String(v); if (typeof v === 'string' && UINT_RE.test(v)) return v; return null; };

/** The double lock (the filecoin idea): sepolia always; gnosis only with allowMainnet === true AND env.OHANA_MAINNET === '1'. Throws, never returns false. */
export function assertFileverseChain({ chain, allowMainnet, env }) {
  if (chain === 'sepolia') return;
  if (chain === 'gnosis') {
    if (allowMainnet === true && env && typeof env === 'object' && env.OHANA_MAINNET === '1') return;
    throw new ReserveError('mainnet_refused', FILEVERSE_MAINNET_REFUSED);
  }
  throw new ReserveError('bad_adapter', 'fileverse driver: chain must be "sepolia" or "gnosis" (the chains the Agents SDK supports)');
}
/** `ipfs://<cid>` or a bare CID → the CID, or null (`ipfs://deleted`, empty, junk) */
export function ipfsCid(s) { const m = /^(?:ipfs:\/\/)?([A-Za-z0-9]+)\/?$/.exec(String(s ?? '').trim()); return m && CID_RE.test(m[1]) ? m[1] : null; }
/** a ref `<portal>/<fileId>/<cid>` → its parts, or null */
export function parseFileverseRef(ref) { const m = /^(0x[0-9a-fA-F]{40})\/(0|[1-9][0-9]{0,30})\/([A-Za-z0-9]+)$/.exec(String(ref)); return m && CID_RE.test(m[3]) ? { portal: m[1].toLowerCase(), fileId: m[2], cid: m[3] } : null; }

/**
 * createFileverseDriver({ client, gatewayBase, portalAddress, chain?, namespace, allowMainnet?, env?, maxBytes?, fetchImpl? })
 *   client         the owner's Agent after its own setupStorage(namespace) (or a fake with the same two methods)
 *   gatewayBase    the owner's IPFS gateway origin (Pinata: https://<name>.mypinata.cloud; a loopback http origin for the fake)
 *   portalAddress  what setupStorage() returned — names the place; every create() answer must name it back
 *   chain          'sepolia' (default) | 'gnosis' (double lock: allowMainnet + env.OHANA_MAINNET === '1')
 *   timeoutMs      one gateway request's whole wait (default DEFAULT_TIMEOUT_MS)
 */
export function createFileverseDriver({ client, gatewayBase, portalAddress, chain = 'sepolia', namespace, allowMainnet = false, env = {}, maxBytes = FILEVERSE_MAX_BYTES, timeoutMs = DEFAULT_TIMEOUT_MS, fetchImpl = globalThis.fetch } = {}) {
  assertFileverseChain({ chain, allowMainnet, env });
  checkTimeout(timeoutMs, 'fileverse driver');
  if (!client || typeof client !== 'object' || typeof client.create !== 'function' || typeof client.getFile !== 'function') {
    throw new ReserveError('bad_adapter', 'fileverse driver needs the owner\'s @fileverse/agents Agent: create(bytes) and getFile(fileId)');
  }
  const gateway = checkOrigin(gatewayBase, 'fileverse driver gateway');
  if (typeof portalAddress !== 'string' || !ADDRESS_RE.test(portalAddress)) throw new ReserveError('bad_adapter', 'fileverse driver: portalAddress must be the portal contract address setupStorage() returned');
  if (typeof namespace !== 'string' || !NAMESPACE_RE.test(namespace)) throw new ReserveError('bad_adapter', 'fileverse driver: namespace must be the short lower-case name the owner gave setupStorage()');
  if (!(Number.isSafeInteger(maxBytes) && maxBytes > 0 && maxBytes <= FILEVERSE_MAX_BYTES)) throw new ReserveError('bad_adapter', `fileverse driver: maxBytes must be 1..${FILEVERSE_MAX_BYTES}`);
  if (typeof fetchImpl !== 'function') throw new ReserveError('bad_adapter', 'fileverse driver needs fetch');
  const portal = portalAddress.toLowerCase();

  /** the portal's record of a file → { cid } · { deleted: true } · null (no such file) — a contract read through the client */
  async function record(fileId) {
    let rec;
    try { rec = await client.getFile(fileId); } catch (e) {
      // only the CONTRACT's own "no such file" is a missing record; a transport or RPC error ("method not found", a viem HttpRequestError) is a failed read, not a lost copy (CLOUD-9)
      if (e && e.name === 'ContractFunctionExecutionError' && /does not exist/i.test(String(e.message || ''))) return null;
      throw new ReserveError('get_failed', `fileverse portal read failed (${errName(e)})`);
    }
    if (!rec || typeof rec !== 'object') throw new ReserveError('get_failed', 'fileverse portal read: not a file record');
    // the SDK's `portal` is the portalData object (its address in .portalAddress, beside the portal's KEYS — read one field, never spread or quote the record); a plain string is taken too
    const recPortal = rec.portal && typeof rec.portal === 'object' ? rec.portal.portalAddress : rec.portal;
    if (typeof recPortal !== 'string' || recPortal.toLowerCase() !== portal) throw new ReserveError('get_failed', 'fileverse portal read: the record belongs to another portal');
    const raw = String(rec.contentIpfsHash ?? '').trim();
    if (raw === '' || /^(?:ipfs:\/\/)?deleted$/i.test(raw)) return { deleted: true };
    const cid = ipfsCid(raw);
    if (!cid) throw new ReserveError('get_failed', 'fileverse portal read: the content hash is not an IPFS CID');
    return { cid };
  }

  return {
    kind: 'fileverse',
    exposure: 'public-network',
    chain,
    describe: () => ({ driver: 'fileverse', chain, namespace, portal, gateway, pinned: 'public IPFS through the owner\'s Pinata account (billed monthly)', registry: 'Portal contract, FileType PUBLIC (enumerable by anyone reading the chain)', write_once: true, timeout_ms: timeoutMs }),
    place: () => `${chain}/${portal}`,
    limits: { maxBytes },
    isRef: (ref) => parseFileverseRef(ref) !== null,
    async putObject(key, bytes) {
      assertFileverseChain({ chain, allowMainnet, env });
      let res;
      try { res = await client.create(bytes); } catch (e) { throw new ReserveError('put_failed', `fileverse create refused (${errName(e)})`); }
      if (!res || typeof res !== 'object') throw new ReserveError('put_failed', 'fileverse create: no result');
      const fileId = idString(res.fileId);
      if (fileId === null) throw new ReserveError('put_failed', 'fileverse create: the answer carries no uint fileId');
      if (typeof res.portalAddress !== 'string' || res.portalAddress.toLowerCase() !== portal) throw new ReserveError('put_failed', 'fileverse create: the answer names another portal than the one configured');
      const rec = await record(fileId);
      if (!rec || rec.deleted) throw new ReserveError('put_failed', 'fileverse create: the portal has no content record for the new file');
      void key; // the portal names files by number; the capsule path lives in the adapter's index (and nowhere public — a public index would say what the ciphertext is)
      return { ref: `${portal}/${fileId}/${rec.cid}` };
    },
    async getObject(ref) {
      const r = parseFileverseRef(ref);
      if (!r || r.portal !== portal) throw new ReserveError('get_failed', 'fileverse read: not a ref of this portal');
      const rec = await record(r.fileId);
      if (!rec || rec.deleted) return null; // the record was emptied by the owner's own hands (delete → ipfs://deleted): a lost copy, the Reserve tries the next one
      if (rec.cid !== r.cid) throw new ReserveError('integrity', 'fileverse copy: the portal now names other bytes than the ones stored'); // a re-pointed record is a tampered copy
      const res = await request(fetchImpl, gateway, `${gateway}/ipfs/${r.cid}`, { method: 'GET', headers: { accept: 'application/octet-stream' }, timeoutMs, maxBytes });
      if (res.status === 404) return null; // unpinned and gone from the gateway: a lost copy
      if (res.status !== 200) throw new ReserveError('get_failed', `fileverse gateway answered ${res.status}`);
      return readBody(res, maxBytes); // a third-party gateway by design: capped before and while it is read
    },
    async headObject(ref) {
      const r = parseFileverseRef(ref);
      if (!r || r.portal !== portal) throw new ReserveError('get_failed', 'fileverse read: not a ref of this portal');
      const rec = await record(r.fileId);
      if (!rec || rec.deleted) return null;
      const res = await request(fetchImpl, gateway, `${gateway}/ipfs/${r.cid}`, { method: 'HEAD', timeoutMs });
      if (res.status === 404) return null;
      const len = Number(res.headers.get('content-length'));
      return { bytes: Number.isSafeInteger(len) ? len : null, cid: rec.cid, repointed: rec.cid !== r.cid };
    },
  };
}
