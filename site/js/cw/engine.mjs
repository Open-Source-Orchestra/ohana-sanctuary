// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
//
// capsule-web · shared read path of verify(deep) and restore: header/signature/trust checks, manifest opening, and the
// chunk → group stream → file pipeline. Every check fails closed with a stable error class; the ORDER of the checks is
// the contract of spec/vectors/README.md §1.4 (so the implementations agree on the earliest failure).
import { CapsuleError } from './errors.mjs';
import { b64u, HEX64_RE, ctEqual, concat } from './bytes.mjs';
import { parseCanonical } from './canonical.mjs';
import { sha256hex, capsuleAad, openChunk, openManifest } from './crypto.mjs';
import { parseHeaderBytes, validateHeaderOwner, computeCapsuleId, checkSignatureDetail, isPqHeader, ownerBytesOf, ownerIdentityOf, sigAlgOf, sigCharsOf } from './header.mjs';
import { validateManifest } from './manifest.mjs';
import { unwrapCdk } from './wrap.mjs';
import { chunkObjectName } from './source.mjs';
import { ownerBundleOf, ownerIdOf, isOwnerBundle, isOwnerId, isEd25519PubString } from './keys.mjs';

const B64U_RE = /^[A-Za-z0-9_-]+$/;
const ANCHOR_MALFORMED = 'anchor malformed: expectedOwnerPub must be an Ed25519 owner_pub (43 base64url characters or 32 bytes), an owner_id ("oid1:" + 43 base64url characters), or the owner bundle { ed25519_pub, mldsa65_pub } — a mistyped anchor is refused, never read as "no anchor"';

/**
 * The trust anchor in its normal form `{ kind, id, ed25519_pub, bundle }` — the same contract as capsule-core's normalizeAnchor, TYPED BY ITS SHAPE (PAʻA PQ-1):
 *   'ed25519'  a 43-char string / 32 bytes: a 0.1 owner_pub — matches a 0.1 header only;
 *   'owner_id' "oid1:…": a hybrid owner's identity — matches a 0.2 header only (the ML-DSA half is always consulted; a 0.1 capsule under it is owner-untrusted);
 *   'bundle'   { ed25519_pub, mldsa65_pub }: a 0.2 header by its owner_id, a 0.1 capsule of the SAME owner sealed before the upgrade by the Ed25519 half (`legacy`, spec 0.2 §9).
 * Anything else is the caller's misuse (bad-options).
 */
export async function normalizeAnchor(expectedOwnerPub) {
  if (typeof expectedOwnerPub === 'string') {
    if (isOwnerId(expectedOwnerPub)) return { kind: 'owner_id', id: expectedOwnerPub, ed25519_pub: null, bundle: null };
    if (isEd25519PubString(expectedOwnerPub)) return { kind: 'ed25519', id: expectedOwnerPub, ed25519_pub: expectedOwnerPub, bundle: null };
    throw new CapsuleError('bad-options', ANCHOR_MALFORMED);
  }
  if (expectedOwnerPub instanceof Uint8Array) {
    if (expectedOwnerPub.length !== 32) throw new CapsuleError('bad-options', ANCHOR_MALFORMED);
    const s = b64u.encode(expectedOwnerPub);
    return { kind: 'ed25519', id: s, ed25519_pub: s, bundle: null };
  }
  if (isOwnerBundle(expectedOwnerPub)) {
    const bundle = ownerBundleOf(expectedOwnerPub);
    return { kind: 'bundle', id: await ownerIdOf(bundle), ed25519_pub: bundle.ed25519_pub, bundle };
  }
  throw new CapsuleError('bad-options', ANCHOR_MALFORMED);
}

function latin1(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return s;
}

const NO_ANCHOR = 'no trusted owner key was supplied (expectedOwnerPub): anyone can sign a capsule addressed to your public recovery key, '
  + 'so an unanchored capsule is not treated as yours. Pass the owner public key, or allowUntrusted:true to accept the risk';

