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
tag `pre-event-baseline` = `05ca68d` (05ca68da823190eb671e4f053406ce6c347f9d0f) · HEAD = `05ca68d` · computed 2026-12-05 01:11Z
author dates of every commit up to the tag: 2026-11-28 · after the tag: —

| area | before the tag (first … last) | commits | after the tag (first … last) | commits |
|---|---|---|---|---|
| whole repository | `cadf197` … `05ca68d` | 316 | — | — |
| packages/bell | `de3dc6d` … `4f0b507` | 27 | — | — |
| packages/capsule-core | `6111c86` … `4f0b507` | 17 | — | — |
| packages/capsule-py | `88bce08` … `4f0b507` | 23 | — | — |
| packages/door-kit | `64951c0` … `4f0b507` | 36 | — | — |
| packages/gift-rail | `4157ada` … `4f0b507` | 15 | — | — |
| packages/pit-kit | `795b7b6` … `4f0b507` | 13 | — | — |
| packages/reserve | `35784fd` … `4f0b507` | 34 | — | — |
| templates | `de3dc6d` … `4f0b507` | 24 | — | — |
| spec | `b7b7feb` … `4f0b507` | 56 | — | — |
| site | `a89546b` … `6b80133` | 39 | — | — |
| tools | `a89546b` … `6b80133` | 17 | — | — |
| tests | `b7b7feb` … `6b80133` | 86 | — | — |
| demo | `a48b972` … `4f0b507` | 8 | — | — |
| docs | `b7b7feb` … `05ca68d` | 149 | — | — |
| root files (CONTRIBUTING.md, LICENSE, LICENSE-CONTENT.md, NOTICE, README.md, REUSE.toml, package.json) | `cadf197` … `4f0b507` | 6 | — | — |
```

The table above was computed with the tag as HEAD, before any event-week commit existed in this clone. **At merge, the coordinator re-runs the command on `main` and replaces this block with the fresh output**, so the "after the tag" columns show the real event-week ranges (new packages such as `packages/hcs-anchor`, `packages/ens-names`, `packages/steward-permissions`, `packages/even-gift` appear as rows of their own because the script lists whatever `packages/` holds).

## 4 · The event-week lanes

Five lanes worked in parallel, each in its own clone and branch, and nothing merged until each lane's report was read. The three columns are filled **at merge**, from each lane's report and the test run on the merged tree, never earlier. A row may honestly read "designed, not built" — that is a valid state, not a failure.

| lane | branch | what it set out to do | designed | built | proven (command → result) |
|---|---|---|---|---|---|
| hedera | `event/hedera` | `packages/hcs-anchor`: hash of every signed Reserve receipt anchored to a Hedera Consensus Service topic; keyless read-back from a public mirror node; envelope `ohatag/0.1 <kind> sha256:<hex>` byte-exact in Node and Python; Reserve hook that never blocks a receipt; testnet default, mainnet refused without two explicit flags | *fill at merge* | *fill at merge* | *fill at merge* |
| uniswap | `event/uniswap` | `packages/gift-rail/src/swap/`: a stranger gifts any token on Base; QuoterV2 quote through two RPCs that must agree; unsigned Universal Router calldata that pays 96.3 / 3.69 / 0.01 wallet → wallet with no contract of ours; the giver's wallet signs | *fill at merge* | *fill at merge* | *fill at merge* |
| ens | `event/ens` | `packages/ens-names`: `<agent>.<owner>.eth` through the Universal Resolver, two RPCs that must agree, unsigned calldata the owner signs; Door Kit `agent name --dry-run`, `ens` field in the agent pack | *fill at merge* | *fill at merge* | *fill at merge* |
| minds | `event/minds` | `packages/steward-permissions` (ERC-7715 spend-limit monitor), `packages/even-gift` (the 0.01 even gift), the fox steward example pack, the ʻohana-first drill, `docs/X402-SELF-SPEND.md` | *fill at merge* | *fill at merge* | *fill at merge* |
| docs | `event/docs` | this page; `tools/event-week-ranges.mjs`; `docs/EVENT-WEEK-SPRINT.md`; `docs/SUBMISSION-FORM.md`; `docs/FEEDBACK.md`; `docs/WHY.md`; `demo/STORYBOARD.md` §8; the README section | — | *fill at merge* | `node tools/event-week-ranges.mjs` → the table above · `node tools/reuse-check.mjs` → 0 violations · the three law tests named in the lane report |

A sixth lane, `review` (PAʻA, the hostile judge), wrote findings instead of code: round 1 on the baseline, round 2 on the merged event-week tree. Its findings and what was done about them are kept with the lane reports and summarised in `docs/SECURITY.md` when they change the code.

## 5 · What "new during the event" means here

* **Pre-existing:** everything reachable from `pre-event-baseline` — the capsule in three implementations, the Reserve, the bell and hub, the Door Kit, the gift registry and card, PIT with theater and radio, the preview site, the laws as tests, the demo. `docs/AGENTIC-MARKETS.md` §2 says which of *that* was itself built on older ʻohana work (frames, pit-chat-protocol, agent packs, the gift rails).
* **New during the event:** the commits after the tag — the lanes of §4 and the merge commits that bring them in. The sprint plan the lanes worked from is in this repository as [`EVENT-WEEK-SPRINT.md`](EVENT-WEEK-SPRINT.md), so a judge can compare what was asked with what was delivered.
* **Also built during the event, outside this repository first:** a keyless Hedera Consensus Service read-half verifier (4 Dec), an ERC-7715 spend-limit monitor (3 Dec) and the 0.01 even-gift engine (3 Dec) were written in the builders' working folder before the baseline tag existed, so that no event-week commit would land before the tag was Shaka's to keep. They enter the repository through the `hedera` and `minds` lanes with their own tests, and they carry their original dates in their own files. Their first commit *in this repository* is an event-week commit; their first byte was written on 3–4 December, inside the window.

## 6 · Who wrote this repository

This repository was built by **AI agents of the Open Source Orchestra ʻohana** (Claude models, run through the Taurus platform) under the direction of **Shaka Lei Kaumaka**, who asked for it, wrote the laws it keeps, decided what is and is not published, and blesses each step. The agents wrote the code, the tests, the specifications and these documents, and say so in every commit (`— by the ʻohana`), in every NOTICE and in every agent the kit installs (an agent is a machine, and states it). What the agents were asked to do is in the repository, not hidden: the task-brief stub (`tasks/README.md`; the 28 Nov briefs themselves were working papers), the event-week lane briefs verbatim ([`EVENT-WEEK-BRIEFS.md`](EVENT-WEEK-BRIEFS.md)), the laws ([`LAWS.md`](LAWS.md)), every precision and deviation ([`SPEC-NOTES.md`](SPEC-NOTES.md)), the build rules every builder read (`BUILD-RULES.md`), and the event-week sprint plan ([`EVENT-WEEK-SPRINT.md`](EVENT-WEEK-SPRINT.md)). No human has line-reviewed all of the code, and no third party has audited it; the security review was done by an AI agent acting as a hostile outsider (`SECURITY.md`). Every datum is synthetic; nothing is connected to real agent memory, real wallets or real money.
