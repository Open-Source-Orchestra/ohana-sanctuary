// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// wallet-friends · picker.mjs — ONE picker where every wallet is equal.
//
//   · Discovery = EIP-6963 only (https://eips.ethereum.org/EIPS/eip-6963): we listen for `eip6963:announceProvider`, dispatch ONE
//     `eip6963:requestProvider`, and keep the listener for the lifetime of the page (the EIP says a dapp MUST NOT remove it).
//     Every announced wallet is listed IN THE ORDER IT ANNOUNCED. No favourite, no sorting, no default pre-selected, none hidden.
//     A repeated announce with the same uuid is the same wallet re-announcing (ignored); the same rdns under two uuids is TWO rows,
//     both shown and both marked `twin` (EIP-6963 §Wallet Imitation: a dapp detects, it does not silently drop).
//   · Legacy `window.ethereum` is a fail-over ONLY when nothing announced (EIP-6963 §Backwards Compatibility) — one row, generic friend.
//   · rdns → friend through friends.json. Unknown rdns → the generic friend ("a new friend"). rdns is self-attested (EIP-6963 §RDNS):
//     it chooses a DRAWING, never a permission, never a feature.
//   · Phones: a phone browser has no injected wallet. The picker hands the visitor to the wallet APP with a real <a href> universal link
<<<<<<< HEAD
//     that COMES BACK to this page, plus copy-the-link. Links as verified 28 Nov 2026 in the frames repository's lib/owh.js (Open Source
=======
//     that COMES BACK to this page, plus copy-the-link. Links as verified 28 Nov 2026 in the Open Source Orchestra Frames library `src/lib/owh.js` (served at frames.opensourceorchestra.org/lib/owh.js; Open Source
>>>>>>> lane/wallets-wiring
//     Orchestra Frames, GPL-3.0-or-later) against each wallet's own docs and app-site-association files:
//       MetaMask        https://link.metamask.io/dapp/<host/path?query>        docs.metamask.io → use-deeplinks
//       Coinbase Wallet https://go.cb-w.com/dapp?cb_url=<encoded url>          Coinbase Wallet SDK → deep-link doc
//       Phantom         https://phantom.com/ul/browse/<encoded url>?ref=<origin> docs.phantom.com → deeplinks → browse
//       Trust (Android) https://link.trustwallet.com/open_url?coin_id=<chain>&url=<encoded url>  (iOS Trust has no dapp browser)
//     No wallet SDK is vendored or loaded (WALLET SDK LAW: no @metamask/sdk, no walletconnect/reown — their licences cannot live in a GPL work).
//   · L10 — nothing connects until you act: this module never calls `provider.request`. It returns the provider the visitor TAPPED;
//     the caller (gift-rail, the fox door) asks for accounts after that tap, and says what the wallet will say before it does.
//   · L9 — the picker is IN-FLOW (it renders into the container you give it; it never floats over a page's words) and carries a tiny ✕.
//   · L7 — every friend's row says it is a drawing made by machines of the ʻohana.
//
// Browser ES2020, zero dependencies, zero requests. Importable in Node (no DOM touched at import time) so the discovery logic is unit-tested.

export const SCHEMA = 'wallet-friends/0.1';
export const ANNOUNCE = 'eip6963:announceProvider';
export const REQUEST = 'eip6963:requestProvider';
export const CLOSE_GLYPH = '✕';

export const LABELS = Object.freeze({
  title: 'Choose a wallet',
  line: 'Ethereum is positive-sum — built by and for everyone.',
  machine: 'a drawing made by machines of the ʻohana',
  none: 'No wallet announced itself in this browser.',
  noneHint: 'On a phone, open this page inside your wallet app — tap one below. Any other wallet: copy the link and paste it into the wallet\'s own browser.',
  openIn: (name) => `Open in ${name}`,
  copy: 'Copy this page\'s link',
  copied: 'Copied. Paste it into your wallet\'s browser.',
  noWallet: 'I have no wallet yet',
  noWalletHint: 'Meet Kumu — short lessons, no sign-up, nothing asked of you.',
  legacy: 'Browser wallet',
  twin: 'two wallets claim this name — check the icon in your browser bar',
  close: 'Close the wallet picker',
  pick: (name) => `Use ${name}`,
});

/** RFC-1034-shaped reverse-DNS: labels of letters/digits/hyphens joined by dots, at least two labels. Loose on purpose — a wallet with a
 *  sloppy rdns is still a wallet and is still LISTED (as the generic friend); this only decides whether we trust the string as a key. */
export const isRdns = (s) => typeof s === 'string' && s.length <= 253 && /^[a-z0-9]([a-z0-9-]{0,62})?(\.[a-z0-9]([a-z0-9-]{0,62})?)+$/i.test(s);

