# `ohana-reserve/0.1` — the ʻOhana Reserve (lifecycle · registry · wake · receipts)

**Status:** draft v0.1 · 28 Nov 2026 · text CC BY-SA 4.0 · reference code GPL-3.0-or-later.
Depends on [`capsule-0.1.md`](capsule-0.1.md). Canonical JSON, `b64u`, `hex`, Ed25519 as defined there.

## 0 · What the Reserve is

The Reserve is the **owner-side state machine** that decides when an agent is awake, asleep, or on its way, and produces
**signed evidence** for every change. It does not think; it does not need a model; it runs as a plain process (the bell calls it).
Everything it does is reversible except reclamation — and reclamation is *owner-approved, drilled, and two-copy-backed*.

## 1 · States

| state | meaning | runtime exists? | public label |
|---|---|---|---|
| `active` | awake; a runtime holds the agent; probes passed | yes | "awake" |
| `preparing_rest` | holding/handing off tasks; no new wakes accepted | yes | "going to rest" |
| `verifying` | snapshot written; copies replicated; **clean-host restore drill** running | yes | "going to rest" |
| `resting` | ≥ `min_copies` verified copies (≥ 2 at independent places if the sandbox was reclaimed); drill passed; schedules off; sandbox reclaimed *if approved* | no | "resting" |
| `waking` | restoring into a clean runtime; probes pending | provisioning | "waking" |
| `cold` | resting + only archival copies remain; wake takes longer | no | "asleep (cold)" |
| `retired` | will not wake again; lineage and receipts remain | no | "retired" |
| `quarantined` | a drill/tamper/consent failure; **no wake, no rest** until the owner clears it | maybe | "paused for care" |
| `forgetting` | memory in thirds 0.2 (`spec/thirds-0.2.md` §3): the three key-holders signed a forget; the 30-day cooling period runs; **no wake**; any one holder may cancel | no | "being forgotten (cooling)" |
| `forgotten` | the agent's shred key was destroyed: the sealed bytes remain on public networks and are unreadable by anyone, including us; **terminal** | no | "forgotten" |

Allowed transitions (anything else is an error and is itself logged):

```
active ──rest──► preparing_rest ──snapshot──► verifying ──drill ok──► resting
   ▲                                              │ drill fails
   │                                              ▼
   └──probes ok── waking ◄──wake── resting     active (rest aborted; receipt type "rest_failed"; copies kept)
resting ─► cold ─► waking          any ─► quarantined ─(owner clears)─► resting|active
resting|cold ─► retired            retired is terminal
resting|cold ─► forgetting ─► forgotten     (3-of-3 signed · 30 days · key destroyed)   forgetting ─► resting|cold on a holder's cancel; forgotten is terminal
```

* A `rest` that fails the drill returns the agent to `active` with a `rest_failed` receipt; **nothing is reclaimed.**
* `waking` is a **lock**: a second wake request for the same agent joins the first (it does not restore twice).
* An agent is `active` **only after every manifest probe passes** (capsule §6). "Healthy" is never assumed.

## 2 · The registry (private) and the public view

`sanctuary/reserve/registry.json` (never committed, never served):

```json
{ "spec": "ohana-reserve/0.1", "owner_pub": "<b64u>", "agents": {
  "aria": {
    "slug": "aria", "name": "Aria", "emoji": "🌺", "role": "door steward", "agent_ref": "<b64u>",
    "state": "resting", "state_since": "2026-11-28T04:00:00Z",
    "faces": ["aria"], "doors": ["example.org"],
    "head": { "capsule_id": "<hex>", "seq": 3 },
    "storage": [ { "adapter": "fs", "root": "/…/copy-a" }, { "adapter": "fs", "root": "/…/copy-b" } ],
    "runtime": { "adapter": "local", "handle": null },
    "last_restore_verified_at": "2026-11-28T04:00:09Z",
    "lineage": ["shaka", "sysadmin", "aria"],
    "policy": {
      "rest": { "idle_s": 600, "min_copies": 2, "reclaim": "owner-approved" },
      "wake": { "allowed_from": ["bell", "owner"], "allowed_doors": ["example.org"], "max_per_hour": 30,
                "quiet_hours": null, "budget": { "max_turns": 6, "max_ms": 60000, "max_cost_cents": 50 },
                "agent_caps": { "hour": { "max_turns": 120, "max_ms": 1800000, "max_cost_cents": 100 },
                                "day": { "max_turns": 600, "max_ms": 7200000, "max_cost_cents": 300 } } }
    }
  } } }
```

