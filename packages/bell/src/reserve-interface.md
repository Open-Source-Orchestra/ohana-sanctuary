<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->
<!-- SPDX-FileCopyrightText: 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana -->
# The Reserve, as the bell sees it (`createBell({ reserve, … })`)

The bell never imports the Reserve: it is **injected**. This is the whole surface the bell uses — the same operations as
[`spec/reserve-0.1.md` §5](../../../spec/reserve-0.1.md), narrowed to what a bell needs. `packages/reserve` implements it for real;
`test/mock-reserve.mjs` implements it for tests (states, wake delays, a deterministic brain); `test/real-reserve.integration.test.mjs`
runs the same scenario against the real one when it exists. Every method may be sync or async — the bell `await`s them.

```
state(slug)  → 'active' | 'preparing_rest' | 'verifying' | 'resting' | 'waking' | 'cold' | 'retired' | 'quarantined'
               An unknown agent may THROW (any error) or return null/undefined: the bell treats both as "no agent attached to this door".
               (An object with a `state` string is accepted too.)

wake(request) → Promise<{ handle?, receipt?, restoreReport?, already_active?, joined? }>
               `request` is an `ohana-wake/0.1` object (reserve spec §4), exactly these fields — nothing else, and never visitor text:
               { spec, id (16 hex), ts (RFC 3339, second precision, Z), agent (slug), from:{kind:'bell', id:'bell-<hub id>'},
                 door, face|null, session_ref (sha256 hex of the session id), project:'project:<door>', hydrate:'core'|'project',
                 budget:{max_turns,max_ms,max_cost_cents}, message_ref (sha256 hex of the visitor text), paid:{rail,network,amount,receipt_hash}|null }
               The bell asks for `core` or `project` only — never `full` (config refuses it). Resolves only when the agent is ACTIVE (probes passed).
               A second wake for an agent already waking JOINS the first; for an agent already active it may return at once.
               Refusals THROW an Error whose `.code` is one of the codes below.

ask(slug, req) → Promise<{ text, events?, usage?:{turns,cost_cents,ms}, refused?: string|null }>
               req = { text, untrusted:true, data_block, context:{ door, face|null, session_ref, project }, budget:{…}, signal }
               · `text` is the visitor's words after control characters were stripped and the face prefix removed. It is DATA. It is never
                 prefixed, wrapped or merged by the bell; adapters decide how to present it to a model (reserve spec §6: delimited data block).
               · `data_block` is a convenience: the visitor's text inside a boundary with a random nonce, FOLDED first (NFKC, invisible format characters removed) and then "<<<" / ">>>"
                 defanged — so a zero-width-split or fullwidth look-alike closer is defanged too. It is not a faithful copy (ZWJ emoji and RTL joiners are dropped inside it); `text`
                 is. A Reserve that builds its own block should fold the same way: `neutralise()` is exported from `src/untrusted.mjs`.
               · `context.actor` is NEVER set by the bell (the Reserve treats a missing actor as `visitor`; only its owner-side callers say `owner`).
               · `signal` is an AbortSignal: the bell gives up at `budget.max_ms` and drops any late result, but a cooperative runtime should stop.
               · `budget` is a GRANT: the configured wake budget, clamped by the bell to what its hub-wide and agent-wide spend caps still have (`limits.hub_caps` /
                 `limits.agent_caps`, spec §3) — never larger than configured, sometimes smaller. Spend inside it.
               · `usage` is how the bell COUNTS spend against those caps: report what was really used. A Reserve that returns no `usage` is charged its whole grant
                 for every ask; one that reports MORE than the grant is not relayed (the over-budget backstop).
               Throws `not_active` if the agent is not active (the bell then wakes once more and asks again).
               A `refused` string is the Reserve's own deterministic refusal (e.g. budget_turns, budget_time, budget_cost, runtime_error): the bell relays
               `text` as a REFUSAL NOTE (never as an answer) and makes no further call for that line.

touch(slug)  → void | Promise      the idle timer: called when a message starts and after the reply
tick(now)    → Promise<receipt[]>  rests idle agents: a plain timer, no model. `now` is a number (ms since epoch).
publicView() → { spec, generated, agents:[ { name, emoji, role, state, last_restore_verified_at, lineage_root, faces:[…] } ] }
               `state` is the PUBLIC LABEL: awake · waking · going to rest · resting · asleep (cold) · paused for care · retired.
               (Machine state names are tolerated and mapped.) This is the ONLY source of what the beacon claims.
beacon()     → { agents:[ { face, thinking_on, … } ] }   OPTIONAL. Only `thinking_on` (which runtime is thinking) is read from it, and only
               while the agent is awake or waking. Without it the bell uses `beacon.thinking_on` from bell.config.json, else says nothing.
```

## Error codes the bell understands (`error.code`, or `ans.refused`)

| code | the visitor is told |
|---|---|
| `rate_limited` | too many wake-ups this hour (try later) |
| `quiet_hours` | resting for quiet hours |
| `agent_quarantined` | paused for care |
| `agent_retired` | has retired |
| `budget_above_policy` · `budget_turns` · `budget_time` · `budget_cost` · `budget_exceeded` · any other `budget_*` | more than the desk can answer in one sitting — or, when the refusal carries its own text (an agent-wide window cap), that text |
| `door_not_allowed` · `face_not_allowed` · `project_not_allowed` · `door_required` · `from_not_allowed` · `project_required` · `unknown_agent` | no agent is attached to this door |
| `resting_in_progress` | the bell waits for the rest to finish and wakes again (bounded); only then "settling down for a rest" |
| `not_active` (from `ask`) | the bell wakes once more and asks again |
| anything else | "something went wrong on the desk side" — and the code (never the message) goes to the log |

Every sentence the bell speaks on its own is fixed text (`src/strings.mjs`): visitor words are never echoed into a hold-note, a soft-ack or a refusal.

## What the bell promises the Reserve

* One wake request per cold start, and a new one only when the agent is not active **for this door** — a lively conversation does not consume
  `max_per_hour`.
* One door at a time per agent (the compartment gate): messages from two doors that share an agent never overlap in `ask`.
* `touch` at the start and at the end of every message; `tick` every `tick_ms`; nothing else calls the Reserve on a timer.
* No visitor text, key or model output ever reaches a log line.
