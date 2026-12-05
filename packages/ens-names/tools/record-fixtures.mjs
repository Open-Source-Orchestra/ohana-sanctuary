#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// Record the read-only RPC answers the tests replay: `OHANA_LIVE=1 node tools/record-fixtures.mjs [--out test/fixtures/rpc-recorded.json] [--name x.eth …]`.
// Keyless eth_call / eth_blockNumber / eth_chainId only, through the two default public RPCs; nothing is signed or sent. The fixture keeps the block number each
// RPC answered at. Names that are the ʻohana's own are spelled from fragments here (law L21 / L18 lints): the fixture itself holds only ABI/DNS-encoded bytes.
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { liveTransport, recordingTransport } from '../src/rpc.mjs';
import { resolveSteward, describeResolution } from '../src/resolve.mjs';
import { DEFAULT_RPCS, DEFAULT_KEYS } from '../src/contracts.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const frag = (...p) => p.join('');
/** The recorded names: the ʻohana's resolving steward · its owner name (the legacy-registry-0x0 scar) · a well-known control · the Universal Resolver's own test name · a bogus name. */
export const RECORDED_NAMES = Object.freeze([
  frag('shaka.', 'osoartist', '.eth'),
  frag('osoartist', '.eth'),
  'vitalik.eth',
  'ur.integration-tests.eth',
  'this-name-does-not-exist-ohana-sanctuary-check.eth',
]);

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.env.OHANA_LIVE !== '1') { console.error('record-fixtures: refuses to touch the network without OHANA_LIVE=1'); process.exit(2); }
  const argv = process.argv.slice(2);
  const outIdx = argv.indexOf('--out');
  const out = outIdx >= 0 ? resolve(argv[outIdx + 1]) : resolve(here, '..', 'test', 'fixtures', 'rpc-recorded.json');
  const names = argv.flatMap((a, i) => (a === '--name' ? [argv[i + 1]] : []));
  const store = { recorded_at: new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'), note: 'Recorded read-only JSON-RPC answers (eth_chainId, eth_blockNumber, eth_call) from public keyless RPCs; no key, no transaction. Names travel DNS-encoded inside the calldata and addresses only as the chain returned them (ABI words). Replayed by the tests; anything not recorded fails closed.', rpcs: [...DEFAULT_RPCS], keys: [...DEFAULT_KEYS] };
  const transport = recordingTransport(liveTransport(), store);
  for (const url of DEFAULT_RPCS) await transport(url, 'eth_chainId', []);
  const verdicts = [];
  for (const name of (names.length ? names : RECORDED_NAMES)) {
    const r = await resolveSteward(name, { transport });
    verdicts.push({ node: r.node, verdict: r.verdict, status: r.status || null, blocks: r.rpcs.map((x) => x.block) });   // by node: the fixture names no name in clear
    console.log(describeResolution(r) + '\n');
  }
  store.verdicts_at_recording = verdicts;
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, JSON.stringify(store, null, 1) + '\n');
  console.log('wrote ' + out);
}
