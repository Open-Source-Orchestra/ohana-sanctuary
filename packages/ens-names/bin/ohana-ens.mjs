#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// ohana-ens — resolve a steward's name on two RPCs that must agree · plan the unsigned calldata the owner's wallet signs (always a dry run).
//   ohana-ens resolve <name> [--keys k1,k2] [--rpc URL --rpc URL] [--fixtures FILE] [--json] [--expect-addr 0x… --expect-text key=value…]
//   ohana-ens plan <agent>.<owner>.eth --resolver 0x… [--agent-addr 0x…] [--agent-owner 0x…] [--web https://…] [--text key=value]… [--v2 --subregistry 0x… --role-bitmap N --expiry UNIX] [--no-create] [--json]
//   ohana-ens plan <agent>.<owner>.eth --records-only --resolver 0x… [--agent-addr 0x… [--default-evm]] [--web URL] [--text key=value]…   (ENSv2, no token: ONE multicall on the owner's resolver)
// Exit codes: 0 ok · 1 the RPCs disagree or are unavailable (refused) · 2 usage · 3 refused by a law (a key-looking argument).
// Laws: no key is ever accepted (L2) — a flag that names a key, seed or passphrase is refused before anything runs; nothing is sent (L19); the network is touched only by
// `resolve` without --fixtures, read-only and keyless.
import { readFileSync } from 'node:fs';
import { resolveSteward, describeResolution } from '../src/resolve.mjs';
import { liveTransport, fixtureTransport } from '../src/rpc.mjs';
import { planSteward, planRecordsV2, dryRunText } from '../src/register.mjs';
import { DEFAULT_RPCS, DEFAULT_KEYS } from '../src/contracts.mjs';

const SECRETISH = /(?:^|-)(?:key|keys|passphrase|password|passwd|secret|token|mnemonic|seed|privkey|private-key|api-key|apikey|auth)(?:-|$)/i;
const KEYLIKE = /^(?:0x)?[0-9a-fA-F]{64}$|^(?:[a-z]+ ){11,23}[a-z]+$/;
const HELP = `ohana-ens — every steward has a name (ENS), read on two RPCs that must agree; the owner's wallet writes.
  ohana-ens resolve <name> [--keys k1,k2] [--rpc URL --rpc URL] [--fixtures FILE] [--json] [--expect-addr 0x… --expect-text key=value…]   (exit 1 unless both agree on those values)
  ohana-ens plan <agent>.<owner>.eth --resolver 0x… [--agent-addr 0x…] [--agent-owner 0x…] [--web URL] [--text key=value]… [--v2 --subregistry 0x… --role-bitmap N --expiry UNIX] [--no-create] [--json]
  ohana-ens plan <agent>.<owner>.eth --records-only --resolver 0x… [--agent-addr 0x… [--default-evm]] [--web URL] [--text key=value]… [--json]   (ENSv2, no token: one multicall)
  exit 0 ok · 1 refused (RPCs disagree / unavailable) · 2 usage · 3 a key-looking argument (never accepted)
  This tool signs nothing and sends nothing: \`plan\` is always a dry run; \`resolve\` is a keyless read. I am a machine, and I say so.`;

function hygiene(argv) {
  for (let i = 0; i < argv.length; i++) {
    const m = /^--?([A-Za-z][A-Za-z0-9-]*)(?:=(.*))?$/.exec(argv[i]);
    // `--keys` is the documented list of TEXT-RECORD names for `resolve` (e.g. agent-context,description), not a secret: it was refused here until 5 Dec 2026 (bug found
    // while writing the mainnet-day verify command). Its VALUE is still checked below like every other value.
    if (m && m[1] !== 'keys' && SECRETISH.test(m[1]) && !/-(?:file|fd|path)$/.test(m[1])) return '--' + m[1];
    const v = m ? m[2] : argv[i];
    if (v !== undefined && KEYLIKE.test(v)) return m ? '--' + m[1] : '(argument ' + (i + 1) + ')';
  }
  return null;
}
function parse(argv, bools, strings, multi) {
  const f = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('-')) { f._.push(a); continue; }
    const eq = a.indexOf('='); const name = (eq > 0 ? a.slice(0, eq) : a).replace(/^--?/, ''); const val = eq > 0 ? a.slice(eq + 1) : undefined;
    if (bools.includes(name)) { f[name] = true; continue; }
    if (strings.includes(name) || multi.includes(name)) { const v = val !== undefined ? val : argv[++i]; if (v === undefined) throw new Usage('--' + name + ' needs a value'); if (multi.includes(name)) (f[name] = f[name] || []).push(v); else f[name] = v; continue; }
    throw new Usage('unknown option ' + a);
  }
  return f;
}
class Usage extends Error {}

