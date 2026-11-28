// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// Helpers of the L3 / L4 law tests: build an arbitrary tree on disk (odd names, links, fifos), make owner keys with the real `capsule keygen`, and make a capsule of that tree with BOTH
// implementations through their real command lines (`capsule create` in Node, `ohcap create` in Python) so a law test can compare what each let in and what each reported blocked. Not a test file.
import { mkdirSync, writeFileSync, chmodSync, symlinkSync, existsSync, readdirSync, readFileSync, lstatSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { CAPSULE_BIN, OHCAP_BIN } from './env.mjs';
import { run } from './proc.mjs';

/** `capsule keygen <dir>` → { dir, ownerKeyFile, refKeyFile, recoveryPub, ownerPub } (the secret halves stay in files, mode 0600). */
export async function makeKeys(dir) {
  mkdirSync(dir, { recursive: true });
  const r = await run(process.execPath, [CAPSULE_BIN, 'keygen', dir, '--json']);
  if (r.code !== 0) throw new Error('capsule keygen failed: ' + r.err);
  const j = JSON.parse(r.out);
  return { dir, ownerKeyFile: join(dir, 'owner.key'), refKeyFile: join(dir, 'ref.key'), recoveryKeyFile: join(dir, 'recovery.key'), recoveryPub: j.recovery_pub, ownerPub: j.owner_pub };
}

/**
 * Lay entries out under `root`. An entry is { path, content? (string | Buffer), mode?, symlink? (target), fifo?: true, dir?: true }. Returns the list of paths that could not be made
 * (a fifo on a file system without mkfifo, say), so a test can say what it did not cover.
 */
export function buildTree(root, entries) {
  mkdirSync(root, { recursive: true });
  const skipped = [];
  for (const e of entries) {
    const abs = join(root, e.path);
    mkdirSync(dirname(abs), { recursive: true });
    if (e.dir) { mkdirSync(abs, { recursive: true }); continue; }
    if (e.symlink !== undefined) { try { symlinkSync(e.symlink, abs); } catch (err) { skipped.push(e.path + ' (symlink: ' + err.code + ')'); } continue; }
    if (e.fifo) { const r = spawnSync('mkfifo', [abs]); if (r.status !== 0) skipped.push(e.path + ' (mkfifo)'); continue; }
    writeFileSync(abs, e.content ?? 'x\n');
    if (e.mode !== undefined) chmodSync(abs, e.mode);
  }
  return skipped;
}

/** Common flags of both command lines. `extra` = more argv (e.g. ['--allow', '**']). */
const commonArgs = ({ src, out, keys, extra = [] }) => ['create', '--src', src, '--out', out, '--slug', 'aria', '--name', 'Aria', '--born', '2026-11-28', '--lineage', 'example-owner,aria', '--owner-key-file', keys.ownerKeyFile, '--ref-key-file', keys.refKeyFile, '--recipient', 'x25519:recovery-1:' + keys.recoveryPub, '--json', ...extra];

/** Make a capsule with Node (`capsule create`) or Python (`ohcap create`). → { code, json (parsed stdout or null), out, err } */
export async function createVia(impl, opts) {
  const r = impl === 'node' ? await run(process.execPath, [CAPSULE_BIN, ...commonArgs(opts)]) : await run('python3', ['-I', '-B', OHCAP_BIN, ...commonArgs(opts)]);
  let json = null; try { json = JSON.parse(r.out); } catch { /* a refusal prints text, not JSON */ }
  return { code: r.code, json, out: r.out, err: r.err };
}

/** Every file below `dir` as Buffers (a capsule directory: header, signature, manifest, chunks). */
export function readAll(dir) {
  const out = [];
  const walk = (d) => { for (const n of readdirSync(d)) { const p = join(d, n); const st = lstatSync(p); if (st.isDirectory()) walk(p); else if (st.isFile()) out.push({ path: p, bytes: readFileSync(p) }); } };
  if (existsSync(dir)) walk(dir);
  return out;
}
