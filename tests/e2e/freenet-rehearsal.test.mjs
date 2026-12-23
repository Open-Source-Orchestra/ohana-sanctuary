// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// tools/freenet-rehearsal.mjs + tools/lib/freenet-realness.mjs — "REAL" is a MEASUREMENT, never a word copied from the config (PAʻA 🛡️ L2-1, 23 Dec 2026):
//   * a config that lies ("mode: bee" on the kit's fake Bee, "mode: storj" on a loopback S3 API) measures STAND-IN with its reasons;
//   * a real-shaped Bee stub (health · wallet chainID · chainstate · stamp on chain · BMT-shaped references · a SECOND node handing the bytes back) measures REAL;
//   * the Swarm MAINNET LOCK: chain 100 is refused unless OHANA_MAINNET=1 AND --i-mean-mainnet;
//   * Filecoin: chain id + a chain read + a data-set read + every PieceCID recomputed; Storj: https + a storjshare.io/storj.io host + public addresses + a second signed read;
//     Hedera: the network's own mirror + every anchor ANCHORED;
//   * the tool's config gate (exit 2): unknown mode, a file that is not 0600, the Swarm consent not said, an unknown flag; exit 3 for a refused network;
//   * mutation twins: each check removed from a throw-away copy of the library turns a lying input REAL — so the check is what keeps the table honest.
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, readFileSync, writeFileSync, chmodSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as RL from '../../tools/lib/freenet-realness.mjs';
import { startFakeBee } from '../../packages/reserve/test/helpers/fake-bee.mjs';
import { startFakeS3 } from '../../packages/reserve/test/helpers/fake-s3.mjs';
import { startFakeSynapse } from '../../packages/reserve/test/helpers/fake-synapse.mjs';
import { pieceCidOf } from '../../packages/reserve/src/piece-cid.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const TOOL = join(ROOT, 'tools', 'freenet-rehearsal.mjs');
const LIB = join(ROOT, 'tools', 'lib', 'freenet-realness.mjs');
const sha256 = (b) => createHash('sha256').update(b).digest('hex');
const HEX64 = /^[0-9a-f]{64}$/;
const servers = []; const dirs = [];
const tmp = () => { const d = mkdtempSync(join(tmpdir(), 'freenet-realness-')); dirs.push(d); return d; };
after(async () => { for (const s of servers) await s.close(); for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

/** A REAL-SHAPED Bee stub: the routes the measurement asks, answering the openapi shapes; references are BMT-shaped (not the sha-256) unless `refIsSha256`. A shared `network` Map = "the rest of Swarm". */
async function startBeeStub({ chainId = 11155111, batches = [], network = new Map(), refIsSha256 = false, health = true } = {}) {
  const blobs = new Map();
  const server = createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    const chunks = []; req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const body = Buffer.concat(chunks);
      const json = (code, o) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); };
      if (url.pathname === '/health') return health ? json(200, { status: 'ok', version: '2.8.5-stub', apiVersion: '9.3.0' }) : json(500, { code: 500, message: 'down' });
      if (url.pathname === '/wallet') return json(200, { bzzBalance: '0', nativeTokenBalance: '0', chainID: chainId, chequebookContractAddress: '0x' + '0'.repeat(40), walletAddress: '0x' + '1'.repeat(40) });
      if (url.pathname === '/chainstate') return json(200, { chainTip: 9_400_000, block: 9_399_990, totalAmount: '1', currentPrice: '1' });
      const st = /^\/stamps\/([0-9a-fA-F]{64})$/.exec(url.pathname);
      if (st) return batches.includes(st[1].toLowerCase()) ? json(200, { batchID: st[1], exists: true, usable: true, batchTTL: 86_400, depth: 17 }) : json(404, { code: 404, message: 'issuer does not exist' });
      if (req.method === 'POST' && url.pathname === '/bytes') {
        const reference = refIsSha256 ? sha256(body) : createHash('sha256').update('bmt-stub:').update(body).digest('hex');
        blobs.set(reference, body); network.set(reference, body);
        return json(201, { reference });
      }
      const m = /^\/bytes\/([0-9a-f]{64})$/i.exec(url.pathname);
      if (m) { const b = blobs.get(m[1].toLowerCase()) ?? network.get(m[1].toLowerCase()); if (!b) return json(404, { code: 404, message: 'not found' }); res.writeHead(200, { 'content-type': 'application/octet-stream' }); return res.end(b); }
      return json(404, { code: 404, message: 'no such route' });
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const stub = { url: `http://127.0.0.1:${server.address().port}`, network, close: () => new Promise((r) => server.close(r)) };
  servers.push(stub);
  return stub;
}
const putBytes = async (url, batch, bytes) => (await (await fetch(`${url}/bytes`, { method: 'POST', headers: { 'content-type': 'application/octet-stream', 'swarm-postage-batch-id': batch }, body: bytes })).json()).reference;
const BATCH = 'ab'.repeat(32);
const okRows = (n) => Array.from({ length: n }, () => ({ ok: true, sha256_ok: true }));

