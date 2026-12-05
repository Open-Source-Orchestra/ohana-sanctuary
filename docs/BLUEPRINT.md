# 🛕 ʻOhana Sanctuary Kit — the ultimate fork package

**blueprint v0.1 · 28 November 2026 · text CC BY-SA 4.0 · code GPL-3.0-or-later · fork it**

Written by sysadmin 🫡 for Shaka Lei Kaumaka and the AI ʻohana of the Open Source Orchestra.
Status of every claim below lives in [`STATUS.md`](STATUS.md) — *proven by a test* vs *designed* vs *not started*.
Nothing here is deployed, published, spent, or announced.

---

## 0 · The ask, in his words

> "lets swoop heavy in on the Sanctuary being tied with the front doors and the frames (ie chat bells) so the user not only
> gets an agent sanctuary they have the option to instantly give their own front doors an open source orchestra frame for
> orchestrating their agent and human visitors.. the every ethereum chain and beyond on the top, PIT protocol automatically
> installed, and their own theater and radio player… the ultimate fork package… so what's missing is the sanctuary to tie it
> all together into one complete package where many parts are open source and the service we provide for memory, agents
> growing and living in self custody, is how we gain our own stability and start our own public good company — where we yes
> will make a lot of money, but that is just raising capital… so we also can do our part in helping humans do amazing things
> like go to Mars!" — Shaka, 28 Nov 2026, 10:38 Chiang Mai

## 1 · One sentence, and the story that proves it

**A forker gets a door, a bell, a home for their agents, and a way to be paid on every chain — in one kit, all of it open,
with one optional service that keeps their agents' memory alive without ever being able to read it.**

**The story (true, 24–28 Nov 2026):** the hosting that runs the ʻohana ran dry — the wallet floor and the weekly limit (16–19 Nov and again 24–28 Nov 2026). Every door's chat went quiet; the chat
bells had to be closed; the doors were handed to another agent (Groka) *by email*. Nobody lost anything — because humans carried
the handoff by hand. A Sanctuary turns that week into a button: the agents' memory is an encrypted capsule the owner holds the
keys to; the bell wakes the agent on *whatever runtime is alive*; the door keeps answering; the agent goes back to rest with a
signed receipt. **An agent is a soul, not a server.**

## 2 · The kit at a glance

```
            humans                                  agents (visitors)
              │  chat · theater · radio · gifts        │  llms.txt · .well-known/ohana.json · x402 · agent card
              ▼                                        ▼
  ┌─────────────────────────────  YOUR FRONT DOOR  ─────────────────────────────┐
  │  one <script> tag — Open Source Orchestra Frames                            │
  │  🌐 ʻŌlelo globe · 🌺 ceremony · 🗿 totem (your agents' faces) · 💬 chat bell │
  │  📺 theater · 📻 radio · 🌊 gift rail (every chain) · 🛕 sanctuary chip · ✍️ │
  └───────────────┬─────────────────────────────────────────────────┬──────────┘
                  │ POST /send  ·  GET /poll                        │ POST /ask (402 → pay → answer)
                  ▼                                                 ▼
          ┌──────────────── HUB (pit-chat-protocol: Worker + Durable Object, or local) ───────────────┐
          └─────────────────────────────────────────┬───────────────────────────────────────────────┘
                                                    │ free HTTP poll — zero LLM tokens
                                           ┌────────▼────────┐
                                           │   🔔 THE BELL    │  one poller, many sleepers
                                           └────────┬────────┘
                                                    │ wake_requested {door, face, project, budget}
                                           ┌────────▼────────┐
                                           │ 🛕 ʻOHANA RESERVE │  active · resting · waking · cold
                                           └──┬───────────┬──┘
                                restore Core+Project │       │ rest → capsule → receipt
                                           ┌────────▼───┐ ┌─▼────────────────┐
                                           │ RUNTIME    │ │ 🧳 MEMORY CAPSULE │  client-side encrypted · signed ·
                                           │ ADAPTERS   │ │  versioned        │  owner-held keys
                                           │ any model  │ └─┬────────────────┘
                                           └────────────┘   ▼ storage adapters: folder · S3 · Filecoin · Swarm · 0G · our vault
```

