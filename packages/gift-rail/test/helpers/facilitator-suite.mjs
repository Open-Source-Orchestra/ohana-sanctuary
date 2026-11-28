// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// The mock-facilitator scenario suite as DATA: runFacilitatorSuite(mod) returns [{name, ok, detail}]. The real module must
// pass every scenario; each deliberately weakened mutant (mock-facilitator.test.mjs) must FAIL at least the scenario that
// guards the weakened rule — that is how "a test that cannot fail" is ruled out.
import { buildAccepts } from '../../src/manifest.mjs';
import { createSyntheticSigner } from '../../src/demo-wallet.mjs';
import { N } from '../../src/secp256k1.mjs';
import { hexToBytes, bytesToHex, bigIntToBytes, bytesToBigInt } from '../../src/bytes.mjs';
import { REGISTRY, forkRecipients, pay, nonce32 } from './payer.mjs';

export const NOW = Date.parse('2026-11-28T12:00:00Z');
const { recipients } = forkRecipients('https://fork.example');
const resource = { url: 'https://fork.example/ask', description: 'test', mimeType: 'application/json' };
const accepts = buildAccepts(REGISTRY, recipients, { amountUsd: '0.05', resource, includeTestnets: true });
export const baseAccept = accepts.find((a) => a.network === 'eip155:8453');
export const opAccept = (() => {
  // Optimism is verified-direct without a facilitator; borrow Base's shape for an OP entry to test cross-chain signature replay
  const row = REGISTRY.chains.find((c) => c.caip2 === 'eip155:10');
  const t = row.tokens[0];
  return { ...baseAccept, network: 'eip155:10', asset: t.address, extra: { name: t.eip712.name, version: t.eip712.version } };
})();
export const agent = createSyntheticSigner('facilitator-suite payer');

const flip = (sigHex) => { const b = hexToBytes(sigHex); b[10] ^= 0x01; return bytesToHex(b); };
const highS = (sigHex) => {
  const b = hexToBytes(sigHex);
  const s = N - bytesToBigInt(b.subarray(32, 64));
  b.set(bigIntToBytes(s, 32), 32);
  b[64] = b[64] === 27 ? 28 : 27;
  return bytesToHex(b);
};

