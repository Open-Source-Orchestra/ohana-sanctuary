// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// freenet-realness — "REAL" is a MEASUREMENT, never a word copied from a config file (PAʻA 🛡️ L2-1, 23 Dec 2026).
// tools/freenet-rehearsal.mjs asks these functions, per side, whether the thing it just wrote to behaves like the real network; every answer is
// { verdict: 'REAL' | 'STAND-IN', evidence: {…}, reasons: [...] } — STAND-IN always carries the reasons, REAL always carries what was seen. The config's
// `mode` word is still printed, beside the verdict, so a config that lies ("mode: storj" on a loopback S3 API) is shown lying.
//   Swarm     GET /health (status ok, a version) · GET /wallet chainID ∈ {11155111 Sepolia testnet, 100 Gnosis mainnet} · GET /chainstate chainTip > 0 (the node follows a chain)
//             · GET /stamps/{batch} exists + usable (the batch is on chain) · every reference ≠ sha-256 of the bytes (a BMT hash never equals it; the kit's fake Bee answers exactly that)
//             · every reference fetched back from an endpoint that is NOT the uploading node (a public gateway or a second node) and hashed.
//             MAINNET LOCK: chain 100 is refused unless OHANA_MAINNET=1 AND --i-mean-mainnet (the shape of tools/filecoin-live.mjs, laws L16/L19) — before any byte is sent.
//   Filecoin  client.chain.id ∈ {314159 calibration, 314 mainnet} and = the network named · a chain read (the SDK's public client answers the same chain id) · a data-set read from the
//             service/chain (storage.findDataSets) that names every data set the upload copies named · every PieceCID recomputed from the bytes (CommP v2).
//   Storj     https · the endpoint host ends with .storjshare.io or .storj.io · the host resolves to no loopback / private / link-local / CGNAT address · a second SIGNED GET by an
//             independent S3 client hashed every object to the expected sha-256.
//   Hedera    the mirror host is the network's public mirror (testnet.mirrornode.hedera.com | mainnet.mirrornode.hedera.com) · every anchor read back keyless is ANCHORED.
// Field shapes: Bee openapi (ethersphere/bee openapi/Swarm.yaml + SwarmCommon.yaml, read 23 Dec 2026: ChainState{chainTip, block}, WalletResponse{chainID}, PostageBatch{exists, usable});
// Synapse SDK 3.2.0 (`Synapse.chain`, `Synapse.client` = a viem public client, `storage.findDataSets()`); Storj hosted gateway https://storj.dev/dcs/api/s3/s3-compatible-gateway;
// Hedera mirror hosts https://docs.hedera.com/hedera/sdks-and-apis/rest-api. Nothing here imports a sibling module: a twin copy runs from any folder.
import { createHash } from 'node:crypto';
import { promises as dnsPromises } from 'node:dns';
import { isIP } from 'node:net';

export const MODES = Object.freeze({ swarm: ['bee', 'standin'], filecoin: ['synapse', 'standin'], storj: ['storj', 'standin'], hedera: ['real'] });
export const SWARM_CHAINS = Object.freeze({ 11155111: 'sepolia-testnet', 100: 'gnosis-mainnet' });
export const SWARM_MAINNET_CHAIN = 100;
export const FILECOIN_CHAINS = Object.freeze({ calibration: 314159, mainnet: 314 });
export const STORJ_HOST_SUFFIXES = Object.freeze(['.storjshare.io', '.storj.io']);
export const HEDERA_MIRROR_HOSTS = Object.freeze({ testnet: 'testnet.mirrornode.hedera.com', mainnet: 'mainnet.mirrornode.hedera.com' });
export const REAL = 'REAL';
export const STAND_IN = 'STAND-IN';
const HEX64 = /^[0-9a-f]{64}$/i;
const sha256 = (b) => createHash('sha256').update(b).digest('hex');
const errName = (e) => String((e && (e.code || e.name)) || 'error').replace(/[^A-Za-z0-9_]/g, '').slice(0, 40) || 'error';

