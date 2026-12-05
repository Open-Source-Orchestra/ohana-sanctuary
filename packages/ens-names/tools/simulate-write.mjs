#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// simulate-write — what an owner checks BEFORE signing a steward name's records. Keyless and read-only: it holds no key, signs nothing, sends nothing (laws L2, L19).
//  1. reads the name's whole state on TWO public RPCs at ONE pinned block (every fact must agree): ENSv2 registry walk from the Universal Resolver's ROOT_REGISTRY,
//     the Universal Resolver's own `findResolver`, the legacy ENSv1 registry and the Name Wrapper (cross-checks), current records, the signer's roles and balance;
//  2. builds the no-token write (src/register.mjs planRecordsV2: ONE `multicall` on the resolver the walk finds — "Subnames as Resolver Records");
//  3. simulates it from the owner's address: `eth_call` (must not revert) · the same call from a CONTROL address (must revert: the permission is real) ·
//     `eth_estimateGas` · `eth_simulateV1` (the write, then Universal Resolver reads of the new name, in one virtual block — nothing is committed);
//  4. prices it at the live fee level (low / mid / high from eth_feeHistory) against the signer's balance; USD only when --eth-usd is given (read it yourself, say where).
// Usage (OHANA_LIVE=1 is required: this touches the network):
//   OHANA_LIVE=1 node tools/simulate-write.mjs <agent>.<owner> --from 0x<owner wallet> --agent-addr 0x… [--default-evm] [--web URL] [--text key=value]…
//        [--control-from 0x…] [--rpc URL --rpc URL] [--eth-usd N --eth-usd-source TEXT] [--out FILE.json] [--calldata-out FILE.txt]
// Names and addresses come from the command line only; nothing of the ʻohana is written in this file (L21: forks pay themselves).
// Exit: 0 every check passed · 1 a check failed or the RPCs disagree (the JSON says which) · 2 usage.
import { writeFileSync } from 'node:fs';
import { liveTransport, SIMULATION_READ_METHODS } from '../src/rpc.mjs';
import { UNIVERSAL_RESOLVER, LEGACY_REGISTRY, NAME_WRAPPER, DEFAULT_RPCS, SIG, KEYS, COIN_TYPE_ETH, COIN_TYPE_DEFAULT_EVM, urErrorName } from '../src/contracts.mjs';
import { namehash, labelhash, dnsEncode, splitStewardName } from '../src/names.mjs';
import { encodeCall, decodeTuple, decodeCall, selector } from '../src/abi.mjs';
import { planRecordsV2, walletView } from '../src/register.mjs';
import { toChecksumAddress, isAddress } from '../../gift-rail/src/address.mjs';

const ZERO = '0x' + '00'.repeat(20);
// PermissionedRegistry status enum (AVAILABLE, RESERVED, REGISTERED): https://docs.ens.domains/ensv2/permissioned-registry · llms-full.txt l.3536–3545.
const STATUS = ['AVAILABLE', 'RESERVED', 'REGISTERED'];
// The revert a wallet without the needed roles gets (EnhancedAccessControl): llms-full.txt l.8784, l.10369, l.10414 (name); the argument list as the ENSv2 contracts declare it.
const EAC_UNAUTHORIZED = 'EACUnauthorizedAccountRoles(uint256,uint256,address)';

function usage(msg) { process.stderr.write('simulate-write: ' + msg + '\n'); process.exit(2); }
function parse(argv) {
  const f = { _: [], text: [], rpc: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) { f._.push(a); continue; }
    const name = a.slice(2);
    if (name === 'default-evm') { f[name] = true; continue; }
    const v = argv[++i]; if (v === undefined) usage('--' + name + ' needs a value');
    if (/(?:^|-)(?:key|keys|seed|mnemonic|secret|password|passphrase|token)(?:-|$)/i.test(name) || /^(?:0x)?[0-9a-fA-F]{64}$/.test(v)) usage('refused: this tool never takes a key (law L2)');
    if (name === 'text' || name === 'rpc') f[name].push(v); else f[name] = v;
  }
  return f;
}
const cs = (v, what) => { if (!isAddress(v)) usage(what + ' must be an address'); return toChecksumAddress(v); };