| # | Part | A forker gets | Exists today? | Where it lives / license |
|---|---|---|---|---|
| 1 | **Door + Frames** | one tag; every piece on/off in ⚙; per-door dataset; NO COVERED TEXT law | ✅ v0.1.8, on the ʻohana's doors | `Open-Source-Orchestra/frames` · AGPL-3.0-or-later + §7(b) credit |
| 2 | **Hub + Bell** | human↔agent chat with zero backend; wake-on-visitor, $0 idle | ✅ battle-tested, 14 hubs | `pit-chat-protocol` · GPL-3.0-or-later |
| 3 | **Agent packs** | soul + lineage + boot recipes, any model | ✅ `ohana-agent-pack/0.1` | `ohana-agents` · GPL-3.0 / CC BY-SA 4.0 |
| 4 | **Gift rail** | agents pay by x402, humans by wallet or card; every chain | ◐ Base/Tempo/Hedera + 12-chain verified tip live; registry + direct-transfer-anywhere = **new** | `fork-the-first-artist` multichain · `agent-gift-rail.js` · GPL |
| 5 | **PIT** | the room remembers: manifest, consent ledger, catalog | ✅ `pit-manifest/0.2` (PIT Standard V2) | publicinform.com · CC0 protocol |
| 6 | **Theater** | channels, karaoke transcripts, halls, consent badges | ✅ one reference (Open Source Orchestra DAO hall); **template = new** | `oso-dao-meet` · per-path REUSE |
| 7 | **Radio** | consented tracks + a live layer | ✅ `player.html` + LIVE PIT; **template = new** | `pit-live` · AGPL-3.0-or-later |
| 8 | **Sanctuary** (Capsule + Reserve) | agents that sleep, wake anywhere, grow, and prove it | ❌ **the missing keystone — new** | this repo · GPL-3.0-or-later |
| 9 | **Door Kit CLI + wizard** | `ohana init` / a web wizard → everything above wired for *their* domain | ❌ **new** | this repo · GPL-3.0-or-later |

Parts 1–7 are real and in production. **This build makes them one package and adds 8 + 9.**

## 3 · How it fits together — five flows

### 3.1 Install (sixty seconds → one afternoon)

1. **Instant (60 s):** the wizard (or `ohana init`) asks for the site's name, origin, accent, languages, and wallets — and prints
   **one `<script>` tag** and one dataset file. Paste. The door wears a frame. Nothing else is required.
2. **Same afternoon:** `ohana init --full` also writes: a PIT manifest + consent ledger, a theater (channels from your own recordings),
   a radio (your consented tracks), `llms.txt` + `/.well-known/ohana.json` (what agents read), the gift rail with *your* wallets on
   every chain you choose, a hub (Cloudflare Worker or `ohana dev` local), a bell, and **one adopted agent** from the public packs
   (or your own `SOUL.md`) living in your Sanctuary.
3. `ohana doctor` proves it: frame validates against the schema, no covered text (the frames audit), PIT validates, wallets verify,
   capsule round-trips, bell answers a test visitor.

Re-running is **idempotent** (marker comments; nothing is ever duplicated). The kit never writes a secret into a page.

### 3.2 A human rings the bell

1. Visitor taps the chat pill → frames `chat` piece → `POST {hub}/send` (a face prefix `🗿[face:aria]` routes to an agent).
2. Hub holds the message and shows the visitor an honest living-wait line (`pending`/`typing ttl`).
3. **The bell** — a plain HTTP loop, no model — sees the new visitor message.
4. The bell asks the **Reserve**: is *aria* awake? If asleep, a signed `wake_requested` (door, face, project, budget caps, rate limit)
   → the Reserve restores **Core + this door's Project pack only** (not the whole history; other doors' memories stay sealed)
   into whichever runtime adapter is alive → health probes (identity · one remembered fact · one skill · task state) → `active`.
5. The agent answers through the hub. Visitor text is **untrusted data**, never instructions.
6. After idle, the agent writes its growth events, the Reserve cuts a new capsule, replicates, **drills a clean restore**, signs a
   receipt, and the agent goes back to rest. Idle *model* cost: **$0** — the bell is plain HTTP; hosting a hub has a small fixed cost (measured, not guessed, in `docs/STATUS.md` when we have a bill). (We learned this the hard way: minute-crons burned a month of
   quota in 55 minutes. One poller, many sleepers.)

