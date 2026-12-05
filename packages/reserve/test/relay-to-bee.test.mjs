// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// tools/relay-to-bee.mjs — the payer funds the Bee node (USDC on Base → Relay deposit address → xBZZ + xDAI on Gnosis), judged OFFLINE: a fake Relay API and fake
// Base / Gnosis JSON-RPC on loopback that fail closed, a FAKE viem (no real signature is ever made here), a synthetic key made in code, a fetch that refuses every
// non-loopback host, a fixed clock. Every safety rule has a mutation twin: a throw-away copy of the tool with ONE line broken must turn the same scenario around.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync, chmodSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { keccak256Hex } from '../../gift-rail/src/keccak.mjs';
import { hexToBytes } from '../../gift-rail/src/bytes.mjs';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const TOOL = join(REPO, 'tools/relay-to-bee.mjs');
const tool = await import(pathToFileURL(TOOL).href);

const USDC = '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913';
const XBZZ = '0xdbf3ea6f5bee45c02255b2c26a16f300502f68da';
const BEE = '0xBee0000000000000000000000000000000000001'; // a synthetic Bee-node recipient (no real wallet in the repo)
const OTHER = '0x1111111111111111111111111111111111111111';
const DEP = '0x85ed000000000000000000000000000000c0892e'; // a made-up deposit address (fake Relay)
const REQ_ID = '0x' + 'ab'.repeat(32);
const T0 = Date.UTC(2026, 11, 6, 3, 0, 0); // 6 Dec 2026 03:00Z, fixed
const sha = (s) => createHash('sha256').update(s).digest('hex');
const KEY = '0x' + sha('relay-to-bee test · synthetic · nobody owns this key'); // made in code, never typed into a file a scanner reads
const fakeAddress = (pk) => '0x' + sha('fake-viem address · ' + pk).slice(0, 40); // the FAKE viem's "address" (no curve maths: a fake)
const PAYER = fakeAddress(KEY);
const LOOP = /^http:\/\/127\.0\.0\.1:\d+\//;
const transfer = (to, amount) => '0xa9059cbb' + to.toLowerCase().slice(2).padStart(64, '0') + BigInt(amount).toString(16).padStart(64, '0');

/** the FAKE viem the tool loads from OHANA_VIEM_DIR: privateKeyToAccount + keccak256 shapes only; "signed" bytes are the tx as hex JSON */
function fakeViemDir(root) {
  const d = join(root, 'viem-owner', 'node_modules', 'viem'); mkdirSync(d, { recursive: true });
  writeFileSync(join(d, 'package.json'), JSON.stringify({ name: 'viem', version: '0.0.0-fake', type: 'module', exports: { '.': { import: './index.js' }, './accounts': { import: './accounts.js' } } }));
  writeFileSync(join(d, 'index.js'), "import { createHash } from 'node:crypto';\nexport const keccak256 = (hex) => '0x' + createHash('sha256').update(hex).digest('hex');\n");
  writeFileSync(join(d, 'accounts.js'), "import { createHash } from 'node:crypto';\nconst sha = (s) => createHash('sha256').update(s).digest('hex');\n"
    + "export function privateKeyToAccount(pk) { return { address: '0x' + sha('fake-viem address · ' + pk).slice(0, 40), async signTransaction(tx) { return '0x02' + Buffer.from(JSON.stringify(tx, (k, v) => (typeof v === 'bigint' ? v.toString() : v))).toString('hex'); } }; }\n");
  return join(root, 'viem-owner');
}
const decodeSigned = (raw) => JSON.parse(Buffer.from(raw.slice(4), 'hex').toString('utf8'));

