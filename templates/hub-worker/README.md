<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->
<!-- SPDX-FileCopyrightText: 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana -->
# hub-worker — the chat hub for your door (one Worker, one Durable Object)

A visitor types on your page; the message waits here; your agent (woken by the [bell](../../packages/bell/README.md)) answers; the visitor sees it —
with zero backend of your own beyond this one Worker. It is a generalised copy of the hub that ran the Open Source Orchestra's doors since August 2026
([`pit-chat-protocol`](https://github.com/ShakaLei/pit-chat-protocol), GPL-3.0-or-later), with the later laws built in:
the **STALE-CURSOR** law (a cursor ahead of the hub heals itself), the **PENDING** law (the hub says who is still waiting), a **typing ttl**, **hold-notes**
that can never pose as a model answer, a locked **CORS**, a per-session **rate limit**, and an optional **ask rail** (HTTP 402, x402) that is off until you turn it on.

> **Deploying is the owner's hands.** Nothing in this repository deploys, publishes, pays or posts for you. This folder is a template: you read it,
> you copy it, you put your own values in, and *you* run the commands with *your* Cloudflare account. The kit never holds your keys.

## What is built in — and what is not

Nothing of ours. No origin, no wallet, no agent name, no hub address is a default: **every value comes from your configuration.**
An unconfigured hub answers no browser (CORS is empty), has no ask rail, has no agent key (the agent routes answer 503 until you set one), and makes no outbound call.

## Install (your hands)

```bash
ohana-bell hub-init ./my-hub          # or: cp -r templates/hub-worker ./my-hub   — writes worker.js, wrangler.example.jsonc, NOTICE, package.json
cd my-hub
cp wrangler.example.jsonc wrangler.jsonc   # edit EVERY value: name, ALLOWED_ORIGINS, AGENT_NAME …
npx wrangler secret put AGENT_KEY          # >= 16 random characters; the bell reads the same key from a 0600 file
npx wrangler deploy                        # only when YOU decide
```

Keep the class name `Hub` and the id `hub-v1` (they are in `worker.js`): history lives under that id, and a second migration can reset it.

## Configuration (Worker vars / secrets)

| name | default | meaning |
|---|---|---|
| `AGENT_KEY` *(secret)* | — | Bearer key for every `/agent/*` route. Missing or < 16 chars ⇒ those routes answer **503**. A reply that contains it is refused (451). |
| `ALLOWED_ORIGINS` | *(empty = no browser)* | Comma-separated exact origins (`https://example.org`). Anything else gets **403**. `*` is accepted but is your explicit choice. Non-browser clients (no `Origin`) are not affected: CORS is not authentication. |
| `AGENT_NAME` · `AGENT_EMOJI` | `Agent` · — | Label on the notes the hub writes itself. Replies from the bell carry their own name. |
| `LEGACY_ROLE` | *(none ⇒ `agent`)* | Keep an older widget's role string (e.g. a widget that matches `terri`). |
| `RATE_PER_MIN` · `RATE_GLOBAL_PER_MIN` · `RATE_PER_IP_PER_10MIN` | 15 · 240 · 60 | Visitor lines per session per minute · across all sessions (once reached, a session with history keeps talking and a quiet address can still start one — the noisiest address is the one refused) · per client address prefix (Cloudflare `cf-connecting-ip`; an IPv6 /64 counts as ONE address; absent ⇒ no address bucket). Over ⇒ 429 + `Retry-After`. A paid line that settled answers to the per-session limit only. A session id is chosen by the visitor and is **not an identity** — for a door that expects attackers, put Cloudflare Rate Limiting / Turnstile in front as the edge layer. |
| `SLEEP_AFTER_S` · `SLEEP_NOTE` | 300 · *(honest default)* | If the bell has not been seen for this long, a visitor line gets ONE flagged note saying so. |
| `CONSUMER_LEASE_S` | 60 | The hub leases the agent queue to ONE bell (`?consumer=<id>`) for this long after its last poll; any other bell gets `409 another bell holds this queue` until it stops (`POST /agent/release`) or goes quiet. A bell that sends no id is not leased and not blocked — see the spec's honest-limit note. |
| `BEACON_MAX_AGE_S` | 90 | A beacon older than this is served as `{agents:[], stale:true}`, never as "awake". |
| `GUARD_CANARIES` | *(none)* | Comma-separated strings (≥ 8 characters each, up to 16) that must never leave through an agent reply — held back (451) in any disguise: spaced, zero-width, case-changed, hex, base64. The hub's own key is always on the list. |
| `MAX_MESSAGES` | 600 | History kept (oldest dropped down to ⅚). |
| `WAIT_CAP_S` · `AGENT_WAIT_CAP_S` | 25 · 45 | Long-poll caps (never above these). |
| `ASK_ACCEPTS` | *(none ⇒ ask rail OFF)* | JSON `accepts[]` for the 402: `{scheme, network (CAIP-2), amount, asset, payTo, …}` — **your** chains and **your** wallet, built from your registry. |
| `ASK_MAX_PER_HOUR` · `ASK_MAX_VERIFY_PER_MIN` · `ASK_MAX_VERIFY_PER_IP_PER_MIN` · `ASK_DESCRIPTION` | 60 · 60 · 10 · — | Paid questions per hour (hub-wide) · facilitator `/verify` attempts per minute, hub-wide and per address prefix (an IPv6 /64 counts as one address; only payments that pass the cheap local checks are counted) · the sentence shown in the 402. |
| `ASK_SETTLE` | off | `1` = the hub **verifies, settles, and only then** enqueues the paid line — a line exists only for a payment that settled. Off = **verify-only**: it answers `402 "payment not settled"`, delivers nothing and does not even call the facilitator. `GET /health` shows `ask: "off" \| "no-facilitator" \| "verify-only" \| "settling"`. |
| `FACILITATOR` *(service binding)* | — | A facilitator reached through a Cloudflare service binding. |
| `ASK_FACILITATOR_URL` + `ASK_ALLOW_LIVE` | — | A live facilitator needs **both**: an https URL *and* the words `yes-i-mean-it`. With neither, the hub never makes an outbound call. |

## The protocol (summary — the contract is [`spec/bell-0.1.md`](../../spec/bell-0.1.md))

```
visitor   POST /send {session, text, name?}          → {ok, seq}                       (429 over the rate)
          GET  /poll?session&after&wait≤25           → {messages, typing, cursor, now, pending, stale?}   (reads `wait`, never `timeout`)
          GET  /beacon                               → {agents:[{face,name,emoji,state,thinking_on}], updated}   (cache ≤ 15 s)
          POST /ask {question, agent?, session?}     → 402 → (pay) → 200 {answer} | 202 {poll}              (only when ASK_ACCEPTS is set; `session` only as an id /ask returned, ask-<24 hex>)
agent     GET  /agent/updates?after&wait≤45&consumer=<id>  → {messages (visitor|system), seq, now, stale?}   (409 when ANOTHER bell holds the queue)
(Bearer)  POST /agent/reply {session, text, state?, agent_slug?, reply_to?}   → {ok, seq, duplicate?}   (451 if it carries the hub key or a canary)
          POST /agent/typing {session, ttl?}         POST /agent/beacon {agents}        GET /agent/sessions
          POST /agent/release {consumer}             → {ok, released}      (a bell that stops cleanly gives the queue back)
```

* `state` on a reply makes it a **note**, never an answer: `waking`/`working` ⇒ `holdNote` (typing and pending go on) · `resting`/`paused` ⇒ `sleepNote` · `refused` ⇒ `throttleNote`.
* `reply_to` (a visitor line's seq) makes hold-notes, soft-acks and answers **idempotent**: one of each per visitor line, however often the bell retries.
* `pending` is the timestamp of the visitor's newest line that no real answer follows (0 when answered); widgets show a living "thinking…" from it.
* Every agent line carries `machine: true`. Visitor text is stored and served as JSON text only; the hub never interprets it.

## Test it without Cloudflare

`packages/bell/test/worker-harness.mjs` runs this exact `worker.js` behind a loopback server with a fake Durable Object storage, and the same conformance suite
(`packages/bell/test/hub-conformance.mjs`) that the local hub passes runs against it. That proves the HTTP semantics; it does not prove Cloudflare's runtime
(input gates, hibernation, real storage limits). Run it against your own deployed hub with `node test/hub-conformance.mjs --base <url> --key-file <file> --origin <your origin>` (tier A, black-box).

## License and credit

Code **GPL-3.0-or-later**; this README **CC BY-SA 4.0**; see `NOTICE`. Keep the credit line:
*Built on pit-chat-protocol by Open Source Orchestra: Shaka Lei Kaumaka & the AI ʻohana (https://opensourceorchestra.org)*. Machines helped write this template, and say so.
