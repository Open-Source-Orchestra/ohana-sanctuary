// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// UNSIGNED calldata for the owner's wallet: create `<agent>.<owner>.eth` and set its records. This module signs nothing, sends nothing, holds no key —
// it builds `{ to, data, value: 0x0, chainId }` objects and a dry run that says what the wallet will show. The OWNER signs, in their wallet (laws L1, L2, L19).
// Two write paths, because the chain is in a mixed ENSv1/ENSv2 world (https://docs.ens.domains/web/ensv2-readiness · cache l.1510–1535):
//   v1  unmigrated names: `setSubnodeRecord` on the ENS registry, then `setText(bytes32,…)` / `setAddr(bytes32,…)` on the name's configured resolver (node-based setters)
//   v2  migrated names: `register()` on the parent's SUBREGISTRY, then `setText(bytes,…)` / `setAddress(bytes,…)` on the owner's Permissioned Resolver (DNS-encoded-name setters)
//   v2-records  no token at all: the records of `<agent>.<owner>` written on the OWNER's own Permissioned Resolver, batched in one `multicall` — the Universal Resolver
//               reaches them by wildcard ("Subnames as Resolver Records", https://docs.ens.domains/ensv2/subnames · cache l.9840–9846); the resolver's role holders control them
// The docs say: never hard-code a resolver or a registry — look them up at WRITE time and do not cache (l.1535). So every `resolver` / `subregistry` here is an ARGUMENT the caller
// resolved moments before signing; this module refuses to invent one.
import { namehash, labelhash, dnsEncode, dnsDecode, splitStewardName } from './names.mjs';
import { encodeCall, decodeCall } from './abi.mjs';
import { LEGACY_REGISTRY, SIG, KEYS, COIN_TYPE_ETH, COIN_TYPE_DEFAULT_EVM, CHAIN_ID } from './contracts.mjs';
import { isAddress, toChecksumAddress, addressToBytes } from '../../gift-rail/src/address.mjs';
import { bytesToHex } from '../../gift-rail/src/bytes.mjs';

const ZERO = '0x' + '00'.repeat(20);
const addr = (v, what) => { if (!isAddress(v, { requireChecksum: true })) throw new RangeError('ens-names: ' + what + ' must be an EIP-55 checksummed address (all-lower-case carries no checksum)'); return toChecksumAddress(v); };
const tx = (to, data, describe) => ({ chainId: CHAIN_ID, to, data, value: '0x0', describe });

// ── v1 (ENS registry + a node-based resolver) ──
/** `setSubnodeRecord(node(owner), labelhash(agent), owner, resolver, ttl)` on the ENS registry: creates `<agent>.<owner>` owned by `agentOwner`, pointing at `resolver`. */
export function setSubnodeRecordV1({ name, agentOwner, resolver, ttl = 0n }) {
  const { agent, owner } = splitStewardName(name);
  const data = encodeCall(SIG.setSubnodeRecord, [namehash(owner), labelhash(agent), addr(agentOwner, 'agentOwner'), addr(resolver, 'resolver'), BigInt(ttl)]);
  return tx(LEGACY_REGISTRY, data, 'ENS registry · setSubnodeRecord: create ' + agent + '.' + owner + ' (parent node of ' + owner + ', label "' + agent + '"), owner ' + toChecksumAddress(agentOwner) + ', resolver ' + toChecksumAddress(resolver) + ', ttl ' + String(ttl));
}
/** `setText(node, key, value)` on the name's configured (v1) resolver. */
export function setTextV1({ name, key, value, resolver }) {
  const n = splitStewardName(name).name;
  return tx(addr(resolver, 'resolver'), encodeCall(SIG.setTextV1, [namehash(n), key, value]), 'resolver (ENSv1, node-based) · setText on ' + n + ': ' + key + ' = ' + JSON.stringify(value));
}
/** `setAddr(node, address)` — the ETH address of the steward. */
export function setAddrV1({ name, address, resolver }) {
  const n = splitStewardName(name).name;
  return tx(addr(resolver, 'resolver'), encodeCall(SIG.setAddrV1, [namehash(n), addr(address, 'address')]), 'resolver (ENSv1, node-based) · setAddr on ' + n + ' = ' + toChecksumAddress(address));
}