/** one fake world: Relay + Base + 2 Gnosis RPCs on one loopback server; unknown paths/methods fail closed */
async function world({ tamper = (r) => r, statusSeq = ['waiting', 'pending', 'success'], usdc = 10_000_000n, eth = 10n ** 15n, sendError = null, payer = PAYER, viemDirOver = null,
  pre = { xbzz: 0n, xdai: 0n }, fill = { xbzz: 585_000_000_000_000_000n, xdai: 5n * 10n ** 17n }, downAfter = null, downAlways = null, staleRpc = null, redirect = {} } = {}) {
  const st = { quotes: [], sent: [], statusIdx: 0, mined: new Map(), filled: false };
  const rpcResult = (where, m, p) => {
    if (where === 'base') {
      if (m === 'eth_call' && p[0].to.toLowerCase() === USDC && p[0].data.startsWith('0x70a08231')) {
        const who = '0x' + p[0].data.slice(-40);
        return '0x' + (who === payer.toLowerCase() ? usdc : 0n).toString(16);
      }
      if (m === 'eth_getBalance') return '0x' + eth.toString(16);
      if (m === 'eth_getTransactionCount') return '0x5';
      if (m === 'eth_estimateGas') return '0xc350'; // 50,000
      if (m === 'eth_getBlockByNumber') return { number: '0x10', baseFeePerGas: '0x989680' }; // 0.01 gwei
      if (m === 'eth_maxPriorityFeePerGas') return '0xf4240'; // 0.001 gwei
      if (m === 'eth_sendRawTransaction') { if (sendError) throw new Error(sendError); st.sent.push(p[0]); const h = '0x' + sha(p[0]); const k = keccak256Hex(hexToBytes(p[0])); const kh = k.startsWith('0x') ? k : '0x' + k; st.mined.set(h, { status: '0x1', blockNumber: '0x11' }); st.mined.set(kh, { status: '0x1', blockNumber: '0x11' }); return h; }
      if (m === 'eth_getTransactionReceipt') return st.mined.get(p[0]) ?? null;
    }
    if (where === 'gnosis1' || where === 'gnosis2') {
      if (downAlways === where || (downAfter === where && st.sent.length > 0)) throw new Error('this fake RPC is down');
      const filled = st.filled && staleRpc !== where; // a stale RPC never shows the fill
      if (m === 'eth_call' && p[0].to.toLowerCase() === XBZZ) return '0x' + (pre.xbzz + (filled ? fill.xbzz : 0n)).toString(16);
      if (m === 'eth_getBalance') return '0x' + (pre.xdai + (filled ? fill.xdai : 0n)).toString(16);
    }
    throw new Error(`the fake ${where} does not know ${m}`);
  };
  const server = createServer((req, res) => {
    let body = ''; req.on('data', (d) => { body += d; });
    req.on('end', () => {
      const send = (code, obj) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(obj)); };
      const u = new URL(req.url, 'http://x');
      if (redirect.relay && u.pathname === '/relay/quote/v2') { res.writeHead(307, { location: '/relay2/quote/v2' }); return res.end(); }
      if (redirect.base && u.pathname === '/base') { res.writeHead(307, { location: '/base2' }); return res.end(); }
      if (u.pathname === '/relay2/quote/v2') u.pathname = '/relay/quote/v2';
      if (u.pathname === '/base2') u.pathname = '/base';
      if (req.method === 'POST' && u.pathname === '/relay/quote/v2') {
        const q = JSON.parse(body); st.quotes.push(q);
        return send(200, tamper({ requestId: REQ_ID,
          steps: [{ id: 'deposit', kind: 'transaction', depositAddress: DEP, requestId: REQ_ID, items: [{ status: 'incomplete', data: { from: q.user, to: USDC, data: transfer(DEP, q.amount), value: '0', chainId: 8453, maxFeePerGas: '1000000', maxPriorityFeePerGas: '1000' }, check: { endpoint: `/intents/status/v3?requestId=${REQ_ID}`, method: 'GET' } }] }],
          fees: { relayer: { amountFormatted: '0.55', currency: { symbol: 'USDC' } }, relayerGas: { amountFormatted: '0.50', currency: { symbol: 'USDC' } } },
          details: { recipient: q.recipient, currencyIn: { currency: { chainId: 8453, address: USDC }, amount: q.amount },
            currencyOut: { currency: { chainId: 100, address: XBZZ, symbol: 'BZZ', decimals: 16 }, amountFormatted: '58.5128', minimumAmount: '573425808791945000' },
            currencyGasTopup: { amountFormatted: '0.5001' }, totalImpact: { percent: '-2.05' }, timeEstimate: 2 } }));
      }
      if (req.method === 'GET' && u.pathname === '/relay/intents/status/v3') {
        if (u.searchParams.get('requestId') !== REQ_ID || st.sent.length === 0) return send(200, { status: 'waiting' });
        const s = statusSeq[Math.min(st.statusIdx++, statusSeq.length - 1)]; if (s === 'success') st.filled = true; return send(200, { status: s });
      }
      const where = u.pathname.slice(1);
      if (req.method === 'POST' && ['base', 'gnosis1', 'gnosis2'].includes(where)) {
        const { method, params } = JSON.parse(body);
        try { return send(200, { jsonrpc: '2.0', id: 1, result: rpcResult(where, method, params) }); } catch (e) { return send(200, { jsonrpc: '2.0', id: 1, error: { code: -32000, message: e.message } }); }
      }
      send(404, { message: 'the fake knows nothing here' });
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  server.unref(); // a failed assertion must never leave the test process hanging
  const base = `http://127.0.0.1:${server.address().port}`;
  const endpoints = { relay: `${base}/relay`, base: `${base}/base`, gnosis: [`${base}/gnosis1`, `${base}/gnosis2`] };
  const dir = mkdtempSync(join(tmpdir(), 'ohana-relay-to-bee-'));
  const keyFile = join(dir, 'payer.key'); writeFileSync(keyFile, KEY + '\n', { mode: 0o600 }); chmodSync(keyFile, 0o600);
  const viemDir = viemDirOver ?? fakeViemDir(dir);
  const clock = { ms: T0 };
  const outside = [];
  const fetchGuard = (url, init) => { if (!LOOP.test(String(url))) { outside.push(String(url)); return Promise.reject(new Error('the test refuses the network')); } return fetch(url, init); };
  const env = { OHANA_MAINNET: '1', OHANA_RELAY_KEY_FILE: keyFile, OHANA_VIEM_DIR: viemDir };
  const run = async (argv, { mod = tool, envOver } = {}) => {
    const lines = [];
    const code = await mod.main({ argv, env: envOver ?? env, fetch: fetchGuard, out: (s) => lines.push(s), now: () => new Date(clock.ms), sleep: async () => {}, endpoints });
    return { code, text: lines.join('\n') };
  };
  const quoteFile = join(dir, 'quote.json');
  const quote = (extra = [], refundTo = payer) => run(['quote', '--amount-usdc', '6', '--recipient', BEE, '--refund-to', refundTo, '--out', quoteFile, ...extra]);
  const sendArgs = (extra = []) => ['send', '--quote-file', quoteFile, '--recipient', BEE, '--max-usdc', '6', '--min-xbzz', '40', '--i-mean-mainnet', ...extra];
  const editQuote = (fn) => { const q = JSON.parse(readFileSync(quoteFile, 'utf8')); fn(q); writeFileSync(quoteFile, JSON.stringify(q)); };
  const done = async () => { server.closeAllConnections?.(); await new Promise((r) => server.close(r)); rmSync(dir, { recursive: true, force: true }); assert.deepEqual(outside, [], 'nothing left this machine'); };
  return { st, dir, keyFile, env, clock, run, quote, quoteFile, sendArgs, editQuote, done };
}

/** a throw-away copy of the tool with ONE line broken (the tool has no relative imports, so the copy runs as is) */
async function twin(from, to) {
  const text = readFileSync(TOOL, 'utf8');
  assert.equal(text.split(from).length, 2, `mutation anchor must appear exactly once: ${from}`);
  const d = mkdtempSync(join(tmpdir(), 'ohana-relay-to-bee-twin-'));
  const p = join(d, 'relay-to-bee.twin.mjs'); writeFileSync(p, text.replace(from, to));
  return import(pathToFileURL(p).href + `?t=${Date.now()}${Math.random()}`);
}

describe('relay-to-bee · quote (keyless)', () => {
  it('asks Relay for exactly the proven deposit-address shape and writes the quote', async () => {
    const w = await world();
    const r = await w.quote();
    assert.equal(r.code, 0, r.text);
    assert.equal(w.st.quotes.length, 1);
    assert.deepEqual(w.st.quotes[0], { user: '0x0000000000000000000000000000000000000000', originChainId: 8453, originCurrency: USDC, destinationChainId: 100, destinationCurrency: XBZZ,
      recipient: BEE, tradeType: 'EXACT_INPUT', amount: '6000000', useDepositAddress: true, strict: true, refundTo: PAYER, recoveryAddress: PAYER, topupGas: true, topupGasAmount: '500000' });
    assert.match(r.text, new RegExp(`deposit address ${DEP}`));
    assert.match(r.text, /minimum 57\.3425808791945 xBZZ\)/);
    assert.match(r.text, /nothing was signed or sent/);
    assert.ok(existsSync(w.quoteFile));
    await w.done();
  });
  it('refuses more than 10 USDC and a tampered answer, before writing anything', async () => {
    const w = await world();
    assert.equal((await w.run(['quote', '--amount-usdc', '10.000001', '--recipient', BEE, '--refund-to', PAYER, '--out', w.quoteFile])).code, 3);
    const w2 = await world({ tamper: (r) => { r.steps[0].items[0].data.data = transfer(OTHER, 6_000_000); return r; } });
    const r2 = await w2.quote();
    assert.equal(r2.code, 3); assert.match(r2.text, /byte-identical/); assert.equal(existsSync(w2.quoteFile), false);
    await w.done(); await w2.done();
  });
});

describe('relay-to-bee · send (fakes only)', () => {
  it('happy path: ONE transfer, byte-identical to transfer(deposit, amount), signed once, then Relay success and two Gnosis reads', async () => {
    const w = await world();
    assert.equal((await w.quote()).code, 0);
    w.clock.ms += 10_000;
    const r = await w.run(w.sendArgs());
    assert.equal(r.code, 0, r.text);
    assert.equal(w.st.sent.length, 1);
    const tx = decodeSigned(w.st.sent[0]);
    assert.equal(tx.to, USDC); assert.equal(tx.data, transfer(DEP, 6_000_000)); assert.equal(tx.value, '0'); assert.equal(tx.chainId, 8453);
    assert.equal(tx.nonce, 5); assert.equal(tx.gas, '62500'); assert.equal(tx.maxFeePerGas, String(2n * 10_000_000n + 1_000_000n));
    assert.match(r.text, /https:\/\/basescan\.org\/tx\/0x[0-9a-f]{64}/);
    assert.match(r.text, /58\.5 xBZZ · 0\.5 xDAI/);
    assert.match(r.text, /done \(proven on 2 Gnosis RPCs/);
    assert.ok(existsSync(w.quoteFile + '.sent.json'));
    assert.ok(!r.text.includes(KEY.slice(2)), 'the key never appears in the output');
    await w.done();
  });

  const REFUSALS = [
    ['a different recipient typed now', async (w) => w.run(['send', '--quote-file', w.quoteFile, '--recipient', OTHER, '--max-usdc', '6', '--min-xbzz', '40', '--i-mean-mainnet']), /different recipient/],
    ['origin chain not Base', async (w) => { w.editQuote((q) => { q.request.originChainId = 1; }); return w.run(w.sendArgs()); }, /USDC on Base/],
    ['destination currency not xBZZ', async (w) => { w.editQuote((q) => { q.request.destinationCurrency = OTHER; }); return w.run(w.sendArgs()); }, /xBZZ on Gnosis/],
    ['Relay delivers another token', async (w) => { w.editQuote((q) => { q.response.details.currencyOut.currency.address = OTHER; }); return w.run(w.sendArgs()); }, /deliver xBZZ/],
    ['tampered deposit call (one byte)', async (w) => { w.editQuote((q) => { const d = q.response.steps[0].items[0].data; d.data = d.data.slice(0, -1) + (d.data.endsWith('0') ? '1' : '0'); }); return w.run(w.sendArgs()); }, /byte-identical/],
    ['stale quote (121 s)', async (w) => { w.clock.ms += 121_000; return w.run(w.sendArgs()); }, /old \(limit 120 s\)/],
    ['amount over --max-usdc', async (w) => w.run(['send', '--quote-file', w.quoteFile, '--recipient', BEE, '--max-usdc', '5', '--min-xbzz', '40', '--i-mean-mainnet']), /above your --max-usdc/],
    ['--max-usdc over the hard ceiling', async (w) => w.run(['send', '--quote-file', w.quoteFile, '--recipient', BEE, '--max-usdc', '11', '--min-xbzz', '40', '--i-mean-mainnet']), /hard ceiling of 10 USDC/],
    ['minimum out below --min-xbzz', async (w) => w.run(['send', '--quote-file', w.quoteFile, '--recipient', BEE, '--max-usdc', '6', '--min-xbzz', '60', '--i-mean-mainnet']), /below your --min-xbzz/],
    ['Relay names another recipient', async (w) => { w.editQuote((q) => { q.response.details.recipient = OTHER; }); return w.run(w.sendArgs()); }, /names a different recipient/],
    ['a key in argv', async (w) => w.run([...w.sendArgs(), KEY]), /looks like a key/],
    ['no --i-mean-mainnet', async (w) => w.run(w.sendArgs().filter((a) => a !== '--i-mean-mainnet')), /double|--i-mean-mainnet AND OHANA_MAINNET=1/],
    ['no OHANA_MAINNET=1', async (w) => w.run(w.sendArgs(), { envOver: { ...w.env, OHANA_MAINNET: '' } }), /--i-mean-mainnet AND OHANA_MAINNET=1/],
    ['a key file readable by others', async (w) => { chmodSync(w.keyFile, 0o644); return w.run(w.sendArgs()); }, /readable by others/],
  ];
  for (const [name, act, why] of REFUSALS) {
    it(`refuses (exit 3, nothing signed or sent): ${name}`, async () => {
      const w = await world();
      assert.equal((await w.quote()).code, 0);
      w.clock.ms += 5_000;
      const r = await act(w);
      assert.equal(r.code, 3, r.text); assert.match(r.text, why); assert.equal(w.st.sent.length, 0);
      assert.equal(existsSync(w.quoteFile + '.sent.json'), false);
      await w.done();
    });
  }
  it('refuses a refundTo that is not the signer (a quote made for someone else)', async () => {
    const w = await world();
    assert.equal((await w.quote([], OTHER)).code, 0);
    const r = await w.run(w.sendArgs());
    assert.equal(r.code, 3); assert.match(r.text, /refundTo/); assert.equal(w.st.sent.length, 0);
    await w.done();
  });
  it('sends a quote at most once (the sent marker)', async () => {
    const w = await world();
    await w.quote(); assert.equal((await w.run(w.sendArgs())).code, 0);
    const again = await w.run(w.sendArgs());
    assert.equal(again.code, 3); assert.match(again.text, /already sent once/); assert.equal(w.st.sent.length, 1);
    await w.done();
  });
  it('checks the balances first: too little USDC → exit 1, nothing signed', async () => {
    const w = await world({ usdc: 5_000_000n });
    await w.quote(); const r = await w.run(w.sendArgs());
    assert.equal(r.code, 1); assert.match(r.text, /less than the 6 to send/); assert.equal(w.st.sent.length, 0);
    await w.done();
  });
  it('a failed broadcast is OUTCOME UNKNOWN (exit 5) and the marker stops a second send', async () => {
    const w = await world({ sendError: 'connection reset' });
    await w.quote(); const r = await w.run(w.sendArgs());
    assert.equal(r.code, 5); assert.match(r.text, /Do NOT send again/); assert.ok(existsSync(w.quoteFile + '.sent.json'));
    await w.done();
  });
  it('Relay never finishing is OUTCOME UNKNOWN (exit 5); a refund is a failure (exit 1)', async () => {
    const w = await world({ statusSeq: ['waiting'] });
    await w.quote(); const r = await w.run(w.sendArgs());
    assert.equal(r.code, 5); assert.match(r.text, /outcome unknown/);
    const w2 = await world({ statusSeq: ['pending', 'refund'] });
    await w2.quote(); const r2 = await w2.run(w2.sendArgs());
    assert.equal(r2.code, 1); assert.match(r2.text, /refundTo/);
    await w.done(); await w2.done();
  });
});

describe('relay-to-bee · R1: "done" only when BOTH Gnosis RPCs prove the fill against the baseline read before signing', () => {
  const HOSTILE = [
    ['the node already held xBZZ and nothing arrived (Relay still says success)', { pre: { xbzz: 1_000_000_000_000_000_000n, xdai: 10n ** 18n }, fill: { xbzz: 0n, xdai: 0n } }, /NOT proven \(xbzz-short\)/],
    ['xBZZ arrived but 0 xDAI after (no gas top-up)', { fill: { xbzz: 585_000_000_000_000_000n, xdai: 0n } }, /NOT proven \(xdai-flat\)/],
    ['one Gnosis RPC down after the fill', { downAfter: 'gnosis2' }, /NOT proven \(unverified\)/],
    ['the two Gnosis RPCs disagree (one never shows the fill)', { staleRpc: 'gnosis2' }, /NOT proven \(xbzz-short\)/],
  ];
  for (const [name, opts, why] of HOSTILE) {
    it(`no "done" (exit 5, sent once, never again): ${name}`, async () => {
      const w = await world(opts);
      await w.quote(); const r = await w.run(w.sendArgs());
      assert.equal(r.code, 5, r.text); assert.match(r.text, why); assert.doesNotMatch(r.text, /done \(/); assert.match(r.text, /Do NOT send again/);
      assert.equal(w.st.sent.length, 1);
      assert.equal((await w.run(w.sendArgs())).code, 3, 'the marker refuses a second send'); assert.equal(w.st.sent.length, 1);
      await w.done();
    });
  }
  it('a Gnosis RPC down BEFORE signing → exit 1, nothing signed (the fill could not be proven later)', async () => {
    const w = await world({ downAlways: 'gnosis2' });
    await w.quote(); const r = await w.run(w.sendArgs());
    assert.equal(r.code, 1, r.text); assert.match(r.text, /BOTH Gnosis RPCs/); assert.equal(w.st.sent.length, 0); assert.equal(existsSync(w.quoteFile + '.sent.json'), false);
    await w.done();
  });
  it('fillVerdict: proven only when every RPC (≥ 2) shows xBZZ up by ≥ min AND xDAI up', () => {
    const ok = (xbzz, xdai) => ({ ok: true, xbzz, xdai });
    assert.equal(tool.fillVerdict([ok(0n, 0n), ok(0n, 0n)], [ok(10n, 1n), ok(10n, 1n)], 10n), 'proven');
    assert.equal(tool.fillVerdict([ok(0n, 0n)], [ok(10n, 1n)], 10n), 'unverified');
    assert.equal(tool.fillVerdict([ok(5n, 0n), ok(5n, 0n)], [ok(14n, 1n), ok(15n, 1n)], 10n), 'xbzz-short');
    assert.equal(tool.fillVerdict([ok(0n, 3n), ok(0n, 3n)], [ok(10n, 3n), ok(10n, 4n)], 10n), 'xdai-flat');
    assert.equal(tool.fillVerdict([ok(0n, 0n), ok(0n, 0n)], [ok(10n, 1n), { ok: false }], 10n), 'unverified');
  });
});

describe('relay-to-bee · redirects are refused before anything is signed', () => {
  it('a 30x from the Relay API → quote fails, no quote file', async () => {
    const w = await world({ redirect: { relay: true } });
    const r = await w.quote();
    assert.equal(r.code, 1, r.text); assert.equal(existsSync(w.quoteFile), false);
    await w.done();
  });
  it('a 30x from the Base RPC → send fails before signing (nothing sent, no marker)', async () => {
    const w = await world({ redirect: { base: true } });
    assert.equal((await w.quote()).code, 0);
    const r = await w.run(w.sendArgs());
    assert.equal(r.code, 1, r.text); assert.equal(w.st.sent.length, 0); assert.equal(existsSync(w.quoteFile + '.sent.json'), false);
    await w.done();
  });
  it('--refund-to missing → a usage error that says it is REQUIRED (the payer\'s own address)', async () => {
    const w = await world();
    const r = await w.run(['quote', '--amount-usdc', '6', '--recipient', BEE, '--out', w.quoteFile]);
    assert.equal(r.code, 2); assert.match(r.text, /--refund-to is REQUIRED/); assert.equal(w.st.quotes.length, 0);
    await w.done();
  });
});

describe('relay-to-bee · R1 + redirect mutation twins', () => {
  const T = [
    ['xBZZ compared as a delta (not an absolute balance)', "if (a.xbzz - b.xbzz < minOut) return 'xbzz-short';", "if (a.xbzz < minOut) return 'xbzz-short';", { pre: { xbzz: 1_000_000_000_000_000_000n, xdai: 0n }, fill: { xbzz: 0n, xdai: 5n * 10n ** 17n } }],
    ['xDAI must rise', "if (a.xdai - b.xdai <= 0n) return 'xdai-flat';", "if (false) return 'xdai-flat';", { fill: { xbzz: 585_000_000_000_000_000n, xdai: 0n } }],
    ['EVERY RPC must prove it', "if (verdicts.every((x) => x === 'proven')) return 'proven';", "if (verdicts.some((x) => x === 'proven')) return 'proven';", { downAfter: 'gnosis2' }],
  ];
  for (const [name, from, to, opts] of T) {
    it(`twin without "${name}" prints done where the real tool says NOT proven`, async () => {
      const w = await world(opts); await w.quote();
      const real = await w.run(w.sendArgs());
      assert.equal(real.code, 5); assert.doesNotMatch(real.text, /done \(/);
      const w2 = await world(opts); await w2.quote();
      const mod = await twin(from, to);
      const r = await w2.run(w2.sendArgs(), { mod });
      assert.equal(r.code, 0, r.text); assert.match(r.text, /done \(/);
      await w.done(); await w2.done();
    });
  }
  it('twin without the baseline guard signs and sends while one Gnosis RPC is down', async () => {
    const w = await world({ downAlways: 'gnosis2' }); await w.quote();
    const mod = await twin("if (!before.every((r) => r.ok)) throw new RelayError(1,", 'if (false) throw new RelayError(1,');
    await w.run(w.sendArgs(), { mod });
    assert.equal(w.st.sent.length, 1);
    await w.done();
  });
  it('twin that follows redirects on the RPC sends through a 30x', async () => {
    const w = await world({ redirect: { base: true } }); await w.quote();
    const mod = await twin("body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), redirect: 'error' });", "body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });");
    const r = await w.run(w.sendArgs(), { mod });
    assert.equal(w.st.sent.length, 1, r.text);
    await w.done();
  });
});

describe('relay-to-bee · mutation twins (each rule, broken alone, lets its scenario through)', () => {
  const TWINS = [
    ['recipient (request)', 'if (lc(req.recipient) !== lc(recipient)) refuse(', 'if (false) refuse(', async (w) => { w.editQuote((q) => { delete q.response.details.recipient; }); return w.run(['send', '--quote-file', w.quoteFile, '--recipient', OTHER, '--max-usdc', '6', '--min-xbzz', '40', '--i-mean-mainnet'], { mod: w.mod }); }],
    ['recipient (Relay\'s echo)', 'if (det.recipient !== undefined && lc(det.recipient) !== lc(recipient)) refuse(', 'if (false) refuse(', async (w) => { w.editQuote((q) => { q.response.details.recipient = OTHER; }); return w.run(w.sendArgs(), { mod: w.mod }); }],
    ['byte-identical call', 'if (lc(call.data) !== expected) refuse(', 'if (false) refuse(', async (w) => { w.editQuote((q) => { const d = q.response.steps[0].items[0].data; d.data = d.data.slice(0, -1) + (d.data.endsWith('0') ? '1' : '0'); }); return w.run(w.sendArgs(), { mod: w.mod }); }],
    ['stale quote', 'if (nowMs - fetchedMs > QUOTE_MAX_AGE_MS) refuse(', 'if (false) refuse(', async (w) => { w.clock.ms += 121_000; return w.run(w.sendArgs(), { mod: w.mod }); }],
    ['--max-usdc', 'if (amount > maxUnits) refuse(', 'if (false) refuse(', async (w) => w.run(['send', '--quote-file', w.quoteFile, '--recipient', BEE, '--max-usdc', '5', '--min-xbzz', '40', '--i-mean-mainnet'], { mod: w.mod })],
    ['origin pin', 'if (Number(req.originChainId) !== PINS.baseChainId || lc(req.originCurrency) !== PINS.usdc) refuse(', 'if (false) refuse(', async (w) => { w.editQuote((q) => { q.request.originChainId = 1; }); return w.run(w.sendArgs(), { mod: w.mod }); }],
    ['destination pin', 'if (Number(req.destinationChainId) !== PINS.gnosisChainId || lc(req.destinationCurrency) !== PINS.xbzz) refuse(', 'if (false) refuse(', async (w) => { w.editQuote((q) => { q.request.destinationCurrency = OTHER; }); return w.run(w.sendArgs(), { mod: w.mod }); }],
    ['minimum out', 'if (minOut < minOutUnits) refuse(', 'if (false) refuse(', async (w) => w.run(['send', '--quote-file', w.quoteFile, '--recipient', BEE, '--max-usdc', '6', '--min-xbzz', '60', '--i-mean-mainnet'], { mod: w.mod })],
    ['double lock', "if (cmd === 'send' && !(o.iMeanMainnet === true && env.OHANA_MAINNET === '1')) refuse(", 'if (false) refuse(', async (w) => w.run(w.sendArgs(), { mod: w.mod, envOver: { ...w.env, OHANA_MAINNET: '' } })],
  ];
  for (const [name, from, to, act] of TWINS) {
    it(`twin without the ${name} rule sends what the real tool refuses`, async () => {
      const real = await world(); await real.quote(); real.clock.ms += 5_000;
      const r = await act({ ...real, mod: tool });
      assert.equal(r.code, 3, r.text); assert.equal(real.st.sent.length, 0);
      const w = await world(); await w.quote(); w.clock.ms += 5_000;
      const mod = await twin(from, to);
      const t = await act({ ...w, mod });
      assert.equal(w.st.sent.length, 1, `the twin should have sent: ${t.text}`);
      await real.done(); await w.done();
    });
  }
  it('twin without the refundTo rule sends a quote made for someone else', async () => {
    const w = await world(); await w.quote([], OTHER);
    const mod = await twin("if (lc(req.refundTo) !== lc(signer) || lc(req.recoveryAddress) !== lc(signer)) refuse(", 'if (false) refuse(');
    await w.run(w.sendArgs(), { mod });
    assert.equal(w.st.sent.length, 1);
    await w.done();
  });
  it('twin without the sent marker sends the same quote twice', async () => {
    const w = await world(); await w.quote();
    const mod = await twin('if (existsSync(marker)) refuse(', 'if (false) refuse(');
    await w.run(w.sendArgs(), { mod }); await w.run(w.sendArgs(), { mod });
    assert.equal(w.st.sent.length, 2);
    await w.done();
  });
});

// Optional, offline: the OWNER's real viem (e.g. the folder where `npm install viem` ran for the FOC SDK) signs the SYNTHETIC key against the same loopback fakes,
// and viem's own parser reads the signed bytes back. Run: OHANA_TEST_REAL_VIEM_DIR=/abs/dir node --test packages/reserve/test/relay-to-bee.test.mjs
const REAL = process.env.OHANA_TEST_REAL_VIEM_DIR;
describe('relay-to-bee · the owner\'s real viem (offline, synthetic key)', { skip: !REAL && 'set OHANA_TEST_REAL_VIEM_DIR to an owner install of viem to run this' }, () => {
  it('signs ONE EIP-1559 USDC transfer on chain 8453 that parses back byte-identical and recovers to the payer', async () => {
    const v = await tool.loadViem({ OHANA_VIEM_DIR: REAL });
    const payer = v.toAccount(KEY).address;
    const manifest = JSON.parse(readFileSync(join(REAL, 'node_modules', 'viem', 'package.json'), 'utf8'));
    const viemMain = await import(pathToFileURL(join(REAL, 'node_modules', 'viem', manifest.exports['.'].import)).href);
    const w = await world({ payer, viemDirOver: REAL });
    assert.equal((await w.quote()).code, 0);
    const r = await w.run(w.sendArgs());
    assert.equal(r.code, 0, r.text);
    assert.equal(w.st.sent.length, 1);
    const tx = viemMain.parseTransaction(w.st.sent[0]);
    assert.equal(tx.type, 'eip1559'); assert.equal(tx.chainId, 8453); assert.equal(tx.to.toLowerCase(), USDC);
    assert.equal(tx.data, transfer(DEP, 6_000_000)); assert.equal(tx.value ?? 0n, 0n); assert.equal(tx.nonce, 5); assert.equal(tx.gas, 62_500n);
    assert.equal((await viemMain.recoverTransactionAddress({ serializedTransaction: w.st.sent[0] })).toLowerCase(), payer.toLowerCase());
    assert.match(r.text, new RegExp(`basescan\\.org/tx/${viemMain.keccak256(w.st.sent[0])}`));
    await w.done();
  });
});
