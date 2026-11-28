// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// The door preview of `ohana dev`: static, read-only, loopback; the overlay (chat + totem → the LOCAL hub) lives in the response only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { tmp } from './helpers.mjs';
import { startDoorServer, resolveRequest, injectOverlay, overlayScript, PREVIEW_PORTS } from '../src/cli/devserver.mjs';
import { devOverlay } from '../src/kit/dataset.mjs';
import { makeConfig } from '../src/kit/config.mjs';

const cfg = (over = {}) => { const m = makeConfig({ site: { name: 'Alex Door', origin: 'https://alex.example.org' }, owner: { name: 'Alex' }, agents: [{ slug: 'aria', name: 'Aria', emoji: '🌺', default: true }, { slug: 'pip', name: 'Pip', emoji: '🐦' }], ...over }); return m.config || m; };

function site(t) {
  const dir = tmp(t, 'door-kit-preview-');
  const w = (p, c) => { mkdirSync(join(dir, p, '..'), { recursive: true }); writeFileSync(join(dir, p), c); };
  w('index.html', '<!doctype html><html><head><title>Home</title></head><body><p>hello</p></body></html>');
  w('nohead.html', '<p>no head here</p>');
  w('style.css', 'body{color:#222}');
  w('data.json', '{"a":1}');
  w('sub/index.html', '<html><head lang="en"><meta charset="utf-8"></head><body>sub</body></html>');
  w('.env', 'SECRET=1');
  w('.well-known/ohana.json', '{"ok":true}');
  w('.git/config', '[core]');
  w('sanctuary/keys/owner.key', 'PRIVATE');
  w('bell/.hub-key', 'PRIVATE');
  w('bell/bell.config.json', '{}');
  w('node_modules/x/index.js', 'x');
  w('ohana.config.json', '{}');
  w('docs/bell/readme.html', '<html><head></head></html>');
  return dir;
}

test('devOverlay: chat + totem pointed at a LOOPBACK hub only; nothing without an agent or without the pieces; a non-loopback address throws', () => {
  const c = cfg();
  const o = devOverlay(c, 'http://127.0.0.1:18400');
  assert.deepEqual(Object.keys(o.slots).sort(), ['bottom-right', 'right']);
  const chat = o.slots['bottom-right'][0]; const totem = o.slots.right[0];
  assert.deepEqual([chat.kind, chat.id, chat.hub, chat.name, chat.face], ['chat', 'chat', 'http://127.0.0.1:18400', 'Aria', 'aria']);
  assert.deepEqual([totem.kind, totem.hub, totem.route, totem.faces.map((f) => f.k)], ['totem', 'http://127.0.0.1:18400', 'prefix', ['aria', 'pip']]);
  assert.match(chat.greeting, /an AI agent — a machine, and I say so/);
  assert.equal(devOverlay(c, 'http://localhost:18401/').slots['bottom-right'][0].hub, 'http://localhost:18401');
  for (const bad of ['https://hub.example.org', 'http://example.org', 'http://127.0.0.1.evil.example/', 'http://127.0.0.1:18400/x', 'ftp://127.0.0.1', '', null, undefined]) assert.throws(() => devOverlay(c, bad), /loopback hub address only/, String(bad));
  assert.equal(devOverlay({ ...c, agents: [] }, 'http://127.0.0.1:18400'), null);
  assert.equal(devOverlay({ ...c, frame: { ...c.frame, pieces: ['globe', 'gift'] } }, 'http://127.0.0.1:18400'), null);
  assert.deepEqual(Object.keys(devOverlay({ ...c, frame: { ...c.frame, pieces: ['chat'] } }, 'http://127.0.0.1:18400').slots), ['bottom-right']);
});

test('overlay injection: one line first in <head> (or on top of a page with no head); `<` is escaped so no page or agent text can close the tag; the page is otherwise untouched', () => {
  const ov = { slots: { 'bottom-right': [{ kind: 'chat', id: 'chat', greeting: '</script><script>alert(1)</script> ' }] } };
  const html = '<!doctype html><html><head><title>x</title></head><body>b</body></html>';
  const out = injectOverlay(html, ov);
  assert.ok(out.startsWith('<!doctype html><html><head><script>window.__framesOverlay='));
  assert.equal(out.replace(overlayScript(ov), ''), html, 'only that one line was added');
  assert.ok(!overlayScript(ov).slice(8, -9).includes('<'), 'no raw < inside the script');
  assert.ok(!overlayScript(ov).includes(' '));
  assert.ok(injectOverlay('<p>x</p>', ov).startsWith('<script>window.__framesOverlay='));
  assert.match(injectOverlay('<html lang="en"><HEAD data-x="1"><meta></HEAD></html>', ov), /<HEAD data-x="1"><script>window\.__framesOverlay=/);
  // the script is valid JS that sets exactly the overlay
  const body = overlayScript(ov).slice('<script>'.length, -'</script>'.length);
  const win = {}; new Function('window', body)(win);
  assert.deepEqual(win.__framesOverlay, ov);
});

