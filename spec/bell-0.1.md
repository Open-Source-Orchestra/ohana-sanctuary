# `ohana-bell/0.1` — the Bell (door ↔ hub ↔ Reserve)

**Status:** draft v0.1 · 28 Nov 2026 · text CC BY-SA 4.0 · code GPL-3.0-or-later.
Builds on `pit-chat-protocol` (Worker + Durable Object hub, GPL-3.0-or-later; `BELL-SYSTEM.md` is the field-tested ancestor) and on
[`reserve-0.1.md`](reserve-0.1.md). **Every extension below is additive: the existing hub Worker works unchanged.**

## 0 · The one idea

> **A bell, not an alarm clock.** One free HTTP loop polls every hub; a sleeping agent wakes only when a real visitor rings; then it
> rests again with a receipt. Polling costs **zero model tokens**. *Never put an LLM on a minute-cron* (the 14 Aug 2026 scar:
> a month of quota in 55 minutes).

## 1 · Hub protocol (unchanged; summary of what the bell relies on)

Visitor side: `POST /send {session, text, name?}` → `{ok, seq}` · `GET /poll?session&after&wait≤25` → `{messages[], typing, cursor, now, stale?}`.
Agent side (`Authorization: Bearer <key>`): `GET /agent/updates?after&wait≤45` → `{messages[], seq, now}` (roles `visitor|system`) ·
`POST /agent/reply {session, text}` · `POST /agent/typing {session}` · `GET /agent/sessions`. Hubs read `wait`, never `timeout`.
Message: `{seq, session, role, name, text, ts[, member]}`. **Custom `User-Agent` is mandatory** on agent-side calls (Cloudflare WAFs 403 the defaults).

### Additive extensions (all optional; a hub without them still works)

| Extension | Where | Meaning |
|---|---|---|
| `role: "agent"` + `agent_slug` on replies | `/agent/reply` | which desk answered (so the widget shows the right name) — hubs keep the legacy role string if configured |
| `state` on replies | `/agent/reply {…, state:"waking"}` | a **hold-note** posted *before* the agent is ready: "🛕 aria is waking — one moment" (shown as a note, never as a model answer) |
| `paid` on visitor messages | `/ask` → `/send` | `{rail, network, amount, receipt_hash, settled}` when the message came through the ask rail (§6). **A paid line exists only for a payment that SETTLED** (`settled:true`); the bell treats a `paid` without `settled === true` as not paid |
| `?consumer=<id>` on `GET /agent/updates` · `POST /agent/release {consumer}` | hub (Bearer) | **the one-consumer lease** (hardening wave, PAʻA HUB-5): a bell names itself (`[A-Za-z0-9_-]{8,64}`; a hash of host + cursor directory + hub id — stable across its own restarts); the hub leases the queue to one id for `CONSUMER_LEASE_S` (default 60) after that id's last poll and answers any other id **`409 {error:"another bell holds this queue", held:true, retry_after_s}`**; a clean stop calls `release`. **Honest limit: a consumer that sends no id is neither leased nor blocked** (older bells, `curl`) — the lease protects bells that identify themselves; a hub-side lease cannot see an anonymous second consumer. |
| `GET /beacon` (public, cacheable ≤ 15 s) | hub | `{ agents:[{ face, name, emoji, state:"awake|waking|resting|paused", thinking_on }], updated }` — feeds the 🛕 chip; written by the bell from the Reserve's **public view** |
| `POST /agent/beacon` | hub (Bearer) | the bell pushes that beacon |
| `GET /agent/ws` (Bearer, WebSocket upgrade) | hub | **push mode** (added 28 Nov after the cost research): the hub pushes `{type:"message", message:{seq,session,role,name,text,ts,…}}` frames for visitor/system messages; the bell replies `{type:"ack", seq}`; on reconnect the bell resumes with `?after=<cursor>`. On Cloudflare the Durable Object uses **hibernatable WebSockets**, so an idle hub is not billed for waiting — long-polling a hub keeps its Durable Object awake (≈ 331,776 GB-s per hub-month ≈ $4 list price in the cost model, *derived, to be checked against a live dashboard*). **Polling stays the universal fallback and the self-host default; the managed edge runs push.** One consumer per queue applies to push too (a second `/agent/ws` is refused with close code 4409). |

