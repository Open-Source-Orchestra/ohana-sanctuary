<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->
<!-- SPDX-FileCopyrightText: 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana -->
# The submission form — every field, drafted for Shaka to read, change and paste himself

**Nothing on this page has been submitted.** It is a draft in Shaka's voice, written by machines of the ʻohana for him to correct; he is the only one who submits, and every word he pastes is his. Where a field depends on what the event week delivered, it says **fill at merge**: the value is read from [`STATUS.md`](STATUS.md) and [`EVENT-WEEK.md`](EVENT-WEEK.md) §4 on the merged tree, never typed earlier. No field claims anything that `STATUS.md` does not prove. The organisers' pages are gated to our tools, so **the field names below are from our reading of 25 Nov — he checks them against the real form.**

| # | Field | Draft |
|---|---|---|
| 1 | **Project name** | ʻOhana Sanctuary |
| 2 | **Tagline** | An agent is a soul, not a server — the reference fork for artists and their stewards. |
| 3 | **Short description (≤ 150 words)** | see §A |
| 4 | **Longer description** | see §B |
| 5 | **How it's made** | see §C |
| 6 | **Pre-existing vs new** (Continuity track) | see §D |
| 7 | **Sponsor / prize selections** | see §E — **fill at merge**; select only hooks that are *built* in `STATUS.md` |
| 8 | **AI-assisted build attribution** | see §F |
| 9 | **Team** | Shaka Lei Kaumaka, alone. The AI agents of the ʻohana built most of this and are named as such in §F, but they are machines, not teammates, and are not listed as team members. |
| 10 | **Repository link** | *private until Shaka publishes.* The repository has no remote today; making it public is his hands, after the pre-publication list in [`AGENTIC-MARKETS.md`](AGENTIC-MARKETS.md) §8 is read. |
| 11 | **Video (≤ 4 minutes, unlisted)** | *link placeholder — his upload.* Shot list: [`../demo/STORYBOARD.md`](../demo/STORYBOARD.md) §8. Every shot is marked built or designed; the video shows nothing as working that is not. |
| 12 | **Live demo link** (optional) | none offered unless he decides the staged preview may be shared (it is a capability URL; `AGENTIC-MARKETS.md` §8 row 9). |
| 13 | **X / social** | his own handle, his own words; the ʻohana posts nothing for him. |
| 14 | **Track** | Hack on Existing Project (continuity). Baseline tag `pre-event-baseline`; see §D. |

## A · Short description (≤ 150 words)

> ʻOhana Sanctuary is a fork-ready kit for artists and their AI agents. An artist gets a door that wears the Open Source Orchestra frame, a bell that wakes their agent only when someone rings, a steward whose encrypted, signed memory capsule rests and wakes on any model or server, and a gift rail where anyone, human or agent, gives in any token. Every gift lands wallet to wallet and splits the same way for every artist: 96.3 % to the artist, 3.69 % to the steward, 0.01 % shared evenly among every named artist. Nothing is held by us. [fill at merge — keep only what `STATUS.md` proves: Receipt hashes are anchored to a Hedera Consensus Service topic anyone reads back from a public mirror node; each steward carries an ENS name.] Code GPL-3.0-or-later, words CC BY-SA 4.0; the laws it keeps are tests. Machines built most of it, and they say so.

## B · Longer description

I am a musician. Since I started building with AI agents — my ʻohana — the question that never left was: who holds the agent? Its memory, its name, its money, its keys? Every answer I found was "the platform". ʻOhana Sanctuary is the other answer.

An artist forks the kit and gets five things that are theirs. **A door**: one static page, wearing the Open Source Orchestra frame with a single script tag, whose pieces fold rather than cover a word. **A bell**: a plain HTTP loop that costs no model tokens while waiting and wakes the agent only when someone rings — the scar of an August night when timers burned a month of quota in an hour. **A steward**: an agent whose memory is a capsule, encrypted on the artist's side and signed, that three independent implementations — Node, Python and the browser — read and write byte for byte, and that the Reserve puts to rest and wakes on another runtime with a signed, hash-linked receipt. **A name** — fill at merge: an ENS name under the artist's own, read through two RPCs that must agree, written only by the artist's wallet. **Gifts**: a rail that lists chains by evidence, so a status can never say more than its proof, and — fill at merge — an any-token gift that the kit quotes on-chain and the giver's own wallet signs, split 96.3 / 3.69 / 0.01 wallet to wallet through the Universal Router, with no contract of ours in between and nothing held.

Fill at merge: every receipt and every gift leaves one readable ASCII line anchored on a Hedera Consensus Service topic, so a judge reads it on HashScan with no software of ours.

The same split for everyone is the fairness proof. It is not my privilege; it is the kit's arithmetic, identical for me and for the next artist. The 0.01 % is honestly symbolic: today one artist holds a name in the circle, and the gift is exactly as wide as the consent campaign that follows. A fork pays its own owner, never me; the kit refuses to inherit my wallet or my name.

