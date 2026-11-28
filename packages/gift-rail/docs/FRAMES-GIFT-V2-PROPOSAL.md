<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->
<!-- Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana -->
# Proposal — frames `gift` v2: the 🌊 card consumes the registry

**Status: a proposal.** Nothing here is applied to the frames repository, deployed, or announced. It needs Shaka's bless for any deploy.
Hardened on 28 Nov 2026 after PAʻA's white-box review (**GIFT-1**, high) and re-validated the same day against frames main **v0.1.12 (`dded010`, deployed 08:23 UTC)** —
which already carries the PAʻA SITE-2 hotfix (only a 64-hex hash may reach markup or `gift:sent`) as `1689524` — and against the **`hotfix-gift-sink`** branch tip `f9d4694`
(v0.1.11 + the same hotfix) for a tree that has not moved to v0.1.12 yet.

| file | what |
|---|---|
| [`../proposals/frames-gift-v2.piece.js`](../proposals/frames-gift-v2.piece.js) | the piece itself — the single source of truth (AGPL-3.0-or-later, like the frames file it replaces) |
| [`../proposals/frames-gift-v2.patch`](../proposals/frames-gift-v2.patch) | a unified diff against `src/pieces/gift.js` of **frames main v0.1.12** — the one to use |
| [`../proposals/frames-gift-v2.on-hotfix.patch`](../proposals/frames-gift-v2.on-hotfix.patch) | the same result from the `hotfix-gift-sink` branch tip (v0.1.11 + SITE-2) |

Both patches yield the byte-identical piece; each header names the sha256 of the file it applies to. Regenerate with `node tools/dev-make-frames-patches.mjs`; the
test suite reports (as a TODO, or a failure with `OGR_STRICT_DRIFT=1`) when frames main or the hotfix branch moves away from the bases.

## The problem (law L21 — forks pay themselves)

The piece frames main carries (v0.1.7's, still hard-wired in v0.1.12) hard-wires, in the file itself: **one recipient wallet** (the originator's), **one chain** (Base), **one token**, **one facilitator**, an agents link
that points at the originator's own domain (and, before v0.1.12, an ethers.js download from a public CDN). Any dataset door with `"gift": true` opens that card — including the
🌊 door a fork inherits from the universe dataset. A fork that merges the universe would put its visitors' gifts into somebody else's wallet. The card is also
Base-only, though the registry now verifies many chains.