export async function runFacilitatorSuite(mod) {
  const out = [];
  const world = (opts = {}) => {
    const f = mod.createMockFacilitator({ registry: REGISTRY, now: () => NOW });
    if (opts.fund !== false) { f.fund('eip155:8453', baseAccept.asset, agent.address, opts.fund ?? 10_000_000n); f.fund('eip155:10', opAccept.asset, agent.address, 10_000_000n); }
    return f;
  };
  const t = async (name, fn) => { try { const detail = await fn(); out.push({ name, ok: detail === true || detail === undefined, detail }); } catch (e) { out.push({ name, ok: false, detail: String(e && e.message) }); } };
  const P = (o = {}) => pay({ signer: agent, accept: baseAccept, nowMs: NOW, ...o });
  const refused = (r, reason) => r.isValid === false && (reason === undefined || r.invalidReason === reason);

  await t('a valid payment verifies', async () => { const f = world(); const p = P(); const v = await f.verify(p.payload, p.requirements); return v.isValid === true && v.payer === agent.address; });
  await t('settle moves the ledger and returns an unmistakably MOCK tx', async () => {
    const f = world(); const p = P(); const s = await f.settle(p.payload, p.requirements);
    return s.success === true && s.mock === true && s.transaction.startsWith('0x6d6f636b') && s.transaction.length === 66
      && f.balanceOf('eip155:8453', baseAccept.asset, baseAccept.payTo) === BigInt(baseAccept.amount)
      && f.balanceOf('eip155:8453', baseAccept.asset, agent.address) === 10_000_000n - BigInt(baseAccept.amount);
  });
  await t('REPLAY: the same authorization cannot settle twice, nor verify after it settled', async () => {
    const f = world(); const p = P();
    const s1 = await f.settle(p.payload, p.requirements); const s2 = await f.settle(p.payload, p.requirements); const v = await f.verify(p.payload, p.requirements);
    return s1.success === true && s2.success === false && s2.errorReason === 'invalid_exact_evm_nonce_already_used' && refused(v, 'invalid_exact_evm_nonce_already_used')
      && f.balanceOf('eip155:8453', baseAccept.asset, baseAccept.payTo) === BigInt(baseAccept.amount);
  });
  await t('REPLAY: a nonce marked as spent elsewhere is refused', async () => {
    const f = world(); const nonce = nonce32(); const p = P({ nonce }); f.spend('eip155:8453', baseAccept.asset, agent.address, nonce);
    return refused(await f.verify(p.payload, p.requirements), 'invalid_exact_evm_nonce_already_used');
  });
  await t('EXPIRY: an authorization whose validBefore has passed is refused', async () => { const f = world(); const p = P({ timeoutSec: -1 }); return refused(await f.verify(p.payload, p.requirements), 'invalid_exact_evm_payload_authorization_valid_before'); });
  await t('EXPIRY: one that expires inside the clock-skew window is refused too', async () => { const f = world(); const p = P({ timeoutSec: 3 }); return refused(await f.verify(p.payload, p.requirements), 'invalid_exact_evm_payload_authorization_valid_before'); });
  await t('a not-yet-valid authorization (validAfter in the future) is refused', async () => {
    const f = world(); const p = P(); p.payload.payload.authorization.validAfter = String(Math.floor(NOW / 1000) + 600);
    return refused(await f.verify(p.payload, p.requirements), 'invalid_exact_evm_payload_authorization_valid_after');
  });
  await t('WRONG NETWORK: payload says one chain, requirements another', async () => {
    const f = world(); const p = P(); const req = { ...p.requirements, network: 'eip155:10' };
    return refused(await f.verify(p.payload, req), 'invalid_network');
  });
  await t('WRONG NETWORK: a network the facilitator does not support', async () => {
    const f = world(); const p = P(); p.payload.accepted.network = 'eip155:424242'; const req = { ...p.requirements, network: 'eip155:424242' };
    return refused(await f.verify(p.payload, req), 'invalid_network');
  });
  await t('WRONG CHAIN SIGNATURE: signed for Base\'s domain but presented on Optimism → signature invalid', async () => {
    const f = world();
    const signedForBase = P(); // authorization + signature over Base's EIP-712 domain
    const asOp = { ...signedForBase.payload, accepted: { ...signedForBase.payload.accepted, network: 'eip155:10', asset: opAccept.asset } };
    const req = { ...signedForBase.requirements, network: 'eip155:10', asset: opAccept.asset, extra: opAccept.extra };
    return refused(await f.verify(asOp, req), 'invalid_exact_evm_payload_signature');
  });
  await t('ZERO BALANCE: a payer with nothing is refused (and nothing moves)', async () => {
    const f = world({ fund: false }); const p = P();
    return refused(await f.verify(p.payload, p.requirements), 'invalid_exact_evm_insufficient_balance') && (await f.settle(p.payload, p.requirements)).success === false && f.settlements().length === 0;
  });
  await t('INSUFFICIENT BALANCE: one unit short is refused', async () => { const f = world({ fund: BigInt(baseAccept.amount) - 1n }); const p = P(); return refused(await f.verify(p.payload, p.requirements), 'invalid_exact_evm_insufficient_balance'); });
  await t('TOKEN MISMATCH: an asset the registry does not list on that network is refused', async () => {
    const f = world(); const p = P(); const req = { ...p.requirements, asset: '0x' + '22'.repeat(20) }; p.payload.accepted.asset = req.asset;
    return refused(await f.verify(p.payload, req), 'invalid_exact_evm_asset_unsupported');
  });
  await t('TOKEN MISMATCH: the payload\'s asset must equal the requirements\' asset', async () => {
    const f = world(); const p = P(); p.payload.accepted.asset = opAccept.asset; return refused(await f.verify(p.payload, p.requirements));
  });
  await t('AMOUNT: a signed value different from the price is refused (below and above)', async () => {
    const f = world();
    const lo = P({ amount: BigInt(baseAccept.amount) - 1n }); const hi = P({ amount: BigInt(baseAccept.amount) + 1n });
    return refused(await f.verify(lo.payload, lo.requirements), 'invalid_exact_evm_payload_authorization_value')
      && refused(await f.verify(hi.payload, hi.requirements), 'invalid_exact_evm_payload_authorization_value');
  });
  await t('RECIPIENT: paying anyone other than the required payTo is refused', async () => {
    const f = world(); const p = P({ to: createSyntheticSigner('someone else').address });
    return refused(await f.verify(p.payload, p.requirements), 'invalid_exact_evm_payload_recipient_mismatch');
  });
  await t('SIGNATURE: a tampered signature is refused', async () => { const f = world(); const p = P(); p.payload.payload.signature = flip(p.payload.payload.signature); return refused(await f.verify(p.payload, p.requirements), 'invalid_exact_evm_payload_signature'); });
  await t('SIGNATURE: a signature by a different key is refused', async () => {
    const f = world(); const p = P(); const other = P({ signer: createSyntheticSigner('another payer') });
    p.payload.payload.signature = other.payload.payload.signature; return refused(await f.verify(p.payload, p.requirements), 'invalid_exact_evm_payload_signature');
  });
  await t('SIGNATURE: a malleable high-s twin is refused (FiatToken-style strict low-s)', async () => {
    const f = world(); const p = P(); p.payload.payload.signature = highS(p.payload.payload.signature); return refused(await f.verify(p.payload, p.requirements), 'invalid_exact_evm_payload_signature');
  });
  await t('EIP-712 domain: requirements.extra that differ from the registry\'s token domain are refused', async () => {
    const f = world(); const p = P(); return refused(await f.verify(p.payload, { ...p.requirements, extra: { name: 'USD Coin', version: '1' } }), 'invalid_exact_evm_extra_mismatch');
  });
  await t('x402 v1 wire shape (the one PayAI settled) works through the registry\'s alias, and an unknown alias is refused', async () => {
    const f = world(); const p = P({ version: 1 });
    const ok = (await f.verify(p.payload, p.requirements)).isValid === true;
    const bad = { ...p.payload, network: 'not-a-network' };
    return ok && refused(await f.verify(bad, { ...p.requirements, network: 'not-a-network' }), 'invalid_network');
  });
  await t('GARBAGE NEVER THROWS and never passes: null, numbers, strings, arrays, truncated and mistyped payloads', async () => {
    const f = world(); const p = P();
    const junk = [null, undefined, 42, 'x', [], {}, { x402Version: 2 }, { x402Version: 3 }, { ...p.payload, payload: null }, { ...p.payload, accepted: 'x' },
      { ...p.payload, payload: { signature: 1, authorization: {} } }, { ...p.payload, payload: { ...p.payload.payload, authorization: { ...p.payload.payload.authorization, value: -5 } } },
      { ...p.payload, payload: { ...p.payload.payload, authorization: { ...p.payload.payload.authorization, nonce: '0x12' } } }];
    for (const j of junk) for (const r of [p.requirements, null, 7, {}]) {
      const v = await f.verify(j, r); const s = await f.settle(j, r);
      if (v.isValid !== false || s.success !== false) return false;
    }
    return f.settlements().length === 0;
  });
  await t('supported() lists v2 networks and the registry\'s v1 aliases', async () => {
    const f = world(); const s = await f.supported();
    return s.kinds.some((k) => k.x402Version === 2 && k.network === 'eip155:8453') && s.kinds.some((k) => k.x402Version === 1 && k.network === 'base') && s.mock === true;
  });
  return out;
}
