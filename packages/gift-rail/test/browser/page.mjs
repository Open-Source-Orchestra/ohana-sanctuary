// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// The page the browser suite loads: some ordinary words and links (so "nothing covered" is testable), one trigger button, and the
// module script that installs a FAKE wallet (synthetic keys) and mounts the rail from window.__CASE__ (injected by the runner).
export function pageHtml() {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>A door that takes gifts</title>
<style>
  body{margin:0;font:16px/1.6 Georgia,serif;background:#fdfaf3;color:#1b1b1b}
  main{max-width:560px;margin:0 auto;padding:24px 16px}
  a{color:#0b5cad} button#give{min-height:44px;padding:8px 16px;font-size:16px;background:#1b1b1b;color:#fdfaf3;border:0;border-radius:10px}
</style></head>
<body>
<main>
  <h1>Songs from a small door</h1>
  <p>This is a page with ordinary words on it. The card must never sit on top of them unless the visitor asked for it.</p>
  <p><a href="#about">A link in the middle of the text</a> and some more words, so a covered line would be noticed at once.</p>
  <p><button id="give" type="button">Give a gift</button></p>
  <div id="embed"></div>
  <p>More words below the button, to prove the page is still there and still readable.</p>
</main>
<script type="module">
  import { createDemoWallet, createSyntheticSigner } from '/pkg/src/demo-wallet.mjs';
  const cfg = window.__CASE__;
  const big = (o) => JSON.parse(JSON.stringify(o), (_k, v) => (typeof v === 'string' && /^\\d+n$/.test(v) ? BigInt(v.slice(0, -1)) : v));
  if (cfg.hostileCss) { const s = document.createElement('style'); s.textContent = 'button{display:none!important}*{color:red!important;font-size:3px!important}select,input{visibility:hidden!important}'; document.head.append(s); }
  window.__events = [];
  for (const n of ['gift:sent', 'gift:refused', 'gift:open', 'gift:close']) window.addEventListener(n, (e) => window.__events.push({ type: n, detail: e.detail }));
  let provider = null;
  if (!cfg.noWallet) {
    provider = createDemoWallet({ signer: createSyntheticSigner(cfg.signerSeed), chainId: cfg.chainId, chains: big(cfg.chains), behavior: big(cfg.behavior || {}) });
    window.ethereum = provider;
    window.__wallet = provider;
  }
  if (cfg.framesProposal) {
    // the PATCHED frames gift piece (proposals/frames-gift-v2.patch applied to the real v0.1.7 file) against a minimal frames ctx
    const code = await (await fetch('/proposal/gift.patched.js')).text();
    window.FRAMES = {};
    new Function('FRAMES', code)(window.FRAMES);
    window.__ctxEvents = []; window.__panel = { opened: 0, closed: 0 };
    const h = (tag, attrs, ...kids) => { const e = document.createElement(tag); for (const [k, v] of Object.entries(attrs || {})) e.setAttribute(k, v); for (const kid of kids.flat()) if (kid != null) e.append(kid.nodeType ? kid : document.createTextNode(String(kid))); return e; };
    const body = document.getElementById('embed');
    const ctx = { h, t: (_k, d) => d, css() {}, emit: (n, d) => window.__ctxEvents.push([n, d]), item: { id: 'gift', href: 'https://example.org/pool' }, data: { gift: cfg.framesGift },
      panel: () => ({ body, open() { window.__panel.opened++; }, close() { window.__panel.closed++; } }) };
    document.getElementById('give').addEventListener('click', (e) => { e.preventDefault(); window.__opened = window.FRAMES.gift.open(ctx, ctx.item); });
    window.__ready = true;
  } else {
  const { mount } = await import('/pkg/src/rail.js');
  const opts = { registry: cfg.registry, wallets: cfg.wallets || undefined, anchor: '#give', ...cfg.mountOptions };
  if (cfg.urls) { delete opts.registry; delete opts.wallets; opts.registryUrl = cfg.urls.registry; opts.walletsUrl = cfg.urls.wallets; }   // fetched by the card at the first tap
  if (cfg.fixedNonce) opts.random = (n) => new Uint8Array(n).fill(7);
  if (cfg.embed) { opts.mode = 'embed'; opts.container = '#embed'; delete opts.anchor; opts.onClose = () => { window.__closed = true; }; }
  window.__rail = mount(opts);
  window.__ready = true;
  }
</script>
</body></html>`;
}
