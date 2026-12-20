<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->
<!-- SPDX-FileCopyrightText: 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana -->
# `@ohana-sanctuary/reserve` — the ʻOhana Reserve

*Implements [`spec/reserve-0.1.md`](../../spec/reserve-0.1.md) on top of [`packages/capsule-core`](../capsule-core). Zero runtime dependencies, Node ≥ 22.18, ESM.*
Code GPL-3.0-or-later · words CC BY-SA 4.0 · built by Open Source Orchestra: Shaka Lei Kaumaka & the AI ʻohana. Machines wrote it, and we say so.

The Reserve is the **owner-side state machine** that decides when an agent is awake, asleep or on its way, and produces **signed evidence** for
every change. It does not think and never needs a model; it is a plain process that the bell calls.

> An agent is a soul, not a server. The agent's memory is an encrypted capsule; the Reserve moves it between a runtime and its copies, proves
> that it can be restored, and writes down what happened.

## The two-minute tour

```js
import { initKeys, createReserve, createFsStorage, createLocalRuntime } from './src/index.mjs';
import { scanForSecrets } from '../capsule-core/src/index.mjs';

const dir = '/abs/project';                                   // everything lives under <dir>/sanctuary/
const { ownerKeys, refKey } = await initKeys(dir);            // 0600 files; never overwrites; prints nothing secret
const reserve = createReserve({
  dir, ownerKeys, refKey,
  runtimes: { local: createLocalRuntime({ sandboxRoot: `${dir}/sanctuary/sandboxes`, scan: scanForSecrets }) },
  storage: [createFsStorage({ root: '/abs/copy-a' }), createFsStorage({ root: '/abs/copy-b' })],   // every capsule is written to ALL of them
});

await reserve.register({ slug: 'aria', name: 'Aria', emoji: '🌺', role: 'door steward', srcDir: '/abs/aria-pack', doors: ['example.org'], faces: ['aria'] });
const rested = await reserve.rest('aria', { approveReclaim: { scope: 'synthetic-sandbox' } });      // snapshot → 2 copies → clean-host drill → reclaim (owner-approved) → resting
const req = reserve.makeWakeRequest({ agent: 'aria', door: 'example.org', face: 'aria', project: 'project:example.org', hydrate: 'project', session: 'visitor-1' });
const { handle, receipt } = await reserve.wake(req);                                                  // fetches ONLY the chunks Core + this door's Project need
const reply = await reserve.ask('aria', { text: 'Who are you?', context: { door: 'example.org', session_ref: '<sha256 of the session>' } });
await reserve.tick();                                                                                 // rests idle agents — a timer, never a model
```

CLI (scripts and demos; secrets and text never travel in argv): `node bin/reserve.mjs <keys-init|status|public|rest|wake|ask|tick|drill> --dir <project> --storage fs:/abs/copy-a --storage fs:/abs/copy-b --agent aria …`
Exit codes: `0` ok · `1` the operation failed or was refused · `2` usage · `3` refused by a law (a secret in argv, loose key permissions, an unapproved reclaim).

## What lives where

```
<dir>/sanctuary/
  keys/                     owner-ed25519.pkcs8 · recovery-x25519.pkcs8 · ref.key (+ .pub files) — dir 0700, files 0600, never committed
  reserve/
    registry.json           the PRIVATE registry (atomic writes under a short lock); the public view is generated from it
    receipts/<slug>.jsonl   signed, hash-linked receipts, one chain per agent  (+ _canary.jsonl: canary evidence, signed by throwaway keys)
    log/reserve.log.jsonl   refusals, recoveries, degraded copies — never visitor text, never keys
    locks/<slug>.lock       O_EXCL lockfiles (pid + start identity)
    staging/                plaintext staging for a snapshot; removed right after, and by recovery if a process died
  sandboxes/<slug>/g0001/…  the live agent's files (a new generation per wake: a restore always goes into a CLEAN directory)
<storage adapters>          capsules/<agent_ref>/<seq>-<capsule_id>/{capsule.json, capsule.sig, manifest.enc, chunks/<hex>.chunk} — ciphertext only
```

## States (spec §1) and what a door may say

