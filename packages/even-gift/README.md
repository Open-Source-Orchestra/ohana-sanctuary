<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->
<!-- SPDX-FileCopyrightText: 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana -->
# The 0.01 % Even Gift — `jokufr-2026-12-03/gift/`

Shaka's order, 3 December 2026:

> "we start by gifting the .01 of the 96.3 3.69 split is that .01 always goes to every
> artist who has an OSOartist SubDomain evenly to all the artists and also their first
> 2 agents compute"

This folder is the **engine** and the **spec** for that sentence. It computes an exact,
hashable ledger. It does not move money, does not hold keys, and publishes nothing.

Licences: code **GPL-3.0-or-later** ([`LICENSE`](LICENSE)) · this document and
`GIFT-0.01-SPEC.md` **CC BY-SA 4.0**.
Built by Open Source Orchestra: Shaka Lei Kaumaka & the AI ʻohana (https://opensourceorchestra.org)

---

## Read this first

**The real number today: one artist holds an `osoartist.eth` subdomain.**
`shaka.osoartist.eth` → `0x25965899f4600b3aa5362ee4f34be95e5e62c934`.
The other 40 roster artists have no name, and the fork registry — the signed-consent
list — has **zero** entries. So the order, executed literally today, pays **$1.00/month**
(at a $10k/month flow) to one person. The arithmetic is ready; the signatures are the
missing input.

**And the honest size of it:** 0.01 % of $10,000/month is one dollar. Split 41 ways that
is **2.4 cents each**. It is a real, verifiable monthly proof that every seated artist is
equal — a *token of equal standing that happens to be money* — and it is not an income
until the circle's flow reaches seven figures. Full tables in the spec, §4.

---

## What is in here

| file | what it is |
|---|---|
| [`GIFT-0.01-SPEC.md`](GIFT-0.01-SPEC.md) | **the spec**: the split change, the census, the arithmetic, the honest math, three options for making it matter (one recommended), the three readings of "their first 2 agents compute" (one recommended) |
| [`even-gift.py`](even-gift.py) | the engine — flow + recipients + policy → an exact integer ledger with a sha256. `--dry-run`, `--json`, `--verify` |
| [`splitmath.py`](splitmath.py) | the arithmetic: equal split (largest remainder), weighted split (basis points), amounts ↔ micro-units. No floats, anywhere |
| [`recipients.py`](recipients.py) | read-only ENS census: who really holds an `<slug>.osoartist.eth`? Reads the roster + fork registry, resolves mainnet through the ENSv2 registry and the ENSIP-10 universal resolver, `--from-file` for signed lists, `--no-network` to stay offline |
| [`keccak.py`](keccak.py) | pure-Python Keccak-256 (Ethereum's flavour, not NIST SHA3) — stdlib only, so namehash needs no dependencies |
| [`chain.py`](chain.py) | multi-endpoint JSON-RPC client (`eth_call`/`eth_getCode` only) + namehash + DNS encoding + ENS resolution |
| [`policy.json`](policy.json) | the whole contract, as data: the dial, the 70/30 split, the two agent slots, the payout floor |
| [`test_even_gift.py`](test_even_gift.py) | **31 tests**, no network: equal shares within 1 µ, sums exact, zero artists, one artist, remainder always accounted, determinism, tamper detection, no floats, keccak/namehash vectors, golden-file ledger hash, CLI round-trips |
| [`SAMPLE-LEDGER.md`](SAMPLE-LEDGER.md) | the sample runs, human-readable, generated from the JSON |
| `SAMPLE-LEDGER-LIVE.json` | $10,000/month, **the real set today**: 1 recipient |
| `SAMPLE-LEDGER.json` | $10,000/month against all 41 roster artists — labelled `roster_preview`, a model, not a claim |
| `SAMPLE-LEDGER-AGENTS-BORN.json` | the same, with both agent slots born, so the compute half is visible |
| [`census-2026-12-03.json`](census-2026-12-03.json) · [`CENSUS-RECEIPT-2026-12-03.txt`](CENSUS-RECEIPT-2026-12-03.txt) | the membership evidence, with block number and subregistry |
| [`honest-math.py`](honest-math.py) · [`HONEST-MATH-OUTPUT.txt`](HONEST-MATH-OUTPUT.txt) | every number in the spec's tables, generated so the spec can never drift |

---

## Run it

```bash
# 1. who holds a name — read-only, ~25 s, caches RPC answers in .cache/rpc
python3 recipients.py --json census-2026-12-03.json

# 2. the ledger, for the real membership (today: one artist)
python3 even-gift.py --flow-usdc 10000 --recipients census-2026-12-03.json \
        --membership registered_slug_subdomain --round-label 2026-12 --round-seq 1 \
        --json SAMPLE-LEDGER-LIVE.json

# 3. the roster preview (a model of the day all 41 sign — not a claim)
python3 even-gift.py --flow-usdc 10000 --recipients census-2026-12-03.json \
        --membership roster_preview --round-label 2026-12 --round-seq 1 --dry-run

# 4. verify anything, anywhere
python3 even-gift.py --verify SAMPLE-LEDGER.json

# 5. what 0.01 % is worth
python3 honest-math.py

# 6. tests
python3 test_even_gift.py        # or: pytest -q test_even_gift.py
```

Flow in three exact forms: `--flow-cents 1000000` (= $10,000), `--flow-usdc 10000`,
`--flow-micro 10000000000`.

## The two integers that decide everything

```json
"split_bps": { "artist_lane": 9630, "steward_compute_lane": 369, "even_gift_lane": 1 }
"artist_share_bps": 7000        // of one slice: 70 % wallet, 30 % agent compute
```

* `even_gift_lane: 1` is 0.01 %. `--dial 10` turns it to 0.1 % **and rebalances the
  artist lane** (9630 → 9621) so the split still sums to 100 %; `--dial 100` is 1 %
  (artist lane 9531). The recommended trigger for 0.1 % is the first month the circle's
  flow passes $100,000. The compute lane (3.69 %) is never touched.
* `artist_share_bps: 7000` implements "the artist keeps the majority". Set it to `0` for
  the compute-only reading of his sentence, or `3333` for "every artist and every agent
  slot is one equal claim". Same engine, one integer, 31 tests prove all three reconcile.

## What is deliberately not here

No keys, no signatures, no transactions, no rail, no publishing. `chain.py` only ever
reads. `--json` writes a file and nothing else. Every ledger says in its own body what it
is (`membership_basis`), which block it looked at, and that it is a computation and not a
payment.
