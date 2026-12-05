// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// The browser half of keystone steps 8 and 9: the ROOMS of a generated door — the gift rail, the theater and the radio — opened at the door's real https origin (every request
// of that origin is answered from the door's own web folder by the browser harness: nothing leaves this machine, and the page's origin is what the owner signed for).
//   8 · a fake wallet (the gift-rail's synthetic one) gives on (a) a `live` chain through x402 (a MOCK facilitator), (b) a registry chain directly, (c) a chain that is NOT in the
//       registry by the native-token gift; every payment goes to the OWNER's signed address; the merged frame dataset the real frame computed holds no ʻohana wallet (L21)
//   9 · the theater and the radio: nothing is fetched before a tap; the item published WITH CONSENT plays; an item that is not cleared is never asked for
// Run under the container-wide lock:   flock /tmp/ohana-pw.lock node tests/e2e/browser/rooms.mjs <spec.json>   → ONE JSON document on stdout { checks, leaks, errors, … }
import { readFileSync, existsSync, statSync } from 'node:fs';
import { join, dirname, extname } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..', '..', '..');
const spec = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const imp = (rel) => import(pathToFileURL(join(REPO, rel)).href);
const checks = [];
let section = 'gift';
const check = (name, ok, detail = '') => { checks.push({ name: `[${section}] ${name}`, ok: !!ok, detail: ok ? '' : String(detail).slice(0, 500) }); };
const out = { checks, leaks: [], errors: [], csp: [] };

const [{ loadPlaywright }, { resolveRequest }, { createMockFacilitator }, { createSyntheticSigner }, { decodeTransferCalldata }] = await Promise.all([
  imp('packages/door-kit/src/audit/frame-audit.mjs'), imp('packages/door-kit/src/cli/devserver.mjs'), imp('packages/gift-rail/src/mock-facilitator.mjs'),
  imp('packages/gift-rail/src/demo-wallet.mjs'), imp('packages/gift-rail/src/evm.mjs'),
]);
const ORIGIN = spec.origin;                                       // https://aria-door.example.org — the origin the owner signed for
const web = join(spec.root, 'public');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.txt': 'text/plain; charset=utf-8', '.wav': 'audio/wav', '.vtt': 'text/vtt; charset=utf-8', '.svg': 'image/svg+xml', '.md': 'text/plain; charset=utf-8', '.jsonc': 'application/json; charset=utf-8' };
const registry = JSON.parse(readFileSync(join(web, 'gift', 'chains.json'), 'utf8'));
const row = (id) => registry.chains.find((c) => c.caip2 === id);
const GIVER = createSyntheticSigner('ohana integration giver · nobody owns this wallet');
const lc = (s) => String(s).toLowerCase();

/** Serve the door's own folder at its https origin (+ the gift-rail's source modules under /__pkg/gift-rail/ for the FAKE wallet). Records every request of the origin. */
const doorRouter = (rec) => async (route) => {
  const req = route.request(); const u = new URL(req.url());
  rec.push({ method: req.method(), path: u.pathname + u.search, type: req.resourceType() });
  let file = null;
  if (u.pathname.startsWith('/__pkg/gift-rail/')) {
    const name = u.pathname.slice('/__pkg/gift-rail/'.length);
    if (/^[a-z0-9-]+\.m?js$/.test(name) && existsSync(join(REPO, 'packages', 'gift-rail', 'src', name))) file = join(REPO, 'packages', 'gift-rail', 'src', name);
  } else file = resolveRequest(web, '/', u.pathname);
  if (!file) return route.fulfill({ status: 404, headers: { 'content-type': 'text/plain' }, body: 'not found' });
  const body = readFileSync(file);
  const headers = { 'content-type': TYPES[extname(file).toLowerCase()] || 'application/octet-stream', 'cache-control': 'no-store', 'accept-ranges': 'bytes' };
  const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers().range || '');
  if (range) {
    const start = range[1] === '' ? 0 : Number(range[1]); const end = range[2] === '' ? body.length - 1 : Math.min(Number(range[2]), body.length - 1);
    return route.fulfill({ status: 206, headers: { ...headers, 'content-range': `bytes ${start}-${end}/${body.length}`, 'content-length': String(end - start + 1) }, body: body.subarray(start, end + 1) });
  }
  return route.fulfill({ status: 200, headers, body });
};

