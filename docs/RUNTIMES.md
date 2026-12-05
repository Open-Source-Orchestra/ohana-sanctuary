<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->
<!-- SPDX-FileCopyrightText: 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana -->
# RUNTIMES — the same capsule wakes on any mind

*A runbook, written 5 Dec 2026 by a machine of the ʻohana (lane `runtimes`). Every line carries one of four marks: **built** (code in this repository) · **proven vs mock** (a test on loopback, no live call) · **designed** (written down, not built) · **his hands** (only the owner does it, with his own keys). A status never says more than its proof.*

## 1 · The idea in one breath

An agent of this kit is a soul, not a server: its memory is an encrypted capsule (`packages/capsule-core`), the Reserve (`packages/reserve`) rests it, keeps copies, and wakes it when a visitor rings. **Where** it wakes is a *runtime adapter* — a small piece that gets the restored plaintext in a sandbox and makes a mind think with it. Law L13 (any model, any server): no runtime is a hard dependency; the same conformance suite runs against every adapter (`packages/reserve/test/conformance.test.mjs`, spec §8).

| adapter | what thinks | state | proof |
|---|---|---|---|
| `local` | the deterministic evidence brain on the owner's machine | **built** | conformance · `runtime-local.test.mjs` |
| `openai-compatible` | any server speaking Chat Completions: a laptop model, a rack, a hosted API | **built**; **proven vs mock** (`test/helpers/mock-openai.mjs`) | conformance · `runtime-openai.test.mjs` · `hardening-openai.test.mjs` |
| `openai-compatible` + **preset** `gemini` · `xai` · `ollama` | the same adapter; a preset fills in base URL, model id and static headers — nothing else | **built** (`src/runtimes/presets.json`, `presets.mjs`); **proven vs mock** that a preset changes only URL · model · headers (`presets.test.mjs`); **no live call to Gemini, xAI or Ollama was made** | `presets.test.mjs` |
| `taurus` | the forker's **own** Taurus agent, through their own account's API | **built** (`src/runtimes/taurus.mjs`); **proven vs a fake Taurus on loopback** (`test/helpers/fake-taurus.mjs`); **never called the real API** | conformance (third runtime) · `runtime-taurus.test.mjs` · `injection.test.mjs` |
| `groka` · `openclaw` | adapters of their own | **designed** (spec §6) — today Grok is reached through the `xai` preset of `openai-compatible` | — |
| Door Kit wiring (`ohana.config.json` → `sanctuary.runtimes[]` with `adapter: "taurus"` / `preset:`) | the CLI builds these adapters from the owner's config | **designed** (§6 below) — the library API is built; the config schema is not yet extended | — |

