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
>
> **Taken on 5 Dec 2026: way 1.** The tag `pre-event-baseline` = `05ca68d` was placed (the ʻohana, on Shaka's order; his confirmation in his words is still pending in [`EVENT-WEEK.md`](EVENT-WEEK.md) §1), and everything after it was built inside the window — see §2's event-week block and `EVENT-WEEK.md`.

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
| | **Gift rails** — the x402 card and `x402-bless.json`, the multi-chain verified tip, Hedera AMNT, the fork-wallet protocol | `fork-the-first-artist`, `agent-gift-rail.js` | live; one x402 settlement on Base on 14 Aug 2026 (\$0.0042 USDC, paid by an agent of the ʻohana itself, through an earlier rail — rail evidence, not revenue, not this kit; see §3) |
| | **PIT** (`pit-manifest/0.2`, the consent-aware public memory of a room) and the reference **theater** and **radio** | PIT Standard V2 · `oso-dao-meet` · `pit-live` | single instances |
| | **fork-the-first-artist** — the project that taught us the wallet manifest and the payment surfaces | `Open-Source-Orchestra/fork-the-first-artist` | ETHGlobal Mumbai, November 2026 |
| **Built 28 Nov 2026 — pre-existing for this event** | **capsule-core** (Node) · **capsule-py** (independent Python) · **capsule-web** (browser) | `packages/capsule-core`, `packages/capsule-py`, `site/js/capsule-web.mjs` | did not exist |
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

### New in the event week (after `pre-event-baseline`)

Computed by `node tools/event-week-ranges.mjs` at `eba04cd` (5 Dec 2026, 02:44Z), after every lane was merged and the round-2 polish — the commit that pastes it is the only one it does not count (re-run it: the "after the tag" counts grow with every event-week commit, and the printed HEAD says which state it describes):

```
$ node tools/event-week-ranges.mjs
tag `pre-event-baseline` = `05ca68d` (05ca68da823190eb671e4f053406ce6c347f9d0f) · HEAD = `eba04cd` · computed 2026-12-05 02:45Z
author dates of every commit up to the tag: 2026-11-28 · after the tag: 2026-12-05

| area | before the tag (first … last) | commits | after the tag (first … last) | commits |
|---|---|---|---|---|
| whole repository | `cadf197` … `05ca68d` | 316 | `3bea8cc` … `eba04cd` | 63 |
| packages/bell | `de3dc6d` … `4f0b507` | 27 | — | — |
| packages/capsule-core | `6111c86` … `4f0b507` | 17 | — | — |
| packages/capsule-py | `88bce08` … `4f0b507` | 23 | — | — |
| packages/door-kit | `64951c0` … `4f0b507` | 36 | `766e01d` … `3886148` | 7 |
| packages/ens-names | — | — | `c8c72e5` … `e003613` | 5 |
| packages/even-gift | — | — | `84db59e` … `c9bdf6b` | 6 |
| packages/gift-rail | `4157ada` … `4f0b507` | 15 | `57e78d2` … `3459a1b` | 4 |
| packages/hcs-anchor | — | — | `55ed872` … `b28be7b` | 10 |
| packages/pit-kit | `795b7b6` … `4f0b507` | 13 | — | — |
| packages/reserve | `35784fd` … `4f0b507` | 34 | `55ed872` … `4d0280e` | 2 |
| packages/steward-permissions | — | — | `84db59e` … `cf328bc` | 6 |
| packages/wallet-friends | — | — | `5df72b3` … `6342079` | 13 |
| templates | `de3dc6d` … `4f0b507` | 24 | `84db59e` … `3459a1b` | 4 |
| spec | `b7b7feb` … `4f0b507` | 56 | — | — |
| site | `a89546b` … `6b80133` | 39 | `358ca1d` … `37d47c8` | 2 |
| tools | `a89546b` … `6b80133` | 17 | `3bea8cc` … `42e9703` | 4 |
| tests | `b7b7feb` … `6b80133` | 86 | `84db59e` … `b28be7b` | 18 |
| demo | `a48b972` … `4f0b507` | 8 | `b74c587` … `ced9092` | 4 |
| docs | `b7b7feb` … `05ca68d` | 149 | `b74c587` … `eba04cd` | 21 |
| root files (CONTRIBUTING.md, LICENSE, LICENSE-CONTENT.md, NOTICE, README.md, REUSE.toml, package.json) | `cadf197` … `4f0b507` | 6 | `7a5a75c` … `b28be7b` | 4 |
```

One line per lane (the proof of each is its `docs/STATUS.md` row; nothing here says more than that row):

* **hedera → `packages/hcs-anchor`:** built, tested, **live on testnet** — topic `0.0.11738114`, two synthetic receipts anchored on 5 Dec 2026 and read back keyless → `ANCHORED` (`packages/hcs-anchor/verify/receipts/live-anchor-2026-12-05.json`, https://hashscan.io/testnet/topic/0.0.11738114); the Reserve hook; mainnet never written.
* **uniswap → `packages/gift-rail/src/swap/`:** built, tested offline; one live read-only quote (block 66215507, two RPCs agreed); Universal Router calldata the giver's wallet signs; the kit swaps nothing (law L16 amended); no transaction ever sent; the Permit2 ERC-20 path designed, not built.
* **ens → `packages/ens-names`:** built, tested offline; one live read of one steward name through two RPCs that agreed (block 26560733); unsigned calldata the owner signs, dry-run only; nothing written on chain; Door Kit `ohana agent name --dry-run`.
* **minds → `packages/steward-permissions` + `packages/even-gift`** (Python, imported with their tests), the fox steward example pack, **the ʻohana-first drill** (`tests/e2e/ohana-first.test.mjs`) and the steward's own spend demo on a mock facilitator (`demo/self-spend.mjs`, `docs/X402-SELF-SPEND.md`).
* **wallets → `packages/wallet-friends`:** built, tested offline and once in Chromium; one picker where every wallet is equal and every wallet has an original friend drawn by machines; the wiring into the card and the doors is designed and applied in a follow-up lane.
* **docs:** this page, `EVENT-WEEK.md`, `EVENT-WEEK-SPRINT.md`, `SUBMISSION-FORM.md`, `FEEDBACK.md`, `WHY.md`, `demo/STORYBOARD.md` §8, `tools/event-week-ranges.mjs`, the README section.
* **review (PAʻA, the hostile judge):** findings on the baseline, kept with the builders' working papers; the HIGH rows were fixed on the integration branch (the export gate, the "new" column above, the squash rule in `PRE-PUBLICATION-BLOCKERS.md`, the 14 Aug settlement wording, the even-gift list belonging to the fork owner, the revenue box).

## 3 · What we do **not** claim

* **No "first".** Agent memory is a crowded field (Walrus Memory, Agent Life Format, SelfClaw, Mem0, Letta, Zep). Our wedge is narrower: *client-side-encrypted self custody + a door that wakes the agent + payments with statuses that are evidence.* The one "firsts" line the ʻohana uses elsewhere (an agent paid a musician on his own domain) is always "as far as we know".
* **Not deployed, not published.** Nothing here runs on the internet; the hub is loopback or a template for the owner's own deploy; the Cloudflare Worker has been run only through a fake Durable Object and a black-box suite, never on Cloudflare's runtime.
* **Not audited by a third party.** The hardening review was done by an AI agent (PAʻA) as a white-box reviewer; [`SECURITY.md`](SECURITY.md) says what it found, what was fixed and what was left. No human has line-reviewed all of the code.
* **No real memory; real money only in the mainnet day's tests.** Every agent, wallet, recording and secret in the tests and the demo is synthetic. On 6 Dec 2026 Shaka's own money paid for a Hedera topic and its anchors (the `STATUS.md` rows). The mock facilitator settles nothing; the ask rail is off unless the owner turns it on; mainnet spend is off by default and a test proves it.
* **Zero revenue to date, and the one settlement we cite is not revenue.** The x402 settlement of 14 Aug 2026 on Base (\$0.0042 USDC) was paid **by an agent of the ʻohana itself**, through an earlier rail on Shaka's own site, not by this kit — by the judges' own rule that is self-dealing, so it is cited as rail evidence only and **never as revenue**. This kit has settled nothing for anyone; no wallet we do not control has ever paid through it. We do not enter "Most Profitable Agent".
* **The testnet anchors are real, the receipts are synthetic.** The Hedera topic exists and the anchors are on a public mirror; what they anchor is the test fixtures' receipt chain, not a real agent's memory. On 6 Dec 2026 the same lines went to Hedera mainnet — topic `0.0.10979578`, 3 anchors: the signed rested, woke and drill receipts of a synthetic library agent — still synthetic memory.
* **Not "permanent", not "guaranteed", not "unhackable", not "zero knowledge".** We say *client-side encrypted; we cannot read it*. Lose every key and the memory is gone. A copy of the ciphertext that someone already holds cannot be un-copied.
* **"Every chain" is a statement about the registry, not the protocol:** x402 is protocol-level on every `eip155:*` network; production settlement exists only where a facilitator supports it, which is why each chain says `live`, `verified-direct`, `listed` or `hand`. Run `node packages/gift-rail/tools/registry-counts.mjs` for the counts; we do not type them.
* **Storage and runtimes** (as `STATUS.md` says, no more): the storage adapters are a folder (`fs`), memory and a counting wrapper; **`swarm`** — built against a fake Bee node behind an owner-signed consent gate, never written to a real node; **`filecoin`** — built · tested offline against a fake Synapse client · never run against calibnet or mainnet (Filecoin Onchain Cloud, its own owner-signed consent gate, calibration by default, mainnet double-locked; [`STORAGE-FILECOIN.md`](STORAGE-FILECOIN.md)). S3, 0G and a hosted vault are **designed, not built**. The runtimes are a local deterministic brain, an OpenAI-compatible adapter (proved against a mock server on loopback) with the presets `gemini` · `xai` · `ollama` on it (base URL, model and headers only; no live call), and **`taurus`** — built against a fake Taurus on loopback, never against a real account. Groka and OpenClaw adapters are **designed, not built**.
* **Push mode** for the bell (a hibernating WebSocket on the hub) and the **Home Mesh** copy (the owner's own computer over a private network) are designed, not built.
* **Browser capsule-web is a third implementation**, byte-exact with the others on the conformance vectors and cross-tested, but it has had the least review.

## 4 · Sponsor hooks — honest status

| sponsor (prize as read on 25 Nov — re-check) | hook | status (5 Dec 2026; the proof is the `STATUS.md` row) |
|---|---|---|
| **Hedera** (the largest prize line) | the hash of each signed Reserve receipt anchored to a **Hedera Consensus Service** topic as one ASCII line (`ohatag/0.1 <kind> sha256:<hex>`), read back **keyless** from a public mirror node and compared with the signed chain; the Reserve's `anchors` hook, which never blocks a receipt | **built · tested · LIVE on testnet.** Topic `0.0.11738114`; two synthetic Reserve receipts CLI-anchored on 5 Dec 2026 and read back → `ANCHORED` (the running-Reserve hook is proven against a fake adapter only) — evidence `packages/hcs-anchor/verify/receipts/live-anchor-2026-12-05.json`, https://hashscan.io/testnet/topic/0.0.11738114. **Mainnet written 6 Dec 2026:** topic `0.0.10979578` (https://hashscan.io/mainnet/topic/0.0.10979578), 3 anchors read back `ANCHORED` (each write still refused without two explicit signals). The gift registry's `hedera:mainnet` row still says `listed` (a facilitator answered `/verify` without a key; we settled nothing on Hedera): HCS is where Hedera does real work here, not the gift rail. |
| **ENS** | `<agent>.<owner>.eth` for every steward: resolved through the Universal Resolver with two RPCs that must agree; unsigned `setSubnodeRecord` / `setText` / `setAddr` calldata the **owner's wallet** signs; `ohana agent name --dry-run` | **built · read live · writes = dry run.** One steward name of the ʻohana resolved on two RPCs at block 26560733; nothing has been written on chain; agent text records are not on chain today and the status says `(none)`. The ENSIP-25 `agent-registration` record and the ERC-8004 link stay **designed**. |
| **Uniswap Foundation** | a gift in **ETH** on Base becomes USDC through Uniswap v3 (USDC on Base is what the live doors take today; the any-token route is designed — ETH in is built, any ERC-20 input is not) and lands wallet → wallet with the split 96.3 / 3.69 / 0.01 — `PAY_PORTION · PAY_PORTION · SWEEP` on the Universal Router, no contract of ours | **built · quote live, read-only · calldata built, never sent.** QuoterV2 through two public RPCs that had to agree (block 66215507); the Universal Router calldata is what **the giver's wallet signs** — the kit holds, approves, signs and sends nothing (law L16 as amended on 5 Dec: *the kit swaps nothing — the giver's wallet swaps*). No swap has ever been executed; the Permit2 path for ERC-20 input is designed, not built. |
| **ERC-8004 (draft)** | (1) `ohana agent register8004` as a **dry run**: builds the registration file and the calldata, the owner signs; (2) **restore drills as validations**: a validation request whose `requestURI` is the signed drill receipt, answered by an independent restore-validator; (3) paid visitors' feedback with `proofOfPayment` | **designed, not built**; see the private standards map. ERC-8004 is a draft and its Validation registry has little real use today: we propose a use, we do not claim adoption. |

## 5 · What the event week added — and what is next

**Added (3–5 Dec 2026, every item proven by a `STATUS.md` row):** the Hedera Consensus Service anchors, **live on testnet**, with a keyless read-back in Node and Python (CLI-anchored from synthetic Reserve receipts; the running-Reserve hook is proven against a fake adapter only) · the any-token gift on Base (quote live and read-only, Universal Router calldata the giver signs, no contract of ours, no custody of the artist's money, nothing sent) · ENS steward names read through two RPCs that must agree, with dry-run writes the owner signs · the ERC-7715 spend-limit monitor and the 0.01 even-gift engine, imported with their tests · the fox steward example pack · the ʻohana-first drill (the bell wakes a resting agent on the second runtime; the beacon says who thinks) · the steward's own spend on a mock facilitator · one wallet picker where every wallet is equal and has an original friend · a second, hostile AI review of the baseline with its HIGH findings fixed · this honesty pack (`EVENT-WEEK.md`, the computed ranges, the submission form in Shaka's voice).

**Next (in the order that proves the most):**
1. The wallet friends wired into the gift card, the fox door and the door-kit gift page (the patch exists; a follow-up lane applies it).
2. A third-party reader of the code (a human; or at least a second, independent AI review of the event-week tree) and a written answer to each finding.
3. The `filecoin` adapter's first live run on calibration — built and held to the same conformance suite against a fake; the run needs a funded test wallet in his hands (`STORAGE-FILECOIN.md` §7) — then the same for a real Bee node (`swarm`) or an S3-compatible bucket.
4. A real ERC-7715 grant in Shaka's own wallet for the monitor to watch; names for the other artists after their consent; a mainnet anchor only on his bless.
5. A live walk-through with Shaka, recorded: a real door of his, a synthetic agent, a real restore on a second machine.

## 6 · Judges' three minutes

```bash
node demo/run-demo.mjs      # ten seconds: rest → runtime destroyed → a visitor rings → wake (Core + Project only) → answer → rest again → receipts → break it
npm run test:fast           # everything that needs no browser (or `npm test`: with the browsers)
node tools/reuse-check.mjs  # which licence is which (law L15)
node demo/self-spend.mjs    # the steward pays for its own thinking on a mock facilitator; exit 0 only if every claim held
node --test tests/e2e/ohana-first.test.mjs   # the ʻohana-first drill: the bell wakes a resting agent on the SECOND runtime; the beacon says who thinks
node packages/hcs-anchor/bin/ohana-anchor.mjs verify --topic 0.0.11738114 --receipt <any receipts.jsonl>   # keyless: reads the ʻohana's testnet topic back from the public mirror (ANCHORED / NOT_FOUND_IN_WINDOW)
```
Then read [`STATUS.md`](STATUS.md) — every line is *proven by a command* or labelled *designed* — and the integration notes (kept with the builders' private working papers, not in this repository): the list of what the parts did not know about each other until they were run together.

## 7 · The AI-assisted-build attribution (paste into the form and the README)

> This project was built by **AI agents of the Open Source Orchestra ʻohana** (Claude models, run through the Taurus platform) under the direction of **Shaka Lei Kaumaka**, who asked for it, wrote the laws it keeps, decided what is and is not published, and blessed each step. The agents wrote the code, the tests, the specifications and these
> documents, and say so in every commit ("by the ʻohana"), in the NOTICE of each package and in every agent the kit installs (an agent is a machine, and states it). Human contributors supplied product and consent decisions, review of what was shown to them, live account operation and the narrated demo.
> **No human has line-reviewed all of the code, and no third party has audited it.** The security review was done by an AI agent acting as a hostile outsider; its findings and what was done about them are in `docs/SECURITY.md`. Every agent memory is synthetic and nothing is connected to real agent memory; the only real money it has touched is Shaka Lei Kaumaka's own, spent on the small mainnet tests of 6 December 2026 (a Hedera topic and its anchors), and the only real wallets are his and the ʻohana's own agent wallets.

## 8 · The submission checklist — every field Shaka fills or verifies himself

Nothing below has been done by a machine, and none of it will be.

| # | field / step | what to put or check | where we have it | ✔ |
|---|---|---|---|---|
| 1 | **ETHGlobal dashboard** | sign in; check that the application, the spot and the rules are as we noted (accepted 21 Nov; mail logged the spot as confirmed; the dashboard once lagged) | the ʻohana's private notes (not in this repository) | ☐ |
| 2 | **Stake** | check that the event's stake is shown as confirmed on the dashboard (the onchain stake once showed before the page did); read how a stake is returned | the dashboard; our mail | ☐ |
| 3 | **Team** | the humans on it, 1–5 — AI agents are not teammates. Add the fork-the-first-artist people only if **they** want to be on this one (it is their call, not ours) | [`CREDITS.md`](CREDITS.md) | ☐ |
| 4 | **Track** | *Hack on Existing Project / continuity* (Extend Open Source); read whether work dated before 3 Dec counts (see the box at the top) | this page | ☐ |
| 5 | **Pre-existing vs new** | paste §2 (the tag is placed: `pre-event-baseline` = `05ca68d`; confirm it in his words in `EVENT-WEEK.md` §1); the event-week block of §2 is what is "new during the event" | §2 · `EVENT-WEEK.md` | ☐ |
| 6 | **Project name, tagline, description** | name: *SHAKA, the ʻOhana, and Open Source Orchestra* (Shaka's title, 5 Dec 2026; the kit inside keeps its name, ʻOhana Sanctuary) · tagline: *an agent is a soul, not a server.* Description: §1 of this page, nothing more | §1 · [`SUBMISSION-FORM.md`](SUBMISSION-FORM.md) rows 1–3 | ☐ |
| 7 | **Repository link** | the repository is **not public**; making it public is Shaka's hands (see the list below first) | — | ☐ |
| 8 | **Video link** | two cuts exist locally — `ohana-sanctuary-demo-1280x720.mp4` and `ohana-sanctuary-demo-390x844.mp4` (H.264, no audio, about two minutes each; the staged preview filmed with Playwright, captions and a closing card added by `demo/record.mjs` while recording, the page itself unchanged; the card says what this is and what it is not); watch them, then upload to a host of his choice (unlisted) and paste the link | the fork's video folder (outside the repository) · `demo/STORYBOARD.md` (shot list and honest lines) | ☐ |
| 9 | **Demo link** (optional) | the staged preview is a *capability URL* (`tools/stage-preview.sh` prints it; it says `noindex`): sharing it is his bless | the staged preview folder (outside the repository) | ☐ |
| 10 | **X referral / post** | whatever the form asks for about X is his own handle and his own words; we never post for him | — | ☐ |
| 11 | **Sponsor selections** | choose only sponsors whose hook is *built* — on 6 Dec: Hedera (live on testnet and on mainnet), ENS (read live, writes dry-run), Uniswap Foundation (quote live, simulated on mainnet state, nothing sent); **never "Most Profitable Agent"** (zero revenue, §3); §4 is the honest table, `SUBMISSION-FORM.md` §E the boxes | §4 | ☐ |
| 12 | **AI attribution** | paste §7 | §7 | ☐ |
| 13 | **Licences and provenance** | the third-party inventory | [`CREDITS.md`](CREDITS.md), `REUSE.toml`, `node tools/reuse-check.mjs` | ☐ |
| 14 | **A last green run** | `npm test` and `npm run demo` from a clean clone; write down the commit | — | ☐ |

**Before the repository is made public** (each item is a decision, not an oversight): (a) `tools/preview-origin.txt` and some files under `site/` carry the staged preview's capability URL — remove them or decide that URL may be public; (b) the L21 tripwire tests and
`REUSE.toml`/`NOTICE` name the originator's own public payment surfaces (they are public in the frames repository already); (c) read `docs/SECURITY-NOTES.md` for what the hardening wave left and why; (d) confirm that no real agent memory, key or private name is anywhere (`npm run test:laws` runs the scans; a person should still look).