const f = parse(process.argv.slice(2));
if (process.env.OHANA_LIVE !== '1') usage('OHANA_LIVE=1 is required (this reads two public RPCs; it never sends)');
if (f._.length !== 1) usage('one name: <agent>.<owner>');
const { agent, owner, name } = splitStewardName(f._[0]);
const FROM = cs(f.from || usage('--from 0x<owner wallet> is required'), '--from');
const AGENT_ADDR = cs(f['agent-addr'] || usage('--agent-addr 0x… is required'), '--agent-addr');
const CONTROL = cs(f['control-from'] || AGENT_ADDR, '--control-from');
if (CONTROL === FROM) usage('--control-from must differ from --from');
const RPCS = f.rpc.length ? f.rpc : [...DEFAULT_RPCS];
if (RPCS.length !== 2) usage('exactly two RPCs (two answers that must agree)');
const records = {};
for (const t of f.text) { const i = t.indexOf('='); if (i <= 0) usage('--text takes key=value'); records[t.slice(0, i)] = t.slice(i + 1); }
const T = liveTransport({ allow: SIMULATION_READ_METHODS, timeoutMs: 30000 });   // estimateGas / simulateV1 can take longer than a plain read on a public RPC
const say = (s) => process.stdout.write(s + '\n');

const report = { spec: 'ohana-ens-simulate-write/0.1', machine: 'written by a machine (the ens-names tool of ʻOhana Sanctuary); nothing signed, nothing sent', at: new Date().toISOString(), name, agent, owner, from: FROM, control: CONTROL, rpcs: RPCS, checks: [], disagreements: [] };
const check = (id, ok, detail) => { report.checks.push({ id, ok: !!ok, detail }); say((ok ? '  ok   ' : '  FAIL ') + id + (detail !== undefined ? ' — ' + (typeof detail === 'string' ? detail : JSON.stringify(detail)) : '')); return ok; };

/** The same request on both RPCs, in parallel (each RPC paced by the transport). */
async function pair(method, params) {
  const once = async (url) => { try { return { ok: true, result: await T(url, method, params) }; } catch (e) { return { ok: false, error: { message: String(e.message).slice(0, 240), code: e.code, data: e.data } }; } };
  return Promise.all(RPCS.map(async (url) => {
    const r = await once(url);
    if (r.ok || r.error.code !== undefined) return r;                       // an answer (a revert is an answer too)
    const again = await once(url); again.retriedAfter = r.error.message;    // the transport failed (timeout, HTTP error): ONE retry, recorded
    report.retries = (report.retries || 0) + 1; return again;
  }));
}
let TAG = 'latest';
/** A FACT: eth_call at the pinned block on both RPCs; the two answers must be byte-equal (a revert is an answer too, compared by its data). */
async function fact(what, to, data, from) {
  const r = await pair('eth_call', [{ to, data, ...(from ? { from } : {}) }, TAG]);
  const norm = (x) => (x.ok ? 'ok:' + x.result : 'revert:' + (x.error.data || x.error.message));
  const agree = r.every((x) => x.ok || x.error.data) && norm(r[0]) === norm(r[1]);
  if (!agree) report.disagreements.push({ what, a: r[0], b: r[1] });
  return { what, agree, ok: r[0].ok && r[1].ok, result: r[0].ok ? r[0].result : null, revert: r[0].ok ? null : (r[0].error.data || r[0].error.message), raw: r };
}
const dec = (types, r) => (r.ok ? decodeTuple(types, r.result) : null);
const asAddr = (r) => { const d = dec(['address'], r); return d ? toChecksumAddress(d[0]) : null; };

// ── 0. the chain and the pinned block ──
say('simulate-write · ' + name + ' · from ' + FROM + ' · RPCs ' + RPCS.join(' + ') + ' · ' + report.at);
const chain = await pair('eth_chainId', []);
check('both RPCs are Ethereum mainnet (chainId 0x1)', chain.every((c) => c.ok && c.result === '0x1'), chain.map((c) => (c.ok ? c.result : c.error.message)));
const heads = await pair('eth_blockNumber', []);
if (!heads.every((h) => h.ok)) { check('both RPCs answer eth_blockNumber', false, heads); writeOut(); process.exit(1); }
const BLOCK = heads.map((h) => BigInt(h.result)).reduce((a, b) => (a < b ? a : b));
TAG = '0x' + BLOCK.toString(16);
report.block = { pinned: Number(BLOCK), heads: heads.map((h) => Number(BigInt(h.result))) };
say('  pinned block ' + BLOCK + ' (heads ' + report.block.heads.join(' / ') + ')');

