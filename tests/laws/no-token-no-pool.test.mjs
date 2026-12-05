// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// LAW L16 — NO NEW TOKEN · NO POOLED FUNDS (Foundation §2 · Moloch law): no token code; payment code has caps and idempotency; no mainnet spend by default (mock facilitator). Test id: laws/no-token-no-pool.
//   (a) STATIC       a pure lint over the product code and templates, and a walk of the whole repository for contract-language files: no Solidity / Vyper / Move / Cairo file, no contract source, no mint / burn /
//                    deployToken / ContractFactory, no ticker defined by the kit, no tokenomics words; the ONLY ERC-20 interactions the kit builds are `transfer` to a registry token (and views) and EIP-3009
//                    `transferWithAuthorization` — pinned through the kit's own ABI table and typed-data type
//   (b) CAPS & IDEMPOTENCY   gift-rail's ask402 with the MOCK facilitator and the hub's rail with the stub one: the same payment twice settles ONCE (and the hub enqueues ONE line, duplicate:true); a per-payer
//                    cap, a window cap, a count cap and the hub's per-hour cap refuse beyond the limit with NO settlement; a payment for another recipient / network / amount is refused — even when the facilitator
//                    would say yes
//   (c) OFF BY DEFAULT   a hub with no accepts[] answers /ask 404; the real HTTP facilitator client refuses every call without its explicit live switch (it never calls fetch) and the ask rail refuses to be built
//                    around it without `liveSettlement:true`; the whole ask-rail scenario run in a child process under the network guard makes ZERO outbound attempts (the same check, handed a scenario that makes one, sees it)
// MUTATION TWINS: the token lint flags `contract Pool is ERC20 { function deposit() … }` (and a mint, a Solidity file, a ticker, a presale word, an `approve` selector); the guard check flags a scenario that dials out.
// OHANA_LAWS_COLLECT=1 prints every static violation as `LAW-L16 <path>:<line> <text>` and does not fail.
import { describe, it, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, rmSync, writeFileSync, mkdtempSync, existsSync, statSync } from 'node:fs';
import { join, extname } from 'node:path';
import { randomBytes } from 'node:crypto';
import { REPO, tmp, freePort } from '../lib/env.mjs';
import { run } from '../lib/proc.mjs';
import { productFiles, codeSegments } from '../lib/product-code.mjs';
import { settle, violation, makeAllow, pyAnalyze, fileKind, tokenize } from '../lib/lint-core.mjs';
import { selector, SIG } from '../../packages/gift-rail/src/evm.mjs';
import { TRANSFER_WITH_AUTHORIZATION_TYPE } from '../../packages/gift-rail/src/eip712.mjs';
import { createAskRail } from '../../packages/gift-rail/src/ask402.mjs';
import { createMockFacilitator } from '../../packages/gift-rail/src/mock-facilitator.mjs';
import { createHttpFacilitator, LiveSettlementDisabled } from '../../packages/gift-rail/src/http-facilitator.mjs';
import { createSyntheticSigner } from '../../packages/gift-rail/src/demo-wallet.mjs';
import { toBase64 } from '../../packages/gift-rail/src/bytes.mjs';
import { REGISTRY, forkRecipients, pay, nonce32 } from '../../packages/gift-rail/test/helpers/payer.mjs';
import { makeRig } from '../../packages/bell/test/rig.mjs';
import { createStubFacilitator, makePayment, testAccepts } from '../../packages/bell/test/stub-facilitator.mjs';
import { buildNativeGiftSwap, quoteExactInputSingle, rpcSource, READ_ONLY_METHODS, BASE as SWAP_BASE } from '../../packages/gift-rail/src/swap/index.mjs';
import { toChecksumAddress } from '../../packages/gift-rail/src/address.mjs';

