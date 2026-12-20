// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// Fileverse driver for the object storage adapter (src/adapters/storage-object.mjs): a ciphertext object as a file on the owner's Fileverse agent PORTAL, through the
// owner's own `@fileverse/agents` client — injected, exactly the Synapse pattern of storage-filecoin.mjs. The kit imports nothing of Fileverse.
//
// What Fileverse is here, honestly (read 20 Dec 2026):
//   @fileverse/agents 2.0.1 (MIT; https://github.com/fileverse/agents README; npm registry) — "your agent will get its own Safe Smart Account, a Smart Contract on Gnosis
//   (a public and permissionless registry of all the agent's outputs), storage space on IPFS". The owner builds `new Agent({ chain: 'gnosis' | 'sepolia', viemAccount,
//   pimlicoAPIKey, storageProvider: new PinataStorageProvider({ jwt, gateway }) })`, runs `await agent.setupStorage(namespace)` once (keys + a portal; creds/<namespace>.json
//   on disk — the owner's), then `await agent.create(content)` → an object with `fileId`, `await agent.getFile(fileId)` → the content, `update`, `delete`. The README says:
//   "We don't support encryption of files yet. Please implement it on the application level if needed." and the README names only string content ("Hello World").
//   @fileverse/api 1.0.10 (npm) is something else: a self-hosted API server for dDocs (encrypted markdown documents behind an API key from ddocs.new) — not a byte store
//   with a documented read-back of arbitrary bytes; not used. docs.fileverse.io serves the dDocs app, not an API reference (fetched 20 Dec 2026).
// So: a file made through the Agents SDK is PINNED TO IPFS through the owner's Pinata account and REGISTERED ON A PUBLIC CHAIN. Anyone with the CID or reading the portal
// can fetch it. This is a PUBLIC copy — exposure `public-network`: the object storage gate therefore needs the agent's `artist_choice: public` on top of the owner's
// consent (the swarm rule of 5 Dec 2026: a public copy cannot be taken down). Only ciphertext ever reaches this driver (the adapter's rule), and the content is a small
// text envelope with the base64 of the ciphertext, because the SDK takes a string.
// Client contract (what this driver calls on the injected client — the exact names of the README; nothing else; a test pins the three call sites):
//   client.create(content: string) → { fileId }   client.getFile(fileId) → string | { content } | { data }   client.getBlockNumber?() → bigint | number (describe/proof)
// Rules: `create` only — never `update`, never `delete` (law L5; the SDK has both); the returned fileId must be a short token; getFile's answer must be our envelope with our
// sha-256 (a portal naming other bytes is `integrity` at the adapter); the chain the owner says must be `gnosis` or `sepolia` (the two the SDK supports); place() =
// `<chain>/<namespace>`; limits.maxBytes defaults to 1 MiB — this kit's cap for one pinned text file, not a documented SDK number (the SDK documents none).
import { createHash } from 'node:crypto';
import { ReserveError } from '../../util.mjs';

export const FILEVERSE_CHAINS = Object.freeze(['gnosis', 'sepolia']); // README "Chains Supported", read 20 Dec 2026
export const FILEVERSE_MAX_BYTES = 1024 * 1024; // this kit's cap (see the header)
export const ENVELOPE_SPEC = 'ohana-object/0.1';
const NAMESPACE_RE = /^[a-z0-9][a-z0-9._-]{0,62}$/;
const FILE_ID_RE = /^[A-Za-z0-9._:-]{1,128}$/;
const B64_RE = /^[A-Za-z0-9+/]*={0,2}$/;

/** the text a file holds: four header lines, a blank line, the base64 */
export function envelope(key, bytes) {
  const sha = createHash('sha256').update(bytes).digest('hex');
  return `${ENVELOPE_SPEC}\nkey: ${key}\nsha256: ${sha}\nbytes: ${bytes.length}\n\n${Buffer.from(bytes).toString('base64')}\n`;
}
/** parse an envelope → { key, sha256, bytes, body } or null */
export function parseEnvelope(text) {
  const m = new RegExp(`^${ENVELOPE_SPEC.replace(/[./]/g, '\\$&')}\\nkey: ([^\\n]{1,1024})\\nsha256: ([0-9a-f]{64})\\nbytes: (0|[1-9]\\d{0,15})\\n\\n([A-Za-z0-9+/=\\n]*)$`).exec(String(text ?? ''));
  if (!m) return null;
  const b64 = m[4].replace(/\n/g, '');
  if (!B64_RE.test(b64)) return null;
  const body = Buffer.from(b64, 'base64');
  return { key: m[1], sha256: m[2], bytes: Number(m[3]), body };
}
const errName = (e) => String((e && (e.name || e.code)) || 'Error').replace(/[^A-Za-z0-9_]/g, '').slice(0, 60) || 'Error';

