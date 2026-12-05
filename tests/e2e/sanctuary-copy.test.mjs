// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// tools/sanctuary-copy.mjs — the memory-deploy driver, offline: a deterministic public bundle that refuses secrets and family-shield words (a synthetic
// hashed word stands in for the real list), the owner's consent bound to exactly these bytes / this agent, a public bundle and a real capsule copied to a
// loopback FAKE Bee (packages/reserve/test/helpers/fake-bee.mjs — it fails closed like the documented API) and read back, `swarm-deferred-upload: false` on
// the wire, the CLI's key-file law, and mutation twins. No network beyond loopback. A live Bee is never touched here.
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmod, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { buildBundle, makeTar, signBundleConsent, checkBundleConsent, bundleToSwarm, capsuleToSwarm, swarmChunks, publicFindings } from '../../tools/sanctuary-copy.mjs';
import { createCapsule, generateOwnerKeys, generateX25519 } from '../../packages/capsule-core/src/index.mjs';
import { signConsent } from '../../packages/reserve/src/adapters/storage-swarm.mjs';
import { startFakeBee } from '../../packages/reserve/test/helpers/fake-bee.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const TOOL = join(ROOT, 'tools', 'sanctuary-copy.mjs');
const BATCH = 'cd'.repeat(32);
const sha = (b) => createHash('sha256').update(b).digest('hex');
const tmps = []; const bees = [];
async function tmp() { const d = await mkdtemp(join(tmpdir(), 'sanct-copy-')); tmps.push(d); return d; }
after(async () => { for (const b of bees) await b.close(); for (const d of tmps) await rm(d, { recursive: true, force: true }); });
async function bee() { const b = await startFakeBee({ batches: [BATCH] }); bees.push(b); return b; }
function owner() { const o = generateOwnerKeys(); return { publicKey: o.publicKey, secretKey: o.secretKey, pkcs8: o.exportSecretPkcs8() }; }
const SYNTH = new Set([sha('zzqsynthshield')]); // a made-up word: the real list is hashed and never typed

async function publicDir(files) {
  const d = await tmp();
  for (const [rel, text] of Object.entries(files)) { await mkdir(dirname(join(d, rel)), { recursive: true }); await writeFile(join(d, rel), text); }
  return d;
}

describe('bundle: deterministic, re-scanned, fail closed', () => {
  test('the same folder gives the same bytes twice; system tar lists exactly the files with the same contents', async () => {
    const d = await publicDir({ 'NOW.txt': 'Aloha — public facts only.\n', 'kb/facts.md': '# facts\nOpen Source Orchestra\n', 'kb/deep/a.json': '{"a":1}\n' });
    const a = await buildBundle(d); const b = await buildBundle(d);
    assert.equal(a.manifest.tar_sha256, b.manifest.tar_sha256);
    assert.equal(a.tar.length % 512, 0);
    const t = join(await tmp(), 'x.tar'); await writeFile(t, a.tar);
    const names = execFileSync('tar', ['-tf', t], { encoding: 'utf8' }).trim().split('\n');
    assert.deepEqual(names, ['NOW.txt', 'kb/deep/a.json', 'kb/facts.md']);
    const out = await tmp(); execFileSync('tar', ['-xf', t, '-C', out]);
    assert.equal(await readFile(join(out, 'kb/facts.md'), 'utf8'), '# facts\nOpen Source Orchestra\n');
    assert.match(a.manifest.cid, /^bafkrei[a-z2-7]+$/);
  });
  test('a secret-shaped line refuses the WHOLE bundle (exit class 3) and names file:line only, never the text', async () => {
    const d = await publicDir({ 'ok.md': 'fine\n', 'leak.md': 'line one\nAPI_KEY=sk-abcdefghijklmnopqrstuvwxyz0123456789\n' });
    let e = null; try { await buildBundle(d); } catch (x) { e = x; }
    assert.ok(e && e.exit === 3, 'refused');
    assert.ok(e.findings.some((f) => f.startsWith('leak.md:2 secret:')), e.findings.join('|'));
    assert.ok(!e.findings.join('|').includes('sk-abc'), 'the secret is never echoed');
  });
  test('a family-shield word (hashed list; a synthetic word here) refuses the bundle, word and camelCase-joined forms alike', async () => {
    const d = await publicDir({ 'a.md': 'hello Zzqsynthshield there\n', 'b.md': 'clean\n' });
    let e = null; try { await buildBundle(d, { shieldHashes: SYNTH }); } catch (x) { e = x; }
    assert.ok(e && e.exit === 3); assert.deepEqual(e.findings, ['a.md:1 family-shield']);
    assert.equal(publicFindings(Buffer.from('ok ZzqsynthShield ok'), 'x', new Set([sha('zzqsynthshield')])).length, 1);
  });
  test('a symbolic link or an empty folder is refused', async () => {
    const e1 = await tmp(); await assert.rejects(buildBundle(e1), /empty/);
    const d = await publicDir({ 'a.md': 'x\n' }); execFileSync('ln', ['-s', '/etc/hostname', join(d, 'link')]);
    await assert.rejects(buildBundle(d), /symbolic link/);
  });
  test('swarmChunks counts leaves + intermediate chunks', () => {
    assert.equal(swarmChunks(0), 1); assert.equal(swarmChunks(4096), 1); assert.equal(swarmChunks(4097), 3); assert.equal(swarmChunks(4096 * 128), 129); assert.equal(swarmChunks(4096 * 129), 132);
  });
});

