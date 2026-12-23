#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// freenet-rehearsal — ONE synthetic agent (Aria, no real memory) rests and wakes through the thirds v0.2 TRIANGLE (Swarm · Filecoin · the third = Storj)
// plus a local fs MIRROR, with every signed receipt anchored on Hedera TESTNET, and every side read back INDEPENDENTLY of the adapter that wrote it.
// Written by machines of the ʻohana (lane `freenet`, 23 Dec 2026). $0 only: test networks, faucets and stand-ins — never mainnet, never a card, never the owner's accounts.
//
//   OHANA_FREENET_CONFIG=/abs/0600-config.json node tools/freenet-rehearsal.mjs [--json]
//
// The config names, per side, a MODE the receipt table repeats verbatim — the tool never upgrades a stand-in to "real" in its own words:
//   swarm:    { mode: "bee" | "standin", bee?: "http://127.0.0.1:1633", batchId?: "<64 hex>", realNode?: "http://127.0.0.1:1643" }
//             "bee" = a real Bee node holding a usable postage batch (testnet or mainnet — the node decides); "standin" = the kit's loopback fake Bee
//             (packages/reserve/test/helpers/fake-bee.mjs: the documented /bytes shapes, a sha-256 where a real node answers a BMT hash). `realNode`, when
//             given, is probed read-only (health · /node · /peers · an unpaid POST /bytes, which a real node must refuse) and reported beside the stand-in.
//   filecoin: { mode: "synapse" | "standin", network: "calibration", synapseDir?, keyFile? }  "synapse" = the owner's @filoz/synapse-sdk install (as
//             tools/filecoin-live.mjs loads it) on CALIBRATION (mainnet is refused here: OHANA_MAINNET is never read by this tool); "standin" = the kit's
//             in-process fake Synapse (helpers/fake-synapse.mjs; real CommP v2 PieceCIDs, no provider, no chain).
//   storj:    { mode: "storj" | "standin", endpoint, region, bucket, credentials: { accessKeyId, secretAccessKey } }  both run the kit's REAL storj→s3 driver
//             (SigV4 from node:crypto); "standin" names a loopback S3 API such as moto or MinIO and is reported as that, never as Storj.
//   hedera:   { mode: "real", network: "testnet", topic: "0.0.x", operatorFile: "/abs/0600 file" }  the hcs-anchor adapter; testnet only here.
//   runsDir:  where this run's folder goes (keys 0600, folder 0700) — the owner's machine, never the repository.
//
// What it does, in order (the STORY): keys → the three sides + the mirror → the thirds composite → a Reserve over [composite, the owner's second place] →
// Aria registered from the starter pack (minus its planted dummy secret) → REST (0.2 capsule, hybrid wraps; receipt `rested`, anchored) → a ciphertext DRILL
// (receipt `drill`, anchored) → WAKE through the wake gate (restore from the copies; receipt `woke`, anchored) → one question answered from restored memory →
// verifyChain → every anchor read back KEYLESS from the public mirror node (verdict must be ANCHORED) → every object read back from every side by an
// INDEPENDENT reader (raw HTTP / the SDK's download / a raw S3 GET / the mirror file) and hashed → a receipt table. Exit 0 only when every claim held.
// Nothing here is a test of the kit (those are under tests/); it is the owner's rehearsal, and it says plainly which side was real.
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { cp, mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const R = await import(pathToFileURL(join(REPO, 'packages/reserve/src/index.mjs')).href);
const CC = await import(pathToFileURL(join(REPO, 'packages/capsule-core/src/index.mjs')).href);
const HCS = await import(pathToFileURL(join(REPO, 'packages/hcs-anchor/src/adapter.mjs')).href);
const RB = await import(pathToFileURL(join(REPO, 'packages/hcs-anchor/src/readback.mjs')).href);

const sha256 = (b) => createHash('sha256').update(b).digest('hex');
const JSON_ARGS = process.argv.includes('--json');
const out = (s = '') => process.stdout.write(s + '\n');
const claims = [];
const claim = (ok, text) => { claims.push({ ok: Boolean(ok), text }); out(`${ok ? '✓' : '✗'} ${text}`); if (!ok) process.exitCode = 1; };
const short = (s, n = 12) => (typeof s === 'string' && s.length > n ? s.slice(0, n) + '…' : s);
const hex64 = (n = 32) => createHash('sha256').update(`${Date.now()}-${Math.random()}-${n}`).digest('hex');

function loadConfig() {
  const p = process.env.OHANA_FREENET_CONFIG;
  if (!p || !p.startsWith('/')) { out('usage: OHANA_FREENET_CONFIG=/abs/0600-config.json node tools/freenet-rehearsal.mjs [--json]'); process.exit(2); }
  const cfg = JSON.parse(readFileSync(p, 'utf8'));
  for (const k of ['swarm', 'filecoin', 'storj', 'hedera', 'runsDir']) if (!cfg[k]) { out(`config: missing "${k}"`); process.exit(2); }
  if (cfg.filecoin.network && cfg.filecoin.network !== 'calibration') { out('refused: this rehearsal runs Filecoin on calibration only (law L16/L19 — mainnet is another tool, another day, his word)'); process.exit(3); }
  if (cfg.hedera.network && cfg.hedera.network !== 'testnet') { out('refused: this rehearsal anchors on Hedera testnet only'); process.exit(3); }
  return cfg;
}

/** independent read-back helpers: none of these use the adapter that wrote the object */
async function rawGet(url) { const r = await fetch(url); if (r.status !== 200) return { status: r.status, bytes: null }; return { status: 200, bytes: Buffer.from(await r.arrayBuffer()) }; }

/** an independent S3 reader: python3 -I + boto3 in a child process → { ok, sha256 } — the kit's own driver is never used to check itself */
function s3ReadSha256({ endpoint, region, bucket, key, credentials }) {
  const py = 'import boto3,hashlib,os,sys\ns3=boto3.client("s3",endpoint_url=os.environ["EP"],region_name=os.environ["RG"],aws_access_key_id=os.environ["AK"],aws_secret_access_key=os.environ["SK"])\nb=s3.get_object(Bucket=os.environ["BK"],Key=os.environ["KY"])["Body"].read()\nprint(hashlib.sha256(b).hexdigest())';
  const r = spawnSync('python3', ['-I', '-c', py], { env: { PATH: process.env.PATH, EP: endpoint, RG: region, AK: credentials.accessKeyId, SK: credentials.secretAccessKey, BK: bucket, KY: key }, encoding: 'utf8', timeout: 60_000 });
  if (r.status !== 0) return { ok: false, error: (r.stderr || 'boto3 read failed').split('\n').filter(Boolean).pop()?.slice(0, 160) };
  return { ok: true, sha256: r.stdout.trim() };
}

async function probeRealBee(url) {
  const probe = { url, reachable: false };
  try {
    probe.health = await (await fetch(`${url}/health`)).json();
    probe.node = await (await fetch(`${url}/node`)).json();
    probe.peers = ((await (await fetch(`${url}/peers`)).json()).peers ?? []).length;
    const unpaid = await fetch(`${url}/bytes`, { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: Buffer.from('synthetic') });
    probe.unpaid_post_status = unpaid.status;
    const bogus = await fetch(`${url}/bytes`, { method: 'POST', headers: { 'content-type': 'application/octet-stream', 'swarm-postage-batch-id': 'ab'.repeat(32) }, body: Buffer.from('synthetic') });
    probe.bogus_batch_post_status = bogus.status;
    probe.reachable = true;
  } catch (e) { probe.error = e?.code || e?.name || 'unreachable'; }
  return probe;
}

async function loadSynapse(dir) {
  const entry = (pkg, sub) => {
    const root = join(dir, 'node_modules', ...pkg.split('/'));
    const manifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
    const ex = manifest.exports?.[sub]; const file = typeof ex === 'string' ? ex : ex?.import ?? ex?.default;
    return { href: pathToFileURL(join(root, file)).href, version: manifest.version };
  };
  const sdk = await import(entry('@filoz/synapse-sdk', '.').href);
  const acc = await import(entry('viem', './accounts').href);
  return { sdk, acc, version: entry('@filoz/synapse-sdk', '.').version };
}

const cfg = loadConfig();
const T0 = new Date();
const stamp = T0.toISOString().replace(/[:.]/g, '-');
await mkdir(cfg.runsDir, { recursive: true, mode: 0o700 });
const RUN = await mkdtemp(join(cfg.runsDir, `${stamp}-`));
const root = join(RUN, 'project'); await mkdir(root, { recursive: true, mode: 0o700 });
const report = { tool: 'freenet-rehearsal', started: T0.toISOString(), run_dir: RUN, agent: 'aria (SYNTHETIC — no person, no real memory)', sides: {}, receipts: [], anchors: [], readback: [], claims };
const cleanups = [];

out('ʻOhana Sanctuary — freenet rehearsal. SYNTHETIC agent · $0 · test networks and stand-ins only · nothing published, nothing of anyone\'s memory.');
out(`run folder ${RUN}`);

try {
  // ───────────────────────────── 1 · the owner's keys (hybrid, post-quantum ready — 0.2 capsules) ─────────────────────────────
  const { ownerKeys, refKey } = await R.initKeys(root);
  const keyFiles = await readdir(join(root, 'sanctuary', 'keys'));
  claim(keyFiles.length === 9 && (await Promise.all(keyFiles.map(async (f) => ((await stat(join(root, 'sanctuary', 'keys', f))).mode & 0o777) === 0o600))).every(Boolean), `owner keys: ${keyFiles.length} files, 0600, hybrid (Ed25519 + ML-DSA-65 · X25519 + ML-KEM-768) — made in the run folder, never printed`);

  // ───────────────────────────── 2 · the three sides + the mirror ─────────────────────────────
  const gates = {
    swarm: { agentRef: null, artistChoice: 'public', ownerPub: ownerKeys.publicKey, consent: null },
    filecoin: { agentRef: null, choice: 'ciphertext-copy', ownerPub: ownerKeys.publicKey, consent: null },
    storj: { agentRef: null, choice: 'ciphertext-copy', ownerPub: ownerKeys.publicKey, consent: null },
  };
  // SWARM
  let swarm; let beeUrl; let batchId; let fakeBee = null;
  const swarmSide = { mode: cfg.swarm.mode };
  if (cfg.swarm.mode === 'bee') {
    beeUrl = cfg.swarm.bee; batchId = cfg.swarm.batchId; swarmSide.what = `a real Bee node at ${beeUrl} with the owner's batch ${short(batchId, 8)}`;
  } else {
    const { startFakeBee } = await import(pathToFileURL(join(REPO, 'packages/reserve/test/helpers/fake-bee.mjs')).href);
    batchId = hex64(); fakeBee = await startFakeBee({ batches: [batchId] }); cleanups.push(() => fakeBee.close());
    beeUrl = fakeBee.url; swarmSide.what = 'STAND-IN: the kit\'s loopback fake Bee (documented /bytes shapes; reference = sha-256, not a BMT hash). NOT Swarm.';
  }
  if (cfg.swarm.realNode) { swarmSide.real_node_probe = await probeRealBee(cfg.swarm.realNode); swarmSide.real_node_note = cfg.swarm.realNodeNote ?? null; }
  swarm = R.createSwarmStorage({ bee: beeUrl, batchId, gate: gates.swarm, name: 'swarm' });
  // FILECOIN
  let client; const fcSide = { mode: cfg.filecoin.mode, network: 'calibration' };
  if (cfg.filecoin.mode === 'synapse') {
    const { sdk, acc, version } = await loadSynapse(cfg.filecoin.synapseDir);
    const keyHex = readFileSync(cfg.filecoin.keyFile, 'utf8').trim();
    const account = acc.privateKeyToAccount(keyHex.startsWith('0x') ? keyHex : '0x' + keyHex);
    client = sdk.Synapse.create({ account, chain: sdk.calibration, source: 'ohana-sanctuary-freenet' });
    fcSide.what = `REAL: Filecoin Onchain Cloud on CALIBRATION through @filoz/synapse-sdk ${version} (wallet ${account.address}, its key in a 0600 file)`;
  } else {
    const { startFakeSynapse } = await import(pathToFileURL(join(REPO, 'packages/reserve/test/helpers/fake-synapse.mjs')).href);
    client = startFakeSynapse({ chainId: 314159 }).client;
    fcSide.what = 'STAND-IN: the kit\'s in-process fake Synapse (chain 314159 shape; real CommP v2 PieceCIDs; no provider, no chain, no proof). NOT Filecoin.';
    fcSide.why = cfg.filecoin.standinNote ?? null;
  }
  const filecoin = R.createFilecoinStorage({ client, gate: gates.filecoin, network: 'calibration', name: 'filecoin' });
  // THE THIRD = STORJ (the kit's storj→s3 driver, real SigV4 on the wire either way)
  const storjDriver = R.createStorjDriver({ bucket: cfg.storj.bucket, credentials: cfg.storj.credentials, endpoint: cfg.storj.endpoint, region: cfg.storj.region });
  const third = R.createObjectStorage({ driver: storjDriver, gate: gates.storj, name: 'storj' });
  const storjSide = { mode: cfg.storj.mode, endpoint: cfg.storj.endpoint, bucket: cfg.storj.bucket, account: storjDriver.place() };
  storjSide.what = cfg.storj.mode === 'storj' ? `REAL: Storj through the hosted S3 gateway ${cfg.storj.endpoint}, bucket ${cfg.storj.bucket}` : `STAND-IN: a loopback S3 API (${cfg.storj.standinNote ?? cfg.storj.endpoint}) behind the kit's real storj→s3 driver (SigV4 verified by the kit's tests, not by this stand-in). NOT Storj.`;
  // MIRROR (the owner's disk — zero votes) and the owner's SECOND Reserve-level place (so L5 may reclaim and the wake must restore from storage)
  const mirror = R.createFsStorage({ root: join(RUN, 'mirror-fs'), name: 'mirror-fs' });
  const composite = R.createCountingStorage(R.createThirdsStorage({ triangle: { swarm, filecoin, third }, mirrors: [mirror], name: 'triangle' }));
  const copyB = R.createFsStorage({ root: join(RUN, 'owner-copy-b'), name: 'owner-copy-b' });
  const inner = composite.inner;
  const d = (inner ?? composite).describe();
  claim(d.spec === 'ohana-thirds/0.2' && d.roles === 'triangle' && Object.keys(d.triangle ?? {}).join(',') === 'swarm,filecoin,third' && (d.mirrors ?? []).length === 1, `thirds composite: ${d.spec} · roles ${d.roles} · sides swarm → filecoin → third · 1 mirror (zero votes)`);
  report.sides = { swarm: swarmSide, filecoin: fcSide, storj: storjSide, mirror: { mode: 'local fs', root: join(RUN, 'mirror-fs') }, owner_copy_b: { mode: 'local fs (Reserve-level second place)', root: join(RUN, 'owner-copy-b') } };

  // ───────────────────────────── 3 · Hedera TESTNET anchors ─────────────────────────────
  const anchors = HCS.createHcsAnchors({ network: 'testnet', topic: cfg.hedera.topic, operatorFile: cfg.hedera.operatorFile });
  report.sides.hedera = { mode: 'real', network: 'testnet', topic: cfg.hedera.topic, hashscan: anchors.describe().hashscan, what: `REAL: Hedera Consensus Service TESTNET topic ${cfg.hedera.topic}; the operator key stays in its 0600 file` };
  claim(anchors.describe().network === 'testnet', `anchors: Hedera TESTNET topic ${cfg.hedera.topic} (${anchors.describe().hashscan})`);

  // ───────────────────────────── 4 · the Reserve + Aria ─────────────────────────────
  const sandboxRoot = join(root, 'sanctuary', 'sandboxes');
  const reserve = R.createReserve({ dir: root, ownerKeys, refKey, runtimes: { local: R.createLocalRuntime({ sandboxRoot, scan: CC.scanForSecrets }) }, storage: [composite, copyB], anchors });
  cleanups.push(() => reserve.close().catch(() => {}));
  const pack = join(RUN, 'aria-pack');
  await cp(join(REPO, 'templates', 'agent-pack-starter'), pack, { recursive: true, filter: (src) => !src.includes('/examples') && !src.includes('/memory/hot') });
  await mkdir(join(pack, 'memory', 'facts'), { recursive: true });
  await writeFile(join(pack, 'memory', 'facts', 'freenet-rehearsal.md'), `# SYNTHETIC (freenet rehearsal, ${T0.toISOString().slice(0, 10)})\n\nMade up by machines of the Open Source Orchestra ʻohana. No person, no real memory, no real conversation.\n\n- The rehearsal tea is synthetic jasmine, poured at eleven.\n`);
  // the kit's ONE mapping rule (door-kit deriveSandbox): SOUL.md/BOOT.md → core/, seeds, memory/ and project-packs/ kept, everything else skipped — the same staging the sanctuary lane does
  const { loadPackDir } = await import(pathToFileURL(join(REPO, 'packages/door-kit/src/cli/io.mjs')).href);
  const { deriveSandbox } = await import(pathToFileURL(join(REPO, 'packages/door-kit/src/kit/sandbox.mjs')).href);
  const sb = deriveSandbox(loadPackDir(pack).files, {});
  if (sb.missingRequired.length) throw new Error('the pack lacks ' + sb.missingRequired.join(', '));
  const stage = join(RUN, 'aria-stage');
  for (const [rel, text] of sb.files) { await mkdir(dirname(join(stage, rel)), { recursive: true }); await writeFile(join(stage, rel), text); }
  const reg = await reserve.register({ slug: 'aria', name: 'Aria 🌺', emoji: '🌺', role: 'door steward (synthetic)', born: '2026-11-28', srcDir: stage, doors: ['freenet.example'], faces: ['aria'], lineage: ['example-owner', 'aria'] });
  const entry = reserve.get('aria');
  const agentRef = entry.agent_ref;
  claim(reserve.state('aria') === 'active' && typeof agentRef === 'string', `Aria registered from the starter pack (minus its planted dummy secret) → active · agent_ref ${short(agentRef, 10)} (opaque)`);
  report.agent_ref = agentRef; void reg;
  // the owner's yes, per side, signed with the Reserve's own owner keys (hybrid consent, law L26) — read live at every put
  gates.swarm.agentRef = agentRef; gates.swarm.consent = R.signConsent({ agentRef, artistChoice: 'public', noTakedownAck: true, ownerKeys });
  gates.filecoin.agentRef = agentRef; gates.filecoin.consent = R.signFilecoinConsent({ agentRef, chain: 'calibration', ownerKeys });
  gates.storj.agentRef = agentRef; gates.storj.consent = R.signCloudConsent({ agentRef, provider: 'storj', account: storjDriver.place(), exposure: 'private-cloud', ownerKeys });
  const consents = { swarm: swarm.describe().consent, filecoin: filecoin.describe().consent, storj: third.describe().consent };
  claim(Object.values(consents).every((c) => c === 'granted'), `consent gates: swarm ${consents.swarm} (public + no_takedown_ack) · filecoin ${consents.filecoin} (ciphertext copy, calibration) · storj ${consents.storj} (ciphertext copy, private-cloud)`);

  const anchorOf = () => { const a = reserve.get('aria').anchor; return a ? { ...a } : null; };
  const noteReceipt = async (label, receipt) => {
    const a = anchorOf();
    report.receipts.push({ label, type: receipt.type, seq: receipt.seq, id: receipt.id, anchor: a });
    claim(a && a.state === 'anchored' && a.receipt_id === receipt.id, `${label}: receipt #${receipt.seq} ${receipt.type} ${short(receipt.id, 12)} → anchored on testnet topic ${a?.topic} seq ${a?.sequence} @ ${a?.consensus_timestamp}`);
  };

  // ───────────────────────────── 5 · REST ─────────────────────────────
  const rested = await reserve.rest('aria', { approveReclaim: { scope: 'synthetic-sandbox', by: 'owner' } });
  claim(rested.type === 'rested' && rested.copies.filter((c) => c.ok).length === 2 && rested.drill?.ok, `REST: snapshot → ${rested.copies.filter((c) => c.ok).length} verified copies (the triangle counts as ONE place; the owner's copy-b is the second) → clean-host restore drill ${rested.drill?.ok ? 'passed' : 'FAILED'} → ${reserve.state('aria')}${rested.reclaim ? ' · sandbox reclaimed (owner-approved)' : ''}`);
  await noteReceipt('rested', rested);
  const objects = await (inner ?? composite).list('capsules');
  const puts = composite.count('put');
  const vfy = await (inner ?? composite).verify('capsules');
  const verdicts = vfy.objects.map((o) => o.verdict);
  claim(objects.length > 0 && verdicts.every((v) => v === 'CANONICAL_3'), `triangle holds ${objects.length} ciphertext objects, every one CANONICAL_3 (all three sides agree by hash)${puts !== null ? ` · ${puts} puts` : ''}`);
  report.objects = objects.length; report.verdicts = [...new Set(verdicts)];
  const capDir = join(RUN, 'owner-copy-b', 'capsules', agentRef);
  const seqDir = (await readdir(capDir))[0];
  const header = JSON.parse(await readFile(join(capDir, seqDir, 'capsule.json'), 'utf8'));
  claim(header.spec === 'ohana-capsule/0.2' && header.wrapped_keys.every((w) => /mlkem|hybrid|x25519/i.test(w.type)), `capsule ${header.spec} · suite ${header.suite} · ${header.chunks.count} chunks · wraps: ${[...new Set(header.wrapped_keys.map((w) => w.type))].join(', ')}`);
  report.capsule = { spec: header.spec, suite: header.suite, seq: header.seq, chunks: header.chunks.count, capsule_id: rested.capsule_id };
  // plaintext canary must not appear in any copy
  const walk = async (dir, acc = []) => { for (const n of await readdir(dir)) { const p = join(dir, n); if ((await stat(p)).isDirectory()) await walk(p, acc); else acc.push(await readFile(p)); } return acc; };
  const all = Buffer.concat([...(await walk(join(RUN, 'mirror-fs'))), ...(await walk(join(RUN, 'owner-copy-b')))]);
  claim(!all.includes('synthetic jasmine') && !all.includes('Aria'), 'no plaintext in any copy: the canary phrase and her name appear in no stored byte (ciphertext only, every side)');

  // ───────────────────────────── 6 · DRILL (ciphertext) ─────────────────────────────
  const drill = await reserve.drill('aria', { kind: 'ciphertext' });
  claim(drill.type === 'drill' && drill.drill?.ok, `DRILL (ciphertext): every copy re-hashed without a key → ${drill.drill?.ok ? 'ok' : 'FAILED'}`);
  await noteReceipt('drill', drill);

  // ───────────────────────────── 7 · WAKE through the gate, restore from the copies ─────────────────────────────
  const getsBefore = composite.count('get');
  const req = reserve.makeWakeRequest({ agent: 'aria', from: { kind: 'owner', id: 'freenet-rehearsal' }, hydrate: 'full' });
  const woke = await reserve.wake(req);
  const receiptW = woke.receipt ?? woke;
  const getsAfter = composite.count('get');
  const restore = receiptW.detail?.restore ?? woke.restoreReport ?? null;
  claim(receiptW.type === 'woke' && reserve.state('aria') === 'active' && restore && restore.files_restored > 0 && (restore.probes ?? []).every((p) => p.ok), `WAKE: gate decided ${receiptW.wake?.decision ?? 'ok'} → restored ${restore?.files_restored}/${restore?.files_total} files from the copies${getsBefore !== null ? ` (${getsAfter - getsBefore} reads from the triangle)` : ''} → ${(restore?.probes ?? []).length} probe(s) passed → active`);
  await noteReceipt('woke', receiptW);
  const answer = await reserve.ask('aria', { text: 'What tea is poured at the rehearsal, and when?', context: { actor: 'owner' } });
  claim(/synthetic jasmine/i.test(answer.text) && /machine/i.test(answer.text), `she answers from RESTORED memory — "${answer.text.split('\n')[0].slice(0, 120)}" — and says she is a machine`);

  // ───────────────────────────── 8 · the chain + every anchor, keyless ─────────────────────────────
  const chain = await reserve.verifyChain('aria');
  const receipts = await reserve.receipts('aria');
  claim(chain.ok !== false && receipts.length >= 3, `receipt chain verifies: ${receipts.length} signed, hash-linked receipts (${receipts.map((r) => r.type).join(' → ')})`);
  for (const r of report.receipts) {
    const v = await RB.verifyAnchor({ sha256: r.id, topic: cfg.hedera.topic, kind: r.type, network: 'testnet' });
    const hit = v.hit ?? (Array.isArray(v.hits) ? v.hits[0] : null) ?? (Array.isArray(v.anchors) ? v.anchors[0] : null) ?? null;
    report.anchors.push({ seq: r.seq, type: r.type, id: r.id, verdict: v.verdict, sequence: hit?.sequence_number ?? hit?.sequence ?? r.anchor?.sequence ?? null, consensus: hit?.consensus_timestamp ?? r.anchor?.consensus_timestamp ?? null });
    claim(v.verdict === 'ANCHORED', `mirror read-back (keyless, testnet.mirrornode.hedera.com): ${r.type} #${r.seq} → ${v.verdict}`);
  }

  // ───────────────────────────── 9 · INDEPENDENT read-back per side ─────────────────────────────
  for (const path of objects) {
    const mirrorBytes = await readFile(join(RUN, 'mirror-fs', path));
    const expected = sha256(mirrorBytes);
    const row = { path, bytes: mirrorBytes.length, expected_sha256: expected, sides: {} };
    // swarm — raw HTTP GET /bytes/{reference} against the node, not through the adapter
    const sref = swarm.index[path]?.reference;
    const sg = sref ? await rawGet(`${beeUrl}/bytes/${sref}`) : { status: 0, bytes: null };
    row.sides.swarm = { ref: sref, status: sg.status, sha256_ok: Boolean(sg.bytes) && sha256(sg.bytes) === expected };
    // filecoin — the client's own download by PieceCID (the padded payload, ≥ 127 bytes), compared on the true length
    const fe = filecoin.index[path];
    let fb = null; try { fb = Buffer.from(await client.storage.download({ pieceCid: fe.pieceCid })); } catch { fb = null; }
    row.sides.filecoin = { pieceCid: fe?.pieceCid, sha256_ok: Boolean(fb) && sha256(fb.subarray(0, mirrorBytes.length)) === expected && (fe.padded_to ? fb.subarray(mirrorBytes.length).every((x) => x === 0) : fb.length === mirrorBytes.length) };
    // the third — a SIGNED GET by an INDEPENDENT S3 client (python boto3 in a child process; the credentials travel in its environment, never argv): not the kit's driver
    const te = third.index[path];
    const tr = te ? s3ReadSha256({ endpoint: cfg.storj.endpoint, region: cfg.storj.region, bucket: cfg.storj.bucket, key: te.ref, credentials: cfg.storj.credentials }) : { ok: false, error: 'no index entry' };
    row.sides.third = { ref: te?.ref, reader: 'boto3 (python) signed GetObject — an independent S3 client', ok: tr.ok, error: tr.error ?? null, sha256_ok: tr.ok && tr.sha256 === expected };
    // owner copy-b — the file on disk
    const cb = await readFile(join(RUN, 'owner-copy-b', path));
    row.sides.owner_copy_b = { sha256_ok: sha256(cb) === expected };
    report.readback.push(row);
  }
  const perSide = (k) => report.readback.filter((r) => r.sides[k]?.sha256_ok).length;
  const n = report.readback.length;
  claim(perSide('swarm') === n, `independent read-back · swarm (${swarmSide.mode}): ${perSide('swarm')}/${n} objects hash to the mirror's sha-256`);
  claim(perSide('filecoin') === n, `independent read-back · filecoin (${fcSide.mode}): ${perSide('filecoin')}/${n} pieces downloaded by PieceCID hash to the mirror's sha-256`);
  claim(perSide('third') === n, `independent read-back · third/storj (${storjSide.mode}): ${perSide('third')}/${n} objects read by an independent S3 client (boto3) hash to the mirror's sha-256`);
  claim(perSide('owner_copy_b') === n, `independent read-back · owner copy-b (fs): ${perSide('owner_copy_b')}/${n}`);

  // ───────────────────────────── 10 · the table ─────────────────────────────
  out('');
  out('RECEIPT TABLE — what was REAL and what stood in');
  out('side       | mode     | what                                                                 | objects | read-back');
  out('-----------|----------|----------------------------------------------------------------------|---------|----------');
  const line = (side, s, k) => out(`${side.padEnd(10)} | ${String(s.mode).padEnd(8)} | ${String(s.what ?? s.mode).slice(0, 68).padEnd(68)} | ${String(n).padStart(7)} | ${k ? `${perSide(k)}/${n} sha-256 ok` : '—'}`);
  line('swarm', swarmSide, 'swarm'); line('filecoin', fcSide, 'filecoin'); line('storj', storjSide, 'third'); line('mirror-fs', { mode: 'local', what: 'the owner\'s disk — a MIRROR, zero votes' }, null); line('copy-b', { mode: 'local', what: 'the owner\'s second Reserve-level place (so L5 may reclaim)' }, 'owner_copy_b');
  line('hedera', { mode: 'real', what: `TESTNET topic ${cfg.hedera.topic} — ${report.anchors.filter((a) => a.verdict === 'ANCHORED').length}/${report.anchors.length} receipts ANCHORED (keyless mirror read-back)` }, null);
  if (swarmSide.real_node_probe?.reachable) { const p = swarmSide.real_node_probe; out(`\nreal Bee node probed (not used for the upload): ${p.url} · mode ${p.node?.beeMode} · peers ${p.peers} · unpaid POST /bytes → ${p.unpaid_post_status} · unknown batch → ${p.bogus_batch_post_status} (a real node refuses what nobody paid for)`); }
} catch (e) {
  claim(false, `the rehearsal stopped: ${e?.code ?? e?.name ?? 'error'} — ${String(e?.message ?? e).slice(0, 300)}`);
  report.error = { code: e?.code ?? null, message: String(e?.message ?? e).slice(0, 500) };
} finally {
  for (const c of cleanups.reverse()) { try { await c(); } catch { /* best effort */ } }
}
report.finished = new Date().toISOString();
report.ok = claims.every((c) => c.ok);
await writeFile(join(RUN, 'REHEARSAL-RECEIPT.json'), JSON.stringify(report, (k, v) => (typeof v === 'bigint' ? v.toString() : v), 2) + '\n', { mode: 0o600 });
out(`\n${report.ok ? 'ALL CLAIMS HELD' : 'SOME CLAIMS FAILED'} · ${claims.filter((c) => c.ok).length}/${claims.length} · receipt ${join(RUN, 'REHEARSAL-RECEIPT.json')}`);
if (JSON_ARGS) out(JSON.stringify(report, (k, v) => (typeof v === 'bigint' ? v.toString() : v)));