export async function main(argv, out = (s) => process.stdout.write(s + '\n'), err = (s) => process.stderr.write(s + '\n')) {
  try {
    const bad = hygiene(argv);
    if (bad) { err('ohana-ens: refused: ' + bad + ' looks like a key, seed or passphrase — never accepted on the command line (law L2). Nothing was read or sent.'); return 3; }
    const [cmd, ...rest] = argv;
    if (!cmd || cmd === '--help' || cmd === '-h' || cmd === 'help') { out(HELP); return cmd ? 0 : 2; }
    if (cmd === 'resolve') {
      const f = parse(rest, ['json', 'help'], ['keys', 'fixtures', 'expect-addr'], ['rpc', 'expect-text']);
      if (f.help) { out(HELP); return 0; }
      if (f._.length !== 1) throw new Usage('resolve takes exactly one name');
      const keys = f.keys ? f.keys.split(',').map((s) => s.trim()).filter(Boolean) : [...DEFAULT_KEYS];
      const rpcs = f.rpc && f.rpc.length ? f.rpc : [...DEFAULT_RPCS];
      const transport = f.fixtures ? fixtureTransport(JSON.parse(readFileSync(f.fixtures, 'utf8'))) : liveTransport();
      const r = await resolveSteward(f._[0], { transport, rpcs, keys });
      out(f.json ? JSON.stringify(r, null, 2) : describeResolution(r));
      if (r.verdict !== 'agree') return 1;
      // --expect-addr / --expect-text key=value: after a write, "agree" alone is not the proof (an empty name agrees too) — the values must be the ones written
      const miss = [];
      if (f['expect-addr'] && String(r.addr || '').toLowerCase() !== String(f['expect-addr']).toLowerCase()) miss.push('addr is ' + (r.addr || '(none)') + ', expected ' + f['expect-addr']);
      for (const t of f['expect-text'] || []) { const i = t.indexOf('='); if (i <= 0) throw new Usage('--expect-text takes key=value'); const k = t.slice(0, i); if (!keys.includes(k)) throw new Usage('--expect-text ' + k + ' needs the key in --keys'); if ((r.texts || {})[k] !== t.slice(i + 1)) miss.push('text ' + k + ' is ' + JSON.stringify((r.texts || {})[k] ?? null)); }
      if (miss.length) { err('ohana-ens: both RPCs agree, but NOT on the expected values: ' + miss.join(' · ')); return 1; }
      if (f['expect-addr'] || f['expect-text']) out('  expected values: all present on both RPCs');
      return 0;
    }
    if (cmd === 'plan') {
      const f = parse(rest, ['json', 'help', 'v2', 'no-create', 'records-only', 'default-evm'], ['resolver', 'agent-addr', 'agent-owner', 'web', 'subregistry', 'role-bitmap', 'expiry'], ['text']);
      if (f.help) { out(HELP); return 0; }
      if (f._.length !== 1) throw new Usage('plan takes exactly one name: <agent>.<owner>.eth');
      if (!f.resolver) throw new Usage('--resolver 0x… is required: the owner\'s resolver, read at write time (`ohana-ens resolve <owner>.eth` shows it) — the kit never hard-codes one');
      const records = {};
      for (const t of f.text || []) { const i = t.indexOf('='); if (i <= 0) throw new Usage('--text takes key=value'); records[t.slice(0, i)] = t.slice(i + 1); }
      if (f['records-only']) {   // ENSv2, no token: one multicall on the owner's own resolver (docs: Subnames as Resolver Records)
        const plan = planRecordsV2({ name: f._[0], resolver: f.resolver, agentAddress: f['agent-addr'], defaultEvm: !!f['default-evm'], web: f.web, records });
        out(f.json ? JSON.stringify(plan, (k, v) => (typeof v === 'bigint' ? v.toString() : v), 2) : dryRunText(plan));
        return 0;
      }
      const agentOwner = f['agent-owner'] || f['agent-addr'];
      if (!f['no-create'] && !agentOwner) throw new Usage('creating the name needs --agent-owner 0x… (or --agent-addr, used for both) — pass --no-create when the name already exists');
      const plan = planSteward({ name: f._[0], version: f.v2 ? 'v2' : 'v1', agentOwner, agentAddress: f['agent-addr'], resolver: f.resolver, web: f.web, records, create: !f['no-create'], subregistry: f.subregistry, roleBitmap: f['role-bitmap'] !== undefined ? BigInt(f['role-bitmap']) : undefined, expiry: f.expiry !== undefined ? BigInt(f.expiry) : undefined });
      out(f.json ? JSON.stringify(plan, (k, v) => (typeof v === 'bigint' ? v.toString() : v), 2) : dryRunText(plan));
      return 0;
    }
    throw new Usage('unknown command "' + String(cmd).slice(0, 30) + '" (try: resolve, plan, --help)');
  } catch (e) {
    if (e instanceof Usage) { err('ohana-ens: ' + e.message); return 2; }
    if (e instanceof RangeError || e instanceof TypeError) { err('ohana-ens: ' + String(e.message).split('\n')[0].slice(0, 300)); return 2; }
    err('ohana-ens: ' + String((e && e.message) || e).split('\n')[0].slice(0, 300));
    return 1;
  }
}

if (process.argv[1] && import.meta.url === new URL('file://' + process.argv[1]).href) process.exit(await main(process.argv.slice(2)));