/**
 * createFileverseDriver({ client, chain, namespace, maxBytes? })
 *   client     the owner's Agent instance (or a fake with the same three methods); after the owner's own setupStorage(namespace)
 *   chain      'gnosis' | 'sepolia' — what the owner built the client for (the SDK does not expose it; the owner says it, and it names the place)
 *   namespace  the portal namespace the owner set up (names the place)
 */
export function createFileverseDriver({ client, chain, namespace, maxBytes = FILEVERSE_MAX_BYTES } = {}) {
  if (!client || typeof client !== 'object' || typeof client.create !== 'function' || typeof client.getFile !== 'function') {
    throw new ReserveError('bad_adapter', 'fileverse driver needs the owner\'s @fileverse/agents client: create(content) and getFile(fileId)');
  }
  if (!FILEVERSE_CHAINS.includes(chain)) throw new ReserveError('bad_adapter', 'fileverse driver: chain must be gnosis or sepolia (the chains the Agents SDK supports)');
  if (typeof namespace !== 'string' || !NAMESPACE_RE.test(namespace)) throw new ReserveError('bad_adapter', 'fileverse driver: namespace must be the short lower-case name the owner gave setupStorage()');
  if (!(Number.isSafeInteger(maxBytes) && maxBytes > 0 && maxBytes <= FILEVERSE_MAX_BYTES)) throw new ReserveError('bad_adapter', `fileverse driver: maxBytes must be 1..${FILEVERSE_MAX_BYTES}`);

  return {
    kind: 'fileverse',
    exposure: 'public-network',
    describe: () => ({ driver: 'fileverse', chain, namespace, pinned: 'ipfs (public)', registry: 'portal contract (public)', write_once: true }),
    place: () => `${chain}/${namespace}`,
    limits: { maxBytes },
    isRef: (ref) => typeof ref === 'string' && FILE_ID_RE.test(ref),
    async putObject(key, bytes) {
      let res;
      try { res = await client.create(envelope(key, bytes)); } catch (e) { throw new ReserveError('put_failed', `fileverse create refused (${errName(e)})`); }
      const id = res && typeof res === 'object' ? res.fileId : res;
      if (!(typeof id === 'string' || typeof id === 'number' || typeof id === 'bigint') || !FILE_ID_RE.test(String(id))) throw new ReserveError('put_failed', 'fileverse create: the answer carries no fileId');
      return { ref: String(id) };
    },
    async getObject(ref) {
      if (!FILE_ID_RE.test(String(ref))) throw new ReserveError('get_failed', 'fileverse read: not a file id');
      let raw;
      try { raw = await client.getFile(String(ref)); } catch (e) {
        if (e && (e.status === 404 || /not found/i.test(String(e.message || '')))) return null; // the portal (or the gateway) has no such file: a missing copy
        throw new ReserveError('get_failed', `fileverse read failed (${errName(e)})`);
      }
      if (raw === null || raw === undefined) return null;
      const text = typeof raw === 'string' ? raw : raw && typeof raw === 'object' ? (typeof raw.content === 'string' ? raw.content : typeof raw.data === 'string' ? raw.data : null) : null;
      if (text === null) throw new ReserveError('get_failed', 'fileverse read: the client returned neither a string nor { content }');
      const env = parseEnvelope(text);
      if (!env) throw new ReserveError('integrity', 'fileverse copy is not an ohana-object envelope'); // someone replaced the file's content: a tampered copy for the Reserve
      if (env.body.length !== env.bytes || createHash('sha256').update(env.body).digest('hex') !== env.sha256) throw new ReserveError('integrity', 'fileverse copy: the envelope does not match its own header');
      return env.body;
    },
    async headObject(ref) {
      if (!FILE_ID_RE.test(String(ref))) throw new ReserveError('get_failed', 'fileverse read: not a file id');
      let raw;
      try { raw = await client.getFile(String(ref)); } catch (e) { if (e && (e.status === 404 || /not found/i.test(String(e.message || '')))) return null; throw new ReserveError('get_failed', `fileverse read failed (${errName(e)})`); }
      const text = typeof raw === 'string' ? raw : raw && typeof raw === 'object' && typeof raw.content === 'string' ? raw.content : null;
      const env = text === null ? null : parseEnvelope(text);
      return env ? { bytes: env.bytes, sha256: env.sha256, key: env.key } : null;
    },
  };
}
