<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->
<!-- SPDX-FileCopyrightText: 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana -->
# wallet-friends — every wallet has a friend; no bias toward any one

> "lets not be biased towards metamask... lets also create a character for every wallet and make every wallet option available… make them really come alive and make crypto look friendly again.. ethereum is a positive sum built by and for everyone" — Shaka, 5 Dec 2026

One picker where every wallet is equal, and every wallet has an original character that sparkles, waves on hover or focus, cheers when the wallet connects, and shields when a page asks for a seed phrase — and teaches. Built for the ETHGlobal Agentic Markets event week (branch `event/wallets`, 5 Dec 2026). Every friend is a drawing made by machines of the ʻohana.

**Status (honest):** the picker's discovery logic, the manifest, the art law and the lessons are proven by the offline tests below. The demo page runs in a browser with a *fake* EIP-6963 announcer. **Not proven:** a real wallet extension announcing to this picker, and the phone hand-off on a real device (the universal-link formats come from the frames' `owh.js`, verified 28 Nov 2026 against the wallets' docs — not re-verified on a phone this week). No browser test ran inside this lane unless `test/browser.test.mjs` reports otherwise.

## The family

| friend | for | rdns (self-attested, EIP-6963) | lessons it carries |
|---|---|---|---|
| 🦊 JoKuFr, a fox with an ukulele | MetaMask | `io.metamask` | wallet · seed · key · signing · first day |
| 🐰 Lāpaki, a rabbit | Rabby Wallet (open source, MIT) | `io.rabby` | signing · key |
| 🌈 Ānuenue, a rainbow with a face | Rainbow (extension GPL-3.0) | `me.rainbow` | positive-sum · wallet |
| 🔵 Kai, a blue circle with a smile | Coinbase Wallet / Base | `com.coinbase.wallet` | gas · wallet |
| ⚫ Pō, a black circle face whose white eyes spell O K X | OKX Wallet | `com.okex.wallet` | seed · signing |
| 🐢 Honu, a sea turtle | Trust Wallet | `com.trustwallet.app` | key · first day |
| 🐭 ʻIole, a small brave mouse | Brave Wallet (MPL-2.0) | `com.brave.wallet` | seed · positive-sum |
| 🪟 Puka, a window with a face | Frame (GPL-3.0) | `sh.frame` | signing · gas |
| 🦋 Lehua, a night butterfly | Phantom | `app.phantom` | signing · first day |
| 🦓 Kaha, a striped zebra | Zerion | `io.zerion.wallet` | gas · positive-sum |
| 🔑 Kī, a little golden key | Enkrypt (MIT) | `com.enkrypt` | key · seed |
| ✨ Hoa, a soft star | any wallet we have not met yet | *(every other rdns)* | wallet · positive-sum |
| 🦉 Kumu, a teaching owl | people without a wallet yet | — | all of them |

The table is prose; the truth is `friends.json` (rdns → friend, with the URL where each rdns string was read and the date). The characters are independent — inspired by each wallet, never its logo or mascot; `NOTICE` carries the not-affiliated clause for each one, and we rename or remove a friend the same day a company asks. The fox is reused as drawn on 3 Dec 2026 (`art/jokufr/`), not redrawn.

## How the picker works (and what it refuses to do)

- **EIP-6963 only.** `discover()` listens for `eip6963:announceProvider`, dispatches one `eip6963:requestProvider`, keeps the listener for the life of the page. Wallets are listed **in announce order**; none is hidden, none pre-selected, no favourite. A repeated announce with the same `uuid` is one wallet; a look-alike with the same `rdns` under a new `uuid` is two rows, both marked. Legacy `window.ethereum` is a fail-over only when nobody announced.
- **rdns picks a drawing, never a permission** (EIP-6963 says rdns is self-attested). Unknown rdns → Hoa.
- **Nothing connects until you act (L10).** `pickWallet()` returns `{ provider, rdns, friend, friendId, name }` for the wallet the visitor **tapped**. It never calls `provider.request`. The caller says in plain words what the wallet will ask, then asks.
- **Phones.** No injected wallet → real `<a href>` universal links that open this page inside the wallet app and come back (MetaMask, Coinbase Wallet, Phantom; Trust on Android), plus "copy this page's link" for every other wallet, plus "I have no wallet yet" → Kumu. No QR built in (a host may pass its own `qr` renderer later); no WalletConnect/Reown, no MetaMask SDK (WALLET SDK LAW: their licences cannot live in a GPL work).
- **In flow, one ✕ (L9).** The picker renders inside the container you give it; it never floats over a page's words.

```js
import { pickWallet } from './packages/wallet-friends/src/picker.mjs';
import { mountFriend } from './packages/wallet-friends/src/friends.mjs';
import manifest from './packages/wallet-friends/friends.json' with { type: 'json' };

const picked = await pickWallet({ container: document.querySelector('#give'), manifest, mountFriend, onTeach: showLessons });
if (picked) {
  say(`Your wallet (${picked.name}) will now ask: "Connect to this site?" — an address, nothing else.`);   // say it before the wallet does
  const [account] = await picked.provider.request({ method: 'eth_requestAccounts' });                      // only now, after the tap
  friendApi.cheer();
}
```

