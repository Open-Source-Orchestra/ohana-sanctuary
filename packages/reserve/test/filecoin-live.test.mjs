// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// tools/filecoin-live.mjs — the owner's live check — driven OFFLINE: its arguments and environment (OHANA_LIVE=1, the mainnet double lock, the 0600 key FILE, no key in argv,
// law L2 and L19), its read-only checks, the --prepare step and the one synthetic upload, all against the fake Synapse client (helpers/fake-synapse.mjs) handed in as the
// "SDK"; and its loader against a fake install folder. Nothing here reaches calibration or mainnet: the real SDK is never installed or imported by a test.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, readdirSync, symlinkSync, writeFileSync, chmodSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { main, parseArgs, readKeyFile, liveGates, loadSdk, LiveError, runwayText, parseUsdfc, DEPOSIT_CAP, MAINNET_PINS, checkPins, sdkContracts, LEDGER_SUFFIX } from '../../../tools/filecoin-live.mjs';
import { statSync } from 'node:fs';
import { startFakeSynapse } from './helpers/fake-synapse.mjs';
import { makeTmp, cleanupAfterAll } from './helpers/tmp.mjs';

cleanupAfterAll();
const KEY = '0x' + 'a1'.repeat(32); // obviously synthetic, generated here
const ADDRESS = '0x' + 'ab'.repeat(20);

async function keyFile(mode = 0o600, content = KEY + '\n') { const d = await makeTmp('fc-live-key-'); const p = join(d, 'wallet.key'); writeFileSync(p, content, { mode }); chmodSync(p, mode); return p; }
/** the mainnet chain as the SDK 3.2.0 names it (only the three pinned contracts matter here); the fake client carries it too, like `synapse.chain` */
const PINNED_MAINNET = { id: 314, contracts: { filecoinPay: { address: MAINNET_PINS.filecoinPay }, fwss: { address: MAINNET_PINS.fwss }, usdfc: { address: MAINNET_PINS.usdfc } } };
function fakeSdk(f, { chains = { calibration: { id: 314159 }, mainnet: { id: 314 } }, version = 'fake-3.2.0' } = {}) {
  const created = [];
  let loads = 0;
  const load = async () => {
    loads += 1;
    return {
      Synapse: { create: (opts) => { created.push(opts); f.client.client = { getBlockNumber: async () => 4242n }; return f.client; } },
      chains, TOKENS: { USDFC: 'USDFC' }, toAccount: (k) => { assert.equal(k, KEY, 'the key from the file reaches the account constructor'); return { address: ADDRESS }; }, version,
    };
  };
  return { load, created, loads: () => loads };
}
async function runAt(iso, argv, env, sdk) { const lines = []; const code = await main({ argv, env, load: sdk.load, out: (s) => lines.push(s), now: () => new Date(iso) }); return { code, text: lines.join('\n') }; }
async function run(argv, env, sdk) { const lines = []; const code = await main({ argv, env, load: sdk.load, out: (s) => lines.push(s), now: () => new Date('2026-12-05T16:30:00Z') }); return { code, text: lines.join('\n') }; }

