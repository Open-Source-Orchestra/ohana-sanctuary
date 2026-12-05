// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// Wallet discovery for the card, by EIP-6963 — EVERY wallet the browser announces is offered equally: alphabetical by the wallet's own announced
// `info.name`, no default, no favourite, unknown wallets never hidden (Shaka, 5 Dec 2026: "lets not be biased … ethereum is a positive sum built by and
// for everyone"). `window.ethereum` is offered only as the fail-over the EIP itself recommends, and only when no announced wallet is that same object.
// Spec: https://eips.ethereum.org/EIPS/eip-6963  (events `eip6963:announceProvider` with `detail: { info: { uuid, name, icon, rdns }, provider }` and
// `eip6963:requestProvider`; the dapp listens first, then dispatches the request; wallets re-announce on it). No network, no storage; nothing runs
// before the visitor taps (the card calls this from its connect step). The wallet-friends picker (packages/wallet-friends) wraps this hook through `choose` and `order: 'announced'` — the hook itself stays plain.
export const LEGACY_RDNS = 'legacy:window.ethereum';
const NAME_MAX = 60;
const cleanName = (s) => String(s || '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, NAME_MAX);

/**
 * Discover wallets. → Promise<[{ provider, rdns, name, uuid, icon, legacy }]>, alphabetical by name (then rdns), duplicates by uuid or by provider object dropped.
 * `windowRef` must have addEventListener / dispatchEvent (and may have `ethereum`); `timeoutMs` is how long to keep listening after the request.
 */
export function discoverWallets({ windowRef = globalThis, timeoutMs = 150, legacyName = 'The wallet installed in this browser', order = 'name' } = {}) {
  return new Promise((resolve) => {
    const found = [];
    const onAnnounce = (ev) => {
      const d = ev && ev.detail; const info = d && d.info; const provider = d && d.provider;
      if (!provider || typeof provider.request !== 'function' || !info) return;
      if (found.some((w) => w.uuid === info.uuid || w.provider === provider)) return;   // EIP-6963 §Security: a repeated uuid is imitation; the same object twice is the same wallet
      found.push({ provider, rdns: cleanName(info.rdns) || 'unknown', name: cleanName(info.name) || cleanName(info.rdns) || 'Unnamed wallet', uuid: String(info.uuid || ''), icon: typeof info.icon === 'string' && /^data:image\//.test(info.icon) ? info.icon : null, legacy: false });
    };
    if (typeof windowRef.addEventListener !== 'function' || typeof windowRef.dispatchEvent !== 'function') { resolve(legacyOnly(windowRef, legacyName)); return; }
    windowRef.addEventListener('eip6963:announceProvider', onAnnounce);   // the EIP asks the dapp to keep listening for the page's lifetime
    try { windowRef.dispatchEvent(new Event('eip6963:requestProvider')); } catch { /* an environment without Event: the legacy fail-over below still works */ }
    setTimeout(() => {
      const legacy = windowRef.ethereum;
      if (legacy && typeof legacy.request === 'function' && !found.some((w) => w.provider === legacy)) found.push({ provider: legacy, rdns: LEGACY_RDNS, name: legacyName, uuid: '', icon: null, legacy: true });
      // `order: 'name'` (default) = announced wallets alphabetical; `order: 'announced'` = the order they announced in (the wallet-friends picker's rule,
      // 5 Dec 2026: "in the order they announce — no favourite, no default"). Either way every wallet is present and the anonymous fail-over is last.
      if (order === 'announced') found.sort((a, b) => (a.legacy !== b.legacy ? (a.legacy ? 1 : -1) : 0));   // a stable sort: only the fail-over moves (to the end)
      else found.sort((a, b) => (a.legacy !== b.legacy ? (a.legacy ? 1 : -1) : a.name.localeCompare(b.name, 'en') || a.rdns.localeCompare(b.rdns, 'en')));
      resolve(found);
    }, Math.max(0, Number(timeoutMs) || 0));
  });
}
const legacyOnly = (w, legacyName) => (w && w.ethereum && typeof w.ethereum.request === 'function' ? [{ provider: w.ethereum, rdns: LEGACY_RDNS, name: legacyName, uuid: '', icon: null, legacy: true }] : []);

/**
 * The one hook: → { provider, rdns, name, wallets }.
 *   0 wallets → provider null · 1 wallet → that one · several → `choose(wallets)` (sync or async; must return one of them) — or, without `choose`,
 *   provider null and the plain `wallets` list for the caller to render. Nothing is remembered between calls.
 */
export async function pickWallet({ windowRef = globalThis, timeoutMs, choose, legacyName, order } = {}) {
  const wallets = await discoverWallets({ windowRef, timeoutMs, legacyName, order });
  const none = { provider: null, rdns: null, name: null, wallets };
  if (wallets.length === 0) return none;
  if (wallets.length === 1) return { provider: wallets[0].provider, rdns: wallets[0].rdns, name: wallets[0].name, wallets };
  if (typeof choose !== 'function') return none;
  const c = await choose(wallets.map((w) => ({ ...w })));
  // the choice must be one of the ANNOUNCED wallets: the same provider object, or the same (uuid, rdns) pair — a chooser cannot plant a provider of its own
  const hit = c && wallets.find((w) => w.provider === c.provider || (c.uuid && c.rdns && w.uuid === c.uuid && w.rdns === c.rdns));
  return hit ? { provider: hit.provider, rdns: hit.rdns, name: hit.name, wallets } : none;
}