// ── v2 (the parent's subregistry + the owner's Permissioned Resolver) ──
/**
 * `register(label, owner, subregistry, resolver, roleBitmap, expiry)` on the PARENT name's subregistry (cache l.10606–10620; l.8206).
 * `subregistry` = the parent's own registry contract, found at write time (`ETHRegistry.getSubregistry(label)`, readiness audit P3) — an argument, never a constant.
 * `roleBitmap` is the owner's initial roles: the docs give no numeric value on disk, so it is REQUIRED from the caller and shown in the dry run (verify against contracts-v2 before signing).
 */
export function registerV2({ name, agentOwner, subregistry, resolver, roleBitmap, expiry, childRegistry = ZERO }) {
  const { agent, owner } = splitStewardName(name);
  if (typeof roleBitmap !== 'bigint') throw new RangeError('ens-names: registerV2 needs roleBitmap as a BigInt you verified against the ENSv2 contracts (not guessed here)');
  if (typeof expiry !== 'bigint' || expiry <= 0n) throw new RangeError('ens-names: registerV2 needs expiry as an absolute Unix timestamp (BigInt)');
  const data = encodeCall(SIG.registerV2, [agent, addr(agentOwner, 'agentOwner'), childRegistry === ZERO ? ZERO : addr(childRegistry, 'childRegistry'), addr(resolver, 'resolver'), roleBitmap, expiry]);
  return tx(addr(subregistry, 'subregistry'), data, 'subregistry of ' + owner + ' (ENSv2) · register "' + agent + '", owner ' + toChecksumAddress(agentOwner) + ', resolver ' + toChecksumAddress(resolver) + ', roles 0x' + roleBitmap.toString(16) + ', expiry ' + String(expiry) + ' (absolute Unix time)');
}
/** `setText(dnsName, key, value)` on the owner's Permissioned Resolver (DNS-encoded name; selector 0xc7279f88, cache l.3650). */
export function setTextV2({ name, key, value, resolver }) {
  const n = splitStewardName(name).name;
  return tx(addr(resolver, 'resolver'), encodeCall(SIG.setTextV2, [dnsEncode(n), key, value]), 'Permissioned Resolver (ENSv2, DNS-encoded name) · setText on ' + n + ': ' + key + ' = ' + JSON.stringify(value));
}
/** `setAddress(dnsName, coinType, addressBytes)` — coin type 60 = ETH (cache l.8517). */
export function setAddressV2({ name, address, resolver, coinType = COIN_TYPE_ETH }) {
  const n = splitStewardName(name).name;
  return tx(addr(resolver, 'resolver'), encodeCall(SIG.setAddressV2, [dnsEncode(n), BigInt(coinType), bytesToHex(addressToBytes(addr(address, 'address')))]), 'Permissioned Resolver (ENSv2, DNS-encoded name) · setAddress on ' + n + ' coinType ' + String(coinType) + ' = ' + toChecksumAddress(address));
}

/**
 * The whole plan for one steward: create the name (optional: `create: false` when it exists) and set its records.
 *   { name, version: 'v1' | 'v2', agentOwner, agentAddress, resolver, records: { 'agent-context': …, … }, subregistry?, roleBitmap?, expiry?, create = true, machineLine? }
 * `records` default: agent-context (says it is a machine), agent-endpoint[web] when `web` is given, description when given. Nothing names the ʻohana (L21).
 */
export function planSteward(opts) {
  const { name, version = 'v1', agentOwner, agentAddress, resolver, create = true } = opts;
  if (version !== 'v1' && version !== 'v2') throw new RangeError('ens-names: version is v1 or v2');
  const { agent, owner, name: n } = splitStewardName(name);
  const records = stewardRecords(opts, agent, owner);
  const steps = [];
  if (create) steps.push(version === 'v1' ? setSubnodeRecordV1({ name: n, agentOwner, resolver }) : registerV2({ name: n, agentOwner, subregistry: opts.subregistry, resolver, roleBitmap: opts.roleBitmap, expiry: opts.expiry }));
  if (agentAddress) steps.push(version === 'v1' ? setAddrV1({ name: n, address: agentAddress, resolver }) : setAddressV2({ name: n, address: agentAddress, resolver }));
  for (const [k, v] of Object.entries(records)) steps.push(version === 'v1' ? setTextV1({ name: n, key: k, value: v, resolver }) : setTextV2({ name: n, key: k, value: v, resolver }));
  return { name: n, agent, owner, version, chainId: CHAIN_ID, signer: 'the owner of ' + owner + ' (their wallet; this kit holds no key)', steps };
}

