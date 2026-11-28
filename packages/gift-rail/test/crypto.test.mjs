// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// Crypto foundation: Keccak-256, EIP-55, secp256k1 ecrecover, EIP-191, EIP-712/EIP-3009, fork-wallet/0.1.
// Every expected value comes from an INDEPENDENT implementation (ethers + pycryptodome + noble, see tools/dev-gen-vectors.mjs)
// or is a published constant (keccak256("") …, EIP-55's own examples). Negative and mutation cases included.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { keccak256, keccak256Hex } from '../src/keccak.mjs';
import { bytesToHex, hexToBytes, utf8, fromBase64, toBase64 } from '../src/bytes.mjs';
import { toChecksumAddress, isChecksumAddress, isAddress, isPlausibleAccount } from '../src/address.mjs';
import { N, GX, GY, P, isOnCurve, mulBase, mulPoint, recoverAddress, parseSignature, recoverPublicKey } from '../src/secp256k1.mjs';
import { hashTypedData, domainSeparator, eip3009Digest, TRANSFER_WITH_AUTHORIZATION_TYPE, buildTransferWithAuthorizationTypedData } from '../src/eip712.mjs';
import { personalMessageHash, recoverPersonalSign, canonicalStatement, parseStatement, verifyOwnerManifest, resolveRecipients, payableAddress, proposedAddress, recipientKeyFor } from '../src/wallets.mjs';
import { selector, SIG, transferCalldata, decodeTransferCalldata, decodeString, encodeString, decodeUint, encodeUint } from '../src/evm.mjs';
import { createSyntheticSigner } from '../src/demo-wallet.mjs';
import { loadMutant } from './helpers/mutate.mjs';
import { signedManifest, owner, other } from './helpers/synthetic.mjs';

const V = JSON.parse(readFileSync(new URL('./fixtures/vectors.json', import.meta.url), 'utf8'));
const pubToXY = (hex) => ({ x: BigInt('0x' + hex.slice(4, 68)), y: BigInt('0x' + hex.slice(68, 132)) });

test('keccak256: published constants + independent vectors (ethers & pycryptodome agree)', () => {
  assert.equal(keccak256Hex(''), '0xc5d2460186f7233c927e7db2dcc703c0e500b653ca82273b7bfad8045d85a470'); // Keccak-256 of the empty string (NOT SHA3-256's a7ffc6…)
  assert.notEqual(keccak256Hex(''), '0xa7ffc6f8bf1ed76651c14756a061d662f580ff4de43b49fa82d80a4b80f8434a');
  assert.equal(keccak256Hex('abc'), '0x4e03657aea45a94fc7d47ba826c8d667c0d1e6e33a64a036ec44f58fa12d6c45');
  assert.equal(keccak256Hex('Transfer(address,address,uint256)'), '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef'); // the ERC-20 Transfer topic
  assert.equal(V.keccak_cross_checked_with, 'pycryptodome');
  for (const k of V.keccak) assert.equal(keccak256Hex(k.utf8), k.hash, 'keccak vector ' + k.id);
});

test('keccak256: rate-boundary lengths (135/136/137/272) and byte input', () => {
  for (const id of ['len135', 'len136', 'len137', 'len272']) {
    const v = V.keccak.find((k) => k.id === id);
    assert.equal(bytesToHex(keccak256(utf8(v.utf8))), v.hash);
  }
  assert.throws(() => keccak256(123), TypeError);
});

