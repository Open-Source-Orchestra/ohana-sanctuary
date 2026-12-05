# SPDX-License-Identifier: GPL-3.0-or-later
# Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
"""Money in, verdict out.

The rules, in one place, so they can be argued with:

  * a redemption is matched to a grant only by delegation hash;
  * money = ERC-20 Transfer logs *in the redeeming transaction*, with
    `from == the grant's delegator` and the token equal to the grant's token;
  * a transaction that redeems the same delegation twice is still one
    transaction, and its transfers are counted once;
  * "the period" is half-open [start + k*d, start + (k+1)*d) and is judged
    *as of* the last block of the scanned window — never "now", so a receipt
    can be recomputed and hashed later.

Verdicts are a closed set. Every one carries `reasons` in plain words, so
`--explain` never has to invent an explanation after the fact.
"""


OK = "OK"
NEAR_LIMIT = "NEAR_LIMIT"
BREACH = "BREACH"
EXPIRED_BUT_SPENDING = "EXPIRED_BUT_SPENDING"
UNEXPECTED_REDEEMER = "UNEXPECTED_REDEEMER"
UNMATCHED_DELEGATION = "UNMATCHED_DELEGATION"
NO_DATA = "NO_DATA"

VERDICTS = (OK, NEAR_LIMIT, BREACH, EXPIRED_BUT_SPENDING,
            UNEXPECTED_REDEEMER, UNMATCHED_DELEGATION, NO_DATA)

SEVERITY = {OK: 0, NO_DATA: 0, NEAR_LIMIT: 10, BREACH: 20,
            EXPIRED_BUT_SPENDING: 20, UNEXPECTED_REDEEMER: 20,
            UNMATCHED_DELEGATION: 20}

NEAR_LIMIT_BPS = 8_000           # 80.00 %

EXIT_OK, EXIT_NEAR, EXIT_LOUD, EXIT_ERROR = 0, 10, 20, 30


def _lower(x):
    return x.lower() if isinstance(x, str) else x


