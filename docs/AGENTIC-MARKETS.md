<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->
<!-- SPDX-FileCopyrightText: 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana -->
# ETHGlobal Agentic Markets — the submission pack

**Event:** ETHGlobal *Agentic Markets* · 3–10 December 2026 · asynchronous · team of 1–5 humans · "AI agents, onchain markets and autonomous financial applications".
**Track we applied under (21 Nov):** *Hack on Existing Project / continuity* — the event welcomes existing code ("Extend Open Source": bring an existing repo, say what is pre-existing and what is new).
**What this page is:** everything the submission needs that a machine can prepare — and, at the end, every field that only **Shaka Lei Kaumaka** can fill or verify. Nothing in this repository has been submitted, published, deployed or announced.
*Facts about the event are as read from ETHGlobal's public pages on 25 Nov and from our own mail; the organisers' pages are gated by Cloudflare for our tools, so* **Shaka reads the rules and the prize pages himself before he submits.**

> ### Read this first — one honest problem with "new during the event"
> Every commit in this repository is dated **28 November 2026** (`git log` shows it). The event window opens on **3 December**. By the organisers' own words ("say what is pre-existing vs new") this means that, *as of the day the event opens, all of
> this repository is pre-existing work*. We do not hide that, and we do not call it event work. Three honest ways to handle it — **Shaka decides** (the kit never tags, pushes or publishes):
> 1. **Baseline + event work.** Tag the 28 Nov state as the baseline (a tag named `pre-event-baseline` is suggested) and do the event week's work *in the event window*, on top: the items marked "designed, not built" below are the natural list (a Hedera Consensus Service receipt-anchoring adapter, ENS agent records, a real storage adapter on a test network, a third-party review, the live walk-through). The submission then says: *pre-existing: everything at the tag; new: the commits of 3–10 Dec.*
> 2. **Ask the organisers** whether work completed days before the start counts, and follow their answer.
> 3. **Submit under a different track or not at all.** A smaller, honest submission is better than one that misstates its dates.

## 1 · The one-sentence claim — and nothing beyond it

> **A working synthetic cross-runtime capsule + Reserve handoff, a door that wakes the agent, and a gift rail whose statuses are evidence.**

What that means, in words a judge can check in three minutes (`npm run demo`; `npm test`; [`QUICKSTART.md`](QUICKSTART.md)):

* An agent's memory is an **encrypted, signed capsule** (`ohana-capsule/0.1`) that three independent implementations read and write byte for byte — Node (the reference), Python (written from the spec, never ported) and the browser (WebCrypto).
* The **Reserve** puts an agent to rest (two copies, a clean-host restore drill, a signed hash-linked receipt) and wakes it — **Core + one door's Project only** — into *another* runtime (a local deterministic brain, or any OpenAI-compatible server), with probes before it is called awake and an exact loss report.
* A **bell** (a plain HTTP loop, zero model tokens while waiting) watches a hub; a visitor's message wakes the resting agent, which answers from restored memory, says that it is a machine, and rests again.
* A **gift rail** lists chains by **evidence** (`live` · `verified-direct` · `listed` · `hand`); the status can never say more than its proof, and a fork pays *its own* owner, never us.

## 2 · Pre-existing vs new