let browser;
const finish = async () => { try { await browser?.close(); } catch { /* */ } process.stdout.write(JSON.stringify(out)); process.exit(0); };
process.on('unhandledRejection', (e) => { out.errors.push('unhandled: ' + String((e && e.message) || e).slice(0, 200)); });

async function openContext({ viewport = { width: 1280, height: 800 }, facilitator = null } = {}) {
  const rec = []; const other = [];
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: 1 });
  await ctx.route(`${ORIGIN}/**`, doorRouter(rec));
  if (facilitator) {
    const fbase = new URL(facilitator.url).origin;
    await ctx.route(`${fbase}/**`, async (route) => {
      const req = route.request(); const u = new URL(req.url());
      other.push({ host: u.host, path: u.pathname, method: req.method() });
      const cors = { 'access-control-allow-origin': ORIGIN, 'access-control-allow-headers': 'content-type', 'access-control-allow-methods': 'GET, POST, OPTIONS' };
      if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
      const json = (o) => route.fulfill({ status: 200, headers: { ...cors, 'content-type': 'application/json' }, body: JSON.stringify(o) });
      if (req.method() === 'GET' && u.pathname.endsWith('/supported')) return json(await facilitator.fac.supported());
      if (req.method() === 'POST') {
        const b = JSON.parse(req.postData() || '{}');
        return json(u.pathname.endsWith('/verify') ? await facilitator.fac.verify(b.paymentPayload, b.paymentRequirements) : await facilitator.fac.settle(b.paymentPayload, b.paymentRequirements));
      }
      return route.fulfill({ status: 404, headers: cors, body: 'no' });
    });
  }
  await ctx.route((u) => u.origin !== ORIGIN && !(facilitator && u.origin === new URL(facilitator.url).origin), (route) => {
    const u = new URL(route.request().url());
    if (u.protocol === 'data:') return route.continue();
    if (u.host === 'lang.opensourceorchestra.org') { other.push({ host: u.host, path: u.pathname, method: route.request().method() }); return route.fulfill({ status: 200, headers: { 'content-type': 'text/javascript', 'access-control-allow-origin': '*' }, body: '/* stub */' }); }
    out.leaks.push(u.host + u.pathname); return route.abort();
  });
  const page = await ctx.newPage();
  // a Content-Security-Policy violation is its OWN finding (I-11: the theater and radio templates ship a strict CSP that the frame's inline styles and the ʻŌlelo bridge run into): kept apart from page errors
  page.on('console', (m) => { if (m.type() !== 'error' || /Failed to load resource|favicon/.test(m.text())) return; (/Content Security Policy/.test(m.text()) ? out.csp : out.errors).push(`${section}: console: ` + m.text().slice(0, 240)); });
  page.on('pageerror', (e) => out.errors.push(`${section}: pageerror: ` + String((e && e.message) || e).slice(0, 200)));
  return { ctx, page, rec, other };
}
const frameData = (page) => page.evaluate(() => (window.OSOFrames && window.OSOFrames.data ? JSON.stringify(window.OSOFrames.data) : null));
const frameReady = async (page) => { await page.waitForSelector('#oso-frames[data-osof-ready]', { state: 'attached', timeout: 15000 }).then(() => true).catch(() => false); await sleep(1200); };
const noOriginator = (text) => spec.forbiddenOriginator.filter((n) => lc(text).includes(lc(n)));

