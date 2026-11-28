// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// LAW L10 — NOTHING CONNECTS UNTIL YOU ACT (Frames laws). Test id: laws/no-early-network.
// No chat, no wallet, no audio, no video, no RPC, no third party before a tap — asserted by a TRAFFIC RECORDER over every page of a really generated door (front pages, gift, theater, radio),
// desktop and phone, with the chat and the totem on the page and a hub address that nobody may call. Browser, under the container-wide lock (skipped, declared, with OHANA_NO_BROWSER=1).
// The classification is a pure function, so a MUTATION TWIN can hand it a page that connects eagerly (a hub call, media, a third party, a JSON-RPC POST) and see it flagged.
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { REPO, PW_LOCK, tmp, freePort, browserSkipReason } from '../lib/env.mjs';
import { run } from '../lib/proc.mjs';
import { buildDoor } from '../lib/door.mjs';
import { makeRooms } from '../lib/rooms.mjs';

const SKIP = browserSkipReason();
const PAGES = ['index.html', 'about.html', 'contact.html', 'gift/index.html', 'theater/index.html', 'radio/index.html'];
const LANG = 'lang.opensourceorchestra.org';
const MEDIA_EXT = /\.(?:wav|mp3|ogg|oga|mp4|webm|m4a|aac|flac|opus|vtt)(?:\?|$)/i;
const LAZY_GIFT = /\/gift\/(?:rail-core|plan|registry|x402|amounts|evm|eip712|secp256k1|keccak|address|bytes|wallets|manifest)\.m?js/;
/** The frames' wallet door (v0.1.12) loads its connect module LAZILY: on the first hover / touch / focus on the 🌊 (or the tap itself) — never at page load. The recorder marks `afterIntent` on a request that
 *  came after such a gesture; the same file requested before one is an early connection. (A generated door wears no 🌊 of the frames — a fork pays itself — so today nothing asks for it at all.) */
const WALLET_MODULE = /\/lib\/owh(?:-qr|-signup)?(?:\.min)?\.js(?:\?|$)/;

/**
 * What a page may ask for before anybody taps: its own origin's files (text, scripts, styles, data) — never another origin, the hub, a facilitator, an RPC node, media, a POST.
 * → [{ rule, request }] (empty = clean). `ctx` = { doorOrigin, hub }.
 */
export function classify(requests, ctx, { page = '' } = {}) {
  const bad = [];
  const hubOrigin = new URL(ctx.hub).origin;
  for (const r of requests) {
    const why = [];
    if (r.origin === hubOrigin) why.push('hub');
    else if (r.origin !== ctx.doorOrigin) why.push('third-party');           // the language bridge too: a generated door's default pieces leave the 🌐 globe out (an owner who adds it chooses to, and the doctor names the script)
    if (r.type === 'media' || r.type === 'websocket' || r.type === 'eventsource' || MEDIA_EXT.test(r.path)) why.push('media-or-stream');
    if (r.method !== 'GET' && r.method !== 'HEAD') why.push('not-a-read');
    if (/jsonrpc|eth_[a-z]+|\/rpc\b/i.test(r.path)) why.push('rpc');
    if (/gift\/index\.html$/.test(page) && LAZY_GIFT.test(r.path)) why.push('card-code-before-tap');
    if (WALLET_MODULE.test(r.path) && !r.afterIntent) why.push('wallet-code-before-intent');
    for (const rule of why) bad.push({ rule, request: `${r.method} ${r.origin}${r.path}` });
  }
  return bad;
}