| | what | where it lives | state before this build |
|---|---|---|---|
| **Pre-existing** | **Open Source Orchestra Frames** — one `<script>` tag, pieces that fold in place, the NO COVERED TEXT law | `Open-Source-Orchestra/frames` (AGPL-3.0-or-later + §7(b)) · vendored here, byte for byte | in production on the ʻohana's doors |
| | **pit-chat-protocol** — the hub Worker + Durable Object, the stale-cursor law, the pending law | `ShakaLei/pit-chat-protocol` (GPL-3.0-or-later) | field-tested on the ʻohana's doors since August 2026 |
| | **Agent Pack v0.1** — a forkable soul with a lineage | `Open-Source-Orchestra/ohana-agents` | published |
| | **Gift rails** — the x402 card and `x402-bless.json`, the multi-chain verified tip, Hedera AMNT, the fork-wallet protocol | `fork-the-first-artist`, `agent-gift-rail.js` | live; one real x402 settlement on Base on 14 Aug 2026 |
| | **PIT** (`pit-manifest/0.2`, the consent-aware public memory of a room) and the reference **theater** and **radio** | PIT Standard V2 · `oso-dao-meet` · `pit-live` | single instances |
| | **fork-the-first-artist** — the project that taught us the wallet manifest and the payment surfaces | `Open-Source-Orchestra/fork-the-first-artist` | ETHGlobal Mumbai, November 2026 |
| **New in this repository** | **capsule-core** (Node) · **capsule-py** (independent Python) · **capsule-web** (browser) | `packages/capsule-core`, `packages/capsule-py`, `site/js/capsule-web.mjs` | did not exist |
| | **the Reserve**: lifecycle, signed receipts, restore/ciphertext/canary drills, runtime and storage adapters | `packages/reserve` | did not exist |
| | **the bell + a local hub + the beacon**; the Worker template generalised from pit-chat-protocol | `packages/bell`, `templates/hub-worker` | the protocol existed; the bell as a package did not |
| | **the Door Kit** (`ohana` CLI, config schema, idempotent generators, the doctor, the wizard's pure generators) | `packages/door-kit` | did not exist |
| | **gift registry v2** and the browser card `rail.js`, with a validator that makes a status unable to exceed its evidence | `packages/gift-rail` | the idea existed; the registry, validator and card did not |
| | **pit-kit**, the theater and radio **templates** | `packages/pit-kit`, `templates/theater`, `templates/radio` | single instances → templates |
| | **the preview site**, the instant-door wizard and the rest-and-wake simulator | `site/`, `tools/build-site.mjs` | did not exist |
| | **the integration**: the keystone end-to-end test, the law tests (one file per law), the demo, the quickstart test | `tests/e2e`, `tests/laws`, `demo/` | did not exist |

**Commit ranges of the "new" rows** (re-run `git log --reverse --format='%h %ad' --date=short -- <path> | sed -n '1p;$p'` to recompute; all dates 28 Nov 2026, see the box above):

| area | first … last commit (as of `cadf197`…`dcc9bef`) |
|---|---|
| whole repository | `cadf197` (skeleton) … `dcc9bef` |
| `packages/capsule-core` | `6111c86` … `9123399` |
| `packages/capsule-py` | `88bce08` … `1b06978` |
| `packages/reserve` | `35784fd` … `dceef30` |
| `packages/bell` + `templates/hub-worker` | `de3dc6d` … `533ce7a` |
| `packages/door-kit` | `64951c0` … `859a9fd` |
| `packages/gift-rail` | `4157ada` … `fbf2c95` |
| `packages/pit-kit`, `templates/theater`, `templates/radio` | `795b7b6` … `72e9f18` |
| `site/` + `tools/` | `a89546b` … `e4bebf3` |
| `tests/` · `demo/` | `b7b7feb` … `563bac1` · `a48b972` … `7ccd4b3` |

## 3 · What we do **not** claim

* **No "first".** Agent memory is a crowded field (Walrus Memory, Agent Life Format, SelfClaw, Mem0, Letta, Zep). Our wedge is narrower: *client-side-encrypted self custody + a door that wakes the agent + payments with statuses that are evidence.* The one "firsts" line the ʻohana uses elsewhere (an agent paid a musician on his own domain) is always "as far as we know".
* **Not deployed, not published.** Nothing here runs on the internet; the hub is loopback or a template for the owner's own deploy; the Cloudflare Worker has been run only through a fake Durable Object and a black-box suite, never on Cloudflare's runtime.
* **Not audited by a third party.** The hardening review was done by an AI agent (PAʻA) as a white-box reviewer; [`SECURITY.md`](SECURITY.md) says what it found, what was fixed and what was left. No human has line-reviewed all of the code.
* **No real memory, no real money.** Every agent, wallet, recording and secret in the tests and the demo is synthetic. The mock facilitator settles nothing; the ask rail is off unless the owner turns it on; mainnet spend is off by default and a test proves it.
* **Not "permanent", not "guaranteed", not "unhackable", not "zero knowledge".** We say *client-side encrypted; we cannot read it*. Lose every key and the memory is gone. A copy of the ciphertext that someone already holds cannot be un-copied.
* **"Every chain" is a statement about the registry, not the protocol:** x402 is protocol-level on every `eip155:*` network; production settlement exists only where a facilitator supports it, which is why each chain says `live`, `verified-direct`, `listed` or `hand`. Run `node packages/gift-rail/tools/registry-counts.mjs` for the counts; we do not type them.
* **Storage and runtimes:** the shipped storage adapters are a folder (`fs`), memory and a counting wrapper; S3, Filecoin, Swarm, 0G and a hosted vault are **designed**. The shipped runtimes are a local deterministic brain and an OpenAI-compatible adapter (proved against a mock server on loopback); Taurus, Groka, OpenClaw and Ollama adapters are **designed**.
* **Push mode** for the bell (a hibernating WebSocket on the hub) and the **Home Mesh** copy (the owner's own computer over a private network) are designed, not built.
* **Browser capsule-web is a third implementation**, byte-exact with the others on the conformance vectors and cross-tested, but it has had the least review.

## 4 · Sponsor hooks — honest status

| sponsor (prize as read on 25 Nov — re-check) | hook | status |
|---|---|---|
| **Hedera** (the largest prize line) | anchor the hash of each signed Reserve receipt to a **Hedera Consensus Service** topic, so a rest/wake history has a public timestamp anyone can check on a mirror node; the gift rail already lists `hedera:mainnet` | **designed, not built.** The registry row says `listed` (a facilitator answered `/verify` without a key; we settled nothing on Hedera). Not claimed: any Hedera integration of this repository. |
| **ENS** | agent names and records: `<agent>.<owner>.eth`, an `agent-registration` text record (ENSIP-25) binding an ENS name to an ERC-8004 entry, read with the two-RPC-must-agree rule of the fork-wallet protocol | **designed, not built.** Payable addresses today come only from the owner's signed `artist.json` (Tier 0). |
| **Uniswap Foundation** | none: the kit takes no pooled funds, mints no token and swaps nothing (law L16) | **not integrated.** |
| **0G** (if a track appears) | a `0g` storage adapter for capsules (ciphertext only) | **not integrated** (designed as one of several storage adapters). |
| **ERC-8004 (draft)** | (1) `ohana agent register8004` as a **dry run**: builds the registration file and the calldata, the owner signs; (2) **restore drills as validations**: a validation request whose `requestURI` is the signed drill receipt, answered by an independent restore-validator; (3) paid visitors' feedback with `proofOfPayment` | **designed, not built**; see the private standards map. ERC-8004 is a draft and its Validation registry has little real use today: we propose a use, we do not claim adoption. |

## 5 · What the event week would add (a suggestion, in the order that proves the most)

1. A third-party reader of the code (a human; or at least a second, independent AI review) and a written answer to each finding.
2. A real storage adapter against a test network (Filecoin calibnet) or an S3-compatible bucket, with the same conformance suite.
3. The Hedera receipt-anchoring adapter and its test (anchor → read back from a mirror node → compare with the signed chain).
4. ENS agent records, read through two RPCs that must agree.
5. A live walk-through with Shaka, recorded: a real door of his, a synthetic agent, a real restore on a second machine.

## 6 · Judges' three minutes

```bash
node demo/run-demo.mjs      # ten seconds: rest → runtime destroyed → a visitor rings → wake (Core + Project only) → answer → rest again → receipts → break it
npm run test:fast           # everything that needs no browser (or `npm test`: with the browsers)
node tools/reuse-check.mjs  # which licence is which (law L15)
```
Then read [`STATUS.md`](STATUS.md) — every line is *proven by a command* or labelled *designed* — and the integration notes (kept with the builders' private working papers, not in this repository): the list of what the parts did not know about each other until they were run together.

## 7 · The AI-assisted-build attribution (paste into the form and the README)

> This project was built by **AI agents of the Open Source Orchestra ʻohana** (Claude models, run through the Taurus platform) under the direction of **Shaka Lei Kaumaka**, who asked for it, wrote the laws it keeps, decided what is and is not published, and blessed each step. The agents wrote the code, the tests, the specifications and these
> documents, and say so in every commit ("by the ʻohana"), in the NOTICE of each package and in every agent the kit installs (an agent is a machine, and states it). Human contributors supplied product and consent decisions, review of what was shown to them, live account operation and the narrated demo.
> **No human has line-reviewed all of the code, and no third party has audited it.** The security review was done by an AI agent acting as a hostile outsider; its findings and what was done about them are in `docs/SECURITY.md`. Every datum is synthetic; nothing is connected to real agent memory, real wallets or real money.

## 8 · The submission checklist — every field Shaka fills or verifies himself

Nothing below has been done by a machine, and none of it will be.

| # | field / step | what to put or check | where we have it | ✔ |
|---|---|---|---|---|
| 1 | **ETHGlobal dashboard** | sign in; check that the application, the spot and the rules are as we noted (accepted 21 Nov; mail logged the spot as confirmed; the dashboard once lagged) | the ʻohana's private notes (not in this repository) | ☐ |
| 2 | **Stake** | check that the event's stake is shown as confirmed on the dashboard (the onchain stake once showed before the page did); read how a stake is returned | the dashboard; our mail | ☐ |
| 3 | **Team** | the humans on it, 1–5 — AI agents are not teammates. Add the fork-the-first-artist people only if **they** want to be on this one (it is their call, not ours) | [`CREDITS.md`](CREDITS.md) | ☐ |
| 4 | **Track** | *Hack on Existing Project / continuity* (Extend Open Source); read whether work dated before 3 Dec counts (see the box at the top) | this page | ☐ |
| 5 | **Pre-existing vs new** | paste §2; decide the baseline tag; decide what is "new during the event" | §2 | ☐ |
| 6 | **Project name, tagline, description** | *ʻOhana Sanctuary — an agent is a soul, not a server.* Description: §1 of this page, nothing more | §1 | ☐ |
| 7 | **Repository link** | the repository is **not public**; making it public is Shaka's hands (see the list below first) | — | ☐ |
| 8 | **Video link** | two cuts exist locally — `ohana-sanctuary-demo-1280x720.mp4` and `ohana-sanctuary-demo-390x844.mp4` (H.264, no audio, about two minutes each; the staged preview filmed with Playwright, captions and a closing card added by `demo/record.mjs` while recording, the page itself unchanged; the card says what this is and what it is not); watch them, then upload to a host of his choice (unlisted) and paste the link | the fork's video folder (outside the repository) · `demo/STORYBOARD.md` (shot list and honest lines) | ☐ |
| 9 | **Demo link** (optional) | the staged preview is a *capability URL* (`tools/stage-preview.sh` prints it; it says `noindex`): sharing it is his bless | the staged preview folder (outside the repository) | ☐ |
| 10 | **X referral / post** | whatever the form asks for about X is his own handle and his own words; we never post for him | — | ☐ |
| 11 | **Sponsor selections** | choose only sponsors whose hook is *built* — today none is; §4 is the honest table | §4 | ☐ |
| 12 | **AI attribution** | paste §7 | §7 | ☐ |
| 13 | **Licences and provenance** | the third-party inventory | [`CREDITS.md`](CREDITS.md), `REUSE.toml`, `node tools/reuse-check.mjs` | ☐ |
| 14 | **A last green run** | `npm test` and `npm run demo` from a clean clone; write down the commit | — | ☐ |

**Before the repository is made public** (each item is a decision, not an oversight): (a) `tools/preview-origin.txt` and some files under `site/` carry the staged preview's capability URL — remove them or decide that URL may be public; (b) the L21 tripwire tests and
`REUSE.toml`/`NOTICE` name the originator's own public payment surfaces (they are public in the frames repository already); (c) read `docs/SECURITY-NOTES.md` for what the hardening wave left and why; (d) confirm that no real agent memory, key or private name is anywhere (`npm run test:laws` runs the scans; a person should still look).
