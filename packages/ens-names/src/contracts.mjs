// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// Every address, selector signature and record key this package knows — each with the page it was read from. Nothing here is remembered.
// The ENS documentation was read from its own full-text export, https://docs.ens.domains/llms-full.txt, as copied on 5 Dec 2026 (the line numbers below,
// `l.NNNN`, refer to that copy); the live pages are https://docs.ens.domains/…
import { selector } from './abi.mjs';

/**
 * The Universal Resolver — the canonical entry point for resolution; an ENS-DAO-owned proxy that stays at this address through ENSv2.
 * Source: https://docs.ens.domains/resolvers/universal ("`0xeEeEEEeE14D718C2B47D9923Deab1335E144EeEe` is the official deployment address on Ethereum Mainnet and testnets") · llms-full.txt l.3850
 * Interface: ENSIP-23 (draft) https://docs.ens.domains/ensip/23 · llms-full.txt l.15085
 */
export const UNIVERSAL_RESOLVER = '0xeEeEEEeE14D718C2B47D9923Deab1335E144EeEe';

/**
 * The ENSv1 registry ("legacy registry"). Source: https://docs.ens.domains/registry/ens ("The ENS Registry is owned by the ENS Root …") · llms-full.txt l.4664;
 * its write ABI (`setSubnodeRecord(bytes32 node, bytes32 label, address owner, address resolver, uint64 ttl)`) l.4694; read ABI (`owner(bytes32)`, `resolver(bytes32)`) ENSIP-1 l.12047–12053.
 * SCAR (ENSv2 readiness audit, 15 Nov 2026): a name migrated to ENSv2 shows owner/resolver 0x0 here while the Universal Resolver resolves it — so this registry is a CROSS-CHECK, never the answer.
 */
export const LEGACY_REGISTRY = '0x00000000000C2E074eC69A0dFb2997BA6C7d2e1e';

/**
 * The ENSv1 Name Wrapper (an ERC-1155 over ENSv1 names) — read ONLY, as a cross-check that a name is not wrapped.
 * Address: https://docs.ens.domains/wrapper/contracts ("Mainnet: wrapper.ens.eth") · llms-full.txt l.416 and l.19549 (`NameWrapper: 0xD4416b…6401`).
 * Reads `ownerOf(uint256 id)` and `getData(uint256 id)` → (owner, fuses, expiry), id = uint256(namehash): https://github.com/ensdomains/ens-contracts/blob/master/contracts/wrapper/README.md
 * ("Getting Data": getData = owner, fuses, expiry; "To check if a name is Wrapped, verify that NameWrapper.ownerOf(node) does not return address(0), Registry.owner is the NameWrapper contract").
 */
export const NAME_WRAPPER = '0xD4416b13d2b3a9aBae7AcD5D6C2BbDBE25686401';

/** Ethereum Mainnet; the only chain this package resolves on (ENS resolution starts on L1: llms-full.txt l.1369). */
export const CHAIN_ID = 1;
/**
 * Public, keyless JSON-RPC endpoints that answered the Universal Resolver eth_call on 5 Dec 2026 (probed read-only). Two, because one answer is not a fact; a door may pass its own.
 * Also answered that day: https://eth.drpc.org (but it rate-limits a handful of calls per minute from one address) and https://rpc.mevblocker.io; https://rpc.flashbots.net refuses eth_call.
 */
export const DEFAULT_RPCS = Object.freeze(['https://ethereum-rpc.publicnode.com', 'https://eth-pokt.nodies.app']);
export const ALTERNATE_RPCS = Object.freeze(['https://eth.drpc.org', 'https://rpc.mevblocker.io']);

