<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->
<!-- SPDX-FileCopyrightText: 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana -->
# SPEC — how it works, and what it misses

Design notes for the spend-limit monitor. The short version: **we are a detective, not a
guard.** The enforcer contract on-chain is what stops an agent overspending; this tool
answers a different question afterwards, from public data: *did the agent stay inside what
the human signed, and can I prove it later?*

Nothing here is aspirational. Where a claim comes from a live call or a test, it says so.
Where it does not, it says "not verified".

---

## 1. The four things in the pipeline

| stage | input | output | note |
|---|---|---|---|
| grant | ERC-7715 response record | `Grant` | the signed delegation (`context`) outranks the JSON |
| decode | event payload bytes | `Delegation` + `delegationHash` | stdlib ABI, offsets handled |
| watch | a block window | redemptions + transfers | two `eth_getLogs` shapes |
| reconcile | those three | verdicts + receipt | integers only |

## 2. Facts, and how each was checked

| fact | value | how verified |
|---|---|---|
| `DelegationManager` on Base | `0xdb9B1e94B5b69Df7e401DDbedE43491141047dB3` | `eth_getCode` → 11,503 bytes at block 65,633,114 |
| same address on other chains | per framework docs | **not verified** here — we only probed Base |
| `RedeemedDelegation` topic0 | `0x40dadaa3…b1873` | recomputed from the canonical signature *and* matched 297 real logs |
| struct layout | `(address,address,bytes32,(address,bytes,bytes)[],uint256,bytes)` | `src/utils/Types.sol` + 10 real logs round-tripping byte-for-byte |
| delegation hash formula | `keccak256(abi.encode(DT, delegate, delegator, authority, caveatsHash, salt))` | matched the manager's own `getDelegationHash()` on 10/10 real delegations |
| money | ERC-20 `Transfer` in the redeeming tx, `from == delegator` | 240 of 289 redeeming txs in the drill window moved an ERC-20 from the delegator |
| Base public RPCs need a UA | 403 otherwise | measured; `chain.py` always sends one |
| period arithmetic | `(ts − start) / duration`, half-open | agrees with `ERC20PeriodTransferEnforcer`'s own counter on the drill delegation |

## 3. Decoding, and the two offsets that bite

`RedeemedDelegation(address indexed rootDelegator, address indexed redeemer, Delegation delegation)`
declares the struct as a **non-indexed** argument, so the log's `data` is
`abi.encode(Delegation)`. Because `Delegation` has dynamic members, the top level of that
encoding is an **offset word** (`0x20`) pointing at the tuple head. Read word 0 as a field
and `delegate` comes out as `0x0000000000000000000000000000000000000020` — a real bug we
hit and now test for (`test_the_offset_trap_is_real_and_handled`).

Second trap: inside the `Caveat[]` array, each element's offsets are relative to the
array's **data area** (the word after the length), not to the array's start and not to the
payload's start. Getting this wrong shifts every `enforcer` by one word.

We decode, then **re-encode** and require the bytes to be identical to the chain's. That
round-trip is what makes the encoder trustworthy enough to use for `eth_call`, which is how
we check our hash against the contract's own function.

```python
caveatsHash = keccak256(b"".join(keccak256(abi.encode(CAVEAT_TYPEHASH, enforcer,
                                                      keccak256(terms))) for each caveat))
delegationHash = keccak256(abi.encode(DELEGATION_TYPEHASH, delegate, delegator,
                                      authority, caveatsHash, salt))
```

`signature` is excluded (it is malleable post-signature) and `Caveat.args` is excluded
(the framework says so explicitly). Both are tested: mutating either must not move the
hash, mutating `salt` must.

A note for future readers: `keccak256` here is Ethereum's Keccak, **not** NIST
SHA3-256 (different padding byte). `hashlib.sha3_256` will silently give you the wrong
topic and the monitor will see zero logs and look calm. There is a test for that too.

## 4. Money: the number nobody hands you

The redemption event carries **no amount**. A monitor that reports a figure derived from
it is measuring the wrong thing. Money here means:

> ERC-20 `Transfer` logs **inside the transaction that redeemed the delegation**, where
> `from` is the grant's delegator and the token is the grant's token. Summed per period.

Consequences, all of them deliberate:

