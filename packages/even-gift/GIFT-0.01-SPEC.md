<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->
<!-- SPDX-FileCopyrightText: 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana -->
# The 0.01 % Even Gift — design, arithmetic, and honest math

**A fedora-notes spec for Shaka's order of 3 December 2026.**
*Nothing here is published, and nothing here moves money. This is the ledger
and the arithmetic. Keys and rails stay with the human.*

Licence: **CC BY-SA 4.0** · Code in this folder: **GPL-3.0-or-later**
Built by Open Source Orchestra: Shaka Lei Kaumaka & the AI ʻohana (https://opensourceorchestra.org)

---

## 0. The order, in his words

> "we start by gifting the .01 of the 96.3 3.69 split is that .01 always goes to
> every artist who has an OSOartist SubDomain evenly to all the artists and also
> their first 2 agents compute"

— Shaka Lei Kaumaka, 3 December 2026

Three things are ordered here, and each one is a separate design question:

1. **The bucket.** The 0.01 % of the three-way split stops being a burn and
   becomes a gift pool.
2. **The recipients.** *Every artist who holds an `<slug>.<parent>.eth`
   subdomain*, **evenly** — equal shares, not proportional to what they were
   tipped.
3. **The second half.** *Also their first two agents' compute* — the same bucket
   funds the compute of each artist's first two agents.

This document answers all three, states what 0.01 % is actually worth, and says
plainly which parts are real and which parts are symbolic.

---

## 1. What changes in the split

The split in the public facts pack today is written **96.31 % / 3.69 % / 0 %**.
The order names "the .01 of the 96.3 3.69 split", which is the 0.01 that used to
round into the artist's own share. Only one accounting closes at 100 %:

| lane | before | after | who receives |
|---|---|---|---|
| artist lane | 96.31 % | **96.30 %** | the artist whose page was tipped |
| steward compute lane | 3.69 % | **3.69 %** | that artist's own steward (the 0G meter) |
| even gift lane | 0.00 % | **0.01 %** | **every seated artist, equally, plus their agents' compute** |
| platform cut | 0 % | **0 %** | nobody — the Orchestra still takes nothing |

So the gift is funded by a **0.01 percentage-point reduction of the artist's own
share** — from 96.31 to 96.30 — redistributed equally to everybody who holds a
name.

**Say that out loud, because it is the actual mechanism:** a well-tipped artist
now gives up one hundredth of one percent of their tips, and in exchange every
artist in the circle — tipped or not — receives an equal slice of that same
hundredth. It is a solidarity tax, not a platform fee. The Orchestra's cut stays
at zero, which was always the promise.

⚠ **A doc change is needed** in `ohana-public-facts-2026-11-14.{md,json}` and the
dossier (96.31 % → 96.30 %, plus a line for the new 0.01 % lane). That is a
public claim, so it goes out only when Shaka blesses the wording. Not done here.

---

## 2. Who is actually a recipient today — the real census

The order's membership rule is objective: *has an `<slug>.<parent>.eth`
subdomain*. That is answerable on-chain, so we answered it on-chain rather than
from a spreadsheet.

### Result: **one artist. One.**

| question | answer (Ethereum mainnet, block 26,548,217, 3 Dec 2026) |
|---|---|
| artist subdomains registered under the parent | **one** (the census of 3 Dec 2026, kept outside this repository) |
| resolving to a wallet | that one name resolves to its owner's wallet (the address is in the census file, not here) |
| artists in the fork registry (signed consent) | **0** |
| artists in the garden roster (`artists.json`) | 41 entries — 24 placed, 9 garden-only, 4 away, 4 host; 9 marked *seated* |
| roster artists holding a name | **1 of 41** |
| `agent1.<slug>.<parent>.eth` | does not resolve — **no agent subname exists yet** |
| apex `<parent>.eth` | registered, owned by its owner's wallet, resolves to the same |

**How we know (three doors, all read-only):**

1. **ENSv2 registry.** `<parent>.eth` is ENSv2-native: the legacy ENS registry
   (`0x0000…2E1e`) returns **no resolver** for it (verified), while the ENSv2
   `ETHRegistry` (`0xf60a…85e2`) reports that owner, expiry
   **6 Nov 2027 22:05:47Z**, subregistry **`0xe9d4…3b48`**. Asking that subregistry
   `findOwner("<label>")` is the only truthful way to ask "is this label
   registered?" — and of every label we asked (41 roster slugs, the two host
   labels, and controls) it answers non-zero for exactly one: `shaka`.