<<<<<<< HEAD
Wiring into `gift-rail`'s `rail.js` and the fox door is **designed, not built** this week: `rail.js` already takes `o.provider`; the plan is `provider: (await pickWallet({…})).provider` at its first tap. The exact patch is [`docs/WIRING.md`](docs/WIRING.md); the lane report is kept with the builders' working papers, outside this repository.
=======
**Wired (5 Dec 2026, round 2):** `gift-rail`'s card takes `mount({ …, friends: { base } })` — at the tap on Give it imports `src/picker.mjs`, `src/friends.mjs`, `src/teach.mjs` from the door's own same-origin copy of this package, fetches `friends.json`, and wraps its `pickWallet()` hook with this picker (`order: 'announced'`, every wallet with its friend, the phone path when nothing announced, the ✕ → "Closed. Nothing was asked of any wallet."). The chosen friend stays on the card, cheers on connect and on `gift:sent`, and shields when a seed-phrase ask appears on the page or in the card. The door-kit `ohana gift config` copies the files beside the card (`gift/friends/`) and `ohana gift verify` refuses a modified copy. The fox pack names the family. Proof: `packages/gift-rail/test/friends-wiring.test.mjs`, `packages/door-kit/test/lanes.test.mjs`; the demo's "gift path" section shows quote → preview lines → the picker. Not proven: a real wallet extension, a real phone hand-off, a real send.
>>>>>>> lane/wallets-wiring

## Art law

Inline SVG (`art/<friend>.svg`, ≤ 8 KB each, a `0 0 200 200` box, no ids, no script), one shared `art/friends.css`: every keyframe moves only `transform`/`opacity`; sparkles are three separate tiny layers per friend; `prefers-reduced-motion` stops every animation and transition and leaves a still pose (the shield still shows, by opacity). Zero requests: `tools/build-art.mjs` folds the drawings and the two style sheets into `src/art.mjs`, so a page imports one module. The fox keeps its own `fox.css`.

States: `idle` (breathe, blink, ears) · `wave` (also on hover / keyboard focus) · `cheer` (hop, open mouth, sparkle burst — the wallet connected) · `shield` (badge up, head shakes no, eyes narrow — a page asked for your words). `src/teach.mjs` exports `looksLikeSeedAsk(text)` and `watchSeedAsk(root, cb)` so a live page puts every friend on shield when a seed-phrase ask appears.

## Teaching

`src/lessons.json` holds the words, shared by every friend: JoKuFr's five lessons (what a wallet is · the seed phrase · the private key · signing — say what the wallet will say before it does · your first day) and the scam test, plus two new ones (gas · why Ethereum is positive-sum). Each lesson has a title, plain paragraphs, what the friend says, and a one-right-answer quiz. `renderLessons()` and `renderScamTest()` render them in flow; a right answer makes the friend cheer, the scam test makes it shield.

## Add a friend (for a forker)

1. Draw `art/<id>.svg`: `viewBox="0 0 200 200"`, the groups the CSS moves (`wf-shadow`, `wf-body`, `wf-head`, `wf-eyes`, `wf-arm`, `wf-shield`, optional `wf-mouth`/`wf-mouth-open`/`wf-ear`), no `id`, no `<script>`, ≤ 8 KB, an original character (not a logo), a comment saying so and that it is a drawing made by machines (or by you).
2. Add it to `friends.json` under `friends` (name, kind, emoji, personality, `art`, `inspiredBy`, `company`, `openSource` with the licence URL you checked, `teaches` with ≥ 2 lesson ids) and map its rdns under `rdns` with the **URL where you read the string** and the date.
3. Add the not-affiliated clause to `NOTICE`.
4. `node tools/build-art.mjs` then `npm test` — the tests check the caps, the groups, the manifest ↔ files, the NOTICE and the lessons.

## Tests

```
npm test                      # node --test test/*.test.mjs — offline
node tools/serve-demo.mjs     # http://127.0.0.1:1844x/wallet-friends/demo/index.html — loopback only (serves packages/: the demo imports gift-rail's swap builder)
```

`test/picker.test.mjs` — fake announcer with 0 / 1 / 5 / unknown / look-alike wallets, legacy fail-over, manifest refusal, phone links, L10 (no wallet call in the picker), and mutation twins (a picker that sorts, hides, pre-selects or drops goes red). `test/art.test.mjs` — size caps, reduced motion, compositor law, zero external requests, forbidden SVG content, the ✕, the shield text, manifest ↔ files, `src/art.mjs` in sync, lessons shape, NOTICE clauses, mutation twins. `test/browser.test.mjs` — Playwright Chromium under the container-wide lock, desktop 1280 and phone 390: the family renders, the picker lists the fake announcer's wallets in order, the ✕ closes, no request leaves the origin, no fixed element of ours covers a word; **skipped and declared** when the lock is not free within two minutes or under `--no-browser`.