/** A refusal the tool turns into its exit code: 2 = config/usage, 3 = refused by a law. */
export class RealnessRefusal extends Error {
  constructor(exit, message) { super(message); this.name = 'RealnessRefusal'; this.exit = exit; }
}

/** Every side's `mode` must be one of the words this tool knows — an unknown word is a config error (exit 2), never a silent stand-in with the owner's word printed. */
export function validateModes(cfg) {
  for (const [side, allowed] of Object.entries(MODES)) {
    const mode = cfg?.[side]?.mode;
    if (!allowed.includes(mode)) throw new RealnessRefusal(2, `config: ${side}.mode must be one of ${allowed.join(' | ')} (got ${JSON.stringify(mode ?? null)})`);
  }
  return true;
}

/** Loopback, unspecified, private (RFC 1918), link-local, CGNAT (100.64/10), benchmarking and v6 ULA/link-local/mapped-v4 addresses: not a place on the public internet. */
export function isPrivateIp(ip) {
  const s = String(ip ?? '').trim().replace(/^\[|\]$/g, '').toLowerCase();
  const v = isIP(s);
  if (v === 4) {
    const p = s.split('.').map(Number);
    if (p[0] === 0 || p[0] === 10 || p[0] === 127) return true;
    if (p[0] === 100 && p[1] >= 64 && p[1] <= 127) return true;
    if (p[0] === 169 && p[1] === 254) return true;
    if (p[0] === 172 && p[1] >= 16 && p[1] <= 31) return true;
    if (p[0] === 192 && p[1] === 168) return true;
    if (p[0] === 192 && p[1] === 0 && (p[2] === 0 || p[2] === 2)) return true;
    if (p[0] === 198 && (p[1] === 18 || p[1] === 19)) return true;
    return false;
  }
  if (v === 6) {
    if (s === '::1' || s === '::') return true;
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(s);
    if (mapped) return isPrivateIp(mapped[1]);
    if (/^f[cd][0-9a-f]{2}:/.test(s)) return true;      // fc00::/7 unique local
    if (/^fe[89ab][0-9a-f]:/.test(s)) return true;      // fe80::/10 link-local
    return false;
  }
  return true; // not an address at all: fail closed
}

/** host:port of a URL with every spelling of loopback folded to one token (PAʻA L1 kit MED-2: 127.0.0.1 vs localhost vs [::1] are the same box). */
export function endpointKey(url) {
  const u = new URL(url);
  const host = ['127.0.0.1', 'localhost', '[::1]', '::1', '0.0.0.0'].includes(u.hostname.toLowerCase()) ? 'loopback' : u.hostname.toLowerCase();
  const port = u.port || (u.protocol === 'https:' ? '443' : '80');
  return `${host}:${port}`;
}
export const sameEndpoint = (a, b) => endpointKey(a) === endpointKey(b);

/** The Swarm MAINNET LOCK: chain 100 (Gnosis) needs OHANA_MAINNET=1 in the environment AND --i-mean-mainnet on the command line — the shape of tools/filecoin-live.mjs. */
export function swarmMainnetLock({ chainId, env = {}, argv = [] }) {
  if (chainId !== SWARM_MAINNET_CHAIN) return { locked: false, chainId };
  if (env.OHANA_MAINNET === '1' && argv.includes('--i-mean-mainnet')) return { locked: false, chainId, unlocked_by: 'OHANA_MAINNET=1 + --i-mean-mainnet' };
  throw new RealnessRefusal(3, `refused: the Bee node is on chain ${SWARM_MAINNET_CHAIN} (Gnosis MAINNET, xBZZ is money); this rehearsal needs OHANA_MAINNET=1 AND --i-mean-mainnet to write there (laws L16/L19); nothing was sent`);
}

async function getJson(fetchImpl, url) {
  const r = await fetchImpl(url, { headers: { accept: 'application/json' } });
  const status = r.status;
  let body = null;
  try { body = await r.json(); } catch { body = null; }
  return { status, body };
}

/**
 * Before any byte goes to a Bee node: is it a real node on a known chain, holding this batch on chain? → { ok, evidence, reasons }
 * (a stand-in such as the kit's fake Bee has none of these routes; every missing answer is a reason, never a crash)
 */
