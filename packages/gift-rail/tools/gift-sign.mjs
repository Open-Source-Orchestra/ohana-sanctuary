#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
//
// gift-sign — the OWNER-SIGNS-OFFLINE helper behind `ohana gift sign` (fork-wallet/0.1).
//   statement  --artist <name> --origin <https://site> --evm <0x… EIP-55> [--signed-at <ISO-8601 with zone>]
//                prints the canonical five-line statement. YOU sign it with personal_sign (EIP-191) in your OWN wallet, offline.
//   assemble   (same flags) --signature 0x<65 bytes> [--wallet hedera=0.0.123 …] [--out artist.json]
//                builds artist.json and VERIFIES it before writing anything (fail closed).
//   verify     <artist.json> --origin <https://site>      exit 0 verified · 1 refused (reasons printed)
// LAW L1/L2: this kit never holds a key. There is no --key / --private-key / --mnemonic / --seed / --passphrase option, and
// anything that looks like a private key anywhere in the arguments is REFUSED (exit 3) without being echoed. Keys come from the
// owner's wallet; only the PUBLIC signature comes back here.
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { canonicalStatement, verifyOwnerManifest, PROTOCOL, SCHEME } from '../src/wallets.mjs';
import { isChecksumAddress, isPlausibleAccount } from '../src/address.mjs';

const FORBIDDEN_FLAGS = /^--(key|private-?key|priv-?key|secret(-?key)?|mnemonic|seed(-?phrase)?|passphrase|password|keystore|key-?file|wif|token|access-?token|auth(-?token)?|api-?key|credentials?)\b/i;
const LOOKS_LIKE_A_KEY = /^(0x)?[0-9a-fA-F]{64}$/;           // 32 bytes: a private key, not a 65-byte signature
const WORDS = /\b([a-z]{3,8})(\s+[a-z]{3,8}){11,23}\b/;       // 12–24 lowercase words: a seed phrase

export function refuseSecrets(argv) {
  for (const a of argv) {
    if (FORBIDDEN_FLAGS.test(a)) return `the option ${a.split('=')[0]} does not exist: this kit never holds a key (L1/L2)`;
    const v = a.includes('=') ? a.slice(a.indexOf('=') + 1) : a;
    if (LOOKS_LIKE_A_KEY.test(v)) return 'an argument looks like a private key — refused, and not echoed (L2)';
    if (WORDS.test(v)) return 'an argument looks like a seed phrase — refused, and not echoed (L2)';
  }
  return null;
}

const val = (argv, name) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : undefined; };
const all = (argv, name) => argv.flatMap((a, i) => (a === name ? [argv[i + 1]] : []));

export function main(argv, { stdout = process.stdout, stderr = process.stderr } = {}) {
  const refusal = refuseSecrets(argv);
  if (refusal) { stderr.write('REFUSED (law): ' + refusal + '\n'); return 3; }
  const [cmd, ...rest] = argv;
  try {
    if (cmd === 'statement' || cmd === 'assemble') {
      const artist = val(rest, '--artist'), origin = val(rest, '--origin'), evm = val(rest, '--evm');
      const signedAt = val(rest, '--signed-at') || new Date().toISOString().replace(/\.\d+Z$/, 'Z');
      if (!artist || !origin || !evm) { stderr.write('need --artist, --origin and --evm\n'); return 2; }
      const statement = canonicalStatement({ artist, origin, evm, signedAt });
      if (cmd === 'statement') {
        stdout.write(statement + '\n');
        stderr.write('\nSign EXACTLY this text with personal_sign (EIP-191) in your own wallet — offline, nothing is sent anywhere.\nThen run: gift-sign assemble <same flags> --signed-at ' + signedAt + ' --signature 0x…\n');
        return 0;
      }
      const signature = val(rest, '--signature');
      if (!signature) { stderr.write('need --signature (the 65-byte personal_sign result)\n'); return 2; }
      const wallets = { evm };
      for (const w of all(rest, '--wallet')) {
        const [k, ...v] = String(w).split('=');
        const value = v.join('=');
        if (k === 'evm' || !isPlausibleAccount(k, value)) { stderr.write(`--wallet ${k}=… is not a plausible ${k} account (format only; the 0.1 signature does not cover non-EVM wallets)\n`); return 2; }
        wallets[k] = value;
      }
      const manifest = { protocol: PROTOCOL, artist, slug: String(artist).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''), origin, wallets, statement, signature, scheme: SCHEME };
      const v = verifyOwnerManifest(manifest, { origin });
      if (!v.ok) { stderr.write('REFUSED: the signature does not verify for this statement and origin (' + v.reasons.join(', ') + '). Nothing was written.\n'); return 1; }
      const text = JSON.stringify(manifest, null, 2) + '\n';
      const out = val(rest, '--out');
      if (out) { writeFileSync(resolve(out), text); stderr.write(`verified ✓ — wrote ${out}\n`); } else stdout.write(text);
      return 0;
    }
    if (cmd === 'verify') {
      const file = rest.find((a) => !a.startsWith('--') && a !== val(rest, '--origin'));
      const origin = val(rest, '--origin');
      if (!file || !origin) { stderr.write('usage: gift-sign verify <artist.json> --origin <https://site>\n'); return 2; }
      let m;
      try { m = JSON.parse(readFileSync(resolve(file), 'utf8')); } catch (e) { stderr.write('cannot read the manifest: ' + e.message + '\n'); return 2; }
      const v = verifyOwnerManifest(m, { origin });
      if (!v.ok) { stderr.write('REFUSED: ' + v.reasons.join(', ') + '\n'); return 1; }
      stdout.write(`verified ✓  owner ${v.artist} · wallet ${v.evm} · bound to ${v.origin} · signed ${v.signedAt}\n`);
      return 0;
    }
  } catch (e) {
    stderr.write('error: ' + (e && e.message) + '\n');
    return 2;
  }
  stderr.write('usage: gift-sign statement|assemble|verify …  (see the header of tools/gift-sign.mjs)\n');
  return 2;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = main(process.argv.slice(2));
export { isChecksumAddress };