**Public view** (`/.well-known/ohana-reserve.json`, safe to publish; generated, never hand-edited):
`{ spec, generated, agents: [ { name, emoji, role, state(public label), last_restore_verified_at, lineage_root, faces } ] }`.
It never contains: `agent_ref`, storage locations, policy, budgets, capsule ids, doors an agent serves privately, or task text.
`last_restore_verified_at` is only ever set by a **passing drill**.

## 3 · Receipts — `ohana-receipt/0.1`

```json
{ "spec": "ohana-receipt/0.1", "type": "rested", "agent_ref": "<b64u>", "seq": 4, "ts": "2026-11-28T04:00:10Z",
  "capsule_id": "<hex>", "capsule_seq": 3, "prev": "<receipt id | null>",
  "copies": [ { "adapter": "fs", "ok": true, "uri": "file:///…", "verified_sha256": "<hex of capsule.json>" } ],
  "drill": { "ok": true, "clean_host": "tmpdir", "files_total": 12, "files_restored": 12,
             "probes": [ { "id": "identity", "ok": true } ], "ms": 41 },
  "reclaim": { "approved_by": "owner", "scope": "synthetic-sandbox", "bytes": 52311 },
  "wake": null, "signer": "<b64u owner_pub>", "id": "<hex>", "sig": "<b64u>" }
```

* Types: `rested` · `rest_failed` · `woke` · `drill` · `failover` · `retired` · `quarantined` · `cleared` · `forget_pending` · `forget_cancelled` · `forgotten` (the last three: memory in thirds 0.2, `spec/thirds-0.2.md` §3).
* `id = hex(SHA256(canonical(receipt without id,sig)))`; `sig = b64u(Sign(sk, "ohana-receipt/0.1/sig\n" ‖ canonical(receipt without sig)))`.
* Receipts are **hash-linked per agent** (`prev`, `seq`); a gap or fork is detected by `verifyChain`.
* **A receipts file is one receipt per line and every line is the canonical encoding** of the receipt it parses to — the very bytes the `id` and `sig` cover. A verifier parses each line strictly (duplicate keys, floats, odd escapes refused) and requires `line == canonical(parse(line))`: a line that is not is not a receipt (`noncanonical_line`; `malformed_line` if it is not JSON at all). Otherwise two parsers can read two receipts under one signature (one parser keeps the last value of a duplicate key, another keeps the earlier one).
* **A verdict needs the owner key you trust** (`ownerPub`, REQUIRED): without it the embedded `signer` would be trusted and a receipt signed by any key would pass. Every exported verifier (`verifyReceipt`, `verifyReceiptChain`, `verifyReceiptLines`) THROWS — the error's `class` is `owner-untrusted`, as in capsule-core — when the key is missing (`no_trust_anchor`) and when it is given but is not an owner identity (`bad_trust_anchor`: `null`, `""`, `0`, `false`, `{}`, `[]`, a Buffer, a wrong length, anything that is neither 43 base64url characters (an Ed25519 key), nor an `owner_id` `"oid1:"` + 43 characters, nor the owner bundle `{ ed25519_pub, mldsa65_pub }` — capsule-0.2 §9, where the anchor is typed by its shape): a key that was lost, empty or mistyped is a mistake, never "anchor the chain to its own first signer" (RES-12b). A well-formed key that is not the signer's is an answer, not an error (`ok: false`, `signer_mismatch`). The one way without a key is to LEAVE `ownerPub` OUT and pass the boolean `allowSelfSigned: true` (nothing else counts) — for a receipt that can only vouch for itself, a canary's, signed by a throwaway key made for that run (§9): the verdict is then `trusted: false, self_signed: true` — `ok` may be true, `trusted` never — and a chain must still have ONE signer; the opt-out does not rescue a junk key. A verdict carries `trusted: true` only when the receipt, chain or file is consistent AND signed by the key you named.
* `woke` receipts carry `wake: { request_id, door, face, hydrate, project, runtime, paid? }` and **no visitor text** (only `session_ref` hashes).
* Receipts never contain plaintext memory, keys, locations beyond adapter name + an opaque `uri`, or visitor content.

