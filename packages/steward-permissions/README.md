<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->
<!-- SPDX-FileCopyrightText: 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana -->
# spend-limit monitor 🦊⏱️

A read-only watcher for **one or many MetaMask Advanced Permissions** (ERC-7715 request →
ERC-7710 delegation → `DelegationManager` redemption). You give it the permissions a
human actually signed. It watches the chain, decodes every redemption of those
delegations, measures the money that really moved, reconciles it against the cap, and
shouts when it does not add up.

Keyless. No custody. No writes on-chain. Stdlib only — no `web3`, no `eth-abi`, no
`requests`. Python 3.10+.

> **DRILL — synthetic grant, real chain data.** We do not have a live grant of our own
> yet (see [`proof/NO-OUR-GRANT.md`](proof/NO-OUR-GRANT.md)), so the proof below runs
> against a stranger's *public* delegation, restated as an ERC-7715 record. The chain
> data is real; the grant file is ours. Details: [`proof/DRILL.md`](proof/DRILL.md).

---

## Run it

```bash
cd monitor/

# what does one grant look like?
$ python3 -m monitor check --grants fixtures/grants-drill.json --chain base \
      --from-block 65603521 --to-block 65633521
MONITOR  base (chain 8453)  blocks 65,603,521..65,633,521 (30,001)  as of 2026-12-03T16:57:59Z

GRANT                     TYPE                   SPENT / CAP               UTIL      VERDICT
------------------------  ---------------------  ------------------------  --------  --------------------------
drill-3URO-periodic       erc20-token-periodic   0.3 / 20 3URO             1.50%     OK

verdicts: OK 1   exit 0

receipt sha256 389f818d4e498137838d24d5edc6630caf4b621521f25147bb37d8be05834a27

# the last 5,000 blocks instead of an explicit range (20,000 default, 50,000 hard cap)
python3 -m monitor check --grants my-grants.json --blocks 5000 --json receipt.json

# a redemption, decoded, with the manager's own hash as a cross-check
python3 -m monitor decode 0x09f89ba9… --chain base

# months later: was this receipt altered?
python3 -m monitor verify proof/drill.json
```

Exit codes, because a monitor that cannot fail loudly is decoration:

| code | meaning |
|-----:|---------|
| `0` | everything we could measure is comfortably under its cap |
| `10` | something is at or above **80 %** of its cap (`NEAR_LIMIT`) |
| `20` | `BREACH`, `EXPIRED_BUT_SPENDING`, `UNEXPECTED_REDEEMER`, or `UNMATCHED_DELEGATION` |
| `30` | the monitor could not do its job (no RPC, bad grant, oversized scan). **Never a silent pass.** |

`--notify` sends one Telegram-compatible `sendMessage`; the token comes from
`--token-file` or `$MONITOR_WEBHOOK_TOKEN`, never from the command line, and a failed
send never changes the exit code. `--dry-run` prints instead of sending.

## The grants file

An ERC-7715 permission response, or several — exactly what
`walletClient.getGrantedExecutionPermissions()` hands you (the same object shape the
MetaMask docs show), wrapped in `{"grants": [...]}`. `chainId`, `from`, `to`,
`permission.type`, `permission.data`, `context` (the signed delegation) and `rules` are
all read; `delegationManager` defaults to the framework's canonical address.

Supported money models: `erc20-token-periodic`, `erc20-token-allowance`,
`erc20-token-stream`, and the three `native-token-*` equivalents. Anything else is
**parsed for what it says and then declared unmeasurable** — never guessed at.

Extra optional fields we use when present: `label`, `decimals`, `symbol` (display only),
`expiry`, `startTime`. Where `context` is present the chain wins over the JSON, and a
disagreement is reported.

## What it watches, and what it measures

* redemptions = `RedeemedDelegation` logs on the `DelegationManager`
* money = ERC-20 `Transfer` logs **in the redeeming transaction**, `from == the grant's
  delegator`, token = the grant's token
* period = `[start + k·duration, start + (k+1)·duration)`, with `start` read from the
  enforcer's own `terms` on the signed delegation when available