describe('arguments and gates (laws L2, L16, L19) — refused before anything is read or loaded', () => {
  test('parseArgs: defaults, the flags, and what it refuses (a secret flag or a key-shaped argument is never echoed)', () => {
    assert.deepEqual(parseArgs([]), { network: 'calibration', checkOnly: false, prepare: false, iMeanMainnet: false, fixtures: null, help: false, pieces: null, copies: null, runwayDays: null, deposit: null, testPiece: false, topUp: false });
    for (const argv of [['--top-up'], ['--prepare', '--top-up'], ['--prepare', '--deposit', '5', '--test-piece'], ['--prepare', '--test-piece'], ['--check-only', '--test-piece']]) {
      let e = null; try { parseArgs(argv); } catch (x) { e = x; }
      assert.ok(e instanceof LiveError && e.exit === 2, `${argv.join(' ')} → usage (one signature per run)`);
    }
    const sized = parseArgs(['--prepare', '--deposit', '5.5', '--pieces', '726,86,28356', '--copies', '2', '--runway-days', '365']);
    assert.deepEqual([sized.deposit, sized.pieces, sized.copies, sized.runwayDays], [5_500_000_000_000_000_000n, [726, 86, 28356], 2, 365]);
    for (const [argv, exit] of [[['--prepare', '--deposit', '10.000000000000000001'], 3], [['--prepare', '--deposit', '11'], 3], [['--prepare', '--deposit', '0'], 3], [['--deposit', '5'], 2], [['--prepare', '--check-only', '--deposit', '5'], 2], [['--prepare', '--deposit', 'five'], 2], [['--copies', '9'], 2], [['--pieces', '1,x'], 2], [['--runway-days', '5000'], 2]]) {
      let e = null; try { parseArgs(argv); } catch (x) { e = x; }
      assert.ok(e instanceof LiveError && e.exit === exit, `${argv.join(' ')} → exit ${exit} (got ${e?.exit})`);
    }
    assert.equal(parseArgs(['--prepare', '--deposit', '10']).deposit, DEPOSIT_CAP, 'the cap itself is allowed');
    assert.equal(parseArgs(['--network', 'mainnet', '--i-mean-mainnet', '--check-only']).network, 'mainnet');
    const cases = [[['--key', KEY], 3], [[`--private-key=${KEY}`], 3], [['--mnemonic'], 3], [[KEY], 3], [['--network', KEY], 3], [['--fixtures', KEY.slice(2)], 3], [['--network', 'devnet'], 2], [['--bogus'], 2], [['--network'], 2], [['--fixtures', 'relative/dir'], 2]];
    for (const [argv, exit] of cases) {
      let e = null; try { parseArgs(argv); } catch (x) { e = x; }
      assert.ok(e instanceof LiveError, argv.join(' ')); assert.equal(e.exit, exit, argv.join(' '));
      assert.ok(!e.message.includes(KEY.slice(2)), 'the value is never echoed');
    }
  });
  test('main: no OHANA_LIVE → exit 3 and the SDK is never loaded; mainnet without BOTH locks → exit 3; --help → 0', async () => {
    const f = startFakeSynapse(); const sdk = fakeSdk(f); const kf = await keyFile();
    assert.equal((await run([], { OHANA_FILECOIN_KEY_FILE: kf }, sdk)).code, 3);
    assert.equal((await run([], { OHANA_LIVE: 'yes', OHANA_FILECOIN_KEY_FILE: kf }, sdk)).code, 3);
    assert.equal((await run(['--network', 'mainnet'], { OHANA_LIVE: '1', OHANA_MAINNET: '1', OHANA_FILECOIN_KEY_FILE: kf }, sdk)).code, 3, 'no --i-mean-mainnet');
    assert.equal((await run(['--network', 'mainnet', '--i-mean-mainnet'], { OHANA_LIVE: '1', OHANA_FILECOIN_KEY_FILE: kf }, sdk)).code, 3, 'no OHANA_MAINNET=1');
    assert.equal(sdk.loads(), 0); assert.equal(f.calls.length, 0);
    const h = await run(['--help'], {}, sdk); assert.equal(h.code, 0); assert.match(h.text, /^usage:/);
    assert.throws(() => liveGates({ network: 'mainnet', iMeanMainnet: true }, { OHANA_LIVE: '1', OHANA_MAINNET: 'true' }), (e) => e.exit === 3);
  });
  test('the key FILE: named in the environment, absolute, a regular file, 0600, one 0x + 64-hex key — every other case is exit 3 and the content is never shown', async () => {
    const f = startFakeSynapse(); const sdk = fakeSdk(f);
    const env = (p) => ({ OHANA_LIVE: '1', ...(p === undefined ? {} : { OHANA_FILECOIN_KEY_FILE: p }) });
    const loose = await keyFile(0o644);
    const bad = await keyFile(0o600, 'not-a-key-but-a-secret-looking-text\n');
    const d = await makeTmp('fc-live-link-'); const link = join(d, 'link.key'); symlinkSync(await keyFile(), link);
    for (const [why, e] of [['unset', env(undefined)], ['relative', env('wallet.key')], ['missing', env('/nonexistent/wallet.key')], ['mode 644', env(loose)], ['a link', env(link)], ['not a key', env(bad)], ['a folder', env(d)]]) {
      const r = await run([], e, sdk);
      assert.equal(r.code, 3, why);
      assert.ok(!r.text.includes('secret-looking') && !r.text.includes(KEY.slice(2)), `${why}: the content is never printed`);
    }
    assert.match((await run([], env(loose), sdk)).text, /mode 644/);
    assert.equal(sdk.loads(), 0, 'no case loaded the SDK');
    assert.equal(readKeyFile({ OHANA_FILECOIN_KEY_FILE: await keyFile(0o400) }), KEY, 'a read-only 0400 file is stricter than 0600 and is fine');
  });
});