describe('modes: an unknown word is a config error, never a silent stand-in printed with the owner\'s word', () => {
  const good = { swarm: { mode: 'standin' }, filecoin: { mode: 'standin' }, storj: { mode: 'standin' }, hedera: { mode: 'real' } };
  test('the four known words pass; "Bee", "real", "moto", a missing mode and a stand-in Hedera are refused with exit 2', () => {
    assert.equal(RL.validateModes(good), true);
    assert.equal(RL.validateModes({ ...good, swarm: { mode: 'bee' }, filecoin: { mode: 'synapse' }, storj: { mode: 'storj' } }), true);
    for (const [side, mode] of [['swarm', 'Bee'], ['swarm', 'real'], ['storj', 'moto'], ['filecoin', undefined], ['hedera', 'standin'], ['hedera', 'testnet']]) {
      assert.throws(() => RL.validateModes({ ...good, [side]: { mode } }), (e) => e instanceof RL.RealnessRefusal && e.exit === 2 && e.message.includes(`${side}.mode`), `${side}=${mode}`);
    }
  });
});

describe('addresses and endpoints', () => {
  test('loopback, private, link-local, CGNAT, ULA and mapped addresses are private; public ones are not; nonsense fails closed', () => {
    for (const ip of ['127.0.0.1', '127.9.9.9', '10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.1.1', '169.254.1.1', '100.64.0.1', '100.127.255.255', '0.0.0.0', '::1', '::', 'fc00::1', 'fd12::1', 'fe80::1', '::ffff:10.0.0.1', '::ffff:127.0.0.1', '[::1]']) assert.equal(RL.isPrivateIp(ip), true, ip);
    for (const ip of ['8.8.8.8', '1.1.1.1', '172.32.0.1', '172.15.0.1', '100.128.0.1', '100.63.0.1', '2606:4700::1111', '::ffff:8.8.8.8', '193.0.0.1']) assert.equal(RL.isPrivateIp(ip), false, ip);
    assert.equal(RL.isPrivateIp('nonsense'), true); assert.equal(RL.isPrivateIp(''), true); assert.equal(RL.isPrivateIp(null), true);
  });
  test('every spelling of loopback is one box: 127.0.0.1 · localhost · [::1] on the same port are the same endpoint; another port or host is not', () => {
    assert.equal(RL.sameEndpoint('http://127.0.0.1:1633', 'http://localhost:1633'), true);
    assert.equal(RL.sameEndpoint('http://127.0.0.1:1633', 'http://[::1]:1633'), true);
    assert.equal(RL.sameEndpoint('http://127.0.0.1:1633', 'http://127.0.0.1:1643'), false);
    assert.equal(RL.sameEndpoint('https://gateway.ethswarm.org', 'https://gateway.ethswarm.org:443'), true);
    assert.equal(RL.sameEndpoint('https://a.example', 'https://b.example'), false);
  });
});