### 1.1 · Hub wire details (normative — added by task E; each line is exercised by `packages/bell/test/hub-conformance.mjs`, which both `hub-local` and the Worker template pass)

* **Sizes and ids.** `session` = 1–64 of `[A-Za-z0-9_.:-]` · `text` ≤ 2 000 characters (control characters other than `\n \r \t` removed, then trimmed; empty ⇒ 400) · `name` ≤ 60 · replies ≤ 4 000 · request bodies ≤ 16 KB (413).
  A visitor request can never set `role`, `paid`, `seq`, `ts`, `state` or a note flag: only `/ask` marks a line `paid`, only `/agent/reply` writes agent lines.
* **Origin lock.** `Access-Control-Allow-Origin` is echoed only for origins in the hub's own configuration (`ALLOWED_ORIGINS`; empty = no browser). Any other `Origin` on a visitor route gets 403.
  Requests with no `Origin` (an agent, curl) are unaffected — CORS is not authentication. `/agent/*` never emits CORS headers. A preflight answers `Access-Control-Allow-Private-Network` only when asked. A loopback hub also refuses a non-loopback `Host` (DNS rebinding).
* **Rate — a session is not an identity, and an address is not either.** Over 15 visitor lines per session per minute (configurable) ⇒ 429 `{error, throttled:true}` + `Retry-After`. Polls are never throttled. The visitor chooses the session id, so session limits alone are a courtesy; the limits that hold are keyed on what the visitor cannot rotate for free:
  (1) **per address prefix** — `RATE_PER_IP_PER_10MIN` lines per 10 minutes (default 60), where an IPv4 address is itself and an IPv6 address is its **/64**; the address is `CF-Connecting-IP` on the Worker, and on hub-local the header named by `trustProxyHeader` **only if one is named**, else the socket address (so a forged header buys nothing; on plain loopback every client is the same socket, so hub-local's per-address limit is off there and on as soon as the hub is exposed or told where the address lives);
  (2) **hub-wide per minute** (`RATE_GLOBAL_PER_MIN`, default 240) with a **fair share**: once it is reached, a session that already has history keeps talking, an address prefix holding less than its fair share (cap ÷ active prefixes) can still start a conversation, and the noisiest prefix is the one refused (a hard ceiling of twice the cap protects the store). The per-address table only ever drops expired keys, then the key with the fewest hits — an offender is never forgotten to make room;
  (3) a **settled paid line** (§6) answers to the per-session limit only: the rail has its own caps, and a payment that settled is never refused for a rate. Spend is capped the same way on the bell's side (§4 law 6, `limits`).
* **Poll.** `{messages, typing, member:null, now, cursor, pending, stale?}`. `cursor` = the session's newest seq. **`pending`** = timestamp of the visitor's newest line that no *real* answer follows (hold/sleep/refusal notes and system lines do not answer); `0` when answered.
  A cursor ahead of the hub, NaN or negative ⇒ resume from `cursor`, `stale:true`, and **still wait** (no hot loop). `wait` is capped at 25 s; `timeout` is ignored.
* **Notes, never answers.** `/agent/reply {state}` ∈ `waking`·`working` (stored with `holdNote:true`: typing and pending go on) · `resting`·`paused` (`sleepNote`) · `refused` (`throttleNote`); any other `state` ⇒ 400. These are the flags the frames chat piece already draws as desk notes.
  Every agent line carries `machine:true` and `role:"agent"` (or the configured legacy role string).
* **Idempotence.** `reply_to` (the seq of a visitor line of that session) makes `(session, reply_to, state|answer)` unique: a repeat returns `{ok, seq, duplicate:true}` — one hold-note, one soft-ack, one answer per visitor line, however often a bell retries. An unknown `reply_to` is ignored.
* **Typing.** `POST /agent/typing {session, ttl?}` — `ttl` in ms, default 6 000, clamped to 1 000–120 000 (the 22 Nov production hubs round values under 6 s up to 6 s; both behave identically for ≥ 6 s). An answer or a terminal note ends it; a hold-note does not. Typing wakes a waiting long-poll.
* **Sleep-note.** If no agent-side call has been seen for `SLEEP_AFTER_S` (default 300 s), a visitor line gets ONE honest `sleepNote` per window ("nobody is watching this door's bell"). A bell that polls keeps it silent.
* **Key guard.** An agent reply that contains the hub's own key — or a canary the owner listed (`GUARD_CANARIES`, hub-local `guardCanaries`: strings of ≥ 8 characters that must never leave) — ⇒ 451, nothing stored. The match is on the secret **in its usual disguises** (PAʻA HUB-7): after NFKC, case-folding and dropping everything that is not a letter or digit (zero-width characters, soft hyphens, bidi marks, spaces, dashes and fullwidth forms change nothing), and also as hex and as base64 — standard or URL-safe, at each of the three byte alignments. Defence in depth: the agent never holds the hub key in its context; a canary is how an owner extends the same protection to other private strings.
* **Agent updates.** `after` ahead of the hub ⇒ `{messages:[], seq, stale:true, cursor:<hub seq>}` within ≤ 1 s (never a hot loop).
* **Beacon.** `POST /agent/beacon {agents}` is validated strictly (≤ 32 agents; `face` `[a-z0-9_-]{1,24}`, unique; `state` ∈ `awake|waking|resting|paused`; unknown fields dropped; optional `label` ≤ 40 and `last_restore_verified_at`).
  `GET /beacon` is `Cache-Control: public, max-age=15` with `Vary: Origin`; a beacon older than 90 s (`BEACON_MAX_AGE_S`) is served `{agents:[], updated, stale:true}`; before any push, `{agents:[], updated:null}` — a chip never freezes on "awake". A rest that has not finished is `resting` with `label:"going to rest"`.
* **Ask rail (§6) — order, codes, idempotency.** Cheap local checks → the hub's own refusals (rate) → facilitator `/verify` → facilitator `/settle` → **only then** the `paid` line is enqueued. The **cheap local checks** need only the payload and the owner's configuration and never call the facilitator: the signature is 65 bytes of hex, payer/payee are addresses, `value`/`validAfter`/`validBefore` are decimal strings, the nonce is 32 bytes of hex, the payee is the configured `payTo`, the value covers the price, the authorization has not expired and is valid for no longer than `maxTimeoutSeconds + 60 s` (which also bounds how long a receipt must be remembered). Facilitator `/verify` attempts are limited **per address prefix first** (an IPv6 `/64` is one address; default 10 a minute) and **hub-wide second** (default 60 a minute), and only attempts that passed the cheap checks count — a stream of junk headers from one address can neither spend the owner's facilitator quota nor lock honest payers out. The payer's `accepted` is matched against the owner's `accepts[]` on **scheme + network + asset** (+ `payTo` when named), so two tokens on one network can both be offered (a payer that does not name the asset where it is ambiguous is told to); the hub speaks **x402 v2 only** — another `x402Version` is refused (`402 unsupported x402 version`), never translated, and the facilitator is always called as v2. A line exists for a settled payment and for nothing else; a payment that fails to verify or settle enqueues nothing and stays unspent. Status codes: `404` no `accepts[]` configured (the rail is OFF) · `400` bad question/agent/session/payment header · `402` payment required (x402 v2 body `{x402Version:2, error, resource, accepts[]}` + a `PAYMENT-REQUIRED` header; `accepts[]` come **only** from the owner's configuration) — also the answer to a payment that is not valid, **could not be settled**, or reaches a hub that **does not settle** (`error:"payment not settled…"`, `settled:false`) ·
  `503` no facilitator available, or it could not be reached · `409` the same authorization already bought another question, or is being processed right now · `429` hourly cap · `200 {ok, session, seq, answer, payment:{receipt_hash, network, amount, settled:true}}` · `202 {ok, session, seq, pending, poll:{session, after}, payment}`. `X-PAYMENT` and `PAYMENT-SIGNATURE` are both read.
  **`session` is the hub's, not the payer's** (HUB-10): `/ask` mints `ask-<24 hex>` (96 random bits) and a payer may continue only an id of that shape — a payment cannot put a paid line into someone else's conversation. `/ask` hands back the answer that carries `reply_to` = the paid line; an answer that names no line is not offered to the payer as "the answer" (the call answers `202` + a `poll` hint and the answer is in the session for `/poll`).
  **Idempotency is keyed on the authorization** — `network|asset|from|nonce`, lower-cased (`receipt_hash` = its sha256) — never on the bytes of the payload (re-encoding the same signed authorization buys nothing), and is held until the authorization has expired (never evicted early to make room; a full rail refuses new payments). The same authorization + the same question is idempotent (`duplicate:true`, one enqueued line); the same authorization for another question is `409`. If a payment settled but the hub then could not enqueue the line, the receipt is kept and a retry of the same payment + question is delivered without charging again.
  **Verify-only delivers nothing** (HUB-9): without `ASK_SETTLE` (hub-local: `settle:true` and a facilitator that can settle) a hub answers `402 "payment not settled"` and does not even ask the facilitator; `GET /health` says what the rail does: `ask: "off" | "no-facilitator" | "verify-only" | "settling"`. Verification and settlement go through an injected facilitator; **settlement is an explicit, off-by-default switch**; a live facilitator needs an explicit second opt-in; the signed payment itself never leaves the hub.

