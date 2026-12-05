// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// An in-process FAKE of the few Synapse SDK calls the filecoin adapter and tools/filecoin-live.mjs make, with the documented shapes (verified 5 Dec 2026 on
// https://docs.filecoin.cloud/ — getting-started, upload-pipeline, storage-operations, storage-costs, payment-operations, and the API reference pages for
// UploadResult, CopyResult, PrepareResult and the synapse-core error classes). It FAILS CLOSED the way the docs say the service does:
//   * no FWSS operator approval → `InsufficientAllowanceError`; not enough available funds → `InsufficientAvailableFundsError` (nothing is stored either way);
//   * fewer than 127 or more than 68,182,605,824 bytes → `InvalidUploadSizeError`;
//   * a PieceCID nobody holds → `DownloadPieceError` with `status: 404` (a provider's non-2xx answer is ProviderError.status);
//   * with `validate: true` (what the real download does: "The PieceCID is checked as the bytes flow through") an altered piece → `DownloadPieceError` (status 0);
//     with `validate: false` the altered bytes come back, so the ADAPTER's own sha-256 check is what catches them;
//   * the chain id is fixed when the fake is made (314159 calibration, 314 mainnet).
// It is NOT Filecoin (no provider, no chain, no proof): its PieceCIDs are computed with src/piece-cid.mjs `pieceCidOf` — real CommP v2, held to FRC-0069's own cases —
// unless `lieAboutRoot: true`, when it answers a structurally valid PieceCID of the right size whose root is a plain sha-256 (a service naming bytes it does not hold).
import { createHash } from 'node:crypto';
import { base32Encode } from '../../src/cid.mjs';
import { pieceCidOf } from '../../src/piece-cid.mjs';

const MIN = 127;
const MAX = 68_182_605_824;
export const FAKE_PER_UPLOAD = 11_000_000_000_000_000n; // 0.011 "USDFC" (18 decimals) — the docs' single-piece add-pieces fee ($0.008 + $0.003), charged by the fake per upload
export const FAKE_RATE = 1_000_000_000_000n; // the fake's spend per epoch per copy (as in accountSummary below)

class NamedError extends Error {
  constructor(name, message, extra = {}) { super(message); this.name = name; Object.assign(this, extra); }
}

function uvarint(n) { const out = []; let v = BigInt(n); do { let b = Number(v & 0x7fn); v >>= 7n; if (v > 0n) b |= 0x80; out.push(b); } while (v > 0n); return out; }

/** The PieceCID v2 the real service would name for these bytes (CommP). */
export const fakePieceCid = (bytes) => pieceCidOf(bytes);

/** A structurally valid PieceCID v2 for `size` bytes (FRC-0069 padding/height rules) with a WRONG root: sha-256 instead of CommP. */
export function wrongRootPieceCid(bytes) {
  const size = BigInt(bytes.length);
  let height = 2;
  while ((1n << BigInt(height - 2)) * 127n < size) height++;
  const padding = (1n << BigInt(height - 2)) * 127n - size;
  const root = createHash('sha256').update(bytes).digest();
  const digest = [...uvarint(padding), height, ...root];
  const cid = Buffer.from([0x01, 0x55, ...uvarint(0x1011), ...uvarint(digest.length), ...digest]);
  return 'b' + base32Encode(cid);
}

/**
 * startFakeSynapse({ chainId, approved, funds, providers, validate })
 *   approved   FWSS operator approval given (default true)        funds      available USDFC in base units (default plenty)
 *   providers  how many providers can take a copy (default 2)     validate   download checks the PieceCID like the real SDK (default false)
 *   lieAboutRoot  name a PieceCID of the right size but the wrong root
 */
