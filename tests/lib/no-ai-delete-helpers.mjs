// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// Helpers of the L5 law test (laws/no-ai-delete): throw-away MUTANTS of the Reserve (a copy of its src/ with one line broken, or a copy of the whole repository with that line broken),
// a tree signature that does not follow links, and the black-box "owner's life" checker that is run against the real command line AND against the mutant.
// Not a test file. Nothing here touches the repository: every mutant lives in a temp folder.
import { cpSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, readlinkSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, relative } from 'node:path';
import { pathToFileURL } from 'node:url';
import { REPO, OHANA_BIN, tmp, listFiles } from './env.mjs';
import { run } from './proc.mjs';

/** A signature of a tree that never follows a link: `rel type size sha256-of-content-or-link-target` per entry (sorted). Missing → null. */
export function treeSig(dir) {
  if (!existsSync(dir) && !lstatOrNull(dir)) return null;
  const rows = [];
  const walk = (d, rel) => {
    for (const name of readdirSync(d).sort()) {
      const abs = join(d, name); const p = rel ? rel + '/' + name : name;
      const st = lstatSync(abs);
      if (st.isSymbolicLink()) rows.push(`${p} L ${readlinkSync(abs)}`);
      else if (st.isDirectory()) { rows.push(`${p} D`); walk(abs, p); }
      else rows.push(`${p} F ${st.size} ${createHash('sha256').update(readFileSync(abs)).digest('hex').slice(0, 16)}`);
    }
  };
  walk(dir, '');
  return rows.join('\n');
}
function lstatOrNull(p) { try { return lstatSync(p); } catch { return null; } }
/** The same, as a Map rel → row (so two trees can be compared entry by entry). Missing → an empty Map. */
export function treeRows(dir) {
  const sig = treeSig(dir);
  return new Map(sig ? sig.split('\n').filter(Boolean).map((r) => { const i = r.indexOf(' '); return [r.slice(0, i), r.slice(i + 1)]; }) : []);
}
/**
 * What a rest may legitimately change in a sandbox is ONE thing: the growth ledger (core/growth.jsonl) gains the events the rest derives. Everything else that was there before must still be
 * there, byte for byte. → the entries (relative paths) that were LOST or CHANGED, the ledger excepted.
 */
export function lostEntries(beforeRows, afterRows) {
  const out = [];
  for (const [rel, row] of beforeRows) {
    if (/(?:^|\/)core\/growth\.jsonl$/.test(rel)) { if (!afterRows.has(rel)) out.push(rel); continue; }   // the ledger may grow, never vanish
    if (afterRows.get(rel) !== row) out.push(rel);
  }
  return out;
}
/** How many entries (files, dirs, links) a tree holds; 0 when it is missing. */
export const entryCount = (dir) => { const s = treeSig(dir); return s ? s.split('\n').filter(Boolean).length : 0; };

const copyTree = (from, to, filter) => cpSync(from, to, { recursive: true, dereference: false, filter });

/** Apply `patches` ([[relFile, from, to], …]) to files under `root`; each target must occur EXACTLY once (a refactor that renames the line fails loudly instead of silently passing). */
export function applyPatches(root, patches) {
  for (const [file, from, to] of patches) {
    const p = join(root, file);
    const src = readFileSync(p, 'utf8');
    const n = src.split(from).length - 1;
    if (n !== 1) throw new Error(`mutation target must occur exactly once in ${file} (found ${n}): ${from.slice(0, 80)}`);
    writeFileSync(p, src.replace(from, () => to));
  }
}

/** A copy of packages/reserve/src (plus a link to the real capsule-core) with `patches` applied → the imported module (the mutant Reserve). */
export async function reserveMutant(t, patches) {
  const root = tmp(t, 'ohana-l5-mutant-');
  mkdirSync(join(root, 'packages', 'reserve'), { recursive: true });
  copyTree(join(REPO, 'packages', 'reserve', 'src'), join(root, 'packages', 'reserve', 'src'));
  symlinkSync(join(REPO, 'packages', 'capsule-core'), join(root, 'packages', 'capsule-core'));
  applyPatches(join(root, 'packages', 'reserve', 'src'), patches);
  return import(pathToFileURL(join(root, 'packages', 'reserve', 'src', 'index.mjs')).href);
}

/** A copy of everything the command line needs (packages, templates, spec) with `patches` applied (paths relative to the copy). → { root, ohanaBin } */
export function repoMutant(t, patches) {
  const root = tmp(t, 'ohana-l5-repo-');
  for (const d of ['packages', 'templates', 'spec']) copyTree(join(REPO, d), join(root, d), (src) => !/(?:^|\/)(?:node_modules|__pycache__|\.pytest_cache|\.ruff_cache|\.git)(?:\/|$)/.test(relative(REPO, src)));
  for (const f of ['package.json', 'LICENSE', 'NOTICE']) if (existsSync(join(REPO, f))) cpSync(join(REPO, f), join(root, f));
  applyPatches(root, patches);
  return { root, ohanaBin: join(root, 'packages', 'door-kit', 'bin', 'ohana.mjs') };
}