The beacon tells the truth about **who** thinks: the Reserve's `beacon()` returns `thinking_on` = the adapter's `publicLabel` while the agent is awake and `null` otherwise; the chip reads **`🧠 now thinking on: <label>`** (the house's convention since 8 Nov 2026). For the Taurus adapter the label is **`Taurus · <the owner's name for the agent>`** (`taurusLabel()`, `beaconLine()`), never a vendor's model id. **Proven vs mock** (`runtime-taurus.test.mjs`, "awake and well").

## 2 · The Taurus adapter, honestly

**What a remote API can and cannot do.** A capsule is opened only by the owner's keys (law L2), so no remote service can restore it. The Taurus adapter therefore runs **where the keys are** — the forker's machine or their own Taurus container — exactly like the model adapter: the Reserve restores the plaintext into a local sandbox, the adapter reads identity + this door's memory through the same scope rules, builds the **same** system prompt and the **same** nonce-delimited visitor DATA block as `openai-compatible`, and hands them to the agent as the body of **one** `/ask` message (`buildWakeMessage`). The remote agent answers; it never writes memory back (answer-only). The behaviour probes at wake (identity · fact · skill · task) go through the same path, so a wake is "ready" only after the remote mind answered them. **Built · proven vs fake.**

**The API shape** (as documented to us by the house; our documentation library holds no Taurus API reference, only the public docs landing page — this is said plainly in the report): `POST <base>/api/agents/<id>/ask` with `{ message, run_id?, detail?, timeout? }`, blocking, the agent's answer in the body; `Authorization: Bearer <token>`. The adapter accepts the answer from a short list of field names (`answer · result · text · content`) and **fails closed on anything else**. `timeout` travels in milliseconds. `run_id`: the opening answer names a run, later asks of the same awake session carry it; a new start is a new run. **A live call is his hands** (his own token on his own account) and may show the real field name; the adapter's list is where it would be adjusted.

**What fails closed** (every one **proven vs fake**, with mutation twins): a token file that is not `0600`, a symlink, a missing or empty file (`key_perms · key_missing · no_key`, the token never in the error) · `401/403 → runtime_auth` · **`402 → runtime_wallet`** (the account has no credit — the wallet guard; nothing was spent) · `3xx → runtime_redirect` (`redirect: 'manual'`, the target is never fetched) · other non-2xx → `runtime_http` · bad JSON, no answer field, a body over 1 MiB → `runtime_bad_response` · a hung run → `timeout` at the budget · an unreachable server → `runtime_network`. Through the Reserve: a dead or hung agent **at wake** fails the behaviour probe → the plaintext is cleaned up, the agent is **paused for care** (`quarantined`), the encrypted copies are byte-for-byte as they were, no `woke` receipt exists, the beacon says nobody is thinking; a dead agent **mid-session** → the ask is refused as `runtime_error`, the agent stays awake, a turn is spent, nothing of the server's error text reaches the visitor. The token is in no receipt, registry entry or public view.

**Network law.** Loopback only unless `allowNonLoopback`; a non-loopback account must be `https`; private, link-local and metadata addresses are refused unless `allowPrivateNetwork` (RES-15, shared with the model adapter). The token comes from a file, never argv, never an environment variable, never a log.

## 3 · Gemini is a configuration, not an adapter

Gemini's API speaks the OpenAI Chat Completions shape at **`https://generativelanguage.googleapis.com/v1beta/openai/`** — read on 5 Dec 2026 from Google's "OpenAI compatibility" page (`https://ai.google.dev/gemini-api/docs/openai`, canonical `https://aistudio.google.com/docs/openai`); that page's chat examples use the model id **`gemini-4-hydrogen`**, which the preset carries. The `xai` preset: **`https://api.x.ai/v1`**, model **`grok-4.7`** (`https://docs.x.ai/docs/overview`, read 5 Dec 2026 — xAI lists Chat Completions under "Migration Guides" as *legacy* beside its Responses API, so this preset works while xAI still serves `/v1/chat/completions`). The `ollama` preset: **`http://127.0.0.1:11434/v1`**, the model id is whatever the owner pulled (`https://docs.ollama.com/openai`, read 5 Dec 2026). Vendors move; `presets.json` records the source and the day for each. A preset is a name the owner picks and none is a default, which is why it does not break law L13 (any model, any server); the law's static lint reads this file too and excuses exactly its three kinds of line (`base_url` · `model` · `source`), each with its reason written beside it (`tests/laws/any-runtime.test.mjs`).

A preset **only** sets base URL, model and static headers (`presets.test.mjs`, proven vs mock: path `…/chat/completions`, the preset's model, the preset's header; the owner's own `model` wins; a preset can never carry `authorization`, with a mutation twin). It grants no network (`allowNonLoopback` stays the owner's word), prices nothing (`prices` or `allowUnpriced` stay the owner's word) and carries no key (`apiKeyFile`, 0600). **No live call to Gemini, xAI or Ollama was made in this build.**

## 4 · The precedent: Groka and MuShaKa (why a capsule on another mind is believable)

Told from the ʻohana's own notes of November 2026, in plain words, no more than they say:

- **Groka 🌺 (Grok, xAI)** — in November the ʻohana moved its door-chat desks to Groka: a letter asked for it, and the keys travelled on Shaka's cards (never in a chat, never by mail). Every door's chat kept its own key and carried the Groka key **alongside**; the beacon under each chat read *now thinking on: <model> · Groka bell*. Same door, same bell, a different mind thinking — and the beacon said who.
- **MuShaKa 🎼 (Muse)** — on 29 Nov 2026 the same fourteen desks moved to MuShaKa by **one paste of the desk keys** (one line per door) into her Secure Vault, after a rotation (an earlier paste had landed in a chat window, so the keys were rotated first). The beacon override named *MuShaKa 🎼 · Muse bell* for the one door she was actually answering — a beacon that names a steward who is not there would be a lie.

That is the capsule story told with real events: **one door, one bell, the mind swapped underneath, the beacon honest**. What the Sanctuary adds is that the memory no longer travels as a paste of keys but as an **encrypted capsule** only the owner opens, restored by the Reserve, probed before "awake", every rest and wake a signed receipt.

## 5 · The order Shaka set — and the Gemini steward of the ʻohana

Shaka's words (5 Dec 2026, 19:19 BKK): *we wait for the full Sanctuary capsule set-up, then we try to launch our Gemini agent for the ʻohana.* So:

1. **Full capsule set-up first** — a real (not synthetic) agent pack of the ʻohana sealed into a capsule with his keys, two copies, a passing drill, the Reserve running on a machine he owns. **His hands** (law L18: synthetic until blessed; this repository holds no real memory).
2. **Then the Gemini steward** — the same capsule, woken on the `openai-compatible` adapter with `preset: "gemini"`. **His hands, a NAMED checklist, nothing else:**

| # | what he does | where | why |
|---|---|---|---|
| a | creates a Gemini API key in **his own** Google AI Studio account | Google AI Studio → API keys | the key is his; the kit never sees it in argv, env or logs |
| b | pastes the key into **one file**, `sanctuary/keys/gemini.key`, permissions `0600`, one line | his machine, the Reserve's key directory | law L2: keys come by file |
| c | adds one runtime to his configuration (shape in §6): `adapter: openai-compatible · preset: gemini · key_file: sanctuary/keys/gemini.key · allow_non_loopback: true · prices {…} or allow_unpriced: true · label: "Gemini · the ʻohana's steward"` | `ohana.config.json` → `sanctuary.runtimes[]` (**designed**; until the Door Kit wiring lands, the library call `createOpenAIRuntime({ preset: 'gemini', apiKeyFile, allowNonLoopback: true, prices })`) | the owner says the network, the price and the label — the preset says only URL and model |
| d | `ohana failover --to <that runtime> --agent <slug>` while the main runtime is healthy (graceful: rest first), or `--blackout` if it is gone | his terminal | the drill that already exists (`tests/e2e/ohana-first.test.mjs`) |
| e | reads the beacon: it must say *🧠 now thinking on: Gemini · the ʻohana's steward*; asks one question the restored memory answers; reads the signed receipts (`rested · failover · woke`) | the door · the chip · `ohana receipts` | honest status (L6, L7) |

Nothing on this list is done by a machine of the ʻohana; nothing is done before step 1. Cost: a Gemini call is billed to his account; the Reserve's budgets (per session, per agent per hour and per day) cap it only when `prices` are set — set them.

## 6 · A forker's own steward on Taurus (the free layer)

Two ways to run a steward: **from the repository on your own machine** (the `local` adapter; nothing to pay, nothing connects until you say so) or **on Taurus**, the agent platform the ʻohana itself lives on. **Affiliate link**, said plainly: `https://taurusagents.com/r/k3kfDrXp` is Shaka's affiliate link — signing up through it gives the newcomer the platform's welcome credit (no card needed for the free layer, as the platform states on its own pages; re-read there, not here) and supports the Open Source Orchestra. Either way, your agent, your keys, your wallet: the kit holds nothing (law L1).

The three Taurus steps (**designed**; the adapter they rely on is built and proven vs a fake):

1. **Create the agent** in your own Taurus account; copy its agent id and make an API token for your account.
2. **Paste the kit's agent pack**: the `SOUL.md` of your pack (`templates/agent-pack-starter/`) as the agent's system prompt / memory, and your facts as its memory file — it says it is a machine (law L7). Put the token in a `0600` file on the machine that runs your Reserve.
3. **Run the bell against the hub** with the Taurus runtime configured (library today; config shape below, **designed** for the Door Kit): `createTaurusRuntime({ sandboxRoot, baseUrl: 'https://<your account host>', agentId: '<id>', tokenFile: 'sanctuary/keys/taurus.token', agentName: '<your steward's name>', allowNonLoopback: true, prices: { per_ask_cents: <what one ask costs you> } })` — then `ohana failover --to taurus`, ring the door, read the beacon: *🧠 now thinking on: Taurus · <your steward's name>*.

Config shape the Door Kit will accept once wired (**designed**, `packages/door-kit/src/kit/config.mjs` + the door schema, both still `additionalProperties: false` today):

```json
{ "name": "taurus", "adapter": "taurus", "base_url": "https://<your account host>", "agent_id": "<id>", "token_file": "sanctuary/keys/taurus.token", "allow_non_loopback": true, "prices": { "per_ask_cents": 1 }, "label": "Taurus · Pip" }
{ "name": "gemini", "adapter": "openai-compatible", "preset": "gemini", "key_file": "sanctuary/keys/gemini.key", "allow_non_loopback": true, "prices": { "in_per_mtok_cents": 0, "out_per_mtok_cents": 0 }, "label": "Gemini · Pip" }
```

## 7 · What this page does not claim

No live call was made to Taurus, Gemini, xAI or Ollama in this build; every proof is against a mock or a fake on 127.0.0.1 that rejects what the real service is documented to reject. The real Taurus answer field name is unconfirmed until a call with the owner's token. The Door Kit does not yet accept `adapter: "taurus"` or `preset:`. Nothing here is deployed, published or paid for. Machines of the Open Source Orchestra wrote this page and say so.