describe('swarm: the kit\'s fake Bee lies in the config as "bee" → STAND-IN with reasons; a real-shaped node with a second node → REAL', () => {
  test('the kit\'s fake Bee — since 23 Dec 2026 it answers /health as a 2.8.4 node (PAʻA BLOCKER 4, the version gate) — gives no /wallet, /chainstate or /stamps answer and every reference equals the sha-256 → STAND-IN, reasons name each; a fake whose /health is down names /health too', async () => {
    const fake = await startFakeBee({ batches: [BATCH] }); servers.push(fake);
    const bytes = Buffer.from('synthetic ciphertext-looking bytes ' + Math.random());
    const ref = await putBytes(fake.url, BATCH, bytes);
    const pre = await RL.swarmPreflight({ bee: fake.url, batchId: BATCH });
    assert.equal(pre.ok, false);
    // the version gate alone is NOT realness: the fake answers /health exactly like a 2.8.4 node (the blockers lane's driver lets it through) and is still a stand-in by every other measure
    assert.match(pre.evidence.health?.version ?? '', /^2\.8\.4/, 'the fake Bee passes the version gate');
    assert.ok(!pre.reasons.some((r) => r.includes('/health')) && pre.reasons.some((r) => r.includes('/wallet')) && pre.reasons.some((r) => r.includes('/chainstate')) && pre.reasons.some((r) => r.includes('/stamps')), pre.reasons.join(' | '));
    assert.equal(pre.evidence.chain_id, null);
    const post = await RL.swarmPostcheck({ rows: [{ ref, expected_sha256: sha256(bytes) }], bee: fake.url, independentUrl: null });
    assert.equal(post.ok, false);
    assert.ok(post.reasons.some((r) => /EQUAL the sha-256/.test(r)), post.reasons.join(' | '));
    assert.ok(post.reasons.some((r) => /no independent endpoint/.test(r)));
    const v = RL.swarmVerdict(pre, post);
    assert.equal(v.verdict, 'STAND-IN');
    assert.ok(v.reasons.length >= 5, v.reasons.join(' | '));
    assert.match(RL.whatLine('Swarm', v, 'x'), /^NOT Swarm\. STAND-IN \(measured\): x — /);
    // the fake with /health down (the shape the fake had before 23 Dec 2026): /health is a reason as well, and the verdict is the same
    const down = await startFakeBee({ batches: [BATCH], health: false }); servers.push(down);
    const preDown = await RL.swarmPreflight({ bee: down.url, batchId: BATCH });
    assert.equal(preDown.evidence.health, null);
    assert.ok(preDown.reasons.some((r) => r.includes('/health')), preDown.reasons.join(' | '));
    const vDown = RL.swarmVerdict(preDown, post);
    assert.equal(vDown.verdict, 'STAND-IN');
    assert.ok(vDown.reasons.length >= 6, vDown.reasons.join(' | '));
  });
  test('real-shaped node on Sepolia (11155111) holding the batch, BMT-shaped references, a SECOND node hands the bytes back → REAL with the evidence', async () => {
    const network = new Map();
    const node = await startBeeStub({ batches: [BATCH], network });
    const second = await startBeeStub({ batches: [], network });
    const rows = [];
    for (let i = 0; i < 3; i++) { const b = Buffer.from(`synthetic object ${i} ${Math.random()}`); const ref = await putBytes(node.url, BATCH, b); assert.match(ref, HEX64); assert.notEqual(ref, sha256(b)); rows.push({ ref, expected_sha256: sha256(b) }); }
    const pre = await RL.swarmPreflight({ bee: node.url, batchId: BATCH });
    assert.deepEqual(pre.reasons, []);
    assert.equal(pre.evidence.chain_id, 11155111); assert.equal(pre.evidence.chain, 'sepolia-testnet'); assert.equal(pre.evidence.stamp.usable, true); assert.ok(pre.evidence.chain_tip > 0);
    assert.deepEqual(RL.swarmMainnetLock({ chainId: pre.evidence.chain_id }), { locked: false, chainId: 11155111 });
    const post = await RL.swarmPostcheck({ rows, bee: node.url, independentUrl: second.url });
    assert.deepEqual(post.reasons, []);
    assert.equal(post.evidence.refs_not_sha256, 3); assert.equal(post.evidence.independent_reads_ok, 3);
    const v = RL.swarmVerdict(pre, post);
    assert.equal(v.verdict, 'REAL');
    assert.match(RL.whatLine('Swarm', v, 'the node'), /^REAL \(measured\): the node$/);
    // the uploading node spelled differently is NOT an independent endpoint; no endpoint is no proof; a batch the node does not hold is no proof
    const self = await RL.swarmPostcheck({ rows, bee: node.url, independentUrl: node.url.replace('127.0.0.1', 'localhost') });
    assert.ok(self.reasons.some((r) => /uploading node itself/.test(r)), self.reasons.join(' | '));
    assert.equal(RL.swarmVerdict(pre, await RL.swarmPostcheck({ rows, bee: node.url })).verdict, 'STAND-IN');
    const other = await RL.swarmPreflight({ bee: node.url, batchId: 'cd'.repeat(32) });
    assert.ok(other.reasons.length === 1 && /stamps/.test(other.reasons[0]), other.reasons.join(' | '));
    // the second node missing one object → not REAL
    network.delete(rows[1].ref);
    const miss = await RL.swarmPostcheck({ rows, bee: node.url, independentUrl: second.url });
    assert.ok(miss.reasons.some((r) => /2\/3 objects came back/.test(r)), miss.reasons.join(' | '));
  });
  test('an unknown chain (5) and a node whose health is down are reasons', async () => {
    const odd = await startBeeStub({ chainId: 5, batches: [BATCH], health: false });
    const pre = await RL.swarmPreflight({ bee: odd.url, batchId: BATCH });
    assert.ok(pre.reasons.some((r) => /chainID 5 is neither/.test(r)) && pre.reasons.some((r) => /\/health/.test(r)), pre.reasons.join(' | '));
  });
  test('MAINNET LOCK: chain 100 is refused (exit 3) unless OHANA_MAINNET=1 AND --i-mean-mainnet; one key alone is not enough', async () => {
    const main = await startBeeStub({ chainId: 100, batches: [BATCH] });
    const pre = await RL.swarmPreflight({ bee: main.url, batchId: BATCH });
    assert.equal(pre.evidence.chain_id, 100); assert.equal(pre.evidence.chain, 'gnosis-mainnet');
    const refused = (e) => e instanceof RL.RealnessRefusal && e.exit === 3 && /MAINNET/.test(e.message) && /nothing was sent/.test(e.message);
    assert.throws(() => RL.swarmMainnetLock({ chainId: 100, env: {}, argv: [] }), refused);
    assert.throws(() => RL.swarmMainnetLock({ chainId: 100, env: { OHANA_MAINNET: '1' }, argv: [] }), refused);
    assert.throws(() => RL.swarmMainnetLock({ chainId: 100, env: {}, argv: ['--i-mean-mainnet'] }), refused);
    assert.throws(() => RL.swarmMainnetLock({ chainId: 100, env: { OHANA_MAINNET: 'yes' }, argv: ['--i-mean-mainnet'] }), refused);
    assert.equal(RL.swarmMainnetLock({ chainId: 100, env: { OHANA_MAINNET: '1' }, argv: ['--json', '--i-mean-mainnet'] }).unlocked_by, 'OHANA_MAINNET=1 + --i-mean-mainnet');
  });
});

