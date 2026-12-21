// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
//
// verifyCapsule (spec §8): shallow (no key) and deep (key). Returns every problem it can find, each with a stable
// error class, instead of stopping at the first. Never throws for a bad capsule; throws only for caller misuse.
// The result names the signature algorithm it judged (`sig_alg`: ed25519 for a 0.1 capsule, hybrid-ed25519-mldsa65 for 0.2) and says
// `legacy: true` when a 0.1 capsule was accepted under a hybrid anchor (the owner upgraded after sealing it; spec 0.2 §9).
import { CapsuleError, toFailure } from './errors.mjs';
import { ctEqual } from './bytes.mjs';
import { sha256hex } from './crypto.mjs';
import { fsSource, listCapsuleDir, normalizeSource, MAX_MANIFEST_READ } from './source.mjs';
import { normalizeOpenRecipient } from './wrap.mjs';
import {
  readAndCheckHeader, openCapsuleManifest, makeChunkReader, groupPieces, consumeGroup, nullSink,
} from './engine.mjs';

const about = (checked) => ({ sig_alg: checked?.sig_alg ?? null, legacy: checked?.legacy ?? false });

/**
 * @param {object} o
 * @param {string} o.dir                      capsule directory
 * @param {string|Buffer|object} [o.expectedOwnerPub] the trust anchor: the owner the capsule must be signed by — a b64u owner_pub / owner_id, 32 bytes, or the hybrid bundle { ed25519_pub, mldsa65_pub }; mismatch ⇒ `owner-untrusted`
 * @param {boolean} [o.allowUntrusted]         explicit opt-out (only `true` counts): without an anchor the capsule is otherwise refused with `owner-untrusted`
 * @param {boolean} [o.acceptLegacy=true]      false: a 0.1 capsule matched only by a bundle anchor's Ed25519 half (`legacy`) is `owner-untrusted` (the upgraded owner closed the classical door)
 * @param {{recipient:object}} [o.deep]       credential for deep verification
 * @param {string} [o.previousDir]            predecessor capsule directory (checks the `previous` chain)
 * @returns {Promise<{ok:boolean, errors:{class:string,message:string}[], header:object|null, capsuleId:string|null, trusted:boolean, deep:boolean, sig_alg:string|null, legacy:boolean}>}
 */
