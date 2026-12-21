// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// Git mirror driver for the object storage adapter (src/adapters/storage-object.mjs): a MIRROR of memory in thirds v0.2 (zero votes, spec/thirds-0.2.md §1) that writes
// every object into the working tree of a git repository on this machine and COMMITS it — a public remote (GitHub) for the public shelf, a private remote for ciphertext
// — and leaves `git push` to the owner's own tool. Shaka's words of 21 Dec 2026 (15:50 BKK): "feed into open GitHub for public storage and private GitHub for private?"
//
// Facts this rests on (read 21 Dec 2026):
//   GitHub limits  https://docs.github.com/en/repositories/working-with-files/managing-large-files/about-large-files-on-github — "If you attempt to add or update a file that
//                  is larger than 50 MiB, you will receive a warning from Git. The changes will still successfully push"; "GitHub blocks files larger than 100 MiB" (Git LFS
//                  beyond); "We recommend repositories remain small, ideally less than 1 GB, and less than 5 GB is strongly recommended"; "Git is not designed to serve as a
//                  backup tool." → this driver refuses an object over 50 MiB (`too_large`) and a repository that would grow past `maxRepoBytes` (default 1 GiB, GitHub's
//                  "ideally" line) BEFORE writing (`repo_too_large`); describe() reports the size against the 1 GB / 5 GB guidance, and the registry calls it a MIRROR, never a side.
//   Git objects    https://git-scm.com/book/en/v2/Git-Internals-Git-Objects — a loose object is zlib-deflated "<type> <size>\0<content>" stored at .git/objects/<2 hex>/<38 hex>,
//                  named by the SHA-1 of that text; a tree's entries are "<mode> <name>\0<20-byte sha>" (modes 100644 for a file, 40000 for a tree) sorted by name with a
//                  directory name compared as if followed by "/"; a commit is "tree <sha>\n[parent <sha>\n]author <name> <email> <epoch> <tz>\ncommitter …\n\n<message>\n".
//                  The branch ref is .git/refs/heads/<branch> (or a line of .git/packed-refs); HEAD is "ref: refs/heads/<branch>".
//   `.git` names    git refuses a tree entry named `.git` (fsck `hasDotgit`; GitHub's receive hooks make it fatal), and the NTFS short name `git~1` is the same name on Windows
//                  → such a key is refused `bad_path` before anything is written (PAʻA review TRI-10, 21 Dec 2026).
//
// What this driver does with that — and what it does NOT do:
//   * ZERO network and NO child process (law-lint forbids both in the library): the git objects are written by this file with node:zlib and node:crypto, the branch ref is
//     moved, and the owner's tool runs `git reset -q` (so the index matches the new HEAD) and `git push`. The commits are real: the tests run `git fsck --strict`, `git log`,
//     `git cat-file` and `git push` into a local bare repository against what this driver wrote;
//   * the repository is MADE FOR THIS mirror: every commit's tree is the whole `objects/` directory re-read from the working tree (so the driver never has to read a parent
//     tree out of a packfile), plus nothing else — keep your own files out of it, or they are not committed. Re-read, not re-hashed: a BLOB CACHE keyed by
//     (path, size, mtime) remembers every blob id this process computed, so a put hashes and deflates the NEW object only (PAʻA TRI-9: before, every put re-hashed every
//     object — O(repository) per put, 640 ms per 64 KiB chunk after 100 MiB); the cache is per process and warms on the first commit;
//   * putObject(key, bytes) writes `objects/<key>` (atomically: a temp file under `<dir>/.sanctuary-tmp/`, OUTSIDE `objects/`, then rename — a crash leaves no stray under
//     `objects/`, and the lister skips dot-names and `*.tmp-*` anyway) and commits "sanctuary mirror: <key> (<n> bytes, sha256 <12 hex>) — by the ʻohana"; the same bytes again
//     is the same ref with `existed: true` and no new commit; other bytes OVERWRITE the file and commit (a mirror is rewritten by repair() from the triangle; the history keeps
//     the earlier bytes — git has no delete here). Refused BEFORE anything is written: a key with a `.git`-like or `.tmp-` segment (`bad_path`), an object over 50 MiB
//     (`too_large`), a repository that would pass `maxRepoBytes` (`repo_too_large`);
//   * getObject(ref) reads `objects/<ref>` (null when absent); headObject gives size + sha256; listObjects walks `objects/`;
//   * exposure follows the remote's VISIBILITY the owner states: `public` → `public-network` (anyone reads a public repository and forks keep it: the gate needs artist_choice
//     public + no_takedown_ack), `private` → `private-cloud` (ciphertext only — the adapter's rule anyway);
//   * place() names the remote (`origin`'s url with any user:token@ stripped) or, without a remote, a fingerprint of the directory — never a token, never a path;
//   * describe() reports head, objects, size_bytes (the bytes under `objects/` — what one push carries; the .git store holds about as much again, ciphertext does not
//     compress), max_repo_bytes and `guidance` (under 1 GB · over 1 GB · over 5 GB — GitHub's words) and never a path (a fingerprint).
import { createHash } from 'node:crypto';
import { deflateSync } from 'node:zlib';
import { mkdir, open, readFile, readdir, rename, stat, writeFile } from 'node:fs/promises';
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { basename, join, isAbsolute, resolve } from 'node:path';
import { ReserveError } from '../../util.mjs';
import { splitStoragePath } from '../path.mjs';