`active` "awake" · `preparing_rest`, `verifying` "going to rest" · `resting` "resting" · `waking` "waking" · `cold` "asleep (cold)" · `retired` · `quarantined` "paused for care".
`active` only after every probe passed; `resting` only after the clean-host drill passed; `last_restore_verified_at` only after a passing **restore** drill.
Two documented additions to the transition table: `active → waking` (failover replaces the runtime under an awake agent) and `waking → resting|cold`
(the refusal path: a wrong key leaves an agent exactly where it was). Every illegal transition is an error **and** a log line.

## Operations

| call | what it does |
|---|---|
| `register(spec)` | new agent from a pack (`srcDir`; its own probes must pass first) or adopt `{state:'resting', head:{capsule_id, seq}}` (a clean-host drill must pass first) |
| `state(slug)` · `get(slug)` · `list({publicOnly})` · `publicView()` · `beacon()` | reads (synchronous): the state string; the owner's private entry; the public view; the chip text with **which runtime is thinking** |
| `rest(slug, {approveReclaim})` | `preparing_rest` → handoff/tasks check → lineage + ledger check → stage (live sandbox ⊕ unrestored groups of the last capsule) → `createCapsule` → write **every** copy (header last) → re-read + deep-verify each → drill → (reclaim, only if approved) → `resting` + signed `rested` receipt. A failed drill = `rest_failed`, agent stays `active`, nothing reclaimed |
| `wake(request, {runtime})` | gates (door · face · project · hour limit · quiet hours · budget · hydration ceiling · signature) → lock/join → `waking` → restore **only the needed chunk files** from the first copy that works → probes → `active` / `quarantined` → signed `woke` receipt |
| `ask(slug, {text, context, budget, signal})` → `{text, events, refused, declined}` | only when awake; visitor text is DATA; hard budgets (turns · ms · cost per session); every reply carries the honest machine marker. `refused` = the Reserve's own deterministic refusal (`budget_turns` · `budget_time` · `budget_cost` · `runtime_error`; a bell shows it as a note); `declined` = the agent politely not answering (`unknown` · `owner_only` · `other_door`; that text IS the answer) |
| `touch(slug)` · `tick(now)` | the idle timer; `tick` rests agents idle > `policy.rest.idle_s` (plain timer, **no model, no reclaim**), backs off after a failed rest, cools `resting → cold` when configured |
| `drill(slug, {kind})` | `restore` (default, owner's key) · `ciphertext` (no key: header signature, every chunk hash, retrieval from each copy, provider runway) · `canary` (`drill(null, {kind:'canary'})`: the whole pipeline on a synthetic capsule with throwaway keys) |
| `failover(slug, {toRuntime, hydrate, project})` | the blackout button: graceful (rest first) when the runtime is healthy, otherwise restore from the last capsule and report how much growth it did not have |
| `quarantine` · `clear(slug,{to})` · `retire(slug,{approval})` · `cool` · `reclaim(slug,{approval})` | the owner's lifecycle verbs; each writes the receipt the spec names |
| `verifyChain(slug)` · `receipts(slug)` | verify the signed chain (gaps, forks, reordering, edited fields, wrong signer, truncated tail) |
| `recover()` | runs at start and on every `tick`: finishes what was durable, aborts what was not; **never starts a deletion** — it only finishes the removal of an approved, committed reclaim (the `.reclaim-<slug>-…` grave) and clears the pid-named drill/restore folders of dead processes; a live process's lock and folders are respected |
| `makeWakeRequest({...})` | builds an `ohana-wake/0.1` request; raw session/message strings are hashed and dropped |

## Policy and the wake gates

Per agent (`policy`, validated; unknown fields refused): `rest {idle_s, min_copies, reclaim: "owner-approved"|"never", cold_after_s}` and
`wake {allowed_from, allowed_doors, allowed_projects, allowed_from_keys, allowed_agents, max_per_hour, quiet_hours{start,end,tz_offset_min}, max_hydrate, over_budget: "refuse"|"clamp", budget{max_turns,max_ms,max_cost_cents}, agent_caps{hour,day}{max_turns,max_ms,max_cost_cents}}`.

* **Hydration is clamped**: a bell reaches `project` at most; only `from.kind: "owner"` may have `full`. The receipt shows `hydrate` and `hydrate_requested`.
* **Compartments**: a door may only wake its own `project:<door>` pack; a visitor's `ask` sees `core` plus that one pack — never another door's, never the owner's private memory.
* **Budgets are hard**: a wake above the policy is refused (`budget_above_policy`, or clamped with `over_budget: "clamp"`); an `ask` can lower its budget but never raise it (a malformed budget is `bad_ask`); once a session's turns / ms / cost are spent, further asks get a deterministic refusal and **no runtime call**.
* **A session is not an identity**: a visitor chooses the session id, so the per-session budget alone caps nothing. `agent_caps` count what the agent spent — turns, model time, cost — over a rolling hour and a rolling day, whoever asked (finite defaults; kept in the registry, so a restart does not reset them). Past a cap `ask` gives the same refusal (`budget_*`, plus `window: "hour"|"day"`) and does not call the runtime. A visitor's notes are limited too: 3 per session, 20 an hour, 200 kept per door.
* A wake request is a fixed shape; visitor content has nowhere to go in it (unknown fields are refused). Ids are good once. `remote` requests must be signed by a key registered for `remote` in `allowed_from_keys` and fresh (±5 min).
* **A signature authenticates a key, not a claim.** `allowed_from_keys` entries are `{ key, kind: "remote"|"bell"|"agent" }` (a bare key string means `remote`; one key, one role). A signed request must say the kind its key was registered for (`key_kind_mismatch`), and a signed `owner` request is always refused (`owner_not_signable`). An owner request is made by this process (`makeWakeRequest({ from: { kind: "owner", … } })`); the same fields arriving as parsed JSON or a copy are refused (`owner_not_in_process`).
* `from.kind` (except `owner`, see above) and `context.actor` are claims made by the **in-process** caller — the Reserve does not authenticate in-process callers. Network callers come through a signed request bound to a registered key. Anything that is not exactly `actor: "owner"` is a visitor.

## Receipts (`ohana-receipt/0.1`) and drills

`id = sha256(canonical(receipt without id,sig))`, `sig = Ed25519(owner key, "ohana-receipt/0.1/sig\n" ‖ canonical(receipt without sig))`, hash-linked per agent (`prev`, `seq`).
Types: `rested · rest_failed · woke · drill · failover · retired · quarantined · cleared`. Receipts hold adapter names, opaque `uri`s (a fingerprint of the root, not a host path),
hashes and counts — never plaintext memory, keys, visitor text or locations. A **state change and its receipt commit in one registry write** (`pending_receipt`), so a crash leaves a registry that
recovery can finish — never one that lies. Drill receipts say `drill.kind` (`restore | ciphertext | canary`); canary receipts are signed by the run's throwaway key and go to `receipts/_canary.jsonl`.
A `ciphertext` drill needs no decryption key (open a Reserve with `ownerKeysFrom({publicKey, secretKey, signOnly: true})`, or call `ciphertextDrill()` yourself); `canary` never touches any registered agent's key.

**Checking receipts yourself** (`verifyReceipt`, `verifyReceiptChain`, `verifyReceiptLines` for a whole file): pass the owner key you trust — `{ ownerPub }`, a 43-character base64url public key. A missing key (`no_trust_anchor`) or a value that is not a key (`bad_trust_anchor`: `null`, `""`, `0`, `{}`, a wrong length…) THROWS — the error's `class` is `owner-untrusted` — because a key that was lost must never read as "trust whoever signed it". A well-formed key that is not the signer's is an answer (`ok: false`, `signer_mismatch`). The verdict has `trusted: true` only when everything is consistent AND signed by the key you named. To check a receipt that can only vouch for itself (a canary's) leave `ownerPub` out and pass `{ allowSelfSigned: true }`: you get `trusted: false, self_signed: true` — never a trusted answer.

## Growth and lineage

`core/growth.jsonl` is a hash-chained ledger (`seq`, `prev` = sha-256 of the previous line) inside the agent's own state; it is restored at every hydration level, so growth chains across capsule versions.
It holds hashes and references, never the text of a fact. Events: `fact_learned` · `task_completed` · `proposal_received` (owner-added facts and approvals only; a visitor's "remember that…" becomes a **proposal** in `inbox/proposals.jsonl`
of that door's pack) · `skill_added` · `fork` · `consent_change` (derived at rest from the files). `core/fork.json` only ever appends (law L14): a shortened, reordered or renamed lineage is a `lineage_break` → `quarantined`.

A woken agent may hold only part of its memory, so a rest **carries forward** every group that was not restored (capsules are full snapshots in v0.1); files written outside the restored scope are added, a file that would shadow an unrestored one is a `merge_conflict`.

## Adapters

**Storage** `{ name, kind, describe(), place?(), put(path, bytes), get(path), has(path), list(prefix), uri(path), proof?(base) }` (`place() → { id, path? }` says where the copy REALLY lives; copies are counted per independent place, so two adapters on one directory are one copy) — paths are relative, `/`-separated, escape-proof; **there is no `delete()`**.
`proof(base)` (optional) → `{ ok, runway_days }` lets a ciphertext drill report a storage deal's remaining life. Shipped: `mem`, `fs` (atomic writes, symlink-proof), `counting` (records every `get`; forwards `place()` and `proof()`), `swarm` and `filecoin` (below).
**`swarm`** (`src/adapters/storage-swarm.mjs`, 5 Dec 2026, after Groka's Bee dev-node prototype and the ʻohana review's first consensus item) — a PUBLIC copy of the capsule's ciphertext objects on a Swarm Bee node, through two documented operations only (`POST /bytes` with the `swarm-postage-batch-id` header → `201 {reference}`, `GET /bytes/{reference}`; Bee API 8.2.1, https://docs.ethswarm.org/api/), with the standard `fetch` and zero dependencies. **The upload is the gate** (a Swarm copy cannot be taken down later): `put()` sends a byte only when the gate object says the agent's `artist_choice` is exactly `public` AND holds a consent record signed by the owner key (`signConsent()`, Ed25519 over the canonical record, `ohana-swarm-consent/0.1`) for THAT agent — anything else (`private`, no record, a record for another agent, a stranger's signature, one changed field) is `consent_required`; the Reserve then records the copy as `put_failed` and rests on the other copies. Only `capsules/<agent_ref>/…` paths are accepted (ciphertext only). Beside every Swarm reference (a BMT hash the node computes) the adapter keeps a **CIDv1 `raw` · sha2-256 · base32** of the same bytes (`src/cid.mjs`, written from https://specs.ipfs.tech/cid/ and the multiformats tables, no library), so a reader can check a fetched blob with `sha256sum`; `uri()` is `swarm:<reference>#<cid>`; `publicCopies()` / `describePublicCopies()` list them for a public view. Swarm is content-addressed, so the path → reference map is the adapter's `index` (the owner persists it; without it a copy is still on Swarm but cannot be named here). The owner supplies the postage batch; the adapter never buys, creates or deletes anything. Tests run against a loopback fake that speaks the real shapes and fails closed (wrong batch → 402, lost reference → 404, altered bytes → `integrity`); a real node is only touched with `OHANA_LIVE=1 OHANA_BEE_URL=… OHANA_BEE_BATCH=…` — **not run on any node so far**.
**`filecoin`** (`src/adapters/storage-filecoin.mjs`, 5 Dec 2026, lane `filecoin`; runbook `docs/STORAGE-FILECOIN.md`) — a copy of the capsule's ciphertext objects on Filecoin Onchain Cloud. The package stays zero-dependency: the adapter takes a Synapse-shaped `client` that the OWNER's script builds from `@filoz/synapse-sdk` and calls only `storage.upload(bytes, { copies? })`, `storage.download({ pieceCid })` and the read-only `payments.accountSummary()` (shapes read on 5 Dec 2026 from https://docs.filecoin.cloud/). **Calibration by default**; `mainnet` needs `allowMainnet: true` AND `OHANA_MAINNET=1` in the environment the owner hands in (`env`; the library reads no environment itself), checked again at every write, and the client must be on the chain the network names. **The upload is the gate:** the owner's live choice must be `ciphertext-copy` and a record `ohana-filecoin-consent/0.1`, signed by the owner key, must name this agent, `filecoin` and this chain — it says "a ciphertext copy may live on a public network" (so the private layer may go, encrypted), unlike the Swarm gate's `artist_choice: public`. Ciphertext paths only; no metadata sent (it is public on chain); objects under FOC's 127-byte minimum are zero-padded and come back exactly; every PieceCID must parse as a v2 PieceCID claiming the size sent AND equal the one we recompute from the bytes (`src/piece-cid.mjs` `pieceCidOf`, CommP, held to FRC-0069's own cases), and our sha-256 + CIDv1 `raw` sit beside it; `get()` re-hashes (`integrity`); the index (plain JSON, ids as strings) is the owner's to persist and is checked at start (`bad_index`); `place()` = `filecoin:<network>` (one network is one place); `proof()` reports the payer's runway in days; partial provider copies are recorded as `complete: false`, never hidden; no delete. Proven only against `test/helpers/fake-synapse.mjs` (fails closed: no approval, no funds, unknown piece, sizes) and in the §8 conformance matrix; `tools/filecoin-live.mjs` (the owner's live check, `OHANA_LIVE=1`) is written and **not run**. An adapter's `integrity` refusal is now a tampered copy for the Reserve (`copy-integrity` → quarantine when no copy is good), for `swarm` too.
**`object` + cloud drivers** (`src/adapters/storage-object.mjs` + `src/adapters/drivers/{s3,gdrive,notion,fileverse}.mjs`, registry `src/adapters/providers.json`, 20 Dec 2026, lane `cloud-storage`; runbook `docs/STORAGE-CLOUD.md`) — the owner's OWN cloud as the HOME third of the Memory-in-Thirds design: "google, notion, fileverse, or aws or all of them — and we can keep adding". ONE adapter carries every rule; a provider is a thin driver `{ kind, exposure, describe(), place(), putObject(key, bytes) → { ref }, getObject(ref) → bytes | null, headObject?, listObjects?, isRef?, limits: { maxBytes } }` plus a registry row and a fake (`test/providers.test.mjs` holds the three together). **The upload is the gate:** the owner's live `choice` must be `ciphertext-copy` and a record `ohana-cloud-consent/0.1` (scope `cloud-ciphertext-copy`), signed by the owner key, must name this agent, this provider kind, this **account** (`place()`: bucket · folder · page · portal) and this **exposure** — `private-cloud` (S3 · Drive · Notion: the owner's account) or `public-network` (Fileverse: a public pin — then `artist_choice: public` is required too, the swarm rule). Ciphertext paths only; `env.OHANA_CLOUD_PAUSED === '1'` (an env object the owner hands in) pauses every put; the driver's `maxBytes` is enforced before any request; the index `{ [path]: { ref, sha256, cid, bytes } }` is the owner's JSON, checked at start (`bad_index`, the provider's own id shape included); `get()` re-hashes (`integrity`); `uri()` = `<kind>:<ref>#<cid>`; no delete. Drivers: **`s3`** — AWS SigV4 in node:crypto held to AWS's own published vectors, PutObject/GetObject/HeadObject/ListObjectsV2, path-style or virtual-host, `If-None-Match: *` write-once with a same-bytes HEAD (idempotent re-put; B2 answers 501 → `writeOnce: false`), payload always signed, credentials an injected object from the owner's 0600 file; **`gdrive`** — Drive API v3 multipart upload (≤ 5 MB), `files.get?alt=media`, `files.list`, bearer token from an injected `tokenProvider()` asked at every request and never stored, scope `drive.file`; **`notion`** — one child page per object, the ciphertext as base64 in `code` blocks within Notion's limits (2,000 characters a piece, 100 a block, 500 KB a request), read back through the blocks API on the configured origin (the File Upload API is documented as secondary and not built: unsupported types + a one-hour URL on another host); **`fileverse`** — the owner's `@fileverse/agents` Agent injected (Synapse pattern) + the owner's IPFS gateway origin: `create(bytes)` + `getFile(fileId)` → ref `<portal>/<fileId>/<cid>`, read back by ONE GET of `/ipfs/<cid>` on that gateway; never `update`/`delete`/`unpin`; PUBLIC (a Pinata pin on public IPFS + a `FileType.PUBLIC` record on a Portal contract anyone can enumerate — an irrevocable public copy, like Swarm); sepolia by default, gnosis only behind `allowMainnet` + `OHANA_MAINNET=1` (a sponsored UserOperation is billed). Every driver speaks to the network through `drivers/http.mjs` alone (https, loopback http for the fakes, `redirect: 'manual'`, never a URL from data; every request raced against `AbortSignal.timeout(timeoutMs)` — a driver option, default 30 s — and every byte download refused `too_large` on its `content-length` before reading, streamed with a cap when there is none). After PAʻA's review of 20 Dec (GO-WITH-FIXES, all applied): the Fileverse record's `portal` is read as the SDK's portalData object (`.portalAddress`), "no such file" is only the contract's own answer, a Notion page whose code blocks are not canonical base64 is `integrity` (tamper → quarantine, never "missing"), an `s3` ref must be a storage path (no `.`/`..`), `gdrive`/`notion` `place()` carries the API host, the consent `ts` is documented as no-expiry-by-design with an optional `maxAgeDays` → `consent_expired`, and `tools/cloud-live.mjs` prints only scrubbed error names and never deploys a portal (`--check-only` calls no `setupStorage()`; a non-check run needs the owner's existing `creds/` file). Proven only against `test/helpers/fake-s3.mjs` (verifies SigV4; fails closed: wrong key 403, skew, 404, 412, 501), `fake-gdrive.mjs`, `fake-notion.mjs`, `fake-fileverse.mjs`, and in the §8 conformance matrix (`s3` column); `tools/cloud-live.mjs <provider>` (the owner's live check, `OHANA_LIVE=1` + a 0600 config) is written and **not run**.
**Runtime** `{ name, publicLabel, provision, start, ask, stop, reclaim, health, handoff? }`. Shipped: `local` (a directory + the deterministic brain), `openai` (any OpenAI-compatible server: loopback only unless the owner opts in; key from a 0600 file or a
NAMED environment variable; prices and budgets enforced; no tools; visitor text in a nonce-delimited data block, folded (NFKC, invisible characters out) BEFORE the delimiter is defanged; answer-only — it can never write memory),
`taurus` (`src/runtimes/taurus.mjs`, 5 Dec 2026: the owner's OWN Taurus agent through their own account's `POST /api/agents/<id>/ask` — the same prompt and visitor block as `openai` handed over as one message; the adapter runs where the keys are; token from a 0600 file only; loopback unless opted in, https, private/metadata addresses refused, `redirect: 'manual'`; `401/403 → runtime_auth`, `402 → runtime_wallet`, other non-2xx → `runtime_http`, odd body → `runtime_bad_response`, hung → `timeout`; proven only against `test/helpers/fake-taurus.mjs`; beacon label `Taurus · <agent name>`).
**Presets** for `openai` (`src/runtimes/presets.json`, `preset: 'gemini' | 'xai' | 'ollama'`): a name fills in base URL, model id and static headers — nothing else (no network grant, no price, no key; `presets.test.mjs`); each records its source document and the day it was read. The runbook: `docs/RUNTIMES.md`.
**Anchors** (optional) `{ name, anchor(receipt) → { network, topic, sequence, consensus_timestamp } }` — after every receipt commit the receipt's hash is handed over (shipped: `packages/hcs-anchor`, a Hedera Consensus Service topic); the outcome is recorded in the entry and shown in the public view as `anchor: none | pending | anchored | failed` plus `anchor_ref` (network, topic, sequence, consensus timestamp, receipt id). A failure never blocks a receipt — anchoring is evidence, not a gate.
**The local brain** is an evidence engine, not a model and not a code executor: identity (SOUL.md · "I am a machine" · lineage), remembered facts (keyword retrieval over `memory/**/*.md` in the caller's scope), declarative skills, task state.
Skills are `skills/<name>/skill.json` (`"spec": "ohana-skill/0.1"`; `kind` `template` | `transform` | `lookup`; fixed ops; unknown anything ⇒ the whole skill is refused). **Restored files are data: nothing in a capsule is ever evaluated, imported or spawned.**

## Laws, and the test that keeps each

| law | where it is enforced | tests |
|---|---|---|
| L2 keys by file, never argv/logs/errors | `keys.mjs` (0600 refusal), CLI flag refusal, scrubber | `keys-cli.test.mjs` |
| L5 no AI decides deletion | reclaim needs an owner approval + ≥ max(2, min_copies) verified copies at independent places + a passing drill + a path inside the sandbox root; `tick` never passes an approval; recovery never deletes; storage has no delete | `lifecycle-policy`, `runtime-local`, `crash`, `lint` |
| L6 honest status | `active` after probes; verified time only from a restore drill; labels; no forbidden claims in any string | `lifecycle-*`, `drill-kinds`, `lint` |
| L7 machines say so | the Reserve appends the marker to every reply, refusals included | `lifecycle-policy`, `injection` |
| L11 visitor text is data | brain never writes for a visitor; delimited data block; effects whitelist | `brain`, `injection` (59 shared lines + 18 own, all three runtimes) |
| L13 any model, any server | one conformance suite over 3 runtimes × 3 storages (`fs` · `mem` · `filecoin` against a fake Synapse client) | `conformance` |
| L14 lineage is sacred | `fork.json` append-only check at every rest | `lifecycle-growth` |
| L18 synthetic until blessed | every agent in a test is invented in code; a guard greps for real data | `lint` |
| L21 forks pay themselves | no wallet or ENS name anywhere in the package | `lint` |

## Tests

```bash
node tests/run-all.mjs reserve                                   # from the repo root: discovers packages/reserve/test/*.test.mjs
cd packages/reserve && node --test --test-reporter=tap test/*.test.mjs     # the same files (npm test)
```
Offline (the only network is a mock server on `127.0.0.1`, ephemeral port); temp dirs under the system temp folder; about 10 s. Restart safety kills a child process with SIGKILL at 19 distinct failpoints (24 kill runs; `createReserve({ hooks: { at(name) } })` is a **test seam**: nothing in `src/` ever kills a process). `test/mutation.test.mjs` breaks one enforcing line at a time in a throwaway copy of `src/` and proves the matching safety property then fails (17 mutants).

## Known gaps (honest list)

* In-process callers are trusted (`from.kind`, `actor`); there is no cross-process authentication of a local bell — remote callers use signatures.
* Storage adapters shipped: `mem`, `fs`, `swarm` (proven against a loopback fake Bee only; no live node has been written to), `filecoin` (proven against an in-process fake Synapse client only; never run against calibration or mainnet; one on-chain commit per object, so a rest is slow on a real network — `docs/STORAGE-FILECOIN.md` §4), `object` with the drivers `s3` · `gdrive` · `notion` · `fileverse` (proven against loopback fakes and an in-process fake client only; never run against a real account — `docs/STORAGE-CLOUD.md`; Drive's resumable upload for objects over 5 MB and Notion's File Upload path are not built). `0g`, `vault` are designed in the spec, not built; runtimes `groka` and `openclaw` likewise (Grok is reached through the `xai` preset of `openai`, Ollama through the `ollama` preset); `taurus` is built but has never spoken to a real Taurus account (fake on loopback only); the Door Kit's configuration does not yet accept `adapter: "taurus"` or `preset:` (designed, `docs/RUNTIMES.md` §6).
* Canary and ciphertext drills leave their (tiny, ciphertext-only) objects in the owner's storage: adapters have no delete, by design.
* The wake rate limit counts the last 200 restore wakes (so `max_per_hour` is 0..200) and replay protection remembers every accepted request id for 24 h (the last 300 that did not restore, in `seen`); a stolen owner key defeats every gate.
* Sandbox access is descriptor-relative and **Linux only** (`/proc/self/fd`); another host is refused with `unsupported_platform` rather than served by racy path-based code. It costs about 2.5× the old path-based calls on sandbox-heavy work.
* The agent-wide caps lag a crash by at most 2 s and are not atomic across processes (one in-flight turn per process can overshoot); a patient stranger can still fill the visitor inbox at 20 notes an hour. What was fixed, what was left, and why: `docs/SECURITY-NOTES.md` (reserve), `spec/reserve-0.1.md` §11.
* The live runtime handle is per process; a second process re-attaches through `runtime.start()` (idempotent for the shipped runtimes).
