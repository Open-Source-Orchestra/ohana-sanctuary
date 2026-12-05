// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// The ʻohana review's cheap wins (5 Dec 2026) on the gift ledger row: (1) a row names its network and says `mock: true` whenever the settlement was a stand-in — and the
// flag is BOUND to the mock transaction prefix, so neither a mock written as real nor a real one written as mock can be built; (2) a read-only ENS name on the row from
// `packages/ens-names` (two RPCs that must agree, replayed from the RECORDED fixture — offline), refused when the resolved address is not the configured artist payee.
// The x402 self-spend receipt already carries `mock` and `network` (src/ask402.mjs, asserted in test/ask402.test.mjs); the swap row did not — now it does. Mutation twins at the end.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { cp, mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as swap from '../src/swap/index.mjs';
import { ensForRow, ensRowProblems } from '../src/swap/ens-row.mjs';
import { MOCK_TX_PREFIX } from '../src/mock-facilitator.mjs';
import { toChecksumAddress } from '../src/address.mjs';
import { resolveSteward } from '../../ens-names/src/resolve.mjs';
import { fixtureTransport } from '../../ens-names/src/rpc.mjs';

const SRC = join(dirname(fileURLToPath(import.meta.url)), '..', 'src');
const frag = (...p) => p.join('');
const FIX = JSON.parse(readFileSync(new URL('../../ens-names/test/fixtures/rpc-recorded.json', import.meta.url), 'utf8'));
const T = () => fixtureTransport(FIX);
const STEWARD = frag('shaka.', 'osoartist', '.eth');                                                    // the one recorded name that resolves (laws L18/L21: spelled from fragments)
const STEWARD_ADDR = toChecksumAddress(frag('0x2596', '5899f4600b3a', 'a5362ee4f34be95e5e62c934'));
const A = (b) => toChecksumAddress('0x' + b.repeat(20));
const PAYEES = { artist: A('11'), steward: A('22'), even: A('33') };
const OUT = 13_884_552n;
const REAL_TX = '0x' + 'ab'.repeat(32);
const MOCK_TX = MOCK_TX_PREFIX + 'cd'.repeat(28);
const row = (over = {}) => swap.ledgerRow({ tx: REAL_TX, tokenIn: 'ETH', amountIn: 10n ** 16n, usdcOut: OUT, splits: swap.routerSplit(OUT), payees: PAYEES, block: 66_215_507n, ...over });

test('ledger · every row names its network (eip155:<chainId>) and carries `mock`; a real tx is mock:false by default', () => {
  const r = row();
  assert.equal(r.row.network, 'eip155:8453'); assert.equal(r.row.mock, false);
  assert.ok(r.canonical.includes('"mock":false') && r.canonical.includes('"network":"eip155:8453"'), 'both are inside what is hashed');
  const other = row({ chainId: 84532 });
  assert.equal(other.row.network, 'eip155:84532'); assert.notEqual(other.hash, r.hash, 'another network, another hash');
  assert.throws(() => row({ chainId: 0 }), /chainId/); assert.throws(() => row({ chainId: '8453' }), /chainId/);
});

test('ledger · the mock flag is BOUND to the mock tx prefix: a mock tx written as real is refused; a real tx written as mock is refused; mock + mock prefix builds a row that says so', () => {
  assert.throws(() => row({ tx: MOCK_TX }), /must say mock: true/);
  assert.throws(() => row({ tx: MOCK_TX, mock: false }), /must say mock: true/);
  assert.throws(() => row({ tx: REAL_TX, mock: true }), /does not carry the mock prefix/);
  assert.throws(() => row({ mock: 'yes' }), /true or false/);
  const m = row({ tx: MOCK_TX, mock: true });
  assert.equal(m.row.mock, true); assert.ok(m.canonical.includes('"mock":true')); assert.equal(m.row.tx, MOCK_TX);
  assert.ok(MOCK_TX.startsWith('0x6d6f636b'), 'the prefix is ASCII "mock"');
});

test('ens · the recorded resolution of the steward name (two RPCs agree) becomes the row\'s `ens` field when the address IS the configured pay-to; the row keeps name, address and both blocks', async () => {
  const res = await resolveSteward(STEWARD, { transport: T() });
  assert.equal(res.verdict, 'agree'); assert.equal(res.status, 'resolved');
  const e = ensForRow(res, STEWARD_ADDR);
  assert.equal(e.ok, true); assert.deepEqual(e.ens, { name: STEWARD, addr: STEWARD_ADDR, blocks: res.rpcs.map((r) => r.block) });
  assert.ok(e.ens.blocks.every((b) => Number.isInteger(b) && b > 0), 'the block numbers are the fixture\'s own');
  const lower = ensForRow(res, STEWARD_ADDR.toLowerCase());
  assert.equal(lower.ok, true, 'EIP-55 case is a checksum of the same bytes');
  const r = row({ payees: { ...PAYEES, artist: STEWARD_ADDR }, ens: e.ens });
  assert.deepEqual(r.row.ens, e.ens); assert.ok(r.canonical.includes('"ens":{'), 'the name is inside what is hashed');
  assert.notEqual(r.hash, row({ payees: { ...PAYEES, artist: STEWARD_ADDR } }).hash, 'a row with a name is another row');
});