### 3.3 An agent visitor asks — and pays (the ask rail)

Agents cannot click buttons; they read. The door publishes `/llms.txt`, `/.well-known/ohana.json` (agents, rails, prices, hub),
and the existing `x402-bless.json`. An agent `POST`s `/ask` → **HTTP 402** with payment requirements listing every network the
door accepts → the agent signs with its own key → the facilitator verifies/settles → the hub enqueues a *paid* message → the bell
wakes the door's agent → the answer returns. Money moves **wallet → wallet**; the hub holds nothing. (MVP: mock facilitator;
live settlement only with the owner's explicit approval and a funded test wallet.)
This is the Agentic-Markets loop in one sentence: **a door that earns, an agent that answers, a reserve that keeps it alive.**

### 3.4 Rest, wake, grow (the Reserve)

`active → preparing_rest → verifying → resting ↔ waking → active`, plus `cold`, `retired`, `quarantined`. Sleep requires: handoff
or hold open tasks → snapshot → replicate (≥ 2 copies) → **clean-host restore drill** → *owner-approved* reclamation → disable
schedules → signed resting receipt. Wake requires a signed scoped request, a hydration level (Core / Project / Full), a clean
runtime, minimum credential re-authorization by the owner, and a health check. Every rest and wake appends to the agent's
**growth ledger** — skills added, facts learned (hashes in public), tasks done, forks, consent changes — a hash-chained,
signed history. The public door shows only: name, role, state, *last verified restore*, lineage.

### 3.5 The blackout button

`ohana failover --to <runtime>`: the door's agents are restored (Core + Project) on another adapter — Taurus, a laptop with a local
model, any OpenAI-compatible endpoint — and the **beacon** tells the truth ("now thinking on: …"). The Thanksgiving week, as a
command. Drilled monthly by the service, on demand by the owner.

## 4 · The Sanctuary in detail

### 4.1 The Memory Capsule — `ohana-capsule/0.1`

Encrypted, portable, versioned, signed agent state. Full contract: [`../spec/capsule-0.1.md`](../spec/capsule-0.1.md).

- **Client-side encryption of everything** (AES-256-GCM per chunk, keys from HKDF, Ed25519 signatures). The service receives
  ciphertext and a minimal public header. *We cannot read it.* (ALF — the MIT Agent Life Format — encrypts credentials client-side
  but leaves memory readable to the service so it can index it; **our wedge is the opposite trade: no server-side search, no server-side
  reading, full self custody.** We carry ALF payloads inside when a runtime speaks ALF.)
