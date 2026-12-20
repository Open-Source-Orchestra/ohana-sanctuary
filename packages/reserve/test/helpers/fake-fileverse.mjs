// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// An in-process FAKE of the @fileverse/agents `Agent` methods the fileverse driver and tools/cloud-live.mjs touch — create(content) → { fileId, … }, getFile(fileId),
// getBlockNumber() — plus the two the driver must NEVER call (update, delete), which record the call so a test can prove they were not made. Shapes from the SDK's README
// (https://github.com/fileverse/agents, read 20 Dec 2026): `create` takes a string and returns an object with `fileId`; `getFile` returns the content. The README does not
// document the exact return type of getFile, so this fake can answer a string (default) or `{ content }` (`getFileReturns: 'object'`) and the driver accepts both.
// It fails closed the way the SDK and its services fail: no storage set up → an error naming setupStorage · a Pinata upload that fails → an error · an unknown fileId →
// an error whose message says "not found" · a pinned text that was replaced → the replaced text comes back (the driver's envelope check catches it).
// It is NOT Fileverse: nothing is pinned, no chain is touched, file ids count up from 1.
export function startFakeFileverse({ setUp = true, pinataDown = false, getFileReturns = 'string', chain = 'gnosis' } = {}) {
  const files = new Map(); // fileId → content string
  const calls = [];
  let next = 1; let block = 37_000_000n;
  const state = { setUp, pinataDown };
  class NamedError extends Error { constructor(name, message, extra = {}) { super(message); this.name = name; Object.assign(this, extra); } }
  const client = {
    chain,
    async setupStorage(namespace) { calls.push({ op: 'setupStorage', namespace }); state.setUp = true; return { namespace }; },
    async getBlockNumber() { calls.push({ op: 'getBlockNumber' }); return block++; },
    async create(content) {
      calls.push({ op: 'create', chars: typeof content === 'string' ? content.length : null });
      if (typeof content !== 'string') throw new NamedError('TypeError', 'content must be a string');
      if (!state.setUp) throw new NamedError('Error', 'storage is not set up: call setupStorage(namespace) first');
      if (state.pinataDown) throw new NamedError('PinataError', 'upload failed');
      const fileId = String(next++);
      files.set(fileId, content);
      return { fileId, portalAddress: '(fake portal)', contentIpfsHash: 'bafy-fake-' + fileId, transactionHash: '(fake tx)' };
    },
    async getFile(fileId) {
      calls.push({ op: 'getFile', fileId: String(fileId) });
      const c = files.get(String(fileId));
      if (c === undefined) throw new NamedError('Error', `file ${fileId} not found`, { status: 404 });
      return getFileReturns === 'object' ? { fileId: String(fileId), content: c } : c;
    },
    async update(fileId, content) { calls.push({ op: 'update', fileId: String(fileId) }); files.set(String(fileId), content); return { fileId }; },
    async delete(fileId) { calls.push({ op: 'delete', fileId: String(fileId) }); files.delete(String(fileId)); return { fileId }; },
  };
  return {
    client, calls, files, state,
    creates: () => calls.filter((c) => c.op === 'create'),
    /** someone replaced the pinned text (a human editing the portal file, a gateway serving other bytes) */
    replace(fileId, content) { files.set(String(fileId), content); },
    /** flip one character of the base64 body */
    flip(fileId) { const s = files.get(String(fileId)); const i = s.lastIndexOf('\n\n') + 2 + ((s.length - s.lastIndexOf('\n\n')) >> 2); const ch = s[i] === 'A' ? 'B' : 'A'; files.set(String(fileId), s.slice(0, i) + ch + s.slice(i + 1)); },
    /** the pin is gone (unpinned at Pinata and garbage-collected) */
    drop(fileId) { files.delete(String(fileId)); },
  };
}