test('EIP-55: the four spec vectors, case-insensitive round trip, and corrupted checksums are refused', () => {
  for (const a of V.eip55.spec_vectors) {
    assert.equal(toChecksumAddress(a.toLowerCase()), a);
    assert.equal(toChecksumAddress(a.toUpperCase().replace('0X', '0x')), a);
    assert.ok(isChecksumAddress(a));
    assert.ok(isAddress(a, { requireChecksum: true }));
  }
  const a = V.eip55.spec_vectors[0];
  const i = a.search(/[a-f]/i, 4);
  const flipped = a.slice(0, i) + (a[i] === a[i].toUpperCase() ? a[i].toLowerCase() : a[i].toUpperCase()) + a.slice(i + 1);
  assert.ok(!isChecksumAddress(flipped), 'one flipped letter must break the checksum');
  assert.ok(!isAddress(flipped), 'mixed case with a bad checksum is not an address');
  assert.ok(isAddress(a.toLowerCase()), 'all-lowercase carries no checksum and is accepted unless requireChecksum');
  assert.ok(!isAddress(a.toLowerCase(), { requireChecksum: true }));
  for (const bad of ['', '0x', '0x12', a.slice(0, -1), a + '0', 'x'.repeat(42), null, undefined, 42]) assert.ok(!isAddress(bad), String(bad));
  assert.throws(() => toChecksumAddress('0x12'), TypeError);
  for (const s of V.eip55.synthetic) assert.ok(isChecksumAddress(s));
});

test('secp256k1: curve facts — G on curve, n·G = ∞, 1·G and 2·G match published points', () => {
  assert.ok(isOnCurve({ x: GX, y: GY }));
  assert.equal(P, 2n ** 256n - 2n ** 32n - 977n);
  assert.equal(mulBase(N), null, 'n·G must be the point at infinity');
  assert.deepEqual(mulBase(1n), { x: GX, y: GY });
  assert.deepEqual(mulBase(1n), pubToXY(V.generator_pubkey));
  assert.deepEqual(mulBase(2n), pubToXY(V.two_g_pubkey));
  assert.equal(mulBase(2n).x, 0xc6047f9441ed7d6d3045406e95c07cd85c778e4b8cef3ca7abac09b95c709ee5n, 'published 2G x-coordinate');
  assert.deepEqual(mulPoint(mulBase(3n), 5n), mulBase(15n));
});

test('EIP-191 personal_sign: recover the signer for every independent vector', () => {
  for (const p of V.personal_sign) {
    assert.equal(bytesToHex(personalMessageHash(p.message)), p.message_hash.toLowerCase(), 'message hash for ' + JSON.stringify(p.message).slice(0, 20));
    assert.equal(recoverPersonalSign(p.message, p.signature), p.signer);
  }
});

test('EIP-191 · GIFT-8: the high-s twin recovers the SAME signer at the raw ecrecover level (malleability), but personal_sign recovery refuses it', () => {
  for (const p of V.personal_sign) {
    assert.equal(p.recovered_by_noble, p.signer, 'noble agrees the high-s twin is the same signer');
    assert.equal(toChecksumAddress(recoverAddress(personalMessageHash(p.message), p.high_s_twin)), p.signer, 'raw ecrecover is lenient by default (it is the building block)');
    assert.throws(() => recoverAddress(personalMessageHash(p.message), p.high_s_twin, { strictLowS: true }), /upper half/);
    assert.throws(() => recoverPersonalSign(p.message, p.high_s_twin), /upper half/, 'recoverPersonalSign is LOW-S ONLY: one statement, one valid signature string');
    assert.equal(recoverPersonalSign(p.message, p.signature), p.signer, 'the wallet\'s own (low-s) signature still verifies');
  }
});

test('ecrecover refuses malformed signatures and never "recovers" a different message to the same signer', () => {
  const p = V.personal_sign[0];
  assert.notEqual(recoverPersonalSign(p.message + '!', p.signature), p.signer);
  const bytes = hexToBytes(p.signature);
  assert.throws(() => parseSignature(bytes.subarray(0, 64)), /65 bytes/);
  const badV = Uint8Array.from(bytes); badV[64] = 29;
  assert.throws(() => parseSignature(badV), /v must be/);
  const zeroR = Uint8Array.from(bytes); zeroR.fill(0, 0, 32);
  assert.throws(() => recoverPersonalSign(p.message, bytesToHex(zeroR)), /out of range/);
  const zeroS = Uint8Array.from(bytes); zeroS.fill(0, 32, 64);
  assert.throws(() => recoverPersonalSign(p.message, bytesToHex(zeroS)), /out of range/);
  assert.throws(() => recoverPublicKey(new Uint8Array(31), 1n, 1n, 0), /32 bytes/);
  assert.throws(() => recoverPublicKey(new Uint8Array(32), 1n, 1n, 2), /recovery id/);
  assert.throws(() => recoverPersonalSign(p.message, '0x1234'), /65 bytes/);
});

