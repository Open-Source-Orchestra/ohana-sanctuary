// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
//
// capsule-web · verifyCapsule (spec §8): shallow (no key) and deep (key). Returns every problem it can find, each with a
// stable error class, instead of stopping at the earliest. Never throws for a bad capsule; throws only for caller misuse.
//
// With `files` (or a source that has `.list()`) every shallow check of capsule-core runs: stray entries, header,
// capsule_id, signature, trusted owner, manifest.enc, chunk count, every chunk file's name = SHA-256 of its bytes, the
// `previous` chain. With a bare `source` function nothing can be LISTED, so `unexpected-entry`, `chunk-count-mismatch`
// and the per-file name check are not done; deep verification (which fetches the manifest's chunks by name) still is.
import { CapsuleError, toFailure } from './errors.mjs';
import { ctEqual } from './bytes.mjs';
import { sha256hex } from './crypto.mjs';
import { classifyObjects, resolveCapsuleInput, resolvePrevious } from './source.mjs';
import { normalizeOpenRecipient } from './wrap.mjs';
import { readAndCheckHeader, openCapsuleManifest, makeChunkReader, groupPieces, consumeGroup } from './engine.mjs';

/**
 * @param {object} o
 * @param {Map<string,Uint8Array>} [o.files]   the capsule objects (capsule.json, capsule.sig, manifest.enc, chunks/<hex>.chunk)
 * @param {Function} [o.source]                or an async (relPath) => Uint8Array|null (optionally with .list())
 * @param {string|Uint8Array} [o.expectedOwnerPub]  the TRUST ANCHOR: the owner key (b64u or 32 bytes) the capsule must be signed by; mismatch ⇒ class `owner-untrusted`
 * @param {boolean} [o.allowUntrusted]  explicit opt-out (only `true` counts): without an anchor the capsule is otherwise refused with `owner-untrusted`
 * @param {{recipient:object}} [o.deep]        credential for deep verification
 * @param {Map|Function} [o.previous]          predecessor capsule (files or source): checks the `previous` chain
 * @returns {Promise<{ok:boolean, errors:{class:string,message:string}[], header:object|null, capsuleId:string|null, trusted:boolean, deep:boolean}>}
 */
export async function verifyCapsule(o) {
  if (!o || typeof o !== 'object') throw new CapsuleError('bad-options', 'verifyCapsule needs { files } or { source }');
  const source = resolveCapsuleInput(o);
  if (o.deep && o.deep.recipient) normalizeOpenRecipient(o.deep.recipient);
  const errors = [];
  const push = (cls, message, extra) => errors.push({ class: cls, message, ...extra });
  const state = { header: null, trusted: false, deepDone: false, sig_alg: null, legacy: false };
  try {
    await verifyInto(o, source, errors, push, state);
  } catch (e) {
    // a bad capsule is data, not a crash: whatever escaped (an unreadable object, a platform error) becomes one more error
    errors.push(toFailure(e));
  }
  const { header, trusted, deepDone, sig_alg, legacy } = state;
  if (!header) return { ok: false, errors, header: null, capsuleId: null, trusted: false, deep: false, sig_alg: null, legacy: false };
  // sig_alg: 'ed25519' (0.1) or 'hybrid-ed25519-mldsa65' (0.2); legacy: a 0.1 capsule accepted under its owner's hybrid bundle (spec 0.2 §9)
  return { ok: errors.length === 0, errors, header, capsuleId: header.capsule_id, trusted, deep: deepDone, sig_alg, legacy };
}