// ── 1. ENSv2: the Universal Resolver and the registry walk ──
const isV2 = await fact('UR.isENSv2()', UNIVERSAL_RESOLVER, encodeCall(SIG.isENSv2, []));
const root = await fact('UR.ROOT_REGISTRY()', UNIVERSAL_RESOLVER, encodeCall(SIG.rootRegistry, []));
report.ensv2 = { isENSv2: dec(['bool'], isV2)?.[0] ?? null, rootRegistry: asAddr(root), walk: [] };
check('the Universal Resolver is ENSv2 (isENSv2 = true), both RPCs', report.ensv2.isENSv2 === true && isV2.agree, report.ensv2.rootRegistry);
const labels = name.split('.').reverse();          // tld first
let registry = report.ensv2.rootRegistry; let deepestResolver = null; let deepestAt = null; let walked = '';
for (const label of labels) {
  walked = walked ? label + '.' + walked : label;
  if (!registry || registry === ZERO) { report.ensv2.walk.push({ name: walked, registry: null, note: 'no registry at this level: the walk stopped above' }); continue; }
  const lh = BigInt(labelhash(label));
  const st = await fact('getState(' + label + ') @' + registry, registry, encodeCall(SIG.getState, [lh]));
  const own = await fact('getOwner(' + label + ') @' + registry, registry, encodeCall(SIG.getOwner, [lh]));
  const res = await fact('getResolver(' + label + ') @' + registry, registry, encodeCall(SIG.getResolver, [label]));
  const sub = await fact('getSubregistry(' + label + ') @' + registry, registry, encodeCall(SIG.getSubregistry, [label]));
  const s = dec(['uint8', 'uint64', 'address', 'uint256', 'uint256'], st);
  const lvl = { name: walked, registry, status: s ? STATUS[Number(s[0])] ?? String(s[0]) : { revert: st.revert }, expiry: s ? String(s[1]) : null, expiryIso: s && s[1] ? (s[1] < 8640000000000n ? new Date(Number(s[1]) * 1000).toISOString() : 'none (max uint64)') : null,
    owner: asAddr(own), resolver: asAddr(res), subregistry: asAddr(sub), agree: [st, own, res, sub].every((x) => x.agree) };
  report.ensv2.walk.push(lvl);
  if (lvl.resolver && lvl.resolver !== ZERO) { deepestResolver = lvl.resolver; deepestAt = walked; }
  registry = lvl.subregistry;
}
for (const l of report.ensv2.walk) say('  v2 ' + l.name.padEnd(40) + ' ' + (typeof l.status === 'string' ? l.status : JSON.stringify(l.status ?? l.note)).padEnd(11) + ' owner ' + l.owner + ' · resolver ' + l.resolver + ' · subregistry ' + l.subregistry + (l.expiryIso ? ' · expiry ' + l.expiryIso : ''));
check('registry walk: every level read the same on both RPCs', report.ensv2.walk.every((l) => l.agree !== false));
const target = report.ensv2.walk[report.ensv2.walk.length - 1];
const parentLvl = report.ensv2.walk[report.ensv2.walk.length - 2];
check('the owner name ' + owner + ' is REGISTERED in ENSv2, token owner = --from', parentLvl && parentLvl.status === 'REGISTERED' && parentLvl.owner === FROM, parentLvl && { status: parentLvl.status, owner: parentLvl.owner });
check('the agent label "' + agent + '" holds no ENSv2 token today (no subregistry under the owner, or AVAILABLE there)', !target.registry || target.status === 'AVAILABLE', target.status ?? target.note);
check('the deepest resolver on the path is the owner name\'s own (the records-only write lands where the Universal Resolver looks)', deepestAt === owner, { deepestAt, deepestResolver });
// the Universal Resolver's own answer for the same question (ENSIP-23 findResolver)
const fr = await fact('UR.findResolver(' + name + ')', UNIVERSAL_RESOLVER, encodeCall(SIG.findResolver, [dnsEncode(name)]));
const frd = dec(['address', 'bytes32', 'uint256'], fr);
report.ensv2.findResolver = frd ? { resolver: toChecksumAddress(frd[0]), node: frd[1], offset: Number(frd[2]) } : { revert: fr.revert };
check('UR.findResolver(' + name + ') = that resolver, both RPCs', frd && toChecksumAddress(frd[0]) === deepestResolver && fr.agree, report.ensv2.findResolver);
const RESOLVER = deepestResolver;