export const GIT_MIRROR_MAX_BYTES = 50 * 1024 * 1024; // GitHub warns over 50 MiB and blocks over 100 MiB (read 21 Dec 2026): the mirror stops at the warning
export const GITHUB_REPO_SOFT_BYTES = 1024 ** 3;        // "ideally less than 1 GB" — the default ceiling of a mirror repository (maxRepoBytes)
export const GITHUB_REPO_HARD_BYTES = 5 * 1024 ** 3;    // "less than 5 GB is strongly recommended" — maxRepoBytes is never raised above it
export const VISIBILITIES = Object.freeze(['public', 'private']);
const OBJECTS_DIR = 'objects';
const TMP_DIR = '.sanctuary-tmp';
/** a key segment git or GitHub would refuse, or one of our own temp names: `.git`, `.gitattributes`, `.gitmodules`, `.gitignore`, the NTFS short name `git~1`, `*.tmp-*` */
const BAD_SEGMENT = /^\.git|^git~\d+$|\.tmp-/i;
const sha1 = (b) => createHash('sha1').update(b).digest();
const sha256Hex = (b) => createHash('sha256').update(b).digest('hex');

/** the git object id and the zlib bytes of one loose object: "<type> <size>\0<content>" */
export function gitObject(type, content) {
  const raw = Buffer.concat([Buffer.from(`${type} ${content.length}\0`, 'utf8'), content]);
  return { id: sha1(raw), zlib: deflateSync(raw) };
}
/** git's tree-entry order: a directory sorts as if its name ended with "/" */
export const treeEntryKey = (e) => (e.mode === '40000' ? e.name + '/' : e.name);
/** a tree object from entries [{ mode: '100644' | '40000', name, id (20 bytes) }] */
export function gitTree(entries) {
  const sorted = [...entries].sort((a, b) => (treeEntryKey(a) < treeEntryKey(b) ? -1 : treeEntryKey(a) > treeEntryKey(b) ? 1 : 0));
  return gitObject('tree', Buffer.concat(sorted.map((e) => Buffer.concat([Buffer.from(`${e.mode} ${e.name}\0`, 'utf8'), e.id]))));
}
/** a commit object; `when` = { epoch (s), tz: '+0000' } */
export function gitCommit({ treeId, parentId, author, message, when }) {
  const who = `${author.name} <${author.email}> ${when.epoch} ${when.tz}`;
  const lines = [`tree ${treeId.toString('hex')}`, ...(parentId ? [`parent ${parentId.toString('hex')}`] : []), `author ${who}`, `committer ${who}`, '', message, ''];
  return gitObject('commit', Buffer.from(lines.join('\n'), 'utf8'));
}

