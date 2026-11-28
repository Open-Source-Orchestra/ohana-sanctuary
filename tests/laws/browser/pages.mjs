// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// The browser half of two laws, over EVERY page of a generated door (front pages, the gift page, the theater, the radio):
//   mode "audit"    L9  NO COVERED TEXT · STAY IN PLACE · one ✕ — the frames' own stay-in-place audit (door-kit's `auditPages`, desktop 1440 + phone 390), with the chat and the totem on the page;
//                       plus a mutation twin: the same probe on a page whose frame piece is forced onto the words must flag it
//   mode "network"  L10 NOTHING CONNECTS UNTIL YOU ACT — a traffic recorder over every page, desktop and phone: no hub, no facilitator, no RPC, no media, no third party before a tap;
//                       plus a mutation twin: a page that connects eagerly must be flagged by the same recorder
// Run under the container-wide lock:   flock /tmp/ohana-pw.lock node tests/laws/browser/pages.mjs <spec.json>   →  ONE JSON document on stdout.
//   spec = { mode, root, pages: ['index.html', …], hub: 'http://127.0.0.1:<unused port>' }
import { readFileSync, mkdirSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL, fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..', '..', '..');
const spec = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const dk = (rel) => import(pathToFileURL(join(REPO, 'packages', 'door-kit', 'src', rel)).href);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const [{ auditPages, loadPlaywright }, { startDoorServer }, { devOverlay }, { validateConfig }, { registryChains }, { PROBE, VIEWS, diffProbes }] = await Promise.all([
  dk('audit/frame-audit.mjs'), dk('cli/devserver.mjs'), dk('kit/dataset.mjs'), dk('kit/config.mjs'), dk('cli/project.mjs'), dk('audit/probe.mjs'),
]);
const cfg = validateConfig(JSON.parse(readFileSync(join(spec.root, 'ohana.config.json'), 'utf8')), { chains: registryChains() }).config;
const web = join(spec.root, cfg.site.dir && cfg.site.dir !== '.' ? cfg.site.dir : '');
const out = { mode: spec.mode, pages: spec.pages, results: [], mutation: null, errors: [] };
const LANG = 'lang.opensourceorchestra.org';
let browser; const servers = []; const cleanups = [];
const finish = async () => { try { await browser?.close(); } catch { /* */ } for (const s of servers) { try { await s.close(); } catch { /* */ } } for (const c of cleanups) { try { c(); } catch { /* */ } } process.stdout.write(JSON.stringify(out)); process.exit(0); };
process.on('unhandledRejection', (e) => out.errors.push('unhandled: ' + String((e && e.message) || e).slice(0, 200)));

const MEDIA_EXT = /\.(?:wav|mp3|ogg|oga|mp4|webm|m4a|aac|flac|opus|vtt)(?:\?|$)/i;
const LAZY_GIFT = /\/gift\/(?:rail-core|plan|registry|x402|amounts|evm|eip712|secp256k1|keccak|address|bytes|wallets|manifest)\.m?js/;

async function openPage(url, { viewport, mobile = false, stubLang = true, rec, extraRoute } = {}) {
  const ctx = await browser.newContext({ viewport, isMobile: mobile, hasTouch: mobile, deviceScaleFactor: mobile ? 2 : 1 });
  const origin = new URL(url).origin;
  await ctx.route('**/*', (route) => {
    const req = route.request(); const u = new URL(req.url());
    const row = { url: u.href, origin: u.origin, host: u.host, path: u.pathname + u.search, method: req.method(), type: req.resourceType() };
    if (rec) rec.push(row);
    if (extraRoute && extraRoute(route, row)) return;
    if (u.protocol === 'data:' || u.protocol === 'blob:') return route.continue();
    if (u.hostname === '127.0.0.1') return route.continue().catch(() => route.abort());
    if (stubLang && u.host === LANG) return route.fulfill({ status: 200, headers: { 'content-type': 'text/javascript', 'access-control-allow-origin': '*' }, body: '/* the ʻŌlelo bridge is not part of this test */' });
    return route.abort();
  });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String((e && e.message) || e).slice(0, 160)));
  return { ctx, page, errors, origin };
}

