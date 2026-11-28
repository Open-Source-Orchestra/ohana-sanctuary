// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// Manifest generators: x402-bless.json accepts[] ⊆ registry · .well-known/ohana.json rails · the ask rail's 402 body ·
// L21 "forks pay themselves": the recipient comes ONLY from the owner's verified manifest; nothing else can appear.
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildAccepts, buildX402Bless, buildRails, build402Body, encodePaymentRequired, acceptsViolations, rowRoutes, NoVerifiedRecipient, X402_VERSION } from '../src/manifest.mjs';
import { findChain, chainsWhere, statusRank } from '../src/registry.mjs';
import { verifyOwnerManifest, resolveRecipients } from '../src/wallets.mjs';
import { fromBase64 } from '../src/bytes.mjs';
import { parseDecimal, formatAtomic, nativeFromUsd, atomicToUsdApprox, isPositiveAmount, usdToAtomic } from '../src/amounts.mjs';
import { REGISTRY as REG, forkRecipients } from './helpers/payer.mjs';
import { signedManifest, owner, other, forkOwner, OHANA_FORBIDDEN } from './helpers/synthetic.mjs';

const resource = { url: 'https://fork.example/x402-bless.json', description: 'a fork\'s gift rail', mimeType: 'application/json' };
const { recipients, signer } = forkRecipients('https://fork.example');

test('x402-bless.json: accepts[] ⊆ registry — every entry names a registry network, a verified EIP-3009 token, its real domain and its own facilitator', () => {
  const b = buildX402Bless(REG, recipients, { resource });
  assert.equal(b.x402Version, X402_VERSION);
  assert.ok(b.accepts.length >= 1);
  assert.deepEqual(acceptsViolations(b.accepts, REG), []);
  for (const a of b.accepts) {
    assert.equal(a.scheme, 'exact');
    assert.equal(a.payTo, signer.address, 'payTo is the fork owner\'s signed address');
    assert.equal(a.amount, a.maxAmountRequired, 'v2 `amount` and the v1 alias agree');
    assert.match(a.network, /^eip155:\d+$/);
    assert.ok(statusRank(a.status) >= statusRank('listed'));
  }
  assert.deepEqual(b.accepts.map((a) => a.network), ['eip155:8453', 'eip155:42220'], 'only networks with a facilitator, best status first');
  assert.equal(b.accepts[0].tested, true);
  assert.equal(b.accepts[1].tested, false, 'a documented-but-never-settled facilitator is flagged, not hidden');
});

test('accepts[] ⊆ registry has teeth: every kind of drift is reported', () => {
  const good = buildAccepts(REG, recipients, { resource });
  const base = good[0];
  const v = (patch) => acceptsViolations([{ ...base, ...patch }], REG);
  assert.deepEqual(v({}), []);
  assert.match(v({ network: 'eip155:424242' })[0], /not in the registry/);
  assert.match(v({ asset: '0x' + '11'.repeat(20) })[0], /not a verified token/);
  assert.match(v({ extra: { name: 'USD Coin', version: '1' } })[0], /EIP-712 domain/);
  assert.match(v({ facilitator: 'https://evil.example' })[0], /not one of/);
  assert.match(v({ status: 'verified-direct' })[0], /differs from the registry/);
  // a non-EIP-3009 token (BNB's Binance-Peg USDC) can never appear in accepts[]
  const bnb = findChain(REG, 'eip155:56');
  assert.match(acceptsViolations([{ ...base, network: 'eip155:56', asset: bnb.tokens[0].address, status: bnb.status }], REG).join(), /not an EIP-3009 token|facilitator/);
});

test('testnets are excluded by default and only included when asked', () => {
  assert.ok(buildAccepts(REG, recipients, { resource }).every((a) => !findChain(REG, a.network).testnet));
  const all = buildAccepts(REG, recipients, { resource, includeTestnets: true });
  assert.ok(all.some((a) => findChain(REG, a.network).testnet));
  assert.deepEqual(acceptsViolations(all, REG), []);
});

test('amounts: 1¢ in a 6-decimal token is 10000; in 18-decimals it is exact; never a float', () => {
  const b = buildAccepts(REG, recipients, { resource, amountUsd: '0.01' });
  assert.equal(b[0].amount, '10000');
  assert.equal(usdToAtomic('0.01', 18).toString(), '10000000000000000');
  assert.equal(buildAccepts(REG, recipients, { resource, amountUsd: 0.1 })[0].amount, '100000');
  assert.equal(buildAccepts(REG, recipients, { resource, amountUsd: '1' })[0].amount, '1000000');
  assert.throws(() => buildAccepts(REG, recipients, { resource, amountUsd: '0.0000001' }), /decimal places/);
  assert.throws(() => buildAccepts(REG, recipients, { resource, amountUsd: '-1' }));
  assert.throws(() => buildAccepts(REG, recipients, { resource, amountUsd: '1e3' }));
});