test('synthetic signer: addresses match ethers; its signatures verify through OUR recover and are low-s', () => {
  V.keys.forEach((k) => {
    const s = createSyntheticSigner(k.seed);
    assert.equal(s.address, k.address);
    for (const m of ['hello', 'ʻohana 🌺', 'x'.repeat(500)]) {
      const sig = s.personalSign(m);
      assert.equal(recoverPersonalSign(m, sig), s.address);
      assert.doesNotThrow(() => recoverAddress(personalMessageHash(m), sig, { strictLowS: true }));
    }
  });
  assert.equal(createSyntheticSigner('a').signDigest(new Uint8Array(32).fill(7)), createSyntheticSigner('a').signDigest(new Uint8Array(32).fill(7)), 'deterministic');
});

test('EIP-712 / EIP-3009: type hash, domain separators, digests and recovered signers match ethers', () => {
  assert.equal(keccak256Hex(TRANSFER_WITH_AUTHORIZATION_TYPE), V.twa_typehash);
  assert.equal(V.twa_typehash, '0x7c7c6cdb67a18743f49ec6fa9b35f50d52ed05cbed4cc592e13b44501c1a2267'); // FiatToken's TRANSFER_WITH_AUTHORIZATION_TYPEHASH
  for (const v of V.eip3009) {
    assert.equal(bytesToHex(domainSeparator(v.domain)), v.domain_separator.toLowerCase());
    assert.equal(bytesToHex(eip3009Digest({ domain: v.domain, message: v.message })), v.digest.toLowerCase());
    assert.equal(toChecksumAddress(recoverAddress(eip3009Digest({ domain: v.domain, message: v.message }), v.signature, { strictLowS: v.low_s })), v.signer);
  }
});

test('EIP-712: the domain binds the chain — the same message on another chain has another digest and another signer', () => {
  const v = V.eip3009[0];
  const d2 = { ...v.domain, chainId: 10 };
  assert.notEqual(bytesToHex(eip3009Digest({ domain: d2, message: v.message })), v.digest.toLowerCase());
  assert.notEqual(toChecksumAddress(recoverAddress(eip3009Digest({ domain: d2, message: v.message }), v.signature)), v.signer);
  const d3 = { ...v.domain, verifyingContract: V.eip3009[2].domain.verifyingContract };
  assert.notEqual(bytesToHex(eip3009Digest({ domain: d3, message: v.message })), v.digest.toLowerCase(), 'the verifying contract is bound too');
});

test('EIP-712 generic encoder: nested structs, arrays, bool, bytes, string, uint64 (the "Mail" shape)', () => {
  const m = V.eip712_mail;
  assert.equal(bytesToHex(hashTypedData({ types: m.types, primaryType: m.primaryType, domain: m.domain, message: m.message })), m.digest.toLowerCase());
  assert.throws(() => hashTypedData({ types: m.types, primaryType: m.primaryType, domain: m.domain, message: { ...m.message, n: '18446744073709551616' } }), /out of range/);
  assert.throws(() => hashTypedData({ types: { T: [{ name: 'a', type: 'fixed128x18' }] }, primaryType: 'T', domain: {}, message: { a: 1 } }), /unsupported/);
});