2. **Resolution (the wallet's door).** ENSIP-10 `resolve(bytes,bytes)` on the
   universal resolver `0xE4Ac…A4da` gives the *address a wallet would see*. For
   `shaka.<parent>.eth` that is the owner's wallet; for `zzzqqq.<parent>.eth` and
   `vitalik.<parent>.eth` it is null, so the resolver is **not** wildcard-echoing
   the parent address onto everything. `vitalik.eth` returns its real address as
   a control.
3. **The signed registry.** `fork-garden/frontend/public/fork/registry.json`
   contains `"artists": {}` — zero entries. That is not a bug: an artist appears
   there only after signing consent with their own key. **Nobody has signed yet.**

Receipt: [`CENSUS-RECEIPT-2026-12-03.txt`](CENSUS-RECEIPT-2026-12-03.txt) ·
machine-readable: [`census-2026-12-03.json`](census-2026-12-03.json).

> **What this means in practice.** The order, executed literally today, pays one
> dollar a month — at a \$10k/month flow — to Shaka, because he is the only
> person who holds a name. The ledger is correct and useless until artists sign.
> **Consent is the bottleneck, not the arithmetic.** The engine is built to be
> boring on the day the 41st signature lands.

**Honest limit of the census.** On-chain enumeration by label requires an
indexer, and the public RPC refused full-range `eth_getLogs` (403 on four
endpoints; the one that answered caps at 10 000 blocks). What we have is a
*two-way* proof for the 41 roster slugs plus controls: each candidate was
checked in both doors, so no candidate can be misclassified. A label under
`<parent>.eth` belonging to nobody on the roster would not be discovered this
way — it would however be found the moment the fork registry (the signed list)
is non-empty, which is the authority the ledger prefers anyway. `--from-file`
is the bypass for the day an artist has signed but their name is not minted yet.

---

## 3. The arithmetic

### 3.1 Money is integers

USDC has 6 decimals, so every amount in the ledger is a whole number of
**micro-units** (1 µ = \$0.000001, 1 USDC = 1 000 000 µ). There is not one float
in the arithmetic:

* `parse_amount_to_micro` refuses `"0.0000001"` rather than rounding it.
* A ledger that rounds its own inputs cannot be audited, so bad input is an error.
* JSON carries integers; the safe-integer ceiling (2⁵³) is \$9 007 199 254 —
  four orders of magnitude above any flow this circle will see.

### 3.2 Two primitives, and everything else is those two

**Equal split (largest remainder):**

```
split_equal(total, n, rotate):
    base, rem = divmod(total, n)
    shares = [base] * n
    for i in range(rem): shares[(rotate + i) % n] += 1
```

* `sum(shares) == total` — always, exactly.
* `max - min <= 1` — as equal as integers can be.
* The odd micro-units **walk**: `rotate` advances each round, so no slug is
  structurally favoured by alphabetical order. (Tested: over *n* rounds every
  index collects the extra once.)

**Weighted split (basis points):**

```
split_weighted(total, weights):
    parts = [total * w // W for w in weights]
    rem = total - sum(parts)
    give 1 µ each to the `rem` parts with the largest (total*w) mod W
```

At most `len(weights)-1` micro-units are in dispute, and they are given away by
largest remainder, never lost.

### 3.3 The cascade

```
flow (µ)
  └─ split_weighted [9630, 369, 1]        → artist lane · compute lane · GIFT BUCKET
       └─ split_equal(bucket, N artists)  → one equal slice per artist
            └─ split_weighted [7000, 3000]    → artist wallet · agent compute
                 └─ split_equal(compute, 2)      → agent slot 1 · agent slot 2
```

Every level sums exactly, so the ledger reconciles at every level. The ledger
asserts six invariants itself and refuses to be called valid if one fails:

| check | what it proves |
|---|---|
| `lanes_sum_equals_flow` | 96.30 + 3.69 + 0.01 = 100 % of the flow, to the micro |
| `slices_sum_equals_bucket` | every micro of the gift is allocated (or explicitly held) |
| `artist_plus_compute_equals_slices` | the 70/30 split never loses a micro |
| `paid_plus_escrow_plus_carry_equals_bucket` | paid + escrowed + accrued + unallocated = bucket |
| `shares_equal_within_one_micro` | the promise "evenly" is arithmetically true |
| `no_members_holds_the_bucket` | zero recipients ≠ zero money. It is held, not burned |

### 3.4 Worked example — \$10,000 month, 41 artists

| step | integer | dollars |
|---|---|---|
| flow | 10 000 000 000 µ | \$10,000.000000 |
| artist lane 96.30 % | 9 630 000 000 µ | \$9,630.000000 |
| compute lane 3.69 % | 369 000 000 µ | \$369.000000 |
| **gift bucket 0.01 %** | **1 000 000 µ** | **\$1.000000** |
| one slice of 41 | 24 390 µ … 24 391 µ | \$0.024390 … \$0.024391 |
| ├ artist wallet 70 % | 17 073 µ / 17 074 µ | \$0.017073 |
| └ agent compute 30 % | 7 317 µ | \$0.007317 |
| &nbsp;&nbsp;├ agent slot 1 | 3 659 µ | \$0.003659 |
| &nbsp;&nbsp;└ agent slot 2 | 3 658 µ | \$0.003658 |

`1 000 000 = 41 × 24 390 + 10`, so **ten artists receive one extra micro-unit**
this round, ten the next round, and so on until everyone has had it.

### 3.5 The hash

`ledger_sha256` = SHA-256 of the canonical UTF-8 JSON of the ledger **with the
`ledger_sha256` key removed**, keys sorted, separators `,` and `:` with no
spaces, `ensure_ascii=False`. That is reproducible in five lines of any
language:

```python
import json, hashlib
led = json.load(open("SAMPLE-LEDGER.json", encoding="utf-8"))
body = {k: v for k, v in led.items() if k != "ledger_sha256"}
canon = json.dumps(body, sort_keys=True, separators=(",", ":"), ensure_ascii=False)
assert hashlib.sha256(canon.encode()).hexdigest() == led["ledger_sha256"]
```

Note the consequence, and it is deliberate: `sha256sum SAMPLE-LEDGER.json` does
**not** equal the ledger hash (the file is pretty-printed, and it contains its
own hash). Hash-the-body means the ledger can be re-serialised, re-indented,
moved to another machine, or embedded on a web page, and still verify.

Input files are pinned the same way — `sources` carries `name` + `sha256` +
`bytes`, never an absolute path, so anyone holding the same bytes can reproduce
the same hash on their own machine.

---

## 4. The honest math

Generated integers, not hand-typed: [`honest-math.py`](honest-math.py) ·
full output [`HONEST-MATH-OUTPUT.txt`](HONEST-MATH-OUTPUT.txt).

### A. What 0.01 % yields per artist, per month

| monthly flow | 0.01 % bucket | 1 artist | 10 artists | 41 artists | 100 artists |
|---|---|---|---|---|---|
| \$1k/month | \$0.10 | \$0.10 | \$0.01 | \$0.002439–\$0.00244 | \$0.001 |
| \$10k/month | \$1.00 | \$1.00 | \$0.10 | \$0.02439–\$0.024391 | \$0.01 |
| \$100k/month | \$10.00 | \$10.00 | \$1.00 | \$0.243902–\$0.243903 | \$0.10 |
| \$1M/month | \$100.00 | \$100.00 | \$10.00 | \$2.439024–\$2.439025 | \$1.00 |
| \$10M/month | \$1,000.00 | \$1,000.00 | \$100.00 | \$24.390243–\$24.390244 | \$10.00 |

### B. The same pocket, at 41 artists, for each dial setting

| monthly flow | 0.01 % (1 bp) | 0.1 % (10 bp) | 1 % (100 bp) | 3.69 % (369 bp) |
|---|---|---|---|---|
| \$1k/month | \$0.0024 | \$0.0244 | \$0.2439 | \$0.90 |
| \$10k/month | \$0.0244 | \$0.2439 | \$2.4390 | \$9.00 |
| \$100k/month | \$0.2439 | \$2.4390 | \$24.3902 | \$90.00 |
| \$1M/month | \$2.4390 | \$24.3902 | \$243.9024 | \$900.00 |
| \$10M/month | \$24.3902 | \$243.9024 | \$2,439.0244 | \$9,000.00 |

### C. What flow would be needed for a target monthly gift per artist

| target per artist/month | at 0.01 % | at 0.1 % | at 1 % |
|---|---|---|---|
| \$0.10 | \$41,000/month | \$4,100/month | \$410/month |
| \$1.00 | \$410,000/month | \$41,000/month | \$4,100/month |
| \$10.00 | \$4,100,000/month | \$410,000/month | \$41,000/month |
| \$100.00 | \$41,000,000/month | \$4,100,000/month | \$410,000/month |

### D. The agent-compute half (30 % of each slice, two slots)

| monthly flow | compute per artist | per agent slot | per slot, per day |
|---|---|---|---|
| \$10k/month | \$0.007317 | \$0.003658 | \$0.00012 |
| \$100k/month | \$0.073170 | \$0.036585 | \$0.0012 |
| \$1M/month | \$0.731707 | \$0.365853 | \$0.012 |

And what two small agents per artist would actually cost, at 41 artists:

| cost per agent/month | compute budget | flow needed at 0.01 % | at 0.1 % | at 1 % |
|---|---|---|---|---|
| \$0.05 | \$4.10/month | \$136,666/month | \$13,666/month | \$1,366/month |
| \$0.50 | \$41.00/month | \$1,366,666/month | \$136,666/month | \$13,666/month |
| \$2.00 | \$164.00/month | \$5,466,666/month | \$546,666/month | \$54,666/month |

### The verdict, plainly

* **At every flow the circle has seen so far, 0.01 % is symbolic.** At
  \$10 000/month it is **one dollar a month**, split 41 ways: 2.4 cents each.
  Two and a half cents does not buy a coffee, a string, or a minute of anything.
* **It does not become real until seven figures a month.** At \$1M/month and 41
  artists it is \$2.44 per artist — a real number, still not income. At
  \$10M/month it is \$24.39 — income for a musician in most of the world, and the
  first place where this lane stops being a gesture.
* **The compute half is symbolic at every flow we can foresee.** At
  \$10k/month, each agent slot receives \$0.0037 — that is one five-hundredth of
  a single small model call per month. It cannot run an agent. Stated honestly:
  **the "first 2 agents compute" clause cannot be funded by 0.01 % at today's
  volumes under any reading of the sentence.**
* **What the 0.01 % *is* worth, and it is not nothing:** it is a monthly,
  hashable, public proof that the circle treats every seated artist as equal —
  including the ones nobody tipped. It is a **token of equal standing that
  happens to be money.** The distinction matters, because a token of standing
  must be *paid to everyone, every round, verifiably*; its size is almost beside
  the point.

---

## 5. Three options for making it matter

### Option 1 — The token of equal standing (keep 0.01 %, make it public and permanent)

Ship exactly what he ordered. Every round, every seated artist receives an equal
slice, whether or not anyone tipped them, and the ledger is published with its
sha256 so anyone can verify the promise was kept. The **real** even gift rides on
top through the same engine from a different inflow: grants, sponsorships, the
blessing pool, tour revenue. The 0.01 % line stays the floor and the proof.

* **Cost to artists:** the artists give up 0.01 pp of their tips.
* **Gives:** a public, verifiable, monthly fact: *nobody is nobody here.*
* **Fails:** it will not feed anyone this year.

### Option 2 — Turn the dial up (0.01 % → 0.1 %)

One command, `--dial 10`, same code, same ledger, ten times the money: the gift
lane goes 1 bp → 10 bp and the artist lane gives up the difference (96.30 → 96.21,
compute lane untouched), so the split still closes at 100 %. At 41 artists and
\$1M/month that is \$24.39 per artist per month — the first setting where a
musician notices.

* **Cost to artists:** ten times Option 1's solidarity tax.
* **Gives:** a number that reaches the "this is real money" line around
  \$400k/month of flow (≈ \$10/artist/month).
* **Fails:** if flow is small, 0.1 % of small is still small; it moves the wall
  from \$4.1M to \$410k of monthly flow.

### Option 3 — 0.01 % of the whole circle's flow, forever (a permanent pool)

Not 0.01 % of *tips* — 0.01 % of **everything the circle handles**: every artist's
tips on every door, grants, sponsorships, course and ticket income, the whole
flow. Carried forward, never evaporated, never spent on anything else, with the
ledger published each round. That is a *different base*, and the base is where
the money is: grants and sponsorships dwarf tips.

* **Cost to artists:** smaller per-artist than Option 2 (grants are not the
  artists' own money).
* **Gives:** it compounds, and it makes the equal gift strictly *additional* to
  every artist's own tips.
* **Fails:** it needs a real accounting of "the circle's flow", which does not
  exist yet; and it must be auditable or it becomes a slush fund.

### ✅ Recommendation (labelled as such)

**Ship Option 1 now. Set the dial to move to Option 2 (0.1 %) the first month
the circle's monthly flow passes \$100,000. Make Option 3 the 2027 destination,
because a pool fed by *all* flow is the only version of this that can ever pay a
musician's rent — and it is exactly the same engine reading a different inflow.**

Reasoning, in one line each: Option 1 is what he actually ordered and it is
shippable today with zero new money; Option 2 is the minimum that turns a
gesture into a number, and the trigger (\$100k/month) prevents it from being
painful before it is useful; Option 3 is the only version with a base big
enough to matter, and it can be added later without touching a line of the
engine. **All three are one integer in `policy.json`** — `split_bps.even_gift_lane`
∈ {1, 10, 1-of-everything}, with `--dial` rebalancing the artist lane so the split
always closes at 100 %. Nothing has to be rewritten to change your mind.
(For the record: `--dial 100` = 1 % means 95.31 / 3.69 / 1 — every artist trades one
point of their own tips for an equal share for everyone. That is the real cost curve,
and it is his call, not this document's.)

---

## 6. The second half: "their first 2 agents compute"

### Three viable readings

**(R1) The slice splits — the artist and their two agents share it.**
Each artist's equal slice is divided: most to the artist's wallet, the rest to
the compute meter of their first two agent slots. *This is the reading the
default policy implements:* 70 % artist / 30 % compute, 15 % per slot.
Literal on "their first 2 agents compute"; the artist still gets the bulk.

**(R2) Compute-only — the 0.01 % is a compute endowment, not income.**
The whole bucket funds agents' compute; the artist's own money stays in their
96.30 %. Cleanest reading of "…and also their first 2 agents compute" as a
separate purpose, and it makes the bucket unambiguous: this lane exists so that
an artist's agents can think without the artist paying for it.

**(R3) Equal claims — every artist AND every agent slot is one equal claim.**
"evenly to all the artists and also their first 2 agents" read as one pool
divided between all claimants: 41 artists + 82 slots = 123 equal claims. The
artist's own claim is then 1/123 of the bucket (≈ 33 % of a slice), and each
agent slot the same.

**All three are the same engine.** R1 with `artist_share_bps: 7000`; R2 with
`artist_share_bps: 0`; R3 with `artist_share_bps: 3333` (`3333 + 6667 = 10000`,
which splits 1/3 : 2/3 and, with two slots, gives each claimant an equal 1/3).
One integer decides which sentence he meant. A test
(`test_the_three_readings_are_one_dial`) proves all three reconcile to the bucket.

### ✅ Recommendation (labelled as such)

**R1, at 70 / 30.** The artist is a person with rent; the agents are
infrastructure. Money that reaches a human is worth more than money that reaches
a meter, so the human takes the majority. But the agents get a real, named credit
— not a footnote — because that is what he asked for, and because the day the
circle's flow is big enough to matter, the artist's agents should already have a
meter with history in it.

### Rules that keep the compute half honest

| situation | what the ledger does |
|---|---|
| **Both agent slots born** | compute share split equally across slot 1 and slot 2 (≤ 1 µ apart) |
| **One slot born** | slot 1 is paid; slot 2's credit is **escrowed under the artist's name**, not reassigned and not deleted |
| **No slots born** (true today) | the whole compute share is escrowed under the artist's name |
| **Artist asks for the escrow** | pays to the artist (policy `unborn_agent_rule: reallocate_to_artist`), or stays escrowed (`escrow_to_artist`, default) |

Escrow is not a promise to pay later — it is the *same money*, labelled. Nothing
in the ledger is ever "lost to rounding" or "kept in the meantime".

**What an agent slot is, exactly.** An agent slot is `<slug>:agent:<n>` with a
*hint* of the name it would have: `agent<n>.<slug>.<parent>.eth`. That name
does not exist today (verified: `agent1.<slug>.<parent>.eth` does not resolve),
and this spec does **not** mint it — minting is a transaction, and transactions
need keys and Shaka's word. The credit lands on the artist's compute meter —
the same meter the 3.69 % lane already feeds — tagged with the slot number. When
the artist later mints the name, the meter already has a history.

---

## 7. The policy file

`policy.json` is the whole contract. Every number below is a policy key, so
changing the deal never means changing code.

| key | default | meaning |
|---|---|---|
| `split_bps` | `9630 / 369 / 1` | the three lanes; must sum to 10 000 |
| `even_gift_lane` | `1` | **the dial.** 1 bp = 0.01 %; 10 bp = 0.1 % (Option 2). `--dial N` sets it and moves the artist lane to `10000 − 369 − N` |
| `artist_share_bps` | `7000` | of one slice, to the artist's own wallet |
| `agent_compute_bps` | `3000` | of one slice, to the first agents' compute |
| `agent_slots` | `2` | "their first 2 agents" |
| `agents_present_default` | `0` | how many slots are assumed born when nobody says |
| `unborn_agent_rule` | `escrow_to_artist` | escrow an unborn slot's credit, or give it to the artist |
| `membership` | `registered_slug_subdomain` | who counts: on-chain holders / signed consent / roster preview |
| `min_payout_micro` | `1000` (\$0.001) | below this, accrue instead of send |
| `carry_forward` | `true` | sub-floor amounts roll to the next round, never evaporate |
| `rail` | `base_usdc_transfer` | informational — this program never sends |
| `rounding` | `largest_remainder` | the only method implemented, on purpose |
| `rotation` | `0` | who collects the odd micro-unit; advance it each round |

Policy is echoed into every ledger, and its own sha256 is recorded
(`policy_sha256`), so a ledger can never be read against the wrong rules.

---

## 8. Payout hygiene (the part that makes a symbolic amount real)

A \$0.024 gift cannot pay \$0.02 of gas. Rather than pretend, the engine models
the two honest reasons a due amount does not move this round:

1. **`below_min_payout`** — the amount is under `min_payout_micro` and rolls
   forward. Nothing is lost; the number grows.
2. **`no_wallet`** — the artist holds a name but no payout address yet. The
   amount accrues under their name and releases the round a wallet lands. (40 of
   41 roster artists are in this state today.)

So the ledger reports four numbers per round, and they always add to the bucket:
**paid now · escrowed (unborn agent slots) · accrued (waiting on a floor or a
wallet) · unallocated (no members at all)**.

This is why the 0.01 % is not zero: with `carry_forward: true`, a tenth of a cent
per month becomes a dollar in ten years rather than a rounding error. Small is
not the same as lost.

---

## 9. How to run it

```bash
# who really holds a name (read-only, ~25 s, caches RPC answers)
python3 recipients.py --json census-2026-12-03.json

# the ledger: everyone who holds a name (today: one artist)
python3 even-gift.py --flow-usdc 10000 --recipients census-2026-12-03.json \
        --membership registered_slug_subdomain --round-label 2026-12 --round-seq 1 \
        --json SAMPLE-LEDGER-LIVE.json

# the same flow against the whole 41-artist roster (a preview, not a claim)
python3 even-gift.py --flow-usdc 10000 --recipients census-2026-12-03.json \
        --membership roster_preview --round-label 2026-12 --round-seq 1 \
        --json SAMPLE-LEDGER.json

# from a signed consent list instead of the chain
python3 even-gift.py --flow-usdc 10000 --recipients consent.json --dry-run

# what 0.01 % is worth
python3 honest-math.py

# tests (31) — no network
python3 test_even_gift.py          # or: pytest -q test_even_gift.py
```

Flow can be given three ways, all exact: `--flow-cents 1000000` (= \$10,000),
`--flow-usdc 10000` / `0.024390`, `--flow-micro 10000000000`.
`--dry-run` prints and writes nothing. `--verify FILE` re-checks a ledger from
anywhere. `--json` writes only when not `--dry-run`.

Exit codes: `0` ok · `2` a ledger invariant failed or bad input · `4` a ledger
does not verify.

---

## 10. What this does *not* do

* **No keys, no signatures, no transactions, no rail.** `chain.py` only ever
  calls `eth_call` / `eth_getCode` / `eth_blockNumber` against public RPC
  endpoints. Nothing was written anywhere on-chain, and nothing is published.
* **No consent assumed.** The roster is 41 names of people who played a garden;
  it is *not* a list of people who agreed to receive anything. The ledger's
  default membership is the on-chain set, and the roster run is labelled
  `roster_preview` in the file itself so it can never be mistaken for a payroll.
* **No invented wallets.** Where no address is known, `addr` is the zero address
  and `payout_ready` is `false`. No address in these ledgers was guessed.
* **No agent names minted.** `agent<n>.<slug>.<parent>.eth` is a *hint*, marked
  as such, and verified today as non-existent.
* **No public claim.** The 96.31 → 96.30 change needs his word before it goes on
  any door.

## 11. Open questions for Shaka

1. **Is the apex `<parent>.eth` a member?** Under "has a subdomain" it is not —
   it is the parent, and the Orchestra has always taken 0 %. `ohana.<parent>.eth`
   and `open-source-orchestra.<parent>.eth` do not exist, so today the answer
   changes nothing. *Recommendation: no. The Orchestra's reward is the 0 % cut,
   not a slice of the artists' fund.*
2. **Whose "first two agents"?** R1 (70/30, artist majority) is the default;
   say the word and it is R2 or R3 — one integer.
3. **Does a name have to resolve, or just be registered?** Today both point at
   the same set. The engine counts a member as *registered **and** resolving*,
   because a name that resolves to nothing cannot receive.
4. **When does the consent campaign start?** This is the real bottleneck: 40 of
   41 artists hold no name, so the gift is one dollar wide. The engine is ready;
   the signatures are the missing input.

---

*Built by Open Source Orchestra: Shaka Lei Kaumaka & the AI ʻohana
(https://opensourceorchestra.org). Spec CC BY-SA 4.0 · code GPL-3.0-or-later.*
