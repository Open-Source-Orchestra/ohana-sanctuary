// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// Browser conformance for src/rail.js — Playwright Chromium, headless, ONE launch, loopback only (ports 18430–18439).
// Run through test/rail.browser.test.mjs, which wraps this under `flock /tmp/ohana-pw.lock` (one browser at a time, container-wide).
// The page talks to a FAKE wallet (src/demo-wallet.mjs, synthetic keys) and a MOCK facilitator; no real network, no real funds.
// Prints one line `OGR-RESULTS:<json>` with [{name, ok, detail}].
import { createRequire } from 'node:module';
import { existsSync, readFileSync, mkdtempSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createMockFacilitator } from '../../src/mock-facilitator.mjs';
import { createSyntheticSigner } from '../../src/demo-wallet.mjs';
import { decodeTransferCalldata } from '../../src/evm.mjs';
import { startServer } from '../helpers/http-server.mjs';
import { REGISTRY, forkRecipients } from '../helpers/payer.mjs';
import { signedManifest, forkOwner, owner, OHANA_FORBIDDEN } from '../helpers/synthetic.mjs';
import { pageHtml } from './page.mjs';

function loadPlaywright() {
  const dirs = [process.env.PLAYWRIGHT_DIR, ...(process.env.NODE_PATH || '').split(':'), '/usr/lib/node_modules'].filter(Boolean);
  for (const d of dirs) { try { return createRequire(d.replace(/\/?$/, '/') + 'x.js')('playwright'); } catch { /* next */ } }
  throw new Error('playwright is not installed in this container');
}
function findAxe() {
  const cands = [process.env.AXE_CORE, '/workspace/.cache/pw/node_modules/axe-core/axe.min.js', '/workspace/infinite-garden-audit/node_modules/axe-core/axe.min.js', '/workspace/hash-cafe-test-tools/node_modules/axe-core/axe.min.js'].filter(Boolean);
  return cands.find((p) => existsSync(p));
}
const { chromium } = loadPlaywright();
const AXE = findAxe();
const only = process.env.OGR_ONLY ? new RegExp(process.env.OGR_ONLY, 'i') : null;

const results = [];
const record = (name, ok, detail) => results.push({ name, ok: !!ok, detail: ok ? undefined : detail });
const assert = (cond, msg) => { if (!cond) throw new Error(msg); };

// ---- world ----------------------------------------------------------------------------------------------------------
let current = null; // the facilitator the shared server currently fronts
const facade = { supported: (...a) => current.supported(...a), verify: (...a) => current.verify(...a), settle: (...a) => current.settle(...a) };
// Mutation mode: OGR_MUTANT='{"files":{"src/rail.js":[[search,replace],…],"src/registry.mjs":[…]}}' (or the older '{"patches":[…]}' = rail.js only)
// serves deliberately WEAKENED copies of the package's own files, so the wrapper test can prove that the scenarios guarding each safety
// property really fail when the guard is gone. Every patch must match exactly once (a refactor cannot leave a guard silently untested).
const overrides = {};
function patchedSource(file, patches) {
  let src = readFileSync(new URL('../../' + file, import.meta.url), 'utf8');
  for (const [search, replace] of patches) {
    const n = src.split(search).length - 1;
    if (n !== 1) { console.log('OGR-MUTANT-ERROR:patch matched ' + n + ' times in ' + file + ': ' + search.slice(0, 80)); process.exit(0); }
    src = src.replace(search, () => replace);
  }
  return src;
}
if (process.env.OGR_MUTANT) {
  const m = JSON.parse(process.env.OGR_MUTANT);
  for (const [file, patches] of Object.entries(m.files || { 'src/rail.js': m.patches })) overrides['/pkg/' + file] = patchedSource(file, patches);
}
const served = { manifest: null, registry: null };
// the frames-gift-v2 PROPOSAL: apply the patch to the pristine frames-main (v0.1.12) fixture in a temp dir, serve the result
function patchedFramesGift() {
  if (process.env.OGR_PIECE_FILE) return readFileSync(process.env.OGR_PIECE_FILE, 'utf8');   // test seam: serve ANOTHER version of the piece (how "fails on the old code" is shown)
  const dir = mkdtempSync(join(tmpdir(), 'ogr-frames-'));
  try {
    mkdirSync(join(dir, 'src/pieces'), { recursive: true });
    writeFileSync(join(dir, 'src/pieces/gift.js'), readFileSync(new URL('../fixtures/frames/gift.v0.1.12.js', import.meta.url)));
    const r = spawnSync('patch', ['-p1', '-s', '-i', new URL('../../proposals/frames-gift-v2.patch', import.meta.url).pathname], { cwd: dir, encoding: 'utf8' });
    if (r.status !== 0) throw new Error('the proposal patch does not apply: ' + r.stdout + r.stderr);
    return readFileSync(join(dir, 'src/pieces/gift.js'), 'utf8');
  } finally { rmSync(dir, { recursive: true, force: true }); }
}
const served2 = { manifest: null, registry: null };
// GIFT-7: the README's OWN mount() snippet is the test input — its URLs are served where a page that copied it would expect them
const readmeMount = /mount\(\{([^}]*)\}\)/.exec(readFileSync(new URL('../../README.md', import.meta.url), 'utf8'));
const readmeUrls = readmeMount ? { registry: (/registryUrl:\s*'([^']+)'/.exec(readmeMount[1]) || [])[1], wallets: (/walletsUrl:\s*'([^']+)'/.exec(readmeMount[1]) || [])[1] } : null;
const pathOf = (u) => new URL(u, 'http://127.0.0.1/page').pathname;
const readmeRoutes = readmeUrls && readmeUrls.registry && readmeUrls.wallets ? { [pathOf(readmeUrls.registry)]: () => JSON.stringify(served.registry), [pathOf(readmeUrls.wallets)]: () => JSON.stringify(served.manifest) } : {};
const server = await startServer({ facilitator: facade, pageHtml, overrides, routes: { ...readmeRoutes, '/artist.json': () => JSON.stringify(served.manifest), '/registry.json': () => JSON.stringify(served.registry), '/proposal/gift.patched.js': () => patchedFramesGift() } });
const ORIGIN = server.origin;
// the ORIGINATOR: another origin that serves its own signed artist.json, its registry and the REAL rail.js — with CORS, as a generous parent would
const server2 = await startServer({ facilitator: facade, pageHtml, cors: true, routes: { '/artist.json': () => JSON.stringify(served2.manifest), '/registry.json': () => JSON.stringify(served2.registry) } });
const ORIGIN2 = server2.origin;
const PAYER = createSyntheticSigner('browser suite payer');
const OWNER = forkOwner();
const clone = (o) => JSON.parse(JSON.stringify(o));
const row = (reg, id) => reg.chains.find((c) => c.caip2 === id);

function testRegistry() {
  const reg = clone(REGISTRY);
  row(reg, 'eip155:8453').facilitators[0].url = `${ORIGIN}/facilitator`;
  row(reg, 'eip155:8453').facilitators[0].versions = [2];       // the page speaks x402 v2 to the mock
  delete row(reg, 'eip155:8453').facilitators[0].v1_network;
  return reg;
}
const BASE = 'eip155:8453';
const baseTok = () => row(REGISTRY, BASE).tokens[0];
const opTok = () => row(REGISTRY, 'eip155:10').tokens[0];

function walletChains(reg, { balance = '5000000n', tokenOverrides = {} } = {}) {
  const chains = {};
  for (const r of reg.chains.filter((c) => c.chain_id && !c.testnet)) {
    const tokens = {};
    for (const t of r.tokens.filter((x) => x.verified_at)) {
      tokens[t.address] = { symbol: t.symbol, name: t.name || t.checks.name, decimals: t.decimals, version: t.eip712 ? t.eip712.version : '2', domainName: t.eip712 ? t.eip712.name : t.name, supply: '100000000000000n', balances: { [PAYER.address]: balance }, ...(tokenOverrides[r.caip2] || {}) };
    }
    chains[r.chain_id] = { name: r.name, nativeBalance: '5000000000000000000n', tokens };
  }
  return chains;
}

function baseCase(over = {}) {
  const reg = over.registry || testRegistry();
  const manifest = over.wallets !== undefined ? over.wallets : signedManifest({ signer: OWNER, origin: ORIGIN, artist: 'Fork Artist' });
  return {
    signerSeed: PAYER.address && 'browser suite payer',
    chainId: 8453,
    chains: walletChains(reg, over.walletOpts),
    behavior: {},
    registry: reg,
    wallets: manifest,
    mountOptions: { },
    ...over,
    registry: reg,
    wallets: manifest,
  };
}
const recipient = () => OWNER.address;