// ── 2. cross-checks: the legacy ENSv1 registry and the Name Wrapper ──
report.legacy = {}; report.wrapper = {};
for (const n of [owner.split('.').slice(-2).join('.'), owner, name]) {
  const node = namehash(n);
  const o = await fact('v1 owner(' + n + ')', LEGACY_REGISTRY, encodeCall(SIG.owner, [node]));
  const r = await fact('v1 resolver(' + n + ')', LEGACY_REGISTRY, encodeCall(SIG.resolver, [node]));
  report.legacy[n] = { owner: asAddr(o), resolver: asAddr(r), agree: o.agree && r.agree };
  const wo = await fact('NameWrapper.ownerOf(' + n + ')', NAME_WRAPPER, encodeCall(SIG.wrapperOwnerOf, [BigInt(node)]));
  const wd = await fact('NameWrapper.getData(' + n + ')', NAME_WRAPPER, encodeCall(SIG.wrapperGetData, [BigInt(node)]));
  const d = dec(['address', 'uint32', 'uint64'], wd);
  report.wrapper[n] = { ownerOf: asAddr(wo), getData: d ? { owner: toChecksumAddress(d[0]), fuses: Number(d[1]), expiry: Number(d[2]) } : { revert: wd.revert }, wrapped: asAddr(wo) !== null && asAddr(wo) !== ZERO, agree: wo.agree && wd.agree };
  say('  v1 ' + n.padEnd(40) + ' registry owner ' + report.legacy[n].owner + ' · resolver ' + report.legacy[n].resolver + ' · NameWrapper ownerOf ' + report.wrapper[n].ownerOf + ' · getData ' + JSON.stringify(report.wrapper[n].getData));
}
check('ENSv1 registry + Name Wrapper: none of these names is held there (owner 0x0, not wrapped) — the live owner path is ENSv2', Object.values(report.legacy).every((x) => x.owner === ZERO && x.agree) && Object.values(report.wrapper).every((x) => !x.wrapped && x.agree));

// ── 3. the signer: roles on that resolver, balance ──
const rl = await fact('roles(0, from) @resolver', RESOLVER, encodeCall(SIG.roles, [0n, FROM]));
report.signer = { address: FROM, rootRolesOnResolver: rl.ok ? '0x' + BigInt(rl.result).toString(16) : { revert: rl.revert } };
const bal = await pair('eth_getBalance', [FROM, TAG]);
report.signer.balanceWei = bal.map((b) => (b.ok ? BigInt(b.result).toString() : null));
check('signer balance read on both RPCs (same block, same answer)', bal.every((b) => b.ok) && bal[0].result === bal[1].result, (Number(BigInt(bal[0].result || 0)) / 1e18).toFixed(6) + ' ETH');

// ── 4. records today (Universal Resolver reads) ──
const readKeys = [KEYS.context, KEYS.endpoint('web'), KEYS.description, KEYS.url, ...Object.keys(records).filter((k) => ![KEYS.context, KEYS.endpoint('web'), KEYS.description, KEYS.url].includes(k))];
async function readRecords(n, viaSimulate = null) {
  const node = namehash(n);
  const q = [['addr(60)', encodeCall(SIG.addrCoin, [node, COIN_TYPE_ETH]), 'bytes'], ['addr(default EVM)', encodeCall(SIG.addrCoin, [node, COIN_TYPE_DEFAULT_EVM]), 'bytes'], ...readKeys.map((k) => ['text ' + k, encodeCall(SIG.text, [node, k]), 'string'])];
  return q.map(([label, inner, type]) => ({ label, call: encodeCall(SIG.resolve, [dnsEncode(n), inner]), type }));
}
const decodeUR = (hex, type) => {
  const [result, via] = decodeTuple(['bytes', 'address'], hex);
  const [v] = decodeTuple([type], result);
  return { value: type === 'bytes' ? (v === '0x' ? null : toChecksumAddress(v)) : (v === '' ? null : v), via: toChecksumAddress(via) };
};
report.recordsToday = {};
for (const n of [owner, name]) {
  report.recordsToday[n] = {};
  for (const q of await readRecords(n)) {
    const r = await fact('UR.resolve(' + n + ', ' + q.label + ')', UNIVERSAL_RESOLVER, q.call);
    report.recordsToday[n][q.label] = r.ok ? { ...decodeUR(r.result, q.type), agree: r.agree } : { error: urErrorName(r.revert) || String(r.revert).slice(0, 80), agree: r.agree };
  }
  say('  today ' + n + ': ' + JSON.stringify(Object.fromEntries(Object.entries(report.recordsToday[n]).map(([k, v]) => [k, v.value ?? v.error ?? null]))));
}

