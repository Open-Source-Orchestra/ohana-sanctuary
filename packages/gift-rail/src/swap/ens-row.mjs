// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// A read-only ENS name on the gift row (the ʻohana review of 5 Dec 2026, consensus #3: "show the name on the receipt, and refuse to run if it does not match the configured
// pay-to address"). The door's configuration names the owner (`owner.ens`) and the artist payee; `packages/ens-names` resolves the name through two RPCs that must agree
// (`resolveSteward`, recorded fixtures offline, live only behind OHANA_LIVE=1). This module turns that resolution into the row's `ens` field — or refuses:
//   * the resolution must be `agree` with status `resolved` (a disagreement, an unavailable RPC, an empty or offchain name is a refusal, never a blank);
//   * the resolved address must equal the configured artist payee, case-insensitively (EIP-55 is a checksum of the same bytes) — a name that points elsewhere means
//     the configuration or the chain changed, and a row must not be built;
//   * the row keeps the name, the address and the two block numbers the answer came from, so a reader can re-check it.
// Nothing here touches the network; nothing here names any owner (law L21: forks pay themselves).
import { toChecksumAddress } from '../address.mjs';

const ADDR = /^0x[0-9a-fA-F]{40}$/;
const NAME = /^(?=.{3,253}$)[a-z0-9-]+(\.[a-z0-9-]+)+$/;

/** Problems with an `ens` field as the ledger accepts it: { name, addr, blocks: [n, n] } whose addr is the artist payee. [] when fine. */
export function ensRowProblems(ens, payees) {
  const p = [];
  if (!ens || typeof ens !== 'object') return ['ens must be an object { name, addr, blocks }'];
  if (typeof ens.name !== 'string' || !NAME.test(ens.name)) p.push('ens.name is not an ASCII dotted name');
  if (!ADDR.test(ens.addr || '')) p.push('ens.addr is not an address');
  if (!Array.isArray(ens.blocks) || ens.blocks.length !== 2 || !ens.blocks.every((b) => Number.isInteger(b) && b > 0)) p.push('ens.blocks must be the two block numbers the RPCs answered at');
  if (payees && ADDR.test(ens.addr || '') && String(ens.addr).toLowerCase() !== String(payees.artist || '').toLowerCase()) p.push('ens.addr is not the artist payee');
  return p;
}

/**
 * From a `resolveSteward()` result and the configured artist payee → { ok: true, ens: { name, addr, blocks } } or { ok: false, refused } (never throws, never a blank name).
 */
export function ensForRow(resolution, payTo) {
  if (!ADDR.test(payTo || '')) return { ok: false, refused: 'no configured pay-to address (law L21: the door names its own payees)' };
  if (!resolution || typeof resolution !== 'object') return { ok: false, refused: 'no resolution' };
  if (resolution.verdict !== 'agree') return { ok: false, refused: `the two RPCs did not agree (${resolution.verdict}${resolution.differs ? ': ' + resolution.differs.join(', ') : ''}) — no name is written` };
  if (resolution.status !== 'resolved' || !ADDR.test(resolution.addr || '')) return { ok: false, refused: `the name holds no address (status ${resolution.status}) — no name is written` };
  if (resolution.addr.toLowerCase() !== payTo.toLowerCase()) return { ok: false, refused: 'the name resolves to another address than the configured pay-to — refusing to build the row' };
  const blocks = (resolution.rpcs || []).map((r) => r.block);
  if (blocks.length !== 2 || !blocks.every((b) => Number.isInteger(b) && b > 0)) return { ok: false, refused: 'the resolution carries no block numbers' };
  return { ok: true, ens: { name: resolution.name, addr: toChecksumAddress(resolution.addr), blocks } };
}