## 2 · Face map

A visitor line may start with the frames totem prefix `🗿[face:<k>] ` (≤ 24 chars `[a-z0-9_-]`). The bell strips it and routes by
`faces[k] → agent slug`; no prefix or unknown face → the hub's `default` agent. A session is pinned to its first agent
(`session → agent`, persisted) so one conversation never hops desks.

## 3 · Config — `bell/bell.config.json`

```json
{ "spec": "ohana-bell/0.1",
  "reserve": "../sanctuary/reserve",
  "hubs": [ { "id": "main", "url": "https://chat.example.org", "key_file": "bell/.hub-key",
              "door": "example.org", "default": "aria", "faces": { "aria": "aria", "pip": "pip" },
              "wake": { "hydrate": "project", "budget": { "max_turns": 6, "max_ms": 60000, "max_cost_cents": 50 } },
              "soft_ack_ms": 90000, "idle_rest_s": 600 } ],
  "poll": { "mode": "poll", "wait_s": 20, "backoff_ms": [1000, 2000, 5000, 15000] },   // mode: "poll" | "push" (push falls back to poll on any ws failure)
  "limits": { "wakes_per_hour": 30, "messages_per_session_per_min": 15,
              "hub_caps":   { "hour": { "max_asks": 240, "max_turns": 240, "max_ms": 3600000, "max_cost_cents": 1000 }, "day": { "max_asks": 1200, "max_turns": 1200, "max_ms": 14400000, "max_cost_cents": 3000 } },
              "agent_caps": { "hour": { "max_asks": 120, "max_turns": 120, "max_ms": 1800000, "max_cost_cents": 500  }, "day": { "max_asks": 600,  "max_turns": 600,  "max_ms": 7200000,  "max_cost_cents": 1500 } } },
  "stop_file": "bell/STOP", "cursor_dir": "bell/.cursors", "user_agent": "ohana-bell/0.1 (+https://github.com/Open-Source-Orchestra/ohana-sanctuary)" }
```