// ── 5. the write: ONE multicall on that resolver ──
const plan = planRecordsV2({ name, resolver: RESOLVER, agentAddress: AGENT_ADDR, defaultEvm: !!f['default-evm'], web: f.web, records });
const TX = plan.steps[0];
report.plan = { to: TX.to, value: TX.value, chainId: TX.chainId, data: TX.data, bytes: (TX.data.length - 2) / 2, selector: TX.data.slice(0, 10), walletView: walletView(TX), inner: plan.inner.map((s) => ({ describe: s.describe, data: s.data })) };
say('  write: to ' + TX.to + ' · value 0 · data ' + TX.data.slice(0, 10) + '… (' + report.plan.bytes + ' bytes) · ' + plan.inner.length + ' inner call(s)');
if (f['calldata-out']) writeFileSync(f['calldata-out'], TX.data + '\n');

// ── 6. simulate ──
const callOwner = await fact('eth_call multicall from the owner', TX.to, TX.data, FROM);
report.sim = { ethCallFromOwner: { ok: callOwner.ok, agree: callOwner.agree, revert: callOwner.revert } };
check('eth_call of the write FROM THE OWNER does not revert, both RPCs', callOwner.ok && callOwner.agree, callOwner.ok ? 'returned ' + ((callOwner.result.length - 2) / 2) + ' bytes' : callOwner.revert);
const callControl = await fact('eth_call multicall from the control', TX.to, TX.data, CONTROL);
const ctrlSel = callControl.revert ? String(callControl.revert).slice(0, 10) : null;
report.sim.ethCallFromControl = { from: CONTROL, reverted: !callControl.ok, selector: ctrlSel, named: ctrlSel === selector(EAC_UNAUTHORIZED) ? EAC_UNAUTHORIZED : null, agree: callControl.agree };
check('control: the same write from ' + CONTROL + ' REVERTS (the role check is real), both RPCs', !callControl.ok && callControl.agree, report.sim.ethCallFromControl.named || ctrlSel);
let est = await pair('eth_estimateGas', [{ from: FROM, to: TX.to, data: TX.data, value: '0x0' }, TAG]);
if (!est.every((e) => e.ok)) { report.sim.estimateGasFirstTry = est.map((e) => (e.ok ? Number(BigInt(e.result)) : { error: e.error.message })); est = await pair('eth_estimateGas', [{ from: FROM, to: TX.to, data: TX.data, value: '0x0' }, TAG]); }   // one retry, recorded
report.sim.estimateGas = est.map((e) => (e.ok ? Number(BigInt(e.result)) : { error: e.error.message }));
check('eth_estimateGas from the owner, both RPCs', est.every((e) => e.ok), report.sim.estimateGas);
const reads = await readRecords(name);
const simParams = [{ blockStateCalls: [{ calls: [{ from: FROM, to: TX.to, data: TX.data }, ...reads.map((q) => ({ from: CONTROL, to: UNIVERSAL_RESOLVER, data: q.call }))] }], validation: false, traceTransfers: false }, TAG];
const sim = await pair('eth_simulateV1', simParams);
report.sim.simulateV1 = sim.map((s) => {
  if (!s.ok) return { ok: false, error: s.error.message };
  const calls = s.result[0].calls;
  const after = {}; reads.forEach((q, i) => { const c = calls[i + 1]; after[q.label] = c.status === '0x1' ? decodeUR(c.returnData, q.type).value : { reverted: urErrorName(c.returnData) || c.returnData.slice(0, 10) }; });
  return { ok: true, writeStatus: calls[0].status, writeGasUsed: Number(BigInt(calls[0].gasUsed)), after };
});
// what the Universal Resolver must answer after the write — decoded from the inner calls themselves (not from the inputs), so an encoding slip shows up here
const want = {};
for (const st of plan.inner) {
  try { const [, k, v] = decodeCall(SIG.setTextV2, st.data); want['text ' + k] = v; continue; } catch { /* not a setText */ }
  const [, coin, a] = decodeCall(SIG.setAddressV2, st.data); want[BigInt(coin) === COIN_TYPE_ETH ? 'addr(60)' : 'addr(default EVM)'] = toChecksumAddress(a);
}
const simOk = report.sim.simulateV1.every((s) => s.ok && s.writeStatus === '0x1' && Object.entries(want).every(([k, v]) => s.after[k] === v));
const simAgree = sim.every((s) => s.ok) && JSON.stringify(report.sim.simulateV1[0].after) === JSON.stringify(report.sim.simulateV1[1].after);
report.sim.expectedAfter = want;
check('eth_simulateV1 (write, then Universal Resolver reads, one virtual block): ' + name + ' resolves to every value written, both RPCs agree', simOk && simAgree, report.sim.simulateV1.map((s) => (s.ok ? { status: s.writeStatus, gasUsed: s.writeGasUsed, addr60: s.after['addr(60)'] } : s)));

