#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
//
// registry-counts — the numbers are COMPUTED from registry/chains.json, never typed (L17).
//   node tools/registry-counts.mjs                 human table
//   node tools/registry-counts.mjs --json          machine-readable
//   node tools/registry-counts.mjs --status-row [--tap tap.txt]   the docs/STATUS.md row text (optionally with the test totals read from a REAL TAP run)
//   node tools/registry-counts.mjs --update-status <docs/STATUS.md> [--tap tap.txt]   rewrite ONLY the gift-rail row of that file
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { loadRegistry } from '../src/registry-node.mjs';
import { statusCounts, STATUSES } from '../src/registry.mjs';

export const ROW_PREFIX = '| gift-rail registry v2 + `rail.js`';

/** totals from a TAP stream produced by `node --test --test-reporter=tap` (the last `# tests/pass/fail` lines win) */
export function tapTotals(text) {
  const n = (k) => { const m = [...text.matchAll(new RegExp(`^# ${k} (\\d+)`, 'gm'))]; return m.length ? Number(m[m.length - 1][1]) : null; };
  return { tests: n('tests'), pass: n('pass'), fail: n('fail') };
}

export function statusRow(reg, { tap } = {}) {
  const c = statusCounts(reg);
  const by = (s, set) => set[s];
  const split = (s) => `${c.mainnet[s]} mainnet + ${c.testnet[s]} test`;
  // chains are NAMED where the list is short enough to read; the long one is in the registry (computed, never typed)
  const names = (s) => { const rows = reg.chains.filter((x) => x.status === s); return rows.length > 0 && rows.length <= 12 ? ': ' + rows.map((x) => x.name + (x.testnet ? ' [test]' : '')).join(', ') : ''; };
  const rows = [
    `**built, tested offline** — registry \`${reg.generated.slice(0, 10)}\`: ${c.total} chains (${c.mainnetTotal} mainnet · ${c.testnetTotal} test networks)`,
    ...STATUSES.slice().reverse().map((s) => `\`${s}\` ${by(s, c.all)} (${split(s)}${names(s)})`),
  ];
  const evidence = [
    '`packages/gift-rail/registry/EVIDENCE.md` (live read-only RPC run) · `test/fixtures/rpc-recorded.json` (offline replay)',
    tap && tap.tests !== null ? `tests ${tap.tests} · pass ${tap.pass} · fail ${tap.fail} (\`npm test -- gift-rail\`)` : '`npm test -- gift-rail`',
    '`node packages/gift-rail/tools/registry-counts.mjs` (counts are computed, not typed)',
  ];
  return `${ROW_PREFIX} | ${rows[0]}; ${rows.slice(1).join(' · ')} | ${evidence.join(' · ')} |`;
}

export function updateStatusFile(path, reg, opts) {
  const text = readFileSync(path, 'utf8');
  const lines = text.split('\n');
  const idx = lines.findIndex((l) => l.startsWith(ROW_PREFIX));
  if (idx < 0) throw new Error('the gift-rail row (starting with ' + ROW_PREFIX + ') was not found in ' + path);
  lines[idx] = statusRow(reg, opts);
  writeFileSync(path, lines.join('\n'));
}

function main(argv) {
  const reg = loadRegistry();
  const tapPath = argv.includes('--tap') ? argv[argv.indexOf('--tap') + 1] : null;
  const tap = tapPath ? tapTotals(readFileSync(resolve(tapPath), 'utf8')) : null;
  if (argv.includes('--update-status')) {
    const file = argv[argv.indexOf('--update-status') + 1];
    updateStatusFile(resolve(file), reg, { tap });
    process.stdout.write('updated the gift-rail row of ' + file + '\n');
    return 0;
  }
  if (argv.includes('--status-row')) { process.stdout.write(statusRow(reg, { tap }) + '\n'); return 0; }
  const c = statusCounts(reg);
  if (argv.includes('--json')) { process.stdout.write(JSON.stringify(c, null, 2) + '\n'); return 0; }
  process.stdout.write(`registry ${reg.generated} — ${c.total} chains (${c.mainnetTotal} mainnet, ${c.testnetTotal} test)\n`);
  for (const s of STATUSES.slice().reverse()) process.stdout.write(`  ${s.padEnd(16)} ${String(c.all[s]).padStart(3)}   (${c.mainnet[s]} mainnet, ${c.testnet[s]} test)\n`);
  process.stdout.write('  by family: ' + Object.entries(c.byFamily).map(([k, v]) => `${k} ${v}`).join(' · ') + '\n');
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = main(process.argv.slice(2));