describe('consent is the owner\'s, for exactly these bytes', () => {
  const k = owner(); const tar = makeTar([{ name: 'a.txt', bytes: Buffer.from('a') }]);
  const rec = signBundleConsent({ tarSha256: sha(tar), tarBytes: tar.length, network: 'swarm', ownerKeys: k });
  test('valid → ok; other bytes / other network / stranger key / edited record → refused with a reason', () => {
    assert.deepEqual(checkBundleConsent({ record: rec, ownerPub: k.publicKey, tar, network: 'swarm' }), { ok: true });
    assert.equal(checkBundleConsent({ record: rec, ownerPub: k.publicKey, tar: Buffer.concat([tar, Buffer.alloc(1)]), network: 'swarm' }).reason, 'consent_for_other_bytes');
    assert.equal(checkBundleConsent({ record: rec, ownerPub: k.publicKey, tar, network: 'filecoin' }).reason, 'consent_for_another_network');
    assert.equal(checkBundleConsent({ record: rec, ownerPub: owner().publicKey, tar, network: 'swarm' }).reason, 'consent_not_by_owner');
    assert.equal(checkBundleConsent({ record: { ...rec, ts: '2030-01-01T00:00:00Z' }, ownerPub: k.publicKey, tar, network: 'swarm' }).reason, 'consent_signature_invalid');
    assert.equal(checkBundleConsent({ record: null, ownerPub: k.publicKey, tar, network: 'swarm' }).reason, 'consent_record_missing');
  });
});

