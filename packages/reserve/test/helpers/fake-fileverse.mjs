// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// An in-process FAKE of the `@fileverse/agents` Agent methods the fileverse driver and tools/cloud-live.mjs touch, with the shapes the ʻohana read in the SDK SOURCE
// (FILEVERSE-FACTS packet, 20 Dec 2026): `setupStorage(namespace) → portalAddress` · `create(output) → { hash, fileId: bigint, portalAddress }` (output a Uint8Array or a
// string; two "uploads" + one "UserOperation") · `getFile(fileId) → { portal, namespace, metadataIpfsHash, contentIpfsHash: 'ipfs://<cid>' }` — a contract read only, NO bytes; `portal`
// is the SDK's portalData OBJECT `{ portalAddress, owner, namespace, metadataIPFSHash }` (agent/index.js: `portal: this.portal`) — WITHOUT the `portalKeys` the real one carries (PAʻA
// CLOUD-2: the driver must read `.portalAddress`, never spread the record) · an unknown fileId answers the way the CONTRACT does — a record of EMPTY strings, no throw (CLOUD-9) ·
// `update`, `delete`, `unpin` exist and RECORD the call so a test can prove the driver never made it. Beside the agent, a loopback HTTP "gateway" serves the pinned bytes at
// `GET /ipfs/<cid>` (200, or 404 when unpinned) the way a Pinata dedicated gateway does (https://docs.pinata.cloud/gateways/retrieving-files).
// It fails closed the way the SDK and its services fail: no setupStorage → an error naming it · Pinata down → an error · a fileId the portal has no record of → the contract's
// empty-strings record (`contractThrows: true` makes it a `ContractFunctionExecutionError` "does not exist" instead, the other shape a viem read can take). It is NOT Fileverse:
// no chain, no Safe, no Pimlico; the portal address is made of repeated bytes; file ids count up from 1; the
// pinned CID is our own CIDv1 raw/sha2-256 of the bytes (what Pinata gives a file ≤ 256 KiB; bigger files would be dag-pb — `cidMode: 'dagpb-ish'` fakes a different CID).
// Tampering helpers: flip(cid) alters the pinned bytes · unpin(cid) drops them from the gateway (the chain record stays) · chainDelete(fileId) writes ipfs://deleted ·
// repoint(fileId, otherBytes) makes the record name other bytes.
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { cidOfBytes, base32Encode } from '../../src/cid.mjs';

class NamedError extends Error { constructor(name, message, extra = {}) { super(message); this.name = name; Object.assign(this, extra); } }
/** a different-looking but valid-shaped CIDv1 (dag-pb codec 0x70) for the same bytes — what a chunked upload would give */
const dagpbCid = (bytes) => 'b' + base32Encode(Buffer.concat([Buffer.from([0x01, 0x70, 0x12, 0x20]), createHash('sha256').update(Buffer.concat([Buffer.from('dag'), bytes])).digest()]));

