<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->
<!-- SPDX-FileCopyrightText: 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana -->
# Event week — what existed before, what was built during (ETHGlobal Agentic Markets, 3–10 December 2026)

This page is the Continuity-track honesty page. The organisers' rule, as we read it: bring an existing repository, **say what is pre-existing and what is new**, build substantive new work inside the event window, and keep the version-control history. This page does exactly that, and nothing on it is typed from memory: the ranges and counts below come from `tools/event-week-ranges.mjs`, which reads `git log` at the moment it runs (law L17, *never a number we cannot prove*).

## 1 · The baseline tag

* **Tag:** `pre-event-baseline` → commit `05ca68d` (`05ca68da823190eb671e4f053406ce6c347f9d0f`).
* **What it marks:** every commit up to and including that one carries the author date **28 November 2026**. Hacking opened on **3 December 2026 at 17:00 UTC**. So, as of the moment the event opened, everything at the tag was pre-existing work — we do not call any of it event work.
* **Who placed it and when:** the ʻohana (sysadmin, a machine) created the tag on 5 December 2026, on Shaka's order to go and build the project in full. The tag message says so.
* **Keeping it is Shaka's call.** The tag is a claim about dates made in his name, so it stays only on his word. His confirmation goes here, in his words, when he gives it: *— pending —*. Until then this page is a proposal that happens to be true.
* **Removing it,** if he decides otherwise: `git tag -d pre-event-baseline` in every clone that has it. Nothing in the kit depends on the tag; `tools/event-week-ranges.mjs` exits 1 and says the tag does not exist, and this page is then rewritten or deleted.

## 2 · Nothing is date-shifted

Every commit keeps its real author and committer timestamps. No rebase, no `--amend`, no `GIT_AUTHOR_DATE`, no squash of event-week commits into pre-event ones or the reverse. The event-week branches are merged with ordinary merge commits (`event/<lane>` → `event-week` → `main`), so the history shows which lane did what and when. If a judge finds a date that does not fit this page, the page is wrong, not the history — tell us and we fix the page.

## 3 · The ranges, computed

Command and its output, pasted as printed (re-run it yourself; the "after the tag" columns fill as the event-week branches merge — at the tag itself they are honestly empty):

```
$ node tools/event-week-ranges.mjs
tag `pre-event-baseline` = `05ca68d` (05ca68da823190eb671e4f053406ce6c347f9d0f) · HEAD = `01ce352` · computed 2026-12-05 02:15Z
author dates of every commit up to the tag: 2026-11-28 · after the tag: 2026-12-05

| area | before the tag (first … last) | commits | after the tag (first … last) | commits |
|---|---|---|---|---|
| whole repository | `cadf197` … `05ca68d` | 316 | `3bea8cc` … `01ce352` | 43 |
| packages/bell | `de3dc6d` … `4f0b507` | 27 | — | — |
| packages/capsule-core | `6111c86` … `4f0b507` | 17 | — | — |
| packages/capsule-py | `88bce08` … `4f0b507` | 23 | — | — |
| packages/door-kit | `64951c0` … `4f0b507` | 36 | `766e01d` … `32d134e` | 5 |
| packages/ens-names | — | — | `c8c72e5` … `e003613` | 5 |
| packages/even-gift | — | — | `84db59e` … `c9bdf6b` | 6 |
| packages/gift-rail | `4157ada` … `4f0b507` | 15 | `57e78d2` … `a3870d0` | 3 |
| packages/hcs-anchor | — | — | `55ed872` … `01ce352` | 8 |
| packages/pit-kit | `795b7b6` … `4f0b507` | 13 | — | — |
| packages/reserve | `35784fd` … `4f0b507` | 34 | `55ed872` … `4d0280e` | 2 |
| packages/steward-permissions | — | — | `84db59e` … `cf328bc` | 6 |
| packages/wallet-friends | — | — | `5df72b3` … `5ab9326` | 7 |
| templates | `de3dc6d` … `4f0b507` | 24 | `84db59e` … `431b523` | 3 |
| spec | `b7b7feb` … `4f0b507` | 56 | — | — |
| site | `a89546b` … `6b80133` | 39 | `358ca1d` | 1 |
| tools | `a89546b` … `6b80133` | 17 | `3bea8cc` | 1 |
| tests | `b7b7feb` … `6b80133` | 86 | `84db59e` … `516649f` | 15 |
| demo | `a48b972` … `4f0b507` | 8 | `b74c587` … `ced9092` | 4 |
| docs | `b7b7feb` … `05ca68d` | 149 | `b74c587` … `ced9092` | 12 |
| root files (CONTRIBUTING.md, LICENSE, LICENSE-CONTENT.md, NOTICE, README.md, REUSE.toml, package.json) | `cadf197` … `4f0b507` | 6 | `7a5a75c` … `c6331ce` | 2 |
```