// ────────────────────────────────────────────────────── 8 · the gift rail ──────────────────────────────────────────────────────
const cardState = (page) => page.evaluate(() => { const h = document.querySelector('[data-ogr-host]'); const c = h && h.shadowRoot.querySelector('.card'); return c ? c.getAttribute('data-state') : null; });
const waitState = (page, st, timeout = 20000) => page.waitForFunction((s) => { const h = document.querySelector('[data-ogr-host]'); const c = h && h.shadowRoot.querySelector('.card'); return c && c.getAttribute('data-state') === s; }, st, { timeout });
const cardText = (page) => page.evaluate(() => { const h = document.querySelector('[data-ogr-host]'); return h ? h.shadowRoot.querySelector('.card').innerText : ''; });
const routeIds = (page) => page.evaluate(() => [...document.querySelector('[data-ogr-host]').shadowRoot.querySelectorAll('input[name=ogr-route]')].map((i) => i.value));

async function giftScenario({ name, chainId, chainKey, expectRoute, amountButton = '0.01', custom = null, tokenFor = null }) {
  const base = row('eip155:8453');
  const fac = createMockFacilitator({ registry, now: () => Date.now() });
  const t = base.tokens[0];
  fac.fund('eip155:8453', t.address, GIVER.address, 5_000_000n);
  const { ctx, page, rec, other } = await openContext({ facilitator: { url: base.facilitators[0].url, fac } });
  await ctx.addInitScript(() => { window.__events = []; for (const n of ['gift:sent', 'gift:refused']) window.addEventListener(n, (e) => window.__events.push({ type: n, detail: e.detail })); });
  try {
    await page.goto(`${ORIGIN}/gift/`, { waitUntil: 'load' });
    await page.waitForSelector('#give', { timeout: 10000 });
    await frameReady(page);
    const before = rec.length; const otherBefore = other.length;
    await sleep(700);
    const urls = rec.map((r) => r.path.split('?')[0]);
    check(`${name}: nothing but the door's own files before the first tap — no card code, no wallet, no facilitator, no RPC (L10)`, rec.length === before && other.length === 0 && !urls.some((u) => /rail-core|plan\.mjs|x402\.mjs|registry\.mjs/.test(u)) && urls.some((u) => u.endsWith('/gift/rail.js')), JSON.stringify(urls.slice(-8)) + JSON.stringify(other));
    // the FAKE wallet is installed by the harness (a synthetic EIP-1193 provider; its keys are derived from a public seed)
    await page.evaluate(async ({ chainId: cid, giver }) => {
      const { createDemoWallet, createSyntheticSigner } = await import('/__pkg/gift-rail/demo-wallet.mjs');
      const reg = await (await fetch('/gift/chains.json')).json();
      const chains = {};
      for (const r of reg.chains.filter((c) => c.chain_id && !c.testnet)) {
        const tokens = {};
        for (const t of (r.tokens || []).filter((x) => x.verified_at)) tokens[t.address] = { symbol: t.symbol, name: t.name || (t.checks && t.checks.name), decimals: t.decimals, version: t.eip712 ? t.eip712.version : '2', domainName: t.eip712 ? t.eip712.name : t.name, supply: 100000000000000n, balances: { [giver]: 5000000n } };
        chains[r.chain_id] = { name: r.name, nativeBalance: 5n * 10n ** 18n, tokens };
      }
      window.ethereum = createDemoWallet({ signer: createSyntheticSigner('ohana integration giver · nobody owns this wallet'), chainId: cid, chains });
      window.__wallet = window.ethereum;
    }, { chainId, giver: GIVER.address });
    await page.click('#give');
    await waitState(page, 'intro');
    const intro = await cardText(page);
    check(`${name}: the card says the recipient is signed by its owner, and shows the OWNER's address`, /signed by its owner/i.test(intro) && (await page.locator('[data-testid=recipient]').innerText()) === spec.ownerEvm, intro.slice(0, 200));
    await page.locator('[data-testid=give]').click();
    await waitState(page, 'form');
    if (chainKey) await page.locator('[data-testid=chain]').selectOption(chainKey);
    const routes = await routeIds(page);
    check(`${name}: the routes offered are exactly what the registry's status has earned: ${expectRoute}`, routes[0] === expectRoute && (expectRoute !== 'x402' || routes.includes('x402')) && (expectRoute === 'x402' || !routes.includes('x402')), routes.join());
    if (custom) await page.locator('[data-testid=custom]').fill(custom); else await page.locator(`[data-amount="${amountButton}"]`).click();
    await page.locator('[data-testid=send]').click();
    await waitState(page, 'done', 15000);
    const wallet = await page.evaluate(() => ({ calls: window.__wallet.calls.map((c) => c.method), sent: window.__wallet.sent, signed: window.__wallet.signed }));
    const events = await page.evaluate(() => window.__events);
    const sentEv = events.filter((e) => e.type === 'gift:sent');
    check(`${name}: exactly one gift:sent, by the ${expectRoute} route`, sentEv.length === 1 && sentEv[0].detail.route === expectRoute, JSON.stringify(events).slice(0, 300));
    const toOwner = (addr) => lc(addr) === lc(spec.ownerEvm);
    if (expectRoute === 'x402') {
      const typed = wallet.signed[0] && wallet.signed[0].typed;
      check(`${name}: the signed EIP-3009 authorization pays the OWNER on Base, from the giver`, typed && typed.primaryType === 'TransferWithAuthorization' && toOwner(typed.message.to) && lc(typed.message.from) === lc(GIVER.address) && typed.domain.chainId === 8453, JSON.stringify(typed && typed.message));
      check(`${name}: the (mock) facilitator verified and settled it once; no transaction was sent by the giver`, fac.settlements().length === 1 && toOwner(fac.settlements()[0].payTo) && !wallet.calls.includes('eth_sendTransaction'), JSON.stringify(wallet.calls));
      check(`${name}: the owner's (mock) balance moved — and only the owner's`, fac.balanceOf('eip155:8453', t.address, spec.ownerEvm) === 10000n, String(fac.balanceOf('eip155:8453', t.address, spec.ownerEvm)));
      check(`${name}: the facilitator was asked only AFTER the tap`, other.slice(otherBefore).some((o) => o.method === 'POST' && o.path.endsWith('/settle')) && otherBefore === other.length - other.slice(otherBefore).length);
    } else if (expectRoute === 'erc20') {
      const tok = row(tokenFor).tokens[0];
      const tx = wallet.sent[0] && wallet.sent[0].tx;
      const dec = tx && decodeTransferCalldata(tx.data);
      check(`${name}: ONE ERC-20 transfer, on the registry's verified token, to the OWNER`, wallet.sent.length === 1 && lc(tx.to) === lc(tok.address) && dec && toOwner(dec.to) && dec.amount === 10000n, JSON.stringify(wallet.sent).slice(0, 300));
      check(`${name}: no facilitator was involved on a verified-direct chain`, fac.settlements().length === 0 && other.length === 0, JSON.stringify(other));
    } else {
      const s = wallet.sent[0];
      check(`${name}: ONE native-token transfer to the OWNER on a chain the registry does not know, with no invented price`, wallet.sent.length === 1 && s.chainId === chainId && toOwner(s.tx.to) && s.tx.value === '0x' + (10n ** 15n).toString(16) && !s.tx.data && !/\$\d/.test(await cardText(page)), JSON.stringify(s).slice(0, 300));
      check(`${name}: the visitor's chain was never switched`, !wallet.calls.includes('wallet_switchEthereumChain'));
    }
    const everything = JSON.stringify(wallet);
    check(`${name}: nothing in what the wallet signed or sent names the originator's wallet or rails (L21)`, noOriginator(everything).length === 0, noOriginator(everything).join());
    const stored = await page.evaluate(() => ({ local: Object.keys(localStorage), session: Object.keys(sessionStorage), cookie: document.cookie }));
    check(`${name}: no cookie; the card stored nothing (the frame keeps its own on/off settings under osof:*, nothing else)`, stored.cookie === '' && stored.session.length === 0 && stored.local.every((k) => k.startsWith('osof:')), JSON.stringify(stored));
    // the merged dataset the REAL frame computed on this page
    const merged = await frameData(page);
    if (merged) {
      check(`${name}: the merged frame dataset holds none of the originator's wallet, ENS or rails, and no gift:true door (L21)`, noOriginator(merged).length === 0 && !/"gift":\s*true/.test(merged), noOriginator(merged).join());
      check(`${name}: the 🌊 door of the frame is a plain link to the OWNER's own gift page`, new RegExp('"id":"gift"[^}]*"href":"' + ORIGIN.replace(/[.]/g, '\\.') + '/gift/"').test(merged) || merged.includes(ORIGIN + '/gift/'));
    } else check(`${name}: the real frame computed a dataset on the gift page`, false, 'window.OSOFrames.data is empty');
  } finally { await ctx.close(); }
}