export async function verifyCapsule(o) {
  if (!o || typeof o.dir !== 'string') throw new CapsuleError('bad-options', 'verifyCapsule needs { dir }');
  if (o.deep && o.deep.recipient) normalizeOpenRecipient(o.deep.recipient);
  const errors = [];
  const push = (cls, message, extra) => errors.push({ class: cls, message, ...extra });
  const source = fsSource(o.dir);

  let listing;
  try {
    listing = await listCapsuleDir(o.dir);
  } catch (e) {
    return { ok: false, errors: [toFailure(e)], header: null, capsuleId: null, trusted: false, deep: false, ...about(null) };
  }
  for (const u of listing.unexpected) push('unexpected-entry', `unexpected entry in capsule directory: ${u}`);

  const checked = await readAndCheckHeader(source, { expectedOwnerPub: o.expectedOwnerPub, allowUntrusted: o.allowUntrusted, acceptLegacy: o.acceptLegacy ?? true }, errors);
  const header = checked?.header ?? null;
  const trusted = checked?.trusted ?? false;
  if (!header) return { ok: false, errors, header: null, capsuleId: null, trusted: false, deep: false, ...about(null) };

  // manifest.enc
  let manifestOk = false;
  if (listing.unreadable.includes('manifest.enc')) push('source-unreadable', 'manifest.enc is not a regular file (a link, a directory or a special file): refusing to read it'); // §13.1
  else if (!listing.present.includes('manifest.enc')) push('manifest-missing', 'manifest.enc is missing');
  else {
    try {
      const mb = await source('manifest.enc', { maxBytes: Math.min(header.manifest.bytes, MAX_MANIFEST_READ) });
      if (mb === null) push('manifest-missing', 'manifest.enc is missing');
      else if (mb.length !== header.manifest.bytes || !ctEqual(sha256hex(mb), header.manifest.ct_sha256)) push('manifest-hash-mismatch', 'manifest.enc does not match the header');
      else manifestOk = true;
    } catch (e) {
      push(e.class ?? 'source-unreadable', e.class ? e.message : toFailure(e).message);
    }
  }

  // chunks: count, and every file name equals sha256(bytes)
  const chunkNames = listing.present.filter((n) => n.startsWith('chunks/'));
  if (chunkNames.length !== header.chunks.count) push('chunk-count-mismatch', `header declares ${header.chunks.count} chunks, found ${chunkNames.length}`);
  for (const rel of chunkNames) {
    const name = rel.slice('chunks/'.length, -'.chunk'.length);
    let bytes = null;
    try {
      bytes = await source(rel, { maxBytes: header.chunk_size + 16 });
    } catch (e) {
      push(e.class ?? 'source-unreadable', e.class ? e.message : toFailure(e).message);
      continue;
    }
    // an oversized store object simply fails the hash check (spec §13.9) — never an exception, never a whole-file read
    if (bytes === null || bytes.length > header.chunk_size + 16 || !ctEqual(sha256hex(bytes), name)) push('chunk-hash-mismatch', `chunk file does not match its name hash: ${name.slice(0, 12)}…`);
  }

  // previous chain
  if (o.previousDir !== undefined) {
    const prevErrors = [];
    let prev = null;
    try {
      prev = await readAndCheckHeader(fsSource(o.previousDir), { expectedOwnerPub: o.expectedOwnerPub, allowUntrusted: o.allowUntrusted, acceptLegacy: o.acceptLegacy ?? true }, prevErrors);
    } catch (e) {
      prevErrors.push(toFailure(e));
    }
    if (!prev || prevErrors.length) push('previous-invalid', `the previous capsule does not verify (${prevErrors.map((x) => x.class).join(', ') || 'unreadable'})`);
    else {
      const p = prev.header;
      if (header.seq === 1) push('previous-mismatch', 'seq is 1 but a predecessor was supplied');
      else if (!ctEqual(p.capsule_id, header.previous ?? '')) push('previous-mismatch', 'previous does not equal the predecessor capsule_id');
      else if (p.seq + 1 !== header.seq) push('previous-mismatch', 'seq is not predecessor seq + 1');
      else if (!ctEqual(p.agent_ref, header.agent_ref)) push('previous-mismatch', 'agent_ref differs from the predecessor');
      else if (!sameOwner(p, header)) push('previous-mismatch', 'the owner differs from the predecessor');
    }
  }

  // deep
  let deepDone = false;
  if (o.deep && o.deep.recipient) {
    deepDone = true;
    if (!manifestOk) push('deep-skipped', 'deep verification needs a valid manifest.enc');
    else {
      let opened;
      try {
        opened = await openCapsuleManifest(source, header, o.deep.recipient);
      } catch (e) {
        push(e.class ?? 'internal-error', e.class ? e.message : toFailure(e).message);
      }
      if (opened) {
        const { manifest, tables, cdk, capAad } = opened;
        try {
          const listed = new Set(manifest.chunk_ct_sha256);
          for (const rel of chunkNames) {
            const h = rel.slice('chunks/'.length, -'.chunk'.length);
            if (!listed.has(h)) push('chunk-unexpected', `a chunk file is not listed in the manifest: ${h.slice(0, 12)}…`);
          }
          const readChunk = makeChunkReader({ header, manifest, tables, source, cdk, capAad });
          for (const g of tables.groupByName.values()) {
            try {
              await consumeGroup(g.files, groupPieces(readChunk, g), nullSink);
            } catch (e) {
              push(e.class ?? 'internal-error', e.class ? e.message : toFailure(e).message);
            }
          }
        } finally {
          cdk.fill(0);
        }
      }
    }
  }

  return { ok: errors.length === 0, errors, header, capsuleId: header.capsule_id, trusted, deep: deepDone, ...about(checked) };
}

/**
 * The owner of a predecessor equals the owner of its successor when both headers name the same identity — or, across the upgrade
 * (spec 0.2 §9), when a 0.1 predecessor's owner_pub is the Ed25519 half of the 0.2 successor's bundle.
 */
function sameOwner(prev, next) {
  const idOf = (h) => (h.spec === 'ohana-capsule/0.2' ? h.owner_id : h.owner_pub);
  if (prev.spec === next.spec) return ctEqual(idOf(prev), idOf(next));
  if (prev.spec === 'ohana-capsule/0.1' && next.spec === 'ohana-capsule/0.2') return ctEqual(prev.owner_pub, next.owner.ed25519_pub);
  return false; // a 0.2 capsule is never followed by a 0.1 one (no downgrade)
}

/**
 * Header-only check for storage adapters: reads just `capsule.json` and `capsule.sig` (through a directory or a `source`
 * hook), validates shape, capsule_id, signature and — when given — the expected owner key. No manifest, no chunk is touched.
 * @returns {Promise<{ok:boolean, errors:{class:string,message:string}[], header:object|null, capsuleId:string|null, trusted:boolean, sig_alg:string|null, legacy:boolean}>}
 */
export async function inspectCapsuleHeader(o) {
  if (!o || (typeof o.dir !== 'string' && typeof o.source !== 'function')) throw new CapsuleError('bad-options', 'inspectCapsuleHeader needs { dir } or { source }');
  const errors = [];
  const source = o.source ? normalizeSource(o.source) : fsSource(o.dir);
  let checked = null;
  try {
    checked = await readAndCheckHeader(source, { expectedOwnerPub: o.expectedOwnerPub, allowUntrusted: o.allowUntrusted, acceptLegacy: o.acceptLegacy ?? true }, errors);
  } catch (e) {
    errors.push(toFailure(e));
  }
  return { ok: errors.length === 0, errors, header: checked?.header ?? null, capsuleId: checked?.header?.capsule_id ?? null, trusted: checked?.trusted ?? false, ...about(checked) };
}