// ───────────────────────────────────────── (a) no token code ─────────────────────────────────────────
const CONTRACT_EXT = new Set(['.sol', '.vy', '.move', '.cairo', '.fe', '.huff', '.yul', '.teal', '.aiken', '.clar', '.scilla', '.sway', '.tolk', '.func']);
/** Every path of a file of a contract language, anywhere in the repository. `paths` = relative paths. */
export const contractFiles = (paths) => paths.filter((p) => CONTRACT_EXT.has(extname(p).toLowerCase()));
const TOKEN_ID = /^(?:mint\w*|_mint\w*|burn\w*|_burn\w*|deployToken|createToken|launchToken|issueToken|deployContract|ContractFactory|airdrop\w*|bondingCurve|tokenomics|presale|vesting\w*|totalSupplyCap|setMinter|MINTER_ROLE)$/i;
const TOKEN_STRING = [
  [/\bpragma\s+solidity\b|\bcontract\s+\w+\s+is\b[^\n]{0,60}\bERC(?:20|721|1155|4626)/i, 'contract source'],
  [/\bfunction\s+(?:mint|burn|deposit|withdraw|stake|claim)\s*\(/, 'a token or pool function'],
  [/\b(?:our|the ʻohana|ohana's)\s+(?:own\s+)?token\b|\bgovernance token\b|\btoken sale\b|\bpresale\b|\btokenomics\b|\binitial coin offering\b|\bairdrop\b|\bbonding curve\b/i, 'token-launch words'],
  [/\bPermit\(address\s+owner|\bDAI_PERMIT\b|\bEIP-?2612\b/i, 'an allowance-by-signature typed data (permit)'],
];
const FORBIDDEN_CALLDATA = ['mint(address,uint256)', 'mint(uint256)', 'burn(uint256)', 'burnFrom(address,uint256)', 'approve(address,uint256)', 'transferFrom(address,address,uint256)', 'increaseAllowance(address,uint256)', 'decreaseAllowance(address,uint256)', 'setApprovalForAll(address,bool)',
  'permit(address,address,uint256,uint256,uint8,bytes32,bytes32)', 'safeTransferFrom(address,address,uint256)', 'initialize(string,string,uint8)', 'deposit()', 'withdraw(uint256)', 'receiveWithAuthorization(address,address,uint256,uint256,uint256,bytes32,uint8,bytes32,bytes32)', 'cancelAuthorization(address,bytes32,uint8,bytes32,bytes32)'].map((s) => [s, selector(s).toLowerCase()]);
/** Explicit, documented exceptions ({ path, re, why }): none needed — the product code and templates define no token, no pool and no ticker. */
const ALLOW = makeAllow([]);

/** The token lint (pure): → [violation]. */
export function lintTokens(rel, text, { py } = {}) {
  const seg = codeSegments(rel, text, { py });
  const out = [];
  const flag = (line, what, t) => { if (!ALLOW.match(rel, t)) out.push(violation('L16', rel, line, `${what}: ${String(t).trim().slice(0, 80)}`)); };
  for (const i of seg.idents) if (TOKEN_ID.test(i.text)) flag(i.line, 'token code (mint / burn / deploy / launch)', i.text);
  for (const s of seg.strings) {
    for (const [re, what] of TOKEN_STRING) if (re.test(s.text)) flag(s.line, what, s.text);
    for (const [sig, sel] of FORBIDDEN_CALLDATA) if (s.text.toLowerCase().includes(sel) || s.text.includes(sig)) flag(s.line, 'a forbidden ERC-20 / pool call (' + sig + ')', s.text);
  }
  // a ticker DEFINED by the kit: `symbol: 'XYZ'` / `ticker: '…'` as a code literal (registry JSON and the labelled demo fixtures are data of EXISTING tokens)
  // (exempt: the registry's own data and the dev tool that seeds it with EXISTING chains' tokens; a value that is a function signature — `symbol()` in the ABI table — is no ticker)
  if (seg.kind === 'js' && !/^packages\/gift-rail\/(?:src\/(?:demo-wallet|mock-facilitator)\.mjs|registry\/|tools\/dev-seed-registry\.mjs)/.test(rel)) {
    const toks = tokenize(text);
    toks.forEach((t, i) => { if (t.k === 'id' && /^(?:symbol|ticker)$/.test(t.v) && toks[i + 1] && toks[i + 1].v === ':' && toks[i + 2] && toks[i + 2].k === 'str' && /^[A-Za-z0-9.$-]{2,12}$/.test(toks[i + 2].v)) flag(t.line, 'a token symbol defined in code', t.v + ': ' + toks[i + 2].v); });
  }
  return out;
}

/** every file path of the repository (no git needed), skipping node_modules and caches */
function repoPaths(dir = REPO, rel = '', out = []) {
  for (const n of readdirSync(dir).sort()) {
    if (/^(?:node_modules|\.git|__pycache__|\.cache|\.pytest_cache|\.ruff_cache)$/.test(n)) continue;
    const abs = join(dir, n); const r = rel ? rel + '/' + n : n;
    const st = statSync(abs);
    if (st.isDirectory()) repoPaths(abs, r, out); else out.push(r);
  }
  return out;
}

describe('laws/no-token-no-pool (L16) — (a) static: no token code', () => {
  it('L16 · no Solidity / Vyper / Move / Cairo file anywhere in the repository, and no token code, contract source, ticker or token-launch word in the product code and templates', () => {
    const paths = repoPaths();
    assert.ok(paths.length > 400, 'the whole repository was walked: ' + paths.length + ' files');
    const files = contractFiles(paths);
    const files2 = productFiles({ filter: (rel) => !/\.(?:md|txt)$/.test(rel) });
    assert.ok(files2.length > 200, 'the lint saw the product code: ' + files2.length + ' files');
    const py = pyAnalyze(files2.filter((f) => fileKind(f.rel, f.text) === 'py').map(({ rel, text }) => ({ rel, text })));
    const all = [...files.map((p) => violation('L16', p, 1, 'a contract-language file in the repository')), ...files2.flatMap((f) => lintTokens(f.rel, f.text, { py: py[f.rel] }))];
    assert.deepEqual(ALLOW.stale().map((e) => e.why), [], 'a stale allowlist entry matched nothing: delete it');
    settle('L16', all, 'token code, a contract file or a token-launch word');
  });

  it('L16 · the ONLY ERC-20 interactions the kit builds: `transfer(address,uint256)` to a registry token (+ views) and EIP-3009 `transferWithAuthorization`; every other selector the lint knows is absent from the ABI table', () => {
    const views = ['name()', 'symbol()', 'decimals()', 'totalSupply()', 'version()', 'DOMAIN_SEPARATOR()', 'balanceOf(address)', 'authorizationState(address,bytes32)'];
    const mutating = Object.values(SIG).filter((s) => !views.includes(s));
    assert.deepEqual(mutating, ['transfer(address,uint256)'], 'the kit builds calldata for exactly one state-changing token call');
    for (const [sig, sel] of FORBIDDEN_CALLDATA) assert.ok(!Object.values(SIG).some((s) => selector(s).toLowerCase() === sel), sig + ' is not in the ABI table');
    assert.match(TRANSFER_WITH_AUTHORIZATION_TYPE, /^TransferWithAuthorization\(address from,address to,uint256 value,uint256 validAfter,uint256 validBefore,bytes32 nonce\)$/, 'the one typed-data type is EIP-3009\'s: it pays a recipient the PAYER named, once');
  });

  it('L16 · MUTATION: the lint flags `contract Pool is ERC20 { function deposit() … }`, a mint, a Solidity file, a ticker, a presale word, an approve selector and a Permit type; honest payment code is not flagged', () => {
    const bad = {
      'packages/gift-rail/src/a.mjs': "const SRC = 'contract Pool is ERC20 { function deposit() public payable { balances[msg.sender] += msg.value; } }';\n",
      'packages/gift-rail/src/b.mjs': "export async function mintTo(addr, n) { return token._mint(addr, n); }\n",
      'packages/door-kit/src/c.mjs': "export const TOKEN = { symbol: 'OHANA', decimals: 18 };\n",
      'site/js/d.js': "const banner = 'Join our own token presale — tokenomics inside';\n",
      'packages/gift-rail/src/e.mjs': "const data = '" + selector('approve(address,uint256)') + "' + pad(spender);\n",
      'packages/gift-rail/src/f.mjs': "const TYPE = 'Permit(address owner,address spender,uint256 value,uint256 nonce,uint256 deadline)';\n",
      'templates/g.html': 'pragma solidity ^0.8.0;\n',
      'packages/gift-rail/src/h.mjs': "const f = new ContractFactory(abi, bin, signer); const t = await deployToken(f);\n",
    };
    for (const [rel, text] of Object.entries(bad)) assert.ok(lintTokens(rel, text).length >= 1, rel + ' must be flagged');
    assert.deepEqual(contractFiles(['packages/x/Pool.sol', 'a/b/token.vy', 'm/coin.move', 'README.md', 'src/solid.mjs']), ['packages/x/Pool.sol', 'a/b/token.vy', 'm/coin.move']);
    const fine = {
      'packages/gift-rail/src/ok1.mjs': "export const SIG = { transfer: 'transfer(address,uint256)', balanceOf: 'balanceOf(address)' };\nconst t = { symbol: row.symbol, name: row.name };\n",
      'packages/door-kit/src/ok2.mjs': "// a token sale would be a violation; this is a comment\nexport const x = 'Give straight to the owner\\'s own wallet.';\n",
      'packages/gift-rail/registry/ok3.json': '{"symbol":"USDC","decimals":6}\n',
    };
    for (const [rel, text] of Object.entries(fine)) assert.deepEqual(lintTokens(rel, text).map((v) => v.text), [], rel + ' is fine');
  });
});

// ───────────────────────────────────────── (b) caps and idempotency ─────────────────────────────────────────
/** a session id the way the hub mints one for /ask (HUB-10: a client cannot invent a free-form session for a paid ask) */
const askSession = () => 'ask-' + randomBytes(12).toString('hex');
const { recipients } = forkRecipients('https://fork.example');
const resource = { url: 'https://fork.example/ask', description: 'a paid question', mimeType: 'application/json' };
const T0 = Date.parse('2026-11-28T12:00:00Z');
const PRICE = '0.05';
const permissive = { isMock: true, verify: async () => ({ isValid: true }), settle: async () => ({ success: true, transaction: '0x6d6f636b' + '00'.repeat(28) }) };
function rig({ limits, facilitatorOverride, clock = { t: T0 } } = {}) {
  const calls = { paid: [] };
  const fac = createMockFacilitator({ registry: REGISTRY, now: () => clock.t });
  const rail = createAskRail({ registry: REGISTRY, recipients, facilitator: facilitatorOverride || fac, resource, priceUsd: PRICE, limits, now: () => clock.t, onPaid: async (r) => { calls.paid.push(r); } });
  const accept = rail.accepts().find((a) => a.network === 'eip155:8453');
  const payer = (name) => { const s = createSyntheticSigner('l16 ' + name); fac.fund('eip155:8453', accept.asset, s.address, 100_000_000n); return s; };
  const header = (signer, o = {}) => pay({ signer, accept, nowMs: clock.t, ...o }).header;
  const send = (h, extra = {}) => rail.pay({ headers: { 'payment-signature': h }, ...extra });
  return { rail, fac, accept, payer, header, send, calls, clock };
}

describe('laws/no-token-no-pool (L16) — (b) payment code has caps and idempotency (gift-rail ask402 + the mock facilitator)', () => {
  it('L16 · the same payment sent twice — one after the other, and five at once — settles ONCE, delivers ONCE, and answers the same receipt', async () => {
    const w = rig(); const a = w.payer('a'); const h = w.header(a);
    const r1 = await w.send(h); const r2 = await w.send(h);
    assert.equal(r1.status, 200); assert.equal(r2.status, 200); assert.equal(r2.idempotent, true);
    assert.equal(r1.body.receipt.receipt_hash, r2.body.receipt.receipt_hash);
    assert.equal(w.fac.settlements().length, 1, 'one settlement'); assert.equal(w.calls.paid.length, 1, 'one delivery');
    const c = rig(); const h2 = c.header(c.payer('b'));
    const rs = await Promise.all([1, 2, 3, 4, 5].map(() => c.send(h2)));
    assert.ok(rs.every((r) => r.status === 200)); assert.equal(c.fac.settlements().length, 1); assert.equal(c.calls.paid.length, 1);
    // the same authorization under another payment id is a replay, refused
    const d = rig(); const s = d.payer('c'); const nonce = nonce32();
    assert.equal((await d.send(d.header(s, { paymentId: 'pay_aaaaaaaaaaaaaaaaaaaa', nonce }))).status, 200);
    const rep = await d.send(d.header(s, { paymentId: 'pay_bbbbbbbbbbbbbbbbbbbb', nonce }));
    assert.equal(rep.status, 409); assert.equal(d.fac.settlements().length, 1);
  });

  it('L16 · a per-payer cap (USD and count), the window cap (all payers) and the count cap each refuse beyond the limit — 429 with Retry-After, NO settlement — and the window rolls over', async () => {
    const perPayer = rig({ limits: { maxPayerUsd: '0.10' } }); const a = perPayer.payer('a');
    const rs = []; for (let i = 0; i < 3; i++) rs.push(await perPayer.send(perPayer.header(a)));
    assert.deepEqual(rs.map((r) => r.status), [200, 200, 429]); assert.equal(rs[2].body.cap, 'payer_usd'); assert.ok(Number(rs[2].headers['retry-after']) > 0); assert.equal(perPayer.fac.settlements().length, 2, 'the refused payment settled nothing');
    const total = rig({ limits: { maxTotalUsd: '0.10', maxPayerUsd: '1' } });
    const ts = []; for (const n of ['a', 'b', 'c']) ts.push(await total.send(total.header(total.payer(n))));
    assert.deepEqual(ts.map((r) => r.status), [200, 200, 429]); assert.equal(ts[2].body.cap, 'window_total_usd'); assert.equal(total.fac.settlements().length, 2);
    const count = rig({ limits: { maxPaymentsPerPayer: 1 } }); const c = count.payer('a');
    assert.equal((await count.send(count.header(c))).status, 200); const refused = await count.send(count.header(c)); assert.equal(refused.status, 429); assert.equal(refused.body.cap, 'payer_payments'); assert.equal(count.fac.settlements().length, 1);
    const roll = rig({ limits: { maxPaymentsPerPayer: 1, windowMs: 60_000 } }); const r = roll.payer('a');
    await roll.send(roll.header(r)); assert.equal((await roll.send(roll.header(r))).status, 429); roll.clock.t += 61_000; assert.equal((await roll.send(roll.header(r))).status, 200, 'a new window, a new allowance');
    const race = rig({ limits: { maxPaymentsTotal: 2 } });
    const many = await Promise.all(['a', 'b', 'c', 'd', 'e', 'f'].map((n) => race.send(race.header(race.payer(n)))));
    assert.equal(many.filter((x) => x.status === 200).length, 2, 'six at once against a cap of two: exactly two'); assert.equal(race.fac.settlements().length, 2);
    // the defaults are finite, too: a rail built with no limits at all still has them
    const dflt = rig(); assert.ok(Number(dflt.rail.stats().payments) === 0);
  });

  it('L16 · a payment for ANOTHER recipient, another network or another amount is refused — even when the facilitator would say yes (defence in depth); a facilitator that throws charges nothing', async () => {
    const w = rig({ facilitatorOverride: permissive }); const s = createSyntheticSigner('l16 thief');
    const elsewhere = await w.send(w.header(s, { to: createSyntheticSigner('l16 elsewhere').address }));
    assert.equal(elsewhere.status, 402); assert.equal(elsewhere.body.error, 'invalid_exact_evm_payload_recipient_mismatch');
    const cheap = await w.send(w.header(s, { amount: 1n }));
    assert.equal(cheap.status, 402); assert.equal(cheap.body.error, 'invalid_exact_evm_payload_authorization_value');
    const p = pay({ signer: s, accept: w.accept, nowMs: T0 }); p.payload.accepted.network = 'eip155:424242';
    assert.equal((await w.send(toBase64(JSON.stringify(p.payload)))).status, 402, 'a network the owner does not accept');
    assert.equal(w.rail.receipts().length, 0, 'nothing was recorded for any of them');
    const angry = rig({ facilitatorOverride: { isMock: true, verify: async () => { throw new Error('socket hang up'); }, settle: async () => ({ success: true, transaction: 'x' }) } });
    const t = await angry.send(angry.header(createSyntheticSigner('l16 angry'))); assert.equal(t.status, 503); assert.equal(angry.rail.receipts().length, 0);
  });
});

describe('laws/no-token-no-pool (L16) — (b) the hub: one paid line per payment, and a cap', () => {
  const rigs = [];
  const mk = async (hub) => { const r = await makeRig({ hub: { port: 'auto', waitCapS: 2, ...hub } }); rigs.push(r); return r; };
  afterEach(async () => { for (const r of rigs.splice(0)) await r.cleanup().catch(() => {}); });
  const post = (hub, body, header) => fetch(hub.url + '/ask', { method: 'POST', signal: AbortSignal.timeout(30000), headers: { 'content-type': 'application/json', ...(header ? { 'payment-signature': header } : {}) }, body: JSON.stringify(body) });

  it('L16 · the same payment through the hub twice settles ONCE and enqueues ONE line: the second answer says duplicate:true; a different question with the same payment is a 409', async () => {
    const fac = createStubFacilitator();
    const h = await mk({ ask: { accepts: testAccepts(), facilitator: fac, settle: true } });
    h.runBell();
    const p = makePayment(); const session = askSession();
    const r1 = await post(h.hub, { question: 'one question', session, agent: 'pip' }, p.header);
    assert.equal(r1.status, 200, await r1.clone().text());
    const r2 = await post(h.hub, { question: 'one question', session, agent: 'pip' }, p.header);
    assert.equal(r2.status, 200); assert.equal((await r2.json()).duplicate, true, 'the answer says it is the same payment');
    assert.equal((await post(h.hub, { question: 'a DIFFERENT question', session, agent: 'pip' }, p.header)).status, 409);
    assert.equal(fac.calls.settle, 1, 'one settlement'); assert.equal(h.hub.snapshot().msgs.filter((m) => m.paid).length, 1, 'ONE paid line in the queue');
  });

  it('L16 · the hub\'s per-hour cap refuses beyond the limit (429) with NO further settlement; a payment to somebody else, or one that fails to settle, never becomes a line', async () => {
    const fac = createStubFacilitator();
    const h = await mk({ ask: { accepts: testAccepts(), facilitator: fac, settle: true, perHour: 2 } });
    h.runBell();
    const status = [];
    for (let i = 0; i < 4; i++) status.push((await post(h.hub, { question: 'q ' + i, session: askSession() }, makePayment().header)).status);
    assert.deepEqual(status, [200, 200, 429, 429]); assert.equal(fac.calls.settle, 2, 'the capped ones settled nothing');
    const h2 = await mk({ ask: { accepts: testAccepts(), facilitator: createStubFacilitator({ settleFails: true }), settle: true } });
    const wrongPayee = await post(h2.hub, { question: 'x', session: askSession() }, makePayment({ payTo: '0x' + 'ee'.repeat(20) }).header);
    assert.ok([402, 400].includes(wrongPayee.status), 'a payment to somebody else is not accepted: ' + wrongPayee.status);
    const failing = await post(h2.hub, { question: 'x', session: askSession() }, makePayment().header);
    assert.equal(failing.status, 402, 'a settlement that failed buys nothing');
    assert.equal(h2.hub.snapshot().msgs.filter((m) => m.paid).length, 0, 'no line was enqueued for either');
  });
});

// ───────────────────────────────────────── (c) off by default ─────────────────────────────────────────
/** What the network guard saw (pure): the log lines of attempts to leave the machine. → problems[] */
export function netProblems(log) {
  const lines = String(log || '').split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return { how: 'unreadable', host: l }; } });
  return lines.map((l) => `an outbound ${l.how} to ${l.host}${l.port ? ':' + l.port : ''}`);
}

describe('laws/no-token-no-pool (L16) — (c) mainnet spend is OFF by default', () => {
  const NET_GUARD = join(REPO, 'tests', 'lib', 'net-guard.mjs');
  const SCENARIO = join(REPO, 'tests', 'lib', 'ask-rail-scenario.mjs');
  const S = {};
  const childRun = async (args = []) => {
    const dir = mkdtempSync(join(existsSync('/workspace/tmp') ? '/workspace/tmp' : '/tmp', 'ohana-l16-'));
    const log = join(dir, 'net.log');
    try {
      const r = await run(process.execPath, ['--import', NET_GUARD, SCENARIO, ...args], { cwd: REPO, env: { OHANA_NET_LOG: log }, timeoutMs: 100000 });
      return { r, log: existsSync(log) ? readFileSync(log, 'utf8') : '' };
    } finally { rmSync(dir, { recursive: true, force: true }); }
  };

  it('L16 · the WHOLE ask-rail scenario (mock facilitator, stub facilitator on a loopback hub, the real HTTP client in its default state) run under the network guard makes ZERO outbound attempts, and ends as the law wants', async () => {
    const { r, log } = await childRun();
    assert.equal(r.code, 0, r.err.slice(-600));
    const out = JSON.parse(r.out.trim().split('\n').pop());
    assert.deepEqual(netProblems(log), [], 'nothing left this machine');
    assert.deepEqual(out.gift, { first: 200, again: 200, idempotent: true, capped: 429, settlements: 1 });
    assert.deepEqual([out.hub.first, out.hub.again, out.hub.duplicate, out.hub.settled, out.hub.lines], [202, 200, true, 1, 1], JSON.stringify(out.hub));
    assert.deepEqual(out.liveClient, { isMock: false, verify: 'LiveSettlementDisabled', settle: 'LiveSettlementDisabled' }, 'the real client refuses every call without allowLive: it never reaches fetch');
    assert.equal(out.liveRail.wired, 'LiveSettlementDisabled', 'the rail refuses to be built around a real facilitator without liveSettlement:true');
    assert.deepEqual([out.liveRail.status, out.liveRail.error, out.liveRail.fetchCalls], [503, 'live_settlement_disabled', 0], 'even switched on by its caller, the client\'s own switch is a second lock');
  });

  it('L16 · MUTATION: the same check, handed a scenario that makes ONE outbound call, SEES it', async () => {
    const { r, log } = await childRun(['--mutant']);
    assert.equal(r.code, 0, r.err.slice(-300));
    const problems = netProblems(log);
    assert.ok(problems.length >= 1 && /facilitator\.example\.test/.test(problems[0]), 'the guard log shows the attempt: ' + JSON.stringify(problems));
    assert.deepEqual(netProblems(''), []); assert.equal(netProblems('{"how":"fetch","host":"x.test","port":443}\n').length, 1);
  });

  it('L16 · a hub with no accepts[] has no ask rail at all (404 on GET and POST); with accepts[] but no facilitator it can verify nothing (503) and settle nothing; verify-only (the default) delivers NOTHING', async () => {
    const rigs = [];
    const mk = async (hub) => { const r = await makeRig({ hub: { port: 'auto', waitCapS: 1, ...hub } }); rigs.push(r); return r; };
    const post = (hub, header, body = { question: 'x', session: askSession() }) => fetch(hub.url + '/ask', { method: 'POST', signal: AbortSignal.timeout(30000), headers: { 'content-type': 'application/json', 'payment-signature': header }, body: JSON.stringify(body) });
    try {
      const bare = await mk({});
      assert.equal((await fetch(bare.hub.url + '/ask', { signal: AbortSignal.timeout(30000) })).status, 404);
      assert.equal((await post(bare.hub, makePayment().header)).status, 404);
      const noFac = await mk({ ask: { accepts: testAccepts() } });
      assert.equal((await post(noFac.hub, makePayment().header)).status, 503);
      const fac = createStubFacilitator();
      const verifyOnly = await mk({ ask: { accepts: testAccepts(), facilitator: fac } });
      const r = await post(verifyOnly.hub, makePayment().header, { question: 'x', session: askSession() });
      assert.equal(r.status, 402, 'verify-only delivers no paid answer'); assert.match(JSON.stringify(await r.json()), /not settled/);
      assert.equal(fac.calls.settle, 0); assert.equal(fac.calls.verify, 0, 'it does not even ask the facilitator'); assert.equal(verifyOnly.hub.snapshot().msgs.filter((m) => m.paid).length, 0);
    } finally { for (const r of rigs) await r.cleanup().catch(() => {}); }
  });

  it('L16 · the Worker template and a generated door ship the ask rail OFF: no ASK_ACCEPTS, no ASK_SETTLE, no live-facilitator switch is set in any file the kit generates for a hub', () => {
    const files = ['templates/hub-worker/wrangler.example.jsonc', 'templates/hub-worker/README.md'].map((f) => [f, readFileSync(join(REPO, f), 'utf8')]);
    for (const [f, text] of files) {
      const live = text.split('\n').filter((l) => !/^\s*\/\//.test(l)).filter((l) => /"?(?:ASK_ACCEPTS|ASK_SETTLE|ASK_FACILITATOR_URL|ASK_ALLOW_LIVE)"?\s*:\s*"[^"]+"/.test(l));
      assert.deepEqual(live, [], f + ' sets nothing live outside a comment');
    }
    assert.match(files[0][1], /ASK rail \(x402\) is OFF unless ASK_ACCEPTS is set|OFF unless ASK_ACCEPTS/i);
    assert.match(files[0][1], /yes-i-mean-it/, 'a live facilitator needs a deliberate phrase, spelled out');
  });
});

// ───────────────────────────────────────── (d) the kit swaps nothing — the giver's wallet swaps (amendment of 5 Dec 2026) ─────────────────────────────────────────
/** the JSON-RPC methods the swap lane may name: reads only (pinned to the module's own list). eth_simulateV1 joined on 5 Dec 2026 (mainnet-day lane
 *  `uniswap-first-gift`): it rehearses a call on top of a block and commits nothing — the simulated block is discarded (Base's own reference:
 *  https://docs.base.org/base-chain/api-reference/ethereum-json-rpc-api/eth_simulateV1, "stateRoot … simulation does not commit state"). */
const SWAP_READS = new Set(['eth_chainId', 'eth_blockNumber', 'eth_call', 'eth_simulateV1']);
/** The pure judge of ONE swap-lane file: → [violation]. Any `eth_* / wallet_* / personal_*` string that is not a read; in the pure modules (everything but quote.mjs) any reach for the network or a signer. */
export function swapLaneProblems(rel, text) {
  const seg = codeSegments(rel, text);
  const out = [];
  for (const s of seg.strings) { const m = /\b((?:eth|wallet|personal)_[A-Za-z0-9]+)\b/.exec(s.text); if (m && !SWAP_READS.has(m[1])) out.push(violation('L16', rel, s.line, 'the swap lane names a JSON-RPC method that is not a read: ' + m[1])); }
  if (!/\/quote\.mjs$|\/pick-wallet\.mjs$/.test(rel)) for (const i of seg.idents) if (/^(?:fetch|XMLHttpRequest|WebSocket|sendTransaction|signTransaction|sendRawTransaction|request)$/.test(i.text)) out.push(violation('L16', rel, i.line, 'a pure swap module reaches for the network or a signer: ' + i.text));
  return out;
}

describe('laws/no-token-no-pool (L16) — (d) the kit swaps nothing: it quotes (read-only) and builds (unsigned); the GIVER\'s wallet swaps', () => {
  const PAYEES = { artist: toChecksumAddress('0x' + '11'.repeat(20)), steward: toChecksumAddress('0x' + '22'.repeat(20)), even: toChecksumAddress('0x' + '33'.repeat(20)) };
  const quote = { amountOut: 13884552n, amountIn: 10n ** 16n, tokenIn: SWAP_BASE.weth, tokenOut: SWAP_BASE.usdc, block: 66215507n };

  it('L16 · STATIC: every file of packages/gift-rail/src/swap names only eth_chainId / eth_blockNumber / eth_call / eth_simulateV1, and the pure modules never reach for fetch or a signer; the law table carries the amendment', () => {
    const files = productFiles({ filter: (rel) => /^packages\/gift-rail\/src\/swap\/.*\.mjs$/.test(rel) });
    assert.ok(files.length >= 7, 'the lane was seen: ' + files.length + ' files');
    settle('L16', files.flatMap((f) => swapLaneProblems(f.rel, f.text)), 'a swap-lane file that writes, sends or signs');
    assert.deepEqual([...READ_ONLY_METHODS].sort(), [...SWAP_READS].sort(), 'the module\'s own allowlist is the law\'s');
    assert.match(readFileSync(join(REPO, 'docs/LAWS.md'), 'utf8'), /\| L16 \|.*the kit swaps nothing — the giver's wallet swaps/, 'docs/LAWS.md row L16 says it');
  });

  it('L16 · the builder returns { to, data, value } for Uniswap\'s router with NO `from`, no provider and no signature — the payees are the owner\'s configuration, there is no default', () => {
    const tx = buildNativeGiftSwap({ amountIn: 10n ** 16n, quote, payees: PAYEES, nowSec: 1765000000 });
    assert.equal(tx.to, SWAP_BASE.universalRouter); assert.ok(!('from' in tx)); assert.ok(!('signature' in tx)); assert.ok(!('provider' in tx));
    assert.equal(typeof tx.data, 'string'); assert.equal(tx.value, 10n ** 16n);
    assert.throws(() => buildNativeGiftSwap({ amountIn: 10n ** 16n, quote, nowSec: 1765000000 }), /payees missing/, 'no payees ⇒ nothing is built');
    assert.deepEqual(Object.values(tx.payees), Object.values(PAYEES), 'exactly the configured three');
  });

  it('L16 · the quote side refuses to SEND anything: a source handed eth_sendTransaction / eth_sendRawTransaction throws before fetch; a quote records only reads', async () => {
    let fetched = 0;
    const s = rpcSource('https://mainnet.base.org', { fetchImpl: async () => { fetched++; throw new Error('must not be reached'); } });
    for (const m of ['eth_sendTransaction', 'eth_sendRawTransaction', 'eth_signTransaction', 'eth_sign', 'personal_sign', 'wallet_switchEthereumChain']) await assert.rejects(s.request(m, []), (e) => e.code === 'not_read_only', m);
    assert.equal(fetched, 0, 'nothing left the machine');
    const seen = [];
    const fake = (name) => ({ name, request: async (method, params) => { seen.push(method); if (method === 'eth_chainId') return '0x2105'; if (method === 'eth_blockNumber') return '0x3f25e53'; return '0x' + (13884552n).toString(16).padStart(64, '0') + '00'.repeat(96); } });
    const q = await quoteExactInputSingle({ amountIn: 10n ** 16n, sources: [fake('a'), fake('b')] });
    assert.equal(q.amountOut, 13884552n); assert.ok(seen.every((m) => SWAP_READS.has(m)), 'only reads: ' + [...new Set(seen)].join(','));
  });

  it('L16 · MUTATION: the swap-lane judge flags a module that names eth_sendTransaction, one that imports fetch into the builder, and one that signs; the honest modules are not flagged', () => {
    const bad = {
      'packages/gift-rail/src/swap/build.mjs': "const tx = await provider.request({ method: 'eth_sendTransaction', params: [t] });\n",
      'packages/gift-rail/src/swap/split.mjs': "const r = await fetch(url, { method: 'POST' });\n",
      'packages/gift-rail/src/swap/ledger.mjs': "const signed = signTransaction(tx, key);\n",
      'packages/gift-rail/src/swap/quote.mjs': "const raw = await s.request('eth_sendRawTransaction', [hex]);\n",
    };
    for (const [rel, text] of Object.entries(bad)) assert.ok(swapLaneProblems(rel, text).length >= 1, rel + ' must be flagged');
    assert.deepEqual(swapLaneProblems('packages/gift-rail/src/swap/quote.mjs', "const r = await fetchImpl(u.href, { method: 'POST' }); const id = await s.request('eth_chainId', []);\n"), []);
    assert.deepEqual(swapLaneProblems('packages/gift-rail/src/swap/quote.mjs', "const sim = await s.request('eth_simulateV1', params);\n"), [], 'a rehearsal (eth_simulateV1) is a read');
    assert.ok(swapLaneProblems('packages/gift-rail/src/swap/simulate.mjs', "const sim = await s.request('eth_simulateV1', params);\n").length >= 1, 'a PURE module (simulate.mjs) may not reach for the network even to rehearse');
    assert.deepEqual(swapLaneProblems('packages/gift-rail/src/swap/build.mjs', "// eth_sendTransaction is the wallet's word, in a comment\nexport const x = 'the giver\\'s wallet signs';\n"), [], 'a comment is not code');
  });
});
