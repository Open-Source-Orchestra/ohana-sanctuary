// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
//
// rail.js — the browser gift card (gift-0.1 §3). Vanilla ES2020 module, no framework, no build step, no external requests.
//   <script type="module">
//     import { mount } from '/gift/rail.js';          // also available as window.OhanaGiftRail.mount
//     mount({ registry, wallets, anchor: '#give' });  // wallets = the owner's SIGNED artist.json (fork-wallet/0.1)
//   </script>
// Laws it keeps (each has a test):
//   L10 nothing connects until you act — mount() only attaches a click handler; the card's code, the wallet, any RPC and the
//       facilitator are touched AFTER the first tap. No cookies, no storage, no trackers.
//   L21 forks pay themselves — the recipient comes ONLY from the owner's signed manifest, verified in the page against the page's
//       origin. No manifest, or a manifest that fails verification ⇒ no card controls at all ("awaiting the owner's wallet").
//   L9  nothing covered — the card is a dialog the visitor asked for; closed, it leaves nothing on the page. It lives in a shadow
//       root (host CSS cannot break it, ours cannot leak out), uses literal colours, folds on Esc / ✕ / backdrop, traps focus,
//       honours reduced motion, and is usable at 390 px.
//   Honest status — routes come from the registry's `status` only: x402 gas-free ⇐ a `live` row with a facilitator that has
//       settled for us; direct ERC-20 ⇐ an onchain-verified token; native gift ⇐ any EVM chain (even one NOT in the registry).
//   Verify before you sign — the visitor's own wallet re-checks the token (code, symbol, decimals, name, EIP-712 domain separator)
//       before ANY signature or transfer, and the page refuses on any mismatch, and on a wallet that is not on the chain chosen.

const LABELS = {
  open: 'Give',
  title: (artist) => (artist ? `Give to ${artist}` : 'Give a gift'),
  intro: 'Gifts go straight from your wallet to the owner\'s wallet. Nobody in between holds anything, and nothing is stored about you.',
  recipient: 'Recipient wallet',
  signed: 'signed by its owner ✓',
  signedFor: (origin) => `signed for ${origin}`,
  connect: 'Give with my wallet',
  connecting: 'Opening your wallet…',
  noWallet: 'No wallet was found in this browser. You can still give by hand: send to the address above on any EVM chain (the chain\'s own token), or USDC where it is listed.',
  copy: 'Copy address',
  copied: 'Copied',
  byHand: 'Other networks — by hand',
  byHandNote: 'Proposed by the site, not signed by the owner. Check it with the owner before sending.',
  chain: 'Chain',
  currentChain: (id) => `The chain my wallet is on (chain ${id}) — its own token only`,
  route: 'How',
  routeX402: (sym) => `${sym} · gas-free signature (x402) — you pay no network fee`,
  routeErc20: (sym) => `${sym} · direct token transfer — you pay the network fee`,
  routeNative: (sym) => `${sym || 'The chain\'s own token'} · direct transfer — you pay the network fee`,
  amount: 'Amount',
  customUsd: 'Other amount in USD',
  customNative: (sym) => `Amount in ${sym || 'the chain\'s own token'}`,
  approx: (usd, src, asOf) => `≈ $${usd} at the price you configured (${src}, ${asOf})`,
  noPrice: 'No price source is configured, so no dollar figure is shown for this token.',
  review: (amt, sym, chain, to) => `You send ${amt} ${sym} on ${chain} to ${to}.`,
  send: 'Send',
  cancel: 'Cancel',
  close: 'Close',
  done: 'Sent. Mahalo!',
  receipt: 'See the receipt',
  demoReceipt: 'This was a demo: nothing real moved, and this is not a real transaction.',
  mockReceipt: 'The payment service reported a test settlement, so there is no receipt link.',
  demoBanner: 'Demo — no real funds',
  awaiting: 'Awaiting the owner\'s wallet. Nothing can be sent from here until the owner signs it for this site.',
  awaitingWhy: (code) => `The wallet file did not pass its checks (${code}).`,
  badRegistry: 'The chain list failed its own checks, so nothing is offered.',
  loadFailed: 'The card could not load its code, so nothing is offered. Nothing was sent.',
  machines: 'This card is software made by machines and humans together; it is not a person.',
  credit: 'Gift rail by Open Source Orchestra · open source (GPL-3.0-or-later)',
  declined: 'You declined in your wallet. Nothing was sent.',
  noAccount: 'Your wallet did not return an account. Nothing was sent.',
  chainMoved: (id) => `Your wallet is now on chain ${id}. Please review and send again. Nothing was sent.`,
  pending: 'Your wallet already has a request waiting — open it to continue.',
  wrongChain: (want, got) => `Your wallet is on chain ${got}, not ${want}. Nothing was sent.`,
  chainFlapped: 'Your wallet changed chain while the gift was being prepared. Please review and send again. Nothing was sent.',
  tokenMismatch: (what) => `The token at that address does not match what we expected (${what}). Nothing was sent.`,
  tooMuch: 'That is a large gift. Please send it from your wallet directly, or in parts.',
  tooMuchNative: (max, sym) => `This page allows at most ${max} ${sym} in one gift. Please send more from your wallet directly, or in parts.`,
  needAmount: 'Enter an amount above zero.',
  tooManyDecimals: (n) => `At most ${n} decimal places.`,
  notEnough: (sym) => `Your wallet does not hold enough ${sym} here. Nothing was sent.`,
  signing: 'Check your wallet to sign. This is a signature, not a payment by itself.',
  sending: 'Check your wallet to confirm.',
  settling: 'Settling…',
  checking: 'Checking the token through your wallet…',
  switching: (name) => `Switching your wallet to ${name}…`,
  // the swap route (src/swap): any token → USDC through Uniswap, split 96.3 / 3.69 / 0.01 by the router inside the visitor's own transaction
  routeSwap: (sym) => `${sym || 'ETH'} → lands as USDC through Uniswap, split 96.3 / 3.69 / 0.01 — you pay the network fee`,
  quote: 'Quote',
  quoting: 'Asking two independent sources for the price…',
  swapNeedsRpc: 'This page has no second price source configured, so nothing is offered on this route. Nothing was sent.',
  swapRefused: (why) => `The price could not be agreed (${why}). Nothing was sent.`,
  swapPreview: 'Your wallet will be asked to send exactly this:',
  sendSwap: 'Send with my wallet',
  // the swap route's swap.firstGift flag (6 Dec 2026): dollars in, a rehearsal on Base before the wallet is asked, a kill switch, a fresh call only
  reviewSwapUsd: (usd, chain) => `You give about $${usd} in ETH on ${chain}; Uniswap's router turns it into USDC and pays the three configured addresses inside the same transaction. Tap Quote: the exact call is rehearsed on Base and shown to you before your wallet is asked.`,
  swapClosed: 'This route is paused by the page\'s owner right now. Nothing was sent.',
  simulating: 'Rehearsing your exact transaction on Base through two public sources — nothing is sent…',
  simRefused: (why) => `The rehearsal on Base did not pass (${why}), so your wallet was not asked. Nothing was sent.`,
  swapStale: 'That quote is older than a minute — tap Quote again for a fresh one. Nothing was sent.',
  simShown: 'Rehearsed on Base (nothing was sent):',
  reviewSwap: (amt, sym, chain) => `You send ${amt} ${sym} on ${chain}; Uniswap's router turns it into USDC and pays the three configured addresses inside the same transaction. Tap Quote to see exactly what your wallet will be asked.`,
  // EIP-6963: every wallet this browser announced, equal, alphabetical; the wallet's own announced name is the only name shown
  pickWallet: 'More than one wallet is installed here. Every wallet this browser announced, in alphabetical order — choose the one to give with:',
  legacyWallet: 'The wallet installed in this browser',
  // wallet-friends (packages/wallet-friends, 5 Dec 2026): the same wallets, in announce order, each with its friend; the picker folds in place inside the card
  pickerClosed: 'Closed. Nothing was asked of any wallet.',
  friendWith: (name) => `${name} is with you.`,
  friendShield: (name) => `${name} raised a shield: something on this page asks for secret words. A wallet never needs them from a page. Nothing was sent.`,
};