/** Canonical signatures. Selectors are derived with keccak at run time; test/abi.test.mjs holds them to the ids the docs print. */
export const SIG = Object.freeze({
  // Universal Resolver (ENSIP-23 · llms-full.txt l.15105–15170)
  resolve: 'resolve(bytes,bytes)',                       // (bytes result, address resolver) · ENSIP-10 interface id 0x9061b923 (l.3641)
  findResolver: 'findResolver(bytes)',                   // (address resolver, bytes32 node, uint256 offset)
  reverse: 'reverse(bytes,uint256)',                     // (string primary, address resolver, address reverseResolver)
  multicall: 'multicall(bytes[])',                       // IMulticallable · interface id 0xac9650d8 (l.3715 "Batch Read/Write")
  // legacy resolver profiles (read encodings are also what goes inside resolve(): l.3658)
  addr: 'addr(bytes32)',                                 // ENSIP-1 · 0x3b3b57de
  addrCoin: 'addr(bytes32,uint256)',                     // ENSIP-9 · 0xf1cb7e06
  text: 'text(bytes32,string)',                          // ENSIP-5 · 0x59d1d43c
  // legacy registry (ENSIP-1 l.12047, write l.4694)
  owner: 'owner(bytes32)',
  resolver: 'resolver(bytes32)',
  setSubnodeRecord: 'setSubnodeRecord(bytes32,bytes32,address,address,uint64)',
  // ENSv1 Public Resolver setters (node-based; l.4049–4052 and the interface table l.3697 "Write Text Record" 0x10f13a8c, "Write Ethereum Address" 0xd5fa2b00)
  setTextV1: 'setText(bytes32,string,string)',
  setAddrV1: 'setAddr(bytes32,address)',
  setAddrCoinV1: 'setAddr(bytes32,uint256,bytes)',
  // ENSv2 Permissioned Resolver setters (DNS-encoded name; l.3640–3650: setText 0xc7279f88 · setAddress 0xb4436dde)
  setTextV2: 'setText(bytes,string,string)',
  setAddressV2: 'setAddress(bytes,uint256,bytes)',
  // ENSv2 Permissioned Registry — subnames are created with register() on the PARENT's subregistry (l.1519, l.10606–10620, l.8206):
  // register(string label, address owner, IRegistry subregistry, address resolver, uint256 roleBitmap, uint64 expiry)
  registerV2: 'register(string,address,address,address,uint256,uint64)',
  // ENSv2 reads (the registry walk; nothing here writes): UR `isENSv2()` l.11468 · `ROOT_REGISTRY()` l.11571 ("All hierarchy traversal starts from this address") ·
  // registry views `getState(uint256)` l.6998 (State = status, expiry, latestOwner, tokenId, resource) · `getSubregistry(string)` l.7001 · `getResolver(string)` l.7004 ·
  // `getOwner(uint256)` l.7008 · EAC `roles(uint256,address)` l.5755–5800. Walk rule l.9504: "The deepest resolver found along the path wins (longest-suffix match)."
  isENSv2: 'isENSv2()',
  rootRegistry: 'ROOT_REGISTRY()',
  getState: 'getState(uint256)',
  getSubregistry: 'getSubregistry(string)',
  getResolver: 'getResolver(string)',
  getOwner: 'getOwner(uint256)',
  roles: 'roles(uint256,address)',
  // Name Wrapper reads (see NAME_WRAPPER above)
  wrapperOwnerOf: 'ownerOf(uint256)',
  wrapperGetData: 'getData(uint256)',
});

/** Error selectors of the Universal Resolver (ENSIP-23 l.15105–15125): a revert with one of these is a fact about the name, not a network failure. */
export const UR_ERRORS = Object.freeze({
  ResolverNotFound: 'ResolverNotFound(bytes)',            // 0x77209fe8 — no resolver for the name: the name is EMPTY
  ResolverNotContract: 'ResolverNotContract(bytes,address)',
  UnsupportedResolverProfile: 'UnsupportedResolverProfile(bytes4)',
  ResolverError: 'ResolverError(bytes)',
  ReverseAddressMismatch: 'ReverseAddressMismatch(string,bytes)',
  HttpError: 'HttpError(uint16,string)',
});
export const urErrorName = (data) => { const s = String(data || '').slice(0, 10).toLowerCase(); for (const [k, sig] of Object.entries(UR_ERRORS)) if (selector(sig) === s) return k; return null; };

/** ETH coin type (ENSIP-9 / SLIP-44), the one `addr(bytes32)` answers for; llms-full.txt l.8518. */
export const COIN_TYPE_ETH = 60n;
/** The DEFAULT EVM address — "fallback for EVM coin types", `setAddress(bytes name, 0x80000000, bytes)` (ENSIP-19): llms-full.txt l.8520; EVM coin types are `0x80000000 | chainId` (ENSIP-11, l.12482). */
export const COIN_TYPE_DEFAULT_EVM = 0x80000000n;

/**
 * Text-record keys for a steward (an agent) — all ENSIP-5 text records (final: https://docs.ens.domains/ensip/5 · l.16476).
 *   agent-context                       ENSIP-26 (DRAFT, l.15572): "the entry point: it describes the agent" — any text; ours says plainly that the agent is a machine
 *   agent-endpoint[<protocol>]          ENSIP-26 (DRAFT): a URL per protocol; `web` = the human-facing URL (the door)
 *   agent-registration[<reg>][<id>]     ENSIP-25 (DRAFT, l.15474): a NON-EMPTY value attests that this name belongs to agent <id> in registry <reg> (ERC-7930 address); value SHOULD be "1".
 *                                       The ERC-8004 identity link stays DRAFT on both sides: this package can WRITE the key when an owner names a registry entry; it does not look one up.
 *   description · url                   ENSIP-5 global keys (l.16497)
 * No key here names the ʻohana (law L21: forks pay themselves — a fork's steward carries the fork's words).
 */
export const KEYS = Object.freeze({
  context: 'agent-context',
  endpoint: (protocol) => { if (!/^[a-z0-9-]{1,16}$/.test(protocol)) throw new RangeError('ens-names: protocol must be a-z0-9-'); return 'agent-endpoint[' + protocol + ']'; },
  registration: (registry7930, agentId) => {
    if (!/^0x[0-9a-fA-F]{2,200}$/.test(registry7930)) throw new RangeError('ens-names: the registry is an ERC-7930 interoperable address (0x-hex)');
    if (!/^[^[\]]{1,80}$/.test(String(agentId))) throw new RangeError('ens-names: an agent id must not contain [ or ]');
    return 'agent-registration[' + registry7930.toLowerCase() + '][' + agentId + ']';
  },
  description: 'description',
  url: 'url',
});
/** The records a door reads for a steward by default (ENSIP-26 draft keys and the ENSIP-5 description). */
export const DEFAULT_KEYS = Object.freeze([KEYS.context, KEYS.endpoint('web'), KEYS.description]);