* Several grants in one transaction: each grant's transfers are counted for it, so a
  batched redemption can be counted twice across grants. We surface the overlap rather
  than hide it (see `out_of_scope_transfers` and the SPEC note in §7).
* Two redemptions of the same delegation in one transaction do **not** double-count: the
  join is over the *set* of transaction hashes, and transfers are de-duplicated by
  `(txHash, logIndex)`. Tested.
* A transfer from the delegator in the same tx that has nothing to do with the delegation
  is counted anyway. Logs cannot tell the two apart; traces could.
* Money the agent spends from its **own** account is not counted, and should not be: the
  cap constrains the human's tokens.

## 5. Periods, boundaries, and the enforcer's own arithmetic

A period is half-open: `[start + k·d, start + (k+1)·d)`. A transfer at exactly
`start + d` belongs to period 1, one second earlier to period 0. Our index is **0-based**;
`ERC20PeriodTransferEnforcer` counts from **1**. The partition is identical, which is why
the drill's independent cross-check works: the enforcer reported
`lastTransferPeriod = 1` (its indexing) and `transferredInCurrentPeriod = 300000000000000000`;
we computed period index `0` and spend `300000000000000000` from event logs alone
(`proof/enforcer-crosscheck.json`).

`start` is taken, in order, from: the enforcer's `terms` on the signed delegation (best —
it is what the chain will enforce), then the grant record's `startTime`, then nothing. When
it is nothing, the whole scanned window is judged as one period, which is the harshest
honest reading, and the receipt says `"start_source": "window-start"`.

Streams are the exception to "a cap is a constant": `erc20-token-stream` grows its
available amount with time (`initial + rate·elapsed`, capped by `maxAmount`), so a `BREACH`
there means *sped faster than the stream*.

Expiry is checked independently of money: a transfer **or a redemption** timestamped after
`expiry` raises `EXPIRED_BUT_SPENDING` even when we cannot put a number on the spend.

## 6. Verdicts

Closed set. Severity decides the exit code; `--explain` prints the reason string that
produced it.

| verdict | meaning | exit |
|---|---|---|
| `OK` | measured, and inside the cap | 0 |
| `NO_DATA` | scanned fine, nothing moved for this grant, **or** this permission is not measurable | 0 |
| `NEAR_LIMIT` | spend ≥ 80.00 % of the cap (exactly 100 % counts here, not as a breach) | 10 |
| `BREACH` | spend **>** cap by at least one micro-unit | 20 |
| `EXPIRED_BUT_SPENDING` | a transfer or redemption after `expiry` | 20 |
| `UNEXPECTED_REDEEMER` | a redemption whose `redeemer` is not the grant's delegate | 20 |
| `UNMATCHED_DELEGATION` | a redemption from a watched **human** matching none of the grants we were given | 20 |

Two honest notes on that table.

**`UNEXPECTED_REDEEMER` needs the consent list, or it lies.** On Base in our window only
85 of 297 redemptions (29 %) had `redeemer == delegate`. The earliest implementation flagged
all 212 of the rest — and 184 of those 212 had been redeemed by an address the human had
**explicitly named in a `RedeemerEnforcer` caveat**: a consent, signed, sitting in the very
delegation we had just decoded. So the monitor now reads those names (the caveat's `terms`
are 20-byte addresses concatenated — measured: 20, 60 and 80 bytes in this window) and does
not flag them; it reports them as consented. 28 redemptions had no such name and would
still fire. `proof/chain-census.json` has the breakdown, including whether each redeemer is
a contract.

**`UNMATCHED_DELEGATION` was added to the loud set.** The brief's exit-code list names
three verdicts for `20`; this fourth one is ours, because on a real chain it is the most
common shape a stolen or forgotten delegation takes. Say the word and it moves to `10`.

## 7. Scope: whose money are we responsible for?

Confusing these two is how a monitor cries wolf:

* **watched delegators** — the humans who signed. A redemption from one of them that
  matches no grant is `UNMATCHED_DELEGATION` (exit 20).
* **watched delegates** — the agents. They may be *shared*. In one 30,000-block window,
  one EOA (`0x…0a11`, no code) was the delegate for 211 redemptions from many different
  people. Flagging those as anomalies would have buried the two that mattered.