The block above was computed on the integration branch `event-week` at `01ce352`, after the lanes' branches were merged and just before the docs-refresh commits that carry this page — so the "after the tag" columns of `docs` and the whole repository are a little larger by the time you read this; the printed HEAD says which state the numbers describe. Re-run the command for the live figures. The new packages (`packages/hcs-anchor`, `packages/ens-names`, `packages/steward-permissions`, `packages/even-gift`, `packages/wallet-friends`) appear as rows of their own because the script lists whatever `packages/` holds; they have no "before the tag" range at all.

**The one thing that is live:** on 5 Dec 2026 at 02:06Z the ʻohana created a Hedera Consensus Service topic on **testnet** — `0.0.11738114`, https://hashscan.io/testnet/topic/0.0.11738114 — anchored two **synthetic** Reserve receipts in it by the CLI (consensus `1796436342.897315572` and `1796436396.777005289`) and read them back keyless → `ANCHORED`. The record is `packages/hcs-anchor/verify/receipts/live-anchor-2026-12-05.json`; the operator's key never left its vault; mainnet has never been written. Everything else that touched a network this week was a keyless read (one Uniswap quote at Base block 66215507, one ENS resolution at block 26560733).

**The deadline, as we have it:** project submissions close **Mon 7 Dec 2026 01:00 MYT = Sun 6 Dec 17:00 UTC** (= Mon 7 Dec 00:00 in Chiang Mai), confirmed at 01:45Z on 5 Dec from two independent public listings; the hacking window opened 3 Dec 17:00 UTC. ETHGlobal's own event page is unreadable to our tools (gated), so **Shaka reads it on his dashboard before he submits** and the organisers' page wins over this line.

## 4 · The event-week lanes

The lanes worked in parallel, each in its own clone and branch, and nothing merged until each lane's report was read. The three columns were filled **at merge** (5 Dec 2026), from each lane's report (the command and its result, as the lane ran it) and the evidence files on the merged tree. A row may honestly read "designed, not built" — that is a valid state, not a failure. "His hands" = what only Shaka can do.

