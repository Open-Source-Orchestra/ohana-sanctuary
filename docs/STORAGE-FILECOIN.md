<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->
<!-- SPDX-FileCopyrightText: 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana -->
# STORAGE · `filecoin` — a ciphertext copy of the Reserve on Filecoin Onchain Cloud

*A runbook, written 5 Dec 2026 by a machine of the ʻohana (event-week lane `filecoin`). Marks: **built** (code in this repository) · **proven vs fake** (a test against an in-process fake, no live call) · **designed** (written down, not built) · **his hands** (only the owner does it, with his own keys and money). A status never says more than its proof.*

**State: built · tested offline against a fake Synapse client · never run against calibration or mainnet.** No wallet, key, faucet or signup was used to write it.

## 1 · What it is

`packages/reserve/src/adapters/storage-filecoin.mjs` (**built**, **proven vs fake**) is one more storage adapter of the Reserve (`spec/reserve-0.1.md` §6): when an agent rests, every object of its capsule — chunks, the encrypted manifest, the signed header, all ciphertext, encrypted by `capsule-core` before the adapter sees a byte — can also be written to [Filecoin Onchain Cloud](https://docs.filecoin.cloud/) (FOC), and a wake can restore from that copy alone.

* **Zero dependencies in the kit.** The adapter never imports the Synapse SDK. It takes a Synapse-shaped `client` that the owner's own script builds (`tools/filecoin-live.mjs` shows how) and calls exactly three things on it: `storage.upload(bytes, { copies? })`, `storage.download({ pieceCid })` and, for a ciphertext drill's runway, the read-only `payments.accountSummary()`. A test pins those three calls.
* **Calibration by default.** `network: 'calibration'` (chain 314159). `mainnet` (chain 314) needs `allowMainnet: true` **and** `OHANA_MAINNET=1` in the environment the owner hands in — the hcs-anchor double lock (laws L16/L19) — read again at every write; and the client must be on the chain the network names (`network_mismatch` otherwise).
* **Ciphertext only.** Paths `capsules/<agent_ref>/<seq>-<id>/…`; anything else is `ciphertext_only`.
* **No metadata on chain.** FOC data-set and piece metadata are public; the adapter sends none.
* **The upload is the gate** (§2). Every refusal happens before a byte leaves; a test counts zero calls at the fake.
* **No delete** (law L5, and the storage contract: adapters have no `delete()`). See §5 for what FOC itself offers the owner.

## 2 · Consent: what the owner's yes says (public layer, private layer)

A byte leaves only when **both** hold, read live at every `put`:

1. the owner's live choice for this agent is exactly `ciphertext-copy` (set it to `private` and the NEXT write stops — tested);
2. a consent record `ohana-filecoin-consent/0.1` / scope `filecoin-network-copy`, Ed25519-signed by the **owner key the Reserve trusts**, names this `agent_ref`, `network: "filecoin"`, this `chain` (`calibration` or `mainnet` — a calibration yes does not open mainnet) and `choice: "ciphertext-copy"`.

Refusals, one reason each: `choice_not_ciphertext_copy` · `owner_pub_missing` · `consent_record_missing` · `consent_record_malformed` · `consent_for_another_network` · `consent_for_another_chain` · `consent_for_another_agent` · `consent_not_ciphertext_copy` (a signed "private" is a signed no) · `consent_not_by_owner` · `consent_signature_invalid` · `agent_ref_missing`; and an object of another agent is refused whatever the record says.

**How this differs from the Swarm gate.** The `swarm` adapter asks for `artist_choice: public`: the ʻohana review of 5 Dec wanted only public memory on Swarm. This gate says something else, on purpose: *"a ciphertext copy of this agent's capsule may live on a public network."* So the **private layer** may go to Filecoin too — encrypted, with the owner's yes — and the **public layer** goes the same way (the Reserve stores capsules, and a capsule is ciphertext whatever its layer). What the owner accepts by saying yes: the ciphertext is public and anyone may copy it; it opens only with the owner's keys; lose every key and it never opens again; a copy someone already holds cannot be un-copied. The Swarm adapter's behaviour is unchanged in this lane; a shared `ohana-network-consent/0.2` is proposed in `docs/SPEC-NOTES.md`.

**What "it cannot be taken back" means since thirds v0.2 (21 Dec 2026).** This gate signs a CIPHERTEXT copy, so it needs no `no_takedown_ack` of its own — the public shelf's acknowledgement belongs to the `public` choice on Swarm and on the public-network cloud providers (Fileverse, a public git mirror), which carry `no_takedown_ack: true` inside the signed record or are refused. A Filecoin copy ends when its deal does (§5); until then, and on Swarm for as long as the network lives, on Storj for as long as it is paid, a FORGET does not remove it: forgetting is key destruction by all three key-holders after a 30-day cooling period (`spec/thirds-0.2.md` §3) — the sealed bytes remain and are unreadable by anyone, including us.

## 3 · The facts this rests on (read live on 5 Dec 2026; re-check before a real run)

| fact | source |
|---|---|
| SDK `@filoz/synapse-sdk` **3.2.0** (npm `latest`, published 3 Dec 2026), licence `Apache-2.0 OR MIT`, peer dependency `viem`; `Synapse.create({ account, chain, source })`, default chain = calibration | https://docs.filecoin.cloud/getting-started/ · https://registry.npmjs.org/@filoz/synapse-sdk/latest |
| `storage.upload(data, options)` → `{ pieceCid, size, complete, requestedCopies, copies[{ providerId, dataSetId, pieceId, role, retrievalUrl, isNewDataSet }], failedAttempts }`; throws only when NO copy committed (`StoreError`, `CommitError`); `complete` must be checked; ids are `bigint` | https://docs.filecoin.cloud/developer-guides/storage/upload-pipeline/ · reference `UploadResult`, `CopyResult` |
| default **2 copies**: the primary on an *endorsed* provider, secondaries on *approved* providers pulling SP-to-SP; each copy its own data set, payment rail and PDP proofs | same page · https://docs.filecoin.cloud/developer-guides/storage/storage-operations/ |
| `storage.download({ pieceCid })` → bytes from any provider holding the piece (the SDK checks the PieceCID; `DownloadPieceError` otherwise; a provider's non-2xx is `ProviderError.status`) | storage-operations · reference `DownloadPieceError` |
| size limits: **minimum 127 bytes**, **maximum 68,182,605,824 bytes** (`SIZE_CONSTANTS.MIN_UPLOAD_SIZE` / `MAX_UPLOAD_SIZE`) | https://docs.filecoin.cloud/developer-guides/synapse/ "Size Constraints" |
| PieceCID v2 (`bafkzcib…`): CIDv1 · `raw` · multihash `fr32-sha256-trunc254-padbintree` (0x1011) · digest = padding varint, height, 32-byte root; it embeds the data size | https://github.com/filecoin-project/FIPs/blob/master/FRCs/frc-0069.md (and its test cases) |
| chain ids: calibration 314159, mainnet 314 | https://docs.filecoin.cloud/resources/devnet/ |
| payment model: USDFC deposited into the owner's own Filecoin Pay account; FWSS approved once as operator; rails stream per 30-second epoch; a "month" is 30 days = 86,400 epochs; a **30-day lockup** must always be covered; FIL pays gas | https://docs.filecoin.cloud/cookbooks/payments-and-storage/ · .../developer-guides/payments/payment-operations/ |
| `storage.getUploadCosts({ pieceSizes })` → `{ ready, depositNeeded, needsFwssMaxApproval, rates, fees, lockups }`; `storage.prepare(...)` → `{ costs, transaction }`, `transaction.execute()`; only an unlimited FWSS approval counts as ready | https://docs.filecoin.cloud/developer-guides/storage/storage-costs/ |
| errors named by the SDK: `InsufficientAllowanceError`, `InsufficientAvailableFundsError`, `InvalidUploadSizeError`, `DownloadPieceError`, `NoEndorsedProviderError`, `UnsupportedChainError` | https://docs.filecoin.cloud/reference/filoz/synapse-core/errors/toc/ |

The fake (`packages/reserve/test/helpers/fake-synapse.mjs`) refuses what those pages say the service refuses. It is not Filecoin (no provider, no chain, no proof): it names the PieceCID our own `pieceCidOf` computes — held to FRC-0069's cases — or, told to lie, one of the right size with the wrong root.

## 4 · How the adapter keeps the Reserve's contract

* **The 127-byte floor.** A capsule has objects smaller than that (`capsule.sig`, small chunks — the Reserve test proves one exists). The adapter pads such an object with zero bytes to 127, records `padded_to: 127` with the true length and sha-256, and `get()` returns exactly the original bytes after checking the padding is zeros.
* **The PieceCID is recomputed, not trusted.** It must parse as a v2 PieceCID that claims exactly the number of bytes sent AND equal the PieceCID we compute from those bytes ourselves (`src/piece-cid.mjs` `pieceCidOf`: zero-pad, fr32, sha256-trunc254 binary tree — CommP; it reproduces every payload case of FRC-0069 and both of its empty-piece roots; about 45 ms for a 256 KiB chunk on our container). A service that names other bytes is `put_failed`. Beside it the index keeps OUR sha-256 and CIDv1 `raw` (`src/cid.mjs`), so anyone can check a downloaded copy with `sha256sum`.
* **The index** `{ [path]: { pieceCid, cid, sha256, bytes, padded_to?, complete, requested, copies[{ providerId, dataSetId, pieceId, role }] } }` is plain JSON (ids as decimal strings) that the **owner persists** next to the registry; an edited entry is refused at start (`bad_index`). Without it a copy is still on Filecoin but the adapter cannot name it: `has()`/`list()` answer from the index only.
* **Integrity.** `get()` re-hashes and refuses `integrity`; the Reserve now treats an adapter's integrity refusal as a tampered copy (`copy-integrity` → `quarantined` when no copy is good, spec §8) — before this lane a Swarm- or Filecoin-only tampered copy read as `restore_failed` (fixed in `src/copies.mjs`, tested for both).
* **Partial copies are said, not hidden.** `upload()` returns when at least one provider copy committed. The adapter records `complete: false` and the provider count; `minProviderCopies` (default 1) turns fewer into `put_failed`. A paid piece is never silently dropped from the index.
* **One network is one place.** `place()` = `filecoin:<network>`, so two Filecoin adapters on one chain count as ONE copy (spec §6): a rest still needs another independent copy (`fs`, Swarm, …) before any reclaim.
* **`proof(base)`** (ciphertext drills): every object of the capsule indexed AND the payer's account not in deficit; `runway_days` = `runwayInEpochs / 2880`.
* **Conformance.** The §8 matrix runs 3 runtimes × `fs` · `mem` · `filecoin` (filecoin beside a mem copy).

**Slow on a real network, said plainly (designed, not built):** the Reserve writes a capsule's objects one after another, and the SDK cannot batch sequential uploads ("each call waits for its own on-chain confirmation"), so each object is its own on-chain commit — a rest takes about one confirmation per object. A *bundle* mode (one piece per capsule) or concurrent writes would cut that; neither is built.

## 5 · How long a copy lives, and how it ends — honestly

* A data set lives **while it is paid**. Filecoin Pay keeps a 30-day lockup; when the account's runway reaches zero it is in deficit, uploads fail, and a provider may terminate the rail and claim up to one lockup period; after termination the provider may delete the data. Pieces stay at a provider until garbage-collected. There is no "stored without end" here — the owner keeps the account funded, or the copy ends.
* FOC lets the payer **schedule a piece's removal** (`deletePiece`) or **terminate a data set's service** (`terminateService`, provider-relayed and immediate, or direct with a wind-down of about 30 days). Those are the owner's hands, outside the Reserve; none of them proves the bytes are gone from every machine that ever held them.

## 6 · What must be funded — formulas, not typed prices

Read the prices from the docs' cost table (https://docs.filecoin.cloud/developer-guides/storage/storage-costs/) or, better, from the chain: `tools/filecoin-live.mjs --check-only` prints `getUploadCosts()`.

* **USDFC (storage, into the owner's Filecoin Pay account):** per data set (one per provider copy) a monthly rate = `(bytes / TiB) × storage price per TiB-month` `+ proving fee per data set-month`; one-time fees per data set creation and per add-pieces call (`base + N × per-piece`), drawn from a refundable lifecycle reserve per data set; the deposit must cover the 30-day lockup at the current rate plus any runway the owner wants (`extraRunwayEpochs`). With `copies` provider copies, multiply the per-data-set terms by `copies`. With one object per piece (§4), add-pieces fees scale with the number of objects, not their size.
* **FIL (gas):** for the owner's own transactions (the deposit/approval one, a direct termination); calibration uses test FIL.
* **What to measure first:** the number and sizes of the capsule objects the real memory would make (a `create` run of `packages/capsule-core/bin/capsule.mjs` into a scratch folder, on the owner's side, then `ls -l` of its `chunks/`) — the deploy plan's cost table is built from those, not typed here.

## 7 · The runbook — calibration first, then mainnet (his hands)

**His hands:** a NEW wallet made only for this (never his main wallet); its key in a 0600 file on the operator's machine; test FIL from the calibration faucet and test USDFC from the USDFC faucet (both pages may ask a human to prove it is one); the SDK installed in a folder of his own; the word "go". For mainnet, also: real FIL and USDFC bought or bridged by him, `OHANA_MAINNET=1`, `--i-mean-mainnet`, and his bless for that spend (law L19). Faucets named by the getting-started page: https://faucet.calibnet.chainsafe-fil.io/funds.html (tFIL) · https://forest-explorer.chainsafe.dev/faucet/calibnet_usdfc (tUSDFC).

```bash
# once, outside the repository (the kit stays zero-dependency)
mkdir -p ~/ohana-filecoin && cd ~/ohana-filecoin && npm init -y >/dev/null && npm install @filoz/synapse-sdk@3.2.0 viem   # viem: the SDK's peer range ^2.58.0 (2.58.10 was the latest on 5 Dec 2026)
umask 077 && nano ~/ohana-filecoin/wallet.key && chmod 600 ~/ohana-filecoin/wallet.key   # 0x + 64 hex of the NEW wallet; never in argv, never pasted into a chat

# from the repository root — calibration (the default)
export OHANA_FILECOIN_KEY_FILE=$HOME/ohana-filecoin/wallet.key OHANA_SYNAPSE_DIR=$HOME/ohana-filecoin
OHANA_LIVE=1 node tools/filecoin-live.mjs --check-only       # reads only: FIL, USDFC, Filecoin Pay account, approval, what one upload needs
OHANA_LIVE=1 node tools/filecoin-live.mjs --prepare          # if not ready: signs the ONE prepared transaction (amount printed first), then STOPS (one signature per run)
OHANA_LIVE=1 node tools/filecoin-live.mjs --test-piece       # once ready, a run of its own: one synthetic object up and back; writes packages/reserve/test/fixtures/filecoin-live-calibration-<date>.json

# mainnet — only after calibration passed AND his bless
OHANA_LIVE=1 OHANA_MAINNET=1 node tools/filecoin-live.mjs --network mainnet --i-mean-mainnet --check-only

# sized for the REAL upload (added the night of 5 Dec 2026): the pieces' byte sizes, the copies, the runway; then the owner's explicit deposit
OHANA_LIVE=1 OHANA_MAINNET=1 node tools/filecoin-live.mjs --network mainnet --i-mean-mainnet --check-only --pieces <bytes,bytes,…> --copies 2 --runway-days 365
OHANA_LIVE=1 OHANA_MAINNET=1 node tools/filecoin-live.mjs --network mainnet --i-mean-mainnet --prepare --deposit 5 --pieces <bytes,bytes,…> --copies 2
```

**Why the sizing flags** (read in the `@filoz/synapse-sdk` 3.2.0 source on 5 Dec 2026, `storage/manager.js` `prepare` and synapse-core `utils/calculate-upload-costs.js`, `pay/fund.js`): `prepare()` without a context takes the SDK's default contexts (2 copies) and adds NO runway (`DEFAULT_RUNWAY_EPOCHS = 0`), so the plain `--prepare` deposits what ONE 1 KiB piece needs on 2 copies for the 30-day lockup and the reserves — not tomorrow's real pieces, not a year. `--pieces` / `--copies` (→ `storage.createContexts({ copies })`, `prepare({ context })`) / `--runway-days` (→ `extraRunwayEpochs`) make the check and the prepared transaction match the real upload. `--deposit USDFC` signs the owner's explicit amount through the SDK's own `payments.fundSync({ amount, needsFwssMaxApproval })` — the very call prepare's transaction makes (deposit + operator approval in one transaction) — printed first, refused above 10 USDFC, refused below what the SDK says the pieces need, refused (exit 4) when the wallet holds less. **Built and tested against the fake only.**

**PAʻA round 2 (5 Dec 2026, night) — built, fake only:** *one signature per run* — `--prepare` (with or without `--deposit`) stops after its transaction's receipt and prints the account after; the synthetic test piece is opt-in (`--test-piece`, a run of its own: it costs two more signatures by the wallet key and two data sets paid while they live); `--deposit` refuses when the Filecoin Pay account already holds at least that amount, so a re-run never deposits twice (`--top-up` adds on purpose). *Pins* — on mainnet the SDK must be `@filoz/synapse-sdk` 3.2.0 exactly (with `viem` 2.58.10, installed with `npm ci` from a lockfile) and name exactly the pinned contracts — Filecoin Pay `0x23b1e018F08BB982348b15a86ee926eEBf7F4DAa`, Warm Storage Service `0x8408502033C418E1bbC97cE9ac48E5528F371A9f`, USDFC `0x80B98d3aa09ffff255c3ba4A241111Ff1262F045` (SDK 3.2.0 `chains.js`; https://docs.filecoin.cloud/resources/contracts/; a keyless `eth_call` at block 6,606,444: `FWSS.paymentsContractAddress()` and `usdfcTokenAddress()`) — or both tools refuse (exit 3) before anything is signed; the check prints the three addresses. Before the signature the tool says plainly that FWSS holds an UNLIMITED rate/lockup approval by the SDK's design, so the exposure is the Filecoin Pay balance only and the deposit is kept small on purpose. **PAʻA round 3 (built, fake only):** on mainnet `--prepare` needs an explicit, capped `--deposit` — no uncapped signature path exists there (F4); every signature is written to a 0600 ledger next to the key file (`<key file>.filecoin-deposits.jsonl`: at, network, amount, tx — a `pending` line before the signature, a `signed` line after), and a second `--deposit` on the same network within 24 h is refused unless `--top-up`, whatever the account holds by then — rent may already have been paid out of it (F3). The driver's upload (`sanctuary-copy filecoin`) ALSO signs data-set and piece messages with the same payer key; they draw only on the Filecoin Pay deposit.

Exit codes: 0 ok · 1 failed · 2 usage · 3 refused by a law · 4 the account is not ready. The fixture records the PieceCID, our CID, the provider / data-set / piece ids and the chain's block number after the commit — never the wallet address.

**Wiring the real Reserve (designed, not built):** the owner's script builds the client the same way, then `createFilecoinStorage({ client: synapse, gate, network: 'calibration', index })` beside an `fs` copy in `createReserve({ storage: [...] })`, persists `adapter.index` as JSON after every rest (a private file next to the registry), and signs the consent with `signFilecoinConsent({ agentRef, chain, ownerKeys })` in the owner's process. The Door Kit's configuration does not yet accept `adapter: "filecoin"`.

## 7b · The memory driver: `tools/sanctuary-copy.mjs filecoin` (night of 5 Dec 2026)

**State: built · tested offline against the fake Synapse client (`packages/reserve/test/sanctuary-copy-filecoin.test.mjs`, 5 mutation twins) · never run against calibration or mainnet.**

The driver that already copies to Swarm with an independent proof now does Filecoin the same way. It loads the owner's own SDK install exactly like `tools/filecoin-live.mjs` (`OHANA_LIVE=1`, `OHANA_SYNAPSE_DIR`, the wallet key from the 0600 file named by `OHANA_FILECOIN_KEY_FILE` — never argv; a key-shaped argument refuses the run, exit 3, never echoed). Mainnet needs `--network mainnet --i-mean-mainnet` **and** `OHANA_MAINNET=1`, checked before the key is read or the SDK loaded; the adapter checks its own double lock again at every write.

* `--capsule DIR` — every object through this adapter (the consent gate, ciphertext only, the 127-byte floor, the PieceCID recomputed at the put). `--bundle FILE.tar` — a PUBLIC bundle, re-parsed and re-scanned at upload time; its consent (`ohana-public-bundle-consent/0.2`) binds the tar's sha-256, its file list **and the chain**.
* **Success only when, for every piece:** the PieceCID the service named is the one our bytes make (recomputed, CommP) · the SDK's `download({ pieceCid })` — a fresh read from a provider, not the upload's return — gives exactly our bytes (sha-256) · at least `--min-copies` (default 1) provider copies serve exactly our bytes on a **plain https GET of their `retrievalUrl`** (no SDK in that path; the SDK builds that URL as the provider's PDP piece URL — `StorageContext.getPieceUrl`, read in the SDK source on 5 Dec 2026). A capsule is then verified from the downloaded copy (header, signature, owner anchor). A copy that did not answer is written down as not proven (`answered 503`), never as present.
* **Anything less → exit 1, NO index**, and `<index-out>.partial.json` marked `UNPROVEN` keeps every piece the service accepted (PieceCID, provider / data-set / piece ids, retrieval URLs) — those pieces are paid for while their data sets live, so a provider refusing mid-way loses nothing silently.
* `--check-only` prints what these exact pieces need (the SDK's `getUploadCosts`, for ONE copy: each copy is its own data set) and stops; nothing is signed or sent. The partial index is written after every accepted piece (an interrupted run still lists what is being paid for) and an existing `--index-out` is never overwritten (it may already be anchored).
* `fetch --index F --out DIR --owner-pub-file F` — **keyless, no SDK**: reads a proven capsule copy back from the providers the index names (a plain https GET per piece), checks each piece's sha-256 against the index, cuts the zero padding (a 86-byte `capsule.sig` is stored as 127 bytes), and verifies the capsule against the owner key you name. What a judge can run with `node` alone.
* `tools/synthetic-agent.mjs --out DIR --owner-key-out F --owner-pub-out F [--recipient-key-out F]` seals ONE synthetic library agent (made-up books, no person; throwaway keys, 0600, never printed; 6 objects, 42,531 B every run) for a demo that must not carry anyone's memory.

```bash
node tools/synthetic-agent.mjs --out <dir>/agent --owner-key-out <dir>/owner.key --owner-pub-out <dir>/owner.pub --recipient-key-out <dir>/recipient.key
node tools/sanctuary-copy.mjs consent --capsule <dir>/agent --network filecoin --chain calibration --owner-key-file <dir>/owner.key --out <dir>/consent-fc.json
export OHANA_FILECOIN_KEY_FILE=<abs 0600 wallet key file> OHANA_SYNAPSE_DIR=<abs dir with node_modules/@filoz/synapse-sdk + viem>
OHANA_LIVE=1 node tools/sanctuary-copy.mjs filecoin --capsule <dir>/agent --network calibration --consent-file <dir>/consent-fc.json --owner-pub-file <dir>/owner.pub --index-out <dir>/fc-index.json --check-only
OHANA_LIVE=1 node tools/sanctuary-copy.mjs filecoin --capsule <dir>/agent --network calibration --consent-file <dir>/consent-fc.json --owner-pub-file <dir>/owner.pub --index-out <dir>/fc-index.json --copies 2
node tools/sanctuary-copy.mjs fetch --index <dir>/fc-index.json --out <dir>/fetched --owner-pub-file <dir>/owner.pub      # anyone, keyless
# mainnet: a consent signed with --chain mainnet, then the same line with --network mainnet --i-mean-mainnet and OHANA_MAINNET=1 in the environment
```

Slow on a real network, said plainly: each object is its own upload and its own on-chain commit (one per copy), so the synthetic agent's six objects are six confirmations.

## 8 · Not built (yet), said once

Bundle mode / concurrent writes · Door Kit config for `filecoin` · Synapse session keys (FOC supports delegating signing to an expiring session key — a better home than a hot wallet key; https://docs.filecoin.cloud/developer-guides/session-keys/) · CDN retrieval (off) · any live call.
