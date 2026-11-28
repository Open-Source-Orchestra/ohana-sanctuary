#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// DEV-ONLY: regenerate the two frames-gift-v2 patches from ONE source of truth (proposals/frames-gift-v2.piece.js).
//   frames-gift-v2.patch            base = frames main v0.1.12 (dded010, deployed 28 Nov 2026 — it already carries the PAʻA SITE-2 hotfix) — the one to use
//   frames-gift-v2.on-hotfix.patch  base = the hotfix-gift-sink branch tip f9d4694 (v0.1.11 + SITE-2) — for a tree that has not moved to v0.1.12 yet
// Both bases are verbatim fixtures (test/fixtures/frames/); both patches must produce a byte-identical piece — checked here and in
// test/frames-proposal.test.mjs. This tool never touches /shared/frames. Needs GNU diff and patch.
import { readFileSync, writeFileSync, mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const PKG = join(here, '..');
const piece = join(PKG, 'proposals/frames-gift-v2.piece.js');
const sha = (f) => createHash('sha256').update(readFileSync(f)).digest('hex');

const BASES = [
  { out: 'proposals/frames-gift-v2.patch', base: 'test/fixtures/frames/gift.v0.1.12.js', title: 'frames main v0.1.12 (dded010; it already carries the SITE-2 hotfix)', how: 'patch -p1 < frames-gift-v2.patch' },
  { out: 'proposals/frames-gift-v2.on-hotfix.patch', base: 'test/fixtures/frames/gift.v1-hotfix.js', title: 'the hotfix-gift-sink branch (f9d4694: v0.1.11 + PAʻA SITE-2)', how: 'patch -p1 < frames-gift-v2.on-hotfix.patch   (frames main from v0.1.12 on already carries the hotfix: use frames-gift-v2.patch there)' },
];

for (const b of BASES) {
  const base = join(PKG, b.base);
  const d = spawnSync('diff', ['-u', '--label', 'a/src/pieces/gift.js', '--label', 'b/src/pieces/gift.js', base, piece], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
  if (d.status !== 1) { console.error('diff failed or found no difference for ' + b.out + ': ' + d.stderr); process.exit(1); }
  const header = [
// REUSE-IgnoreStart
    '# SPDX-License-Identifier: AGPL-3.0-or-later',
// REUSE-IgnoreEnd
    '# This patch modifies src/pieces/gift.js of Open-Source-Orchestra/frames (AGPL-3.0-or-later + §7(b) credit); it keeps that license.',
    '# PROPOSAL ONLY — written by the ʻohana (gift-rail builder; hardened 28 Nov 2026 after PAʻA GIFT-1). NOT applied to /shared/frames, never deployed.',
    '# What it does: the ʻohana\'s own card (src/pieces/gift.js, which hard-wires one wallet, one chain, one token, one facilitator) becomes the registry-driven rail: it reads',
    '# gift.wallets (the OWNER-signed artist.json) + gift.registry + gift.rail from the dataset — each one only if it names THIS page\'s own',
    '# origin (a parent\'s keys, inherited through `extends`, name another origin and are refused) — loads rail.js at the first tap, mounts it with',
    '# origin = location.origin, and renders NO card when any of them is absent or foreign (the 🌊 stays a plain link).',
    '# See packages/gift-rail/docs/FRAMES-GIFT-V2-PROPOSAL.md.',
    `# Base: ${b.title} — applies to src/pieces/gift.js sha256 ${sha(base)}`,
    `# Apply, from the frames repo root: ${b.how}`,
    '#   (check first: patch -p1 --dry-run < <this file>)',
    '#',
  ].join('\n');
  writeFileSync(join(PKG, b.out), header + '\n' + d.stdout);
  // verify: applies cleanly and yields the piece, byte for byte
  const tmp = mkdtempSync(join(tmpdir(), 'ogr-mkpatch-'));
  try {
    mkdirSync(join(tmp, 'src/pieces'), { recursive: true });
    writeFileSync(join(tmp, 'src/pieces/gift.js'), readFileSync(base));
    const dry = spawnSync('patch', ['-p1', '--dry-run', '-s', '-i', join(PKG, b.out)], { cwd: tmp, encoding: 'utf8' });
    const real = spawnSync('patch', ['-p1', '-s', '-i', join(PKG, b.out)], { cwd: tmp, encoding: 'utf8' });
    if (dry.status !== 0 || real.status !== 0) { console.error('patch does not apply: ' + dry.stderr + real.stderr); process.exit(1); }
    if (!readFileSync(join(tmp, 'src/pieces/gift.js')).equals(readFileSync(piece))) { console.error(b.out + ': applying it does not give the piece'); process.exit(1); }
  } finally { rmSync(tmp, { recursive: true, force: true }); }
  console.log('wrote', b.out, '— applies cleanly to', b.base, 'and yields the piece');
}