/** The records of a steward: the caller's, plus the default `agent-context` (it says it is a machine) and `agent-endpoint[web]` when `web` is given; each a clean string. */
function stewardRecords(opts, agent, owner) {
  const records = { ...(opts.records || {}) };
  if (!records[KEYS.context]) records[KEYS.context] = defaultContext({ agent, owner, web: opts.web });
  if (opts.web && !records[KEYS.endpoint('web')]) records[KEYS.endpoint('web')] = opts.web;
  for (const [k, v] of Object.entries(records)) { if (typeof v !== 'string' || !v) throw new RangeError('ens-names: record ' + k + ' must be a non-empty string'); if (/[\u0000-\u0008\u000b-\u001f\u007f\u2028\u2029‪-‮⁦-⁩]/.test(v)) throw new RangeError('ens-names: record ' + k + ' holds a control or bidi character'); }
  return records;
}

// ── v2-records (no token): the owner's own Permissioned Resolver answers for `<agent>.<owner>` by wildcard ──
// "If you manage every subname, you can keep their records in one Permissioned Resolver … The Universal Resolver finds the parent's resolver and passes it the full name
// through wildcard resolution. No subregistry or subname token is required. These are onchain records, even though there is no token for each subname. The resolver's
// role holders control the records." — https://docs.ens.domains/ensv2/subnames ("Subnames as Resolver Records") · cache l.9840–9846. The walk that finds that resolver:
// "The deepest resolver found along the path wins (longest-suffix match)" (l.9504) — so the owner name must have NO subregistry holding `<agent>` with a resolver of its own;
// tools/simulate-write.mjs checks that live (Universal Resolver `findResolver`) before anyone signs. Batched with the resolver's `multicall(bytes[])` (PermissionedResolver:
// "record linking, multicall, access control", l.3654; IMulticallable 0xac9650d8, l.3715) — ONE transaction, value 0.
/** `multicall([...])` on ONE resolver: every step must target that resolver. */
export function multicallV2({ resolver, steps }) {
  const r = addr(resolver, 'resolver');
  if (!Array.isArray(steps) || steps.length === 0) throw new RangeError('ens-names: a multicall needs at least one step');
  for (const st of steps) if (st.to !== r) throw new RangeError('ens-names: a multicall batches calls on ONE resolver; a step targets ' + st.to);
  return tx(r, encodeCall(SIG.multicall, [steps.map((st) => st.data)]), 'Permissioned Resolver (ENSv2) · multicall of ' + steps.length + ' record write(s): ' + steps.map((st) => st.describe.replace(/^Permissioned Resolver \(ENSv2, DNS-encoded name\) · /, '')).join(' · '));
}
/**
 * The no-token plan: `{ name, resolver, agentAddress?, defaultEvm?, records?, web? }` → one `multicall` step (the inner calls are kept in `inner` for the dry run).
 * `resolver` = the resolver the Universal Resolver finds for the owner name at write time (an argument, never a constant). `defaultEvm: true` also writes the address as the
 * default EVM address (coin type 0x80000000, ENSIP-19, cache l.8520), which wallets use on EVM chains that have no address of their own.
 */
export function planRecordsV2(opts) {
  const { name, resolver, agentAddress, defaultEvm = false } = opts;
  const { agent, owner, name: n } = splitStewardName(name);
  const records = stewardRecords(opts, agent, owner);
  const inner = [];
  if (agentAddress) { inner.push(setAddressV2({ name: n, address: agentAddress, resolver })); if (defaultEvm) inner.push(setAddressV2({ name: n, address: agentAddress, resolver, coinType: COIN_TYPE_DEFAULT_EVM })); }
  for (const [k, v] of Object.entries(records)) inner.push(setTextV2({ name: n, key: k, value: v, resolver }));
  return { name: n, agent, owner, version: 'v2-records', chainId: CHAIN_ID, signer: 'a wallet holding the record roles on the resolver of ' + owner + ' (the owner; this kit holds no key)', inner, steps: [multicallV2({ resolver, steps: inner })] };
}

