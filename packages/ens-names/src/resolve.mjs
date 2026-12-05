// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// Read a steward's name: addr + text records through the Universal Resolver (`resolve(bytes,bytes)` with a `multicall(bytes[])` inside — ENSIP-23,
// https://docs.ens.domains/resolvers/universal#forward-resolution), on TWO RPCs that must AGREE. One answer is not a fact: `disagree` refuses and returns
// no values; a failing RPC is `unavailable`, never a single-source answer. The legacy registry is read beside it as a cross-check only (the scar: a name
// migrated to ENSv2 shows owner/resolver 0x0 there while the Universal Resolver resolves it).
// Offchain names (CCIP-Read, EIP-3668): this client does NOT follow OffchainLookup gateways — such a name comes back `offchain`, honestly, not as empty.
import { namehash, dnsEncode, normalizeAscii } from './names.mjs';
import { encodeCall, decodeTuple, decodeCall, hexToBytes, bytesToHex } from './abi.mjs';
import { UNIVERSAL_RESOLVER, LEGACY_REGISTRY, DEFAULT_RPCS, DEFAULT_KEYS, SIG, urErrorName, CHAIN_ID } from './contracts.mjs';
import { ethCall, RpcError } from './rpc.mjs';
import { toChecksumAddress } from '../../gift-rail/src/address.mjs';

const ZERO_ADDRESS = '0x' + '00'.repeat(20);
const OFFCHAIN_LOOKUP = '0x556f1830';   // EIP-3668 OffchainLookup(address,string[],bytes,bytes4,bytes) — https://eips.ethereum.org/EIPS/eip-3668 (the selector the UR reverts with when a gateway is needed)

/** The calldata of one read: `resolve(dnsEncode(name), multicall([addr(node), text(node,k)…]))`. Pure. */
export function resolveCalldata(name, keys = DEFAULT_KEYS) {
  const n = normalizeAscii(name);
  const node = namehash(n);
  const calls = [encodeCall(SIG.addr, [node]), ...keys.map((k) => encodeCall(SIG.text, [node, k]))];
  return { name: n, node, dns: dnsEncode(n), data: encodeCall(SIG.resolve, [dnsEncode(n), encodeCall(SIG.multicall, [calls])]), calls };
}

/** Decode what `resolve()` returned: → { addr | null, texts: { key: value | null }, resolver }. An item that is not a multiple of 32 bytes is an ABI-encoded error (ENSIP-23 "Smart Multicall"). */
export function decodeResolveResult(hex, keys) {
  const [result, resolver] = decodeTuple(['bytes', 'address'], hex);
  const [items] = decodeTuple(['bytes[]'], result);
  if (items.length !== keys.length + 1) throw new RangeError('ens-names: the resolver answered ' + items.length + ' items for ' + (keys.length + 1) + ' calls');
  const ok = (h) => (h.length - 2) / 2 > 0 && ((h.length - 2) / 2) % 32 === 0;
  let addr = null;
  if (ok(items[0])) { const [a] = decodeTuple(['address'], items[0]); addr = a === ZERO_ADDRESS || a.toLowerCase() === ZERO_ADDRESS ? null : a; }
  const texts = {};
  keys.forEach((k, i) => { const h = items[i + 1]; if (!ok(h)) { texts[k] = null; return; } const [s] = decodeTuple(['string'], h); texts[k] = s === '' ? null : s; });
  return { addr, texts, resolver };
}

/** One RPC's view of a name. Never throws for a fact about the name (empty · offchain); throws RpcError for transport trouble. */
export async function readOnce(transport, url, name, keys = DEFAULT_KEYS) {
  const q = resolveCalldata(name, keys);
  const block = await transport(url, 'eth_blockNumber', []);
  const out = { url, block: Number(BigInt(block)), name: q.name, node: q.node, status: 'resolved', addr: null, texts: Object.fromEntries(keys.map((k) => [k, null])), resolver: null, legacy: { owner: null, resolver: null } };
  try {
    const hex = await ethCall(transport, url, UNIVERSAL_RESOLVER, q.data);
    const r = decodeResolveResult(hex, keys);
    out.addr = r.addr; out.texts = r.texts; out.resolver = r.resolver;
  } catch (e) {
    if (!(e instanceof RpcError) || typeof e.data !== 'string') throw e;
    const kind = urErrorName(e.data);
    if (kind === 'ResolverNotFound') out.status = 'empty';
    else if (e.data.toLowerCase().startsWith(OFFCHAIN_LOOKUP)) out.status = 'offchain';
    else if (kind) out.status = 'resolver-error:' + kind;
    else throw e;
  }
  // the legacy registry, as a cross-check (never the answer)
  const [own] = decodeTuple(['address'], await ethCall(transport, url, LEGACY_REGISTRY, encodeCall(SIG.owner, [q.node])));
  const [res] = decodeTuple(['address'], await ethCall(transport, url, LEGACY_REGISTRY, encodeCall(SIG.resolver, [q.node])));
  out.legacy = { owner: own.toLowerCase() === ZERO_ADDRESS ? null : own, resolver: res.toLowerCase() === ZERO_ADDRESS ? null : res };
  return out;
}

