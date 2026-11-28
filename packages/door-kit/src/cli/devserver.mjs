// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// The static door preview of `ohana dev`: your site folder on 127.0.0.1:18410–18419 (loopback only), read-only, GET/HEAD only.
//  * HTML pages get ONE extra line in <head>: `window.__framesOverlay = {…}` — the chat and totem pieces pointed at the LOCAL hub. It lives in
//    the response only; no file of yours is touched, and the published dataset never carries a loopback address.
//  * Never served: dotfiles (except .well-known), sanctuary/ (keys and capsules), bell/ (the hub key), node_modules/, ohana.config.json.
//  * Paths are re-validated (no `..`, no NUL, no symlink out of the web root).
import { createServer } from 'node:http';
import { createReadStream, lstatSync, realpathSync, readFileSync, statSync } from 'node:fs';
import { extname, join, resolve, sep } from 'node:path';
import { classifyCspBlock, parsePolicy, cspMetaTag } from '../kit/csp.mjs';
import { readMarkerBlock } from '../kit/html.mjs';

export const PREVIEW_PORTS = [18410, 18419];
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.htm': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.jsonc': 'application/json; charset=utf-8', '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/plain; charset=utf-8', '.xml': 'application/xml; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.gif': 'image/gif', '.webp': 'image/webp', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.woff': 'font/woff', '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg',
  '.mp4': 'video/mp4', '.webm': 'video/webm', '.vtt': 'text/vtt; charset=utf-8', '.srt': 'text/plain; charset=utf-8', '.webmanifest': 'application/manifest+json',
};
// DOOR-11: private-looking names are refused on the URL AND on the REAL path (a link inside the root that points into sanctuary/ is no way round),
// without regard to case (a case-insensitive filesystem answers /Sanctuary/ with the folder sanctuary/).
const DENY_NAMES = new Set(['sanctuary', 'bell', 'node_modules', 'ohana.config.json']);
const DENY_SHAPES = /(?:\.(?:passphrase|pkcs8|key|pem)$|^ref\.key$|^\.hub-key$)/i;
const denied = (seg) => { const l = seg.toLowerCase(); return (l.startsWith('.') && l !== '.well-known') || DENY_NAMES.has(l) || DENY_SHAPES.test(l); };
const HEAD_RE = /<head(?:\s[^>]*)?>/i;
const HOST_OK = /^(?:127\.0\.0\.1|localhost|\[::1\]):\d{1,5}$/;

/** One line of script for the page: the overlay as JSON with `<` escaped, so no page text can ever close the tag. */
export function overlayScript(overlay) {
  const json = JSON.stringify(overlay).replace(/</g, '\\u003c').split(String.fromCharCode(0x2028)).join('\\u2028').split(String.fromCharCode(0x2029)).join('\\u2029');
  return '<script>window.__framesOverlay=' + json + ';</script>';
}

/** Put the overlay line first in <head> (or at the very top of a page without one). */
export function injectOverlay(html, overlay) {
  const tag = overlayScript(overlay);
  const m = HEAD_RE.exec(html);
  return m ? html.slice(0, m.index + m[0].length) + tag + html.slice(m.index + m[0].length) : tag + html;
}

/**
 * A page the kit gave a Content-Security-Policy (src/kit/csp.mjs) would stop the preview's chat from reaching the LOCAL hub: the policy lists the door's real hub, never a loopback
 * address (a loopback address in a published page would send every visitor's browser to the visitor's own machine). So, in the RESPONSE only, a policy the kit wrote gets the
 * loopback hubs of the overlay in its `connect-src`. The overlay's own inline script needs nothing: it sits before the policy's <meta>, and a policy governs what follows it. A policy
 * of the owner's is never touched. → the page, changed or not.
 */
export function relaxCspForPreview(html, overlay) {
  const hubs = [];
  for (const items of Object.values((overlay && overlay.slots) || {})) for (const it of Array.isArray(items) ? items : []) if (it && typeof it.hub === 'string' && LOOPBACK_ORIGIN.test(it.hub)) hubs.push(it.hub.replace(/\/+$/, ''));
  if (!hubs.length) return html;
  const inner = readMarkerBlock(html, 'csp');
  if (inner === null) return html;
  const cls = classifyCspBlock(inner);
  if (cls.kind !== 'ours') return html;
  const d = parsePolicy(cls.policy);
  d.set('connect-src', [...new Set([...d.get('connect-src'), ...hubs])]);
  const policy = [...d.entries()].map(([k, v]) => k + ' ' + v.join(' ')).join('; ');
  return html.replace(inner, '\n' + cspMetaTag(policy) + '\n');
}
const LOOPBACK_ORIGIN = /^http:\/\/(?:127\.0\.0\.1|localhost):\d{1,5}\/?$/;