test('typed-data builder produces the exact JSON shape eth_signTypedData_v4 expects', () => {
  const v = V.eip3009[0];
  const td = buildTransferWithAuthorizationTypedData({ domain: v.domain, message: v.message });
  assert.equal(td.primaryType, 'TransferWithAuthorization');
  assert.deepEqual(td.types.EIP712Domain.map((f) => f.name), ['name', 'version', 'chainId', 'verifyingContract']);
  assert.deepEqual(td.types.TransferWithAuthorization.map((f) => f.name), ['from', 'to', 'value', 'validAfter', 'validBefore', 'nonce']);
  assert.equal(typeof td.domain.chainId, 'number');
  for (const k of ['value', 'validAfter', 'validBefore']) assert.equal(typeof td.message[k], 'string');
  assert.equal(bytesToHex(hashTypedData(td)), v.digest.toLowerCase());
});

test('ABI helpers: selectors are derived from signatures (known constants), calldata round-trips', () => {
  assert.equal(selector(SIG.transfer), '0xa9059cbb');
  assert.equal(selector(SIG.balanceOf), '0x70a08231');
  assert.equal(selector(SIG.symbol), '0x95d89b41');
  assert.equal(selector(SIG.decimals), '0x313ce567');
  assert.equal(selector(SIG.totalSupply), '0x18160ddd');
  assert.equal(selector(SIG.name), '0x06fdde03');
  assert.equal(selector(SIG.domainSeparator), '0x3644e515');
  const to = V.keys[1].address;
  const cd = transferCalldata(to, 12345n);
  assert.deepEqual(decodeTransferCalldata(cd), { to: to.toLowerCase(), amount: 12345n });
  assert.equal(decodeTransferCalldata(cd.slice(0, -2)), null);
  assert.equal(decodeTransferCalldata('0xdeadbeef'), null);
  assert.equal(decodeString(encodeString('USD Coin')), 'USD Coin');
  assert.equal(decodeString(encodeString('')), '');
  assert.equal(decodeUint(encodeUint(2n ** 200n)), 2n ** 200n);
  assert.throws(() => decodeUint('0x01'), /32-byte/);
  assert.equal(fromBase64(toBase64('ʻohana 🌺 {"a":1}')), 'ʻohana 🌺 {"a":1}');
});

// ---------------------------------------------------------------------------------------------------------------------
// fork-wallet/0.1
// ---------------------------------------------------------------------------------------------------------------------
const FW = V.fork_wallet;
const NN = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;
// (r, N−s, v⊕1): recovers to the same signer under plain ecrecover
const highSTwin = (sig) => { const b = hexToBytes(sig); const s2 = NN - BigInt('0x' + sig.slice(2 + 64, 2 + 128)); b.set(hexToBytes('0x' + s2.toString(16).padStart(64, '0')), 32); b[64] = b[64] === 27 ? 28 : b[64] === 28 ? 27 : b[64] ^ 1; return bytesToHex(b); };
const goodManifest = () => ({ protocol: 'fork-wallet/0.1', artist: FW.artist, origin: FW.origin, wallets: { evm: FW.evm }, statement: FW.statement, signature: FW.signature, scheme: 'eip191' });
const verify = (m, o = FW.origin) => verifyOwnerManifest(m, { origin: o, now: Date.parse('2026-11-28T12:00:00Z') });

test('fork-wallet: canonical statement is exactly five lines and round-trips', () => {
  assert.equal(canonicalStatement({ artist: FW.artist, origin: FW.origin, evm: FW.evm, signedAt: FW.signed_at }), FW.statement);
  assert.deepEqual(parseStatement(FW.statement), { artist: FW.artist, origin: FW.origin, evm: FW.evm, signedAt: FW.signed_at });
  assert.equal(FW.statement.split('\n').length, 5);
  for (const bad of [FW.statement + '\n', FW.statement.replace(/\n/g, '\r\n'), FW.statement.replace('Fork Wallet Protocol v0.1', 'Fork Wallet Protocol v0.2'), FW.statement.replace('I am', 'i am')]) {
    assert.throws(() => parseStatement(bad));
  }
  assert.throws(() => canonicalStatement({ artist: 'a\nb', origin: FW.origin, evm: FW.evm, signedAt: FW.signed_at }), /single line/);
  assert.throws(() => canonicalStatement({ artist: 'a', origin: FW.origin + '/', evm: FW.evm, signedAt: FW.signed_at }), /origin/);
  assert.throws(() => canonicalStatement({ artist: 'a', origin: FW.origin, evm: FW.evm.toLowerCase(), signedAt: FW.signed_at }), /checksummed/);
  assert.throws(() => canonicalStatement({ artist: 'a', origin: FW.origin, evm: FW.evm, signedAt: 'yesterday' }), /ISO-8601/);
  assert.throws(() => canonicalStatement({ artist: 'a', origin: 'http://example.org', evm: FW.evm, signedAt: FW.signed_at }), /https/);
});

