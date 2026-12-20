# `ohana-thirds/0.1` — memory in THIRDS, with two-layer consensus

Text CC BY-SA 4.0 · reference implementation `packages/reserve/src/adapters/storage-thirds.mjs` (GPL-3.0-or-later) · vectors `spec/vectors/thirds-v1.json` · law **L25** (`docs/LAWS.md`).
Source: Shaka Lei Kaumaka, 20 Dec 2026 — *"we need to always build the agent memory sanctuary in thirds … a two layer consensus mechanism"*; the design note written the same hour by the ʻohana (`MEMORY-IN-THIRDS-2026-12-20.md`). This spec is the normative, short form. **Normative words:** MUST · MUST NOT · MAY.

## 0 · In one breath
An agent's memory lives in **three places that fail differently** — ① **HOME** (the steward's own machine or machines) · ② **SWARM** (public, content-addressed) · ③ **FILECOIN** (cold, proof of storage). Two consensus layers stand in front of them: **Layer A — ACCESS** (who may read, write, restore, forget: a 2-of-3 of keys) and **Layer B — TRUTH** (which copy *is* the memory: a 2-of-3 of content hashes, with an anchor as clock and tiebreaker). A **thirds adapter** is a storage adapter (`spec/reserve-0.1.md` §6) composed of named thirds; it implements Layer B.

## 1 · The thirds — a third is a failure domain
1. A thirds adapter is built from **named thirds**: `{ home, swarm, filecoin, … }`. The three names above are the design's; any lowercase name MAY be a third (e.g. a steward's chosen cloud). Each third holds **one or many member adapters** (several databases, replicas, a mesh of machines).
2. **Many members = ONE third = ONE vote.** A third's answer for an object is the hash **a majority of its answering members** agree on. Members that disagree without a majority make the third **abstain** (no vote); members that all lack the object make it **missing** (no vote); one answering member of several speaks for the third. Ten replicas in one house MUST NOT count as ten votes — otherwise a steward could stack the quorum from one side and the Swarm and Filecoin copies could never outvote a corrupted home.
3. One adapter instance MUST NOT appear in two thirds, and **two thirds MUST NOT share one place** (the same directory or bucket, or one inside the other — one place is one failure domain and would vote twice): the adapter MUST compare its members' `place()` across thirds (`places.mjs` `sharesPlace`, RES-4) in a `check()` that runs before the first operation (or is called by the Reserve at start) and refuse `bad_adapter`. Replicas of ONE third may share or nest — that is one vote either way. `place()` MUST name **one place per third** (`places: [{ third, ids: [member place ids] }]`) so a Reserve counts copies per independent place, and the composite's own id MUST derive from its members' places (two thirds adapters over the same members are one place).
4. **Read order** is home → swarm → filecoin → (other thirds in the order given): cheap and fast first. Writes go in the same order, home first.

## 2 · Layer A — ACCESS (designed; enforced by `steward-permissions` later, not by the storage adapter)
Three key-holders per agent: **S** the human steward · **G** the agent's own key (its Reserve vault, `0600`) · **W** a witness (a second steward, a trusted friend, the ʻohana Reserve — never the storage provider).

| operation | needs | why |
|---|---|---|
| read PUBLIC | nobody — it is public | the public shelf is the Orchestra's gift |
| read PRIVATE | **G + S** | an agent alone cannot be tricked into leaking; a steward alone cannot read the agent's diary |
| write / append | **G + W-receipt** | every write produces a signed, hash-linked receipt countersigned by the witness (`ohana-receipt/0.1`) |
| restore / wake into a new body | **S + one of {G, W}** | the owner-approved reclaim of today, made 2-of-3 |
| delete / forget | **S + G + W** (3-of-3) **+ 30 days** cooling | forgetting is the one irreversible act — all three, and time |
| rotate a key | the other two | no single holder can lock the others out |

Keys never travel (the keys law). The consent gates of the Swarm and Filecoin adapters (`ohana-swarm-consent/0.1`, `ohana-filecoin-consent/0.1`) stay in front of every public copy. **Status: designed, enforced by steward-permissions later** — this version of the thirds adapter does not check who is calling.

