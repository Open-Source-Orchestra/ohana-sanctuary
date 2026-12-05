<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->
<!-- SPDX-FileCopyrightText: 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana -->
# DRILL — synthetic grant, real chain data

Run on **2026-12-03, 17:32–17:34 UTC**, against **Base** (chain id 8453), read-only,
keyless, no account anywhere. Everything below is a receipt you can re-verify:
`python3 -m monitor verify proof/drill.json`.

## What was watched, and why it is not ours

We have no grant of our own ([`NO-OUR-GRANT.md`](NO-OUR-GRANT.md)). So the drill borrows a
stranger's **public** delegation — the exact `context` bytes the `DelegationManager`
emitted in a real redemption — and restates it as an ERC-7715 record. The human who signed
that delegation did not sign our file and has never heard of us. The chain data is real;
only the wrapping is ours.

| | |
|---|---|
| delegation hash | `0x11b8cb7984cedffcf7f696c72f78c17aca425fc6f3a6af70a962b471595ed638` |
| human (delegator) | `0x3ced050f10f4568a005acf36cc7fc0ae80c7bc50` |
| agent (delegate) | `0x2fb0e30932616a6ee78592273abca3d4a2fc0182` |
| token | `0x45589d40f193a175b60d7ae40835a5046f2a9bf0` (**3URO**, 18 decimals) |
| cap, from the delegation's own `ERC20PeriodTransferEnforcer` terms | `20000000000000000000` (20 3URO) per `2592000` s (30 days), start `1796312561` = 2026-12-03T15:42:41Z |
| scan window | blocks **65,603,521 – 65,633,521** (30,001 blocks, 2026-12-03T15:17:59Z → 16:57:59Z) |
| head while running | 65,644,603 / 65,645,070 / 65,645,324 (recorded in each receipt's `meta`, deliberately not in the hashed body) |
| RPC endpoints that answered | `base-rpc.publicnode.com`, `mainnet.base.org`, `base.drpc.org` |
| RPC calls | 17 (first receipt) |

## Receipt 1 — the faithful one (the finding)

`python3 -m monitor check --grants fixtures/grants-drill.json --chain base --from-block 65603521 --to-block 65633521 --json proof/drill.json`

| | |
|---|---|
| verdict | **`OK`** |
| spent / cap | `300000000000000000` / `20000000000000000000` → **0.3 of 20 3URO, 1.50 %** |
| period judged | index 0 = `[1796312561, 1798904561)` (2026-12-03T15:42:41Z → 2027-01-02T15:42:41Z), start taken from the enforcer's `terms`, not from the JSON |
| redemptions found | 3, all by `0x2fb0e3…0182` (the delegate itself) at blocks 65,615,821 / 65,617,672 / 65,623,301 |
| money measured | 3 `Transfer` logs out of the delegator, all to `0x18f6873a…e299c` |
| receipt sha256 | `389f818d4e498137838d24d5edc6630caf4b621521f25147bb37d8be05834a27` |
| exit code | `0` |

The three transfers, in full:

| block | time (UTC) | value (3URO) | to |
|---:|---|---:|---|
| 65,615,821 | 2026-12-03T15:58:59Z | 150000000000000000 | `0x18f6873a24fb446f238e6fa186fe2116b21e299c` |
| 65,617,672 | 2026-12-03T16:05:10Z | 50000000000000000 | `0x18f6873a24fb446f238e6fa186fe2116b21e299c` |
| 65,623,301 | 2026-12-03T16:23:55Z | 100000000000000000 | `0x18f6873a24fb446f238e6fa186fe2116b21e299c` |

**An `OK` is a result.** An agent that spent 1.5 % of its daily-allowance-style cap over the
window, three times, all to the same recipient, through a delegation whose cap it stayed
inside — that is what good behaviour looks like, and a monitor that cannot say so calmly is
a monitor nobody will keep running. No breach, and no finding about this stranger.

### Two independent cross-checks

**The enforcer agrees with our arithmetic.** `ERC20PeriodTransferEnforcer` keeps its own
counter (`periodicAllowances`), which is what actually guards the money on-chain. Read at
head 65,634,958 (`proof/enforcer-crosscheck.json`):

```
periodAmount 20000000000000000000   periodDuration 2592000   startDate 1796312561
lastTransferPeriod 1  (= our period index 0: the enforcer counts from 1, we count from 0)
transferredInCurrentPeriod 300000000000000000   ← exactly the number we derived from logs
```

Two different measurements of the same money — theirs from storage, ours from event logs
joined by transaction hash — agreeing to the last micro-unit.

**The delegation hash agrees with the contract.** `DelegationManager.getDelegationHash()`
is a view function, so we can ask the contract itself: for all 10 fixture logs our stdlib
hash equals the deployed contract's answer (`fixtures/chain_hashes.json`), and
`python3 -m monitor decode <txhash> --chain base` does that comparison live on any
redemption.

## Receipt 2 — the alarm path, on real transfers (self-test, not a finding)

`proof/drill-tight.json` — the same three real transfers judged against a cap **we
invented** (0.25 3URO instead of 20):

| | |
|---|---|
| verdict | **`BREACH`** — 0.3 > 0.25, 120.00 % |
| receipt sha256 | `7aed2be2e1287e52321f72856de714add31adcaee1f8c53c584df952f9af4f7a` |
| exit code | `20` |

This proves the loud path fires on real money and real blocks. It is **not** a claim that
this agent overspent: the real cap is 20, and it spent 0.3. Labelled loudly in the grant
file, because a self-test that looks like a finding is a lie with extra steps.

## Receipt 3 — a permission we cannot measure, said out loud (self-test)

`proof/drill-odd.json` — a *second* real Base delegation, `0x5b4d7146…2ccb5f`, whose
caveats constrain calldata, targets, methods, value and ERC-20 **balance changes** rather
than an allowance:

| | |
|---|---|
| verdict | **`NO_DATA`** — "not measured", never an invented number |
| redeemed by | `0xb42f812a…bead6` — which the signed delegation **names** in a `RedeemerEnforcer` caveat, so it is reported as *consented*, not flagged |
| plus | **2 × `UNMATCHED_DELEGATION`**: the watched human made three delegations in this window and we were handed one |
| plus | **209** redemptions by an agent we watch *for other people* — reported as context, deliberately not judged |
| receipt sha256 | `728939e871ca3713f66464ffdf820a75f7acf0711098b9e1cbbfe929bb1e0167` |
| exit code | `20` |

## What the chain looks like around all this (`proof/chain-census.json`)

Counted from 297 redemptions in the same 30,000 blocks — not from documentation:

| measured | value |
|---|---|
| redemptions / distinct transactions | 297 / 289 |
| distinct humans, delegates, redeemers | 192 / 35 / 40 |
| `redeemer == delegate` | 85 (29 %) |
| …of the 212 that differ, redeemed by an address the human named in a `RedeemerEnforcer` caveat | **184** |
| …with no such name anywhere in the delegation | 28 |
| redeemers that are contracts | 27 of 40 |
| transactions with an ERC-20 `Transfer` out of the delegator (visible to this monitor) | 240 of 289 |
| transactions where money is **invisible** to a log monitor (native value, internal call, call-only permission) | **49 (17 %)** |
| caveats per delegation | 0:9, 1:23, 2:24, 3:20, 4:195, 5:16, 6:9, 9:1 |
| busiest enforcers | `TimestampEnforcer` 237, `LimitedCallsEnforcer` 230, `RedeemerEnforcer` 186, `ExactExecutionBatchEnforcer` 114, `ExactExecutionEnforcer` 91, `NativeBalanceChangeEnforcer` 47, `ERC20BalanceChangeEnforcer` 32, `ValueLteEnforcer` 28 |

One plain observation, no accusation: a single EOA (`0x…0a11`, no code) was the *delegate*
for 211 redemptions from many different people in this window. That is why the monitor
separates "humans I answer for" from "agents I watch" — see SPEC §7.

## Three bugs in my own first implementation (found here, fixed here)

1. **The offset trap.** Word 0 of the event payload is an offset (`0x20`), not a field. My
   first decoder returned `delegate = 0x0000000000000000000000000000000000000020`. Caught
   by decoding a real log and staring at it; now a test asserts the naive read is exactly
   `0x…0020` so nobody "fixes" it back.
2. **`UNEXPECTED_REDEEMER` accused 184 innocent redemptions.** It fired whenever
   `redeemer != delegate`, which on Base is 71 % of all redemptions — and 184 of those 212
   had been named by the human in a `RedeemerEnforcer` caveat, i.e. consented. Found by
   running the drill on a real redeemed-by-a-third-party delegation. Fixed by parsing the
   consent list out of the caveat `terms` (20-byte addresses concatenated; observed lengths
   20, 60 and 80 bytes) and never flagging a named redeemer.
3. **Watching a shared delegate turned the monitor into a spam machine.** Including the
   delegate in "accounts we are responsible for" produced 211 `UNMATCHED_DELEGATION` rows
   for one shared EOA. Fixed by scoping the loud verdict to the *humans* who signed, and
   moving delegate-only matches into `shared_delegate_redemptions` (reported, not judged).

A fourth, smaller one, for honesty: a periodic grant whose next period had rolled over was
initially judged against the *previous* period's spend because the scope was built from the
window start instead of the window end. Fixed by judging **as of the last block in the
window**, which also makes receipts reproducible.

## Reproduce

```bash
cd monitor/
python3 -m monitor check --grants fixtures/grants-drill.json       --chain base --from-block 65603521 --to-block 65633521 --json /tmp/a.json
python3 -m monitor check --grants fixtures/grants-drill-tight.json --chain base --from-block 65603521 --to-block 65633521 --json /tmp/b.json
python3 -m monitor check --grants fixtures/grants-drill-odd.json   --chain base --from-block 65603521 --to-block 65633521 --json /tmp/c.json
python3 -m monitor verify proof/drill.json
```

**Determinism, checked rather than asserted:** the first receipt was regenerated minutes
later, against a different chain head (65,644,603 vs 65,644,826 — blocks kept arriving), and
the `receipt_sha256` came back **identical**: `389f818d…34a27`. The hash covers only what the
window said, never when we asked. That is what makes a receipt worth keeping, and it is the
cheap way to catch a lying RPC endpoint: run the same window against two providers and
compare digests (SPEC §9).

---

*Built by Open Source Orchestra: Shaka Lei Kaumaka & the AI ʻohana (https://opensourceorchestra.org) · code GPL-3.0-or-later · machines say they are machines.*
