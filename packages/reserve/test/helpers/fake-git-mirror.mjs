// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// The "fake" for the git-mirror driver is a REAL local git: a bare repository (the owner's remote stands in) and a working clone of it (the mirror's working tree). The
// tests run the real `git` binary against what the driver wrote — `git fsck --strict` (every object well-formed and reachable), `git log` (the kit's message style, the parent
// chain), `git cat-file -p` (the tree holds objects/<key>), `git reset -q` + `git push origin HEAD` (the owner's tool) — so the driver's hand-written objects are judged by git
// itself, never by our own parser. Test helper only: child_process is forbidden in the library (law-lint) and used here on purpose.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const git = (cwd, args, input) => execFileSync('git', args, { cwd, encoding: 'utf8', input, env: { ...process.env, GIT_CONFIG_NOSYSTEM: '1', HOME: cwd }, stdio: ['pipe', 'pipe', 'pipe'] }).trim();

export async function startFakeGitMirror({ branch = 'main', remoteUrl = null, noRemote = false } = {}) {
  const base = mkdtempSync(join(tmpdir(), 'ohana-git-mirror-'));
  const bare = join(base, 'remote.git');
  const work = join(base, 'work');
  git(base, ['init', '-q', '--bare', '--initial-branch', branch, bare]);
  if (noRemote) git(base, ['init', '-q', '--initial-branch', branch, work]); else git(base, ['clone', '-q', bare, work]);
  git(work, ['checkout', '-q', '-b', branch]);
  git(work, ['config', 'user.email', 'test@example.invalid']); git(work, ['config', 'user.name', 'test']);
  if (remoteUrl) { const cfg = join(work, '.git', 'config'); writeFileSync(cfg, readFileSync(cfg, 'utf8').replace(/(\[remote "origin"\][^[]*?url = )\S+/, `$1${remoteUrl}`)); } // a userinfo-shaped url for the place() test, written into the config by hand — never contacted
  return {
    bare, work, branch,
    git: (args) => git(work, args),
    fsck: () => git(work, ['fsck', '--strict', '--no-dangling']),
    log: () => { let out; try { out = git(work, ['log', '--format=%H%x09%P%x09%s']); } catch { return []; } return out.split('\n').filter(Boolean).map((l) => { const [hash, parents, subject] = l.split('\t'); return { hash, parents: parents ? parents.split(' ') : [], subject }; }); }, // an unborn branch has no log
    tree: (rev = 'HEAD') => git(work, ['ls-tree', '-r', '--name-only', rev]).split('\n').filter(Boolean),
    show: (rev, path) => execFileSync('git', ['show', `${rev}:${path}`], { cwd: work, env: { ...process.env, GIT_CONFIG_NOSYSTEM: '1', HOME: work } }),
    /** the owner's tool stands in: the index refreshed, then the BARE repository fetches the branch from the working tree (the same bytes a push would carry; nothing is published) */
    push: () => { git(work, ['reset', '-q']); return git(bare, ['fetch', '-q', work, `refs/heads/${branch}:refs/heads/${branch}`]); },
    remoteLog: () => git(bare, ['log', `refs/heads/${branch}`, '--format=%H']).split('\n').filter(Boolean),
    close: () => rmSync(base, { recursive: true, force: true }),
  };
}