test('rails: { x402, direct, hand } as CAIP-2 lists with a per-network detail; hand only for operator-proposed non-EVM wallets', () => {
  const rails = buildRails(REG, recipients);
  assert.deepEqual(rails.x402, ['eip155:8453', 'eip155:42220']);
  assert.ok(rails.direct.includes('eip155:10') && rails.direct.includes('eip155:534352'), 'verified-direct and native-only EVM chains');
  assert.deepEqual(rails.hand, [], 'no non-EVM wallet was proposed');
  assert.ok(rails.direct.every((id) => !findChain(REG, id).testnet));
  assert.ok(rails.detail['eip155:8453'].routes.includes('x402') && rails.detail['eip155:8453'].routes.includes('direct:USDC') && rails.detail['eip155:8453'].routes.includes('native:ETH'));
  // an owner who ALSO proposes a Hedera account: it is shown for copying only, flagged unsigned, and never reaches accepts[]
  const withHedera = forkRecipients('https://fork.example', forkOwner(), { hedera: '0.0.424242' });
  assert.deepEqual(withHedera.manifest.wallets.hedera, '0.0.424242');
  const r2 = buildRails(REG, withHedera.recipients);
  assert.deepEqual(r2.hand, ['hedera:mainnet']);
  assert.match(r2.detail['hedera:mainnet'].recipient, /not owner-signed/);
  assert.ok(!buildAccepts(REG, withHedera.recipients, { resource }).some((a) => a.network === 'hedera:mainnet'));
  assert.ok(!JSON.stringify(r2).includes('424242'), 'rails list networks, never addresses');
});

test('402 body (ask rail): x402 v2 shape, priced per question, declares payment-identifier; header = base64 of the body', () => {
  const body = build402Body(REG, recipients, { priceUsd: '0.05', resource: { url: 'https://fork.example/ask' } });
  assert.equal(body.x402Version, 2);
  assert.equal(body.error, 'PAYMENT-SIGNATURE header is required');
  assert.equal(body.resource.url, 'https://fork.example/ask');
  assert.ok(body.accepts.every((a) => a.amount === '50000'));
  assert.deepEqual(acceptsViolations(body.accepts, REG), []);
  assert.deepEqual(body.extensions['payment-identifier'].info, { required: false });
  assert.deepEqual(JSON.parse(fromBase64(encodePaymentRequired(body))), body);
  assert.throws(() => build402Body(REG, recipients, { resource: { url: 'https://fork.example/ask' } }), /priceUsd/);
  assert.throws(() => build402Body(REG, recipients, { priceUsd: '0.05' }), /resource/);
});

test('generation is deterministic and idempotent (byte-identical on a second run)', () => {
  const a = JSON.stringify(buildX402Bless(REG, recipients, { resource }));
  const b = JSON.stringify(buildX402Bless(REG, recipients, { resource }));
  assert.equal(a, b);
  assert.equal(JSON.stringify(buildRails(REG, recipients)), JSON.stringify(buildRails(REG, recipients)));
});

test('an owner-chosen facilitator override replaces the registry\'s for that network (and is marked untested)', () => {
  const b = buildAccepts(REG, recipients, { resource, facilitators: { 'eip155:10': [{ name: 'my own', url: 'https://facilitator.fork.example' }] } });
  const op = b.find((a) => a.network === 'eip155:10');
  assert.equal(op.facilitator, 'https://facilitator.fork.example');
  assert.equal(op.tested, false);
  assert.deepEqual(acceptsViolations(b, REG, { facilitators: { 'eip155:10': [{ url: 'https://facilitator.fork.example' }] } }), []);
  assert.ok(acceptsViolations(b, REG).some((m) => /facilitator/.test(m)), 'without declaring the override the same output is a violation');
});

// ---------------------------------------------------------------------------------------------------------------------
// L21 — forks pay themselves
// ---------------------------------------------------------------------------------------------------------------------
const allOutputs = (recips) => ({
  bless: buildX402Bless(REG, recips, { resource, includeTestnets: true }),
  rails: buildRails(REG, recips, { includeTestnets: true }),
  body: build402Body(REG, recips, { priceUsd: '0.05', resource: { url: 'https://fork.example/ask' }, includeTestnets: true }),
});

test('L21: generated outputs for a fork contain none of the ʻohana\'s wallet or ENS name', () => {
  const text = JSON.stringify(allOutputs(recipients)).toLowerCase();
  for (const bad of OHANA_FORBIDDEN) assert.ok(!text.includes(bad.toLowerCase()), 'must not contain ' + bad);
  assert.ok(text.includes(signer.address.toLowerCase()), 'it contains the fork owner\'s own address');
});

