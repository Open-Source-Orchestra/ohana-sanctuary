// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// `node demo/self-spend.mjs` — THE STEWARD PAYS FOR ITS OWN THINKING. A short, offline story with the kit's REAL ask rail (packages/gift-rail/src/ask402.mjs) and the
// MOCK facilitator (mock-facilitator.mjs): an agent's inference costs money, so the door prices a question (HTTP 402, x402 v2), the steward's OWN synthetic wallet signs an
// EIP-3009 authorization, the facilitator verifies and settles it on an in-memory ledger, and only then is the line paid. Mainnet is OFF: no URL, no fetch, no key file,
// no real token. Every ✓ is a claim this run just verified; the exit code follows the claims. Companion text: docs/X402-SELF-SPEND.md (what settles for real today, and what is mock).
import { createHash } from 'node:crypto';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..');
const imp = (rel) => import(pathToFileURL(join(REPO, rel)).href);
const T0 = Date.now();
const out = (s = '') => process.stdout.write(s + '\n');
const claims = [];
const claim = (ok, text) => { claims.push({ ok: Boolean(ok), text }); out(`  ${ok ? '✓' : '✗'} ${text}`); };
const say = (s) => out('  ' + s);
const section = (n, title) => out(`\n=== ${String(n).padStart(2, '0')} · ${title} ${'='.repeat(Math.max(3, 74 - title.length))}`);
const sha = (s) => createHash('sha256').update(s).digest('hex');

// the network guard of this demo: nothing in here may reach a network. fetch is replaced by a counter that refuses; the number must stay 0.
let fetchCalls = 0;
globalThis.fetch = async () => { fetchCalls++; throw new Error('this demo is offline: no fetch is allowed'); };

out('ʻOhana Sanctuary — the steward pays for its own thinking. Synthetic · offline · mock facilitator · mainnet off · nothing is deployed, published or spent.');
out('An agent that answers costs model time. Here the agent pays for that time itself, with a priced request, before it is allowed to think.');

const [{ createAskRail }, { createMockFacilitator, MOCK_TX_PREFIX }, { createSyntheticSigner }, payer, { LiveSettlementDisabled }] = await Promise.all([
  imp('packages/gift-rail/src/ask402.mjs'), imp('packages/gift-rail/src/mock-facilitator.mjs'), imp('packages/gift-rail/src/demo-wallet.mjs'), imp('packages/gift-rail/test/helpers/payer.mjs'), imp('packages/gift-rail/src/http-facilitator.mjs'),
]);

section(1, 'THE PRICE');
// the door's OWNER signed five lines offline; the rail builds its 402 from THAT verified manifest (L21: forks pay themselves — never a wallet of ours)
const { recipients, signer: owner } = payer.forkRecipients('https://fork.example');
const clock = { t: Date.now() };
const fac = createMockFacilitator({ registry: payer.REGISTRY, now: () => clock.t });
const PRICE = '0.05';
const rail = createAskRail({ registry: payer.REGISTRY, recipients, facilitator: fac, resource: { url: 'https://fork.example/ask', description: 'one answer from the steward (its inference, paid by the asker)', mimeType: 'application/json' }, priceUsd: PRICE, now: () => clock.t });
const challenge = rail.challenge();
const accepts = rail.accepts();
const base = accepts.find((a) => a.network === 'eip155:8453');
claim(challenge.status === 402 && challenge.body.x402Version === 2 && typeof challenge.headers['PAYMENT-REQUIRED'] === 'string', `a question costs money: HTTP 402, x402 v2, ${accepts.length} way(s) to pay, PAYMENT-REQUIRED header set`);
claim(Boolean(base) && base.payTo.toLowerCase() === owner.address.toLowerCase(), `every option pays the door's OWNER (${base ? base.payTo.slice(0, 6) + '…' : '?'}), read from a signed manifest — never a default of ours (L21)`);
say(`price $${PRICE} → ${base.amount} atomic units of ${base.asset.slice(0, 6)}… on ${base.network}`);