const MAX_USD = 10000;
const HEX64 = /^0x[0-9a-fA-F]{64}$/;   // the only shape a transaction hash may have on its way into a link, an event or markup (the SITE-2 rule)
const NATIVE_DECIMALS = 18;   // GIFT-3 (PAʻA): every EVM native currency counts in wei; the card never takes this number from data
const USER_REJECT = new Set([4001, 'ACTION_REJECTED']);

const CSS = `
:host{all:initial}
*,*::before,*::after{box-sizing:border-box}
.backdrop{position:fixed;inset:0;z-index:2147483000;display:flex;align-items:center;justify-content:center;padding:12px;background:rgba(6,3,10,.8);font:16px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;color:#f5efe6}
.embed{position:static;inset:auto;z-index:auto;display:block;padding:0;background:transparent}
.card{position:relative;width:min(440px,100%);max-height:calc(100vh - 24px);max-height:calc(100dvh - 24px);overflow:auto;background:#120a1c;border:1px solid #7c4ba8;border-radius:18px;padding:22px 20px 18px;box-shadow:0 10px 50px rgba(0,0,0,.6)}
.embed .card{width:100%;max-height:none;box-shadow:none}
.card:focus,h2:focus{outline:none}
h2{margin:0 48px 8px 0;font-size:19px;line-height:1.3;font-weight:700}
p{margin:0 0 12px}
.sub,.honest,.hint,.credit{color:#cfc6e8;font-size:14px;line-height:1.5}
.honest,.credit{margin:12px 0 0;font-size:12.5px}
.credit{margin-top:4px}
.x{position:absolute;top:6px;right:6px;width:44px;height:44px;border:0;border-radius:12px;background:transparent;color:#cfc6e8;font-size:20px;line-height:1;cursor:pointer}
.x:hover{background:#2a1a3d}
button,select,input{font:inherit}
.btn{min-height:44px;padding:9px 14px;border-radius:12px;border:1px solid #6b5390;background:#0b0710;color:#f5efe6;cursor:pointer}
.btn:hover{border-color:#a98bd6}
.btn[aria-pressed="true"]{border-color:#7fd8a4;color:#7fd8a4;background:#0f1a14}
.primary{display:block;width:100%;background:#7fd8a4;border-color:#7fd8a4;color:#0b0710;font-weight:700}
.primary:hover{background:#98e4b8;border-color:#98e4b8}
.primary:disabled{opacity:.55;cursor:not-allowed}
.ghost{background:transparent}
:focus-visible{outline:3px solid #fbe2a0;outline-offset:2px}
fieldset{margin:0 0 14px;padding:0;border:0;min-width:0}
legend,label.l{display:block;margin:0 0 6px;padding:0;font-weight:600;font-size:14px;color:#f5efe6}
select,input[type=text]{width:100%;min-height:44px;padding:9px 12px;border-radius:12px;border:1px solid #6b5390;background:#0b0710;color:#f5efe6}
.row{display:flex;flex-wrap:wrap;gap:8px}
.radio{display:flex;align-items:flex-start;gap:10px;min-height:44px;margin:0 0 6px;padding:8px 10px;border:1px solid #4a3565;border-radius:12px;background:#0b0710;cursor:pointer}
.radio input{flex:none;margin:4px 0 0;width:20px;height:20px;accent-color:#7fd8a4}
.addr{display:block;margin:2px 0 6px;padding:9px 11px;border-radius:12px;border:1px solid #4a3565;background:#0b0710;font:13px/1.4 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;word-break:break-all;color:#f5efe6}
.badge{display:inline-block;margin:0 0 8px;font-size:13px;color:#7fd8a4}
.friend{display:flex;align-items:center;gap:10px;margin:0 0 8px}.friend .hint{margin:0}
.review{margin:4px 0 12px;padding:10px 12px;border-radius:12px;background:#1a1028;border:1px solid #4a3565;font-size:14px}
.status,.alert{min-height:0;margin:10px 0 0;font-size:14px}
.status{color:#cfc6e8}
.alert{color:#ffb4a8}
a{color:#7fd8a4}
.demo{display:inline-block;margin:0 0 10px;padding:3px 10px;border-radius:999px;border:1px solid #fbe2a0;color:#fbe2a0;font-size:12.5px}
details{margin:12px 0 0}
summary{cursor:pointer;min-height:44px;display:flex;align-items:center;color:#cfc6e8;font-size:14px}
ul{margin:6px 0 0;padding:0;list-style:none}
li{margin:0 0 8px}
@media (max-width:480px){.backdrop{padding:8px}.card{padding:20px 14px 14px;border-radius:16px}}
@media (prefers-reduced-motion:no-preference){.card{animation:ogr-pop .16s ease-out}@keyframes ogr-pop{from{transform:translateY(6px)}to{transform:none}}}
`;

// ---------------------------------------------------------------------------------------------------------------------
// tiny DOM helper — text only (never innerHTML with data)
// ---------------------------------------------------------------------------------------------------------------------
function h(tag, attrs, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === false || v === null || v === undefined) continue;
    if (k === 'class') e.className = v;
    else if (k === 'text') e.textContent = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else e.setAttribute(k, v === true ? '' : String(v));
  }
  for (const kid of kids.flat()) if (kid !== null && kid !== undefined && kid !== false) e.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
  return e;
}