def reconcile(grants, window, redemptions, transfers, block_ts=None,
              resolve_ts=None) -> dict:
    """Build the deterministic receipt body (everything except meta/notice)."""
    block_ts = dict(block_ts or {})

    def ts_of(block: int):
        if block in block_ts:
            return block_ts[block]
        if resolve_ts is None:
            raise KeyError(f"no timestamp for block {block}")
        block_ts[block] = int(resolve_ts(block))
        return block_ts[block]

    as_of = int(window.to_ts)
    by_hash = {}
    for g in grants:
        if g.delegation_hash:
            by_hash.setdefault(g.delegation_hash.lower(), []).append(g)

    # Two different things, and confusing them is how a monitor cries wolf:
    #   * the humans whose money we answer for  -> a redemption we cannot tie to
    #     a grant is loud (UNMATCHED_DELEGATION);
    #   * the agents they handed power to -> may be shared with strangers. On
    #     Base today one EOA is the delegate for hundreds of different people
    #     (measured: 211 unmatched redemptions in one 30k-block window), so a
    #     shared delegate is context to report, not an alarm to raise.
    watched_delegators = {_lower(g.delegator) for g in grants}
    watched_delegates = {_lower(g.delegate) for g in grants}

    # -- attribute redemptions ----------------------------------------------
    matched = {}          # grant label -> [redemptions]
    unmatched, shared = [], []
    for r in redemptions:
        owners = by_hash.get(r["delegation_hash"].lower())
        if owners:
            for g in owners:
                matched.setdefault(g.label, []).append(r)
        elif _lower(r["delegate"]) in watched_delegates and \
                _lower(r["delegator"]) not in watched_delegators:
            shared.append(r)
        elif _lower(r["delegator"]) in watched_delegators:
            unmatched.append({
                "delegation_hash": r["delegation_hash"],
                "tx_hash": r["tx_hash"], "block": r["block"],
                "delegator": r["delegator"], "delegate": r["delegate"],
                "redeemer": r["redeemer"],
                "why": ("a redemption from an account we watch, whose delegation hash "
                        "matches none of the grants we were given"),
            })

    # -- money ---------------------------------------------------------------
    seen_transfers, uniq = set(), []
    for t in transfers:
        key = (t["tx_hash"], t["log_index"])
        if key in seen_transfers:
            continue
        seen_transfers.add(key)
        uniq.append(t)

    entries, flags_all = [], []
    for g in grants:
        reds = sorted(matched.get(g.label, []), key=lambda r: (r["block"], r["log_index"]))
        reasons, flags = [], []
        entry = {
            "label": g.label, "permission_type": g.permission_type,
            "delegator": g.delegator, "delegate": g.delegate, "token": g.token,
            "decimals": g.decimals, "symbol": g.symbol,
            "delegation_hash": g.delegation_hash, "expiry": g.expiry,
            "cap": g.cap, "period_seconds": g.period_seconds, "start": g.start,
            "start_source": g.start_source, "consented_redeemers": list(g.redeemers),
            "caveat_enforcers": [c["enforcer"] for c in g.caveats],
            "notes": list(g.notes), "reasons": reasons, "flags": flags,
            "transfers": [], "redemptions": [
                {k: r[k] for k in ("tx_hash", "block", "log_index", "redeemer")} for r in reds],
            "spent": None, "remaining": None, "utilisation_ppm": None,
            "out_of_scope_transfers": 0,
            "scope": None, "period_index": None, "verdict": NO_DATA,
        }
        if not g.delegation_hash:
            reasons.append("no signed delegation (context) on this grant: a redemption "
                           "cannot be tied to it, so no spend is attributed")
            entries.append(entry)
            continue

        txs = {r["tx_hash"] for r in reds}
        # a redemption is an authorisation; money only exists as Transfers in that tx
        money = [t for t in uniq
                 if t["tx_hash"] in txs
                 and g.token is not None
                 and _lower(t["from"]) == g.delegator
                 and _lower(t["token"]) == _lower(g.token)]

        scope = g.scope(as_of)
        if scope is None:               # the grant had not started as of this window
            reasons.append(f"the grant starts at {g.start}, after this window")
            entries.append(entry)
            continue
        lo, hi = scope
        in_scope = [t for t in money if lo <= ts_of(t["block"]) < hi]
        spent = sum(t["value"] for t in in_scope)
        entry.update({
            "cap": g.cap_at(as_of), "scope": [lo, hi], "period_index": g.period_index(as_of),
            "transfers": [{"tx_hash": t["tx_hash"], "block": t["block"],
                           "from": t["from"], "to": t["to"], "value": t["value"]}
                          for t in sorted(in_scope, key=lambda t: (t["block"], t["log_index"]))],
            "out_of_scope_transfers": len(money) - len(in_scope),
        })

        # -- flags that need no amounts: they are visible even when money is not
        if g.expiry is not None:
            late = [t["tx_hash"] for t in money if ts_of(t["block"]) > g.expiry]
            late += [r["tx_hash"] for r in reds
                     if r.get("block_ts") is not None and r["block_ts"] > g.expiry]
            if late:
                flags.append(EXPIRED_BUT_SPENDING)
                reasons.append(f"{len(late)} redemption/transfer(s) after expiry {g.expiry}")
        allowed = {_lower(x) for x in g.redeemers} | {_lower(g.delegate)}
        odd = [r for r in reds if _lower(r["redeemer"]) not in allowed]
        consented = [r for r in reds if _lower(r["redeemer"]) != _lower(g.delegate)
                     and _lower(r["redeemer"]) in allowed]
        if consented:
            reasons.append(
                f"{len(consented)} redemption(s) by a redeemer the signed delegation names "
                f"({', '.join(sorted({r['redeemer'] for r in consented})[:3])}) — consented")
        if odd:
            flags.append(UNEXPECTED_REDEEMER)
            reasons.append(
                "redeemed by " + ", ".join(sorted({r["redeemer"] for r in odd})[:3]) +
                f" but the grant's delegate is {g.delegate} and no caveat names that "
                "address — look at this one")

        cap = g.cap_at(as_of)
        if not g.measurable or cap is None:
            # we cannot put a number on the spend; say that instead of guessing zero
            if not flags:
                flags.append(NO_DATA)
            reasons.append("spend not measured: this monitor cannot put a number on "
                           "this permission (see notes)")
        elif spent > cap:
            entry.update({"spent": spent, "remaining": cap - spent,
                          "utilisation_ppm": (spent * 1_000_000 // cap) if cap else None})
            flags.insert(0, BREACH)
            reasons.append(f"spent {spent} > cap {cap} in {g.describe_period(as_of)}")
        else:
            entry.update({"spent": spent, "remaining": cap - spent,
                          "utilisation_ppm": (spent * 1_000_000 // cap) if cap else None})
            if cap > 0 and spent * 10_000 >= cap * NEAR_LIMIT_BPS:
                flags.append(NEAR_LIMIT)
                bps = spent * 10_000 // cap
                reasons.append(f"spent {spent} of {cap} ({bps // 100}.{bps % 100:02d}%) "
                               f"in {g.describe_period(as_of)}")
            elif not reds and not money:
                flags.append(NO_DATA)
                reasons.append("no redemption of this delegation in the scanned window")
            else:
                reasons.append(f"spent {spent} of {cap} in {g.describe_period(as_of)}")
        entry["flags"] = flags
        entry["verdict"] = max(flags, key=lambda v: SEVERITY[v]) if flags else OK
        flags_all.extend(entry["flags"])
        entries.append(entry)

    for u in unmatched:
        flags_all.append(UNMATCHED_DELEGATION)

    counts = {v: 0 for v in VERDICTS}
    for e in entries:
        counts[e["verdict"]] += 1
    counts[UNMATCHED_DELEGATION] += len(unmatched)

    # Exit-code precedence: a real finding outranks a blind spot, but a blind spot
    # with nothing to show for it is a failed run, not a quiet one.
    code = EXIT_OK
    if any(SEVERITY[f] == 20 for f in flags_all):
        code = EXIT_LOUD
    elif any(SEVERITY[f] == 10 for f in flags_all):
        code = EXIT_NEAR
    elif grants and not any(g.measurable and g.cap is not None for g in grants):
        code = EXIT_ERROR          # we watched, and could measure nothing at all

    return {
        "receipt_version": 1,
        # `head` is deliberately NOT here: it is a fact about when we asked, not
        # about what the window said, and putting it in would make two runs over
        # identical blocks hash differently. It lives in meta.
        "chain": {"name": window.chain, "chain_id": window.chain_id,
                  "from_block": window.from_block, "to_block": window.to_block,
                  "from_ts": window.from_ts, "to_ts": window.to_ts,
                  "blocks": window.blocks},
        "as_of_ts": as_of,
        "grants": entries,
        "unmatched_delegations": sorted(unmatched, key=lambda u: (u["block"], u["tx_hash"])),
        "shared_delegate_redemptions": {
            "count": len(shared),
            "delegates": sorted({_lower(r["delegate"]) for r in shared}),
            "distinct_delegations": len({r["delegation_hash"] for r in shared}),
            "note": ("redemptions by an agent we watch, on behalf of people we were not "
                     "told about. Normal for a shared agent or a bundler; worth a look "
                     "for a single-purpose one. Deliberately not a verdict."),
        },
        "counts": counts,
        "exit_code": code,
        "nothing_measurable": bool(
            grants and not any(g.measurable and g.cap is not None for g in grants)),
        "blind_spots": sorted({n.split(" —")[0] for e in entries for n in e["notes"]}),
    }