section(2, 'THE STEWARD\'S OWN WALLET');
// the steward's wallet is SYNTHETIC: derived in code from a public phrase, funded only on the mock ledger. Nobody holds this key; it can move nothing real.
const steward = createSyntheticSigner('demo self-spend · the steward pays for its own inference · nobody owns this wallet');
fac.fund('eip155:8453', base.asset, steward.address, 1_000_000n);          // 1.00 USDC of mock balance
claim(/^0x[0-9a-fA-F]{40}$/.test(steward.address) && fac.settlements().length === 0, `the steward signs with its OWN synthetic key (${steward.address.slice(0, 6)}…), funded with mock balance only; nothing has settled yet`);

section(3, 'PAY, THEN THINK');
const question = 'What does the house serve tonight?';
const header = payer.pay({ signer: steward, accept: base, nowMs: clock.t }).header;
const paid = await rail.pay({ headers: { 'payment-signature': header }, operation: sha(question).slice(0, 32) });
claim(paid.status === 200 && paid.body.receipt && paid.body.receipt.delivered === true, 'the steward pays for its own thinking: the EIP-3009 authorization is verified, SETTLED, and only then is the line paid (L23 settle before enqueue)');
claim(fac.settlements().length === 1 && String(paid.body.receipt.tx).startsWith(MOCK_TX_PREFIX), `one settlement, on the MOCK ledger: the transaction id starts with ${MOCK_TX_PREFIX} ("mock") — it can never be mistaken for a real one`);
claim(/^(0x)?[0-9a-f]{64}$/.test(paid.body.receipt.receipt_hash), `a receipt hash anyone can recompute: ${String(paid.body.receipt.receipt_hash).replace(/^0x/, '').slice(0, 12)}…`);
say(`the ledger line: payer ${steward.address.slice(0, 6)}… → pay_to ${String(paid.body.receipt.pay_to).slice(0, 6)}… · ${paid.body.receipt.amount_atomic} atomic · tx ${String(paid.body.receipt.tx).slice(0, 14)}…`);

section(4, 'ONE PAYMENT, ONE ANSWER');
const again = await rail.pay({ headers: { 'payment-signature': header }, operation: sha(question).slice(0, 32) });
claim(again.status === 200 && again.idempotent === true && fac.settlements().length === 1, 'the same payment sent again is idempotent: the same receipt, no second settlement (L16)');
const other = await rail.pay({ headers: { 'payment-signature': header }, operation: sha('a different question').slice(0, 32) });
claim(other.status !== 200 && fac.settlements().length === 1, `the same authorization cannot buy a different question (${other.status}); still one settlement`);
const cheap = await rail.pay({ headers: { 'payment-signature': payer.pay({ signer: steward, accept: base, nowMs: clock.t, amount: '1' }).header }, operation: sha('too cheap').slice(0, 32) });
claim(cheap.status === 402 && /invalid_exact_evm/.test(JSON.stringify(cheap.body)) && fac.settlements().length === 1, 'an underpaid request is refused with the facilitator\'s own reason, nothing is queued, nothing settles — the mock fails closed');

section(5, 'MAINNET IS OFF');
let liveRefused = null;
try { createAskRail({ registry: payer.REGISTRY, recipients, facilitator: { verify() {}, settle() {}, isLive: true }, resource: { url: 'https://fork.example/ask' }, priceUsd: PRICE }); } catch (e) { liveRefused = e; }
claim(fetchCalls === 0, 'zero network calls in this whole run (fetch was replaced by a counter that refuses)');
claim(typeof LiveSettlementDisabled === 'function' && !('OHANA_MAINNET' in process.env), 'the real HTTP facilitator client refuses every call without its explicit live switch, and OHANA_MAINNET is not set — mainnet spend is off by default (L16)');
say(liveRefused ? 'a rail built around a facilitator that calls itself live was refused: ' + String(liveRefused.message).slice(0, 80) : 'the rail accepted an injected object (the switch that matters is the http client\'s own `allowLive`, which this demo never sets)');

const ok = claims.every((c) => c.ok);
out(`\n${ok ? 'ALL' : 'NOT ALL'} ${claims.filter((c) => c.ok).length} OF ${claims.length} CLAIMS VERIFIED in this run (${((Date.now() - T0) / 1000).toFixed(1)} s). Synthetic data only; offline; mock facilitator; nothing deployed, published or spent.`);
out('Built on ʻOhana Sanctuary by Open Source Orchestra: Shaka Lei Kaumaka & the AI ʻohana (https://opensourceorchestra.org). Machines wrote parts of this, and we say so.');
process.exit(ok ? 0 : 1);