test('resolveRequest: dotfiles (except .well-known), sanctuary/, bell/, node_modules/, the config, traversal, NUL, backslashes and symlinks out of the web root are all refused; the base path is honoured', (t) => {
  const dir = site(t);
  const ok = (p, base = '/') => resolveRequest(dir, base, p);
  for (const p of ['/', '/index.html', '/style.css', '/data.json', '/sub/', '/sub/index.html', '/.well-known/ohana.json', '/nohead.html', '/index.html?x=1#frag']) assert.ok(ok(p), p);
  for (const p of ['/.env', '/.git/config', '/sanctuary/keys/owner.key', '/bell/.hub-key', '/bell/bell.config.json', '/node_modules/x/index.js', '/ohana.config.json', '/docs/bell/readme.html',
    '/../etc/passwd', '/sub/../../x', '/%2e%2e/%2e%2e/etc/passwd', '/sub/%2e%2e/%2e%2e/x', '/a%00b', '/sub\\..\\x', '/nope.html', '/%E0%A4%A', '//etc/passwd']) assert.equal(ok(p), null, p);
  assert.equal(ok('/repo/index.html', '/repo/') !== null, true);
  assert.equal(ok('/index.html', '/repo/'), null, 'outside the base path');
  const out = tmp(t, 'door-kit-outside-');
  writeFileSync(join(out, 'secret.txt'), 'outside');
  symlinkSync(join(out, 'secret.txt'), join(dir, 'link.txt'));
  symlinkSync(out, join(dir, 'linkdir'));
  assert.equal(ok('/link.txt'), null, 'a symlink out of the web root is not followed');
  assert.equal(ok('/linkdir/secret.txt'), null);
});

test('the preview server: loopback 18410–18419, GET/HEAD only, overlay in HTML responses only, no-store, the hub key is never reachable, closes cleanly', async (t) => {
  const dir = site(t);
  let overlay = null;
  const srv = await startDoorServer({ webRoot: dir, overlay: () => overlay });
  t.after(() => srv.close());
  assert.ok(srv.port >= PREVIEW_PORTS[0] && srv.port <= PREVIEW_PORTS[1], 'port ' + srv.port);
  assert.match(srv.url, /^http:\/\/127\.0\.0\.1:184\d\d\/$/);
  let r = await fetch(srv.url);
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-type'), /^text\/html/);
  assert.equal(r.headers.get('cache-control'), 'no-store');
  assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
  assert.ok(!(await r.text()).includes('__framesOverlay'), 'no overlay until there is one');
  overlay = devOverlay(cfg(), 'http://127.0.0.1:18400');
  const html = await (await fetch(srv.url)).text();
  assert.match(html, /<head><script>window\.__framesOverlay=\{"slots":/);
  assert.ok(html.includes('"hub":"http://127.0.0.1:18400"'));
  assert.ok(!(await (await fetch(srv.url + 'style.css')).text()).includes('__framesOverlay'));
  assert.ok(!(await (await fetch(srv.url + 'data.json')).text()).includes('__framesOverlay'));
  assert.match(await (await fetch(srv.url + 'sub/')).text(), /<head lang="en"><script>window\.__framesOverlay=/);
  for (const p of ['bell/.hub-key', 'sanctuary/keys/owner.key', '.env', '.git/config', '..%2f..%2fetc%2fpasswd']) assert.equal((await fetch(srv.url + p)).status, 404, p);
  assert.equal((await fetch(srv.url, { method: 'POST', body: 'x' })).status, 405);
  assert.equal((await fetch(srv.url, { method: 'PUT', body: 'x' })).status, 405);
  r = await fetch(srv.url + 'style.css', { method: 'HEAD' });
  assert.equal(r.status, 200); assert.equal(await r.text(), '');
  assert.equal((await fetch(srv.origin + '/ohana.config.json')).status, 404);
  // DNS rebinding: a request that names any other host is refused, even on the right socket
  const { request } = await import('node:http');
  const status = (host) => new Promise((resolve, reject) => { const r = request({ host: '127.0.0.1', port: srv.port, path: '/', headers: { host } }, (res) => { res.resume(); resolve(res.statusCode); }); r.on('error', reject); r.end(); });
  assert.equal(await status('evil.example.net'), 421);
  assert.equal(await status('evil.example.net:' + srv.port), 421);
  assert.equal(await status('127.0.0.1.evil.example.net:' + srv.port), 421);
  assert.equal(await status('localhost:' + srv.port), 200);
  assert.equal(await status('127.0.0.1:' + srv.port), 200);
  // a second server takes the next free port in the range; an explicit port outside is the caller's business (the CLI validates it)
  const srv2 = await startDoorServer({ webRoot: dir });
  t.after(() => srv2.close());
  assert.notEqual(srv2.port, srv.port);
  await srv.close();
  await assert.rejects(() => fetch(srv.url), /fetch failed/);
});