/** The friend id for an rdns, always one: the manifest's entry, else the generic friend. */
export function friendIdFor(rdns, manifest) {
  const m = manifest && manifest.rdns;
  if (m && isRdns(rdns) && Object.prototype.hasOwnProperty.call(m, rdns) && m[rdns] && manifest.friends && manifest.friends[m[rdns].friend]) return m[rdns].friend;
  return manifest.generic;
}
export const friendFor = (rdns, manifest) => manifest.friends[friendIdFor(rdns, manifest)];

/** Validate the manifest shape once (fail closed: a broken manifest is refused, not half-used). */
export function checkManifest(manifest) {
  const problems = [];
  if (!manifest || manifest.schema !== SCHEMA) problems.push('schema must be ' + SCHEMA);
  if (!manifest || !manifest.friends || typeof manifest.friends !== 'object') problems.push('friends missing');
  if (!manifest || !manifest.rdns || typeof manifest.rdns !== 'object') problems.push('rdns map missing');
  if (problems.length) return problems;
  for (const key of ['generic', 'teacher']) if (!manifest.friends[manifest[key]]) problems.push(`${key} friend "${manifest[key]}" is not in friends`);
  for (const [rdns, e] of Object.entries(manifest.rdns)) {
    if (!isRdns(rdns)) problems.push(`rdns "${rdns}" is not reverse-DNS shaped`);
    if (!e || !manifest.friends[e.friend]) problems.push(`rdns "${rdns}" points at an unknown friend`);
    if (!e || !/^https?:\/\//.test(String(e.source || ''))) problems.push(`rdns "${rdns}" has no source URL`);
    if (!e || !/^\d{4}-\d{2}-\d{2}$/.test(String(e.verified || ''))) problems.push(`rdns "${rdns}" has no verified date`);
  }
  for (const [id, f] of Object.entries(manifest.friends)) {
    for (const k of ['name', 'kind', 'personality', 'art']) if (typeof f[k] !== 'string' || !f[k]) problems.push(`friend "${id}" lacks ${k}`);
    if (!Array.isArray(f.teaches) || f.teaches.length < 2) problems.push(`friend "${id}" must carry at least two lessons`);
  }
  return problems;
}

/**
 * Start discovery. Returns a live list in announce order and a change feed. The announce listener is never removed (EIP-6963).
 *   win      the window (or any EventTarget with `ethereum` optional) — injectable for tests
 *   manifest friends.json
 *   settleMs how long after the request to wait before the legacy fail-over is considered (default 250 ms)
 * → { wallets: [{ uuid, name, rdns, icon, provider, friendId, twin, legacy, order }], onChange(fn) → off, settled: Promise<wallets>, request() }
 */
export function discover({ win, manifest, settleMs = 250, setTimeoutFn } = {}) {
  const W = win || (typeof window !== 'undefined' ? window : null);
  if (!W || typeof W.addEventListener !== 'function') throw new Error('discover: a window (EventTarget) is required');
  const problems = checkManifest(manifest);
  if (problems.length) throw new Error('discover: manifest refused — ' + problems.join('; '));
  const later = setTimeoutFn || ((fn, ms) => setTimeout(fn, ms));
  const wallets = [];
  const seen = new Set();
  const listeners = new Set();
  const emit = () => { for (const fn of listeners) { try { fn(wallets.slice()); } catch { /* a listener never breaks discovery */ } } };

  const onAnnounce = (ev) => {
    const d = ev && ev.detail;
    const info = d && d.info;
    if (!d || !info || !d.provider || typeof d.provider.request !== 'function') return;     // not an EIP-6963 detail: ignore, do not list garbage
    const uuid = String(info.uuid || '');
    if (uuid && seen.has(uuid)) return;                                                     // the same wallet re-announcing
    if (uuid) seen.add(uuid);
    const rdns = typeof info.rdns === 'string' ? info.rdns : '';
    const row = {
      uuid, name: String(info.name || rdns || 'Wallet'), rdns, icon: typeof info.icon === 'string' && /^data:image\//.test(info.icon) ? info.icon : '',
      provider: d.provider, friendId: friendIdFor(rdns, manifest), twin: false, legacy: false, order: wallets.length,
    };
    for (const w of wallets) if (w.rdns && w.rdns === rdns) { w.twin = true; row.twin = true; }
    wallets.push(row);
    emit();
  };
  W.addEventListener(ANNOUNCE, onAnnounce);                                                 // kept for the lifetime of the page — never removed

  const request = () => { try { W.dispatchEvent(new Event(REQUEST)); } catch { /* an old window without Event: nothing to ask */ } };
  request();

  const settled = new Promise((resolve) => later(() => {
    if (wallets.length === 0 && W.ethereum && typeof W.ethereum.request === 'function') {   // fail-over only when nobody announced
      wallets.push({ uuid: '', name: LABELS.legacy, rdns: '', icon: '', provider: W.ethereum, friendId: manifest.generic, twin: false, legacy: true, order: 0 });
      emit();
    }
    resolve(wallets.slice());
  }, settleMs));

  return { wallets, onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); }, settled, request };
}

