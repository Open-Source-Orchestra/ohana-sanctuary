<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->
<!-- SPDX-FileCopyrightText: 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana -->
# @ohana-sanctuary/bell — a bell, not an alarm clock

One free HTTP loop polls your hubs. A sleeping agent wakes **only when a real visitor rings**, answers, and rests again with a receipt.
Polling costs **zero model tokens** — there is no model call and no model-waking timer anywhere in this package. (The scar behind it: on 14 Aug 2026 a `*/2` cron on
twelve agents burned a month of quota in 55 minutes. One poller, many sleepers.) Contract: [`spec/bell-0.1.md`](../../spec/bell-0.1.md) · the Reserve it talks to: [`src/reserve-interface.md`](src/reserve-interface.md).

| piece | what it is |
|---|---|
| `src/bell.mjs` | `createBell({ reserve, …config })` → `run()` · `once()` · `stop()` — the loop and its ten laws |
| `src/hub-local.mjs` | `createHubLocal()` — the same hub semantics as the Worker, in Node, **loopback only**, for `ohana dev` and tests |
| `../../templates/hub-worker/` | the deployable Worker + Durable Object (the owner's hands deploy it) |
| `src/faces.mjs` · `beacon.mjs` · `limits.mjs` · `untrusted.mjs` · `state.mjs` · `lock.mjs` · `keyfile.mjs` · `config.mjs` · `log.mjs` | face routing · the honest beacon · budgets · the data block · persisted cursors · the one-consumer lock · 0600 key files · the strict config · PII-free logs |
| `src/ask-rail.mjs` | the x402 ask rail's logic, with an **injected** facilitator (mock only; no URL, no fetch) |
| `bin/bell.mjs` | `run` · `once` · `hub-dev` · `hub-init` (no secret ever in argv) |
| `test/` | the hub conformance suite, the bell's laws (each with a mutation twin), the injection corpus run, the Playwright proof with the real frames |

## The loop (spec §4), in one screen

```js
import { createBell } from '@ohana-sanctuary/bell';            // or ./src/index.mjs
const bell = createBell({ reserve, ...configFromBellConfigJson, baseDir });   // reserve: see src/reserve-interface.md
process.on('SIGTERM', () => bell.stop());
await bell.run();      // until `touch <stop_file>`, stop(), or SIGTERM — in-flight lines finish, then it exits cleanly
await bell.once();     // one poll round, every line finished, Reserve ticked, beacon pushed, exit  (cron / supervisors)
```

For each visitor line the bell: strips the totem prefix `🗿[face:k] ` and routes (`faces[k]` → agent; unknown → the hub's default; a session stays pinned to its first agent) ·
tells the hub "typing" at once · if the agent is not awake posts ONE hold-note (`state:"waking"`) · asks the Reserve to wake it for **this door only** (`core` + `project:<door>`) ·
asks it, with the visitor's words as **data** · posts the answer (idempotent via `reply_to`) · touches the Reserve's idle timer. If the answer is slow it posts exactly ONE soft-ack.

## The ten laws and the tests that hold them

| # | law | where | tests |
|---|---|---|---|
| 1 | one consumer per queue | `lock.mjs` (live holders are never displaced; a lost lock stops the bell) | `bell-lock-cursor` L1.* (+ mutation: two bells without a shared lock ARE caught) |
| 2 | never cross-pollinate sessions | per-session promise chains, `reply_to` | L2.* (6 concurrent sessions, fingerprints, mutation) |
| 3 | at most one soft-ack | one timer + flag + the hub's `reply_to` idempotency | `bell-flow` F05, conformance A22 |
| 4 | visitor text is untrusted data | `untrusted.mjs`: its own field + an unforgeable data block | `bell-injection`: **59 hostile lines in 15 classes** behave exactly like the control; a naive bell is caught |
| 5 | compartments | the door gate (one door at a time per agent) + `project:<door>` on every wake/ask | `bell-faces` CO1–CO4 (+ mutation) |
| 6 | budgets are hard | `limits.mjs` + `max_ms` deadline + usage check; refusals are fixed text | `bell-limits` B1–B10 (refusals make **no** Reserve call; mutation twins) |
| 7 | honest beacon | `beacon.mjs`: state from the Reserve's public view only | `bell-beacon` BE1–BE9 |
| 8 | kill file | `touch <stop_file>`: nothing new starts, in-flight lines finish, clean exit | L8.*, L9.8b |
| 9 | cursor safety | `state.mjs`: persisted low-watermark; stale hubs followed | L9.1–L9.8 (crash, out-of-order, swap, stale line) |
| 10 | no PII in logs | `log.mjs`: allow-listed fields, token-shaped values, errors by code | LO1–LO3, IN1 (whole-run scan of stdout/stderr/logs) |

## Honest limits (what this is not)

* **Not a security boundary against a hostile Reserve or runtime.** The bell keeps visitor text out of everything it controls (instructions, paths, URLs, commands, logs) and hands it over as data;
  what a model does with data is the runtime's job (`reserve spec §6`). The tests use a deterministic mock brain on purpose: any difference they find comes from the bell.
* **The hub tests prove HTTP semantics**, in Node. The Worker template runs here through a fake Durable Object; Cloudflare's own runtime (hibernation, real storage limits, input gates) is only proven by *your* deploy and the black-box tier of the same suite.
* **Push mode** (`poll.mode: "push"`, spec §1 `GET /agent/ws`) is designed, not built: the config value is accepted and the bell falls back to polling — exactly what the spec says it does on any WebSocket failure — and logs `mode_fallback` once.
* **Concurrent starts after a crash**: two bells started at the very same instant after a crash can race for a stale lock; the loser notices at its next heartbeat or state write and stops. Live holders are never displaced.
* `idle_rest_s` is parsed (spec §3) but the Reserve's own `policy.rest.idle_s` governs resting.
* **The ask rail pays before it answers, and says what it can do.** The hub verifies, **settles**, and only then enqueues the paid line; a hub that cannot settle (`ASK_SETTLE` off — the default) answers `402 "payment not settled"` and delivers nothing (`GET /health` → `ask`). Idempotency follows the authorization (`network|asset|from|nonce`), not the bytes. It speaks x402 **v2** and the EIP-3009 `exact` shape only.
* **One consumer per queue is enforced by the hub's lease — best effort.** A bell on another machine is refused (`409`) and stands by; a consumer that sends **no** id (an older bell, `curl`) is neither leased nor blocked.
* **A session is not an identity.** The bell's per-session budget is the visitor's to rotate; what bounds spend is `limits.hub_caps` / `limits.agent_caps` (finite defaults, spec §3) and, on the hub, the per-address-prefix and fair-share limits. The bell's spend windows are in memory (a restart starts them empty); the Reserve keeps its own persisted agent caps. See `docs/SECURITY-NOTES.md` for what is deliberately not fixed.

## Run the tests

```bash
cd packages/bell && npm test            # every test file, offline, loopback only (≈ 40 s without the browser file)
node --test test/hub-local.test.mjs     # the hub conformance suite against hub-local
node test/hub-conformance.mjs --base https://your-hub.example.org --key-file ./hub.key --origin https://your-door.example.org   # black-box, any hub
node --test test/frames-compat.test.mjs # the Playwright proof with the REAL frames: it takes the container-wide browser lock itself (/tmp/ohana-pw.lock) — do NOT wrap it in flock
```

Code **GPL-3.0-or-later**, words **CC BY-SA 4.0**. Credit: *Built on pit-chat-protocol by Open Source Orchestra: Shaka Lei Kaumaka & the AI ʻohana (https://opensourceorchestra.org)*. Machines wrote parts of this, and say so.