## 4 · Wake request — `ohana-wake/0.1`

```json
{ "spec": "ohana-wake/0.1", "id": "<hex 16>", "ts": "…Z", "agent": "aria",
  "from": { "kind": "bell", "id": "bell-main" },
  "door": "example.org", "face": "aria", "session_ref": "<hex sha256(session)>",
  "project": "project:example.org", "hydrate": "project",
  "budget": { "max_turns": 6, "max_ms": 60000, "max_cost_cents": 50 },
  "message_ref": "<hex sha256(visitor text)>",
  "paid": null }
```

* `hydrate ∈ core | project | full`. The Reserve MUST clamp it to the agent's policy (`bell` may request at most `project`; only `owner` may request `full`).
* `from.kind`: `bell` (in-process, or signed by a key registered for `bell`), `owner` (made in-process by the Reserve's own `makeWakeRequest` — never signed, never parsed from data), `agent` (another agent, policy-gated;
  signed only by a key registered for `agent`), `remote` (MUST carry `sig` by a key registered for `remote`). `allowed_from_keys` entries are `{ "key": "<b64u>", "kind": "remote" | "bell" | "agent" }` (a bare key string means
  `remote`); a key has ONE role. **A signature authenticates a KEY, not what the sender claims:** the claimed `from.kind` MUST equal the key's registered role (`key_kind_mismatch`), and a request that carries a `sig` and
  says `owner` is refused whoever signed it (`owner_not_signable`); an unsigned `owner` request that is not the object this Reserve made is refused too (`owner_not_in_process`). The owner exemptions (§10) are for the in-process owner only.
* **Refuse** (and write a `wake_refused` line to the local log, not a receipt) when: agent `retired|quarantined`; door/face not in `allowed_doors`;
  `max_per_hour` exceeded; inside `quiet_hours` and not `owner`; budget above policy; or the request is malformed.
* Visitor content is never in the request; the bell passes it to the runtime separately as **untrusted data** (§6).

## 5 · Operations (the JS API; the CLI mirrors it)

```
reserve.register(agentSpec)                     → agent entry (state: active|resting)
reserve.state(slug) · reserve.list({publicOnly})
reserve.rest(slug, { approveReclaim?: {scope}, now? })      → receipt   // snapshot → replicate → drill → (reclaim?) → resting
reserve.wake(wakeRequest, { runtime? })                       → { handle, receipt, restoreReport }
reserve.ask(slug, {text, context, budget})                    → { text, events, refused, declined, usage, window? }   // only when active; tracks last_activity
reserve.tick(now)                                              → [receipt…]         // rests agents idle > policy.rest.idle_s; plain timer, no model
reserve.failover(slug, { toRuntime, hydrate, project })        → { handle, receipt }
reserve.drill(slug, { kind })                                 → receipt            // kind: "restore" (default; needs the owner's key, runs on the OWNER's side) | "ciphertext" (hashes, signature, retrieval, provider proofs, runway — safe for any host, no key)
reserve.publicView()                                           → public JSON (§2)
reserve.verifyChain(slug)                                      → { ok, errors }
```