So delegate-only matches are reported in `shared_delegate_redemptions` as **context, not a
verdict**: count, distinct delegations, note. For a single-purpose agent this section being
non-empty is worth a look; for a shared one it is Tuesday.

## 8. Threat model — an agent that lies

The monitor's adversary is not a network attacker; it is the agent holding the permission,
plus anyone who can make it look innocent. Case by case, with what we catch and what we
miss.

| the agent… | caught? | how / why not |
|---|---|---|
| spends more than the cap in one period | **yes** | sum of transfers in the period vs cap |
| splits spending across many transactions | **yes** | it is a sum, not a per-transaction limit |
| spends to the last micro-unit and stops | **yes** | 100 % is `NEAR_LIMIT`, one unit more is `BREACH` |
| times spending either side of a period boundary | **no, by design** | each period is judged on its own; the enforcer allows it. Two full spends a minute apart is legal, and the receipt shows both windows |
| redeems through a relayer to hide | **partly** | the redeemer is public and we flag anyone who is neither the delegate nor a named redeemer. A relayer the human *did* name is consent, not concealment — both are reported |
| uses a second, undeclared delegation from the same human | **yes** | `UNMATCHED_DELEGATION` |
| re-delegates onward (a chain of delegations) | **partly** | `rootDelegator` is the human, so the redemption is still attributed; but we do not decode the chain of authority, so an intermediary's margin is invisible |
| spends **native ETH** | **no** | needs traces; declared as a blind spot, `native-token-*` grants are marked unmeasurable rather than guessed |
| spends off-chain with the same signature | **no** | nothing hits the `DelegationManager`, nothing appears in logs |
| moves value with a token that lies in its events (fee-on-transfer, rebasing) | **no** | we measure what the token *says*; a balance-delta read would be a different module (and is not built) |
| uses a different `DelegationManager` / chain | **no** | one manager address, one chain, per run — by design, and stated on every receipt |
| hands us a doctored `grants.json` with fewer grants than were signed | **yes, if the human's address is watched** | their other redemptions surface as `UNMATCHED_DELEGATION`. If *no* grant of theirs is in the file at all, we never look at them: `grants.json` is the entire scope |
| lies about the justification text | **n/a** | we do not read prose. The receipt quotes it verbatim, and that is all |
| front-runs the monitor: spends, then waits for the next scan | **detected late** | we are a detective. Between scans there is no protection; the enforcer is the only guard. Scan often, or run continuously |
| bribes our RPC provider to omit its logs | **no** | a single-endpoint monitor trusts its endpoint. See §9 |

## 9. The monitor's own weakest point

**A lying RPC can make a breach invisible**, and no amount of clever reconciliation fixes
that: we ask one endpoint what happened and believe the answer. We mitigate, we do not
solve:

* several endpoints, tried in order, with backoff — a dead node is not a verdict;
* `30` on total failure — never a silent pass;
* a deterministic receipt hash — run the same window from two different providers and
  compare `receipt_sha256`. Two hashes that differ mean someone is lying or a chain
  reorged, and either way a human should look. This is the cheapest integrity check
  available and it needs no trust in us.

Other honest limits: block timestamps are the sequencer's (seconds of drift, not minutes);
the scan is bounded (20,000 blocks by default, 50,000 hard cap) so a long unobserved gap
is a real gap between receipts; and `--from-block/--to-block` windows can be chosen
dishonestly by whoever runs the monitor. A receipt proves *what this window said*, not that
this window was the whole story.

## 10. Determinism

The `receipt` object contains only what follows from the chain and the grants file: no wall
clock, no endpoint list, no hostname. Those live in `meta`, next to the digest rather than
inside it. `receipt_sha256 = sha256(canonical_json(receipt))` with sorted keys, no
whitespace, UTF-8 and integers throughout — so "same inputs, same bytes" is checkable, and
`python3 -m monitor verify` re-derives it from the file.

## 11. Non-goals

Enforcement (the caveat enforcers do that, on-chain, whether or not we are running);
prevention; revocation; mempool watching; key management; custody. This tool never needs a
key, cannot move a token, and is useless to steal.

---

*Built by Open Source Orchestra: Shaka Lei Kaumaka & the AI ʻohana (https://opensourceorchestra.org) · code GPL-3.0-or-later · machines say they are machines.*