describe('to a fake Bee: the bundle and a real capsule, read back', () => {
  test('bundle without consent → refused and the fake Bee saw NO request; with consent → one direct POST, read back equal', async () => {
    const b = await bee(); const k = owner(); const tar = makeTar([{ name: 'NOW.txt', bytes: Buffer.from('aloha\n') }]);
    await assert.rejects(bundleToSwarm({ tar, bee: b.url, batch: BATCH, consent: null, ownerPub: k.publicKey }), /consent/);
    assert.equal(b.requests.length, 0);
    const consent = signBundleConsent({ tarSha256: sha(tar), tarBytes: tar.length, network: 'swarm', ownerKeys: k });
    const out = await bundleToSwarm({ tar, bee: b.url, batch: BATCH, consent, ownerPub: k.publicKey });
    assert.match(out.reference, /^[0-9a-f]{64}$/); assert.equal(out.sha256, sha(tar));
    const post = b.requests.find((r) => r.method === 'POST');
    assert.equal(post.headers['swarm-deferred-upload'], 'false'); assert.equal(post.headers['swarm-postage-batch-id'], BATCH);
  });
  test('a batch the node does not hold → the fake answers 402 and the tool fails, it never "succeeds"', async () => {
    const b = await bee(); const k = owner(); const tar = makeTar([{ name: 'x', bytes: Buffer.from('x') }]);
    const consent = signBundleConsent({ tarSha256: sha(tar), tarBytes: tar.length, network: 'swarm', ownerKeys: k });
    await assert.rejects(bundleToSwarm({ tar, bee: b.url, batch: 'ef'.repeat(32), consent, ownerPub: k.publicKey }), /402/);
  });
  test('a capsule: every object through the consent-gated adapter, then re-downloaded and verified against the owner key; without consent nothing is sent', async () => {
    const b = await bee(); const k = owner(); const src = await publicDir({ 'memory/MEMORY.md': '# synthetic agent memory\nnothing real\n', 'core/SOUL.md': 'a test soul\n' });
    const rec = generateX25519(); const refKey = Buffer.alloc(32, 7);
    const outDir = await tmp();
    const c = await createCapsule({ srcDir: src, outDir, ownerSecretKey: k.secretKey, refKey, agent: { slug: 'synthetic-agent', name: 'Synthetic', born: '2026-12-05' },
      recipients: [{ kid: 'rec-1', type: 'x25519', publicKey: rec.publicKey }], policy: { allow: ['core/**', 'memory/**'], deny: [] } });
    const dir = c.dir ?? join(outDir, c.capsule_id ?? c.capsuleId);
    const header = JSON.parse(await readFile(join(dir, 'capsule.json'), 'utf8'));
    await assert.rejects(capsuleToSwarm({ dir, bee: b.url, batch: BATCH, consent: null, ownerPub: k.publicKey }), /consent/);
    assert.equal(b.requests.length, 0);
    const consent = signConsent({ agentRef: header.agent_ref, artistChoice: 'public', ownerKeys: k });
    const out = await capsuleToSwarm({ dir, bee: b.url, batch: BATCH, consent, ownerPub: k.publicKey });
    const files = (await readdir(dir, { recursive: true })).filter((f) => !f.endsWith('chunks'));
    assert.equal(out.objects, files.length);
    assert.equal(out.copies.length, files.length);
    assert.ok(out.copies.every((x) => x.path.startsWith(`capsules/${header.agent_ref}/`)));
    const posts = b.requests.filter((r) => r.method === 'POST');
    assert.equal(posts.length, files.length);
    assert.ok(posts.every((r) => r.headers['swarm-deferred-upload'] === 'false'), 'the kit adapter uploads directly (not deferred)');
    // another owner's key as the anchor → the read-back verification refuses
    const b2 = await bee();
    await assert.rejects(capsuleToSwarm({ dir, bee: b2.url, batch: BATCH, consent: signConsent({ agentRef: header.agent_ref, artistChoice: 'public', ownerKeys: owner() }), ownerPub: k.publicKey }), /consent/);
  });
});