/** → a safe absolute file path inside `webRoot` for a URL path, or null (never throws). `base` is site.base ("/" or "/repo/"). */
export function resolveRequest(webRoot, base, urlPath) {
  let p;
  try { p = decodeURIComponent(urlPath.split('?')[0].split('#')[0]); } catch (e) { return null; }
  if (p.includes('\u0000') || p.includes('\\')) return null;
  if (base !== '/') { if (!p.startsWith(base)) return null; p = '/' + p.slice(base.length); }
  const segs = p.split('/').filter((s) => s !== '' && s !== '.');
  if (segs.some((s) => s === '..')) return null;
  for (const s of segs) if (denied(s)) return null;
  let abs = join(webRoot, ...segs);
  try {
    let st = lstatSync(abs);
    if (st.isDirectory()) { abs = join(abs, 'index.html'); st = lstatSync(abs); }
    if (!st.isFile() && !st.isSymbolicLink()) return null;
    const real = realpathSync(abs);
    const rootReal = realpathSync(webRoot);
    if (real !== rootReal && !real.startsWith(rootReal + sep)) return null;
    if (real !== rootReal && real.slice(rootReal.length + 1).split(sep).some(denied)) return null;   // a link inside the root that points at sanctuary/ or a key
    return statSync(real).isFile() ? real : null;
  } catch (e) { return null; }
}

/**
 * Start the preview. opts: { webRoot, base='/', overlay (object | null | () => object | null — read per request), port: 'auto'|number in 18410–18419 }.
 * → { url, port, close() }. Binds 127.0.0.1 only.
 */
export async function startDoorServer({ webRoot, base = '/', overlay = null, port = 'auto' } = {}) {
  const root = resolve(webRoot);
  const server = createServer((req, res) => {
    const send = (status, body, type = 'text/plain; charset=utf-8') => { res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer' }); res.end(req.method === 'HEAD' ? undefined : body); };
    if (!HOST_OK.test(String(req.headers.host || ''))) return send(421, 'this preview answers only to its loopback address');   // a page on another site cannot reach it through a name that points here (DNS rebinding)
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(405, 'GET and HEAD only');
    const file = resolveRequest(root, base, req.url || '/');
    if (!file) return send(404, 'not found');
    const type = TYPES[extname(file).toLowerCase()] || 'application/octet-stream';
    const ov = typeof overlay === 'function' ? overlay() : overlay;
    if (/^text\/html/.test(type) && ov) {
      let html;
      try { html = readFileSync(file, 'utf8'); } catch (e) { return send(404, 'not found'); }
      return send(200, relaxCspForPreview(injectOverlay(html, ov), ov), type);
    }
    res.writeHead(200, { 'content-type': type, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer' });
    if (req.method === 'HEAD') return res.end();
    const s = createReadStream(file);
    s.on('error', () => res.destroy());
    s.pipe(res);
  });
  const tryPort = (p) => new Promise((ok, no) => { const onErr = (e) => { server.off('listening', onOk); no(e); }; const onOk = () => { server.off('error', onErr); ok(); }; server.once('error', onErr); server.once('listening', onOk); server.listen(p, '127.0.0.1'); });
  let bound = 0;
  if (port === 'auto') {
    for (let p = PREVIEW_PORTS[0]; p <= PREVIEW_PORTS[1] && !bound; p++) { try { await tryPort(p); bound = p; } catch (e) { if (e.code !== 'EADDRINUSE') throw e; } }
    if (!bound) throw new Error('no free port in ' + PREVIEW_PORTS.join('–'));
  } else { await tryPort(port); bound = port; }
  return {
    url: 'http://127.0.0.1:' + bound + base,
    origin: 'http://127.0.0.1:' + bound,
    port: bound,
    close: () => new Promise((done) => { server.close(() => done()); if (server.closeAllConnections) server.closeAllConnections(); }),
  };
}