describe('laws/no-early-network (L10)', () => {
  const S = {};
  before(() => { S.base = tmp(null, 'ohana-l10-'); });
  after(() => { rmSync(S.base, { recursive: true, force: true }); });

  it('L10 · the classifier is pure and can fail: it flags a hub call, media, a third party, a JSON-RPC POST and the gift card\'s code before a tap — and passes a quiet page', () => {
    const ctx = { doorOrigin: 'http://127.0.0.1:18410', hub: 'http://127.0.0.1:18401' };
    const q = (origin, path, method = 'GET', type = 'fetch') => ({ origin, host: origin.replace(/^https?:\/\//, ''), path, method, type });
    assert.deepEqual(classify([q(ctx.doorOrigin, '/'), q(ctx.doorOrigin, '/vendor/frames/frames.js', 'GET', 'script'), q(ctx.doorOrigin, '/theater/data/channels.json')], ctx), []);
    const rules = (reqs, page) => classify(reqs, ctx, { page }).map((b) => b.rule);
    assert.ok(rules([q('http://127.0.0.1:18401', '/poll?session=x')]).includes('hub'));
    assert.ok(rules([q('https://cdn.example', '/x.js', 'GET', 'script')]).includes('third-party'));
    assert.ok(rules([q('https://' + LANG, '/lang.js', 'GET', 'script')]).includes('third-party'), 'the language bridge at page load is a third party before a tap');
    assert.ok(rules([q(ctx.doorOrigin, '/radio/media/a.wav', 'GET', 'media')]).includes('media-or-stream'));
    assert.ok(rules([q(ctx.doorOrigin, '/rpc', 'POST')]).includes('not-a-read') && rules([q(ctx.doorOrigin, '/eth_chainId')]).includes('rpc'));
    assert.ok(rules([q(ctx.doorOrigin, '/gift/rail-core.mjs', 'GET', 'script')], 'gift/index.html').includes('card-code-before-tap'));
    assert.ok(!rules([q(ctx.doorOrigin, '/gift/rail.js', 'GET', 'script')], 'gift/index.html').includes('card-code-before-tap'), 'rail.js itself is the click handler: allowed');
    // the frames' wallet door: its connect module may be fetched after a hover / touch / focus / tap on the 🌊 and not before
    assert.ok(rules([q(ctx.doorOrigin, '/vendor/frames/lib/owh.js', 'GET', 'script')]).includes('wallet-code-before-intent'), 'owh.js at page load is an early connection');
    assert.ok(rules([q(ctx.doorOrigin, '/vendor/frames/lib/owh-qr.min.js', 'GET', 'script')]).includes('wallet-code-before-intent'), 'so is its QR module');
    assert.deepEqual(rules([{ ...q(ctx.doorOrigin, '/vendor/frames/lib/owh.js', 'GET', 'script'), afterIntent: true }]), [], 'after the first hover / touch / focus / tap of the 🌊 the lazy load is the design');
  });

  it('L10 · every page of a generated door — front pages, gift, theater, radio — in both views: no chat, no wallet, no audio or video, no RPC, no third party before a tap', { skip: SKIP, timeout: 1800000 }, async () => {
    const d = await buildDoor(S.base);
    await makeRooms(d.root, d.owner, join(S.base, 'rooms'));
    const hubPort = await freePort(18400, 18409);
    const hub = 'http://127.0.0.1:' + hubPort;
    const spec = join(S.base, 'spec.json');
    writeFileSync(spec, JSON.stringify({ mode: 'network', root: d.root, pages: PAGES, hub }));
    const r = await run('flock', ['-w', '1500', PW_LOCK, process.execPath, join(REPO, 'tests', 'laws', 'browser', 'pages.mjs'), spec], { timeoutMs: 1700000 });
    assert.equal(r.code, 0, 'browser run: ' + r.err.slice(-500) + r.out.slice(-300));
    const res = JSON.parse(r.out.trim().split('\n').pop());
    assert.deepEqual(res.errors, [], res.errors.join(' | '));
    assert.equal(res.results.length, PAGES.length * 2);
    for (const v of res.results) {
      const where = `${v.page} (${v.view})`;
      assert.ok(v.requests.length >= 1, where + ': the page itself was loaded');
      const doorOrigin = v.requests[0].origin;
      assert.deepEqual(classify(v.requests, { doorOrigin, hub }, { page: v.page }), [], where + ': nothing connected before a tap — ' + JSON.stringify(v.requests.map((x) => x.path)).slice(0, 400));
      assert.equal(v.walletTouched, 0, where + ': window.ethereum was never touched (no wallet prompt, no account request)');
      assert.deepEqual(v.errors, [], where + ': no page error');
      assert.ok(v.requests.some((x) => /\/vendor\/frames\/frames\.js$/.test(x.path)), where + ': the frame itself did load (the recorder saw a real page)');
    }
    // the recorder CAN fail: the eager fixture page is flagged on every rule it breaks
    const m = res.mutation;
    const flagged = classify(m.requests.filter((x) => x.path !== '/eager.html'), { doorOrigin: m.doorOrigin, hub: m.hub }, { page: 'eager.html' }).map((b) => b.rule);
    for (const rule of ['hub', 'third-party', 'media-or-stream', 'not-a-read', 'rpc']) assert.ok(flagged.includes(rule), `the eager page's ${rule} was flagged: ${JSON.stringify(flagged)}`);
  });
});