export async function swarmPreflight({ bee, batchId, fetchImpl = globalThis.fetch }) {
  const evidence = { bee_endpoint: endpointKey(bee), health: null, chain_id: null, chain: null, chain_tip: null, block: null, stamp: null };
  const reasons = [];
  const ask = async (route) => { try { return await getJson(fetchImpl, `${bee}${route}`); } catch (e) { return { status: 0, body: null, error: errName(e) }; } };
  const h = await ask('/health');
  if (h.status === 200 && h.body && h.body.status === 'ok' && typeof h.body.version === 'string') evidence.health = { status: h.body.status, version: h.body.version, apiVersion: h.body.apiVersion ?? null };
  else reasons.push(`GET /health did not answer like a Bee node (HTTP ${h.status}${h.error ? ' ' + h.error : ''})`);
  const w = await ask('/wallet');
  const chainId = w.status === 200 && w.body && Number.isInteger(w.body.chainID) ? w.body.chainID : null;
  if (chainId !== null && Object.hasOwn(SWARM_CHAINS, chainId)) { evidence.chain_id = chainId; evidence.chain = SWARM_CHAINS[chainId]; }
  else reasons.push(chainId === null ? `GET /wallet gave no chainID (HTTP ${w.status}${w.error ? ' ' + w.error : ''}): the node is not on a chain this tool knows` : `GET /wallet chainID ${chainId} is neither Sepolia testnet (11155111) nor Gnosis mainnet (100)`);
  const c = await ask('/chainstate');
  if (c.status === 200 && c.body && Number.isInteger(c.body.chainTip) && c.body.chainTip > 0) { evidence.chain_tip = c.body.chainTip; evidence.block = Number.isInteger(c.body.block) ? c.body.block : null; }
  else reasons.push(`GET /chainstate shows no chain tip (HTTP ${c.status}${c.error ? ' ' + c.error : ''}): the node follows no chain`);
  if (HEX64.test(String(batchId ?? ''))) {
    const s = await ask(`/stamps/${batchId}`);
    if (s.status === 200 && s.body && s.body.exists === true && s.body.usable === true) evidence.stamp = { exists: true, usable: true, batchTTL: Number.isInteger(s.body.batchTTL) ? s.body.batchTTL : null, depth: s.body.depth ?? null };
    else reasons.push(`GET /stamps/{batch} does not show a usable batch on chain (HTTP ${s.status}${s.error ? ' ' + s.error : ''}${s.body && typeof s.body === 'object' ? ` exists=${s.body.exists ?? '?'} usable=${s.body.usable ?? '?'}` : ''})`);
  } else reasons.push('no 64-hex batch id to look up on chain');
  return { ok: reasons.length === 0, evidence, reasons };
}

/**
 * After the puts: is every reference a real Swarm reference, and does an endpoint that is NOT the uploading node hand the bytes back?
 *   rows            [{ ref, expected_sha256 }] — the adapter's index references and the mirror's hashes
 *   independentUrl  a public gateway (mainnet: the Swarm Foundation's) or a second node; null = no independent read possible (a reason, not a crash)
 */
export async function swarmPostcheck({ rows, bee, independentUrl = null, fetchImpl = globalThis.fetch }) {
  const evidence = { objects: rows.length, refs_not_sha256: 0, independent_endpoint: null, independent_reads_ok: 0 };
  const reasons = [];
  if (rows.length === 0) reasons.push('no objects were written, nothing to measure');
  for (const r of rows) if (HEX64.test(String(r.ref ?? '')) && String(r.ref).toLowerCase() !== String(r.expected_sha256).toLowerCase()) evidence.refs_not_sha256++;
  if (evidence.refs_not_sha256 !== rows.length) reasons.push(`${rows.length - evidence.refs_not_sha256}/${rows.length} references EQUAL the sha-256 of the bytes — a Swarm reference is a BMT hash and never does (the kit's fake Bee answers exactly this)`);
  if (!independentUrl) reasons.push('no independent endpoint (swarm.independent: a public gateway or a second node) — only the uploading node was asked');
  else if (sameEndpoint(independentUrl, bee)) reasons.push(`swarm.independent ${endpointKey(independentUrl)} is the uploading node itself`);
  else {
    evidence.independent_endpoint = endpointKey(independentUrl);
    for (const r of rows) {
      try {
        const res = await fetchImpl(`${independentUrl.replace(/\/+$/, '')}/bytes/${r.ref}`, { headers: { accept: 'application/octet-stream' } });
        if (res.status === 200 && sha256(Buffer.from(await res.arrayBuffer())) === String(r.expected_sha256).toLowerCase()) evidence.independent_reads_ok++;
      } catch { /* counted as a miss */ }
    }
    if (evidence.independent_reads_ok !== rows.length) reasons.push(`${evidence.independent_reads_ok}/${rows.length} objects came back from the independent endpoint with the expected sha-256`);
  }
  return { ok: reasons.length === 0, evidence, reasons };
}