describe('the CLI', () => {
  test('a key file readable by others is refused (exit 3, law L2); plan prints the bundle\'s sha-256 and Swarm chunks', async () => {
    const d = await tmp(); const k = owner();
    await writeFile(join(d, 'owner.key'), k.pkcs8); await chmod(join(d, 'owner.key'), 0o644);
    const tar = makeTar([{ name: 'a', bytes: Buffer.from('a') }]); await writeFile(join(d, 'b.tar'), tar);
    const r = spawnSync(process.execPath, [TOOL, 'consent', '--bundle', join(d, 'b.tar'), '--network', 'swarm', '--owner-key-file', join(d, 'owner.key'), '--out', join(d, 'c.json')], { encoding: 'utf8' });
    assert.equal(r.status, 3, r.stderr); assert.match(r.stderr, /chmod 600/);
    await chmod(join(d, 'owner.key'), 0o600);
    const r2 = spawnSync(process.execPath, [TOOL, 'consent', '--bundle', join(d, 'b.tar'), '--network', 'swarm', '--owner-key-file', join(d, 'owner.key'), '--out', join(d, 'c.json')], { encoding: 'utf8' });
    assert.equal(r2.status, 0, r2.stderr);
    const rec = JSON.parse(await readFile(join(d, 'c.json'), 'utf8'));
    assert.deepEqual(checkBundleConsent({ record: rec, ownerPub: k.publicKey, tar, network: 'swarm' }), { ok: true });
    const p = spawnSync(process.execPath, [TOOL, 'plan', '--bundle', join(d, 'b.tar'), '--json'], { encoding: 'utf8' });
    assert.equal(p.status, 0); const j = JSON.parse(p.stdout); assert.equal(j.sha256, sha(tar)); assert.equal(j.swarm_chunks, 1);
    const bad = spawnSync(process.execPath, [TOOL, 'consent', '--bundle', join(d, 'b.tar'), '--network', 'swarm', '--owner-key=abc'], { encoding: 'utf8' });
    assert.notEqual(bad.status, 0, 'a key in argv is never accepted');
  });
});

describe('mutation twins — break one line in a throw-away copy, the same check goes red', () => {
  async function twin(from, to) {
    const src = await readFile(TOOL, 'utf8');
    assert.equal(src.split(from).length - 1, 1, `mutation target must occur exactly once: ${from.slice(0, 60)}`);
    const p = join(dirname(TOOL), `.twin-${process.pid}-${Math.random().toString(36).slice(2)}.mjs`);
    await writeFile(p, src.replace(from, to)); tmps.push(p);
    return import(pathToFileURL(p).href);
  }
  test('twin 1: drop the sha-256 binding of the consent → other bytes would pass (red)', async () => {
    const m = await twin("if (record.sha256 !== sha256(tar) || record.bytes !== tar.length) return { ok: false, reason: 'consent_for_other_bytes' };", '');
    const k = owner(); const tar = makeTar([{ name: 'a', bytes: Buffer.from('a') }]);
    const rec = m.signBundleConsent({ tarSha256: sha(tar), tarBytes: tar.length, network: 'swarm', ownerKeys: k });
    assert.notEqual(m.checkBundleConsent({ record: rec, ownerPub: k.publicKey, tar: Buffer.concat([tar, Buffer.alloc(1)]), network: 'swarm' }).reason, 'consent_for_other_bytes');
  });
  test('twin 2: skip the shield scan → the synthetic word gets bundled (red)', async () => {
    const m = await twin("if (shieldHits(l, shieldHashes, memo)) out.push({ line: i + 1, why: 'family-shield' });", '');
    const d = await publicDir({ 'a.md': 'hello Zzqsynthshield\n' });
    const r = await m.buildBundle(d, { shieldHashes: SYNTH }); assert.ok(r.tar.length > 0, 'the twin bundles what the real tool refuses');
  });
  test('twin 3: forget the read-back comparison → a corrupted copy would be reported as fine (red)', async () => {
    const m = await twin("if (sha256(got) !== sha256(tar)) throw new Error('read-back does not match the bundle (sha-256)');", '');
    const b = await bee(); const k = owner(); const tar = makeTar([{ name: 'a', bytes: Buffer.from('a') }]);
    const consent = m.signBundleConsent({ tarSha256: sha(tar), tarBytes: tar.length, network: 'swarm', ownerKeys: k });
    const fetchImpl = async (u, init) => { const r = await fetch(u, init); if (init?.method === 'GET') return new Response(Buffer.from('tampered')); return r; };
    const out = await m.bundleToSwarm({ tar, bee: b.url, batch: BATCH, consent, ownerPub: k.publicKey, fetchImpl });
    assert.ok(out.reference, 'the twin accepts a tampered read-back');
    await assert.rejects(bundleToSwarm({ tar, bee: b.url, batch: BATCH, consent: signBundleConsent({ tarSha256: sha(tar), tarBytes: tar.length, network: 'swarm', ownerKeys: k }), ownerPub: k.publicKey, fetchImpl }), /does not match/);
  });
});
