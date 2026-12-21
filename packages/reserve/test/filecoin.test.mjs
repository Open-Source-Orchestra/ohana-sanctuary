// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// The Filecoin storage adapter (src/adapters/storage-filecoin.mjs) against an in-process FAKE Synapse client (helpers/fake-synapse.mjs) that speaks the documented
// shapes and fails closed (no approval → InsufficientAllowanceError, no funds → InsufficientAvailableFundsError, unknown piece → DownloadPieceError 404, a size
// outside 127 B … 68,182,605,824 B → InvalidUploadSizeError); the owner-signed consent gate (every refusal before a byte is sent); calibration by default and
// the mainnet double lock (laws L16/L19); the PieceCID v2 parser held to FRC-0069's own vectors; the whole Reserve resting onto filecoin + mem and waking from the
// Filecoin copy ALONE with a chain that verifies; a tampered Filecoin-only copy quarantines (spec §8); index persistence; mutation twins.
// No network: nothing here touches calibration or mainnet. tools/filecoin-live.mjs (behind OHANA_LIVE=1) is the only path to a real network, and it is not run by tests.
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import { cp, mkdir, readFile, symlink, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  createFilecoinStorage, signFilecoinConsent, checkFilecoinConsent, filecoinConsentCanonical, assertFilecoinNetwork, describeFilecoinCopies,
  FILECOIN_CONSENT_SPEC, FILECOIN_NETWORKS, MIN_UPLOAD_SIZE, MAX_UPLOAD_SIZE, MAINNET_REFUSED,
} from '../src/adapters/storage-filecoin.mjs';
import { parsePieceCidV2, pieceCidClaimsSize, readUvarint, pieceCidOf, fr32Pad, zeroPieceRoot } from '../src/piece-cid.mjs';
import { signConsent as signSwarmConsent, createSwarmStorage } from '../src/adapters/storage-swarm.mjs';
import { cidOfBytes, base32Encode } from '../src/cid.mjs';
import { classify, makeSource } from '../src/copies.mjs';
import { createMemStorage, createCountingStorage } from '../src/index.mjs';
import { realCapsule } from '../src/capsule-bridge.mjs';
import { generateOwnerKeys } from '../src/capsule-bridge.mjs';
import { startFakeSynapse, fakePieceCid, wrongRootPieceCid } from './helpers/fake-synapse.mjs';
import { startFakeBee } from './helpers/fake-bee.mjs';
import { closeWorld, makeWorld, wakeA } from './helpers/world.mjs';
import { makeTmp, cleanupAfterAll } from './helpers/tmp.mjs';

cleanupAfterAll();
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const AGENT = 'agent-ref-test-0001';
const CAL = 'calibration';
const worlds = []; const bees = [];
after(async () => { for (const w of worlds) await closeWorld(w); for (const b of bees) await b.close(); });

function owner() { const o = generateOwnerKeys(); return { publicKey: o.publicKey, secretKey: o.secretKey }; }
function gateFor(keys, { agentRef = AGENT, choice = 'ciphertext-copy', chain = CAL, consent } = {}) {
  return { agentRef, choice, ownerPub: keys.publicKey, consent: consent === undefined ? signFilecoinConsent({ agentRef, chain, ownerKeys: keys }) : consent };
}
const rejectsCode = async (p, code) => { let e = null; try { await p; } catch (x) { e = x; } assert.ok(e, 'expected a refusal'); assert.equal(e.code, code, e.message); return e; };
const throwsCode = (fn, code) => { let e = null; try { fn(); } catch (x) { e = x; } assert.ok(e, 'expected a refusal'); assert.equal(e.code, code, e.message); return e; };
const obj = (n, fill = 7) => Buffer.alloc(n, fill);
const P = (rel = 'chunks/aa.chunk', agent = AGENT) => `capsules/${agent}/1-cap/${rel}`;