test('ens · REFUSALS, never a blank: the name points elsewhere than the pay-to · the RPCs disagree · an RPC is unavailable · the name holds nothing · no pay-to configured; the ledger refuses an `ens` whose addr is not the artist payee', async () => {
  const res = await resolveSteward(STEWARD, { transport: T() });
  const other = ensForRow(res, A('44'));
  assert.equal(other.ok, false); assert.match(other.refused, /another address than the configured pay-to/);
  const dis = ensForRow({ ...res, verdict: 'disagree', differs: ['addr'] }, STEWARD_ADDR);
  assert.equal(dis.ok, false); assert.match(dis.refused, /did not agree \(disagree: addr\)/);
  const un = ensForRow({ ...res, verdict: 'unavailable', errors: ['timeout'] }, STEWARD_ADDR);
  assert.equal(un.ok, false); assert.match(un.refused, /did not agree \(unavailable\)/);
  const bogus = await resolveSteward('this-name-does-not-exist-ohana-sanctuary-check.eth', { transport: T() });
  assert.equal(bogus.verdict, 'agree'); assert.notEqual(bogus.status, 'resolved');
  const empty = ensForRow(bogus, STEWARD_ADDR);
  assert.equal(empty.ok, false); assert.match(empty.refused, /holds no address/);
  assert.match(ensForRow(res, null).refused, /L21/); assert.match(ensForRow(null, STEWARD_ADDR).refused, /no resolution/);
  assert.match(ensForRow({ ...res, rpcs: [{ url: 'x', block: null }, { url: 'y', block: 1 }] }, STEWARD_ADDR).refused, /block numbers/);
  // the ledger itself checks the field against the payees, whoever built it
  const good = { name: STEWARD, addr: STEWARD_ADDR, blocks: [1, 2] };
  assert.throws(() => row({ ens: good }), /not the artist payee/);                                       // PAYEES.artist is A('11'), not the steward address
  assert.throws(() => row({ payees: { ...PAYEES, artist: STEWARD_ADDR }, ens: { ...good, blocks: [1] } }), /two block numbers/);
  assert.throws(() => row({ payees: { ...PAYEES, artist: STEWARD_ADDR }, ens: { ...good, name: 'NOT a name' } }), /dotted name/);
  assert.deepEqual(ensRowProblems(good, { artist: STEWARD_ADDR }), []);
  assert.equal(ensRowProblems(null).length, 1);
});

test('MUTATION twins · (a) remove the prefix binding → a mock tx is written as real; (b) remove the pay-to comparison → a name that points elsewhere gets on the row — the same tests go red', async () => {
  const root = await mkdtemp(join(tmpdir(), 'gift-ledger-mutant-'));
  try {
    await cp(SRC, join(root, 'src'), { recursive: true });
    const patch = async (rel, from, to) => { const p = join(root, 'src', rel); const s = await readFile(p, 'utf8'); assert.equal(s.split(from).length - 1, 1, 'target once: ' + from.slice(0, 50)); await writeFile(p, s.replace(from, () => to)); };
    await patch('swap/ledger.mjs', 'if (tx.toLowerCase().startsWith(MOCK_TX_PREFIX) !== mock) throw', 'if (false) throw');
    await patch('swap/ens-row.mjs', "if (resolution.addr.toLowerCase() !== payTo.toLowerCase()) return", 'if (false) return');
    const mL = await import(pathToFileURL(join(root, 'src', 'swap', 'ledger.mjs')).href);
    const mE = await import(pathToFileURL(join(root, 'src', 'swap', 'ens-row.mjs')).href);
    const mutantRow = mL.ledgerRow({ tx: MOCK_TX, tokenIn: 'ETH', amountIn: 1n, usdcOut: OUT, splits: swap.routerSplit(OUT), payees: PAYEES, block: 1n });
    assert.equal(mutantRow.row.mock, false, 'the mutant writes a mock as real');
    assert.throws(() => row({ tx: MOCK_TX }), /must say mock: true/, 'pristine refuses');
    const res = await resolveSteward(STEWARD, { transport: T() });
    assert.equal(mE.ensForRow(res, A('44')).ok, true, 'the mutant puts a name that points elsewhere on the row');
    assert.equal(ensForRow(res, A('44')).ok, false, 'pristine refuses');
  } finally { await rm(root, { recursive: true, force: true }); }
});
