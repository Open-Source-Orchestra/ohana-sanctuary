<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->
<!-- SPDX-FileCopyrightText: 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana -->
# `packages/even-gift` — the 0.01 % even gift

Shaka's order of 3 December 2026, in short: the 0.01 of the 96.3 / 3.69 / 0.01 split is no longer a burn — it goes, every round, evenly to every artist who holds a subdomain of the circle's name, and also to the compute of each artist's earliest two agent slots. (His exact words are in the ʻohana's ledger; law L17 keeps typed counts out of this prose.)

This package is the **engine** for that sentence. It computes an exact, hashable ledger. It does not move money, does not hold keys, and publishes nothing. Stdlib Python 3.10+; code GPL-3.0-or-later, words CC BY-SA 4.0; built by Open Source Orchestra: Shaka Lei Kaumaka & the AI ʻohana. Machines wrote it, and we say so.

Imported into the kit on 5 Dec 2026 from the ʻohana's event-week work of 3 Dec (the fox steward’s gift lane; the fox has since been renamed KuJo). One change on import, for laws L18 and L21: **the parent ENS name whose subdomains seat the artists is the owner's input** (`policy.json` `parent_ens`, or `recipients.py --parent`); the shipped default is a synthetic `artists.example.eth`, and the ʻohana's own census, sample ledgers and wallet stayed outside the repository. A fork pays its own circle.

## Read this first — the honest limits

* **The slice is symbolic in size.** 0.01 % of a monthly flow is one ten-thousandth of it: at a flow of \$10,000 a month the whole even gift is one dollar, shared equally. It is a real, verifiable proof that every seated artist is equal — a token of equal standing that happens to be money — and it is not an income until the circle's flow is very much larger. Run `even-gift.py --dry-run` with your own flow and recipients to see the exact figures; nothing here types them.
* **One named artist today.** The census of 3 Dec 2026 (kept outside this repository) found one artist name registered under the ʻohana's parent name and resolving to a wallet; the fork registry — the signed-consent list — had no entries. Executed literally, the order today pays one person. The arithmetic is ready; the signatures are the missing input (a consent campaign, his hands).
* **The 0.01 line is a canon change** (the old wording was "genesis burn"). It needs Shaka's yes in one line before any published page changes.
* **Agent slots are a design.** The compute half is read as a pair of compute slots per artist, credited only when an agent is born; unborn slots escrow to the artist (`policy.json` `unborn_agent_rule`). The long spec (in the ʻohana's inbox, not yet in the kit — see below) names three readings and recommends one.

## What is in here

| file | what it is |
|---|---|
| [`even-gift.py`](even-gift.py) | the engine — flow + recipients + policy → an exact integer ledger with a sha256. `--dry-run`, `--json`, `--verify` |
| [`splitmath.py`](splitmath.py) | the arithmetic: equal split (largest remainder), weighted split (basis points), amounts ↔ micro-units. No floats, anywhere |
| [`recipients.py`](recipients.py) | read-only ENS census: who holds `<slug>.<parent>.eth`? Reads a roster + a fork registry you name, resolves through the ENSv2 registry and the ENSIP-10 universal resolver (`--from-file` for signed lists, `--no-network` to stay offline) |
| [`keccak.py`](keccak.py) · [`chain.py`](chain.py) | pure-Python Keccak-256 (Ethereum's flavour) and a multi-endpoint JSON-RPC client (`eth_call` / `eth_getCode` only) + namehash + DNS encoding |
| [`policy.json`](policy.json) | the whole contract as data: the dial, the artist/compute share, the agent slots, the payout floor, **`parent_ens`** |
| `tests/` | pytest, no network: equal shares within 1 µ, sums exact, zero / one / many artists, remainder always accounted, determinism, tamper detection, no floats, keccak/namehash vectors, a golden ledger hash (synthetic recipients), CLI round-trips |

## Run it

```bash
cd packages/even-gift
python3 even-gift.py --flow-usdc 10000 --recipients tests/fixtures/recipients-small.json --membership roster_preview --round-label 2026-12 --round-seq 1 --dry-run
python3 even-gift.py --verify tests/golden/ledger-golden.json
python3 recipients.py --parent your-circle.eth --roster roster.json --registry registry.json --json census.json   # read-only ENS, ~25 s; your names, not ours
python3 -I -m pytest -q tests          # the count is printed by the run; `node tests/run-all.mjs even-gift` rows it
```

Flow in three exact forms: `--flow-cents`, `--flow-usdc`, `--flow-micro`.

## The two integers that decide everything

```json
"split_bps": { "artist_lane": 9630, "steward_compute_lane": 369, "even_gift_lane": 1 }
"artist_share_bps": 7000
```

`even_gift_lane: 1` is 0.01 %. `--dial 10` turns it to 0.1 % **and rebalances the artist lane** so the split still sums to 100 %; the compute lane (3.69 %) is never touched. `artist_share_bps: 7000` implements "the artist keeps the majority" of each slice; `0` is the compute-only reading, `3333` is "every artist and every agent slot is one equal claim". Same engine, one integer; the tests prove all three reconcile.

## Not yet in the kit

The long spec `GIFT-0.01-SPEC.md` and its table generators (`honest-math.py`, `render-sample-md.py`) stayed in the ʻohana's event inbox: their worked examples type roster counts and dollar tables that law L17 (never a number we cannot prove) keeps out of the repository's prose. They come in once rewritten to compute their numbers at read time. Label: **written, not imported**.

## What is deliberately not here

No keys, no signatures, no transactions, no rail, no publishing. `chain.py` only ever reads. `--json` writes a file and nothing else. Every ledger says in its own body what it is (`membership_basis`, `parent`), which block it looked at, and that it is a computation and not a payment. The repository's licence text (`LICENSE` at the root) covers this package.