/** The rows a picker shows, in announce order, every wallet present, no `selected` anywhere (a pure function — tested in Node). */
export function rowsFor(wallets, manifest) {
  return wallets.map((w, i) => {
    const friend = manifest.friends[w.friendId] || manifest.friends[manifest.generic];
    return { index: i, name: w.name, rdns: w.rdns, friendId: w.friendId, friend, twin: !!w.twin, legacy: !!w.legacy, known: w.friendId !== manifest.generic, provider: w.provider };
  });
}

/** Universal links that open THIS page inside a wallet app and come back. Pure: give it the page URL (and `android`) and get `[{ id, name, href, friendId }]`. */
export function phoneLinks(pageUrl, { android = false, chainId = 8453, manifest } = {}) {
  const url = String(pageUrl);
  const bare = url.replace(/^https?:\/\//, '');
  let origin = '';
  try { origin = new URL(url).origin; } catch { origin = ''; }
  const fid = (rdns) => (manifest ? friendIdFor(rdns, manifest) : null);
  const links = [
    // docs.metamask.io → "Use deeplinks" (verified 28 Nov 2026 in owh.js): the dapp path opens the page in MetaMask's browser
    { id: 'metamask', name: 'MetaMask', rdns: 'io.metamask', href: 'https://link.metamask.io/dapp/' + bare },
    // Coinbase Wallet SDK deep-link doc (verified 28 Nov 2026 in owh.js)
    { id: 'coinbase', name: 'Coinbase Wallet', rdns: 'com.coinbase.wallet', href: 'https://go.cb-w.com/dapp?cb_url=' + encodeURIComponent(url) },
    // docs.phantom.com → deeplinks → browse; phantom.com (not phantom.app) registers /ul/* (verified 28 Nov 2026 in owh.js)
    { id: 'phantom', name: 'Phantom', rdns: 'app.phantom', href: 'https://phantom.com/ul/browse/' + encodeURIComponent(url) + '?ref=' + encodeURIComponent(origin) },
  ];
  // Trust: Android has a dapp browser (open_url); iOS does not — the row is left out there rather than promising a hand-off that cannot come back
  if (android) links.push({ id: 'trust', name: 'Trust Wallet', rdns: 'com.trustwallet.app', href: 'https://link.trustwallet.com/open_url?coin_id=' + chainId + '&url=' + encodeURIComponent(url) });
  return links.map((l) => ({ ...l, friendId: fid(l.rdns) }));
}

export const isPhone = (nav) => /Android|iPhone|iPad|iPod/i.test((nav && nav.userAgent) || '');
export const isAndroid = (nav) => /Android/i.test((nav && nav.userAgent) || '');

// ───────────────────────────────────────────── the DOM half (browser only) ─────────────────────────────────────────────
const h = (doc, tag, attrs = {}, children = []) => {
  const el = doc.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'text') el.textContent = v;
    else if (k === 'class') el.className = v;
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  for (const c of [].concat(children)) if (c) el.append(c);
  return el;
};

/**
 * Render the picker IN-FLOW into `container` and resolve with the wallet the visitor TAPS: { provider, rdns, friend, friendId, name }.
 * Resolves `null` when the visitor closes it (✕) or chooses "I have no wallet yet" (then `onTeach()` is called too).
 *   container   element (required) — the picker folds in place inside it; it never floats (L9)
 *   manifest    friends.json (required) · win/doc/nav injectable · mountFriend(el, friendId, opts) optional art mounter (art/friends.mjs)
 *   labels      overrides of LABELS · onTeach() · onCopy(url) (default: navigator.clipboard) · pageUrl (default: location.href)
 * Nothing in here calls the wallet (L10). The caller does, after the tap.
 */