**Rest algorithm** (`rest`): lock agent → `preparing_rest` (no new wakes; open tasks → `tasks/` handoff file written by the runtime or the
rest is refused with `tasks_open`) → collect growth events from the runtime → `createCapsule` from the runtime's sandbox → write to **every**
configured storage adapter → re-read each copy and verify header + deep-verify → **drill**: restore into a fresh temp dir with a *different
process-visible path* than the sandbox, run all probes → if `ok` and `copies_ok ≥ min_copies`: reclaim the sandbox **only if** the caller passed
`approveReclaim` (a human decision; the Reserve never decides deletion) **and** `copies_ok ≥ max(2, min_copies)` (a rest with one copy is allowed; a reclaim never is) → `resting`, `last_restore_verified_at = now` → signed `rested` receipt.

**Wake algorithm** (`wake`): validate request → policy gates → lock/join → `waking` → fetch **only the chunk files the hydration level needs** from
the first storage adapter that has them (falling back through the list; a missing/corrupt copy is logged and the next is tried) → restore into a
clean sandbox → run probes → `active` or `quarantined` (probe failure after a verified drill = alarm) → signed `woke` receipt.

## 6 · Adapters (interfaces — implementations are replaceable, the suite is the product)

**Storage** `{ name, put(path, bytes), get(path), has(path), list(prefix), uri(path), describe() }` and, optionally, `async place() → { id, path? }` (where the copy REALLY lives: the `fs` adapter returns the device:inode of the real root and
its real path). `copies_ok` counts **independent places**, never adapters: two adapters with one `id`, or one `path` inside the other, are one copy (a start-up refusal, `bad_config`, and a `copies_insufficient` if it happens later). Capsule objects live at
`capsules/<agent_ref>/<seq>-<capsule_id>/…`. Required: `mem` (tests), `fs`. Built in event week and proven against stand-ins only (never on a real
network): `swarm` (Bee HTTP `POST /bytes` direct, owner-signed consent gate) and `filecoin` (Synapse/FOC through an injected client, calibnet first).
Designed: `s3` (SigV4, any S3-compatible), `0g`, `vault` (the hosted service). A **counting adapter** is part of the conformance suite.

**Runtime** `{ name, provision({slug, dir}), start({slug, dir, hydrate, project}) → handle, ask(handle, {text, context, budget}) → {text, events, usage},
stop(handle), reclaim({slug, dir, approval}) → {bytes}, health(handle) }`. Required: `local` (a directory + a deterministic brain — offline tests and
the demo), `openai-compatible` (system = SOUL + hydrated memory; any model/server; key from env/file). Designed: `taurus` (Admin API), `groka`,
`openclaw`, `ollama`.

**Brain** (used by `local`): `answer({soul, facts, skills, tasks, message, context}) → {text, events}` — deterministic, rule-based, **no network**.
Its job is *evidence*: it answers from what was restored (identity, a remembered fact, a skill run, task state) so a successful restore is
observable behavior, not just matching bytes.

**Untrusted visitor text:** adapters wrap visitor text in a clearly delimited data block and the `local` brain never executes it; the
`openai-compatible` adapter states in the system prompt that the block is data. **The words are folded BEFORE the delimiter is defanged** (HUB-6): control characters out, NFKC (a fullwidth `＜＜＜` or
a small-form `﹤﹤﹤` becomes the real triple), every invisible format character (`\p{Cf}`: zero-width, word joiner, BOM, soft hyphen, bidi marks, tag characters) removed — then `<<<` and `>>>` become `‹‹‹` and `›››`. No spelling of the
delimiter survives inside the block, and the real closer carries a per-call nonce the visitor cannot know. It is the same fold as the bell's `neutralise()` (`packages/reserve/src/untrusted.mjs` is a copy held equal to it by a parity test;
neither package imports the other). It folds the BLOCK only: ZWJ emoji and RTL/Persian joiners are not kept inside it. Tools given to a woken agent are the minimum for the door.

## 7 · Beacon truth (what a door says)

A door's chip and the hub `models.json`-style beacon say one of: *awake · waking · resting · paused for care*, plus **which runtime is thinking**
("now thinking on: …"). A rest is never reported healthy before the drill; a wake is never reported ready before the probes. Honest labels are a
law, with tests.

## 8 · Conformance (every runtime/storage adapter must pass)

