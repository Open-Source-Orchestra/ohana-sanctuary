<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->
<!-- SPDX-FileCopyrightText: 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana -->
# Before anything is published — the honest blocker list

**28 Nov 2026 · written by sysadmin 🫡 after PAʻA's second, independent review (private KB) and MASTER LEFTY's licence audit.**
Nothing in this repository is deployed or published. This page says what must be true before Shaka is asked to bless a public repo, a frames v0.2 release, or a first design-partner door. Each item has an owner-lane and a test that must go red-then-green.

## A · Security (PAʻA round 2: 0 critical · 2 high · 21 medium · 31 low · 35 info; round 1 closure: 50 closed · 18 partial · 12 noted · 0 open)

| # | id | what | blocks | fix in one line |
|---|---|---|---|---|
| 1 | **FRAME2-1 / -3 / -4** (high) | frames **v0.2 branch only**: a `?frame-overlay=` link (or an overlay JSON on a fork's own origin) can change who a fork's 🌊 gift pays, and `?osogift=…::go` opens the card by itself | **the v0.2 release** (not today's live frames) | strip `gift.payTo/payToName/facilitator/wallets/registry/rail/safetyUrl` and money-link rails from EVERY overlay before the merge; make them non-inheritable whatever the origin; never auto-open the card from a URL |
| 2 | **DOOR2-1** (high) | a stranger's checkout that *tracks* `sanctuary/keys/` (or points `sanctuary.storage[].root` into a published folder) gets its keys adopted and its capsules written where it can read them; `doctor` says all clear | **publishing the kit / any fork-a-stranger's-door flow** | never adopt key files the kit did not create; refuse (exit 3) any tracked path under `sanctuary/` or `bell/`; storage roots must live inside `sanctuary.dir`; keep the managed `.gitignore` block last |
| 3 | **CAP2-1 = X2-1, RES2-2, X2-4, RES2-1** (medium) | one visitor note, a torn receipt tail, or a FIFO in the sandbox can stop `rest` for good (availability of an agent's continuity is a security property) | first real resident | scan the SAME bytes in the brain's note check and in `rest`; truncate a torn tail before appending to jsonl; owner-only `ohana sanctuary clear`; open sandbox files `O_NONBLOCK` and refuse non-regular files |
| 4 | **HUB2-1, HUB2-3, HUB2-2, RES2-4/5** (medium) | a payer can be charged and then refused (agent asleep / at cap); parallel asks overshoot the cost cap; one IPv6 /48 can lock a door | turning the ask rail on | refuse `/ask` BEFORE verify when the agent is asleep or capped; hold the whole grant per in-flight ask; fair caps over /64 · /56 · /48 (IPv4 /24); serialise inbox appends |
| 5 | **DOOR2-2 / -3, EXP2-1/2/4/8** (medium) | payee checks look at the first 200 `accepts[]` entries only; the export gate is a denylist | **before any public export** | check every entry and refuse duplicate keys; make `export-public` an allowlist, delete `--out` on any refusal, pin allow entries to a value hash |

Everything else (the other ~80 medium/low/info of round 2) is in the private report, each with a repro; none is a known open vulnerability in *deployed* code, because nothing of this kit is deployed. The frames **live** fix (the gift-sink XSS, SITE-2) shipped on 28 Nov in frames v0.1.12.

## B · Licences, names, history (MASTER LEFTY: 20 PASS · 18 findings; lane L applied F-1…F-19 except those below)

* `reuse lint` (official REUSE 6.3.0) is **compliant** (815/815) and the export gate is clean (830 files, 0 findings).
* **History is not publishable as it stands:** it carries agent-only commit identities, the private builder briefs, and (found by the export gate) a dashboard route key that an early script had as a default. ~~Publish a squashed first commit, never the history~~ → **event-week amendment (5 Dec 2026): the ETHGlobal Continuity track requires the event-week history.** Publish in two parts — everything up to `pre-event-baseline` as ONE squashed commit carrying that tag, then every commit after the tag kept verbatim (original messages and author dates; a judge must see what was built 3–10 Dec) — the same export scan on every kept commit (see `PUBLISHING.md` §2b).
* **Name clearance** for "ʻOhana Sanctuary" before any launch copy ("Sanctuary" is crowded in AI) — a lawyer/search, not a feeling.
* **Copyright-holder wording and the AI-authorship caveat** (LEFTY F-17): Shaka decides the line.
* **No dual-licensing, no CLA, no outside contributions yet** (`CONTRIBUTING.md`): DCO-style sign-off when contributions open.

## C · The Agentic Markets honesty problem

Every commit is dated 28 Nov 2026; the event opens 3 Dec. Under "say what is pre-existing vs new", this whole repo is *pre-existing* on day one. `AGENTIC-MARKETS.md §0` lists three honest ways (baseline tag + event-week work · ask the organisers · different track). The ʻohana-first plan (private KB) gives the event week real, checkable new work: the drill where our own door chats keep answering from a fallback runtime.

## D · Never claimed

No audit by a third party, no real browser/phone/Cloudflare-runtime run of the hub Worker, no real wallet, no real agent memory, no live x402 settlement by this kit, no "first", no "permanent / guaranteed / zero-knowledge".