async function verifyInto(o, source, errors, push, state) {
  let listing = null;
  if (typeof source.list === 'function') {
    listing = classifyObjects(await source.list());
    for (const u of listing.unexpected) push('unexpected-entry', `unexpected entry in capsule: ${u}`);
  }

  const checked = await readAndCheckHeader(source, { expectedOwnerPub: o.expectedOwnerPub, allowUntrusted: o.allowUntrusted, acceptLegacy: o.acceptLegacy ?? true }, errors);
  const header = checked?.header ?? null;
  if (!header) return;
  state.header = header;
  state.trusted = checked.trusted;
  state.sig_alg = checked.sig_alg ?? null;
  state.legacy = checked.legacy === true;

  // manifest.enc
  let manifestOk = false;
  if (listing && !listing.present.includes('manifest.enc')) push('manifest-missing', 'manifest.enc is missing');
  else {
    const mb = await source('manifest.enc');
    if (mb === null) push('manifest-missing', 'manifest.enc is missing');
    else if (mb.length !== header.manifest.bytes || !ctEqual(await sha256hex(mb), header.manifest.ct_sha256)) push('manifest-hash-mismatch', 'manifest.enc does not match the header');
    else manifestOk = true;
  }

  // chunks: count, and every file name equals sha256(bytes)
  const chunkNames = listing ? listing.present.filter((n) => n.startsWith('chunks/')) : null;
  if (chunkNames) {
    if (chunkNames.length !== header.chunks.count) push('chunk-count-mismatch', `header declares ${header.chunks.count} chunks, found ${chunkNames.length}`);
    for (const rel of chunkNames) {
      const name = rel.slice('chunks/'.length, -'.chunk'.length);
      const bytes = await source(rel);
      if (bytes === null || !ctEqual(await sha256hex(bytes), name)) push('chunk-hash-mismatch', `chunk file does not match its name hash: ${name.slice(0, 12)}…`);
    }
  }

  // previous chain
  if (o.previous !== undefined && o.previous !== null) {
    const prevErrors = [];
    let prev = null;
    try {
      prev = await readAndCheckHeader(resolvePrevious(o.previous), { expectedOwnerPub: o.expectedOwnerPub, allowUntrusted: o.allowUntrusted, acceptLegacy: o.acceptLegacy ?? true }, prevErrors); // the predecessor answers to the same anchor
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
  if (o.deep && o.deep.recipient) {
    state.deepDone = true;
    if (!manifestOk) { push('deep-skipped', 'deep verification needs a valid manifest.enc'); return; }
    let opened;
    try {
      opened = await openCapsuleManifest(source, header, o.deep.recipient, { onProgress: o.onProgress });
    } catch (e) {
      push(e.class ?? 'internal-error', e.class ? e.message : toFailure(e).message);
    }
    if (!opened) return;
    const { manifest, tables, cdk, capAad } = opened;
    try {
      if (chunkNames) {
        const listed = new Set(manifest.chunk_ct_sha256);
        for (const rel of chunkNames) {
          const h = rel.slice('chunks/'.length, -'.chunk'.length);
          if (!listed.has(h)) push('chunk-unexpected', `a chunk file is not listed in the manifest: ${h.slice(0, 12)}…`);
        }
      }
      const readChunk = makeChunkReader({ header, manifest, tables, source, cdk, capAad });
      for (const g of tables.groupByName.values()) {
        try {
          await consumeGroup(g.files, groupPieces(readChunk, g), null);
        } catch (e) {
          push(e.class ?? 'internal-error', e.class ? e.message : toFailure(e).message);
        }
      }
    } finally {
      cdk.fill(0);
    }
  }
}

/**
 * The owner of a predecessor equals the owner of its successor when both headers name the same identity — or, across the upgrade (spec 0.2 §9), when a 0.1
 * predecessor's owner_pub is the Ed25519 half of the 0.2 successor's bundle. A 0.2 capsule is never followed by a 0.1 one (no downgrade). The same rule as capsule-core.
 */
function sameOwner(prev, next) {
  const idOf = (h) => (h.spec === 'ohana-capsule/0.2' ? h.owner_id : h.owner_pub);
  if (prev.spec === next.spec) return ctEqual(idOf(prev), idOf(next));
  if (prev.spec === 'ohana-capsule/0.1' && next.spec === 'ohana-capsule/0.2') return ctEqual(prev.owner_pub, next.owner.ed25519_pub);
  return false;
}

/**
 * Header-only check for storage adapters: reads just `capsule.json` and `capsule.sig` (through `files` or a `source`),
 * validates shape, capsule_id, signature and the trust anchor (`expectedOwnerPub`, or the explicit `allowUntrusted:true`). No manifest, no chunk is touched.
 * @returns {Promise<{ok:boolean, errors:{class:string,message:string}[], header:object|null, capsuleId:string|null, trusted:boolean}>}
 */
export async function inspectCapsuleHeader(o) {
  if (!o || typeof o !== 'object') throw new CapsuleError('bad-options', 'inspectCapsuleHeader needs { files } or { source }');
  const errors = [];
  const source = resolveCapsuleInput(o);
  let checked = null;
  try {
    checked = await readAndCheckHeader(source, { expectedOwnerPub: o.expectedOwnerPub, allowUntrusted: o.allowUntrusted, acceptLegacy: o.acceptLegacy ?? true }, errors);
  } catch (e) {
    errors.push(toFailure(e));
  }
  return { ok: errors.length === 0, errors, header: checked?.header ?? null, capsuleId: checked?.header?.capsule_id ?? null, trusted: checked?.trusted ?? false, sig_alg: checked?.sig_alg ?? null, legacy: checked?.legacy === true };
}