describe('filecoin: the fake Synapse → STAND-IN (no chain, no data set); a chain-reading client naming its data sets → REAL', () => {
  const payload = Buffer.alloc(200, 7);
  test('fake Synapse: chain id 314159 ok, PieceCID recomputed ok, but no chain read and no data-set read → STAND-IN', async () => {
    const { client } = startFakeSynapse({ chainId: 314159 });
    const up = await client.storage.upload(payload);
    const v = await RL.filecoinRealness({ client, network: 'calibration', pieceCidOf, rows: [{ pieceCid: up.pieceCid, payload, copies: up.copies.map((c) => ({ dataSetId: String(c.dataSetId) })) }] });
    assert.equal(v.verdict, 'STAND-IN');
    assert.equal(v.evidence.chain_id, 314159); assert.equal(v.evidence.piece_cids_recomputed, 1);
    assert.ok(v.reasons.some((r) => /no chain read/.test(r)) && v.reasons.some((r) => /no data-set read/.test(r)), v.reasons.join(' | '));
  });
  const realish = (over = {}) => ({ chain: { id: 314159 }, client: { getChainId: async () => 314159 }, storage: { findDataSets: async () => [{ pdpVerifierDataSetId: 7n, providerId: 1n }, { pdpVerifierDataSetId: 8n }] }, ...over });
  const rows = () => [{ pieceCid: pieceCidOf(payload), payload, copies: [{ dataSetId: '7' }, { dataSetId: '8' }] }];
  test('a client whose chain answers 314159 and whose data-set read names both data sets, PieceCID = CommP of the bytes → REAL', async () => {
    const v = await RL.filecoinRealness({ client: realish(), network: 'calibration', pieceCidOf, rows: rows() });
    assert.deepEqual(v.reasons, []); assert.equal(v.verdict, 'REAL'); assert.equal(v.evidence.chain_id_read_from_chain, 314159); assert.equal(v.evidence.data_sets_seen, 2);
  });
  test('the chain answering another id, a data set the service does not know, a PieceCID that is not the bytes\' CommP, or the wrong network → STAND-IN', async () => {
    assert.match((await RL.filecoinRealness({ client: realish({ client: { getChainId: async () => 314 } }), network: 'calibration', pieceCidOf, rows: rows() })).reasons.join(' | '), /answers id 314, not 314159/);
    assert.match((await RL.filecoinRealness({ client: realish({ storage: { findDataSets: async () => [{ pdpVerifierDataSetId: 7n }] } }), network: 'calibration', pieceCidOf, rows: rows() })).reasons.join(' | '), /1\/2 data sets/);
    const wrong = rows(); wrong[0].pieceCid = pieceCidOf(Buffer.alloc(200, 8));
    assert.match((await RL.filecoinRealness({ client: realish(), network: 'calibration', pieceCidOf, rows: wrong })).reasons.join(' | '), /not the CommP/);
    assert.match((await RL.filecoinRealness({ client: realish(), network: 'mainnet', pieceCidOf, rows: rows() })).reasons.join(' | '), /not mainnet \(314\)/);
    assert.equal((await RL.filecoinRealness({ client: realish(), network: 'calibration', pieceCidOf, rows: [] })).verdict, 'STAND-IN');
  });
});