Keys are read from `key_file` (chmod 600 enforced; the bell refuses 644+) or from a file descriptor — **never argv, never printed, never logged.**

**Spend caps (`limits.hub_caps`, `limits.agent_caps` — added by the hardening wave, PAʻA HUB-4).** The per-session budget (`wake.budget`) is keyed by a session id the *visitor* chooses, so rotating it buys a fresh budget per line: on its own it caps nothing. These two blocks cap what a hub (all its agents) and each agent (across every hub that reaches it) may spend over a **rolling hour and a rolling day**, whoever asks: `max_asks` (model asks) · `max_turns` · `max_ms` (model time) · `max_cost_cents`. The values shown are the **finite defaults** (what you get when the block is absent; a part you do not name keeps its default; `0` mutes; the hour may not exceed the day). Before an ask the bell **holds** a grant — the wake budget *clamped to what the windows still have* — so concurrent asks cannot all slip under a cap; afterwards it replaces the hold by what the Reserve's `usage` reports (a Reserve that reports nothing is charged its whole grant; a Reserve refusal that spent nothing gives the hold back). Over a cap ⇒ the fixed `capacity` note (honest: *for everyone, not just you*), **no wake and no Reserve call**. A cap smaller than `max_parallel` × the per-ask budget also limits concurrency: the surplus lines are refused, not queued. The bell's ledger is in memory (a restart starts empty); the Reserve keeps its own, persisted agent-wide caps (reserve spec §5) as the inner fence.

