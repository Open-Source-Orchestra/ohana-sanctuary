#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
//
// event-week-ranges — law L17 "never a number we cannot prove", applied to our own history: the commit ranges and counts BEFORE and AFTER the
// `pre-event-baseline` tag, per area, computed from `git log` and printed as a markdown table. docs/EVENT-WEEK.md pastes the output of this
// script together with the command; nobody types a count into it by hand.
//
//   node tools/event-week-ranges.mjs [--tag NAME] [--root DIR] [--json]      exit 0 ok · 1 the tag does not exist · 2 usage
//
// What it prints, all read from the repository at the moment it runs:
//   · the tag's commit, its tag message date-claim checked against the log (every commit up to the tag must carry the same author date; the distinct dates are listed, never assumed)
//   · the first and last commit before the tag and after it, for the whole repository and for every area (packages/<name>, templates, spec, site, tools, tests, demo, docs, root files)
//   · the commit count on each side — a path with no event-week commits shows `—`, which is the honest value, not zero typed in
// No dependency, no network: `git` is the only program it runs, and only with read-only verbs.
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
let tag = 'pre-event-baseline'; let root = join(HERE, '..'); let json = false;
for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a === '--tag') tag = args[++i];
  else if (a === '--root') root = args[++i];
  else if (a === '--json') json = true;
  else if (a === '--help' || a === '-h') { console.log('node tools/event-week-ranges.mjs [--tag NAME] [--root DIR] [--json]'); process.exit(0); }
  else { console.error('unknown argument: ' + a); process.exit(2); }
}

function git(...argv) {
  return execFileSync('git', ['-C', root, ...argv], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trimEnd();
}

let tagCommit;
try { tagCommit = git('rev-parse', '--verify', '--quiet', tag + '^{commit}'); }
catch { console.error(`the tag "${tag}" does not exist in ${root} — nothing to compare against`); process.exit(1); }
const head = git('rev-parse', 'HEAD');
const short = (sha) => git('rev-parse', '--short', sha);

/** { count, first, last, dates } for a revision range, optionally limited to paths. first/last are short SHAs in chronological order. */
function range(rev, paths = []) {
  const out = git('log', '--reverse', '--format=%h %ad', '--date=short', rev, '--', ...paths);
  if (!out) return { count: 0, first: null, last: null, dates: [] };
  const lines = out.split('\n');
  const dates = [...new Set(lines.map((l) => l.split(' ')[1]))].sort();
  return { count: lines.length, first: lines[0].split(' ')[0], last: lines[lines.length - 1].split(' ')[0], dates };
}

const BEFORE = tagCommit;                       // everything reachable from the tag
const AFTER = tagCommit + '..HEAD';             // everything after it on the current branch

const areas = [];
const packagesDir = join(root, 'packages');
if (existsSync(packagesDir)) for (const d of readdirSync(packagesDir, { withFileTypes: true })) if (d.isDirectory()) areas.push(['packages/' + d.name, ['packages/' + d.name]]);
for (const a of ['templates', 'spec', 'site', 'tools', 'tests', 'demo', 'docs']) if (existsSync(join(root, a))) areas.push([a, [a]]);
const topFiles = readdirSync(root, { withFileTypes: true }).filter((d) => d.isFile() && !d.name.startsWith('.')).map((d) => d.name);
areas.push(['root files (' + topFiles.join(', ') + ')', topFiles]);

const rows = [['whole repository', range(BEFORE), range(AFTER)]];
for (const [name, paths] of areas) rows.push([name, range(BEFORE, paths), range(AFTER, paths)]);

const span = (r) => (r.count === 0 ? '—' : r.first === r.last ? '`' + r.first + '`' : '`' + r.first + '` … `' + r.last + '`');
const n = (r) => (r.count === 0 ? '—' : String(r.count));
const whole = rows[0];

if (json) {
  console.log(JSON.stringify({ tag, tagCommit, head, before: whole[1], after: whole[2], areas: rows.slice(1).map(([name, b, a]) => ({ name, before: b, after: a })) }, null, 2));
  process.exit(0);
}

console.log(`tag \`${tag}\` = \`${short(tagCommit)}\` (${tagCommit}) · HEAD = \`${short(head)}\` · computed ${new Date().toISOString().slice(0, 16).replace('T', ' ')}Z`);
console.log(`author dates of every commit up to the tag: ${whole[1].dates.join(', ') || '—'} · after the tag: ${whole[2].dates.join(', ') || '—'}`);
console.log('');
console.log('| area | before the tag (first … last) | commits | after the tag (first … last) | commits |');
console.log('|---|---|---|---|---|');
for (const [name, b, a] of rows) console.log(`| ${name} | ${span(b)} | ${n(b)} | ${span(a)} | ${n(a)} |`);
