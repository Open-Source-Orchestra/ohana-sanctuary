// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
//
// Shared read path of verify(deep) and restore: header/signature/trust checks, manifest opening, and the
// chunk → group stream → file pipeline. Every check fails closed with a stable error class.
import { createHash } from 'node:crypto';
import { CapsuleError, toFailure } from './errors.mjs';
import { b64u, HEX64_RE, ctEqual } from './bytes.mjs';
import { parseCanonical } from './canonical.mjs';
import { sha256hex, capsuleAad, openChunk, openManifest } from './crypto.mjs';
import { parseHeaderBytes, computeCapsuleId, checkSignature } from './header.mjs';
import { validateManifest } from './manifest.mjs';
import { unwrapCdk } from './wrap.mjs';
import { chunkObjectName, MAX_MANIFEST_READ } from './source.mjs';

const SIG_RE = /^[A-Za-z0-9_-]{86}$/;

const NO_ANCHOR = 'no trusted owner key was supplied (expectedOwnerPub): anyone can sign a capsule addressed to your public recovery key, '
  + 'so an unanchored capsule is not treated as yours. Pass the owner public key, or allowUntrusted:true to accept the risk';

/**
 * Header, capsule_id, signature and the TRUST ANCHOR (spec §4, §13.6): the capsule is refused (`owner-untrusted`) unless the caller
 * names the owner key it expects (`expectedOwnerPub`) — or says out loud that it accepts the risk (`allowUntrusted === true`;
 * only the boolean counts, and an anchor, once given, always wins). `trusted = sigOk && idOk && ownerMatches`: it is never true
 * for a capsule whose signature or id is wrong, even if `owner_pub` equals the expected key (that key is public).
 * Throws CapsuleError on the first failure (restore). `collect` (verify) gets every failure instead of a throw.
 */
export async function readAndCheckHeader(source, { expectedOwnerPub, allowUntrusted } = {}, collect = null) {
  const problem = (cls, msg) => {
    const e = new CapsuleError(cls, msg);
    if (!collect) throw e;
    collect.push({ class: cls, message: msg });
  };
  // In collect mode (verify, inspect) an object that cannot be read — a link, a directory, a FIFO, a permission error — is a classified entry of
  // `errors`, never an exception (spec §13.9); restore, without `collect`, lets the error through and reports it as its failure.
  const UNREADABLE = Symbol('unreadable');
  const read = async (rel) => {
    try {
      return await source(rel);
    } catch (e) {
      if (!collect) throw e;
      collect.push(toFailure(e));
      return UNREADABLE;
    }
  };
  const hb = await read('capsule.json');
  if (hb === UNREADABLE) return null;
  if (hb === null) { problem('header-missing', 'capsule.json is missing'); return null; }
  let header;
  try {
    header = parseHeaderBytes(hb);
  } catch (e) {
    problem(e.class || 'header-malformed', e.message);
    return null;
  }
  const idOk = ctEqual(computeCapsuleId(header), header.capsule_id);
  if (!idOk) problem('capsule-id-mismatch', 'capsule_id does not match the header');
  let sigOk = false;
  const sb = await read('capsule.sig');
  if (sb === UNREADABLE) {
    // already recorded: the signature stays unchecked, so the capsule is not trusted
  } else if (sb === null) {
    problem('signature-missing', 'capsule.sig is missing');
  } else {
    const text = sb.toString('latin1');
    if (!SIG_RE.test(text)) problem('signature-malformed', 'capsule.sig is not a canonical base64url Ed25519 signature');
    else if (!checkSignature(header, text)) problem('signature-invalid', 'signature does not verify against owner_pub');
    else sigOk = true;
  }
  let ownerMatches = false;
  if (expectedOwnerPub !== undefined && expectedOwnerPub !== null) {
    const want = typeof expectedOwnerPub === 'string' ? expectedOwnerPub : b64u.encode(expectedOwnerPub);
    ownerMatches = ctEqual(want, header.owner_pub);
    if (!ownerMatches) problem('owner-untrusted', 'the capsule is signed by a key other than the expected owner key');
  } else if (allowUntrusted !== true) {
    problem('owner-untrusted', NO_ANCHOR);
  }
  return { header, trusted: sigOk && idOk && ownerMatches, sigOk, idOk, ownerMatches };
}

