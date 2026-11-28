#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
//
// gift-manifests — registry × the OWNER'S verified wallet → x402-bless.json + the `rails` block (no door kit needed).
//   node tools/gift-manifests.mjs --manifest artist.json --origin https://your.site [--resource-url <url>] [--out <dir>] [--testnets]
// Refuses (exit 1) unless artist.json verifies for that origin: no verified owner, no output — and no default wallet exists (L21).
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { loadRegistry } from '../src/registry-node.mjs';
import { verifyOwnerManifest, resolveRecipients } from '../src/wallets.mjs';
import { buildX402Bless, buildRails, acceptsViolations } from '../src/manifest.mjs';
import { refuseSecrets } from './gift-sign.mjs';                 // LAW L2: the same refusal as the signing tool — this one reads a public manifest and never needs a secret either

const val = (argv, name) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : undefined; };

export function main(argv, { stdout = process.stdout, stderr = process.stderr } = {}) {
  const refusal = refuseSecrets(argv);
  if (refusal) { stderr.write('REFUSED (law): ' + refusal + '\n'); return 3; }
  const file = val(argv, '--manifest'), origin = val(argv, '--origin');
  if (!file || !origin) { stderr.write('usage: gift-manifests --manifest artist.json --origin https://your.site [--resource-url URL] [--out DIR] [--testnets]\n'); return 2; }
  let m;
  try { m = JSON.parse(readFileSync(resolve(file), 'utf8')); } catch (e) { stderr.write('cannot read the manifest: ' + e.message + '\n'); return 2; }
  const v = verifyOwnerManifest(m, { origin });
  if (!v.ok) { stderr.write('REFUSED: the owner\'s manifest does not verify for ' + origin + ' (' + v.reasons.join(', ') + '). Nothing was generated.\n'); return 1; }
  const reg = loadRegistry();
  const recipients = resolveRecipients(v);
  const includeTestnets = argv.includes('--testnets');
  const bless = buildX402Bless(reg, recipients, { resource: { url: val(argv, '--resource-url') || origin + '/x402-bless.json', description: 'A gift to ' + v.artist }, includeTestnets });
  const rails = buildRails(reg, recipients, { includeTestnets });
  const bad = acceptsViolations(bless.accepts, reg);
  if (bad.length) { stderr.write('internal check failed (accepts ⊄ registry): ' + bad.join('; ') + '\n'); return 1; }
  const out = val(argv, '--out');
  if (out) {
    mkdirSync(resolve(out), { recursive: true });
    writeFileSync(join(resolve(out), 'x402-bless.json'), JSON.stringify(bless, null, 2) + '\n');
    writeFileSync(join(resolve(out), 'rails.json'), JSON.stringify(rails, null, 2) + '\n');
    stderr.write(`wrote x402-bless.json (${bless.accepts.length} accepts[]) and rails.json to ${out}\n`);
  } else stdout.write(JSON.stringify({ 'x402-bless.json': bless, rails }, null, 2) + '\n');
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = main(process.argv.slice(2));
