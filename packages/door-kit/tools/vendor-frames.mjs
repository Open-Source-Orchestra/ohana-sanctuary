#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// DEV TOOL (maintainers only; the CLI never runs this): copy a built Open Source Orchestra Frames release into
// packages/door-kit/vendor/frames/ byte-for-byte, record sha256s in VENDORED.json, and regenerate src/kit/frames-data.mjs
// (the frames schema + base datasets embedded for the pure, browser-safe kit — AND the PINNED sha256 of every vendored file: `ohana doctor` compares a
// project's vendor/frames/ against these constants, never against the project's own VENDORED.json, which an attacker can rewrite: finding DOOR-2).
//
//   node tools/vendor-frames.mjs [--from /shared/frames/dist] [--repo /shared/frames] [--js <built frames.js>] [--note "<why>"]
//
//   --js    a built frames.js to vendor INSTEAD of <from>/frames.js (the hotfix build lives in the repository root of its branch, not in dist/ yet)
//   --note  one sentence recorded in VENDORED.json (what this copy is: e.g. "v0.1.11 as deployed + the SITE-2 gift-sink hotfix")
// The source commit is `git rev-parse HEAD` of --repo (a worktree of the hotfix branch records the HOTFIX commit); its branch is recorded too.
// Earlier releases the kit has vendored stay in FRAMES_RELEASES (known-good, hash-verified when recorded): a project that still carries one is "older, refresh it"
// (exit 1), not "tampered" (exit 3). Reads only. Never writes to the frames repo. The frames licence terms travel with the copy: NOTICE, LICENSE and LICENSES/ are
// copied unmodified (AGPL-3.0-or-later with the §7(b) credit; datasets CC BY-SA 4.0). A release that has lib/ (the wallet picker's lazy files, v0.1.12+) has it copied and pinned too.
import { readFileSync, writeFileSync, mkdirSync, readdirSync, rmSync, existsSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const PKG = resolve(HERE, '..');
const args = process.argv.slice(2);
const arg = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
const FROM = resolve(arg('--from', '/shared/frames/dist'));
const REPO = resolve(arg('--repo', dirname(FROM)));
const JS = arg('--js', null) ? resolve(arg('--js', null)) : null;
const NOTE = arg('--note', null);
const OUT = join(PKG, 'vendor', 'frames');

const sha = (b) => createHash('sha256').update(b).digest('hex');
const FILES = ['frames.js', 'NOTICE', 'LICENSE', 'frames/minimal.json', 'frames/universe.json', 'schema/frame-0.1.json'];
const lic = existsSync(join(FROM, 'LICENSES')) ? readdirSync(join(FROM, 'LICENSES')).sort().map((f) => 'LICENSES/' + f) : [];
// v0.1.12 and later: the wallet picker's lazy files live in lib/ — a vendored door serves them from its OWN origin (no third-party fetch; the page policy's script-src 'self' covers them)
const lib = existsSync(join(FROM, 'lib')) ? readdirSync(join(FROM, 'lib')).sort().filter((f) => statSync(join(FROM, 'lib', f)).isFile()).map((f) => 'lib/' + f) : [];
// F-14 (LEFTY audit, 28 Nov): lib/owh.js is the frames' own (GPL-3.0-or-later); anything else in lib/ — today `base-account-*.min.js`, Apache-2.0, © Coinbase — is somebody else's work. This kit's licence map
// (tools/reuse-check.mjs KNOWN/FORBIDDEN, REUSE.toml, LICENSES/, the root NOTICE) does not know it yet, so a bump that would carry it is REFUSED until those four places are updated (docs/SPEC-NOTES.md X-L5).
const foreign = lib.filter((f) => !/^lib\/owh\.js$/.test(f));
if (foreign.length && !args.includes('--accept-third-party-lib')) { console.error('refused: this frames release carries third-party files the kit has not recorded a licence for: ' + foreign.join(', ') + '\nrecord each licence first (LICENSES/<id>.txt, KNOWN in tools/reuse-check.mjs, a REUSE.toml annotation, a bullet in the root NOTICE), then run again with --accept-third-party-lib'); process.exit(1); }
const all = [...FILES, ...lic, ...lib];
for (const f of all) if (!existsSync(join(FROM, f))) { console.error('missing in ' + FROM + ': ' + f); process.exit(1); }
if (JS && !existsSync(JS)) { console.error('--js: no such file: ' + JS); process.exit(1); }

// the release that is vendored NOW (if any): it must be intact before it is remembered as a known-good release
let previous = [];
try {
  const cur = JSON.parse(readFileSync(join(OUT, 'VENDORED.json'), 'utf8'));
  const files = { ...cur.files };
  for (const [f, h] of Object.entries(cur.files)) if (sha(readFileSync(join(OUT, f))) !== h) throw new Error('vendor/frames/' + f + ' does not match its own manifest');
  files['VENDORED.json'] = sha(readFileSync(join(OUT, 'VENDORED.json')));
  previous.push({ version: cur.version, source_commit: cur.source_commit ?? null, files });
} catch (e) { if (existsSync(join(OUT, 'VENDORED.json'))) { console.error('refusing to forget a vendored release that is not intact: ' + e.message); process.exit(1); } }
let known = [];
try { known = (await import(pathToFileURL(join(PKG, 'src', 'kit', 'frames-data.mjs')).href)).FRAMES_RELEASES || []; } catch (e) { known = []; }

rmSync(OUT, { recursive: true, force: true });
const sums = {};
for (const f of all) {
  const b = readFileSync(f === 'frames.js' && JS ? JS : join(FROM, f));
  mkdirSync(dirname(join(OUT, f)), { recursive: true });
  writeFileSync(join(OUT, f), b);
  sums[f] = sha(b);
}
const js = readFileSync(join(OUT, 'frames.js'), 'utf8');
const version = (/Open Source Orchestra Frames v([0-9.]+)/.exec(js) || [])[1];
if (!version) { console.error('cannot read the frames version from the banner'); process.exit(1); }
let commit = null; let branch = null;
try { commit = execFileSync('git', ['-C', REPO, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(); } catch (e) { /* not a git checkout */ }
try { branch = execFileSync('git', ['-C', REPO, 'branch', '--show-current'], { encoding: 'utf8' }).trim() || null; } catch (e) { /* detached or not a git checkout */ }
const meta = {
  name: 'Open Source Orchestra Frames',
  version,
  source: 'https://github.com/Open-Source-Orchestra/frames',
  source_commit: commit,
  ...(branch ? { source_branch: branch } : {}),
  built_from: JS ? 'frames.js: the built file at the repository root of that commit (' + basename(JS) + '); everything else: dist/ of the same commit' : 'dist/ of that commit',
  ...(NOTE ? { note_release: NOTE } : {}),
  license: 'AGPL-3.0-or-later with the section 7(b) credit (NOTICE); datasets and words CC-BY-SA-4.0; see LICENSE, LICENSES/',
  credit: 'Built on Open Source Orchestra Frames by Open Source Orchestra: Shaka Lei Kaumaka & the AI ʻohana (https://opensourceorchestra.org)',
  note: 'Byte-for-byte copy made by tools/vendor-frames.mjs. frames.js must stay unmodified: the credit mark inside it is the section 7(b) credit. `ohana doctor` verifies these checksums.',
  files: sums,
};
writeFileSync(join(OUT, 'VENDORED.json'), JSON.stringify(meta, null, 2) + '\n');
// the PINNED hashes (finding DOOR-2): every file of this release, VENDORED.json itself included; the newest release first, earlier known-good ones after it
const pinned = { version, source_commit: commit, files: { ...sums, 'VENDORED.json': sha(readFileSync(join(OUT, 'VENDORED.json'))) } };
const releases = [pinned, ...[...previous, ...known].filter((r, i, a) => r.files['frames.js'] !== pinned.files['frames.js'] && a.findIndex((x) => x.files['frames.js'] === r.files['frames.js']) === i)].slice(0, 6);

const schema = JSON.parse(readFileSync(join(OUT, 'schema/frame-0.1.json'), 'utf8'));
const parents = { minimal: JSON.parse(readFileSync(join(OUT, 'frames/minimal.json'), 'utf8')), universe: JSON.parse(readFileSync(join(OUT, 'frames/universe.json'), 'utf8')) };
// REUSE-IgnoreStart  (the tag below is written INTO src/kit/frames-data.mjs; it is not this file's own licence)
const mod = `// SPDX-License-Identifier: CC-BY-SA-4.0
// Copyright (C) 2026 Shaka Lei Kaumaka / Open Source Orchestra and the AI ʻohana (the frames datasets) — generated by tools/vendor-frames.mjs
// GENERATED by tools/vendor-frames.mjs from Open Source Orchestra Frames v${version} — do not edit by hand.
// The frames dataset schema (osoframes/0.1) and the two base datasets, embedded so the pure kit validates and merges with no I/O.
// Data under CC BY-SA 4.0 (see vendor/frames/NOTICE). PURE: no node:, no fs.
export const FRAMES_VERSION = ${JSON.stringify(version)};
export const FRAMES_SCHEMA = ${JSON.stringify(schema)};
export const FRAMES_PARENTS = ${JSON.stringify(parents)};
// PINNED sha256 of every file of every release this kit has vendored (newest first; [0] is the copy in vendor/frames/). The doctor compares a project's
// vendor/frames/ with THESE, never with the project's own VENDORED.json (an attacker who can change frames.js can rewrite its manifest too — DOOR-2).
export const FRAMES_RELEASES = ${JSON.stringify(releases, null, 1)};
`;
// REUSE-IgnoreEnd
writeFileSync(join(PKG, 'src', 'kit', 'frames-data.mjs'), mod);
console.log('vendored Open Source Orchestra Frames v' + version + (commit ? ' @ ' + commit.slice(0, 7) : '') + ' → vendor/frames/ (' + all.length + ' files) + src/kit/frames-data.mjs');
void statSync;