rest→wake round-trip at all three hydration levels · wrong key → refusal, state unchanged · tampered chunk → `quarantined` + alarm receipt ·
missing copy → falls through to the next copy · **only needed chunks fetched** · `waking` lock (two concurrent wakes = one restore) · rate limit
and budget refusals · reclaim refused without approval · reclaim never touches anything outside the sandbox root (path-escape fixtures) · receipts
verify and chain · public view leaks no private field (fuzzed against a list of private values) · restart safety (kill mid-rest → registry and
copies consistent, nothing reclaimed).

## 9 · Drill trust model (added 28 Nov 2026 after the cost/trust research)

"We cannot read your memory" must stay true while we sell *continuity assurance*. So drills come in two kinds and the receipts say which:

* **`ciphertext` drill** — verifies the signed header, every chunk hash, retrieval from each copy, provider proofs/renewal runway. Needs **no key**; a hosted service may run it on any real capsule.
* **`restore` drill** — decrypts and restores into a clean host and runs the probes. Needs the owner's key, so it runs **on the owner's side** (the kit/agent on a schedule). A service MAY run it only with a key the owner deliberately issues for that purpose (a `kid:"drill-<window>"` wrap added to a *new* capsule version — a key, once given, decrypts that capsule forever; there is no cryptographic "expiry", so we never claim one).
* **`canary` drills** — the service runs the **full** restore pipeline on its own **synthetic canary capsules** (keys it holds, fake agents) on every adapter and region, publishing the evidence. That proves *our* pipeline works without ever holding a customer key.
* A receipt's `drill.kind` ∈ `restore | ciphertext | canary`; `last_restore_verified_at` in the public view is set **only** by a passing `restore` drill (owner-side or owner-issued key), never by a ciphertext or canary drill.

## 10 · Implementation precisions (added 28 Nov 2026 by the Reserve builder, task S — normative for `packages/reserve`, each also in `docs/SPEC-NOTES.md`)

* **Transitions.** Besides the diagram: `active → waking` (only `failover()`: the runtime under an awake agent is replaced), `waking → resting|cold|active` (the refusal path — a wrong key,
  an unavailable capsule, an unknown project leave the agent exactly where it was, entry byte-identical) and `preparing_rest → active` (a rest refused with `tasks_open`).
  An illegal transition throws `illegal_transition` and writes a log line.
* **Receipts.** The receipt gains a `detail` object (or `null`), `drill.kind` (`restore | ciphertext | canary`), `drill.runway_days` (integer or `null`; ciphertext drills, when an adapter reports it) and, on a failed copy,
  `copies[].class` (`missing | integrity | put_failed | proof_failed`). `uri` is opaque: `fs:<12 hex of sha-256(root)>/<path>`, never a host path. A `woke` receipt carries `wake {request_id, door, face, hydrate, hydrate_requested?, project,
  runtime, session_ref, message_ref, budget, from, paid?, additive?}` and `detail.restore {files_total, files_restored, bytes_restored, skipped, probes, ms}`; a `failover` receipt adds `detail.failover {from_runtime, mode: graceful|blackout|wake,
  unsnapshotted_growth_events}`. **A state change and its signed receipt commit in ONE registry write** (`pending_receipt`); the receipt is then appended and the marker cleared, and recovery finishes that after a crash.