describe('piece-cid.mjs — PieceCID v2 parser held to FRC-0069\'s own test cases (https://github.com/filecoin-project/FIPs/blob/master/FRCs/frc-0069.md, CC0)', () => {
  test('every valid vector of the FRC parses to the padding, height and data size the FRC states', () => {
    const v = [
      ['bafkzcibcp4bdomn3tgwgrh3g532zopskstnbrd2n3sxfqbze7rxt7vqn7veigmy', 0, 127, 2], // payload of 0 bytes
      ['bafkzcibcpyba3vw24qoc65kvaeuvst5witskqqwpv6zrniwvsmq6hch6qsq6yly', 1, 126, 2], // 1, 64, 65 bytes of 0x01
      ['bafkzcibch4beda6pru25m2g5kbvsnsj3za7le45vcauwicz2wsmjs43q3dajkpy', 64, 63, 2],
      ['bafkzcibchybkmpf2ifpzvzxjq4hxunlb6hsgyy4tladusdjlvykymhwpdifkkny', 65, 62, 2],
      ['bafkzcibcaabdomn3tgwgrh3g532zopskstnbrd2n3sxfqbze7rxt7vqn7veigmy', 127, 0, 2], // 127 zeros
      ['bafkzcibcpybwiktap34inmaex4wbs6cghlq5i2j2yd2bb2zndn5ep7ralzphkdy', 128, 126, 3], // 128 zeros
      ['bafkzcibcaaces3nobte6ezpp4wqan2age2s5yxcatzotcvobhgcmv5wi2xh5mbi', 508, 0, 4], // 127×4: 0s, 1s, 2s, 3s
      ['bafkzcibcaac542av3szurbbscwuu3zjssvfwbpsvbjf6y3tukvlgl2nf5rha6pa', 1016, 0, 5], // 127×8
      ['bafkzcibd7abqlxticxolgseegik2stpfgkkuwyf6kufex3doorkvmzpjuxwe4dz4', 512, 504, 5], // 128×4 — a two-byte padding varint
      ['bafkzcibd64bqlxticxolgseegik2stpfgkkuwyf6kufex3doorkvmzpjuxwe4dz4', 513, 503, 5],
      ['bafkzcibcaapao7s73y24kcutaosvacpdjgfe5pw76ooefnyqw4ynr3d2y6x2mpq', 34_091_302_912, 0, 30], // the empty 32 GiB piece
      ['bafkzcibcaap6mqafu276g53zko4k23xzh4h4uecjwicbmvhsuqi7o4bhthhm4aq', 68_182_605_824, 0, 31], // the empty 64 GiB piece = the SDK's MAX_UPLOAD_SIZE
    ];
    for (const [s, size, padding, height] of v) {
      const r = parsePieceCidV2(s);
      assert.deepEqual([r.dataSize, r.padding, r.height, r.string], [size, padding, height, s], s);
      assert.match(r.root, /^[0-9a-f]{64}$/);
      assert.ok(pieceCidClaimsSize(s, size)); assert.ok(!pieceCidClaimsSize(s, size + 1));
    }
    assert.equal(parsePieceCidV2(v[11][0]).dataSize, MAX_UPLOAD_SIZE, 'the docs\' maximum upload is exactly the 64 GiB piece\'s data size');
    assert.equal(parsePieceCidV2({ toString: () => v[0][0] }).dataSize, 0, 'an SDK PieceCID object is read through its toString()');
  });
  test('the FRC\'s invalid vectors and other look-alikes are rejected (§ Validity)', () => {
    assert.throws(() => parsePieceCidV2('bafkzcibd7qbqlxticxolgseegik2stpfgkkuwyf6kufex3doorkvmzpjuxwe4dz4'), /smallest/, 'height 5 for data whose minimal height is 4');
    assert.throws(() => parsePieceCidV2('bafkzcibcaaa7ljp5iliwuibqe6mo63wtbglzwqyahursbwpq5dvjqmnje5m7wcy'), /at least 2/, 'height 1');
    assert.throws(() => parsePieceCidV2('baga6ea4seaqao7s73y24kcutaosvacpdjgfe5pw76ooefnyqw4ynr3d2y6x2mpq'), /raw/, 'a v1 (legacy) piece CID is not a v2');
    assert.throws(() => parsePieceCidV2('bafkreibm6jg3ux5qumhcn2b3flc3tyu6dmlb4xa7u5bf44yegnrjhc4yeq'), /0x1011/, 'a plain CIDv1 raw/sha2-256');
    assert.throws(() => parsePieceCidV2('Bafkzcibcp4bdomn3tgwgrh3g532zopskstnbrd2n3sxfqbze7rxt7vqn7veigmy'), /multibase/);
    assert.throws(() => parsePieceCidV2(42), /multibase/); assert.throws(() => parsePieceCidV2({}), /multibase/); assert.throws(() => parsePieceCidV2(null), /multibase/);
    const good = Buffer.from([0x01, 0x55, 0x91, 0x20, 0x22, 0x7f, 0x02, ...Buffer.alloc(32, 9)]);
    assert.equal(parsePieceCidV2('b' + base32Encode(good)).dataSize, 0);
    assert.throws(() => parsePieceCidV2('b' + base32Encode(Buffer.concat([good, Buffer.from([0])]))), /consume the rest/, 'trailing bytes');
    assert.throws(() => parsePieceCidV2('b' + base32Encode(Buffer.from([0x01, 0x55, 0x91, 0x20, 0x23, 0xff, 0x00, 0x02, ...Buffer.alloc(32)]))), /minimally/, 'a padding varint with a redundant zero byte');
    assert.throws(() => readUvarint(Buffer.alloc(10, 0x80), 0), /9 bytes/);
  });
  test('pieceCidOf (CommP: fr32 + sha256-trunc254 tree) reproduces EVERY payload case of the FRC, and the two empty-piece roots', () => {
    const seq = (n, f) => Buffer.from(Array.from({ length: n }, (_, i) => f(i)));
    const q = (i) => Math.floor(i / 127);
    const cases = [
      [Buffer.alloc(0), 'bafkzcibcp4bdomn3tgwgrh3g532zopskstnbrd2n3sxfqbze7rxt7vqn7veigmy'],
      [Buffer.alloc(1, 1), 'bafkzcibcpyba3vw24qoc65kvaeuvst5witskqqwpv6zrniwvsmq6hch6qsq6yly'],
      [Buffer.alloc(64, 1), 'bafkzcibch4beda6pru25m2g5kbvsnsj3za7le45vcauwicz2wsmjs43q3dajkpy'],
      [Buffer.alloc(65, 1), 'bafkzcibchybkmpf2ifpzvzxjq4hxunlb6hsgyy4tladusdjlvykymhwpdifkkny'],
      [Buffer.alloc(127), 'bafkzcibcaabdomn3tgwgrh3g532zopskstnbrd2n3sxfqbze7rxt7vqn7veigmy'],
      [Buffer.alloc(128), 'bafkzcibcpybwiktap34inmaex4wbs6cghlq5i2j2yd2bb2zndn5ep7ralzphkdy'],
      [seq(508, q), 'bafkzcibcaaces3nobte6ezpp4wqan2age2s5yxcatzotcvobhgcmv5wi2xh5mbi'],                                   // 127 × 0s, 1s, 2s, 3s
      [seq(1016, (i) => (i < 508 ? q(i) : 0)), 'bafkzcibcaac542av3szurbbscwuu3zjssvfwbpsvbjf6y3tukvlgl2nf5rha6pa'],          // … then 127 × 4 zeros
      [seq(512, (i) => (i < 508 ? q(i) : 0)), 'bafkzcibd7abqlxticxolgseegik2stpfgkkuwyf6kufex3doorkvmzpjuxwe4dz4'],
      [seq(513, (i) => (i < 508 ? q(i) : 0)), 'bafkzcibd64bqlxticxolgseegik2stpfgkkuwyf6kufex3doorkvmzpjuxwe4dz4'],
    ];
    for (const [bytes, want] of cases) assert.equal(pieceCidOf(bytes), want, `${bytes.length} bytes`);
    assert.equal(parsePieceCidV2('bafkzcibcaapao7s73y24kcutaosvacpdjgfe5pw76ooefnyqw4ynr3d2y6x2mpq').root, zeroPieceRoot(30), 'the empty 32 GiB piece');
    assert.equal(parsePieceCidV2('bafkzcibcaap6mqafu276g53zko4k23xzh4h4uecjwicbmvhsuqi7o4bhthhm4aq').root, zeroPieceRoot(31), 'the empty 64 GiB piece');
    assert.equal(fr32Pad(Buffer.alloc(127, 0xff)).toString('hex'), ('ff'.repeat(31) + '3f').repeat(4), 'four 254-bit runs, two zero bits on top of each field');
    assert.throws(() => fr32Pad(Buffer.alloc(100)), /127-byte blocks/);
  });
});