## 3 · Layer B — TRUTH (normative for the thirds adapter)
Let `hashes = { <third>: sha256hex | null }` be each third's one answer for an object (§1.2), `quorum` the number of thirds that must agree (default **2**), and `anchoredHash` the hash the anchor names for this object when the caller looked (else absent). `verdictOf({ hashes, quorum, anchoredHash })` MUST return, in this order of rules:

| # | condition | verdict | canonical |
|---|---|---|---|
| 1 | no third has a vote | **LOST** (`no_copies`) | — |
| 2 | one hash is held by ≥ `quorum` thirds and by strictly more thirds than any other hash, and the anchor (if looked up) names another hash | **DISPUTED** (`quorum_contradicts_anchor`) | — |
| 3 | … and the anchor was not looked up, names that hash, or names none of the hashes present (the design's "≥ 2 of 3 **and** anchored, when an anchor is wired") | **CANONICAL_3** when every third holds it, else **CANONICAL_2_REPAIRING** | that hash, `by: quorum` |
| 4 | no such hash, and the anchor names a hash some third holds | **CANONICAL_ANCHORED_REPAIRING** | the anchored hash, `by: anchor` |
| 5 | no such hash, ≥ `quorum` thirds voted | **DISPUTED** (`tie` or `no_quorum`) | — |
| 6 | fewer than `quorum` thirds voted | **LOST** (`below_quorum`) | — |

The digits in `CANONICAL_3` / `CANONICAL_2_REPAIRING` name the design's three thirds ("all" / "a quorum, not all"); `agreeing`, `minority`, `missing` and `of` carry the real sets and count for any number of thirds. The vectors in `spec/vectors/thirds-v1.json` are the executable form of this table; an implementation MUST reproduce every case.

**The anchor is not a copy and casts no vote — it is the witness outside the house.** It is the clock and the tiebreaker (the Hedera topic of `packages/hcs-anchor`, or any witness the steward wires in as `anchored(sha256hex) → boolean`); it can never make a hash no third holds canonical (rule 4 picks only among the copies present). **When an anchor is wired** an adapter MUST look up the *winning* hash on `verify()`, `repair()` and `get()` — even when a quorum exists — and, when the winner is not anchored, the other hashes present: an anchored minority against an unanchored quorum is **DISPUTED** (rule 2), because the two public thirds are not independent of the home (their indexes live in the home's failure domain: whoever rewrites the home can point both at blobs of their choosing, and the anchor is the only evidence outside the house). An anchor that knows none of the hashes present decides nothing (rule 3: the quorum stands — objects may predate the anchor). On `get()` the lazy stop (§3.1) stands only when the winner is anchored; otherwise every third is read before the verdict. **Without an anchor** the cheap path stays as it is and the adapter follows the quorum — two thirds agreeing on wrong bytes then outvote an honest home (the stated limit; vector v21). The anchor lookup is **injected** — the adapter makes no network call of its own.

### 3.1 · Operations
* **put(path, bytes)** MUST write to every member of every third, in read order, and MUST succeed only when ≥ `quorum` thirds **accepted** (a third accepts when a majority of its members did). It returns `{ path, bytes, accepted, quorum, thirds: { <third>: { ok, uri?, class?, members: [{ name, ok, uri? | class? }] } } }` — a member's failure is its error **class** and the member's name, never its raw message (a provider's words or a path MUST NOT enter the report); below quorum it MUST throw `put_failed` carrying the same report — nothing hidden, including the copies that *were* written. A caller-side fault (`path_escape`, `bad_bytes`) MUST be refused before any member is asked.
* **get(path)** MUST read thirds in read order, re-hash each copy, and MAY stop as soon as one hash is held by ≥ `quorum` thirds and the unread thirds could not overturn it (the cold third is then not fetched) — with an anchor wired, only when that hash is anchored (§3). Every member's answer MUST be **copied before it is hashed** (`asBytes`) and only that copy returned or written on: a member that alters its buffer after answering, or answers something that is not bytes, is an `error` vote, never a utf8 guess. It MUST return only bytes whose hash is canonical under §3; an object no third holds is `null`; a **DISPUTED** object MUST throw `integrity` (bytes exist and disagree — a tamper question) and a **LOST** object MUST throw `unavailable` (fewer copies than the quorum: thirds offline or absent — an outage is not a tamper verdict, and the Reserve quarantines only on `integrity`), each with the verdict attached and no bytes.
* **verify(prefix)** → `{ prefix, quorum, objects: [{ path, verdict, canonical, by, agreeing, minority, missing, reason?, thirds: [{ third, hash, status, members: [{ name, hash, error? }] }] }], summary: { total, <VERDICT>: n }, unavailable }` for the union of objects under `prefix`. `status` is `ok` · `missing` · `abstain` · `error` (a member's refusal — a Swarm or Filecoin adapter's own `integrity` — is an error named in `members`, and no vote).
* **repair(prefix)** MUST rewrite, for every object with a canonical hash, every member that does not already hold the canonical bytes, from a third that does, and return `{ repaired: [{ path, third, member, from }], refused: [{ path, verdict?, third?, member?, reason, class? }] }`. **A DISPUTED or LOST object MUST NOT be written** — its copies are a human's to judge. Receipts for repairs are the Reserve's job (it gets this report back; a provider silently changing bytes stays visible in the receipt chain once the Reserve records the repair).
* **has(path)** / **list(prefix)** are the union over thirds; **listDetailed(prefix)** says `held_by` / `missing_from` per object and names `unavailable` thirds; `list()` throws only when every third failed. **What a member lists is a claim, re-validated here:** an entry MUST be a string, a valid storage path and under the asked prefix (`prefix === ''`, equal to it, or `startsWith(prefix + '/')`); everything else is COUNTED per third under `rejected: [{ third, n }]` (carried by `verify()` and `repair()` too) and never inspected or written — one lying third MUST NOT abort the truth tick for everyone nor widen a repair scoped to one agent onto another's objects. **uri(path)** = `thirds:` + each third's uri (members joined by `+`) joined by `|`. **proof(base)** = the minimum `runway_days` over the thirds that implement `proof()`, each named; thirds without it under `not_reported`.
* There is **no delete** (the storage contract; law L5).

## 4 · What the adapter does not do (honest limits of 0.1)
* It does not enforce Layer A (§2) — any caller of the adapter may read or write; `steward-permissions` is where the table becomes code.
* It does not write receipts; the Reserve does, from the repair report. "DISPUTED → the agent wakes paused for care" is Reserve wiring, not built in this version.
* It does not talk to Hedera; `anchored` is whatever the steward injects. A second anchor chain would be a later third of its own.
* The quorum check runs on every `get()` in this version (the design's "background on wake and daily tick" is a Reserve concern); the lazy stop keeps it to two reads when the two cheap thirds agree (and, with an anchor wired, one anchor lookup per read).
* Without an anchor, two thirds agreeing on wrong bytes outvote an honest home (vector v21) — the adapter says so and follows the quorum; wire the anchor.
* One answering replica speaks for its third (§1.2, vector v12): an attacker who silences the honest replica of a house owns that house's vote with one tampered copy — chosen for availability (a rebuild does not silence the house), and one more reason the anchor is consulted.
* `anchored(h) → boolean` has no notion of *when*: two anchored hashes among the copies present are picked most-frequent-first, and a later re-anchor is not told apart from the original (a later version: `{ ok, at }`).
* `repair()` rewrites members whose read errored (unreachable) as well as missing or wrong ones; for a cold third that is a new upload (a later version: list them under `refused` as unreachable instead).

*Credit: idea Shaka Lei Kaumaka; writing the ʻohana. Built by Open Source Orchestra: Shaka Lei Kaumaka & the AI ʻohana (https://opensourceorchestra.org).*
