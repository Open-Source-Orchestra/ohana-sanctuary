// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
//
// capsule-web · INTERNAL: turn a planned set of groups into the capsule objects (spec §3–§6). Used by createCapsule,
// and by tests that need to forge hostile-but-correctly-signed capsules (`validate:false`). Not part of the public API.
import { CapsuleError } from './errors.mjs';
import { b64u, utf8, ctEqual } from './bytes.mjs';
import { canonicalize } from './canonical.mjs';
import {
  SPEC, SUITE, sha256hex, capsuleAad, sealChunk, sealManifest, agentRef, checkedRng, systemRng, NONCE_LEN,
} from './crypto.mjs';
import { verifyDetached } from './keys.mjs';
import { wrapCdk } from './wrap.mjs';
import { HYDRATION, computeCapsuleId, signHeader, sigMessage } from './header.mjs';
import { validateManifest } from './manifest.mjs';

/**
 * @param {object} p
 * @param {{name:string,kind:string,bytes:number,files:{path:string,bytes:number,sha256:string,mode:number,offset:number,group:string,entry?:{bytes:Uint8Array},data?:Uint8Array}[]}[]} p.groups
 *   Each file supplies its bytes either from `entry.bytes` (re-hashed on a private copy and re-verified: TOCTOU-safe) or `data` (tests).
 * @param {{publicKey:string, sign:(m:Uint8Array)=>Promise<Uint8Array>}} p.owner
 * @returns {Promise<{capsuleId:string, files:Map<string,Uint8Array>, header:object, chunks:number}>}
 */
export async function sealCapsule(p) {
  const {
    owner, refKey, agent, seq, previous, created, chunkSize, groups, growth, probes, blocked, policy,
    recipients, rng, validate = true, yielder = null, onWrapProgress = null, onChunk = null,
  } = p;
  const draw = checkedRng(rng ?? systemRng);
  let ownerPubBytes;
  try {
    ownerPubBytes = b64u.decodeFixed(owner.publicKey, 32, 'owner public key');
  } catch {
    throw new CapsuleError('bad-key', 'the owner key has no valid public key');
  }

  // draw order is part of the vector contract: cdk, salt, manifest nonce, then each recipient in order
  const cdk = draw(32, 'cdk');
  const salt = draw(16, 'salt');
  const manifestNonce = draw(NONCE_LEN, 'manifest-nonce');
  try {
    const wrapped = [];
    const nPass = recipients.filter((r) => r.type === 'passphrase').length;
    let pk = 0;
    for (const r of recipients) {
      const idx = r.type === 'passphrase' ? pk++ : -1;
      const onProgress = idx >= 0 && onWrapProgress ? (f) => onWrapProgress((idx + f) / nPass) : null;
      wrapped.push(await wrapCdk(cdk, r, draw, { onProgress }));
    }

    const capAad = await capsuleAad(salt, ownerPubBytes, seq);
    const total = groups.reduce((a, g) => a + Math.ceil(g.bytes / chunkSize), 0);

    // ── chunks ──
    const ctHashes = [];
    const chunkObjects = [];
    let index = 0;
    const acc = new Uint8Array(Math.max(1, Math.min(chunkSize, groups.reduce((a, g) => Math.max(a, g.bytes), 0))));
    let fill = 0;
    const emit = async (plain) => {
      const sealed = await sealChunk(cdk, capAad, index, total, plain);
      const hex = await sha256hex(sealed);
      chunkObjects.push([`chunks/${hex}.chunk`, sealed]);
      ctHashes.push(hex);
      index++;
      if (onChunk) onChunk(index, total);
      if (yielder) await yielder.maybe();
    };
    const manifestGroups = [];
    const manifestFiles = [];
    for (const g of groups) {
      const start = index;
      fill = 0;
      for (const f of g.files) {
        const data = (f.data !== undefined ? f.data : f.entry.bytes).slice(); // private copy: what is hashed is what is encrypted
        if (data.length !== f.bytes || !ctEqual(await sha256hex(data), f.sha256)) {
          throw new CapsuleError('file-changed', `a source file changed between scan and seal: ${f.path}`);
        }
        let off = 0;
        while (off < data.length) {
          const n = Math.min(chunkSize - fill, data.length - off);
          acc.set(data.subarray(off, off + n), fill);
          fill += n;
          off += n;
          if (fill === chunkSize) { await emit(acc.subarray(0, chunkSize)); fill = 0; }
        }
        manifestFiles.push({ path: f.path, sha256: f.sha256, bytes: f.bytes, group: g.name, offset: f.offset, mode: f.mode });
      }
      if (fill > 0) { await emit(acc.subarray(0, fill)); fill = 0; }
      const chunks = [];
      for (let i = start; i < index; i++) chunks.push(i);
      manifestGroups.push({ name: g.name, kind: g.kind, chunks, bytes: g.bytes });
    }
    if (index !== total) throw new CapsuleError('internal-error', 'chunk count mismatch while sealing');

    // ── manifest ──
    const manifest = {
      spec: SPEC,
      agent,
      groups: manifestGroups,
      files: manifestFiles,
      chunk_ct_sha256: ctHashes,
      growth,
      blocked,
      probes,
      policy,
    };
    if (validate) validateManifest(manifest, { chunk_size: chunkSize, chunks: { count: total } });
    const manifestEnc = await sealManifest(cdk, capAad, manifestNonce, canonicalize(manifest));

    // ── header + signature ──
    const header = {
      spec: SPEC,
      suite: SUITE,
      created,
      seq,
      previous,
      agent_ref: b64u.encode(await agentRef(refKey, agent.slug)),
      owner_pub: owner.publicKey,
      salt: b64u.encode(salt),
      chunk_size: chunkSize,
      chunks: { count: total },
      manifest: { nonce: b64u.encode(manifestNonce), bytes: manifestEnc.length, ct_sha256: await sha256hex(manifestEnc) },
      wrapped_keys: wrapped,
      hydration: [...HYDRATION],
    };
    header.capsule_id = await computeCapsuleId(header);
    const sig = await signHeader(owner, header);
    // a self-check: an owner object whose `sign` does not match its `publicKey` would otherwise produce an unverifiable capsule
    if (!(await verifyDetached(owner.publicKey, sigMessage(header), sig))) {
      throw new CapsuleError('bad-key', 'the owner key did not produce a signature that verifies under its own public key');
    }

    const files = new Map();
    files.set('capsule.json', canonicalize(header));
    files.set('capsule.sig', utf8(sig));
    files.set('manifest.enc', manifestEnc);
    for (const [name, bytes] of chunkObjects) {
      if (files.has(name)) throw new CapsuleError('internal-error', 'two chunks have the same ciphertext hash');
      files.set(name, bytes);
    }
    return { capsuleId: header.capsule_id, files, header, chunks: total };
  } finally {
    cdk.fill(0);
  }
}