/** The default `agent-context` (ENSIP-26 draft): short, honest, no claims. */
export function defaultContext({ agent, owner, web }) {
  return agent + ' is an AI agent — a machine, and it says so — the steward of ' + owner + (web ? ' at ' + web : '') + '. Gifts go to the artist, wallet to wallet; this name holds no funds.';
}

/** What the wallet will show, as text. Every step is one unsigned transaction; `value` is always 0. */
export function dryRunText(plan) {
  const L = ['DRY RUN — ' + plan.steps.length + ' unsigned transaction(s) for ' + plan.name + ' (chain ' + plan.chainId + ', path ' + plan.version + '). Nothing is sent by this tool.', 'Signer: ' + plan.signer, 'Read the resolver' + (plan.version === 'v2' ? ' and the subregistry' : '') + ' again right before signing — the docs say never cache them.', ''];
  plan.steps.forEach((s, i) => {
    L.push((i + 1) + '. ' + s.describe);
    L.push('   to:    ' + s.to);
    L.push('   value: ' + s.value + '  (0 ETH)');
    L.push('   data:  ' + s.data.slice(0, 10) + '… (' + ((s.data.length - 2) / 2) + ' bytes)');
    L.push('   wallet check: ' + walletView(s));
  });
  L.push('');
  L.push(plan.version === 'v2' ? 'ENSv2 path: role bitmap and expiry are yours to verify against the contracts; the kit encodes, it does not decide.'
    : plan.version === 'v2-records' ? 'ENSv2 records-only path: no subname token and no owner of its own — the records live on ' + plan.owner + "'s resolver and its role holders control them (docs: Subnames as Resolver Records)."
    : 'ENSv1 path: valid only while the parent name is unmigrated; a migrated parent needs the v2 path (the Universal Resolver still reads both).');
  return L.join('\n');
}

/** Decode a step's calldata independently of the encoder and say it in words — the line a human compares with the wallet's own decoding. */
export function walletView(step) {
  const d = step.data;
  const tryDecode = (sig) => { try { return decodeCall(sig, d); } catch { return null; } };
  let a;
  if ((a = tryDecode(SIG.setSubnodeRecord))) return 'setSubnodeRecord(node ' + a[0].slice(0, 10) + '…, label ' + a[1].slice(0, 10) + '…, owner ' + a[2] + ', resolver ' + a[3] + ', ttl ' + a[4] + ')';
  if ((a = tryDecode(SIG.setTextV1))) return 'setText(node ' + a[0].slice(0, 10) + '…, ' + JSON.stringify(a[1]) + ', ' + JSON.stringify(a[2]) + ')';
  if ((a = tryDecode(SIG.setAddrV1))) return 'setAddr(node ' + a[0].slice(0, 10) + '…, ' + a[1] + ')';
  if ((a = tryDecode(SIG.setTextV2))) return 'setText(name ' + dnsDecode(a[0]) + ', ' + JSON.stringify(a[1]) + ', ' + JSON.stringify(a[2]) + ')';
  if ((a = tryDecode(SIG.setAddressV2))) return 'setAddress(name ' + dnsDecode(a[0]) + ', coinType ' + a[1] + ', ' + a[2] + ')';
  if ((a = tryDecode(SIG.multicall))) return 'multicall of ' + a[0].length + ': ' + a[0].map((inner, i) => '[' + (i + 1) + '] ' + walletView({ data: inner })).join(' ; ');
  if ((a = tryDecode(SIG.registerV2))) return 'register(label ' + JSON.stringify(a[0]) + ', owner ' + a[1] + ', subregistry ' + a[2] + ', resolver ' + a[3] + ', roles 0x' + a[4].toString(16) + ', expiry ' + a[5] + ')';
  return 'unknown calldata — do not sign';
}
