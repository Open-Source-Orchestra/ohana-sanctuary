// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// tools/copies-from-index.mjs — the library's 🌊 network copies from PROOF files only (lane library-copies, 5–6 Dec 2026), offline:
//   * the driver's index files + the hcs-anchor CLI's --json results → site/data/copies.json, byte-stable whatever the order of the inputs;
//   * a `.partial.json` (UNPROVEN) is refused by name and by content; unknown networks, chains, dry runs, other verdicts and stray anchors are refused;
//   * CONTRACTS: the real driver (tools/sanctuary-copy.mjs, against the fake Bee) writes what this tool reads, and the real hcs-anchor CLI hashes an index
//     file exactly as this tool matches it (its offline `dry-run`);
//   * mutation twins: each broken line turns its check red.
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, rmSync, mkdirSync, chmodSync, existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { buildCopies, copyFromIndex, anchorFrom } from '../../tools/copies-from-index.mjs';
import { main as driverMain } from '../../tools/sanctuary-copy.mjs';
import { makeSyntheticAgent } from '../../tools/synthetic-agent.mjs';
import { signFilecoinConsent } from '../../packages/reserve/src/adapters/storage-filecoin.mjs';
import { startFakeSynapse } from '../../packages/reserve/test/helpers/fake-synapse.mjs';
import { copiesView } from '../../site/js/copies.mjs';
import { writeFixtures, indexText, sha, swarmBundleIndex, swarmCapsuleIndex, filecoinCapsuleIndex, anchorResult, verifyResult, GATEWAY } from '../lib/copies-fixtures.mjs';
import { buildBundle, verifyBundleTar, signBundleConsent, bundleToSwarm, capsuleToSwarm, LAYER_MARKER } from '../../tools/sanctuary-copy.mjs';
import { createCapsule, generateOwnerKeys, generateX25519 } from '../../packages/capsule-core/src/index.mjs';
import { signConsent } from '../../packages/reserve/src/adapters/storage-swarm.mjs';
import { startFakeBee } from '../../packages/reserve/test/helpers/fake-bee.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const TOOL = join(ROOT, 'tools', 'copies-from-index.mjs');
const ANCHOR_CLI = join(ROOT, 'packages', 'hcs-anchor', 'bin', 'ohana-anchor.mjs');
const dirs = []; const bees = []; const tmps = [];
const tmp = () => { const d = mkdtempSync(join(tmpdir(), 'copies-idx-')); dirs.push(d); return d; };
after(async () => { for (const b of bees) await b.close(); for (const d of dirs) rmSync(d, { recursive: true, force: true }); for (const p of tmps) rmSync(p, { force: true }); });
const run = (...args) => spawnSync(process.execPath, [TOOL, ...args], { encoding: 'utf8', cwd: ROOT });
const file = (name, json) => { const text = typeof json === 'string' ? json : indexText(json); return { name, buf: Buffer.from(text), json: JSON.parse(text) }; };