const FOCUSABLE = 'button:not([disabled]),a[href],input:not([disabled]),select:not([disabled]),textarea:not([disabled]),summary,[tabindex]:not([tabindex="-1"])';
const short = (a) => `${a.slice(0, 6)}…${a.slice(-4)}`;
const cleanMsg = (m) => String(m || '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 140);
const isLocal = (u) => u.hostname === '127.0.0.1' || u.hostname === 'localhost';

// GIFT-7 (PAʻA): a relative URL is resolved against the PAGE (so `/artist.json` works as the README says); https only — plain http only on loopback
function safeUrl(url) {
  if (typeof url !== 'string' || !url) return null;
  try { const u = new URL(url, typeof location !== 'undefined' ? location.href : undefined); return u.protocol === 'https:' || (u.protocol === 'http:' && isLocal(u)) ? u.href.replace(/\/$/, '') : null; } catch { return null; }
}

function walletErr(e, T) {
  const code = e && (e.code ?? (e.info && e.info.error && e.info.error.code));
  if (USER_REJECT.has(code)) return T('declined');
  if (code === -32002) return T('pending');
  return 'Your wallet said: ' + (cleanMsg(e && (e.message || e.reason)) || 'something went wrong') + ' Nothing was sent.';
}

const FAC_REASONS = {
  invalid_exact_evm_nonce_already_used: 'This authorization was already used. Nothing was sent. Please try again for a fresh one.',
  invalid_exact_evm_insufficient_balance: 'Your wallet does not hold enough of this token on this chain. Nothing was sent.',
  invalid_exact_evm_payload_authorization_valid_before: 'The signature expired before it could be used. Nothing was sent.',
  invalid_exact_evm_payload_authorization_valid_after: 'The signature is not valid yet (check your clock). Nothing was sent.',
  invalid_network: 'The payment service does not accept this chain. Nothing was sent.',
  invalid_exact_evm_payload_signature: 'The payment service could not verify the signature. Nothing was sent.',
  invalid_exact_evm_asset_unsupported: 'The payment service does not accept this token. Nothing was sent.',
};
const facText = (reason) => FAC_REASONS[reason] || `The payment service refused it (${cleanMsg(reason) || 'no reason given'}). Nothing was sent.`;

// ---------------------------------------------------------------------------------------------------------------------
// mount
// ---------------------------------------------------------------------------------------------------------------------
/**
 * @param {object} o
 *   registry | registryUrl   the ohana-gift-registry/0.1 object (or a URL fetched at the first tap)
 *   wallets  | walletsUrl    the owner's SIGNED fork-wallet/0.1 manifest (or a URL fetched at the first tap) — REQUIRED
 *   origin                   the origin the owner's signature must be bound to — default: THIS PAGE's origin (never the manifest URL's; GIFT-2)
 *   anchor | container       the visitor's trigger (existing element) · or where an inline trigger / the embedded card goes
 *   mode                     'dialog' (default) | 'embed' (render into `container`; the host owns open/close and focus)
 *   maxNative                optional ceiling for the native route, in whole native units ("0.5"); there is no default — see docs/SECURITY-NOTES.md
 *   labels, testnets, provider, fetch, prices, amountsUsd, demo, now, random, onClose
 *   friends                  optional { base, manifest? } — `base` = same-origin URL of a packages/wallet-friends copy (ending in '/'); loaded at the FIRST TAP, never at mount
 *                            (L10). With it the wallet is chosen through the wallet-friends picker wrapped around pickWallet(): every announced wallet, announce order kept,
 *                            none hidden, no default, each with its friend; on a phone the picker offers wallet-app links that come back, copy-the-link and the teacher;
 *                            the chosen friend stays on the card, cheers on connect and on `gift:sent`, shields when a seed-phrase ask appears. `manifest` skips the fetch.
 * @returns {{mounted:boolean, reason?:string, open():void, close():void, destroy():void}}
 */
export function mount(o = {}) {
  const L = { ...LABELS, ...(o.labels || {}) };
  const T = (k, ...a) => (typeof L[k] === 'function' ? L[k](...a) : L[k]);
  const mode = o.mode === 'embed' ? 'embed' : 'dialog';
  if (!o.wallets && !o.walletsUrl) return { mounted: false, reason: 'no-wallets', open() {}, close() {}, destroy() {} }; // L21: no owner, no card
  if (!o.registry && !o.registryUrl) return { mounted: false, reason: 'no-registry', open() {}, close() {}, destroy() {} };
  const q = (x) => (typeof x === 'string' ? document.querySelector(x) : x || null);
  let anchor = q(o.anchor);
  const container = q(o.container);
  let ownTrigger = null;
  if (mode === 'dialog' && !anchor) {
    if (!container) return { mounted: false, reason: 'no-anchor', open() {}, close() {}, destroy() {} };
    anchor = ownTrigger = h('button', { type: 'button', class: 'ogr-inline-trigger', text: T('open') });
    container.append(anchor);
  }
  if (mode === 'embed' && !container) return { mounted: false, reason: 'no-container', open() {}, close() {}, destroy() {} };

  const allowTestnets = o.testnets === true || (typeof location !== 'undefined' && /[?&]testnets=1\b/.test(location.search));
  const now = o.now || (() => Date.now());
  const random = o.random || ((n) => crypto.getRandomValues(new Uint8Array(n)));
  const doFetch = o.fetch || ((...a) => globalThis.fetch(...a));
  let core = null;            // the dynamic import — loaded at the first tap
  let ctx = null;             // { registry, recipients, artist, origin }
  let host = null, root = null, card = null, bodyEl = null, statusEl = null, alertEl = null, titleEl = null, descEl = null;
  let opener = null, inertSaved = [], provider = null, account = null, walletChain = null, working = false, onChain = null, moved = false;
  let sel = { key: null, route: null, amount: '0.01', custom: '' };
  let plan = null;
  let friends = null, friendApi = null, friendId = null, friendsClosed = false, stopSeedWatch = null;   // wallet-friends: loaded after the tap; the friend on the card
  let swapShownAt = NaN;                  // FIRST-GIFT flag: when the rehearsed call was shown (a call older than maxAgeS is never sent)
  let swapTx = null, swapQuote = null;   // the swap route's two taps: the built, SHOWN call (tap 1) that the wallet is then asked to send (tap 2); any change of selection clears it
  let openSeq = 0;
  const state = { name: 'closed' };

  const setState = (name) => { state.name = name; if (card) card.setAttribute('data-state', name); };
  const say = (m) => { if (statusEl) statusEl.textContent = m || ''; if (alertEl && m) alertEl.textContent = ''; };
  const fail = (m) => { if (alertEl) alertEl.textContent = m; if (statusEl) statusEl.textContent = ''; };
  const emit = (name, detail) => {
    const target = anchor || container || window;
    try { target.dispatchEvent(new CustomEvent(name, { detail, bubbles: true, composed: true })); } catch { /* listener errors never break the card */ }
    if (typeof o.onEvent === 'function') { try { o.onEvent(name, detail); } catch { /* same */ } }
  };

  async function ensureCore() {
    if (!core) core = await import('./rail-core.mjs');
    if (ctx) return;
    let registry = o.registry;
    if (!registry && o.registryUrl) { const u = safeUrl(o.registryUrl); if (!u) throw new Error('registryUrl must be https'); registry = await (await doFetch(u)).json(); }
    const rv = core.validateRegistry(registry, { level: 'light' });
    if (!rv.ok) { ctx = { bad: 'registry' }; return; }
    let manifest = o.wallets;
    // GIFT-2 (PAʻA): the owner's signature must be bound to THE PAGE's origin — never to the URL the manifest was fetched from, or any
    // page could present another site's signed file by reference. `o.origin` is the integrator's explicit choice and is SHOWN in the badge.
    const pageOrigin = typeof location !== 'undefined' ? location.origin : '';
    const origin = o.origin || pageOrigin;
    if (!manifest && o.walletsUrl) {
      const u = safeUrl(o.walletsUrl);
      if (!u) { ctx = { bad: 'wallets', code: 'bad_url' }; return; }
      try { manifest = await (await doFetch(u)).json(); } catch { ctx = { bad: 'wallets', code: 'unreachable' }; return; }
    }
    const v = core.verifyOwnerManifest(manifest, { origin, now: now() });
    if (!v.ok) { ctx = { bad: 'wallets', code: v.reasons[0] }; return; }
    ctx = { registry, recipients: core.resolveRecipients(v), artist: v.artist, origin, pageOrigin };
  }

  // ---- the shell ----------------------------------------------------------------------------------------------------
  function build() {
    host = h('div', { 'data-ogr-host': '' });
    root = host.attachShadow({ mode: 'open' });
    card = h('div', { class: 'card', role: mode === 'dialog' ? 'dialog' : 'group', 'aria-modal': mode === 'dialog' ? 'true' : null, 'aria-labelledby': 'ogr-t', 'aria-describedby': 'ogr-d', tabindex: '-1' });
    titleEl = h('h2', { id: 'ogr-t', tabindex: '-1', text: T('title', null) });
    descEl = h('p', { id: 'ogr-d', class: 'sub', text: T('intro') });
    bodyEl = h('div', { class: 'body' });
    statusEl = h('div', { class: 'status', role: 'status', 'aria-live': 'polite' });
    alertEl = h('div', { class: 'alert', role: 'alert' });
    const x = h('button', { type: 'button', class: 'x', 'aria-label': T('close'), onclick: () => close(), text: '✕' });
    card.append(...(mode === 'dialog' ? [x] : []), titleEl, descEl, bodyEl, statusEl, alertEl, h('p', { class: 'honest', text: T('machines') }), h('p', { class: 'credit', text: T('credit') }));
    const wrap = h('div', { class: mode === 'embed' ? 'backdrop embed' : 'backdrop' }, card);
    if (mode === 'dialog') {
      let downOnBackdrop = false; // a drag that starts inside the card and ends on the backdrop must not close it
      wrap.addEventListener('mousedown', (e) => { downOnBackdrop = e.target === wrap; });
      wrap.addEventListener('click', (e) => { if (e.target === wrap && downOnBackdrop) close(); downOnBackdrop = false; });
    }
    root.append(h('style', { text: CSS }), wrap);
    root.addEventListener('keydown', onKey);
  }

  const onDocKey = (e) => { if (e.key === 'Escape' && state.name !== 'closed') { e.stopPropagation(); close(); } };
  function onKey(e) {
    if (e.key === 'Escape' && mode === 'dialog') { e.stopPropagation(); close(); return; }
    if (e.key !== 'Tab' || mode !== 'dialog') return;
    const list = [...card.querySelectorAll(FOCUSABLE)].filter((n) => !n.hidden && n.getClientRects().length);
    if (!list.length) { e.preventDefault(); card.focus(); return; }
    const first = list[0], last = list[list.length - 1];
    const active = root.activeElement;
    if (e.shiftKey && (active === first || active === card || active === titleEl)) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && active === last) { e.preventDefault(); first.focus(); }
  }

  function inertOthers(on) {
    if (mode !== 'dialog') return;
    if (on) {
      inertSaved = [];
      for (const el of document.body.children) if (el !== host && !el.hasAttribute('data-ogr-host')) { inertSaved.push([el, el.inert]); el.inert = true; }
    } else { for (const [el, was] of inertSaved) el.inert = was; inertSaved = []; }
  }

  async function open() {
    if (state.name !== 'closed') { if (card) titleEl.focus(); return; }
    opener = document.activeElement;
    state.name = 'opening';
    const mySeq = ++openSeq;
    try { await ensureCore(); } catch (e) { ctx = { bad: 'load' }; }
    if (mySeq !== openSeq || state.name !== 'opening') return;   // closed while the code was loading
    build();
    (mode === 'embed' ? container : document.body).append(host);
    inertOthers(true);
    if (mode === 'dialog') document.addEventListener('keydown', onDocKey, true);
    if (anchor) anchor.setAttribute('aria-expanded', 'true');
    if (o.demo) bodyEl.before(h('span', { class: 'demo', text: T('demoBanner') }));
    setState('intro');
    if (ctx.bad === 'load') renderRefused(T('loadFailed'), null);
    else if (ctx.bad === 'registry') renderRefused(T('badRegistry'), null);
    else if (ctx.bad === 'wallets') renderRefused(T('awaiting'), T('awaitingWhy', ctx.code));
    else renderIntro();
    if (mode === 'dialog') titleEl.focus();
    emit('gift:open', { mode });
  }

  function close() {
    if (state.name === 'closed') return;
    if (state.name === 'opening') { openSeq++; state.name = 'closed'; return; }
    if (onChain && provider && provider.removeListener) { try { provider.removeListener('chainChanged', onChain); } catch { /* ignore */ } }
    onChain = null; working = false;
    if (stopSeedWatch) { try { stopSeedWatch(); } catch { /* ignore */ } stopSeedWatch = null; }
    friendApi = null; friendId = null;
    document.removeEventListener('keydown', onDocKey, true);
    inertOthers(false);
    if (host) host.remove();
    host = root = card = bodyEl = statusEl = alertEl = titleEl = descEl = null;
    state.name = 'closed';
    if (anchor) anchor.setAttribute('aria-expanded', 'false');
    if (mode === 'dialog' && opener && opener.isConnected && typeof opener.focus === 'function') { try { opener.focus(); } catch { /* ignore */ } }
    emit('gift:close', {});
    if (typeof o.onClose === 'function') { try { o.onClose(); } catch { /* ignore */ } }
  }

  // ---- views ------------------------------------------------------------------------------------------------------
  const focusTitle = () => { if (mode === 'dialog' && titleEl) titleEl.focus(); };

  function renderRefused(message, why) {
    setState('refused');
    titleEl.textContent = T('title', null);
    descEl.textContent = message;
    bodyEl.replaceChildren(why ? h('p', { class: 'hint', text: why }) : '');
    bodyEl.append(h('button', { type: 'button', class: 'btn', onclick: () => close(), text: T('close') }));
    focusTitle();
  }

  const copyBtn = (text) => {
    const b = h('button', { type: 'button', class: 'btn ghost', text: T('copy') });
    b.addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(text); b.textContent = T('copied'); } catch { const t = h('textarea', {}); t.value = text; document.body.append(t); t.select(); try { document.execCommand('copy'); b.textContent = T('copied'); } catch { /* ignore */ } t.remove(); }
      setTimeout(() => { if (b.isConnected) b.textContent = T('copy'); }, 2000);
    });
    return b;
  };

  function recipientBlock() {
    const forOther = ctx.origin && ctx.origin !== ctx.pageOrigin ? ' · ' + T('signedFor', ctx.origin) : '';   // the signature is bound to an origin other than this page: say so
    return h('div', {}, h('p', { class: 'badge', text: `${T('recipient')} — ${T('signed')}${forOther}` }), h('code', { class: 'addr', 'data-testid': 'recipient', text: ctx.recipients.evm.address }));
  }

  function renderIntro() {
    titleEl.textContent = T('title', ctx.artist);
    descEl.textContent = T('intro');
    provider = o.provider || (typeof window !== 'undefined' ? window.ethereum : null) || null;
    const hand = core.planChoices({ registry: ctx.registry, recipients: ctx.recipients, walletChainId: null, allowTestnets });
    const parts = [recipientBlock()];
    if (provider || o.friends) parts.push(h('button', { type: 'button', class: 'btn primary', 'data-testid': 'give', onclick: () => connect(), text: T('connect') }));   // with friends: a phone with no injected wallet still gets a tap — the picker's wallet-app links come back here
    else parts.push(h('p', { class: 'hint', text: T('noWallet') }), copyBtn(ctx.recipients.evm.address));
    if (hand.hand.length) {
      parts.push(h('details', {}, h('summary', { text: T('byHand') }), h('p', { class: 'hint', text: T('byHandNote') }),
        h('ul', {}, hand.hand.map((x) => h('li', {}, h('strong', { text: x.name }), h('code', { class: 'addr', text: x.address }), copyBtn(x.address))))));
    }
    bodyEl.replaceChildren(...parts);
    setState('intro');
  }

  function renderWalletPicker(wallets) {
    setState('intro');
    bodyEl.replaceChildren(recipientBlock(), h('p', { class: 'hint', text: T('pickWallet') }),
      ...wallets.map((w) => h('button', { type: 'button', class: 'btn', 'data-testid': 'wallet', 'data-rdns': w.rdns, onclick: () => connect(w.provider), text: w.name })),   // the announced name as TEXT, never markup; no icon (an SVG data URI can carry script)
      h('button', { type: 'button', class: 'btn ghost', onclick: () => close(), text: T('cancel') }));
    focusTitle();
  }

  // ---- wallet-friends (optional) --------------------------------------------------------------------------------------
  // Loaded here, inside the first tap — never at mount or open (L10). `base` must be same-origin (the door copies packages/wallet-friends beside the card);
  // anything that fails to load falls back to the plain picker above, so a missing drawing never blocks a gift.
  async function loadFriends() {
    if (friends) return friends;
    if (!o.friends || typeof o.friends.base !== 'string') return null;
    try {
      const base = new URL(o.friends.base, location.href);
      if (base.origin !== location.origin) return null;                                              // drawings travel with the door; never from a third origin
      const b = base.href.replace(/\/?$/, '/');
      const [picker, art, teach] = await Promise.all([import(b + 'src/picker.mjs'), import(b + 'src/friends.mjs'), import(b + 'src/teach.mjs')]);
      const manifest = o.friends.manifest || await (await doFetch(b + 'friends.json')).json();
      const problems = picker.checkManifest(manifest);
      if (problems.length) return null;
      if (!root.getElementById('wf-style')) {                                                         // the card lives in a shadow root: its styles must live there too
        const css = (await import(b + 'src/art.mjs'));
        const fox = await (await doFetch(b + 'art/kujo/fox.css')).text();
        root.append(h('style', { id: 'wf-style', text: css.FRIENDS_CSS + '\n' + css.PICKER_CSS + '\n' + fox }));
      }
      friends = { picker, art, teach, manifest, mountFriend: (el, id, opts) => art.mountFriend(el, id, { ...opts, manifest }) };
      return friends;
    } catch { return null; }
  }
  // the friends picker as pickWallet()'s `choose`: the SAME announced list (announce order kept, the fail-over last), each row with its friend; rendered in flow inside the card
  async function chooseWithFriends(fr, wallets) {
    const seen = new Map();
    const rows = wallets.map((w, i) => {
      const legacy = !!w.legacy;
      const rdns = legacy ? '' : w.rdns;
      const row = { uuid: w.uuid || '', name: legacy ? T('legacyWallet') : w.name, rdns, icon: '', provider: w.provider, friendId: legacy ? fr.manifest.generic : fr.picker.friendIdFor(rdns, fr.manifest), twin: false, legacy, order: i };
      if (rdns) { if (seen.has(rdns)) { seen.get(rdns).twin = true; row.twin = true; } else seen.set(rdns, row); }
      return row;
    });
    const discovery = { wallets: rows, onChange: () => () => {}, settled: Promise.resolve(rows), request() {} };
    const hostEl = h('div', { 'data-testid': 'friends' });
    bodyEl.replaceChildren(recipientBlock(), hostEl);
    setState('intro');
    const picked = await fr.picker.pickWallet({ container: hostEl, manifest: fr.manifest, discovery, mountFriend: fr.mountFriend, doc: document, win: window,
      onTeach: () => { if (typeof o.friends.onTeach === 'function') { try { o.friends.onTeach(); } catch { /* ignore */ } } } });
    if (!picked) { friendsClosed = true; return null; }
    friendId = picked.friendId;
    return { provider: picked.provider, uuid: wallets.find((w) => w.provider === picked.provider)?.uuid, rdns: picked.rdns };
  }
  function mountCardFriend() {
    if (!friends || !friendId || !bodyEl) return null;
    const f = friends.manifest.friends[friendId];
    const cell = h('div', { class: 'friend', 'data-testid': 'friend', 'data-friend': friendId });
    try {
      friendApi = friends.mountFriend(cell, friendId, { size: 64, decorative: false });
      cell.append(h('p', { class: 'hint', text: `${T('friendWith', f.name)} ${f.personality}` }));
    } catch { friendApi = null; return null; }
    if (!stopSeedWatch) {
      const onAsk = () => { if (friendApi) friendApi.shield(5000); fail(T('friendShield', f.name)); };   // the scam test: a seed-phrase ask on the page or in the card
      const a = friends.teach.watchSeedAsk(document.body, onAsk);
      const b = friends.teach.watchSeedAsk(card, onAsk);
      stopSeedWatch = () => { a(); b(); };
    }
    return cell;
  }

  async function connect(chosen) {
    if (working) return;
    working = true; setState('connecting'); say(T('connecting'));
    try {
      // EIP-6963 (src/swap/pick-wallet.mjs): every wallet this browser announced is offered equally — alphabetical, no default, no favourite; `window.ethereum` only as the
      // fail-over the EIP recommends; an integrator's explicit `provider` option is honoured as before. With `friends`, the same hook is wrapped by the wallet-friends
      // picker (announce order kept, each wallet with its friend, the phone path when nothing announced); the friends' code loads only now, after this tap.
      if (chosen) provider = chosen;
      else if (!o.provider) {
        const fr = await loadFriends();
        friendsClosed = false;
        const picked = await core.pickWallet({ windowRef: window, legacyName: T('legacyWallet'), ...(fr ? { order: 'announced', choose: (ws) => chooseWithFriends(fr, ws) } : {}) });
        if (fr && friendsClosed) { working = false; renderIntro(); say(T('pickerClosed')); return; }   // ✕ or "I have no wallet yet": nothing was asked of any wallet
        if (fr && !picked.provider && picked.wallets.length === 0) { await chooseWithFriends(fr, []); working = false; renderIntro(); say(T('pickerClosed')); return; }   // nobody announced: the phone path (links that come back, copy, the teacher), then back
        if (!picked.provider && picked.wallets.length > 1) { renderWalletPicker(picked.wallets); working = false; return; }
        if (picked.provider) provider = picked.provider;
        if (fr && picked.provider && !friendId) friendId = picked.rdns === core.LEGACY_RDNS ? fr.manifest.generic : fr.picker.friendIdFor(picked.rdns, fr.manifest);   // one wallet: no choice to make — its friend still comes along
      }
      if (!provider) throw Object.assign(new Error(T('noWallet')), { refusal: true });
      const accounts = await provider.request({ method: 'eth_requestAccounts' });
      if (!Array.isArray(accounts) || !accounts[0]) throw Object.assign(new Error(T('noAccount')), { refusal: true });
      account = core.toChecksumAddress(String(accounts[0]));
      walletChain = Number(await provider.request({ method: 'eth_chainId' }));
      if (provider.on && !onChain) { onChain = (id) => { walletChain = Number(id); if (working) moved = true; /* GIFT-4: a move during a send is a refusal at the next checkpoint */ if (state.name === 'form') renderForm(true); }; try { provider.on('chainChanged', onChain); } catch { /* ignore */ } }
      say(''); working = false;
      renderForm(false);
      if (friendApi) friendApi.cheer();                                                                // the wallet connected: the friend cheers
    } catch (e) { working = false; setState('intro'); fail(e && e.refusal ? e.message : walletErr(e, T)); }
  }

  function currentChoice() { return plan.chains.find((c) => c.key === sel.key) || null; }
  function currentRoute() { const c = currentChoice(); return c ? c.routes.find((r) => r.id === sel.route) || null : null; }

  function renderForm(keepSelection) {
    plan = core.planChoices({ registry: ctx.registry, recipients: ctx.recipients, walletChainId: walletChain, allowTestnets });
    if (!plan.chains.length) { renderRefused(T('awaiting'), null); return; }
    // the swap route exists only where the OWNER configured its three payees (law L21: no default of ours) and only on Base, where the cited Uniswap contracts live
    if (o.swap && o.swap.payees && (o.swap.firstGift === undefined || core.firstGiftConfig(o.swap.firstGift).ok)) for (const c of plan.chains) if (c.row && c.row.chain_id === core.SWAP_BASE.chainId && core.payeesProblems(o.swap.payees).length === 0 && !c.routes.some((r) => r.id === 'swap')) c.routes.push({ id: 'swap', native: c.row.native, gasFree: false });
    titleEl.textContent = T('title', ctx.artist);
    if (!keepSelection || !currentChoice()) {
      const cur = plan.chains.find((c) => c.current) || plan.chains[0];
      sel = { key: cur.key, route: null, amount: '0.01', custom: '' };
    }
    const chainSel = h('select', { id: 'ogr-chain', 'data-testid': 'chain' });
    for (const c of plan.chains) chainSel.append(h('option', { value: c.key, selected: c.key === sel.key }, c.row ? c.name + (c.testnet ? ' (test network)' : '') : T('currentChain', walletChain)));
    chainSel.addEventListener('change', () => { sel.key = chainSel.value; sel.route = null; paintRoutes(); });
    const routeBox = h('fieldset', { 'data-testid': 'routes' });
    const amtBox = h('fieldset', { 'data-testid': 'amounts' });
    const review = h('div', { class: 'review', 'data-testid': 'review', 'aria-live': 'polite' });
    const send = h('button', { type: 'button', class: 'btn primary', 'data-testid': 'send', onclick: () => doSend(), text: T('send') });
    const friendCell = mountCardFriend();
    bodyEl.replaceChildren(
      recipientBlock(),
      friendCell || '',
      h('fieldset', {}, h('label', { class: 'l', for: 'ogr-chain', text: T('chain') }), chainSel),
      routeBox, amtBox, review, send,
      h('div', { style: 'height:8px' }),
      h('button', { type: 'button', class: 'btn ghost', onclick: () => close(), text: T('cancel') }),
    );
    Object.assign(form, { chainSel, routeBox, amtBox, review, send });
    setState('form');
    paintRoutes();
    focusTitle();
  }
  const form = {};

  function symbolOf(route, choice) {
    if (route.token) return route.token.symbol;
    return (route.native && route.native.symbol) || (choice.row && choice.row.native && choice.row.native.symbol) || null;
  }

  function paintRoutes() {
    const c = currentChoice();
    if (!sel.route || !c.routes.some((r) => r.id === sel.route)) sel.route = c.routes[0].id;
    form.routeBox.replaceChildren(h('legend', { text: T('route') }));
    for (const r of c.routes) {
      const sym = symbolOf(r, c);
      const text = r.id === 'x402' ? T('routeX402', sym) : r.id === 'erc20' ? T('routeErc20', sym) : r.id === 'swap' ? T('routeSwap', sym) : T('routeNative', sym);
      const inp = h('input', { type: 'radio', name: 'ogr-route', value: r.id, checked: r.id === sel.route });
      inp.addEventListener('change', () => { sel.route = r.id; paintAmounts(); });
      form.routeBox.append(h('label', { class: 'radio' }, inp, h('span', { text })));
    }
    paintAmounts();
  }

  /** the swap route's FIRST-GIFT rules when the owner set swap.firstGift (and it is valid), else null */
  function firstGiftOn(r) {
    if (!r || r.id !== 'swap' || !o.swap || o.swap.firstGift === undefined) return null;
    const v = core.firstGiftConfig(o.swap.firstGift);
    return v.ok ? v.cfg : null;
  }
  /** the kill switch: read now, no cache; open ONLY for {"open": true}; a failed read is closed */
  async function switchOpen(fg) {
    try {
      const url = fg.switch.startsWith('/') ? fg.switch : safeUrl(fg.switch);
      if (!url) return false;
      const res = await doFetch(url, { cache: 'no-store', headers: { accept: 'application/json' } });
      return !!(res && res.ok) && core.switchIsOpen(await res.json());
    } catch { return false; }
  }

  function priceFor(c) {
    const p = o.prices && o.prices[c.caip2];
    return p && p.usd ? p : null;
  }

  function paintAmounts() {
    const c = currentChoice(); const r = currentRoute();
    const tokenRoute = !!r.token;
    const fg = firstGiftOn(r);
    const price = !tokenRoute && !fg ? priceFor(c) : null;
    const sym = symbolOf(r, c);
    form.amtBox.replaceChildren(h('legend', { text: T('amount') }));
    const row = h('div', { class: 'row', role: 'group', 'aria-label': T('amount') });
    if (fg && !sel.custom && !fg.chipsUsd.includes(sel.amount)) sel.amount = fg.defaultUsd;   // the PHONE WALLET rule: a sane default, one thumb
    if (fg) sel.fg = true; else if (sel.fg) sel = { ...sel, amount: '0.01', custom: '', fg: false };   // dollars typed for the flagged route never carry over to another route
    if (tokenRoute || price || fg) {
      for (const usd of fg ? fg.chipsUsd : (o.amountsUsd || ['0.01', '0.10', '1'])) {
        const label = Number(usd) < 1 ? `${Math.round(Number(usd) * 100)}¢` : `$${Number(usd)}`;
        const b = h('button', { type: 'button', class: 'btn', 'aria-pressed': String(sel.amount === usd && !sel.custom), 'data-amount': usd, text: label });
        b.addEventListener('click', () => { sel.amount = usd; sel.custom = ''; row.querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', String(x === b))); customIn.value = ''; paintReview(); });
        row.append(b);
      }
    }
    const customIn = h('input', { type: 'text', inputmode: 'decimal', autocomplete: 'off', id: 'ogr-custom', 'data-testid': 'custom', 'aria-describedby': 'ogr-hint', value: sel.custom });
    customIn.addEventListener('input', () => { sel.custom = customIn.value.trim(); if (sel.custom) row.querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', 'false')); paintReview(); });
    form.amtBox.append(row, h('label', { class: 'l', for: 'ogr-custom', style: 'margin-top:10px', text: tokenRoute || price || fg ? T('customUsd') : T('customNative', sym) }), customIn,
      h('p', { id: 'ogr-hint', class: 'hint', style: 'margin:6px 0 0', text: fg ? '' : !tokenRoute && !price ? T('noPrice') : price ? T('approx', '…', price.source, price.as_of) : '' }));
    form.hintEl = form.amtBox.querySelector('#ogr-hint');
    paintReview();
  }

  /** the exact atomic amount for the current selection, or {error} */
  function amountNow() {
    const c = currentChoice(); const r = currentRoute();
    const tokenRoute = !!r.token;
    const price = !tokenRoute ? priceFor(c) : null;
    const dec = tokenRoute ? r.token.decimals : NATIVE_DECIMALS;
    const fg = firstGiftOn(r);
    if (fg) {
      const u = core.usdToUsdcAtomic(sel.custom || sel.amount, fg.maxUsd);
      return u.error ? { error: u.error === 'too_much' ? T('tooMuch') : T('needAmount') } : { atomic: u.atomic, decimals: 6, usd: u.usd };
    }
    try {
      let atomic;
      if (tokenRoute) {
        const usd = sel.custom || sel.amount;
        if (Number(usd) > MAX_USD) return { error: T('tooMuch') };
        atomic = core.usdToAtomic(usd, dec);
      } else if (price) {
        const usd = sel.custom || sel.amount;
        if (Number(usd) > MAX_USD) return { error: T('tooMuch') };
        atomic = core.nativeFromUsd(usd, price.usd, dec);
      } else {
        if (!sel.custom) return { error: T('needAmount') };
        atomic = core.parseDecimal(sel.custom, dec);
      }
      if (atomic <= 0n) return { error: T('needAmount') };
      // opt-in ceiling for the native route (no default exists: a number of native units means $3000 on one chain and 3¢ on another). Fails CLOSED if unparseable.
      if (!tokenRoute && o.maxNative !== undefined && o.maxNative !== null) {
        let cap = 0n;
        try { cap = core.parseDecimal(String(o.maxNative), dec); } catch { /* an unreadable cap refuses everything */ }
        if (atomic > cap) return { error: T('tooMuchNative', String(o.maxNative), symbolOf(r, c) || 'native') };
      }
      return { atomic, decimals: dec };
    } catch (e) { return { error: /decimal places/.test(String(e.message)) ? T('tooManyDecimals', dec) : T('needAmount') }; }
  }

  function paintReview() {
    const c = currentChoice(); const r = currentRoute();
    const a = amountNow();
    const sym = symbolOf(r, c) || 'native token';
    if (a.error) { form.review.textContent = a.error; form.send.disabled = true; return; }
    form.send.disabled = working;
    const human = core.formatAtomic(a.atomic, a.decimals);
    const where = c.row ? c.name : `chain ${walletChain}`;
    swapTx = null; swapQuote = null;   // a new amount or route: whatever was quoted and shown is stale
    if (r.id === 'swap') { form.review.textContent = firstGiftOn(r) ? T('reviewSwapUsd', a.usd, where) : T('reviewSwap', human, sym, where); form.send.textContent = T('quote'); return; }
    form.send.textContent = T('send');
    const route = r.id === 'x402' ? ' Gas-free: you sign, a payment service settles it.' : ' You pay the network fee.';
    form.review.textContent = T('review', human, sym, where, short(ctx.recipients.evm.address)) + route;
    if (!r.token && priceFor(c) && form.hintEl) form.hintEl.textContent = T('approx', core.atomicToUsdApprox(a.atomic, a.decimals, priceFor(c).usd), priceFor(c).source, priceFor(c).as_of);
  }

  // ---- the send pipeline --------------------------------------------------------------------------------------------
  const rpc = (method, params) => provider.request({ method, params });
  const hexChain = (id) => '0x' + Number(id).toString(16);

  // GIFT-4 (PAʻA): the wallet's chain is a moving target (the visitor, another dapp, a wallet that auto-switches). ensureChain gets us onto the
  // chosen chain and returns it; assertChain re-reads it IMMEDIATELY before anything is signed or sent; and `moved` (chainChanged during the
  // send) is a refusal too. The transaction itself also carries chainId, so a wallet that moved anyway rejects it.
  async function ensureChain(choice) {
    if (!choice.row) {   // "the chain my wallet is on": never switch — but never trust a stale chain either (not every wallet announces a change)
      const live = Number(await rpc('eth_chainId'));
      if (live !== walletChain) { walletChain = live; renderForm(true); throw Object.assign(new Error(T('chainMoved', live)), { refusal: true }); }
      return live;
    }
    const want = choice.row.chain_id;
    if (walletChain === want) return want;
    say(T('switching', choice.name));
    try { await rpc('wallet_switchEthereumChain', [{ chainId: hexChain(want) }]); }
    catch (e) {
      if (e && e.code === 4902) await rpc('wallet_addEthereumChain', [core.walletChainParams(choice.row)]);
      else throw e;
    }
    walletChain = Number(await rpc('eth_chainId'));
    if (walletChain !== want) { await new Promise((r) => setTimeout(r, 300)); walletChain = Number(await rpc('eth_chainId')); }
    if (walletChain !== want) { const err = new Error(T('wrongChain', want, walletChain)); err.refusal = true; throw err; }
    return want;
  }
  async function assertChain(want) {
    const live = Number(await rpc('eth_chainId'));
    if (moved || live !== want) { walletChain = live; const err = new Error(live !== want ? T('wrongChain', want, live) : T('chainFlapped')); err.refusal = true; throw err; }
  }

  async function verifyToken(choice, route) {
    const t = route.token;
    say(T('checking'));
    const call = (data) => rpc('eth_call', [{ to: t.address, data }, 'latest']);
    const mismatch = (what) => { const err = new Error(T('tokenMismatch', what)); err.refusal = true; return err; };
    const code = await rpc('eth_getCode', [t.address, 'latest']);
    if (typeof code !== 'string' || !/^0x([0-9a-fA-F]{2})+$/.test(code)) throw mismatch('no contract at that address');
    let sym, dec, nam, sup;
    try { sym = core.decodeString(await call(core.selector(core.SIG.symbol))); } catch { throw mismatch('symbol unreadable'); }
    if (sym !== t.symbol) throw mismatch(`symbol ${cleanMsg(sym) || '?'} instead of ${t.symbol}`);
    try { dec = Number(core.decodeUint(await call(core.selector(core.SIG.decimals)))); } catch { throw mismatch('decimals unreadable'); }
    if (dec !== t.decimals) throw mismatch(`${dec} decimals instead of ${t.decimals}`);
    if (t.name) { try { nam = core.decodeString(await call(core.selector(core.SIG.name))); } catch { throw mismatch('name unreadable'); } if (nam !== t.name) throw mismatch(`name ${cleanMsg(nam)}`); }
    try { sup = core.decodeUint(await call(core.selector(core.SIG.totalSupply))); } catch { throw mismatch('supply unreadable'); }
    if (sup <= 0n) throw mismatch('no supply');
    if (route.id === 'x402') {
      let ds;
      try { ds = String(await call(core.selector(core.SIG.domainSeparator))).toLowerCase(); } catch { throw mismatch('no EIP-712 domain'); }
      const want = core.bytesToHex(core.domainSeparator({ name: t.eip712.name, version: t.eip712.version, chainId: choice.row.chain_id, verifyingContract: t.address }));
      if (ds !== want) throw mismatch('its signing domain differs from the registry');
    }
  }

  async function enoughToken(route, atomic) {
    try {
      const bal = core.decodeUint(await rpc('eth_call', [{ to: route.token.address, data: core.balanceOfCalldata(account) }, 'latest']));
      if (bal < atomic) { const err = new Error(T('notEnough', route.token.symbol)); err.refusal = true; throw err; }
    } catch (e) { if (e && e.refusal) throw e; /* an unreadable balance never blocks: the wallet will refuse if short */ }
  }

  // GIFT-9 (PAʻA): `demo` is the INTEGRATOR's label (mount({demo:true})) and covers every route; what the payment service says about itself
  // (`mock:true`) is network data — it can only ever produce "reported a test settlement", never "nothing real moved" — and no receipt link either way.
  const explorerLink = (choice, tx, demo, mock) => {
    if (demo) return h('p', { class: 'hint', text: T('demoReceipt') });
    if (mock) return h('p', { class: 'hint', text: T('mockReceipt') });
    if (!choice.row || !/^https:\/\//.test(choice.row.explorer || '') || !HEX64.test(tx || '')) return h('p', { class: 'hint', text: '' });
    return h('p', {}, h('a', { href: core.explorerTxUrl(choice.row, tx), target: '_blank', rel: 'noopener noreferrer', text: T('receipt') }));
  };

  async function doSend() {
    if (working) return;
    const choice = currentChoice(); const route = currentRoute(); const a = amountNow();
    if (a.error) { fail(a.error); return; }
    working = true; form.send.disabled = true; setState('working'); fail('');
    try {
      const want = await ensureChain(choice);
      moved = false;   // the switch above announces itself; what matters is any move AFTER we are on `want`
      const sym = symbolOf(route, choice) || 'native';
      // the flagged swap route counts the visitor's choice in dollars; what the wallet sends (and the receipt says) is the ETH of the shown call
      const human = route.id === 'swap' && swapTx && firstGiftOn(route) ? core.formatAtomic(swapTx.value, 18) : core.formatAtomic(a.atomic, a.decimals);
      const to = ctx.recipients.evm.address;
      const demo = o.demo === true;
      let rawTx = null, payloadHash = null, mock = false;
      if (route.id === 'x402') {
        await verifyToken(choice, route);
        await enoughToken(route, a.atomic);
        const t = route.token;
        const f = route.facilitator;
        const base = safeUrl(f.url);
        if (!base) throw Object.assign(new Error('The payment service address is not safe to use. Nothing was sent.'), { refusal: true });
        const nonce = core.bytesToHex(random(32));
        const auth = core.makeAuthorization({ from: account, to, amount: a.atomic, nowSec: now() / 1000, timeoutSec: 300, nonce });
        const typed = core.buildTransferWithAuthorizationTypedData({ domain: { name: t.eip712.name, version: t.eip712.version, chainId: choice.row.chain_id, verifyingContract: t.address }, message: auth });
        say(T('signing'));
        await assertChain(want);
        const signature = await rpc('eth_signTypedData_v4', [account, JSON.stringify(typed)]);
        const version = core.pickVersion(f);
        const entry = { scheme: 'exact', network: choice.caip2, amount: a.atomic.toString(), asset: t.address, payTo: to, maxTimeoutSeconds: 300, extra: { name: t.eip712.name, version: t.eip712.version }, resource: ctx.origin + '/', description: 'gift', mimeType: 'text/html' };
        const v1Network = f.v1_network;
        const payload = core.toWirePayload({ version, entry, authorization: auth, signature, v1Network, resource: { url: ctx.origin + '/', description: 'gift', mimeType: 'text/html' } });
        const requirements = core.toWireRequirements(entry, { version, v1Network });
        const post = async (path) => (await doFetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ x402Version: version, paymentPayload: payload, paymentRequirements: requirements }) })).json();
        say(T('settling'));
        const vr = await post('/verify');
        if (!vr || vr.isValid !== true) throw Object.assign(new Error(facText(vr && vr.invalidReason)), { refusal: true });
        const sr = await post('/settle');
        if (!sr || sr.success !== true) throw Object.assign(new Error(facText(sr && sr.errorReason)), { refusal: true });
        rawTx = sr.transaction;
        mock = sr.mock === true;
        if (!HEX64.test(rawTx || '')) payloadHash = core.keccak256Hex(JSON.stringify(payload));
      } else if (route.id === 'erc20') {
        await verifyToken(choice, route);
        await enoughToken(route, a.atomic);
        say(T('sending'));
        await assertChain(want);
        rawTx = await rpc('eth_sendTransaction', [{ from: account, to: route.token.address, data: core.transferCalldata(to, a.atomic), chainId: hexChain(want) }]);
      } else if (route.id === 'swap') {
        if (!swapTx) {
          // tap 1 of 2: quote through TWO sources that must agree (the visitor's wallet node + the public RPC the owner configured), build the unsigned call, and SHOW every line
          // of what the wallet will be asked — nothing is sent on this tap (law L16 as amended: the kit swaps nothing; the giver's wallet swaps)
          const rpcUrl = o.swap && o.swap.rpc;
          if (!rpcUrl) throw Object.assign(new Error(T('swapNeedsRpc')), { refusal: true });
          const fg = firstGiftOn(route);
          if (fg && !(await switchOpen(fg))) throw Object.assign(new Error(T('swapClosed')), { refusal: true });
          say(T('quoting'));
          let quote, amountIn = a.atomic;
          try {
            if (fg) {   // dollars → the ETH that buys exactly that many USDC (exact-output), then the gift itself quoted exact-input for that ETH
              const srcs = () => [core.providerSource(provider, 'wallet'), core.rpcSource(rpcUrl, { fetchImpl: doFetch, userAgent: null })];
              amountIn = (await core.quoteExactOutputSingle({ amountOut: a.atomic, sources: srcs(), lagBlocks: 15 })).amountIn;
              quote = await core.quoteExactInputSingle({ amountIn, sources: srcs(), lagBlocks: 15 });
            } else quote = await core.quoteExactInputSingle({ amountIn: a.atomic, sources: [core.providerSource(provider, 'wallet'), core.rpcSource(rpcUrl, { fetchImpl: doFetch })] });
          } catch (e) { throw Object.assign(new Error(T('swapRefused', cleanMsg(String((e && e.code) || 'refused')))), { refusal: true }); }
          const built = core.buildNativeGiftSwap({ amountIn, quote, payees: o.swap.payees, nowSec: Math.floor(now() / 1000) });
          let rehearsal = null;
          if (fg) {   // SIMULATE BEFORE YOU SIGN: the exact call, from the giver's own account and real balance, on every configured public RPC; any failure ⇒ the wallet is never asked
            say(T('simulating'));
            let all;
            try {
              const runs = await core.simulateOnSources({ params: core.simulationParams({ tx: built, from: account }), sources: fg.simulate.map((u) => core.rpcSource(u, { fetchImpl: doFetch, userAgent: null })), minSources: 2 });
              all = core.judgeAll({ runs, tx: built, from: account, minSources: 2 });
            } catch (e) { throw Object.assign(new Error(T('simRefused', core.simRefusalReason(e))), { refusal: true }); }
            if (!all.ok) throw Object.assign(new Error(T('simRefused', core.simRefusalReason(all))), { refusal: true });
            rehearsal = core.simulationLines(all);
          }
          form.review.replaceChildren(h('p', { text: T('swapPreview') }), h('ul', {}, built.preview.map((line) => h('li', { text: line }))),
            ...(rehearsal ? [h('p', { text: T('simShown') }), h('ul', { 'data-testid': 'rehearsal' }, rehearsal.map((line) => h('li', { text: line })))] : []));
          swapTx = built; swapQuote = quote; swapShownAt = now();
          form.send.textContent = T('sendSwap');
          working = false; form.send.disabled = false; setState('form'); say('');
          return;
        }
        // tap 2 of 2: the visitor's wallet signs and sends the very call it was shown — `to` is Uniswap's router, `value` the ETH; the kit never sees a key
        const fg2 = firstGiftOn(route);
        if (fg2 && !core.stillFresh(swapShownAt, now(), fg2.maxAgeS)) { swapTx = null; swapQuote = null; form.send.textContent = T('quote'); throw Object.assign(new Error(T('swapStale')), { refusal: true }); }
        if (fg2 && !(await switchOpen(fg2))) { swapTx = null; swapQuote = null; form.send.textContent = T('quote'); throw Object.assign(new Error(T('swapClosed')), { refusal: true }); }
        say(T('sending'));
        await assertChain(want);
        rawTx = await rpc('eth_sendTransaction', [{ from: account, to: swapTx.to, data: swapTx.data, value: swapTx.valueHex, chainId: hexChain(want) }]);
      } else {
        say(T('sending'));
        await assertChain(want);
        rawTx = await rpc('eth_sendTransaction', [{ from: account, to, value: '0x' + a.atomic.toString(16), chainId: hexChain(want) }]);
      }
      const tx = HEX64.test(rawTx || '') ? rawTx : null;   // network data never reaches an event, a link or markup unless it is exactly a 64-hex hash
      setState('done'); say(''); fail('');
      bodyEl.replaceChildren(h('p', { class: 'badge', role: 'status', text: T('done') }), h('p', { class: 'hint', text: `${human} ${sym} · ${choice.name}` }), explorerLink(choice, tx, demo, mock), h('button', { type: 'button', class: 'btn', onclick: () => close(), text: T('close') }));
      focusTitle();
      working = false;
      // the swap route adds the ledger row's ingredients (src/swap/ledger.mjs hashes them Node-side into `ohatag/0.1 gift sha256:…`); amounts as decimal strings, minimums — the chain may pay more
      const swap = swapTx ? { tokenIn: 'ETH', amountIn: swapTx.value.toString(), usdcOutMin: swapTx.amountOutMin.toString(), splitsAtMin: Object.fromEntries(Object.entries(swapTx.split.atMin).map(([k, v]) => [k, v.toString()])), payees: swapTx.payees, block: swapQuote ? swapQuote.block.toString() : null } : undefined;
      swapTx = null; swapQuote = null;
      emit('gift:sent', { network: choice.caip2, tx, payload_hash: payloadHash, amount: human, symbol: sym, route: route.id, demo, mock, ...(swap ? { swap } : {}) });
      if (friendApi && friendApi.element && friendApi.element.isConnected) friendApi.cheer(); else if (friendId) { const c = mountCardFriend(); if (c) { bodyEl.prepend(c); if (friendApi) friendApi.cheer(); } }   // the gift is sent: the friend cheers on the receipt
    } catch (e) {
      working = false;
      if (state.name === 'working') setState('form');
      form.send.disabled = false;
      const msg = e && e.refusal ? e.message : walletErr(e, T);
      fail(msg);
      emit('gift:refused', { reason: cleanMsg(msg) });
    }
  }

  // ---- anchor wiring (the ONLY thing mount does before the first tap) ---------------------------------------------
  const onAnchorClick = (e) => {
    if (e.defaultPrevented) return;
    if (e.button !== undefined && e.button !== 0) return;
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return; // modified clicks keep the link's own behaviour
    e.preventDefault();
    open();
  };
  if (anchor) {
    anchor.setAttribute('aria-haspopup', 'dialog');
    anchor.setAttribute('aria-expanded', 'false');
    anchor.setAttribute('data-ogr-anchor', '');
    anchor.addEventListener('click', onAnchorClick);
  }
  const controller = {
    mounted: true,
    open, close,
    destroy() {
      close();
      if (anchor) { anchor.removeEventListener('click', onAnchorClick); anchor.removeAttribute('aria-haspopup'); anchor.removeAttribute('aria-expanded'); anchor.removeAttribute('data-ogr-anchor'); }
      if (ownTrigger) ownTrigger.remove();
    },
    get state() { return state.name; },
  };
  return controller;
}

if (typeof window !== 'undefined') window.OhanaGiftRail = Object.assign(window.OhanaGiftRail || {}, { mount, version: '0.1.0', labels: LABELS });
