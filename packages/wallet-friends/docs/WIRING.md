<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->
<!-- SPDX-FileCopyrightText: 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana -->
# Wiring the picker into the gift card and the fox door — APPLIED in round 2 (5 Dec 2026)

> Status: the three edits below were applied on branch `event/wallets-wiring` (after every lane had merged into `event-week`), with these differences from the design:
> `rail.js` takes `friends: { base, manifest? }` instead of a hard-wired relative import (the door-kit copies the package to `gift/friends/` and passes `base`; a
> third-origin base is refused); the friends picker is the `choose` of the existing `pickWallet()` hook (`src/swap/pick-wallet.mjs`, now with `order: 'announced'`)
> so the hook's own rule — only an announced provider comes back — still holds; the fox door's `app.js` is not in the repo (JOKUFR.md "Not in this pack"), so the
> pack's gateway text names the family instead. Tests: `packages/gift-rail/test/friends-wiring.test.mjs`, `packages/door-kit/test/lanes.test.mjs`. The rest of this
> file is the original design, kept as written.

The sprint plan asks that `packages/gift-rail/src/rail.js` and the fox door take the picker through one function, `pickWallet() → { provider, rdns, friend }`, and that the door-kit `gift` page gets it. Those files belong to other packages that other lanes are editing this same hour (`rail.js` is the uniswap lane's); this lane does not touch them (BUILD-RULES: touch only your own package). What follows is the exact change, small enough for sysadmin to apply at merge time, with the proof it needs.

## 1 · `rail.js` (gift-rail) — one line of behaviour, behind the first tap

Today (`rail.js` ~line 361): `provider = o.provider || window.ethereum || null;` — the legacy single provider, chosen by whichever extension injected last. The change keeps `o.provider` as the integrator's override and otherwise asks the visitor:

```js
// rail.js, where `provider` is chosen (inside the open/ensureCore path — after the tap, never at mount; L10)
if (!provider) {
  const { pickWallet } = await import('../../wallet-friends/src/picker.mjs');       // relative, no build step (BUILD-RULES)
  const { mountFriend } = await import('../../wallet-friends/src/friends.mjs');
  const manifest = await (await doFetch(new URL('../../wallet-friends/friends.json', import.meta.url))).json();   // same origin only
  const picked = await pickWallet({ container: bodyEl, manifest, mountFriend, labels: { title: T('connect') } });
  if (!picked) { say(T('declined')); return; }                                       // closed with ✕: nothing was asked of any wallet
  provider = picked.provider; friend = picked.friend;                                 // the friend cheers on `gift:sent`, shields on a seed ask
}
```

- `rowsFor()` gives every announced wallet in announce order, so the card lists them all — no favourite (Shaka, 5 Dec).
- The card already says what the wallet will say (`T('signing')`, `T('sending')`); the lesson "signing" repeats the same rule.
- `onEvent('gift:sent')` → `friendApi.cheer()`; `watchSeedAsk(card, () => friendApi.shield())` from `teach.mjs`.
- Tests to add in gift-rail (not here): the card with a fake announcer of 5 lists 5 rows; `o.provider` still wins; ✕ → `declined`, no RPC.

## 2 · the fox door (`templates/agent-pack-starter/examples/jokufr/`, minds lane) — the gateway's "② Connect" tier

Replace the `window.ethereum && isMetaMask` check in `app.js` (~line 150) with `pickWallet({ container: gateway, manifest, mountFriend })`; the fox is the friend for `io.metamask`, every other wallet brings its own friend, and "I have no wallet yet" scrolls to the lessons already on that page (`onTeach`).

## 3 · the door-kit `gift` page

The kit's gift page mounts `rail.js`; once (1) is in, it gets the picker for free. The forker's `friends.json` travels with the door (copy `packages/wallet-friends/friends.json` into `public/gift/` at `ohana gift config`), so a forker can add a friend without touching the kit (L21: nothing of the originator's is hard-wired — the manifest holds no wallet address, only drawings and rdns strings).

## What is proven here, what is not
Proven in this package: discovery order, no default, generic friend, phone links, the ✕, the in-flow render, the lessons. Not proven: any of the three edits above (not applied), a real extension announcing to the picker, a real phone hand-off.