test('fork-wallet: a genuine owner-signed manifest verifies; non-EVM wallets stay "proposed", never payable', () => {
  const r = verify({ ...goodManifest(), wallets: { evm: FW.evm, hedera: '0.0.1234567', solana: 'not an address' } });
  assert.equal(r.ok, true, r.reasons.join());
  assert.equal(r.signer, FW.signer);
  assert.deepEqual(r.unsigned, { hedera: '0.0.1234567' }, 'a malformed non-EVM string is dropped, a well-formed one is only proposed');
  const rec = resolveRecipients(r);
  assert.equal(rec.verified, true);
  assert.equal(payableAddress(rec, 'evm'), FW.evm);
  assert.equal(payableAddress(rec, 'tempo'), FW.evm, 'tempo is EVM-compatible: it pays the same signed address');
  assert.equal(payableAddress(rec, 'hedera'), null, 'the 0.1 signature does not cover Hedera: not payable');
  assert.equal(proposedAddress(rec, 'hedera'), '0.0.1234567');
  assert.equal(recipientKeyFor('tempo'), 'evm');
});

test('fork-wallet: every tamper is refused (fail closed) and gives a stable reason', () => {
  const cases = [
    ['bad_protocol', { protocol: 'fork-wallet/0.2' }],
    ['bad_scheme', { scheme: 'eip712' }],
    ['bad_evm_address', { wallets: { evm: FW.evm.toLowerCase() } }],
    ['bad_evm_address', { wallets: {} }],
    ['statement_mismatch', { statement: FW.statement.replace('Example Artist', 'Example Artisx') }],
    ['statement_mismatch', { wallets: { evm: V.keys[1].address } }],
    ['statement_mismatch', { artist: 'Someone Else' }],
    ['statement_mismatch', { statement: FW.statement + '\n' }],
    ['origin_mismatch', { origin: 'https://evil.example' }],
    ['bad_signature', { signature: '0x' + '00'.repeat(65) }],
    ['bad_signature', { signature: '0x1234' }],
    ['signer_mismatch', { signature: V.personal_sign.find((p) => p.key === 1).signature }],
    ['bad_signature', { signature: highSTwin(FW.signature) }],   // GIFT-8: same signer, different bytes — malleability, refused
  ];
  for (const [reason, patch] of cases) {
    const r = verify({ ...goodManifest(), ...patch });
    assert.equal(r.ok, false, JSON.stringify(patch));
    assert.deepEqual(r.reasons, [reason], JSON.stringify(patch).slice(0, 60));
    assert.deepEqual(resolveRecipients(r), { evm: null, proposed: {}, verified: false });
  }
  for (const junk of [null, undefined, 'x', 3, [], {}]) assert.equal(verify(junk).ok, false);
});

