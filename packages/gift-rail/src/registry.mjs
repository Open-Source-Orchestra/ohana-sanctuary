// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// The chain registry (ohana-gift-registry/0.1): semantic validation, status lattice, filters, counts, slices.
// Pure functions — no fs, no network — so the SAME code validates in Node, in the door kit and in the browser card.
// Status is the only truth the UI and the manifests may show (gift-0.1 law 4): a row may claim AT MOST what its evidence earns.
import { isChecksumAddress } from './address.mjs';

export const SPEC = 'ohana-gift-registry/0.1';
/** ascending rank: hand < listed < verified-direct < live */
export const STATUSES = ['hand', 'listed', 'verified-direct', 'live'];
export const statusRank = (s) => STATUSES.indexOf(s);
export const EVM_FAMILIES = ['evm', 'tempo'];

/**
 * Is this URL host one we must never talk to on a registry's say-so — loopback, private, link-local, CGNAT, multicast or reserved IP literals,
 * localhost-style names, an unspecified address? (PAʻA GIFT-6: a contributed row must not turn the maintainer's verifier into an SSRF probe, nor
 * make a visitor's wallet dial their own LAN.) Pass a URL string or a hostname. A DNS name that RESOLVES to a private address is not caught here
 * (no resolution, no pinning) — documented in docs/SECURITY-NOTES.md. `loopbackOk` exempts 127.0.0.0/8, ::1 and localhost only.
 */
export function isNonPublicHost(urlOrHost, { loopbackOk = false } = {}) {
  let host = String(urlOrHost);
  try { host = new URL(/^[a-z][a-z0-9+.-]*:/i.test(host) ? host : 'https://' + host).hostname; } catch { return true; }   // the URL parser also normalises 2130706433 / 0x7f.1 / 0177.0.0.1 to dotted quad
  host = host.toLowerCase().replace(/\.$/, '');
  const loop = host === 'localhost' || host.endsWith('.localhost') || /^127\./.test(host) || host === '[::1]';
  if (loop) return !loopbackOk;
  if (host.endsWith('.local') || host.endsWith('.internal') || host.endsWith('.localdomain') || host.endsWith('.home.arpa') || host === '') return true;
  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (v4) {
    const [a, b, c] = [Number(v4[1]), Number(v4[2]), Number(v4[3])];
    return a === 0 || a === 10 || (a === 100 && b >= 64 && b <= 127) || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 0 && c === 0) || (a === 192 && b === 168) || (a === 198 && (b === 18 || b === 19)) || a >= 224;
  }
  if (host.startsWith('[')) {                       // an IPv6 literal: only global unicast (2000::/3) is public
    const first = parseInt(host.slice(1).split(':')[0] || '0', 16);
    return !(first >= 0x2000 && first <= 0x3fff);
  }
  return false;
}
export const isEvmish = (row) => EVM_FAMILIES.includes(row.family);

const lc = (s) => String(s).toLowerCase();
const BRIDGED_SYMBOL = /^(USDbC|USDC\.e|USDT\.e|axlUSDC|multiUSDC)$/i;
const BRIDGED_NAME = /\b(bridged|wormhole|stargate|axelar|multichain)\b/i;
const ADDR_IN_TEXT = /(?<![0-9a-fA-Fx])0x[0-9a-fA-F]{40}(?![0-9a-fA-F])/g;
const ENS_IN_TEXT = /\b[a-z0-9][a-z0-9-]*(\.[a-z0-9-]+)*\.eth\b/gi;

/** the highest status a row's own evidence can support. A row may be set LOWER than this, never higher. */
export function deriveMaxStatus(row) {
  const tokens = row.tokens || [];
  const facs = row.facilitators || [];
  const ev = row.evidence || [];
  const settled = ev.some((e) => e.kind === 'settled_payment'
    && e.checked && e.checked.ok === true
    && facs.some((f) => f.name === e.facilitator && f.settled_live)
    && tokens.some((t) => lc(t.address) === lc(e.token) && t.verified_at && t.methods.includes('eip3009')));
  if (settled) return 'live';
  const direct = isEvmish(row) && tokens.some((t) => t.verified_at && t.checks && t.checks.chain_id === row.chain_id && t.methods.includes('erc20'));
  if (direct) return 'verified-direct';
  const protocolLevel = row.family === 'evm' || row.family === 'tempo' || facs.length > 0 || ev.some((e) => e.kind === 'doc');
  return protocolLevel ? 'listed' : 'hand';
}