* the verdict is judged **as of the last block in the window**, never "now", so a receipt
  can be recomputed and hashed later

## What it can NOT see

Straight, because a monitor's value is its honesty about its edges:

1. **Native-token value.** ETH moving inside a redemption is invisible in logs. Needs
   traces (`debug_traceTransaction`), which most keyless endpoints do not serve.
2. **Off-chain spending.** A delegated signature used off-chain, or an authorisation that
   never touches the `DelegationManager`, leaves no log here.
3. **Other delegation managers.** We watch one address (the framework's canonical
   `0xdb9B…7dB3`). A fork, a different manager, or a different chain is a separate run.
4. **Calls that move no ERC-20 from the delegator.** On Base in our 30,000-block drill
   window, **240 of 289 redeeming transactions (83 %)** had a `Transfer` out of the
   delegator in the same transaction — the other 49 (17 %) moved nothing we can see
   (native value, internal calls, or a call-only permission). Numbers, method and the
   full census: [`proof/chain-census.json`](proof/chain-census.json).
5. **Balance-change permissions.** Real delegations on Base today lean on
   `ERC20BalanceChangeEnforcer` / `NativeBalanceChangeEnforcer` / `ValueLteEnforcer`
   (32 / 47 / 28 uses in our window) rather than a periodic allowance. This monitor does
   not model those; it says so instead of pretending a transfer sum is the same thing.
6. **The same-transaction join.** If a transaction redeems a delegation *and* makes an
   unrelated transfer from the same delegator in the same token, we count it. Traces
   would separate them; logs cannot.
7. **Your own grant.** No permission has ever been granted to us. Nothing here proves the
   tool behaves on a grant that exists — only on real delegations that do.
8. **Whether a stranger is being robbed.** A `BREACH` on someone else's delegation is a
   statement about arithmetic on public data, not an accusation. We never dramatise one.

## Sizes, honestly

Shipped package `monitor/`: **1,684 lines** including docstrings, comments and the
Keccak-256 tables. Tests: **837 lines** (65 of them, plus a 105-line `eth_abi` cross-check
that never ships). Dev-only reproduction scripts — `capture_fixtures.py`, `census.py`,
`make_drill_grant.py` — are another 421.

That is above the "under ~1,500 including tests" aim in the brief, by about 1,000 lines.
What I would cut to hit it: the `--explain` renderer, the `verify` subcommand, the
deterministic-receipt machinery, and half the adversarial tests — i.e. exactly the parts
that make a monitor trustworthy rather than merely present, and which the brief also asks
for. The honest arithmetic is here instead of a smaller number arrived at by deleting the
proof.

## Tests

```bash
python3 -m pytest tests/ -q                    # 65 tests, no network, ~3 s
python3 tests/dev_crosscheck_ethabi.py         # second opinion (needs eth_abi)
```

Nothing in `tests/` opens a socket. Every byte is a committed fixture captured from Base
on 2026-12-03: 10 real redemption logs, their real transfers, and the
`getDelegationHash()` answer the `DelegationManager` itself gave for each — the oracle our
stdlib hash is measured against.

## Layout

```
monitor/
  abi.py        decode / encode / hash a Delegation (stdlib)
  grants.py     ERC-7715 grant model + period arithmetic
  chain.py      keyless JSON-RPC with failover and chunking
  watch.py      scan a window: redemptions, then transfers, joined by tx hash
  reconcile.py  the verdicts, and nothing but the verdicts
  report.py     deterministic receipt + sha256 + the table
  notify.py     optional webhook, fails closed
  cli.py        python3 -m monitor check | decode | verify
fixtures/       real Base logs, the oracle, and three drill grants
proof/          the drill, the census, the enforcer cross-check
```

## Licence and credit

GPL-3.0-or-later. Built by Open Source Orchestra: Shaka Lei Kaumaka & the AI ʻohana
(https://opensourceorchestra.org).

The idea for a spending-limit monitor for delegated agents is **Renat Kamartdinov's**,
proposed on 2026-10-07. We could not pay him for it, so we built it ourselves and named
him here — see [`CREDIT.md`](CREDIT.md). No code in this repository is his.