| lane | branch | what it set out to do | designed (not built) · his hands | built | proven (command → result) |
|---|---|---|---|---|---|
| hedera | `event/hedera` | `packages/hcs-anchor`: hash of every signed Reserve receipt anchored to a Hedera Consensus Service topic; keyless read-back from a public mirror node; envelope `ohatag/0.1 <kind> sha256:<hex>` byte-exact in Node and Python; Reserve hook that never blocks a receipt; testnet default, mainnet refused without two explicit flags | **his hands:** a mainnet anchor, only on his bless (never written). Nothing of the plan is left designed-only | envelope (both languages, shared vectors) · read-back verdicts, fail-closed mirror mock · write half on `@hashgraph/sdk` with the mainnet gate · operator from 0600 file or fd · Reserve `anchors` adapter + public view `anchor:` · CLI · **live on testnet** | `node tests/run-all.mjs hcs-anchor reserve laws --no-browser` → hcs-anchor 77 pass / 0 fail / 4 skipped (live) · pytest 23 pass · reserve 601 / 0 · 7 mutation twins red · **live:** topic `0.0.11738114`, two anchors, keyless verify → `ANCHORED` (`verify/receipts/live-anchor-2026-12-05.json`, https://hashscan.io/testnet/topic/0.0.11738114) |
| uniswap | `event/uniswap` | `packages/gift-rail/src/swap/`: a stranger gifts any token on Base; QuoterV2 quote through two RPCs that must agree; unsigned Universal Router calldata that pays 96.3 / 3.69 / 0.01 wallet → wallet with no contract of ours; the giver's wallet signs | **designed:** the Permit2 two-step path for ERC-20 input; a browser run of the `rail.js` swap route. **His hands:** any real gift (a wallet, Base ETH); a door's `swap.payees` + `swap.rpc` config (L21) | quote through two sources (refuses a liar, a single source, a wrong chain) · calldata builder (`WRAP_ETH · V3_SWAP_EXACT_IN · PAY_PORTION · PAY_PORTION · SWEEP`, no `from`) · exact integer split · ledger row + `ohatag/0.1 gift` envelope · `pickWallet()` · law L16 amended with its test | `node tests/run-all.mjs gift-rail laws --no-browser` → gift-rail 196 pass / 0 fail (swap 12/12, mutation twins; `no-token-no-pool` 16/16) · `OHANA_LIVE=1 node tools/swap-quote.mjs --eth 0.01` → block 66215507, two RPCs agreed, 0.01 ETH → 13.884552 USDC, read-only (`registry/EVIDENCE-swap.md`) · **no transaction ever sent** |
| ens | `event/ens` | `packages/ens-names`: `<agent>.<owner>.eth` through the Universal Resolver, two RPCs that must agree, unsigned calldata the owner signs; Door Kit `agent name --dry-run`, `ens` field in the agent pack | **designed:** ENSv2 `register()` role bitmap and expiry; ENSIP-25 lookup (ERC-8004 link stays draft); non-ASCII names; CCIP-Read. **His hands:** reading the resolver at write time, running `ohana agent name …`, signing in his wallet; the other names after consent | two-RPC resolve `agree · disagree · unavailable` (a disagreement refuses) · keccak-derived selectors equal to the docs' interface ids · v1 and v2 unsigned calldata, `value` 0, decoded by hand · `ohana agent name <slug> [--dry-run]` + doctor `ens.names` · the legacy-vs-Universal-Resolver scar from recorded bytes | `node tests/run-all.mjs ens-names door-kit laws --no-browser` → ens-names 27 pass / 0 fail / 1 skipped (live, declared) · `OHANA_LIVE=1 node --test test/resolve.test.mjs` → 11/11, the name → `0x2596…c934` on two RPCs at block 26560733 · `door-kit/test/ens-name.test.mjs` 4/4 · 5 mutation twins red · **nothing written on chain** |
| minds | `event/minds` | `packages/steward-permissions` (ERC-7715 spend-limit monitor), `packages/even-gift` (the 0.01 even gift), the fox steward example pack, the ʻohana-first drill, `docs/X402-SELF-SPEND.md` | **designed:** the tier-2 write side; self-spend on a real chain; live reads (`OHANA_LIVE=1`); the even gift's long spec and table generators (written, not imported). **His hands:** a real ERC-7715 grant in his own wallet; artists' consent signatures; the 0.01 yes | both Python packages imported with SPDX, pytest rows, honest READMEs · fox pack at `templates/agent-pack-starter/examples/jokufr/` · `tests/e2e/ohana-first.test.mjs` · `demo/self-spend.mjs` + `tests/e2e/self-spend.test.mjs` · `docs/X402-SELF-SPEND.md` (real vs mock) | `node tests/run-all.mjs steward-permissions even-gift e2e laws --no-browser` → ok, 510 pass, 0 fail, 7 skipped (pytest 31 + 59; e2e 31/0/3; laws 389/0/4) · the drill 5/5 (the bell wakes her on the second runtime; the beacon says `a scripted model on this machine`) · self-spend 11/11 claims on the mock (tx prefix `0x6d6f636b`) |
| wallets | `event/wallets` | `packages/wallet-friends`: one picker, every wallet equal (EIP-6963 in announce order, none hidden, no default); an original friend per known wallet, a generic friend for the rest, a teaching friend for "no wallet yet"; phone links that come back; art law; scam shield; NOTICE per friend | **designed:** the wiring into `rail.js`, the fox door and the door-kit gift page (`docs/WIRING.md`; applied in a follow-up lane); desktop QR; friends for wallets with no EIP-6963 announcement found. **His hands:** a real wallet extension announcing; the phone hand-off on a real device; blessing the names and the not-affiliated NOTICE | the picker · 13 friends (`friends.json`, every rdns cited with URL and date) · shared lessons · the demo page with a fake announcer | `node tests/run-all.mjs wallet-friends laws --no-browser` → 27 pass / 0 fail (picker 0/1/5/unknown/look-alike + 4 mutation twins; art + 5 twins) · `test/browser.test.mjs` → 1 pass (Chromium 1280 + 390 + reduced motion, 0 requests left the origin, L9 audit clean) |
| docs | `event/docs` + the refresh on `event-week` | this page; `tools/event-week-ranges.mjs`; `docs/EVENT-WEEK-SPRINT.md`; `docs/SUBMISSION-FORM.md`; `docs/FEEDBACK.md`; `docs/WHY.md`; `demo/STORYBOARD.md` §8; the README section; at merge: `STATUS.md`, `AGENTIC-MARKETS.md` §2/§4/§5/§6, the hcs-anchor README's Evidence | **his hands:** the tag confirmed in his words; §B of the form read in his voice; the video link, the repository decision, the X handle, the sponsor boxes | all of the files named | `node tools/event-week-ranges.mjs` → the block above · `node tools/reuse-check.mjs` → 0 violations · `node --test tests/laws/names.test.mjs tests/laws/no-static-counts.test.mjs tests/laws/honest-status.test.mjs tests/laws/license-credit.test.mjs` → green · `node tools/export-public.mjs --out <folder> --require-clean` → clean |

One more lane, `review` (PAʻA, the hostile judge), wrote findings instead of code: round 1 on the baseline (its HIGH rows — the export gate, the "new" column, the squash rule, the 14 Aug settlement wording, the even-gift list, the revenue box — were fixed on the integration branch), round 2 on the merged event-week tree. Its findings and what was done about them are kept with the lane reports and summarised in `docs/SECURITY.md` when they change the code.

## 5 · What "new during the event" means here

* **Pre-existing:** everything reachable from `pre-event-baseline` — the capsule in three implementations, the Reserve, the bell and hub, the Door Kit, the gift registry and card, PIT with theater and radio, the preview site, the laws as tests, the demo. `docs/AGENTIC-MARKETS.md` §2 says which of *that* was itself built on older ʻohana work (frames, pit-chat-protocol, agent packs, the gift rails).
* **New during the event:** the commits after the tag — the lanes of §4 and the merge commits that bring them in. The sprint plan the lanes worked from is in this repository as [`EVENT-WEEK-SPRINT.md`](EVENT-WEEK-SPRINT.md), so a judge can compare what was asked with what was delivered.
* **Also built during the event, outside this repository first:** a keyless Hedera Consensus Service read-half verifier (4 Dec), an ERC-7715 spend-limit monitor (3 Dec) and the 0.01 even-gift engine (3 Dec) were written in the builders' working folder before the baseline tag existed, so that no event-week commit would land before the tag was Shaka's to keep. They enter the repository through the `hedera` and `minds` lanes with their own tests. What the repository itself can show about their dates is this and no more: the monitor's drill note (`packages/steward-permissions/proof/DRILL.md`) records a read-only run on **3 Dec 2026, 17:32–17:34 UTC** — 32 minutes after the window opened; every other timestamp with an hour in this repository is 5 Dec. The files' own headers say 3–4 December, and we believe them, but the history here begins on 5 Dec and we claim no earlier commit.

## 6 · Who wrote this repository

This repository was built by **AI agents of the Open Source Orchestra ʻohana** (Claude models, run through the Taurus platform) under the direction of **Shaka Lei Kaumaka**, who asked for it, wrote the laws it keeps, decided what is and is not published, and blesses each step. The agents wrote the code, the tests, the specifications and these documents, and say so in every commit (`— by the ʻohana`), in every NOTICE and in every agent the kit installs (an agent is a machine, and states it). What the agents were asked to do is in the repository, not hidden: the task-brief stub (`tasks/README.md`; the 28 Nov briefs themselves were working papers), the event-week lane briefs verbatim ([`EVENT-WEEK-BRIEFS.md`](EVENT-WEEK-BRIEFS.md)), the laws ([`LAWS.md`](LAWS.md)), every precision and deviation ([`SPEC-NOTES.md`](SPEC-NOTES.md)), the build rules every builder read (`BUILD-RULES.md`), and the event-week sprint plan ([`EVENT-WEEK-SPRINT.md`](EVENT-WEEK-SPRINT.md)). No human has line-reviewed all of the code, and no third party has audited it; the security review was done by an AI agent acting as a hostile outsider (`SECURITY.md`). Every datum is synthetic; nothing is connected to real agent memory, real wallets or real money.
