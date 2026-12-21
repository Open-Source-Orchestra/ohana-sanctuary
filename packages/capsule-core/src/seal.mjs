// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
//
// Internal: turn a planned set of groups into the capsule directory (spec §3–§6). Used by createCapsule, and
// by tests that need to forge hostile-but-correctly-signed capsules (set `validate:false`). Not part of the
// public API (not re-exported from index.mjs).
// The owner key decides the format: an Ed25519 KeyObject seals a 0.1 header; a HybridSigningKey (Ed25519 + ML-DSA-65) seals a 0.2 header
// (spec/capsule-0.2.md §4: `sig_alg`, the `owner` bundle, `owner_id`; capsule_aad and the signature prefix carry the 0.2 spec string).
import { mkdir, rename, rm, open } from 'node:fs/promises';
import { join } from 'node:path';
import { CapsuleError } from './errors.mjs';
import { b64u, ctEqual } from './bytes.mjs';
import { canonicalize } from './canonical.mjs';
import {
  SPEC, SPEC_02, SUITE, sha256hex, capsuleAad, sealChunk, sealManifest, agentRef, checkedRng, systemRng, NONCE_LEN,
} from './crypto.mjs';
import { publicKeyOf, HybridSigningKey, ownerIdBytes } from './keys.mjs';
import { wrapCdk } from './wrap.mjs';
import { HYBRID_SIG_ALG } from './pq.mjs';
import { HYDRATION, computeCapsuleId, signHeader } from './header.mjs';
import { validateManifest } from './manifest.mjs';
import { readRegularFile } from './plan.mjs';

async function writeSynced(path, data) {
  const fh = await open(path, 'wx', 0o644);
  try {
    await fh.writeFile(data);
    await fh.sync();
  } finally {
    await fh.close();
  }
}

/**
 * @param {object} p
 * @param {{name:string,kind:string,bytes:number,files:{path:string,abs?:string,bytes:number,sha256:string,mode:number,offset:number,group:string,data?:Buffer}[]}[]} p.groups
 *   Each file supplies its bytes either from `abs` (re-read and re-verified: TOCTOU-safe) or `data` (tests).
 */
export async function sealCapsule(p) {
  const {
    outDir, ownerSecretKey, refKey, agent, seq, previous, created, chunkSize, groups, growth, probes, blocked, policy,
    recipients, rng, validate = true, maxFileBytes = 2 ** 31,
  } = p;
  const draw = checkedRng(rng ?? systemRng);
  const pq = ownerSecretKey instanceof HybridSigningKey;
  const spec = pq ? SPEC_02 : SPEC;
  const ownerPub = publicKeyOf(ownerSecretKey); // b64u owner_pub (0.1) or owner_id "oid1:…" (0.2)
  const ownerBytes = pq ? Buffer.from(ownerIdBytes(ownerPub)) : b64u.decode(ownerPub); // the 32 bytes capsule_aad binds: the key, or the digest inside the owner_id

  // draw order is part of the vector contract: cdk, salt, manifest nonce, then each recipient in order
  const cdk = draw(32, 'cdk');
  const salt = draw(16, 'salt');
  const manifestNonce = draw(NONCE_LEN, 'manifest-nonce');
  try {
    const wrapped = [];
    for (const r of recipients) wrapped.push(await wrapCdk(cdk, r, draw));

    const capAad = capsuleAad(salt, ownerBytes, seq, spec);
    const total = groups.reduce((a, g) => a + Math.ceil(g.bytes / chunkSize), 0);

    await mkdir(outDir, { recursive: true });
    const tmpName = `.capsule-tmp-${systemRng(8).toString('hex')}`;
    const staging = join(outDir, tmpName);
    await mkdir(join(staging, 'chunks'), { recursive: true });
    try {
      // ── chunks ──
      const ctHashes = [];
      let index = 0;
      const acc = Buffer.allocUnsafe(chunkSize);
      let fill = 0;
      const emit = async (plain) => {
        const sealed = sealChunk(cdk, capAad, index, total, plain);
        const hex = sha256hex(sealed);
        await writeSynced(join(staging, 'chunks', `${hex}.chunk`), sealed);
        ctHashes.push(hex);
        index++;
      };
      const manifestGroups = [];
      const manifestFiles = [];
      for (const g of groups) {
        const first = index;
        fill = 0;
        for (const f of g.files) {
          let data = f.data;
          if (data === undefined) {
            const r = await readRegularFile(f.abs, maxFileBytes);
            if (r.problem) throw new CapsuleError('file-changed', `a source file became unreadable while sealing (${r.problem}): ${f.path}`);
            data = r.buf;
          }
          if (data.length !== f.bytes || !ctEqual(sha256hex(data), f.sha256)) {
            throw new CapsuleError('file-changed', `a source file changed between scan and seal: ${f.path}`);
          }
          let off = 0;
          while (off < data.length) {
            const n = Math.min(chunkSize - fill, data.length - off);
            data.copy(acc, fill, off, off + n);
            fill += n;
            off += n;
            if (fill === chunkSize) { await emit(acc.subarray(0, chunkSize)); fill = 0; }
          }
          manifestFiles.push({ path: f.path, sha256: f.sha256, bytes: f.bytes, group: g.name, offset: f.offset, mode: f.mode });
        }
        if (fill > 0) { await emit(acc.subarray(0, fill)); fill = 0; }
        const chunks = [];
        for (let i = first; i < index; i++) chunks.push(i);
        manifestGroups.push({ name: g.name, kind: g.kind, chunks, bytes: g.bytes });
      }
      if (index !== total) throw new CapsuleError('internal-error', 'chunk count mismatch while sealing');

      // ── manifest ──
      const manifest = {
        spec,
        agent,
        groups: manifestGroups,
        files: manifestFiles,
        chunk_ct_sha256: ctHashes,
        growth,
        blocked,
        probes,
        policy,
      };
      if (validate) validateManifest(manifest, { spec, chunk_size: chunkSize, chunks: { count: total } });
      const manifestEnc = sealManifest(cdk, capAad, manifestNonce, canonicalize(manifest));

      // ── header + signature ──
      const header = {
        spec,
        suite: SUITE,
        created,
        seq,
        previous,
        agent_ref: b64u.encode(agentRef(refKey, agent.slug)),
        ...(pq ? { sig_alg: HYBRID_SIG_ALG, owner: { ...ownerSecretKey.publicKeys }, owner_id: ownerPub } : { owner_pub: ownerPub }),
        salt: b64u.encode(salt),
        chunk_size: chunkSize,
        chunks: { count: total },
        manifest: { nonce: b64u.encode(manifestNonce), bytes: manifestEnc.length, ct_sha256: sha256hex(manifestEnc) },
        wrapped_keys: wrapped,
        hydration: [...HYDRATION],
      };
      header.capsule_id = computeCapsuleId(header);
      const sig = signHeader(ownerSecretKey, header);

      await writeSynced(join(staging, 'manifest.enc'), manifestEnc);
      await writeSynced(join(staging, 'capsule.json'), canonicalize(header));
      await writeSynced(join(staging, 'capsule.sig'), Buffer.from(sig, 'utf8'));

      const dir = join(outDir, header.capsule_id);
      try {
        await rename(staging, dir);
      } catch (e) {
        if (e.code === 'ENOTEMPTY' || e.code === 'EEXIST') throw new CapsuleError('exists', `a capsule directory already exists at ${dir}`);
        throw e;
      }
      return { capsuleId: header.capsule_id, dir, header, chunks: total };
    } catch (e) {
      await rm(staging, { recursive: true, force: true });
      throw e;
    }
  } finally {
    cdk.fill(0);
  }
}