/** Open the manifest with the credential. Returns { manifest, tables, cdk, capAad }. Caller wipes cdk. */
export async function openCapsuleManifest(source, header, recipient) {
  const mb = await source('manifest.enc', { maxBytes: Math.min(header.manifest.bytes, MAX_MANIFEST_READ) });
  if (mb === null) throw new CapsuleError('manifest-missing', 'manifest.enc is missing');
  if (mb.length !== header.manifest.bytes || !ctEqual(sha256hex(mb), header.manifest.ct_sha256)) {
    throw new CapsuleError('manifest-hash-mismatch', 'manifest.enc does not match the header');
  }
  const cdk = await unwrapCdk(header.wrapped_keys, recipient);
  try {
    const capAad = capsuleAad(b64u.decode(header.salt), b64u.decode(header.owner_pub), header.seq);
    let plain;
    try {
      plain = openManifest(cdk, capAad, b64u.decode(header.manifest.nonce), mb);
    } catch {
      throw new CapsuleError('manifest-decrypt-failed', 'the manifest does not authenticate under this key');
    }
    let manifest;
    try {
      manifest = parseCanonical(plain, 'manifest');
    } catch (e) {
      throw new CapsuleError('manifest-malformed', e.message);
    }
    const tables = validateManifest(manifest, header);
    return { manifest, tables, cdk, capAad };
  } catch (e) {
    cdk.fill(0);
    throw e;
  }
}

/** Fetch + authenticate + decrypt one chunk by global index. Checks name hash, tag, and exact plaintext length. */
export function makeChunkReader({ header, manifest, tables, source, cdk, capAad }) {
  const expectLen = new Map();
  for (const g of tables.groupByName.values()) {
    g.chunks.forEach((idx, k) => {
      expectLen.set(idx, k === g.chunks.length - 1 ? g.bytes - k * header.chunk_size : header.chunk_size);
    });
  }
  return async function readChunk(i) {
    const name = manifest.chunk_ct_sha256[i];
    if (!HEX64_RE.test(name ?? '')) throw new CapsuleError('chunk-missing', `chunk ${i} has no ciphertext hash in the manifest`);
    const bytes = await source(chunkObjectName(name), { maxBytes: header.chunk_size + 16 });
    if (bytes === null) throw new CapsuleError('chunk-missing', `chunk ${i} (${name.slice(0, 12)}…) is missing`);
    // no chunk file of a capsule is longer than chunk_size + 16: an oversized store object simply fails the hash check (spec §13.9)
    if (bytes.length > header.chunk_size + 16 || !ctEqual(sha256hex(bytes), name)) throw new CapsuleError('chunk-hash-mismatch', `chunk ${i} does not match its file name hash`);
    let plain;
    try {
      plain = openChunk(cdk, capAad, i, header.chunks.count, bytes);
    } catch {
      throw new CapsuleError('chunk-decrypt-failed', `chunk ${i} does not authenticate (wrong key, wrong capsule, or tampered)`);
    }
    if (plain.length !== expectLen.get(i)) throw new CapsuleError('chunk-length-mismatch', `chunk ${i} has an unexpected plaintext length`);
    return plain;
  };
}

/** Plaintext chunks of one group, in order. */
export async function* groupPieces(readChunk, group) {
  for (const idx of group.chunks) yield await readChunk(idx);
}

/**
 * Slice a group's chunk stream into its files, verify each file's sha-256, and hand the bytes to `sink`
 * ({ start(file), write(piece), finish(file, ok) }). Throws on the first problem (fail-fast).
 */
export async function consumeGroup(files, pieces, sink) {
  const it = pieces[Symbol.asyncIterator]();
  let cur = null;
  let curOff = 0;
  for (const f of files) {
    const h = createHash('sha256');
    await sink.start(f);
    let remaining = f.bytes;
    while (remaining > 0) {
      if (cur === null || curOff >= cur.length) {
        const r = await it.next();
        if (r.done) throw new CapsuleError('stream-length-mismatch', 'group stream ended before its files did');
        cur = r.value;
        curOff = 0;
      }
      const take = Math.min(remaining, cur.length - curOff);
      const piece = cur.subarray(curOff, curOff + take);
      h.update(piece);
      await sink.write(piece);
      curOff += take;
      remaining -= take;
    }
    const ok = ctEqual(h.digest('hex'), f.sha256);
    await sink.finish(f, ok);
    if (!ok) throw new CapsuleError('file-hash-mismatch', `file does not match its recorded sha-256: ${f.path}`);
  }
  if (cur !== null && curOff < cur.length) throw new CapsuleError('stream-length-mismatch', 'group stream is longer than its files');
  const rest = await it.next();
  if (!rest.done) throw new CapsuleError('stream-length-mismatch', 'group stream is longer than its files');
}

export const nullSink = { start() {}, write() {}, finish() {} };
