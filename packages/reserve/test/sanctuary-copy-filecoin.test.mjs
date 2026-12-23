// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// tools/sanctuary-copy.mjs `filecoin` (the memory driver learns Filecoin) and tools/synthetic-agent.mjs (the mainnet-day stand-in), driven OFFLINE: the "SDK" is the
// fake Synapse client (helpers/fake-synapse.mjs) handed in through main()'s `load`, and the "providers" are a fake fetch that serves the fake's stored pieces at each
// copy's retrievalUrl. Nothing here reaches calibration or mainnet; the real SDK is never installed or imported by a test. What must hold (fail closed):
//   * success ONLY when every piece is read back byte-exact through a path that is not the upload call's answer — the SDK download by PieceCID AND a plain GET of
//     at least --min-copies provider copies — and the PieceCID recomputed from our bytes is the one the service named; a capsule is verified from the download;
//   * a fake that returns other bytes, a missing piece, a provider refusing mid-way, providers that commit but do not serve, a lying PieceCID → exit 1, NO index,
//     `<index>.partial.json` marked UNPROVEN keeps every piece that was pushed;
//   * mainnet without BOTH locks (--i-mean-mainnet AND OHANA_MAINNET=1), OHANA_LIVE missing, a consent for another chain/agent/network → refused before the key is
//     read or the SDK loaded (exit 3, zero calls); a key in argv → exit 3, never echoed (law L2);
//   * `fetch` reads a proven copy back with no SDK and no key (plain GETs), and refuses lying providers, a stranger's owner key (L22) and a partial index;
//   * mutation twins: each broken line turns its check red.
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmod, mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { main, bundleToFilecoin, capsuleToFilecoin, capsuleToSwarm, proveFilecoinPiece, buildBundle, signBundleConsent, checkBundleConsent, verifyBundleTar, argvGuard, LAYER_MARKER } from '../../../tools/sanctuary-copy.mjs';
import { signConsent } from '../src/adapters/storage-swarm.mjs';
import { startFakeBee } from './helpers/fake-bee.mjs';
import { makeSyntheticAgent, syntheticFiles, AGENT, main as synthMain } from '../../../tools/synthetic-agent.mjs';
import { signFilecoinConsent, checkFilecoinConsent } from '../src/adapters/storage-filecoin.mjs';
import { pieceCidOf } from '../src/piece-cid.mjs';
import { publicFindings } from '../../../tools/sanctuary-copy.mjs';
import { restoreCapsule, verifyCapsule, loadX25519SecretKey } from '../../capsule-core/src/index.mjs';
import { startFakeSynapse } from './helpers/fake-synapse.mjs';
import { MAINNET_PINS } from '../../../tools/filecoin-live.mjs';
import { makeTmp, cleanupAfterAll } from './helpers/tmp.mjs';

cleanupAfterAll();
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const TOOL = join(ROOT, 'tools', 'sanctuary-copy.mjs');
const SYNTH = join(ROOT, 'tools', 'synthetic-agent.mjs');
const KEY = '0x' + 'a1'.repeat(32);            // obviously synthetic, generated here: the "wallet key" the fake never uses
const FAST = { timeoutMs: 40, intervalMs: 5 };
const twins = [];
after(async () => { for (const p of twins) await rm(p, { force: true }); });