describe('the consent gate — the owner\'s yes, for THIS agent, on THIS chain; every other case refuses before a byte is sent', () => {
  test('checkFilecoinConsent: the one way through, and every refusal with its own reason', () => {
    const keys = owner(); const other = owner();
    const good = signFilecoinConsent({ agentRef: AGENT, chain: CAL, ownerKeys: keys });
    assert.equal(good.consent, FILECOIN_CONSENT_SPEC); assert.equal(good.network, 'filecoin'); assert.equal(good.chain, CAL);
    const ok = (over = {}) => checkFilecoinConsent({ record: good, ownerPub: keys.publicKey, agentRef: AGENT, choice: 'ciphertext-copy', chain: CAL, ...over });
    assert.equal(ok().ok, true);
    for (const choice of ['private', 'Ciphertext-Copy', 'public', undefined, null, '']) assert.equal(ok({ choice }).reason, 'choice_not_ciphertext_copy', String(choice));
    assert.equal(ok({ ownerPub: '' }).reason, 'owner_pub_missing', 'no trusted key → no verdict, never "trust whoever signed"');
    assert.equal(ok({ ownerPub: undefined }).reason, 'owner_pub_missing');
    assert.equal(ok({ record: undefined }).reason, 'consent_record_missing');
    assert.equal(ok({ record: [good] }).reason, 'consent_record_missing');
    assert.equal(ok({ record: { ...good, scope: 'everything' } }).reason, 'consent_record_malformed');
    assert.equal(ok({ record: signSwarmConsent({ agentRef: AGENT, artistChoice: 'public', ownerKeys: keys }) }).reason, 'consent_record_malformed', 'a Swarm consent is not a Filecoin consent');
    assert.equal(ok({ record: { ...good, network: 'swarm' } }).reason, 'consent_for_another_network');
    assert.equal(ok({ chain: 'mainnet' }).reason, 'consent_for_another_chain', 'a calibration yes is not a mainnet yes');
    assert.equal(ok({ agentRef: 'someone-else' }).reason, 'consent_for_another_agent');
    assert.equal(ok({ record: signFilecoinConsent({ agentRef: AGENT, chain: CAL, choice: 'private', ownerKeys: keys }) }).reason, 'consent_not_ciphertext_copy', 'a signed "private" is a signed no');
    assert.equal(ok({ ownerPub: other.publicKey }).reason, 'consent_not_by_owner');
    assert.equal(ok({ record: signFilecoinConsent({ agentRef: AGENT, chain: CAL, ownerKeys: other }) }).reason, 'consent_not_by_owner', 'a stranger\'s signature is not consent');
    assert.equal(ok({ record: { ...good, ts: '2099-01-01T00:00:00.000Z' } }).reason, 'consent_signature_invalid', 'one changed field breaks the signature');
    // flip one bit of the DECODED signature and re-encode: ALWAYS a different signature (`sig.slice(0, -2) + 'AA'` could equal the original — the swarm suite's ~1/15 flake)
    assert.equal(ok({ record: { ...good, sig: (() => { const b = Buffer.from(good.sig, 'base64url'); b[0] ^= 1; return b.toString('base64url'); })() } }).reason, 'consent_signature_invalid');
    assert.equal(ok({ record: { ...good, sig: 12 } }).reason, 'consent_signature_invalid');
    assert.equal(ok({ record: { ...good, sig: '!!not base64!!' } }).reason, 'consent_signature_invalid', 'a malformed signature is a refusal, never a throw');
    assert.ok(!filecoinConsentCanonical(good).includes(good.sig), 'the signature is over the record without itself');
    assert.throws(() => signFilecoinConsent({ agentRef: AGENT }), /owner key bundle/);
  });

  test('adapter: every refusal reaches the fake with ZERO calls; the gate is live — a choice flipped to private stops the NEXT write', async () => {
    const f = startFakeSynapse(); const keys = owner();
    const gate = gateFor(keys, { consent: null });
    const fc = createFilecoinStorage({ client: f.client, gate });
    const bytes = obj(300);
    await rejectsCode(fc.put(P(), bytes), 'consent_required');
    gate.consent = signFilecoinConsent({ agentRef: AGENT, chain: 'mainnet', ownerKeys: keys });
    const e1 = await rejectsCode(fc.put(P(), bytes), 'consent_required'); assert.match(e1.message, /consent_for_another_chain/);
    gate.consent = signFilecoinConsent({ agentRef: AGENT, chain: CAL, ownerKeys: keys }); gate.choice = 'private';
    const e2 = await rejectsCode(fc.put(P(), bytes), 'consent_required'); assert.match(e2.message, /choice_not_ciphertext_copy/);
    gate.choice = 'ciphertext-copy'; delete gate.agentRef;
    const e3 = await rejectsCode(fc.put(P(), bytes), 'consent_required'); assert.match(e3.message, /agent_ref_missing/);
    gate.agentRef = AGENT;
    await rejectsCode(fc.put(P('capsule.json', 'other-agent'), bytes), 'consent_required');
    await rejectsCode(fc.put('notes/plain.txt', bytes), 'ciphertext_only');
    await rejectsCode(fc.put('../capsules/x', bytes), 'path_escape');
    await rejectsCode(fc.put(P(), 'a string'), 'bad_bytes');
    assert.equal(f.calls.length, 0, 'nothing left the process');
    assert.equal(await fc.has(P()), false); assert.deepEqual(await fc.list(''), []); assert.equal(fc.uri(P()), `filecoin:pending/${P()}`);
    const r = await fc.put(P(), bytes);
    assert.equal(f.uploads().length, 1);
    assert.match(r.pieceCid, /^bafkzcib[a-z2-7]+$/); assert.equal(r.cid, cidOfBytes(bytes).cid); assert.equal(r.bytes, 300); assert.equal(r.complete, true); assert.equal(r.providerCopies, 2);
    gate.choice = 'private';
    await rejectsCode(fc.put(P('chunks/bb.chunk'), bytes), 'consent_required');
    assert.equal(f.uploads().length, 1, 'the flip stopped the next write');
    assert.match(fc.describe().consent, /^refused:choice_not_ciphertext_copy$/);
  });
});