try {
  browser = await (await loadPlaywright()).chromium.launch();
  // the door preview: the generated site wearing the real frame, its chat and totem pointed at a hub that is NOT listening (nothing may call it before a tap)
  const overlay = devOverlay(cfg, spec.hub);
  const door = await startDoorServer({ webRoot: web, base: cfg.site.base || '/', overlay: () => overlay, port: 'auto' });
  servers.push(door);

  if (spec.mode === 'audit') {
    // ── L9 · the real thing: every page, desktop + 390 px, chat + totem present ──
    const a = await auditPages({ url: door.url, pages: spec.pages, stubs: { [LANG]: () => ({ headers: { 'content-type': 'text/javascript' }, body: '/* stub */' }) }, settleMs: 2500, extraChecks: async (page) => page.evaluate(() => ({ kinds: window.OSOFrames && window.OSOFrames.data ? Object.values(window.OSOFrames.data.slots).flat().map((i) => i.kind) : [] })) });
    out.results = a.results.map((r) => ({ page: r.page, view: r.view, ready: r.ready, ver: r.ver, moved: r.moved, textHits: r.textHits, ctrlHits: r.ctrlHits, selfHits: r.selfHits, sideLeaks: r.sideLeaks, noFrame: r.noFrame, error: r.error, items: r.items, kinds: r.extra && r.extra.kinds, folded: r.folded }));
    out.audit = { ok: a.ok, flagged: a.flagged.map((r) => ({ page: r.page, view: r.view })), requests: [...new Set(a.requests)] };

    // ── mutation twin: force the frame's pill onto the page's words; the very same probe must flag it ──
    const flag = async (extraCss) => {
      const t = await openPage(door.url + spec.pages[0], { viewport: { width: 1440, height: 900 } });
      try {
        await t.page.goto(door.url + spec.pages[0], { waitUntil: 'load' });
        await t.page.waitForSelector('#oso-frames[data-osof-ready]', { state: 'attached', timeout: 15000 });
        await sleep(2000);
        if (extraCss) await t.page.addStyleTag({ content: extraCss });
        await sleep(600);
        const p0 = await t.page.evaluate(PROBE);
        await t.page.evaluate(() => window.scrollBy(0, 500)); await sleep(500);
        const p1 = await t.page.evaluate(PROBE);
        return { text: p0.textHits.length + p1.textHits.length, ctrl: p0.ctrlHits.length + p1.ctrlHits.length, moved: diffProbes(p0, p1).length, self: p0.selfHits.length };
      } finally { await t.ctx.close(); }
    };
    const control = await flag(null);
    // the pill pinned to the middle of the left edge, over the first paragraphs, with the frame's own folding switched off
    const mutant = await flag('#oso-frames .osof-fab, #oso-frames .osof-chatwrap, #oso-frames .osof-slot{position:fixed!important;left:12px!important;top:40%!important;right:auto!important;bottom:auto!important;transform:none!important;opacity:1!important;display:block!important}');
    out.mutation = { control, mutant };
  } else {
    // ── L10 · a recorder over every page, both views ──
    for (const view of [{ name: 'desktop', viewport: { width: 1440, height: 900 }, mobile: false }, { name: 'phone', viewport: { width: 390, height: 844 }, mobile: true }]) {
      for (const pg of spec.pages) {
        const rec = [];
        const t = await openPage(door.url + pg, { viewport: view.viewport, mobile: view.mobile, rec });
        let walletTouched = 0;
        try {
          await t.page.addInitScript(() => { window.__walletTouches = 0; Object.defineProperty(window, 'ethereum', { configurable: true, get() { window.__walletTouches++; return undefined; } }); });
          await t.page.goto(door.url + pg, { waitUntil: 'load' });
          await t.page.waitForSelector('#oso-frames[data-osof-ready]', { state: 'attached', timeout: 15000 }).catch(() => {});
          await sleep(2500);
          await t.page.mouse.move(view.viewport.width / 2, view.viewport.height / 2);
          await t.page.evaluate(() => window.scrollBy(0, 400)); await sleep(900);
          walletTouched = await t.page.evaluate(() => window.__walletTouches);
        } catch (e) { out.errors.push(`${view.name} ${pg}: ${String((e && e.message) || e).slice(0, 160)}`); }
        out.results.push({ view: view.name, page: pg, walletTouched, errors: t.errors, requests: rec.map((r) => ({ host: r.host, origin: r.origin, path: r.path, method: r.method, type: r.type })) });
        await t.ctx.close();
      }
    }
    // ── mutation twin: a page that connects eagerly (a hub call, media, a third party) — the SAME classification must flag it ──
    const dir = mkdtempSync(join(tmpdir(), 'ohana-l10-mut-'));
    cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
    mkdirSync(dir, { recursive: true });
    const other = await startDoorServer({ webRoot: dir, base: '/', port: 'auto' });       // a second loopback origin plays "a third party"
    servers.push(other);
    writeFileSync(join(dir, 'eager.html'), `<!doctype html><meta charset="utf-8"><title>eager</title><body><p>This page connects before anybody taps.</p><img src="${other.origin}/pixel.png"><audio autoplay src="/clip.wav"></audio><script>fetch(${JSON.stringify(spec.hub + '/poll?session=x')}).catch(()=>{}); fetch('/rpc',{method:'POST',body:JSON.stringify({jsonrpc:'2.0',method:'eth_chainId',params:[],id:1})}).catch(()=>{});</script></body>`);
    writeFileSync(join(dir, 'clip.wav'), Buffer.alloc(64));
    writeFileSync(join(dir, 'pixel.png'), Buffer.alloc(8));
    const mutServer = await startDoorServer({ webRoot: dir, base: '/', port: 'auto' });
    servers.push(mutServer);
    const rec = [];
    const t = await openPage(mutServer.url + 'eager.html', { viewport: { width: 1200, height: 800 }, rec });
    await t.page.goto(mutServer.url + 'eager.html', { waitUntil: 'load' }); await sleep(1500);
    await t.ctx.close();
    out.mutation = { requests: rec.map((r) => ({ host: r.host, origin: r.origin, path: r.path, method: r.method, type: r.type })), doorOrigin: mutServer.origin, thirdParty: other.origin, hub: spec.hub };
  }
} catch (e) {
  out.errors.push(String((e && e.stack) || e).split('\n').slice(0, 4).join(' ⏎ ').slice(0, 600));
}
await finish();
