// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// LAW L1 — NO CUSTODY (Fork Wallet Protocol law 1 · 19 Nov): funds move wallet → wallet; the hub and the service hold no balance; the service holds ciphertext only. Test id: laws/no-custody.
//   (a) STATIC       a pure lint over the product code (packages/*/src, bin, tools, registry, templates, site/js): no deposit / escrow / withdraw / treasury / staking / balance-keeping code, no contract
//                    deployment, no `approve(` / `transferFrom` / `permit`, no raw-transaction RPC, no private-key or seed handling for FUNDS outside the one labelled synthetic signer — with an explicit,
//                    documented allowlist (every entry used; a stale one fails) and a mutation fixture for every shape
//   (b) THE ASK RAIL the 402 body of BOTH rails (the hub's `createAskRail`, gift-rail's `ask402`) lists `payTo` = ONLY the owner's signed address from the owner's configuration — never the hub, never a default;
//                    a payment settles wallet → wallet on the mock ledger (the owner gains exactly the price, the payer loses it, nobody else holds a unit); a hub snapshot after payments holds receipts
//                    (hashes) and NO balance and no per-payer amount
//   (c) THE VAULT    a real agent is rested in a generated door: not one plaintext phrase of its memory (nor a path, nor the owner's private canary) is in ANY byte of sanctuary/copies/*, while the same phrases ARE in
//                    the sandbox (so the check can fail)
// MUTATION TWINS: the lint flags a `deposit()` that keeps a balance, an escrow, an `approve(` to the kit's address, a raw-transaction send, a contract deployment, a seed handled by the kit; the 402 checker flags
// a body that pays the hub; the vault checker flags a copy folder holding a plaintext file.
// OHANA_LAWS_COLLECT=1 prints every violation as `LAW-L1 <path>:<line> <text>` and does not fail.
import { describe, it, before, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { REPO, tmp, listFiles } from '../lib/env.mjs';
import { ohana } from '../lib/proc.mjs';
import { buildDoor, SEED, DOOR_HOST } from '../lib/door.mjs';
import { productFiles, codeSegments } from '../lib/product-code.mjs';
import { settle, violation, makeAllow, pyAnalyze, fileKind, tokenize, calls } from '../lib/lint-core.mjs';
import { selector } from '../../packages/gift-rail/src/evm.mjs';
import { createAskRail as giftAskRail } from '../../packages/gift-rail/src/ask402.mjs';
import { createMockFacilitator } from '../../packages/gift-rail/src/mock-facilitator.mjs';
import { createSyntheticSigner } from '../../packages/gift-rail/src/demo-wallet.mjs';
import { REGISTRY, forkRecipients, pay } from '../../packages/gift-rail/test/helpers/payer.mjs';
import { fromBase64 } from '../../packages/gift-rail/src/bytes.mjs';
import { makeRig } from '../../packages/bell/test/rig.mjs';
import { createStubFacilitator, makePayment, testAccepts, TEST_PAYTO } from '../../packages/bell/test/stub-facilitator.mjs';
import { createAskRail as hubAskRail } from '../../packages/bell/src/ask-rail.mjs';

const S = {};

// ───────────────────────────────────────── (a) the static lint ─────────────────────────────────────────
/** Identifier vocabulary of a thing that KEEPS other people's money. */
const CUSTODY_ID = /^(?:deposit\w*|escrow\w*|withdraw\w*|custod\w*|treasur\w*|pooled\w*|\w*(?:Pool|Escrow|Deposit|Treasury|Custody)(?:Balance|Funds|Total|Deposit|Pot)\w*|stak(?:e|es|ed|ing)|stak(?:e|ing)[A-Z]\w*|balances?|\w+Balances?|topUp|topup|prepaid|prepay\w*|holdFunds|heldFunds|commingl\w*)$/i;
/** Verbs that move money the kit does not own: only ever acceptable inside the wallet of the person paying. */
const SPEND_CALL = /(?:^|\.)(?:approve|transferFrom|safeTransferFrom|increaseAllowance|setApprovalForAll|permit|withdraw|deposit)$/;
/** Seeds, keys and signing of FUNDS — the owner's wallet does these, offline; the kit never does. */
const KEY_ID = /^(?:privateKey|privKey|private_key|walletKey|signerKey|mnemonic|seedPhrase|seed_phrase|signTransaction|signRawTransaction|sendRawTransaction|keystore)$/i;
/** Deploying code to a chain. */
const DEPLOY_ID = /^(?:ContractFactory|deployContract|deployToken|deploy_contract|createContract|CREATE2|create2)$/;
const BAD_STRING = [
  [/eth_sendRawTransaction|eth_signTransaction|eth_sign\b|personal_unlockAccount/, 'a raw transaction / signing RPC (the visitor\'s wallet signs; the kit never sends a signed transaction of its own)'],
  [/\bpragma\s+solidity\b|\bcontract\s+\w+\s+is\b/, 'contract source'],
  [/approve\(address,uint256\)|transferFrom\(address,address,uint256\)|permit\(address,address,uint256|increaseAllowance\(address,uint256\)|setApprovalForAll\(address,bool\)/, 'an allowance signature'],
];
/** the 4-byte selectors of the allowance calls, derived with the kit's own keccak (never typed) */
const BAD_SELECTORS = ['approve(address,uint256)', 'transferFrom(address,address,uint256)', 'increaseAllowance(address,uint256)', 'setApprovalForAll(address,bool)', 'permit(address,address,uint256,uint256,uint8,bytes32,bytes32)'].map((s) => selector(s).toLowerCase());

/** Explicit, documented exceptions: { path | paths, re (of the line), why (ONE sentence) }. Every use is counted; a stale entry fails. */
const ALLOW = makeAllow([
  { paths: ['packages/gift-rail/src/demo-wallet.mjs'], re: /./, why: 'the ONE labelled synthetic signer: its keys are derived from public seed strings, it holds a fake ledger for tests and the web demo, and nobody owns it' },
  { paths: ['packages/gift-rail/src/mock-facilitator.mjs'], re: /./, why: 'the MOCK facilitator: an in-memory ledger that tests and demos fund themselves; its transactions are labelled mock and can never be mistaken for a real one' },
  { paths: ['site/js/rail-demo.js'], re: /./, why: 'the web demo of the gift rail runs against the synthetic signer and the mock ledger in the visitor\'s own browser tab' },
  { paths: ['packages/gift-rail/src/rail.js'], re: /insufficient_balance/, why: 'an error NAME the card shows when the visitor\'s own wallet cannot cover a gift; nothing is kept' },
  { paths: ['tools/freenet-rehearsal.mjs'], re: /^balance$/, why: 'the OWNER-run free-net rehearsal (PAʻA L2-3, 23 Dec 2026) READS the testnet operator account\'s own PUBLIC balance from the mirror node (GET /api/v1/accounts/{id}, keyless) before and after the run to print the ℏ it spent; nothing is kept, moved or held' },
  { paths: ['packages/hcs-anchor/src/mainnet.mjs'], re: /^balance$/, why: 'the mainnet preflight (mainnet day, 6 Dec 2026) READS the operator account\'s own PUBLIC balance from a mirror node (GET /api/v1/accounts/{id}, keyless) to say whether it covers the fees of the plan; nothing is kept, moved, pooled or held — tested in packages/hcs-anchor/test/mainnet.test.mjs' },
  { paths: ['packages/gift-rail/src/swap/simulate.mjs'], re: /^balance$/, why: 'the field name of an eth_simulateV1 state override (5 Dec 2026, uniswap-first-gift): a SIMULATED ETH balance for a throwaway address inside a read-only rehearsal that commits nothing; nothing is kept' },
  { paths: ['tools/filecoin-live.mjs'], re: /^(?:deposit|DEPOSIT_CAP|depositNeeded|depositAmount|walletBalance|topUp)$/, why: 'the OWNER-run Filecoin check (top-level tools/, read by this lint since PAʻA round 2 X5, 5 Dec 2026): the owner\'s deposit into the owner\'s OWN Filecoin Pay account through the SDK, capped and printed first, and a read of the owner\'s own wallet balance — nothing of anyone else is kept; mainnet double-locked; the key comes from a 0600 file (law L2)' },
  { paths: ['tools/relay-to-bee.mjs'], re: /^(?:deposit|depositAddress|topup)$/, why: 'the OWNER-run Swarm funding step (top-level tools/, mainnet day 6 Dec 2026): Relay\'s own words — a one-time Relay "deposit address" that the owner\'s OWN payer pays with ONE plain USDC transfer the tool builds itself and byte-compares with the quote, and Relay\'s gas "topup" delivered to the owner\'s OWN Bee node; the kit keeps nothing, refunds go back to the owner\'s payer; mainnet double-locked; the key comes from a 0600 file (law L2)' },
  { paths: ['tools/relay-to-bee.mjs'], re: /^(?:signTransaction|eth_sendRawTransaction)$/, why: 'the OWNER-run Swarm funding step signs and sends exactly ONE transaction of the OWNER\'s own machine wallet (the Sanctuary payer): a plain USDC transfer(depositAddress, amount) on Base, built by the tool itself, byte-compared with Relay\'s quote, pin-checked (chains, tokens, recipient, refundTo = the signer), capped (≤ --max-usdc ≤ 10), mainnet double-locked, sent once; the kit\'s packages still never send a signed transaction, and a visitor\'s gift is still signed only by the visitor\'s wallet' },
  { paths: ['packages/hcs-anchor/src/anchor.mjs', 'packages/hcs-anchor/src/operator.mjs'], re: /^(?:privateKey|PrivateKey|PRIVATE_KEY|private_key)$/, why: 'the Hedera OPERATOR key (event week, 5 Dec 2026): it signs the ʻohana\'s OWN Consensus Service messages and pays the network fee for them (testnet by default; mainnet refused without two explicit signals); it moves nobody else\'s funds — no transfer, no allowance, no balance is kept; how it is read (a 0600 file or an fd, never argv) is law L2\'s and tested in packages/hcs-anchor/test/operator.test.mjs' },
  { paths: ['site/js/cw/pq.mjs'], re: /^privateKey$/, why: 'WebCrypto\'s own CryptoKeyPair property on a THROWAWAY probe pair (lane pq, 21 Dec 2026): pqSupport() generates one ML-DSA-65 and one ML-KEM-768 pair to learn whether this browser has the algorithms, signs one byte and decapsulates one ciphertext with them, and drops them — capsule keys sign and seal MEMORY, never funds (the same exemption the Node capsule keys have under KEY_SCOPE)' },
]);
/** The owner's CAPSULE keys (Ed25519 signing, X25519 recovery: `privateKey`, `secretKey`) live in packages/capsule-core, capsule-py and reserve: they encrypt and sign memory and move no funds (law L2 governs how they are read). The rule for the keys of FUNDS covers everything else. */
const KEY_SCOPE = (rel) => !/^packages\/(?:capsule-core|capsule-py|reserve)\//.test(rel);

/** top-level tools/** source files (.mjs/.js/.py), read like product code by this lint */
function topLevelTools() {
  const out = [];
  const walk = (abs, rel) => { for (const n of readdirSync(abs, { withFileTypes: true })) { if (n.isDirectory()) { if (!/^(?:node_modules|__pycache__|\.)/.test(n.name)) walk(join(abs, n.name), rel + n.name + '/'); } else if (/\.(?:mjs|js|py)$/.test(n.name)) out.push({ rel: rel + n.name, text: readFileSync(join(abs, n.name), 'utf8') }); } };
  walk(join(REPO, 'tools'), 'tools/');
  return out;
}

/** The custody lint (pure): → [violation]. `py` = the ast reading of a Python file when the caller batched it. */
export function lintCustody(rel, text, { py } = {}) {
  const seg = codeSegments(rel, text, { py });
  const out = [];
  const flag = (line, what, t) => { if (!ALLOW.match(rel, t)) out.push(violation('L1', rel, line, `${what}: ${String(t).trim().slice(0, 80)}`)); };
  for (const i of seg.idents) {
    if (CUSTODY_ID.test(i.text)) flag(i.line, 'custody vocabulary (deposit / escrow / withdraw / balance-keeping …)', i.text);
    else if (DEPLOY_ID.test(i.text)) flag(i.line, 'a contract is deployed', i.text);
    else if (KEY_SCOPE(rel) && KEY_ID.test(i.text)) flag(i.line, 'a key, seed or signing call for FUNDS', i.text);
  }
  if (seg.kind === 'js') for (const c of calls(tokenize(text))) if (SPEND_CALL.test(c.callee)) flag(c.line, 'a call that moves or approves other people\'s money', c.callee + '(…)');
  for (const s of seg.strings) {
    for (const [re, what] of BAD_STRING) if (re.test(s.text)) flag(s.line, what, s.text);
    for (const sel of BAD_SELECTORS) if (s.text.toLowerCase().includes(sel)) flag(s.line, 'an allowance selector (' + sel + ')', s.text);
    if (/\.deploy\s*\(|\bnew\s+(?:web3\.eth\.)?Contract\b[^\n]*\.deploy/.test(s.text)) flag(s.line, 'a contract is deployed', s.text);
  }
  // eth_sendTransaction is the VISITOR'S wallet doing the paying: every one must name its recipient (`to`) — a transaction with no `to` creates a contract
  if (seg.kind === 'js') for (const c of calls(tokenize(text))) {
    const first = c.args[0];
    if (/(?:^|\.)(?:rpc|request|send)$/.test(c.callee) && first && first.k === 'str' && first.v === 'eth_sendTransaction' && !c.args.some((t) => t.k === 'id' && t.v === 'to')) flag(c.line, 'an eth_sendTransaction without a `to` (that creates a contract)', c.callee + '(\'eth_sendTransaction\', …)');
  }
  return out;
}

describe('laws/no-custody (L1) — (a) static: no code that keeps, approves, deploys or signs', () => {
  it('L1 · product code holds no deposit / escrow / withdraw / balance-keeping code, no contract deployment, no allowance call, no raw transaction, no wallet key or seed — outside an explicit, used allowlist', () => {
    const files = productFiles({ filter: (rel) => !/\.(?:md|txt)$/.test(rel) });
    assert.ok(files.length > 200, 'the lint saw the product code: ' + files.length + ' files');
    // …and the OWNER-run tools of top-level tools/ (they read a payer key from a 0600 file and can pay: PAʻA round 2, X5) — same lint, same allowlist
    const tools = topLevelTools();
    assert.ok(tools.some((f) => f.rel === 'tools/swarm-x402.mjs') && tools.some((f) => f.rel === 'tools/lib/payer-signer.mjs'), 'the lint saw tools/: ' + tools.length + ' files');
    files.push(...tools);
    const py = pyAnalyze(files.filter((f) => fileKind(f.rel, f.text) === 'py').map(({ rel, text }) => ({ rel, text })));
    const all = files.flatMap((f) => lintCustody(f.rel, f.text, { py: py[f.rel] }));
    assert.deepEqual(ALLOW.stale().map((e) => e.why), [], 'a stale allowlist entry matched nothing: delete it');
    assert.ok(ALLOW.count() >= 5, 'the allowlist is in use (it is the documented list of the exceptions): ' + ALLOW.count());
    settle('L1', all, 'code that could keep other people\'s money');
  });

  it('L1 · MUTATION: the lint flags a deposit() that keeps a balance, an escrow, an approve() to the kit\'s address, a raw-transaction send, a contract deployment, a seed handled by the kit and a creation-style transaction; honest wallet code is not flagged', () => {
    const bad = {
      'packages/bell/src/x.mjs': "const balances = new Map();\nexport function deposit(from, amount) { balances.set(from, (balances.get(from) ?? 0n) + amount); }\n",
      'packages/bell/src/y.mjs': "class Escrow { release(to) { this.escrowed = 0; } }\nawait withdraw(to);\n",
      'packages/gift-rail/src/a.mjs': "await token.approve(KIT_ADDRESS, amount);\nawait token.transferFrom(payer, KIT_ADDRESS, amount);\n",
      'packages/gift-rail/src/b.mjs': "const data = '" + selector('approve(address,uint256)') + "' + pad(spender);\n",
      'packages/gift-rail/src/c.mjs': "await rpc('eth_sendRawTransaction', [signed]);\n",
      'packages/gift-rail/src/d.mjs': "const f = new ContractFactory(abi, bytecode, signer); await f.deploy();\n",
      'packages/door-kit/src/e.mjs': "const seedPhrase = readSeed(); const privateKey = derive(seedPhrase);\n",
      'site/js/f.js': "await rpc('eth_sendTransaction', [{ from: account, data: initcode }]);\n",
      'packages/gift-rail/src/g.mjs': "const SRC = 'contract Pool is ERC20 { function deposit() public payable {} }';\n",
    };
    for (const [rel, text] of Object.entries(bad)) assert.ok(lintCustody(rel, text).length >= 1, rel + ' must be flagged: ' + text.slice(0, 50));
    const fine = {
      'site/js/ok1.js': "const tx = await rpc('eth_sendTransaction', [{ from: account, to: route.token.address, data: transferCalldata(to, amount) }]);\n",
      'packages/gift-rail/src/ok2.mjs': "// a deposit is never kept here: the payer's own wallet pays the owner's address directly\nconst ok = 'transfer(address,uint256)';\nexport const view = 'balanceOf(address)';\n",
      'packages/bell/src/ok3.mjs': "const receipts = new Map(); receipts.set(hash, { ts, session, seq });\n",
      'packages/door-kit/src/ok4.mjs': "const links = { pool: 'https://owner.example/give' }; // a link\n",
    };
    for (const [rel, text] of Object.entries(fine)) assert.deepEqual(lintCustody(rel, text).map((v) => v.text), [], rel + ' is fine');
    // the same words in a COMMENT are not code: nothing flagged
    assert.deepEqual(lintCustody('packages/bell/src/c.mjs', '// no deposit, no escrow, no balance: the hub never holds funds\nexport const x = 1;\n'), []);
    // a key for a CAPSULE is not a key for funds; the same name in the gift rail is
    assert.deepEqual(lintCustody('packages/reserve/src/k.mjs', 'const secretKey = load();\n').filter((v) => /key, seed/.test(v.text)), []);
    assert.ok(lintCustody('packages/gift-rail/src/k.mjs', 'const privateKey = load();\n').length === 1);
  });
});

// ───────────────────────────────────────── (b) the ask rail pays the owner, and only the owner ─────────────────────────────────────────
/** The 402 body's verdict (pure): every accepts[].payTo is one of the owner's configured addresses; none is the hub's or an empty/default one. → problems[] */
export function payToProblems(accepts, ownerAddresses, forbidden = []) {
  const problems = [];
  const owners = new Set(ownerAddresses.map((a) => a.toLowerCase()));
  if (!Array.isArray(accepts) || accepts.length === 0) problems.push('the 402 lists no accepts[] at all');
  for (const a of accepts || []) {
    const p = String(a.payTo || '').toLowerCase();
    if (!owners.has(p)) problems.push(`accepts[] ${a.network}: payTo ${p.slice(0, 10)}… is not an owner's address`);
    if (forbidden.map((f) => f.toLowerCase()).includes(p)) problems.push(`accepts[] ${a.network}: payTo is the hub's / the kit's own address`);
    if (/^0x0{40}$/.test(p) || p === '') problems.push(`accepts[] ${a.network}: an empty or zero payTo`);
  }
  return problems;
}

describe('laws/no-custody (L1) — (b) the ask rail: payTo is the owner, funds go wallet → wallet', () => {
  const HUB_ADDR = '0x' + '5e'.repeat(20);                         // an address that belongs to "the hub" in these scenarios — it must never be a payee
  let rig;
  afterEach(async () => { await rig?.cleanup(); rig = null; });

  it('L1 · gift-rail ask402: the 402 body names ONLY the owner\'s verified address on every EVM option; a settlement moves the price payer → owner on the (mock) ledger and no other address gains a unit', async () => {
    const { recipients, signer: owner } = forkRecipients('https://fork.example');
    const T0 = Date.parse('2026-11-28T12:00:00Z');
    const fac = createMockFacilitator({ registry: REGISTRY, now: () => T0 });
    const rail = giftAskRail({ registry: REGISTRY, recipients, facilitator: fac, resource: { url: 'https://fork.example/ask', description: 'a paid question', mimeType: 'application/json' }, priceUsd: '0.05', now: () => T0 });
    const ch = rail.challenge();
    const body = ch.body;
    assert.equal(body.x402Version, 2);
    const evm = body.accepts.filter((a) => a.network.startsWith('eip155:'));
    assert.ok(evm.length >= 1);
    assert.deepEqual(payToProblems(evm, [owner.address], [HUB_ADDR]), []);
    assert.deepEqual(JSON.parse(fromBase64(ch.headers['PAYMENT-REQUIRED'])).accepts.map((a) => a.payTo.toLowerCase()).sort(), body.accepts.map((a) => a.payTo.toLowerCase()).sort(), 'the header says what the body says');
    // wallet → wallet: one payment on the mock ledger
    const accept = rail.accepts().find((a) => a.network === 'eip155:8453');
    const payer = createSyntheticSigner('no-custody payer');
    fac.fund('eip155:8453', accept.asset, payer.address, 100_000_000n);
    const bystanders = [HUB_ADDR, createSyntheticSigner('the kit').address, createSyntheticSigner('the hub operator').address];
    const r = await rail.pay({ headers: { 'payment-signature': pay({ signer: payer, accept, nowMs: T0 }).header } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const price = BigInt(accept.amount);
    assert.equal(fac.balanceOf('eip155:8453', accept.asset, payer.address), 100_000_000n - price, 'the payer lost the price');
    assert.equal(fac.balanceOf('eip155:8453', accept.asset, owner.address), price, 'the OWNER gained exactly the price');
    for (const b of bystanders) assert.equal(fac.balanceOf('eip155:8453', accept.asset, b), 0n, 'nobody else holds a unit: ' + b.slice(0, 8));
    assert.equal(r.body.receipt.pay_to.toLowerCase(), owner.address.toLowerCase());
    assert.equal(fac.settlements().length, 1);
    assert.deepEqual(Object.keys(rail.stats()).sort(), ['paused', 'payers', 'payments', 'total_usd_micro', 'window_start'], 'the rail keeps window counters, not balances');
  });

  it('L1 · the hub\'s ask rail: the 402 body lists ONLY the accepts[] the owner configured (a hostile entry is dropped, never replaced by a hub address); no accepts[] = no rail (404), nothing inherited', async () => {
    const owner = createSyntheticSigner('no-custody hub owner').address;
    const rail = hubAskRail({ accepts: testAccepts({ payTo: owner }) });
    const { body } = rail.requirements('http://x.test/ask');
    assert.deepEqual(payToProblems(body.accepts, [owner], [HUB_ADDR, TEST_PAYTO]), []);
    const messy = hubAskRail({ accepts: [...testAccepts({ payTo: owner }), { scheme: 'exact', network: 'eip155:8453', amount: 'not-a-number', asset: '0x' + '22'.repeat(20), payTo: HUB_ADDR }, { scheme: 'exact', network: 'eip155:8453', amount: '5', asset: 'x', payTo: 42 }, null, 'a string'] });
    assert.deepEqual(payToProblems(messy.requirements('http://x.test/ask').body.accepts, [owner], [HUB_ADDR]).filter((p) => /hub/.test(p)), [], 'a malformed entry is never "repaired" into a hub address');
    assert.equal(hubAskRail({}).enabled, false); assert.deepEqual(hubAskRail({}).accepts, []); assert.deepEqual(hubAskRail({ accepts: [] }).accepts, []);
    rig = await makeRig({ hub: { port: 'auto' } });
    const none = await fetch(rig.hub.url + '/ask'); assert.equal(none.status, 404, 'a hub with no accepts[] has no ask rail at all');
  });

  it('L1 · MUTATION: the 402 checker flags a body that pays the hub, a zero / empty payTo, a payee that is not the owner, and an empty accepts[]', () => {
    const owner = createSyntheticSigner('no-custody hub owner').address;
    const ok = [{ network: 'eip155:8453', payTo: owner }];
    assert.deepEqual(payToProblems(ok, [owner], [HUB_ADDR]), []);
    assert.ok(payToProblems([{ network: 'eip155:8453', payTo: HUB_ADDR }], [owner], [HUB_ADDR]).some((p) => /hub's/.test(p)));
    assert.ok(payToProblems([{ network: 'eip155:8453', payTo: '0x' + '0'.repeat(40) }], [owner]).some((p) => /zero/.test(p)));
    assert.ok(payToProblems([{ network: 'eip155:8453', payTo: owner }, { network: 'eip155:10', payTo: '0x' + '9'.repeat(40) }], [owner]).some((p) => /not an owner/.test(p)));
    assert.ok(payToProblems([], [owner]).some((p) => /no accepts/.test(p)));
  });

  it('L1 · after payments, a hub snapshot holds RECEIPTS (hashes) and NO balance, no payer address, no per-payer amount, no signature or nonce — and the line the bell reads says only what was bought', async () => {
    const fac = createStubFacilitator();
    rig = await makeRig({ hub: { port: 'auto', waitCapS: 2, ask: { accepts: testAccepts(), facilitator: fac, settle: true } } });
    rig.runBell();
    const pays = [makePayment(), makePayment(), makePayment({ from: '0x' + 'bb'.repeat(20) })];
    for (const [i, p] of pays.entries()) {
      const r = await fetch(rig.hub.url + '/ask', { method: 'POST', signal: AbortSignal.timeout(30000), headers: { 'content-type': 'application/json', 'payment-signature': p.header }, body: JSON.stringify({ question: 'what is your favourite song? ' + i, agent: 'pip', session: 'ask-' + randomBytes(12).toString('hex') }) });
      assert.equal(r.status, 200, await r.clone().text());
    }
    assert.equal(fac.calls.settle, 3, 'three settlements, by the facilitator — not by the hub');
    const snap = JSON.stringify({ hub: rig.hub.snapshot(), rail: await (await fetch(rig.hub.url + '/health')).text() });
    for (const p of pays) for (const secret of [p.authorization.from, p.signature, p.nonce]) assert.ok(!snap.includes(secret), 'no payer address, signature or nonce is kept by the hub');
    assert.ok(!/balance|balances|escrow|deposit|ledger|total_paid|per_payer|by_payer|payers/i.test(snap), 'no balance, no ledger, no per-payer table in what the hub keeps');
    const paidLines = rig.hub.snapshot().msgs.filter((m) => m.paid);
    assert.equal(paidLines.length, 3);
    for (const m of paidLines) { assert.deepEqual(Object.keys(m.paid).sort(), ['amount', 'network', 'rail', 'receipt_hash', 'settled']); assert.match(m.paid.receipt_hash, /^[0-9a-f]{64}$/); assert.equal(m.paid.amount, '50000', 'the PRICE of the answer, the same for everyone'); }
  });
});

// ───────────────────────────────────────── (c) the vault holds ciphertext only ─────────────────────────────────────────
/** Every plaintext phrase that appears (as UTF-8 or UTF-16LE bytes) in any file of `files` ([{ rel, bytes }]). → [{ rel, phrase }] (pure) */
export function plaintextIn(files, phrases) {
  const out = [];
  for (const f of files) for (const p of phrases) if (f.bytes.includes(Buffer.from(p, 'utf8')) || f.bytes.includes(Buffer.from(p, 'utf16le'))) out.push({ rel: f.rel, phrase: p });
  return out;
}
describe('laws/no-custody (L1) — (c) the service holds ciphertext only', () => {
  before(async () => {
    S.base = tmp(null, 'ohana-l1-');
    S.d = await buildDoor(S.base);
    const init = await ohana(['sanctuary', 'init', '-C', S.d.root]);
    assert.equal(init.code, 0, init.err + init.out);
    const rest = await ohana(['sanctuary', 'rest', '--agent', 'aria', '-C', S.d.root]);
    assert.equal(rest.code, 0, rest.err + rest.out);
    S.phrases = ['synthetic sencha', 'nine in the morning', SEED.ownerCanary, SEED.otherCanary, 'three pages: home, about and contact', 'I am **Aria**', 'house-notes', 'owner-private', 'project-packs/' + DOOR_HOST, 'blessing', 'DUMMY-SECRET', 'Aria Door'];
    const read = (dir) => listFiles(dir).map((rel) => ({ rel, bytes: readFileSync(join(dir, rel)) }));
    S.copies = ['a', 'b'].map((c) => read(join(S.d.root, 'sanctuary', 'copies', c)));
    S.sandbox = read(join(S.d.root, 'sanctuary', 'sandboxes', 'aria'));
  });
  after(() => { rmSync(S.base, { recursive: true, force: true }); });

  it('L1 · after a rest, NOT ONE plaintext phrase of the agent\'s memory is in any byte of sanctuary/copies/* — while every one of them IS in the sandbox (the check can fail)', () => {
    for (const [i, files] of S.copies.entries()) {
      assert.ok(files.length >= 4 && files.reduce((n, f) => n + f.bytes.length, 0) > 2000, 'copy ' + 'ab'[i] + ' holds a real capsule: ' + files.length + ' files');
      assert.ok(files.some((f) => /chunks\//.test(f.rel)) && files.some((f) => /manifest\.enc$/.test(f.rel)), 'with encrypted chunks and an encrypted manifest');
      assert.deepEqual(plaintextIn(files, S.phrases), [], 'copy ' + 'ab'[i] + ' holds plaintext');
    }
    const inSandbox = S.phrases.filter((p) => S.sandbox.some((f) => f.bytes.includes(Buffer.from(p, 'utf8'))));
    for (const must of ['synthetic sencha', SEED.ownerCanary, SEED.otherCanary, 'I am **Aria**']) assert.ok(inSandbox.includes(must), 'the sandbox DOES hold "' + must + '", so its absence from the copies means something');
    // the public header names no agent, no path, no group: opaque reference, owner's PUBLIC key, wraps
    const header = JSON.parse(readFileSync(join(S.d.root, 'sanctuary', 'copies', 'a', S.copies[0].find((f) => /capsule\.json$/.test(f.rel)).rel), 'utf8'));
    assert.ok(!/aria/i.test(JSON.stringify(header)) || /agent_ref/.test(JSON.stringify(header)), 'the header carries an opaque agent_ref, not a name');
    assert.ok(!JSON.stringify(header).includes('example.org'), 'and no door');
  });

  it('L1 · MUTATION: a copy folder that contains a plaintext file (a README with a memory phrase, a note named after an agent file, a UTF-16 one) is flagged by the same checker', () => {
    const bad = [...S.copies[0], { rel: 'capsules/x/notes.txt', bytes: Buffer.from('remember: the house tea is synthetic sencha') }, { rel: 'capsules/x/u16.txt', bytes: Buffer.from('purple walrus', 'utf16le') }];
    const hits = plaintextIn(bad, S.phrases);
    assert.ok(hits.some((h) => h.rel === 'capsules/x/notes.txt' && h.phrase === 'synthetic sencha'), JSON.stringify(hits));
    assert.ok(hits.some((h) => h.rel === 'capsules/x/u16.txt'), 'a UTF-16 plaintext is found too');
    assert.equal(plaintextIn(S.copies[0], S.phrases).length, 0, 'while the real copy stays clean');
  });

  it('L1 · the service holds no key either: the copies hold no file of the owner\'s key bundle, and no byte of any secret half appears in a copy', () => {
    const keys = join(S.d.root, 'sanctuary', 'keys');
    for (const f of readdirSync(keys).filter((n) => !n.endsWith('.pub'))) {
      const raw = readFileSync(join(keys, f));
      const needles = [raw.subarray(-32), Buffer.from(raw.toString('utf8').trim())].filter((b) => b.length >= 24);
      for (const files of S.copies) for (const file of files) for (const n of needles) assert.ok(!file.bytes.includes(n), f + ' appears in ' + file.rel);
    }
    for (const files of S.copies) for (const file of files) assert.ok(!/\.(?:pkcs8|key|pem)$/.test(file.rel) && !/^ref\.key$|owner-ed25519|recovery-x25519/.test(file.rel.split('/').pop()), file.rel + ' is not a key file');
  });
});