describe('the adapter on the fake: round trip, the 127-byte floor, honest index, opaque uri, no delete, no metadata on chain', () => {
  test('put → get round trip; PieceCID claims the size sent; our CID beside it; uri, list, has, publicCopies, describe, place', async () => {
    const f = startFakeSynapse(); const keys = owner();
    const fc = createFilecoinStorage({ client: f.client, gate: gateFor(keys) });
    const bytes = Buffer.from('ciphertext bytes, as the capsule wrote them — long enough to clear the 127-byte floor of one Filecoin upload, by a comfortable margin, yes');
    assert.ok(bytes.length >= MIN_UPLOAD_SIZE);
    const r = await fc.put(P(), bytes);
    assert.equal(parsePieceCidV2(r.pieceCid).dataSize, bytes.length);
    assert.deepEqual(await fc.get(P()), bytes);
    assert.equal(fc.uri(P()), `filecoin:${r.pieceCid}#${r.cid}`);
    assert.ok(!fc.uri(P()).includes('provider-') && !fc.uri(P()).includes('http'), 'opaque: never a provider URL');
    assert.equal(await fc.has(P()), true); assert.deepEqual(await fc.list(`capsules/${AGENT}`), [P()]); assert.deepEqual(await fc.list(''), [P()]);
    assert.deepEqual(fc.publicCopies(), [{ path: P(), pieceCid: r.pieceCid, cid: r.cid, bytes: bytes.length }]);
    assert.equal(describeFilecoinCopies(fc)[0], `filecoin:${r.pieceCid}  cid:${r.cid}  ${bytes.length} B  ${P()}`);
    assert.deepEqual(fc.describe(), { adapter: 'filecoin', network: CAL, chain_id: 314159, agent_ref: AGENT, consent: 'granted', objects: 1 });
    assert.deepEqual(await fc.place(), { id: 'filecoin:calibration' });
    assert.deepEqual(f.uploads()[0].options, {}, 'no metadata, no piece metadata: those are public, on chain');
    assert.equal(typeof fc.delete, 'undefined'); assert.equal(typeof fc.remove, 'undefined');
    const e = fc.index[P()];
    assert.deepEqual(e.copies, [{ providerId: '1', dataSetId: '100', pieceId: '1', role: 'primary' }, { providerId: '2', dataSetId: '101', pieceId: '1', role: 'secondary' }], 'bigint ids become decimal strings (JSON-safe)');
    assert.equal(e.requested, 2); assert.equal(e.complete, true);
  });

  test('an object under 127 bytes (a capsule.sig is) is padded with zeros at the service and comes back EXACTLY as it went in', async () => {
    const f = startFakeSynapse(); const keys = owner();
    const fc = createFilecoinStorage({ client: f.client, gate: gateFor(keys) });
    for (const n of [0, 1, 58, 86, 126]) {
      const bytes = obj(n, 0x5a);
      const r = await fc.put(P(`chunks/small-${n}.chunk`), bytes);
      assert.equal(f.uploads().at(-1).bytes, MIN_UPLOAD_SIZE, 'the service saw 127 bytes');
      assert.equal(parsePieceCidV2(r.pieceCid).dataSize, MIN_UPLOAD_SIZE);
      assert.equal(fc.index[P(`chunks/small-${n}.chunk`)].padded_to, MIN_UPLOAD_SIZE);
      assert.deepEqual(await fc.get(P(`chunks/small-${n}.chunk`)), bytes, `${n} bytes round trip`);
    }
    const r127 = await fc.put(P('chunks/exact.chunk'), obj(127));
    assert.equal(fc.index[P('chunks/exact.chunk')].padded_to, undefined); assert.equal(parsePieceCidV2(r127.pieceCid).dataSize, 127);
    // a provider that hands back the padded piece with a non-zero tail: refused
    const key = fc.index[P('chunks/small-86.chunk')].pieceCid; const piece = f.pieces.get(key); piece.bytes = Buffer.from(piece.bytes); piece.bytes[126] = 1;
    await rejectsCode(fc.get(P('chunks/small-86.chunk')), 'integrity');
  });

  test('the fake fails closed like the service, and the adapter believes it: no approval, no funds, no provider, partial copies, odd answers', async () => {
    const keys = owner();
    const noApproval = startFakeSynapse({ approved: false });
    const a = createFilecoinStorage({ client: noApproval.client, gate: gateFor(keys) });
    assert.match((await rejectsCode(a.put(P(), obj(200)), 'put_failed')).message, /InsufficientAllowanceError/);
    assert.equal(await a.has(P()), false); assert.equal(noApproval.pieces.size, 0);
    const poor = startFakeSynapse({ funds: 0n });
    assert.match((await rejectsCode(createFilecoinStorage({ client: poor.client, gate: gateFor(keys) }).put(P(), obj(200)), 'put_failed')).message, /InsufficientAvailableFundsError/);
    const lonely = startFakeSynapse({ providers: 0 });
    assert.match((await rejectsCode(createFilecoinStorage({ client: lonely.client, gate: gateFor(keys) }).put(P(), obj(200)), 'put_failed')).message, /NoEndorsedProviderError/);
    // one provider when two were asked: stored and paid for, so it is recorded — and said honestly (complete: false)
    const one = startFakeSynapse({ providers: 1 });
    const fc = createFilecoinStorage({ client: one.client, gate: gateFor(keys) });
    const r = await fc.put(P(), obj(200));
    assert.equal(r.complete, false); assert.equal(r.providerCopies, 1); assert.equal(fc.index[P()].complete, false); assert.equal(fc.index[P()].requested, 2);
    const strict = createFilecoinStorage({ client: one.client, gate: gateFor(keys), minProviderCopies: 2 });
    assert.match((await rejectsCode(strict.put(P('chunks/x.chunk'), obj(200)), 'put_failed')).message, /1 provider copy committed, 2 required/);
    const three = startFakeSynapse({ providers: 3 });
    await createFilecoinStorage({ client: three.client, gate: gateFor(keys), copies: 3 }).put(P(), obj(200));
    assert.deepEqual(three.uploads()[0].options, { copies: 3 });
    // answers that do not add up are a put_failed, never a silent "stored"
    const answer = (res) => ({ chain: { id: 314159 }, storage: { upload: async () => res, download: async () => new Uint8Array(0) } });
    const bytes = obj(300);
    const real = fakePieceCid(bytes);
    for (const [why, res, re] of [
      ['no result', null, /no result/],
      ['no PieceCID', { size: 300, copies: [{ providerId: 1n, dataSetId: 1n, pieceId: 1n }] }, /no valid PieceCID/],
      ['a v1 piece CID', { pieceCid: 'baga6ea4seaqao7s73y24kcutaosvacpdjgfe5pw76ooefnyqw4ynr3d2y6x2mpq', copies: [] }, /no valid PieceCID/],
      ['a PieceCID for another size', { pieceCid: fakePieceCid(obj(301)), size: 300, copies: [{ providerId: 1n, dataSetId: 1n, pieceId: 1n }] }, /claims another size/],
      ['a size that is not the size sent', { pieceCid: real, size: 299, copies: [{ providerId: 1n, dataSetId: 1n, pieceId: 1n }] }, /reported size/],
      ['no copy', { pieceCid: real, size: 300, complete: true, copies: [] }, /0 provider copies committed/],
      ['a copy without ids', { pieceCid: real, size: 300, copies: [{ providerId: 1n }] }, /without provider/],
      ['a negative id', { pieceCid: real, size: 300, copies: [{ providerId: -1, dataSetId: 1n, pieceId: 1n }] }, /without provider/],
    ]) {
      const ad = createFilecoinStorage({ client: answer(res), gate: gateFor(keys) });
      assert.match((await rejectsCode(ad.put(P(), bytes), 'put_failed')).message, re, why);
      assert.equal(await ad.has(P()), false, why);
    }
    // a service that names bytes it does not hold (right size, wrong root): refused — and only `verifyPieceRoot: false` would believe it
    const liar = startFakeSynapse({ lieAboutRoot: true });
    const lied = createFilecoinStorage({ client: liar.client, gate: gateFor(keys) });
    assert.match((await rejectsCode(lied.put(P(), obj(300)), 'put_failed')).message, /not the one these bytes make/);
    assert.equal(await lied.has(P()), false);
    assert.equal((await createFilecoinStorage({ client: liar.client, gate: gateFor(keys), verifyPieceRoot: false }).put(P(), obj(300))).bytes, 300, 'the opt-out skips only the recomputation');
    // something that only looks like bytes is refused before any call (the 68,182,605,824-byte ceiling itself is too big to allocate in a test: it is pinned to FRC-0069's 64 GiB vector above)
    const big = startFakeSynapse();
    const fcb = createFilecoinStorage({ client: big.client, gate: gateFor(keys) });
    await rejectsCode(fcb.put(P(), { length: MAX_UPLOAD_SIZE + 1 }), 'bad_bytes');
    assert.equal(big.calls.length, 0);
  });

  test('downloads: unknown piece (404) → null so the Reserve tries the next copy; altered bytes → integrity; the SDK\'s own CID check → get_failed; not indexed → null with no call', async () => {
    const f = startFakeSynapse(); const keys = owner();
    const fc = createFilecoinStorage({ client: f.client, gate: gateFor(keys) });
    const bytes = obj(400, 3);
    const r = await fc.put(P(), bytes);
    assert.equal(await fc.get(P('chunks/never-put.chunk')), null); assert.equal(await fc.get('__proto__'), null, 'an inherited name is not an index entry');
    assert.equal(f.downloads().length, 0, 'not indexed → no request');
    f.flip(r.pieceCid);
    await rejectsCode(fc.get(P()), 'integrity');
    f.state.validate = true;
    assert.match((await rejectsCode(fc.get(P()), 'get_failed')).message, /DownloadPieceError/);
    f.drop(r.pieceCid);
    assert.equal(await fc.get(P()), null, '404 → null');
    const odd = { chain: { id: 314159 }, storage: { upload: f.client.storage.upload, download: async () => 'not bytes' } };
    const fco = createFilecoinStorage({ client: odd, gate: gateFor(keys), index: JSON.parse(JSON.stringify(fc.index)) });
    await rejectsCode(fco.get(P()), 'get_failed');
    const short = { chain: { id: 314159 }, storage: { upload: f.client.storage.upload, download: async () => new Uint8Array(399) } };
    await rejectsCode(createFilecoinStorage({ client: short, gate: gateFor(keys), index: JSON.parse(JSON.stringify(fc.index)) }).get(P()), 'integrity');
  });

  test('the index is plain JSON the owner keeps: written, read back, used by a NEW adapter; an edited entry is refused at start', async () => {
    const f = startFakeSynapse(); const keys = owner();
    const fc = createFilecoinStorage({ client: f.client, gate: gateFor(keys) });
    await fc.put(P('capsule.sig'), obj(86, 1)); await fc.put(P('chunks/c1.chunk'), obj(5000, 2));
    const file = join(await makeTmp('fc-index-'), 'filecoin-index.json');
    await writeFile(file, JSON.stringify(fc.index, null, 2) + '\n', { mode: 0o600 });
    const saved = JSON.parse(await readFile(file, 'utf8'));
    const again = createFilecoinStorage({ client: f.client, gate: gateFor(keys), index: saved });
    assert.deepEqual(await again.get(P('capsule.sig')), obj(86, 1)); assert.deepEqual(await again.get(P('chunks/c1.chunk')), obj(5000, 2));
    assert.deepEqual(await again.list(`capsules/${AGENT}/1-cap`), [P('capsule.sig'), P('chunks/c1.chunk')].sort());
    const edit = (path, change) => { const copy = JSON.parse(JSON.stringify(saved)); change(copy[path]); return copy; };
    for (const [why, idx] of [
      ['a CID that is not the sha-256\'s', edit(P('chunks/c1.chunk'), (e) => { e.cid = cidOfBytes(Buffer.from('x')).cid; })],
      ['a PieceCID of another size', edit(P('chunks/c1.chunk'), (e) => { e.pieceCid = fakePieceCid(obj(4999)); })],
      ['not a PieceCID', edit(P('chunks/c1.chunk'), (e) => { e.pieceCid = 'bafkreibm6jg3ux5qumhcn2b3flc3tyu6dmlb4xa7u5bf44yegnrjhc4yeq'; })],
      ['a negative size', edit(P('chunks/c1.chunk'), (e) => { e.bytes = -1; })],
      ['padding that does not fit', edit(P('capsule.sig'), (e) => { e.padded_to = 128; })],
      ['a small object that does not say it was padded', edit(P('capsule.sig'), (e) => { delete e.padded_to; })],
      ['an entry that is not an object', { [P()]: 'x' }],
      ['an escaping path', { '../x': saved[P('capsule.sig')] }],
    ]) assert.throws(() => createFilecoinStorage({ client: f.client, gate: gateFor(keys), index: idx }), (e) => ['bad_index', 'path_escape'].includes(e.code), why);
  });

  test('proof(base): every object indexed AND the account not in deficit → runway in whole days (an epoch is 30 s: 2,880 a day)', async () => {
    const keys = owner();
    const f = startFakeSynapse({ funds: 2880n * 7n * 1_000_000_000_000n + 11_000_000_000_000_000n * 2n });
    const fc = createFilecoinStorage({ client: f.client, gate: gateFor(keys) });
    assert.deepEqual(await fc.proof(`capsules/${AGENT}/1-cap`), { ok: false }, 'nothing indexed under the base');
    await fc.put(P('a.chunk'), obj(200)); await fc.put(P('b.chunk'), obj(200));
    assert.deepEqual(await fc.proof(`capsules/${AGENT}/1-cap`), { ok: true, runway_days: 7 });
    f.state.funds = 0n;
    assert.deepEqual(await fc.proof(`capsules/${AGENT}/1-cap`), { ok: false, runway_days: 0 }, 'in deficit: settlement has halted');
    const bare = { chain: { id: 314159 }, storage: { upload: f.client.storage.upload, download: f.client.storage.download } };
    assert.deepEqual(await createFilecoinStorage({ client: bare, gate: gateFor(keys), index: fc.index }).proof(`capsules/${AGENT}/1-cap`), { ok: true }, 'no payments reader: no runway claimed');
  });
});