/** the "providers": a plain GET of https://provider-N.invalid/piece/<cid> serves what the fake holds (after any flip); `down` answer 503, `liars` serve other bytes */
function providers(f, { down = [], liars = [] } = {}) {
  const gets = [];
  const fetchImpl = async (url, init = {}) => {
    const u = new URL(url); gets.push({ url: u.href, method: init.method ?? 'GET' });
    const m = /^provider-(\d+)\.invalid$/.exec(u.hostname); const cid = u.pathname.replace(/^\/piece\//, '');
    if (!m) return new Response('no such host', { status: 502 });
    if (down.includes(Number(m[1]))) return new Response('down', { status: 503 });
    const p = f.pieces.get(cid);
    if (!p) return new Response('not found', { status: 404 });
    const b = Buffer.from(p.bytes); if (liars.includes(Number(m[1]))) b[0] ^= 1;
    return new Response(b, { status: 200 });
  };
  return { fetchImpl, gets };
}
/** the owner's SDK, as main() loads it — here the fake */
function fakeLoad(f, { mainnet = PINNED_MAINNET, version = '3.2.0' } = {}) { let loads = 0; return { load: async () => { loads++; return { Synapse: { create: () => f.client }, chains: { calibration: { id: 314159 }, mainnet }, toAccount: () => ({ address: '0x' + 'ab'.repeat(20) }), version }; }, loads: () => loads }; }
/** the mainnet chain as the SDK 3.2.0 names it — the three contracts tools/filecoin-live.mjs pins (MAINNET_PINS) */
const PINNED_MAINNET = { id: 314, contracts: { filecoinPay: { address: MAINNET_PINS.filecoinPay }, fwss: { address: MAINNET_PINS.fwss }, usdfc: { address: MAINNET_PINS.usdfc } } };
const ownerKeys = (o) => ({ secretKey: o.secretKey, publicKey: o.publicKey });

async function agent() {
  const d = await makeTmp('fc-driver-');
  const a = await makeSyntheticAgent({ out: join(d, 'agent') });
  await writeFile(join(d, 'owner.pub'), a.ownerPub + '\n');
  await writeFile(join(d, 'wallet.key'), KEY + '\n', { mode: 0o600 }); await chmod(join(d, 'wallet.key'), 0o600);
  const consent = (chain = 'calibration', agentRef = a.agent_ref) => signFilecoinConsent({ agentRef, chain, ownerKeys: ownerKeys(a.owner) });
  await writeFile(join(d, 'consent.json'), JSON.stringify(consent()));
  return { d, a, consent };
}
const cliArgs = (x, more = []) => ['filecoin', '--capsule', x.a.dir, '--network', 'calibration', '--consent-file', join(x.d, 'consent.json'), '--owner-pub-file', join(x.d, 'owner.pub'), '--index-out', join(x.d, 'index.json'), '--confirm-timeout-s', '0', ...more];
const envFor = (x, more = {}) => ({ OHANA_LIVE: '1', OHANA_FILECOIN_KEY_FILE: join(x.d, 'wallet.key'), ...more });
async function run(argv, deps) { const lines = []; try { await main(argv, { out: (s) => lines.push(s), err: (s) => lines.push(s), ...deps }); return { exit: 0, text: lines.join('') }; } catch (e) { return { exit: e.exit ?? 1, text: lines.join('') + e.message }; } }
const exists = async (p) => readFile(p).then(() => true, () => false);

describe('filecoin --capsule (fake Synapse): success only on an independent read-back of every piece', () => {
  test('the synthetic agent goes up: one consent-gated upload per object, each proven by the SDK download AND a plain GET of every provider copy, the capsule verified from the download', async () => {
    const x = await agent(); const f = startFakeSynapse(); const p = providers(f);
    const out = await capsuleToFilecoin({ dir: x.a.dir, client: f.client, network: 'calibration', consent: x.consent(), ownerPub: x.a.ownerPub, fetchImpl: p.fetchImpl, confirm: FAST });
    assert.equal(out.objects, x.a.objects); assert.equal(out.pieces_proven, x.a.objects); assert.equal(f.uploads().length, x.a.objects);
    for (const pr of out.proofs) { assert.equal(pr.sdk_download, 'exact'); assert.equal(pr.piece_cid_recomputed, true); assert.equal(pr.proven_copies, 2); assert.ok(pr.copies.every((c) => c.served && /^https:\/\/provider-\d\.invalid\/piece\//.test(c.retrievalUrl))); }
    assert.equal(p.gets.length, 2 * x.a.objects, 'every provider copy of every piece was fetched plainly');
    assert.ok(f.downloads().length >= 2 * x.a.objects, 'the SDK download proved each piece, then the verify read each one again');
    const sig = out.index[Object.keys(out.index).find((k) => k.endsWith('/capsule.sig'))];
    assert.equal(sig.padded_to, 127, 'the small signature object went up padded to the 127-byte floor'); assert.ok(sig.bytes < 127);
    assert.match(out.verified_from, /download by PieceCID/);
  });
  test('L2 · L19 · the CLI end to end (in-process, the fake as the owner\'s SDK): index written, no partial; the key comes from the 0600 file only', async () => {
    const x = await agent(); const f = startFakeSynapse(); const p = providers(f); const sdk = fakeLoad(f);
    const r = await run(cliArgs(x), { env: envFor(x), load: sdk.load, fetchImpl: p.fetchImpl });
    assert.equal(r.exit, 0, r.text); assert.match(r.text, /every object read back from Filecoin and the capsule verified/); assert.match(r.text, /copies served 2\/2/);
    const idx = JSON.parse(await readFile(join(x.d, 'index.json'), 'utf8'));
    assert.equal(idx.network, 'filecoin'); assert.equal(idx.chain, 'calibration'); assert.equal(idx.chain_id, 314159); assert.equal(idx.pieces_proven, x.a.objects); assert.equal(Object.keys(idx.index).length, x.a.objects);
    assert.equal(await exists(join(x.d, 'index.json.partial.json')), false, 'the in-progress partial index is removed once the full index is written');
    assert.ok(!r.text.includes(KEY.slice(2, 20)), 'the wallet key is never printed');
    const again = await run(cliArgs(x), { env: envFor(x), load: sdk.load, fetchImpl: p.fetchImpl });
    assert.equal(again.exit, 3); assert.match(again.text, /--index-out already exists/, 'an index (maybe anchored) is never overwritten');
    const chk = startFakeSynapse(); const before = chk.calls.length;
    const c = await run([...cliArgs(x).map((a) => (a.endsWith('index.json') ? join(x.d, 'i-check.json') : a)), '--check-only'], { env: envFor(x), load: fakeLoad(chk).load, fetchImpl: p.fetchImpl });
    assert.equal(c.exit, 0, c.text); assert.match(c.text, /upload costs for 6 piece\(s\) of /); assert.match(c.text, /nothing was signed or sent/);
    assert.equal(chk.uploads().length, 0); assert.ok(chk.calls.length > before && chk.calls.every((q) => q.op === 'getUploadCosts')); assert.equal(await exists(join(x.d, 'i-check.json')), false);
    await chmod(join(x.d, 'wallet.key'), 0o644);
    const loose = await run(cliArgs(x, []).map((a) => (a.endsWith('index.json') ? join(x.d, 'i2.json') : a)), { env: envFor(x), load: sdk.load, fetchImpl: p.fetchImpl });
    assert.equal(loose.exit, 3); assert.match(loose.text, /readable by others/);
  });
});

describe('fail closed: no index, a partial index marked UNPROVEN, exit 1', () => {
  test('a fake that returns other bytes (a provider storing a flipped bit) → NOT PROVEN; with the SDK\'s own PieceCID check it fails the same way', async () => {
    for (const validate of [false, true]) {
      const x = await agent(); const f = startFakeSynapse({ validate }); const p = providers(f);
      const up = f.client.storage.upload; f.client.storage.upload = async (b, o) => { const r = await up.call(f.client.storage, b, o); f.flip(String(r.pieceCid)); return r; };
      const r = await run(cliArgs(x), { env: envFor(x), load: fakeLoad(f).load, fetchImpl: p.fetchImpl });
      assert.equal(r.exit, 1, r.text); assert.match(r.text, /NOT PROVEN/); assert.match(r.text, validate ? /SDK download failed \(DownloadPieceError 0\)/ : /SDK download other bytes/); assert.match(r.text, /served other bytes/);
      assert.equal(await exists(join(x.d, 'index.json')), false, 'no index after a failed proof');
      const part = JSON.parse(await readFile(join(x.d, 'index.json.partial.json'), 'utf8'));
      assert.match(part.status, /^UNPROVEN/); assert.equal(part.pushed_pieces.length, x.a.objects, 'every pushed (paid) piece is kept'); assert.ok(part.pushed_pieces.every((q) => /^bafkzcib/.test(q.pieceCid) && q.copies.length === 2));
    }
  });
  test('a missing piece (every provider lost it) → NOT PROVEN (404 on both paths)', async () => {
    const x = await agent(); const f = startFakeSynapse(); const p = providers(f);
    const up = f.client.storage.upload; f.client.storage.upload = async (b, o) => { const r = await up.call(f.client.storage, b, o); f.drop(String(r.pieceCid)); return r; };
    await assert.rejects(capsuleToFilecoin({ dir: x.a.dir, client: f.client, network: 'calibration', consent: x.consent(), ownerPub: x.a.ownerPub, fetchImpl: p.fetchImpl, confirm: FAST }), /NOT PROVEN.*DownloadPieceError 404.*answered 404/s);
  });
  test('a provider refusing mid-way (the 3rd upload throws) → exit 1, the 2 pieces already pushed are in the partial index, no index', async () => {
    const x = await agent(); const f = startFakeSynapse(); const p = providers(f);
    let n = 0; let during = null;
    const up = f.client.storage.upload; f.client.storage.upload = async (b, o) => {
      if (++n === 3) { during = JSON.parse(await readFile(join(x.d, 'index.json.partial.json'), 'utf8')); const e = new Error('provider refused'); e.name = 'StoreError'; throw e; }
      return up.call(f.client.storage, b, o);
    };
    const r = await run(cliArgs(x), { env: envFor(x), load: fakeLoad(f).load, fetchImpl: p.fetchImpl });
    assert.equal(r.exit, 1, r.text); assert.match(r.text, /the copy failed \(put_failed/);
    assert.match(during.status, /^IN PROGRESS — UNPROVEN/, 'the partial index is on disk WHILE the run goes (an interrupted run keeps it)'); assert.equal(during.pushed_pieces.length, 2);
    assert.equal(await exists(join(x.d, 'index.json')), false);
    const part = JSON.parse(await readFile(join(x.d, 'index.json.partial.json'), 'utf8'));
    assert.equal(part.pushed_pieces.length, 2); assert.equal(Object.keys(part.index).length, 2); assert.match(part.status, /UNPROVEN/);
  });
  test('providers that commit but do not serve: both down → NOT PROVEN; one down → proven with --min-copies 1 (the silent one recorded), NOT PROVEN with --min-copies 2', async () => {
    const x = await agent();
    const f1 = startFakeSynapse(); const both = providers(f1, { down: [1, 2] });
    await assert.rejects(capsuleToFilecoin({ dir: x.a.dir, client: f1.client, network: 'calibration', consent: x.consent(), ownerPub: x.a.ownerPub, fetchImpl: both.fetchImpl, confirm: FAST }), /NOT PROVEN.*0 of 2 provider copies.*answered 503/s);
    const f2 = startFakeSynapse(); const one = providers(f2, { down: [2] });
    const ok = await capsuleToFilecoin({ dir: x.a.dir, client: f2.client, network: 'calibration', consent: x.consent(), ownerPub: x.a.ownerPub, fetchImpl: one.fetchImpl, confirm: FAST });
    assert.ok(ok.proofs.every((q) => q.proven_copies === 1 && q.copies.find((c) => c.providerId === '2' && c.served === false && c.last === 'answered 503')));
    const f3 = startFakeSynapse(); const one3 = providers(f3, { down: [2] });
    await assert.rejects(capsuleToFilecoin({ dir: x.a.dir, client: f3.client, network: 'calibration', consent: x.consent(), ownerPub: x.a.ownerPub, fetchImpl: one3.fetchImpl, minCopies: 2, confirm: FAST }), /NOT PROVEN.*1 of 2 provider copies.*2 required/s);
    const f4 = startFakeSynapse({ providers: 1 });
    await assert.rejects(capsuleToFilecoin({ dir: x.a.dir, client: f4.client, network: 'calibration', consent: x.consent(), ownerPub: x.a.ownerPub, fetchImpl: providers(f4).fetchImpl, copies: 2, minCopies: 2, confirm: FAST }), /the copy failed \(put_failed/, 'fewer committed copies than --min-copies is refused at the put');
  });
  test('a service naming a PieceCID our bytes do not make → capsule: put_failed; a plain sha-256 check alone would have passed it', async () => {
    const x = await agent(); const f = startFakeSynapse({ lieAboutRoot: true }); const p = providers(f);
    await assert.rejects(capsuleToFilecoin({ dir: x.a.dir, client: f.client, network: 'calibration', consent: x.consent(), ownerPub: x.a.ownerPub, fetchImpl: p.fetchImpl, confirm: FAST }), /the copy failed \(put_failed/);
    const payload = Buffer.alloc(300, 7); const named = (await f.client.storage.upload(payload)).pieceCid.toString();
    await assert.rejects(proveFilecoinPiece({ client: f.client, pieceCid: named, payload, copies: [{ providerId: '1', retrievalUrl: `https://provider-1.invalid/piece/${named}` }], fetchImpl: p.fetchImpl, ...FAST }), /NOT PROVEN.*not the PieceCID these bytes make/);
  });
});

describe('the gates: refused before the key is read or the SDK loaded (exit 3, zero calls)', () => {
  test('L16 · L19 · mainnet without BOTH locks → refused; OHANA_LIVE missing → refused; with both locks a CALIBRATION consent still cannot open mainnet', async () => {
    const x = await agent(); const f = startFakeSynapse({ chainId: 314 }); f.client.chain = PINNED_MAINNET; const sdk = fakeLoad(f); const p = providers(f);
    const main1 = cliArgs(x).map((a) => (a === 'calibration' ? 'mainnet' : a));
    for (const [argv, env] of [[main1, envFor(x, { OHANA_MAINNET: '1' })], [[...main1, '--i-mean-mainnet'], envFor(x)], [[...main1, '--i-mean-mainnet'], envFor(x, { OHANA_MAINNET: '1', OHANA_LIVE: '0' })]]) {
      const r = await run(argv, { env, load: sdk.load, fetchImpl: p.fetchImpl });
      assert.equal(r.exit, 3, r.text); assert.match(r.text, /nothing was read or sent/);
    }
    assert.equal(sdk.loads(), 0, 'the SDK was never loaded'); assert.equal(f.calls.length, 0, 'nothing reached the service');
    const r = await run([...main1, '--i-mean-mainnet'], { env: envFor(x, { OHANA_MAINNET: '1' }), load: sdk.load, fetchImpl: p.fetchImpl });
    assert.equal(r.exit, 3); assert.match(r.text, /consent_for_another_chain/); assert.equal(f.calls.length, 0);
    await writeFile(join(x.d, 'consent.json'), JSON.stringify(x.consent('mainnet')));
    const ok = await run([...main1, '--i-mean-mainnet'], { env: envFor(x, { OHANA_MAINNET: '1' }), load: sdk.load, fetchImpl: p.fetchImpl });
    assert.equal(ok.exit, 0, ok.text); assert.equal(JSON.parse(await readFile(join(x.d, 'index.json'), 'utf8')).chain_id, 314);
    // PAʻA round 2 F1: an SDK of another version, or naming another Filecoin Pay, is refused before any upload (exit 3, zero calls)
    rmSync(join(x.d, 'index.json'));
    for (const bad of [fakeLoad(f, { version: '3.2.1' }), fakeLoad(f, { mainnet: { id: 314, contracts: { ...PINNED_MAINNET.contracts, filecoinPay: { address: '0x' + '78'.repeat(20) } } } })]) {
      const before = f.calls.length; const r9 = await run([...main1, '--i-mean-mainnet'], { env: envFor(x, { OHANA_MAINNET: '1' }), load: bad.load, fetchImpl: p.fetchImpl });
      assert.equal(r9.exit, 3, r9.text); assert.match(r9.text, /3\.2\.0 exactly|pinned mainnet address/); assert.equal(f.calls.length, before);
    }
    // the library path keeps its own double lock too: allowMainnet without OHANA_MAINNET=1 in the env handed in → refused, zero calls
    const g = startFakeSynapse({ chainId: 314 });
    await assert.rejects(capsuleToFilecoin({ dir: x.a.dir, client: g.client, network: 'mainnet', allowMainnet: true, env: {}, consent: x.consent('mainnet'), ownerPub: x.a.ownerPub, fetchImpl: p.fetchImpl, confirm: FAST }), (e) => e.exit === 3 && /mainnet is refused/.test(e.message));
    assert.equal(g.calls.length, 0);
  });
  test('consent for another agent / no consent / a swarm consent / a calibration client named mainnet → refused, zero calls', async () => {
    const x = await agent(); const f = startFakeSynapse(); const p = providers(f);
    const base = { dir: x.a.dir, client: f.client, network: 'calibration', ownerPub: x.a.ownerPub, fetchImpl: p.fetchImpl, confirm: FAST };
    await assert.rejects(capsuleToFilecoin({ ...base, consent: x.consent('calibration', 'another-agent') }), /consent_for_another_agent/);
    await assert.rejects(capsuleToFilecoin({ ...base, consent: null }), /consent_record_missing/);
    await assert.rejects(capsuleToFilecoin({ ...base, network: 'mainnet', allowMainnet: true, env: { OHANA_MAINNET: '1' }, consent: x.consent('mainnet') }), /not on mainnet/);
    assert.equal(f.calls.length, 0);
  });
  test('L2 · a key in argv (a flag, a bare 64-hex, a PEM text) → exit 3 and never echoed; the CLI process says the same', async () => {
    const x = await agent(); const f = startFakeSynapse(); const sdk = fakeLoad(f);
    const hex = 'c3'.repeat(32); const pem = ['-----BEGIN', 'PRIVATE KEY-----'].join(' ') + 'abc';
    for (const bad of [`--key=0x${hex}`, `0x${hex}`, hex, '--wallet-key', pem, `--owner-key=${hex}`]) {
      const r = await run([...cliArgs(x), bad], { env: envFor(x), load: sdk.load });
      assert.equal(r.exit, 3, bad); assert.ok(!r.text.includes(hex) && !r.text.includes('BEGIN'), 'the argument is never echoed'); assert.match(r.text, /argument #\d+ looks like a key/);
    }
    assert.equal(sdk.loads(), 0); assert.doesNotThrow(() => argvGuard(cliArgs(x)));
    const here = process.cwd(); const named = 'e5'.repeat(32); await mkdir(join(x.d, named)); process.chdir(x.d);   // a capsule folder is named by its 64-hex id
    try { assert.doesNotThrow(() => argvGuard(['plan', '--capsule', named])); assert.throws(() => argvGuard(['plan', '--capsule', 'f6'.repeat(32)]), /looks like a key/); } finally { process.chdir(here); }
    const s = spawnSync(process.execPath, [TOOL, ...cliArgs(x), `0x${hex}`], { encoding: 'utf8', env: { PATH: process.env.PATH } });
    assert.equal(s.status, 3); assert.ok(!s.stderr.includes(hex) && !s.stdout.includes(hex));
    const live = spawnSync(process.execPath, [TOOL, ...cliArgs(x)], { encoding: 'utf8', env: { PATH: process.env.PATH } });
    assert.equal(live.status, 3); assert.match(live.stderr, /OHANA_LIVE=1/);
  });
});

describe('filecoin --bundle and the consent command', () => {
  async function bundle(d) {
    const pub = join(d, 'public'); await mkdir(join(pub, 'kb'), { recursive: true });
    await writeFile(join(pub, 'NOW-public.txt'), 'Aloha — public facts only (synthetic).\n'); await writeFile(join(pub, 'kb', 'facts.md'), '# facts\nOpen Source Orchestra\n'); await writeFile(join(pub, LAYER_MARKER), 'LAYER=public\n');
    const { tar } = await buildBundle(pub); await writeFile(join(d, 'b.tar'), tar); return tar;
  }
  test('a public bundle: consent names bytes + file list + chain; one upload; proven by SDK download + plain GET; a mainnet or swarm consent cannot open calibration', async () => {
    const x = await agent(); const tar = await bundle(x.d); const v = verifyBundleTar(tar); const k = ownerKeys(x.a.owner);
    const rec = (network, chain) => signBundleConsent({ tarSha256: createHash('sha256').update(tar).digest('hex'), tarBytes: tar.length, manifestSha256: v.manifest_sha256, files: v.manifest.files.length, network, chain, ownerKeys: k });
    const good = rec('filecoin', 'calibration');
    assert.deepEqual(checkBundleConsent({ record: good, ownerPub: k.publicKey, tar, network: 'filecoin', chain: 'calibration', manifestSha256: v.manifest_sha256, files: v.manifest.files.length }), { ok: true });
    assert.equal(checkBundleConsent({ record: good, ownerPub: k.publicKey, tar, network: 'filecoin', chain: 'mainnet', manifestSha256: v.manifest_sha256, files: v.manifest.files.length }).reason, 'consent_for_another_chain');
    const f = startFakeSynapse(); const p = providers(f);
    for (const [bad, why] of [[rec('filecoin', 'mainnet'), /consent_for_another_chain/], [rec('swarm'), /consent_for_another_network/]]) {
      await assert.rejects(bundleToFilecoin({ tar, client: f.client, network: 'calibration', consent: bad, ownerPub: k.publicKey, fetchImpl: p.fetchImpl, confirm: FAST }), why);
    }
    assert.equal(f.calls.length, 0);
    const out = await bundleToFilecoin({ tar, client: f.client, network: 'calibration', consent: good, ownerPub: k.publicKey, fetchImpl: p.fetchImpl, confirm: FAST });
    assert.equal(out.pieceCid, pieceCidOf(tar)); assert.equal(out.files, 2); assert.equal(out.proof.proven_copies, 2); assert.equal(f.uploads().length, 1);
  });
  test('CLI consent --network filecoin needs --chain and signs the adapter\'s own record; the bundle CLI path writes its index', async () => {
    const x = await agent(); await bundle(x.d);
    await writeFile(join(x.d, 'owner.key'), x.a.owner.exportSecretPkcs8(), { mode: 0o600 }); await chmod(join(x.d, 'owner.key'), 0o600);
    const c = (more) => run(['consent', '--network', 'filecoin', '--owner-key-file', join(x.d, 'owner.key'), ...more], {});
    assert.equal((await c(['--capsule', x.a.dir, '--out', join(x.d, 'c0.json')])).exit, 2, 'no chain → usage');
    const r = await c(['--capsule', x.a.dir, '--chain', 'calibration', '--out', join(x.d, 'c1.json')]);
    assert.equal(r.exit, 0, r.text); assert.match(r.text, /CIPHERTEXT copy of capsule/);
    const rec = JSON.parse(await readFile(join(x.d, 'c1.json'), 'utf8'));
    assert.equal(checkFilecoinConsent({ record: rec, ownerPub: x.a.ownerPub, agentRef: x.a.agent_ref, choice: 'ciphertext-copy', chain: 'calibration' }).ok, true);
    const rb = await c(['--bundle', join(x.d, 'b.tar'), '--chain', 'calibration', '--out', join(x.d, 'cb.json')]);
    assert.equal(rb.exit, 0, rb.text); assert.match(rb.text, /PUBLIC upload of 2 files .* to filecoin calibration/);
    const f = startFakeSynapse(); const p = providers(f);
    const up = await run(['filecoin', '--bundle', join(x.d, 'b.tar'), '--network', 'calibration', '--consent-file', join(x.d, 'cb.json'), '--owner-pub-file', join(x.d, 'owner.pub'), '--index-out', join(x.d, 'bi.json'), '--confirm-timeout-s', '0'], { env: envFor(x), load: fakeLoad(f).load, fetchImpl: p.fetchImpl });
    assert.equal(up.exit, 0, up.text); assert.equal(JSON.parse(await readFile(join(x.d, 'bi.json'), 'utf8')).what, 'bundle');
  });
});

describe('tools/synthetic-agent.mjs — one synthetic library agent for the mainnet day (law L18: invented in code)', () => {
  test('deterministic size, 20–60 KB, every file says it is synthetic, no secret- or shield-shaped line; the capsule verifies and opens with the recipient key', async () => {
    const files = syntheticFiles(); assert.deepEqual(syntheticFiles(), files, 'same seed, same words');
    for (const [rel, text] of Object.entries(files)) { assert.match(text, /SYNTHETIC — made up by machines/, rel); assert.deepEqual(publicFindings(Buffer.from(text), rel), [], rel); }
    const d = await makeTmp('synth-');
    const a = await makeSyntheticAgent({ out: join(d, 'a') }); const b = await makeSyntheticAgent({ out: join(d, 'b') });
    assert.equal(a.objects, b.objects); assert.equal(a.bytes, b.bytes); assert.notEqual(a.capsule_id, b.capsule_id);
    assert.ok(a.bytes >= 20_000 && a.bytes <= 60_000, `${a.bytes} B`); assert.equal(AGENT.slug, 'synthetic-librarian');
    assert.equal(a.objects, 6); assert.equal(a.bytes, 42_531, 'the size docs/STORAGE-FILECOIN.md §7b and the mainnet-day commands state');
    assert.equal((await verifyCapsule({ dir: a.dir, expectedOwnerPub: a.ownerPub })).ok, true);
    assert.equal((await verifyCapsule({ dir: a.dir, expectedOwnerPub: b.ownerPub })).ok, false, 'another owner key is refused (L22)');
    const dest = join(d, 'restored');
    const r = await restoreCapsule({ dir: a.dir, destDir: dest, hydrate: 'full', recipient: { type: 'x25519', kid: 'demo-recipient', secretKey: loadX25519SecretKey(a.recipient.exportSecretPkcs8()) }, expectedOwnerPub: a.ownerPub });
    assert.equal(r.ok, true); assert.equal(r.trusted, true);
    const restored = (await readdir(dest, { recursive: true, withFileTypes: true })).filter((e) => e.isFile() && !(e.name === 'restore-report.json' && (e.parentPath ?? e.path) === dest));
    assert.equal(restored.length, Object.keys(files).length);
    for (const e of restored) assert.match(await readFile(join(e.parentPath ?? e.path, e.name), 'utf8'), /SYNTHETIC/);
  });
  test('L2 · the CLI: keys written 0600 and never printed; nothing overwritten; a key-shaped argument refused', async () => {
    const d = await makeTmp('synth-cli-');
    const args = ['--out', join(d, 'agent'), '--owner-key-out', join(d, 'owner.key'), '--owner-pub-out', join(d, 'owner.pub'), '--recipient-key-out', join(d, 'rec.key')];
    const s = spawnSync(process.execPath, [SYNTH, ...args], { encoding: 'utf8' });
    assert.equal(s.status, 0, s.stderr); assert.match(s.stdout, /SYNTHETIC/); assert.match(s.stdout, /objects: \d+/); assert.match(s.stdout, /bytes: \d+/);
    for (const k of ['owner.key', 'rec.key']) assert.equal((await stat(join(d, k))).mode & 0o777, 0o600, k);
    const pkcs8 = await readFile(join(d, 'owner.key')); assert.ok(!s.stdout.includes(pkcs8.toString('base64')), 'the key is never printed');
    const again = spawnSync(process.execPath, [SYNTH, ...args], { encoding: 'utf8' }); assert.equal(again.status, 3, 'nothing is overwritten');
    await assert.rejects(synthMain(['--out', join(d, 'x'), '--owner-key-out', join(d, 'k2'), '--owner-pub-out', join(d, 'p2'), 'ab'.repeat(32)], { out: () => {} }), (e) => e.exit === 3);
  });
});

describe('fetch: the keyless read-back a judge can run (no SDK, no key — plain GETs from the providers the index names)', () => {
  test('after a proven run: every object fetched, padding cut, bytes equal to the original capsule, capsule verified (L22: the owner key named); lying providers or a partial index → refused', async () => {
    const x = await agent(); const f = startFakeSynapse(); const p = providers(f);
    assert.equal((await run(cliArgs(x), { env: envFor(x), load: fakeLoad(f).load, fetchImpl: p.fetchImpl })).exit, 0);
    const back = join(x.d, 'back'); const dl = f.downloads().length;
    const r = await run(['fetch', '--index', join(x.d, 'index.json'), '--out', back, '--owner-pub-file', join(x.d, 'owner.pub')], { fetchImpl: p.fetchImpl });
    assert.equal(r.exit, 0, r.text); assert.match(r.text, /verified: header, signature, owner anchor/); assert.equal(f.downloads().length, dl, 'no SDK call: plain GETs only');
    for (const rel of x.a.rels) assert.ok((await readFile(join(back, rel))).equals(await readFile(join(x.a.dir, rel))), rel);
    const liars = providers(f, { liars: [1, 2] });
    const bad = await run(['fetch', '--index', join(x.d, 'index.json'), '--out', join(x.d, 'back2'), '--owner-pub-file', join(x.d, 'owner.pub')], { fetchImpl: liars.fetchImpl });
    assert.equal(bad.exit, 1); assert.match(bad.text, /NOT FETCHED.*other bytes/);
    await writeFile(join(x.d, 'stranger.pub'), (await makeSyntheticAgent({ out: join(x.d, 'other') })).ownerPub + '\n');
    const anchor = await run(['fetch', '--index', join(x.d, 'index.json'), '--out', join(x.d, 'back3'), '--owner-pub-file', join(x.d, 'stranger.pub')], { fetchImpl: p.fetchImpl });
    assert.equal(anchor.exit, 1); assert.match(anchor.text, /did not verify \(owner-untrusted\)/);
    await writeFile(join(x.d, 'p.json'), JSON.stringify({ network: 'filecoin', status: 'UNPROVEN', pushed_pieces: [] }));
    assert.equal((await run(['fetch', '--index', join(x.d, 'p.json'), '--out', join(x.d, 'back4'), '--owner-pub-file', join(x.d, 'owner.pub')], { fetchImpl: p.fetchImpl })).exit, 2);
  });
  test('the same synthetic agent also goes through `swarm --capsule` (fake Bee pair: the uploader + an independent gateway)', async () => {
    const x = await agent(); const network = new Map(); const BATCH = 'cd'.repeat(32);
    const up = await startFakeBee({ batches: [BATCH], network }); const gw = await startFakeBee({ batches: [], network });
    try {
      const consent = signConsent({ agentRef: x.a.agent_ref, artistChoice: 'public', noTakedownAck: true, ownerKeys: ownerKeys(x.a.owner) });
      const out = await capsuleToSwarm({ dir: x.a.dir, bee: up.url, gateway: gw.url, batch: BATCH, consent, ownerPub: x.a.ownerPub, confirm: FAST });
      assert.equal(out.objects, x.a.objects); assert.equal(out.proofs, x.a.objects); assert.equal(out.verified_from, gw.url);
    } finally { await up.close(); await gw.close(); }
  });
});

describe('mutation twins — break one line in a throw-away copy of the driver, the same check goes red', () => {
  async function twin(from, to) {
    const src = await readFile(TOOL, 'utf8');
    assert.equal(src.split(from).length - 1, 1, `mutation target must occur exactly once: ${from.slice(0, 70)}`);
    const p = join(dirname(TOOL), `.twin-fc-${process.pid}-${Math.random().toString(36).slice(2)}.mjs`);
    await writeFile(p, src.replace(from, to)); twins.push(p);
    return import(pathToFileURL(p).href);
  }
  test('twin 1: believe the SDK alone (skip the plain GET of the provider copies) → providers that serve nothing look proven (red)', async () => {
    const m = await twin('if (sdk && proven >= needCopies) {', 'if (sdk) {');
    const x = await agent(); const f = startFakeSynapse(); const p = providers(f, { down: [1, 2] });
    const out = await m.capsuleToFilecoin({ dir: x.a.dir, client: f.client, network: 'calibration', consent: x.consent(), ownerPub: x.a.ownerPub, fetchImpl: p.fetchImpl, confirm: FAST });
    assert.equal(out.pieces_proven, x.a.objects, 'the twin reports success');
    const g = startFakeSynapse();
    await assert.rejects(capsuleToFilecoin({ dir: x.a.dir, client: g.client, network: 'calibration', consent: x.consent(), ownerPub: x.a.ownerPub, fetchImpl: providers(g, { down: [1, 2] }).fetchImpl, confirm: FAST }), /NOT PROVEN/);
  });
  test('twin 2: believe the plain GET alone (skip the SDK download) → an SDK path that gives other bytes looks proven (red)', async () => {
    const m = await twin('if (sdk && proven >= needCopies) {', 'if (proven >= needCopies) {');
    const x = await agent();
    const lying = (f) => { const dl = f.client.storage.download; f.client.storage.download = async (o) => { const b = Buffer.from(await dl.call(f.client.storage, o)); b[0] ^= 1; return new Uint8Array(b); }; return f; };
    const f = lying(startFakeSynapse());
    const payload = Buffer.alloc(500, 3); const named = (await f.client.storage.upload(payload)).pieceCid.toString(); const copies = [{ providerId: '1', retrievalUrl: `https://provider-1.invalid/piece/${named}` }];
    const ok = await m.proveFilecoinPiece({ client: f.client, pieceCid: named, payload, copies, fetchImpl: providers(f).fetchImpl, ...FAST });
    assert.equal(ok.proven_copies, 1, 'the twin reports success');
    await assert.rejects(proveFilecoinPiece({ client: f.client, pieceCid: named, payload, copies, fetchImpl: providers(f).fetchImpl, ...FAST }), /SDK download other bytes/);
    void x;
  });
  test('twin 3: skip the PieceCID recomputation → a service naming bytes by another root looks proven (red)', async () => {
    const m = await twin("if (pieceCidOf(payload) !== name) throw notProven('it is not the PieceCID these bytes make');", '');
    const f = startFakeSynapse({ lieAboutRoot: true }); const payload = Buffer.alloc(400, 9); const named = (await f.client.storage.upload(payload)).pieceCid.toString();
    const copies = [{ providerId: '1', retrievalUrl: `https://provider-1.invalid/piece/${named}` }];
    const ok = await m.proveFilecoinPiece({ client: f.client, pieceCid: named, payload, copies, fetchImpl: providers(f).fetchImpl, ...FAST });
    assert.equal(ok.sdk_download, 'exact', 'the twin reports success');
    await assert.rejects(proveFilecoinPiece({ client: f.client, pieceCid: named, payload, copies, fetchImpl: providers(f).fetchImpl, ...FAST }), /not the PieceCID these bytes make/);
  });
  test('twin 4: drop the argv guard → a bare key in argv is echoed back by the argument parser (red)', async () => {
    const m = await twin('if (SECRET_FLAG.test(s) || (KEY_SHAPE.test(val) && !existsSync(val)) || KEY_TEXT.test(val)) throw new Refusal(', 'if (false) throw new Refusal(');
    const hex = 'd4'.repeat(32);
    const e = await m.main(['plan', `0x${hex}`], { out: () => {} }).then(() => null, (x) => x);
    assert.ok(e && String(e.message).includes(hex), 'the twin leaks the key into its error');
    const e2 = await main(['plan', `0x${hex}`], { out: () => {} }).then(() => null, (x) => x);
    assert.equal(e2.exit, 3); assert.ok(!e2.message.includes(hex));
  });
  test('twin 5: forget the partial index → a provider refusing mid-way leaves no trace of the pieces already paid for (red)', async () => {
    const m = await twin('const writePartial = (status, error) => writeFileSync(partialPath,', 'const writePartial = (status, error) => (() => {})(partialPath,');
    const x = await agent(); const f = startFakeSynapse(); const p = providers(f);
    let n = 0; const up = f.client.storage.upload; f.client.storage.upload = async (b, o) => { if (++n === 3) throw Object.assign(new Error('x'), { name: 'StoreError' }); return up.call(f.client.storage, b, o); };
    await m.main(cliArgs(x), { env: envFor(x), load: fakeLoad(f).load, fetchImpl: p.fetchImpl, out: () => {} }).catch(() => {});
    assert.equal(await exists(join(x.d, 'index.json.partial.json')), false, 'the twin keeps nothing');
  });
  test('twin 6: ignore the service\'s deal state → an upload the service itself calls incomplete passes on --min-copies alone (red)', async () => {
    const m = await twin('const needCopies = complete === false ? Math.max(minCopies, Number.isInteger(requested) && requested > 0 ? requested : served.length) : minCopies;', 'const needCopies = minCopies;');
    const f = startFakeSynapse({ providers: 2 }); const payload = Buffer.alloc(300, 5); const named = (await f.client.storage.upload(payload)).pieceCid.toString();
    const copies = [{ providerId: '1', retrievalUrl: `https://provider-1.invalid/piece/${named}` }, { providerId: '2', retrievalUrl: `https://provider-2.invalid/piece/${named}` }];
    const p = providers(f, { down: [2] });
    const ok = await m.proveFilecoinPiece({ client: f.client, pieceCid: named, payload, copies, minCopies: 1, complete: false, requested: 2, fetchImpl: p.fetchImpl, ...FAST });
    assert.equal(ok.proven_copies, 1, 'the twin reports success with one of two requested copies');
    await assert.rejects(proveFilecoinPiece({ client: f.client, pieceCid: named, payload, copies, minCopies: 1, complete: false, requested: 2, fetchImpl: p.fetchImpl, ...FAST }), /2 required \(the service says the upload is not complete\)/);
  });
});

describe('the deal state (23 Dec 2026, PAʻA BLOCKER 4 in its Filecoin shape): the service\'s own complete:false raises the bar to every requested copy', () => {
  test('complete:true or unreported → --min-copies; complete:false → every requested copy must serve the exact bytes; fewer committed than requested → NOT PROVEN at once', async () => {
    const f = startFakeSynapse({ providers: 2 }); const payload = Buffer.alloc(300, 6); const named = (await f.client.storage.upload(payload)).pieceCid.toString();
    const copies = [{ providerId: '1', retrievalUrl: `https://provider-1.invalid/piece/${named}` }, { providerId: '2', retrievalUrl: `https://provider-2.invalid/piece/${named}` }];
    const both = providers(f); const oneDown = providers(f, { down: [2] });
    const a = await proveFilecoinPiece({ client: f.client, pieceCid: named, payload, copies, minCopies: 1, complete: true, requested: 2, fetchImpl: oneDown.fetchImpl, ...FAST });
    assert.equal(a.deal_state, 'complete'); assert.equal(a.required_copies, 1); assert.equal(a.proven_copies, 1);
    const b = await proveFilecoinPiece({ client: f.client, pieceCid: named, payload, copies, minCopies: 1, fetchImpl: oneDown.fetchImpl, ...FAST });
    assert.equal(b.deal_state, 'unreported'); assert.equal(b.required_copies, 1);
    await assert.rejects(proveFilecoinPiece({ client: f.client, pieceCid: named, payload, copies, minCopies: 1, complete: false, requested: 2, fetchImpl: oneDown.fetchImpl, ...FAST }), /NOT PROVEN.*2 required \(the service says the upload is not complete\)/);
    const c = await proveFilecoinPiece({ client: f.client, pieceCid: named, payload, copies, minCopies: 1, complete: false, requested: 2, fetchImpl: both.fetchImpl, ...FAST });
    assert.equal(c.deal_state, 'incomplete-but-every-copy-served'); assert.equal(c.required_copies, 2); assert.equal(c.proven_copies, 2);
    await assert.rejects(proveFilecoinPiece({ client: f.client, pieceCid: named, payload, copies: copies.slice(0, 1), minCopies: 1, complete: false, requested: 2, fetchImpl: both.fetchImpl, ...FAST }), /not complete: 1 provider copy committed, 2 requested/);
    const d = await proveFilecoinPiece({ client: f.client, pieceCid: named, payload, copies, minCopies: 1, complete: false, fetchImpl: both.fetchImpl, ...FAST });
    assert.equal(d.required_copies, 2, 'unnumbered: every committed copy');
  });
  test('the driver hands the service\'s complete/requested to the proof: a fake with ONE provider answering a request for two → complete:false → the capsule is NOT proven on min-copies 1', async () => {
    const x = await agent(); const f = startFakeSynapse({ providers: 1 }); const p = providers(f);
    await assert.rejects(capsuleToFilecoin({ dir: x.a.dir, client: f.client, network: 'calibration', consent: x.consent(), ownerPub: x.a.ownerPub, copies: 2, minCopies: 1, fetchImpl: p.fetchImpl, confirm: FAST }), /not complete/);
    const g = startFakeSynapse({ providers: 2 });
    const out = await capsuleToFilecoin({ dir: x.a.dir, client: g.client, network: 'calibration', consent: x.consent(), ownerPub: x.a.ownerPub, copies: 2, minCopies: 1, fetchImpl: providers(g).fetchImpl, confirm: FAST });
    assert.ok(out.proofs.every((pr) => pr.deal_state === 'complete'), JSON.stringify(out.proofs.map((pr) => pr.deal_state)));
  });
});