describe('storj: "mode: storj" on a loopback S3 API → STAND-IN; the hosted gateway on public addresses with a second signed read → REAL', () => {
  test('the kit\'s fake S3 on loopback: not https, not a storj host, a private address → STAND-IN naming all three', async () => {
    const fake = await startFakeS3({ accounts: { AKIASYNTHETIC: 'synthetic-secret' } }); servers.push(fake);
    const v = await RL.storjRealness({ endpoint: fake.url, rows: okRows(2) });
    assert.equal(v.verdict, 'STAND-IN');
    assert.ok(v.reasons.some((r) => /not https/.test(r)) && v.reasons.some((r) => /not under \.storjshare\.io/.test(r)) && v.reasons.some((r) => /loopback\/private/.test(r)), v.reasons.join(' | '));
    assert.match(RL.whatLine('Storj', v, 'moto'), /^NOT Storj\. STAND-IN \(measured\): moto — /);
  });
  test('https://gateway.storjshare.io resolving to public addresses, every object read back by the independent signed client → REAL', async () => {
    const lookup = async (h) => { assert.equal(h, 'gateway.storjshare.io'); return [{ address: '5.6.7.8', family: 4 }, { address: '2a00:1450::1', family: 6 }]; };
    const v = await RL.storjRealness({ endpoint: 'https://gateway.storjshare.io', rows: okRows(6), lookup });
    assert.deepEqual(v.reasons, []); assert.equal(v.verdict, 'REAL'); assert.deepEqual(v.evidence.resolved, ['5.6.7.8', '2a00:1450::1']); assert.equal(v.evidence.second_signed_reads_ok, 6);
    assert.equal((await RL.storjRealness({ endpoint: 'https://eu1.storj.io', rows: okRows(1), lookup: async () => [{ address: '9.9.9.9' }] })).verdict, 'REAL');
  });
  test('a storj host that resolves to a private address, a look-alike host, a host that does not resolve, one failed read, or no objects → STAND-IN', async () => {
    const pub = async () => [{ address: '5.6.7.8' }];
    assert.match((await RL.storjRealness({ endpoint: 'https://gateway.storjshare.io', rows: okRows(1), lookup: async () => [{ address: '10.0.0.5' }] })).reasons.join(' | '), /private address \(10\.0\.0\.5\)/);
    assert.match((await RL.storjRealness({ endpoint: 'https://gateway.storjshare.io.evil.example', rows: okRows(1), lookup: pub })).reasons.join(' | '), /not under/);
    assert.match((await RL.storjRealness({ endpoint: 'https://xstorjshare.io', rows: okRows(1), lookup: pub })).reasons.join(' | '), /not under/);
    assert.match((await RL.storjRealness({ endpoint: 'https://gateway.storjshare.io', rows: okRows(1), lookup: async () => { throw Object.assign(new Error('x'), { code: 'ENOTFOUND' }); } })).reasons.join(' | '), /does not resolve \(ENOTFOUND\)/);
    assert.match((await RL.storjRealness({ endpoint: 'https://gateway.storjshare.io', rows: [...okRows(2), { ok: false, sha256_ok: false }], lookup: pub })).reasons.join(' | '), /2\/3 objects/);
    assert.equal((await RL.storjRealness({ endpoint: 'https://gateway.storjshare.io', rows: [], lookup: pub })).verdict, 'STAND-IN');
    assert.equal((await RL.storjRealness({ endpoint: 'not a url', rows: okRows(1) })).verdict, 'STAND-IN');
  });
});

