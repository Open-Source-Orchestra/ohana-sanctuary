// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// The frames audit on a generated site, in a headless browser: desktop (1440) and phone (390 px), three probes per page — no covered text,
// no overlap, nothing moved, one ✕ that hides everything. Optional: needs Playwright (global install) and a Chromium; the kit works without it.
// Used by `ohana doctor --audit` and by the browser tests (which wrap it in `flock /tmp/ohana-pw.lock`: one browser at a time per container).
// Everything stays on loopback: the page is served from 127.0.0.1 (ports 18410–18419), and every other host is answered by a stub or refused.
import http from 'node:http';
import { createRequire } from 'node:module';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize, sep } from 'node:path';
import { PROBE, VIEWS, diffProbes } from './probe.mjs';

const TYPES = { '.html': 'text/html; charset=utf-8', '.htm': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.txt': 'text/plain; charset=utf-8', '.md': 'text/plain; charset=utf-8' };
export const PORTS = Array.from({ length: 10 }, (_, i) => 18410 + i);

export async function loadPlaywright() {
  try { return await import('playwright'); } catch (e) { /* next */ }
  for (const r of ['/usr/lib/node_modules/', '/usr/local/lib/node_modules/']) { try { return createRequire(r)('playwright'); } catch (e) { /* next */ } }
  throw new Error('playwright is not installed here');
}

/** A tiny static server, loopback only. `base` is the URL path the site is served under ("/" or "/repo/"). */
export function startServer(root, { base = '/', ports = PORTS, headers = {} } = {}) {
  const abs = normalize(root);
  const server = http.createServer(async (req, res) => {
    try {
      if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405).end(); return; }
      let p = decodeURIComponent(new URL(req.url, 'http://local').pathname);
      if (base !== '/' && p.startsWith(base)) p = '/' + p.slice(base.length);
      let f = normalize(join(abs, p));
      if (f !== abs && !f.startsWith(abs + sep)) { res.writeHead(403).end('forbidden'); return; }
      let st = await stat(f).catch(() => null);
      if (st && st.isDirectory()) { f = join(f, 'index.html'); st = await stat(f).catch(() => null); }
      if (!st || !st.isFile() || /(^|[\\/])\.(?!well-known)[^\\/]/.test(f.slice(abs.length))) { res.writeHead(404, { 'content-type': 'text/plain' }).end('not found'); return; }
      res.writeHead(200, { 'content-type': TYPES[extname(f).toLowerCase()] || 'application/octet-stream', 'cache-control': 'no-store', ...headers });
      res.end(req.method === 'HEAD' ? undefined : await readFile(f));
    } catch (e) { res.writeHead(500, { 'content-type': 'text/plain' }).end('error'); }
  });
  return new Promise((resolve, reject) => {
    const tryPort = (i) => {
      if (i >= ports.length) { reject(new Error('no free port in 18410–18419')); return; }
      const onErr = () => { server.removeListener('listening', onOk); tryPort(i + 1); };
      const onOk = () => { server.removeListener('error', onErr); resolve({ port: ports[i], url: 'http://127.0.0.1:' + ports[i] + '/', close: () => new Promise((r) => server.close(() => r())) }); };
      server.once('error', onErr); server.once('listening', onOk);
      server.listen(ports[i], '127.0.0.1');
    };
    tryPort(0);
  });
}

/**
 * Audit pages of a served site.
 * opts: { url (server url), base?, pages: ['index.html', …], stubs?: { 'host': (url) => ({ status, headers, body }) | null }, views?, settleMs? }
 * → { ok, results: [per page × view — each with `csp` (the securitypolicyviolation events) and `cspConsole`], requests: ['host/path', …] (every non-loopback request the pages made), flagged }
 */