// `weakened`: { 'src/registry.mjs': [[search, replace]] } — serve a deliberately weakened copy of ONE file for THIS scenario only (a second-layer test:
// "even if the first guard let it through, the next one still holds"). The real files are served again afterwards.
async function scenario(name, cfg, fn, { viewport = { width: 1280, height: 800 }, weakened = null } = {}) {
  if (only && !only.test(name)) return;
  const saved = {};
  for (const [file, patches] of Object.entries(weakened || {})) { const key = '/pkg/' + file; saved[key] = overrides[key]; overrides[key] = patchedSource(file, patches); }
  try { await scenarioBody(name, cfg, fn, viewport); } finally { for (const [key, was] of Object.entries(saved)) { if (was === undefined) delete overrides[key]; else overrides[key] = was; } }
}
async function scenarioBody(name, cfg, fn, viewport) {
  current = createMockFacilitator({ registry: REGISTRY, now: () => Date.now() });
  const fac = current;
  fac.fund(BASE, baseTok().address, PAYER.address, 5_000_000n);
  served.manifest = cfg.wallets; served.registry = cfg.registry;
  served2.manifest = cfg.served2 ? cfg.served2.manifest : null; served2.registry = cfg.served2 ? cfg.served2.registry : null; server2.log.length = 0;
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  const reqs = [];
  const errors = [];
  page.on('request', (r) => reqs.push({ url: r.url(), type: r.resourceType(), method: r.method() }));
  page.on('pageerror', (e) => errors.push(String(e && e.message)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.addInitScript({ content: 'window.__CASE__ = ' + JSON.stringify(cfg) });
  try {
    await page.goto(ORIGIN + '/page');
    await page.waitForFunction(() => window.__ready === true, null, { timeout: 15000 });
    const detail = await fn({ page, reqs, errors, fac, cfg });
    record(name, detail === undefined || detail === true, detail);
  } catch (e) {
    record(name, false, String((e && e.message) || e).split('\n').slice(0, 4).join(' ⏎ ').slice(0, 700) + (errors.length ? ' | page errors: ' + errors.slice(0, 3).join(' ; ').slice(0, 400) : ''));
  } finally {
    await ctx.close();
  }
}

// ---- page helpers ----------------------------------------------------------------------------------------------------
const stateOf = (page) => page.evaluate(() => { const h = document.querySelector('[data-ogr-host]'); const c = h && h.shadowRoot.querySelector('.card'); return c ? c.getAttribute('data-state') : null; });
const waitState = (page, st, timeout = 8000) => page.waitForFunction((s) => { const h = document.querySelector('[data-ogr-host]'); const c = h && h.shadowRoot.querySelector('.card'); return c && c.getAttribute('data-state') === s; }, st, { timeout });
const cardText = (page) => page.evaluate(() => { const h = document.querySelector('[data-ogr-host]'); return h ? h.shadowRoot.querySelector('.card').innerText : ''; });
const walletCalls = (page) => page.evaluate(() => (window.__wallet ? window.__wallet.calls.map((c) => c.method) : null));
const walletSent = (page) => page.evaluate(() => window.__wallet.sent);
const walletSigned = (page) => page.evaluate(() => window.__wallet.signed);
const events = (page, type) => page.evaluate((t) => window.__events.filter((e) => !t || e.type === t), type);
async function openCard(page, st = 'intro') { await page.click('#give'); await waitState(page, st); }
async function give(page) { await page.locator('[data-testid=give]').click(); await waitState(page, 'form'); }
async function pickChain(page, id) { await page.locator('[data-testid=chain]').selectOption(id); }
async function send(page) { await page.locator('[data-testid=send]').click(); }
async function settleOutcome(page) { await page.waitForFunction(() => { const h = document.querySelector('[data-ogr-host]'); const c = h && h.shadowRoot.querySelector('.card'); if (!c) return false; return c.getAttribute('data-state') === 'done' || (c.getAttribute('data-state') === 'form' && c.querySelector('.alert').textContent.length > 0); }, null, { timeout: 12000 }); }
const alertText = (page) => page.evaluate(() => document.querySelector('[data-ogr-host]').shadowRoot.querySelector('.alert').textContent);
const routeIds = (page) => page.evaluate(() => [...document.querySelector('[data-ogr-host]').shadowRoot.querySelectorAll('input[name=ogr-route]')].map((i) => i.value));
const chainOptions = (page) => page.evaluate(() => [...document.querySelector('[data-ogr-host]').shadowRoot.querySelectorAll('[data-testid=chain] option')].map((o) => o.value));
const noForbidden = (s) => OHANA_FORBIDDEN.every((f) => !s.toLowerCase().includes(f.toLowerCase()));

// ---------------------------------------------------------------------------------------------------------------------
const browser = await chromium.launch({ headless: true });
try {
  // ---- 1 · nothing connects until you act (L10) ------------------------------------------------------------------
  await scenario('NO NETWORK, NO WALLET CALL, NO STORAGE before the first tap', baseCase(), async ({ page, reqs }) => {
    const loaded = reqs.length;
    await page.waitForTimeout(900);
    assert(reqs.length === loaded, `requests appeared after load with no tap: ${JSON.stringify(reqs.slice(loaded))}`);
    const urls = reqs.map((r) => new URL(r.url).pathname);
    assert(urls.includes('/pkg/src/rail.js'), 'rail.js was loaded');
    for (const lazy of ['/pkg/src/rail-core.mjs', '/pkg/src/plan.mjs', '/pkg/src/registry.mjs', '/pkg/src/x402.mjs']) assert(!urls.includes(lazy), `${lazy} must not load before the tap`);
    assert(!urls.some((u) => u.startsWith('/facilitator')), 'no facilitator call before the tap');
    assert(reqs.every((r) => r.url.startsWith(ORIGIN)), 'no third-party host was contacted');
    assert((await walletCalls(page)).length === 0, 'the wallet was not asked anything: ' + (await walletCalls(page)));
    assert(await page.evaluate(() => !document.querySelector('[data-ogr-host]')), 'no UI of ours is on the page while closed');
    assert(await page.evaluate(() => localStorage.length === 0 && sessionStorage.length === 0 && document.cookie === ''), 'no storage, no cookies');
    // …and after the tap the core arrives (lazy) but still no wallet call until "Give"
    await openCard(page);
    const after = (await page.evaluate(() => performance.getEntriesByType('resource').map((e) => new URL(e.name).pathname)));
    assert(after.includes('/pkg/src/rail-core.mjs'), 'the core loads at the first tap');
    assert((await walletCalls(page)).length === 0, 'opening the card still asks the wallet nothing');
    assert(!(await page.evaluate(() => performance.getEntriesByType('resource').some((e) => e.name.includes('/facilitator')))), 'still no facilitator call');
  });

  // ---- 2 · x402 EIP-3009 on a live chain --------------------------------------------------------------------------
  await scenario('x402 EIP-3009 gas-free route on a `live` chain: sign → verify → settle → receipt', baseCase({ mountOptions: { demo: true } }), async ({ page, fac, errors }) => {
    await openCard(page);
    assert(/signed by its owner/.test(await cardText(page)), 'owner-signed proof is shown');
    assert((await page.locator('[data-testid=recipient]').innerText()) === recipient(), 'the recipient is the OWNER\'s verified address');
    await give(page);
    assert((await routeIds(page))[0] === 'x402', 'x402 is the first route on a live chain: ' + (await routeIds(page)));
    assert((await chainOptions(page)).includes(BASE) && !(await chainOptions(page)).some((k) => /Sepolia/i.test(k)), 'mainnets only');
    await page.locator('[data-amount="0.10"]').click();
    assert(/You send 0\.1 USDC on Base to 0x/.test(await page.locator('[data-testid=review]').innerText()), 'review: ' + (await page.locator('[data-testid=review]').innerText()));
    await send(page);
    await waitState(page, 'done');
    const calls = await walletCalls(page);
    for (const m of ['eth_requestAccounts', 'eth_chainId', 'eth_getCode', 'eth_call', 'eth_signTypedData_v4']) assert(calls.includes(m), 'wallet was asked ' + m);
    assert(!calls.includes('eth_sendTransaction'), 'no transaction is sent on the gas-free route');
    const signed = (await walletSigned(page))[0].typed;
    assert(signed.primaryType === 'TransferWithAuthorization' && signed.message.to.toLowerCase() === recipient().toLowerCase() && signed.message.value === '100000' && signed.message.from === PAYER.address, 'typed data: ' + JSON.stringify(signed.message));
    assert(signed.domain.chainId === 8453 && signed.domain.verifyingContract === baseTok().address && signed.domain.name === 'USD Coin' && signed.domain.version === '2', 'EIP-712 domain is the registry\'s');
    assert(/^0x[0-9a-f]{64}$/.test(signed.message.nonce) && Number(signed.message.validBefore) - Date.now() / 1000 < 320, 'fresh 32-byte nonce, short validity');
    const s = fac.settlements();
    assert(s.length === 1 && s[0].payTo.toLowerCase() === recipient().toLowerCase() && s[0].amount === 100000n, 'one settlement of 100000 to the owner');
    assert(fac.balanceOf(BASE, baseTok().address, recipient()) === 100000n, 'the owner\'s (mock) balance moved');
    const ev = await events(page, 'gift:sent');
    assert(ev.length === 1 && ev[0].detail.network === BASE && ev[0].detail.route === 'x402' && ev[0].detail.amount === '0.1' && ev[0].detail.demo === true && ev[0].detail.tx.startsWith('0x6d6f636b'), 'gift:sent ' + JSON.stringify(ev));
    assert(/demo|not a real transaction/i.test(await cardText(page)), 'a mock settlement is labelled as a demo, with no explorer link');
    assert(errors.length === 0, 'page errors: ' + errors.join(' | '));
    assert(await page.evaluate(() => localStorage.length === 0 && sessionStorage.length === 0 && document.cookie === ''), 'still no storage');
  });

  // ---- 3 · direct ERC-20 transfer ---------------------------------------------------------------------------------
  await scenario('direct ERC-20 route on a verified-direct chain (no facilitator, you pay gas)', baseCase({ chainId: 10 }), async ({ page, fac }) => {
    await openCard(page); await give(page);
    assert((await chainOptions(page)).includes('eip155:10'), 'OP Mainnet is offered');
    const ids = await routeIds(page);
    assert(ids[0] === 'erc20' && !ids.includes('x402'), 'OP: erc20 first, no x402 (no live facilitator): ' + ids);
    await page.locator('[data-amount="0.01"]').click();
    await send(page); await waitState(page, 'done');
    const sent = await walletSent(page);
    assert(sent.length === 1 && sent[0].tx.to.toLowerCase() === opTok().address.toLowerCase(), 'one tx to the token contract');
    const dec = decodeTransferCalldata(sent[0].tx.data);
    assert(dec && dec.to === recipient().toLowerCase() && dec.amount === 10000n, 'calldata = transfer(owner, 10000): ' + sent[0].tx.data);
    assert(!sent[0].tx.value, 'no native value on a token transfer');
    assert((await walletSigned(page)).length === 0, 'nothing was signed');
    assert(fac.settlements().length === 0, 'the facilitator was not involved');
    const ev = (await events(page, 'gift:sent'))[0].detail;
    assert(ev.route === 'erc20' && ev.network === 'eip155:10' && /^0x[0-9a-f]{64}$/.test(ev.tx), 'gift:sent ' + JSON.stringify(ev));
    assert(/See the receipt/.test(await cardText(page)), 'a real chain gets an explorer receipt link');
    const href = await page.evaluate(() => document.querySelector('[data-ogr-host]').shadowRoot.querySelector('a[target=_blank]').href);
    assert(href.startsWith('https://optimistic.etherscan.io/tx/0x'), 'explorer link from the registry: ' + href);
  });

  // ---- 3b · GIFT-9 (PAʻA 28 Nov): the done screen's honesty — the integrator's `demo`, and what a payment service may say about itself ----------
  const doneGift = async (page) => { await openCard(page); await give(page); await page.locator('[data-amount="0.10"]').click(); await send(page); await waitState(page, 'done'); };
  const linksOnCard = (page) => page.evaluate(() => [...document.querySelector('[data-ogr-host]').shadowRoot.querySelectorAll('a[href]')].map((a) => a.href));
  await scenario('GIFT-9 `demo:true` is the integrator\'s label and covers EVERY route: a direct transfer in demo mode says so and links to no explorer', baseCase({ chainId: 10, mountOptions: { demo: true } }), async ({ page }) => {
    await openCard(page); await give(page);
    await page.locator('[data-amount="0.01"]').click();
    await send(page); await waitState(page, 'done');
    const t = await cardText(page);
    assert(/This was a demo: nothing real moved/.test(t), t.slice(0, 300));
    assert((await linksOnCard(page)).length === 0, 'no receipt link to a made-up hash: ' + (await linksOnCard(page)));
    const ev = (await events(page, 'gift:sent'))[0].detail;
    assert(ev.demo === true && ev.route === 'erc20' && /^0x[0-9a-f]{64}$/.test(ev.tx), JSON.stringify(ev));
  });
  await scenario('GIFT-9 a payment service that says `mock:true` is believed only about itself: "a test settlement", never "nothing real moved", and no receipt link', baseCase(), async ({ page }) => {
    await doneGift(page);
    const t = await cardText(page);
    assert(/reported a test settlement/.test(t) && !/nothing real moved/.test(t), t.slice(0, 400));
    assert((await linksOnCard(page)).length === 0, 'no receipt link');
    const ev = (await events(page, 'gift:sent'))[0].detail;
    assert(ev.demo === false && ev.mock === true, JSON.stringify(ev));
  });
  await scenario('GIFT-9 a payment service cannot put its own text into a link, an event or the page: a `transaction` that is not exactly 64 hex digits is dropped', baseCase(), async ({ page, fac }) => {
    const settle = fac.settle.bind(fac);
    const evil = '"><img src=x onerror=alert(1)>';
    fac.settle = async (...a) => ({ ...(await settle(...a)), transaction: evil, mock: false });
    await doneGift(page);
    const ev = (await events(page, 'gift:sent'))[0].detail;
    assert(ev.tx === null && /^0x[0-9a-f]{64}$/.test(ev.payload_hash || ''), 'the event carries a hash or nothing: ' + JSON.stringify(ev));
    assert(!JSON.stringify(ev).includes('onerror'), 'none of the service\'s text reaches the event');
    assert((await linksOnCard(page)).length === 0, 'no link built from it');
    assert(!/onerror|<img/i.test(await page.evaluate(() => document.querySelector('[data-ogr-host]').shadowRoot.innerHTML)), 'nor the markup');
  });
  await scenario('GIFT-9 a real-looking settlement (64 hex, not a mock) gets the registry\'s explorer link and carries the hash in the event (the control)', baseCase(), async ({ page, fac }) => {
    const settle = fac.settle.bind(fac);
    const hash = '0x' + 'ab'.repeat(32);
    fac.settle = async (...a) => ({ ...(await settle(...a)), transaction: hash, mock: false });
    await doneGift(page);
    assert((await linksOnCard(page)).join() === 'https://basescan.org/tx/' + hash, 'link: ' + (await linksOnCard(page)));
    const ev = (await events(page, 'gift:sent'))[0].detail;
    assert(ev.tx === hash && ev.mock === false && ev.demo === false && ev.payload_hash === null, JSON.stringify(ev));
    assert(!/demo|test settlement/i.test(await cardText(page)), 'no demo wording on a real settlement');
  });

  // ---- 4 · native gift on a chain NOT in the registry --------------------------------------------------------------
  await scenario('native gift on a chain that is NOT in the registry (universal fallback), no invented price', baseCase({ chainId: 7000 }), async ({ page }) => {
    await openCard(page); await give(page);
    const opts = await chainOptions(page);
    assert(opts.includes('__current__'), 'the "chain my wallet is on" entry exists: ' + opts);
    assert((await page.locator('[data-testid=chain]').inputValue()) === '__current__', 'and it is preselected');
    assert((await routeIds(page)).join() === 'native', 'only the native route: ' + (await routeIds(page)));
    const t = await cardText(page);
    assert(/No price source is configured/.test(t) && !/\$\d/.test(t), 'no dollar figure and no invented price: ' + t.slice(0, 400));
    assert((await page.locator('[data-testid=send]').isDisabled()), 'Send is disabled until an amount is typed');
    await page.locator('[data-testid=custom]').fill('0.001');
    await send(page); await waitState(page, 'done');
    const sent = await walletSent(page);
    assert(sent.length === 1 && sent[0].chainId === 7000 && sent[0].tx.to.toLowerCase() === recipient().toLowerCase() && sent[0].tx.value === '0x' + (10n ** 15n).toString(16) && !sent[0].tx.data, 'native tx: ' + JSON.stringify(sent[0]));
    assert(!(await walletCalls(page)).includes('wallet_switchEthereumChain'), 'never switches the visitor\'s chain for the fallback');
    const ev = (await events(page, 'gift:sent'))[0].detail;
    assert(ev.network === 'eip155:7000' && ev.route === 'native' && ev.amount === '0.001', JSON.stringify(ev));
  });

  // ---- 5 · token mismatch refusals --------------------------------------------------------------------------------
  const mismatches = [
    ['wrong symbol', { symbol: 'FAKE' }, /symbol FAKE instead of USDC/],
    ['wrong decimals', { decimals: 18 }, /18 decimals instead of 6/],
    ['no contract at the address', { code: '0x' }, /no contract at that address/],
    ['different EIP-712 domain separator', { domainSeparator: '0x' + 'ab'.repeat(32) }, /signing domain differs/],
    ['zero supply', { supply: '0n' }, /no supply/],
  ];
  for (const [label, override, expect] of mismatches) {
    await scenario(`TOKEN MISMATCH refused before any signature or transfer: ${label}`, baseCase({ walletOpts: { tokenOverrides: { [BASE]: override } } }), async ({ page, fac }) => {
      await openCard(page); await give(page); await send(page); await settleOutcome(page);
      const a = await alertText(page);
      assert(expect.test(a) && /Nothing was sent/.test(a), 'refusal text: ' + a);
      assert((await walletSigned(page)).length === 0 && (await walletSent(page)).length === 0, 'no signature, no transaction');
      assert(fac.settlements().length === 0 && (await events(page, 'gift:sent')).length === 0, 'no settlement, no gift:sent');
      assert(!(await page.evaluate(() => performance.getEntriesByType('resource').some((e) => e.name.includes('/facilitator')))), 'the facilitator was never contacted');
    });
  }

  // ---- 6 · wrong chain -------------------------------------------------------------------------------------------
  await scenario('WRONG CHAIN refused: the wallet says "ok" to a switch but stays on another chain', baseCase({ chainId: 10, behavior: { ignoreSwitch: true } }), async ({ page }) => {
    await openCard(page); await give(page);
    await pickChain(page, BASE);
    await send(page); await settleOutcome(page);
    const a = await alertText(page);
    assert(/Your wallet is on chain 10, not 8453\. Nothing was sent/.test(a), a);
    assert((await walletSigned(page)).length === 0 && (await walletSent(page)).length === 0, 'nothing signed or sent');
    assert((await walletCalls(page)).includes('wallet_switchEthereumChain'), 'it did ask the wallet to switch');
  });
  await scenario('chain switching works: the page asks the wallet to switch, re-reads the chain, then proceeds', baseCase({ chainId: 10 }), async ({ page, fac }) => {
    await openCard(page); await give(page); await pickChain(page, BASE);
    await send(page); await waitState(page, 'done');
    const calls = await page.evaluate(() => window.__wallet.calls.filter((c) => c.method === 'wallet_switchEthereumChain'));
    assert(calls.length === 1 && calls[0].params[0].chainId === '0x2105', 'switch to Base requested');
    assert(fac.settlements().length === 1, 'then the x402 gift settled');
  });
  await scenario('wallet that does not know the chain: wallet_addEthereumChain with the REGISTRY\'s params', baseCase({ chainId: 10, chains: { 10: { name: 'OP', nativeBalance: '1000000000000000000n', tokens: {} } } }), async ({ page }) => {
    await openCard(page); await give(page); await pickChain(page, 'eip155:8453');
    await send(page); await settleOutcome(page);
    const added = await page.evaluate(() => window.__wallet.added);
    assert(added.length === 1 && added[0].chainId === '0x2105' && added[0].chainName === 'Base' && added[0].rpcUrls[0] === 'https://mainnet.base.org' && added[0].blockExplorerUrls[0] === 'https://basescan.org', JSON.stringify(added));
  });

  // ---- 7 · user rejects --------------------------------------------------------------------------------------------
  await scenario('USER REJECT at the signature: plain sentence, nothing sent, no gift:sent, can retry', baseCase({ behavior: { rejectSign: true } }), async ({ page, fac }) => {
    await openCard(page); await give(page); await send(page); await settleOutcome(page);
    assert(/You declined in your wallet\. Nothing was sent\./.test(await alertText(page)), await alertText(page));
    assert(fac.settlements().length === 0 && (await events(page, 'gift:sent')).length === 0, 'no settlement/no event');
    assert(await page.locator('[data-testid=send]').isEnabled(), 'Send is available again');
    assert((await events(page, 'gift:refused')).length === 1, 'gift:refused is emitted');
  });
  await scenario('USER REJECT at the transaction (direct route)', baseCase({ chainId: 10, behavior: { rejectSend: true } }), async ({ page }) => {
    await openCard(page); await give(page); await send(page); await settleOutcome(page);
    assert(/declined/.test(await alertText(page)) && (await walletSent(page)).length === 0, await alertText(page));
  });
  await scenario('USER REJECT at connect', baseCase({ behavior: { rejectConnect: true } }), async ({ page }) => {
    await openCard(page);
    await page.locator('[data-testid=give]').click();
    await page.waitForFunction(() => document.querySelector('[data-ogr-host]').shadowRoot.querySelector('.alert').textContent.length > 0);
    assert(/declined/.test(await alertText(page)), await alertText(page));
    assert((await stateOf(page)) === 'intro', 'back to the start');
    assert((await walletCalls(page)).join() === 'eth_requestAccounts', 'the only wallet call was the connect: ' + (await walletCalls(page)));
  });

  await scenario('NO ACCOUNT: a wallet that connects but returns no account is a plain refusal, not an exception', baseCase({ behavior: { noAccounts: true } }), async ({ page }) => {
    await openCard(page);
    await page.locator('[data-testid=give]').click();
    await page.waitForFunction(() => document.querySelector('[data-ogr-host]').shadowRoot.querySelector('.alert').textContent.length > 0);
    assert(/did not return an account\. Nothing was sent/.test(await alertText(page)), await alertText(page));
    assert((await stateOf(page)) === 'intro', 'back to the start');
  });
  await scenario('STALE CHAIN: the wallet moved without announcing it — the "chain my wallet is on" gift is NOT sent; the form is refreshed', baseCase({ chainId: 7000 }), async ({ page }) => {
    await openCard(page); await give(page);
    await page.locator('[data-testid=custom]').fill('0.001');
    await page.evaluate(() => window.__wallet.moveChainSilently(7001));   // no chainChanged event
    await send(page); await settleOutcome(page);
    const a = await alertText(page);
    assert(/Your wallet is now on chain 7001\. Please review and send again\. Nothing was sent/.test(a), a);
    assert((await walletSent(page)).length === 0, 'nothing was sent');
    assert(/chain 7001/.test(await page.locator('[data-testid=chain]').innerText()), 'the chain picker shows the chain the wallet is really on');
  });

  // ---- 7b · GIFT-4 (PAʻA 28 Nov): the chain is a moving target — re-read it right before anything is signed or sent, and name it in the transaction ----
  await scenario('GIFT-4 the chain is re-read right before signing: a wallet that moved during the token checks is never even asked to sign', baseCase({ behavior: { moveAfter: { method: 'eth_call', sig: 'balanceOf', to: 10 } } }), async ({ page, fac }) => {
    await openCard(page); await give(page);
    await page.locator('[data-amount="0.10"]').click();
    await send(page); await settleOutcome(page);
    const calls = await walletCalls(page);
    assert(!calls.includes('eth_signTypedData_v4'), 'the wallet was asked to sign on the wrong chain: ' + calls.join());
    const a = await alertText(page);
    assert(/Your wallet is on chain 10, not 8453\. Nothing was sent/.test(a), a);
    assert((await walletSigned(page)).length === 0 && fac.settlements().length === 0 && (await events(page, 'gift:sent')).length === 0, 'nothing signed, nothing settled, no gift:sent');
    assert((await events(page, 'gift:refused')).length === 1, 'the refusal is announced');
  });
  await scenario('GIFT-4 a chain that flapped A→B→A while the checks ran is refused too (the wallet announced it; the final read alone would look fine)', baseCase({ behavior: { flapAfter: { method: 'eth_call', sig: 'balanceOf', to: 10 } } }), async ({ page }) => {
    await openCard(page); await give(page);
    await page.locator('[data-amount="0.10"]').click();
    await send(page); await settleOutcome(page);
    assert(!(await walletCalls(page)).includes('eth_signTypedData_v4'), 'no signature was requested after the chain changed under the checks');
    const a = await alertText(page);
    assert(/changed chain while the gift was being prepared\. Please review and send again\. Nothing was sent/.test(a), a);
    assert((await page.evaluate(() => window.__wallet.chainId)) === 8453, 'the wallet really is back on the chosen chain (so only the announcement caught it)');
  });
  for (const [route, label] of [['erc20', 'a token transfer'], ['native', 'a native transfer']]) {
    await scenario(`GIFT-4 ${label} names its chain (chainId in the transaction), so a wallet that moved at the last moment refuses instead of sending on the wrong chain`, baseCase({ chainId: 10, behavior: { moveBefore: { method: 'eth_sendTransaction', to: 1 } } }), async ({ page }) => {
      await openCard(page); await give(page);
      await pickChain(page, 'eip155:10');
      await page.locator(`input[name=ogr-route][value=${route}]`).check();
      if (route === 'native') await page.locator('[data-testid=custom]').fill('0.001'); else await page.locator('[data-amount="0.01"]').click();
      await send(page); await settleOutcome(page);
      const txCalls = await page.evaluate(() => window.__wallet.calls.filter((c) => c.method === 'eth_sendTransaction').map((c) => c.params[0]));
      assert(txCalls.length === 1 && txCalls[0].chainId === '0xa', 'the transaction carries its chain: ' + JSON.stringify(txCalls));
      assert((await walletSent(page)).length === 0, 'the wallet refused the mismatch — nothing was sent on chain 1');
      assert((await events(page, 'gift:sent')).length === 0 && /Nothing was sent/.test(await alertText(page)), await alertText(page));
    });
  }

  // ---- 8 · replay --------------------------------------------------------------------------------------------------
  await scenario('REPLAY refused: a repeated authorization nonce is refused by the facilitator, and the page shows it plainly', baseCase({ fixedNonce: true }), async ({ page, fac }) => {
    // the same 32-byte nonce the page will draw has already been spent for this payer
    fac.spend(BASE, baseTok().address, PAYER.address, '0x' + '07'.repeat(32));
    await openCard(page); await give(page); await send(page); await settleOutcome(page);
    const a = await alertText(page);
    assert(/already used/.test(a) && /Nothing was sent/.test(a), a);
    assert(fac.settlements().length === 0 && (await events(page, 'gift:sent')).length === 0, 'nothing settled, no event');
    assert((await walletSigned(page)).length === 1, 'the wallet signed once (a signature is not a payment)');
  });
  await scenario('every gift draws a FRESH nonce (two gifts, two different authorizations)', baseCase({ mountOptions: { demo: true } }), async ({ page, fac }) => {
    for (let i = 0; i < 2; i++) {
      await openCard(page); await give(page); await send(page); await waitState(page, 'done');
      await page.locator('.nonexistent').count(); // keep Playwright quiet
      await page.evaluate(() => document.querySelector('[data-ogr-host]').shadowRoot.querySelector('.card').querySelectorAll('button')[1].click());
      await page.waitForFunction(() => !document.querySelector('[data-ogr-host]'));
    }
    const nonces = (await walletSigned(page)).map((s) => s.typed.message.nonce);
    assert(nonces.length === 2 && nonces[0] !== nonces[1], 'distinct nonces: ' + nonces);
    assert(fac.settlements().length === 2, 'both settled');
  });

  // ---- 9 · L21: forks pay themselves ------------------------------------------------------------------------------
  await scenario('L21: no wallets given ⇒ mount refuses, the anchor does nothing, no wallet call', baseCase({ wallets: null }), async ({ page }) => {
    const m = await page.evaluate(() => ({ mounted: window.__rail.mounted, reason: window.__rail.reason }));
    assert(m.mounted === false && m.reason === 'no-wallets', JSON.stringify(m));
    await page.click('#give');
    await page.waitForTimeout(250);
    assert(await page.evaluate(() => !document.querySelector('[data-ogr-host]')), 'no card');
    assert((await walletCalls(page)).length === 0, 'no wallet call');
  });
  const tampered = signedManifest({ signer: OWNER, origin: ORIGIN, artist: 'Fork Artist' });
  const refusedCases = [
    ['a tampered signature', { ...tampered, signature: '0x' + '11'.repeat(65) }],
    ['a manifest signed for ANOTHER site', signedManifest({ signer: OWNER, origin: 'https://elsewhere.example', artist: 'Fork Artist' })],
    ['a wallet swapped after signing', { ...tampered, wallets: { evm: createSyntheticSigner('thief').address } }],
    ['an edited statement', { ...tampered, statement: tampered.statement.replace('Fork Artist', 'Fork Artisx') }],
  ];
  for (const [label, wallets] of refusedCases) {
    await scenario(`L21: ${label} ⇒ "awaiting the owner's wallet", no pay controls, no wallet calls`, baseCase({ wallets }), async ({ page }) => {
      await openCard(page, 'refused');
      assert((await stateOf(page)) === 'refused', 'refused state');
      const t = await cardText(page);
      assert(/Awaiting the owner's wallet/.test(t), t.slice(0, 200));
      assert((await page.locator('[data-testid=give]').count()) === 0 && (await page.locator('[data-testid=send]').count()) === 0 && (await page.locator('[data-testid=recipient]').count()) === 0, 'no Give, no Send, no address shown');
      assert(!t.includes(wallets.wallets.evm), 'the unverified address is never displayed');
      assert((await walletCalls(page)).length === 0, 'the wallet was not touched');
    });
  }
  await scenario('L21: nothing of the ʻohana appears in the card, the page, or the typed data for a fork', baseCase(), async ({ page }) => {
    await openCard(page); await give(page); await send(page); await waitState(page, 'done');
    const everything = await page.evaluate(() => document.documentElement.outerHTML + document.querySelector('[data-ogr-host]').shadowRoot.innerHTML + JSON.stringify(window.__wallet.signed));
    assert(noForbidden(everything), 'the ʻohana wallet/ENS name leaked into a fork');
    const src = await page.evaluate(async () => (await (await fetch('/pkg/src/rail.js')).text()));
    assert(noForbidden(src), 'rail.js has no hard-wired wallet');
  });
  await scenario('registry with a corrupted token address (bad checksum) ⇒ the card offers nothing', baseCase({ registry: (() => { const r = testRegistry(); row(r, BASE).tokens[0].address = row(r, BASE).tokens[0].address.toLowerCase(); return r; })() }), async ({ page }) => {
    await openCard(page, 'refused');
    assert((await stateOf(page)) === 'refused' && /failed its own checks/.test(await cardText(page)), await cardText(page));
    assert((await page.locator('[data-testid=give]').count()) === 0, 'no Give');
  });

  // ---- 9a · GIFT-3 / GIFT-5 / GIFT-7 (PAʻA 28 Nov) ----------------------------------------------------------------------------------------
  const with18 = (decimals) => { const r = testRegistry(); row(r, 'eip155:10').native.decimals = decimals; return r; };
  await scenario('GIFT-3 a registry row that gives an EVM chain 20 native decimals is refused (the card would show 0.01 and ask the wallet for 1): the card offers nothing', baseCase({ registry: with18(20) }), async ({ page }) => {
    await openCard(page, 'refused');
    assert(/failed its own checks/.test(await cardText(page)), await cardText(page));
    assert((await page.locator('[data-testid=give]').count()) === 0 && (await walletCalls(page)).length === 0, 'no Give, wallet untouched');
  });
  await scenario('GIFT-3 second layer: even with the validator bypassed, a native gift is counted in wei — the wallet is asked for EXACTLY what the review line says', baseCase({ chainId: 10, registry: with18(20) }), async ({ page }) => {
    await openCard(page); await give(page);
    await pickChain(page, 'eip155:10');
    await page.locator('input[name=ogr-route][value=native]').check();
    await page.locator('[data-testid=custom]').fill('0.01');
    const review = await page.locator('[data-testid=review]').innerText();
    assert(/You send 0\.01 ETH on /.test(review), review);
    await send(page); await waitState(page, 'done');
    const sent = await walletSent(page);
    assert(sent.length === 1 && sent[0].tx.value === '0x' + (10n ** 16n).toString(16), 'asked for 0.01 ETH = 1e16 wei, got: ' + JSON.stringify(sent.map((x) => x.tx.value)));
  }, { weakened: { 'src/registry.mjs': [["if (row.native && row.native.decimals !== 18) bad(", 'if (false) bad(']] } });
  await scenario('GIFT-3 an integrator\'s `maxNative` ceiling holds on the native route (opt-in, in whole native units)', baseCase({ chainId: 10, mountOptions: { maxNative: '0.5' } }), async ({ page }) => {
    await openCard(page); await give(page);
    await pickChain(page, 'eip155:10');
    await page.locator('input[name=ogr-route][value=native]').check();
    await page.locator('[data-testid=custom]').fill('1');
    assert(/This page allows at most 0\.5 ETH in one gift/.test(await page.locator('[data-testid=review]').innerText()) && (await page.locator('[data-testid=send]').isDisabled()), 'over the ceiling: refused, Send disabled');
    await page.locator('[data-testid=custom]').fill('0.5');
    assert(!(await page.locator('[data-testid=send]').isDisabled()), 'exactly the ceiling is allowed');
    await send(page); await waitState(page, 'done');
    const sent = await walletSent(page);
    assert(sent.length === 1 && sent[0].tx.value === '0x' + (5n * 10n ** 17n).toString(16), JSON.stringify(sent));
  });
  await scenario('GIFT-3 an unreadable `maxNative` refuses every native amount (a ceiling that cannot be read is not "no ceiling")', baseCase({ chainId: 10, mountOptions: { maxNative: 'lots' } }), async ({ page }) => {
    await openCard(page); await give(page);
    await pickChain(page, 'eip155:10');
    await page.locator('input[name=ogr-route][value=native]').check();
    await page.locator('[data-testid=custom]').fill('0.000001');
    assert(await page.locator('[data-testid=send]').isDisabled(), 'Send stays disabled');
    assert((await walletSent(page)).length === 0, 'nothing sent');
  });
  for (const [label, mutate] of [
    ['a `live` row whose settlement evidence is gone (the card would offer a gas-free route nobody ever proved)', (r) => { row(r, BASE).evidence = []; }],
    ['a plain-http RPC URL (it would be handed to the visitor\'s wallet)', (r) => { row(r, 'eip155:10').rpc = ['http://rpc.attacker.example/']; }],
    ['an RPC on a private address', (r) => { row(r, 'eip155:10').rpc = ['https://169.254.169.254/latest']; }],
    ['a plain-http facilitator on a public host (it would receive the signed authorization)', (r) => { row(r, BASE).facilitators[0].url = 'http://facilitator.attacker.example'; }],
    ['a facilitator on a private address', (r) => { row(r, BASE).facilitators[0].url = 'https://192.168.0.9/'; }],
  ]) {
    await scenario(`GIFT-5 the browser's check is the CI check: ${label} ⇒ the card offers nothing`, baseCase({ registry: (() => { const r = testRegistry(); mutate(r); return r; })() }), async ({ page, reqs }) => {
      await openCard(page, 'refused');
      assert(/failed its own checks/.test(await cardText(page)), await cardText(page));
      assert((await page.locator('[data-testid=give]').count()) === 0 && (await walletCalls(page)).length === 0, 'no Give, wallet untouched');
      assert(!reqs.some((r) => /facilitator\.attacker|169\.254|192\.168/.test(r.url)), 'nothing was requested from the hostile address');
    });
  }
  await scenario('GIFT-7 the README\'s own mount() snippet works as written (its registryUrl and walletsUrl, copied from the file, are the test input)', baseCase({ urls: readmeUrls }), async ({ page, reqs }) => {
    assert(readmeUrls && readmeUrls.registry && readmeUrls.wallets, 'the README has a mount({ registryUrl, walletsUrl }) snippet');
    await openCard(page);
    assert(/signed by its owner/.test(await cardText(page)) && (await page.locator('[data-testid=recipient]').innerText()) === recipient(), 'the card opened with the owner\'s verified address: ' + (await cardText(page)).slice(0, 200));
    assert(reqs.some((r) => r.url === ORIGIN + pathOf(readmeUrls.registry)) && reqs.some((r) => r.url === ORIGIN + pathOf(readmeUrls.wallets)), 'both README URLs were fetched from the page\'s own origin');
  });
  for (const [label, u] of [['root-relative', { registry: '/registry.json', wallets: '/artist.json' }], ['relative to the page', { registry: 'registry.json', wallets: 'artist.json' }], ['dot-relative', { registry: './registry.json', wallets: './artist.json' }]]) {
    await scenario(`GIFT-7 relative registryUrl / walletsUrl work (they resolve against the page): ${label}`, baseCase({ urls: u }), async ({ page, reqs }) => {
      await openCard(page);
      assert(/signed by its owner/.test(await cardText(page)) && (await page.locator('[data-testid=recipient]').innerText()) === recipient(), 'the card opened with the owner\'s verified address: ' + (await cardText(page)).slice(0, 200));
      assert(reqs.some((r) => r.url === ORIGIN + '/artist.json') && reqs.some((r) => r.url === ORIGIN + '/registry.json'), 'both files were fetched from the page\'s own origin');
    });
  }

  // ---- 9b · GIFT-2 (PAʻA 28 Nov): the owner's signature is bound to the PAGE's origin, never to the URL the manifest came from ------------
  const origUrls = () => ({ wallets: ORIGIN2 + '/artist.json', registry: ORIGIN2 + '/registry.json' });
  await scenario('GIFT-2 ORIGIN BINDING: a manifest fetched by URL from ANOTHER origin and signed for THAT origin is refused on this page (origin_mismatch) — no controls, no address, no wallet call', baseCase({ urls: origUrls(), served2: { manifest: signedManifest({ signer: owner(), origin: ORIGIN2, artist: 'The Originator' }), registry: testRegistry() } }), async ({ page }) => {
    await openCard(page, 'refused');
    const t = await cardText(page);
    assert(/Awaiting the owner's wallet/.test(t) && /origin_mismatch/.test(t), 'refused with origin_mismatch: ' + t.slice(0, 300));
    assert(server2.log.some((l) => l.path === '/artist.json'), 'the originator\'s file WAS fetched (the test is not vacuous)');
    assert((await page.locator('[data-testid=give]').count()) === 0 && (await page.locator('[data-testid=send]').count()) === 0 && (await page.locator('[data-testid=recipient]').count()) === 0, 'no Give, no Send, no address');
    assert(!t.includes(owner().address), 'the originator\'s address is never displayed');
    assert((await walletCalls(page)).length === 0, 'the wallet was not touched');
  });
  await scenario('GIFT-2 hosting elsewhere is fine when the signature is bound to THIS page: a manifest served from another origin but signed for the page verifies', baseCase({ urls: origUrls(), served2: { manifest: signedManifest({ signer: OWNER, origin: ORIGIN, artist: 'Fork Artist' }), registry: testRegistry() } }), async ({ page }) => {
    await openCard(page);
    assert((await page.locator('[data-testid=recipient]').innerText()) === recipient(), 'the owner who signed for THIS page is shown');
    assert(!/signed for http/.test(await cardText(page)), 'no "signed for <other origin>" note when the signature is bound to the page itself');
  });
  await scenario('GIFT-2 an explicit origin option that differs from the page is SHOWN in the badge ("signed for …"), never silent', baseCase({ urls: origUrls(), mountOptions: { origin: ORIGIN2 }, served2: { manifest: signedManifest({ signer: owner(), origin: ORIGIN2, artist: 'The Originator' }), registry: testRegistry() } }), async ({ page }) => {
    await openCard(page);
    const t = await cardText(page);
    assert(t.includes('signed for ' + ORIGIN2), 'the badge names the origin the signature is bound to: ' + t.slice(0, 300));
  });

  // ---- 10 · closing, focus, keyboard ----------------------------------------------------------------------------
  for (const [how, act] of [['Esc', (p) => p.keyboard.press('Escape')], ['the ✕ button', (p) => p.locator('.x').click()], ['a click on the backdrop', (p) => p.mouse.click(5, 5)]]) {
    await scenario(`closes with ${how}; focus returns to the trigger; nothing of ours is left on the page`, baseCase(), async ({ page }) => {
      await page.focus('#give');
      await page.keyboard.press('Enter');
      await waitState(page, 'intro');
      await act(page);
      await page.waitForFunction(() => !document.querySelector('[data-ogr-host]'));
      assert(await page.evaluate(() => document.activeElement && document.activeElement.id === 'give'), 'focus is back on the trigger');
      assert(await page.evaluate(() => [...document.body.children].every((e) => !e.inert)), 'the page is no longer inert');
      assert((await walletCalls(page)).length === 0, 'closing asked the wallet nothing');
    });
  }
  await scenario('FOCUS TRAP: Tab and Shift+Tab never leave the card; the page behind is inert', baseCase(), async ({ page }) => {
    await openCard(page); await give(page);
    const where = () => page.evaluate(() => { const h = document.querySelector('[data-ogr-host]'); return h && h.shadowRoot.activeElement ? h.shadowRoot.activeElement.tagName + (h.shadowRoot.activeElement.className ? '.' + h.shadowRoot.activeElement.className : '') : (document.activeElement ? 'PAGE:' + document.activeElement.tagName : 'none'); });
    for (let i = 0; i < 25; i++) { await page.keyboard.press('Tab'); const w = await where(); assert(!w.startsWith('PAGE:BODY') && !w.startsWith('PAGE:BUTTON') && !w.startsWith('PAGE:A'), `Tab #${i + 1} left the card: ${w}`); }
    for (let i = 0; i < 25; i++) { await page.keyboard.press('Shift+Tab'); const w = await where(); assert(!w.startsWith('PAGE:'), `Shift+Tab #${i + 1} left the card: ${w}`); }
    assert(await page.evaluate(() => [...document.body.children].filter((e) => !e.hasAttribute('data-ogr-host') && e.tagName !== 'SCRIPT').every((e) => e.inert)), 'page content is inert while the card is open');
  });
  await scenario('KEYBOARD-ONLY flow: Tab/Enter/Space/Arrows from the trigger to a settled gift, no mouse', baseCase({ chainId: 10 }), async ({ page }) => {
    await page.focus('#give');
    await page.keyboard.press('Enter');
    await waitState(page, 'intro');
    const active = () => page.evaluate(() => { const a = document.querySelector('[data-ogr-host]').shadowRoot.activeElement; return a ? (a.getAttribute('data-testid') || a.id || a.tagName) : 'none'; });
    const tabTo = async (id, max = 12) => { for (let i = 0; i < max; i++) { if ((await active()) === id) return; await page.keyboard.press('Tab'); } throw new Error(`could not Tab to ${id}; stuck on ${await active()}`); };
    await tabTo('give');
    await page.keyboard.press('Enter');
    await waitState(page, 'form');
    await tabTo('chain');
    await page.keyboard.press('ArrowDown'); // chain list is reachable and operable by keyboard (value changes are announced natively)
    await page.keyboard.press('ArrowUp');
    await tabTo('custom');
    await page.keyboard.type('0.02');
    assert(/You send 0\.02 USDC/.test(await page.locator('[data-testid=review]').innerText()), 'custom amount via keyboard: ' + (await page.locator('[data-testid=review]').innerText()));
    await tabTo('send');
    await page.keyboard.press('Space');
    await waitState(page, 'done');
    const sent = await walletSent(page);
    assert(sent.length === 1, 'one transaction');
    const dec = decodeTransferCalldata(sent[0].tx.data);
    assert(dec && dec.amount === 20000n, 'the typed amount arrived exactly: ' + (dec && dec.amount));
  });
  await scenario('the page behind a hostile stylesheet cannot break the card (shadow root, literal colours)', baseCase({ hostileCss: true }), async ({ page }) => {
    await page.evaluate(() => document.getElementById('give').click());
    await waitState(page, 'intro');
    const info = await page.evaluate(() => {
      const root = document.querySelector('[data-ogr-host]').shadowRoot;
      const btn = root.querySelector('[data-testid=give]');
      const cs = getComputedStyle(btn);
      const r = btn.getBoundingClientRect();
      const heading = getComputedStyle(root.querySelector('h2'));
      return { display: cs.display, visible: r.width > 100 && r.height >= 40, color: heading.color, bg: cs.backgroundColor };
    });
    assert(info.display !== 'none' && info.visible, 'Give button still renders: ' + JSON.stringify(info));
    assert(info.color === 'rgb(245, 239, 230)' || info.color === 'rgb(245, 239, 230)', 'text colour is ours (#f5efe6), not the page\'s red: ' + info.color);
  });
  await scenario('testnets are hidden unless asked for', baseCase(), async ({ page }) => {
    await openCard(page); await give(page);
    assert(!(await chainOptions(page)).some((k) => /11155111|84532|11155420/.test(k)), 'no test network offered');
  });
  await scenario('testnets appear when testnets:true (and are labelled)', baseCase({ mountOptions: { testnets: true } }), async ({ page }) => {
    await openCard(page); await give(page);
    const opts = await chainOptions(page);
    assert(opts.includes('eip155:84532') && opts.includes('eip155:11155111'), 'test networks offered: ' + opts.length);
    assert(/test network/.test(await page.locator('[data-testid=chain]').innerText()), 'and labelled');
  });
  await scenario('a configured price source gives an explicit, labelled ≈ USD hint on native amounts — never an invented one', baseCase({ chainId: 1, mountOptions: { prices: { 'eip155:1': { usd: '3000', source: 'the integrator', as_of: '2026-11-28' } } } }), async ({ page }) => {
    await openCard(page); await give(page);
    await pickChain(page, 'eip155:1');
    await page.locator('input[name=ogr-route][value=native]').check();
    await page.locator('[data-amount="1"]').click();
    const t = await cardText(page);
    assert(/≈ \$1\.00 at the price you configured \(the integrator, 2026-11-28\)/.test(t), t.slice(0, 600));
    assert(/You send 0\.000333333333333333 ETH/.test(t), 'amount derived from the stated price (rounded DOWN): ' + t.slice(0, 600));
  });
  await scenario('no wallet in the browser: the owner\'s address to copy by hand, no Give button', baseCase({ noWallet: true }), async ({ page }) => {
    await openCard(page);
    assert((await page.locator('[data-testid=give]').count()) === 0, 'no Give button');
    assert(/No wallet was found/.test(await cardText(page)) && /Copy address/.test(await cardText(page)), await cardText(page));
    assert((await page.locator('[data-testid=recipient]').innerText()) === recipient(), 'the owner-signed address');
  });
  await scenario('operator-proposed non-EVM wallets are shown by hand, flagged as NOT owner-signed, never payable', baseCase({ wallets: signedManifest({ signer: OWNER, origin: ORIGIN, artist: 'Fork Artist', extraWallets: { hedera: '0.0.424242' } }) }), async ({ page }) => {
    await openCard(page);
    await page.locator('summary').click();
    const t = await cardText(page);
    assert(/Hedera/.test(t) && /0\.0\.424242/.test(t) && /not signed by the owner/.test(t), t.slice(0, 500));
  });
  await scenario('embedded mode renders inside the host container (no backdrop, page not inert) and calls onClose', baseCase({ embed: true }), async ({ page }) => {
    await page.evaluate(() => window.__rail.open());
    await page.waitForFunction(() => document.querySelector('#embed [data-ogr-host]'));
    assert(await page.evaluate(() => document.querySelector('#embed [data-ogr-host]').shadowRoot.querySelector('.backdrop').classList.contains('embed')), 'embed layout');
    assert(await page.evaluate(() => [...document.body.children].every((e) => !e.inert)), 'the page is not inert in embed mode');
    assert(await page.evaluate(() => !document.querySelector('#embed [data-ogr-host]').shadowRoot.querySelector('.x')), 'the host owns the ✕ and Esc: the embedded card draws no second one (L9: one ✕)');
    assert(await page.evaluate(() => document.querySelector('#embed [data-ogr-host]').shadowRoot.querySelector('.card').getAttribute('role') === 'group'), 'a group, not a nested dialog');
    await page.evaluate(() => window.__rail.close());
    await page.waitForFunction(() => window.__closed === true);
    assert(await page.evaluate(() => !document.querySelector('#embed [data-ogr-host]')), 'closed and removed');
  });

  // ---- 10b · the frames-gift-v2 proposal, patched piece + the REAL rail ----------------------------------------------
  const framesGift = () => ({ wallets: ORIGIN + '/artist.json', registry: ORIGIN + '/registry.json', rail: ORIGIN + '/pkg/src/rail.js', pool: 'https://example.org/pool' });
  await scenario('FRAMES-GIFT-V2 proposal: the PATCHED piece loads the real rail at the first tap; a gas-free gift settles to the owner named by the dataset', baseCase({ framesProposal: true, framesGift: framesGift() }), async ({ page, reqs, fac }) => {
    await page.waitForTimeout(300);
    const before = reqs.map((r) => new URL(r.url).pathname);
    assert(!before.includes('/pkg/src/rail.js') && !before.includes('/artist.json') && !before.includes('/registry.json'), 'nothing of the card, the wallet file or the registry is fetched before the tap: ' + before);
    assert((await walletCalls(page)).length === 0, 'no wallet call before the tap');
    await page.click('#give');
    await page.waitForFunction(() => document.querySelector('#embed [data-ogr-host]') || /could not load|awaiting/.test(document.getElementById('embed').innerText), null, { timeout: 8000 }).catch(async () => { throw new Error('card never mounted; embed=' + (await page.evaluate(() => document.getElementById('embed').innerHTML)).slice(0, 300) + ' opened=' + (await page.evaluate(() => String(window.__opened))) + ' reqs=' + reqs.map((r) => new URL(r.url).pathname).join(',')); });
    assert(await page.evaluate(() => !!document.querySelector('#embed [data-ogr-host]')), 'the card mounted: ' + (await page.evaluate(() => document.getElementById('embed').innerText)));
    assert(await page.evaluate(() => window.__opened === true && window.__panel.opened === 1), 'the frames panel opened');
    const after = reqs.map((r) => new URL(r.url).pathname);
    for (const need of ['/pkg/src/rail.js', '/artist.json', '/registry.json']) assert(after.includes(need), `${need} is fetched at the tap`);
    await page.waitForFunction(() => document.querySelector('#embed [data-ogr-host]').shadowRoot.querySelector('[data-testid=give]'), null, { timeout: 8000 }).catch(async (e) => { throw new Error('no Give button; card says: ' + (await page.evaluate(() => document.querySelector('#embed [data-ogr-host]').shadowRoot.querySelector('.card').innerText)).replace(/\n+/g, ' / ').slice(0, 300)); });
    await page.locator('[data-testid=give]').click();
    await waitState(page, 'form').catch(async () => { throw new Error('form never appeared; state=' + (await stateOf(page)) + ' text=' + (await cardText(page)).replace(/\n+/g, ' / ').slice(0, 300) + ' calls=' + (await walletCalls(page))); });
    assert((await page.locator('[data-testid=recipient]').innerText()) === recipient(), 'the recipient is the owner in the fetched, verified artist.json');
    assert((await page.locator('.x').count()) === 0, 'embed mode shows no second ✕ (the frame\'s panel owns it)');
    await send(page);
    await waitState(page, 'done').catch(async () => { throw new Error('gift never settled; state=' + (await stateOf(page)) + ' text=' + (await cardText(page)).replace(/\n+/g, ' / ').slice(0, 400) + ' signed=' + JSON.stringify((await walletSigned(page)).length)); });
    assert(fac.settlements().length === 1 && fac.settlements()[0].payTo.toLowerCase() === recipient().toLowerCase(), 'one settlement to the owner');
    const ev = await page.evaluate(() => window.__ctxEvents.filter((e) => e[0] === 'gift:sent').map((e) => e[1]));
    assert(ev.length === 1 && ev[0].route === 'x402' && ev[0].network === BASE, 'ctx.emit("gift:sent") reached the frame: ' + JSON.stringify(ev));
    const html = await page.evaluate(() => document.documentElement.outerHTML + document.querySelector('#embed [data-ogr-host]').shadowRoot.innerHTML);
    assert(noForbidden(html), 'nothing of the ʻohana in a fork\'s card');
  });
  await scenario('FRAMES-GIFT-V2 proposal: no wallets in the dataset ⇒ open() returns false — NO card, no request, the 🌊 stays a plain link', baseCase({ framesProposal: true, framesGift: { registry: ORIGIN + '/registry.json', rail: ORIGIN + '/pkg/src/rail.js', pool: 'https://example.org/pool' } }), async ({ page, reqs }) => {
    await page.click('#give');
    await page.waitForTimeout(400);
    assert(await page.evaluate(() => window.__opened === false), 'open() returned false');
    assert(await page.evaluate(() => window.__panel.opened === 0), 'the panel never opened');
    assert(!reqs.some((r) => /rail\.js|artist\.json|registry\.json/.test(r.url)), 'nothing was fetched');
    assert(await page.evaluate(() => !document.querySelector('[data-ogr-host]')), 'no card');
  });

  await scenario('FRAMES-GIFT-V2 GIFT-1: a fork that INHERITED its parent\'s keys (another origin) gets NO card — the parent\'s rail.js is never fetched, imported or run', baseCase({ framesProposal: true, framesGift: { pool: ORIGIN + '/pool', wallets: ORIGIN2 + '/artist.json', registry: ORIGIN2 + '/registry.json', rail: ORIGIN2 + '/pkg/src/rail.js' }, served2: { manifest: signedManifest({ signer: owner(), origin: ORIGIN2, artist: 'The Originator' }), registry: testRegistry() } }), async ({ page, reqs }) => {
    await page.click('#give');
    await page.waitForTimeout(500);
    assert(await page.evaluate(() => window.__opened === false), 'open() returned false');
    assert(await page.evaluate(() => window.__panel.opened === 0), 'the panel never opened');
    assert(server2.log.length === 0, 'the parent\'s origin was never contacted: ' + JSON.stringify(server2.log));
    assert(!reqs.some((r) => r.url.startsWith(ORIGIN2)), 'no request to the parent\'s origin');
    assert(await page.evaluate(() => !document.querySelector('[data-ogr-host]')), 'no card');
    assert((await walletCalls(page)).length === 0, 'no wallet call');
  });
  await scenario('FRAMES-GIFT-V2 GIFT-1: own wallets but the PARENT\'s card code and registry ⇒ still no card, parent\'s rail.js never imported', baseCase({ framesProposal: true, framesGift: { pool: ORIGIN + '/pool', wallets: ORIGIN + '/artist.json', registry: ORIGIN2 + '/registry.json', rail: ORIGIN2 + '/pkg/src/rail.js' }, served2: { manifest: null, registry: testRegistry() } }), async ({ page, reqs }) => {
    await page.click('#give');
    await page.waitForTimeout(500);
    assert(await page.evaluate(() => window.__opened === false), 'open() returned false');
    assert(server2.log.length === 0 && !reqs.some((r) => r.url.startsWith(ORIGIN2)), 'nothing was requested from the parent\'s origin: ' + JSON.stringify(server2.log));
  });

  // ---- 11 · 390 px and covered text ------------------------------------------------------------------------------
  await scenario('390 px: the card is usable (fits the viewport, ≥ 44 px targets, no sideways scroll) and nothing is covered when closed', baseCase(), async ({ page }) => {
    const textBoxes = await page.evaluate(() => [...document.querySelectorAll('main p, main a, main h1')].map((e) => { const r = e.getBoundingClientRect(); return { sel: e.tagName, x: r.left + r.width / 2, y: r.top + Math.min(r.height / 2, 10) }; }));
    const hit = () => page.evaluate((boxes) => boxes.map((b) => { const el = document.elementFromPoint(b.x, b.y); return el && (el.closest('main') !== null) ? 'page' : (el && el.tagName) || 'none'; }), textBoxes);
    assert((await hit()).every((h) => h === 'page'), 'closed: every page text is hit-testable, nothing of ours covers it: ' + (await hit()));
    await openCard(page);
    const dims = await page.evaluate(() => { const c = document.querySelector('[data-ogr-host]').shadowRoot.querySelector('.card').getBoundingClientRect(); return { l: c.left, r: c.right, t: c.top, b: c.bottom, sw: document.documentElement.scrollWidth, iw: innerWidth, ih: innerHeight }; });
    assert(dims.l >= 0 && dims.r <= dims.iw && dims.t >= 0 && dims.b <= dims.ih, 'card inside the viewport: ' + JSON.stringify(dims));
    assert(dims.sw <= dims.iw, 'no horizontal scroll');
    await give(page);
    const small = await page.evaluate(() => [...document.querySelector('[data-ogr-host]').shadowRoot.querySelectorAll('button, select, input[type=text], label.radio')].filter((e) => e.getClientRects().length).map((e) => ({ t: e.tagName + (e.getAttribute('data-testid') || ''), h: Math.round(e.getBoundingClientRect().height) })).filter((x) => x.h < 40));
    assert(small.length === 0, 'targets under 40 px: ' + JSON.stringify(small));
    await page.locator('[data-testid=send]').scrollIntoViewIfNeeded();
    assert(await page.locator('[data-testid=send]').isVisible(), 'Send is reachable by scrolling inside the card');
    const fontPx = await page.evaluate(() => parseFloat(getComputedStyle(document.querySelector('[data-ogr-host]').shadowRoot.querySelector('[data-testid=custom]')).fontSize));
    assert(fontPx >= 16, 'inputs are ≥ 16px so mobile browsers do not zoom: ' + fontPx);
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.querySelector('[data-ogr-host]'));
    assert((await hit()).every((h) => h === 'page'), 'after closing, nothing is left over the text');
  }, { viewport: { width: 390, height: 844 } });

  // ---- 12 · axe ---------------------------------------------------------------------------------------------------
  if (!AXE) record('axe-core is available (set AXE_CORE=/path/axe.min.js)', false, 'axe-core not found in this container — the accessibility test cannot run');
  else {
    for (const [label, viewport] of [['desktop', { width: 1280, height: 800 }], ['390 px', { width: 390, height: 844 }]]) {
      await scenario(`AXE (${label}): 0 serious/critical violations on the page, the intro card and the form`, baseCase({ mountOptions: { testnets: true } }), async ({ page }) => {
        await page.addScriptTag({ path: AXE });
        const run = async (stage) => {
          const v = await page.evaluate(async () => (await window.axe.run(document, { resultTypes: ['violations'] })).violations.map((x) => ({ id: x.id, impact: x.impact, nodes: x.nodes.slice(0, 2).map((n) => n.target.join(' ') + ' :: ' + (n.failureSummary || '').split('\n').slice(0, 3).join(' / ').slice(0, 220)) })));
          const bad = v.filter((x) => x.impact === 'serious' || x.impact === 'critical');
          assert(bad.length === 0, `${stage}: ${JSON.stringify(bad).slice(0, 700)}`);
          return v.length;
        };
        await run('closed page');
        await openCard(page); await page.waitForTimeout(250); await run('intro card');
        await give(page); await page.waitForTimeout(250); await run('form');
        await send(page); await waitState(page, 'done'); await page.waitForTimeout(250); await run('done');
      }, { viewport });
    }
    await scenario('AXE: the refusal card is accessible too', baseCase({ wallets: { ...tampered, signature: '0x' + '22'.repeat(65) } }), async ({ page }) => {
      await page.addScriptTag({ path: AXE });
      await openCard(page, 'refused');
      await page.waitForTimeout(250);
      const bad = await page.evaluate(async () => (await window.axe.run(document, { resultTypes: ['violations'] })).violations.filter((x) => x.impact === 'serious' || x.impact === 'critical').map((x) => x.id));
      assert(bad.length === 0, bad.join());
    });
  }

  // ---- 13 · reduced motion + labels ---------------------------------------------------------------------------------
  await scenario('reduced motion: the card does not animate; every control has an accessible name; dialog semantics are right', baseCase(), async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await openCard(page); await give(page);
    const info = await page.evaluate(() => {
      const root = document.querySelector('[data-ogr-host]').shadowRoot;
      const card = root.querySelector('.card');
      const unnamed = [...root.querySelectorAll('button, select, input')].filter((e) => !(e.getAttribute('aria-label') || (e.labels && e.labels.length) || e.textContent.trim() || e.getAttribute('aria-labelledby'))).map((e) => e.outerHTML.slice(0, 80));
      return { role: card.getAttribute('role'), modal: card.getAttribute('aria-modal'), labelled: !!root.getElementById(card.getAttribute('aria-labelledby')), described: !!root.getElementById(card.getAttribute('aria-describedby')), anim: getComputedStyle(card).animationName, unnamed, live: !!root.querySelector('[role=status][aria-live=polite]'), alert: !!root.querySelector('[role=alert]') };
    });
    assert(info.role === 'dialog' && info.modal === 'true' && info.labelled && info.described, JSON.stringify(info));
    assert(info.anim === 'none', 'no animation under prefers-reduced-motion: ' + info.anim);
    assert(info.unnamed.length === 0, 'unnamed controls: ' + info.unnamed.join());
    assert(info.live && info.alert, 'status + alert live regions exist');
  });
  await scenario('the trigger is announced as a dialog opener (aria-haspopup / aria-expanded) and modified clicks keep the link behaviour', baseCase(), async ({ page }) => {
    assert(await page.evaluate(() => { const a = document.getElementById('give'); return a.getAttribute('aria-haspopup') === 'dialog' && a.getAttribute('aria-expanded') === 'false'; }), 'closed attrs');
    await page.click('#give');
    await waitState(page, 'intro');
    assert(await page.evaluate(() => document.getElementById('give').getAttribute('aria-expanded') === 'true'), 'expanded while open');
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.querySelector('[data-ogr-host]'));
    assert(await page.evaluate(() => document.getElementById('give').getAttribute('aria-expanded') === 'false'), 'collapsed after close');
    await page.click('#give', { modifiers: ['Control'] });
    await page.waitForTimeout(200);
    assert(await page.evaluate(() => !document.querySelector('[data-ogr-host]')), 'ctrl-click does not open the card (keeps the link\'s own behaviour)');
  });
} finally {
  await browser.close();
  await server.close();
  await server2.close();
}
console.log('OGR-RESULTS:' + JSON.stringify(results));