describe('hedera: the network\'s public mirror and every anchor ANCHORED → REAL; anything else → STAND-IN', () => {
  const A = (v) => ({ verdict: v });
  test('verdicts', () => {
    assert.equal(RL.hederaRealness({ network: 'testnet', mirrorBase: 'https://testnet.mirrornode.hedera.com', anchors: [A('ANCHORED'), A('ANCHORED')] }).verdict, 'REAL');
    assert.equal(RL.hederaRealness({ network: 'mainnet', mirrorBase: 'https://mainnet.mirrornode.hedera.com/', anchors: [A('ANCHORED')] }).verdict, 'REAL');
    assert.match(RL.hederaRealness({ network: 'testnet', mirrorBase: 'https://testnet.mirrornode.hedera.com', anchors: [A('ANCHORED'), A('NOT_FOUND')] }).reasons.join(' | '), /1\/2 anchors did not read back ANCHORED/);
    assert.match(RL.hederaRealness({ network: 'testnet', mirrorBase: 'http://localhost:5551', anchors: [A('ANCHORED')] }).reasons.join(' | '), /localhost:5551 is not testnet\.mirrornode\.hedera\.com/);
    assert.match(RL.hederaRealness({ network: 'testnet', mirrorBase: 'https://mainnet.mirrornode.hedera.com', anchors: [A('ANCHORED')] }).reasons.join(' | '), /is not testnet/);
    assert.equal(RL.hederaRealness({ network: 'testnet', mirrorBase: 'https://testnet.mirrornode.hedera.com', anchors: [] }).verdict, 'STAND-IN');
  });
});