export async function auditPages({ url, base = '/', pages, stubs = {}, views = VIEWS, settleMs = 3500, extraChecks }) {
  const { chromium } = await loadPlaywright();
  const browser = await chromium.launch();
  const results = []; const requests = [];
  try {
    for (const v of views) {
      for (const pg of pages) {
        const ctx = await browser.newContext({ viewport: { width: v.w, height: v.h }, isMobile: !!v.mobile, hasTouch: !!v.mobile, deviceScaleFactor: 1, userAgent: v.mobile ? 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1 ohana-door-kit-audit' : undefined });
        const rec = { page: pg, view: v.name, ready: false, noFrame: false, errors: [], requests: [], csp: [], cspConsole: [] };
        // every Content-Security-Policy violation the page suffers (the browser's own report), from the first byte: a page whose policy the frame cannot run under shows them here
        await ctx.addInitScript(() => { window.__cspViolations = []; document.addEventListener('securitypolicyviolation', (e) => { window.__cspViolations.push({ directive: e.effectiveDirective, blocked: String(e.blockedURI).slice(0, 120), disposition: e.disposition, sample: String(e.sample || '').slice(0, 60) }); }); });
        await ctx.route('**/*', async (route) => {
          const u = new URL(route.request().url());
          if (u.hostname === '127.0.0.1') return route.continue();
          const key = u.host + u.pathname;
          requests.push(key); rec.requests.push(key);
          const stub = stubs[u.host] ? stubs[u.host](u, route.request()) : null;
          if (stub) return route.fulfill({ status: stub.status || 200, headers: { 'access-control-allow-origin': '*', ...(stub.headers || {}) }, body: stub.body });
          return route.abort();
        });
        const page = await ctx.newPage();
        page.on('pageerror', (e) => rec.errors.push(String(e).slice(0, 160)));
        rec.frameLog = [];
        page.on('console', (m) => { const t = m.text(); if (t.includes('frames:')) rec.frameLog.push(t.slice(0, 200)); if (m.type() === 'error' && /Content Security Policy|Refused to/i.test(t)) rec.cspConsole.push(t.slice(0, 200)); });
        try {
          await page.goto(url.replace(/\/$/, '') + base + pg.replace(/^\//, ''), { waitUntil: 'load', timeout: 30000 });
          try { await page.waitForSelector('#oso-frames[data-osof-ready]', { state: 'attached', timeout: 15000 }); rec.ready = true; } catch (e) { rec.noFrame = true; }
          await page.waitForTimeout(settleMs);
          await page.mouse.move(v.w / 2, v.h / 2);
          const p0 = await page.evaluate(PROBE);
          await page.evaluate(() => window.scrollBy(0, Math.min(Math.max(400, innerHeight * 0.6), Math.max(0, document.documentElement.scrollHeight - innerHeight))));
          await page.waitForTimeout(900);
          const p1 = await page.evaluate(PROBE);
          await page.evaluate(() => window.scrollTo(0, 0));
          await page.waitForTimeout(900);
          const p2 = await page.evaluate(PROBE);
          Object.assign(rec, {
            ver: p0.ver, mode: p0.mode, off: p0.off,
            moved: diffProbes(p0, p1).concat(diffProbes(p0, p2).map((m) => 'back:' + m)),
            textHits: [].concat(p0.textHits, p1.textHits, p2.textHits), ctrlHits: [].concat(p0.ctrlHits, p1.ctrlHits, p2.ctrlHits),
            selfHits: [].concat(p0.selfHits, p1.selfHits, p2.selfHits), sideLeaks: [].concat(p0.sideLeaks, p1.sideLeaks),
            items: p0.items.map((i) => i.kind + '#' + i.id), folded: { top: p0.items.filter((i) => i.folded).length, scrolled: p1.items.filter((i) => i.folded).length },
          });
          rec.csp = await page.evaluate(() => window.__cspViolations || []);
          rec.flag = !!(rec.moved.length || rec.textHits.length || rec.ctrlHits.length || rec.selfHits.length || rec.sideLeaks.length);
          if (extraChecks) rec.extra = await extraChecks(page, v, pg);
        } catch (e) { rec.error = String((e && e.message) || e).slice(0, 200); }
        await ctx.close();
        results.push(rec);
      }
    }
  } finally { await browser.close(); }
  const flagged = results.filter((r) => r.flag || r.noFrame || r.error);
  return { ok: flagged.length === 0, results, requests, flagged };
}

/** `ohana doctor --audit`: serve the project's web root and audit every page. Returns a doctor result. */
export async function runAudit(root, snap) {
  let cfg = null;
  try { cfg = JSON.parse(snap.files.get('ohana.config.json')); } catch (e) { cfg = null; }
  const dir = cfg && cfg.site && typeof cfg.site.dir === 'string' && cfg.site.dir !== '.' ? cfg.site.dir : '';
  const base = (cfg && cfg.site && cfg.site.base) || '/';
  const pages = [...snap.files.keys()].filter((p) => /\.html?$/i.test(p) && (!dir || p.startsWith(dir + '/')) && !/(^|\/)(?:vendor|node_modules|\.[^/]+)\//.test(p)).map((p) => (dir ? p.slice(dir.length + 1) : p)).sort().slice(0, 12);
  const R = (status, message, details = []) => ({ id: 'frame.audit', title: 'the frame audit (headless browser, desktop + 390 px)', status, exit: status === 'fail' ? 1 : 0, message, details });
  if (!pages.length) return R('skip', 'no HTML pages to audit');
  let server;
  try {
    await loadPlaywright();
    server = await startServer(dir ? join(root, dir) : root, { base });
    const stubs = { 'lang.opensourceorchestra.org': () => ({ headers: { 'content-type': 'text/javascript' }, body: '/* language bridge stubbed for the audit */' }) };
    const out = await auditPages({ url: server.url, base, pages, stubs });
    if (out.ok) return R('pass', pages.length + ' page(s) × desktop and phone: no covered text, no overlap, nothing moved');
    return R('fail', out.flagged.length + ' page view(s) flagged', out.flagged.slice(0, 10).map((f) => f.page + ' ' + f.view + ': ' + (f.error || (f.noFrame ? 'no frame rendered' : ['moved ' + f.moved.length, 'text ' + f.textHits.length, 'controls ' + f.ctrlHits.length, 'self ' + f.selfHits.length, 'side ' + f.sideLeaks.length].join(' · ')))));
  } catch (e) {
    return R('skip', 'the browser audit could not run here (' + String((e && e.message) || e).slice(0, 120) + ')');
  } finally { if (server) await server.close(); }
}