/**
 * Header, capsule_id, signature and the TRUST ANCHOR (spec §4, §13.6) — the same contract as capsule-core: the capsule is refused (`owner-untrusted`)
 * unless the caller names the owner key it expects (`expectedOwnerPub`) or says out loud that it accepts the risk (`allowUntrusted === true`; only the
 * boolean counts, and an anchor, once given, always wins). `trusted = sigOk && idOk && ownerMatches`: never true for a capsule whose signature or id is
 * wrong, even if `owner_pub` equals the expected key (that key is public — anyone can copy it into a header).
 * Throws CapsuleError on the earliest failure (restore). `collect` (verify) gets every failure instead of a throw.
 */
export async function readAndCheckHeader(source, { expectedOwnerPub, allowUntrusted, acceptLegacy = true } = {}, collect = null) {
  const anchor = expectedOwnerPub !== undefined && expectedOwnerPub !== null ? await normalizeAnchor(expectedOwnerPub) : null;
  if (acceptLegacy !== true && acceptLegacy !== false) throw new CapsuleError('bad-options', 'acceptLegacy must be a boolean');
  const problem = (cls, msg) => {
    const e = new CapsuleError(cls, msg);
    if (!collect) throw e;
    collect.push({ class: cls, message: msg });
  };
  const hb = await source('capsule.json');
  if (hb === null) { problem('header-missing', 'capsule.json is missing'); return null; }
  let header;
  try {
    header = await validateHeaderOwner(parseHeaderBytes(hb));
  } catch (e) {
    if (e instanceof CapsuleError) problem(e.class || 'header-malformed', e.message);
    else problem('header-malformed', 'capsule.json is malformed');
    return null;
  }
  const pq = isPqHeader(header);
  const idOk = ctEqual(await computeCapsuleId(header), header.capsule_id);
  if (!idOk) problem('capsule-id-mismatch', 'capsule_id does not match the header');
  let sigOk = false;
  const sb = await source('capsule.sig');
  if (sb === null) {
    problem('signature-missing', 'capsule.sig is missing');
  } else {
    const want = sigCharsOf(header);
    const text = sb.length === want ? latin1(sb) : '';
    if (text.length !== want || !B64U_RE.test(text)) problem('signature-malformed', pq ? `capsule.sig is not a canonical base64url hybrid Ed25519 ‖ ML-DSA-65 signature (${want} characters)` : 'capsule.sig is not a canonical base64url Ed25519 signature');
    else {
      const d = await checkSignatureDetail(header, text);
      if (d.pq_unsupported) problem('pq-unsupported', 'this WebCrypto has no ML-DSA-65: the post-quantum half of the signature cannot be checked, and the capsule is not judged by its classical half alone');
      else if (!d.ok) problem('signature-invalid', pq ? `signature does not verify against the owner bundle (ed25519 ${d.ed25519 ? 'ok' : 'FAILED'}, ml-dsa-65 ${d.mldsa65 ? 'ok' : 'FAILED'}: both must verify)` : 'signature does not verify against owner_pub');
      else sigOk = true;
    }
  }
  let ownerMatches = false;
  let legacy = false;
  if (anchor) {
    const identity = ownerIdentityOf(header);
    // typed match (as capsule-core): a 0.2 header answers to an owner_id (string or bundle); a 0.1 header to an Ed25519 key (string, bytes, or the bundle's classical half)
    ownerMatches = pq ? anchor.kind !== 'ed25519' && ctEqual(anchor.id, identity) : anchor.ed25519_pub !== null && ctEqual(anchor.ed25519_pub, identity);
    legacy = !pq && anchor.kind === 'bundle' && ownerMatches;
    if (legacy && !acceptLegacy) { ownerMatches = false; problem('owner-untrusted', 'a classical (0.1) capsule of an upgraded owner is refused: acceptLegacy is off (every agent has been re-sealed post-quantum; the old Ed25519 key no longer vouches alone)'); }
    else if (!ownerMatches) problem('owner-untrusted', pq && anchor.kind === 'ed25519' ? 'an Ed25519 key anchors no post-quantum (0.2) capsule: pass the owner_id or the owner bundle' : !pq && anchor.kind === 'owner_id' ? 'a classical (0.1) capsule is not vouched for by a hybrid owner_id: the ML-DSA half cannot be checked on a classical artifact (pass the owner bundle for a pre-upgrade capsule)' : 'the capsule is signed by a key other than the expected owner key');
  } else if (allowUntrusted !== true) {
    problem('owner-untrusted', NO_ANCHOR);
  }
  return { header, trusted: sigOk && idOk && ownerMatches, sigOk, idOk, ownerMatches, sig_alg: sigAlgOf(header), pq, legacy };
}