describe('the run against the fake: checks first, then --prepare, then ONE synthetic object up and back', () => {
  test('--check-only on a ready account: prints the checks (FIL, USDFC, account, approval, costs), signs nothing, uploads nothing, never prints the key', async () => {
    const f = startFakeSynapse(); const sdk = fakeSdk(f);
    const r = await run(['--check-only'], { OHANA_LIVE: '1', OHANA_FILECOIN_KEY_FILE: await keyFile() }, sdk);
    assert.equal(r.code, 0, r.text);
    for (const re of [/calibration \(chain 314159\)/, /wallet 0x(ab){20} \(public/, /FIL for gas: /, /USDFC in the wallet: /, /Filecoin Pay account: funds .* runway \d+ days/, /approved as operator: yes/, /one 1024-byte upload: \{"ready":true/, /check only: nothing was signed or sent/]) assert.match(r.text, re);
    assert.ok(!r.text.includes(KEY.slice(2)), 'the key is never printed');
    assert.deepEqual(f.calls.map((c) => c.op), ['walletBalance', 'walletBalance', 'accountSummary', 'serviceApproval', 'getUploadCosts']);
    assert.equal(sdk.created[0].source, 'ohana-sanctuary'); assert.equal(sdk.created[0].chain.id, 314159); assert.equal(sdk.created[0].account.address, ADDRESS);
  });
  test('not ready: exit 4 without --prepare (nothing signed); with --prepare the one prepared transaction is signed, then one synthetic object goes up and comes back, and a fixture is written without the wallet address', async () => {
    const f = startFakeSynapse({ approved: false }); const sdk = fakeSdk(f); const kf = await keyFile();
    const r1 = await run([], { OHANA_LIVE: '1', OHANA_FILECOIN_KEY_FILE: kf }, sdk);
    assert.equal(r1.code, 4, r1.text); assert.match(r1.text, /not ready/);
    assert.equal(f.calls.filter((c) => ['execute', 'upload'].includes(c.op)).length, 0);
    const fixtures = await makeTmp('fc-live-fixtures-');
    const r2 = await run(['--prepare', '--fixtures', fixtures], { OHANA_LIVE: '1', OHANA_FILECOIN_KEY_FILE: kf }, sdk);
    assert.equal(r2.code, 0, r2.text);
    assert.match(r2.text, /signing the prepared transaction: \{"depositAmount":"\d+","includesApproval":true\}/);
    assert.match(r2.text, /note: by the SDK's design the storage service \(FWSS\) holds an UNLIMITED rate and lockup approval/); assert.ok(r2.text.indexOf('UNLIMITED') < r2.text.indexOf('signing the prepared'), 'said before the signature');
    assert.match(r2.text, /after the signature: Filecoin Pay funds /); assert.match(r2.text, /stopped: one signature per run/);
    assert.equal(f.calls.filter((c) => c.op === 'upload').length, 0, 'PAʻA F2: --prepare stops after its one transaction — no test piece');
    const r3 = await run(['--test-piece', '--fixtures', fixtures], { OHANA_LIVE: '1', OHANA_FILECOIN_KEY_FILE: kf }, sdk);
    assert.equal(r3.code, 0, r3.text); assert.equal(f.calls.filter((c) => c.op === 'execute').length, 1, 'the test-piece run signs no deposit');
    r2.text = r3.text;
    assert.match(r2.text, /stored: bafkzcib[a-z2-7]+ · cid bafkrei[a-z2-7]+ · 1024 B · provider copies 2/); assert.match(r2.text, /read back: identical/);
    const ops = f.calls.map((c) => c.op);
    assert.ok(ops.indexOf('execute') < ops.indexOf('upload') && ops.indexOf('upload') < ops.indexOf('download'), ops.join());
    const [name] = readdirSync(fixtures);
    assert.equal(name, 'filecoin-live-calibration-2026-12-05.json');
    const fx = JSON.parse(readFileSync(join(fixtures, name), 'utf8'));
    assert.equal(fx.network, 'calibration'); assert.equal(fx.chain_id, 314159); assert.equal(fx.block_after_commit, '4242'); assert.equal(fx.bytes, 1024); assert.match(fx.pieceCid, /^bafkzcib/);
    assert.equal(fx.copies.length, 2); assert.equal(typeof fx.copies[0].dataSetId, 'string');
    const raw = readFileSync(join(fixtures, name), 'utf8');
    assert.ok(!raw.includes(ADDRESS.slice(2)) && !raw.includes(KEY.slice(2)), 'no wallet address, no key in the fixture');
  });
  test('mainnet with BOTH locks runs on the mainnet chain (the adapter gets the same double lock); a wrong chain from the SDK is refused', async () => {
    const f = startFakeSynapse({ chainId: 314 }); f.client.chain = PINNED_MAINNET; const sdk = fakeSdk(f, { chains: { calibration: { id: 314159 }, mainnet: PINNED_MAINNET }, version: '3.2.0' });
    const fixtures = await makeTmp('fc-live-main-');
    const r = await run(['--network', 'mainnet', '--i-mean-mainnet', '--test-piece', '--fixtures', fixtures], { OHANA_LIVE: '1', OHANA_MAINNET: '1', OHANA_FILECOIN_KEY_FILE: await keyFile() }, sdk);
    assert.equal(r.code, 0, r.text); assert.match(r.text, /mainnet \(chain 314\)/);
    assert.match(r.text, new RegExp(`Filecoin Pay ${MAINNET_PINS.filecoinPay} · Warm Storage Service ${MAINNET_PINS.fwss} · USDFC ${MAINNET_PINS.usdfc} — equal to the pinned mainnet addresses`));
    const g = startFakeSynapse(); const wrong = fakeSdk(g, { chains: { calibration: { id: 1 }, mainnet: { id: 314 } } });
    const r2 = await run([], { OHANA_LIVE: '1', OHANA_FILECOIN_KEY_FILE: await keyFile() }, wrong);
    assert.equal(r2.code, 1); assert.equal(g.calls.length, 0);
  });
  test('a provider that hands back other bytes → exit 1, the adapter\'s own refusal named, never the SDK\'s message', async () => {
    const f = startFakeSynapse(); const sdk = fakeSdk(f);
    const real = f.client.storage.download;
    f.client.storage.download = async (a) => { const b = Buffer.from(await real(a)); b[7] ^= 1; return new Uint8Array(b); };
    const r = await run(['--test-piece', '--fixtures', await makeTmp('fc-live-x-')], { OHANA_LIVE: '1', OHANA_FILECOIN_KEY_FILE: await keyFile() }, sdk);
    assert.equal(r.code, 1); assert.match(r.text, /failed: integrity/);
  });
});

describe('the tool\'s spend surface, pinned (law L1: the kit holds nothing — the owner\'s wallet pays the owner\'s own Filecoin Pay account)', () => {
  test('exactly one signing call — the SDK-prepared transaction, reached only with --prepare; no approve / deposit / withdraw / permit / transferFrom of its own, no raw transaction, no key in a variable named like one', () => {
    const strip = (src) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`\\])\/\/.*$/gm, '$1');
    const code = strip(readFileSync(new URL('../../../tools/filecoin-live.mjs', import.meta.url), 'utf8'));
    assert.equal((code.match(/\.execute\(/g) ?? []).length, 1, 'one signing call');
    const at = code.indexOf('.execute(');
    assert.ok(code.lastIndexOf('if (!o.prepare)', at) > 0 && code.lastIndexOf('if (!o.prepare)', at) < at, 'it sits behind the --prepare check');
    assert.ok(!/\.(?:approve|deposit|depositWithPermit|withdraw|permit|transferFrom|approveService|revokeService|terminateService|deletePiece)\s*\(/.test(code), 'no payment or removal verb of its own');
    assert.ok(!/eth_sendRawTransaction|eth_signTransaction|eth_sign\b|signTransaction|sendTransaction/.test(code), 'no raw transaction');
    assert.ok(!/\b(?:privateKey|mnemonic|seedPhrase)\b\s*[=:]/.test(code), 'the key lives in keyHex, read from the 0600 file only');
    assert.equal((code.match(/walletBalance\(/g) ?? []).length, 2, 'the two READ-only balance checks (FIL, USDFC) are the only balance calls');
    // the owner's explicit --deposit (5 Dec 2026, night): ONE more place that BUILDS a transaction — the SDK's own fundSync, the very call prepare's execute()
    // makes — and it is still signed only through the single `.execute(` above, behind --prepare; the cap and the need check sit before it
    assert.equal((code.match(/fundSync\(/g) ?? []).length, 1, 'one explicit-deposit call: the SDK\'s own fundSync');
    const f = code.indexOf('fundSync(');
    assert.ok(code.lastIndexOf('if (o.deposit < need) throw', f) > 0 && code.lastIndexOf('if (o.deposit !== null)', f) > 0, 'it is built only on the --deposit path, after the need check');
    assert.ok(code.lastIndexOf("if (!o.prepare) throw new LiveError(3, 'refused: signing needs --prepare')", at) > 0, 'signing re-checks --prepare right before execute()');
    assert.ok(/if \(v > DEPOSIT_CAP\) throw/.test(code), 'the hard cap is in the parser');
    // PAʻA round 2: the pins are checked again right before the signature, the UNLIMITED approval is said before it, and the run stops after it
    assert.ok(code.lastIndexOf('checkPins(o.network, synapse.chain ?? chain, sdk.version);', at) > 0, 'pins re-checked before execute()');
    assert.ok(code.lastIndexOf('out(`note: ${UNLIMITED}`);', at) > 0, 'the unlimited approval is said before execute()');
    const stop = code.indexOf('if (o.prepare) {', at); assert.ok(stop > at && code.indexOf('return 0;', stop) < code.indexOf('const owner = generateOwnerKeys()', stop), 'one signature per run: --prepare returns before the test piece');
  });
});

describe('PAʻA round 3 · F4 no uncapped signature on mainnet · F3 a 0600 deposit ledger: no second deposit on a network within 24 h, whatever the balance', () => {
  test('F4: --prepare without --deposit on mainnet → exit 3 before anything is read (calibration keeps the SDK-prepared path)', async () => {
    assert.throws(() => parseArgs(['--network', 'mainnet', '--prepare']), (e) => e.exit === 3 && /no uncapped signature path exists on mainnet/.test(e.message));
    assert.doesNotThrow(() => parseArgs(['--network', 'mainnet', '--prepare', '--deposit', '5'])); assert.doesNotThrow(() => parseArgs(['--prepare']));
    const f = startFakeSynapse({ chainId: 314 }); const sdk = fakeSdk(f, { chains: { calibration: { id: 314159 }, mainnet: PINNED_MAINNET }, version: '3.2.0' });
    const r = await run(['--network', 'mainnet', '--i-mean-mainnet', '--prepare'], { OHANA_LIVE: '1', OHANA_MAINNET: '1', OHANA_FILECOIN_KEY_FILE: await keyFile() }, sdk);
    assert.equal(r.code, 3, r.text); assert.equal(sdk.loads(), 0); assert.equal(f.calls.length, 0);
  });
  const REAL = ['--pieces', '726,86,2834,1157,28356,9366', '--copies', '2'];
  test('F3: the ledger is 0600, written pending-then-signed; after rent drained the account a re-run within 24 h is STILL refused; after 24 h the balance guard and the ledger allow it; --top-up adds on purpose; a loose or unreadable ledger refuses', async () => {
    const f = startFakeSynapse({ approved: false, funds: 0n }); const sdk = fakeSdk(f); const kf = await keyFile(); const env = { OHANA_LIVE: '1', OHANA_FILECOIN_KEY_FILE: kf };
    const wallet = f.client.payments.walletBalance; f.client.payments.walletBalance = async (o) => (o && o.token ? 50n * 10n ** 18n : wallet());
    const fund = () => f.calls.filter((c) => c.op === 'fundSync').length; const argv = ['--prepare', '--deposit', '5', ...REAL];
    assert.equal((await runAt('2026-12-06T02:00:00Z', argv, env, sdk)).code, 0); assert.equal(fund(), 1);
    const ledger = kf + LEDGER_SUFFIX; assert.equal(statSync(ledger).mode & 0o777, 0o600);
    const lines = readFileSync(ledger, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    assert.deepEqual(lines.map((l) => [l.network, l.amount, l.status]), [['calibration', '5000000000000000000', 'pending'], ['calibration', '5000000000000000000', 'signed']]);
    assert.equal(lines[0].tx, null); assert.match(lines[1].tx, /^0x(f00d){16}$/); assert.ok(!readFileSync(ledger, 'utf8').includes(KEY.slice(2)), 'no key in the ledger');
    f.state.funds = 0n;                                                     // rent paid out of the account: the balance guard alone would let a second deposit through
    const r1 = await runAt('2026-12-06T03:00:00Z', argv, env, sdk);
    assert.equal(r1.code, 3, r1.text); assert.match(r1.text, /a deposit of 5 USDFC was signed on calibration at 2026-12-06T02:00:00\.000Z \(tx 0x(f00d){16}\) — less than 24 h ago/); assert.equal(fund(), 1);
    f.state.funds = 5n * 10n ** 18n;
    const r2 = await runAt('2026-12-07T03:00:00Z', argv, env, sdk); assert.equal(r2.code, 3); assert.match(r2.text, /already holds 5 USDFC/);   // a day later, the balance guard still speaks
    f.state.funds = 0n;
    assert.equal((await runAt('2026-12-07T03:00:00Z', argv, env, sdk)).code, 0); assert.equal(fund(), 2, 'a day later, an empty account takes the deposit again');
    assert.equal((await runAt('2026-12-07T04:00:00Z', [...argv, '--top-up'], env, sdk)).code, 0); assert.equal(fund(), 3, '--top-up adds on purpose');
    chmodSync(ledger, 0o644);
    const loose = await runAt('2026-12-09T04:00:00Z', [...argv, '--top-up'], env, sdk); assert.equal(loose.code, 3); assert.match(loose.text, /ledger is readable by others/); assert.equal(fund(), 3);
    chmodSync(ledger, 0o600); writeFileSync(ledger, 'not json\n', { flag: 'a' });
    const bad = await runAt('2026-12-09T04:00:00Z', argv, env, sdk); assert.equal(bad.code, 3); assert.match(bad.text, /a line this tool cannot read/); assert.equal(fund(), 3);
    f.state.funds = 0n; assert.equal((await runAt('2026-12-09T04:00:00Z', [...argv, '--top-up'], env, sdk)).code, 0, 'with --top-up the owner overrides an unreadable ledger');
  });
});

describe('PAʻA F1 · the mainnet contracts are pinned: another SDK version or another address is refused before anything is signed (exit 3)', () => {
  test('checkPins: calibration is not pinned; mainnet needs 3.2.0 exactly and the three pinned addresses (any case)', () => {
    assert.doesNotThrow(() => checkPins('calibration', { id: 314159 }, 'whatever'));
    assert.doesNotThrow(() => checkPins('mainnet', PINNED_MAINNET, '3.2.0'));
    const lower = { id: 314, contracts: Object.fromEntries(Object.entries(PINNED_MAINNET.contracts).map(([k, v]) => [k, { address: v.address.toLowerCase() }])) };
    assert.doesNotThrow(() => checkPins('mainnet', lower, '3.2.0'));
    assert.throws(() => checkPins('mainnet', PINNED_MAINNET, '3.2.1'), (e) => e.exit === 3 && /3\.2\.0 exactly/.test(e.message));
    for (const k of ['filecoinPay', 'fwss', 'usdfc']) {
      const other = { id: 314, contracts: { ...PINNED_MAINNET.contracts, [k]: { address: '0x' + '12'.repeat(20) } } };
      assert.throws(() => checkPins('mainnet', other, '3.2.0'), (e) => e.exit === 3 && /another .* contract than the pinned mainnet address/.test(e.message), k);
    }
    assert.throws(() => checkPins('mainnet', { id: 314 }, '3.2.0'), (e) => e.exit === 3, 'a chain that names no contracts is refused too');
    assert.deepEqual(sdkContracts(PINNED_MAINNET), MAINNET_PINS);
  });
  test('main on mainnet: an SDK naming another Filecoin Pay → exit 3, nothing read beyond the chain, nothing signed; the client carrying another chain at signing time → exit 3, no fundSync', async () => {
    const env = { OHANA_LIVE: '1', OHANA_MAINNET: '1', OHANA_FILECOIN_KEY_FILE: await keyFile() };
    const swapped = { id: 314, contracts: { ...PINNED_MAINNET.contracts, filecoinPay: { address: '0x' + '34'.repeat(20) } } };
    const f = startFakeSynapse({ chainId: 314 }); const sdk = fakeSdk(f, { chains: { calibration: { id: 314159 }, mainnet: swapped }, version: '3.2.0' });
    const r = await run(['--network', 'mainnet', '--i-mean-mainnet', '--prepare', '--deposit', '5'], env, sdk);
    assert.equal(r.code, 3, r.text); assert.match(r.text, /another Filecoin Pay contract/); assert.equal(f.calls.length, 0); assert.equal(sdk.created.length, 0);
    const g = startFakeSynapse({ chainId: 314, approved: false, funds: 0n }); g.client.chain = swapped;          // the SDK's chain is right, the client's is not
    const wallet = g.client.payments.walletBalance; g.client.payments.walletBalance = async (o) => (o && o.token ? 6n * 10n ** 18n : wallet());
    const r2 = await run(['--network', 'mainnet', '--i-mean-mainnet', '--prepare', '--deposit', '5', '--pieces', '726,86'], env, fakeSdk(g, { chains: { calibration: { id: 314159 }, mainnet: PINNED_MAINNET }, version: '3.2.0' }));
    assert.equal(r2.code, 3, r2.text); assert.equal(g.calls.filter((c) => c.op === 'fundSync').length, 0);
  });
});

describe('sizing for the real upload, and the owner\'s explicit deposit (laws L1, L16: capped, never below the need, printed before signing)', () => {
  const REAL = ['--pieces', '726,86,2834,1157,28356,9366', '--copies', '2'];
  test('--check-only with the real pieces × 2 copies (+ a year of runway): the SDK\'s prepare() computes the need; nothing is signed', async () => {
    const f = startFakeSynapse({ approved: false, funds: 0n }); const sdk = fakeSdk(f); const kf = await keyFile();
    const r = await run(['--check-only', ...REAL, '--runway-days', '365'], { OHANA_LIVE: '1', OHANA_FILECOIN_KEY_FILE: kf }, sdk);
    assert.equal(r.code, 0, r.text); assert.match(r.text, /6 piece\(s\) of 726, 127, 2834, 1157, 28356, 9366 B × 2 copies \+ 365 days of runway \(computed, not signed\)/);
    assert.match(r.text, /the SDK says these pieces need: a deposit of \d+(\.\d+)? USDFC · operator approval needed · ready: no/);
    const prep = f.calls.find((c) => c.op === 'prepare'); assert.equal(prep.contexts, 2); assert.equal(prep.extraRunwayEpochs, 365n * 2880n);
    assert.deepEqual(f.calls.find((c) => c.op === 'createContexts'), { op: 'createContexts', copies: 2 });
    assert.equal(f.calls.filter((c) => ['fundSync', 'execute', 'upload'].includes(c.op)).length, 0, 'nothing signed or sent');
  });
  test('--prepare --deposit 5: the explicit amount is printed, then signed ONCE through the SDK\'s fundSync (deposit + approval), then the one synthetic object goes up and back', async () => {
    const f = startFakeSynapse({ approved: false, funds: 0n }); const sdk = fakeSdk(f); const kf = await keyFile(); const fixtures = await makeTmp('fc-live-dep-');
    f.state.funds = 0n; const wallet = f.client.payments.walletBalance; f.client.payments.walletBalance = async (o) => (o && o.token ? 6n * 10n ** 18n : wallet());
    const r = await run(['--prepare', '--deposit', '5', ...REAL, '--fixtures', fixtures], { OHANA_LIVE: '1', OHANA_FILECOIN_KEY_FILE: kf }, sdk);
    assert.equal(r.code, 0, r.text);
    const fund = f.calls.filter((c) => c.op === 'fundSync'); assert.equal(fund.length, 1); assert.equal(fund[0].amount, 5n * 10n ** 18n); assert.equal(fund[0].needsFwssMaxApproval, true);
    assert.equal(f.calls.filter((c) => c.op === 'execute').length, 0, 'not the prepared transaction: the explicit one');
    assert.ok(r.text.indexOf("signing the owner's explicit deposit of 5 USDFC into the owner's own Filecoin Pay account + the storage service approval") < r.text.indexOf('prepared: tx 0x'), 'printed before it is signed');
    const ops = f.calls.map((c) => c.op); assert.ok(!ops.includes('upload'), 'PAʻA F2: the deposit run stops after its receipt — no test piece');
    assert.equal(ops.lastIndexOf('accountSummary') > ops.indexOf('fundSync'), true, 'the account is read again after the signature'); assert.match(r.text, /after the signature: Filecoin Pay funds 5 /);
    assert.ok(!r.text.includes(KEY.slice(2)), 'the key is never printed');
    const again = await run(['--prepare', '--deposit', '5', ...REAL], { OHANA_LIVE: '1', OHANA_FILECOIN_KEY_FILE: kf }, sdk);
    assert.equal(again.code, 3, again.text); assert.match(again.text, /a deposit of 5 USDFC was signed on calibration at .* less than 24 h ago/);
    assert.equal(f.calls.filter((c) => c.op === 'fundSync').length, 1, 'no second deposit');
    const top = await run(['--prepare', '--deposit', '0.5', '--top-up', ...REAL], { OHANA_LIVE: '1', OHANA_FILECOIN_KEY_FILE: kf }, sdk);
    assert.equal(top.code, 0, top.text); assert.equal(f.calls.filter((c) => c.op === 'fundSync').length, 2, '--top-up adds on purpose');
  });
  test('refused: below what the SDK says the pieces need (exit 3) · the wallet holds less than the deposit (exit 4) · above the cap (exit 3, before anything loads) — nothing signed', async () => {
    const kf = await keyFile(); const env = { OHANA_LIVE: '1', OHANA_FILECOIN_KEY_FILE: kf };
    const poor = startFakeSynapse({ approved: false, funds: 0n });
    const low = await run(['--prepare', '--deposit', '0.001', ...REAL], env, fakeSdk(poor));
    assert.equal(low.code, 3, low.text); assert.match(low.text, /below what the SDK says these pieces need \(0\.\d+ USDFC\)/); assert.equal(poor.calls.filter((c) => c.op === 'fundSync').length, 0);
    const thin = startFakeSynapse({ funds: 10n ** 18n });                   // 1 USDFC everywhere: the need is met, the wallet cannot pay 5
    const r4 = await run(['--prepare', '--deposit', '5', ...REAL], env, fakeSdk(thin));
    assert.equal(r4.code, 4, r4.text); assert.match(r4.text, /the wallet holds 1 USDFC, less than --deposit 5/); assert.equal(thin.calls.filter((c) => c.op === 'fundSync').length, 0);
    const cap = fakeSdk(startFakeSynapse()); const r3 = await run(['--prepare', '--deposit', '25', ...REAL], env, cap);
    assert.equal(r3.code, 3); assert.match(r3.text, /hard cap of 10 USDFC/); assert.equal(cap.loads(), 0);
  });
});

describe('mutation twins of the tool — break one line in a throw-away copy, the same gate goes red', () => {
  async function mutantTool(from, to) {
    const root = await makeTmp('fc-live-mutant-');
    mkdirSync(join(root, 'tools'));
    symlinkSync(new URL('../../../packages', import.meta.url).pathname, join(root, 'packages'));
    const src = readFileSync(new URL('../../../tools/filecoin-live.mjs', import.meta.url), 'utf8');
    assert.equal(src.split(from).length - 1, 1, `mutation target must occur exactly once: ${from.slice(0, 60)}`);
    writeFileSync(join(root, 'tools', 'filecoin-live.mjs'), src.replace(from, () => to));
    return import(pathToFileURL(join(root, 'tools', 'filecoin-live.mjs')).href);
  }
  test('twin A: drop the OHANA_LIVE gate → the tool would load the SDK and talk to a network without the owner saying so (red)', async () => {
    const m = await mutantTool("if (env.OHANA_LIVE !== '1') throw", "if (false) throw");
    const f = startFakeSynapse(); const sdk = fakeSdk(f); const kf = await keyFile();
    const code = await m.main({ argv: ['--check-only'], env: { OHANA_FILECOIN_KEY_FILE: kf }, load: sdk.load, out: () => {} });
    assert.equal(code, 0); assert.equal(sdk.loads(), 1, 'the mutant loaded the SDK');
    const pristine = fakeSdk(startFakeSynapse());
    assert.equal(await main({ argv: ['--check-only'], env: { OHANA_FILECOIN_KEY_FILE: kf }, load: pristine.load, out: () => {} }), 3); assert.equal(pristine.loads(), 0);
  });
  test('twin B: drop the 0600 check → a key file others can read would be used (red)', async () => {
    const m = await mutantTool("if ((st.mode & 0o077) !== 0) throw", "if (false) throw");
    const loose = await keyFile(0o644);
    assert.equal(m.readKeyFile({ OHANA_FILECOIN_KEY_FILE: loose }), KEY, 'the mutant reads it');
    assert.throws(() => readKeyFile({ OHANA_FILECOIN_KEY_FILE: loose }), (e) => e.exit === 3);
  });
  test('twin D: drop the 10-USDFC cap → --deposit 50 would be signed (red)', async () => {
    const m = await mutantTool('if (v > DEPOSIT_CAP) throw', 'if (false) throw');
    assert.equal(m.parseUsdfc('50'), 50n * 10n ** 18n, 'the mutant takes 50');
    assert.throws(() => parseUsdfc('50'), (e) => e.exit === 3);
  });
  test('twin E: drop the need check → a deposit below what the pieces need would be signed (red)', async () => {
    const m = await mutantTool('if (o.deposit < need) throw', 'if (false) throw');
    const f = startFakeSynapse({ approved: false, funds: 0n }); const kf = await keyFile();
    const wallet = f.client.payments.walletBalance; f.client.payments.walletBalance = async (o) => (o && o.token ? 6n * 10n ** 18n : wallet());
    const code = await m.main({ argv: ['--prepare', '--deposit', '0.001', '--pieces', '726,86', '--copies', '2', '--fixtures', await makeTmp('fc-live-twin-')], env: { OHANA_LIVE: '1', OHANA_FILECOIN_KEY_FILE: kf }, load: fakeSdk(f).load, out: () => {} });
    assert.ok(f.calls.some((c) => c.op === 'fundSync'), `the mutant signed a deposit below the need (exit ${code})`);
  });
  test('twin F: drop the double-deposit guard → a re-run deposits twice (red)', async () => {
    const m = await mutantTool('if (held >= o.deposit) throw', 'if (false) throw');
    const f = startFakeSynapse({ approved: false, funds: 0n }); const kf = await keyFile();
    const wallet = f.client.payments.walletBalance; f.client.payments.walletBalance = async (o) => (o && o.token ? 20n * 10n ** 18n : wallet());
    const argv = ['--prepare', '--deposit', '5', '--pieces', '726,86', '--copies', '2'];
    // a day apart (the ledger lets it through), the account still holding the first 5: only the balance guard stands in the way
    for (const iso of ['2026-12-06T02:00:00Z', '2026-12-07T03:00:00Z']) await m.main({ argv, env: { OHANA_LIVE: '1', OHANA_FILECOIN_KEY_FILE: kf }, load: fakeSdk(f).load, out: () => {}, now: () => new Date(iso) });
    assert.equal(f.calls.filter((c) => c.op === 'fundSync').length, 2, 'the mutant deposited twice');
  });
  test('twin G: drop the pins check before the signature → a client on another Filecoin Pay would be signed for (red)', async () => {
    const m = await mutantTool('checkPins(o.network, synapse.chain ?? chain, sdk.version);', 'void 0;');
    const g = startFakeSynapse({ chainId: 314, approved: false, funds: 0n }); g.client.chain = { id: 314, contracts: { ...PINNED_MAINNET.contracts, filecoinPay: { address: '0x' + '56'.repeat(20) } } };
    const wallet = g.client.payments.walletBalance; g.client.payments.walletBalance = async (o) => (o && o.token ? 6n * 10n ** 18n : wallet());
    await m.main({ argv: ['--network', 'mainnet', '--i-mean-mainnet', '--prepare', '--deposit', '5', '--pieces', '726,86'], env: { OHANA_LIVE: '1', OHANA_MAINNET: '1', OHANA_FILECOIN_KEY_FILE: await keyFile() }, load: fakeSdk(g, { chains: { calibration: { id: 314159 }, mainnet: PINNED_MAINNET }, version: '3.2.0' }).load, out: () => {} });
    assert.equal(g.calls.filter((c) => c.op === 'fundSync').length, 1, 'the mutant signed for a client on another Filecoin Pay');
  });
  test('twin H: drop the ledger guard → after rent drained the account, a re-run within 24 h deposits twice (red)', async () => {
    const m = await mutantTool('if (last) throw new LiveError(3, ', 'if (false) throw new LiveError(3, ');
    const f = startFakeSynapse({ approved: false, funds: 0n }); const kf = await keyFile();
    const wallet = f.client.payments.walletBalance; f.client.payments.walletBalance = async (o) => (o && o.token ? 20n * 10n ** 18n : wallet());
    const go = (iso) => m.main({ argv: ['--prepare', '--deposit', '5', '--pieces', '726,86', '--copies', '2'], env: { OHANA_LIVE: '1', OHANA_FILECOIN_KEY_FILE: kf }, load: fakeSdk(f).load, out: () => {}, now: () => new Date(iso) });
    await go('2026-12-06T02:00:00Z'); f.state.funds = 0n; await go('2026-12-06T03:00:00Z');
    assert.equal(f.calls.filter((c) => c.op === 'fundSync').length, 2, 'the mutant deposited twice within the hour');
  });
  test('twin I: drop F4 → a plain --prepare on mainnet parses: an uncapped signature path (red)', async () => {
    const m = await mutantTool("if (o.network === 'mainnet' && o.prepare && o.deposit === null) throw", 'if (false) throw');
    assert.equal(m.parseArgs(['--network', 'mainnet', '--prepare']).prepare, true, 'the mutant accepts it');
    assert.throws(() => parseArgs(['--network', 'mainnet', '--prepare']), (e) => e.exit === 3);
  });
  test('twin C: drop the mainnet half of the gate → --network mainnet would run without OHANA_MAINNET=1 (red)', async () => {
    const m = await mutantTool("if (o.network === 'mainnet' && !(o.iMeanMainnet === true && env.OHANA_MAINNET === '1')) throw", "if (false) throw");
    assert.doesNotThrow(() => m.liveGates({ network: 'mainnet', iMeanMainnet: true }, { OHANA_LIVE: '1' }));
    assert.throws(() => liveGates({ network: 'mainnet', iMeanMainnet: true }, { OHANA_LIVE: '1' }), (e) => e.exit === 3);
  });
});

describe('loadSdk: the owner\'s install, found through each package\'s own "exports" (both are ESM-only)', () => {
  test('a relative or empty folder is a usage error; a folder without the packages says which one is missing; a fake install is loaded', async () => {
    await assert.rejects(() => loadSdk({}), (e) => e.exit === 2);
    await assert.rejects(() => loadSdk({ OHANA_SYNAPSE_DIR: 'rel/dir' }), (e) => e.exit === 2);
    const dir = await makeTmp('fc-live-install-');
    await assert.rejects(() => loadSdk({ OHANA_SYNAPSE_DIR: dir }), (e) => e.exit === 2 && /@filoz\/synapse-sdk is not installed/.test(e.message));
    const sdkRoot = join(dir, 'node_modules', '@filoz', 'synapse-sdk'); mkdirSync(join(sdkRoot, 'dist'), { recursive: true });
    writeFileSync(join(sdkRoot, 'package.json'), JSON.stringify({ name: '@filoz/synapse-sdk', version: '3.2.0', type: 'module', exports: { '.': { types: './dist/index.d.ts', import: './dist/index.js' } } }));
    writeFileSync(join(sdkRoot, 'dist', 'index.js'), "export const Synapse = { create: () => 'fake' }; export const calibration = { id: 314159 }; export const mainnet = { id: 314 }; export const TOKENS = { USDFC: 'USDFC' };\n");
    await assert.rejects(() => loadSdk({ OHANA_SYNAPSE_DIR: dir }), (e) => e.exit === 2 && /viem is not installed/.test(e.message));
    const viemRoot = join(dir, 'node_modules', 'viem'); mkdirSync(join(viemRoot, '_esm', 'accounts'), { recursive: true });
    writeFileSync(join(viemRoot, 'package.json'), JSON.stringify({ name: 'viem', version: '2.58.10', type: 'module', exports: { './accounts': { types: './x.d.ts', import: './_esm/accounts/index.js', default: './_cjs/accounts/index.js' } } }));
    writeFileSync(join(viemRoot, '_esm', 'accounts', 'index.js'), "export const privateKeyToAccount = (k) => ({ address: 'fake:' + k.length });\n");
    const s = await loadSdk({ OHANA_SYNAPSE_DIR: dir });
    assert.equal(s.version, '3.2.0'); assert.equal(s.chains.calibration.id, 314159); assert.equal(s.chains.mainnet.id, 314); assert.equal(s.toAccount('0x12').address, 'fake:4');
  });
});

test('runway words: days for a funded rate; an account paying for nothing (the SDK sentinel near 2^256 epochs, seen live on mainnet 5 Dec 2026) says so in words, never as days', () => {
  assert.equal(runwayText({ runwayInEpochs: 2880n * 5n }), '5 days');
  assert.match(runwayText({ runwayInEpochs: 2n ** 255n }), /^unbounded \(nothing is being paid for yet\)$/);
  assert.equal(runwayText({}), 'n/a');
  assert.equal(runwayText(null), 'n/a');
});