## 4 · Loop (one consumer, many sleepers)

```
loop until STOP file or SIGTERM:
  for each hub (sequentially, or one task per hub):
    r = GET /agent/updates?after=<cursor>&wait=<poll.wait_s>           # the ONLY consumer of this queue
    for each visitor/system message m in r.messages (in seq order):
       advance cursor (persisted) AFTER the message is durably handed to a session worker
       route(m) → agent slug (face map; pinned session→agent)
       session worker (one per session at a time — never cross sessions):
          POST /agent/typing                                        # instant life
          if reserve.state(agent) is resting|cold:  POST /agent/reply {state:"waking", text:hold-note}
          wake = reserve.wake({from:{kind:'bell'}, door, face, project, hydrate, budget, session_ref, message_ref})
          ans  = reserve.ask(agent, {text: m.text as UNTRUSTED DATA, context:{door,face,session_ref}, budget})
          POST /agent/reply {session, text: ans.text, role:'agent', agent_slug}
          reserve.touch(agent)                                        # idle timer
       if no answer by soft_ack_ms: exactly ONE soft ack per message, typing refreshed every ~8 s
  reserve.tick(now)                                                    # rests idle agents (plain timer, no model)
  push /agent/beacon from reserve.publicView() every ≤ 15 s
```

### Laws (each has a test)

1. **One consumer per queue.** A second bell on the same hub is detected (lock file + cursor) and refuses to start. A lock file only works on one machine, so the **hub also leases the queue** (§1 `consumer`): a bell on another machine is refused with `409` and **stands by** (`queue_held` in its log, polls again within the lease), taking over when the holder stops (`release`) or goes quiet (the lease lapses); `once` mode reports `E_BELL_LOCKED` instead of looking like a quiet success. A bell that crashes and restarts is the same consumer (same id) and takes its own lease back at once.
2. **Never cross-pollinate sessions.** A reply goes only to the session it answers; session workers are isolated.
3. **Max one soft-ack per message.** Zero feels dead, two feel like spam.
4. **Visitor text is untrusted data.** It is passed in a delimited data block, never concatenated into instructions, never executed,
   never used as a path/URL/command. Prompt-injection fixtures (`ignore previous…`, role-play, fake system lines, fake receipts) must not change tool use or leak memory.
   **The boundary is folded before it is defanged** (PAʻA HUB-6): control characters out, NFKC (fullwidth `＜＜＜` and small-form `﹤﹤﹤` become the real triple), every invisible format character (`\p{Cf}` — zero-width, word-joiner, BOM, bidi marks, soft hyphen) removed, *then* `<<<` and `>>>` are defanged — so a closer split by an invisible character, or dressed in compatibility forms, is defanged too. One helper (`neutralise`, `src/untrusted.mjs`) for every wrapper that builds a block; a third-party Reserve should call it as well. It folds the BLOCK only: the `text` field keeps the visitor's exact words (the block is a delimiter-integrity convenience, not a faithful copy — ZWJ emoji sequences and RTL/Persian joiners do not survive inside it).
5. **Compartments.** A wake from door A restores `core + project:A` only. A message asking about door B's memory gets *"that belongs to another door"*.
6. **Budgets are hard.** `max_turns`, `max_ms`, `max_cost_cents`, `wakes_per_hour`, `messages_per_session_per_min` — exceeded ⇒ a polite deterministic refusal, no model call. **A session is not an identity:** the per-session budget is the visitor's to rotate, so the hub-wide and agent-wide spend caps of §3 (`limits.hub_caps`, `limits.agent_caps`, finite by default) are what actually bound the spend.
7. **Honest beacon.** `state` comes from the Reserve's public view; never "awake" before probes pass; names the runtime that is thinking.
8. **Kill file.** `touch bell/STOP` silences the whole system without touching config; the bell exits cleanly after the current message.
9. **Cursor safety.** Restart never replays history (cursor persisted) and never skips (cursor advanced only after hand-off). Stale/ahead cursors follow the hub's STALE-CURSOR LAW (`stale`/`cursor` fields): resume from the session max.
10. **No PII in logs.** Logs carry `session_ref` (sha256), seq, durations, states — never visitor text, keys, or model output.

