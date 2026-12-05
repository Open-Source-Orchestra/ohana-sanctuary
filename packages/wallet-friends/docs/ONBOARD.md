<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->
<!-- SPDX-FileCopyrightText: 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana -->
# LANE-REPORT · onboard — the any-wallet onboarding door (5 Dec 2026)

**Order (Shaka, 19:01 BKK, verbatim):** "i have the main UX idea for wallet onboarding so rather than having just the fox education program lets have whichever wallet we want for it".
**Branch** `event/onboard` from main a452a68 · lane worktree `lanes/onboard/` · author matches main. Written by a machine of the ʻohana, and it says so.

## Built (and what proves it)
- `onboard/index.html` + `onboard.mjs` + `onboard-core.mjs` + `onboard.css` — one page, in flow: **choose** (13 tiles, shuffled per visit, the page says so; nothing pre-selected, nothing hidden; EIP-6963 badge "we see this wallet in your browser" without any `provider.request`) → **learn** (shared `lessons.json` via `teach.mjs`, chosen friend mounted beside it; own lessons first, all 7 readable; cheer on a right answer, shield on the scam test; "the lessons are the same for every friend; only the friend is yours") → **name** (Connect for the chosen rdns only; legacy fail-over to Hoa; the wallet's words said before `eth_requestAccounts`; shortened public address only; phone → that wallet's universal link or copy + Kumu; `<id>-pack.json` generalised from the fox pack) → **steward** (ERC-7715 spoken by MetaMask only, documentation URL cited in `onboard-core.mjs`; every other friend: same plain-words permission + "does not speak ERC-7715 yet"; tier "designed · waits for a grant" everywhere). `?friend=kujo` is the fox's door (his tagline added to `friends.json`).
- `tools/build-onboard.mjs` — self-contained static copy, relative paths, cap 160 KB (built copy 158.2 KB); `--olelo` adds the translator with KuJo's ≥ 560 px guard, admitted by its sha256 in the CSP.
- Tests: `test/onboard.test.mjs` 14 offline (deep link · shuffle with a pinned twin · badge-without-call · rdns-only connect with a take-all twin · lesson order · steward honesty with a lights-all twin · pack · zero requests · SPDX · footer/limits · build); `test/onboard-browser.test.mjs` desktop 1280 + phone 390 + reduced motion (grid, pick → lessons with that friend, cheer, shield, ✕, connect the chosen rdns, deep link, L9 audit, no fixed element, zero foreign requests). `art.test.mjs` now scans `onboard/` too.

Commands → results (5 Dec 2026, 12:3xZ): `npm test` (package, lock free) → 43 pass / 0 fail · `node tests/run-all.mjs wallet-friends laws --no-browser` → wallet-friends 41/0, laws 393/0/4 skipped (after `python3 -m pip install cryptography pytest`; before it 19 reds, identical to a clone of main) · `node tools/reuse-check.mjs` → 0 violations · `node tools/export-public.mjs --out /tmp/wf-export --require-clean` → clean, 0 findings.

Published copy: the build tool's output (12 files, no node_modules) on the ʻohana's private dashboard host — curl 200; Playwright at 390 px on the live URL: 13 tiles, `?friend=kujo` → "KuJo never asks.", 0 console errors, 0 foreign requests. Screenshots and the live-check script sit in the lane's proof folder beside the clone (outside this repository). KuJo's public door got ONE additive line under "Three ways to have a fox". No repository copy of that door exists (the kujo example in `templates/` has no index.html).

## Not proven / designed
- A real wallet extension announcing to this page and a real phone hand-off: UNPROVEN (fake announcer in tests only) — printed on the page.
- Any ERC-7715 grant: none run; the steward step is words only.
- The live translator tag on wide screens is a request after load (the order asked for it, as on KuJo); the repository copy and every test run with zero requests.

## Bugs found elsewhere
- The live CSP blocked the inline ʻŌlelo guard until the hash was added — KuJo's own door has no CSP, so it never saw this.
- The L9 audit from `browser.test.mjs` flags screen-reader-only (1 × 1 px clipped) labels as "covered"; the onboard copy skips elements under 2 px. Worth folding back into the shared audit.

## Needs Shaka's hands
A real MetaMask/Rabby/Coinbase extension on this door; one phone tapping a universal link; the flagship deploy (waits for his word).
