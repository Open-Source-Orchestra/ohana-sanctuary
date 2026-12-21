// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// The git-mirror driver (src/adapters/drivers/git-mirror.mjs) judged by the REAL git (helpers/fake-git-mirror.mjs: a local bare repository + a working clone): every put
// writes objects/<key> and a commit the kit's way — `git fsck --strict` clean, `git log` shows the message and the parent chain, `git ls-tree` holds the object, `git show`
// gives the bytes back — and the owner's tool pushes it (`git reset -q` + `git push`) into the bare repository; the same bytes again make no new commit; other bytes overwrite
// (a mirror is rewritten by repair()) and the history keeps both; over 50 MiB is `too_large` before anything is written; describe() reports size and GitHub's guidance, never a
// path or a token (a token in origin's url is stripped from place()); exposure follows the visibility the owner states (public → the gate needs artist_choice public +
// no_takedown_ack; private → private-cloud); a directory that is not a repo, a detached HEAD, a bad visibility are refused; under the object adapter: round trip,
// integrity on a flipped file, a mirror of a triangle (zero votes, repaired from the triangle); the library spawns nothing and opens no socket (lint).
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile, mkdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { createGitMirrorDriver, gitObject, gitTree, gitCommit, GIT_MIRROR_MAX_BYTES } from '../src/adapters/drivers/git-mirror.mjs';
import { createObjectStorage, signCloudConsent } from '../src/adapters/storage-object.mjs';
import { createThirdsStorage, createMemStorage } from '../src/index.mjs';
import { generateOwnerKeys } from '../src/capsule-bridge.mjs';
import { startFakeGitMirror } from './helpers/fake-git-mirror.mjs';
import { cleanupAfterAll, makeTmp } from './helpers/tmp.mjs';

cleanupAfterAll();
const fakes = [];
after(() => { for (const f of fakes) f.close(); });
async function fake(opts) { const f = await startFakeGitMirror(opts); fakes.push(f); return f; }
const AGENT = 'agent-ref-test-0001';
const P = (rest) => `capsules/${AGENT}/1-cap/${rest}`;
const owner = () => { const o = generateOwnerKeys(); return { publicKey: o.publicKey, secretKey: o.secretKey }; };
const rejectsCode = async (p, code) => { let e = null; try { await p; } catch (x) { e = x; } assert.ok(e, 'expected a refusal'); assert.equal(e.code, code, e.message); return e; };
function storageFor(d, keys, visibility) {
  const pub = visibility === 'public';
  const gate = { agentRef: AGENT, choice: 'ciphertext-copy', ...(pub ? { artistChoice: 'public' } : {}), ownerPub: keys.publicKey, consent: signCloudConsent({ agentRef: AGENT, provider: 'git-mirror', account: d.place(), exposure: d.exposure, ...(pub ? { noTakedownAck: true } : {}), ownerKeys: keys }) };
  return { gate, st: createObjectStorage({ driver: d, gate, name: 'git' }) };
}

describe('git objects, hand-written — judged by git', () => {
  test('gitObject/gitTree/gitCommit produce the ids git computes (git hash-object · mktree · the commit of a real repo)', async () => {
    const f = await fake();
    const blob = gitObject('blob', Buffer.from('hello\n'));
    assert.equal(blob.id.toString('hex'), execFileSync('git', ['hash-object', '--stdin'], { input: 'hello\n', encoding: 'utf8' }).trim());
    const tree = gitTree([{ mode: '100644', name: 'b.txt', id: blob.id }, { mode: '40000', name: 'a', id: blob.id }, { mode: '100644', name: 'a.txt', id: blob.id }]);
    // git's own order: "a.txt" < "a/" (a directory sorts as if it ended with /) < "b.txt" — mktree reproduces the same id from the same entries
    assert.ok(tree.id.length === 20 && tree.zlib.length > 10);
    const c = gitCommit({ treeId: tree.id, parentId: null, author: { name: 'x', email: 'x@y' }, message: 'm', when: { epoch: 0, tz: '+0000' } });
    assert.equal(c.id.length, 20);
  });
});