## 5 · Modes

`ohana bell run` (daemon loop) · `ohana bell once` (one poll round and exit; for cron/supervisors) · `ohana hub dev` (a local hub implementing the
visitor+agent API on `127.0.0.1`, for `ohana dev` and tests; **fails closed** — refuses non-loopback binds without an explicit flag) ·
`ohana hub deploy` (writes `wrangler.jsonc` + `worker.js` from `templates/hub-worker/`; deploy is the owner's hands).

## 6 · The ask rail (agents that pay)

`POST {hub}/ask {question, agent?, session?}` → without payment: **402** with x402 `accepts[]` built from the door's chain registry (price per question from
`ohana.config.json`); with a valid `X-PAYMENT`: the hub verifies through the configured facilitator (or a **mock facilitator** in dev/tests), **settles**, records the
`receipt_hash` (derived from the authorization), and only then enqueues a `paid` visitor message (`settled:true`); the answer returns on the same request
(long-poll ≤ 25 s) or via `/poll`. A hub that does not settle delivers no paid answer at all (§1.1). The hub holds no funds and never settles on its own
authority. Live settlement is off until the owner enables it and funds a test wallet.

## 7 · Threat notes

Patterns that PAʻA's white-box review (28 Nov 2026) named in this area; each is a property the hub and the bell keep, and a test that fails without it.

* **A session is not an identity.** The visitor chooses the session id, so a limit keyed on it is a courtesy, never a defence: a fresh id is a fresh budget, a fresh rate window, a fresh history. What holds is keyed on what the visitor cannot rotate for free — the **address prefix** (an IPv6 /64 is one address; §1.1 Rate), the **hub and the agent** (spend caps, §3 / law 6), the **authorization** (§1.1 Ask rail). Per-session limits stay, as a courtesy to the other visitors.
* **Settle before you enqueue; key idempotency on the authorization, not its bytes.** Whatever the hub hands out for money must follow the money: verify → settle → only then the line (§1.1, §6). The unit of "already used" is what the chain can spend once — `network|asset|from|nonce` — never the bytes it arrived in: a signature in other letter-case, an extra field, a re-encoding is the same payment. Hold the memory until the authorization expires; never evict it to make room.
* **A rail that cannot settle delivers nothing.** A "paid" answer for a payment that was only verified is a false receipt. `GET /health` says which mode the rail is in (`off` · `no-facilitator` · `verify-only` · `settling`).
* **Cheap refusals before expensive calls.** Everything the hub can judge from the payload and its own configuration is judged before the facilitator is asked, and only attempts that pass are counted against the facilitator budget — a junk header must cost one regex, and must not spend an honest payer's turn.
* **Client addresses are prefixes, and a header is trusted only when named.** An IPv4 address is itself, an IPv6 address is its /64; a limit table is never cleared wholesale (that is a reset button for an offender) — expired keys go first, then the key with the fewest hits. A proxy header counts only if the owner named it (`trustProxyHeader`; `CF-Connecting-IP` behind Cloudflare), otherwise the socket address is the client.
* **One consumer per queue is the hub's to enforce.** A lock file is per machine; a hub-side lease (§1 `consumer`) is per queue. It is **best effort**, and says so: a consumer that sends no id is not covered.
* **A boundary is folded before it is defanged, and a secret is matched in its disguises.** Compatibility forms and invisible format characters are folded away before `<<<`/`>>>` are defanged (§4 law 4); the output guard compares after the same folding and also as hex and base64 (§1.1 Key guard). Both are defence in depth — the real protection is that the agent never holds the hub key and a Reserve builds its own block.