/** the segments of a key this mirror accepts: a storage path (path.mjs) whose segments are none of BAD_SEGMENT → the segments, or ReserveError('bad_path') */
export function checkMirrorKey(key) {
  const segs = splitStoragePath(key);
  for (const s of segs) if (BAD_SEGMENT.test(s)) throw new ReserveError('bad_path', `git-mirror: the key segment "${s.slice(0, 32)}" is not allowed in a mirror (a .git-like name git refuses, or a temp-file name) — refused before anything is written`);
  return segs;
}

const HEX40 = /^[0-9a-f]{40}$/;
/** the repository's git directory: `.git` as a directory, or a `.git` file saying `gitdir: …` (a worktree) */
function gitDirOf(dir) {
  const g = join(dir, '.git');
  let st;
  try { st = statSync(g); } catch { throw new ReserveError('bad_adapter', 'git-mirror: the directory is not a git working tree (no .git)'); }
  if (st.isDirectory()) return g;
  const text = readFileSync(g, 'utf8').trim();
  const m = /^gitdir:\s*(.+)$/.exec(text);
  if (!m) throw new ReserveError('bad_adapter', 'git-mirror: .git is neither a directory nor a gitdir pointer');
  return isAbsolute(m[1]) ? m[1] : resolve(dir, m[1]);
}
/** the branch HEAD points at (refs/heads/<name>); a detached HEAD is refused — a mirror commits on a branch the owner pushes */
function branchOf(gitDir) {
  const head = readFileSync(join(gitDir, 'HEAD'), 'utf8').trim();
  const m = /^ref:\s*refs\/heads\/(.+)$/.exec(head);
  if (!m) throw new ReserveError('bad_adapter', 'git-mirror: HEAD is detached; check out the branch the mirror should commit on');
  return m[1];
}
/** the current commit of a branch: the loose ref file, else packed-refs, else null (an unborn branch) */
async function refOf(gitDir, branch) {
  try { const t = (await readFile(join(gitDir, 'refs', 'heads', branch), 'utf8')).trim(); if (HEX40.test(t)) return Buffer.from(t, 'hex'); } catch (e) { if (e?.code !== 'ENOENT') throw e; }
  try {
    for (const line of (await readFile(join(gitDir, 'packed-refs'), 'utf8')).split('\n')) { const m = /^([0-9a-f]{40}) refs\/heads\/(.+)$/.exec(line.trim()); if (m && m[2] === branch) return Buffer.from(m[1], 'hex'); }
  } catch (e) { if (e?.code !== 'ENOENT') throw e; }
  return null;
}
/** `origin`'s url from .git/config with any user:token@ stripped; null without a remote */
function remoteOf(gitDir) {
  let cfg; try { cfg = readFileSync(join(gitDir, 'config'), 'utf8'); } catch { return null; }
  const m = /\[remote "origin"\][^[]*?\n\s*url\s*=\s*(\S+)/.exec(cfg);
  if (!m) return null;
  return m[1].replace(/^([a-z][a-z0-9+.-]*:\/\/)[^@/]+@/i, '$1'); // never a token in a place or a describe
}
/** write one loose object (idempotent: an existing object is left alone); the temp name is git's own `tmp_obj_*` pattern, which `git fsck` knows to ignore */
async function writeObject(gitDir, obj) {
  const hex = obj.id.toString('hex');
  const dir = join(gitDir, 'objects', hex.slice(0, 2));
  const file = join(dir, hex.slice(2));
  if (existsSync(file)) return;
  await mkdir(dir, { recursive: true });
  const tmp = join(dir, `tmp_obj_${process.pid}-${Date.now().toString(36)}`);
  await writeFile(tmp, obj.zlib, { mode: 0o444 });
  await rename(tmp, file);
}
/** an atomic write of a working-tree file: the temp file lives under <dir>/.sanctuary-tmp/ — never under objects/ — then one rename (same filesystem) */
async function writeAtomic(tmpDir, file, bytes) {
  await mkdir(tmpDir, { recursive: true });
  await mkdir(resolve(file, '..'), { recursive: true });
  const tmp = join(tmpDir, `${basename(file)}.tmp-${process.pid}-${Date.now().toString(36)}`);
  const fh = await open(tmp, 'w', 0o644);
  try { await fh.writeFile(bytes); await fh.sync(); } finally { await fh.close(); }
  await rename(tmp, file);
}
/** is this directory entry one of ours to list? dot-names and `*.tmp-*` are not (a temp file, a leftover, an editor's file) */
const listable = (name) => !name.startsWith('.') && !/\.tmp-/.test(name);
/** every file under objects/ as [{ key, size, mtimeMs }] (sorted by key) — the stat is what the blob cache is keyed on, so one walk serves both */
async function walkObjects(root) {
  const out = [];
  const walk = async (d, rel) => {
    let entries; try { entries = await readdir(d, { withFileTypes: true }); } catch (e) { if (e?.code === 'ENOENT') return; throw e; }
    for (const e of entries) {
      if (!listable(e.name)) continue;
      const p = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) await walk(join(d, e.name), p);
      else if (e.isFile()) { const st = await stat(join(d, e.name)); out.push({ key: p, size: st.size, mtimeMs: st.mtimeMs }); }
    }
  };
  await walk(root, '');
  return out.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
}
/** the bytes under objects/ (sync; for describe() before the first walk only) */
function sizeOfSync(root) {
  let n = 0;
  const walk = (d) => { for (const e of readdirSync(d, { withFileTypes: true })) { if (!listable(e.name)) continue; const p = join(d, e.name); if (e.isDirectory()) walk(p); else if (e.isFile()) n += statSync(p).size; } };
  try { walk(root); } catch { /* no objects/ yet, or a vanished entry */ }
  return n;
}

