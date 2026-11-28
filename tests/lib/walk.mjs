// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// Walk the repository the way a reviewer would: every file git knows (tracked) plus every file that is not ignored but not yet committed (so a law test sees the working
// tree of a builder who has not committed yet). Binary files are listed but never read as text. Used by the law tests that scan the whole repository.
import { execFileSync } from 'node:child_process';
import { readFileSync, statSync, existsSync } from 'node:fs';
import { join, extname } from 'node:path';
import { REPO } from './env.mjs';

const BINARY_EXT = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.ico', '.woff', '.woff2', '.ttf', '.otf', '.wav', '.mp3', '.ogg', '.mp4', '.webm', '.zip', '.gz', '.tgz', '.pdf', '.chunk', '.enc', '.sig', '.pyc', '.bin']);

/** Every non-ignored file of the repository, as repo-relative forward-slash paths (sorted). `root` is the repository (default: this one). */
export function repoFiles({ root = REPO } = {}) {
  const git = (...args) => execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 }).split('\0').filter(Boolean);
  let list;
  try { list = [...new Set([...git('ls-files', '-z'), ...git('ls-files', '-z', '--others', '--exclude-standard')])]; }
  catch (e) { throw new Error('the law tests need a git checkout of the repository (git ls-files failed): ' + String(e.message).split('\n')[0]); }
  return list.filter((f) => existsSync(join(root, f)) && !statSync(join(root, f)).isDirectory()).sort();
}

export const isBinaryPath = (rel) => BINARY_EXT.has(extname(rel).toLowerCase());

/** The text of a file, or null for a binary / unreadable / over-large one. */
export function readText(rel, { root = REPO, maxBytes = 4 * 1024 * 1024 } = {}) {
  if (isBinaryPath(rel)) return null;
  try {
    const abs = join(root, rel);
    if (statSync(abs).size > maxBytes) return null;
    const b = readFileSync(abs);
    if (b.includes(0)) return null;
    return b.toString('utf8');
  } catch (e) { return null; }
}

/** Files whose words people read: markdown, HTML, plain text and licence texts (not source code, not data). */
export const isProse = (rel) => /\.(?:md|markdown|html?|txt)$/i.test(rel) || /(?:^|\/)(?:NOTICE|LICENSE|README)[^/]*$/.test(rel);
/** Source code the kit ships or runs. */
export const isCode = (rel) => /\.(?:mjs|js|cjs|ts|py|sh)$/i.test(rel);

/** `[{ rel, text }]` for every readable text file matching `pred(rel)`. */
export function textFiles(pred = () => true, opts) {
  const out = [];
  for (const rel of repoFiles(opts)) { if (!pred(rel)) continue; const text = readText(rel, opts); if (text !== null) out.push({ rel, text }); }
  return out;
}

/** 1-based line number of a character offset. */
export const lineOf = (text, index) => text.slice(0, index).split('\n').length;