export function swarmVerdict(pre, post) {
  const reasons = [...(pre?.reasons ?? ['no preflight']), ...(post?.reasons ?? ['no post-check'])];
  return { verdict: reasons.length === 0 ? REAL : STAND_IN, evidence: { ...(pre?.evidence ?? {}), ...(post?.evidence ?? {}) }, reasons };
}

/**
 * Filecoin: the client's chain id, a chain read, a data-set read and every PieceCID recomputed.
 *   client      the Synapse-shaped client the adapter used        network   'calibration' | 'mainnet'
 *   rows        [{ pieceCid, payload (Buffer, padded as uploaded), copies: [{ dataSetId }] }]
 *   pieceCidOf  the kit's CommP v2 function (packages/reserve/src/piece-cid.mjs), injected so this file imports no sibling
 */
export async function filecoinRealness({ client, network, rows, pieceCidOf }) {
  const evidence = { network, chain_id: null, chain_id_read_from_chain: null, data_sets_seen: null, data_sets_named: 0, piece_cids_recomputed: 0, objects: rows.length };
  const reasons = [];
  const want = FILECOIN_CHAINS[network];
  const id = client?.chain?.id;
  if (Number.isInteger(id) && id === want) evidence.chain_id = id; else reasons.push(`client.chain.id ${id ?? 'missing'} is not ${network} (${want})`);
  try {
    const rpc = client?.client;
    if (!rpc || typeof rpc.getChainId !== 'function') throw new Error('no public client');
    const got = Number(await rpc.getChainId());
    evidence.chain_id_read_from_chain = got;
    if (got !== want) reasons.push(`the chain itself answers id ${got}, not ${want}`);
  } catch (e) { reasons.push(`no chain read: the client has no public RPC client (${errName(e)}) — an in-process fake has no chain`); }
  const named = new Set(rows.flatMap((r) => (r.copies ?? []).map((c) => String(c.dataSetId))));
  evidence.data_sets_named = named.size;
  try {
    if (typeof client?.storage?.findDataSets !== 'function') throw new Error('no findDataSets');
    const sets = await client.storage.findDataSets();
    const ids = new Set((Array.isArray(sets) ? sets : []).map((s) => String(s?.pdpVerifierDataSetId ?? s?.dataSetId ?? s?.id ?? '')));
    evidence.data_sets_seen = ids.size;
    const missing = [...named].filter((d) => !ids.has(d));
    if (named.size === 0) reasons.push('the upload named no data set');
    if (missing.length) reasons.push(`${missing.length}/${named.size} data sets the upload named are not in the service's data-set read`);
  } catch (e) { reasons.push(`no data-set read from the service/chain (${errName(e)}) — an in-process fake keeps no data set`); }
  if (typeof pieceCidOf !== 'function') reasons.push('no PieceCID function to recompute with');
  else for (const r of rows) { try { if (pieceCidOf(r.payload) === String(r.pieceCid)) evidence.piece_cids_recomputed++; } catch { /* a miss */ } }
  if (evidence.piece_cids_recomputed !== rows.length) reasons.push(`${rows.length - evidence.piece_cids_recomputed}/${rows.length} PieceCIDs are not the CommP of the bytes`);
  if (rows.length === 0) reasons.push('no objects were written, nothing to measure');
  return { verdict: reasons.length === 0 ? REAL : STAND_IN, evidence, reasons };
}

