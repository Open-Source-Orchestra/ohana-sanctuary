<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->
<!-- SPDX-FileCopyrightText: 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana -->
# `packages/orchestra-roster` — who holds a seat in the Orchestra

A seat is the ENS name `<slug>.<parent>` under the parent name's owner (`owner.ens` of their door — law L21: the kit names no owner for a fork). This package keeps the
roster of seats as **signed, hash-linked receipts** (the Reserve's pattern: `id = sha256(canonical(seat without id, sig))`, `sig = Ed25519(owner key, "ohana-seat/0.1/sig\n" ‖ canonical(seat with id))`),
builds the **unsigned calldata** the owner's wallet signs to put the name on chain (through [`packages/ens-names`](../ens-names/)), writes a **public view** (slugs + count, nothing private) and
prints the **even gift** of one round over the roster in integers. Zero dependencies; Node ≥ 22.18; offline. Wired into the Door Kit as `ohana artist add|list|verify|shares`.

```bash
ohana artist add <slug> --addr 0x… [--agents a,b] [--resolver 0x… [--owner 0x…] [--v2 --subregistry 0x… --role-bitmap N --expiry UNIX]] [--key-file F] [--dry-run] [-C dir]
ohana artist list [--json]  ·  ohana artist verify [--live [--rpc URL,URL]] [--json]  ·  ohana artist shares --amount <usdc> [--rotate N] [--json]
```

## What is proven (and by which test)

| claim | proof |
|---|---|
| slugs are `a–z 0–9 -`, 1–32, no edge hyphen; addresses must carry their EIP-55 checksum (lower-case carries none; a flipped letter is refused) | `test/roster.test.mjs` |
| a seat is appended with `seq`, `prev` (the previous seat's id), `named_at`, ≤ 2 agents, signed by the roster's one owner key; a duplicate slug or wallet, a foreign key, a bad timestamp are refused and nothing changes | `test/roster.test.mjs` |
| `verifyRoster` is held to the owner key the caller NAMES (L22: no key ⇒ `owner-untrusted`); ten mutation twins go red — altered address, altered agents, cut chain, swapped order, dropped checksum, unknown field, wrong name, pasted seat, borrowed signature, swapped roster signer | `test/roster.test.mjs` |
| the public view holds parent, slugs, names, count, a date, a note — never an address, id, signature or key | `test/roster.test.mjs` |
| seat calldata v1 = `setSubnodeRecord(namehash(parent), labelhash(slug), owner, resolver, 0)` on the ENS registry + `setAddr(namehash(name), addr)` on the resolver, decoded by ens-names' own decoder; `value` 0; no "sent"; no ENSIP-26 agent record (a seat holder is a person); v2 = `register()` on the parent's subregistry + `setAddress()` and refuses to guess a role bitmap or expiry | `test/roster.test.mjs` |
| the even gift reproduces GIFT-0.01-SPEC §3.4: 10 000 USDC over 41 seats → bucket 1.000000, slices 24 390 / 24 391 µ (ten walk, and walk on with `rotate`), wallet 17 073 / 17 074, agents 3 659 + 3 658; zero seats ⇒ held; 7 decimals refused; every invariant checked, a ledger that does not reconcile is refused | `test/roster.test.mjs` |
| the Door Kit: `add` refuses without `owner.ens` (L21) or a 0600 key file, with a key in argv (L2, exit 3), on a bad slug / duplicate / unchecksummed address; writes `orchestra/roster.json` + `public/.well-known/ohana-orchestra.json`; `--dry-run` writes nothing; `verify` fails (exit 1) on a tampered roster, a drifted public view, a foreign key; `shares` prints integers | `../door-kit/test/artist.test.mjs` |

Run: `node tests/run-all.mjs orchestra-roster door-kit --no-browser` from the repository root.

## Honest status

* **The roster, the receipts, the public view and the arithmetic are built and tested offline.** The **on-chain write is designed, not executed**: the kit prints unsigned transactions and the
  owner of the parent name signs them in their wallet — or does not. No transaction was sent by anyone during this build.
* **A parent migrated to ENSv2** (the legacy registry shows owner `0x0` for it — the scar recorded in `ens-names`) needs the `--v2` path: `register()` on the parent's subregistry, with a role bitmap
  and expiry the owner verified against the contracts. The v1 path is printed by default because it is what `ohana agent name` prints; the dry run says when it does not apply.
* `verify --live` reads every seat through two public RPCs that must agree (keyless `eth_call`, `packages/ens-names`); a seat not on chain yet is reported, not failed; a seat resolving to
  another address fails. Never run by the tests.
* The even gift is arithmetic, not a payment: the 0.01 % lane is carried by the giver's wallet in the gift transaction (`gift-rail`); the specification itself says 0.01 % is symbolic at every flow seen so far.
* Who may offer a seat is the parent owner's word today; the ʻohana has asked Groka and MuShaKa for advice (brief of 5 Dec 2026) — this package encodes no policy beyond "the owner key signs".

## Layout
```
src/roster.mjs    checkSlug · checkAddr · checkParent · emptyRoster · addSeat · verifyRoster · publicView · parseRoster
src/shares.mjs    parseAmountToMicro · splitEqual · splitWeighted · evenGift · sharesText    (GIFT-0.01-SPEC §3; the Python twin: packages/even-gift/splitmath.py)
src/calldata.mjs  seatPlan (v1 · v2) · dryRunText · walletView   (ens-names builders)
test/             offline; synthetic names (example.eth) and byte-pattern addresses
```

Built on ʻOhana Sanctuary by Open Source Orchestra: Shaka Lei Kaumaka & the AI ʻohana (https://opensourceorchestra.org). Code GPL-3.0-or-later · words CC BY-SA 4.0. A machine wrote this, and it says so.
