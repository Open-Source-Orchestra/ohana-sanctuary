<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->
<!-- SPDX-FileCopyrightText: 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana -->
# hcs-anchor — every signed Reserve receipt, witnessed on Hedera

Every signed Reserve receipt (`rested` · `woke` · `drill` · …, `packages/reserve`) gets its hash anchored on a **Hedera Consensus Service** topic. Anyone reads it back from a public mirror node — **keyless** — and compares it with the signed chain. The envelope is one line of ASCII a judge can read on HashScan without any software of ours:

```
ohatag/0.1 rested sha256:393c88cd64df790457b5d54240b24bfe2dc30d99b117f637ed57afd1aefbf0eb
```

`kind` is the receipt type with every `_` written `-` (`anchorKindOf`: the grammar admits no underscore, so `forget_pending` is anchored as `forget-pending` — and a stranger verifying such a receipt in Python passes `--kind forget-pending`; after PAʻA's review of 23 Dec 2026, finding L4-1); the digest **is the receipt `id`** (`sha256` of the canonical receipt without `id`/`sig`, see `packages/reserve/src/receipts.mjs`), so the anchored string and the signed chain show the same 64 hex characters. At most 128 bytes. Byte-exact between Node (`src/envelope.mjs`) and Python (`verify/hcs_anchor.py`): both run the shared vectors in `spec/vectors/ohatag-v1.json`.

**What an anchor proves:** a byte string with this digest was submitted to this topic and the network agreed on its order at that consensus time — the timestamp is the network's, not ours. **What it does not prove:** who submitted it (that is the topic's submit key), that the file hashed today is the one that existed then, or that anyone still holds the payload. An anchor is a witness, not a backup, and not a substitute for the two copies the Reserve keeps.

## Where a judge clicks

| what | URL pattern |
|---|---|
| the topic on HashScan (the public explorer) | `https://hashscan.io/<network>/topic/<topicId>` · e.g. `https://hashscan.io/testnet/topic/0.0.1234` |
| the raw messages, JSON, keyless | `https://<network>.mirrornode.hedera.com/api/v1/topics/<topicId>/messages?limit=100&order=desc` |
| one message by sequence number | `https://<network>.mirrornode.hedera.com/api/v1/topics/<topicId>/messages/<sequence>` |

`<network>` is `testnet` or `mainnet`. The mirror-node REST API is documented at https://docs.hedera.com/api-reference/topics/list-topic-messages-by-id; the message body is base64 — decode it and you see the line above.

**A topic of the ʻohana exists on testnet since 5 Dec 2026:** `0.0.11738114` — https://hashscan.io/testnet/topic/0.0.11738114 (see "Evidence" below). Mainnet has never been written.

## Layout

```
src/envelope.mjs    the ohatag/0.1 line: buildAnchor · parseAnchor · receiptAnchor (stdlib)
src/readback.mjs    keyless mirror read: topicMessages · verifyAnchor · compareChain · hashscanTopicUrl (stdlib, global fetch)
src/operator.mjs    the operator (account id + key) from a 0600 file or an fd — never argv, never logs (law L2)
src/anchor.mjs      the WRITE half on @hiero-ledger/sdk (pinned): createTopic · submitAnchor; testnet by default; mainnet refused without two explicit signals
src/adapter.mjs     createHcsAnchors(...) — the Reserve's `anchors` adapter: anchor(receipt) (the write) + verify(receipt) (keyless, for the Reserve's tick)
bin/ohana-anchor.mjs    the CLI (below)
verify/hcs_anchor.py    the Python verifier (read half, stdlib only) + verify/tests (pytest row in tests/run-all.mjs)
spec/vectors/ohatag-v1.json   shared conformance vectors, run by both languages
test/*.test.mjs     offline; a loopback mirror that fails closed; a fake SDK that records what would be sent; mutation twins; live reads behind OHANA_LIVE=1
```

## Verdicts (read half)