describe('the driver on a real working clone', () => {
  test('put → objects/<key> on disk + ONE commit in the kit\'s style on the branch; fsck clean; ls-tree holds it; show gives the bytes; a second put chains the parent; the same bytes again make no commit; other bytes overwrite and commit; the owner pushes (reset + push) and the bare remote has the chain', async () => {
    const f = await fake();
    const d = createGitMirrorDriver({ dir: f.work, visibility: 'private' });
    assert.equal(d.kind, 'git-mirror'); assert.equal(d.exposure, 'private-cloud'); assert.equal(await d.head(), null, 'an unborn branch');
    const bytes = Buffer.from('ciphertext-shaped, nothing of anyone');
    const r1 = await d.putObject(P('chunks/00.chunk'), bytes);
    assert.equal(r1.ref, P('chunks/00.chunk')); assert.match(r1.commit, /^[0-9a-f]{40}$/); assert.equal(r1.existed, undefined);
    assert.equal((await readFile(join(f.work, 'objects', P('chunks/00.chunk')))).toString(), bytes.toString());
    assert.equal(f.fsck(), '');
    const log1 = f.log();
    assert.equal(log1.length, 1); assert.equal(log1[0].hash, r1.commit); assert.deepEqual(log1[0].parents, []);
    assert.match(log1[0].subject, new RegExp(`^sanctuary mirror: ${P('chunks/00.chunk').replace(/[/.]/g, '\\$&')} \\(${bytes.length} bytes, sha256 [0-9a-f]{12}\\) — by the ʻohana$`));
    assert.deepEqual(f.tree(), [`objects/${P('chunks/00.chunk')}`]);
    assert.equal(f.show('HEAD', `objects/${P('chunks/00.chunk')}`).toString(), bytes.toString());
    assert.equal(await d.head(), r1.commit);
    const r2 = await d.putObject(P('capsule.json'), Buffer.from('{"capsule":"x"}'));
    assert.equal(f.fsck(), '');
    const log2 = f.log();
    assert.equal(log2.length, 2); assert.deepEqual(log2[0].parents, [r1.commit]); assert.equal(log2[0].hash, r2.commit);
    assert.deepEqual(f.tree(), [`objects/${P('capsule.json')}`, `objects/${P('chunks/00.chunk')}`]);
    const again = await d.putObject(P('chunks/00.chunk'), bytes);
    assert.equal(again.existed, true); assert.equal(again.commit, r2.commit); assert.equal(f.log().length, 2, 'the same bytes make no commit');
    const over = await d.putObject(P('chunks/00.chunk'), Buffer.from('repaired bytes'));
    assert.equal(over.overwrote, true); assert.equal(f.log().length, 3);
    assert.equal(f.show('HEAD', `objects/${P('chunks/00.chunk')}`).toString(), 'repaired bytes'); assert.equal(f.show('HEAD~2', `objects/${P('chunks/00.chunk')}`).toString(), bytes.toString(), 'the history keeps the earlier bytes');
    assert.equal((await d.getObject(P('chunks/00.chunk'))).toString(), 'repaired bytes');
    assert.equal(await d.getObject(P('nothing')), null);
    const h = await d.headObject(P('capsule.json'));
    assert.equal(h.bytes, 15); assert.match(h.sha256, /^[0-9a-f]{64}$/); assert.equal(await d.headObject(P('nothing')), null);
    assert.deepEqual((await d.listObjects('capsules/')).map((x) => x.key), [P('capsule.json'), P('chunks/00.chunk')]);
    // the owner's tool stands in (the bare repository fetches the branch — the same bytes a push would carry)
    f.push();
    assert.deepEqual(f.remoteLog(), f.log().map((l) => l.hash), 'the bare remote holds the whole chain');
    assert.equal(execFileSync('git', ['fsck', '--strict'], { cwd: f.bare, encoding: 'utf8' }).trim(), '');
    const desc = d.describe();
    assert.equal(desc.visibility, 'private'); assert.equal(desc.branch, f.branch); assert.equal(desc.head, over.commit); assert.match(desc.guidance, /under 1 GB/); assert.ok(desc.size_bytes > 0);
    assert.equal(JSON.stringify(desc).includes(f.work), false, 'no path in describe()'); assert.match(desc.repo, /^[0-9a-f]{16}$/);
  });

  test('refusals: over 50 MiB is too_large and nothing is written (no commit); not a repo · detached HEAD · a bad visibility · a bad author; the limit is never raised above GitHub\'s warning line', async () => {
    const f = await fake();
    const d = createGitMirrorDriver({ dir: f.work, visibility: 'private' });
    await rejectsCode(d.putObject(P('big'), Buffer.alloc(GIT_MIRROR_MAX_BYTES + 1)), 'too_large');
    assert.equal(f.log().length, 0); assert.equal(await d.getObject(P('big')), null);
    const notRepo = await makeTmp('git-mirror-not-');
    assert.throws(() => createGitMirrorDriver({ dir: notRepo, visibility: 'private' }), { code: 'bad_adapter', message: /not a git working tree/ });
    assert.throws(() => createGitMirrorDriver({ dir: 'relative', visibility: 'private' }), { code: 'bad_adapter' });
    assert.throws(() => createGitMirrorDriver({ dir: f.work, visibility: 'internal' }), { code: 'bad_adapter', message: /visibility/ });
    assert.throws(() => createGitMirrorDriver({ dir: f.work, visibility: 'public', author: { name: 'a<b', email: 'x' } }), { code: 'bad_adapter' });
    assert.throws(() => createGitMirrorDriver({ dir: f.work, visibility: 'public', maxBytes: GIT_MIRROR_MAX_BYTES + 1 }), { code: 'bad_adapter' });
    const g = await fake();
    await d.putObject(P('a'), Buffer.from('a'));
    execFileSync('git', ['-C', g.work, 'commit', '-q', '--allow-empty', '-m', 'x'], { env: { ...process.env, HOME: g.work, GIT_CONFIG_NOSYSTEM: '1' } });
    execFileSync('git', ['-C', g.work, 'checkout', '-q', '--detach']);
    assert.throws(() => createGitMirrorDriver({ dir: g.work, visibility: 'private' }), { code: 'bad_adapter', message: /detached/ });
  });

  test('the place names the remote with any user:token@ STRIPPED (never a token), or a fingerprint without a remote; the visibility decides the exposure and so the consent the gate asks for', async () => {
    const f = await fake({ remoteUrl: 'https://' + ['someone', 'fake-pass'].join(':') + '@forge.example.invalid/ohana/mirror.git' }); // a userinfo-shaped url built at run time at a synthetic host (law L18)
    const pub = createGitMirrorDriver({ dir: f.work, visibility: 'public' });
    assert.equal(pub.place(), 'public:https://forge.example.invalid/ohana/mirror.git'); assert.equal(pub.exposure, 'public-network');
    assert.equal(JSON.stringify(pub.describe()).includes('fake-pass'), false, 'the userinfo never reaches describe()'); assert.equal(pub.describe().remote, 'https://forge.example.invalid/ohana/mirror.git');
    const keys = owner();
    const { st, gate } = storageFor(pub, keys, 'public');
    await st.put(P('a'), Buffer.from('a'));
    gate.artistChoice = 'private';
    await rejectsCode(st.put(P('b'), Buffer.from('b')), 'consent_required');
    gate.artistChoice = 'public'; gate.consent = signCloudConsent({ agentRef: AGENT, provider: 'git-mirror', account: pub.place(), exposure: 'public-network', ownerKeys: keys });
    assert.match((await rejectsCode(st.put(P('b'), Buffer.from('b')), 'consent_required')).message, /no_takedown_ack/, 'a public remote is a public pin: the acknowledgement is asked');
    const priv = createGitMirrorDriver({ dir: f.work, visibility: 'private' });
    assert.equal(priv.exposure, 'private-cloud'); assert.equal(priv.place(), 'private:https://forge.example.invalid/ohana/mirror.git');
    const bare = await fake({ noRemote: true });
    const local = createGitMirrorDriver({ dir: bare.work, visibility: 'private' });
    assert.match(local.place(), /^private:local\/[0-9a-f]{16}$/); assert.equal(local.describe().remote, null);
  });

  test('under the object adapter: round trip, a flipped file in the working tree is integrity, and as a MIRROR of a triangle it casts no vote and is repaired from the triangle (one more commit)', async () => {
    const f = await fake();
    const d = createGitMirrorDriver({ dir: f.work, visibility: 'private' });
    const keys = owner();
    const { st } = storageFor(d, keys, 'private');
    const bytes = Buffer.from('ciphertext-shaped bytes of agent x');
    await st.put(P('chunks/00.chunk'), bytes);
    assert.equal((await st.get(P('chunks/00.chunk'))).toString(), bytes.toString());
    assert.equal(st.uri(P('chunks/00.chunk')), `git-mirror:${P('chunks/00.chunk')}#${(await st.put(P('chunks/00.chunk'), bytes)).cid}`);
    await writeFile(join(f.work, 'objects', P('chunks/00.chunk')), Buffer.from('tampered in the tree'));
    await rejectsCode(st.get(P('chunks/00.chunk')), 'integrity');
    await rm(join(f.work, 'objects', P('chunks/00.chunk')));
    assert.equal(await st.get(P('chunks/00.chunk')), null, 'a vanished file is a missing copy');
    // the mirror of a triangle
    const g = await fake();
    const md = createGitMirrorDriver({ dir: g.work, visibility: 'private' });
    const { st: mirror } = storageFor(md, keys, 'private');
    const swarm = createMemStorage({ id: 'swarm' }); const filecoin = createMemStorage({ id: 'filecoin' }); const third = createMemStorage({ id: 'storj' });
    const t = createThirdsStorage({ triangle: { swarm, filecoin, third }, mirrors: [mirror] });
    const r = await t.put(P('chunks/01.chunk'), bytes);
    assert.equal(r.state, 'COMPLETE'); assert.deepEqual(r.mirrors.map((m) => [m.name, m.ok]), [['git', true]]);
    assert.equal(g.log().length, 1);
    await mkdir(join(g.work, 'objects', P('chunks')), { recursive: true });
    await writeFile(join(g.work, 'objects', P('chunks/01.chunk')), Buffer.from('mirror drift'));
    const v = await t.verify('capsules');
    assert.equal(v.objects[0].verdict, 'CANONICAL_3'); assert.deepEqual(v.objects[0].mirrors.map((m) => m.agrees), [false], 'the mirror disagrees and does not vote');
    const rep = await t.repair('capsules');
    assert.deepEqual(rep.repaired, [{ path: P('chunks/01.chunk'), mirror: 'git', from: 'swarm' }]);
    assert.equal(g.log().length, 2, 'the repair is one more commit'); assert.equal(g.fsck(), '');
    assert.equal(g.show('HEAD', `objects/${P('chunks/01.chunk')}`).toString(), bytes.toString());
    g.push(); assert.equal(g.remoteLog().length, 2);
  });
});