/**
 * Storj: https to a host under storjshare.io / storj.io that resolves to public addresses, and a second signed GET (an independent S3 client) that hashed every object.
 *   rows    [{ ok, sha256_ok }] — the independent reader's results          lookup   dns.promises.lookup-shaped (injected by tests)
 */
export async function storjRealness({ endpoint, rows, lookup = (h) => dnsPromises.lookup(h, { all: true }) }) {
  const evidence = { endpoint_host: null, protocol: null, resolved: [], second_signed_reads_ok: 0, objects: rows.length };
  const reasons = [];
  let u = null;
  try { u = new URL(endpoint); } catch { reasons.push('endpoint is not a URL'); }
  if (u) {
    evidence.endpoint_host = u.host; evidence.protocol = u.protocol;
    if (u.protocol !== 'https:') reasons.push(`endpoint is ${u.protocol}//, not https://`);
    const host = u.hostname.toLowerCase().replace(/\.$/, '');
    if (!STORJ_HOST_SUFFIXES.some((s) => host.endsWith(s))) reasons.push(`endpoint host ${host} is not under ${STORJ_HOST_SUFFIXES.join(' or ')} — some S3 API, not the Storj gateway`);
    try {
      const addrs = isIP(host.replace(/^\[|\]$/g, '')) ? [{ address: host.replace(/^\[|\]$/g, '') }] : await lookup(host);
      const list = (Array.isArray(addrs) ? addrs : [addrs]).map((a) => (typeof a === 'string' ? a : a?.address)).filter(Boolean);
      evidence.resolved = list;
      if (list.length === 0) reasons.push('the endpoint host resolves to nothing');
      const bad = list.filter((a) => isPrivateIp(a));
      if (bad.length) reasons.push(`the endpoint resolves to a loopback/private address (${bad.join(', ')}) — not the public internet`);
    } catch (e) { reasons.push(`the endpoint host does not resolve (${errName(e)})`); }
  }
  evidence.second_signed_reads_ok = rows.filter((r) => r && r.ok === true && r.sha256_ok === true).length;
  if (rows.length === 0) reasons.push('no objects were written, nothing to measure');
  if (evidence.second_signed_reads_ok !== rows.length) reasons.push(`${evidence.second_signed_reads_ok}/${rows.length} objects were read back by the independent signed S3 client with the expected sha-256`);
  return { verdict: reasons.length === 0 ? REAL : STAND_IN, evidence, reasons };
}

/** Hedera: the mirror that answered is the network's public mirror, and every anchor read back keyless is ANCHORED. anchors: [{ verdict }] */
export function hederaRealness({ network, mirrorBase, anchors }) {
  const evidence = { network, mirror_host: null, anchored: 0, anchors: anchors.length };
  const reasons = [];
  try { evidence.mirror_host = new URL(mirrorBase).host; } catch { reasons.push('no mirror base URL'); }
  if (evidence.mirror_host !== HEDERA_MIRROR_HOSTS[network]) reasons.push(`the mirror ${evidence.mirror_host ?? '?'} is not ${HEDERA_MIRROR_HOSTS[network] ?? 'a known network\'s public mirror'}`);
  evidence.anchored = anchors.filter((a) => a && a.verdict === 'ANCHORED').length;
  if (anchors.length === 0) reasons.push('no anchors to read back');
  if (evidence.anchored !== anchors.length) reasons.push(`${anchors.length - evidence.anchored}/${anchors.length} anchors did not read back ANCHORED`);
  return { verdict: reasons.length === 0 ? REAL : STAND_IN, evidence, reasons };
}

/** The one line a receipt table prints per side: the denial comes FIRST so a narrow column never cuts it off (PAʻA L2 LOW-1). */
export function whatLine(sideName, result, detail) {
  if (result.verdict === REAL) return `REAL (measured): ${detail}`;
  return `NOT ${sideName}. STAND-IN (measured): ${detail} — ${result.reasons.join('; ')}`;
}
