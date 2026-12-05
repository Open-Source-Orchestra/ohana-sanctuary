// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// UNSIGNED calldata for a seat: create `<slug>.<parent>` and point it at the artist's wallet — exactly what packages/ens-names builds for a steward
// (`ohana agent name --dry-run`), minus the agent records: a seat holder is a PERSON, so no ENSIP-26 `agent-context` is written for them.
//   v1 (unmigrated parent): `setSubnodeRecord(namehash(parent), labelhash(slug), owner, resolver, 0)` on the ENS registry (https://docs.ens.domains/registry/ens ·
//       llms-full.txt l.4694), then `setAddr(namehash(name), addr)` on the resolver (ENSIP-1 / Public Resolver, l.4049–4052).
//   v2 (a parent migrated to ENSv2): `register(label, owner, subregistry, resolver, roleBitmap, expiry)` on the PARENT's subregistry (l.10606–10620), then
//       `setAddress(dnsName, 60, addr)` on the Permissioned Resolver (l.3640–3650). The ENSv2-readiness audit (15 Nov 2026) and ens-names' recorded scar say the
//       Orchestra's own parent name shows owner 0x0 in the legacy registry, so for THAT parent the v2 path is the one that can work — the owner reads the subregistry
//       and resolver at write time (l.1535: never cache them) and verifies the role bitmap and expiry against the contracts. This file hard-codes neither.
// Nothing here signs, sends, or holds a key: the owner of the parent name signs in their wallet (laws L1, L2, L19).
import { setSubnodeRecordV1, setAddrV1, registerV2, setAddressV2, dryRunText, walletView } from '../../ens-names/src/register.mjs';
import { CHAIN_ID } from '../../ens-names/src/contracts.mjs';
import { checkSlug, checkAddr, checkParent } from './roster.mjs';

/**
 * The plan for one seat. { parent, slug, addr, resolver, owner = addr, version = 'v1' | 'v2', subregistry?, roleBitmap?, expiry? } → { name, version, chainId, signer, steps[] }
 * `owner` is who will own the subname (default: the artist's own wallet — a seat holder holds their name); `addr` is where the name points (the artist's wallet).
 * `resolver` (and on v2 `subregistry`) are read by the owner moments before signing — arguments, never constants.
 */
export function seatPlan({ parent, slug, addr, resolver, owner, version = 'v1', subregistry, roleBitmap, expiry }) {
  const p = checkParent(parent); if (!p.ok) throw new RangeError('orchestra-roster: ' + p.reason);
  const s = checkSlug(slug); if (!s.ok) throw new RangeError('orchestra-roster: slug: ' + s.reason);
  const a = checkAddr(addr); if (!a.ok) throw new RangeError('orchestra-roster: ' + a.reason);
  const o = checkAddr(owner || addr); if (!o.ok) throw new RangeError('orchestra-roster: owner: ' + o.reason);
  if (version !== 'v1' && version !== 'v2') throw new RangeError('orchestra-roster: version is v1 or v2');
  const name = slug + '.' + p.parent;
  const steps = version === 'v1'
    ? [setSubnodeRecordV1({ name, agentOwner: o.addr, resolver }), setAddrV1({ name, address: a.addr, resolver })]
    : [registerV2({ name, agentOwner: o.addr, subregistry, resolver, roleBitmap, expiry }), setAddressV2({ name, address: a.addr, resolver })];
  return { name, slug, parent: p.parent, version, chainId: CHAIN_ID, signer: 'the owner of ' + p.parent + ' (their wallet; this kit holds no key)', steps };
}
export { dryRunText, walletView };