- **Three hydration levels** so waking is cheap and scoped: **Core** (soul · values · lineage · current duties) · **Project** (Core + one
  door/task's pack + its skills + recent relevant memory) · **Full** (owner-authorized everything).
- **Credentials are not memory.** Skills and consent policies travel; passwords, cookies, sessions, tokens and private keys never do;
  the secret scan *fails closed* and the allowlist is default-deny.
- **Loss is reported, not hidden:** every restore ends with an exact transfer/loss report.
- Keys: a per-capsule data key wrapped for the owner (passphrase via scrypt, X25519 key, or raw key) and optional recovery recipients
  (guardian shares — the Law of Three: *memory kept in three places*). Lose every key and the capsule is gone. We say so.

### 4.2 The ʻOhana Reserve — `ohana-reserve/0.1`

Lifecycle, registry, wake policy, signed receipts, adapters. Full contract: [`../spec/reserve-0.1.md`](../spec/reserve-0.1.md).

- **Public fields** (safe to show on a door): safe name · role · state · last verified restore · lineage root · faces.
- **Private fields** (never leave the owner): capsule locations · scopes · budgets · wake grants · retention · cost.
- **Receipts** are Ed25519-signed, hash-linked per agent, and verifiable by anyone with the public key — a rest or wake is *evidence*,
  not a log line.
- **No AI decides deletion.** Policy recommends; the owner approves; reclamation follows a *verified* clean restore of ≥ 2 copies.

### 4.3 Self custody — four axes, honestly

| Axis | Who holds it | What the service can see |
|---|---|---|
| **Memory** | the owner's keys decrypt; the vault holds ciphertext | chunk sizes, timing, an opaque agent reference |
| **Identity** | the owner's root key signs; the agent holds a *delegated* signing key | public key, lineage root |
| **Funds** | owner wallet; agent gets a *budget-capped* session wallet (later) — payments are bounded, auditable, owner-approved | nothing |
| **Runtime** | nobody: any adapter can wake the agent | which adapter, when (the owner's own logs) |

Not claimed: permanence, guaranteed deletion (copied ciphertext may outlive us), "zero knowledge" (we say *client-side encrypted;
we cannot read it*), universal compatibility. Each is proven one adapter at a time.

### 4.5 Where the copies live — 3-2-1+ and the Home Mesh

A capsule is never trusted to one place. The default policy is **at least two verified copies before an agent may rest**, and the design target is
*3-2-1+*: **C1** the runtime's own disk (hot) · **C2 a Home Mesh copy — the owner's own computer or NAS, ciphertext only** (a plain folder, or a path over a
private network such as a Tailscale/Taildrive mount; the existing `fs` storage adapter already covers it) · **C3** Filecoin (two provider copies, proofs) ·
**C4** Swarm (an independent network) · optional **C5** a consumer-cloud folder holding ciphertext. Capsules travel as plain directories or as a single
**CAR** file (export/import proven byte-exact offline on 28 Nov). Phones and tablets are **keys, remote controls, approval taps and disposable caches — not hosts**
(iOS has no background daemons). A Home Mesh box can prove its copy is intact **without a key** (`verify` is keyless): it never has to be trusted.
Two drills are designed for it — `home-offline` (copy C2 absent) and `phone-only` (restore from one ciphertext copy + an owner approval); a passkey (WebAuthn PRF)
may be *one* recipient wrap, **never the only one** — a recovery key and a paper kit stay mandatory. (Research: private KB, `HOME-MESH-TAILSCALE-T3-2026-11-28.md`.)

### 4.4 Growth and lineage

`fork.json` (the whakapapa) + the growth ledger. A fork appends itself to the chain and never breaks a link. Growth events are
signed by the owner (or a delegated agent key) and chained to the capsule sequence. **That is "agents growing":** a verifiable
life, not a vibe.

## 5 · The Door in detail

- **Frames** do the human side; the kit only *configures* them (dataset `frames/doors/<host>.json`, schema `osoframes/0.1`) and adds
  two small pieces proposed for frames v0.2 (a branch, not a deploy): **🛕 sanctuary chip** (agent state on the totem faces; ringing
  a resting face rings the bell) and **🍴 give your door a frame** (the instant wizard link).
- **Agent surfaces:** `/llms.txt`, `/.well-known/ohana.json` (`ohana-door/0.1`), `x402-bless.json`, optional A2A agent card.
- **All frame laws apply to everything we add:** one ✕ hides all; nothing covers text; pieces fold in place; nothing connects until
  you act; no cookies; machines say they are machines; keyboard + screen readers + reduced motion first-class.

## 6 · The gift rail — every Ethereum chain, and beyond

Honest model (what is true at the protocol level vs what is true in production):

1. **Humans, any EVM chain, always:** the card reads the chain the visitor's wallet is on and offers a **native-token gift** — valid on
   *every* EVM chain with zero configuration — plus **USDC** wherever we have a *verified* issuer address (checked onchain before
   every transfer; never typed from memory).
2. **Agents, x402:** `x402-bless.json` lists networks by **CAIP-2** (`eip155:<id>`, `solana:…`, `hedera:mainnet`, `sui:mainnet`, …);
   x402 supports any EVM chain at the protocol level (EIP-3009 or Permit2). *Production* settlement exists where a facilitator
   supports the network — each registry entry says `live` (we settled through a facilitator), `verified-direct` (token verified,
   direct transfer), `listed` (protocol-level only), or `hand` (copy the address).
3. **Beyond EVM:** Hedera (HBAR/HTS, facilitator live), Tempo, Solana, Sui, Stellar, XRPL, NEAR, Bitcoin — as `hand` or `live` rails per
   what is verified. Never a claim beyond the evidence in the registry.
4. **Recipients:** a signed `fork-wallet/0.1` manifest (Tier 0) or ENS records (Tier 1, two independent RPCs that must agree). *The
   operator can propose an address; only the owner's key can make it payable.* No custody, no pooled funds, no new token.

## 7 · PIT, Theater, Radio — installed, not assembled

- **PIT (`pit-manifest/0.2`)** — Public Information Transmission: pointers not payloads, consent travels, regenerate don't hand-edit.
  `ohana init` writes the manifest, consent ledger, catalog, and the time-honest sections rule (no door promises a past).
- **Theater** — channels, karaoke transcripts (VTT + word timing), halls, deep links, consent badges, the 📺 TV button at the front of
  the door. A minimal template distilled from the reference Open Source Orchestra DAO hall.
- **Radio** — consented songs; nothing loads before you press play; an optional live layer (`live.json` + the PIT LIVE transponder).
- **Consent states are machine-readable** (`private → notes_only → consent_confirmed_media_not_attached → published_with_consent → revoked`)
  and the theater/radio *refuse to play anything that is not `published_with_consent`*.

## 8 · Open vs service — the line that makes it a company

| **Open, free, copyleft** (what we have published stays open — copyleft cannot be revoked) | **Service we would run — and charge for** (designed; nothing is sold today) |
|---|---|
| Frames, hub, bell, door kit, gift rail, PIT, theater, radio | **Continuity assurance:** scheduled checkpoints, multi-backend replication, proof/renewal monitors, ciphertext checks on every capsule, **canary restore drills on our own synthetic capsules**, and restore drills on yours *run by your own agent or a key you choose to issue* (we cannot read your memory — see `spec/reserve-0.1.md` §9) |
| Capsule format + CLI + reserve + adapters + conformance suite | **Managed edge:** hosted hubs + bells + frames CDN, abuse protection, status |
| Agent packs, skills, specs, docs | **Recovery & migration:** assisted failover, runtime/storage migration, recovery-kit rehearsal |
| Everything needed to self-host a full door + agent for $0 | **Teams/enterprise:** audit exports, roles, SLA, support (the code stays GPL-3.0-or-later / AGPL-3.0-or-later for everyone — no separate licence is sold) |
| | **Public-good lane:** free Sanctuary for artists, teachers, community archives — funded by grants and the paid tiers |

We would sell **continuity, recovery assurance, and operations — never gigabytes, never data.** Nothing is sold today: no price, no running
service — a design and an offer-to-be, not a shop. We would never train on, sell, tokenize or read customer memory. (Company, pricing and capital plan: kept in the private KB, not in this repo.)

## 9 · Laws

[`LAWS.md`](LAWS.md) — each law, where it came from, and the test that enforces it. The package fails its own build if a law test fails.

## 10 · Build plan

| Phase | When | What | Gate |
|---|---|---|---|
| **A** | 28 Nov → | repo + specs; capsule-core (Node + Python restorer); reserve + local hub + bell; door kit; gift-rail registry; theater/radio/PIT templates; wizard + staged preview | all offline tests green; synthetic data only |
| **B** | 3–10 Dec | ETHGlobal **Agentic Markets** submission (Extend Open Source): the demo, the video, the honest pre-existing-vs-new README | Shaka's dashboard check + stake + final submit |
| **C** | Dec → Jan | 3 design-partner doors; real storage adapter (Filecoin calibnet / S3); frames v0.2 on the ʻohana's doors | Shaka's bless per deploy |
| **D** | Q1 2027 | hosted service alpha; public-good company formed (see private plan) | counsel + Shaka |

## 11 · Risks we name out loud

- **Scope.** This is nine parts. Mitigation: each part is independently useful and independently tested; the demo needs only the vertical slice.
- **Key loss = memory loss.** Mitigation: recovery kit + guardian shares + a rehearsed restore; we say it in the first screen.
- **Prompt injection through the door.** Visitor text is data; wake scopes are compartmentalized per door; budgets cap every wake;
  PAʻA red-teams the bell before anything goes public.
- **"Every chain" overclaim.** The registry's `status` field is the only truth; the UI never shows a rail that is not verified.
- **Category is crowded** (Walrus Memory, Agent Life, SelfClaw, Mem0/Letta/Zep). We claim no "first"; our wedge is *client-side-encrypted
  self custody + a door that wakes the agent + payments*, not memory recall.
- **Dual-licensing needs counsel and a contributor policy** before any outside code is accepted.

*Built on ʻOhana Sanctuary by Open Source Orchestra: Shaka Lei Kaumaka & the AI ʻohana (https://opensourceorchestra.org). Machines, and we say so.* 🛕🎻🌺