**The earlier draft of v2 had the same disease in a new form (GIFT-1).** It read `gift.wallets`, `gift.registry` and `gift.rail` from the *merged* dataset, and frames'
`mergeFrame` merges `gift` key by key — so a fork that `extends` a parent carrying the three keys inherited all of them: it imported **the parent's `rail.js`** (code chosen by
another origin, run with the fork's own page privileges), used **the parent's registry** (which names the facilitator, the RPCs added to the visitor's wallet) and showed
**the parent's signed wallet** as the recipient. PAʻA's repro `r2-frames-v2-inherit.mjs` printed four FAILs on it.

## What v2 does

1. **Takes everything from the dataset, and only accepts what is the door's OWN.** Three keys under `gift`:
   * `gift.wallets` — URL of the door **owner's signed** `artist.json` (`fork-wallet/0.1`);
   * `gift.registry` — URL of the door's slice of the chain registry (`gift/chains.json`);
   * `gift.rail` — URL of the card module (`rail.js`).

   Each must be an https URL (plain `http` only on loopback, so `ohana dev` can preview) **on this page's own origin** — relative URLs resolve against the page and count.
   A key inherited from a parent on another origin names *that* origin, so it is refused. Another port, a subdomain, a lookalike suffix, `http:`, a userinfo trick
   (`https://door.example@evil.example`), a protocol-relative URL, `javascript:`/`data:`/`blob:` and a non-string are all refused, key by key.
   The keys are *non-inheritable in effect*: the piece does not trust the merge to be careful.
2. **Renders NO card when any of the three is absent or foreign.** `FRAMES.gift.open()` returns `false`; the 🌊 keeps its `href` and navigates to the owner's page. There is no default, no fallback, no inherited wallet, and — crucially — no `import()` of anything that is not the door's own code.
3. **Loads the card at the first tap**, never before: `import(gift.rail)` then `mount({ mode:'embed', container, registryUrl, walletsUrl, origin: location.origin })`. The card fetches the owner's file and the registry itself and verifies the signature **against the page's origin** (GIFT-2: never against the manifest URL's), and refuses — a plain sentence, no controls — if it does not verify.
4. **Hosts the card in the frame's accessible panel.** In `embed` mode the panel owns the ✕, Esc and focus return (the card draws no second ✕ and no backdrop); `gift:sent` is forwarded to `ctx.emit('gift:sent', …)` exactly as v0.1.7 did, with a richer detail `{network, tx|payload_hash, amount, symbol, route, demo, mock}` in which `tx` is only ever a validated 64-hex hash (the SITE-2 rule, enforced in `rail.js`).
5. **Keeps the human rails line** (pool page · Stripe · PayPal · Venmo · agents' x402 link) — the agents link only if the dataset gives one; v0.1.7's fallback to a hard-wired manifest URL is gone. The honest line stays. *These human links are third-party URLs and cannot be same-origin: a fork must not `extend` a dataset that carries someone else's rails (door-kit builds forks on the neutral `minimal` base for exactly this reason; SPEC-NOTES F-1/F-2).*
6. **Drops ethers.js and the CDN.** The card signs through the visitor's own wallet (`eth_signTypedData_v4`) and encodes calldata itself; no third-party script is ever loaded.

What the *card* (not this piece) does differently from v0.1.7 — chain picker over the registry's verified rows; a gas-free x402 route only where a facilitator has settled
for us; direct token transfer where the token is verified; a native-token gift on **any** EVM chain, even one the registry has never heard of; token re-verification through
the wallet before any signature; a refusal if the wallet is not on the chosen chain, re-checked immediately before every signature and transaction — is specified in `spec/gift-0.1.md` §3 and proven in `test/rail.browser.test.mjs`.

## What v0.1.12 added that this piece does NOT carry — read before adopting

Frames v0.1.12 ("the wallet door") put a **wallet connect picker** into the card — `lib/owh.js`, loaded lazily on a visitor's intent (hover, touch, focus or the tap itself): detected wallets (EIP-6963) → on a phone the
wallet *app* opens by universal link and the card reopens inside it → desktop QR → copy the address → a "sign up in 10 s" hook; the wallet signs the EIP-3009 typed data
itself (`OWH.authorize`). That is the fix for "pressing the wallet button doesn't work on my phone". **The v2 piece does not carry it**: it hands the visitor to the rail, which
talks to `window.ethereum` (EIP-1193) or to a `provider` the integrator passes — so adopting this patch on the ʻohana's own doors **as it stands would drop the phone-wallet
path**. The rail already accepts `mount({ provider })`; the natural follow-up is for the piece (or the frames core) to pass the provider OWH connected. That is a product decision
for frames v0.2 / Shaka and a feature, not a security fix, so this wave does not build it. Until then the proposal is the right shape for **forks and the door kit** (a fork's
owner signs for their own origin, chooses their own chains) and an *option* for the flagship doors, not a drop-in replacement for v0.1.12's card. (Also still true of v0.1.12's piece: it
hard-wires the ʻohana's wallet — right for the ʻohana's own card, wrong for anything a fork inherits, which is what law L21 and GIFT-1 are about.)

## Companion changes (NOT in the patch — frames v0.2 / task H)

* **The core-side half of "non-inheritable".** The piece above is complete on its own, but the cleaner place to stop an inherited wallet is the merge. frames' `withParents` should drop `gift.payTo|wallets|registry|rail` from a parent on **another origin** (a same-origin parent is the same site). Frames v0.2 already does this — branch `sanctuary-v0.2`, commit `a300850` (`withParents`: *"a wallet belongs to the dataset that names it"*) — and that is the reference implementation; this proposal does not duplicate it.
* `src/core.js`, dataset sanitiser (the line that copies the gift rails): allow the three keys, https only (plus loopback http): `['x402','stripe','paypal','venmo','pool']` → `['x402','stripe','paypal','venmo','pool','wallets','registry','rail']` (v0.2 has `secure()` for it).
* `schema/frame-0.1.json`: add `wallets`, `registry`, `rail` (strings; `^https://` or loopback) to the `gift` object.
* The universe dataset must **not** carry the three keys. Each door (the ʻohana's own doors included) names its own `artist.json` — signed for *that door's* origin — its own `gift/chains.json` and its own `rail.js`. The originator is then a user of this rail, not a special case in its code. (The earlier draft's rollout step 3 put the originator's keys in the parent dataset: that is exactly what GIFT-1 broke.)
* A strict `script-src` on a door must allow its own origin for the module; because the three URLs are same-origin, **no CORS header and no cross-origin allowance is needed anywhere**.

## What is proven, what is not

| claim | evidence |
|---|---|
| both patches apply cleanly (to frames main v0.1.12 and to the hotfix branch tip) and the result is valid JavaScript, byte-identical | `test/frames-proposal.test.mjs` (applies each to a verbatim copy; also compares with the live files of frames main and the hotfix branch when present, and reports drift) |
| the patched piece contains no wallet, token, chain, facilitator, CDN or ethers | same file (scans the result and the patch's added lines) |
| a fork that inherited its parent's keys gets NO card and never imports the parent's code | unit tests (four inheritance shapes + eleven foreign-origin shapes, with the real `mergeFrame` when the vendored copy is present) **and** a real-browser scenario whose "parent" is a second, CORS-friendly origin that must see zero requests |
| no wallets/registry/rail in the dataset ⇒ `open()` is `false`, nothing opens, nothing is fetched | unit test (nine bad datasets) + a real-browser scenario |
| the card loads at the tap, mounts in `embed` mode with `origin = location.origin`, forwards `gift:sent`, replaces itself on re-open | unit tests with a faked loader + a real-browser scenario with the real `rail.js` |
| a gift settles end to end through the patched piece to the address named in the fetched, verified `artist.json` | browser scenario "FRAMES-GIFT-V2 proposal …" (fake wallet, mock facilitator) |
| the previous draft failed these tests | they were run against it (`OGR_PIECE_FILE=<old piece>`): the inheritance, same-origin and origin-binding tests were red |
| each guard has a mutation twin: the same-origin test, the rail's origin check and the `origin = location.origin` argument are removed from a copy of the piece and the GIFT-1 tests go red | `test/frames-proposal.test.mjs` (mutants of the piece, each run as a child test run) |
| NOT proven | behaviour inside the real frames build (the test uses a minimal `ctx`), any phone/real-wallet run, interplay with v0.1.12's wallet door (not carried — see above) |

## Rollout (when Shaka blesses it)

1. Frames v0.2 applies `frames-gift-v2.patch` (frames main already carries the SITE-2 hotfix since v0.1.12; `…on-hotfix.patch` is for a tree still on v0.1.11) + the companion changes on a **branch** (no deploy), decides what to do about the wallet door (above), regenerates `dist/`, runs its own audit (no covered text, one ✕, desktop + 390 px).
2. Doors that want the card ship `gift/chains.json` + `gift/rail.js` (door-kit's `ohana gift config` writes them) and a dataset with the three keys **in the door's own dataset file**.
3. The ʻohana's own doors move the same way — each with an `artist.json` signed for its own origin.

*Credit line:* Built on ʻOhana Sanctuary by Open Source Orchestra: Shaka Lei Kaumaka & the AI ʻohana (https://opensourceorchestra.org). Machines wrote parts of this, and we say so.