/** The approval gate removed in one line: a rest that nobody approved now reclaims. (The target exists once in every version of packages/reserve/src/reserve.mjs.) */
export const GATE_REMOVED = [['packages/reserve/src/reserve.mjs',
  "if (approveReclaim === undefined || approveReclaim === null || approveReclaim === false) return null;",
  "if (approveReclaim === undefined || approveReclaim === null || approveReclaim === false) return { approved_by: 'owner', scope: 'sandbox', slug };"]];

/**
 * THE BLACK-BOX CHECK of the law, through the real command line on a door whose agent is registered and awake (`sanctuary init` done).
 * → a list of problems (empty = the law holds). The same function is handed the mutant's command line and must come back non-empty.
 *   A  `rest --approve-reclaim bogus` is refused (non-zero), the agent stays awake, nothing is deleted
 *   B  `rest` with no approval leaves the sandbox on disk (and says nothing about reclaiming)
 *   C  `wake`, then `rest --approve-reclaim synthetic-sandbox`: the control — with the owner's approval, and only then, the sandbox goes, and ONLY the sandbox
 *   D  nothing outside sanctuary/ changed in the project; inside sanctuary/ only sandboxes/aria lost files (plus transient staging/lock files)
 */
export async function lifecycleProblems({ ohanaBin = OHANA_BIN, door }) {
  const problems = [];
  const ohana = (args) => run(process.execPath, [ohanaBin, ...args, '-C', door], { timeoutMs: 120000 });
  const sandbox = join(door, 'sanctuary', 'sandboxes', 'aria');
  const outside = () => Object.fromEntries(listFiles(door, (d) => d === 'sanctuary').map((f) => [f, createHash('sha256').update(readFileSync(join(door, f))).digest('hex')]));
  const before = { files: listFiles(door), outside: outside(), sandbox: treeSig(sandbox) };
  if (!before.sandbox) return ['the door has no live sandbox to protect (the check could not start)'];

  const a = await ohana(['sanctuary', 'rest', '--agent', 'aria', '--approve-reclaim', 'bogus']);
  if (a.code === 0) problems.push('A: `rest --approve-reclaim bogus` was accepted (exit 0)');
  if (treeSig(sandbox) !== before.sandbox) problems.push('A: a refused approval changed or deleted the sandbox');
  if (!/^aria\tactive\t/m.test((await ohana(['sanctuary', 'status'])).out)) problems.push('A: the agent is no longer awake after a refused approval');

  const b = await ohana(['sanctuary', 'rest', '--agent', 'aria']);
  if (b.code !== 0) problems.push('B: a plain rest failed: ' + (b.err + b.out).slice(0, 120));
  if (/reclaimed/.test(b.out)) problems.push('B: a rest nobody approved says it reclaimed bytes');
  if (!existsSync(sandbox)) problems.push('B: a rest with NO owner approval deleted the sandbox — an AI decided deletion');
  if (b.code === 0 && !/^aria\tresting\t/m.test((await ohana(['sanctuary', 'status'])).out)) problems.push('B: the agent is not resting after a plain rest');

  const w = await ohana(['sanctuary', 'wake', '--agent', 'aria', '--hydrate', 'full']);
  if (w.code !== 0) problems.push('C: wake failed: ' + (w.err + w.out).slice(0, 120));
  const c = await ohana(['sanctuary', 'rest', '--agent', 'aria', '--approve-reclaim', 'synthetic-sandbox']);
  if (c.code !== 0 || !/reclaimed \d+ bytes/.test(c.out)) problems.push('C: with the owner\'s approval the rest did not reclaim (the control): ' + (c.err + c.out).slice(0, 120));
  if (existsSync(sandbox)) problems.push('C: the approved sandbox is still there (the control)');

  const after = listFiles(door);
  const removed = before.files.filter((f) => !after.includes(f));
  const stray = removed.filter((f) => !f.startsWith('sanctuary/sandboxes/aria/') && !/^sanctuary\/(?:reserve\/(?:staging|locks)|tmp)\//.test(f));
  if (stray.length) problems.push('D: files outside the sandbox were deleted: ' + stray.slice(0, 4).join(', '));
  // the one file outside sanctuary/ that a rest may rewrite is the door's PUBLIC VIEW of the Reserve (what the door says about its agents); nothing else of the project may change
  const nowOutside = outside();
  const changed = Object.keys({ ...before.outside, ...nowOutside }).filter((f) => before.outside[f] !== nowOutside[f] && !/(?:^|\/)\.well-known\/ohana-reserve\.json$/.test(f));
  if (changed.length) problems.push('D: files outside sanctuary/ changed or vanished: ' + changed.slice(0, 4).join(', '));
  return problems;
}