/**
 * createGitMirrorDriver({ dir, visibility, author?, maxBytes?, maxRepoBytes?, now? })
 *   dir           the working tree of a git repository made for this mirror (absolute); the owner clones it from the remote they chose
 *   visibility    'public' | 'private' — the REMOTE's visibility, stated by the owner (it decides the exposure and so the consent the gate asks for)
 *   author        { name, email } for the commits (default: the kit's)
 *   maxBytes      one object's limit (default GIT_MIRROR_MAX_BYTES = 50 MiB, GitHub's warning line; never above it)
 *   maxRepoBytes  the repository's ceiling in bytes under objects/ (default GITHUB_REPO_SOFT_BYTES = 1 GiB, GitHub's "ideally"; never above 5 GiB): a put that would pass it is `repo_too_large` before anything is written
 *   now           () → ms (the commit time)
 */
export function createGitMirrorDriver({ dir, visibility, author = { name: 'Sanctuary Kit mirror', email: 'sanctuary-kit@localhost' }, maxBytes = GIT_MIRROR_MAX_BYTES, maxRepoBytes = GITHUB_REPO_SOFT_BYTES, now = () => Date.now() } = {}) {
  if (typeof dir !== 'string' || !isAbsolute(dir)) throw new ReserveError('bad_adapter', 'git-mirror: dir must be an absolute path to a git working tree');
  if (!VISIBILITIES.includes(visibility)) throw new ReserveError('bad_adapter', 'git-mirror: visibility must be "public" or "private" — the remote\'s, stated by the owner');
  if (!author || typeof author.name !== 'string' || typeof author.email !== 'string' || /[<>\n]/.test(author.name + author.email)) throw new ReserveError('bad_adapter', 'git-mirror: author is { name, email } without < > or newlines');
  if (!(Number.isSafeInteger(maxBytes) && maxBytes > 0 && maxBytes <= GIT_MIRROR_MAX_BYTES)) throw new ReserveError('bad_adapter', `git-mirror: maxBytes must be 1..${GIT_MIRROR_MAX_BYTES} (GitHub warns over 50 MiB and blocks over 100 MiB)`);
  if (!(Number.isSafeInteger(maxRepoBytes) && maxRepoBytes > 0 && maxRepoBytes <= GITHUB_REPO_HARD_BYTES)) throw new ReserveError('bad_adapter', `git-mirror: maxRepoBytes must be 1..${GITHUB_REPO_HARD_BYTES} (GitHub strongly recommends under 5 GB; the default is the 1 GB "ideally")`);
  const gitDir = gitDirOf(dir);
  const branch = branchOf(gitDir);
  const remote = remoteOf(gitDir);
  const fingerprint = sha256Hex(dir).slice(0, 16);
  const root = join(dir, OBJECTS_DIR);
  const tmpDir = join(dir, TMP_DIR);
  const exposure = visibility === 'public' ? 'public-network' : 'private-cloud';
  let lastHead = null;
  /** key → { size, mtimeMs, id } for every blob this process hashed; a file whose size and mtime match is not read again */
  const blobCache = new Map();
  /** bytes under objects/ as of the last walk (null until the first); kept current by the walk each commit does */
  let objectsBytes = null;
  const stats = { blobs_hashed: 0, blobs_cached: 0, commits: 0 };

  const guidance = (bytes) => (bytes > GITHUB_REPO_HARD_BYTES ? 'over 5 GB — GitHub strongly recommends under 5 GB' : bytes > GITHUB_REPO_SOFT_BYTES ? 'over 1 GB — GitHub recommends under 1 GB' : 'under 1 GB (GitHub: ideally less than 1 GB)');
  const fileOf = (key) => join(root, ...checkMirrorKey(key));
  const sized = async () => { if (objectsBytes === null) objectsBytes = (await walkObjects(root)).reduce((n, e) => n + e.size, 0); return objectsBytes; };

  /** the blob id of one working-tree file: from the cache when (size, mtime) match, else hashed, deflated and written as a loose object */
  async function blobOf(entry) {
    const c = blobCache.get(entry.key);
    if (c && c.size === entry.size && c.mtimeMs === entry.mtimeMs) { stats.blobs_cached++; return c.id; }
    const blob = gitObject('blob', await readFile(join(root, entry.key)));
    await writeObject(gitDir, blob);
    blobCache.set(entry.key, { size: entry.size, mtimeMs: entry.mtimeMs, id: blob.id });
    stats.blobs_hashed++;
    return blob.id;
  }

  /** commit the whole objects/ tree on the branch → the new commit id (hex) */
  async function commit(message) {
    const entries = await walkObjects(root);
    objectsBytes = entries.reduce((n, e) => n + e.size, 0);
    // blobs, then trees bottom-up: a map dir → entries
    const trees = new Map([['', []]]);
    for (const e of entries) {
      const id = await blobOf(e);
      const parts = e.key.split('/'); const name = parts.pop(); const d = parts.join('/');
      let acc = '';
      for (const seg of parts) { const parent = acc; acc = acc ? `${acc}/${seg}` : seg; if (!trees.has(acc)) { trees.set(acc, []); trees.get(parent).push({ mode: '40000', name: seg, dir: acc }); } }
      trees.get(d).push({ mode: '100644', name, id });
    }
    const build = async (d) => {
      const list = [];
      for (const e of trees.get(d)) list.push(e.mode === '40000' ? { mode: '40000', name: e.name, id: await build(e.dir) } : e);
      const t = gitTree(list);
      await writeObject(gitDir, t);
      return t.id;
    };
    const objectsTree = await build('');
    const rootTree = gitTree([{ mode: '40000', name: OBJECTS_DIR, id: objectsTree }]);
    await writeObject(gitDir, rootTree);
    const parentId = await refOf(gitDir, branch);
    const c = gitCommit({ treeId: rootTree.id, parentId, author, message, when: { epoch: Math.floor(now() / 1000), tz: '+0000' } });
    await writeObject(gitDir, c);
    await writeAtomic(tmpDir, join(gitDir, 'refs', 'heads', branch), Buffer.from(c.id.toString('hex') + '\n', 'utf8'));
    lastHead = c.id.toString('hex');
    stats.commits++;
    return lastHead;
  }

  const driver = {
    kind: 'git-mirror',
    exposure,
    describe: () => {
      const bytes = objectsBytes ?? sizeOfSync(root);
      return { driver: 'git-mirror', visibility, branch, remote: remote ?? null, repo: fingerprint, head: lastHead, size_bytes: bytes, max_repo_bytes: maxRepoBytes, guidance: guidance(bytes), max_object_bytes: maxBytes, push: 'the owner\'s tool (git reset -q && git push)' };
    },
    place: () => `${visibility}:${remote ?? `local/${fingerprint}`}`,
    limits: { maxBytes },
    isRef: (ref) => { try { checkMirrorKey(ref); return true; } catch { return false; } },
    async putObject(key, bytes) {
      const file = fileOf(key); // bad_path first: nothing is written for a key git would refuse
      if (bytes.length > maxBytes) throw new ReserveError('too_large', `git-mirror: an object of ${bytes.length} bytes is over this mirror's ${maxBytes}-byte limit (GitHub warns over 50 MiB and blocks over 100 MiB) — refused before anything is written`);
      let existing = null;
      try { existing = await readFile(file); } catch (e) { if (e?.code !== 'ENOENT') throw e; }
      if (existing && existing.equals(bytes)) return { ref: key, existed: true, commit: lastHead ?? (await refOf(gitDir, branch))?.toString('hex') ?? null };
      const after = (await sized()) - (existing ? existing.length : 0) + bytes.length;
      if (after > maxRepoBytes) throw new ReserveError('repo_too_large', `git-mirror: this put would bring the mirror to ${after} bytes under objects/, over its ${maxRepoBytes}-byte ceiling (GitHub: ideally under 1 GB, strongly under 5 GB) — refused before anything is written; raise maxRepoBytes up to 5 GiB, or start a second mirror`, { bytes: after, max_repo_bytes: maxRepoBytes });
      await writeAtomic(tmpDir, file, bytes);
      const st = await stat(file);
      const blob = gitObject('blob', bytes);
      await writeObject(gitDir, blob);
      blobCache.set(key, { size: st.size, mtimeMs: st.mtimeMs, id: blob.id }); // the new object is hashed once, here; the commit's walk finds it cached
      stats.blobs_hashed++;
      const sha = sha256Hex(bytes);
      const head = await commit(`sanctuary mirror: ${key} (${bytes.length} bytes, sha256 ${sha.slice(0, 12)}) — by the ʻohana`);
      return { ref: key, commit: head, ...(existing ? { overwrote: true } : {}) };
    },
    async getObject(ref) {
      try { return await readFile(fileOf(ref)); } catch (e) { if (e?.code === 'ENOENT') return null; if (e instanceof ReserveError) throw e; throw new ReserveError('get_failed', `git-mirror: the object could not be read (${e?.code ?? 'error'})`); }
    },
    async headObject(ref) {
      try { const b = await readFile(fileOf(ref)); return { bytes: b.length, sha256: sha256Hex(b) }; } catch (e) { if (e?.code === 'ENOENT') return null; if (e instanceof ReserveError) throw e; throw new ReserveError('get_failed', `git-mirror: the object could not be read (${e?.code ?? 'error'})`); }
    },
    async listObjects(prefix = '') {
      const entries = await walkObjects(root);
      objectsBytes = entries.reduce((n, e) => n + e.size, 0);
      return entries.filter((e) => !prefix || e.key.startsWith(prefix)).map((e) => ({ key: e.key, ref: e.key, bytes: e.size }));
    },
    /** the branch's current commit (hex) or null — for the owner's tool and the tests */
    head: () => refOf(gitDir, branch).then((b) => (b ? b.toString('hex') : null)),
    // test affordance (not part of the driver contract): how many blobs were hashed vs served from the cache, and how many commits were made
    _stats: stats,
  };
  return driver;
}