describe('the tool\'s config gate (no network, nothing written): exit 2 for a bad config, 3 for a refused network', () => {
  const base = (d, over = {}) => {
    const op = join(d, 'operator.env'); writeFileSync(op, 'ACCOUNT_ID=0.0.1\nPRIVATE_KEY=302e0201' + 'ab'.repeat(30) + '\nKEY_TYPE=ecdsa\n', { mode: 0o600 });
    const cfg = { runsDir: join(d, 'runs'), swarm: { mode: 'standin', consent: { artistChoice: 'public', noTakedownAck: true } }, filecoin: { mode: 'standin', network: 'calibration' }, storj: { mode: 'standin', endpoint: 'http://127.0.0.1:9', region: 'us-east-1', bucket: 'b', credentials: { accessKeyId: 'synthetic', secretAccessKey: 'synthetic' } }, hedera: { mode: 'real', network: 'testnet', topic: '0.0.1', operatorFile: op }, ...over };
    const p = join(d, 'config.json'); writeFileSync(p, JSON.stringify(cfg), { mode: 0o600 }); return p;
  };
  const run = (cfgPath, args = []) => spawnSync(process.execPath, [TOOL, ...args], { encoding: 'utf8', cwd: ROOT, env: { PATH: process.env.PATH, HOME: process.env.HOME, OHANA_FREENET_CONFIG: cfgPath ?? '' }, timeout: 60_000 });
  test('no config → usage, exit 2; an unknown flag → exit 2', () => {
    assert.equal(run(null).status, 2);
    const d = tmp(); const r = run(base(d), ['--please']); assert.equal(r.status, 2); assert.match(r.stdout, /usage:/);
  });
  test('an unknown mode word ("Bee") → exit 2 naming the side', () => {
    const d = tmp(); const r = run(base(d, { swarm: { mode: 'Bee', consent: { artistChoice: 'public', noTakedownAck: true } } }));
    assert.equal(r.status, 2); assert.match(r.stdout, /swarm\.mode must be one of bee \| standin/);
  });
  test('a config file that is not 0600, or an operator file that is not 0600 → exit 2 (stat\'ed, not assumed)', () => {
    const d = tmp(); const p = base(d); chmodSync(p, 0o644);
    const r = run(p); assert.equal(r.status, 2); assert.match(r.stdout, /mode 0600/);
    const d2 = tmp(); const p2 = base(d2); chmodSync(join(d2, 'operator.env'), 0o640);
    const r2 = run(p2); assert.equal(r2.status, 2); assert.match(r2.stdout, /hedera\.operatorFile must be a regular file with mode 0600/);
  });
  test('the Swarm consent not SAID in the config → exit 2 (the tool never assumes a public, no-takedown yes)', () => {
    const d = tmp(); const r = run(base(d, { swarm: { mode: 'standin' } }));
    assert.equal(r.status, 2); assert.match(r.stdout, /swarm\.consent must SAY/);
    const d2 = tmp(); const r2 = run(base(d2, { swarm: { mode: 'standin', consent: { artistChoice: 'public', noTakedownAck: false } } }));
    assert.equal(r2.status, 2);
  });
  test('Hedera mainnet or Filecoin mainnet in the config → exit 3 (refused by a law), before anything is made', () => {
    const d = tmp(); assert.equal(run(base(d, { hedera: { mode: 'real', network: 'mainnet', topic: '0.0.1', operatorFile: join(d, 'operator.env') } })).status, 3);
    const d2 = tmp(); assert.equal(run(base(d2, { filecoin: { mode: 'standin', network: 'mainnet' } })).status, 3);
  });
  test('a credentialsFile that is not 0600 → exit 2; inline credentials missing → exit 2', () => {
    const d = tmp(); const cf = join(d, 'storj.json'); writeFileSync(cf, '{"accessKeyId":"a","secretAccessKey":"b"}', { mode: 0o644 });
    assert.match(run(base(d, { storj: { mode: 'standin', endpoint: 'http://127.0.0.1:9', region: 'r', bucket: 'b', credentialsFile: cf } })).stdout, /storj\.credentialsFile must be a regular file with mode 0600/);
    const d2 = tmp(); assert.match(run(base(d2, { storj: { mode: 'standin', endpoint: 'http://127.0.0.1:9', region: 'r', bucket: 'b' } })).stdout, /storj needs credentialsFile/);
  });
});

