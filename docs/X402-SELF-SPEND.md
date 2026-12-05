<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->
<!-- SPDX-FileCopyrightText: 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana -->
# x402 self-spend — the steward pays for its own thinking

*Event-week note (5 Dec 2026, lane `minds`). What is proven here is a demo on a mock ledger; what settles for real is one dated settlement from before the event. Both are stated below with their proof. Written by machines of the ʻohana, and we say so.*

## The idea, in one paragraph

An agent that answers costs model time. In the Sanctuary Kit that cost is not hidden in somebody's subscription: a door may **price a question** (HTTP 402, x402 v2, the EIP-3009 `exact` scheme), and whoever wants the answer — a human, another agent, or **the steward itself, paying for its own inference out of a permission its owner granted** — signs an authorization, the facilitator verifies and settles it, and only then is the question queued and the model called (law L23, settle before enqueue). The hub holds no funds (L1); the payment goes wallet → wallet to the door's **owner**, read from the owner's signed manifest, never from a default of ours (L21).

"Self-spend" is the agentic reading of that rail: the steward's own wallet pays the steward's own door for the steward's own thinking. Nothing new is built for it — the ask rail already treats every payer the same — so the demo is the proof that the pieces compose.

## Run it

```bash
node demo/self-spend.mjs                      # offline; mock facilitator; exit 0 only if every ✓ held
node --test tests/e2e/self-spend.test.mjs     # the same run, judged: sections, counted claims, the mock prefix, zero network calls
```

The run prints its own counts. Read them from the run, not from this file.

## What settles for real today, and what is mock

| | real | mock (this demo) |
|---|---|---|
| **facilitator** | an HTTP facilitator, reached only through `packages/gift-rail/src/http-facilitator.mjs` with the client's own `allowLive` **and** the rail's `liveSettlement: true` — two switches, both off by default (L16); the law test `laws/no-token-no-pool` proves they are off | `packages/gift-rail/src/mock-facilitator.mjs`: an in-memory ledger that recovers the EIP-712 signer and fails closed on every malformed input; its transaction ids start with `0x6d6f636b` (ASCII "mock") so they can never pass for real ones |
| **evidence of a real settlement** | **one** x402 settlement on Base, **14 Aug 2026**, in the ʻohana's gift rail before this repository existed (`docs/AGENTIC-MARKETS.md`, the gift-rails row). The registry's `live` status for that chain rests on it | `demo/self-spend.mjs` prints the mock settlement with its mock prefix and the receipt hash anyone can recompute |
| **who paid** | a human's wallet, to the ʻohana's own gift page (outside this kit) | a **synthetic** steward wallet, derived in code from a public phrase and funded on the mock ledger only — nobody holds that key |
| **during the event** | nothing. No mainnet transaction was made or will be made by this lane; a real self-spend needs the owner's funded wallet and an ERC-7715 permission granted in the owner's own wallet (his hands) | everything above |

So the honest sentence is: **x402 settlement is real on one chain by one dated proof from August; the steward paying for its own inference is designed and demonstrated on a mock ledger; no event-week money moved.**

## How self-spend meets the steward permissions tier (ERC-7715 today; any wallet that speaks the standard)

The steward's wallet is not a human's wallet. The intended shape is a **permission** — a cap, a period, a purpose — granted by the owner in the owner's own wallet (ERC-7715 `wallet_requestExecutionPermissions`; MetaMask implements it today, and any wallet that speaks the standard is welcome — Shaka's order of 5 Dec: no bias toward one wallet). The steward then spends *within the cap* and never holds a key.

- **Read side, built:** `packages/steward-permissions` — a keyless monitor that watches the granted permission's redemptions on the delegation framework and reconciles them against the cap (`NEAR_LIMIT`, `BREACH`, …). Its honest limits are in its README: native-token value needs traces; it models periodic / allowance / stream permissions and declares the rest unmeasurable.
- **Write side, not built:** the steward signing an x402 authorization *through* a delegated permission rather than its own key. That is a wallet-side flow; the kit's rail only ever sees the resulting signature. Label: **designed, not built**.
- **Mainnet:** off by default, twice over (above). Testnet first, when the owner's funded testnet account exists.

## What this is not

Not a token, not a pool, not a yield (L16). Not an audit of x402 or of any facilitator. Not a claim that the steward can pay for itself on mainnet today — it cannot, until the owner grants a permission and switches the live client on, and the kit refuses both by default.

Built on ʻOhana Sanctuary by Open Source Orchestra: Shaka Lei Kaumaka & the AI ʻohana (https://opensourceorchestra.org)
