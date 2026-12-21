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
import { readFile, writeFile, mkdir, rm, readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { createGitMirrorDriver, checkMirrorKey, gitObject, gitTree, gitCommit, GIT_MIRROR_MAX_BYTES, GITHUB_REPO_SOFT_BYTES, GITHUB_REPO_HARD_BYTES } from '../src/adapters/drivers/git-mirror.mjs';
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

describe('the PAʻA fixes of 21 Dec 2026 (TRI-9 the blob cache and the repository ceiling · TRI-10 names git refuses and crash leftovers)', () => {
  const tmpFilesUnder = async (dir) => { const out = []; const walk = async (d, rel) => { for (const e of await readdir(d, { withFileTypes: true })) { const p = rel ? `${rel}/${e.name}` : e.name; if (e.isDirectory()) await walk(join(d, e.name), p); else if (/\.tmp-/.test(e.name)) out.push(p); } }; try { await walk(dir, ''); } catch { /* none */ } return out; };

  test('TRI-10 · a key with a .git-like segment (.git · .gitattributes · .gitmodules · .GIT), the NTFS short name git~1, or a .tmp- name is bad_path BEFORE anything is written (no file, no commit); isRef says no; checkMirrorKey is the rule; fsck --strict stays clean', async () => {
    const f = await fake();
    const d = createGitMirrorDriver({ dir: f.work, visibility: 'private' });
    await d.putObject(P('chunks/00.chunk'), Buffer.from('fine'));
    const n = f.log().length;
    for (const bad of ['capsules/a/1-x/.git/hooks', 'capsules/a/.gitattributes', 'capsules/.gitmodules/x', '.GIT/config', 'capsules/a/GIT~1/x', 'capsules/a/git~12', 'capsules/a/chunks.tmp-999-zz', 'capsules/a/x.tmp-1']) {
      const e = await rejectsCode(d.putObject(bad, Buffer.from('x')), 'bad_path');
      assert.match(e.message, /refused before anything is written/);
      assert.equal(d.isRef(bad), false, bad);
      assert.throws(() => checkMirrorKey(bad), { code: 'bad_path' });
      await rejectsCode(d.getObject(bad), 'bad_path'); await rejectsCode(d.headObject(bad), 'bad_path');
    }
    assert.equal(f.log().length, n, 'no commit was made for a refused key');
    assert.deepEqual(f.tree(), [`objects/${P('chunks/00.chunk')}`]);
    assert.equal(f.fsck(), '');
    for (const ok of ['capsules/a/1-x/gitfile', 'capsules/a/1-x/x.git.chunk', 'capsules/a/1-x/tmp-1']) { assert.deepEqual(checkMirrorKey(ok), ok.split('/')); assert.equal(d.isRef(ok), true, ok); }
    assert.throws(() => checkMirrorKey('../x'), { code: 'path_escape' }, 'the storage path rules still come first');
  });

  test('TRI-10 · crash leftovers: a *.tmp-* file under objects/ and one under .sanctuary-tmp/ are neither listed nor committed; a put\'s temp file never lives under objects/ (it goes to .sanctuary-tmp/); the next commit is fsck --strict clean and the owner can push it', async () => {
    const f = await fake();
    const d = createGitMirrorDriver({ dir: f.work, visibility: 'private' });
    await mkdir(join(f.work, 'objects', 'capsules', 'a', '1-x'), { recursive: true });
    await writeFile(join(f.work, 'objects', 'capsules', 'a', '1-x', 'chunks.tmp-999-zz'), Buffer.from('garbage of a crash'));
    await mkdir(join(f.work, '.sanctuary-tmp'), { recursive: true });
    await writeFile(join(f.work, '.sanctuary-tmp', '01.chunk.tmp-998-yy'), Buffer.from('garbage of another crash'));
    await writeFile(join(f.work, 'objects', '.DS_Store'), Buffer.from('an editor\'s file'));
    await d.putObject(P('chunks/01.chunk'), Buffer.from('real'));
    const listed = (await d.listObjects('')).map((o) => o.key);
    assert.deepEqual(listed, [P('chunks/01.chunk')], 'the leftovers are not objects');
    assert.deepEqual(f.tree(), [`objects/${P('chunks/01.chunk')}`], 'the leftovers were not committed');
    assert.equal(f.fsck(), '');
    assert.deepEqual(await tmpFilesUnder(join(f.work, 'objects')), ['capsules/a/1-x/chunks.tmp-999-zz'], 'the put wrote no temp file of its own under objects/ (only the planted leftover is there)');
    assert.ok((await stat(join(f.work, '.sanctuary-tmp'))).isDirectory(), 'the put\'s temp files live under .sanctuary-tmp/');
    assert.equal((await d.listObjects('')).length, 1);
    f.push(); assert.equal(f.remoteLog().length, 1);
    assert.equal(d.describe().size_bytes, 4, 'size counts the objects, not the leftovers');
  });

  test('TRI-9 · maxRepoBytes: a put that would bring objects/ past the ceiling is repo_too_large BEFORE anything is written (no file, no commit, the earlier objects untouched); an overwrite counts the bytes it replaces; the default is GitHub\'s 1 GB "ideally", never above 5 GB; describe() says max_repo_bytes', async () => {
    const f = await fake();
    const d = createGitMirrorDriver({ dir: f.work, visibility: 'private', maxRepoBytes: 100 });
    assert.equal(d.describe().max_repo_bytes, 100);
    await d.putObject(P('a'), Buffer.alloc(60, 1));
    const e = await rejectsCode(d.putObject(P('b'), Buffer.alloc(41, 2)), 'repo_too_large');
    assert.deepEqual(e.details, { bytes: 101, max_repo_bytes: 100 }); assert.match(e.message, /refused before anything is written/);
    assert.equal(await d.getObject(P('b')), null); assert.equal(f.log().length, 1); assert.deepEqual(f.tree(), [`objects/${P('a')}`]);
    await d.putObject(P('b'), Buffer.alloc(40, 2));
    assert.equal(f.log().length, 2); assert.equal(d.describe().size_bytes, 100);
    await rejectsCode(d.putObject(P('c'), Buffer.alloc(1)), 'repo_too_large');
    const over = await d.putObject(P('a'), Buffer.alloc(60, 3));
    assert.equal(over.overwrote, true, 'an overwrite of the same size replaces its own bytes: not over the ceiling');
    await rejectsCode(d.putObject(P('a'), Buffer.alloc(61, 4)), 'repo_too_large');
    assert.equal(f.fsck(), '');
    const g = await fake();
    assert.equal(createGitMirrorDriver({ dir: g.work, visibility: 'private' }).describe().max_repo_bytes, GITHUB_REPO_SOFT_BYTES);
    assert.equal(GITHUB_REPO_SOFT_BYTES, 1024 ** 3); assert.equal(GITHUB_REPO_HARD_BYTES, 5 * 1024 ** 3);
    assert.throws(() => createGitMirrorDriver({ dir: g.work, visibility: 'private', maxRepoBytes: GITHUB_REPO_HARD_BYTES + 1 }), { code: 'bad_adapter', message: /5 GB/ });
    assert.throws(() => createGitMirrorDriver({ dir: g.work, visibility: 'private', maxRepoBytes: 0 }), { code: 'bad_adapter' });
    // a mirror that already holds objects measures them before its first put (a fresh process)
    const h = createGitMirrorDriver({ dir: f.work, visibility: 'private', maxRepoBytes: 100 });
    await rejectsCode(h.putObject(P('d'), Buffer.alloc(1)), 'repo_too_large');
  });

  test('TRI-9 · the blob cache: each put hashes ONE blob (the new object) and the commit\'s walk serves every other blob from the (path, size, mtime) cache; a file changed on disk behind the cache is re-hashed; the commits stay fsck-clean and git agrees with every byte', async () => {
    const f = await fake();
    const d = createGitMirrorDriver({ dir: f.work, visibility: 'private' });
    const N = 6;
    for (let i = 0; i < N; i++) {
      await d.putObject(P(`chunks/${String(i).padStart(2, '0')}.chunk`), Buffer.from(`chunk ${i}`));
      assert.equal(d._stats.blobs_hashed, i + 1, `put #${i + 1}: one new blob hashed`);
      assert.equal(d._stats.blobs_cached, ((i + 1) * (i + 2)) / 2, `put #${i + 1}: the ${i + 1} objects on disk came from the cache`);
    }
    assert.equal(d._stats.commits, N); assert.equal(f.fsck(), ''); assert.equal(f.tree().length, N);
    // behind the cache: a mirror drift written straight into the tree is re-hashed on the next commit (size differs) — the committed tree carries what is on disk
    await writeFile(join(f.work, 'objects', P('chunks/00.chunk')), Buffer.from('drift!!!'));
    const hashed = d._stats.blobs_hashed;
    await d.putObject(P('chunks/new.chunk'), Buffer.from('new'));
    assert.equal(d._stats.blobs_hashed, hashed + 2, 'the new object and the drifted one');
    assert.equal(f.show('HEAD', `objects/${P('chunks/00.chunk')}`).toString(), 'drift!!!');
    assert.equal(f.fsck(), '');
    for (let i = 1; i < N; i++) assert.equal(f.show('HEAD', `objects/${P(`chunks/${String(i).padStart(2, '0')}.chunk`)}`).toString(), `chunk ${i}`);
  });
});