// ── 7. price at the live fee level ──
const gp = await pair('eth_gasPrice', []);
const fh = await pair('eth_feeHistory', ['0x14', 'latest', [10, 50, 90]]);
const median = (xs) => { const s = [...xs].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)); return s[Math.floor(s.length / 2)]; };
const fees = fh.filter((x) => x.ok).map((x) => {
  const base = x.result.baseFeePerGas.map((v) => BigInt(v)); const rw = x.result.reward.map((r) => r.map((v) => BigInt(v)));
  const past = base.slice(0, -1); const next = base[base.length - 1];
  return { low: past.reduce((a, b) => (a < b ? a : b)) + median(rw.map((r) => r[0])), mid: next + median(rw.map((r) => r[1])), high: 2n * past.reduce((a, b) => (a > b ? a : b)) + median(rw.map((r) => r[2])), oldest: Number(BigInt(x.result.oldestBlock)) };
});
const GAS = BigInt(Math.max(...report.sim.estimateGas.filter((g) => typeof g === 'number')));
const BAL = BigInt(bal[0].result || 0);
const ethUsd = f['eth-usd'] ? Number(f['eth-usd']) : null;
const lvl = (k) => fees.map((x) => x[k]).reduce((a, b) => (a > b ? a : b), 0n);   // the dearer of the two RPCs' views
const price = {};
for (const k of ['low', 'mid', 'high']) { const p = lvl(k); const wei = p * GAS; price[k] = { gwei: Number(p) / 1e9, costWei: wei.toString(), costEth: Number(wei) / 1e18, costUsd: ethUsd ? Math.round(Number(wei) / 1e18 * ethUsd * 100) / 100 : null }; }
report.price = { gas: Number(GAS), gasBasis: 'eth_estimateGas from the owner (the larger of the two RPCs)', gasPriceNow: gp.map((g) => (g.ok ? Number(BigInt(g.result)) / 1e9 : null)), levels: price, method: 'low = min base fee of the last 20 blocks + median 10th-percentile tip · mid = next base fee + median 50th · high = 2 × max base fee + median 90th (about what a wallet asks the balance to cover up front)', ethUsd, ethUsdSource: f['eth-usd-source'] || null,
  balanceEth: Number(BAL) / 1e18, shortByAtHighWei: (BigInt(price.high.costWei) > BAL ? BigInt(price.high.costWei) - BAL : 0n).toString(), shortByAtMidWei: (BigInt(price.mid.costWei) > BAL ? BigInt(price.mid.costWei) - BAL : 0n).toString() };
say('  gas ' + GAS + ' · gasPrice now ' + report.price.gasPriceNow.map((g) => g && g.toFixed(3)).join(' / ') + ' gwei · ' + ['low', 'mid', 'high'].map((k) => k + ' ' + price[k].gwei.toFixed(3) + ' gwei → ' + price[k].costEth.toFixed(6) + ' ETH' + (ethUsd ? ' ($' + price[k].costUsd.toFixed(2) + ')' : '')).join(' · '));
say('  balance ' + report.price.balanceEth.toFixed(6) + ' ETH · short at high ' + (Number(report.price.shortByAtHighWei) / 1e18).toFixed(6) + ' ETH · short at mid ' + (Number(report.price.shortByAtMidWei) / 1e18).toFixed(6) + ' ETH');

report.disagreementCount = report.disagreements.length;
check('no paired fact disagreed between the two RPCs', report.disagreements.length === 0, report.disagreements.map((d) => d.what));
report.ok = report.checks.every((c) => c.ok);
function writeOut() { if (f.out) writeFileSync(f.out, JSON.stringify(report, (k, v) => (typeof v === 'bigint' ? v.toString() : v), 2) + '\n'); }
writeOut();
say((report.ok ? 'ALL CHECKS PASSED' : 'SOME CHECK FAILED') + ' at block ' + BLOCK + ' — nothing was signed or sent.' + (f.out ? ' → ' + f.out : ''));
process.exit(report.ok ? 0 : 1);