`ANCHORED` · `AMBIGUOUS` (two anchors for one digest) · `NOT_FOUND` (the **whole** topic was read) · `NOT_FOUND_IN_WINDOW` (the page cap stopped the scan — the window's newest/oldest sequence is printed; a bounded scan is never reported as "not anchored", law L6) · `MIRRORS_DISAGREE` (a second mirror, `--second`, answered differently). An honest failure (mirror down, 403, non-JSON, a wrong shape) is an error, never a verdict. Exit codes (both languages): `0` anchored · `10` not found · `20` ambiguous · `30` honest failure.

Hedera's docs list no second keyless public mirror today; `--second` is for a mirror the owner runs. Recorded here rather than pretended away.

## CLI

```bash
node bin/ohana-anchor.mjs dry-run --receipt <receipts.jsonl>                         # the exact bytes for the LAST receipt of the file; no network, no key
node bin/ohana-anchor.mjs dry-run --sha256 <64 hex> --kind rested --topic 0.0.x --json
node bin/ohana-anchor.mjs verify  --topic 0.0.x --receipt <receipts.jsonl> [--network testnet] [--second <mirror>] [--max-pages 20] [--json]
node bin/ohana-anchor.mjs compare --topic 0.0.x --receipts <receipts.jsonl> --owner-pub <b64u>   # verify the signed chain against the key you NAME (law L22), then look every id up in one bounded read
python3 -I verify/hcs_anchor.py verify --topic 0.0.x --file receipt.json --kind rested --network testnet   # the same read, in Python, no SDK
```

Writes (`topic-create`, `anchor`) need the operator. Exit codes: `0` ok · `1` failed · `2` usage · `3` refused by a law (a key in argv, a loose key file, mainnet without the flags or without `--max-fee`, an operator file written for another network). Default network everywhere: **testnet** (except `preflight`, which reads mainnet unless told otherwise).

### Run it with the operator file (sysadmin's hands; the key never enters this repository)

The operator file is mode **0600**, two lines (a `#` comment line is fine; JSON with `account_id` / `private_key` / `key_type` works too):

| line | content |
|---|---|
| 1 | `ACCOUNT_ID=` followed by the funded testnet account id (`0.0.…`) |
| 2 | `PRIVATE_KEY=` followed by the key as hex: the raw 32 bytes, or a DER string starting with `30…` (a `0x` prefix is tolerated) |
| 3 (optional) | `KEY_TYPE=` `ecdsa` (default — the ʻohana's testnet accounts are ECDSA) · `ed25519` · `der` (auto-detected from the `30…` prefix) |


Then, from `packages/hcs-anchor` (after `npm install` here, once):

```bash
# 1 · check the plan, no network:
node bin/ohana-anchor.mjs topic-create --dry-run --operator-file /path/to/operator.env
# 2 · create the topic (once; keep the printed topic id — it goes into the Reserve's anchors config and this README's Evidence):
node bin/ohana-anchor.mjs topic-create --operator-file /path/to/operator.env --json
# 3 · dry-run the anchor of a receipt, then anchor it:
node bin/ohana-anchor.mjs anchor --dry-run --topic 0.0.<topic> --receipt /path/to/receipts/<slug>.jsonl --operator-file /path/to/operator.env
node bin/ohana-anchor.mjs anchor --topic 0.0.<topic> --receipt /path/to/receipts/<slug>.jsonl --operator-file /path/to/operator.env --json
# 4 · anyone, keyless, afterwards:
node bin/ohana-anchor.mjs verify --topic 0.0.<topic> --receipt /path/to/receipts/<slug>.jsonl
```

The topic is created with a **submit key** (only the operator may write into it) and **no admin key** (nobody — the ʻohana included — can alter or delete it afterwards). The operator pays the network's fee for its own messages in HBAR; nothing of anyone else's passes through anything of ours (law L1). Use `--operator-fd 3` with `3</path/to/operator.env` if you prefer not to name a path.

**Mainnet** is refused unless **both** `--network mainnet --i-mean-mainnet` and `OHANA_MAINNET=1` are present (laws L16/L19), and every mainnet write also needs `--max-fee <HBAR>`. No mainnet write has been made and none is made without the owner's specific bless.

### Mainnet: an account born from an ECDSA key (preflight, the operator file, the fee cap)

A Hedera mainnet account can be **auto-created** by sending HBAR to the EVM address of an ECDSA secp256k1 key: the network creates a **hollow** account (a number and the address as alias, no key yet), and **the sender pays the transfer and the account creation** ([auto account creation](https://docs.hedera.com/learn/core-concepts/accounts/auto-account-creation)). HashPack sends to EVM addresses ([HashPack](https://www.hashpack.app/post/using-evm-addresses-with-hashpack)); an exchange withdrawal to a `0x…` address was not verified — withdraw to a Hedera wallet first. The hollow account is **completed** by a transaction it pays and its ECDSA key signs ("Build any transaction, set the hollow account as the fee payer, and sign with the ECDSA key", [Account Model for EVM Developers](https://docs.hedera.com/evm/development/accounts)) — here that is the `topic-create`. The alternative, when someone with a funded account prefers it: an `AccountCreateTransaction` for the public key (\$0.05, paid by that account; [Create an account](https://docs.hedera.com/native/accounts/create)).

```bash
# keyless, any time — what the account is, what each write costs at the network's own exchange rate, in order, with the --max-fee to use:
node bin/ohana-anchor.mjs preflight --network mainnet --evm-address 0x<40 hex> [--anchors 4] [--json]   # or --account 0.0.<n>
#   exit 0 READY · 11 NOT_CREATED (nothing sent to the address yet) · 12 UNDERFUNDED · 13 REFUSED (deleted, or not an ECDSA account) · 30 mirror failure
OHANA_MAINNET=1 node bin/ohana-anchor.mjs topic-create --network mainnet --i-mean-mainnet --max-fee <HBAR> --operator-file /path/to/mainnet-operator.env --json
OHANA_MAINNET=1 node bin/ohana-anchor.mjs anchor --network mainnet --i-mean-mainnet --max-fee <HBAR> --topic 0.0.<topic> --receipt <receipts.jsonl> --operator-file /path/to/mainnet-operator.env --json
```

The mainnet operator file (0600) may leave `ACCOUNT_ID=` **empty** for an ECDSA key: `PRIVATE_KEY=0x<64 hex>` · `KEY_TYPE=ecdsa` · optional `EVM_ALIAS=0x…` (or `EVM_ADDRESS=`) · optional `NETWORK=mainnet`. Before anything is signed, the write half asks the public mirror (`GET /api/v1/accounts/<0x address>`) for the account and **refuses** when: no account exists yet · the key does not derive to `EVM_ALIAS` · a hollow account's address is not the key's · a complete account carries another key · the balance is below the fee cap · `NETWORK=` names another network. The payer is the account **number** from the mirror (the `0.0.<evm>` alias form is valid only in transfers and account queries). The fee cap (`--max-fee`, at most 10 HBAR) replaces the SDK's defaults (25 HBAR for a topic create, 2 HBAR otherwise).

Fees (HIP-1261 simple fees, [network fees](https://docs.hedera.com/networks/fees), read 5 Dec 2026; "All fees are subject to change"): the docs' table says ConsensusCreateTopic \$0.01 and ConsensusSubmitMessage \$0.0008; the **live** schedule, asked through the mirror's own estimator (`POST /api/v1/network/fees?mode=intrinsic` with our unsigned transactions, 5 Dec 2026 18:40Z, `test/fixtures/live/mainnet-fee-estimate.json`), prices **our** topic create (one submit key, KEYS extra with 0 included) at **\$0.02** and a 128-byte ohatag message at **\$0.00018904** (\$0.00017 + \$0.00000068 per byte above 100); the last 25 successful mainnet submits were charged \$0.00017 … \$0.0008 by size. `preflight` uses those live components, at the worse of the current and next published rate (`GET /api/v1/network/exchangerate`), and recommends a cap of three times the fee.

HashScan, mainnet: `https://hashscan.io/mainnet/topic/<topicId>` · `https://hashscan.io/mainnet/account/<accountId>` · `https://hashscan.io/mainnet/transaction/<consensus timestamp>` ([mirror nodes](https://docs.hedera.com/learn/core-concepts/mirror-nodes), [transactions](https://docs.hedera.com/learn/core-concepts/transactions/index)).

## The Reserve hook — the Reserve anchors by itself

```js
import { createReserve } from '../reserve/src/index.mjs';
import { createHcsAnchors } from '../hcs-anchor/src/index.mjs';
const reserve = createReserve({ ..., anchors: createHcsAnchors({ network: 'testnet', topic: '0.0.<topic>', operatorFile: '/path/to/operator.env' }) });
await reserve.setAnchorPolicy({ every: 'receipt' | 'rest' | 'daily' });   // optional; stored in the registry — the operator never is
```

Or from the Reserve's own CLI, no code: `reserve anchor --enable --every rest --network testnet --topic 0.0.<topic>` once, then `reserve rest|wake|tick|drill … --anchor-operator-file /path/to/operator.env` — the Reserve builds this adapter itself (lazily imported, so its core stays zero-dependency) and `reserve anchor --agent <slug>` prints the agent's anchor ledger.

On mainnet the adapter also needs `iMeanMainnet: true` (CLI `--i-mean-mainnet`), `OHANA_MAINNET=1` and `maxFee: '<HBAR>'` (`--max-fee`, the cap of each anchor) — it refuses at construction without them, so a misconfigured Reserve says so when it starts.

After every committed receipt the Reserve decides by its policy (`every`: every receipt · the rest receipts `rested · retired · forgotten · forget_pending · forget_cancelled`, the others riding along on the hash chain · one per UTC day) and calls `anchor(receipt)` → `{ network, topic, sequence, consensus_timestamp }`. Every attempt is a line in the agent's **anchor ledger** (`sanctuary/reserve/anchors/<slug>.jsonl`, append-only, *beside* the receipt chain — a receipt's bytes and hash never change because of an anchor; `state: pending → anchored | failed`, the error *code* only); the head's outcome is mirrored in the entry and the public view (`anchor: none | pending | anchored | failed`, `anchor_ref`). **The tick pays the debts** (under the agent's *anchor* lock, never its operation lock — a wake is never behind a network wait): a `failed` record is resubmitted, a `pending` left by a crash is settled by `verify(receipt)` first (keyless — the bytes may have landed) and resubmitted **only on an exact `NOT_FOUND` once the pending line is older than 120 s** (a lagging mirror never buys a duplicate line; anything else leaves it pending, said in the log), an `anchored` record gets the mirror's verdict written beside it — and is **re-read while the mirror says `NOT_FOUND` / `NOT_FOUND_IN_WINDOW`** (three re-reads at once, then a backoff doubling from one minute up to a day; `ANCHORED`, `AMBIGUOUS`, `MIRRORS_DISAGREE` end the reads); at most 3 per agent per tick, **failed → pending → unverified, least-tried first** (a record that keeps failing never eats every slot). A refusal of the receipt's shape by the envelope (`bad_kind · bad_sha256 · too_long · bad_receipt`) is `failed · terminal: true` — terminal, never retried, counted as `failed_terminal`. **Every anchorer call has a deadline** (`anchor.timeout_ms`, default 20 000; `reserve anchor --timeout-ms`): a hung SDK or mirror is `failed · anchor_timeout`, retried by the tick — a `rest()` never hangs on its witness. The Reserve's CLI builds the adapter with `readBack: { attempts: 1 }`; the result's `network / topic / sequence / consensus_timestamp` are checked field by field before they reach the entry; the SDK package and version that answered are logged once (`anchor_sdk`). (PAʻA's review of 23 Dec 2026: L4-1 … L4-9.) **A failure never blocks a receipt, a wake, a rest, a drill** — anchoring is evidence, not a gate — and **no receipt is ever issued because of an anchor** (`packages/reserve/test/anchor-policy.test.mjs`, mutation twins in `packages/reserve/test/mutation.test.mjs`). The operator file is read lazily at the initial anchor call. The consensus timestamp is read back from the public mirror after the submit (it lags a few seconds); when it has not caught up the entry says `anchored` with the sequence and a `null` timestamp — never an invented time — and the next tick fills it from the mirror.

## Dependency

`@hiero-ledger/sdk` **2.91.0** (Apache-2.0, pinned exactly in `package.json`) — the one runtime dependency this package is allowed, used only by `src/anchor.mjs` and loaded lazily; `npm install` inside this folder (`node_modules/` and the lockfile are ignored, see NOTICE). **Why this name (lane `hiero`, 23 Dec 2026):** Hedera's own documentation says, in the agent instructions at the top of https://docs.hedera.com/llms.txt (read 2026-12-23 04:40Z): *"For JavaScript, import from `@hiero-ledger/sdk`, not `@hashgraph/sdk`; new SDK releases ship as `@hiero-ledger/sdk`. The Java SDK keeps the `com.hedera.hashgraph:sdk` Maven coordinates. Verify the exact import against the docs."* The npm registry, read the same minute, agrees: `@hashgraph/sdk` stopped at **2.81.0** (last published 2026-03-13; it carries no npm `deprecated` flag — the registry metadata says nothing, the docs do), `@hiero-ledger/sdk` is at **2.91.0** (published 2026-11-09; 2.92.0-beta.1 on 2026-12-15). Both are one codebase — github.com/hiero-ledger/hiero-sdk-js, whose README says *"The project has been transferred from the https://github.com/hashgraph org … We are working actively on migrating the namespace fully to hiero."* — so the call shape is unchanged and the surface used here (`Client.forName` · `setOperator` · `PrivateKey.fromString{Der,ECDSA,ED25519}` · `TopicCreateTransaction` · `TopicMessageSubmitTransaction` · `getReceipt` · `Hbar.fromTinybars`) was probed on 2.91.0 before the import moved (`test/anchor.test.mjs`, "the real SDK"). From 5 to 23 Dec 2026 this package pinned `@hashgraph/sdk ^2.81.0`; an installed `@hashgraph/sdk` is still accepted as a **legacy fallback** (`loadSdkInfo().legacy === true`) so a fork that has it keeps working, and the owner's script may inject the module (`sdk:`). Everything else — the envelope, the read-back (the keyless `verify` included), the Reserve adapter, the CLI's `dry-run`/`verify`/`compare`, every test — is the Node standard library and runs without the SDK installed.

## Tests

```bash
node tests/run-all.mjs hcs-anchor                 # from the repository root: the Node files + the pytest row (verify/tests)
cd packages/hcs-anchor && npm test                # the same
OHANA_LIVE=1 node --test test/live.test.mjs       # keyless live reads: a public mainnet topic, the ʻohana's testnet account, the mainnet exchange rate, a hollow account's shape;
                                                  # OHANA_ANCHOR_TOPIC=0.0.x once a topic exists; OHANA_PREFLIGHT_EVM=0x… for the steward's public operator address
OHANA_LIVE=1 OHANA_ANCHOR_OPERATOR_FILE=/abs/0600/operator.env OHANA_ANCHOR_TOPIC=0.0.x node --test test/live-reserve.test.mjs
                                                  # TESTNET: a real Reserve (synthetic agent) anchors its own receipt and reads the verdict back keyless; OHANA_RECORD=1 saves the facts
```

Offline by default: the mirror is a loopback HTTP server that speaks the real REST shape and **fails closed** (403, non-JSON, a wrong shape, an unknown topic are all errors, as on the real mirror); the SDK is a fake that records exactly what would be sent; the Reserve hook runs against the real Reserve with a fake adapter. `test/mutation.test.mjs` breaks one enforcing line at a time in a throwaway copy (the kind grammar, the bounded-window verdict, fail-closed on non-200, the mainnet gate, the 0600 rule, "only an ohatag line is submitted", the Reserve's "a failing adapter never blocks a receipt") and proves the matching test then fails; `test/mutation-mainnet.test.mjs` does the same for the mainnet rules (the required `--max-fee`, a hollow account accepts only its own key, fees round up, a portal 404 is not "not created", the balance covers the cap, the 10 HBAR ceiling). `test/mainnet.test.mjs` also lets the **real** `@hiero-ledger/sdk` build and sign — never send — the TopicCreate a hollow account pays, and decodes the bytes: the payer is the resolved account number, the signature map carries the full 33-byte compressed key, the fee field is the cap, the submit key is the operator's, there is no admin key (skipped, declared, when the SDK is not installed). `test/fixtures/` holds a recorded page of a busy public mainnet topic (not ours) with the response's own consensus timestamps.

## Honest status

* **Proven offline:** the envelope (both languages, shared vectors — which caught a real divergence: Python's `$` matched before a trailing newline, so `"rested\n"` was a valid kind there; fixed with `\Z`), the read-back and its verdicts, the mainnet gate, the operator rules, the Reserve hook, the CLI, the SDK call shape against a fake.
* **Proven live, keyless:** mainnet mirror reads of a public topic (4 Dec and 5 Dec 2026); the 4 Dec evidence is in `verify/receipts/live-read-2026-12-04.json`.
* **Proven live, BY THE RESERVE ITSELF (23 Dec 2026, 04:53Z and 04:55Z; testnet; the same operator file, read lazily by the adapter, never printed):** a running Reserve rested a synthetic agent, submitted the ohatag line through this adapter on `@hiero-ledger/sdk` 2.91.0 (topic `0.0.11738114`, sequences 3 and 4), and its own `tick()` read `ANCHORED` back keyless; `verify/receipts/live-reserve-anchor-2026-12-23.json`.
* **Proven live, with the operator key (5 Dec 2026, 02:06Z; the key read from a 0600 file in the operator's vault and never printed):** `topic-create` and two `anchor` runs on **testnet**, then a keyless `verify` that read them back → `ANCHORED`. The record is `verify/receipts/live-anchor-2026-12-05.json`; the facts are under "Evidence" below. The receipts anchored are **synthetic** (the fixtures' chain), not a real agent's.
* **Proven offline (mainnet day, 5 Dec 2026 evening):** `preflight`, the payer resolution and its refusals, `--max-fee`, the vault's operator-file schema — against a fail-closed loopback mirror; the real SDK's signed TopicCreate bytes (built, never sent).
* **Proven live, keyless (5 Dec 2026, 18:3xZ):** the mainnet exchange rate, a hollow account's shape (`key: null`), an unknown address = 404 "Not found" → `NOT_CREATED`; recorded in `test/fixtures/live/` with the mirror's own timestamps.
* **Not executed:** completing a hollow account with our TopicCreate on a real network (documented by Hedera, bytes checked offline; it happens at the owner's go on mainnet day).
* **Never:** a mainnet write (refused by default, two signals + a fee cap needed, none given).

## Evidence

From `verify/receipts/live-anchor-2026-12-05.json` (recorded 2026-12-05T02:06:55Z). **Network: testnet. Mainnet: never written.** Nothing in this section is secret; the operator's key never left its vault.

| what | value |
|---|---|
| topic | `0.0.11738114` · submit key = the operator key (only the operator may write) · **no admin key** (nobody, the ʻohana included, can alter or delete it) |
| HashScan | https://hashscan.io/testnet/topic/0.0.11738114 |
| operator account | `0.0.11345896` (pays the network's fee for its own messages in HBAR; nothing of anyone else's passes through it) |
| `topic-create` transaction | `0.0.11345896@1796436326.794341235` · status `SUCCESS` · memo `ohatag/0.1 receipt anchors - Ohana Sanctuary (Open Source Orchestra)` |
| anchor 1 · sequence 1 | `ohatag/0.1 rested sha256:0ca9ec77778f40c235242a5ca1c23d8ffdae1450d9839a41fd9d91e24f816fd7` (89 bytes) · transaction `0.0.11345896@1796436336.676303421` · consensus `1796436342.897315572` · https://testnet.mirrornode.hedera.com/api/v1/topics/0.0.11738114/messages/1 |
| anchor 2 · sequence 2 | `ohatag/0.1 drill sha256:e43dc2069c21c1b6f0aa3c2d37e417911c0c7cf31ba8bd5d84a37f05c5b0f88b` (88 bytes) · transaction `0.0.11345896@1796436392.025443641` · consensus `1796436396.777005289` · https://testnet.mirrornode.hedera.com/api/v1/topics/0.0.11738114/messages/2 |
| keyless `verify` (sha256 `e43dc206…b0f88b`, kind `drill`) | verdict **`ANCHORED`** · scanned 2 messages, window not truncated (oldest 1, newest 2) · one anchor found at sequence 2, consensus `1796436396.777005289`, payer `0.0.11345896` |

Both anchors were made by the CLI (`ohana-anchor anchor`) from **synthetic** Reserve receipts (the fixtures' receipt chain). **Since 23 Dec 2026 the same topic also holds anchors a running Reserve wrote BY ITSELF** (lane `hiero`, no CLI, no hand): sequence **3** (consensus `1798001627.706024027`, `ohatag/0.1 rested sha256:b69b259a…`, run one — its record step tripped on a field name, so the facts of that one are on the mirror only) and sequence **4** (consensus `1798001720.962702781`, `ohatag/0.1 rested sha256:c426f11b…`), recorded with its keyless read-back in `verify/receipts/live-reserve-anchor-2026-12-23.json`: rest at 04:55:20Z → anchored 04:55:27Z → the Reserve's own tick read `ANCHORED` from the public mirror the same second and wrote it beside the chain. The agent was the synthetic "Aria" of the Reserve's test world, on `@hiero-ledger/sdk` 2.91.0. That is the point of a testnet run: the path is proven end to end with no real agent's memory anywhere near it. The verifier's own note stands: *an anchor proves the bytes existed at that consensus time; it does not prove authorship and it is not a backup of the payload.*

Re-read it yourself, keyless: `node bin/ohana-anchor.mjs verify --topic 0.0.11738114 --receipt <any receipts.jsonl>` — a receipt that was never anchored there answers `NOT_FOUND_IN_WINDOW`, never a verdict about an unscanned topic. Or decode the base64 `message` at the mirror URLs above and read the lines.

## Credit

Built on ʻOhana Sanctuary by Open Source Orchestra: Shaka Lei Kaumaka & the AI ʻohana (https://opensourceorchestra.org). This package was written by AI agents of the ʻohana — machines, and they say so. "Hedera", "HashScan" and "Hiero" belong to their owners; naming them describes compatibility, no endorsement is implied.