export async function startFakeFileverse({ chain = 'sepolia', namespace = 'ohana-test', setUp = true, pinataDown = false, cidMode = 'raw', portalAddress = '0x' + 'ab'.repeat(20), contractThrows = false } = {}) {
  // the SDK's portalData, as setupStorage() keeps it on the Agent and getFile() hands it back whole — minus portalKeys (the real object carries the portal's private keys)
  const portalData = Object.freeze({ portalAddress, owner: '0x' + '11'.repeat(20), namespace, metadataIPFSHash: 'ipfs://' + cidOfBytes(Buffer.from(JSON.stringify({ namespace }))).cid });
  const pins = new Map(); // cid → bytes (the owner's Pinata account)
  const files = new Map(); // fileId → { contentIpfsHash, metadataIpfsHash }
  const calls = [];
  const requests = [];
  const state = { setUp, pinataDown };
  let next = 1n;
  const server = createServer((req, res) => {
    const m = /^\/ipfs\/([A-Za-z0-9]+)$/.exec(req.url.split('?')[0]);
    requests.push({ method: req.method, path: req.url });
    if (!m) { res.writeHead(400); return res.end('bad path'); }
    const b = pins.get(m[1]);
    if (!b) { res.writeHead(404, { 'content-type': 'text/plain' }); return res.end('no link named "' + m[1] + '"'); }
    res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-length': b.length });
    return res.end(req.method === 'HEAD' ? undefined : b);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const gateway = `http://127.0.0.1:${server.address().port}`;
  const pin = (bytes) => { if (state.pinataDown) throw new NamedError('PinataError', 'upload failed: 503'); const cid = cidMode === 'raw' ? cidOfBytes(bytes).cid : dagpbCid(bytes); pins.set(cid, Buffer.from(bytes)); return 'ipfs://' + cid; };
  const client = {
    chain,
    async setupStorage(ns) { calls.push({ op: 'setupStorage', namespace: ns }); state.setUp = true; return portalAddress; },
    async create(output) {
      calls.push({ op: 'create', bytes: output instanceof Uint8Array ? output.length : typeof output === 'string' ? Buffer.byteLength(output) : null });
      if (!(output instanceof Uint8Array || typeof output === 'string')) throw new NamedError('TypeError', 'output must be bytes or a string');
      if (!state.setUp) throw new NamedError('Error', 'storage is not set up: call setupStorage(namespace) first');
      const bytes = Buffer.from(output);
      const contentIpfsHash = pin(bytes);
      const metadataIpfsHash = pin(Buffer.from(JSON.stringify({ name: 'output.md', size: bytes.length })));
      const fileId = next++;
      files.set(fileId.toString(), { contentIpfsHash, metadataIpfsHash });
      return { hash: '0x' + createHash('sha256').update(fileId.toString()).digest('hex'), fileId, portalAddress };
    },
    async getFile(fileId) {
      calls.push({ op: 'getFile', fileId: String(fileId) });
      const f = files.get(String(fileId));
      if (!f && contractThrows) throw new NamedError('ContractFunctionExecutionError', `The contract function "files" reverted: File ${fileId} does not exist`);
      if (!f) return { portal: portalData, namespace, metadataIpfsHash: '', contentIpfsHash: '' }; // a Solidity mapping's default: empty strings, no revert
      return { portal: portalData, namespace, metadataIpfsHash: f.metadataIpfsHash, contentIpfsHash: f.contentIpfsHash };
    },
    async update(fileId, output) { calls.push({ op: 'update', fileId: String(fileId) }); files.get(String(fileId)).contentIpfsHash = pin(Buffer.from(output)); return { fileId }; },
    async delete(fileId) { calls.push({ op: 'delete', fileId: String(fileId) }); files.get(String(fileId)).contentIpfsHash = 'ipfs://deleted'; return { fileId }; },
    async unpin(reference) { calls.push({ op: 'unpin', reference }); pins.delete(String(reference).replace(/^ipfs:\/\//, '')); },
  };
  return {
    client, gateway, portalAddress, portalData, chain, namespace, calls, pins, files, state, requests,
    creates: () => calls.filter((c) => c.op === 'create'),
    cidOf: (fileId) => String(files.get(String(fileId))?.contentIpfsHash ?? '').replace(/^ipfs:\/\//, ''),
    /** a gateway that serves other bytes for the CID (or a pin altered in transit) */
    flip(cid) { const b = Buffer.from(pins.get(cid)); b[b.length >> 1] ^= 1; pins.set(cid, b); },
    /** the pin is gone from the owner's account and the gateway (the chain record stays) */
    unpin(cid) { pins.delete(cid); },
    /** the owner's own hands emptied the record on chain (what the SDK's delete() writes) */
    chainDelete(fileId) { files.get(String(fileId)).contentIpfsHash = 'ipfs://deleted'; },
    /** the record now names other bytes (what the SDK's update() does) */
    repoint(fileId, otherBytes) { files.get(String(fileId)).contentIpfsHash = pin(Buffer.from(otherBytes)); },
    close: () => new Promise((r) => server.close(r)),
  };
}