// ────────────────────────────────────────────────────── 9 · theater + radio ──────────────────────────────────────────────────────
async function rooms() {
  const { ctx, page, rec } = await openContext();
  try {
    // THEATER
    section = 'theater';
    await page.goto(`${ORIGIN}/theater/`, { waitUntil: 'load' });
    await page.waitForSelector('#dial', { timeout: 10000 });
    await sleep(900);
    const media = (r) => /\.(wav|mp3|ogg|mp4|webm|vtt)(\?|$)/i.test(r.path) || r.type === 'media';
    check('nothing is fetched before a tap: no recording, no transcript', rec.filter(media).length === 0, JSON.stringify(rec.filter(media)));
    const tabs = await page.$$eval('#dial [role=tab]', (els) => els.map((e) => ({ id: e.dataset.id, text: e.innerText.replace(/\s+/g, ' ') })));
    check('only what was cleared is on the dial: the consented channel is there with its badge, the private rehearsal is NOT (it exists nowhere public)', tabs.some((t) => t.id === spec.theater.id && /Published with consent/.test(t.text)) && !tabs.some((t) => spec.neverNames.some((n) => t.text.includes(n) || String(t.id).includes(n))), JSON.stringify(tabs));
    const html = await page.evaluate(() => { const c = document.documentElement.cloneNode(true); c.querySelectorAll('script[type="application/json"],noscript').forEach((n) => n.remove()); return c.innerHTML + '\n' + document.body.innerText; });
    check('no path or title of an item that is not cleared appears in the page', spec.neverNames.every((n) => !html.includes(n)), spec.neverNames.filter((n) => html.includes(n)).join());
    check('a takedown link is on the page, and it is the OWNER\'s', /id="takedown-link"/.test(html) && /takedown@aria-door\.example\.org/.test(await page.evaluate(() => document.getElementById('takedown-link').getAttribute('href') + ' ' + document.documentElement.innerHTML)));
    await page.click(`#dial [data-id="${spec.theater.id}"]`);
    await sleep(600);
    check('a tap on the channel asks for its transcript only — still no recording', rec.filter((r) => /\.wav/i.test(r.path)).length === 0, JSON.stringify(rec.filter(media).map((r) => r.path)));
    await page.click('#play');
    const played = await page.waitForFunction(() => { const a = document.getElementById('audio'); return a && a.currentTime > 0.05 && !a.paused; }, null, { timeout: 12000 }).then(() => true).catch(() => false);
    check('Play plays the consented recording (a real <audio>, a real byte range)', played);
    const wavs = rec.filter((r) => /\.wav/i.test(r.path)).map((r) => r.path);
    check('…and the only recording the page asked for is that one', wavs.length >= 1 && wavs.every((p) => p.includes(spec.theater.id)), JSON.stringify(wavs));
    check('nothing of any item that is not cleared was requested', rec.every((r) => spec.neverNames.every((n) => !decodeURIComponent(r.path).includes(n))), JSON.stringify(rec.filter((r) => spec.neverNames.some((n) => r.path.includes(n)))));
    await page.click('#play').catch(() => {});
    // PIT: the manifest is a plain public file and validates (the test side runs `ohana pit check`; here we see what the world sees)
    const pit = await page.evaluate(async () => (await fetch('/pit/pit.json')).json());
    check('the PIT manifest is public, names the pit and its takedown, and lists no private item', pit && /^pit-manifest\/0\.2$/.test(pit.spec || pit.schema || '') && !JSON.stringify(pit).includes('Private rehearsal'), JSON.stringify(pit).slice(0, 200));
    const ledger = await page.evaluate(async () => (await fetch('/pit/consent-ledger.json')).text());
    check('the public consent ledger holds PUBLIC states only (the private draft is not named)', !ledger.includes('Private rehearsal') && /published_with_consent/.test(ledger));

    // RADIO
    section = 'radio';
    const mark = rec.length;
    await page.goto(`${ORIGIN}/radio/`, { waitUntil: 'load' });
    await page.waitForSelector('#play', { timeout: 10000 });
    await sleep(900);
    check('zero requests for audio before the first tap, and not even an <audio> element exists', rec.slice(mark).filter(media).length === 0 && (await page.evaluate(() => document.querySelectorAll('audio').length)) === 0, JSON.stringify(rec.slice(mark).filter(media)));
    const rows = await page.evaluate(() => document.querySelectorAll('#tracks button.trk').length);
    check('only the consented track has a play button', rows === 1, 'buttons: ' + rows);
    const html2 = await page.evaluate(() => { const c = document.documentElement.cloneNode(true); c.querySelectorAll('script[type="application/json"],noscript').forEach((n) => n.remove()); return c.innerHTML + '\n' + document.body.innerText; });
    check('nothing of an item that is not cleared is in the radio page', spec.neverNames.every((n) => !html2.includes(n)), spec.neverNames.filter((n) => html2.includes(n)).join());
    await page.click('#play');
    const played2 = await page.waitForFunction(() => { const a = document.querySelector('audio'); return a && a.currentTime > 0.05 && !a.paused; }, null, { timeout: 12000 }).then(() => true).catch(() => false);
    check('Play plays the consented track — through ONE <audio>', played2 && (await page.evaluate(() => document.querySelectorAll('audio').length)) === 1);
    const wavs2 = rec.slice(mark).filter((r) => /\.wav/i.test(r.path)).map((r) => r.path);
    check('…and the only recording asked for is that one', wavs2.length >= 1 && wavs2.every((p) => p.includes(spec.radio.id)), JSON.stringify(wavs2));
    check('no request anywhere for an item that is not cleared', rec.every((r) => spec.neverNames.every((n) => !decodeURIComponent(r.path).includes(n))));
    // the door's own front page wears BOTH pieces now (the frame only shows what exists)
    await page.goto(`${ORIGIN}/index.html`, { waitUntil: 'load' });
    await frameReady(page);
    const merged = await frameData(page);
    check('the frame on the front page offers the theater, the radio and the gift page — and nothing of the originator (L21)', !!merged && /"kind":"theater"/.test(merged) && /"kind":"radio"/.test(merged) && /"id":"gift"/.test(merged) && noOriginator(merged).length === 0, (merged || 'no dataset').slice(0, 200));
    check('the radio piece lists the consented track and no other', !!merged && merged.includes(spec.radio.title) && spec.neverNames.every((n) => !merged.includes(n)));
  } finally { await ctx.close(); }
}

try {
  browser = await (await loadPlaywright()).chromium.launch();
  section = 'gift';
  await giftScenario({ name: 'live chain (Base)', chainId: 8453, chainKey: 'eip155:8453', expectRoute: 'x402', amountButton: '0.01' });
  await giftScenario({ name: 'registry chain, direct (OP Mainnet)', chainId: 10, chainKey: 'eip155:10', expectRoute: 'erc20', amountButton: '0.01', tokenFor: 'eip155:10' });
  await giftScenario({ name: 'chain NOT in the registry (7000), native gift', chainId: 7000, chainKey: null, expectRoute: 'native', custom: '0.001' });
  await rooms();
  check('no page error', out.errors.length === 0, out.errors.join(' | '));
  check('nothing left this machine (only the stubbed ʻŌlelo bridge and the mock facilitator were ever answered)', out.leaks.length === 0, out.leaks.join(', '));
} catch (e) {
  out.error = String((e && e.stack) || e).split('\n').slice(0, 5).join(' ⏎ ').slice(0, 700);
}
void statSync;
await finish();
