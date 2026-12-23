// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// tools/sanctuary-copy.mjs — the memory-deploy driver, offline. After PAʻA's review of 5 Dec 2026 (BLOCKERS 2, 3, 4):
//   * a public bundle needs the stage's LAYER=public marker; dotfiles and `private`/`archive` segments refuse; the tar is re-parsed and re-scanned at
//     upload time (secrets · family-shield words incl. regex-escape glue and long words glued in a token · the client lane · capability URLs);
//   * the owner's consent binds the tar's sha-256 AND the sha-256 of its file list;
//   * success needs the uploading node's stewardship "retrievable" AND a byte-exact read from an INDEPENDENT node — the loopback fakes share a
//     `network` map, and `publish:false` models ethersphere/bee#5734 (201 from the uploader, nothing on the network);
//   * mutation twins: each broken line turns its check red.
// Synthetic words stand in for the family shield (the real list exists only as hashes). No network beyond loopback.
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { chmod, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { buildBundle, makeTar, parseTar, verifyBundleTar, signBundleConsent, checkBundleConsent, bundleToSwarm, capsuleToSwarm, confirmRetrievable, swarmChunks, publicFindings, publicPathProblem, secretPathHit, LAYER_MARKER } from '../../tools/sanctuary-copy.mjs';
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
async function bee(opts = {}) { const b = await startFakeBee({ batches: [BATCH], ...opts }); bees.push(b); return b; }
/** an uploading node + an independent gateway that only sees what reached the shared "network" */
async function swarmPair({ publish = true, repushPublishes = false } = {}) { const network = new Map(); const up = await bee({ network, publish, repushPublishes }); const gw = await bee({ network, batches: [] }); return { up, gw, network }; }
function owner() { const o = generateOwnerKeys(); return { publicKey: o.publicKey, secretKey: o.secretKey, pkcs8: o.exportSecretPkcs8() }; }
const SYNTH = new Set([sha('zzqsynthshield')]);          // a made-up word: the real list is hashed and never typed
const SYNTH_LONG = { 13: [sha('zzqlongshield')] };       // a made-up LONG word, matched glued inside tokens
const FAST = { timeoutMs: 60, intervalMs: 10 };

async function publicDir(files, { marker = true } = {}) {
  const d = await tmp();
  for (const [rel, text] of Object.entries(files)) { await mkdir(dirname(join(d, rel)), { recursive: true }); await writeFile(join(d, rel), text); }
  if (marker) await writeFile(join(d, LAYER_MARKER), 'LAYER=public\n');
  return d;
}
async function bundleOf(files) { const { tar, manifest } = await buildBundle(await publicDir(files)); return { tar, manifest }; }
function consentFor(tar, k, network = 'swarm') { const v = verifyBundleTar(tar); return signBundleConsent({ tarSha256: sha(tar), tarBytes: tar.length, manifestSha256: v.manifest_sha256, files: v.manifest.files.length, network, ownerKeys: k }); }

describe('bundle: only a marked PUBLIC folder, deterministic, re-scanned, fail closed', () => {
  test('same folder → same bytes; system tar lists exactly the files (the marker is not in the tar); parseTar reads it back', async () => {
    const d = await publicDir({ 'NOW-public.txt': 'Aloha — public facts only.\n', 'kb/facts.md': '# facts\nOpen Source Orchestra\n', 'kb/deep/a.json': '{"a":1}\n' });
    const a = await buildBundle(d); const b = await buildBundle(d);
    assert.equal(a.manifest.tar_sha256, b.manifest.tar_sha256); assert.equal(a.manifest.manifest_sha256, b.manifest.manifest_sha256);
    const t = join(await tmp(), 'x.tar'); await writeFile(t, a.tar);
    assert.deepEqual(execFileSync('tar', ['-tf', t], { encoding: 'utf8' }).trim().split('\n'), ['NOW-public.txt', 'kb/deep/a.json', 'kb/facts.md']);
    assert.deepEqual(parseTar(a.tar).map((e) => e.name), ['NOW-public.txt', 'kb/deep/a.json', 'kb/facts.md']);
    assert.equal(verifyBundleTar(a.tar).manifest_sha256, a.manifest.manifest_sha256);
  });
  test('no marker, a wrong marker, a dotfile, a private/ or archive/ segment → refused (the stage-root slip PAʻA proved)', async () => {
    await assert.rejects(buildBundle(await publicDir({ 'a.md': 'x\n' }, { marker: false })), /not a PUBLIC staging folder/);
    const w = await publicDir({ 'a.md': 'x\n' }); await writeFile(join(w, LAYER_MARKER), 'LAYER=private\n'); await assert.rejects(buildBundle(w), /not a PUBLIC staging folder/);
    for (const bad of ['.manifest.private.jsonl', 'private/team-kb/notes.md', 'x/archive/page.html', 'Private/a.md', 'a/.git/config']) {
      const e = await buildBundle(await publicDir({ 'ok.md': 'fine\n', [bad]: 'something\n' })).then(() => null, (x) => x);
      assert.ok(e && e.exit === 3 && e.findings.some((f) => f.startsWith(bad) && f.includes(' path:')), `${bad} must refuse: ${e?.findings}`);
    }
    assert.equal(publicPathProblem('kb/ok.md'), null);
  });
  test('a secret-shaped line refuses the WHOLE bundle and names file:line only, never the text', async () => {
    const e = await buildBundle(await publicDir({ 'ok.md': 'fine\n', 'leak.md': 'line one\nAPI_KEY=sk-abcdefghijklmnopqrstuvwxyz0123456789\n' })).then(() => null, (x) => x);
    assert.ok(e && e.exit === 3); assert.ok(e.findings.some((f) => f.startsWith('leak.md:2 secret:'))); assert.ok(!e.findings.join('|').includes('sk-abc'));
  });
  test('family shield (synthetic): a word, a camelCase join, a regex `\\b` glue, a long word glued in a token → all refused', async () => {
    const f = (t) => publicFindings(Buffer.from(t), 'x', SYNTH, SYNTH_LONG).map((x) => x.why);
    assert.deepEqual(f('hello Zzqsynthshield there'), ['family-shield']);
    assert.deepEqual(f('ok ZzqsynthShield ok'), ['family-shield']);                       // camelCase: the whole word, lower-cased, is checked too
    assert.deepEqual(f("re.compile(r'\\bzzqsynthshield|x')"), ['family-shield']);         // PAʻA BLOCKER 4 (a)
    assert.deepEqual(f('xxzzqlongshieldyy and more'), ['family-shield']);                 // long word glued inside a token
    assert.deepEqual(f('we aggregate skewed parenthesis'), []);
    const e = await buildBundle(await publicDir({ 'a.md': "pat = r'\\bzzqsynthshield'\n" }), { shieldHashes: SYNTH, longShield: SYNTH_LONG }).then(() => null, (x) => x);
    assert.ok(e && e.exit === 3); assert.deepEqual(e.findings, ['a.md:1 family-shield']);
  });
  test('the client lane in any spelling and capability URLs (dashboard hosts) → refused', () => {
    const f = (t) => publicFindings(Buffer.from(t), 'x').map((x) => x.why);
    assert.deepEqual(f('the agentspector override'), ['client-lane']); assert.deepEqual(f('see SpectorAgent'), ['client-lane']);
    const capHost = ['abc-defghijklm-route123', 'taur', 'link'].join('.');                  // built at run time: no capability-shaped literal in this file
    assert.deepEqual(f(`open https://${capHost}/`), ['capability-url']);
    assert.deepEqual(f('nothing to see'), []);
  });
  test('secret PATHS by shape (23 Dec 2026, the desk-key leak; re-shaped after PAʻA L1-1/2/3): a dot-key segment under any root or relative, in every spelling; any dotfile under a non-system root; the key homes; a vault; hashed private folders → refused', async () => {
    const f = (t) => publicFindings(Buffer.from(t), 'x').map((x) => x.why);
    // synthetic roots only — the rule is a shape, so the real private roots are never typed here (the public-export gate scans this file)
    for (const p of ['/srv/desk/.desk-key', '/mnt/x/srv/desk/.desk-key', '/home/u/.hub-tg-token', '/home/u/agent/.x-secret', '/root/.hub-pass', '/srv/app/.api-token.json', '/opt/x/.hub-pass',
      'desk/.desk-key', '$HOME/.desk-key', '~/.desk-key', 'file:///srv/desk/.desk-key', '%2Fsrv%2Fdesk%2F.desk-key', '&#47;srv&#47;desk&#47;.desk-key', '\\srv\\desk\\.desk-key', 'x//srv/desk/.desk-key', '/srv/desk/.desk​-key',
      '/srv/anything/.hidden', '/srv/.env', '/home/u/.shell-init.sh', '/home/u/.ssh/deploy_key', '/home/u/.netrc', '/root/.config/gh/hosts.yml', '/data/hub/.quiet-file', '/mnt/root/srv/kb/x/.quiet-file',
      '~/.aws/credentials', '~/.env', 'app/.env.local', '.ssh/id_ed25519', 'x/.netrc', '.git-credentials', '.config/gh/hosts.yml',
      '/home/u/vault/x/y.key', '/mnt/c/home/vault', '/srv/vault']) {
      for (const wrap of ['read `%s` first', 'key at %s (never share)', '%s', 'cat "%s"', 'see %s.', 'x=%s']) assert.deepEqual(f(wrap.replace('%s', p)), ['secret-path'], `${wrap} ← ${p}`);
      assert.equal(secretPathHit(p), true, p);
    }
    for (const ok of ['/srv/kb/public/facts.md', '/home/u/MEMORY.md', '/srv/skills/ohana/desk-gifts/SKILL.md', '/etc/hostname', '/usr/share/.hidden', '/var/www/.htaccess', '/srv/desk/desk-key',
      'https://example.org/.well-known/x', 'https://github.com/o/r/blob/main/.github/workflows/x.yml', 'process.env.PORT', 'import.meta.env.MODE', 'the .env file', 'node_modules/.bin/x', 'version 2.8.4 of bee']) assert.deepEqual(f(`read ${ok} first`), [], ok);
    // a private folder known only by its hash: under any mount, with any suffix, in any spelling — the parent alone and a glued name are not it
    const hashes = new Set([sha('/srv/hub/state')]);
    for (const p of ['/srv/hub/state', '/srv/hub/state/deskwork.pause', '/mnt/x/srv/hub/state', 'file:///srv/hub/state', '\\srv\\hub\\state', '/SRV/HUB/STATE', '%2Fsrv%2Fhub%2Fstate']) {
      for (const wrap of ['read `%s` first', '%s', 'see %s.', 'cat "%s"']) assert.equal(secretPathHit(wrap.replace('%s', p), { rootHashes: hashes }), true, `${wrap} ← ${p}`);
    }
    for (const ok of ['/srv/hub', '/srv/hubstate', '/srv/hub/other']) assert.equal(secretPathHit(`see ${ok} now`, { rootHashes: hashes }), false, ok);
    // the REAL private folders, through an optional 0600 probe outside every repository (set OHANA_PATH_PROBE; skipped in CI)
    if (process.env.OHANA_PATH_PROBE) {
      const roots = (await readFile(process.env.OHANA_PATH_PROBE, 'utf8')).split('\n').map((s) => s.trim()).filter(Boolean);
      assert.ok(roots.length, 'an empty probe proves nothing');
      for (const root of roots) for (const p of [root, root + '/some.file', '/mnt/x' + root, 'file://' + root]) assert.deepEqual(f(`read ${p} first`), ['secret-path'], `probe ${p.length}`);
    }
    const e = await buildBundle(await publicDir({ 'ok.md': 'fine\n', 'soul.md': '# soul\nthe key sits at /srv/desk/.desk-key\n' })).then(() => null, (x) => x);
    assert.ok(e && e.exit === 3); assert.deepEqual(e.findings, ['soul.md:2 secret-path']);
  });
  test('symlinks and empty folders refuse; swarmChunks counts leaves + intermediate chunks', async () => {
    await assert.rejects(buildBundle(await publicDir({})), /empty/);
    const d = await publicDir({ 'a.md': 'x\n' }); execFileSync('ln', ['-s', '/etc/hostname', join(d, 'link')]); await assert.rejects(buildBundle(d), /symbolic link/);
    assert.equal(swarmChunks(0), 1); assert.equal(swarmChunks(4096), 1); assert.equal(swarmChunks(4097), 3); assert.equal(swarmChunks(4096 * 128), 129); assert.equal(swarmChunks(4096 * 129), 132);
  });
  test('a hand-made tar with a private path, a symlink entry or trailing bytes is refused at upload-time parsing', () => {
    assert.throws(() => verifyBundleTar(makeTar([{ name: 'private/x.md', bytes: Buffer.from('x') }])), /finding/);
    const t = makeTar([{ name: 'a.md', bytes: Buffer.from('a') }]); const sym = Buffer.from(t); sym[156] = 0x32; // typeflag '2' = symlink (checksum now wrong too)
    assert.throws(() => parseTar(sym), /checksum|regular file/);
    assert.throws(() => parseTar(Buffer.concat([t, Buffer.alloc(512, 1)])), /after the tar end|size/);
  });
});

describe('consent is the owner\'s, for exactly these bytes AND this file list', () => {
  test('valid → ok; other bytes / other file list / other network / stranger / edited → refused with a reason', async () => {
    const k = owner(); const { tar } = await bundleOf({ 'a.txt': 'a\n' }); const rec = consentFor(tar, k);
    const v = verifyBundleTar(tar); const ok = { record: rec, ownerPub: k.publicKey, tar, network: 'swarm', manifestSha256: v.manifest_sha256, files: 1 };
    assert.deepEqual(checkBundleConsent(ok), { ok: true });
    assert.equal(checkBundleConsent({ ...ok, tar: Buffer.concat([tar, Buffer.alloc(1)]) }).reason, 'consent_for_other_bytes');
    assert.equal(checkBundleConsent({ ...ok, manifestSha256: 'ab'.repeat(32) }).reason, 'consent_for_another_file_list');
    assert.equal(checkBundleConsent({ ...ok, network: 'filecoin' }).reason, 'consent_for_another_network');
    assert.equal(checkBundleConsent({ ...ok, ownerPub: owner().publicKey }).reason, 'consent_not_by_owner');
    assert.equal(checkBundleConsent({ ...ok, record: { ...rec, ts: '2030-01-01T00:00:00Z' } }).reason, 'consent_signature_invalid');
    assert.equal(checkBundleConsent({ ...ok, record: null }).reason, 'consent_record_missing');
  });
});

describe('to Swarm (fakes): success needs stewardship AND an independent node serving the exact bytes', () => {
  test('bundle without consent → refused, no request; with consent → one direct POST, proof from the gateway', async () => {
    const { up, gw } = await swarmPair(); const k = owner(); const { tar } = await bundleOf({ 'NOW-public.txt': 'aloha\n' });
    await assert.rejects(bundleToSwarm({ tar, bee: up.url, gateway: gw.url, batch: BATCH, consent: null, ownerPub: k.publicKey, confirm: FAST }), /consent/);
    assert.equal(up.requests.length, 0);
    const out = await bundleToSwarm({ tar, bee: up.url, gateway: gw.url, batch: BATCH, consent: consentFor(tar, k), ownerPub: k.publicKey, confirm: FAST });
    assert.match(out.reference, /^[0-9a-f]{64}$/); assert.equal(out.proof.retrievable, true); assert.equal(out.proof.gateway, gw.url);
    const post = up.requests.find((r) => r.method === 'POST');
    assert.equal(post.headers['swarm-deferred-upload'], 'false'); assert.equal(post.headers['swarm-postage-batch-id'], BATCH);
    assert.ok(gw.requests.some((r) => r.method === 'GET' && r.path === `/bytes/${out.reference}`), 'the bytes were read from the independent node');
  });
  test('bee#5734 modelled: the uploader answers 201 but nothing reaches the network → NOT RETRIEVABLE, never success; a re-push that works → success', async () => {
    const k = owner(); const { tar } = await bundleOf({ 'a.txt': 'aloha\n' });
    const bad = await swarmPair({ publish: false });
    await assert.rejects(bundleToSwarm({ tar, bee: bad.up.url, gateway: bad.gw.url, batch: BATCH, consent: consentFor(tar, k), ownerPub: k.publicKey, confirm: FAST }), /NOT RETRIEVABLE/);
    const healed = await swarmPair({ publish: false, repushPublishes: true });
    const out = await bundleToSwarm({ tar, bee: healed.up.url, gateway: healed.gw.url, batch: BATCH, consent: consentFor(tar, k), ownerPub: k.publicKey, confirm: FAST });
    assert.ok(out.proof.repushed >= 1); assert.ok(healed.up.requests.some((r) => r.method === 'PUT' && r.path.startsWith('/stewardship/') && r.headers['swarm-postage-batch-id'] === BATCH));
  });
  test('PAʻA BLOCKER 4 (a): the uploading node must say Bee ≥ 2.8.4 on GET /health BEFORE any byte goes up — 2.8.3, no /health → refused with no POST; the result names the version', async () => {
    const k = owner(); const { tar } = await bundleOf({ 'a.txt': 'aloha\n' });
    for (const opts of [{ version: '2.8.3' }, { version: '2.8.1' }, { health: false }]) {
      const network = new Map(); const up = await bee({ network, ...opts }); const gw = await bee({ network, batches: [] });
      const e = await bundleToSwarm({ tar, bee: up.url, gateway: gw.url, batch: BATCH, consent: consentFor(tar, k), ownerPub: k.publicKey, confirm: FAST }).then(() => null, (x) => x);
      assert.ok(e && e.code === 'bee_version', `refused as bee_version: ${e?.message}`);
      if (opts.version) assert.ok(e.message.includes(`Bee ${opts.version} is below 2.8.4`), e.message);
      assert.deepEqual(up.requests.map((r) => `${r.method} ${r.path}`), ['GET /health'], 'nothing but the health question reached the node');
      assert.equal(gw.requests.length, 0);
    }
    const { up, gw } = await swarmPair();
    const out = await bundleToSwarm({ tar, bee: up.url, gateway: gw.url, batch: BATCH, consent: consentFor(tar, k), ownerPub: k.publicKey, confirm: FAST });
    assert.equal(out.bee_version, '2.8.4'); assert.equal(up.requests[0].path, '/health', 'the version is read first');
  });
  test('the gateway must be another node; a gateway serving other bytes is a failure', async () => {
    const { up } = await swarmPair(); const k = owner(); const { tar } = await bundleOf({ 'a.txt': 'x\n' });
    await assert.rejects(bundleToSwarm({ tar, bee: up.url, gateway: up.url, batch: BATCH, consent: consentFor(tar, k), ownerPub: k.publicKey, confirm: FAST }), /different node/);
    const network = new Map(); const up2 = await bee({ network }); const liar = await bee({ batches: [] });
    const fetchImpl = async (u, init) => (String(u).startsWith(liar.url) && (init?.method ?? 'GET') === 'GET' ? new Response(Buffer.from('other bytes')) : fetch(u, init));
    await assert.rejects(bundleToSwarm({ tar, bee: up2.url, gateway: liar.url, batch: BATCH, consent: consentFor(tar, k), ownerPub: k.publicKey, fetchImpl, confirm: FAST }), /NOT RETRIEVABLE.*different bytes/);
  });
  test('a capsule: consent-gated objects, every reference proven on the independent node, the capsule verified FROM that node', async () => {
    const k = owner(); const src = await publicDir({ 'memory/MEMORY.md': '# synthetic agent memory\nnothing real\n', 'core/SOUL.md': 'a test soul\n' }, { marker: false });
    const rec = generateX25519(); const outDir = await tmp();
    const c = await createCapsule({ srcDir: src, outDir, ownerSecretKey: k.secretKey, refKey: Buffer.alloc(32, 7), agent: { slug: 'synthetic-agent', name: 'Synthetic', born: '2026-12-05' },
      recipients: [{ kid: 'rec-1', type: 'x25519', publicKey: rec.publicKey }], policy: { allow: ['core/**', 'memory/**'], deny: [] } });
    const dir = c.dir ?? join(outDir, c.capsule_id ?? c.capsuleId);
    const header = JSON.parse(await readFile(join(dir, 'capsule.json'), 'utf8'));
    const files = (await readdir(dir, { recursive: true })).filter((f) => !f.endsWith('chunks'));
    const { up, gw } = await swarmPair();
    await assert.rejects(capsuleToSwarm({ dir, bee: up.url, gateway: gw.url, batch: BATCH, consent: null, ownerPub: k.publicKey, confirm: FAST }), /consent/);
    assert.equal(up.requests.length, 0);
    const consent = signConsent({ agentRef: header.agent_ref, artistChoice: 'public', noTakedownAck: true, ownerKeys: k });
    const out = await capsuleToSwarm({ dir, bee: up.url, gateway: gw.url, batch: BATCH, consent, ownerPub: k.publicKey, confirm: FAST });
    assert.equal(out.objects, files.length); assert.equal(out.proofs, files.length); assert.equal(out.verified_from, gw.url);
    assert.ok(up.requests.filter((r) => r.method === 'POST').every((r) => r.headers['swarm-deferred-upload'] === 'false'));
    const bad = await swarmPair({ publish: false });
    await assert.rejects(capsuleToSwarm({ dir, bee: bad.up.url, gateway: bad.gw.url, batch: BATCH, consent, ownerPub: k.publicKey, confirm: FAST }), /NOT RETRIEVABLE/);
    assert.equal(out.bee_version, '2.8.4');
    const old = await swarmPair(); const oldUp = await bee({ network: old.network, version: '2.8.3' });
    const e = await capsuleToSwarm({ dir, bee: oldUp.url, gateway: old.gw.url, batch: BATCH, consent, ownerPub: k.publicKey, confirm: FAST }).then(() => null, (x) => x);
    assert.ok(e && e.code === 'bee_version'); assert.deepEqual(oldUp.requests.map((r) => r.path), ['/health'], 'a 2.8.3 node gets no object (capsule path)');
  });
});

describe('the CLI', () => {
  test('a loose key file → exit 3 (law L2); consent prints the file list it signs; plan re-derives the list; swarm needs --gateway', async () => {
    const d = await tmp(); const k = owner();
    await writeFile(join(d, 'owner.key'), k.pkcs8); await chmod(join(d, 'owner.key'), 0o644);
    const { tar } = await bundleOf({ 'kb/one.md': 'one\n', 'two.md': 'two\n' }); await writeFile(join(d, 'b.tar'), tar);
    const args = ['consent', '--bundle', join(d, 'b.tar'), '--network', 'swarm', '--owner-key-file', join(d, 'owner.key'), '--out', join(d, 'c.json')];
    const r = spawnSync(process.execPath, [TOOL, ...args], { encoding: 'utf8' }); assert.equal(r.status, 3, r.stderr); assert.match(r.stderr, /chmod 600/);
    await chmod(join(d, 'owner.key'), 0o600);
    const r2 = spawnSync(process.execPath, [TOOL, ...args], { encoding: 'utf8' }); assert.equal(r2.status, 0, r2.stderr);
    assert.match(r2.stdout, /PUBLIC upload of 2 files/); assert.match(r2.stdout, /kb\/one\.md/); assert.match(r2.stdout, /two\.md/);
    const rec = JSON.parse(await readFile(join(d, 'c.json'), 'utf8')); const v = verifyBundleTar(tar);
    assert.deepEqual(checkBundleConsent({ record: rec, ownerPub: k.publicKey, tar, network: 'swarm', manifestSha256: v.manifest_sha256, files: 2 }), { ok: true });
    const p = spawnSync(process.execPath, [TOOL, 'plan', '--bundle', join(d, 'b.tar'), '--json'], { encoding: 'utf8' });
    assert.equal(p.status, 0); const j = JSON.parse(p.stdout); assert.equal(j.sha256, sha(tar)); assert.equal(j.files, 2); assert.equal(j.manifest_sha256, v.manifest_sha256);
    const s = spawnSync(process.execPath, [TOOL, 'swarm', '--bundle', join(d, 'b.tar'), '--bee', 'http://127.0.0.1:9', '--batch-file', join(d, 'owner.key'), '--consent-file', join(d, 'c.json'), '--owner-pub-file', join(d, 'c.json'), '--index-out', join(d, 'i.json')], { encoding: 'utf8' });
    assert.equal(s.status, 2); assert.match(s.stderr, /--gateway is required/);
    const bad = spawnSync(process.execPath, [TOOL, 'consent', '--bundle', join(d, 'b.tar'), '--network', 'swarm', '--owner-key=abc'], { encoding: 'utf8' });
    assert.notEqual(bad.status, 0, 'a key in argv is never accepted');
  });
});

describe('a failed run keeps what it pushed (PAʻA, MEDIUM)', () => {
  test('CLI swarm against an uploader whose data never reaches the network → exit 1, NO index, a .partial.json with the pushed reference marked UNPROVEN', async () => {
    const d = await tmp(); const k = owner(); const { tar } = await bundleOf({ 'a.txt': 'aloha\n' }); await writeFile(join(d, 'b.tar'), tar);
    await writeFile(join(d, 'owner.key'), k.pkcs8, { mode: 0o600 }); await writeFile(join(d, 'owner.pub'), k.publicKey + '\n');
    await writeFile(join(d, 'batch.id'), BATCH + '\n', { mode: 0o600 });
    await writeFile(join(d, 'c.json'), JSON.stringify(consentFor(tar, k)));
    const { up, gw } = await swarmPair({ publish: false });
    // async child: the fakes live in THIS process, so a blocking spawnSync would deadlock them
    const r = await new Promise((resolve) => {
      const ch = spawn(process.execPath, [TOOL, 'swarm', '--bundle', join(d, 'b.tar'), '--bee', up.url, '--gateway', gw.url, '--batch-file', join(d, 'batch.id'), '--consent-file', join(d, 'c.json'), '--owner-pub-file', join(d, 'owner.pub'), '--index-out', join(d, 'i.json'), '--confirm-timeout-s', '0']);
      let stderr = ''; ch.stderr.on('data', (x) => { stderr += x; }); ch.stdout.resume();
      ch.on('close', (status) => resolve({ status, stderr }));
    });
    assert.equal(r.status, 1, r.stderr); assert.match(r.stderr, /NOT RETRIEVABLE/);
    await assert.rejects(readFile(join(d, 'i.json')), /ENOENT/, 'no index after a failed proof');
    const part = JSON.parse(await readFile(join(d, 'i.json.partial.json'), 'utf8'));
    assert.match(part.status, /^UNPROVEN/); assert.equal(part.pushed_references.length, 1); assert.match(part.pushed_references[0], /^[0-9a-f]{64}$/);
  });
});

describe('mutation twins — break one line in a throw-away copy, the same check goes red', () => {
  async function twin(from, to) {
    const src = await readFile(TOOL, 'utf8');
    assert.equal(src.split(from).length - 1, 1, `mutation target must occur exactly once: ${from.slice(0, 70)}`);
    const p = join(dirname(TOOL), `.twin-${process.pid}-${Math.random().toString(36).slice(2)}.mjs`);
    await writeFile(p, src.replace(from, to)); tmps.push(p);
    return import(pathToFileURL(p).href);
  }
  test('twin 1: drop the file-list binding of the consent → another list would pass (red)', async () => {
    const m = await twin("if (record.manifest_sha256 !== manifestSha256 || record.files !== files) return { ok: false, reason: 'consent_for_another_file_list' };", '');
    const k = owner(); const { tar } = await bundleOf({ 'a.txt': 'a\n' }); const rec = consentFor(tar, k);
    assert.deepEqual(m.checkBundleConsent({ record: rec, ownerPub: k.publicKey, tar, network: 'swarm', manifestSha256: 'ab'.repeat(32), files: 1 }), { ok: true });
  });
  test('twin 2: skip the shield scan → the synthetic word (regex-glued) gets bundled (red)', async () => {
    const m = await twin("if (shieldHits(l, shieldHashes, memo) || gluedLongHit(l, longShield)) out.push({ line: i + 1, why: 'family-shield' });", '');
    const r = await m.buildBundle(await publicDir({ 'a.md': "pat = r'\\bzzqsynthshield'\n" }), { shieldHashes: SYNTH, longShield: SYNTH_LONG }); assert.ok(r.tar.length > 0);
  });
  test('twin 3: believe the uploader (skip the independent read) → bee#5734 would look like success (red)', async () => {
    const m = await twin("if (steward) {\n      try {\n        const r = await fetchImpl(`${g}/bytes/${reference}`, { method: 'GET' });", "if (steward) { return { reference, retrievable: true, gateway: g, tries, repushed };\n      try {\n        const r = await fetchImpl(`${g}/bytes/${reference}`, { method: 'GET' });");
    const network = new Map(); const up = await bee({ network, publish: false }); const gw = await bee({ network, batches: [] });
    const k = owner(); const { tar } = await bundleOf({ 'a.txt': 'z\n' });
    // the bug: the uploader's own stewardship says yes while the network has nothing
    const fetchImpl = async (u, init) => (String(u).includes('/stewardship/') && (init?.method ?? 'GET') === 'GET' ? new Response(JSON.stringify({ isRetrievable: true })) : fetch(u, init));
    const out = await m.bundleToSwarm({ tar, bee: up.url, gateway: gw.url, batch: BATCH, consent: m.signBundleConsent({ tarSha256: sha(tar), tarBytes: tar.length, manifestSha256: m.verifyBundleTar(tar).manifest_sha256, files: 1, network: 'swarm', ownerKeys: k }), ownerPub: k.publicKey, fetchImpl, confirm: FAST });
    assert.ok(out.proof.retrievable, 'the twin reports success');
    await assert.rejects(bundleToSwarm({ tar, bee: up.url, gateway: gw.url, batch: BATCH, consent: consentFor(tar, k), ownerPub: k.publicKey, fetchImpl, confirm: FAST }), /NOT RETRIEVABLE/);
  });
  test('twin 5: skip the Bee version question → a 2.8.3 node (bee#5734) gets the upload (red)', async () => {
    const m = await twin('const node = await requireBeeVersion({ bee: b, fetchImpl });', "const node = { version: 'unchecked' };");
    const k = owner(); const { tar } = await bundleOf({ 'a.txt': 'v\n' });
    const network = new Map(); const up = await bee({ network, version: '2.8.3' }); const gw = await bee({ network, batches: [] });
    const out = await m.bundleToSwarm({ tar, bee: up.url, gateway: gw.url, batch: BATCH, consent: m.signBundleConsent({ tarSha256: sha(tar), tarBytes: tar.length, manifestSha256: m.verifyBundleTar(tar).manifest_sha256, files: 1, network: 'swarm', ownerKeys: k }), ownerPub: k.publicKey, confirm: FAST });
    assert.ok(out.proof.retrievable && up.requests.some((r) => r.method === 'POST'), 'the twin uploads to the old node');
    await assert.rejects(bundleToSwarm({ tar, bee: up.url, gateway: gw.url, batch: BATCH, consent: consentFor(tar, k), ownerPub: k.publicKey, confirm: FAST }), (e) => e.code === 'bee_version');
  });
  test('twin 6: drop the secret-path rule → a soul naming a desk\'s dot-key file gets bundled (red); twin 6b: judge the RAW line instead of the path view → the %2F spelling gets bundled (red)', async () => {
    const m = await twin("if (secretPathHit(raw)) out.push({ line: i + 1, why: 'secret-path' });", '');
    const r = await m.buildBundle(await publicDir({ 'soul.md': 'the key sits at /srv/desk/.desk-key\n' })); assert.ok(r.tar.length > 0);
    const m2 = await twin('  const v = pathView(line);\n  return PATH_RULES.some', '  const v = line;\n  return PATH_RULES.some');
    const r2 = await m2.buildBundle(await publicDir({ 'soul.md': 'the key sits at %2Fsrv%2Fdesk%2F.desk-key\n' })); assert.ok(r2.tar.length > 0, 'the raw-line twin bundles the encoded path');
    await assert.rejects(buildBundle(await publicDir({ 'soul.md': 'the key sits at %2Fsrv%2Fdesk%2F.desk-key\n' })), (e) => e.exit === 3);
  });
  test('twin 7: drop the canonical-form check → a tar with a secret smuggled into a header field (checksum fixed) would be accepted (red); PAʻA MED-5', async () => {
    const m = await twin("if (sha256(makeTar(entries)) !== sha256(tar)) throw new Refusal('refused: the tar is not in the deterministic form this tool writes');", '');
    const { tar } = await bundleOf({ 'a.txt': 'a\n' });
    const smug = Buffer.from(tar); Buffer.from('SECRET=zzq-smuggled').copy(smug, 265);                     // the uname field of header 0
    smug.fill(0x20, 148, 156); let sum = 0; for (let i = 0; i < 512; i++) sum += smug[i];
    Buffer.from(sum.toString(8).padStart(6, '0') + '\0 ', 'ascii').copy(smug, 148);                      // re-sum so only the canonical-form line can refuse it
    assert.deepEqual(parseTar(smug).map((e) => e.name), ['a.txt'], 'the parser alone reads it fine');
    assert.throws(() => verifyBundleTar(smug), /deterministic form/, 'main refuses: the bytes are not what this tool writes');
    assert.ok(m.verifyBundleTar(smug).manifest_sha256, 'the twin accepts the smuggling tar');
  });
  test('twin 4: drop the layer-marker check → the stage ROOT (with private/) would be bundled (red)', async () => {
    const m = await twin("if (marker !== LAYER_PUBLIC) throw new Refusal(", "if (false) throw new Refusal(");
    const d = await publicDir({ 'public/a.md': 'a\n', 'notes.md': 'private notes\n' }, { marker: false });
    const r = await m.buildBundle(d); assert.ok(r.tar.length > 0, 'the twin bundles an unmarked folder');
  });
});