/** Open the manifest with the credential. Returns { manifest, tables, cdk, capAad }. Caller wipes cdk. */
export async function openCapsuleManifest(source, header, recipient, opts = {}) {
  const mb = await source('manifest.enc');
  if (mb === null) throw new CapsuleError('manifest-missing', 'manifest.enc is missing');
  if (mb.length !== header.manifest.bytes || !ctEqual(await sha256hex(mb), header.manifest.ct_sha256)) {
    throw new CapsuleError('manifest-hash-mismatch', 'manifest.enc does not match the header');
  }
  const cdk = await unwrapCdk(header.wrapped_keys, recipient, opts);
  try {
    const capAad = await capsuleAad(b64u.decode(header.salt), ownerBytesOf(header), header.seq, header.spec);
    let plain;
    try {
      plain = await openManifest(cdk, capAad, b64u.decode(header.manifest.nonce), mb);
    } catch {
      throw new CapsuleError('manifest-decrypt-failed', 'the manifest does not authenticate under this key');
    }
    let manifest;
    try {
      manifest = parseCanonical(plain, 'manifest');
    } catch (e) {
      throw new CapsuleError('manifest-malformed', e instanceof CapsuleError ? e.message : 'manifest is malformed');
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
    const bytes = await source(chunkObjectName(name));
    if (bytes === null) throw new CapsuleError('chunk-missing', `chunk ${i} (${name.slice(0, 12)}…) is missing`);
    if (!ctEqual(await sha256hex(bytes), name)) throw new CapsuleError('chunk-hash-mismatch', `chunk ${i} does not match its file name hash`);
    let plain;
    try {
      plain = await openChunk(cdk, capAad, i, header.chunks.count, bytes);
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
 * Slice a group's chunk stream into its files and verify each file's sha-256; `onFile(file, bytes)` receives every
 * verified file (its own buffer). Throws on the earliest problem (fail-fast). Memory is bounded by the bytes that really
 * arrived — a hostile manifest cannot make this allocate what it merely claims.
 */
export async function consumeGroup(files, pieces, onFile = null) {
  const it = pieces[Symbol.asyncIterator]();
  let cur = null;
  let curOff = 0;
  for (const f of files) {
    const parts = [];
    let remaining = f.bytes;
    while (remaining > 0) {
      if (cur === null || curOff >= cur.length) {
        const r = await it.next();
        if (r.done) throw new CapsuleError('stream-length-mismatch', 'group stream ended before its files did');
        cur = r.value;
        curOff = 0;
      }
      const take = Math.min(remaining, cur.length - curOff);
      parts.push(cur.subarray(curOff, curOff + take));
      curOff += take;
      remaining -= take;
    }
    const bytes = parts.length === 1 ? parts[0].slice() : concat(...parts); // the file's own buffer, never a view into a shared chunk
    if (!ctEqual(await sha256hex(bytes), f.sha256)) throw new CapsuleError('file-hash-mismatch', `file does not match its recorded sha-256: ${f.path}`);
    if (onFile) await onFile(f, bytes);
  }
  if (cur !== null && curOff < cur.length) throw new CapsuleError('stream-length-mismatch', 'group stream is longer than its files');
  const rest = await it.next();
  if (!rest.done) throw new CapsuleError('stream-length-mismatch', 'group stream is longer than its files');
}
