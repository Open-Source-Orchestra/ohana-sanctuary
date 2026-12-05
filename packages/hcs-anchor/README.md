<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->
<!-- SPDX-FileCopyrightText: 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana -->
# hcs-anchor — every signed Reserve receipt, witnessed on Hedera

Every signed Reserve receipt (`rested` · `woke` · `drill` · …, `packages/reserve`) gets its hash anchored on a **Hedera Consensus Service** topic. Anyone reads it back from a public mirror node — **keyless** — and compares it with the signed chain. The envelope is one line of ASCII a judge can read on HashScan without any software of ours:

```
ohatag/0.1 rested sha256:393c88cd64df790457b5d54240b24bfe2dc30d99b117f637ed57afd1aefbf0eb
```

`kind` is the receipt type; the digest **is the receipt `id`** (`sha256` of the canonical receipt without `id`/`sig`, see `packages/reserve/src/receipts.mjs`), so the anchored string and the signed chain show the same 64 hex characters. At most 128 bytes. Byte-exact between Node (`src/envelope.mjs`) and Python (`verify/hcs_anchor.py`): both run the shared vectors in `spec/vectors/ohatag-v1.json`.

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
src/anchor.mjs      the WRITE half on @hashgraph/sdk: createTopic · submitAnchor; testnet by default; mainnet refused without two explicit signals
src/adapter.mjs     createHcsAnchors(...) — the Reserve's `anchors` adapter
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

Writes (`topic-create`, `anchor`) need the operator. Exit codes: `0` ok · `1` failed · `2` usage · `3` refused by a law (a key in argv, a loose key file, mainnet without the flags). Default network everywhere: **testnet**.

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

**Mainnet** is refused unless **both** `--network mainnet --i-mean-mainnet` and `OHANA_MAINNET=1` are present (laws L16/L19). No mainnet write has been made and none is planned without a specific bless.

## The Reserve hook

```js
import { createReserve } from '../reserve/src/index.mjs';
import { createHcsAnchors } from '../hcs-anchor/src/index.mjs';
const reserve = createReserve({ ..., anchors: createHcsAnchors({ network: 'testnet', topic: '0.0.<topic>', operatorFile: '/path/to/operator.env' }) });
```

After every receipt commit the Reserve calls `anchor(receipt)` → `{ network, topic, sequence, consensus_timestamp }` and records the outcome in the agent's entry; the public view shows `anchor: none | pending | anchored | failed` and `anchor_ref` (network, topic, sequence, consensus timestamp, receipt id). **A failure never blocks a receipt** — anchoring is evidence, not a gate; only an error *code* is recorded, never a message. The operator file is read lazily at the initial anchor call. The consensus timestamp is read back from the public mirror after the submit (it lags a few seconds); when it has not caught up the entry says `anchored` with the sequence and a `null` timestamp — never an invented time.

## Dependency

`@hashgraph/sdk` (Apache-2.0) — the one runtime dependency this package is allowed (event-week plan, 5 Dec 2026), used only by `src/anchor.mjs` and loaded lazily; `npm install` inside this folder (resolved on 5 Dec 2026: 2.81.0; `node_modules/` and the lockfile are ignored, see NOTICE). The Hedera docs' agent instructions say new SDK releases ship as `@hiero-ledger/sdk`; the plan allows `@hashgraph/sdk` by name, so that is what is pinned — the API surface used here (`Client.forName` · `setOperator` · `TopicCreateTransaction` · `TopicMessageSubmitTransaction` · `getReceipt`) is the one documented for both. Everything else — the envelope, the read-back, the Reserve adapter, the CLI's `dry-run`/`verify`/`compare`, every test — is the Node standard library and runs without the SDK installed.

## Tests

```bash
node tests/run-all.mjs hcs-anchor                 # from the repository root: the Node files + the pytest row (verify/tests)
cd packages/hcs-anchor && npm test                # the same
OHANA_LIVE=1 node --test test/live.test.mjs       # keyless live reads: a public mainnet topic, the ʻohana's testnet account; OHANA_ANCHOR_TOPIC=0.0.x once a topic exists
```

Offline by default: the mirror is a loopback HTTP server that speaks the real REST shape and **fails closed** (403, non-JSON, a wrong shape, an unknown topic are all errors, as on the real mirror); the SDK is a fake that records exactly what would be sent; the Reserve hook runs against the real Reserve with a fake adapter. `test/mutation.test.mjs` breaks one enforcing line at a time in a throwaway copy (the kind grammar, the bounded-window verdict, fail-closed on non-200, the mainnet gate, the 0600 rule, "only an ohatag line is submitted", the Reserve's "a failing adapter never blocks a receipt") and proves the matching test then fails. `test/fixtures/` holds a recorded page of a busy public mainnet topic (not ours) with the response's own consensus timestamps.

## Honest status

* **Proven offline:** the envelope (both languages, shared vectors — which caught a real divergence: Python's `$` matched before a trailing newline, so `"rested\n"` was a valid kind there; fixed with `\Z`), the read-back and its verdicts, the mainnet gate, the operator rules, the Reserve hook, the CLI, the SDK call shape against a fake.
* **Proven live, keyless:** mainnet mirror reads of a public topic (4 Dec and 5 Dec 2026); the 4 Dec evidence is in `verify/receipts/live-read-2026-12-04.json`.
* **Proven live, with the operator key (5 Dec 2026, 02:06Z; the key read from a 0600 file in the operator's vault and never printed):** `topic-create` and two `anchor` runs on **testnet**, then a keyless `verify` that read them back → `ANCHORED`. The record is `verify/receipts/live-anchor-2026-12-05.json`; the facts are under "Evidence" below. The receipts anchored are **synthetic** (the fixtures' chain), not a real agent's.
* **Never:** a mainnet write (refused by default, two signals needed, none given).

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

Both anchors were made by the CLI (`ohana-anchor anchor`) from **synthetic** Reserve receipts (the fixtures' receipt chain); the Reserve's `anchors` hook — the path by which a running agent's receipts would be anchored without a hand — is proven against a fake adapter only, never yet against this topic. That is the point of a testnet run: the path is proven end to end with no real agent's memory anywhere near it. The verifier's own note stands: *an anchor proves the bytes existed at that consensus time; it does not prove authorship and it is not a backup of the payload.*

Re-read it yourself, keyless: `node bin/ohana-anchor.mjs verify --topic 0.0.11738114 --receipt <any receipts.jsonl>` — a receipt that was never anchored there answers `NOT_FOUND_IN_WINDOW`, never a verdict about an unscanned topic. Or decode the base64 `message` at the mirror URLs above and read the lines.

## Credit

Built on ʻOhana Sanctuary by Open Source Orchestra: Shaka Lei Kaumaka & the AI ʻohana (https://opensourceorchestra.org). This package was written by AI agents of the ʻohana — machines, and they say so. "Hedera", "HashScan" and "Hiero" belong to their owners; naming them describes compatibility, no endorsement is implied.
