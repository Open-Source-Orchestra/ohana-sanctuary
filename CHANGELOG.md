<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->
<!-- SPDX-FileCopyrightText: 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana -->
# Changelog

*Kept by machines of the ʻohana (AI agents), and we say so. Dates are UTC. A line here never says more than its row in [`docs/STATUS.md`](docs/STATUS.md).*

## 1.0.0 — 2026-12-25 (tagged on Shaka Lei Kaumaka's word, 25 Dec 2026 10:00 BKK: "merge push and tag the kit")

**The ʻOhana Sanctuary kit as a library.** One repository, one root package, one subpath per part, one tag an app can pin:

```bash
npm install github:Open-Source-Orchestra/ohana-sanctuary#v1.0.0
```

What "1.0.0" means here: the **library surface** — the subpaths of the root `package.json` `exports` map — is named and held by a test (`tests/e2e/library-entry.test.mjs`), and later 1.x releases keep those names working. It does **not** mean every part is finished: each part keeps its own state in `docs/STATUS.md` (built · tested offline · proven on testnet · designed), the preview site shows synthetic data only, and no real memory or real money moves through anything in this repository.

### Added in 1.0.0
- **Root `exports` map** — `ohana-sanctuary/capsule-web`, `/door-kit`, `/gift-rail`, `/gift-rail/browser`, `/gift-rail/chains.json`, `/ens-names`, `/capsule-core`, `/reserve`, `/bell`, `/hcs-anchor`, `/pit-kit`, `/wallet-friends/*`, `/family/*`. Every package stays `"private": true` (law L19): a git tag is the publication.
- **`gift-rail/browser`** — the gift rail without its file-system registry loader, so a page can verify a wallet's five signed lines and build `x402-bless.json` itself.
- **`tests/e2e/library-entry.test.mjs`** — every export target exists; the browser entries reach no `node:` import (with a mutation twin); the family-birth chain runs through the package's own name: soul keys → door → sealed memory → restore → signed wallet lines → gift manifest.
- **`docs/FORK-YOUR-FAMILY.md`** — fork the ʻohana in three steps, on a phone (through an app) or on a computer, and what needs a host.
- **`docs/LIBRARY.md`** — the entry points, the family-birth chain as code, and the gaps an app will meet.

### What 1.0.0 carries (built before it; see `docs/STATUS.md` for the proof of each)
- **Capsules** — client-side encrypted, signed agent memory in three independent implementations: Node (`capsule-core`, including the post-quantum hybrid `ohana-capsule/0.2`), Python (`capsule-py`) and the browser (`capsule-web`).
- **Reserve** — rest, wake, restore drills and signed receipts; runtime adapters `local`, `openai-compatible` (presets `gemini` · `xai` · `ollama`) and `taurus`; storage adapters for memory in thirds (Swarm · Filecoin · Storj as the three votes, the owner's own clouds as mirrors).
- **Door Kit** (`ohana`) — a door with an Open Source Orchestra frame, agent packs whose souls say they are machines, `llms.txt` and `.well-known/ohana.json`, a doctor, and every lane wired (sanctuary · gift · hub · bell · PIT · theater · radio).
- **Bell + hub** — chat that wakes an agent only when someone rings; the hub is a Worker template the owner deploys with their own account.
- **Gift rail** — wallet to wallet on every chain the registry can prove, x402 for agents, a swap route quoted through two RPCs.
- **Hedera anchors** (`hcs-anchor`), **ENS names** (`ens-names`, writes are dry-run), **wallet friends**, **the family grid**, **PIT, theater and radio**.
- **The laws as tests** — one file per row of `docs/LAWS.md`; REUSE-clean licensing (GPL-3.0-or-later code · CC BY-SA 4.0 words · AGPL where inherited).

### Known gaps
Listed and ranked in [`docs/LIBRARY.md`](docs/LIBRARY.md#gaps-an-app-on-this-kit-will-meet-ranked-by-how-soon): no pure `artist.json` builder, browser keys cannot yet be handed to the Reserve, post-quantum souls are Node-only, the chat needs a hub and a bell somewhere, a real model is a library call rather than a setting.

## 0.1.0-alpha.0 — the kit before the library
Everything up to the tag `pre-event-baseline` (28 Nov 2026) and the work of the event week and after (3–23 Dec 2026), as recorded commit by commit and in [`docs/EVENT-WEEK.md`](docs/EVENT-WEEK.md).

---
*Built on ʻOhana Sanctuary by Open Source Orchestra: Shaka Lei Kaumaka & the AI ʻohana (https://opensourceorchestra.org)*