describe('merge: indexes + anchors → copies.json, deterministic, shown by the page', () => {
  test('3 copies (Swarm public · Swarm synthetic · Filecoin synthetic) + a mainnet and a testnet anchor → the page shows all 3; the same bytes in any input order; --check', () => {
    const d = tmp(); const f = writeFixtures(d);
    const a = run('--swarm-index', f.swarmBundle, '--swarm-index', f.swarmCapsule, '--filecoin-index', f.filecoinCapsule, '--anchors', f.anchorMainnet, '--anchors', f.verifyTestnet, '--capsule-layer', 'synthetic', '--out', join(d, 'a.json'));
    assert.equal(a.status, 0, a.stderr);
    assert.match(a.stdout, /a tool written by machines of the ʻohana/);
    const b = run('--filecoin-index', f.filecoinCapsule, '--anchors', f.verifyTestnet, '--swarm-index', f.swarmCapsule, '--anchors', f.anchorMainnet, '--swarm-index', f.swarmBundle, '--capsule-layer', 'synthetic', '--out', join(d, 'b.json'));
    assert.equal(b.status, 0, b.stderr);
    const text = readFileSync(join(d, 'a.json'), 'utf8');
    assert.equal(readFileSync(join(d, 'b.json'), 'utf8'), text, 'byte-stable whatever the order');
    const doc = JSON.parse(text);
    assert.equal(doc.spec, 'ohana-copies/0.1');
    assert.deepEqual(doc.copies.map((c) => [c.network, c.chain, c.layer, c.anchor?.network ?? null]), [['swarm', 'mainnet', 'public', 'testnet'], ['swarm', 'mainnet', 'synthetic', 'mainnet'], ['filecoin', 'mainnet', 'synthetic', null]]);
    assert.equal(doc.copies[0].ref, f.sb.reference); assert.equal(doc.copies[0].read_via, 'bytes', 'the driver uploads with POST /bytes');
    assert.equal(doc.copies[1].ref, f.sc.copies.find((c) => c.path.endsWith('/capsule.json')).reference, 'a capsule is shown by its signed header');
    assert.equal(doc.copies[2].ref, f.fc.copies.find((c) => c.path.endsWith('/capsule.json')).pieceCid);
    assert.deepEqual(doc.copies.map((c) => c.proven_at), [f.sb.written_at, f.sc.written_at, f.fc.written_at], 'proven_at is the index\'s own time: no clock of this tool');
    assert.equal(doc.copies[1].index_sha256, f.scDigest);
    const v = copiesView(text);
    assert.deepEqual([v.items.length, v.hidden], [3, 0], 'the page shows every copy the tool writes');
    const chk = run('--swarm-index', f.swarmBundle, '--swarm-index', f.swarmCapsule, '--filecoin-index', f.filecoinCapsule, '--anchors', f.anchorMainnet, '--anchors', f.verifyTestnet, '--capsule-layer', 'synthetic', '--check', join(d, 'a.json'));
    assert.equal(chk.status, 0, chk.stdout); assert.match(chk.stdout, /a\.json is current/);
    const stale = run('--swarm-index', f.swarmBundle, '--capsule-layer', 'synthetic', '--check', join(d, 'a.json'));
    assert.equal(stale.status, 1); assert.match(stale.stdout, /STALE/);
  });

  test('--html writes the SAME list as the static block of index.html (first paint + no-script fallback); --check compares both; a page without the block is refused', () => {
    const d = tmp(); const f = writeFixtures(d); const page = join(d, 'index.html');
    writeFileSync(page, readFileSync(join(ROOT, 'site', 'index.html')));
    const args = ['--swarm-index', f.swarmBundle, '--swarm-index', f.swarmCapsule, '--filecoin-index', f.filecoinCapsule, '--anchors', f.anchorMainnet, '--capsule-layer', 'synthetic'];
    const w = run(...args, '--out', join(d, 'c.json'), '--html', page);
    assert.equal(w.status, 0, w.stderr);
    const html = readFileSync(page, 'utf8');
    const still = html.slice(html.indexOf('<!-- ohana:copies:start -->'), html.indexOf('<!-- ohana:copies:end -->'));
    assert.equal((still.match(/<li class="copy /g) || []).length, 3, 'the three proven copies, before any script runs');
    assert.doesNotMatch(still, /No network copy yet/, 'never a stale "no copy yet" beside a proven list');
    assert.equal(html.replace(still, ''), readFileSync(join(ROOT, 'site', 'index.html'), 'utf8').replace(/<!-- ohana:copies:start -->[\s\S]*?(?=<!-- ohana:copies:end -->)/, ''), 'nothing else on the page changed');
    assert.equal(run(...args, '--check', join(d, 'c.json'), '--html', page).status, 0);
    writeFileSync(page, html.replace('<li class="copy ', '<li class="copy x '));
    assert.equal(run(...args, '--check', join(d, 'c.json'), '--html', page).status, 1, 'a static block that differs is STALE');
    writeFileSync(page, '<html><body>no block</body></html>');
    const r = run(...args, '--out', join(d, 'c2.json'), '--html', page);
    assert.equal(r.status, 3); assert.match(r.stderr, /no single <!-- ohana:copies:start -->/);
  });

  test('a mainnet anchor wins over a testnet one for the same copy; anchors may come as an array in one file', () => {
    const sc = file('sc.index.json', swarmCapsuleIndex()); const dg = sha(sc.buf);
    const both = file('both.json', JSON.stringify([verifyResult({ network: 'testnet', topic: '0.0.9000002', sequence: 2, digest: dg }), anchorResult({ network: 'mainnet', topic: '0.0.9000001', sequence: 9, digest: dg })]));
    const r = buildCopies({ swarm: [sc], anchors: [both], capsuleLayer: 'synthetic' });
    assert.deepEqual(r.doc.copies[0].anchor, { network: 'mainnet', topic: '0.0.9000001', sequence: 9, consensus_timestamp: '1796526072.123456789' });
  });
});

describe('refusals — nothing unproven, unknown or stray reaches the shelf', () => {
  test('a .partial.json (UNPROVEN) is refused by NAME and by CONTENT (renamed), exit 3', () => {
    const d = tmp(); const f = writeFixtures(d);
    const r = run('--swarm-index', f.partial, '--out', join(d, 'x.json'));
    assert.equal(r.status, 3); assert.match(r.stderr, /\.partial\.json — the driver's UNPROVEN leftovers/);
    const renamed = join(d, 'looks-fine.index.json'); writeFileSync(renamed, readFileSync(f.partial));
    const r2 = run('--swarm-index', renamed, '--out', join(d, 'x.json'));
    assert.equal(r2.status, 3); assert.match(r2.stderr, /marked UNPROVEN/);
    assert.throws(() => copyFromIndex(file('a.json', { ...swarmBundleIndex(), status: 'UNPROVEN' }), 'swarm'), /UNPROVEN/);
    assert.throws(() => copyFromIndex(file('a.json', { ...swarmBundleIndex(), written_at: undefined }), 'swarm'), /no written_at/);
    assert.throws(() => copyFromIndex(file('a.json', { ...swarmBundleIndex(), proof: { ...swarmBundleIndex().proof, retrievable: false } }), 'swarm'), /no independent read proof/);
    assert.throws(() => copyFromIndex(file('a.json', { ...swarmCapsuleIndex(), proofs: 4 }), 'swarm', { capsuleLayer: 'synthetic' }), /every object must be proven/);
  });

  test('unknown networks and chains are refused; a Swarm index passed as Filecoin is refused; a loopback proof is a rehearsal', () => {
    assert.throws(() => copyFromIndex(file('a.json', { ...swarmBundleIndex(), network: 'ipfs' }), 'swarm'), /unknown network/);
    assert.throws(() => copyFromIndex(file('a.json', swarmBundleIndex()), 'filecoin'), /a swarm index, passed as --filecoin-index/);
    assert.throws(() => copyFromIndex(file('a.json', filecoinCapsuleIndex({ chain: 'testnet' })), 'filecoin', { capsuleLayer: 'synthetic' }), /unknown Filecoin chain/);
    assert.throws(() => copyFromIndex(file('a.json', filecoinCapsuleIndex({ chain: undefined, chain_id: 1 })), 'filecoin', { capsuleLayer: 'synthetic' }), /unknown Filecoin chain id/);
    assert.equal(copyFromIndex(file('a.json', filecoinCapsuleIndex({ chain: undefined, chain_id: 314 })), 'filecoin', { capsuleLayer: 'synthetic' }).entry.chain, 'mainnet');
    assert.equal(copyFromIndex(file('a.json', filecoinCapsuleIndex({ chain: undefined, chain_id: 314159 })), 'filecoin', { capsuleLayer: 'synthetic' }).entry.chain, 'calibration');
    assert.throws(() => copyFromIndex(file('a.json', filecoinCapsuleIndex({ chain: undefined, chain_id: undefined })), 'filecoin', { capsuleLayer: 'synthetic' }), /does not name its chain/);
    assert.throws(() => copyFromIndex(file('a.json', filecoinCapsuleIndex({ chain: 'calibration' })), 'filecoin', { capsuleLayer: 'synthetic' }), /disagrees with itself/, 'chain and chain_id must agree');
    assert.throws(() => copyFromIndex(file('a.json', filecoinCapsuleIndex({ chain: 'mainnet' })), 'filecoin', { capsuleLayer: 'synthetic', filecoinChain: 'calibration' }), /disagrees with itself/);
    const badPiece = filecoinCapsuleIndex(); badPiece.copies[0].pieceCid = 'bafkzcibnotapiececid';
    assert.throws(() => copyFromIndex(file('a.json', badPiece), 'filecoin', { capsuleLayer: 'synthetic' }), /not a PieceCID v2/);
    assert.throws(() => copyFromIndex(file('a.json', { ...swarmCapsuleIndex(), verified_from: 'http://127.0.0.1:1633' }), 'swarm', { capsuleLayer: 'synthetic' }), /not a public https node/);
    assert.throws(() => copyFromIndex(file('a.json', { ...swarmCapsuleIndex(), verified_from: 'https://127.0.0.1:1633' }), 'swarm', { capsuleLayer: 'synthetic' }), /not a public https node/);
    assert.throws(() => copyFromIndex(file('a.json', { ...swarmCapsuleIndex(), verified_from: 'https://bee.example.org' }), 'swarm', { capsuleLayer: 'synthetic' }), /say --swarm-chain/);
    assert.equal(copyFromIndex(file('a.json', { ...swarmCapsuleIndex(), verified_from: 'https://bee.example.org' }), 'swarm', { capsuleLayer: 'synthetic', swarmChain: 'testnet' }).entry.chain, 'testnet');
    assert.throws(() => copyFromIndex(file('a.json', swarmCapsuleIndex()), 'swarm', { capsuleLayer: 'synthetic', swarmChain: 'testnet' }), /public MAINNET gateway/);
    const d = tmp(); const f = writeFixtures(d);
    const noLayer = run('--swarm-index', f.swarmCapsule, '--out', join(d, 'x.json'));
    assert.equal(noLayer.status, 2); assert.match(noLayer.stderr, /--capsule-layer synthetic\|private-ciphertext/);
    assert.equal(run('--swarm-index', f.swarmCapsule, '--capsule-layer', 'public', '--out', join(d, 'x.json')).status, 2, 'a capsule is never the public layer');
    assert.equal(run('--bogus', 'x', '--out', join(d, 'x.json')).status, 2);
    assert.equal(run('--swarm-index', f.swarmBundle).status, 2, '--out or --check');
  });

  test('anchors: a dry run, another verdict, a failed status, an unknown network or a stray digest are refused', () => {
    const sb = file('sb.index.json', swarmBundleIndex()); const dg = sha(sb.buf);
    const ok = anchorResult({ network: 'mainnet', topic: '0.0.9000001', sequence: 1, digest: dg });
    assert.equal(anchorFrom(ok, 'x').digest, dg);
    assert.throws(() => anchorFrom({ ...ok, dry_run: true }, 'x'), /DRY RUN/);
    assert.throws(() => anchorFrom({ ...ok, status: 'INVALID_TOPIC_ID' }, 'x'), /not a successful/);
    assert.throws(() => anchorFrom({ ...ok, network: 'previewnet' }, 'x'), /unknown anchor network/);
    assert.throws(() => anchorFrom({ ...ok, sequence: 0 }, 'x'), /not understood/);
    assert.throws(() => anchorFrom({ ...verifyResult({ network: 'testnet', topic: '0.0.9000002', sequence: 1, digest: dg }), verdict: 'NOT_FOUND_IN_WINDOW' }, 'x'), /not ANCHORED/);
    assert.throws(() => buildCopies({ swarm: [sb], anchors: [file('a.json', JSON.stringify(anchorResult({ network: 'mainnet', topic: '0.0.9000001', sequence: 1, digest: sha('another file') })))] }), /matches no copy/);
    // a bundle may be anchored by its tar's sha-256 as well as by its index file
    assert.equal(buildCopies({ swarm: [sb], anchors: [file('a.json', JSON.stringify(verifyResult({ network: 'testnet', topic: '0.0.9000002', sequence: 4, digest: swarmBundleIndex().sha256 })))] }).doc.copies[0].anchor.sequence, 4);
  });

  test('size caps: more copies than the shelf shows are refused; the same copy twice is refused; an input over 1 MiB is refused', () => {
    const many = Array.from({ length: 13 }, (_, i) => { const x = swarmBundleIndex(); x.reference = sha(`r${i}`); x.proof = { ...x.proof, reference: x.reference }; return file(`i${i}.json`, x); });
    assert.throws(() => buildCopies({ swarm: many }), /the shelf shows at most 12/);
    assert.throws(() => buildCopies({ swarm: [file('a.json', swarmBundleIndex()), file('b.json', swarmBundleIndex())] }), /the same copy twice/);
    const d = tmp(); const big = join(d, 'big.json'); writeFileSync(big, JSON.stringify({ pad: 'x'.repeat(1 << 20) }));
    const r = run('--swarm-index', big, '--out', join(d, 'x.json'));
    assert.equal(r.status, 3); assert.match(r.stderr, /larger than 1 MiB/);
  });
});

describe('contracts with the real tools', () => {
  test('the hcs-anchor CLI (offline dry-run) hashes an index file exactly as this tool matches it — and its dry-run JSON itself is refused', () => {
    const d = tmp(); const f = writeFixtures(d);
    const r = spawnSync(process.execPath, [ANCHOR_CLI, 'dry-run', '--file', f.swarmCapsule, '--kind', 'copy', '--network', 'mainnet', '--topic', '0.0.9000001', '--json'], { encoding: 'utf8', cwd: ROOT });
    assert.equal(r.status, 0, r.stderr);
    const dry = JSON.parse(r.stdout);
    assert.equal(dry.sha256, f.scDigest);
    assert.throws(() => anchorFrom(dry, 'dry'), /DRY RUN/);
    const live = { ...dry, dry_run: false, action: 'anchor', status: 'SUCCESS', sequence: 1, consensus_timestamp: null };
    const out = buildCopies({ swarm: [file('swarm-capsule.index.json', readFileSync(f.swarmCapsule, 'utf8'))], anchors: [file('live.json', JSON.stringify(live))], capsuleLayer: 'synthetic' });
    assert.deepEqual(out.doc.copies[0].anchor, { network: 'mainnet', topic: '0.0.9000001', sequence: 1, consensus_timestamp: null });
  });

  test('the real driver (tools/sanctuary-copy.mjs, fake Bee): its bundle and capsule indexes are read; a loopback proof is refused until it names a public https node', async () => {
    const BATCH = 'cd'.repeat(32); const FAST = { timeoutMs: 60, intervalMs: 10 };
    const bee = async (o) => { const b = await startFakeBee({ batches: [BATCH], ...o }); bees.push(b); return b; };
    const network = new Map(); const up = await bee({ network }); const gw = await bee({ network, batches: [] });
    const o = generateOwnerKeys(); const k = { publicKey: o.publicKey, secretKey: o.secretKey, pkcs8: o.exportSecretPkcs8() };
    // the public layer: a marked staging folder → the driver's deterministic tar → consent → POST /bytes → proof from the other node
    const pub = tmp(); mkdirSync(join(pub, 'kb')); writeFileSync(join(pub, 'kb', 'facts.md'), '# synthetic public facts\nOpen Source Orchestra\n'); writeFileSync(join(pub, LAYER_MARKER), 'LAYER=public\n');
    const { tar } = await buildBundle(pub); const vb = verifyBundleTar(tar);
    const consent = signBundleConsent({ tarSha256: sha(tar), tarBytes: tar.length, manifestSha256: vb.manifest_sha256, files: vb.manifest.files.length, network: 'swarm', ownerKeys: k });
    const outB = await bundleToSwarm({ tar, bee: up.url, gateway: gw.url, batch: BATCH, consent, ownerPub: k.publicKey, confirm: FAST });
    const idxB = { written_at: new Date().toISOString(), network: 'swarm', ...outB }; // exactly what main() writes after a full proof
    assert.throws(() => copyFromIndex(file('b.json', idxB), 'swarm'), /proof\.gateway .* is not a public https node/);
    const eB = copyFromIndex(file('b.json', { ...idxB, proof: { ...idxB.proof, gateway: GATEWAY } }), 'swarm').entry;
    assert.deepEqual([eB.layer, eB.ref, eB.files, eB.bytes, eB.chain], ['public', outB.reference, 1, tar.length, 'mainnet']);
    // a synthetic capsule: consent-gated objects, every reference proven, verified from the other node
    const srcDir = tmp(); mkdirSync(join(srcDir, 'memory')); writeFileSync(join(srcDir, 'memory', 'MEMORY.md'), '# synthetic agent memory\nnothing real\n');
    const rec = generateX25519(); const outDir = tmp();
    const c = await createCapsule({ srcDir, outDir, ownerSecretKey: k.secretKey, refKey: Buffer.alloc(32, 7), agent: { slug: 'synthetic-agent', name: 'Synthetic', born: '2026-12-05' },
      recipients: [{ kid: 'rec-1', type: 'x25519', publicKey: rec.publicKey }], policy: { allow: ['memory/**'], deny: [] } });
    const dir = c.dir ?? join(outDir, c.capsule_id ?? c.capsuleId);
    const header = JSON.parse(readFileSync(join(dir, 'capsule.json'), 'utf8'));
    const outC = await capsuleToSwarm({ dir, bee: up.url, gateway: gw.url, batch: BATCH, consent: signConsent({ agentRef: header.agent_ref, artistChoice: 'public', noTakedownAck: true, ownerKeys: k }), ownerPub: k.publicKey, confirm: FAST });
    const idxC = { written_at: new Date().toISOString(), network: 'swarm', ...outC };
    assert.throws(() => copyFromIndex(file('c.json', idxC), 'swarm', { capsuleLayer: 'synthetic' }), /verified_from .* is not a public https node/);
    const eC = copyFromIndex(file('c.json', { ...idxC, verified_from: GATEWAY }), 'swarm', { capsuleLayer: 'synthetic' }).entry;
    assert.equal(eC.ref, outC.copies.find((x) => x.path.endsWith('/capsule.json')).reference);
    assert.deepEqual([eC.objects, eC.bytes, eC.layer], [outC.objects, outC.bytes, 'synthetic']);
    assert.equal(copiesView({ spec: 'ohana-copies/0.1', copies: [eB, eC] }).items.length, 2, 'and the page shows both');
  });
});

// ── PAʻA round 2, L-H1: the REAL `sanctuary-copy filecoin` index (written by the driver's own main(), the fake Synapse as the owner's SDK, fake providers that
//    serve the fake's pieces at each copy's retrievalUrl — exactly as packages/reserve/test/sanctuary-copy-filecoin.test.mjs drives it) ──
const KEY = '0x' + 'a1'.repeat(32); // obviously synthetic, generated here: the "wallet key" the fake never uses
function providersOf(f, { down = [] } = {}) {
  return async (url) => {
    const u = new URL(url); const m = /^provider-(\d+)\.invalid$/.exec(u.hostname);
    if (!m) return new Response('no such host', { status: 502 });
    if (down.includes(Number(m[1]))) return new Response('down', { status: 503 });
    const p = f.pieces.get(u.pathname.replace(/^\/piece\//, ''));
    return p ? new Response(Buffer.from(p.bytes), { status: 200 }) : new Response('not found', { status: 404 });
  };
}
const fakeSdk = (f) => async () => ({ Synapse: { create: () => f.client }, chains: { calibration: { id: 314159 }, mainnet: { id: 314 } }, toAccount: () => ({ address: '0x' + 'ab'.repeat(20) }), version: 'fake-3.2.0' });
async function realFilecoin({ what = 'capsule', down = [] } = {}) {
  const d = tmp(); const a = await makeSyntheticAgent({ out: join(d, 'agent') });
  writeFileSync(join(d, 'owner.pub'), a.ownerPub + '\n');
  writeFileSync(join(d, 'wallet.key'), KEY + '\n', { mode: 0o600 }); chmodSync(join(d, 'wallet.key'), 0o600);
  const k = { secretKey: a.owner.secretKey, publicKey: a.owner.publicKey };
  let args;
  if (what === 'capsule') {
    writeFileSync(join(d, 'consent.json'), JSON.stringify(signFilecoinConsent({ agentRef: a.agent_ref, chain: 'calibration', ownerKeys: k })));
    args = ['--capsule', a.dir];
  } else {
    const pub = join(d, 'pub'); mkdirSync(join(pub, 'kb'), { recursive: true }); writeFileSync(join(pub, 'kb', 'facts.md'), '# synthetic public facts\nOpen Source Orchestra\n'); writeFileSync(join(pub, LAYER_MARKER), 'LAYER=public\n');
    const { tar } = await buildBundle(pub); writeFileSync(join(d, 'b.tar'), tar); const vb = verifyBundleTar(tar);
    writeFileSync(join(d, 'consent.json'), JSON.stringify(signBundleConsent({ tarSha256: sha(tar), tarBytes: tar.length, manifestSha256: vb.manifest_sha256, files: vb.manifest.files.length, network: 'filecoin', chain: 'calibration', ownerKeys: k })));
    args = ['--bundle', join(d, 'b.tar')];
  }
  const f = startFakeSynapse(); const index = join(d, 'fc.index.json'); const lines = [];
  let exit = 0;
  try {
    await driverMain(['filecoin', ...args, '--network', 'calibration', '--consent-file', join(d, 'consent.json'), '--owner-pub-file', join(d, 'owner.pub'), '--index-out', index, '--confirm-timeout-s', '0'],
      { env: { OHANA_LIVE: '1', OHANA_FILECOIN_KEY_FILE: join(d, 'wallet.key') }, load: fakeSdk(f), fetchImpl: providersOf(f, { down }), out: (t) => lines.push(t), err: (t) => lines.push(t) });
  } catch (e) { exit = e.exit ?? 1; lines.push(e.message); }
  return { d, a, index, partial: `${index}.partial.json`, exit, text: lines.join('') };
}
const mutated = (path, fn) => { const j = JSON.parse(readFileSync(path, 'utf8')); fn(j); return file('fc.index.json', j); };

describe('the REAL filecoin driver index (PAʻA round 2, L-H1) — every piece must carry the driver\'s own success proof', () => {
  test('a capsule index written by `sanctuary-copy filecoin --capsule` is read: every piece proven, the header\'s PieceCID shown, calibration labelled as such', async () => {
    const r = await realFilecoin();
    assert.equal(r.exit, 0, r.text); assert.ok(existsSync(r.index)); assert.equal(existsSync(r.partial), false);
    const idx = JSON.parse(readFileSync(r.index, 'utf8'));
    assert.ok(Array.isArray(idx.proofs) && idx.proofs.length === r.a.objects, 'the driver LISTS its proofs (the first version of this tool compared that list with a number)');
    const e = copyFromIndex(file('fc.index.json', readFileSync(r.index, 'utf8')), 'filecoin', { capsuleLayer: 'synthetic' }).entry;
    assert.deepEqual([e.network, e.chain, e.layer, e.objects, e.bytes, e.read_via], ['filecoin', 'calibration', 'synthetic', r.a.objects, idx.bytes, null]);
    assert.equal(e.ref, idx.copies.find((c) => c.path.endsWith('/capsule.json')).pieceCid);
    const v = copiesView({ spec: 'ohana-copies/0.1', copies: [e] });
    assert.equal(v.items.length, 1); assert.equal(v.items[0].chainLabel, 'calibration');
    // the fixture the page tests and the browser runner use has the driver's shape, key for key
    const fx = filecoinCapsuleIndex();
    assert.deepEqual(Object.keys(fx).sort(), Object.keys(idx).sort(), 'top-level keys');
    assert.deepEqual(Object.keys(fx.proofs[0]).sort(), Object.keys(idx.proofs[0]).sort(), 'proof keys');
    assert.deepEqual(Object.keys(fx.proofs[0].copies[0]).sort(), Object.keys(idx.proofs[0].copies[0]).sort(), 'provider-copy keys');
    assert.deepEqual(Object.keys(fx.copies[0]).sort(), Object.keys(idx.copies[0]).sort(), 'copy keys');
  });

  test('missing, empty, short or weakened proofs are REFUSED (the backwards check accepted "no proofs" as proven)', async () => {
    const r = await realFilecoin(); assert.equal(r.exit, 0, r.text);
    const L = { capsuleLayer: 'synthetic' };
    const cases = [
      [(j) => { delete j.proofs; }, /piece proofs for/],
      [(j) => { j.proofs = []; }, /0 piece proofs for/],
      [(j) => { j.proofs.pop(); }, /piece proofs for/],
      [(j) => { j.pieces_proven = j.objects - 1; }, /piece proofs for/],
      [(j) => { delete j.min_copies; }, /no min_copies/],
      [(j) => { j.proofs[0].sdk_download = 'other bytes'; }, /no exact download by PieceCID/],
      [(j) => { j.proofs[0].piece_cid_recomputed = false; }, /not recomputed/],
      [(j) => { j.proofs[0].proven_copies = 0; }, /provider copies served our bytes/],
      [(j) => { for (const c of j.proofs[0].copies) c.served = false; }, /provider copies served our bytes/],
      [(j) => { for (const c of j.proofs[0].copies) c.retrievalUrl = String(c.retrievalUrl).replace('https:', 'http:'); }, /provider copies served our bytes/],
      [(j) => { j.proofs[0].min_copies = 3; }, /min_copies not understood/],
      [(j) => { j.proofs[1].pieceCid = j.proofs[0].pieceCid; }, /another PieceCID/],
      [(j) => { j.proofs[1].path = j.proofs[0].path; }, /not exactly one proof/],
      [(j) => { delete j.what; }, /not a capsule index/],
    ];
    for (const [fn, why] of cases) assert.throws(() => copyFromIndex(mutated(r.index, fn), 'filecoin', L), why, String(fn));
    assert.ok(copyFromIndex(mutated(r.index, () => {}), 'filecoin', L).entry, 'the untouched index still passes');
  });

  test('a bundle index written by `sanctuary-copy filecoin --bundle` is read (the public layer); its proof must be there and name the tar\'s own bytes', async () => {
    const r = await realFilecoin({ what: 'bundle' });
    assert.equal(r.exit, 0, r.text);
    const e = copyFromIndex(file('fc.index.json', readFileSync(r.index, 'utf8')), 'filecoin').entry;
    const idx = JSON.parse(readFileSync(r.index, 'utf8'));
    assert.deepEqual([e.layer, e.chain, e.ref, e.files, e.bytes], ['public', 'calibration', idx.pieceCid, idx.files, idx.bytes]);
    assert.throws(() => copyFromIndex(mutated(r.index, (j) => { delete j.proof; }), 'filecoin'), /no proof for this piece/);
    assert.throws(() => copyFromIndex(mutated(r.index, (j) => { j.proof.sha256 = sha('other'); }), 'filecoin'), /other bytes than the tar/);
    assert.throws(() => copyFromIndex(mutated(r.index, (j) => { j.proof.sdk_download = 'failed'; }), 'filecoin'), /no exact download/);
  });

  test('a failed run (every provider down) writes NO index and a .partial.json marked UNPROVEN — refused by name, and by content when renamed', async () => {
    const r = await realFilecoin({ down: [1, 2] });
    assert.equal(r.exit, 1, r.text); assert.equal(existsSync(r.index), false); assert.ok(existsSync(r.partial));
    const part = readFileSync(r.partial, 'utf8');
    assert.throws(() => copyFromIndex(file('fc.index.json.partial.json', part), 'filecoin', { capsuleLayer: 'synthetic' }), /\.partial\.json — the driver's UNPROVEN leftovers/);
    assert.throws(() => copyFromIndex(file('fc.index.json.partial.2026-12-06T03-12-00-000Z.json', part), 'filecoin', { capsuleLayer: 'synthetic' }), /UNPROVEN leftovers/, 'a partial kept aside by the driver');
    assert.throws(() => copyFromIndex(file('renamed.json', part), 'filecoin', { capsuleLayer: 'synthetic' }), /marked UNPROVEN/);
    const inProgress = JSON.parse(part); inProgress.status = 'IN PROGRESS — UNPROVEN: written while the run was going';
    assert.throws(() => copyFromIndex(file('renamed.json', JSON.stringify(inProgress)), 'filecoin', { capsuleLayer: 'synthetic' }), /marked UNPROVEN/);
  });
});

describe('mutation twins — break one line in a throw-away copy, the same check goes red', () => {
  async function twin(from, to) {
    const src = await readFile(TOOL, 'utf8');
    assert.equal(src.split(from).length - 1, 1, `mutation target must occur exactly once: ${from.slice(0, 70)}`);
    const p = join(dirname(TOOL), `.twin-copies-${process.pid}-${tmps.length}.mjs`);
    await writeFile(p, src.replace(from, to)); tmps.push(p);
    return import(pathToFileURL(p).href);
  }
  test('twin 1: drop the partial refusal → an UNPROVEN leftover would reach the shelf (red)', async () => {
    const m = await twin("  if (/\\.partial(?:\\.[^/]*)?\\.json$/i.test(file.name)) throw new Refusal(", "  if (false) throw new Refusal(");
    const m2 = await twin("  if (/UNPROVEN|IN PROGRESS/i.test(String(idx.status ?? '')) || Object.hasOwn(idx, 'pushed_references') || Object.hasOwn(idx, 'pushed_pieces') || Object.hasOwn(idx, 'error')) throw", '  if (false) throw');
    const partial = file('x.index.json.partial.json', { ...swarmBundleIndex(), status: 'UNPROVEN — the run failed' });
    assert.throws(() => copyFromIndex(partial, 'swarm'), /partial/);
    assert.throws(() => m.copyFromIndex(partial, 'swarm'), /UNPROVEN/, 'twin 1a still refuses by content');
    assert.equal(m2.copyFromIndex({ ...partial, name: 'renamed.json' }, 'swarm').entry.state, 'proven', 'twin 1b takes a renamed partial as proven (red)');
  });
  test('twin 2: ignore a stray anchor → a wrong file would pass silently (red)', async () => {
    const m = await twin('    if (!owners.length) throw new Refusal(', '    if (false) throw new Refusal(');
    const sb = file('sb.index.json', swarmBundleIndex());
    const stray = file('a.json', JSON.stringify(anchorResult({ network: 'mainnet', topic: '0.0.9000001', sequence: 1, digest: sha('another file') })));
    assert.equal(m.buildCopies({ swarm: [sb], anchors: [stray] }).doc.copies.length, 1, 'the twin accepts it (red)');
    assert.throws(() => buildCopies({ swarm: [sb], anchors: [stray] }), /matches no copy/);
  });
  test('twin 3: forget the loopback hostnames → a rehearsal on 127.0.0.1 would look like a public copy (red)', async () => {
    const m = await twin("if (u.protocol !== 'https:' || ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname))", "if (u.protocol !== 'https:')");
    const idx = file('a.json', { ...swarmCapsuleIndex(), verified_from: 'https://127.0.0.1:1633' });
    assert.equal(m.copyFromIndex(idx, 'swarm', { capsuleLayer: 'synthetic', swarmChain: 'mainnet' }).entry.checked_from, 'https://127.0.0.1:1633', 'the twin (red)');
    assert.throws(() => copyFromIndex(idx, 'swarm', { capsuleLayer: 'synthetic', swarmChain: 'mainnet' }), /not a public https node/);
  });
  test('twin 5 (L-H1): skip the Filecoin proof list → an index with NO proofs would be "proven" (red — the bug PAʻA found)', async () => {
    const m = await twin('    } else {\n      // the filecoin driver lists them: one proof record per piece', '    } else if (false) {\n      // the filecoin driver lists them: one proof record per piece');
    const bare = filecoinCapsuleIndex(); delete bare.proofs;
    assert.equal(m.copyFromIndex(file('a.json', bare), 'filecoin', { capsuleLayer: 'synthetic' }).entry.state, 'proven', 'the twin takes it (red)');
    assert.throws(() => copyFromIndex(file('a.json', bare), 'filecoin', { capsuleLayer: 'synthetic' }), /piece proofs for/);
  });
  test('twin 6 (L-H1): forget the SDK download → a piece read back as OTHER bytes would pass (red)', async () => {
    const m = await twin("if (p.sdk_download !== 'exact' || !HEX64.test(String(p.sha256)))", 'if (!HEX64.test(String(p.sha256)))');
    const bad = filecoinCapsuleIndex(); bad.proofs[0].sdk_download = 'other bytes';
    assert.equal(m.copyFromIndex(file('a.json', bad), 'filecoin', { capsuleLayer: 'synthetic' }).entry.state, 'proven', 'the twin (red)');
    assert.throws(() => copyFromIndex(file('a.json', bad), 'filecoin', { capsuleLayer: 'synthetic' }), /no exact download/);
  });
  test('twin 7 (L-H1): forget the provider copies → a piece no provider served would pass (red)', async () => {
    const m = await twin('if (!posInt(p.proven_copies) || p.proven_copies < p.min_copies || served.length !== p.proven_copies) throw', 'if (false) throw');
    const bad = filecoinCapsuleIndex(); bad.proofs[0].proven_copies = 0; for (const c of bad.proofs[0].copies) c.served = false;
    delete bad.proofs[0].required_copies; delete bad.proofs[0].deal_state;   // an older proof (before 23 Dec 2026): this twin is about the served-copies rule alone
    assert.equal(m.copyFromIndex(file('a.json', bad), 'filecoin', { capsuleLayer: 'synthetic' }).entry.state, 'proven', 'the twin (red)');
    assert.throws(() => copyFromIndex(file('a.json', bad), 'filecoin', { capsuleLayer: 'synthetic' }), /provider copies served our bytes/);
  });
  test('twin 8 (deal state, 23 Dec 2026): drop the required_copies rule → a proof that required 3 copies and proved 2 would pass (red)', async () => {
    const m = await twin('if (p.required_copies !== undefined && (!posInt(p.required_copies) || p.required_copies < p.min_copies || p.proven_copies < p.required_copies)) throw', 'if (false) throw');
    const bad = filecoinCapsuleIndex(); bad.proofs[0].required_copies = 3; bad.proofs[0].deal_state = 'incomplete-but-every-copy-served';
    assert.equal(m.copyFromIndex(file('a.json', bad), 'filecoin', { capsuleLayer: 'synthetic' }).entry.state, 'proven', 'the twin (red)');
    assert.throws(() => copyFromIndex(file('a.json', bad), 'filecoin', { capsuleLayer: 'synthetic' }), /required 3 copies and proved 2/);
    const odd = filecoinCapsuleIndex(); odd.proofs[0].deal_state = 'whatever';
    assert.throws(() => copyFromIndex(file('a.json', odd), 'filecoin', { capsuleLayer: 'synthetic' }), /deal_state not understood/);
  });
  test('twin 4: drop the sort → the same inputs in another order give other bytes (red)', async () => {
    const m = await twin('  const copies = made.map((m) => m.entry).sort(', '  const copies = made.map((m) => m.entry); [].sort(');
    const a = file('a.json', swarmBundleIndex()); const b = file('b.json', swarmCapsuleIndex());
    assert.notEqual(m.buildCopies({ swarm: [a, b], capsuleLayer: 'synthetic' }).text, m.buildCopies({ swarm: [b, a], capsuleLayer: 'synthetic' }).text, 'the twin (red)');
    assert.equal(buildCopies({ swarm: [a, b], capsuleLayer: 'synthetic' }).text, buildCopies({ swarm: [b, a], capsuleLayer: 'synthetic' }).text);
  });
});