* **Wake request.** Exactly the §4 fields (unknown fields — in particular any visitor text — are refused). `from.kind: owner` is exempt from the door, face, project, quiet-hours and hourly gates; `agent` needs `policy.wake.allowed_agents`;
  `remote` needs `sig` by a key registered for `remote` in `allowed_from_keys` and a `ts` within ±5 min; request ids are single-use for 24 h — every ACCEPTED id is remembered, including a request that joined a wake in flight and one made to an agent that was already awake (the registry keeps the last 200 restore wakes in `wakes`, which is what `max_per_hour` counts, and the last 300 other accepted ids in `seen`; `max_per_hour` is therefore 0..200, and a stored larger value is read as 200, never as "no limit"). **Every request meets the gates (§4) before it may join a wake already in flight**; a joiner's result is its own (`{ handle, receipt: null, restoreReport: null, joined: true }`) — the leader's receipt and restore report name another visitor's request and are not shared. A door may only wake `project:<door>` unless `policy.wake.allowed_projects` lists the project. Non-owners are clamped
  to `policy.wake.max_hydrate` (`core` | `project`, default `project`). **Budget:** a request above the policy is refused (`budget_above_policy`); `policy.wake.over_budget: "clamp"` clamps instead. At `ask` time the budget is
  `min(ask, grant, policy)` and is cumulative per session (`session_ref`): turns, ms and cost; once spent the answer is a deterministic refusal and the runtime is not called. A malformed `ask` budget (not a finite,
  non-negative number) is `bad_ask`, never "no limit". **A session is not an identity** (the id is the visitor's to choose): `policy.wake.agent_caps` = `{ hour, day }` × `{ max_turns, max_ms, max_cost_cents }` count everything the agent spent,
  whoever asked (defaults 120 turns · 30 min of model time · 100 ¢ an hour, 600 · 2 h · 300 ¢ a day; `0` mutes turns/time, or forbids spending on a paid model; an entry written without them gets the defaults, never "no cap"). They roll in
  5-minute steps — a spend counts for the stated window and at most 5 minutes more, never less — are kept in the registry (`spend`, so a restart does not reset them; written at once after quiet and at most every 2 s in a burst, and by `close()`),
  count every attempted model call as a turn, answered or not, and hold a turn for every ask in flight so concurrent asks cannot all slip under the cap. Reaching one is the same deterministic refusal (`refused: "budget_turns" | "budget_time" | "budget_cost"`,
  plus `window: "hour" | "day"` and wording that says it is everyone's), the runtime is not called, and the runtime's own cost and time budget is cut to what the windows still allow. A successful `ask` returns `usage {turns, ms, cost_cents}` of that call
  (a model server's report can raise the count, never lower it).
* **Visitor proposals** (`project-packs/<door>/inbox/proposals.jsonl`; the only thing a visitor's words ever write). One JSON line each: `{ id, from: "visitor", session_ref, t, text_sha256, text | null, redacted | null, status: "pending" }`. **`session_ref` and
  `text_sha256` are `sha256:<64 hex>` strings, never a bare 64-hex value** — a scanner must not have to decide whether 64 hex characters are a digest or a key, whatever its tuning. The capsule scanner reads this file at every rest, so the brain scans the EXACT
  line it will write: words that would be flagged in that context are replaced by `null` + the rule name (the hash stays), and a line that is flagged even then is not kept. A stranger's note can never stop the agent from resting. Limits per door: 200 lines,
  3 per session, 20 per rolling hour; the oldest lines stay and the newest note is refused politely.
* **Rest from a partly hydrated sandbox** carries forward every group of the previous capsule that the sandbox did not hold (capsules are full snapshots in v0.1); new files outside the restored scope are added; a file that would shadow an unrestored one
  is a `merge_conflict` (the rest fails, the agent stays `active`). A wake always restores into a **new sandbox generation** (`sandboxes/<slug>/g000N`); `reclaim` removes the agent's whole sandbox folder, only with an approval
  `{ scope: "sandbox"|"synthetic-sandbox", by?: "owner" }`, ≥ `max(2, min_copies)` verified copies at independent places (`min_copies: 1` may rest, never reclaim: an approved rest with fewer is a plain rest whose receipt says `detail.reclaim_refused: "copies_insufficient"`, and `reclaim()` throws `reclaim_refused`) and a passing drill, and only inside the sandbox root (no symlink on the way). `tick` and recovery never reclaim.
* **Growth.** `core/growth.jsonl` (hash-chained: `seq`, `prev` = sha-256 of the previous line) travels in `core`; `growth` entries of a capsule are the ledger events since the previous capsule (with `seq`, `prev`). `fork.json` must only append (`lineage_break` ⇒ `quarantined`).
* **The sandbox is never reached by a name that was checked (RES-1).** Every walk, copy, read, write and removal of a sandbox, a grave, a staging or drill folder opens each directory once with `O_NOFOLLOW`, checks its device and inode, and does every child operation relative to that descriptor (`/proc/self/fd/<fd>/<name>`); names are raw bytes (a non-UTF-8 name can be removed), a mount point is never crossed, a link is unlinked and never followed. A host without `/proc/self/fd` is refused (`unsupported_platform`), never served by a path-based fallback. A symlink swapped in mid-walk can therefore no longer make a reclaim, a drill or a copy touch anything outside the sandbox.
* **Locks (RES-2).** A lock is judged stale only if its holder is verifiably gone (dead pid, or a different start time of that pid) or, when that cannot be known (another host), older than 5 minutes. Stealing is serialised behind `<lock>.steal` (`O_EXCL`, its own 30 s staleness) and removes only the very record that was judged stale (bytes and inode compared), so two processes can never hold one lock or lose a registry update.
* **Malformed input fails closed (RES-7, RES-10).** An `ask` budget field that is not a finite non-negative number is `bad_ask` (it used to make `Math.min` return `NaN` and switch the caps off). A slug is validated — and may not be a name every object inherits (`constructor`, `__proto__`…) — BEFORE any lock, folder or path is built; a traversal slug on any verb creates nothing anywhere.
* **Recovery after a crash leaves no plaintext behind (RES-9).** `recover()` never *starts* a deletion and never touches a sandbox that is still there; it finishes what an approved reclaim had begun — the sandbox is renamed to a grave `sandboxes/.reclaim-<slug>-<12 hex>` before a byte is removed, and recovery completes that removal BEFORE it writes the receipt, so the receipt's `reclaim.bytes` is true (if the removal cannot be finished the receipt says `reclaim: null`, `detail.reclaim_refused: "reclaim_interrupted"` and the next recovery retries) — and it removes the temp folders of dead processes. Decrypted drill and additive-restore folders are named `ohana-(drill|cdrill|canary|add)-<pid>-<6 chars>` and live under `reserve/tmp/` by default (`tmpDir` may override); only those of a pid that no longer exists are removed, never a link's target, never a live process's. A grave is respected while its agent's lock is held by a live process.
* **Registration filters a pack with the capsule engine's own built-in deny check** (`isBuiltinDenied`: case-insensitive, directory forms included — `Credentials.md`, `Secrets/…`, `.ENV`, `*.KEY.bak` never reach the sandbox), never with a copy of the list.
* **The `openai-compatible` runtime does not trust what the server says about itself (RES-8).** The response is read as a stream and cancelled past 1 MiB (`runtime_bad_response`); a `usage` count that is not a non-negative integer is replaced by the adapter's own estimate, a count below a quarter byte per token of what was sent/received is raised to that floor, and one above 10 M tokens is capped — a server's report can raise the spend, never lower it or make it negative. The Reserve counts a runtime's cost as `max(0, reported)` (≤ 10⁶ cents a call) for the session and the agent-wide windows alike. **Network (RES-15):** loopback only unless `allowNonLoopback` (then https only); even then a private, link-local, unique-local, CGNAT, IPv4-mapped or well-known-internal ADDRESS (`169.254.169.254`, `10/8`, `192.168/16`, `fd00::/8`, `metadata.google.internal`, `*.internal`, `*.local` …) is refused unless the owner also sets `allowPrivateNetwork`; a name that resolves to such an address is not checked (see `docs/SECURITY-NOTES.md`).
* **Adapters.** Storage adapters have no `delete()`; they may offer `proof(base) → {ok, runway_days}`. Runtimes expose `publicLabel` (what a beacon says is thinking), optionally `sandboxRoot` and `handoff(handle)`. The Reserve appends the honest machine marker to every reply.
* **Drills (§9) as built.** `restore` needs the owner's decryption credential; `ciphertext` needs none (a sign-only key bundle suffices); `canary` (`drill(null, {kind: "canary"})`) builds a synthetic capsule with keys made for that run, writes it to every adapter, deep-verifies each copy,
  restores at `core`, `project` and `full`, runs the probes and signs its receipt with the throwaway key; canary receipts live in `receipts/_canary.jsonl`, never in an agent's chain, and are checked with `allowSelfSigned: true` — a verdict that is `ok` and never `trusted` (§3).
* **Secrets never travel in argv or logs (RES-16).** The CLI refuses secret flags and names a stray positional argument by its position (`unexpected argument #3`), never by its text; the error/log scrubber covers every known secret of 4 characters or more.
* **Operations added to §5:** `get`, `touch`, `quarantine`, `clear`, `retire`, `cool`, `reclaim`, `recover`, `beacon`, `makeWakeRequest`; `state`, `list`, `publicView`, `beacon` are synchronous reads.
* **Designed, not implemented (28 Nov):** `home-offline` (the Home Mesh copy is unreachable: the Reserve must still wake from the other copies and say which copy was missing) and `phone-only` (restore from a single ciphertext copy carried on a phone + an explicit owner approval). Each needs its own fixtures (tailnet down, mount stale, machine asleep) and must **degrade to the remaining copies, never to "fine"**.

## 11 · Threat notes (added 28 Nov 2026 after PAʻA's white-box review of `ohana-reserve/0.1`; each is a rule, not only a fix in one function)

* **A session is not an identity.** A session id is chosen by the visitor (the bell takes it from the hub, the hub from the client), so a budget keyed by it caps nothing: rotating the id buys a fresh allowance and fills any queue the budget was meant to protect. Every limit that matters is therefore also kept per AGENT and over time — `agent_caps` (turns, model time, cost, per rolling hour and day) and the proposal limits (per session, per hour, per door) — counted whoever asks, persisted, and refused with no model call (§10).
* **Check-then-use-by-name is a race.** Code that checks a path (a directory? a link? inside the root?) and then opens, lists, copies or removes it by the same name can be handed another object in between by anyone who can write there — a leftover process of a runtime, a symlink swapped in mid-walk. The rule: open each directory once with `O_NOFOLLOW`, then do every child operation relative to that descriptor (`/proc/self/fd/<fd>/<name>`; a platform without it refuses to run), keep to one device, never resolve a name twice. No path of the Reserve walks, copies, reads, writes or removes a sandbox by a name it has already checked.
* **A signature authenticates a key, not a claim.** What a signed message says about its sender (`kind: "owner"`) is data until it is bound to what the key was registered for (§4). A signature never makes a request an owner request; the owner's requests are made in the owner's process and cannot arrive as data; a request meets every gate before it may join anything in flight; an accepted request id is good once.
* **Two names are not two places.** "N verified copies" means N independent places (§6): one directory behind two adapters, or one root inside another, is one copy, and a reclaim — the one act that cannot be taken back — needs at least two, whatever the policy says. A crash must not leave decrypted memory behind, and a receipt must not claim a removal that has not happened (§10).
* **Untrusted text inside a scanned record.** A visitor's words sit inside a line the capsule scanner reads at every rest. Scan the line that will be written, not the words alone, keep digests in a self-describing form (`sha256:<hex>`), and never let a stranger's note stop the agent from resting (§10).
* **A verdict needs a key you trust, and a line needs one reading.** Verifiers take the owner key as input and refuse — they do not guess — when it is missing or is not a key (a lost key must never read as "trust whoever signed it"); when they are told to go without, they say the verdict vouches only for itself (`trusted: false`); a receipt line is the canonical encoding of what it parses to, or it is not a receipt (§3).
* **Every caller of the in-process JS API is the owner.** `approveReclaim`, `retire`'s approval and the bare id of `from.kind: "agent"` are shapes, not proofs: the Reserve authenticates no in-process caller. Anything that is not in-process must arrive as a signed `ohana-wake/0.1` request bound to a registered key, or not at all. (`quiet_hours.tz_offset_min` is a fixed offset: an owner in a daylight-saving zone is an hour off for half the year.)
