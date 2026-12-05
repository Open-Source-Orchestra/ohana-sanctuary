<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->
<!-- SPDX-FileCopyrightText: 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana -->
# `packages/steward-permissions` — the spend-limit monitor 🦊⏱️ (the steward permissions tier: ERC-7715 today; any wallet that speaks the standard)

A read-only watcher for **one or many ERC-7715 permissions** (ERC-7715 request → ERC-7710 delegation → `DelegationManager` redemption, the delegation framework MetaMask publishes; any wallet that speaks the standard produces the same records). You give it the permissions a human actually signed. It watches the chain, decodes every redemption of those delegations, measures the money that really moved, reconciles it against the cap, and shouts when it does not add up.

Keyless. No custody. No writes on-chain. Stdlib Python 3.10+ only — no `web3`, no `eth-abi`, no `requests`. Code GPL-3.0-or-later · words CC BY-SA 4.0 · built by Open Source Orchestra: Shaka Lei Kaumaka & the AI ʻohana. Machines wrote it, and we say so.
The idea is **Renat Kamartdinov's** (7 Oct 2026) — see [`CREDIT.md`](CREDIT.md); no code here is his.

Imported into the kit on 5 Dec 2026 from the ʻohana's event-week work of 3 Dec (`spend-monitor`); the contract is [`SPEC.md`](SPEC.md). Where it sits in the story: `docs/X402-SELF-SPEND.md` — the **read side** of a steward that spends within a cap its owner granted. The write side (the steward signing through a delegated permission) is designed, not built.

> **DRILL — synthetic grant, real chain data.** No permission has ever been granted to us ([`proof/NO-OUR-GRANT.md`](proof/NO-OUR-GRANT.md)), so the proof runs against a stranger's *public* delegation on Base, restated as an ERC-7715 record. The chain data is real; the grant file is ours. Details: [`proof/DRILL.md`](proof/DRILL.md).

## Run it

```bash
cd packages/steward-permissions

# what does one grant look like? (offline against the recorded window needs OHANA_LIVE=1 for a live RPC; the fixtures carry the recorded answers)
python3 -m monitor check --grants fixtures/grants-drill.json --chain base --from-block 65603521 --to-block 65633521

# a redemption, decoded, with the manager's own hash as a cross-check
python3 -m monitor decode 0x<tx hash> --chain base

# months later: was this receipt altered?
python3 -m monitor verify proof/drill.json

# the tests: no network, every byte a committed fixture captured from Base on 2026-12-03
python3 -I -m pytest -q tests          # the count is printed by the run; the kit's runner (`node tests/run-all.mjs steward-permissions`) rows it
```

Exit codes, because a monitor that cannot fail loudly is decoration: `0` under every cap · `10` something is at or above 80 % of its cap (`NEAR_LIMIT`) · `20` `BREACH`, `EXPIRED_BUT_SPENDING`, `UNEXPECTED_REDEEMER` or `UNMATCHED_DELEGATION` · `30` the monitor could not do its job (no RPC, bad grant, oversized scan) — **never a silent pass**.

`--notify` sends one Telegram-compatible `sendMessage`; the token comes from `--token-file` or `$MONITOR_WEBHOOK_TOKEN`, never from the command line (law L2), and a failed send never changes the exit code. `--dry-run` prints instead of sending.

## The grants file

An ERC-7715 permission response, or several — the object shape `getGrantedExecutionPermissions()` hands you — wrapped in `{"grants": [...]}`. `chainId`, `from`, `to`, `permission.type`, `permission.data`, `context` (the signed delegation) and `rules` are read; `delegationManager` defaults to the framework's canonical address (source in `monitor/grants.py`, next to the constant).

Money models measured: `erc20-token-periodic`, `erc20-token-allowance`, `erc20-token-stream`, and the `native-token-*` equivalents. Anything else is **parsed for what it says and then declared unmeasurable** — never guessed at. Where `context` is present the chain wins over the JSON, and a disagreement is reported.

## What it watches, and what it measures

* redemptions = `RedeemedDelegation` logs on the `DelegationManager`
* money = ERC-20 `Transfer` logs **in the redeeming transaction**, `from == the grant's delegator`, token = the grant's token
* period = `[start + k·duration, start + (k+1)·duration)`, with `start` read from the enforcer's own `terms` on the signed delegation when available
* the verdict is judged **as of the last block in the window**, never "now", so a receipt can be recomputed and hashed later

## What it can NOT see (the honest limits)

1. **Native-token value.** ETH moving inside a redemption is invisible in logs. It needs traces (`debug_traceTransaction`), which most keyless endpoints do not serve.
2. **Off-chain spending.** A delegated signature used off-chain, or an authorisation that never touches the `DelegationManager`, leaves no log here.
3. **Other delegation managers.** One address is watched (the framework's canonical manager). A fork, another manager or another chain is a separate run.
4. **Calls that move no ERC-20 from the delegator.** In the recorded drill window on Base most redeeming transactions had a `Transfer` out of the delegator in the same transaction; the rest moved nothing this monitor can see (native value, internal calls, call-only permissions). The numbers, the method and the full census are computed in [`proof/chain-census.json`](proof/chain-census.json) — read them there, not here.
5. **Balance-change permissions.** Real delegations on Base today lean on balance-change and value enforcers rather than a periodic allowance (the census counts them). This monitor does not model those; it says so instead of pretending a transfer sum is the same thing.
6. **The same-transaction join.** A transaction that redeems a delegation *and* makes an unrelated transfer from the same delegator in the same token is counted. Traces would separate them; logs cannot.
7. **Your own grant.** No permission has ever been granted to us. Nothing here proves the tool on a grant that exists — only on real delegations that do. A live grant needs the owner's own wallet (his hands).
8. **Whether a stranger is being robbed.** A `BREACH` on someone else's delegation is a statement about arithmetic on public data, not an accusation. We never dramatise one.

## Layout

```
monitor/      abi.py (decode / encode / hash a Delegation, stdlib) · grants.py (ERC-7715 model + period arithmetic) · chain.py (keyless JSON-RPC, failover, chunking)
              watch.py (scan a window: redemptions, then transfers, joined by tx hash) · reconcile.py (the verdicts, nothing but) · report.py (deterministic receipt + sha256 + table)
              notify.py (optional webhook, fails closed) · cli.py (python3 -m monitor check | decode | verify)
fixtures/     real Base logs, the manager's own hashes (the oracle our stdlib hash is measured against), three drill grants
proof/        the drill, the census, the enforcer cross-check, NO-OUR-GRANT.md
tests/        pytest, offline; dev_crosscheck_ethabi.py is a second opinion that needs eth_abi and never ships
tools/        capture_fixtures.py · census.py · make_drill_grant.py — reproduction scripts (they reach a public RPC; run them only when you mean to)
```

The repository's licence text (`LICENSE` at the root) covers this package.
