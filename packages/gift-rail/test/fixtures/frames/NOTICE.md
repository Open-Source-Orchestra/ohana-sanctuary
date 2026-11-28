<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->
<!-- Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana -->
# test/fixtures/frames

`gift.v0.1.12.js` is a **verbatim copy** of `src/pieces/gift.js` on frames main at v0.1.12 (dded010, deployed 28 Nov 2026 — it already carries the PAʻA SITE-2
hotfix) and `gift.v1-hotfix.js` of the same file on branch `hotfix-gift-sink` (f9d4694: v0.1.11 + SITE-2) from Open-Source-Orchestra/frames — AGPL-3.0-or-later with the
§7(b) credit; their own headers are intact and their license is unchanged by being here. They are the base files for
`proposals/frames-gift-v2.patch` and `proposals/frames-gift-v2.on-hotfix.patch` (tested in `test/frames-proposal.test.mjs`). They hard-wire one wallet, one chain, one token and one
facilitator — that is exactly what the proposal removes — so the "no hard-wired wallet" scans name these files and the two patches as the only exemptions.