test('L21: …unless the owner config lists it (then, and only then, it appears — as the owner\'s own signed wallet)', () => {
  const ohana = createOhanaLikeOwner();
  const text = JSON.stringify(allOutputs(ohana.recipients)).toLowerCase();
  assert.ok(text.includes(ohana.address.toLowerCase()));
});
function createOhanaLikeOwner() {
  // a synthetic owner whose address we declare "listed by the owner config" — the generators treat every owner alike
  const s = other();
  const m = signedManifest({ signer: s, origin: 'https://listed.example' });
  const v = verifyOwnerManifest(m, { origin: 'https://listed.example' });
  return { recipients: resolveRecipients(v), address: s.address };
}

test('L21: with no verified owner nothing is generated — no default wallet, no fallback', () => {
  const unverified = resolveRecipients(verifyOwnerManifest({ ...signedManifest({ signer: owner(), origin: 'https://fork.example' }), signature: '0x' + '11'.repeat(65) }, { origin: 'https://fork.example' }));
  assert.equal(unverified.verified, false);
  for (const bad of [unverified, resolveRecipients(null), null, undefined, {}, { verified: true }, { verified: true, evm: {} }]) {
    assert.throws(() => buildX402Bless(REG, bad, { resource }), NoVerifiedRecipient);
    assert.throws(() => buildRails(REG, bad), NoVerifiedRecipient);
    assert.throws(() => build402Body(REG, bad, { priceUsd: '0.05', resource }), NoVerifiedRecipient);
    assert.throws(() => buildAccepts(REG, bad, { resource }), NoVerifiedRecipient);
  }
});

test('L21: a manifest signed for ANOTHER site yields no recipients (cross-site replay cannot make a wallet payable)', () => {
  const m = signedManifest({ signer: owner(), origin: 'https://elsewhere.example' });
  const v = verifyOwnerManifest(m, { origin: 'https://fork.example' });
  assert.equal(v.ok, false);
  assert.throws(() => buildX402Bless(REG, resolveRecipients(v), { resource }), NoVerifiedRecipient);
});

test('rowRoutes: x402 needs a verified EIP-3009 token AND a facilitator; direct needs status ≥ verified-direct; native needs gift:true', () => {
  const base = rowRoutes(findChain(REG, 'eip155:8453'));
  assert.equal(base.x402.length, 1); assert.equal(base.direct.length, 1); assert.equal(base.native, true);
  const bnb = rowRoutes(findChain(REG, 'eip155:56'));
  assert.deepEqual([bnb.x402.length, bnb.direct.length, bnb.native], [0, 1, true]);
  const scroll = rowRoutes(findChain(REG, 'eip155:534352'));
  assert.deepEqual([scroll.x402.length, scroll.direct.length, scroll.native], [0, 0, true], 'native-only chain: the universal route');
  const tempo = rowRoutes(findChain(REG, 'eip155:4217'));
  assert.deepEqual([tempo.x402.length, tempo.direct.length, tempo.native], [0, 1, false], 'Tempo has no native gift (stablecoin gas)');
  assert.deepEqual(rowRoutes(findChain(REG, 'hedera:mainnet')), { x402: [], direct: [], native: false });
});

test('decimal arithmetic: exact, strict, floor-rounded; native USD only at an explicit price', () => {
  assert.equal(parseDecimal('0.01', 6), 10000n);
  assert.equal(parseDecimal('1.5', 6), 1500000n);
  assert.equal(parseDecimal(0.1, 6), 100000n);
  assert.equal(parseDecimal('1.000000', 6), 1000000n);
  assert.throws(() => parseDecimal('0.0000001', 6), /decimal places/);
  assert.equal(parseDecimal('0.0000000', 6), 0n, 'trailing zeros beyond the precision are harmless');
  for (const bad of ['', '-1', '1e3', '1,5', ' ', 'abc', '1.2.3', '0x10', null, {}]) assert.throws(() => parseDecimal(bad, 6), undefined, String(bad));
  assert.equal(formatAtomic(10000n, 6), '0.01');
  assert.equal(formatAtomic(1500000n, 6), '1.5');
  assert.equal(formatAtomic(0n, 6), '0');
  assert.equal(formatAtomic(123n, 0), '123');
  assert.equal(nativeFromUsd('0.10', '3000', 18).toString(), '33333333333333', 'floor((0.10 / 3000) · 1e18)');
  assert.equal(atomicToUsdApprox(33333333333333n, 18, '3000'), '0.10', 'nearest cent: 0.0999… rounds to 0.10');
  assert.equal(atomicToUsdApprox(333333333333333n, 18, '3000'), '1.00');
  assert.equal(atomicToUsdApprox(0n, 18, '3000'), '0.00');
  assert.equal(atomicToUsdApprox(5n * 10n ** 15n, 18, '3000'), '15.00');
  assert.throws(() => nativeFromUsd('1', '0', 18), /above zero/);
  assert.ok(isPositiveAmount('0.5', 6) && !isPositiveAmount('0', 6) && !isPositiveAmount('x', 6));
});