export function startFakeSynapse({ chainId = 314159, approved = true, funds = 10n ** 21n, providers = 2, validate = false, lieAboutRoot = false } = {}) {
  const pieces = new Map(); // pieceCid → { bytes, original }
  const calls = [];
  let nextPiece = 1n;
  const state = { approved, funds, providers, validate };
  const client = {
    chain: { id: chainId, name: chainId === 314 ? 'Filecoin Mainnet' : chainId === 314159 ? 'Filecoin Calibration' : 'other' },
    storage: {
      async upload(data, options = {}) {
        calls.push({ op: 'upload', bytes: data?.length ?? null, options: { ...options } });
        if (!(data instanceof Uint8Array)) throw new NamedError('StoreError', 'data must be bytes');
        if (data.length < MIN || data.length > MAX) throw new NamedError('InvalidUploadSizeError', `invalid upload size ${data.length}`);
        if (!state.approved) throw new NamedError('InsufficientAllowanceError', 'the storage service is not approved as an operator');
        if (state.funds < FAKE_PER_UPLOAD) throw new NamedError('InsufficientAvailableFundsError', 'available funds do not cover this upload');
        if (state.providers < 1) throw new NamedError('NoEndorsedProviderError', 'no endorsed provider is reachable');
        state.funds -= FAKE_PER_UPLOAD;
        const bytes = Buffer.from(data);
        const cidString = lieAboutRoot ? wrongRootPieceCid(bytes) : fakePieceCid(bytes);
        pieces.set(cidString, { bytes: Buffer.from(bytes), original: Buffer.from(bytes) });
        const requested = Number.isInteger(options.copies) ? options.copies : 2;
        const made = Math.min(requested, state.providers);
        const pieceId = nextPiece++;
        const copies = Array.from({ length: made }, (_, i) => ({ providerId: BigInt(i + 1), dataSetId: BigInt(100 + i), pieceId, role: i === 0 ? 'primary' : 'secondary', retrievalUrl: `https://provider-${i + 1}.invalid/piece/${cidString}`, isNewDataSet: pieceId === 1n }));
        const failedAttempts = made < requested ? [{ providerId: 99n, role: 'secondary', error: 'no further approved provider', explicit: false }] : [];
        return { pieceCid: { toString: () => cidString }, size: bytes.length, complete: made === requested, requestedCopies: requested, copies, failedAttempts };
      },
      async download({ pieceCid } = {}) {
        const key = String(pieceCid);
        calls.push({ op: 'download', pieceCid: key });
        const p = pieces.get(key);
        if (!p) throw new NamedError('DownloadPieceError', 'piece not found', { status: 404 });
        if (state.validate && fakePieceCid(p.bytes) !== key) throw new NamedError('DownloadPieceError', 'downloaded bytes do not match the PieceCID', { status: 0 });
        return new Uint8Array(p.bytes);
      },
      async getUploadCosts({ pieceSizes, copies = 1, extraRunwayEpochs = 0n } = {}) {
        calls.push({ op: 'getUploadCosts' });
        const n = BigInt(Array.isArray(pieceSizes) ? pieceSizes.length : 0);
        // per copy: the per-piece fee; plus the runway asked for at the fake's rate of 1e12 per epoch per copy (the real formula: lockup + runway + debt − available + buffer)
        const needed = (FAKE_PER_UPLOAD * n + BigInt(extraRunwayEpochs) * FAKE_RATE) * BigInt(copies);
        return { ready: state.approved && state.funds >= needed, needsFwssMaxApproval: !state.approved, depositNeeded: state.funds >= needed ? 0n : needed - state.funds, rates: { perEpoch: 1n, perMonth: 86_400n }, fees: { total: needed }, lockups: { total: 0n } };
      },
      /** like the SDK: N contexts (default 2), one per provider copy; provider selection is pretended, no data set exists until a commit */
      async createContexts({ copies = 2 } = {}) {
        calls.push({ op: 'createContexts', copies });
        return Array.from({ length: copies }, (_, i) => ({ provider: { id: BigInt(i + 1) }, dataSetId: null }));
      },
      async prepare({ pieceSizes, context, extraRunwayEpochs } = {}) {
        calls.push({ op: 'prepare', contexts: Array.isArray(context) ? context.length : context ? 1 : null, extraRunwayEpochs: extraRunwayEpochs ?? null });
        // without `context` the fake keeps its old single-copy sum (the real SDK would take its 2 default contexts); with contexts it sums per context
        const costs = await client.storage.getUploadCosts({ pieceSizes, copies: Array.isArray(context) ? context.length : 1, extraRunwayEpochs: extraRunwayEpochs ?? 0n });
        // execute() is FAKE: it flips the fake's own approval and funds as the real transaction would (deposit + operator approval); no transaction exists anywhere
        return { costs, transaction: costs.ready ? null : { depositAmount: costs.depositNeeded + FAKE_PER_UPLOAD, includesApproval: costs.needsFwssMaxApproval, execute: async () => { calls.push({ op: 'execute' }); state.approved = true; state.funds += costs.depositNeeded + FAKE_PER_UPLOAD; return { hash: '0x' + 'fa4e'.repeat(16), receipt: null }; } } };
      },
    },
    payments: {
      async walletBalance() { calls.push({ op: 'walletBalance' }); return state.funds; },
      async accountSummary() {
        calls.push({ op: 'accountSummary' });
        const rate = 1_000_000_000_000n; // fake spend per epoch
        return { funds: state.funds, availableFunds: state.funds, debt: 0n, runwayInEpochs: state.funds / rate };
      },
      async serviceApproval() { calls.push({ op: 'serviceApproval' }); return { isApproved: state.approved }; },
      /** FAKE of the SDK's fund path (synapse-core pay/fund.js): approval needed → deposit + approval in one "transaction"; else a deposit; nothing to do → throws */
      async fundSync({ amount, needsFwssMaxApproval } = {}) {
        calls.push({ op: 'fundSync', amount, needsFwssMaxApproval });
        const approve = needsFwssMaxApproval ?? !state.approved;
        if (!approve && !(amount > 0n)) throw new NamedError('Error', 'Nothing to fund: account is already approved and deposit amount is 0');
        if (approve) state.approved = true;
        if (amount > 0n) state.funds += amount;
        return { hash: '0x' + 'f00d'.repeat(16), receipt: null };
      },
    },
  };
  return {
    client,
    calls,
    pieces,
    state,
    uploads: () => calls.filter((c) => c.op === 'upload'),
    downloads: () => calls.filter((c) => c.op === 'download'),
    /** flip one bit in the middle of a stored piece (a lying or broken provider) */
    flip(pieceCid) { const p = pieces.get(String(pieceCid)); const b = Buffer.from(p.bytes); b[b.length >> 1] ^= 1; p.bytes = b; },
    /** every provider lost the piece */
    drop(pieceCid) { pieces.delete(String(pieceCid)); },
  };
}