/**
 * Validate a registry object — the SAME semantic rules in the Node loader, in CI, in the door kit and in the browser card
 * (PAʻA GIFT-5: the browser used to run a "light" subset that skipped the honest-status and evidence rules, so a hand-edited or inherited
 * slice could show a gas-free route that was never proven). `level` is accepted for compatibility and no longer changes anything; the Node
 * loader (registry-node.mjs) additionally runs the JSON schema. Returns {ok, errors:[{code,path,message}]}. Never throws: an unexpected
 * shape is a `malformed` error (fail closed).
 */
export function validateRegistry(reg, opts = {}) {
  try { return validateRegistryRules(reg, opts); } catch { return { ok: false, errors: [{ code: 'malformed', path: '$', message: 'the registry has an unexpected shape' }] }; }
}

function validateRegistryRules(reg) {
  const errors = [];
  const bad = (code, path, message) => errors.push({ code, path, message });
  if (!reg || typeof reg !== 'object' || reg.spec !== SPEC || !Array.isArray(reg.chains)) {
    bad('malformed', '$', 'not an ohana-gift-registry/0.1 object');
    return { ok: false, errors };
  }
  const seenCaip = new Map();
  const seenId = new Map();
  reg.chains.forEach((row, i) => {
    const p = `chains[${i}]`;
    if (!row || typeof row !== 'object' || typeof row.caip2 !== 'string') { bad('malformed', p, 'chain row is not an object with a caip2'); return; }
    if (seenCaip.has(row.caip2)) bad('dup_caip2', p, `duplicate CAIP-2 id ${row.caip2} (also chains[${seenCaip.get(row.caip2)}])`);
    seenCaip.set(row.caip2, i);
    if (!STATUSES.includes(row.status)) bad('bad_status', `${p}.status`, `status must be one of ${STATUSES.join(', ')}`);
    if (!Array.isArray(row.tokens) || !Array.isArray(row.facilitators) || !Array.isArray(row.evidence)) { bad('malformed', p, 'tokens, facilitators and evidence must be arrays'); return; }
    if (typeof row.explorer !== 'string' || !/^https:\/\/[^\s"'<>]+$/.test(row.explorer)) bad('bad_explorer', `${p}.explorer`, 'the explorer link must be a plain https URL (it becomes a clickable receipt link)');
    if (isEvmish(row)) {
      if (row.caip2 !== `eip155:${row.chain_id}`) bad('caip2_chain_id_mismatch', p, `caip2 ${row.caip2} does not match chain_id ${row.chain_id}`);
      if (seenId.has(row.chain_id)) bad('dup_chain_id', p, `duplicate chain_id ${row.chain_id}`);
      seenId.set(row.chain_id, i);
      if (!Array.isArray(row.rpc) || row.rpc.length === 0) bad('no_rpc', `${p}.rpc`, 'an EVM row needs at least one public RPC');
      for (const [ri, url] of (row.rpc || []).entries()) {
        if (/\$\{|%7B|[?#@]/.test(String(url))) bad('rpc_not_plain', `${p}.rpc[${ri}]`, 'RPC URLs must be plain https (no keys, placeholders, credentials or queries)');
        if (isNonPublicHost(String(url))) bad('rpc_private_host', `${p}.rpc[${ri}]`, 'an RPC host must be public: no loopback, private, link-local or reserved address (PAʻA GIFT-6)');
        if (!/^https:\/\//i.test(String(url))) bad('rpc_not_https', `${p}.rpc[${ri}]`, 'RPC URLs must be https — the card hands them to the visitor\'s wallet (wallet_addEthereumChain) and the verifier POSTs to them (PAʻA GIFT-5/6)');
      }
      if (row.native === null && row.family !== 'tempo') bad('no_native', `${p}.native`, 'an EVM chain needs native currency metadata');
      // GIFT-3 (PAʻA): every EVM native currency counts in wei (18 decimals). A row that says otherwise would make the card SHOW 0.01 and ASK the wallet for 1.
      if (row.native && row.native.decimals !== 18) bad('native_decimals', `${p}.native.decimals`, 'an EVM chain\'s native currency has 18 decimals (wei); anything else would make the amount shown differ from the amount sent');
    }
    row.tokens.forEach((t, ti) => {
      const tp = `${p}.tokens[${ti}]`;
      if (isEvmish(row)) {
        if (!isChecksumAddress(t.address)) bad('bad_checksum', `${tp}.address`, 'token address must be EIP-55 checksummed');
      }
      if (BRIDGED_SYMBOL.test(String(t.symbol)) || BRIDGED_NAME.test(String(t.name || '')) || BRIDGED_NAME.test(String(t.issuer || ''))) {
        bad('bridged_token', tp, 'bridged/wrapped stablecoin variants are never offered (issuer-native or issuer-listed only)');
      }
      if (t.methods && t.methods.includes('eip3009') && !t.eip712) bad('eip3009_without_domain', tp, 'an EIP-3009 token must carry its EIP-712 {name, version}');
      if (t.eip712 && !(t.methods || []).includes('eip3009')) bad('domain_without_eip3009', tp, 'eip712 is only meaningful for EIP-3009 tokens');
      if (t.checks) {
        if (t.checks.decimals !== t.decimals) bad('decimals_mismatch', tp, 'token.decimals differs from the verifier check');
        if (t.checks.symbol !== t.symbol) bad('symbol_mismatch', tp, 'token.symbol differs from the verifier check');
        if (isEvmish(row) && t.checks.chain_id !== row.chain_id) bad('check_chain_mismatch', tp, 'verifier checked a different chain id');
        if (t.methods.includes('eip3009') && (t.checks.domain_separator !== 'ok' || t.checks.eip3009 !== 'ok')) bad('eip3009_unproven', tp, 'eip3009 may be listed only when the onchain domain separator and authorizationState checks passed');
      }
      if (t.verified_at && !t.checks) bad('verified_without_checks', tp, 'verified_at needs the checks block that earned it');
    });
    for (const [fi, f] of row.facilitators.entries()) {
      if (isNonPublicHost(String(f.url), { loopbackOk: true })) bad('facilitator_private_host', `${p}.facilitators[${fi}].url`, 'a facilitator host must be public (loopback is allowed for `ohana dev` and the demo only)');
      // the card POSTs the visitor's signed authorization to this URL: https (plain http only on loopback, for `ohana dev` and the demo's mock)
      if (!/^https:\/\/[^\s"'<>@]+$/i.test(String(f.url)) && !/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?(\/[^\s"'<>@]*)?$/i.test(String(f.url))) bad('facilitator_not_https', `${p}.facilitators[${fi}].url`, 'a facilitator URL must be https (plain http only on loopback)');
    }
    {
      if (!STATUSES.includes(row.status)) return;
      const max = deriveMaxStatus(row);
      if (statusRank(row.status) > statusRank(max)) bad('status_above_evidence', `${p}.status`, `status ${row.status} is above what the evidence supports (${max}) — Honest status`);
      if (row.status === 'live') {
        if (!row.evidence.some((e) => e.kind === 'settled_payment')) bad('live_without_evidence', `${p}.evidence`, 'a live row needs a settled_payment evidence entry');
        if (!row.evidence.some((e) => e.kind === 'settled_payment' && e.checked && e.checked.ok === true)) bad('live_without_check', `${p}.evidence`, 'a live row\'s settled payment must have been machine-checked (checked.ok)');
      }
      for (const [fi, f] of row.facilitators.entries()) {
        if (f.settled_live && !row.evidence.some((e) => e.kind === 'settled_payment' && e.facilitator === f.name)) bad('settled_without_evidence', `${p}.facilitators[${fi}]`, 'settled_live needs a matching settled_payment evidence entry');
      }
      if (row.status !== 'hand' && row.status !== 'listed' && !row.tokens.some((t) => t.verified_at)) bad('direct_without_token', p, 'verified-direct/live need at least one onchain-verified token');
      for (const t of row.tokens) if (t.verified_at && !t.source_url) bad('token_without_source', p, `verified token ${t.symbol} must cite an issuer list (source_url)`);
      if (row.testnet_of !== undefined && row.testnet !== true) bad('testnet_flag', p, 'testnet_of requires testnet: true');
      if (/\b(sepolia|amoy|testnet|moderato|devnet|apothem)\b/i.test(String(row.name)) && row.testnet !== true) bad('testnet_flag', p, 'a chain named like a test network must carry testnet: true');
    }
  });
  {
    // L21: the registry holds TOKEN addresses (and tx hashes) only — never a recipient wallet or an ENS name. Any 20-byte
    // address appearing ANYWHERE (notes, urls, evidence text) must be the address of a token this registry lists.
    const tokenAddrs = new Set();
    for (const row of reg.chains) {
      for (const t of row.tokens || []) tokenAddrs.add(lc(t.address));
      for (const e of row.evidence || []) if (e.kind === 'settled_payment' && e.token) tokenAddrs.add(lc(e.token));
    }
    const walk = (v, path) => {
      if (typeof v === 'string') {
        for (const m of v.matchAll(ADDR_IN_TEXT)) {
          if (!tokenAddrs.has(lc(m[0]))) bad('address_in_registry', path, 'an address that is not a listed token appears in the registry — recipients never live here (L21)');
        }
        for (const _m of v.matchAll(ENS_IN_TEXT)) bad('ens_name_in_registry', path, 'an ENS name appears in the registry — recipients never live here (L21)');
      } else if (Array.isArray(v)) v.forEach((x, i) => walk(x, `${path}[${i}]`));
      else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) walk(x, `${path}.${k}`);
    };
    walk(reg, '$');
  }
  return { ok: errors.length === 0, errors };
}

export class RegistryError extends Error {
  constructor(errors) { super('invalid registry: ' + errors.slice(0, 5).map((e) => `${e.code} @ ${e.path}`).join('; ') + (errors.length > 5 ? ` (+${errors.length - 5} more)` : '')); this.name = 'RegistryError'; this.errors = errors; }
}

/** throw RegistryError unless valid; returns the registry for chaining. */
export function assertRegistry(reg, opts) {
  const r = validateRegistry(reg, opts);
  if (!r.ok) throw new RegistryError(r.errors);
  return reg;
}

export const findChain = (reg, caip2) => reg.chains.find((c) => c.caip2 === caip2) || null;
export const findByChainId = (reg, id) => reg.chains.find((c) => isEvmish(c) && c.chain_id === Number(id)) || null;

/**
 * Filter rows. testnets: 'exclude' (default) | 'include' | 'only'. minStatus / statuses / families / ids narrow further.
 */
export function chainsWhere(reg, { minStatus, statuses, testnets = 'exclude', families, ids } = {}) {
  return reg.chains.filter((c) => {
    if (testnets === 'exclude' && c.testnet) return false;
    if (testnets === 'only' && !c.testnet) return false;
    if (minStatus && statusRank(c.status) < statusRank(minStatus)) return false;
    if (statuses && !statuses.includes(c.status)) return false;
    if (families && !families.includes(c.family)) return false;
    if (ids && !ids.includes(c.caip2)) return false;
    return true;
  });
}

/** exact counts, COMPUTED from the rows (L17: never typed). */
export function statusCounts(reg) {
  const zero = () => Object.fromEntries(STATUSES.map((s) => [s, 0]));
  const out = { total: reg.chains.length, all: zero(), mainnet: zero(), testnet: zero(), byFamily: {} };
  for (const c of reg.chains) {
    out.all[c.status]++;
    (c.testnet ? out.testnet : out.mainnet)[c.status]++;
    out.byFamily[c.family] = (out.byFamily[c.family] || 0) + 1;
  }
  out.mainnetTotal = reg.chains.filter((c) => !c.testnet).length;
  out.testnetTotal = reg.chains.filter((c) => c.testnet).length;
  return out;
}

/** a door's slice of the registry (the door kit's gift/chains.json): only the listed CAIP-2 ids, everything else untouched. */
export function sliceRegistry(reg, caip2s) {
  const rows = caip2s.map((id) => { const c = findChain(reg, id); if (!c) throw new RangeError(`sliceRegistry: ${id} is not in the registry`); return c; });
  return { spec: reg.spec, generated: reg.generated, notes: 'slice of the ohana-gift-registry — rows are verbatim; status is the registry\'s, not ours', chains: JSON.parse(JSON.stringify(rows)) };
}

/** EIP-3085 params for wallet_addEthereumChain (registry rows only — never for an unknown chain). */
export function walletChainParams(row) {
  if (!isEvmish(row) || !row.native) throw new TypeError('walletChainParams: needs an EVM row with native metadata');
  return {
    chainId: '0x' + row.chain_id.toString(16),
    chainName: row.name,
    nativeCurrency: { name: row.native.name, symbol: row.native.symbol, decimals: row.native.decimals },
    rpcUrls: [...row.rpc],
    blockExplorerUrls: [row.explorer],
  };
}

export const explorerTxUrl = (row, tx) => `${row.explorer}/tx/${tx}`;

/** tokens of a row that were verified onchain (the only ones a UI may show) */
export const verifiedTokens = (row) => row.tokens.filter((t) => t.verified_at && t.checks);