/** What two views must agree on: everything but the URL and the block. */
export const factsOf = (v) => ({ status: v.status, addr: v.addr, texts: v.texts, resolver: v.resolver, legacy: v.legacy });
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/**
 * Resolve a steward's name through two RPCs. → { verdict: 'agree' | 'disagree' | 'unavailable', name, node, chainId, rpcs: [{url, block}], … }
 *   agree       + status ('resolved' | 'empty' | 'offchain' | 'resolver-error:…'), addr, texts, resolver, legacy — the facts both RPCs stated
 *   disagree    + differs: [field…] — NO values (a refusal; the caller must not act)
 *   unavailable + errors: [message…] — an RPC failed; NO values
 * opts: { transport, rpcs = DEFAULT_RPCS (exactly two), keys = DEFAULT_KEYS }
 */
export async function resolveSteward(name, { transport, rpcs = DEFAULT_RPCS, keys = DEFAULT_KEYS } = {}) {
  if (typeof transport !== 'function') throw new TypeError('ens-names: resolveSteward needs a transport (liveTransport() or fixtureTransport(f))');
  if (!Array.isArray(rpcs) || rpcs.length !== 2 || rpcs[0] === rpcs[1]) throw new RangeError('ens-names: exactly two distinct RPCs must agree');
  const n = normalizeAscii(name);
  const settled = await Promise.allSettled(rpcs.map((u) => readOnce(transport, u, n, keys)));
  const errors = settled.filter((s) => s.status === 'rejected').map((s) => String(s.reason && s.reason.message || s.reason).slice(0, 200));
  const base = { name: n, node: namehash(n), chainId: CHAIN_ID, keys: [...keys], rpcs: settled.map((s, i) => ({ url: rpcs[i], block: s.status === 'fulfilled' ? s.value.block : null })) };
  if (errors.length) return { verdict: 'unavailable', ...base, errors };
  const [a, b] = settled.map((s) => factsOf(s.value));
  if (!same(a, b)) {
    const differs = [];
    for (const f of ['status', 'addr', 'resolver']) if (!same(a[f], b[f])) differs.push(f);
    for (const k of keys) if (!same(a.texts[k], b.texts[k])) differs.push('text:' + k);
    for (const f of ['owner', 'resolver']) if (!same(a.legacy[f], b.legacy[f])) differs.push('legacy.' + f);
    return { verdict: 'disagree', ...base, differs, refused: 'the two RPCs do not agree on ' + differs.join(', ') + ' — no value is returned; try again later or name other RPCs' };
  }
  return { verdict: 'agree', ...base, ...a };
}

/** A plain-text report of a resolution, for a terminal (never more than the proof). */
export function describeResolution(r) {
  const L = [];
  L.push(r.name + '  (node ' + r.node + ', chain ' + r.chainId + ')');
  for (const x of r.rpcs) L.push('  rpc ' + x.url + (x.block === null ? '  — no answer' : '  block ' + x.block));
  if (r.verdict === 'unavailable') { L.push('  verdict: UNAVAILABLE — ' + r.errors.join(' · ')); L.push('  no value is returned: one RPC alone is not a fact.'); return L.join('\n'); }
  if (r.verdict === 'disagree') { L.push('  verdict: DISAGREE (refused) — ' + r.refused); return L.join('\n'); }
  L.push('  verdict: AGREE · status ' + r.status);
  if (r.status === 'empty') L.push('  the Universal Resolver finds no resolver for this name (ResolverNotFound): the name holds nothing.');
  if (r.status === 'offchain') L.push('  the name needs an offchain gateway (CCIP-Read); this client does not follow gateways, so its records are unknown here, not empty.');
  L.push('  addr: ' + (r.addr || '(none)') + '   resolver (via Universal Resolver): ' + (r.resolver && r.resolver.toLowerCase() !== ZERO_ADDRESS ? r.resolver : '(none)'));
  for (const [k, v] of Object.entries(r.texts)) L.push('  text ' + k + ': ' + (v === null ? '(none)' : JSON.stringify(v).slice(0, 200)));
  L.push('  legacy registry owner: ' + (r.legacy.owner || '0x0') + ' · resolver: ' + (r.legacy.resolver || '0x0') + (r.legacy.resolver === null && r.status === 'resolved' ? '   ← migrated to ENSv2: the legacy registry is blind here, the Universal Resolver is not' : ''));
  return L.join('\n');
}

/** For tests and tools: an independent decode of the calldata we send (what the RPC receives). */
export function describeCalldata(data) {
  const [dns, inner] = decodeCall(SIG.resolve, data);
  const [calls] = decodeCall(SIG.multicall, inner);
  return { dnsName: dns, calls: calls.map((c) => ({ selector: c.slice(0, 10), bytes: (c.length - 2) / 2 })) };
}

export { toChecksumAddress, hexToBytes, bytesToHex };