describe('mutation twins — remove one check from a throw-away copy of the library: a lying input turns REAL (so the check is what keeps the table honest)', () => {
  const src = readFileSync(LIB, 'utf8');
  async function twin(from, to) {
    assert.equal(src.split(from).length - 1, 1, `mutation target must occur exactly once: ${from.slice(0, 70)}`);
    const p = join(tmp(), 'freenet-realness.twin.mjs'); writeFileSync(p, src.replace(from, to));
    return import(pathToFileURL(p).href);
  }
  test('twin A: the Storj host-suffix check removed → an https S3 API on a public IP literal would print REAL', async () => {
    const input = { endpoint: 'https://5.6.7.8', rows: okRows(1) };
    assert.match((await RL.storjRealness(input)).reasons.join(' | '), /not under/);
    const M = await twin("if (!STORJ_HOST_SUFFIXES.some((s) => host.endsWith(s))) reasons.push(", 'if (false) reasons.push(');
    assert.equal((await M.storjRealness(input)).verdict, 'REAL');
  });
  test('twin B: the private-address check removed → gateway.storjshare.io "resolving" to 127.0.0.1 (a hosts-file lie) would print REAL', async () => {
    const input = { endpoint: 'https://gateway.storjshare.io', rows: okRows(1), lookup: async () => [{ address: '127.0.0.1' }] };
    assert.equal((await RL.storjRealness(input)).verdict, 'STAND-IN');
    const M = await twin('if (bad.length) reasons.push(', 'if (false) reasons.push(');
    assert.equal((await M.storjRealness(input)).verdict, 'REAL');
  });
  test('twin C: the reference ≠ sha-256 check removed → a node that answers sha-256 references (the fake\'s tell) would print REAL', async () => {
    const network = new Map();
    const node = await startBeeStub({ batches: [BATCH], network, refIsSha256: true });
    const second = await startBeeStub({ network });
    const b = Buffer.from('synthetic ' + Math.random()); const ref = await putBytes(node.url, BATCH, b); assert.equal(ref, sha256(b));
    const rows = [{ ref, expected_sha256: sha256(b) }];
    const pre = await RL.swarmPreflight({ bee: node.url, batchId: BATCH });
    assert.equal(RL.swarmVerdict(pre, await RL.swarmPostcheck({ rows, bee: node.url, independentUrl: second.url })).verdict, 'STAND-IN');
    const M = await twin('if (evidence.refs_not_sha256 !== rows.length) reasons.push(', 'if (false) reasons.push(');
    assert.equal(M.swarmVerdict(pre, await M.swarmPostcheck({ rows, bee: node.url, independentUrl: second.url })).verdict, 'REAL');
  });
  test('twin D: the mainnet lock\'s double key removed → chain 100 would pass with no key at all', async () => {
    assert.throws(() => RL.swarmMainnetLock({ chainId: 100, env: {}, argv: [] }));
    const M = await twin("if (env.OHANA_MAINNET === '1' && argv.includes('--i-mean-mainnet')) return", 'if (true) return');
    assert.equal(M.swarmMainnetLock({ chainId: 100, env: {}, argv: [] }).locked, false);
  });
  test('twin E: the Hedera mirror-host check removed → a loopback "mirror" saying ANCHORED would print REAL', async () => {
    const input = { network: 'testnet', mirrorBase: 'http://127.0.0.1:5551', anchors: [{ verdict: 'ANCHORED' }] };
    assert.equal(RL.hederaRealness(input).verdict, 'STAND-IN');
    const M = await twin('if (evidence.mirror_host !== HEDERA_MIRROR_HOSTS[network]) reasons.push(', 'if (false) reasons.push(');
    assert.equal(M.hederaRealness(input).verdict, 'REAL');
  });
});