describe('networks: calibration by default; mainnet only behind the double lock (laws L16/L19), re-checked at every write; the client must be on the chain it says', () => {
  test('construction refusals', () => {
    const keys = owner(); const cal = startFakeSynapse(); const main = startFakeSynapse({ chainId: 314 });
    assert.equal(createFilecoinStorage({ client: cal.client, gate: gateFor(keys) }).network, CAL, 'default network');
    assert.deepEqual(FILECOIN_NETWORKS, { calibration: 314159, mainnet: 314 });
    for (const [allowMainnet, env] of [[false, { OHANA_MAINNET: '1' }], [true, {}], [true, { OHANA_MAINNET: '0' }], [true, { OHANA_MAINNET: 1 }], [true, undefined], [true, null], ['yes', { OHANA_MAINNET: '1' }]]) {
      const e = throwsCode(() => createFilecoinStorage({ client: main.client, gate: gateFor(keys, { chain: 'mainnet' }), network: 'mainnet', allowMainnet, env }), 'mainnet_refused');
      assert.equal(e.message, MAINNET_REFUSED);
    }
    assert.doesNotThrow(() => createFilecoinStorage({ client: main.client, gate: gateFor(keys, { chain: 'mainnet' }), network: 'mainnet', allowMainnet: true, env: { OHANA_MAINNET: '1' } }));
    throwsCode(() => createFilecoinStorage({ client: main.client, gate: gateFor(keys) }), 'network_mismatch');
    throwsCode(() => createFilecoinStorage({ client: cal.client, gate: gateFor(keys), network: 'mainnet', allowMainnet: true, env: { OHANA_MAINNET: '1' } }), 'network_mismatch');
    throwsCode(() => createFilecoinStorage({ client: cal.client, gate: gateFor(keys), network: 'devnet' }), 'bad_adapter');
    throwsCode(() => assertFilecoinNetwork({ network: 'Mainnet' }), 'bad_adapter');
    throwsCode(() => createFilecoinStorage({ client: { storage: {} }, gate: {} }), 'bad_adapter');
    throwsCode(() => createFilecoinStorage({ client: { storage: { upload() {}, download() {} } }, gate: {} }), 'bad_adapter');
    throwsCode(() => createFilecoinStorage({ client: cal.client }), 'bad_adapter');
    throwsCode(() => createFilecoinStorage({ client: cal.client, gate: {}, copies: 0 }), 'bad_adapter');
    throwsCode(() => createFilecoinStorage({ client: cal.client, gate: {}, minProviderCopies: 0 }), 'bad_adapter');
    throwsCode(() => createFilecoinStorage({ client: cal.client, gate: {}, index: [] }), 'bad_adapter');
    assert.equal(cal.calls.length + main.calls.length, 0);
  });
  test('the lock is read again at every write: the environment the owner handed in says "0" now → the next mainnet write is refused, nothing sent', async () => {
    const keys = owner(); const main = startFakeSynapse({ chainId: 314 }); const env = { OHANA_MAINNET: '1' };
    const fc = createFilecoinStorage({ client: main.client, gate: gateFor(keys, { chain: 'mainnet' }), network: 'mainnet', allowMainnet: true, env });
    await fc.put(P(), obj(200));
    env.OHANA_MAINNET = '0';
    await rejectsCode(fc.put(P('chunks/2.chunk'), obj(200)), 'mainnet_refused');
    main.client.chain.id = 314159; env.OHANA_MAINNET = '1';
    await rejectsCode(fc.put(P('chunks/3.chunk'), obj(200)), 'network_mismatch');
    assert.equal(main.uploads().length, 1);
  });
  test('the adapter touches the client through exactly three calls, reads no environment of its own and imports nothing at run time (law-lint pins, like swarm\'s two routes)', async () => {
    const strip = (src) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`\\])\/\/.*$/gm, '$1');
    const code = strip(await readFile(join(ROOT, 'src/adapters/storage-filecoin.mjs'), 'utf8'));
    assert.equal((code.match(/client\.storage\.upload\(/g) ?? []).length, 1);
    assert.equal((code.match(/client\.storage\.download\(/g) ?? []).length, 1);
    assert.equal((code.match(/client\.payments\.accountSummary\(/g) ?? []).length, 1);
    assert.equal((code.match(/client\.[a-z]+\.[A-Za-z]+\(/g) ?? []).length, 3, 'no other call on the client');
    assert.ok(!/process\.env|\bimport\s*\(|\bfetch\b|synapse-sdk|viem/.test(code), 'no environment, no dynamic import, no network of its own, no SDK import');
  });
});

describe('the Reserve on filecoin + mem (spec §8 shapes): rest writes every ciphertext object with consent and wakes from the Filecoin copy ALONE; without consent it rests on mem', () => {
  const FREE = { prices: { in_per_mtok_cents: 0, out_per_mtok_cents: 0 } };
  async function world(gate, fake, extra = {}) {
    let fc;
    const w = await makeWorld({ plainKeys: true, openaiOptions: FREE, ...extra, storageOverride: () => { fc = createCountingStorage(createFilecoinStorage({ client: fake.client, gate }), { name: 'counting:filecoin' }); return extra.alone ? [fc] : [fc, createMemStorage({ id: 'mem-beside-filecoin' })]; } });
    worlds.push(w); w.fc = fc;
    gate.agentRef = w.ref; gate.ownerPub = w.ownerKeys.publicKey; gate.consent = signFilecoinConsent({ agentRef: w.ref, chain: CAL, ownerKeys: w.bundle.owner });
    return w;
  }
  test('with consent: every object of the capsule is on the fake, each PieceCID claims its size, a wake restores from Filecoin alone, the receipt chain verifies', async () => {
    const f = startFakeSynapse(); const gate = { choice: 'ciphertext-copy' };
    const w = await world(gate, f);
    const rest = await w.reserve.rest('aria');
    assert.ok(rest.copies.every((c) => c.ok), JSON.stringify(rest.copies));
    const copy = rest.copies.find((c) => c.adapter === 'counting:filecoin');
    assert.match(copy.uri, /^filecoin:bafkzcib[a-z2-7]+#bafkrei[a-z2-7]+$/); assert.ok(!copy.uri.includes('provider-'), 'opaque: never a provider URL');
    const inner = w.fc.inner;
    const objects = inner.publicCopies();
    assert.ok(objects.length >= 4, 'chunks + manifest.enc + capsule.sig + capsule.json');
    assert.ok(objects.some((o) => o.bytes < MIN_UPLOAD_SIZE), 'a capsule has objects under the 127-byte floor (capsule.sig at least) — the padding is needed');
    for (const o of objects) {
      const held = f.pieces.get(o.pieceCid);
      assert.ok(held, o.path);
      assert.equal(cidOfBytes(held.bytes.subarray(0, o.bytes)).cid, o.cid, 'the CID beside each PieceCID is the CID of what the service holds');
      assert.ok(o.path.startsWith(`capsules/${w.ref}/`));
    }
    const mem = w.storage[1]; for (const k of [...mem._files.keys()]) mem._files.delete(k);
    const out = await w.reserve.wake(wakeA(w, { session: 's-filecoin' }));
    assert.equal(out.receipt.wake.hydrate, 'project'); assert.ok(out.receipt.detail.restore.files_restored > 0);
    assert.ok(w.fc.gets().length > 0, 'the restore read from the filecoin adapter');
    assert.equal((await w.reserve.verifyChain('aria')).ok, true);
    const drill = await w.reserve.drill('aria', { kind: 'ciphertext' });
    assert.equal(drill.drill.kind, 'ciphertext');
    assert.ok(Number.isInteger(drill.copies.find((c) => c.adapter === 'counting:filecoin')?.runway_days ?? drill.drill.runway_days), 'the ciphertext drill reports the payer\'s runway from proof()');
    assert.equal(JSON.stringify(w.reserve.publicView()).includes(w.ref), false, 'the public view names no agent_ref');
  });
  test('without consent: the Filecoin copy is put_failed, no call reached the fake, and the Reserve still rests on the copy that is allowed', async () => {
    const f = startFakeSynapse(); const gate = { choice: 'private' };
    const w = await world(gate, f);
    const rest = await w.reserve.rest('aria');
    const c = rest.copies.find((x) => x.adapter === 'counting:filecoin');
    assert.equal(c.ok, false); assert.equal(c.class, 'put_failed');
    assert.equal(f.calls.length, 0, 'the gate is before the wire');
    assert.ok(rest.copies.find((x) => x.adapter !== 'counting:filecoin').ok);
  });
  test('a tampered Filecoin-only copy QUARANTINES (spec §8) — the adapter\'s integrity refusal is a tampered copy, not a restore error; the same for swarm', async () => {
    const policy = { rest: { idle_s: 600, min_copies: 1, reclaim: 'owner-approved' } };
    const f = startFakeSynapse(); const gate = { choice: 'ciphertext-copy' };
    const w = await world(gate, f, { alone: true, policy });
    await w.reserve.rest('aria');
    for (const o of w.fc.inner.publicCopies().filter((x) => x.path.includes('/chunks/'))) f.flip(o.pieceCid);
    await assert.rejects(() => w.reserve.wake(wakeA(w)), (e) => e.code === 'quarantined' && e.details.receipt.type === 'quarantined');
    assert.equal(w.reserve.state('aria'), 'quarantined');
    // swarm, the same rule
    const b = await startFakeBee({ batches: ['ab'.repeat(32)] }); bees.push(b);
    const sg = { artistChoice: 'public' }; let sw;
    const ws = await makeWorld({ plainKeys: true, openaiOptions: FREE, policy, storageOverride: () => { sw = createSwarmStorage({ bee: b.url, batchId: 'ab'.repeat(32), gate: sg }); return [sw]; } });
    worlds.push(ws);
    sg.agentRef = ws.ref; sg.ownerPub = ws.ownerKeys.publicKey; sg.consent = signSwarmConsent({ agentRef: ws.ref, artistChoice: 'public', noTakedownAck: true, ownerKeys: ws.bundle.owner });
    await ws.reserve.rest('aria');
    for (const [p, e] of Object.entries(sw.index)) if (p.includes('/chunks/')) b.flip(e.reference);
    await assert.rejects(() => ws.reserve.wake(wakeA(ws)), (e) => e.code === 'quarantined');
  });
  test('a lost Filecoin copy (every provider dropped it) falls through to the next copy, as spec §8 asks', async () => {
    const f = startFakeSynapse(); const gate = { choice: 'ciphertext-copy' };
    const w = await world(gate, f);
    await w.reserve.rest('aria');
    for (const o of w.fc.inner.publicCopies()) f.drop(o.pieceCid);
    const out = await w.reserve.wake(wakeA(w));
    assert.deepEqual(out.receipt.copies.map((c) => c.ok), [false, true]);
    assert.equal(w.reserve.state('aria'), 'active');
  });
});

describe('mutation twins — break one line in a throw-away copy, the same property goes red', () => {
  async function mutant(file, from, to, entry = 'adapters/storage-filecoin.mjs') {
    const root = await makeTmp('filecoin-mutant-');
    await mkdir(join(root, 'packages', 'reserve'), { recursive: true });
    await cp(join(ROOT, 'src'), join(root, 'packages', 'reserve', 'src'), { recursive: true });
    await symlink(join(ROOT, '..', 'capsule-core'), join(root, 'packages', 'capsule-core'));
    const p = join(root, 'packages', 'reserve', 'src', file);
    const src = await readFile(p, 'utf8');
    assert.equal(src.split(from).length - 1, 1, `mutation target must occur exactly once: ${from.slice(0, 70)}`);
    await writeFile(p, src.replace(from, () => to));
    return import(pathToFileURL(join(root, 'packages', 'reserve', 'src', entry)).href);
  }
  const keys = owner();
  const rec = (o = {}) => signFilecoinConsent({ agentRef: AGENT, chain: CAL, ownerKeys: keys, ...o });
  test('twin 1: drop the live-choice check → an agent flipped to private would still be copied (red)', async () => {
    const m = await mutant('adapters/storage-filecoin.mjs', "if (choice !== COPY_CHOICE) return { ok: false, reason: 'choice_not_ciphertext_copy' };", '');
    const args = { record: rec(), ownerPub: keys.publicKey, agentRef: AGENT, choice: 'private', chain: CAL };
    assert.equal(m.checkFilecoinConsent(args).ok, true, 'mutant lets it through');
    assert.equal(checkFilecoinConsent(args).ok, false, 'pristine refuses');
  });
  test('twin 2: trust the record\'s own owner_pub → a stranger\'s signature would pass (red)', async () => {
    // the owner match lives in consent-sig.mjs since the pq lane (one judge for the three gates); the harness copies the whole src/, so the shared file is the target
    const m = await mutant('consent-sig.mjs', 'const m = consentOwnerMatches(anchor, record);', 'const m = { ok: true, legacy: false };');
    const stranger = owner();
    const args = { record: signFilecoinConsent({ agentRef: AGENT, chain: CAL, ownerKeys: stranger }), ownerPub: keys.publicKey, agentRef: AGENT, choice: 'ciphertext-copy', chain: CAL };
    assert.equal(m.checkFilecoinConsent(args).ok, true); assert.equal(checkFilecoinConsent(args).ok, false);
  });
  test('twin 3: drop the chain check → a calibration yes would open mainnet (red)', async () => {
    const m = await mutant('adapters/storage-filecoin.mjs', "if (record.chain !== chain) return { ok: false, reason: 'consent_for_another_chain' };", '');
    const args = { record: rec(), ownerPub: keys.publicKey, agentRef: AGENT, choice: 'ciphertext-copy', chain: 'mainnet' };
    assert.equal(m.checkFilecoinConsent(args).ok, true); assert.equal(checkFilecoinConsent(args).ok, false);
  });
  test('twin 4: drop the environment half of the double lock → allowMainnet alone would reach mainnet (red)', async () => {
    const m = await mutant('adapters/storage-filecoin.mjs', "if (allowMainnet === true && env && typeof env === 'object' && env.OHANA_MAINNET === '1') return;", 'if (allowMainnet === true) return;');
    assert.doesNotThrow(() => m.assertFilecoinNetwork({ network: 'mainnet', allowMainnet: true, env: {} }));
    throwsCode(() => assertFilecoinNetwork({ network: 'mainnet', allowMainnet: true, env: {} }), 'mainnet_refused');
  });
  test('twin 5: drop the re-hash in get() → altered bytes would be handed to the Reserve (red)', async () => {
    const m = await mutant('adapters/storage-filecoin.mjs', "if (cidOfBytes(out).sha256 !== e.sha256) throw new ReserveError('integrity', 'filecoin copy does not hash to the CID it was stored under');", '');
    const f = startFakeSynapse(); const gate = gateFor(keys);
    const mm = m.createFilecoinStorage({ client: f.client, gate }); const pr = createFilecoinStorage({ client: f.client, gate });
    const r = await mm.put(P(), obj(300)); pr.index[P()] = mm.index[P()];
    f.flip(r.pieceCid);
    assert.notDeepEqual(await mm.get(P()), obj(300), 'mutant returns the altered bytes');
    await rejectsCode(pr.get(P()), 'integrity');
  });
  test('twin 6: drop the PieceCID size check → an answer naming another piece would be recorded as stored (red)', async () => {
    const m = await mutant('adapters/storage-filecoin.mjs', "if (pc.dataSize !== payload.length) throw new ReserveError('put_failed', 'filecoin upload: the PieceCID claims another size than the bytes sent');", '');
    const lying = { chain: { id: 314159 }, storage: { upload: async () => ({ pieceCid: fakePieceCid(obj(999)), copies: [{ providerId: 1n, dataSetId: 1n, pieceId: 1n }] }), download: async () => new Uint8Array(0) } };
    // the root recomputation would catch this too, so it is switched off on BOTH sides: the size rule alone is judged
    assert.equal((await m.createFilecoinStorage({ client: lying, gate: gateFor(keys), verifyPieceRoot: false }).put(P(), obj(300))).bytes, 300, 'mutant believes it');
    await rejectsCode(createFilecoinStorage({ client: lying, gate: gateFor(keys), verifyPieceRoot: false }).put(P(), obj(300)), 'put_failed');
  });
  test('twin 10: drop the PieceCID recomputation → a service naming the right size but other bytes would be believed (red)', async () => {
    const m = await mutant('adapters/storage-filecoin.mjs', "if (verifyPieceRoot !== false && pieceCidOf(payload) !== pc.string) throw new ReserveError('put_failed', 'filecoin upload: the PieceCID is not the one these bytes make');", '');
    const liar = startFakeSynapse({ lieAboutRoot: true });
    assert.equal((await m.createFilecoinStorage({ client: liar.client, gate: gateFor(keys) }).put(P(), obj(300))).pieceCid, wrongRootPieceCid(obj(300)), 'mutant records the lie');
    await rejectsCode(createFilecoinStorage({ client: liar.client, gate: gateFor(keys) }).put(P(), obj(300)), 'put_failed');
  });
  test('twin 11: break one shift of fr32 → the FRC\'s 0-1-2-3 case no longer matches (red)', async () => {
    const m = await mutant('piece-cid.mjs', 'out[o0 + 32 + m] = ((at(31 + m) >> 6) | (at(32 + m) << 2)) & 0xff;', 'out[o0 + 32 + m] = ((at(31 + m) >> 5) | (at(32 + m) << 3)) & 0xff;', 'piece-cid.mjs');
    const data = Buffer.from(Array.from({ length: 508 }, (_, i) => Math.floor(i / 127)));
    assert.notEqual(m.pieceCidOf(data), 'bafkzcibcaaces3nobte6ezpp4wqan2age2s5yxcatzotcvobhgcmv5wi2xh5mbi');
    assert.equal(pieceCidOf(data), 'bafkzcibcaaces3nobte6ezpp4wqan2age2s5yxcatzotcvobhgcmv5wi2xh5mbi');
  });
  test('twin 7: drop the padding check → a padded piece with a non-zero tail would pass as the object (red)', async () => {
    const m = await mutant('adapters/storage-filecoin.mjs', "if (e.padded_to !== undefined && buf.subarray(e.bytes).some((x) => x !== 0)) throw new ReserveError('integrity', 'filecoin copy: the padding is not zeros');", '');
    const f = startFakeSynapse(); const gate = gateFor(keys);
    const mm = m.createFilecoinStorage({ client: f.client, gate }); const pr = createFilecoinStorage({ client: f.client, gate });
    const r = await mm.put(P('capsule.sig'), obj(86, 1)); pr.index[P('capsule.sig')] = mm.index[P('capsule.sig')];
    const piece = f.pieces.get(r.pieceCid); piece.bytes = Buffer.from(piece.bytes); piece.bytes[120] = 9;
    assert.deepEqual(await mm.get(P('capsule.sig')), obj(86, 1), 'mutant hands back the object and ignores what was smuggled after it');
    await rejectsCode(pr.get(P('capsule.sig')), 'integrity');
  });
  test('twin 8: copies.mjs forgets to translate an adapter\'s integrity refusal → a tampered public copy reads as an internal error, never a quarantine (red)', async () => {
    const m = await mutant('copies.mjs', "if (e?.code === 'integrity') throw new capsule.CapsuleError('copy-integrity', 'a storage adapter refused a copy whose bytes do not match the hash they were stored under');", '', 'copies.mjs');
    const refusing = { name: 'x', async get() { const e = new Error('altered'); e.code = 'integrity'; throw e; } };
    const run = async (mk) => { try { await mk({ adapter: refusing, base: 'capsules/a/1-c', capsuleId: 'c', capsule: realCapsule })('chunks/x.chunk'); return null; } catch (e) { return e; } };
    const pristine = await run(makeSource); const broken = await run(m.makeSource);
    assert.equal(pristine.class, 'copy-integrity'); assert.equal(classify(pristine.class), 'integrity');
    assert.equal(broken.class, undefined, 'the mutant lets a plain error through: the engine would call it internal-error → "other" → restore_failed');
  });
  test('twin 9: drop the agent-of-the-path check → an object of ANOTHER agent would ride on this agent\'s consent (red)', async () => {
    const m = await mutant('adapters/storage-filecoin.mjs', "if (p.split('/')[1] !== gate.agentRef) throw new ReserveError('consent_required', 'no Filecoin copy without the owner\\'s consent (object belongs to another agent)');", '');
    const f = startFakeSynapse();
    await m.createFilecoinStorage({ client: f.client, gate: gateFor(keys) }).put(P('capsule.json', 'other-agent'), obj(200));
    assert.equal(f.uploads().length, 1, 'the mutant sent it');
    await rejectsCode(createFilecoinStorage({ client: f.client, gate: gateFor(keys) }).put(P('capsule.json', 'other-agent'), obj(200)), 'consent_required');
  });
});