test('fork-wallet: a signature made for one site is worthless on another (cross-site replay)', () => {
  const m = goodManifest();
  assert.equal(verify(m, 'https://example.org').ok, true);
  assert.deepEqual(verify(m, 'https://example.com').reasons, ['origin_mismatch']);
  assert.deepEqual(verify(m, 'https://example.org:8443').reasons, ['origin_mismatch']);
  assert.deepEqual(verify(m, 'https://example.org/').reasons, ['bad_expected_origin']);
  assert.deepEqual(verifyOwnerManifest(m, { origin: undefined }).reasons, ['bad_expected_origin']);
  assert.deepEqual(verifyOwnerManifest(m, {}).reasons, ['bad_expected_origin']);
  // the manifest's own (unsigned) `origin` field must never be trusted over the signed statement
  assert.deepEqual(verify({ ...m, origin: 'https://example.com' }, 'https://example.com').reasons, ['origin_mismatch']);
});

test('fork-wallet: timestamps from the far future are refused; the synthetic signer round-trips through the same checks', () => {
  const s = owner();
  const future = signedManifest({ signer: s, origin: 'https://example.org', signedAt: '2030-01-01T00:00:00Z' });
  assert.deepEqual(verifyOwnerManifest(future, { origin: 'https://example.org', now: Date.parse('2026-11-28T00:00:00Z') }).reasons, ['future_timestamp']);
  const ok = signedManifest({ signer: s, origin: 'http://127.0.0.1:18431' });
  assert.equal(verifyOwnerManifest(ok, { origin: 'http://127.0.0.1:18431' }).ok, true);
  const wrongKey = signedManifest({ signer: other(), origin: 'https://example.org' });
  assert.equal(verifyOwnerManifest({ ...wrongKey, wallets: { evm: s.address } }, { origin: 'https://example.org' }).ok, false);
});

test('MUTATION: wallets.mjs without the origin binding / signer check would be caught by the tamper suite', async () => {
  const suite = (mod) => {
    const r = [];
    const run = (name, fn) => { try { r.push({ name, ok: fn() }); } catch { r.push({ name, ok: false }); } };
    const v = (m, o = FW.origin) => mod.verifyOwnerManifest(m, { origin: o, now: Date.parse('2026-11-28T12:00:00Z') });
    const bare = () => { const m = goodManifest(); delete m.origin; return m; }; // only the SIGNED statement carries the origin
    run('genuine verifies', () => v(bare()).ok === true);
    run('wrong origin refused', () => v(bare(), 'https://example.com').ok === false);
    run('foreign signer refused', () => v({ ...goodManifest(), signature: V.personal_sign.find((p) => p.key === 1).signature }).ok === false);
    run('tampered statement refused', () => v({ ...goodManifest(), statement: FW.statement.replace('Example Artist', 'Example Artisx') }).ok === false);
    return r;
  };
  const real = await import('../src/wallets.mjs');
  assert.deepEqual(suite(real).filter((r) => !r.ok), [], 'the real module passes its own suite');
  const noOrigin = await loadMutant('src/wallets.mjs', [['if (stated.origin !== expectedOrigin) return fail(\'origin_mismatch\');', '']]);
  assert.ok(suite(noOrigin).some((r) => !r.ok), 'dropping the origin check must be detected');
  const noSigner = await loadMutant('src/wallets.mjs', [['if (!sameAddress(signer, wallets.evm)) return fail(\'signer_mismatch\');', '']]);
  assert.ok(suite(noSigner).some((r) => !r.ok), 'dropping the signer check must be detected');
});

test('plausible non-EVM account formats (format only — they never prove ownership)', () => {
  assert.ok(isPlausibleAccount('hedera', '0.0.1234567'));
  assert.ok(!isPlausibleAccount('hedera', '0.0'));
  assert.ok(!isPlausibleAccount('hedera', '0.0.1234567; drop table'));
  assert.ok(isPlausibleAccount('sui', '0x' + 'ab'.repeat(32)));
  assert.ok(!isPlausibleAccount('sui', '0x' + 'ab'.repeat(31)));
  assert.ok(isPlausibleAccount('evm', V.eip55.spec_vectors[0]));
  assert.ok(!isPlausibleAccount('evm', V.eip55.spec_vectors[0].toLowerCase()), 'EVM recipients must be checksummed');
  assert.ok(!isPlausibleAccount('narnia', 'x'));
});