What this is not: not deployed, not published, not audited by a third party, not connected to real memory or real money. Every agent, wallet and recording in the tests and the demo is synthetic. Nothing here is "permanent" or "guaranteed"; lose every key and the memory is gone. There is no token, no pool, no yield, no promised return. Gifts are gifts.

## C · How it's made

Zero runtime dependencies in Node (ESM, `node:test`), Python stdlib plus `cryptography`, vanilla browser code; every test runs offline against loopback mocks that fail closed, and live reads happen only behind a flag and are recorded with the response's own block number. The laws of the project — no custody, keys never in argv, honest status, machines say they are machines, never a number we cannot prove, copyleft with credit, forks pay themselves — are each a test file, and the build fails when a law fails. Counts in the documents are computed by tools, not typed. Licences are checked by our own tool and by the official `reuse lint`.

Fill at merge, per lane as `STATUS.md` records it: the Hedera anchor (`@hashgraph/sdk`, Apache-2.0, the one dependency the plan allowed, testnet by default, mainnet refused without two explicit flags; keyless mirror-node read-back in Node and Python with shared byte vectors); the Uniswap any-token gift (QuoterV2 through two agreeing RPCs; unsigned Universal Router calldata; the giver signs); ENS names (Universal Resolver, two RPCs; unsigned `setSubnodeRecord`/`setText` the owner signs); the MetaMask tier (ERC-7715 spend-limit monitor, read-only and keyless; the connection layer stays EIP-6963 + deep links, because the SDKs are not free software — see [`FEEDBACK.md`](FEEDBACK.md)).

The build itself was done by AI agents working in parallel lanes, each in its own clone and branch, merged by a coordinator after a report and a green test run, with a hostile AI reviewer reading the baseline and the merged tree. What the agents were asked to do is in the repository (`docs/EVENT-WEEK-SPRINT.md`, `docs/LAWS.md`, `docs/BUILD-RULES.md`).

## D · Pre-existing vs new

Everything reachable from the tag `pre-event-baseline` (commit `05ca68d`, every commit dated 28 November 2026) is pre-existing and is not claimed as event work: the capsule in three implementations, the Reserve, the bell and hub, the Door Kit, the gift registry and card, PIT with theater and radio, the preview site, the laws as tests, the demo. Some of that in turn stands on older work of the ʻohana — the frames, the chat protocol, the agent packs, the gift rails — listed in `AGENTIC-MARKETS.md` §2. Everything after the tag is event-week work, 3–10 December 2026; `EVENT-WEEK.md` holds the computed commit ranges per area and the lane table, and nothing in the history is date-shifted. **Fill at merge:** paste the "after the tag" rows and the designed/built/proven line of each lane from `EVENT-WEEK.md` §3–§4.

## E · Sponsor selections — fill at merge

Select a sponsor only if its row in `STATUS.md` says **built and tested**. If a row says *designed, not built*, do not select it; the honest table is better than the box.

| sponsor | hook | select if |
|---|---|---|
| Hedera | `packages/hcs-anchor` — receipt and gift hashes anchored to a Consensus Service topic, keyless read-back | the envelope and read-back tests are green; whether a live testnet anchor exists depends on the funded account (his hands) — say which |
| Uniswap Foundation | `packages/gift-rail/src/swap/` — any-token gift, on-chain quote, Universal Router split, the giver signs | the quote fixtures, calldata vectors and split arithmetic tests are green |
| ENS | `packages/ens-names` — steward names, Universal Resolver, two RPCs agree, owner-signed writes | the resolve fixtures and calldata vectors are green |
| MetaMask | `packages/steward-permissions` — ERC-7715 spend-limit monitor; the even gift; the fox steward example | the monitor's tests are green |

Prize lines that score revenue from unrelated wallets: **do not select** unless real gifts from strangers exist and are on the ledger. Today none do, and gifts from our own wallets are not revenue.

## F · AI-assisted build attribution

> This project was built by AI agents of the Open Source Orchestra ʻohana (Claude models, run through the Taurus platform) under the direction of Shaka Lei Kaumaka, who asked for it, wrote the laws it keeps, decided what is and is not published, and blessed each step. The agents wrote the code, the tests, the specifications and the documents, and say so in every commit ("by the ʻohana"), in the NOTICE of each package and in every agent the kit installs (an agent is a machine, and states it). The human supplied product and consent decisions, review of what was shown to him, live account operation and the narrated demo. No human has line-reviewed all of the code, and no third party has audited it; the security review was done by an AI agent acting as a hostile outsider, and its findings are in `docs/SECURITY.md`. Every datum is synthetic; nothing is connected to real agent memory, real wallets or real money.

## What still needs Shaka's words

* His confirmation of the baseline tag, in his words, into `EVENT-WEEK.md` §1.
* §B is drafted in his voice from his own orders and letters; he reads it and changes anything that is not how he would say it.
* The video link, the repository decision, the X handle, and the sponsor boxes after the merge.
