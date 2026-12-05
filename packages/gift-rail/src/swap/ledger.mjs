// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// The public ledger row of an any-token gift and its anchor envelope. One row per transaction, canonical JSON (sorted keys, BigInts as decimal strings),
// hashed with SHA-256; the envelope is ONE ASCII line, `ohatag/0.1 gift sha256:<64 hex>` (≤ 128 bytes), the shape the Hedera lane anchors on a
// Consensus Service topic — this module only SHAPES it (no network, no key). Pure except for the hash; Node only (node:crypto).
import { createHash } from 'node:crypto';
import { splitProblems } from './split.mjs';
import { payeesProblems } from './build.mjs';
import { BASE } from './addresses.mjs';
import { MOCK_TX_PREFIX } from '../mock-facilitator.mjs';
import { ensRowProblems } from './ens-row.mjs';

const HEX64 = /^0x[0-9a-fA-F]{64}$/;
export const ENVELOPE_PREFIX = 'ohatag/0.1 gift sha256:';

/** canonical JSON: keys sorted at every level, BigInt → decimal string, no whitespace */
export function canonical(value) {
  const walk = (v) => {
    if (typeof v === 'bigint') return v.toString();
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === 'object') return Object.fromEntries(Object.keys(v).sort().map((k) => [k, walk(v[k])]));
    return v;
  };
  return JSON.stringify(walk(value));
}

/**
 * Build the row. → { row, canonical, hash, envelope } or throws on a shape the ledger must not accept.
 * `tx` the 32-byte hash the wallet returned · `tokenIn` 'ETH' or an address · `amountIn`/`usdcOut` BigInt · `splits` {artist, steward, even} BigInt ·
 * `payees` {artist, steward, even} · `block` the block the quote came from (BigInt) · optional `chainId` (Base by default).
 */
export function ledgerRow({ tx, tokenIn, amountIn, usdcOut, splits, payees, block, chainId = BASE.chainId, mock = false, ens = null }) {
  if (!HEX64.test(tx || '')) throw new RangeError('ledgerRow: tx must be a 32-byte hash');
  // honesty (ʻohana review 5 Dec 2026, Spector): a row says which network it is on and whether its settlement was a stand-in. A mock transaction id (ASCII "mock" prefix,
  // packages/gift-rail/src/mock-facilitator.mjs) can never be written as real, and a row that calls itself mock must look like one.
  if (typeof mock !== 'boolean') throw new RangeError('ledgerRow: mock must be true or false');
  if (tx.toLowerCase().startsWith(MOCK_TX_PREFIX) !== mock) throw new RangeError(mock ? 'ledgerRow: mock is true but the tx does not carry the mock prefix' : 'ledgerRow: the tx carries the mock prefix; the row must say mock: true');
  if (!Number.isInteger(chainId) || chainId <= 0) throw new RangeError('ledgerRow: chainId must be a positive integer');
  if (ens !== null && ensRowProblems(ens, payees).length) throw new RangeError('ledgerRow: ' + ensRowProblems(ens, payees).join('; '));
  if (!(tokenIn === 'ETH' || /^0x[0-9a-fA-F]{40}$/.test(tokenIn || ''))) throw new RangeError('ledgerRow: tokenIn must be ETH or a token address');
  const a = BigInt(amountIn); const out = BigInt(usdcOut); const b = BigInt(block);
  if (a <= 0n || out <= 0n || b <= 0n) throw new RangeError('ledgerRow: amounts and block must be above zero');
  const pp = payeesProblems(payees); if (pp.length) throw new RangeError('ledgerRow: ' + pp.join('; '));
  const sp = splitProblems(out, splits); if (sp.length) throw new RangeError('ledgerRow: ' + sp.join('; '));
  const row = {
    kind: 'gift-swap/0.1', chainId, network: `eip155:${chainId}`, mock, tx, tokenIn, amountIn: a, usdcOut: out, block: b,
    splits: { artist: splits.artist, steward: splits.steward, even: splits.even },
    payees: { artist: payees.artist, steward: payees.steward, even: payees.even },
    ...(ens ? { ens: { name: ens.name, addr: ens.addr, blocks: [...ens.blocks] } } : {}),
  };
  const c = canonical(row);
  const hash = createHash('sha256').update(c, 'utf8').digest('hex');
  const envelope = ENVELOPE_PREFIX + hash;
  if (Buffer.byteLength(envelope, 'utf8') > 128 || !/^[\x20-\x7e]+$/.test(envelope)) throw new Error('ledgerRow: envelope is not one ASCII line ≤ 128 bytes');
  return { row, canonical: c, hash, envelope };
}

/** read an envelope line back → { kind: 'gift', hash } or null */
export function parseEnvelope(line) {
  const m = /^ohatag\/0\.1 gift sha256:([0-9a-f]{64})$/.exec(String(line || '').trim());
  return m ? { kind: 'gift', hash: m[1] } : null;
}