export function pickWallet(o = {}) {
  const win = o.win || window;
  const doc = o.doc || win.document;
  const nav = o.nav || win.navigator;
  const manifest = o.manifest;
  const L = { ...LABELS, ...(o.labels || {}) };
  const T = (k, ...a) => (typeof L[k] === 'function' ? L[k](...a) : L[k]);
  const container = o.container;
  if (!container) return Promise.reject(new Error('pickWallet: a container is required'));
  const disc = o.discovery || discover({ win, manifest });
  const pageUrl = o.pageUrl || String(win.location && win.location.href || '');
  const mountFriend = typeof o.mountFriend === 'function' ? o.mountFriend : null;

  return new Promise((resolve) => {
    let done = false;
    const finish = (v) => { if (done) return; done = true; off(); root.remove(); resolve(v); };
    const root = h(doc, 'section', { class: 'wf-picker', role: 'group', 'aria-label': T('title'), 'data-wf': 'picker' });
    const head = h(doc, 'div', { class: 'wf-picker-head' }, [
      h(doc, 'h2', { class: 'wf-picker-title', text: T('title') }),
      h(doc, 'button', { type: 'button', class: 'wf-x', 'aria-label': T('close'), title: T('close'), text: CLOSE_GLYPH, onclick: () => finish(null) }),
    ]);
    const list = h(doc, 'ul', { class: 'wf-list', role: 'list' });
    const foot = h(doc, 'p', { class: 'wf-line', text: T('line') });
    root.append(head, list, foot);
    container.append(root);

    const friendCell = (friendId) => {
      const f = manifest.friends[friendId] || manifest.friends[manifest.generic];
      const cell = h(doc, 'span', { class: 'wf-cell' });
      if (mountFriend) { try { mountFriend(cell, friendId, { size: 56, decorative: true }); } catch { /* art is optional */ } }
      else cell.textContent = f.emoji || '✨';
      return cell;
    };
    const rowEl = (r) => h(doc, 'li', { class: 'wf-row' + (r.known ? '' : ' wf-row--new'), 'data-rdns': r.rdns || '', 'data-friend': r.friendId }, [
      h(doc, 'button', { type: 'button', class: 'wf-pick', 'aria-label': T('pick', r.name), onclick: () => finish({ provider: r.provider, rdns: r.rdns || null, friend: r.friend, friendId: r.friendId, name: r.name }) }, [
        friendCell(r.friendId),
        h(doc, 'span', { class: 'wf-words' }, [
          h(doc, 'span', { class: 'wf-name', text: r.name }),
          h(doc, 'span', { class: 'wf-person', text: r.friend.name + ' · ' + r.friend.personality }),
          r.twin ? h(doc, 'span', { class: 'wf-twin', text: '⚠ ' + T('twin') }) : null,
          h(doc, 'span', { class: 'wf-machine', text: T('machine') }),
        ]),
      ]),
    ]);
    const linkEl = (l) => h(doc, 'li', { class: 'wf-row wf-row--link', 'data-friend': l.friendId || manifest.generic }, [
      h(doc, 'a', { class: 'wf-pick', href: l.href, rel: 'noopener' }, [
        friendCell(l.friendId || manifest.generic),
        h(doc, 'span', { class: 'wf-words' }, [h(doc, 'span', { class: 'wf-name', text: T('openIn', l.name) }), h(doc, 'span', { class: 'wf-machine', text: T('machine') })]),
      ]),
    ]);
    const teachEl = () => h(doc, 'li', { class: 'wf-row wf-row--teach', 'data-friend': manifest.teacher }, [
      h(doc, 'button', { type: 'button', class: 'wf-pick', onclick: () => { if (typeof o.onTeach === 'function') { try { o.onTeach(); } catch { /* ignore */ } } finish(null); } }, [
        friendCell(manifest.teacher),
        h(doc, 'span', { class: 'wf-words' }, [h(doc, 'span', { class: 'wf-name', text: T('noWallet') }), h(doc, 'span', { class: 'wf-person', text: T('noWalletHint') }), h(doc, 'span', { class: 'wf-machine', text: T('machine') })]),
      ]),
    ]);
    const copyEl = () => {
      const note = h(doc, 'span', { class: 'wf-note', 'aria-live': 'polite' });
      const btn = h(doc, 'button', { type: 'button', class: 'wf-copy', text: T('copy'), onclick: async () => {
        try { if (typeof o.onCopy === 'function') await o.onCopy(pageUrl); else await nav.clipboard.writeText(pageUrl); note.textContent = T('copied'); } catch { note.textContent = pageUrl; }
      } });
      return h(doc, 'li', { class: 'wf-row wf-row--copy' }, [btn, note]);
    };

    const render = (wallets) => {
      list.textContent = '';
      const rows = rowsFor(wallets, manifest);
      if (rows.length === 0) {
        list.append(h(doc, 'li', { class: 'wf-empty' }, [h(doc, 'span', { text: T('none') }), h(doc, 'span', { class: 'wf-hint', text: T('noneHint') })]));
        if (isPhone(nav)) for (const l of phoneLinks(pageUrl, { android: isAndroid(nav), manifest })) list.append(linkEl(l));
        list.append(copyEl());
      } else {
        for (const r of rows) list.append(rowEl(r));
      }
      list.append(teachEl());
    };
    render(disc.wallets);
    const off = disc.onChange(render);
    disc.settled.then(render).catch(() => {});
  });
}
